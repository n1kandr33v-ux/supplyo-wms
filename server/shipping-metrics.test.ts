import {test} from 'node:test';import assert from 'node:assert/strict';
import {shippingMetrics,dashboardShipping,ozonShippingMetrics} from './shipping-metrics.ts';
import {createApp} from './app.ts';import {randomBytes} from 'node:crypto';
const now=Date.parse('2026-11-25T12:00:00Z'),h=3600000,t=(hours:number)=>new Date(now-hours*h).toISOString();
test('Ozon separates recommended and hard deadlines; no 13-hour rule or invented handover time',()=>{
 const rows=[
  {id:'a',created_at:t(30),status:'awaiting_packaging',shipment_date:t(2),shipment_date_without_delay:t(-3)},
  {id:'b',created_at:t(40),status:'awaiting_deliver',shipment_date:t(5),shipment_date_without_delay:t(1)},
  {id:'c',created_at:t(10),status:'acceptance_in_progress',shipment_date:t(-1),shipment_date_without_delay:t(0)},
  {id:'d',created_at:t(5),status:'awaiting_deliver',shipment_date:'bad'},
  {id:'sent',created_at:t(10),status:'delivering',shipment_date:t(4),shipment_date_without_delay:t(1)},
 ];
 const s=ozonShippingMetrics([...rows,rows[0]],now);
 assert.equal(s.waiting,4);assert.equal(s.overdue,1);assert.equal(s.pastRecommended,2);assert.equal(s.nearestId,'b');assert.equal(s.remainingHours,-1);assert.equal(s.nearestCount,1);assert.equal(s.schedule.length,3);assert.equal(s.unknownDeadline,1);assert.equal(s.unknownRecommended,1);assert.equal(s.overdueOrders[0].id,'b');assert.equal(s.dailyOrders.reduce((n,d)=>n+d.orders,0),5);assert.equal(s.dailyOrders.reduce((n,d)=>n+d.onTimeCount,0),1);
 assert.equal(ozonShippingMetrics([],now).nearestAt,null);
});
test('speed uses shipped seven-day cohort, deduplicates new and assembled, counts exact 13h as on time',()=>{
 const r=shippingMetrics([
  {id:'a',created:t(20),state:'waiting'},
  {id:'a',created:t(20),state:'shipped',shipped:t(10),batch:'b'},
  {id:'b',created:t(23),state:'shipped',shipped:t(10),batch:'b'},
  {id:'c',created:t(30),state:'shipped',shipped:t(10),batch:'b'},
  {id:'old',created:t(300),state:'shipped',shipped:t(290)},
  {id:'late',created:t(14),state:'waiting',article:'Товар'},
  {id:'late',created:t(14),state:'waiting'},
  {id:'boundary',created:t(13),state:'waiting'},
  {id:'no-date',created:'invalid',state:'waiting'},
  {id:'future',created:t(-2),state:'waiting'},
  {id:'bad-shipped',created:t(10),state:'shipped',shipped:t(11)},
 ],now);
 assert.equal(r.daily.length,7);assert.equal(r.daily.at(-1)?.date,'2026-11-25');assert.equal(r.daily.at(-1)?.count,3);assert.equal(r.daily.at(-1)?.averageHours,43/3);assert.equal(r.sampleCount,3);assert.equal(r.onTimePercent,67);assert.equal(r.averageHours,43/3);
 assert.equal(r.waiting,4);assert.equal(r.unknownWaiting,2);assert.equal(r.overdue,1);assert.equal(r.oldestHours,14);assert.equal(r.overdueOrders[0].id,'late');assert.equal(r.lastShipmentOrders,3);assert.equal(r.unknownShipped,1);
 const empty=shippingMetrics([],now);assert.equal(empty.averageHours,null);assert.equal(empty.onTimePercent,null);assert.equal(empty.oldestHours,null);assert.equal(empty.overdue,0);
});
test('shipping data is cabinet/warehouse scoped; detached and removed WB items and cancelled Ozon postings excluded; observed Ozon timestamps never used as speed',async()=>{
 const {app,db}=await createApp({key:randomBytes(32),worker:false});
 try{
  await db.query("INSERT INTO users VALUES('owner','metrics@example.test','unused','Тест','+79991234567')");
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,status) VALUES('w','owner','unused','w','ready'),('o','owner','unused','o','ready')");
  await db.query("UPDATE stores SET marketplace='ozon' WHERE id='o'");
  await db.query("INSERT INTO orders(store_id,id,article,skus,created_at,warehouse_id) VALUES('w','new','Товар','[]',$1,'47'),('w','foreign','Москва','[]',$2,'49')",[t(14),t(100)]);
  await db.query("INSERT INTO fulfillment_supplies(store_id,id,closed,wb_removed,warehouse_id,delivered_at) VALUES('w','closed',true,false,'47',$1),('w','removed',false,true,'47',NULL)",[t(1)]);
  for(const [id,supply,created] of [['done','closed',t(9)],['removed','removed',t(40)],['detached',null,t(40)]] as const)await db.query("INSERT INTO fulfillment_items(store_id,id,supply_id,snapshot,label,status) VALUES('w',$1,$2,$3::jsonb,'unused','Ожидает')",[id,supply,JSON.stringify({id,warehouseId:47,createdAt:created,article:id})]);
  for(const [id,status] of [['open','awaiting_deliver'],['gone','cancelled'],['sent','delivering']] as const)await db.query("INSERT INTO ozon_postings(store_id,posting_number,order_number,status,products,warehouse_id,created_at,updated_at,stock_shipped_at) VALUES('o',$1,$1,$2,'[]','47',$3,$4,now())",[id,status,t(15),now]);
  const result=await dashboardShipping(db,[{store_id:'w',warehouse_id:'47',marketplace:'wb'},{store_id:'o',warehouse_id:'47',marketplace:'ozon'}],now);
  assert.equal(result[0].waiting,1);assert.equal(result[0].overdue,1);assert.equal(result[0].sampleCount,1);assert.equal(result[0].averageHours,8);assert.equal(result[0].onTimePercent,100);assert.equal(result[0].overdueOrders[0].id,'new');
  assert.equal(result[1].waiting,1);assert.equal(result[1].overdue,1);assert.equal(result[1].sampleCount,0);assert.equal(result[1].lastShipmentAt,null);
 }finally{await app.close();}
});

