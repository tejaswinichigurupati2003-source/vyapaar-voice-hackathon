import {loadToday,loadCustomerHistory} from './services/dashboard.js';
import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import multer from 'multer';
import { pool, query, transaction } from './db.js';
import { createBusinessService, audit } from './services/business.js';
import {seedStarterData} from './services/onboarding.js';
import { whatsappConfig } from './integrations/whatsapp/config.js';
import { createWhatsAppStore } from './integrations/whatsapp/store.js';
import { createWebhookRouter, createAccountRouter } from './integrations/whatsapp/routes.js';
import { createTwilioRouter,createMediaRouter } from './integrations/whatsapp/twilio.js';
import { createSpeechProviders } from './services/speech.js';
import { createDemoApp } from './demo-server.js';
import {waitUntil} from '@vercel/functions';
import {backgroundWorker} from './services/background-worker.js';
import {equalSecret} from './integrations/whatsapp/security.js';

const app = express(), upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const __dirname = path.dirname(fileURLToPath(import.meta.url)), sessionDays = 7;
const hash = (v) => crypto.createHash('sha256').update(v).digest('hex');
const userShape = (r) => ({ id:r.user_id, merchantId:r.merchant_id, email:r.email, displayName:r.display_name, role:r.role, merchantName:r.merchant_name, language:r.language });
const whatsapp=whatsappConfig(), whatsappStore=createWhatsAppStore({query,transaction});
const speech=createSpeechProviders(whatsapp);
if(process.env.VERCEL)app.set('trust proxy',1);
const runJobs=backgroundWorker({store:whatsappStore,config:whatsapp,query});
const onEnqueued=()=>{if(process.env.VERCEL&&whatsapp.enabled)waitUntil(runJobs().catch(error=>console.error('Background worker failed',error.name)));};
const hasSpeech=Boolean(whatsapp.sttProvider==='sarvam'?whatsapp.sarvamKey:whatsapp.groqKey);
app.get('/',(_req,res)=>res.sendFile(path.join(__dirname,'views','welcome.html')));
app.get(/^\/demo$/,(_req,res)=>res.redirect(302,'/demo/'));
app.use('/demo',createDemoApp({basePath:'/demo',publicOrigin:whatsapp.publicBaseUrl,sessionDatabase:{query,transaction},transcribe:hasSpeech?speech.transcribe:null}));
app.get(/^\/workspace\/?$/,(req,res)=>req.path.endsWith('/')?res.redirect(302,'/workspace'):res.sendFile(path.join(__dirname,'views','workspace.html')));
app.use('/webhooks/twilio',createTwilioRouter({config:whatsapp,store:whatsappStore,onEnqueued}));
app.use('/media/whatsapp',createMediaRouter({store:whatsappStore}));
app.use('/webhooks/whatsapp',createWebhookRouter({config:whatsapp,store:whatsappStore,onEnqueued}));
app.disable('x-powered-by'); app.use(express.json({ limit:'1mb' })); app.use(cookieParser()); app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/jobs/whatsapp',async(req,res,next)=>{
  if(!equalSecret(req.get('authorization'),process.env.CRON_SECRET?'Bearer '+process.env.CRON_SECRET:''))return res.sendStatus(401);
  try {await query('DELETE FROM demo_sessions WHERE expires_at<now()');await query("DELETE FROM demo_voice_usage WHERE day<current_date-2");await query('DELETE FROM whatsapp_media WHERE expires_at<now()');res.json({processed:whatsapp.enabled?await runJobs():0});}catch(error){next(error);}
});
async function auth(req, res, next) {
  const token = req.cookies.vv_session; if (!token) return res.status(401).json({ error:'Sign in is required.' });
  try { const r = await query(`SELECT u.id user_id,u.merchant_id,u.email,u.display_name,u.role,m.name merchant_name,m.language FROM sessions s JOIN users u ON u.id=s.user_id JOIN merchants m ON m.id=u.merchant_id WHERE s.token_hash=$1 AND s.expires_at>now()`,[hash(token)]);
    if (!r.rowCount) return res.status(401).json({ error:'Your session has expired. Please sign in again.' }); req.user=userShape(r.rows[0]); query('UPDATE sessions SET last_seen_at=now() WHERE token_hash=$1',[hash(token)]).catch(()=>{}); next();
  } catch(e) { next(e); }
}
function setSession(res, token) { res.cookie('vv_session',token,{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:sessionDays*86400000,path:'/'}); }
async function issueSession(client,userId) { const token=crypto.randomBytes(32).toString('base64url'); await client.query(`INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '${sessionDays} days')`,[userId,hash(token)]); return token; }

