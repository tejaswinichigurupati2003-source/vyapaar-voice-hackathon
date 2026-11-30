import {setTimeout as delay} from 'node:timers/promises';
import {createWhatsAppProcessor} from '../integrations/whatsapp/processor.js';
import {createProviders} from '../integrations/whatsapp/providers.js';
import {createTwilioProviders} from '../integrations/whatsapp/twilio.js';
import {createSpeechProviders} from './speech.js';

export function backgroundWorker({store,config,query}) {
  const transport=config.provider==='twilio'?createTwilioProviders(config,{store}):createProviders(config);
  const processor=createWhatsAppProcessor({store,providers:{...transport,...createSpeechProviders(config)}});
  return async()=>{
    const deadline=Date.now()+180000;
    let processed=0;
    while(Date.now()<deadline&&processed<5) {
      if(await processor.runOnce()){processed++;continue;}
      const pending=await query("SELECT min(available_at) ready FROM whatsapp_jobs WHERE status='queued'");
      const ready=pending.rows[0]?.ready;
      if(!ready)break;
      const wait=Math.max(1000,new Date(ready).getTime()-Date.now());
      if(wait>30000||Date.now()+wait+45000>deadline)break;
      await delay(wait);
    }
    return processed;
  };
}
