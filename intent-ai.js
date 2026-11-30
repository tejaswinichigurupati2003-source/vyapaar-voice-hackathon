const allowedTypes = new Set(['get_balance', 'get_stock', 'record_credit', 'record_payment_received', 'record_expense', 'record_sale', 'adjust_inventory', 'high_risk_request', 'needs_clarification', 'unknown']);

const schema = {
  name: 'business_operation_intent',
  strict: true,
  schema: {
    type: 'object', additionalProperties: false,
    properties: {
      type: { type: 'string', enum: [...allowedTypes] },
      customerName: { type: ['string', 'null'] },
      product: { type: ['string', 'null'] },
      amountRupees: { type: ['integer', 'null'], minimum: 1 },
      quantity: { type: ['integer', 'null'], minimum: 1 },
      risk: { type: 'string', enum: ['low', 'medium', 'high', 'none'] },
      missingFields: { type: 'array', items: { type: 'string', enum: ['amount', 'customerName', 'product', 'quantity'] }, maxItems: 4 }
    },
    required: ['type', 'customerName', 'product', 'amountRupees', 'quantity', 'risk', 'missingFields']
  }
};

function cleanName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed && trimmed.length <= 100 ? trimmed : null;
}

export function validateIntent(candidate) {
  if (!candidate || !allowedTypes.has(candidate.type)) return null;
  const intent = {
    type: candidate.type,
    customerName: cleanName(candidate.customerName),
    product: cleanName(candidate.product),
    amountMinor: Number.isInteger(candidate.amountRupees) ? candidate.amountRupees * 100 : 0,
    quantity: Number.isInteger(candidate.quantity) ? candidate.quantity : 0,
    risk: candidate.risk,
    missingFields: Array.isArray(candidate.missingFields) ? candidate.missingFields.filter((field) => ['amount', 'customerName', 'product', 'quantity'].includes(field)) : []
  };
  if (['record_credit', 'record_payment_received'].includes(intent.type) && (!intent.customerName || !intent.amountMinor)) {
    return { ...intent, type: 'needs_clarification', risk: 'none', missingFields: [...new Set([...intent.missingFields, ...(!intent.customerName ? ['customerName'] : []), ...(!intent.amountMinor ? ['amount'] : [])])] };
  }
  const contracts = {
    get_balance: () => intent.customerName && intent.risk === 'low',
    get_stock: () => intent.risk === 'low',
    record_credit: () => intent.customerName && intent.amountMinor > 0 && intent.risk === 'medium',
    record_payment_received: () => intent.customerName && intent.amountMinor > 0 && intent.risk === 'medium',
    record_expense: () => intent.amountMinor > 0 && intent.risk === 'medium',
    record_sale: () => intent.amountMinor > 0 && intent.risk === 'medium',
    adjust_inventory: () => intent.product && intent.quantity > 0 && intent.risk === 'medium',
    high_risk_request: () => intent.risk === 'high',
    needs_clarification: () => intent.risk === 'none' && intent.missingFields.length > 0,
    unknown: () => intent.risk === 'none'
  };
  return contracts[intent.type]?.() ? intent : null;
}

export async function extractIntentWithOpenRouter({ transcript, customers, products }) {
  if (!process.env.OPENROUTER_API_KEY) return null;
  const baseRequest = {
    model: process.env.OPENROUTER_MODEL || 'google/gemini-3.8-flash',
    temperature: 0,
    max_tokens: 300,
    response_format: { type: 'json_schema', json_schema: schema },
    messages: [
      {
        role: 'system',
        content: `Extract exactly one business intent from a merchant's transcript. Return raw JSON matching the schema: no Markdown, no prose. Do not invent numbers, customers, products, or authority. Keep names exactly as spoken. Known customers: ${customers.join(', ') || '(none)'}. Known products: ${products.join(', ') || '(none)'}. A new customer is allowed only for record_credit and only if clearly named. Refunds, transfers, exports, bank changes, deletions, and write-offs are high_risk_request. Read-only balance/stock questions are low risk. All ordinary writes are medium risk. If a required field is missing, use needs_clarification, retain known fields, set risk to none, and list missingFields. For example, a repayment without an amount must have missingFields ["amount"].`
      },
      { role: 'user', content: transcript }
    ]
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const request = structuredClone(baseRequest);
    if (attempt) request.messages[0].content += ' Your prior response was unusable. Reply with the raw JSON object only, starting with { and ending with }.';
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json', 'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000', 'X-Title': 'Vyapaar Voice' }, body: JSON.stringify(request)
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || 'Intent extraction provider failed.');
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') continue;
    try {
      const intent = validateIntent(JSON.parse(content));
      if (intent) return intent;
    } catch { /* Retry once; never recover JSON from prose for a financial command. */ }
  }
  throw new Error('Intent extraction did not return a valid structured operation after retry.');
}