app.post('/api/auth/register',async(req,res,next)=>{const {merchantName,displayName,email,password}=req.body||{}, e=String(email||'').trim().toLowerCase(); if(!merchantName||!displayName||!/^\S+@\S+\.\S+$/.test(e)||String(password||'').length<10)return res.status(400).json({error:'Provide merchant name, your name, a valid email, and a password of at least 10 characters.'});try{const result=await transaction(async c=>{const m=(await c.query('INSERT INTO merchants(name) VALUES($1) RETURNING id,name,language',[String(merchantName).trim()])).rows[0],u=(await c.query('INSERT INTO users(merchant_id,email,display_name,password_hash,role) VALUES($1,$2,$3,$4,$5) RETURNING id,merchant_id,email,display_name,role',[m.id,e,String(displayName).trim(),await bcrypt.hash(password,12),'owner'])).rows[0];await seedStarterData(c,m.id,req.body?.seedSampleData===true);const user={id:u.id,merchantId:m.id,email:e,displayName:u.display_name,role:'owner',merchantName:m.name,language:m.language},token=await issueSession(c,u.id);await audit(c,user,'merchant_registered',{merchantId:m.id});return{token,user};});setSession(res,result.token);res.status(201).json({user:result.user});}catch(err){if(err.code==='23505')return res.status(409).json({error:'An account with this email already exists.'});next(err);}});
app.post('/api/auth/login',async(req,res,next)=>{try{const e=String(req.body?.email||'').trim().toLowerCase(),r=await query('SELECT u.id user_id,u.merchant_id,u.email,u.display_name,u.password_hash,u.role,m.name merchant_name,m.language FROM users u JOIN merchants m ON m.id=u.merchant_id WHERE u.email=$1',[e]);if(!r.rowCount||!(await bcrypt.compare(String(req.body?.password||''),r.rows[0].password_hash)))return res.status(401).json({error:'Email or password is incorrect.'});const token=await transaction(c=>issueSession(c,r.rows[0].user_id));setSession(res,token);res.json({user:userShape(r.rows[0])});}catch(e){next(e);}});
app.post('/api/auth/logout',auth,async(req,res,next)=>{try{await query('DELETE FROM sessions WHERE token_hash=$1',[hash(req.cookies.vv_session)]);res.clearCookie('vv_session',{path:'/'});res.status(204).end();}catch(e){next(e);}}); app.get('/api/auth/me',auth,(req,res)=>res.json({user:req.user}));

app.get('/api/customers/:id/history',auth,async(req,res,next)=>{
  if(!/^[0-9a-f-]{36}$/i.test(req.params.id))return res.status(404).json({error:'Customer not found.'});
  try{const history=await loadCustomerHistory(query,req.user.merchantId,req.params.id);if(!history)return res.status(404).json({error:'Customer not found.'});res.json(history);}catch(error){next(error);}
});
app.get('/api/state',auth,async(req,res,next)=>{try{const [customers,products,operations,auditEvents,today]=await Promise.all([query('SELECT id,name,balance_minor FROM customers WHERE merchant_id=$1 ORDER BY name',[req.user.merchantId]),query('SELECT id,name,stock,unit FROM products WHERE merchant_id=$1 ORDER BY name',[req.user.merchantId]),query('SELECT id,type,state,created_at FROM operations WHERE merchant_id=$1 ORDER BY created_at DESC LIMIT 8',[req.user.merchantId]),query('SELECT id,action,detail,created_at FROM audit_events WHERE merchant_id=$1 ORDER BY created_at DESC LIMIT 12',[req.user.merchantId]),loadToday(query,req.user.merchantId)]);res.json({merchant:{id:req.user.merchantId,name:req.user.merchantName,language:req.user.language},user:req.user,customers:customers.rows,products:products.rows,operations:operations.rows,audit:auditEvents.rows,today});}catch(e){next(e);}});
app.use('/api/whatsapp',auth,createAccountRouter({config:whatsapp,store:whatsappStore}));
const business=createBusinessService({query,transaction});
app.post('/api/interpret',auth,async(req,res,next)=>{try{res.json(await business.interpret(req.user,req.body?.transcript));}catch(error){next(error);}});
app.post('/api/confirm',auth,async(req,res,next)=>{try{res.json(await business.confirm(req.user,req.body));}catch(error){next(error);}});
app.get('/api/config',(_req,res)=>res.json({demo:false,transcriptionConfigured:Boolean(whatsapp.sttProvider==='sarvam'?whatsapp.sarvamKey:whatsapp.groqKey),whatsappConfigured:whatsapp.enabled,whatsappSender:whatsapp.provider==='twilio'?whatsapp.twilioFrom:null}));
app.post('/api/transcribe',auth,upload.single('audio'),async(req,res,next)=>{
  if(!req.file)return res.status(400).json({error:'Audio is required.'});
  try {res.json({transcript:await speech.transcribe({buffer:req.file.buffer,mimeType:req.file.mimetype||'audio/webm'})});}
  catch(error){if(error.name==='ProviderError')return res.status(502).json({error:'Voice transcription failed. Check the configured provider and try a shorter clip, or type the command.'});next(error);}
});
app.use((error,_req,res,_next)=>{console.error(error.name);res.status(error.status||500).json({error:error.status?error.message:'Unexpected server error.'});});
export default app;
if(!process.env.VERCEL&&process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  app.listen(process.env.PORT||3000,process.env.HOST||'127.0.0.1',()=>console.log(`Vyapaar Voice running on http://localhost:${process.env.PORT||3000}`));
  process.on('SIGTERM',()=>pool.end());
}
