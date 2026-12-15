import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApp} from './app.ts';
import type {BankTransport,BillingConfig} from './billing.ts';
const config:BillingConfig={token:'synthetic-secret',customerCode:'123456789',merchantId:'123456789012345',origin:'https://supplyteam.ru',taxSystemCode:'usn_income',vatType:'none'};
const headers={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
async function fixture(){
 const operations=new Map<string,any>(),requests:any[]=[];let loseCreate=false;
 const bank:BankTransport=async(path,body:any)=>{
  if(body){assert.equal(path,'/acquiring/v1.0/payments_with_receipt');requests.push(body);const o={...body.Data,operationId:randomUUID(),status:'CREATED',paymentLink:'https://pay.example.test/order/'+body.Data.paymentLinkId};operations.set(o.operationId,o);if(loseCreate)throw Error('response lost');return {Data:o};}
  if(path.startsWith('/acquiring/v1.0/payments?'))return {Data:{Operation:[...operations.values()]},Meta:{totalPages:1}};
  const o=operations.get(path.split('/').at(-1)!);return {Data:{Operation:o?[o]:[]}};
 };
 const ctx=await createApp({key:randomBytes(32),worker:false,testPurchases:true,adminEmail:'owner@example.test',billing:config,billingTransport:bank});
 async function user(email:string){const r=await ctx.app.inject({method:'POST',url:'/api/auth/register',headers,payload:{name:'Тестовый пользователь',email,phone:'+79991234567',password:'Testing-123456',consent:true}});assert.equal(r.statusCode,200,r.body);return {...headers,cookie:String(r.headers['set-cookie']).split(';')[0]};}
 const owner=await user('owner@example.test');
 const post=(url:string,payload:any={},h=owner)=>ctx.app.inject({method:'POST',url,headers:h,payload});
 async function due(){await ctx.db.query('UPDATE billing_payments SET next_check=0');}
 return {...ctx,owner,user,post,due,operations,requests,loseResponse(){loseCreate=true;}};
}
test('checkout uses server prices, explicit consent and receipt; bank confirmation grants exactly once',async()=>{
 const f=await fixture();try{
  assert.equal((await f.post('/api/billing/checkout',{plan:'solo'})).statusCode,400);
  assert.equal((await f.post('/api/billing/checkout',{plan:'solo',consent:true,amount:1})).statusCode,400);
  assert.equal((await f.post('/api/subscription/test-purchase',{plan:'pro'})).statusCode,404,'production billing disables test grants');
  const [first,repeat]=await Promise.all([f.post('/api/billing/checkout',{plan:'solo',consent:true}),f.post('/api/billing/checkout',{plan:'solo',consent:true})]);
  assert.equal(first.statusCode,200,first.body);assert.equal(repeat.statusCode,200,repeat.body);assert.equal(first.json().payment.id,repeat.json().payment.id);assert.equal(f.requests.length,1);
  const request=f.requests[0].Data;assert.equal(request.amount,1990);assert.equal(request.taxSystemCode,'usn_income');assert.equal(request.Items[0].vatType,'none');assert.equal(request.Client.email,'owner@example.test');assert.equal(request.saveCard,false);assert.equal(request.preAuthorization,false);
  assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,false);
  const id=first.json().payment.id,o=[...f.operations.values()][0];
  o.status='AUTHORIZED';await f.due();await f.post('/api/billing/payments/'+id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,false,'authorization alone is not payment');
  o.status='APPROVED';await f.due();await Promise.all([f.post('/api/billing/payments/'+id+'/check'),f.billingTick()]);
  const sub=(await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription;assert.equal(sub.limit,1);assert.equal(sub.isTest,false);assert.ok(sub.expires>Date.now()+29*86400000);
  await f.due();await f.post('/api/billing/payments/'+id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,sub.expires);
  const stranger=await f.user('stranger@example.test');assert.equal((await f.post('/api/billing/payments/'+id+'/check',{},stranger)).statusCode,404);
  assert.equal((await f.post('/api/billing/checkout',{plan:'start',consent:true})).statusCode,409,'paid plan changes require preserving existing entitlement');
  const renewal=await f.post('/api/billing/checkout',{plan:'solo',consent:true});assert.equal(renewal.statusCode,200,renewal.body);
  [...f.operations.values()][1].status='APPROVED';await f.due();await f.billingTick();
  assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,sub.expires+30*86400000);
 }finally{await f.app.close();}
});
test('ambiguous create recovers by persisted order ID without sending another create; worker grants while browser closed',async()=>{
 const f=await fixture();try{
  f.loseResponse();const r=await f.post('/api/billing/checkout',{plan:'business',consent:true});assert.equal(r.statusCode,200,r.body);assert.equal(r.json().payment.status,'UNKNOWN');
  await f.post('/api/billing/checkout',{plan:'business',consent:true});assert.equal(f.requests.length,1);
  [...f.operations.values()][0].status='APPROVED';await f.due();await f.billingTick();
  const me=(await f.app.inject({url:'/api/me',headers:f.owner})).json();assert.equal(me.subscription.limit,25);assert.equal(me.subscription.active,true);
  assert.equal(f.requests.length,1);
 }finally{await f.app.close();}
});
test('wrong amount, merchant or customer cannot activate subscription; expired payment releases checkout',async()=>{
 const f=await fixture();try{
  const r=await f.post('/api/billing/checkout',{plan:'start',consent:true}),id=r.json().payment.id,o=[...f.operations.values()][0];o.status='APPROVED';
  for(const [key,value] of [['amount',1],['merchantId','other'],['customerCode','other'],['paymentLinkId','other']] as const){const before=o[key];o[key]=value;await f.due();await f.post('/api/billing/payments/'+id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,false);o[key]=before;}
  o.status='EXPIRED';await f.due();await f.billingTick();
  assert.equal((await f.post('/api/billing/checkout',{plan:'pro',consent:true})).statusCode,200);assert.equal(f.requests.length,2);
 }finally{await f.app.close();}
});
test('local cancellation releases checkout, hides URL, preserves history and reconciles a late payment exactly once',async()=>{
 const f=await fixture();try{
  const first=await f.post('/api/billing/checkout',{plan:'business',consent:true}),id=first.json().payment.id;
  assert.equal(first.json().payment.canCancel,true);
  const stranger=await f.user('cancel-stranger@example.test');
  assert.equal((await f.post('/api/billing/payments/'+id+'/cancel',{confirm:true},stranger)).statusCode,404);
  assert.equal((await f.post('/api/billing/payments/'+id+'/cancel',{})).statusCode,400);
  const cancelled=await f.post('/api/billing/payments/'+id+'/cancel',{confirm:true});assert.equal(cancelled.statusCode,200,cancelled.body);
  assert.equal(cancelled.json().payment.status,'CANCELLED_LOCAL');assert.equal(cancelled.json().payment.paymentUrl,null);
  assert.equal((await f.post('/api/billing/payments/'+id+'/cancel',{confirm:true})).json().payment.status,'CANCELLED_LOCAL');
  const next=await f.post('/api/billing/checkout',{plan:'solo',consent:true});assert.equal(next.statusCode,200,next.body);assert.notEqual(next.json().payment.id,id);
  const history=(await f.app.inject({url:'/api/billing',headers:f.owner})).json().payments;assert.equal(history.length,2);
  [...f.operations.values()][0].status='APPROVED';await f.due();await f.post('/api/billing/payments/'+id+'/check');
  const sub=(await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription;assert.equal(sub.active,true);assert.equal(sub.limit,25,'late paid order is honored');
  await f.due();await f.post('/api/billing/payments/'+id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,sub.expires);
 }finally{await f.app.close();}
});
test('cancellation checks bank first; paid, authorized and unreachable payments cannot be falsely cancelled',async()=>{
 const f=await fixture();try{
  const first=await f.post('/api/billing/checkout',{plan:'solo',consent:true}),id=first.json().payment.id,o=[...f.operations.values()][0];
  o.status='AUTHORIZED';assert.equal((await f.post('/api/billing/payments/'+id+'/cancel',{confirm:true})).statusCode,409);
  o.status='CREATED';await f.due();await f.post('/api/billing/payments/'+id+'/check');
  f.operations.delete(o.operationId);assert.equal((await f.post('/api/billing/payments/'+id+'/cancel',{confirm:true})).statusCode,503);
  assert.equal((await f.app.inject({url:'/api/billing',headers:f.owner})).json().payments[0].cancelledAt,null);
  f.operations.set(o.operationId,o);o.status='APPROVED';assert.equal((await f.post('/api/billing/payments/'+id+'/cancel',{confirm:true})).statusCode,409);
  assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,true);
 }finally{await f.app.close();}
});


