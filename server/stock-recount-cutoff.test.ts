import {test} from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import {createApp} from './app.ts';import {seal} from './security.ts';import {saveOzon,ozonClient} from './ozon.ts';
test('absolute recount excludes late historical WB and Ozon shipments per item; new shipments debit once; missing dates defer',async()=>{
 const key=randomBytes(32),c=await createApp({key,worker:false,ozon:{...ozonClient,warehouses:async()=>[{id:'47',name:'Test'}]},wb:{seller:async()=>({sid:'1',name:'Test'}),orders:async()=>[],marketplace:async()=>[{id:47,name:'Test'}]}});
 const {db,app,internalStockTick}=c;const old=new Date(Date.now()-86400000).toISOString();
 try{
 await db.query("INSERT INTO users VALUES('recount','recount@example.test','unused','Test','+79990000000')");
 await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status) VALUES('wb-recount','recount',$1,'wb-recount','Test','ready')",[seal('unused',key)]);
 await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status,marketplace) VALUES('oz-recount','recount',$1,'oz-recount','Test','ready','ozon')",[seal(JSON.stringify({clientId:'123',apiKey:'unused-key-1234567890123'}),key)]);
 for(const [id,store,source,counted] of [['a','wb-recount','wb:1',false],['b','wb-recount','wb:2',true],['o','oz-recount','ozon:100',false]] as const){
 await db.query("INSERT INTO internal_stock_items(id,location,source_id,title,article,barcodes,cell,address,quantity,created_at,counted_at) VALUES($1,$2,$3,'Test','Test','[]','','',10,now()-interval '2 days',now()-interval '2 days')",[id,JSON.stringify(['store',store,'47']),source]);
 if(!counted)await db.query('UPDATE internal_stock_items SET counted_at=clock_timestamp(),version=version+1 WHERE id=$1',[id]);
 }
 async function supply(id:string,at:string|null,products:string[]=['1']){await db.query("INSERT INTO fulfillment_supplies(store_id,id,closed,warehouse_id,delivered_at) VALUES('wb-recount',$1,true,'47',$2)",[id,at]);for(const product of products)await db.query("INSERT INTO fulfillment_items(store_id,id,supply_id,snapshot,label) VALUES('wb-recount',$1,$2,$3::jsonb,'unused')",[id+'-'+product,id,JSON.stringify({warehouseId:47,chrtId:Number(product),skus:[]})]);}
 const quantity=async(id:string)=>(await db.query<any>('SELECT quantity FROM internal_stock_items WHERE id=$1',[id])).rows[0].quantity;
 await supply('late-old',old,['1','2']);await internalStockTick();assert.equal(await quantity('a'),10,'count includes old handover');assert.equal(await quantity('b'),9,'same supply still debits an item counted before handover');
 await new Promise(r=>setTimeout(r,5));const fresh=new Date().toISOString();await supply('fresh',fresh);await Promise.all([internalStockTick(),internalStockTick()]);await internalStockTick();assert.equal(await quantity('a'),9,'new handover debits once');
 await supply('unknown',null);await supply('invalid','not-a-date');await supply('future',new Date(Date.now()+86400000).toISOString());await internalStockTick();assert.equal(await quantity('a'),9);assert.equal((await db.query<any>("SELECT count(*)::int n FROM internal_stock_reconciliation_issues WHERE marketplace='wb'")).rows[0].n,3);
 await db.query("UPDATE fulfillment_supplies SET delivered_at=$1 WHERE id='unknown'",[old]);await internalStockTick();assert.equal(await quantity('a'),9);assert.equal((await db.query<any>("SELECT count(*)::int n FROM internal_stock_reconciliation_issues WHERE shipment='unknown'")).rows[0].n,0);
 const posting:any={posting_number:'oz-old',order_number:'old',status:'delivering',products:[{sku:'100',quantity:3,name:'Test',offer_id:'Test'}],delivery_method:{warehouse_id:'47'},in_process_at:old,delivering_date:old};
 await saveOzon(db,'oz-recount',[{id:'47',name:'Test'}],[posting]);await internalStockTick();assert.equal(await quantity('o'),10,'first observation today cannot turn yesterday handover into a new debit');
 posting.posting_number='oz-unknown';delete posting.delivering_date;await saveOzon(db,'oz-recount',[{id:'47',name:'Test'}],[posting]);await internalStockTick();assert.equal(await quantity('o'),10,'unknown Ozon actual time must not use first observation');
 posting.posting_number='oz-new';posting.delivering_date=new Date().toISOString();await saveOzon(db,'oz-recount',[{id:'47',name:'Test'}],[posting]);await internalStockTick();await internalStockTick();assert.equal(await quantity('o'),7);
 assert.equal((await db.query<any>("SELECT count(*)::int n FROM internal_stock_shipments WHERE shipment IN ('late-old','fresh','oz-old','oz-new')")).rows[0].n,4);
 }finally{await app.close()}
});


test('migration restores last confirmation from existing history without changing quantities',async()=>{
 const {mkdtemp}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const dataDir=await mkdtemp(join(tmpdir(),'supplyo-cutoff-migration-')),key=randomBytes(32);
 let c=await createApp({key,worker:false,dataDir});
 const counted='2026-11-24T12:34:56.123456Z';
 try{
  await c.db.query("INSERT INTO internal_stock_items(id,location,source_id,title,article,barcodes,cell,address,quantity,created_at) VALUES('migration','[]','test','Test','','[]','','',7,'2026-11-20T00:00:00Z')");
  await c.db.query("INSERT INTO internal_stock_movements(id,item_id,delta,balance,kind,reference,created_at) VALUES('count','migration',7,7,'manual','Inventory',$1),('ship','migration',-1,6,'shipment','Shipment','2026-11-25T00:00:00Z')",[counted]);
  await c.db.exec('ALTER TABLE internal_stock_items DROP COLUMN counted_at');
 }finally{await c.app.close()}
 c=await createApp({key,worker:false,dataDir});
 try{const r=(await c.db.query<any>("SELECT quantity,counted_at=$1::timestamptz AS exact FROM internal_stock_items WHERE id='migration'",[counted])).rows[0];assert.equal(r.quantity,7);assert.equal(r.exact,true);}
 finally{await c.app.close()}
});
