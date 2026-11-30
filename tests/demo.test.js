import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { createDemoApp } from '../demo-server.js';
import { parseIntent, validateMutation } from '../commands.js';

test('dashboard and customer history update after confirmation; stock example crosses the alert threshold',async t=>{
  const request=await client(t);
  const initial=(await request('/api/state')).data;assert.equal(initial.today.entries,0);
  const draft=(await request('/api/interpret',{transcript:'Ramesh ko 500 udhaar diya'})).data;
  assert.equal((await request('/api/state')).data.today.creditMinor,0);
  await request('/api/confirm',{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()});
  const state=(await request('/api/state')).data;assert.equal(state.today.creditMinor,50000);assert.equal(state.today.entries,1);
  const history=(await request('/api/customers/ramesh/history')).data;
  assert.equal(history.entries.length,1);assert.equal(history.entries[0].balanceAfterMinor,550000);assert.equal(history.openingBalanceMinor,500000);
  assert.equal((await request('/api/customers/missing/history')).status,404);
  const stock=(await request('/api/interpret',{transcript:'Remove 12 blouses'})).data;
  await request('/api/confirm',{draftId:stock.draftId,idempotencyKey:crypto.randomUUID()});
  assert.equal((await request('/api/state')).data.products.find(p=>p.name==='Blouse').stock,6);
});

