import { parseIntent, describe, validateMutation, money } from '../commands.js';
import { extractIntentWithOpenRouter } from '../intent-ai.js';
export const failure=(message,status=422)=>Object.assign(new Error(message),{status});
export const isUuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export async function audit(client,user,action,detail) { await client.query('INSERT INTO audit_events(merchant_id,actor_id,action,detail) VALUES($1,$2,$3,$4)',[user.merchantId,user.id,action,JSON.stringify(detail)]); }
export function createBusinessService({query,transaction,extractIntent=extractIntentWithOpenRouter}) {
  async function interpret(user,raw) {
    const transcript=String(raw||'').trim();
    if(!transcript||transcript.length>600)throw failure('A command of up to 600 characters is required.',400);
    const [customerRows,productRows]=await Promise.all([
      query('SELECT name FROM customers WHERE merchant_id=$1 ORDER BY name',[user.merchantId]),
      query('SELECT name FROM products WHERE merchant_id=$1 ORDER BY name',[user.merchantId])
    ]);
    // The deterministic parser remains a safe fallback during provider outages or local development.
    let intent=parseIntent(transcript), analysisSource='deterministic_fallback';
    try {
      const aiIntent=await extractIntent({transcript,customers:customerRows.rows.map(r=>r.name),products:productRows.rows.map(r=>r.name)});
      if(aiIntent && intent.type!=='high_risk_request'){intent=aiIntent;analysisSource='openrouter';}
    } catch(error) { console.warn('OpenRouter intent extraction failed; using deterministic fallback:',error.message); }
    if(intent.type==='get_balance'){const r=await query('SELECT name,balance_minor FROM customers WHERE merchant_id=$1 AND lower(name)=lower($2)',[user.merchantId,intent.customerName]);return ({status:'completed',risk:'low',intent,analysisSource,message:r.rowCount?`${r.rows[0].name} se ${money(r.rows[0].balance_minor)} lena baki hai.`:'Customer not found.'});}
    if(intent.type==='get_stock'){const r=await query(intent.product?'SELECT name,stock,unit FROM products WHERE merchant_id=$1 AND name=$2':'SELECT name,stock,unit FROM products WHERE merchant_id=$1 ORDER BY name',intent.product?[user.merchantId,intent.product]:[user.merchantId]);return ({status:'completed',risk:'low',intent,analysisSource,message:r.rows.map(p=>`${p.name}: ${p.stock} ${p.unit}`).join('. ')||'Product not found.'});}
    if(intent.type==='high_risk_request'){const op=await transaction(async c=>{const r=await c.query('INSERT INTO operations(merchant_id,initiated_by,type,intent,transcript,state) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,state,created_at',[user.merchantId,user.id,intent.type,JSON.stringify(intent),transcript,'pending_approval']);await audit(c,user,'approval_requested',{operationId:r.rows[0].id,intent});return r.rows[0];});return ({status:'pending_approval',risk:'high',intent,analysisSource,message:describe(intent),operation:op});}
    if (!validateMutation(intent)) return ({status:'needs_clarification',risk:'none',intent,analysisSource,message:describe(intent)});
    const draft=await query('INSERT INTO confirmation_drafts(merchant_id,user_id,intent,transcript) VALUES($1,$2,$3,$4) RETURNING id',[user.merchantId,user.id,JSON.stringify(intent),transcript]);
    return ({status:'confirmation_required',risk:intent.risk,intent,analysisSource,draftId:draft.rows[0].id,message:describe(intent)});

  }
  async function confirm(user,{draftId,idempotencyKey}={}) {
    if(!isUuid(draftId)||!isUuid(idempotencyKey))throw failure('A confirmation draft and valid retry key are required.',400);
    const response=await transaction(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[user.merchantId+':'+idempotencyKey]);
      const prior=await c.query('SELECT response FROM idempotency_keys WHERE merchant_id=$1 AND key=$2',[user.merchantId,idempotencyKey]);
      if(prior.rowCount){if(prior.rows[0].response.draftId!==draftId)throw Object.assign(new Error('This retry key belongs to another command.'),{status:409});return prior.rows[0].response;}
      const drafts=await c.query('SELECT intent,transcript,expires_at,consumed_at FROM confirmation_drafts WHERE id=$1 AND merchant_id=$2 AND user_id=$3 FOR UPDATE',[draftId,user.merchantId,user.id]);
      const draft=drafts.rows[0];
      if(!draft||draft.consumed_at||new Date(draft.expires_at).getTime()<Date.now())throw Object.assign(new Error('Confirmation expired or was already used. Check the command again.'),{status:409});
      const {intent,transcript}=draft;
      if(!validateMutation(intent))throw Object.assign(new Error('The command does not meet validation rules.'),{status:422});
      if(intent.type==='record_credit'||intent.type==='record_payment_received'){
        // Serialize customer creation and balance changes, including differently cased names.
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[user.merchantId+':customer:'+intent.customerName.toLowerCase()]);
        let customer=await c.query('SELECT id,balance_minor FROM customers WHERE merchant_id=$1 AND lower(name)=lower($2) FOR UPDATE',[user.merchantId,intent.customerName]);
        if(!customer.rowCount&&intent.type==='record_credit')customer=await c.query('INSERT INTO customers(merchant_id,name,balance_minor) VALUES($1,$2,0) RETURNING id,balance_minor',[user.merchantId,intent.customerName]);
        if(!customer.rowCount)throw Object.assign(new Error('Customer was not found.'),{status:422});
        if(intent.type==='record_payment_received'&&intent.amountMinor>Number(customer.rows[0].balance_minor))throw Object.assign(new Error('Payment exceeds the outstanding balance. Check the amount.'),{status:422});
        const balance=Number(customer.rows[0].balance_minor)+(intent.type==='record_credit'?intent.amountMinor:-intent.amountMinor);
        await c.query('UPDATE customers SET balance_minor=$1 WHERE id=$2',[balance,customer.rows[0].id]);
      }
      if(intent.type==='adjust_inventory'||(intent.type==='record_sale'&&intent.quantity&&intent.product)){
        const product=await c.query('SELECT id,stock,unit FROM products WHERE merchant_id=$1 AND name=$2 FOR UPDATE',[user.merchantId,intent.product]);
        if(!product.rowCount)throw Object.assign(new Error('Product was not found.'),{status:422});
        if(product.rows[0].stock<intent.quantity)throw Object.assign(new Error(`Only ${product.rows[0].stock} ${product.rows[0].unit} are in stock.`),{status:422});
        await c.query('UPDATE products SET stock=stock-$1 WHERE id=$2',[intent.quantity,product.rows[0].id]);
      }
      const operation=(await c.query('INSERT INTO operations(merchant_id,initiated_by,type,intent,transcript,state) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,type,state,created_at',[user.merchantId,user.id,intent.type,JSON.stringify(intent),transcript,'completed'])).rows[0];
      const result={status:'completed',draftId,operation,message:'Verified and recorded successfully.'};
      await c.query('UPDATE confirmation_drafts SET consumed_at=now() WHERE id=$1',[draftId]);
      await audit(c,user,'operation_completed',{operationId:operation.id,intent});
      await c.query('INSERT INTO idempotency_keys(merchant_id,key,response) VALUES($1,$2,$3)',[user.merchantId,idempotencyKey,JSON.stringify(result)]);
      return result;
    });

    return response;
  }
  return {interpret,confirm};
}
