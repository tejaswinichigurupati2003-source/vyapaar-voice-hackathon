import 'dotenv/config';
import { setTimeout as delay } from 'node:timers/promises';
import { pool,query,transaction } from '../db.js';
import { whatsappConfig } from '../integrations/whatsapp/config.js';
import { createWhatsAppStore } from '../integrations/whatsapp/store.js';
import { createProviders } from '../integrations/whatsapp/providers.js';
import { createTwilioProviders } from '../integrations/whatsapp/twilio.js';
import { createSpeechProviders } from '../services/speech.js';
import { createWhatsAppProcessor } from '../integrations/whatsapp/processor.js';

const config=whatsappConfig();
if(!config.enabled)throw new Error('Set WHATSAPP_ENABLED=true and configure .env before starting the worker.');
const store=createWhatsAppStore({query,transaction});
const transport=config.provider==='twilio'?createTwilioProviders(config,{store}):createProviders(config);
const processor=createWhatsAppProcessor({store,providers:{...transport,...createSpeechProviders(config)}});
let stopping=false;
process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
console.log('WhatsApp worker started. Press Ctrl+C to finish the current job and stop.');
try {
  while(!stopping) {
    try {if(!await processor.runOnce())await delay(1000);}
    catch(error) {console.error('WhatsApp worker storage error',{reason:error.name});await delay(5000);}
  }
}finally {await pool.end();}