test('10 RUB checkout is restricted to service owner and uses the real receipt flow',async()=>{
 const f=await fixture();try{
  const stranger=await f.user('not-owner@example.test');
  assert.equal((await f.post('/api/billing/checkout',{plan:'test10',consent:true},stranger)).statusCode,403);
  assert.equal((await f.app.inject({url:'/api/billing',headers:stranger})).json().plans.test10,undefined);
  const r=await f.post('/api/billing/checkout',{plan:'test10',consent:true});assert.equal(r.statusCode,200,r.body);
  assert.equal(f.requests[0].Data.amount,10);assert.equal(f.requests[0].Data.Items[0].amount,10);assert.equal(f.requests[0].Data.Client.email,'owner@example.test');
  const op=[...f.operations.values()][0];op.status='APPROVED';await f.due();await f.post('/api/billing/payments/'+r.json().payment.id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,true);
 }finally{await f.app.close();}
});


test('confirmed full refund removes only unused period and preserves later paid renewal; repeats cannot revoke twice or regrant',async()=>{
 const f=await fixture(),day=86400000;try{
  const first=(await f.post('/api/billing/checkout',{plan:'solo',consent:true})).json().payment,one=[...f.operations.values()][0];one.status='APPROVED';await f.due();await f.post('/api/billing/payments/'+first.id+'/check');
  const second=(await f.post('/api/billing/checkout',{plan:'solo',consent:true})).json().payment,two=[...f.operations.values()][1];two.status='APPROVED';await f.due();await f.post('/api/billing/payments/'+second.id+'/check');
  const now=Date.now();await f.db.query('UPDATE billing_payments SET grant_start=$2,grant_end=$3 WHERE id=$1',[first.id,now-10*day,now+20*day]);await f.db.query('UPDATE billing_payments SET grant_start=$2,grant_end=$3 WHERE id=$1',[second.id,now+20*day,now+50*day]);await f.db.query('UPDATE subscriptions SET expires=$1',[now+50*day]);
  one.status='ON-REFUND';await f.due();await f.post('/api/billing/payments/'+first.id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,now+50*day);
  one.status='REFUNDED';await f.due();await f.billingTick();const sub=(await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription;assert.ok(Math.abs(sub.expires-(Date.now()+30*day))<3000);
  const grant=(await f.db.query<any>('SELECT grant_start,grant_end FROM billing_payments WHERE id=$1',[second.id])).rows[0];assert.equal(Number(grant.grant_end)-Number(grant.grant_start),30*day);
  await f.due();await f.post('/api/billing/payments/'+first.id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,sub.expires);
  // A second refunded renewal must remove its shifted period, not the original dates.
  two.status='REFUNDED';await f.due();await f.post('/api/billing/payments/'+second.id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,false);
  const history=(await f.app.inject({url:'/api/billing',headers:f.owner})).json().payments;assert.ok(history.every((p:any)=>p.status==='REFUNDED'&&p.refundedPeriodRemoved&&p.refundedAmount===1990));
 }finally{await f.app.close()}
});

test('partial refund sums unique bank refund orders; no day reduction; stale APPROVED cannot erase refund',async()=>{
 const f=await fixture();try{
  const payment=(await f.post('/api/billing/checkout',{plan:'solo',consent:true})).json().payment,op=[...f.operations.values()][0];op.status='APPROVED';await f.due();await f.post('/api/billing/payments/'+payment.id+'/check');const expiry=(await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires;
  op.status='REFUNDED_PARTIALLY';op.Order=[{orderId:'r1',type:'refund',amount:199.5},{orderId:'r1',type:'refund',amount:199.5},{orderId:'r2',type:'refund',amount:10}];await f.due();await f.billingTick();
  let p=(await f.app.inject({url:'/api/billing',headers:f.owner})).json().payments[0];assert.equal(p.status,'REFUNDED_PARTIALLY');assert.equal(p.refundedAmount,209.5);assert.equal(p.refundedPeriodRemoved,false);assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,expiry);
  op.status='APPROVED';await f.due();await f.post('/api/billing/payments/'+payment.id+'/check');p=(await f.app.inject({url:'/api/billing',headers:f.owner})).json().payments[0];assert.equal(p.status,'REFUNDED_PARTIALLY');assert.equal(p.refundedAmount,209.5);
  const stranger=await f.user('refund-stranger@example.test');assert.equal((await f.post('/api/billing/payments/'+payment.id+'/check',{},stranger)).statusCode,404);
  op.status='REFUNDED';op.amount=1;await f.due();await f.post('/api/billing/payments/'+payment.id+'/check');assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,expiry,'invalid bank identity cannot revoke days');
 }finally{await f.app.close()}
});

