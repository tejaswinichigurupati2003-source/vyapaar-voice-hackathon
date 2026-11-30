const day=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
export function summarizeToday(operations,now=new Date()) {
  const summary={creditMinor:0,paymentsMinor:0,expensesMinor:0,entries:0,date:day(now),timeZone:'Asia/Kolkata'};
  for(const op of operations){
    if(op.state!=='completed'||day(op.created_at)!==summary.date)continue;
    summary.entries++;
    const amount=Number(op.intent?.amountMinor)||0;
    if(op.type==='record_credit')summary.creditMinor+=amount;
    if(op.type==='record_payment_received')summary.paymentsMinor+=amount;
    if(op.type==='record_expense')summary.expensesMinor+=amount;
  }
  return summary;
}
export function customerHistory(customer,operations){
  let balance=Number(customer.balance_minor);
  const entries=operations.filter(op=>op.state==='completed'&&['record_credit','record_payment_received'].includes(op.type)&&op.intent?.customerName?.toLowerCase()===customer.name.toLowerCase()).slice(0,50).map(op=>{
    const amount=Number(op.intent.amountMinor),entry={id:op.id,type:op.type,amountMinor:amount,balanceAfterMinor:balance,createdAt:op.created_at};
    balance-=op.type==='record_credit'?amount:-amount;
    return entry;
  });
  return {customer:{id:customer.id,name:customer.name,balanceMinor:Number(customer.balance_minor)},entries,openingBalanceMinor:balance};
}
export async function loadToday(query,merchantId){
  const result=await query(`SELECT type,state,intent,created_at FROM operations
    WHERE merchant_id=$1 AND state='completed'
    AND created_at >= (date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
    AND created_at < ((date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '1 day') AT TIME ZONE 'Asia/Kolkata')`,[merchantId]);
  return summarizeToday(result.rows);
}
export async function loadCustomerHistory(query,merchantId,customerId){
  // Fetch the balance and its entries in one database snapshot.
  const result=await query(`SELECT c.id,c.name,c.balance_minor,(
    SELECT coalesce(jsonb_agg(recent ORDER BY recent.created_at DESC,recent.id DESC),'[]'::jsonb) FROM (
      SELECT id,type,state,intent,created_at FROM operations WHERE merchant_id=$1 AND state='completed'
      AND type IN ('record_credit','record_payment_received') AND lower(intent->>'customerName')=lower(c.name)
      ORDER BY created_at DESC,id DESC LIMIT 50
    ) recent) AS operations FROM customers c WHERE c.merchant_id=$1 AND c.id=$2`,[merchantId,customerId]);
  if(!result.rowCount)return null;
  const customer=result.rows[0];
  return customerHistory(customer,customer.operations);
}
