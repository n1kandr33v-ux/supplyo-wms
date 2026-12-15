import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApp} from './app.ts';
test('admin WMS usage deduplicates orders, distinguishes remote statuses and restricts access',async()=>{
 const {app,db}=await createApp({key:randomBytes(32),worker:false,adminEmail:'root@example.test'});
 const headers={origin:'http://localhost:8095','x-supplyo-client':'web'};
 const register=async(email:string)=>{const r=await app.inject({method:'POST',url:'/api/auth/register',headers,payload:{email,password:'Password123',name:'Usage Test',phone:'+79991234567',consent:true}});assert.equal(r.statusCode,200,r.body);const uid=(await db.query<any>('SELECT id FROM users WHERE email=$1',[email])).rows[0].id;return {uid,cookie:String(r.headers['set-cookie']).split(';')[0]};};
 try{
  const root=await register('root@example.test'),client=await register('client@example.test');await register('empty@example.test');
  assert.equal((await app.inject({url:'/api/admin/usage'})).statusCode,401);
  assert.equal((await app.inject({url:'/api/admin/usage',headers:{cookie:client.cookie}})).statusCode,403);
  const wb=randomUUID(),ozon=randomUUID(),now=new Date().toISOString(),older=new Date(Date.now()-10*86400000).toISOString();
  for(const [id,market] of [[wb,'wb'],[ozon,'ozon']])await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status,marketplace,last_synced) VALUES($1,$2,'SECRET_API',$1,$3,'ready',$3,$4)",[id,client.uid,market,now]);
  for(const [id,date] of [['ready',now],['new',now],['old',older]])await db.query("INSERT INTO orders VALUES($1,$2,'article','[]',$3,'47')",[wb,id,date]);
  await db.query("INSERT INTO fulfillment_supplies(store_id,id,name,created) VALUES($1,'supply','test',$2)",[wb,now]);
  for(const [id,printed,status] of [['ready',true,'Готов'],['historic',false,'Ожидает']])await db.query("INSERT INTO fulfillment_items(store_id,id,supply_id,snapshot,printed,status) VALUES($1,$2,'supply',$3::jsonb,$4,$5)",[wb,id,JSON.stringify({createdAt:now}),printed,status]);
  for(const id of ['external','wms'])await db.query("INSERT INTO ozon_postings(store_id,posting_number,order_number,status,products,warehouse_id,created_at,updated_at) VALUES($1,$2,$2,'delivered','[]','47',$3,$4)",[ozon,id,now,Date.now()]);
  await db.query("INSERT INTO ozon_ship_tasks VALUES($1,'wms','done',$2,NULL)",[ozon,Date.now()]);
  const get=(query='')=>app.inject({url:'/api/admin/usage'+query,headers:{cookie:root.cookie}});
  const result=await get();assert.equal(result.statusCode,200,result.body);const row=result.json().rows.find((r:any)=>r.id===client.uid);
  assert.equal(result.json().total,2);assert.equal(row.orders,5);assert.equal(row.assembled,2);assert.equal(row.waiting,2);assert.equal(row.cabinets,2);assert.equal(row.last_sync,now);assert.ok(!result.body.includes('SECRET_API'));
  const thirty=await get('?days=30&q=client@example.test');assert.equal(thirty.json().total,1);assert.equal(thirty.json().rows[0].orders,6);
  assert.equal((await get('?days=365')).statusCode,400);
 }finally{await app.close();}
});

test('KIZ report is root only and excludes reservations and refunds',async()=>{
 const {app,db}=await createApp({key:randomBytes(32),worker:false,adminEmail:'root@example.test'});
 const headers={origin:'http://localhost:8095','x-supplyo-client':'web'};
 const register=async(email:string)=>{const r=await app.inject({method:'POST',url:'/api/auth/register',headers,payload:{email,password:'Password123',name:'Usage Test',phone:'+79991234567',consent:true}});assert.equal(r.statusCode,200,r.body);const uid=(await db.query<any>('SELECT id FROM users WHERE email=$1',[email])).rows[0].id;return {uid,cookie:String(r.headers['set-cookie']).split(';')[0]};};
 try{
  const root=await register('root@example.test'),client=await register('client@example.test');await register('empty@example.test');

  const report=(cookie:string,days=7)=>app.inject({url:'/api/admin/kiz?days='+days,headers:{cookie}});
  await db.query("INSERT INTO platform_admins VALUES($1,$2,$3,$4)",[client.uid,JSON.stringify(['orders.read','admins.manage']),root.uid,Date.now()]);
  assert.equal((await report(client.cookie)).statusCode,403);
  const now=Date.now();
  await db.query("INSERT INTO kiz_label_usage VALUES($1,'a','b',true,$2,$3),($1,'c','b',false,$2,$3)",[client.uid,now-2*86400000,now+60000]);
  await db.query("INSERT INTO billing_payments(id,user_id,plan,amount,cabinet_limit,status,created,applied_at,customer_code,merchant_id,receipt_email,offer_version,request,refund_cents,kiz_price) VALUES('pay',$1,'kiz',100,0,'REFUNDED_PARTIALLY',$2,$2,'x','x','x','x','{}',1000,50)",[client.uid,now]);
  const res=await report(root.cookie);
  assert.equal(res.statusCode,200,res.body);
  const data=res.json();
  assert.equal(data.used,1);assert.equal(data.active,1);assert.equal(data.income,90);
  assert.equal(data.rows[0].balance,278);assert.equal(data.rows[0].purchased,180);
  assert.equal((await report(root.cookie,1)).json().used,0);
 }finally{await app.close();}
});
