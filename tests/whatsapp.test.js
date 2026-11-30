import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import dotenv from 'dotenv';
import express from 'express';
import twilio from 'twilio';
import {createWhatsAppStore} from '../integrations/whatsapp/store.js';
import {createWhatsAppProcessor} from '../integrations/whatsapp/processor.js';
import {createTwilioRouter,createTwilioProviders} from '../integrations/whatsapp/twilio.js';
import {createSpeechProviders} from '../services/speech.js';
import {createDemoApp} from '../demo-server.js';
import {seedStarterData} from '../services/onboarding.js';
import {createBusinessService} from '../services/business.js';
import {loadToday,loadCustomerHistory} from '../services/dashboard.js';

const root=path.resolve(import.meta.dirname,'..');
const local=await fs.readFile(path.join(root,'.env'),'utf8').then(dotenv.parse).catch(()=>({}));
let localDatabase=null;
try{const state=JSON.parse(await fs.readFile(path.join(root,'.local','database.json'),'utf8'));localDatabase=`postgresql://vyapaar:${state.password}@127.0.0.1:${state.port}/vyapaar_voice`;}catch{}
const databaseUrl=process.env.WHATSAPP_TEST_DATABASE_URL||localDatabase||(local.DATABASE_URL?.includes('@127.0.0.1:55432/')?local.DATABASE_URL:null);
const config={enabled:true,provider:'twilio',twilioAccountSid:'AC'+'a'.repeat(32),twilioAuthToken:'test-auth-token',twilioFrom:'whatsapp:+15551234567',publicBaseUrl:'https://test.example'};
const ogg=Buffer.concat([Buffer.from('OggS'),Buffer.alloc(24),Buffer.from('OpusHead'),Buffer.alloc(20)]);

