import type {Database} from './database.ts';
import type {WbClient,WbOrder} from './wb.ts';
import {readSupplySnapshot} from './supply-sync.ts';
import {InternalStockError} from './internal-stock.ts';

/** Physical stock includes picked goods until handover. Publish only free stock. */
export function freeStock(physical:number,reserved:number){
 if(!Number.isSafeInteger(reserved)||reserved<0)throw new InternalStockError('Не удалось определить резерв. Передача остатков не начата.');
 return Math.max(0,physical-reserved);
}

export async function wbReservations(db:Database,wb:WbClient,token:string,store:string,warehouse:string,signal?:AbortSignal){
 const fresh=await wb.orders(token);
 signal?.throwIfAborted();
 const saved=(await db.query<{snapshot:WbOrder;supply_id:string|null}>('SELECT snapshot,supply_id FROM fulfillment_items WHERE store_id=$1',[store])).rows;
 const knownSupplyIds=new Set(saved.flatMap(r=>r.supply_id?[r.supply_id]:[]));
 const options={signal,includeMetadata:false,skipEmptySupplies:true,knownSupplyIds};
 signal?.throwIfAborted();
 const snapshot=await (wb.supplies?wb.supplies(token,[...saved.map(r=>r.snapshot),...fresh],options):readSupplySnapshot(token,[...saved.map(r=>r.snapshot),...fresh],wb.marketplace,Date.now(),options));
 const orders=new Map(fresh.map(o=>[String(o.id),o]));
 for(const o of snapshot.orders.values())orders.set(String(o.id),o);
 const catalog=(await db.query<any>('SELECT chrt_id,nm_id,barcodes FROM inventory_items WHERE store_id=$1 AND warehouse_id=$2',[store,warehouse])).rows;
 const reserved=new Map<string,number>();
 for(const o of orders.values()){
  if(o.warehouseId==null)throw new InternalStockError('WB не вернул склад всех заказов. Передача остатков остановлена.');
  if(String(o.warehouseId)!==warehouse)continue;
  const chrt=(o as WbOrder&{chrtId?:number}).chrtId;
  const matches=chrt?catalog.filter(i=>i.chrt_id===String(chrt)):catalog.filter(i=>i.barcodes.some((b:string)=>o.skus.includes(b))&&(!o.nmId||i.nm_id===String(o.nmId)));
  if(matches.length>1||(!chrt&&!o.skus.length))throw new InternalStockError('Неоднозначный товар в открытом заказе WB. Проверьте баркоды перед передачей остатков.');
  if(matches.length===1)reserved.set(matches[0].chrt_id,(reserved.get(matches[0].chrt_id)||0)+1);
 }
 return reserved;
}
