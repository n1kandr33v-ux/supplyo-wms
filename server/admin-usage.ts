import type {Database} from './database.ts';
export async function adminUsage(db:Database,q:string,page:number,days:number,rootEmail:string){
 const from=Date.now()-days*86400000;
 const cte=`WITH wb_orders AS (
 SELECT o.store_id,o.id,o.created_at,i.printed,i.status,sp.delivered_at FROM orders o
 LEFT JOIN fulfillment_items i ON i.store_id=o.store_id AND i.id=o.id
 LEFT JOIN fulfillment_supplies sp ON sp.store_id=i.store_id AND sp.id=i.supply_id
 UNION ALL SELECT i.store_id,i.id,nullif(i.snapshot->>'createdAt',''),i.printed,i.status,sp.delivered_at
 FROM fulfillment_items i LEFT JOIN fulfillment_supplies sp ON sp.store_id=i.store_id AND sp.id=i.supply_id
 WHERE NOT EXISTS(SELECT 1 FROM orders o WHERE o.store_id=i.store_id AND o.id=i.id)
 ), tracked AS (
 SELECT store_id,id,created_at,coalesce(printed AND status='Готов',false) assembled,
 (delivered_at IS NULL AND coalesce(status,'Ожидает')<>'Готов') waiting FROM wb_orders
 UNION ALL SELECT p.store_id,p.posting_number,p.created_at,coalesce(t.state='done',false),
 (p.status IN ('awaiting_packaging','awaiting_registration') AND coalesce(t.state,'')<>'done') FROM ozon_postings p
 LEFT JOIN ozon_ship_tasks t ON t.store_id=p.store_id AND t.posting_number=p.posting_number WHERE p.status<>'cancelled'
 ), period AS (
 SELECT * FROM tracked WHERE nullif(created_at,'')::timestamptz>=to_timestamp($2::double precision/1000)
 AND nullif(created_at,'')::timestamptz<=now()
 ), per_store AS (
 SELECT store_id,count(*)::int total,count(*) FILTER(WHERE assembled)::int assembled,count(*) FILTER(WHERE waiting)::int waiting FROM period GROUP BY store_id
 ), clients AS (
 SELECT u.id,u.name,u.email,count(s.id)::int cabinets,coalesce(sum(m.total),0)::int orders,
 coalesce(sum(m.assembled),0)::int assembled,coalesce(sum(m.waiting),0)::int waiting,max(s.last_synced) last_sync
 FROM users u LEFT JOIN stores s ON s.user_id=u.id AND s.status<>'removed'
 LEFT JOIN per_store m ON m.store_id=s.id
 WHERE lower(u.email)<>$3 AND (u.email ILIKE $1 OR u.name ILIKE $1 OR EXISTS(SELECT 1 FROM stores c WHERE c.user_id=u.id AND c.status<>'removed' AND c.name ILIKE $1))
 GROUP BY u.id,u.name,u.email
 )`;
 const params=['%'+q+'%',from,rootEmail];
 const rows=(await db.query(cte+' SELECT * FROM clients ORDER BY assembled DESC,orders DESC,email LIMIT 50 OFFSET $4',[...params,(page-1)*50])).rows;
 const total=(await db.query<{total:number}>(cte+' SELECT count(*)::int total FROM clients',params)).rows[0].total;
 return {rows,total,days};
}
