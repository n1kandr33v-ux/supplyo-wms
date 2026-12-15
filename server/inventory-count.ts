import type {FastifyInstance} from 'fastify';import type {Database} from './database.ts';import {z} from 'zod';import {randomUUID} from 'node:crypto';import {InternalStockError} from './internal-stock.ts';
const fail=(m:string,s=409)=>new InternalStockError(m,s);
type Context={uid:string|null;location:string;store?:any;warehouse?:string;canEdit:boolean};
const stockProducts=(oz:boolean,bootstrap=false,catalogOnly=false)=>oz?`SELECT c.product_id,c.sku,c.title,c.article,c.barcodes FROM ozon_catalog c WHERE c.store_id=$1 AND c.active AND $2::text<>'' AND ($3::text<>'' AND (${bootstrap?'true':"EXISTS(SELECT 1 FROM internal_stock_items n WHERE n.location=$3 AND n.source_id='ozon:'||c.sku AND n.quantity>0)"}))`:`SELECT p.chrt_id AS product_id,p.chrt_id AS sku,p.title,concat_ws(' · ',p.article,p.size) article,p.barcodes FROM inventory_items p WHERE p.store_id=$1 AND p.warehouse_id=$2 AND ($3::text<>'' AND (${catalogOnly?'true':"p.amount>0 OR EXISTS(SELECT 1 FROM internal_stock_items n WHERE n.location=$3 AND n.source_id='wb:'||p.chrt_id AND n.quantity<>0)"}))`;
export async function registerInventoryCount(app:FastifyInstance,db:Database,context:(req:any,edit?:boolean)=>Promise<Context>,reconcile:()=>Promise<void>){
 await db.exec(`CREATE TABLE IF NOT EXISTS inventory_counts(id text PRIMARY KEY,location text NOT NULL,actor text NOT NULL,created_at bigint NOT NULL,closed_at bigint);CREATE UNIQUE INDEX IF NOT EXISTS inventory_count_active ON inventory_counts(location) WHERE closed_at IS NULL;CREATE TABLE IF NOT EXISTS inventory_count_rows(session_id text NOT NULL REFERENCES inventory_counts(id),source_id text NOT NULL,product_id text NOT NULL,title text NOT NULL,article text NOT NULL,barcodes jsonb NOT NULL,checked_at bigint,actor text,quantity integer,version integer NOT NULL DEFAULT 0,mutation text,PRIMARY KEY(session_id,source_id));`);
 await db.exec('ALTER TABLE inventory_counts ADD COLUMN IF NOT EXISTS bootstrap boolean NOT NULL DEFAULT false');
 async function scope(req:any,edit=false){const c=await context(req,edit);if(!c.store||!c.warehouse)throw fail('Выберите кабинет и склад.');return c;}
 app.get('/api/inventory-count',async(req:any)=>{
 const c=await scope(req),q=z.object({search:z.string().trim().max(200).default(''),barcode:z.string().trim().max(200).default(''),filter:z.enum(['all','pending','checked']).default('all'),page:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
 const session=(await db.query<any>('SELECT id,created_at,bootstrap FROM inventory_counts WHERE location=$1 AND closed_at IS NULL',[c.location])).rows[0];if(!session)return {session:null,items:[],total:0,canEdit:c.canEdit};
 const oz=c.store.marketplace==='ozon';
 // A physical scan may discover a catalog item whose recorded stock is zero,
 // or a product added after counting started. Never reset existing count rows.
 if(q.barcode)await db.query(oz?`INSERT INTO inventory_count_rows(session_id,source_id,product_id,title,article,barcodes) SELECT $1,'ozon:'||c.sku,c.product_id,c.title,c.article,c.barcodes FROM ozon_catalog c WHERE c.store_id=$2 AND c.active AND c.barcodes ? $3 AND EXISTS(SELECT 1 FROM inventory_counts s WHERE s.id=$1 AND s.closed_at IS NULL) ON CONFLICT DO NOTHING`:`INSERT INTO inventory_count_rows(session_id,source_id,product_id,title,article,barcodes) SELECT $1,'wb:'||p.chrt_id,p.chrt_id,p.title,concat_ws(' · ',p.article,p.size),p.barcodes FROM inventory_items p WHERE p.store_id=$2 AND p.warehouse_id=$4 AND p.barcodes ? $3 AND EXISTS(SELECT 1 FROM inventory_counts s WHERE s.id=$1 AND s.closed_at IS NULL) ON CONFLICT DO NOTHING`,oz?[session.id,c.store.id,q.barcode]:[session.id,c.store.id,q.barcode,c.warehouse]);
 const join=oz?`LEFT JOIN ozon_stock_placement p ON p.store_id=$2 AND p.warehouse_id=$3 AND p.product_id=r.product_id LEFT JOIN ozon_catalog c ON c.store_id=$2 AND c.product_id=r.product_id`:`LEFT JOIN inventory_items p ON p.store_id=$2 AND p.warehouse_id=$3 AND p.chrt_id=r.product_id`;
 const eligible=!oz?"(r.checked_at IS NOT NULL OR p.amount>0 OR n.quantity<>0)":session.bootstrap?"(r.checked_at IS NOT NULL OR n.quantity>0 OR n.id IS NULL)":"(r.checked_at IS NOT NULL OR n.quantity>0)";
 // Include marketplace or internal stock without resetting completed counts.
 await db.query(`INSERT INTO inventory_count_rows(session_id,source_id,product_id,title,article,barcodes) SELECT $4,$5||v.sku,v.product_id,v.title,v.article,v.barcodes FROM (${stockProducts(oz,session.bootstrap)}) v WHERE EXISTS(SELECT 1 FROM inventory_counts s WHERE s.id=$4 AND s.closed_at IS NULL) ON CONFLICT DO NOTHING`,[c.store.id,c.warehouse,c.location,session.id,oz?'ozon:':'wb:']);
 const currentBarcodes=oz?'c.barcodes':'p.barcodes';
 const args=[session.id,c.store.id,c.warehouse,c.location,q.search,q.barcode,q.filter];const from=`FROM inventory_count_rows r ${join} LEFT JOIN internal_stock_items n ON n.location=$4 AND n.source_id=r.source_id`;

 // One statement keeps rows, filtered totals and warehouse progress in the same
 // database snapshot even when another employee saves a count concurrently.
 const result=(await db.query<any>(`WITH eligible_rows AS (
 SELECT r.*,${currentBarcodes} AS live_barcodes,coalesce(p.cell,'') cell,coalesce(p.address,'') address,coalesce(p.version,0) placement_version,n.quantity AS current_quantity,n.version AS stock_version,${eligible} AS eligible ${from} WHERE r.session_id=$1
 ), filtered AS (
 SELECT * FROM eligible_rows r WHERE (eligible OR $6<>'')
 AND ($5='' OR strpos(lower(concat_ws(' ',title,article,barcodes::text,cell,address)),lower($5))>0)
 AND ($6='' OR barcodes ? $6 OR live_barcodes ? $6)
 AND ($7='all' OR $7='checked' AND checked_at IS NOT NULL OR $7='pending' AND checked_at IS NULL)
 ), page_rows AS (
 SELECT * FROM filtered ORDER BY (current_quantity IS NOT NULL OR cell<>'' OR address<>'') DESC,title,source_id LIMIT 50 OFFSET $8
 ) SELECT coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM page_rows p),'[]'::jsonb) items,
 (SELECT count(*)::int FROM filtered) total,
 (SELECT jsonb_build_object('total',count(*)::int,'checked',count(*) FILTER(WHERE checked_at IS NOT NULL)::int,'remaining',count(*) FILTER(WHERE checked_at IS NULL)::int) FROM eligible_rows WHERE eligible) progress`,[...args,(q.page-1)*50])).rows[0];
 return {session,...result,items:result.items.map(({live_barcodes,eligible,...row}:any)=>({...row,barcodes:[...new Set([...row.barcodes,...(live_barcodes||[])])]})),canEdit:c.canEdit};
 });
 app.post('/api/inventory-count/start',async(req:any)=>{
 const c=await scope(req,true);await reconcile();const body=z.object({restart:z.boolean().default(false)}).parse(req.body);
 return db.transaction(async tx=>{await tx.query('SELECT id FROM internal_stock_settings WHERE id=1 FOR UPDATE');const old=(await tx.query<any>('SELECT id,bootstrap FROM inventory_counts WHERE location=$1 AND closed_at IS NULL FOR UPDATE',[c.location])).rows[0];if(old&&!body.restart)return {id:old.id};
 const oz=c.store.marketplace==='ozon';
 const known=(await tx.query('SELECT 1 FROM internal_stock_items WHERE location=$1 LIMIT 1',[c.location])).rows.length>0;
 const bootstrap=old?.bootstrap===true||!known;
 const products=(await tx.query<any>(stockProducts(oz,bootstrap),[c.store.id,c.warehouse,c.location])).rows;
 if(!products.length&&!(await tx.query<any>(stockProducts(oz,true,true),[c.store.id,c.warehouse,c.location])).rows.length)throw fail('В выбранном кабинете и складе пока нет загруженных товаров.');
 if(old)await tx.query('UPDATE inventory_counts SET closed_at=$2 WHERE id=$1',[old.id,Date.now()]);const id=randomUUID();await tx.query('INSERT INTO inventory_counts(id,location,actor,created_at,bootstrap) VALUES($1,$2,$3,$4,$5)',[id,c.location,c.uid,Date.now(),bootstrap]);for(const p of products)await tx.query('INSERT INTO inventory_count_rows(session_id,source_id,product_id,title,article,barcodes) VALUES($1,$2,$3,$4,$5,$6)',[id,(oz?'ozon:':'wb:')+p.sku,p.product_id,p.title,p.article,JSON.stringify(p.barcodes)]);return {id,count:products.length};});
 });
 app.post('/api/inventory-count/check',async(req:any)=>{
 const c=await scope(req,true);await reconcile();const b=z.object({session:z.string().uuid(),source:z.string().max(100),version:z.number().int().nonnegative(),stockVersion:z.number().int().nullable(),placementVersion:z.number().int().nonnegative(),quantity:z.number().int().min(0).max(1000000),cell:z.string().trim().max(80),address:z.string().trim().max(160),mutation:z.string().uuid()}).parse(req.body);
 return db.transaction(async tx=>{await tx.query('SELECT id FROM internal_stock_settings WHERE id=1 FOR UPDATE');const session=(await tx.query('SELECT 1 FROM inventory_counts WHERE id=$1 AND location=$2 AND closed_at IS NULL FOR UPDATE',[b.session,c.location])).rows[0];if(!session)throw fail('Этот пересчёт уже завершён или заменён новым.');const row=(await tx.query<any>('SELECT * FROM inventory_count_rows WHERE session_id=$1 AND source_id=$2 FOR UPDATE',[b.session,b.source])).rows[0];if(!row)throw fail('Товар не найден.',404);if(row.mutation===b.mutation)return {ok:true};if(row.version!==b.version)throw fail('Позицию уже пересчитал другой сотрудник. Обновите список.');
 const item=(await tx.query<any>('SELECT * FROM internal_stock_items WHERE location=$1 AND source_id=$2 FOR UPDATE',[c.location,b.source])).rows[0];if((item?.version??null)!==b.stockVersion)throw fail('Остаток изменился после открытия формы. Обновите список и проверьте количество.');
 if(c.store.marketplace==='ozon'){await tx.query('INSERT INTO ozon_stock_placement(store_id,product_id,warehouse_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[c.store.id,row.product_id,c.warehouse]);const p=(await tx.query<any>('SELECT version FROM ozon_stock_placement WHERE store_id=$1 AND product_id=$2 AND warehouse_id=$3 FOR UPDATE',[c.store.id,row.product_id,c.warehouse])).rows[0];if(p.version!==b.placementVersion)throw fail('Размещение изменилось. Обновите список.');await tx.query('UPDATE ozon_stock_placement SET cell=$4,address=$5,version=version+1 WHERE store_id=$1 AND product_id=$2 AND warehouse_id=$3',[c.store.id,row.product_id,c.warehouse,b.cell,b.address]);}
 else{const p=(await tx.query<any>('SELECT version FROM inventory_items WHERE store_id=$1 AND warehouse_id=$2 AND chrt_id=$3 FOR UPDATE',[c.store.id,c.warehouse,row.product_id])).rows[0];if(!p||p.version!==b.placementVersion)throw fail('Размещение или остаток WB обновились. Обновите список.');await tx.query('UPDATE inventory_items SET cell=$4,address=$5,version=version+1 WHERE store_id=$1 AND warehouse_id=$2 AND chrt_id=$3',[c.store.id,c.warehouse,row.product_id,b.cell,b.address]);}
 const id=item?.id||randomUUID();if(item)await tx.query('UPDATE internal_stock_items SET quantity=$2,cell=$3,address=$4,counted_at=clock_timestamp(),version=version+1 WHERE id=$1',[id,b.quantity,b.cell,b.address]);else await tx.query('INSERT INTO internal_stock_items(id,location,source_id,title,article,barcodes,cell,address,quantity) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id,c.location,b.source,row.title,row.article,JSON.stringify(row.barcodes),b.cell,b.address,b.quantity]);
 await tx.query("INSERT INTO internal_stock_movements(id,item_id,delta,balance,kind,reference,actor) VALUES($1,$2,$3,$4,'manual',$5,$6)",[randomUUID(),id,b.quantity-(item?.quantity||0),b.quantity,'Инвентаризация · '+b.session,c.uid]);await tx.query('UPDATE inventory_count_rows SET checked_at=$3,actor=$4,quantity=$5,version=version+1,mutation=$6 WHERE session_id=$1 AND source_id=$2',[b.session,b.source,Date.now(),c.uid,b.quantity,b.mutation]);return {ok:true};});
 });
}
