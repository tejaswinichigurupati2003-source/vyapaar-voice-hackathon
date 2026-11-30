import crypto from 'node:crypto';

export const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
export function equalSecret(left,right) {
  if(typeof left!=='string'||typeof right!=='string'||!right) return false;
  const a=Buffer.from(left), b=Buffer.from(right);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
export function validSignature(body,signature,secret) {
  return Buffer.isBuffer(body)&&Boolean(secret)&&equalSecret(signature,`sha256=${crypto.createHmac('sha256',secret).update(body).digest('hex')}`);
}
export function normalizePhone(value) {
  const number=String(value||'').replace(/^\+/,'');
  return /^[1-9]\d{7,14}$/.test(number)?number:null;
}
export function parseEnvelope(body,phoneNumberId) {
  const messages=[], receipts=[];
  if(body?.object!=='whatsapp_business_account')return {messages,receipts};
  for(const entry of body.entry||[])for(const change of entry.changes||[]) {
    const value=change.value;
    if(change.field!=='messages'||value?.messaging_product!=='whatsapp'||value.metadata?.phone_number_id!==phoneNumberId)continue;
    for(const message of value.messages||[]) {
      const sender=normalizePhone(message.from), timestamp=Number(message.timestamp);
      if(!sender||typeof message.id!=='string'||message.id.length>512||!Number.isSafeInteger(timestamp)||timestamp<=0)continue;
      const item={messageId:message.id,sender,timestamp,type:message.type};
      if(message.type==='text')item.text=String(message.text?.body||'').slice(0,4096);
      else if(message.type==='audio'&&/^\d{1,100}$/.test(message.audio?.id||''))item.mediaId=message.audio.id;
      else if(message.type==='interactive'&&message.interactive?.type==='button_reply')item.buttonId=String(message.interactive.button_reply?.id||'').slice(0,100);
      else item.type='unsupported';
      messages.push(item);
    }
    for(const receipt of value.statuses||[])if(typeof receipt.id==='string'&&['sent','delivered','read','failed'].includes(receipt.status))receipts.push({id:receipt.id,status:receipt.status,timestamp:Number(receipt.timestamp)||0});
  }
  return {messages,receipts};
}
