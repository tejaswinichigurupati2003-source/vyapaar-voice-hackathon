import express from 'express';
import { equalSecret, validSignature, parseEnvelope, normalizePhone } from './security.js';

export function createWebhookRouter({config,store,onEnqueued=()=>{}}) {
  const router=express.Router();
  router.get('/',(req,res)=>{
    if(!config.enabled)return res.sendStatus(404);
    if(req.query['hub.mode']!=='subscribe'||!equalSecret(req.query['hub.verify_token'],config.verifyToken)||typeof req.query['hub.challenge']!=='string')return res.sendStatus(403);
    res.type('text/plain').send(req.query['hub.challenge']);
  });
  // This router MUST be mounted before the application's express.json parser.
  router.post('/',express.raw({type:'application/json',limit:'1mb'}),async(req,res,next)=>{
    if(!config.enabled)return res.sendStatus(404);
    if(!validSignature(req.body,req.get('x-hub-signature-256'),config.appSecret))return res.sendStatus(401);
    let envelope;
    try {envelope=parseEnvelope(JSON.parse(req.body.toString('utf8')),config.phoneNumberId);}catch{return res.sendStatus(400);}
    try {await store.enqueue(envelope);if(envelope.messages.length)onEnqueued();res.sendStatus(200);}catch(error){next(error);}
  });
  return router;
}
export function createAccountRouter({config,store}) {
  const router=express.Router();
  router.use((req,res,next)=>{
    if(!config.enabled)return res.status(503).json({error:'WhatsApp is not configured on this server yet.'});
    if(req.method!=='GET') {
      if(!req.is('application/json'))return res.status(415).json({error:'JSON is required.'});
      if(req.get('sec-fetch-site')==='cross-site')return res.status(403).json({error:'Cross-site changes are blocked.'});
      // Same-origin browser requests or non-browser session clients only.
      const origin=req.get('origin');
      if(origin&&origin!==`${req.protocol}://${req.get('host')}`)return res.status(403).json({error:'Cross-origin changes are blocked.'});
    }
    next();
  });
  router.get('/status',async(req,res,next)=>{try{res.json(await store.status(req.user));}catch(error){next(error);}});
  router.post('/link',async(req,res,next)=>{
    const phone=normalizePhone(req.body?.phone);
    if(!phone||req.body?.consent!==true)return res.status(400).json({error:'Enter your WhatsApp number with country code and explicitly accept the connection.'});
    try {res.json(await store.createLinkToken(req.user,phone));}catch(error){next(error);}
  });
  router.post('/disconnect',async(req,res,next)=>{try{await store.revoke(req.user);res.json({linked:false});}catch(error){next(error);}});
  return router;
}
