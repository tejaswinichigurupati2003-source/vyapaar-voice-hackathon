export function whatsappConfig(env=process.env) {
  const config={
    enabled:env.WHATSAPP_ENABLED==='true',
    provider:env.WHATSAPP_PROVIDER||'twilio',
    publicBaseUrl:(env.VERCEL_PROJECT_PRODUCTION_URL?`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`:env.PUBLIC_BASE_URL||'').replace(/\/$/,''),
    twilioAccountSid:env.TWILIO_ACCOUNT_SID||'',twilioAuthToken:env.TWILIO_AUTH_TOKEN||'',
    twilioFrom:env.TWILIO_WHATSAPP_FROM||'',
    sttProvider:env.SPEECH_STT_PROVIDER||'sarvam',ttsProvider:env.SPEECH_TTS_PROVIDER||'sarvam',
    sarvamKey:env.SARVAM_API_KEY||'',sarvamSttModel:env.SARVAM_STT_MODEL||'saaras:v4',
    sarvamTtsModel:env.SARVAM_TTS_MODEL||'bulbul:v3',sarvamSpeaker:env.SARVAM_TTS_SPEAKER||'shubh',
    speechLanguage:env.SPEECH_LANGUAGE||'en-IN',
    appSecret:env.WHATSAPP_APP_SECRET||'',verifyToken:env.WHATSAPP_VERIFY_TOKEN||'',
    accessToken:env.WHATSAPP_ACCESS_TOKEN||'',phoneNumberId:env.WHATSAPP_PHONE_NUMBER_ID||'',
    apiVersion:env.WHATSAPP_GRAPH_VERSION||'v25.0',
    groqKey:env.GROQ_API_KEY||'',sttModel:env.GROQ_STT_MODEL||'whisper-large-v3',
    ttsKey:env.WHATSAPP_TTS_API_KEY||'',ttsModel:env.WHATSAPP_TTS_MODEL||'',
    ttsVoice:env.WHATSAPP_TTS_VOICE||'coral',
    ttsEnabled:env.WHATSAPP_TTS_ENABLED==='true'
  };
  if(config.enabled) {
    if(!['twilio','meta'].includes(config.provider))throw new Error('WHATSAPP_PROVIDER must be twilio or meta.');
    const required=config.provider==='twilio'?['twilioAccountSid','twilioAuthToken','twilioFrom','publicBaseUrl']:['appSecret','verifyToken','accessToken','phoneNumberId'];
    for(const key of required)if(!config[key])throw new Error(`WhatsApp configuration is missing ${key}. See .env.example.`);
    if(config.provider==='twilio') {
      if(!/^AC[a-f0-9]{32}$/i.test(config.twilioAccountSid)||!/^whatsapp:\+[1-9]\d{7,14}$/.test(config.twilioFrom))throw new Error('Invalid Twilio account SID or WhatsApp sender.');
      let url;try{url=new URL(config.publicBaseUrl);}catch{throw new Error('PUBLIC_BASE_URL must be an HTTPS origin.');}
      if(url.protocol!=='https:'||url.pathname!=='/'||url.search||url.hash||url.username||url.password)throw new Error('PUBLIC_BASE_URL must be an HTTPS origin without paths or credentials.');
    }else if(!/^\d+$/.test(config.phoneNumberId)||!/^v\d+\.0$/.test(config.apiVersion))throw new Error('Invalid WhatsApp phone number ID or Graph API version.');
    if(!['groq','sarvam'].includes(config.sttProvider)||!['sarvam','openai'].includes(config.ttsProvider))throw new Error('Unsupported speech provider.');
    if(config.ttsEnabled&&config.ttsProvider==='openai'&&(!config.ttsKey||!config.ttsModel))throw new Error('OpenAI voice replies require WHATSAPP_TTS_API_KEY and WHATSAPP_TTS_MODEL.');
    if(config.ttsEnabled&&config.ttsProvider==='sarvam'&&!config.sarvamKey)throw new Error('Sarvam voice replies require SARVAM_API_KEY.');
  }
  return config;
}
