import type {Database} from './database.ts';
export type ShippingOrder={id:string;article?:string;created:string|null;state:'waiting'|'shipped';shipped?:string|null;batch?:string|null};
const hour=3600000;
const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
const timestamp=(s:string|null|undefined)=>s&&/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s)?Date.parse(s):NaN;
export function ozonShippingMetrics(rows:{id:string;article?:string;created_at:string;status:string;shipment_date?:string|null;shipment_date_without_delay?:string|null}[],now=Date.now()){
 const unique=[...new Map(rows.map(r=>[r.id,r])).values()];
 const waiting=unique.filter(r=>['awaiting_packaging','awaiting_deliver','acceptance_in_progress'].includes(r.status));
 const recommended=waiting.filter(r=>Number.isFinite(timestamp(r.shipment_date))).sort((a,b)=>timestamp(a.shipment_date)-timestamp(b.shipment_date));
 const deadlines=waiting.filter(r=>Number.isFinite(timestamp(r.shipment_date_without_delay))).sort((a,b)=>timestamp(a.shipment_date_without_delay)-timestamp(b.shipment_date_without_delay));
 const late=deadlines.filter(r=>timestamp(r.shipment_date_without_delay)<now);
 const nearest=deadlines[0];
 const grouped=new Map<number,number>();
 for(const r of deadlines){const time=timestamp(r.shipment_date_without_delay);grouped.set(time,(grouped.get(time)||0)+1);}
 const schedule=[...grouped].slice(0,4).map(([time,count])=>({deadline:new Date(time).toISOString(),count,overdue:time<now}));
 const dailyOrders=Array.from({length:7},(_,i)=>{
  const date=dayFormat.format(new Date(now-(6-i)*24*hour));
  const cohort=unique.filter(r=>Number.isFinite(timestamp(r.created_at))&&timestamp(r.created_at)<=now&&dayFormat.format(new Date(timestamp(r.created_at)))===date);
  return {date,orders:cohort.length,onTimeCount:cohort.filter(r=>['delivering','delivered'].includes(r.status)).length};
 });
 return {waiting:waiting.length,schedule,nearestCount:nearest?grouped.get(timestamp(nearest.shipment_date_without_delay))||0:0,nearestAt:nearest?.shipment_date_without_delay??null,nearestId:nearest?.id??null,remainingHours:nearest?(timestamp(nearest.shipment_date_without_delay)-now)/hour:null,
  pastRecommended:recommended.filter(r=>timestamp(r.shipment_date)<now).length,overdue:late.length,unknownRecommended:waiting.length-recommended.length,unknownDeadline:waiting.length-deadlines.length,dailyOrders,
  overdueOrders:late.sort((a,b)=>timestamp(a.shipment_date_without_delay)-timestamp(b.shipment_date_without_delay)).slice(0,20).map(r=>({id:r.id,article:r.article||'Отправление № '+r.id,deadline:r.shipment_date_without_delay}))};
}
export function shippingMetrics(input:ShippingOrder[],now=Date.now()){
 const orders=new Map<string,ShippingOrder>();
 for(const o of input){const previous=orders.get(o.id);if(!previous||o.state==='shipped'||previous.state!=='shipped')orders.set(o.id,o);}
 const waiting=[...orders.values()].filter(o=>o.state==='waiting');
 const aged=waiting.map(o=>({...o,age:(now-timestamp(o.created))/hour})).filter(o=>Number.isFinite(o.age)&&o.age>=0).sort((a,b)=>b.age-a.age);
 const shipped=[...orders.values()].filter(o=>o.state==='shipped'&&Number.isFinite(timestamp(o.shipped))&&timestamp(o.shipped)<=now).sort((a,b)=>timestamp(b.shipped)-timestamp(a.shipped));
 const recent=shipped.filter(o=>timestamp(o.shipped)>=now-7*24*hour);
 const observations=recent.map(o=>({hours:(timestamp(o.shipped)-timestamp(o.created))/hour,day:dayFormat.format(new Date(timestamp(o.shipped)))})).filter(o=>Number.isFinite(o.hours)&&o.hours>=0);
 const valid=observations.map(o=>o.hours);
 const daily=Array.from({length:7},(_,i)=>{const date=dayFormat.format(new Date(now-(6-i)*24*hour)),values=observations.filter(o=>o.day===date).map(o=>o.hours);return {date,count:values.length,averageHours:values.length?values.reduce((a,b)=>a+b,0)/values.length:null};});
 const dailyOrders=Array.from({length:7},(_,i)=>{
  const date=dayFormat.format(new Date(now-(6-i)*24*hour));
  const cohort=[...orders.values()].filter(o=>Number.isFinite(timestamp(o.created))&&timestamp(o.created)<=now&&dayFormat.format(new Date(timestamp(o.created)))===date);
  const unknown=cohort.filter(o=>o.state==='shipped'&&(!Number.isFinite(timestamp(o.shipped))||timestamp(o.shipped)>now||timestamp(o.shipped)<timestamp(o.created))).length;
  return {date,orders:cohort.length,onTimeCount:unknown?null:cohort.filter(o=>o.state==='shipped'&&timestamp(o.shipped)<=now&&timestamp(o.shipped)>=timestamp(o.created)&&timestamp(o.shipped)-timestamp(o.created)<=13*hour).length};
 });
 const overdue=aged.filter(o=>o.age>13),last=shipped[0];
 return {targetHours:13,periodDays:7,waiting:waiting.length,unknownWaiting:waiting.length-aged.length,oldestHours:aged[0]?.age??null,overdue:overdue.length,
  averageHours:valid.length?valid.reduce((a,b)=>a+b,0)/valid.length:null,onTimePercent:valid.length?Math.round(valid.filter(h=>h<=13).length/valid.length*100):null,
  daily,dailyOrders,sampleCount:valid.length,unknownShipped:recent.length-valid.length,lastShipmentAt:last?.shipped??null,
  lastShipmentOrders:last?shipped.filter(o=>last.batch?o.batch===last.batch:o.shipped===last.shipped).length:0,
  overdueOrders:overdue.slice(0,20).map(o=>({id:o.id,article:o.article||'Заказ № '+o.id,created:o.created,hours:o.age}))};
}
export async function dashboardShipping(db:Database,scopes:{store_id:string;warehouse_id:string;marketplace?:string}[],now=Date.now()){
 if(!scopes.length)return [];
 const encoded=JSON.stringify(scopes),scope="jsonb_to_recordset($1::jsonb) AS c(store_id text,warehouse_id text,marketplace text)";
 const [fresh,assigned,ozon]=await Promise.all([
  db.query<any>(`SELECT o.store_id,o.warehouse_id,o.id,o.article,o.created_at FROM orders o JOIN ${scope} ON c.store_id=o.store_id AND c.warehouse_id=o.warehouse_id WHERE coalesce(c.marketplace,'wb')='wb'`,[encoded]),
  db.query<any>(`SELECT i.store_id,i.snapshot->>'warehouseId' warehouse_id,i.id,i.snapshot->>'article' article,i.snapshot->>'createdAt' created_at,p.closed,p.delivered_at,p.id batch FROM fulfillment_items i JOIN fulfillment_supplies p ON p.store_id=i.store_id AND p.id=i.supply_id JOIN ${scope} ON c.store_id=i.store_id AND c.warehouse_id=i.snapshot->>'warehouseId' WHERE coalesce(c.marketplace,'wb')='wb' AND NOT p.wb_removed AND coalesce(i.snapshot->>'supplierStatus','') NOT IN ('cancel','cancel_carrier') AND coalesce(i.snapshot->>'wbStatus','') NOT IN ('canceled','canceled_by_client','declined_by_client','canceled_by_carrier')`,[encoded]),
  db.query<any>(`SELECT o.store_id,o.warehouse_id,o.posting_number id,o.created_at,o.status,o.products,o.shipment_date,o.shipment_date_without_delay FROM ozon_postings o JOIN ${scope} ON c.store_id=o.store_id AND c.warehouse_id=o.warehouse_id WHERE c.marketplace='ozon' AND o.status IN ('awaiting_packaging','awaiting_deliver','acceptance_in_progress','delivering','delivered')`,[encoded]),
 ]);
 const groups=new Map<string,ShippingOrder[]>();
 function add(r:any,o:ShippingOrder){const k=JSON.stringify([r.store_id,r.warehouse_id]);if(!groups.has(k))groups.set(k,[]);groups.get(k)!.push(o);}
 for(const r of fresh.rows)add(r,{id:r.id,article:r.article,created:r.created_at,state:'waiting'});
 for(const r of assigned.rows)add(r,{id:r.id,article:r.article,created:r.created_at,state:r.closed?'shipped':'waiting',shipped:r.delivered_at,batch:r.batch});
 // Ozon's stock_shipped_at is first observation, not the actual handover time.
 // It must never become a historical speed sample.
 for(const r of ozon.rows)add(r,{id:r.id,article:r.products?.map((p:any)=>p.name||p.offer_id).filter(Boolean).join(', '),created:r.created_at,state:['delivering','delivered'].includes(r.status)?'shipped':'waiting'});
 return scopes.map(s=>({...shippingMetrics(groups.get(JSON.stringify([s.store_id,s.warehouse_id]))||[],now),...(s.marketplace==='ozon'?{ozon:ozonShippingMetrics(ozon.rows.filter(r=>r.store_id===s.store_id&&r.warehouse_id===s.warehouse_id).map(r=>({...r,article:r.products?.map((p:any)=>p.name||p.offer_id).filter(Boolean).join(', ')})),now)}:{})}));
}
