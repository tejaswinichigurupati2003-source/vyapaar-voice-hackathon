import {createVoiceRecorder} from './voice-recorder.js';
const $ = s => document.querySelector(s);
const apiPrefix=location.pathname.startsWith('/demo/')?'/demo':'';
let currentDraft, signingIn=false, demo=document.body.dataset.mode==='guest', busy=false,whatsappConfigured=false,transcriptionConfigured=false,voiceRecorder;
const escapeHtml = value => String(value??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const rupees = value => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(value)/100);
function setStatus(text){$('#voiceStatus').textContent=text;}
function showResult(message,kind='',action){const el=$('#result');el.className=`result ${kind}`;el.innerHTML=`<strong>${kind==='warning'?'Review needed':kind==='danger'?'Entry not saved':'Vyapaar Voice'}</strong><span>${escapeHtml(message)}</span>`;if(action){const button=document.createElement('button');button.type='button';button.className='primary';button.textContent=action.label;button.onclick=action.onClick;el.append(button);}}
function hideResult(){$('#result').className='result hidden';}
async function request(url,options={}){const response=await fetch(apiPrefix+url,options);const data=await response.json().catch(()=>({}));if(!response.ok){if(response.status===401)showAuth();throw Error(data.error||'Something went wrong. Please try again.');}return data;}
const post=(url,body={})=>request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function setBusy(value){busy=value;voiceRecorder?.refresh();$('#understandButton').disabled=value;$('#clearButton').disabled=value;$('#transcript').disabled=value;document.querySelectorAll('[data-example],#result button').forEach(b=>b.disabled=value);}
async function loadState(){const state=await request('/api/state');renderDashboard(state);$('#merchantName').textContent=state.merchant.name;$('#userName').textContent=state.user.displayName;$('#totalDue').textContent=rupees(state.customers.reduce((sum,c)=>sum+Number(c.balance_minor),0));$('#customerCount').textContent=`Across ${state.customers.length} customers`;$('#totalStock').innerHTML=`${state.products.reduce((sum,p)=>sum+Number(p.stock),0)} <span>pieces</span>`;$('#productCount').textContent=`Across ${state.products.length} products`;$('#entryCount').innerHTML=`${state.operations.filter(o=>o.state==='completed').length} <span>entries</span>`;$('#customers').innerHTML=state.customers.map(c=>`<button type="button" class="item customer-open" data-customer-id="${escapeHtml(c.id)}"><div class="item-name"><span class="customer-avatar">${escapeHtml(c.name.slice(0,2).toUpperCase())}</span><span>${escapeHtml(c.name)}<small>View transaction history</small></span></div><strong>${rupees(c.balance_minor)}</strong></button>`).join('')||'<p class="empty-state">No customers yet.</p>';$('#products').innerHTML=state.products.map(p=>`<div class="item"><div class="item-name"><span class="customer-avatar">▣</span><span>${escapeHtml(p.name)}<small>${escapeHtml(p.unit)}</small></span></div><span class="stock-pill ${p.stock<10?'low':''}">${Number(p.stock)} in stock</span></div>`).join('')||'<p class="empty-state">No products yet.</p>';$('#activity').innerHTML=state.audit.map(a=>`<div class="item"><span>${escapeHtml(a.action.replaceAll('_',' '))}<br><small>${escapeHtml(a.detail?.intent?.customerName||a.detail?.intent?.product||'Business workspace')} · ${new Date(a.created_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</small></span><small>${a.detail?.intent?.amountMinor?rupees(a.detail.intent.amountMinor):''}</small></div>`).join('')||'<div class="empty-state"><span class="empty-icon" aria-hidden="true">▤</span>A fresh page for your business.<br>Your confirmed entries will appear here.</div>';}

