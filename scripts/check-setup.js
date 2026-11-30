import 'dotenv/config';
const env=process.env;
const report={
  database: Boolean(env.DATABASE_URL),
  twilioAccount: /^AC[a-f0-9]{32}$/i.test(env.TWILIO_ACCOUNT_SID||''),
  twilioToken: Boolean(env.TWILIO_AUTH_TOKEN),
  twilioSender: /^whatsapp:\+[1-9]\d{7,14}$/.test(env.TWILIO_WHATSAPP_FROM||''),
  publicWebhook: /^https:\/\//.test(env.PUBLIC_BASE_URL||''),
  transcription: env.SPEECH_STT_PROVIDER==='groq'?Boolean(env.GROQ_API_KEY):Boolean(env.SARVAM_API_KEY),
  voiceReplies: env.WHATSAPP_TTS_ENABLED==='true'&&(env.SPEECH_TTS_PROVIDER==='openai'?Boolean(env.WHATSAPP_TTS_API_KEY&&env.WHATSAPP_TTS_MODEL):Boolean(env.SARVAM_API_KEY)),
  aiIntentOptional: Boolean(env.OPENROUTER_API_KEY),
  whatsappEnabled: env.WHATSAPP_ENABLED==='true'
};
for(const [name,configured] of Object.entries(report))console.log(`${configured?'READY':'MISSING'} ${name}`);
console.log('This checks configuration presence only. It does not validate provider accounts or send messages.');
