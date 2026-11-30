import express from 'express';
import twilio from 'twilio';
import { normalizePhone } from './security.js';
import { ProviderError,boundedBytes,isOggOpus } from './providers.js';

export function createTwilioRouter({config,store,now=Date.now,onEnqueued=()=>{}}) {
  const router=express.Router();
  router.use(express.urlencoded({extended:false,limit:'64kb',parameterLimit:1000}));
  router.use((req,res,next)=>{
    if(!config.enabled||config.provider!=='twilio')return res.sendStatus(404);
    if(!req.is('application/x-www-form-urlencoded')||!twilio.validateRequest(config.twilioAuthToken,req.get('x-twilio-signature')||'',`${config.publicBaseUrl}${req.originalUrl}`,req.body||{}))return res.sendStatus(401);
    if(req.body.AccountSid!==config.twilioAccountSid)return res.sendStatus(403);
    next();
  });
  router.post('/whatsapp',async(req,res,next)=>{
    const body=req.body;
    if(body.To!==config.twilioFrom||!/^whatsapp:\+/.test(body.From||'')||!normalizePhone(body.From?.slice(9))||!/^(SM|MM)[a-f0-9]{32}$/i.test(body.MessageSid||''))return res.sendStatus(400);
    const item={messageId:`twilio:${body.MessageSid}`,sender:normalizePhone(body.From.slice(9)),timestamp:Math.floor(now()/1000),type:'text',text:String(body.Body||'').slice(0,4096)};
    if(Number(body.NumMedia)>0) {
      item.type=/^audio\//i.test(body.MediaContentType0||'')?'audio':'unsupported';
      if(item.type==='audio')item.mediaId=String(body.MediaUrl0||'');
    }
    try {await store.enqueue({messages:[item],receipts:[]});onEnqueued();res.type('text/xml').send('<Response/>');}catch(error){next(error);}
  });
  router.post('/status',async(req,res,next)=>{
    const status=req.body.MessageStatus==='undelivered'?'failed':req.body.MessageStatus;
    const receipts=['sent','delivered','read','failed'].includes(status)?[{id:req.body.MessageSid,status,timestamp:Math.floor(now()/1000)}]:[];
    try {await store.enqueue({messages:[],receipts});res.sendStatus(200);}catch(error){next(error);}
  });
  return router;
}

export function createTwilioProviders(config,{store,fetchImpl=fetch,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const root=`https://api.twilio.com/2010-04-01/Accounts/${config.twilioAccountSid}`;
  const authorization=`Basic ${Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64')}`;
  let nextSend=0;
  async function send(to,body) {
    // The Sandbox permits one message every three seconds. Run one worker.
    const pause=Math.max(0,nextSend-Date.now());if(pause)await wait(pause);nextSend=Date.now()+3100;
    const form=new URLSearchParams({From:config.twilioFrom,To:`whatsapp:+${to}`,StatusCallback:`${config.publicBaseUrl}/webhooks/twilio/status`,...body});
    let response;try{response=await fetchImpl(`${root}/Messages.json`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:authorization,'Content-Type':'application/x-www-form-urlencoded'},body:form});}catch{throw new ProviderError('Twilio send');}
    if(!response.ok)throw new ProviderError('Twilio send',response.status);
    const payload=await response.json();if(!payload.sid)throw new ProviderError('Twilio response',502);return payload.sid;
  }
  return {
    supportsButtons:false,
    async downloadAudio(mediaUrl) {
      let url;try{url=new URL(mediaUrl);}catch{throw new ProviderError('Invalid media URL',422);}
      const expected=new RegExp(`^/2010-04-01/Accounts/${config.twilioAccountSid}/Messages/(?:SM|MM)[a-f0-9]{32}/Media/ME[a-f0-9]{32}$`,'i');
      if(url.origin!=='https://api.twilio.com'||url.username||url.password||url.search||!expected.test(url.pathname))throw new ProviderError('Untrusted Twilio media URL',422);
      for(let hop=0;hop<4;hop++) {
        let response;try{response=await fetchImpl(url.href,{headers:url.hostname==='api.twilio.com'||url.hostname==='mms.twiliocdn.com'?{Authorization:authorization}:{},redirect:'manual',signal:AbortSignal.timeout(30000)});}catch{throw new ProviderError('Twilio audio download');}
        if([301,302,303,307,308].includes(response.status)) {
          const location=response.headers.get('location');await response.body?.cancel();
          if(!location)throw new ProviderError('Invalid media redirect',422);
          url=new URL(location,url);
          if(url.protocol!=='https:'||url.username||url.password||url.port||!(url.hostname==='mms.twiliocdn.com'||url.hostname.endsWith('.twiliocdn.com')||url.hostname.endsWith('.amazonaws.com')))throw new ProviderError('Untrusted media redirect',422);
          continue;
        }
        if(!response.ok)throw new ProviderError('Twilio audio download',response.status);
        const mimeType=(response.headers.get('content-type')||'').split(';')[0];
        if(!/^audio\/(ogg|opus|mpeg|mp3|mp4|aac|amr|webm|wav)$/.test(mimeType))throw new ProviderError('Unsupported voice recording',422);
        return {buffer:await boundedBytes(response),mimeType};
      }
      throw new ProviderError('Too many media redirects',422);
    },
    sendText:(to,text)=>send(to,{Body:text.slice(0,1600)}),
    sendConfirmation:(to,text)=>send(to,{Body:text.slice(0,1600)}),
    async uploadAudio(buffer) {
      if(!isOggOpus(buffer))throw new ProviderError('Invalid voice note',422);
      return store.createMedia(buffer,config.publicBaseUrl);
    },
    sendAudio:(to,mediaUrl)=>send(to,{MediaUrl:mediaUrl})
  };
}

export function createMediaRouter({store}) {
  const router=express.Router();
  router.get('/:id/:token/reply.ogg',async(req,res,next)=>{
    if(!/^[0-9a-f-]{36}$/i.test(req.params.id)||!/^[a-f0-9]{64}$/i.test(req.params.token))return res.sendStatus(404);
    try {
      const audio=await store.readMedia(req.params.id,req.params.token);
      if(!audio)return res.sendStatus(404);
      res.set({'Content-Type':'audio/ogg','Content-Length':String(audio.length),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).send(audio);
    }catch(error){next(error);}
  });
  return router;
}
