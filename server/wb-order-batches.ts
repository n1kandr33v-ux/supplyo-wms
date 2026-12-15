/** One seller's requests are serialized/rate limited by the WB transport. */
export const WB_ORDER_BATCH_SIZE = 100;
export class WbBatchError extends Error {}
export async function attachOrderBatches<T extends {id:number}>(
  orders:T[],
  send:(ids:number[])=>Promise<unknown>,
  members:()=>Promise<number[]>,
  save:(orders:T[])=>Promise<void>,
  resume=false,
  wait:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
){
  let present=new Set<number>();
  if(resume){present=new Set((await members()).filter(id=>orders.some(o=>o.id===id)));await save(orders.filter(o=>present.has(o.id)));}
  const pending=orders.filter(o=>!present.has(o.id));
  for(let offset=0;offset<pending.length;offset+=WB_ORDER_BATCH_SIZE){
    const batch=pending.slice(offset,offset+WB_ORDER_BATCH_SIZE);
    let attempts=0;
    for(;;){
    try{await send(batch.map(o=>o.id));}
    catch(error){
      // A timeout may happen after WB accepted a batch. Read before any retry.
      let acceptedCount=0;
      try{const accepted=new Set(await members());const confirmed=batch.filter(o=>accepted.has(o.id));acceptedCount=confirmed.length;await save(confirmed);for(const o of confirmed)present.add(o.id);if(confirmed.length===batch.length)break;}catch{/* Keep the original error and the persisted progress. */}
      const limited=error as {status?:number;retrySeconds?:number};
      if(!acceptedCount&&limited.status===429&&++attempts<=3&&(limited.retrySeconds??60)<=30){await wait(Math.max(1000,(limited.retrySeconds??1)*1000));continue;}
      throw new WbBatchError(`Передано заказов: ${present.size} из ${orders.length}. Повторите это же действие, чтобы продолжить. ${(error as Error).message}`);
    }
    await save(batch);for(const o of batch)present.add(o.id);
    break;
    }
  }
}
