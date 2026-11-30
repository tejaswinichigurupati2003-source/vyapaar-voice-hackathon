export const money = (v) => new Intl.NumberFormat('en-IN', { style:'currency', currency:'INR', minimumFractionDigits:0, maximumFractionDigits:2 }).format(Number(v)/100);
export function validateMutation(intent) {
  if (!intent || intent.risk !== 'medium') return false;
  const amount = Number.isSafeInteger(intent.amountMinor) && intent.amountMinor > 0 && intent.amountMinor <= 1000000000;
  const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 100;
  const quantity = Number.isSafeInteger(intent.quantity) && intent.quantity > 0 && intent.quantity <= 1000000;
  switch (intent.type) {
    case 'record_credit': case 'record_payment_received': return amount && name(intent.customerName);
    case 'record_expense': return amount;
    case 'record_sale': return amount && ((!intent.quantity && !intent.product) || (quantity && name(intent.product)));
    case 'adjust_inventory': return quantity && name(intent.product);
    default: return false;
  }
}
function extractCustomerName(raw) {
  const source = String(raw).replace(/[₹,]/g, ' ').replace(/\s+/g, ' ').trim();
  const patterns = [
    /^([\p{L}][\p{L}\p{M}\s.'-]{1,48}?)\s+(?:(?:ji|जी)\s+)?(?:ko|को|से|se)(?:\s|$)/iu,
    /^([\p{L}][\p{L}\p{M}\s.'-]{1,48}?)\s+(?:ne|ने)(?:\s|$)/iu,
    /(?:from|for)\s+([\p{L}][\p{L}\p{M}\s.'-]{1,48}?)(?:\s+(?:ji|जी))?(?:\s|$)/iu,
    /^([\p{L}][\p{L}\p{M}\s.'-]{1,48}?)\s+(?:(?:ji|जी)\s+)?(?:ka|ki|ke|का|की|के)\s+(?:balance|due|बाकी)/iu
  ];
  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (match?.[1]) return match[1].trim().replace(/\s+/g, ' ');
  }
  return null;
}
export function parseIntent(raw) {
  const source=String(raw), t=source.toLowerCase().replace(/[₹,]/g,'').replace(/\s+/g,' ').trim();
  const customerName=extractCustomerName(source)||(/\bramesh\b/.test(t)?'Ramesh':/\bsita\b/.test(t)?'Sita':null);
  const quantity=Number((t.match(/\b(\d+)\s*(?:shirts?|pieces?|blouses?)\b/)||[])[1]||0);
  const product=/\bshirts?\b/.test(t)?'Shirt':/\bblouses?\b/.test(t)?'Blouse':null;
  const numbers=[...t.matchAll(/\b\d+\b/g)].filter(match=>!/^\s*(?:shirts?|pieces?|blouses?)\b/.test(t.slice(match.index+match[0].length)));
  const amount=Number(numbers[0]?.[0]||0);
  if(/(refund|transfer|bank|write.?off|delete|export)/.test(t))return{type:'high_risk_request',amountMinor:amount*100,customerName,risk:'high'};
  if(/-\s*\d|\d+\.\d+|\d{8,}/.test(t))return{type:'unknown',risk:'none'};
  if(/balance|due|बाकी/.test(t)&&customerName)return{type:'get_balance',customerName,risk:'low'};
  if(/stock|inventory/.test(t)&&!/(remove|deduct|gave|sold|sale)/.test(t))return{type:'get_stock',product,risk:'low'};
  if(/(chuka|chukaya|repaid|settled|paid back|चुका)/.test(t)&&customerName)return amount?{type:'record_payment_received',amountMinor:amount*100,customerName,risk:'medium'}:{type:'needs_clarification',customerName,risk:'none',missingFields:['amount']};
  if(numbers.length>1)return{type:'unknown',risk:'none'};
  if(/(udhaar|udhar|credit|lent|loan|उधार)/.test(t)&&amount&&customerName)return{type:'record_credit',amountMinor:amount*100,customerName,risk:'medium'};
  if(/(received|paid me|payment received)/.test(t)&&amount&&customerName)return{type:'record_payment_received',amountMinor:amount*100,customerName,risk:'medium'};
  if(/(expense|spent|kharcha)/.test(t)&&amount)return{type:'record_expense',amountMinor:amount*100,risk:'medium'};
  if(/(sale|sold)/.test(t)&&amount)return{type:'record_sale',amountMinor:amount*100,customerName,quantity,product,risk:'medium'};
  if(/gave|deduct|remove/.test(t)&&quantity&&product)return{type:'adjust_inventory',quantity,product,customerName,risk:'medium'};
  return{type:'unknown',risk:'none'};
}
export function describe(i){if(i.type==='record_credit')return`${i.customerName} ke naam ${money(i.amountMinor)} udhaar darj kar doon?`;if(i.type==='record_payment_received')return`${i.customerName} se ${money(i.amountMinor)} payment received mark kar doon?`;if(i.type==='record_expense')return`${money(i.amountMinor)} expense record kar doon?`;if(i.type==='record_sale')return`${i.customerName?`${i.customerName} ke liye `:''}${money(i.amountMinor)} sale record kar doon?`;if(i.type==='adjust_inventory')return`${i.product} ke ${i.quantity} pieces stock se nikaal doon?`;if(i.type==='high_risk_request')return`${i.amountMinor?money(i.amountMinor):'This'} action approval ke liye bhej diya hai. Voice se execute nahi hoga.`;if(i.type==='needs_clarification'&&i.missingFields?.includes('amount'))return`${i.customerName||'Customer'} ne kitna udhaar chukaya? Kripya rakam batayein.`;return'Mujhe amount, customer, ya product clearly samajh nahi aaya. Please repeat.';}