test('daily chart uses Moscow handover date, leaves absent days empty and never averages pending orders',()=>{
 const r=shippingMetrics([{id:'a',created:'2026-11-24T12:00:00Z',shipped:'2026-11-24T22:00:00Z',state:'shipped'},{id:'pending',created:'2026-11-24T01:00:00Z',state:'waiting'}],Date.parse('2026-11-25T00:00:00Z'));
 assert.equal(r.daily.at(-1)?.date,'2026-11-25');assert.equal(r.daily.at(-1)?.averageHours,10);assert.equal(r.daily.at(-1)?.count,1);assert.equal(r.daily.at(-2)?.averageHours,null);assert.equal(r.daily.at(-2)?.count,0);
});

test('paired bars group by order creation date, include waiting orders once and count only handover within 13 hours',()=>{
 const r=shippingMetrics([
 {id:'a',created:'2026-11-24T20:00:00Z',state:'waiting'},
 {id:'a',created:'2026-11-24T20:00:00Z',shipped:'2026-11-25T09:00:00Z',state:'shipped'},
 {id:'b',created:'2026-11-24T20:10:00Z',shipped:'2026-11-25T10:00:00Z',state:'shipped'},
 {id:'c',created:'2026-11-24T20:20:00Z',state:'waiting'},
 ],Date.parse('2026-11-25T12:00:00Z'));
 const day=r.dailyOrders.find(d=>d.date==='2026-11-24')!;assert.equal(day.orders,3);assert.equal(day.onTimeCount,1);assert.equal(r.dailyOrders.find(d=>d.date==='2026-11-25')?.orders,0);
 const unknown=shippingMetrics([{id:'o',created:'2026-11-25T06:00:00Z',state:'shipped'}],Date.parse('2026-11-25T12:00:00Z'));assert.equal(unknown.dailyOrders.at(-1)?.orders,1);assert.equal(unknown.dailyOrders.at(-1)?.onTimeCount,null);
});
