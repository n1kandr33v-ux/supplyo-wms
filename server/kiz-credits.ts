import type {FastifyInstance} from 'fastify';
import type {Database,Queries} from './database.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {kizToolEmails} from './kiz-tool.ts';

export const unitKopecks=50;
export const freeLabels=100;
export const isUnlimited=(email:string)=>kizToolEmails.includes(email.trim().toLowerCase());

async function available(tx:Queries,uid:string){
 const row=(await tx.query<{purchased:string;used:string}>(`
 SELECT (SELECT coalesce(sum(greatest(0,amount::bigint*100-refund_cents)/coalesce(kiz_price,50)),0)
 FROM billing_payments WHERE user_id=$1 AND plan='kiz' AND applied_at IS NOT NULL AND status<>'REFUNDED') AS purchased,
 (SELECT count(*) FROM kiz_label_usage WHERE user_id=$1 AND (confirmed OR reserved_until>$2)) AS used`,[uid,Date.now()])).rows[0];
 return Math.max(0,freeLabels+Number(row.purchased)-Number(row.used));
}

export async function registerCredits(app:FastifyInstance,db:Database,userId:(req:any)=>Promise<string|null>,enabled:boolean){
 await db.exec(`ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS kiz_price integer;
 CREATE TABLE IF NOT EXISTS kiz_label_usage(
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 fingerprint text NOT NULL, batch text NOT NULL, confirmed boolean NOT NULL DEFAULT false,
 created bigint NOT NULL, reserved_until bigint NOT NULL, PRIMARY KEY(user_id,fingerprint));
 CREATE INDEX IF NOT EXISTS kiz_label_batch ON kiz_label_usage(user_id,batch);`);
 app.get('/api/kiz-tool/topups',async(req,reply)=>{
  const uid=await userId(req);
  if(!uid)return reply.code(401).send({error:'Войдите в аккаунт.'});
  const {offset}=z.object({offset:z.coerce.number().int().min(0).max(10000000).default(0)}).parse(req.query);
  const rows=(await db.query(`SELECT id,created::float8 AS created,amount,refund_cents AS refund,
   CASE WHEN status='REFUNDED' THEN 'Возврат'
    WHEN status='REFUNDED_PARTIALLY' THEN 'Частичный возврат'
    WHEN status='ON-REFUND' THEN 'Возврат в обработке'
    WHEN applied_at IS NOT NULL THEN 'Зачислено'
    WHEN cancelled_at IS NOT NULL THEN 'Отменено'
    WHEN status='EXPIRED' THEN 'Срок истёк'
    WHEN status IN ('CREATED','AUTHORIZED','WAIT_FULL_PAYMENT','CREATING','UNKNOWN') THEN 'В ожидании'
    ELSE 'Не оплачено' END AS state,
   CASE WHEN applied_at IS NULL OR status='REFUNDED' THEN 0
    ELSE (greatest(0,amount::bigint*100-refund_cents)/coalesce(kiz_price,50))::int END AS labels
   FROM billing_payments WHERE user_id=$1 AND plan='kiz' ORDER BY created DESC,id DESC LIMIT 21 OFFSET $2`,[uid,offset])).rows;
  return reply.header('Cache-Control','no-store').send({items:rows.slice(0,20),more:rows.length>20});
 });
 app.get('/api/kiz-tool/balance',async(req,reply)=>{
  const uid=await userId(req);
  if(!uid)return reply.code(401).send({error:'Войдите в аккаунт.'});
  const email=(await db.query<{email:string}>('SELECT email FROM users WHERE id=$1',[uid])).rows[0].email;
  const unlimited=isUnlimited(email);
  const pending=unlimited?null:(await db.query("SELECT id,amount,payment_url AS url FROM billing_payments WHERE user_id=$1 AND plan='kiz' AND cancelled_at IS NULL AND applied_at IS NULL AND status IN ('CREATED','UNKNOWN','CREATING','AUTHORIZED','WAIT_FULL_PAYMENT') ORDER BY created DESC LIMIT 1",[uid])).rows[0]??null;
  return reply.header('Cache-Control','no-store').send({unlimited,remaining:unlimited?null:await available(db,uid),price:unitKopecks,enabled,pending});
 });
 app.post('/api/kiz-tool/reserve',async(req,reply)=>{
  const uid=await userId(req);
  if(!uid)return reply.code(401).send({error:'Войдите в аккаунт.'});
  const {items}=z.object({items:z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(12000)}).strict().parse(req.body);
  const result=await db.transaction(async tx=>{
   const user=(await tx.query<{email:string}>('SELECT email FROM users WHERE id=$1 FOR UPDATE',[uid])).rows[0];
   if(isUnlimited(user.email))return {batch:null,remaining:null};
   const now=Date.now(),batch=randomUUID();
   await tx.query('DELETE FROM kiz_label_usage WHERE user_id=$1 AND NOT confirmed AND reserved_until<=$2',[uid,now]);
   const rows=(await tx.query<{fingerprint:string;confirmed:boolean}>('SELECT fingerprint,confirmed FROM kiz_label_usage WHERE user_id=$1 AND fingerprint=ANY($2::text[])',[uid,items])).rows;
   if(rows.some(r=>!r.confirmed))return {error:'Этикетка уже обрабатывается. Дождитесь завершения.',status:409};
   const paid=new Set(rows.map(r=>r.fingerprint));
   const fresh=[...new Set(items)].filter(v=>!paid.has(v));
   const remaining=await available(tx,uid);
   if(fresh.length>remaining)return {error:'Новых этикеток: '+fresh.length+'. Доступно: '+remaining+'. Пополните баланс.',status:402};
   if(fresh.length)await tx.query('INSERT INTO kiz_label_usage(user_id,fingerprint,batch,created,reserved_until) SELECT $1,unnest($2::text[]),$3,$4,$5',[uid,fresh,batch,now,now+300000]);
   return {batch:fresh.length?batch:null,remaining:remaining-fresh.length};
  });
  if(result.error)return reply.code(result.status!).send({error:result.error});
  return result;
 });
 app.post('/api/kiz-tool/finish',async(req,reply)=>{
  const uid=await userId(req);
  if(!uid)return reply.code(401).send({error:'Войдите в аккаунт.'});
  const {batch,success}=z.object({batch:z.string().uuid(),success:z.boolean()}).parse(req.body);
  return db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[uid]);
   await tx.query(success?'UPDATE kiz_label_usage SET confirmed=true WHERE user_id=$1 AND batch=$2':'DELETE FROM kiz_label_usage WHERE user_id=$1 AND batch=$2 AND NOT confirmed',[uid,batch]);
   return {remaining:await available(tx,uid)};
  });
 });
}