let stockExampleCommand='',historyRequest=0;
function renderDashboard(state){
  const today=state.today||{};
  $('#todayCredit').textContent=rupees(today.creditMinor||0);$('#todayPayments').textContent=rupees(today.paymentsMinor||0);$('#todayExpenses').textContent=rupees(today.expensesMinor||0);$('#todayEntries').textContent=today.entries||0;
  $('#todayDate').textContent=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short'}).format(new Date())+' · IST';
  const low=state.products.filter(p=>Number(p.stock)<10).sort((a,b)=>Number(a.stock)-Number(b.stock));
  $('#stockAlerts').classList.toggle('has-alerts',low.length>0);
  $('#stockAlertSummary').textContent=low.length?`${low.length} item${low.length===1?' needs':'s need'} attention. Plan your next restock.`:state.products.length?'All stocked items have at least 10 units.':'Your inventory alerts will appear here when products are added.';
  $('#stockAlertList').innerHTML=low.map(p=>`<div class="stock-alert-item ${Number(p.stock)===0?'out':''}"><span>${escapeHtml(p.name)}</span><strong>${Number(p.stock)===0?'Out of stock':`${Number(p.stock)} ${escapeHtml(p.unit)} left`}</strong></div>`).join('');
  const example=state.products.find(p=>['Blouse','Shirt'].includes(p.name)&&Number(p.stock)>=10);
  stockExampleCommand=example?`Remove ${Number(example.stock)-6} ${example.name.toLowerCase()}s`:'';
  $('#stockExample').hidden=!demo||low.length>0||!example;
}
$('#refreshDashboard').onclick=async()=>{const button=$('#refreshDashboard');button.disabled=true;$('#dashboardNotice').textContent='Refreshing…';try{await loadState();$('#dashboardNotice').textContent='Updated just now · Confirmed entries only · India time';}catch(error){$('#dashboardNotice').textContent=error.message;}finally{button.disabled=false;}};
$('#stockExample').onclick=()=>{if(busy)return;invalidate();$('#transcript').value=stockExampleCommand;$('#transcript').focus();$('#transcript').scrollIntoView({behavior:'smooth',block:'center'});};
$('#closeHistory').onclick=()=>$('#customerHistory').close();
$('#customerHistory').addEventListener('close',()=>historyRequest++);
$('#customers').addEventListener('click',async event=>{
  const button=event.target.closest('[data-customer-id]');if(!button)return;
  const token=++historyRequest;$('#historyTitle').textContent='Customer history';$('#historyContent').textContent='Loading confirmed entries…';$('#customerHistory').showModal();
  try {
    const history=await request(`/api/customers/${encodeURIComponent(button.dataset.customerId)}/history`);if(token!==historyRequest)return;
    $('#historyTitle').textContent=history.customer.name;
    const rows=history.entries.map(entry=>{const credit=entry.type==='record_credit',date=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(entry.createdAt));return `<tr><td>${credit?'Credit given':'Payment received'}<small>${escapeHtml(date)} IST</small></td><td class="${credit?'history-credit':'history-payment'}">${credit?'+':'−'}${rupees(entry.amountMinor)}</td><td>${rupees(entry.balanceAfterMinor)}</td></tr>`;}).join('');
    $('#historyContent').innerHTML=`<div class="history-balance"><span>Outstanding balance</span><strong>${rupees(history.customer.balanceMinor)}</strong></div>${rows?`<table class="history-table"><thead><tr><th>Entry</th><th>Amount</th><th>Balance after</th></tr></thead><tbody>${rows}</tbody></table>`:'<p>No confirmed transactions yet for this customer.</p>'}<p class="history-note">Latest ${history.entries.length} confirmed credit and payment entries (up to 50).${history.openingBalanceMinor?' Balance before these entries: '+rupees(history.openingBalanceMinor)+'.':''} Opening or sample balances may predate this history.</p>`;
  }catch(error){if(token===historyRequest)$('#historyContent').textContent=error.message;}
});