test('Twilio verifies the exact public callback URL and all form fields',async t=>{
  const events=[],app=express();app.use('/webhooks/twilio',createTwilioRouter({config,store:{enqueue:async event=>events.push(event)}}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const body={AccountSid:config.twilioAccountSid,To:config.twilioFrom,From:'whatsapp:+919999999999',MessageSid:'SM'+'b'.repeat(32),NumMedia:'0',Body:'700 expense',NewProviderField:'included-in-signature'};
  const url=`http://127.0.0.1:${server.address().port}/webhooks/twilio/whatsapp`;
  const call=(signature,extra={})=>fetch(url,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','x-twilio-signature':signature},body:new URLSearchParams({...body,...extra})});
  assert.equal((await call('invalid')).status,401);
  const signature=twilio.getExpectedTwilioSignature(config.twilioAuthToken,config.publicBaseUrl+'/webhooks/twilio/whatsapp',body);
  assert.equal((await call(signature,{Body:'tampered'})).status,401);
  assert.equal((await call(signature)).status,200);
  assert.equal(events.length,1);assert.equal(events[0].messages[0].text,'700 expense');
});

test('Sarvam sends documented STT and Ogg Opus TTS formats',async()=>{
  const calls=[];
  const speech=createSpeechProviders({sttProvider:'sarvam',ttsProvider:'sarvam',sarvamKey:'fake',sarvamSttModel:'saaras:v4',sarvamTtsModel:'bulbul:v3',sarvamSpeaker:'shubh',speechLanguage:'en-IN',ttsEnabled:true},{fetchImpl:async(url,options)=>{
    calls.push({url,options});return url.endsWith('speech-to-text')?Response.json({transcript:'Ramesh ka balance kitna hai'}):Response.json({audios:[ogg.toString('base64')]});
  }});
  assert.match(await speech.transcribe({buffer:ogg,mimeType:'audio/ogg'}),/Ramesh/);
  assert.equal(calls[0].options.body.get('mode'),'translit');
  assert.deepEqual(await speech.synthesize('Your balance is 5000 rupees.'),ogg);
  const request=JSON.parse(calls[1].options.body);assert.equal(request.output_audio_codec,'opus');assert.equal(request.speech_sample_rate,24000);
});

test('Twilio media never sends credentials to an untrusted URL',async()=>{
  let calls=0;
  const providers=createTwilioProviders(config,{store:{},fetchImpl:async()=>{calls++;return new Response(ogg,{headers:{'content-type':'audio/ogg'}});}});
  await assert.rejects(providers.downloadAudio('https://attacker.example/audio.ogg'));
  assert.equal(calls,0);
  const audio=await providers.downloadAudio(`https://api.twilio.com/2010-04-01/Accounts/${config.twilioAccountSid}/Messages/SM${'c'.repeat(32)}/Media/ME${'d'.repeat(32)}`);
  assert.deepEqual(audio.buffer,ogg);
});

test('PostgreSQL WhatsApp workflow: queue, links, confirmation, retries and voice',{skip:!databaseUrl},async t=>{
  const schema='wa_test_'+crypto.randomBytes(8).toString('hex');
  const admin=new pg.Pool({connectionString:databaseUrl});
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString:databaseUrl,options:`-c search_path=${schema},public`});
  const query=pool.query.bind(pool);
  const transaction=async fn=>{const client=await pool.connect();try{await client.query('BEGIN');const value=await fn(client);await client.query('COMMIT');return value;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}};
  t.after(async()=>{await pool.end();await admin.query(`DROP SCHEMA "${schema}" CASCADE`);await admin.end();});
  for(const file of (await fs.readdir(path.join(root,'migrations'))).filter(f=>f.endsWith('.sql')).sort())await query(await fs.readFile(path.join(root,'migrations',file),'utf8'));
  const store=createWhatsAppStore({query,transaction,extractIntent:async()=>null});
  const merchant=(await query("INSERT INTO merchants(name) VALUES('Test shop') RETURNING id")).rows[0];
  const userRow=(await query("INSERT INTO users(merchant_id,email,display_name,password_hash,role) VALUES($1,'test@example.test','Test owner','unused','owner') RETURNING id",[merchant.id])).rows[0];
  const user={id:userRow.id,merchantId:merchant.id,role:'owner'},phone='919999999999';
  await query("INSERT INTO customers(merchant_id,name,balance_minor) VALUES($1,'Ramesh',500000)",[merchant.id]);
  await query("INSERT INTO products(merchant_id,name,stock) VALUES($1,'Shirt',42)",[merchant.id]);
  let outgoing=[],failSend=false,failSpeech=false,downloads=0;
  const providers={supportsButtons:false,downloadAudio:async()=>{downloads++;return{buffer:ogg,mimeType:'audio/ogg'};},transcribe:async()=>{if(failSpeech)throw Object.assign(new Error('speech error'),{retryable:false});return'Ramesh ka balance kitna hai';},synthesize:async()=>ogg,uploadAudio:async()=> 'media-reference',sendAudio:async()=>{outgoing.push({audio:true});return'audio-id';},sendText:async(to,message)=>{if(failSend)throw new Error('network');outgoing.push({to,message});return crypto.randomUUID();},sendConfirmation:async(to,message)=>{outgoing.push({to,message});return crypto.randomUUID();}};
  const worker=createWhatsAppProcessor({store,providers,logger:{error(){},warn(){}}});
  const enqueue=async(text,extra={})=>{const item={messageId:crypto.randomUUID(),sender:phone,timestamp:Math.floor(Date.now()/1000),type:'text',text,...extra};await store.enqueue({messages:[item],receipts:[]});return item;};

  await t.test('dashboard history keeps merchant data isolated and retains opening balances',async()=>{
    const customer=(await query('SELECT id FROM customers WHERE merchant_id=$1',[merchant.id])).rows[0];
    const history=await loadCustomerHistory(query,merchant.id,customer.id);
    assert.equal(history.customer.balanceMinor,500000);assert.equal(history.openingBalanceMinor,500000);assert.equal(history.entries.length,0);
    assert.equal(await loadCustomerHistory(query,crypto.randomUUID(),customer.id),null);
    assert.equal((await loadToday(query,merchant.id)).entries,0);
  });

  await t.test('unlinked voice is not downloaded',async()=>{await enqueue('',{type:'audio',mediaId:'anything'});await worker.runOnce();assert.equal(downloads,0);assert.match(outgoing.at(-1).message,/Connect this number/);});
  await t.test('phone-bound one-time link token is consumed',async()=>{const token=await store.createLinkToken(user,phone);await enqueue(token.command);await worker.runOnce();assert.equal((await store.status(user)).linked,true);assert.equal((await query('SELECT * FROM whatsapp_link_tokens')).rowCount,0);});
  await t.test('duplicate webhook adds one queued message; review does not write',async()=>{const event=await enqueue('Ramesh ko 500 udhaar diya');await store.enqueue({messages:[event],receipts:[]});assert.equal((await query('SELECT 1 FROM whatsapp_jobs WHERE message_id=$1',[event.messageId])).rowCount,1);await worker.runOnce();assert.equal((await query('SELECT balance_minor FROM customers')).rows[0].balance_minor,'500000');assert.match(outgoing.at(-1).message,/CONFIRM [A-F0-9]{8}/);});
  await t.test('exact confirmation writes once across an outbound failure and retry',async()=>{const pending=(await store.lookup(phone)).pending;await enqueue(`CONFIRM ${pending.code}`);failSend=true;await worker.runOnce();assert.equal((await query("SELECT 1 FROM operations WHERE state='completed'")).rowCount,1);assert.equal((await query('SELECT balance_minor FROM customers')).rows[0].balance_minor,'550000');failSend=false;await query("UPDATE whatsapp_jobs SET available_at=now() WHERE status='queued'");await worker.runOnce();assert.equal((await query("SELECT 1 FROM operations WHERE state='completed'")).rowCount,1);});
  await t.test('voice query transcribes and sends both text and Ogg voice',async()=>{await enqueue('',{type:'audio',mediaId:'test-media'});await worker.runOnce();assert.equal(downloads,1);assert.equal(outgoing.at(-1).audio,true);assert.match(outgoing.at(-2).message,/5,500/);});
  await t.test('transcription failure explains that no entry was made',async()=>{failSpeech=true;await enqueue('',{type:'audio',mediaId:'test-media'});await worker.runOnce();assert.match(outgoing.findLast(item=>item.message)?.message,/could not transcribe/);failSpeech=false;});
  await t.test('refund stays pending and cannot be executed',async()=>{await enqueue('Refund Ramesh 2000');await worker.runOnce();assert.equal((await query("SELECT 1 FROM operations WHERE state='pending_approval'")).rowCount,1);assert.equal((await query('SELECT balance_minor FROM customers')).rows[0].balance_minor,'550000');});
  await t.test('overpayment errors commit a reply without changing the balance',async()=>{await enqueue('Ramesh se 6000 payment received');await worker.runOnce();const pending=(await store.lookup(phone)).pending;await enqueue(`CONFIRM ${pending.code}`);await worker.runOnce();assert.match(outgoing.at(-1).message,/exceeds/);assert.equal((await store.lookup(phone)).pending,null);assert.equal((await query('SELECT balance_minor FROM customers')).rows[0].balance_minor,'550000');});
  await t.test('expired confirmation and generic yes never execute',async()=>{await enqueue('700 expense');await worker.runOnce();const link=await store.lookup(phone);await query('UPDATE whatsapp_links SET pending=$1 WHERE phone=$2',[JSON.stringify({...link.pending,expiresAt:Date.now()-1}),phone]);await enqueue('yes');await worker.runOnce();assert.match(outgoing.at(-1).message,/exact code/);await enqueue(`CONFIRM ${link.pending.code}`);await worker.runOnce();assert.match(outgoing.at(-1).message,/expired/);assert.equal((await query("SELECT 1 FROM operations WHERE type='record_expense'")).rowCount,0);});
  await t.test('signed media URLs are token-protected and expire',async()=>{const media=await store.createMedia(ogg,'https://test.example'),parts=new URL(media).pathname.split('/');assert.deepEqual(await store.readMedia(parts[3],parts[4]),ogg);assert.equal(await store.readMedia(parts[3],'bad-token'),null);await query("UPDATE whatsapp_media SET expires_at=now()-interval '1 second'");assert.equal(await store.readMedia(parts[3],parts[4]),null);});
  await t.test('STOP revokes consent and future commands cannot read the ledger',async()=>{await enqueue('STOP');await worker.runOnce();assert.equal((await store.status(user)).linked,false);await enqueue('Ramesh ka balance kitna hai');await worker.runOnce();assert.match(outgoing.at(-1).message,/Connect this number/);});
  await t.test('a fresh merchant starts empty and can record their own customer data',async()=>{
    const merchant=(await query("INSERT INTO merchants(name) VALUES('Fresh shop') RETURNING id")).rows[0];
    const owner=(await query("INSERT INTO users(merchant_id,email,display_name,password_hash,role) VALUES($1,'fresh@example.test','Fresh owner','unused','owner') RETURNING id",[merchant.id])).rows[0];
    await transaction(c=>seedStarterData(c,merchant.id));
    assert.equal((await query('SELECT 1 FROM customers WHERE merchant_id=$1',[merchant.id])).rowCount,0);
    assert.equal((await query('SELECT 1 FROM products WHERE merchant_id=$1',[merchant.id])).rowCount,0);
    const business=createBusinessService({query,transaction,extractIntent:async()=>null});
    const freshUser={id:owner.id,merchantId:merchant.id,role:'owner'};
    const draft=await business.interpret(freshUser,'Anita ko 250 udhaar diya');
    await business.confirm(freshUser,{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()});
    const customer=(await query('SELECT name,balance_minor FROM customers WHERE merchant_id=$1',[merchant.id])).rows[0];
    assert.equal(customer.name,'Anita');assert.equal(customer.balance_minor,'25000');
    assert.equal((await business.interpret(user,'Anita ka balance kitna hai')).message,'Customer not found.');
    const seeded=(await query("INSERT INTO merchants(name) VALUES('Starter shop') RETURNING id")).rows[0];
    await transaction(c=>seedStarterData(c,seeded.id,true));
    assert.equal((await query('SELECT 1 FROM customers WHERE merchant_id=$1',[seeded.id])).rowCount,2);
    assert.equal((await query('SELECT 1 FROM products WHERE merchant_id=$1',[seeded.id])).rowCount,2);
  });
  await t.test('demo survives a different server instance and voice has a durable quota',async()=>{
    let transcriptions=0;
    const options={basePath:'/demo',sessionDatabase:{query,transaction},transcribe:async()=>{transcriptions++;return'700 expense';}};
    const first=express(),second=express();first.use('/demo',createDemoApp(options));second.use('/demo',createDemoApp(options));
    const a=first.listen(0,'127.0.0.1'),b=second.listen(0,'127.0.0.1');
    await Promise.all([new Promise(resolve=>a.once('listening',resolve)),new Promise(resolve=>b.once('listening',resolve))]);
    try {
      const urlA=`http://127.0.0.1:${a.address().port}/demo`,urlB=`http://127.0.0.1:${b.address().port}/demo`;
      const initial=await fetch(urlA+'/api/state'),cookie=initial.headers.get('set-cookie').split(';')[0];
      const send=async(base,route,body)=>fetch(base+route,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
      const draft=await(await send(urlA,'/api/interpret',{transcript:'Ramesh ko 500 udhaar diya'})).json();
      assert.equal((await send(urlB,'/api/confirm',{draftId:draft.draftId,idempotencyKey:crypto.randomUUID()})).status,200);
      const state=await(await fetch(urlA+'/api/state',{headers:{cookie}})).json();assert.equal(state.customers[0].balance_minor,550000);
      const config=await(await fetch(urlB+'/api/config',{headers:{cookie}})).json();assert.equal(config.transcriptionConfigured,true);
      for(let attempt=0;attempt<6;attempt++) {
        const form=new FormData();form.append('audio',new Blob([ogg],{type:'audio/ogg'}),'test.ogg');
        const result=await fetch((attempt%2?urlA:urlB)+'/api/transcribe',{method:'POST',headers:{cookie},body:form});
        assert.equal(result.status,attempt<5?200:429);
      }
      assert.equal(transcriptions,5);
      await send(urlA,'/api/demo/reset',{});
      const form=new FormData();form.append('audio',new Blob([ogg],{type:'audio/ogg'}),'test.ogg');
      assert.equal((await fetch(urlB+'/api/transcribe',{method:'POST',headers:{cookie},body:form})).status,429);
    }finally {await Promise.all([new Promise(resolve=>a.close(resolve)),new Promise(resolve=>b.close(resolve))]);}
  });
});
