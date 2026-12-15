import {isUnlimited,registerCredits,unitKopecks} from './kiz-credits.ts';
import type {FastifyInstance} from 'fastify';
import type {Database} from './database.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';

export const paidPlans={solo:{name:'Соло',limit:1,amount:1990},start:{name:'Старт',limit:5,amount:4990},business:{name:'Бизнес',limit:25,amount:8990},pro:{name:'Профи',limit:50,amount:14990},test10:{name:'Тест оплаты',limit:50,amount:10}} as const;
export type BillingConfig={token:string;customerCode:string;merchantId:string;origin:string;taxSystemCode:'usn_income';vatType:'none'};
export type BankTransport=(path:string,body?:unknown)=>Promise<any>;
export class BankHttpError extends Error{constructor(readonly status:number){super('Tochka HTTP '+status);}}
export function bankTransport(token:string):BankTransport{return async(path,body)=>{
 const response=await fetch('https://enter.tochka.com/uapi'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000),redirect:'error'});
 if(!response.ok)throw new BankHttpError(response.status);return response.json();
};}
type Payment={id:string;user_id:string;plan:keyof typeof paidPlans|'kiz';amount:number;cabinet_limit:number;operation_id:string|null;payment_url:string|null;status:string;created:number;next_check:number;applied_at:number|null;expires_after:number|null;customer_code:string;merchant_id:string;cancelled_at:number|null;grant_start:number|null;grant_end:number|null;revoked_at:number|null;refund_cents:number;last_checked_at:number|null};
const publicPayment=(p:Payment)=>({id:p.id,plan:p.plan,amount:p.amount,paymentUrl:p.cancelled_at?null:p.payment_url,status:p.cancelled_at&&!p.applied_at&&!['REFUNDED','REFUNDED_PARTIALLY','ON-REFUND'].includes(p.status)?'CANCELLED_LOCAL':p.status,cancelledAt:p.cancelled_at?Number(p.cancelled_at):null,canCancel:!p.cancelled_at&&!p.applied_at&&p.status==='CREATED'&&!!p.operation_id,created:Number(p.created),applied:!!p.applied_at,canCheck:!!p.operation_id&&p.status!=='REFUNDED',refundedAmount:p.refund_cents?Number(p.refund_cents)/100:p.status==='REFUNDED_PARTIALLY'?null:0,refundedPeriodRemoved:!!p.revoked_at,lastCheckedAt:p.last_checked_at?Number(p.last_checked_at):null,expiresAfter:p.expires_after?Number(p.expires_after):null});
const safeLink=(value:unknown)=>{const u=new URL(z.string().url().parse(value));if(u.protocol!=='https:'||u.username||u.password)throw Error('Invalid payment URL');return u.href;};

