import crypto from 'node:crypto';
import { equalSecret } from './security.js';
import { isUuid } from '../../services/business.js';

const permitted=link=>link&&['owner','manager'].includes(link.role);
const fresh=(payload,now)=>payload.timestamp*1000<=now+300000&&now-payload.timestamp*1000<23*3600000;
const reply=(message,extra={})=>({message,...extra});
export function createWhatsAppProcessor({store,providers,now=Date.now,logger=console}) {
  async function handle(job,transcript,transcriptionError,context) {
    const payload=job.payload, {link,user,business}=context;
    if(!fresh(payload,now()))return {skip:true};
    const text=payload.type==='text'?payload.text.trim():'';
    if(/^stop$/i.test(text)) {await context.unlink();return reply('WhatsApp is disconnected. No further business commands will be processed until you link again.');}
    if(/^link\b/i.test(text)) {
      const token=text.match(/^link ([a-f0-9]{64})$/i)?.[1];
      const linked=token&&await context.consumeLinkToken(token.toLowerCase());
      return reply(linked?'Your WhatsApp number is now connected. Send a short voice note or type a business command. Voice replies, when enabled, are AI-generated. Send STOP to disconnect.':'The link code is invalid, expired, or belongs to another number. Generate a new code in your signed-in workspace.');
    }
    if(!permitted(link))return reply('Connect this number from your signed-in Vyapaar Voice workspace first. Generate a link code, then send the LINK command here.');
    if(new Date(job.created_at).getTime()<new Date(link.created_at).getTime())return reply('This message arrived before your account was linked. Please send the command again.');
    const secureReply=(message,extra={})=>reply(message,{linkId:link.id,voice:payload.type==='audio',...extra});
    const button=payload.buttonId?.match(/^(confirm|cancel):([a-f0-9-]{36})$/i);
    const textConfirmation=text.match(/^(confirm|cancel)\s+([a-f0-9]{8})$/i);
    if(button||textConfirmation) {
      const action=(button||textConfirmation)[1].toLowerCase(), pending=link.pending;
      const matches=pending&&(button?isUuid(button[2])&&pending.draftId===button[2]:equalSecret(textConfirmation[2].toUpperCase(),pending.code));
      if(!matches||pending.expiresAt<now())return secureReply('That confirmation is expired or no longer current. Send the command again to review it.');
      if(action==='cancel') {await context.setPending(null);return secureReply('Cancelled. No entry was recorded.');}
      try {
        const result=await business.confirm(user,{draftId:pending.draftId,idempotencyKey:job.id});
        await context.setPending(null);return secureReply(result.message);
      }catch(error) {
        // Database errors must abort the transaction. Retrying a statement inside an
        // aborted PostgreSQL transaction would otherwise lose the reply checkpoint.
        if(!error.status)throw error;
        await context.setPending(null);return secureReply(error.message);
      }
    }
    if(/^(confirm|cancel|yes|haan|ha|हाँ|हां)$/i.test(text))return secureReply('Use the confirmation button, or reply with CONFIRM followed by the exact code shown with your command.');
    if(payload.type!=='text'&&payload.type!=='audio')return secureReply('Send a short voice note or text command. For example: Ramesh ka balance kitna hai.');
    if(transcriptionError)return secureReply('I could not transcribe that recording. No entry was made. Please send a shorter voice note or type the command.');
    const command=payload.type==='audio'?transcript:text;
    if(!command||command.length>600)return secureReply('Please send one clear command of up to 600 characters. No entry was made.');
    // A new command replaces the previous conversation's confirmation.
    await context.setPending(null);
    const result=await business.interpret(user,command);
    if(result.status==='confirmation_required') {
      const code=crypto.randomBytes(4).toString('hex').toUpperCase();
      const pending={draftId:result.draftId,code,expiresAt:now()+300000};
      await context.setPending(pending);
      return secureReply(`${payload.type==='audio'?`Heard: “${command}”\n\n`:''}${result.message}\n\nReview the details, then ${providers.supportsButtons===false?'reply': 'tap Confirm entry or reply'} CONFIRM ${code}. This expires in 5 minutes.`,{draftId:result.draftId});
    }
    return secureReply(result.message);
  }
  return {
    async runOnce() {
      const job=await store.claim();if(!job)return false;
      let heartbeat;
      try {
        heartbeat=setInterval(()=>store.heartbeat(job).catch(()=>{}),30000);heartbeat.unref?.();
        let transcript,transcriptionError=false;
        if(!job.outcome&&job.payload.type==='audio'&&fresh(job.payload,now())) {
          const linked=await store.lookup(job.sender);
          if(permitted(linked)&&new Date(job.created_at)>=new Date(linked.created_at)) {
            try {transcript=await providers.transcribe(await providers.downloadAudio(job.payload.mediaId));}
            catch(error) {if(error.retryable!==false)throw error;transcriptionError=true;}
          }
        }
        const outcome=job.outcome||await store.process(job,context=>handle(job,transcript,transcriptionError,context));
        const delivery={...job.delivery};
        const stillAuthorized=async()=>!outcome.linkId||(await store.lookup(job.sender))?.id===outcome.linkId;
        if(outcome.skip||!fresh(job.payload,now())||!await stillAuthorized()) {await store.finish(job);return true;}
        if(!delivery.textId) {
          const body=outcome.message+(outcome.voice?'\n\nVoice replies are AI-generated.':'');
          delivery.textId=outcome.draftId?await providers.sendConfirmation(job.sender,body,outcome.draftId):await providers.sendText(job.sender,body);
          await store.saveDelivery(job,delivery);
        }
        if(outcome.voice&&!delivery.audioId&&!delivery.voiceSkipped&&await stillAuthorized()) {
          try {
            if(!delivery.mediaId) {
              const audio=await providers.synthesize(outcome.message);
              if(audio) {delivery.mediaId=await providers.uploadAudio(audio);await store.saveDelivery(job,delivery);}
              else delivery.voiceSkipped=true;
            }
            if(delivery.mediaId&&await stillAuthorized())delivery.audioId=await providers.sendAudio(job.sender,delivery.mediaId);
          }catch(error) {
            if(error.retryable!==false)throw error;
            // The text reply was already sent. Keep it as an honest fallback.
            delivery.voiceSkipped=true;
            logger.warn('WhatsApp voice fallback',{jobId:job.id,reason:error.name});
          }
          await store.saveDelivery(job,delivery);
        }
        await store.finish(job);
      }catch(error) {
        logger.error('WhatsApp job failed',{jobId:job.id,attempt:job.attempts,reason:error.name});
        await store.retry(job,error);
      }finally {clearInterval(heartbeat);}
      return true;
    }
  };
}