function showAuth(){currentDraft=null;if(demo){showResult('The demo could not load. Please reload and try again.','danger');return;}$('#authScreen').classList.remove('hidden');}
function hideAuth(){$('#authScreen').classList.add('hidden');$('#authError').textContent='';}
function setAuthMode(login){signingIn=login;$('#authTitle').textContent=login?'Welcome back':'Create your business account';$('#authDescription').textContent=login?'Sign in to your business workspace.':'Your own space for customers, stock, and everyday entries.';$('#merchantField').hidden=login;$('#nameField').hidden=login;$('#starterDataField').hidden=login;$('#merchantNameInput').required=!login;$('#displayNameInput').required=!login;$('#passwordInput').autocomplete=login?'current-password':'new-password';$('#authSubmit').textContent=login?'Sign in':'Create account';$('#authMode').textContent=login?'New here? Create an account':'Already have an account? Sign in';}
$('#authMode').onclick=()=>setAuthMode(!signingIn);
$('#authForm').onsubmit=async event=>{event.preventDefault();$('#authError').textContent='';$('#authSubmit').disabled=true;try{await post(signingIn?'/api/auth/login':'/api/auth/register',{merchantName:$('#merchantNameInput').value,displayName:$('#displayNameInput').value,email:$('#emailInput').value,password:$('#passwordInput').value,seedSampleData:$('#seedSampleData').checked});$('#passwordInput').value='';hideAuth();await loadState();await loadWhatsApp();}catch(error){$('#authError').textContent=error.message;}finally{$('#authSubmit').disabled=false;}};
$('#logoutButton').onclick=async()=>{try{await post('/api/auth/logout');}finally{showAuth();setAuthMode(true);}};
function invalidate(){currentDraft=null;hideResult();}
$('#transcript').addEventListener('input',invalidate);
async function understand(){if(busy)return;const transcript=$('#transcript').value.trim();if(!transcript)return showResult('Speak or type a short command first.','warning');currentDraft=null;hideResult();setStatus('Checking the details…');setBusy(true);try{const data=await post('/api/interpret',{transcript});if(data.status==='confirmation_required'){currentDraft={draftId:data.draftId,idempotencyKey:crypto.randomUUID(),transcript};showResult(data.message,'',{label:'Confirm and record',onClick:confirmOperation});}else showResult(data.message,data.status==='completed'?'':'warning');if(data.status==='pending_approval')await loadState();}catch(error){showResult(error.message,'danger');}finally{setBusy(false);setStatus('Ready when you are');}}
async function confirmOperation(){if(!currentDraft||busy)return;const draft=currentDraft;setBusy(true);setStatus('Recording your entry…');try{const data=await post('/api/confirm',draft);currentDraft=null;showResult(data.message);$('#transcript').value='';try{await loadState();}catch{showResult(`${data.message} The dashboard could not refresh. Reload to see the latest balances.`,'warning');}}catch(error){showResult(error.message,'danger',{label:'Retry confirmation',onClick:confirmOperation});}finally{setBusy(false);setStatus('Ready when you are');}}
voiceRecorder=createVoiceRecorder({
  button:$('#recordButton'),enabled:()=>transcriptionConfigured&&(!busy||voiceRecorder?.phase==='recording'),
  onStatus:setStatus,onBusy:setBusy,onStart:invalidate,
  onError:message=>{showResult(message,'warning');setStatus('Recording needs attention');},
  onAudio:async audio=>{
    const mime=audio.type||'audio/webm',extension=mime.includes('mp4')?'m4a':mime.includes('ogg')?'ogg':'webm';
    const form=new FormData();form.append('audio',audio,`command.${extension}`);
    const data=await request('/api/transcribe',{method:'POST',body:form});
    if(typeof data.transcript!=='string'||!data.transcript.trim())throw Error('No speech was detected. Try a short, clear command.');
    $('#transcript').value=data.transcript;invalidate();setStatus('Transcript ready. Review your command below.');
  }
});
window.addEventListener('pagehide',()=>voiceRecorder.cancel());
$('#understandButton').onclick=understand;
$('#clearButton').onclick=()=>{$('#transcript').value='';invalidate();$('#transcript').focus();};
document.querySelectorAll('[data-example]').forEach(button=>button.onclick=()=>{invalidate();$('#transcript').value=button.dataset.example;$('#transcript').focus();});
$('#resetDemo').onclick=async()=>{if(busy)return;setBusy(true);try{await post('/api/demo/reset');invalidate();$('#transcript').value='';await loadState();}catch(error){showResult(error.message,'danger');}finally{setBusy(false);}};
async function init(){if(new URLSearchParams(location.search).get('mode')==='signin')setAuthMode(true);try{const config=await request('/api/config');demo=config.demo;$('#startWorkspaceLink').hidden=!demo;whatsappConfigured=Boolean(config.whatsappConfigured);$('#whatsappBotNumber').textContent=config.whatsappSender?.replace('whatsapp:','')||'your Twilio bot number';$('#demoBanner').classList.toggle('hidden',!demo);$('#modeBadge').textContent=demo?'Sample workspace':'Business workspace';$('#logoutButton').classList.toggle('hidden',demo);transcriptionConfigured=Boolean(config.transcriptionConfigured);voiceRecorder.refresh();$('#voiceHelp').textContent=config.transcriptionConfigured?'Tap to start, speak, then tap again to stop (up to 20 seconds).':'Type a command below. Voice is temporarily unavailable.';await request('/api/auth/me');hideAuth();await loadState();await loadWhatsApp();}catch(error){if(demo){hideAuth();showResult(error.message,'danger');}else showAuth();}}
async function loadWhatsApp(){
  if(demo){$('#whatsappCard').hidden=true;$('#whatsappLinkForm').hidden=true;$('#whatsappRefresh').hidden=true;$('#whatsappStatus').textContent='Guest demo';return;}
  if(demo||!whatsappConfigured){$('#whatsappStatus').textContent=demo?'Sample conversation':'Setup needed';$('#whatsappLinkForm').classList.add('hidden');$('#whatsappRefresh').classList.add('hidden');$('#whatsappHelp').textContent=demo?'This preview shows how a WhatsApp command is reviewed before recording. Your demo uses sample data and sends no messages.':'Connect WhatsApp in your signed-in workspace after completing provider setup.';$('#demoWhatsAppPreview').classList.toggle('hidden',!demo);return;}
  try{const state=await request('/api/whatsapp/status');$('#whatsappStatus').textContent=state.linked?'Connected':'Not connected';$('#whatsappLinkForm').classList.toggle('hidden',state.linked);$('#whatsappDisconnect').classList.toggle('hidden',!state.linked);if(state.linked){$('#whatsappHelp').textContent='Connected number: +'+state.phone+'. Send commands to the separate bot number. Send STOP to disconnect.';$('#whatsappLinkInstructions').classList.add('hidden');$('#whatsappCommand').textContent='';}}
  catch(error){$('#whatsappNotice').textContent=error.message;}
}
$('#whatsappLinkForm').onsubmit=async event=>{event.preventDefault();$('#whatsappGenerate').disabled=true;try{const result=await post('/api/whatsapp/link',{phone:$('#whatsappPhone').value.trim(),consent:$('#whatsappConsent').checked});$('#whatsappCommand').textContent=result.command;$('#whatsappLinkInstructions').classList.remove('hidden');$('#whatsappNotice').textContent='Send this code privately from your WhatsApp. Do not share it with anyone else.';}catch(error){$('#whatsappNotice').textContent=error.message;}finally{$('#whatsappGenerate').disabled=false;}};
$('#whatsappCopy').onclick=async()=>{try{await navigator.clipboard.writeText($('#whatsappCommand').textContent);$('#whatsappNotice').textContent='Command copied.';}catch{$('#whatsappNotice').textContent='Select and copy the command above.';}};
$('#whatsappRefresh').onclick=loadWhatsApp;
$('#whatsappDisconnect').onclick=async()=>{try{await post('/api/whatsapp/disconnect');$('#whatsappCommand').textContent='';$('#whatsappLinkInstructions').classList.add('hidden');$('#whatsappNotice').textContent='WhatsApp disconnected.';await loadWhatsApp();}catch(error){$('#whatsappNotice').textContent=error.message;}};
init();