export async function registerBilling(app:FastifyInstance,db:Database,userId:(req:any)=>Promise<string|null>,count:(uid:string)=>Promise<number>,config?:BillingConfig,transport?:BankTransport,testEmail=''){
 await db.exec(`CREATE TABLE IF NOT EXISTS billing_payments(
 id text PRIMARY KEY,user_id text NOT NULL REFERENCES users(id),plan text NOT NULL,amount integer NOT NULL,cabinet_limit integer NOT NULL,
 operation_id text UNIQUE,payment_url text,status text NOT NULL,created bigint NOT NULL,next_check bigint NOT NULL DEFAULT 0,
 applied_at bigint,expires_after bigint,customer_code text NOT NULL,merchant_id text NOT NULL,receipt_email text NOT NULL,
 offer_version text NOT NULL,request jsonb NOT NULL,last_error text);
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS cancelled_at bigint;
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS grant_start bigint;
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS grant_end bigint;
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS revoked_at bigint;
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS refund_cents integer NOT NULL DEFAULT 0;
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS last_checked_at bigint;
 ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS checking_until bigint NOT NULL DEFAULT 0;
 UPDATE billing_payments SET grant_start=expires_after-2592000000,grant_end=expires_after WHERE applied_at IS NOT NULL AND grant_start IS NULL AND expires_after IS NOT NULL;
 CREATE INDEX IF NOT EXISTS billing_refund_due ON billing_payments(next_check) WHERE operation_id IS NOT NULL AND status IN ('APPROVED','ON-REFUND','REFUNDED_PARTIALLY');
 DROP INDEX IF EXISTS billing_one_pending;
 CREATE UNIQUE INDEX billing_one_pending ON billing_payments(user_id) WHERE cancelled_at IS NULL AND status IN ('CREATING','UNKNOWN','CREATED','AUTHORIZED','WAIT_FULL_PAYMENT');
 CREATE INDEX IF NOT EXISTS billing_due ON billing_payments(next_check) WHERE applied_at IS NULL;`);
 await registerCredits(app,db,userId,!!config);
 const canTest=async(uid:string|null)=>!!testEmail&&!!uid&&(await db.query<{email:string}>('SELECT email FROM users WHERE id=$1',[uid])).rows[0]?.email.toLowerCase()===testEmail.trim().toLowerCase();
 const bank=transport??(config?bankTransport(config.token):undefined);
 let running=false,closing=false;
 function identity(p:Payment,o:any){
  if(o.customerCode!==p.customer_code||o.merchantId!==p.merchant_id||o.paymentLinkId!==p.id||Math.round(Number(o.amount)*100)!==p.amount*100||!Number.isFinite(Number(o.amount)))throw Error('Payment identity or amount mismatch');
 }
 const period=30*86400000,paidInterval=15*60000;
 function refundAmount(o:any,amount:number){
  if(o.status==='REFUNDED')return amount*100;
  if(o.status!=='REFUNDED_PARTIALLY')return 0;
  const unique=new Map<string,number>();
  for(const order of z.array(z.any()).parse(o.Order??[])){
   if(order.type!=='refund')continue;
   const id=z.string().min(1).parse(order.orderId),value=Number(order.amount)*100,cents=Math.round(value);
   if(!Number.isFinite(value)||Math.abs(value-cents)>0.00001||cents<=0||cents>amount*100)throw Error('Invalid refund amount');
   if(unique.has(id)&&unique.get(id)!==cents)throw Error('Conflicting refund records');unique.set(id,cents);
  }
  const cents=[...unique.values()].reduce((a,b)=>a+b,0);if(cents>=amount*100)throw Error('Partial refund inconsistent with total');return cents;
 }
 async function apply(p:Payment,o:any){
  identity(p,o);
  if(!['CREATED','APPROVED','AUTHORIZED','WAIT_FULL_PAYMENT','EXPIRED','REFUNDED','REFUNDED_PARTIALLY','ON-REFUND'].includes(o.status))throw Error('Unknown bank status');
  const refunded=refundAmount(o,p.amount);
  await db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[p.user_id]);
   const current=(await tx.query<Payment>('SELECT * FROM billing_payments WHERE id=$1 FOR UPDATE',[p.id])).rows[0];
   const now=Date.now();
   // Once confirmed, a full refund or partial refund cannot be undone by an older APPROVED read.
   let status=current.status==='REFUNDED'?'REFUNDED':o.status;
   if(current.status==='REFUNDED_PARTIALLY'&&status!=='REFUNDED')status='REFUNDED_PARTIALLY';
   if(current.applied_at&&['CREATED','AUTHORIZED','WAIT_FULL_PAYMENT','EXPIRED'].includes(status))status=current.status;
   if(current.applied_at&&Number(current.refund_cents)>0&&['CREATED','APPROVED','AUTHORIZED','WAIT_FULL_PAYMENT','EXPIRED'].includes(status))status='REFUNDED_PARTIALLY';
   if(current.plan==='kiz'){
    if(!current.applied_at&&['APPROVED','REFUNDED_PARTIALLY'].includes(status))
     await tx.query('UPDATE billing_payments SET applied_at=$2 WHERE id=$1',[p.id,now]);
   }else if(!current.applied_at&&['APPROVED','REFUNDED_PARTIALLY'].includes(status)){
    const sub=(await tx.query<{expires:number;cabinet_limit:number;is_test:boolean}>('SELECT expires,cabinet_limit,is_test FROM subscriptions WHERE user_id=$1 FOR UPDATE',[p.user_id])).rows[0];
    const base=sub&&!sub.is_test&&Number(sub.expires)>now?Number(sub.expires):now;
    const limit=sub&&!sub.is_test&&Number(sub.expires)>now?Math.max(p.cabinet_limit,sub.cabinet_limit):p.cabinet_limit,expires=base+period;
    await tx.query('INSERT INTO subscriptions(user_id,expires,cabinet_limit,is_test) VALUES($1,$2,$3,false) ON CONFLICT(user_id) DO UPDATE SET expires=$2,cabinet_limit=$3,is_test=false',[p.user_id,expires,limit]);
    await tx.query('UPDATE billing_payments SET applied_at=$2,expires_after=$3,grant_start=$4,grant_end=$3 WHERE id=$1',[p.id,now,expires,base]);
   }
   if(current.plan!=='kiz'&&status==='REFUNDED'&&current.applied_at&&!current.revoked_at){
    if(current.grant_start===null||current.grant_end===null)throw Error('Missing payment period');
    const sub=(await tx.query<{expires:number;is_test:boolean}>('SELECT expires,is_test FROM subscriptions WHERE user_id=$1 FOR UPDATE',[p.user_id])).rows[0];
    const start=Math.max(now,Number(current.grant_start)),end=sub&&!sub.is_test?Math.min(Number(sub.expires),Number(current.grant_end)):start,removed=Math.max(0,end-start);
    if(removed){
     await tx.query('UPDATE subscriptions SET expires=expires-$2 WHERE user_id=$1',[p.user_id,removed]);
     // Close only the refunded gap. Later payments keep all their purchased duration.
     await tx.query('UPDATE billing_payments SET grant_start=grant_start-$3,grant_end=grant_end-$3 WHERE user_id=$1 AND id<>$2 AND applied_at IS NOT NULL AND revoked_at IS NULL AND grant_start>=$4',[p.user_id,p.id,removed,Number(current.grant_end)]);
    }
    await tx.query('UPDATE billing_payments SET revoked_at=$2 WHERE id=$1',[p.id,now]);
   }
   const next=now+(status==='ON-REFUND'?60000:['APPROVED','REFUNDED_PARTIALLY'].includes(status)?paidInterval:30000);
   await tx.query('UPDATE billing_payments SET status=$2,refund_cents=greatest(refund_cents,$3),last_checked_at=$4,next_check=$5,checking_until=0,last_error=NULL WHERE id=$1',[p.id,status,refunded,now,next]);
  });
 }
 async function reconcile(p:Payment){
  if(!bank)return;
  if(p.operation_id){
   const response=await bank('/acquiring/v1.0/payments/'+encodeURIComponent(p.operation_id));
   const o=response.Data?.Operation?.find((o:any)=>o.operationId===p.operation_id);
   if(!o)throw Error('Payment absent in bank response');await apply(p,o);return;
  }
  // A timeout after POST is ambiguous. Search by our persisted order ID; never repeat POST.
  const from=new Date(Number(p.created)-86400000).toISOString().slice(0,10),to=new Date(Date.now()+86400000).toISOString().slice(0,10);
  for(let page=1;page<=100;page++){
   const response=await bank('/acquiring/v1.0/payments?'+new URLSearchParams({customerCode:p.customer_code,fromDate:from,toDate:to,page:String(page),perPage:'1000'}));
   const operations=z.array(z.any()).parse(response.Data?.Operation);
   const found=operations.filter((o:any)=>o.paymentLinkId===p.id);
   if(found.length>1)throw Error('Duplicate bank orders');
   if(found.length){const o=found[0];identity(p,o);await db.query("UPDATE billing_payments SET operation_id=$2,payment_url=$3,status='CREATED' WHERE id=$1 AND operation_id IS NULL",[p.id,z.string().min(1).parse(o.operationId),safeLink(o.paymentLink)]);await apply(p,o);return;}
   if(page>=Number(response.Meta?.totalPages??1))break;
  }
  await db.query("UPDATE billing_payments SET status='UNKNOWN',next_check=$2 WHERE id=$1 AND operation_id IS NULL",[p.id,Date.now()+60000]);
 }
 async function check(p:Payment){try{await reconcile(p);return true;}catch{await db.query('UPDATE billing_payments SET next_check=$2,checking_until=0,last_error=$3 WHERE id=$1',[p.id,Date.now()+60000,'Не удалось сверить платёж с банком. Повторная проверка запланирована.']);return false;}}
 app.get('/api/billing',async req=>{
  const uid=await userId(req);
  const rows=(await db.query<Payment>('SELECT * FROM billing_payments WHERE user_id=$1 ORDER BY created DESC LIMIT 10',[uid])).rows;
  return {enabled:!!config,plans:await canTest(uid)?paidPlans:Object.fromEntries(Object.entries(paidPlans).filter(([id])=>id!=='test10')),payments:rows.map(publicPayment)};
 });
 app.post('/api/billing/checkout',async(req,reply)=>{
  if(!config||!bank)return reply.code(503).send({error:'Оплата временно недоступна. Напишите в поддержку.'});
  const uid=(await userId(req))!;
  const input=z.union([
   z.object({plan:z.enum(['solo','start','business','pro','test10']),consent:z.literal(true)}).strict(),
   z.object({plan:z.literal('kiz'),amount:z.number().int().min(100).max(100000),consent:z.literal(true)}).strict()
  ]).parse(req.body);
  const {plan,consent}=input;
  if(plan==='test10'&&!await canTest(uid))return reply.code(403).send({error:'Тестовая оплата доступна только владельцу сервиса.'});
  void consent;const selected=input.plan==='kiz'?{name:'Дубль КИЗ',amount:input.amount,limit:0}:paidPlans[input.plan];
  const product='Дубль КИЗ, пакет этикеток: '+Math.floor(selected.amount*100/unitKopecks)+' шт.';
  if(plan!=='kiz'&&await count(uid)>selected.limit)return reply.code(409).send({error:'Подключено больше кабинетов, чем позволяет тариф.'});
  const result=await db.transaction(async tx=>{
   const user=(await tx.query<{name:string;email:string;phone:string}>('SELECT name,email,phone FROM users WHERE id=$1 FOR UPDATE',[uid])).rows[0];
   if(plan==='kiz'&&isUnlimited(user.email))return {error:'На этом аккаунте уже есть безлимит.'};
   const pending=(await tx.query<Payment>("SELECT * FROM billing_payments WHERE user_id=$1 AND cancelled_at IS NULL AND status IN ('CREATING','UNKNOWN','CREATED','AUTHORIZED','WAIT_FULL_PAYMENT') ORDER BY created DESC LIMIT 1",[uid])).rows[0];
   if(pending)return {payment:pending,created:false};
   const sub=(await tx.query<{expires:number;cabinet_limit:number;is_test:boolean}>('SELECT expires,cabinet_limit,is_test FROM subscriptions WHERE user_id=$1',[uid])).rows[0];
   if(plan!=='kiz'&&plan!=='test10'&&sub&&!sub.is_test&&Number(sub.expires)>Date.now()&&sub.cabinet_limit!==selected.limit)return {error:'У вас действует другой тариф. Для смены тарифа напишите в поддержку — сохраним оплаченный срок.'};
   const id=randomUUID(),now=Date.now();
   const request={Data:{customerCode:config.customerCode,merchantId:config.merchantId,amount:selected.amount,purpose:plan==='kiz'?product:`Доступ к supply WMS: тариф «${selected.name}», 30 дней`,paymentMode:['sbp','card'],preAuthorization:false,saveCard:false,ttl:60,paymentLinkId:id,redirectUrl:config.origin+(plan==='kiz'?'/#kiz-payment=':'/#payment=')+id,failRedirectUrl:config.origin+(plan==='kiz'?'/#kiz-payment=':'/#payment=')+id,taxSystemCode:config.taxSystemCode,Client:{name:user.name,email:user.email,phone:user.phone},Items:[{name:plan==='kiz'?product:`Доступ к supply WMS, тариф «${selected.name}», 30 дней`,amount:selected.amount,quantity:1,vatType:config.vatType,paymentMethod:'full_payment',paymentObject:'service',measure:'шт.'}]}};
   const p=(await tx.query<Payment>(`INSERT INTO billing_payments(id,user_id,plan,amount,cabinet_limit,status,created,next_check,customer_code,merchant_id,receipt_email,offer_version,request) VALUES($1,$2,$3,$4,$5,'CREATING',$6,$7,$8,$9,$10,$11,$12::jsonb) RETURNING *`,[id,uid,plan,selected.amount,selected.limit,now,now+60000,config.customerCode,config.merchantId,user.email,'offer-2026-11-24;checkout-2026-11-25-v1',JSON.stringify(request)])).rows[0];
   if(plan==='kiz')await tx.query('UPDATE billing_payments SET kiz_price=$2 WHERE id=$1',[id,unitKopecks]);
   return {payment:p,created:true,request};
  });
  if('error' in result)return reply.code(409).send({error:result.error});
  if(!result.created){if(result.payment.plan!==plan||result.payment.amount!==selected.amount)return reply.code(409).send({error:'Есть другой незавершённый платёж. Проверьте его в истории платежей.'});return {payment:publicPayment(result.payment)};}
  try{
   const response=await bank('/acquiring/v1.0/payments_with_receipt',result.request),o=response.Data;
   identity(result.payment,o);
   await db.query("UPDATE billing_payments SET operation_id=$2,payment_url=$3,status='CREATED',next_check=$4 WHERE id=$1",[result.payment.id,z.string().min(1).parse(o.operationId),safeLink(o.paymentLink),Date.now()+10000]);
  }catch(error){
   const rejected=error instanceof BankHttpError&&[400,401,403,404,422].includes(error.status);
   await db.query("UPDATE billing_payments SET status=$2,next_check=$3,last_error=$4 WHERE id=$1 AND operation_id IS NULL",[result.payment.id,rejected?'FAILED':'UNKNOWN',Date.now()+30000,rejected?'Банк отклонил создание платежа.':'Ожидаем подтверждение создания платежа от банка.']);
   if(rejected)return reply.code(502).send({error:'Банк не смог создать платёж. Деньги не списаны. Напишите в поддержку.'});
  }
  const payment=(await db.query<Payment>('SELECT * FROM billing_payments WHERE id=$1',[result.payment.id])).rows[0];
  return {payment:publicPayment(payment)};
 });
 app.post('/api/billing/payments/:id/cancel',async(req:any,reply)=>{
  z.object({confirm:z.literal(true)}).strict().parse(req.body);
  const uid=await userId(req),p=(await db.query<Payment>('SELECT * FROM billing_payments WHERE id=$1 AND user_id=$2',[req.params.id,uid])).rows[0];
  if(!p)return reply.code(404).send({error:'Платёж не найден.'});
  if(!bank)return reply.code(503).send({error:'Не удалось связаться с банком. Повторите позже.'});
  if(p.cancelled_at&&!p.applied_at)return {payment:publicPayment(p)};
  if(p.applied_at)return reply.code(409).send({error:'Платёж уже оплачен. Для возврата обратитесь в поддержку.'});
  if(!p.operation_id||p.status!=='CREATED')return reply.code(409).send({error:'Сейчас платёж нельзя отменить. Сначала дождитесь подтверждения его статуса банком.'});
  // This is local checkout cancellation, not revocation of the bank URL or a refund.
  // Reconcile now; APPROVED always wins and late payment continues to be reconciled.
  try{await reconcile(p);}catch{return reply.code(503).send({error:'Банк не подтвердил статус платежа. Отмена не выполнена. Повторите позже.'});}
  const result=await db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[uid]);
   const current=(await tx.query<Payment>('SELECT * FROM billing_payments WHERE id=$1 AND user_id=$2 FOR UPDATE',[p.id,uid])).rows[0];
   if(current.cancelled_at&&!current.applied_at)return current;
   if(current.applied_at||current.status!=='CREATED')return null;
   return (await tx.query<Payment>('UPDATE billing_payments SET cancelled_at=$2,next_check=$2 WHERE id=$1 RETURNING *',[p.id,Date.now()])).rows[0];
  });
  if(!result)return reply.code(409).send({error:'Статус платежа изменился. Обновите историю. Оплаченный платёж отменить нельзя.'});
  return {payment:publicPayment(result)};
 });
 app.post('/api/billing/payments/:id/check',async(req:any,reply)=>{
  const uid=await userId(req),p=(await db.query<Payment>('SELECT * FROM billing_payments WHERE id=$1 AND user_id=$2',[req.params.id,uid])).rows[0];
  if(!p)return reply.code(404).send({error:'Платёж не найден.'});
  if(p.status!=='REFUNDED'&&(Number(p.next_check)<=Date.now()||p.applied_at&&Number(p.last_checked_at||0)<=Date.now()-60000)){
   const claimed=await db.query('UPDATE billing_payments SET next_check=$2,checking_until=$2 WHERE id=$1 AND checking_until<=$3 AND (next_check<=$3 OR (applied_at IS NOT NULL AND coalesce(last_checked_at,0)<=$4)) RETURNING id',[p.id,Date.now()+60000,Date.now(),Date.now()-60000]);
   if(claimed.rows.length&&!await check(p))return reply.code(503).send({error:'Не удалось подтвердить статус у банка. Сохранили прежние данные и запланировали повторную проверку.'});
  }
  return {payment:publicPayment((await db.query<Payment>('SELECT * FROM billing_payments WHERE id=$1',[p.id])).rows[0])};
 });
 async function tick(){
  if(running||closing||!bank)return;running=true;
  try{
   const p=(await db.query<Payment>(`UPDATE billing_payments SET next_check=$2,checking_until=$2 WHERE id=(SELECT id FROM billing_payments WHERE ((applied_at IS NULL AND status IN ('CREATING','UNKNOWN','CREATED','AUTHORIZED','WAIT_FULL_PAYMENT')) OR (operation_id IS NOT NULL AND status IN ('APPROVED','ON-REFUND','REFUNDED_PARTIALLY'))) AND next_check<=$1 AND checking_until<=$1 ORDER BY CASE WHEN applied_at IS NULL THEN 0 ELSE 1 END,next_check LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,[Date.now(),Date.now()+60000])).rows[0];
   if(p)await check(p);
  }finally{running=false;}
 }
 return {tick,enabled:!!config,async close(){closing=true;while(running)await new Promise(r=>setTimeout(r,20));}};
}
