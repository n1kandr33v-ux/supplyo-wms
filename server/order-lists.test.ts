import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApp} from './app.ts';
import {seal} from './security.ts';
test('all WB/Ozon orders on one page; 251-order supply survives partial failure and resumes without duplicate creation',async()=>{
 const key=randomBytes(32),remote=new Set<number>(),sizes:number[]=[];
 const orders:Array<{id:number;warehouseId:number;article:string;skus:string[];createdAt:string;cargoType:number;requiredMeta:string[];options?:{isB2B:boolean}}>=Array.from({length:251},(_,i)=>({id:i+1,warehouseId:47,article:'Товар',skus:['4600000000000'],createdAt:new Date().toISOString(),cargoType:1,requiredMeta:[]}));
 let creates=0,fail=true;
 const {app,db}=await createApp({key,worker:false,testPurchases:true,wb:{seller:async()=>({sid:'bulk',name:'Bulk'}),orders:async()=>orders,marketplace:async(_t,path,method='GET',body:any)=>{
  if(path==='/api/v3/orders/new')return {orders:orders.filter(o=>!remote.has(o.id))};
  if(path==='/api/v3/supplies'&&method==='POST'){creates++;return {id:'bulk-supply'};}
  if(path==='/api/v3/supplies/bulk-supply')return {done:false};
  if(path.endsWith('/trbx'))return {trbxes:[]};
  if(path.endsWith('/deliver'))return {};
  if(path.endsWith('/order-ids'))return {orderIds:[...remote]};
  if(path.endsWith('/orders')&&method==='PATCH'){assert.ok(body.orders.length<=100);sizes.push(body.orders.length);if(fail&&sizes.length===2)throw Error('WB unavailable');body.orders.forEach((id:number)=>remote.add(id));return {};}
  throw Error('Unexpected '+path);
 }}});
 const headers:any={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 try{
  const reg=await app.inject({method:'POST',url:'/api/auth/register',headers,payload:{email:'bulk@example.test',password:'Password-12345',name:'Bulk owner',phone:'+79991234567',consent:true}});assert.equal(reg.statusCode,200,reg.body);headers.cookie=String(reg.headers['set-cookie']).split(';')[0];
  await app.inject({method:'POST',url:'/api/subscription/test-purchase',headers,payload:{plan:'start'}});
  const uid=(await db.query<any>('SELECT id FROM users')).rows[0].id;
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status) VALUES('bulk',$1,$2,'bulk','Bulk','ready')",[uid,seal('bulk-token',key)]);
  await db.query("INSERT INTO orders(store_id,id,article,skus,created_at,warehouse_id) SELECT 'bulk',o->>'id',o->>'article',o->'skus',o->>'createdAt','47' FROM jsonb_array_elements($1::jsonb) o",[JSON.stringify(orders)]);
  const get=(url:string)=>app.inject({url,headers}),post=(url:string,payload:any={})=>app.inject({method:'POST',url,headers,payload});
  const all=await get('/api/stores/bulk/orders?warehouse=47');assert.equal(all.statusCode,200,all.body);assert.equal(all.json().orders.length,251);assert.equal(all.json().total,251);
  orders[0].options={isB2B:true};
  const mixed=await post('/api/stores/bulk/supplies/create',{orders:['1','2'],name:'Mixed',operationId:randomUUID()});
  assert.equal(mixed.statusCode,400,mixed.body);
  assert.match(mixed.json().error,/физлиц и юрлиц/);
  assert.equal(creates,0);
  orders[0].options={isB2B:false};
  const payload={orders:orders.map(o=>String(o.id)),name:'Bulk supply',operationId:randomUUID()};
  const first=await post('/api/stores/bulk/supplies/create',payload);assert.equal(first.statusCode,502,first.body);assert.match(first.json().error,/100 из 251/);
  assert.equal((await db.query<any>("SELECT count(*)::int n FROM fulfillment_items WHERE store_id='bulk'")).rows[0].n,100);
  const pending=(await get('/api/stores/bulk/fulfillment')).json().pendingAdditions;assert.equal(pending.length,1);assert.equal(pending[0].completed,100);
  const premature=await post('/api/stores/bulk/supplies/bulk-supply/deliver',{destination:'SC'});assert.equal(premature.statusCode,409);assert.match(premature.json().error,/завершите передачу/);
  fail=false;const resumed=await post('/api/stores/bulk/supplies/operations/'+pending[0].operation_id+'/resume');assert.equal(resumed.statusCode,200,resumed.body);
  assert.equal(creates,1);assert.deepEqual(sizes,[100,100,100,51]);assert.equal(remote.size,251);
  assert.equal((await post('/api/stores/bulk/supplies/create',payload)).statusCode,200);assert.equal(creates,1);assert.equal(sizes.length,4);
  assert.equal((await get('/api/stores/bulk/fulfillment')).json().pendingAdditions.length,0);
  assert.equal((await get('/api/stores/bulk/orders?warehouse=47')).json().orders.length,0);
  await db.query("UPDATE fulfillment_items SET status='Готов',printed=true WHERE store_id='bulk'");
  const delivered=await post('/api/stores/bulk/supplies/bulk-supply/deliver',{destination:'SC'});assert.equal(delivered.statusCode,200,delivered.body);
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status,marketplace) VALUES('oz-bulk',$1,$2,'oz-bulk','Ozon','ready','ozon')",[uid,seal('synthetic',key)]);
  await db.query("INSERT INTO ozon_postings(store_id,posting_number,order_number,status,products,warehouse_id,created_at,shipment_date,updated_at) SELECT 'oz-bulk',n::text,n::text,'awaiting_packaging','[]'::jsonb,'47',$1,$1,0 FROM generate_series(1,151) n",[new Date().toISOString()]);
  const oz=await get('/api/stores/oz-bulk/ozon/postings?warehouse=47');assert.equal(oz.statusCode,200,oz.body);assert.equal(oz.json().postings.length,151);
  const assembly=await get('/api/stores/oz-bulk/ozon/assembly?warehouse=47');assert.equal(assembly.statusCode,200,assembly.body);assert.equal(assembly.json().total,151);
 }finally{await app.close();}
});
