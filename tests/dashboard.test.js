import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeToday,customerHistory} from '../services/dashboard.js';
test('today uses India midnight and counts every confirmed entry beyond the activity preview',()=>{
  const now='2026-11-30T19:00:00Z'; // December 1 in India
  const operations=Array.from({length:12},()=>({type:'record_credit',state:'completed',created_at:'2026-11-30T18:31:00Z',intent:{amountMinor:100}}));
  operations.push({type:'record_expense',state:'completed',created_at:'2026-11-30T18:29:59Z',intent:{amountMinor:99999}},
    {type:'record_expense',state:'pending_approval',created_at:now,intent:{amountMinor:99999}},
    {type:'record_payment_received',state:'completed',created_at:now,intent:{amountMinor:200}},
    {type:'record_expense',state:'completed',created_at:now,intent:{amountMinor:300}});
  assert.deepEqual(summarizeToday(operations,now),{creditMinor:1200,paymentsMinor:200,expensesMinor:300,entries:14,date:'2026-12-01',timeZone:'Asia/Kolkata'});
});
test('history reconstructs running balances, includes opening balances and excludes pending or other customers',()=>{
  const customer={id:'ramesh',name:'Ramesh',balance_minor:540000};
  const operations=[{id:'payment',type:'record_payment_received',state:'completed',intent:{customerName:'ramesh',amountMinor:10000}},
    {id:'pending',type:'record_credit',state:'pending_approval',intent:{customerName:'Ramesh',amountMinor:99999}},
    {id:'other',type:'record_credit',state:'completed',intent:{customerName:'Sita',amountMinor:99999}},
    {id:'credit',type:'record_credit',state:'completed',intent:{customerName:'Ramesh',amountMinor:50000}}];
  const history=customerHistory(customer,operations);
  assert.deepEqual(history.entries.map(e=>[e.id,e.balanceAfterMinor]),[['payment',540000],['credit',550000]]);
  assert.equal(history.openingBalanceMinor,500000);
});
