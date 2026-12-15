import type {Database} from './database.ts';
import {randomUUID} from 'node:crypto';
import {WbError} from './wb.ts';

/** Durable transmission queue: initial attempt plus three retries, independent of printing. */
export async function createKizUploader(db:Database,send:(store:any,order:string,code:string)=>Promise<unknown>,check:(store:any)=>Promise<void>){
  await db.exec(`CREATE TABLE IF NOT EXISTS fulfillment_kiz_jobs(
    store_id text NOT NULL,order_id text NOT NULL,revision integer NOT NULL,kiz text NOT NULL,
    state text NOT NULL DEFAULT 'queued',attempts integer NOT NULL DEFAULT 0,run_at bigint NOT NULL DEFAULT 0,
    lease_until bigint NOT NULL DEFAULT 0,lease_token text,error text,
    PRIMARY KEY(store_id,order_id));`);
  let running:Promise<void>|null=null,stopping=false;
  const entitled=`EXISTS(SELECT 1 FROM subscriptions sub WHERE sub.expires>$1 AND sub.cabinet_limit>0 AND
    (sub.user_id=s.user_id OR EXISTS(SELECT 1 FROM client_access a WHERE a.store_id=s.id AND a.fulfillment_id=sub.user_id AND a.revoked IS NULL)))`;
  async function run(){
    // A crash after the last claimed attempt must not leave an item pending forever.
    await db.transaction(async tx=>{
      const expired=(await tx.query<any>("SELECT * FROM fulfillment_kiz_jobs WHERE state='queued' AND attempts>=4 AND lease_until<=$1",[Date.now()])).rows;
      for(const j of expired){
        await tx.query('SELECT id FROM fulfillment_items WHERE store_id=$1 AND id=$2 FOR UPDATE',[j.store_id,j.order_id]);
        if(!(await tx.query("SELECT 1 FROM fulfillment_kiz_jobs WHERE store_id=$1 AND order_id=$2 AND revision=$3 AND state='queued' AND attempts>=4 AND lease_until<=$4 FOR UPDATE",[j.store_id,j.order_id,j.revision,Date.now()])).rows.length)continue;
        await tx.query("UPDATE fulfillment_kiz_jobs SET state='error',lease_token=NULL,lease_until=0,error='Последняя попытка передачи не подтверждена' WHERE store_id=$1 AND order_id=$2",[j.store_id,j.order_id]);
        await tx.query(`UPDATE fulfillment_items i SET status='Ошибка КИЗ',decision='uploadFailed' WHERE store_id=$1 AND id=$2 AND kiz_revision=$3 AND kiz=$4 AND EXISTS(SELECT 1 FROM fulfillment_supplies p WHERE p.store_id=i.store_id AND p.id=i.supply_id AND p.closed=false)`,[j.store_id,j.order_id,j.revision,j.kiz]);
      }
    });
    for(let n=0;n<20&&!stopping;n++){
      const token=randomUUID(),now=Date.now();
      const job=await db.transaction(async tx=>{
        const row=(await tx.query<any>(`SELECT j.*,s.credential,s.user_id FROM fulfillment_kiz_jobs j
          JOIN stores s ON s.id=j.store_id JOIN fulfillment_items i ON i.store_id=j.store_id AND i.id=j.order_id
          JOIN fulfillment_supplies p ON p.store_id=i.store_id AND p.id=i.supply_id
          WHERE j.state='queued' AND j.attempts<4 AND j.run_at<=$1 AND j.lease_until<=$1
          AND i.kiz_revision=j.revision AND i.kiz=j.kiz AND p.closed=false AND p.wb_removed=false
          AND s.status<>'removed' AND ${entitled} ORDER BY j.run_at,j.store_id,j.order_id LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,[now])).rows[0];
        if(!row)return null;
        await tx.query('UPDATE fulfillment_kiz_jobs SET attempts=attempts+1,lease_token=$3,lease_until=$4 WHERE store_id=$1 AND order_id=$2',[row.store_id,row.order_id,token,now+120000]);
        return {...row,attempts:row.attempts+1};
      });
      if(!job)break;
      let error:unknown;
      const heartbeat=setInterval(()=>{void db.query('UPDATE fulfillment_kiz_jobs SET lease_until=$4 WHERE store_id=$1 AND order_id=$2 AND lease_token=$3',[job.store_id,job.order_id,token,Date.now()+120000]).catch(()=>{});},30000);
      try{await send({id:job.store_id,credential:job.credential,user_id:job.user_id},job.order_id,job.kiz)}catch(e){error=e}finally{clearInterval(heartbeat)}
      const exhausted=!!error&&job.attempts>=4;
      const delay=error instanceof WbError?Math.max(5,error.retrySeconds||0)*1000:5000;
      await db.transaction(async tx=>{
        // A new scan keeps the old lease until this call finishes, but supersedes its result.
        await tx.query('SELECT id FROM fulfillment_items WHERE store_id=$1 AND id=$2 FOR UPDATE',[job.store_id,job.order_id]);
        const current=(await tx.query<any>('SELECT revision,lease_token FROM fulfillment_kiz_jobs WHERE store_id=$1 AND order_id=$2 FOR UPDATE',[job.store_id,job.order_id])).rows[0];
        if(current?.lease_token!==token)return;
        if(current.revision===job.revision){
          await tx.query('UPDATE fulfillment_kiz_jobs SET state=$4,run_at=$5,error=$6 WHERE store_id=$1 AND order_id=$2 AND revision=$3',
            [job.store_id,job.order_id,job.revision,error?(exhausted?'error':'queued'):'done',Date.now()+delay,error instanceof Error?error.message.slice(0,500):error?'Ошибка передачи КИЗ':null]);
          if(exhausted)await tx.query(`UPDATE fulfillment_items i SET status='Ошибка КИЗ',decision='uploadFailed' WHERE store_id=$1 AND id=$2 AND kiz_revision=$3 AND kiz=$4 AND EXISTS(SELECT 1 FROM fulfillment_supplies p WHERE p.store_id=i.store_id AND p.id=i.supply_id AND p.closed=false)`,[job.store_id,job.order_id,job.revision,job.kiz]);
        }
        await tx.query('UPDATE fulfillment_kiz_jobs SET lease_until=0,lease_token=NULL WHERE store_id=$1 AND order_id=$2 AND lease_token=$3',[job.store_id,job.order_id,token]);
      });
    }
    if(stopping)return;
    const stores=(await db.query<any>(`SELECT DISTINCT s.id,s.credential,s.user_id FROM stores s
      JOIN fulfillment_items i ON i.store_id=s.id JOIN fulfillment_supplies p ON p.store_id=i.store_id AND p.id=i.supply_id
      WHERE s.status<>'removed' AND s.marketplace='wb' AND p.closed=false AND i.kiz IS NOT NULL
      AND (i.decision IS NULL OR i.decision IN ('pending','deadlineExceeded','optional')) AND ${entitled}
      AND NOT EXISTS(SELECT 1 FROM fulfillment_kiz_jobs j WHERE j.store_id=i.store_id AND j.order_id=i.id AND j.state<>'done')`,[Date.now()])).rows;
    for(const store of stores){if(stopping)break;try{await check(store)}catch{/* Checker persists its own WB cooldown. */}}
  }
  function tick(){if(stopping)return Promise.resolve();if(running)return running;running=run().finally(()=>{running=null});return running;}
  return {tick,async close(){stopping=true;await running}};
}
