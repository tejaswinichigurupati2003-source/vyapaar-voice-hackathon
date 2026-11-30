import { ProviderError,isOggOpus,boundedBytes,fetchSafe } from '../integrations/whatsapp/providers.js';

export function createSpeechProviders(config,{fetchImpl=fetch}={}) {
  return {
    async transcribe({buffer,mimeType}) {
      const sarvam=config.sttProvider==='sarvam',key=sarvam?config.sarvamKey:config.groqKey;
      if(!key)throw new ProviderError('Speech transcription is not configured',422);
      const extension=({'audio/ogg':'ogg','audio/mp4':'m4a','audio/mpeg':'mp3','audio/aac':'aac','audio/amr':'amr'})[mimeType.split(';')[0]]||'webm';
      const form=new FormData();form.append('file',new Blob([buffer],{type:mimeType}),`voice.${extension}`);
      form.append('model',sarvam?config.sarvamSttModel:config.sttModel);
      if(sarvam){form.append('mode','translit');form.append('language_code','unknown');}
      else {form.append('temperature','0');form.append('prompt','Indian business ledger. Preserve customer names, product names, numbers and Indian language words exactly.');}
      const response=await fetchSafe(fetchImpl,sarvam?'https://api.sarvam.ai/speech-to-text':'https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:sarvam?{'api-subscription-key':key}:{Authorization:`Bearer ${key}`},body:form},'Speech transcription');
      const payload=await response.json(),text=sarvam?payload.transcript:payload.text;
      if(typeof text!=='string'||!text.trim()||text.length>600)throw new ProviderError('Audio needs a shorter clear command',422);
      return text.trim();
    },
    async synthesize(text) {
      if(!config.ttsEnabled)return null;
      const sarvam=config.ttsProvider==='sarvam', key=sarvam?config.sarvamKey:config.ttsKey;
      if(!key)throw new ProviderError('Voice replies are not configured',422);
      const body=sarvam?{text:text.slice(0,2500),language_code:config.speechLanguage,model:config.sarvamTtsModel,speaker:config.sarvamSpeaker,output_audio_codec:'opus',speech_sample_rate:24000}:{model:config.ttsModel,voice:config.ttsVoice,input:text.slice(0,2500),response_format:'opus'};
      const response=await fetchSafe(fetchImpl,sarvam?'https://api.sarvam.ai/text-to-speech':'https://api.openai.com/v1/audio/speech',{method:'POST',headers:{'Content-Type':'application/json',...(sarvam?{'api-subscription-key':key}:{Authorization:`Bearer ${key}`})},body:JSON.stringify(body)},'Speech synthesis');
      let audio;
      if(sarvam){const payload=await response.json();if(!Array.isArray(payload.audios)||payload.audios.length!==1||typeof payload.audios[0]!=='string')throw new ProviderError('Invalid speech response',502);audio=Buffer.from(payload.audios[0],'base64');}
      else audio=await boundedBytes(response);
      if(audio.length>10*1024*1024||!isOggOpus(audio))throw new ProviderError('Voice provider did not return Ogg Opus',422);
      return audio;
    }
  };
}