test('guest demo serves the microphone module imported by its app script',async t=>{
  const app=express();app.use('/demo',createDemoApp({basePath:'/demo'}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}/demo/`;
  const script=await(await fetch(base+'app.js')).text();
  const modulePath=script.match(/from ['"](.\/voice-recorder.js)['"]/)[1];
  const response=await fetch(new URL(modulePath,base+'app.js'));
  assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/javascript/);
  assert.match(await response.text(),/export function createVoiceRecorder/);
});

async function client(t) {
  const server=createDemoApp().listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url=`http://127.0.0.1:${server.address().port}`;
  let cookie='';
  const request=async(route,body)=>{
    const response=await fetch(url+route,{method:body===undefined?'GET':'POST',headers:{cookie,...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    return {status:response.status,data:await response.json()};
  };
  await request('/api/auth/me');
  return request;
}
test('review has no side effects; confirmation uses the stored amount',async t=>{
  const request=await client(t);
  const draft=(await request('/api/interpret',{transcript:'Ramesh ko 500 udhaar diya'})).data;
  assert.equal(draft.status,'confirmation_required');
  assert.equal((await request('/api/state')).data.customers[0].balance_minor,500000);
  const confirm={draftId:draft.draftId,idempotencyKey:crypto.randomUUID(),intent:{type:'record_credit',amountMinor:99999999}};
  assert.equal((await request('/api/confirm',confirm)).status,200);
  const state=(await request('/api/state')).data;
  assert.equal(state.customers[0].balance_minor,550000);
  assert.equal(state.operations.length,1);
});
test('concurrent retries record a single operation; consumed drafts cannot be replayed',async t=>{
  const request=await client(t);
  const draft=(await request('/api/interpret',{transcript:'700 auto expense'})).data;
  const body={draftId:draft.draftId,idempotencyKey:crypto.randomUUID()};
  const responses=await Promise.all([request('/api/confirm',body),request('/api/confirm',body)]);
  assert.deepEqual(responses[0].data,responses[1].data);
  assert.equal((await request('/api/state')).data.operations.length,1);
  assert.equal((await request('/api/confirm',{...body,idempotencyKey:crypto.randomUUID()})).status,409);
});
test('read-only balance and inventory queries do not add entries',async t=>{
  const request=await client(t);
  assert.match((await request('/api/interpret',{transcript:'Ramesh ka balance kitna hai'})).data.message,/5,000/);
  assert.match((await request('/api/interpret',{transcript:'Show shirt stock'})).data.message,/42/);
  assert.equal((await request('/api/state')).data.operations.length,0);
});
test('high-risk requests remain pending and cannot be confirmed',async t=>{
  const request=await client(t);
  const result=(await request('/api/interpret',{transcript:'Refund Ramesh balance 2000'})).data;
  assert.equal(result.status,'pending_approval');
  assert.equal((await request('/api/confirm',{intent:result.intent,idempotencyKey:crypto.randomUUID()})).status,409);
  assert.equal((await request('/api/state')).data.customers[0].balance_minor,500000);
});
test('stock limits and overpayments leave the ledger unchanged',async t=>{
  const request=await client(t);
  for(const transcript of ['Remove 100 shirts from stock','Ramesh se 6000 payment received']){
    const draft=(await request('/api/interpret',{transcript})).data;
    assert.equal(draft.status,'confirmation_required');
    assert.equal((await request('/api/confirm',{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()})).status,422);
  }
  const state=(await request('/api/state')).data;
  assert.equal(state.products[0].stock,42);assert.equal(state.customers[0].balance_minor,500000);assert.equal(state.operations.length,0);
});
test('sessions cannot confirm another browser’s draft; reset clears sample changes',async t=>{
  const first=await client(t);
  const draft=(await first('/api/interpret',{transcript:'700 expense'})).data;
  // A fresh browser on the same app gets its own isolated cookie session.
  const app=createDemoApp(), server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}`;
  const a=await fetch(base+'/api/interpret',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({transcript:'700 expense'})});
  const stored=await a.json();
  const b=await fetch(base+'/api/confirm',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({draftId:stored.draftId,idempotencyKey:crypto.randomUUID()})});
  assert.equal(b.status,409);
  await first('/api/confirm',{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()});
  await first('/api/demo/reset',{});
  assert.equal((await first('/api/state')).data.operations.length,0);
});
test('valid stock reduction, repayment, sale, and new customer credit',async t=>{
  const request=await client(t);
  for(const transcript of ['Remove 2 shirts from stock','Sita se 1000 payment received','Sold 3 blouses for 900','Anita ko 200 udhaar diya']){
    const draft=(await request('/api/interpret',{transcript})).data;
    assert.equal(draft.status,'confirmation_required',transcript);
    assert.equal((await request('/api/confirm',{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()})).status,200,transcript);
  }
  const state=(await request('/api/state')).data;
  assert.equal(state.products[0].stock,40);assert.equal(state.products[1].stock,15);
  assert.equal(state.customers.find(c=>c.name==='Sita').balance_minor,20000);
  assert.equal(state.customers.find(c=>c.name==='Anita').balance_minor,20000);
});
test('invalid, negative, ambiguous and oversized inputs never become a mutation',()=>{
  for(const transcript of ['-500 expense','500.50 expense','999999999 expense','500 and 700 expense','5 shirts'])assert.equal(validateMutation(parseIntent(transcript)),false,transcript);
  for(const intent of [{type:'record_expense',amountMinor:-100},{type:'adjust_inventory',quantity:-2,product:'Shirt'},{type:'delete',amountMinor:100},{type:'record_sale',amountMinor:100,quantity:2}])assert.equal(validateMutation({...intent,risk:'medium'}),false);
  assert.equal(parseIntent('5,000 expense').amountMinor,500000);
});

test('mounted judge demo works without login and isolates two visitors',async t=>{
  const app=express();app.use('/demo',createDemoApp({basePath:'/demo',publicOrigin:'https://judges.example'}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}/demo`;
  const page=await fetch(base+'/');assert.equal(page.status,200);
  const html=await page.text();assert.match(html,/auth-screen hidden" hidden inert/);assert.match(html,/src="\/demo\/app.js"/);
  assert.match(html,/<body data-mode="guest">/);
  assert.match(html,/<section id="whatsappCard" class="whatsapp-card" hidden inert>/);
  assert.doesNotMatch(html,/Checking setup/);
  assert.match(html,/id="startWorkspaceLink" class="primary workspace-entry" href="\/workspace">Use your own data<\/a>/);
  assert.equal((await fetch(base+'/app.js')).status,200);
  const config=await fetch(base+'/api/config');assert.equal((await config.json()).demo,true);
  const first=await fetch(base+'/api/state'),cookie=first.headers.get('set-cookie').split(';')[0];
  assert.match(first.headers.get('set-cookie'),/Path=\/demo/);
  const send=async(route,body,origin='https://judges.example')=>fetch(base+route,{method:'POST',headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify(body)});
  const draft=await (await send('/api/interpret',{transcript:'Ramesh ko 500 udhaar diya'})).json();
  assert.equal((await send('/api/confirm',{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()})).status,200);
  const own=await (await fetch(base+'/api/state',{headers:{cookie}})).json();
  const other=await (await fetch(base+'/api/state')).json();
  assert.equal(own.customers[0].balance_minor,550000);assert.equal(other.customers[0].balance_minor,500000);
  assert.equal((await send('/api/interpret',{transcript:'700 expense'},'https://untrusted.example')).status,403);
  assert.equal((await send('/api/auth/register',{})).status,404);
  assert.equal((await fetch(base+'/api/whatsapp/status')).status,404);
});