test('refund of fully consumed payment never removes a different active period',async()=>{
 const f=await fixture(),day=86400000;try{
  const p=(await f.post('/api/billing/checkout',{plan:'solo',consent:true})).json().payment,op=[...f.operations.values()][0];op.status='APPROVED';await f.due();await f.post('/api/billing/payments/'+p.id+'/check');
  const now=Date.now(),expiry=now+15*day;await f.db.query('UPDATE billing_payments SET grant_start=$2,grant_end=$3 WHERE id=$1',[p.id,now-60*day,now-30*day]);await f.db.query('UPDATE subscriptions SET expires=$1',[expiry]);op.status='REFUNDED';await f.due();await f.billingTick();assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.expires,expiry);
 }finally{await f.app.close()}
});

test('KIZ per-user quota, reservations, topups and refund never change subscriptions',async()=>{
 const f=await fixture();try{
  const path='/api/kiz-tool/';
  const balance=async(headers=f.owner)=>(await f.app.inject({url:path+'balance',headers})).json();
  const reserve=(items:string[],headers=f.owner)=>f.post(path+'reserve',{items},headers);
  const x='a'.repeat(64),y='b'.repeat(64);
  assert.equal((await balance()).remaining,100);
  const limited=await balance(await f.user('eleg1doqwer@gmail.com'));
  assert.equal(limited.unlimited,false);
  assert.equal(limited.remaining,100);
  {
   const email='a911jn@mail.ru';
   const account=await f.user(email);
   assert.equal((await balance(account)).unlimited,true);
   assert.equal((await reserve([x],account)).json().batch,null);
   assert.equal((await f.post('/api/billing/checkout',{plan:'kiz',amount:100,consent:true},account)).statusCode,409);
  }
  const first=(await reserve([x,x])).json();assert.equal(first.remaining,99);
  assert.equal((await reserve([x])).statusCode,409);
  await f.post(path+'finish',{batch:first.batch,success:true});
  await f.post(path+'finish',{batch:first.batch,success:false});
  assert.equal((await reserve([x])).json().remaining,99);
  const next=(await reserve([x,y])).json();assert.equal(next.remaining,98);
  await f.post(path+'finish',{batch:next.batch,success:false});
  assert.equal((await balance()).remaining,99);
  const group=Array.from({length:100},(_,i)=>String(i).padStart(64,'0'));
  assert.equal((await reserve(group)).statusCode,402);
  assert.equal((await balance()).remaining,99);
  const full=(await reserve(group.slice(1))).json();
  await f.post(path+'finish',{batch:full.batch,success:true});
  assert.equal((await reserve([y])).statusCode,402);
  assert.equal((await reserve([x])).json().remaining,0);
  assert.equal((await f.post('/api/billing/checkout',{plan:'kiz',amount:99,consent:true})).statusCode,400);
  const history=async(headers=f.owner)=>(await f.app.inject({url:path+'topups',headers})).json().items;
  const payment=await f.post('/api/billing/checkout',{plan:'kiz',amount:100,consent:true});
  assert.equal((await history())[0].labels,0);
  assert.deepEqual(await history(await f.user('other-history@example.com')),[]);
  assert.equal(payment.statusCode,200,payment.body);
  assert.equal((await balance()).remaining,0);
  const o=[...f.operations.values()][0];
  const check=async()=>{await f.due();await f.billingTick();};
  o.status='APPROVED';await check();await check();
  assert.equal((await balance()).remaining,200);
  assert.equal((await history())[0].labels,200);
  assert.equal((await f.app.inject({url:'/api/me',headers:f.owner})).json().subscription.active,false);
  o.status='REFUNDED_PARTIALLY';o.Order=[{type:'refund',orderId:'1',amount:30}];await check();
  assert.equal((await balance()).remaining,140);
  assert.equal((await history())[0].labels,140);
  o.status='REFUNDED';await check();assert.equal((await balance()).remaining,0);
  assert.equal((await history())[0].labels,0);
 }finally{await f.app.close();}
});
