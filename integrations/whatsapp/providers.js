const maxAudioBytes=10*1024*1024;
export class ProviderError extends Error {
  constructor(service,status=0) { super(`${service} request failed (${status||'network'}).`);this.statusCode=status;this.retryable=!status||status===408||status===429||status>=500; }
}
export async function boundedBytes(response,limit=maxAudioBytes) {
  if(Number(response.headers.get('content-length'))>limit) {await response.body?.cancel();throw new ProviderError('Audio is too large',413);}
  const chunks=[];let size=0;
  for await(const chunk of response.body) {size+=chunk.length;if(size>limit)throw new ProviderError('Audio is too large',413);chunks.push(chunk);}
  return Buffer.concat(chunks);
}
export function isOggOpus(buffer) {
  return buffer.length>32&&buffer.subarray(0,4).toString()==='OggS'&&buffer.subarray(0,256).includes(Buffer.from('OpusHead'));
}
export async function fetchSafe(fetchImpl,url,options,service) {
  let response;
  try{response=await fetchImpl(url,{...options,redirect:'manual',signal:AbortSignal.timeout(30000)});}catch{throw new ProviderError(service);}
  if(!response.ok){await response.body?.cancel();throw new ProviderError(service,response.status);}
  return response;
}
export function createProviders(config,{fetchImpl=fetch}={}) {
  const graph=`https://graph.facebook.com/${config.apiVersion}`;
  async function fetchSafe(url,options,service) {
    let response;
    try {response=await fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(30000)});}
    catch {throw new ProviderError(service);}
    if(!response.ok) {await response.body?.cancel();throw new ProviderError(service,response.status);}
    return response;
  }
  const auth={Authorization:`Bearer ${config.accessToken}`};
  async function graphJson(endpoint,body) {
    const response=await fetchSafe(`${graph}/${endpoint}`,body?{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify(body)}:{headers:auth},'WhatsApp');
    try{return await response.json();}catch{throw new ProviderError('WhatsApp response',502);}
  }
  async function send(payload) {
    const result=await graphJson(`${config.phoneNumberId}/messages`,{messaging_product:'whatsapp',recipient_type:'individual',...payload});
    if(!result.messages?.[0]?.id)throw new ProviderError('WhatsApp response',502);
    return result.messages[0].id;
  }
  return {
    async downloadAudio(mediaId) {
      const meta=await graphJson(`${encodeURIComponent(mediaId)}?phone_number_id=${encodeURIComponent(config.phoneNumberId)}`);
      let url;try{url=new URL(meta.url);}catch{throw new ProviderError('Invalid audio URL',422);}
      // Never forward the Meta bearer token to arbitrary hosts or redirects.
      if(url.protocol!=='https:'||url.username||url.password||url.port||!(url.hostname==='lookaside.fbsbx.com'||url.hostname.endsWith('.fbsbx.com')||url.hostname.endsWith('.fbcdn.net')))throw new ProviderError('Untrusted audio URL',422);
      if(!/^audio\/(ogg|mpeg|mp4|aac|amr|webm)(?:;|$)/i.test(meta.mime_type||'')||Number(meta.file_size)>maxAudioBytes)throw new ProviderError('Unsupported audio',422);
      const response=await fetchSafe(url.href,{headers:auth},'WhatsApp audio download');
      const buffer=await boundedBytes(response);
      if(meta.sha256) {
        const {createHash}=await import('node:crypto');
        if(createHash('sha256').update(buffer).digest('hex')!==meta.sha256&&createHash('sha256').update(buffer).digest('base64')!==meta.sha256)throw new ProviderError('Audio integrity check',422);
      }
      return {buffer,mimeType:meta.mime_type};
    },
    async transcribe({buffer,mimeType}) {
      if(!config.groqKey)throw new ProviderError('Transcription is not configured',503);
      const form=new FormData(),extension=mimeType.includes('ogg')?'ogg':mimeType.includes('mp4')?'m4a':mimeType.includes('mpeg')?'mp3':'webm';
      form.append('file',new Blob([buffer],{type:mimeType}),`voice.${extension}`);
      form.append('model',config.sttModel);form.append('temperature','0');
      form.append('prompt','Indian small-business ledger. Preserve customer names, product names, numbers, and Indian language words exactly.');
      const response=await fetchSafe('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:{Authorization:`Bearer ${config.groqKey}`},body:form},'Groq transcription');
      const payload=await response.json();
      if(typeof payload.text!=='string'||!payload.text.trim()||payload.text.length>600)throw new ProviderError('Audio needs a shorter clear command',422);
      return payload.text.trim();
    },
    async synthesize(text) {
      if(!config.ttsEnabled) return null;
      const response=await fetchSafe('https://api.openai.com/v1/audio/speech',{method:'POST',headers:{Authorization:`Bearer ${config.ttsKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:config.ttsModel,voice:config.ttsVoice,input:text.slice(0,3000),response_format:'opus'})},'Speech synthesis');
      const audio=await boundedBytes(response);
      if(!isOggOpus(audio))throw new ProviderError('Voice provider did not return Ogg Opus',422);
      return audio;
    },
    async uploadAudio(buffer) {
      if(!isOggOpus(buffer))throw new ProviderError('Invalid voice note',422);
      const form=new FormData();form.append('messaging_product','whatsapp');form.append('type','audio/ogg');form.append('file',new Blob([buffer],{type:'audio/ogg'}),'reply.ogg');
      const response=await fetchSafe(`${graph}/${config.phoneNumberId}/media`,{method:'POST',headers:auth,body:form},'WhatsApp media upload');
      const payload=await response.json();if(!payload.id)throw new ProviderError('Media upload response',502);return payload.id;
    },
    sendText:(to,text)=>send({to,type:'text',text:{body:text.slice(0,4096),preview_url:false}}),
    sendConfirmation:(to,text,draftId)=>send({to,type:'interactive',interactive:{type:'button',body:{text:text.slice(0,1024)},action:{buttons:[{type:'reply',reply:{id:`confirm:${draftId}`,title:'Confirm entry'}},{type:'reply',reply:{id:`cancel:${draftId}`,title:'Cancel'}}]}}}),
    sendAudio:(to,id)=>send({to,type:'audio',audio:{id,voice:true}})
  };
}
