import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import {demoSessions,reserveDemoVoice} from './services/demo-sessions.js';
import { parseIntent, describe, money, validateMutation } from './commands.js';
import {summarizeToday,customerHistory} from './services/dashboard.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
export function createDemoApp({basePath='',publicOrigin='',sessionDatabase,transcribe=null}={}) {
  const app = express();
  const fresh = () => ({
    merchant: { id:'demo', name:'Maa Lakshmi Stores', language:'hi-IN' },
    user: { id:'demo-owner', displayName:'Demo merchant', role:'owner' },
    customers: [{id:'ramesh',name:'Ramesh',balance_minor:500000},{id:'sita',name:'Sita',balance_minor:120000}],
    products: [{id:'shirt',name:'Shirt',stock:42,unit:'pieces'},{id:'blouse',name:'Blouse',stock:18,unit:'pieces'}],
    operations:[], audit:[], drafts:new Map(), idempotency:new Map()
  });
  app.disable('x-powered-by');
  app.use(express.json({limit:'16kb'}),cookieParser());
  app.use('/api',demoSessions({database:sessionDatabase,fresh,basePath,publicOrigin}));
  app.get('/api/config',(_req,res)=>res.json({demo:true,transcriptionConfigured:Boolean(transcribe)}));
  app.get('/api/auth/me',(req,res)=>res.json({user:req.demo.user}));
  app.post('/api/auth/logout',(req,res)=>{req.closeDemo();res.clearCookie('vv_demo',{path:basePath||'/'});res.status(204).end();});
  app.get('/api/state',(req,res)=>{
    const {drafts,idempotency,...state} = req.demo;
    res.json({...state,today:summarizeToday(historyOperations(state)),operations:state.operations.slice(0,8),audit:state.audit.slice(0,12)});
  });
  const historyOperations=state=>state.operations.map(op=>({...op,intent:op.intent||state.audit.find(a=>a.created_at===op.created_at)?.detail?.intent}));
  app.get('/api/customers/:id/history',(req,res)=>{
    const customer=req.demo.customers.find(c=>c.id===req.params.id);
    if(!customer)return res.status(404).json({error:'Customer not found.'});
    res.json(customerHistory(customer,historyOperations(req.demo)));
  });
  app.post('/api/demo/reset',(req,res)=>{req.resetDemo();res.json({message:'Sample data restored.'});});
  const record = (state,intent,transcript,status) => {
    const operation = {id:crypto.randomUUID(),type:intent.type,intent,state:status,created_at:new Date().toISOString()};
    state.operations.unshift(operation);
    state.audit.unshift({id:crypto.randomUUID(),action:status==='completed'?'operation_completed':'approval_requested',detail:{intent},created_at:operation.created_at});
    return operation;
  };
  app.post('/api/interpret',(req,res)=>{
    const transcript = String(req.body?.transcript||'').trim(), state=req.demo;
    if (!transcript || transcript.length>600) return res.status(400).json({error:'Enter a command of up to 600 characters.'});
    const intent = parseIntent(transcript);
    if (intent.type==='get_balance') {
      const customer = state.customers.find(c=>c.name.toLowerCase()===intent.customerName.toLowerCase());
      return res.json({status:'completed',intent,message:customer?`${customer.name} se ${money(customer.balance_minor)} lena baki hai.`:'Customer not found.'});
    }
    if (intent.type==='get_stock') return res.json({status:'completed',intent,message:state.products.filter(p=>!intent.product||p.name===intent.product).map(p=>`${p.name}: ${p.stock} ${p.unit}`).join('. ')||'Product not found.'});
    if (intent.type==='high_risk_request') return res.json({status:'pending_approval',intent,message:describe(intent),operation:record(state,intent,transcript,'pending_approval')});
    if (!validateMutation(intent)) return res.json({status:'needs_clarification',intent,message:describe(intent)});
    const draftId = crypto.randomUUID();
    for (const [id,draft] of state.drafts) if(draft.expires<Date.now()) state.drafts.delete(id);
    if (state.drafts.size>=100) return res.status(429).json({error:'Too many pending commands. Reset the sample data.'});
    state.drafts.set(draftId,{intent,transcript,expires:Date.now()+300000});
    res.json({status:'confirmation_required',intent,draftId,message:describe(intent)});
  });
  app.post('/api/confirm',(req,res)=>{
    const {draftId,idempotencyKey} = req.body||{}, state=req.demo;
    if (!/^[0-9a-f-]{36}$/i.test(idempotencyKey||'')) return res.status(400).json({error:'A valid idempotency key is required.'});
    const prior = state.idempotency.get(idempotencyKey);
    if (prior) return prior.draftId===draftId?res.json(prior.result):res.status(409).json({error:'This retry key belongs to another command.'});
    const draft=state.drafts.get(draftId);
    if (!draft || draft.expires<Date.now()) return res.status(409).json({error:'Confirmation expired or was already used. Check the command again.'});
    const {intent,transcript}=draft;
    if (!validateMutation(intent)) return res.status(422).json({error:'Invalid business command.'});
    let customer, product;
    if (['record_credit','record_payment_received'].includes(intent.type)) {
      customer=state.customers.find(c=>c.name.toLowerCase()===intent.customerName.toLowerCase());
      if (!customer && intent.type==='record_payment_received') return res.status(422).json({error:'Customer was not found.'});
      if (intent.type==='record_payment_received' && intent.amountMinor>customer.balance_minor) return res.status(422).json({error:'Payment exceeds the outstanding balance. Check the amount.'});
    }
    if (intent.type==='adjust_inventory'||(intent.type==='record_sale'&&intent.quantity)) {
      product=state.products.find(p=>p.name===intent.product);
      if (!product || product.stock<intent.quantity) return res.status(422).json({error:product?`Only ${product.stock} ${product.unit} are in stock.`:'Product was not found.'});
    }
    if (!customer && intent.type==='record_credit') { customer={id:crypto.randomUUID(),name:intent.customerName,balance_minor:0};state.customers.push(customer); }
    if (customer) customer.balance_minor+=intent.type==='record_credit'?intent.amountMinor:-intent.amountMinor;
    if (product) product.stock-=intent.quantity;
    const result={status:'completed',message:'Verified and recorded in your demo ledger.',operation:record(state,intent,transcript,'completed')};
    state.drafts.delete(draftId); state.idempotency.set(idempotencyKey,{draftId,result}); res.json(result);
  });
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:3*1024*1024}});
  app.post('/api/transcribe',upload.single('audio'),async(req,res)=>{
    if(!transcribe)return res.status(503).json({error:'Voice is not configured. Type a command instead.'});
    if(!req.file||!/^audio\//.test(req.file.mimetype))return res.status(400).json({error:'A short audio recording is required.'});
    try {
      if(!await reserveDemoVoice(req))return res.status(429).json({error:'The demo voice limit has been reached. You can keep exploring with typed commands.'});
      res.json({transcript:await transcribe({buffer:req.file.buffer,mimeType:req.file.mimetype})});
    }catch{res.status(502).json({error:'Could not transcribe that recording. Try a shorter clip or type your command.'});}
  });
  app.get('/',async(_req,res,next)=>{
    try {
      const {readFile}=await import('node:fs/promises');
      let html=await readFile(path.join(directory,'views','workspace.html'),'utf8');
      html=html.replace('<body>','<body data-mode="guest">')
        .replace('class="auth-screen"','class="auth-screen hidden" hidden inert')
        .replace('<section id="whatsappCard" class="whatsapp-card">','<section id="whatsappCard" class="whatsapp-card" hidden inert>')
        .replace('id="startWorkspaceLink" class="primary workspace-entry" href="/workspace" hidden','id="startWorkspaceLink" class="primary workspace-entry" href="/workspace"')
        .replace('>Checking setup</span>','>Guest demo</span>')
        .replace('class="demo-banner hidden"','class="demo-banner"')
        .replace('>Business workspace</span>','>Guest demo</span>')
        .replace('id="logoutButton" class="link-button"','id="logoutButton" class="link-button" hidden inert')
        .replace('href="/styles.css"',`href="${basePath}/styles.css"`)
        .replace('src="/app.js"',`src="${basePath}/app.js"`);
      res.set('Cache-Control','no-store').type('html').send(html);
    }catch(error){next(error);}
  });
  // Public guests can only fetch demo assets, never setup pages or account APIs.
  for(const asset of ['styles.css','app.js','voice-recorder.js'])app.get(`/${asset}`,(_req,res)=>res.sendFile(path.join(directory,'public',asset)));
  app.use((_req,res)=>res.status(404).json({error:'This route is not available in the demo.'}));
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.status===400?'Invalid JSON.':'The request could not be processed.'}));
  return app;
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  createDemoApp().listen(Number(process.env.PORT)||3000,'127.0.0.1',()=>console.log(`Vyapaar Voice demo: http://127.0.0.1:${process.env.PORT||3000} (sample data only)`));
}
