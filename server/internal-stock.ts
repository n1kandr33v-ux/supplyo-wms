import {registerInventoryCount} from './inventory-count.ts';
import type {FastifyInstance} from 'fastify';
import type {Database,Queries} from './database.ts';
import type {Access} from './access.ts';
import type {Employees} from './employees.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';

export const stockLocation=(store:string,warehouse:string)=>JSON.stringify(['store',store,warehouse]);
export class InternalStockError extends Error {constructor(message:string,public statusCode=409){super(message)}}
const fail=(message:string,statusCode=409)=>new InternalStockError(message,statusCode);
const product=z.object({title:z.string().trim().min(1).max(500),article:z.string().trim().max(200).default(''),barcodes:z.array(z.string().trim().min(1).max(100)).max(30).default([]),cell:z.string().trim().max(80).default(''),address:z.string().trim().max(160).default('')});
/** Separate from marketplace snapshots: catalog refresh must never replace physical quantities. */
export async function registerInternalStock(app:FastifyInstance,db:Database,userId:(req:any)=>Promise<string|null>,access:Access,employees:Employees,warehouses:(s:any)=>Promise<{id:string;name:string}[]>){
 await db.exec(`CREATE TABLE IF NOT EXISTS internal_stock_items(
  id text PRIMARY KEY,location text NOT NULL,source_id text NOT NULL,title text NOT NULL,article text NOT NULL,barcodes jsonb NOT NULL,cell text NOT NULL,address text NOT NULL,
  quantity integer NOT NULL,version integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(location,source_id));
 CREATE TABLE IF NOT EXISTS internal_stock_movements(id text PRIMARY KEY,item_id text NOT NULL REFERENCES internal_stock_items(id),delta integer NOT NULL,balance integer NOT NULL,kind text NOT NULL,reference text NOT NULL,actor text,created_at timestamptz NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS internal_stock_movements_item ON internal_stock_movements(item_id,created_at);
 CREATE TABLE IF NOT EXISTS internal_stock_shipments(marketplace text NOT NULL,store_id text NOT NULL,shipment text NOT NULL,PRIMARY KEY(marketplace,store_id,shipment));
 CREATE TABLE IF NOT EXISTS internal_stock_settings(id integer PRIMARY KEY);
 `);
 // Absolute stock confirmations are the temporal baseline, including pre-migration recounts.
 await db.exec(`ALTER TABLE internal_stock_items ADD COLUMN IF NOT EXISTS counted_at timestamptz;
 UPDATE internal_stock_items n SET counted_at=greatest(n.created_at,coalesce((SELECT max(m.created_at) FROM internal_stock_movements m WHERE m.item_id=n.id AND m.kind='manual'),n.created_at)) WHERE counted_at IS NULL;
 ALTER TABLE internal_stock_items ALTER COLUMN counted_at SET DEFAULT clock_timestamp();
 ALTER TABLE internal_stock_items ALTER COLUMN counted_at SET NOT NULL;
 CREATE TABLE IF NOT EXISTS internal_stock_reconciliation_issues(marketplace text NOT NULL,store_id text NOT NULL,warehouse_id text NOT NULL,shipment text NOT NULL,reason text NOT NULL,checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(marketplace,store_id,shipment));`);
 // One-time baseline: deploying inventory must not charge historical shipments.
 await db.transaction(async tx=>{
  const fresh=(await tx.query('INSERT INTO internal_stock_settings(id) VALUES(1) ON CONFLICT DO NOTHING RETURNING id')).rows.length;
  if(fresh){
   await tx.query("INSERT INTO internal_stock_shipments SELECT 'wb',store_id,id FROM fulfillment_supplies WHERE closed=true ON CONFLICT DO NOTHING");
   await tx.query("INSERT INTO internal_stock_shipments SELECT 'ozon',store_id,posting_number FROM ozon_postings WHERE status IN ('delivering','delivered') ON CONFLICT DO NOTHING");
  }
 });
 async function context(req:any,edit=false){
  const uid=await userId(req);if(!uid)throw fail('Войдите в аккаунт.',401);
  const q=z.object({store:z.string().max(1000).optional(),warehouse:z.string().min(1).max(150).optional(),physical:z.string().max(150).optional(),team:z.string().max(1000).optional()}).parse(req.query);
  const paid=(await db.query('SELECT 1 FROM subscriptions WHERE user_id=$1 AND expires>$2 AND cabinet_limit>0',[uid,Date.now()])).rows.length;
  if(q.store){
   const s=await access.resolve(uid,q.store);if(!s)throw fail('Магазин не найден или доступ отозван.',404);
   if((edit&&!paid&&!s.employee)||(s.permissions&&!s.permissions.includes(edit?'stocks':'view')))throw fail('Нет доступа к остаткам.',403);
   if(!q.warehouse||(s.scope?s.scope!==q.warehouse:!(await access.stockWarehouses(s,await warehouses(s))).some(w=>w.id===q.warehouse)))throw fail('Нет доступа к этому складу.',403);
   return {uid,location:stockLocation(s.id,q.warehouse),store:s,warehouse:q.warehouse,canEdit:(!!paid||!!s.employee)&&(!s.permissions||s.permissions.includes('stocks'))};
  }
  let owner=uid,allowed:any[]=[];
  if(q.team){const member=(await employees.memberships(uid)).find(m=>m.id===q.team);if(!member||!member.permissions.includes(edit?'stocks':'view'))throw fail('Нет доступа к складу.',403);owner=member.ownerId;allowed=[member.warehouse];}
  else {if(!paid)throw fail('Нужна подписка или доступ сотрудника.',403);allowed=(await db.query<any>("SELECT data FROM workspace_documents WHERE user_id=$1 AND kind='warehouses'",[uid])).rows[0]?.data||[];}
  if(!q.physical||!allowed.some(w=>w.id===q.physical))throw fail('Выберите доступный склад.',403);
  return {uid,location:JSON.stringify(['physical',owner,q.physical]),canEdit:!q.team||(await employees.memberships(uid)).find(m=>m.id===q.team)!.permissions.includes('stocks')};
 }
 await registerInventoryCount(app,db,context,()=>running??=(reconcile().finally(()=>{running=undefined})));
 async function debit(tx:Queries,store:string,warehouse:string,source:string,barcodes:string[],quantity:number,reference:string,at:string|null){
  const location=stockLocation(store,warehouse);
  let rows=(await tx.query<any>('SELECT * FROM internal_stock_items WHERE location=$1 AND source_id=$2 FOR UPDATE',[location,source])).rows;
  if(!rows.length&&barcodes.length){
   const candidates=(await tx.query<any>('SELECT chrt_id FROM inventory_items WHERE store_id=$1 AND warehouse_id=$2 AND barcodes ?| $3::text[]',[store,warehouse,barcodes])).rows;
   if(candidates.length===1)rows=(await tx.query<any>('SELECT * FROM internal_stock_items WHERE location=$1 AND source_id=$2 FOR UPDATE',[location,'wb:'+candidates[0].chrt_id])).rows;
  }
  // An ambiguous barcode must never debit an arbitrary size. Exact source IDs take priority.
  if(rows.length!==1)return;
  const item=rows[0];
  const after=(await tx.query<{after:boolean}>('SELECT $2::timestamptz>counted_at AS after FROM internal_stock_items WHERE id=$1',[item.id,at])).rows[0].after;
  if(!after)return;
  const balance=item.quantity-quantity;
  await tx.query('UPDATE internal_stock_items SET quantity=$2,version=version+1 WHERE id=$1',[item.id,balance]);
  await tx.query("INSERT INTO internal_stock_movements(id,item_id,delta,balance,kind,reference) VALUES($1,$2,$3,$4,'shipment',$5)",[randomUUID(),item.id,-quantity,balance,reference]);
 }
 const validTime=(v:string|null)=>!!v&&/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=Date.now();
 async function reconcile(){
  await db.transaction(async tx=>{
   // Serialize reconciliation and manual corrections, also across processes.
   await tx.query('SELECT id FROM internal_stock_settings WHERE id=1 FOR UPDATE');
   const wb=(await tx.query<any>(`SELECT s.store_id,s.id,s.delivered_at FROM fulfillment_supplies s WHERE s.closed=true AND NOT EXISTS(SELECT 1 FROM internal_stock_shipments e WHERE e.marketplace='wb' AND e.store_id=s.store_id AND e.shipment=s.id) ORDER BY coalesce((SELECT checked_at FROM internal_stock_reconciliation_issues q WHERE q.marketplace='wb' AND q.store_id=s.store_id AND q.shipment=s.id),'epoch'::timestamptz),s.store_id,s.id LIMIT 100`)).rows;
   for(const s of wb){
    if(!validTime(s.delivered_at)){
     await tx.query("INSERT INTO internal_stock_reconciliation_issues(marketplace,store_id,warehouse_id,shipment,reason) SELECT 'wb',$1,coalesce(warehouse_id,''),id,'Нет достоверного времени передачи' FROM fulfillment_supplies WHERE store_id=$1 AND id=$2 ON CONFLICT(marketplace,store_id,shipment) DO UPDATE SET checked_at=clock_timestamp()",[s.store_id,s.id]);continue;
    }
    await tx.query("DELETE FROM internal_stock_reconciliation_issues WHERE marketplace='wb' AND store_id=$1 AND shipment=$2",[s.store_id,s.id]);
    const items=(await tx.query<any>('SELECT id,snapshot FROM fulfillment_items WHERE store_id=$1 AND supply_id=$2 ORDER BY id',[s.store_id,s.id])).rows;
    for(const i of items){const snap=i.snapshot;await debit(tx,s.store_id,String(snap.warehouseId),'wb:'+String(snap.chrtId||''),snap.skus||[],1,'WB · '+s.id+' · '+i.id,s.delivered_at);}
    await tx.query("INSERT INTO internal_stock_shipments VALUES('wb',$1,$2)",[s.store_id,s.id]);
   }
   const oz=(await tx.query<any>(`SELECT p.store_id,p.posting_number,p.warehouse_id,p.products,p.stock_shipped_at,p.delivering_date FROM ozon_postings p WHERE (p.stock_shipped_at IS NOT NULL OR p.status IN ('delivering','delivered')) AND NOT EXISTS(SELECT 1 FROM internal_stock_shipments e WHERE e.marketplace='ozon' AND e.store_id=p.store_id AND e.shipment=p.posting_number) ORDER BY coalesce((SELECT checked_at FROM internal_stock_reconciliation_issues q WHERE q.marketplace='ozon' AND q.store_id=p.store_id AND q.shipment=p.posting_number),'epoch'::timestamptz),p.store_id,p.posting_number LIMIT 100`)).rows;
   for(const p of oz){
    if(!validTime(p.delivering_date)){
     await tx.query("INSERT INTO internal_stock_reconciliation_issues(marketplace,store_id,warehouse_id,shipment,reason) VALUES('ozon',$1,$2,$3,'Нет достоверного времени передачи') ON CONFLICT(marketplace,store_id,shipment) DO UPDATE SET checked_at=clock_timestamp()",[p.store_id,p.warehouse_id,p.posting_number]);continue;
    }
    await tx.query("DELETE FROM internal_stock_reconciliation_issues WHERE marketplace='ozon' AND store_id=$1 AND shipment=$2",[p.store_id,p.posting_number]);
    for(const i of p.products){const canonical=(await tx.query<any>('SELECT sku FROM ozon_catalog WHERE store_id=$1 AND skus ? $2',[p.store_id,i.sku])).rows[0]?.sku||i.sku;const exact=(await tx.query('SELECT 1 FROM internal_stock_items WHERE location=$1 AND source_id=$2',[stockLocation(p.store_id,p.warehouse_id),'ozon:'+i.sku])).rows.length;await debit(tx,p.store_id,p.warehouse_id,'ozon:'+(exact?i.sku:canonical),[],i.quantity,'Ozon · '+p.posting_number,p.delivering_date);}await tx.query("INSERT INTO internal_stock_shipments VALUES('ozon',$1,$2)",[p.store_id,p.posting_number]);}
  });
 }
 app.get('/api/internal-stock/warehouses',async req=>{
  const uid=await userId(req),paid=(await db.query('SELECT 1 FROM subscriptions WHERE user_id=$1 AND expires>$2 AND cabinet_limit>0',[uid,Date.now()])).rows.length;
  const own=paid?(await db.query<any>("SELECT data FROM workspace_documents WHERE user_id=$1 AND kind='warehouses'",[uid])).rows[0]?.data||[]:[];
  return {warehouses:[...own.map((w:any)=>({id:w.id,name:w.name,team:''})),...(await employees.memberships(uid)).filter(m=>m.permissions.includes('view')).map(m=>({id:m.warehouse.id,name:m.warehouse.name+' · '+m.ownerName,team:m.id}))]};
 });
 app.get('/api/internal-stock',async req=>{
  const c=await context(req);const q=z.object({search:z.string().max(200).default(''),page:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
  const where="location=$1 AND ($2='' OR strpos(lower(concat_ws(' ',title,article,cell,address,barcodes::text)),lower($2))>0)";
  const items=(await db.query<any>(`SELECT * FROM internal_stock_items WHERE ${where} ORDER BY title,id LIMIT 100 OFFSET $3`,[c.location,q.search,(q.page-1)*100])).rows;
  const summary=(await db.query<any>(`SELECT count(*)::int total,coalesce(sum(quantity),0)::bigint quantity,count(*) FILTER(WHERE quantity<0)::int deficits FROM internal_stock_items WHERE ${where}`,[c.location,q.search])).rows[0];
  return {items,...summary,canEdit:c.canEdit};
 });
 app.get('/api/internal-stock/ozon-catalog',async req=>{
  const c=await context(req);if(!c.store||c.store.marketplace!=='ozon')throw fail('Выберите кабинет Ozon.',400);
  const q=z.object({search:z.string().max(200).default(''),page:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
  const products=(await db.query<any>(`SELECT DISTINCT ON (product->>'sku') product FROM ozon_postings p CROSS JOIN LATERAL jsonb_array_elements(p.products) product WHERE store_id=$1 AND warehouse_id=$2 AND ($3='' OR strpos(lower(product::text),lower($3))>0) ORDER BY product->>'sku',p.created_at DESC`,[c.store.id,c.warehouse,q.search])).rows.map(r=>r.product);
  const known=(await db.query<any>('SELECT * FROM internal_stock_items WHERE location=$1',[c.location])).rows;
  return {items:products.slice((q.page-1)*100,q.page*100).map(p=>({...p,internal:known.find(i=>i.source_id==='ozon:'+p.sku)||null})),total:products.length,canEdit:c.canEdit};
 });

 await db.exec(`CREATE TABLE IF NOT EXISTS internal_stock_imports(id text PRIMARY KEY,location text NOT NULL,actor text NOT NULL,rows jsonb NOT NULL,done boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now());`);
 await db.exec(`ALTER TABLE internal_stock_imports ADD COLUMN IF NOT EXISTS filename text NOT NULL DEFAULT 'Excel';`);
 app.get('/api/internal-stock/imports',async req=>{const c=await context(req);return {imports:(await db.query<any>(`SELECT id,filename,created_at,jsonb_array_length(rows) AS count FROM internal_stock_imports WHERE location=$1 AND done ORDER BY created_at DESC LIMIT 200`,[c.location])).rows};});
 // Compare the actual quantities per product, independent of file name and row order.
 async function findDuplicateReceipt(query:Pick<Database,'query'>,location:string,rows:{source:string;quantity:number}[]){
  const quantities=rows.map(({source,quantity})=>({source,quantity}));
  const match=(await query.query<{filename:string;created_at:string}>(
   "SELECT filename,created_at FROM internal_stock_imports WHERE location=$1 AND done AND jsonb_array_length(rows)=$2 AND rows @> $3::jsonb ORDER BY created_at DESC LIMIT 1",
   [location,rows.length,JSON.stringify(quantities)]
  )).rows[0];
  return match?{filename:match.filename,createdAt:match.created_at}:null;
 }
 app.post('/api/internal-stock/import-preview',async req=>{
  const c=await context(req,true);if(!c.store||c.store.marketplace==='ozon')throw fail('Выберите кабинет WB.',400);
  const b=z.object({filename:z.string().trim().min(1).max(255).default('Excel'),rows:z.array(z.object({barcode:z.string().regex(/^\d{6,30}$/),quantity:z.number().int().positive().max(1000000)})).min(1).max(5000)}).parse(req.body);
  const catalog=(await db.query<any>('SELECT * FROM inventory_items WHERE store_id=$1 AND warehouse_id=$2',[c.store.id,c.warehouse])).rows;
  const merged=new Map<string,any>();
  for(const row of b.rows){const matches=catalog.filter(i=>i.barcodes.includes(row.barcode));if(matches.length!==1)throw fail('Баркод '+row.barcode+': '+(matches.length?'найдено несколько товаров':'товар не найден')+'. Файл не загружен.',400);const i=matches[0],source='wb:'+i.chrt_id,old=merged.get(source);if(old)old.quantity+=row.quantity;else merged.set(source,{source,title:i.title,article:[i.article,i.size].filter(Boolean).join(' · '),barcode:row.barcode,barcodes:i.barcodes,cell:i.cell,address:i.address,quantity:row.quantity});}
  const rows=[...merged.values()];if(rows.some(r=>r.quantity>1000000))throw fail('Слишком большое количество.',400);
  const id=randomUUID();await db.query('INSERT INTO internal_stock_imports(id,location,actor,rows,filename) VALUES($1,$2,$3,$4,$5)',[id,c.location,c.uid,JSON.stringify(rows),b.filename]);
  const current=(await db.query<{source_id:string;quantity:number}>('SELECT source_id,quantity FROM internal_stock_items WHERE location=$1 AND source_id=ANY($2::text[])',[c.location,rows.map(r=>r.source)])).rows;
  const balances=new Map(current.map(r=>[r.source_id,r.quantity]));
  const duplicate=await findDuplicateReceipt(db,c.location,rows);
  return {id,duplicate,count:rows.length,quantity:rows.reduce((n,r)=>n+r.quantity,0),items:rows.map(r=>{const before=balances.get(r.source)??0;return {title:r.title,article:r.article,barcode:r.barcode,quantity:r.quantity,before,after:before+r.quantity}})};

 });
 app.post('/api/internal-stock/import-confirm',async req=>{
  const c=await context(req,true),b=z.object({id:z.string().uuid(),allowDuplicate:z.boolean().default(false)}).parse(req.body);
  return db.transaction(async tx=>{
   await tx.query('SELECT id FROM internal_stock_settings WHERE id=1 FOR UPDATE');
   const job=(await tx.query<any>('SELECT * FROM internal_stock_imports WHERE id=$1 AND location=$2 AND actor=$3 FOR UPDATE',[b.id,c.location,c.uid])).rows[0];if(!job)throw fail('Загрузка не найдена.',404);if(job.done)return {ok:true};
   if(!b.allowDuplicate&&await findDuplicateReceipt(tx,c.location,job.rows))throw fail('Такие же количества уже загрузили на этот склад. Откройте файл заново, чтобы проверить повтор.',409);
   for(const r of job.rows){let i=(await tx.query<any>('SELECT * FROM internal_stock_items WHERE location=$1 AND source_id=$2 FOR UPDATE',[c.location,r.source])).rows[0];
    if(!i){i={id:randomUUID(),quantity:0};await tx.query('INSERT INTO internal_stock_items(id,location,source_id,title,article,barcodes,cell,address,quantity) VALUES($1,$2,$3,$4,$5,$6,$7,$8,0)',[i.id,c.location,r.source,r.title,r.article,JSON.stringify(r.barcodes),r.cell,r.address]);}
    const balance=i.quantity+r.quantity;if(balance>1000000)throw fail('Суммарный остаток превышает 1000000: '+r.title);
    await tx.query('UPDATE internal_stock_items SET quantity=$2,version=version+1 WHERE id=$1',[i.id,balance]);
    await tx.query("INSERT INTO internal_stock_movements(id,item_id,delta,balance,kind,reference,actor) VALUES($1,$2,$3,$4,'receipt',$5,$6)",[randomUUID(),i.id,r.quantity,balance,'Excel · '+job.id,c.uid]);
   }
   await tx.query('UPDATE internal_stock_imports SET done=true WHERE id=$1',[job.id]);return {ok:true};
  });
 });
 app.post('/api/internal-stock',async req=>{
  const c=await context(req,true);const b=product.extend({quantity:z.number().int().min(0).max(1000000),source:z.string().max(150).optional()}).parse(req.body);
  let details=b,source='manual:'+randomUUID();
  if(b.source){
   if(!c.store)throw fail('Выберите кабинет.');source=b.source;
   if(c.store.marketplace==='ozon'){
    const p=(await db.query<any>("SELECT product FROM ozon_postings p CROSS JOIN LATERAL jsonb_array_elements(p.products) product WHERE store_id=$1 AND warehouse_id=$2 AND product->>'sku'=$3 LIMIT 1",[c.store.id,c.warehouse,source.replace(/^ozon:/,'')])).rows[0]?.product;
    const catalog=(await db.query<any>('SELECT c.*,p.cell,p.address FROM ozon_catalog c LEFT JOIN ozon_stock_placement p ON p.store_id=c.store_id AND p.product_id=c.product_id AND p.warehouse_id=$3 WHERE c.store_id=$1 AND c.sku=$2 AND c.active',[c.store.id,source.replace(/^ozon:/,''),c.warehouse])).rows[0];
    if(catalog)details={...b,title:catalog.title,article:catalog.article,barcodes:catalog.barcodes,cell:catalog.cell||'',address:catalog.address||''};else{if(!p||source!=='ozon:'+p.sku)throw fail('Товар не найден.',404);details={...b,title:p.name||p.offer_id,article:p.offer_id,barcodes:[]};}
   }else{const p=(await db.query<any>('SELECT * FROM inventory_items WHERE store_id=$1 AND warehouse_id=$2 AND chrt_id=$3',[c.store.id,c.warehouse,source.replace(/^wb:/,'')])).rows[0];if(!p||source!=='wb:'+p.chrt_id)throw fail('Товар не найден.',404);details={...b,title:p.title,article:[p.article,p.size].filter(Boolean).join(' · '),barcodes:p.barcodes,cell:p.cell,address:p.address};}
  }
  return db.transaction(async tx=>{
   await tx.query('SELECT id FROM internal_stock_settings WHERE id=1 FOR UPDATE');
   if((await tx.query('SELECT 1 FROM internal_stock_items WHERE location=$1 AND source_id=$2',[c.location,source])).rows.length)throw fail('Остаток уже задан. Обновите таблицу.');
   const id=randomUUID();await tx.query('INSERT INTO internal_stock_items(id,location,source_id,title,article,barcodes,cell,address,quantity) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,c.location,source,details.title,details.article,JSON.stringify(details.barcodes),details.cell,details.address,b.quantity]);
   await tx.query("INSERT INTO internal_stock_movements(id,item_id,delta,balance,kind,reference,actor) VALUES($1,$2,$3,$3,'manual','Начальный остаток',$4)",[randomUUID(),id,b.quantity,c.uid]);return {id};
  });
 });
 app.post('/api/internal-stock/:id',async req=>{
  const c=await context(req,true),b=z.object({version:z.number().int().positive(),quantity:z.number().int().min(0).max(1000000),reason:z.string().trim().min(1).max(300)}).parse(req.body);
  return db.transaction(async tx=>{
   await tx.query('SELECT id FROM internal_stock_settings WHERE id=1 FOR UPDATE');
   const i=(await tx.query<any>('SELECT * FROM internal_stock_items WHERE id=$1 AND location=$2 FOR UPDATE',[(req.params as any).id,c.location])).rows[0];if(!i)throw fail('Товар не найден.',404);if(i.version!==b.version)throw fail('Остаток изменился. Обновите таблицу.');
   await tx.query('UPDATE internal_stock_items SET quantity=$2,counted_at=clock_timestamp(),version=version+1 WHERE id=$1',[i.id,b.quantity]);
   await tx.query("INSERT INTO internal_stock_movements(id,item_id,delta,balance,kind,reference,actor) VALUES($1,$2,$3,$4,'manual',$5,$6)",[randomUUID(),i.id,b.quantity-i.quantity,b.quantity,b.reason,c.uid]);return {ok:true};
  });
 });
 app.get('/api/internal-stock/:id/history',async req=>{const c=await context(req);return {movements:(await db.query(`SELECT m.delta,m.balance,m.kind,m.reference,m.created_at FROM internal_stock_movements m JOIN internal_stock_items i ON i.id=m.item_id WHERE i.id=$1 AND i.location=$2 AND m.delta<>0 ORDER BY m.created_at DESC,CASE WHEN m.kind='shipment' THEN m.balance ELSE -m.balance END,m.id LIMIT 100`,[(req.params as any).id,c.location])).rows};});
 let running:Promise<void>|undefined,stopped=false;
 return {tick:()=>{if(stopped)return Promise.resolve();return running??=(reconcile().finally(()=>{running=undefined}));},close:async()=>{stopped=true;await running;}};
}
