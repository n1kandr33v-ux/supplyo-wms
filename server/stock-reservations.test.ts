import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {createApp} from './app.ts';
import {seal} from './security.ts';
import {freeStock} from './stock-reservations.ts';

test('WB recount publishes physical minus live unshipped reservations and rejects stale reserve',async()=>{
 const key=randomBytes(32),writes:any[]=[],amounts=new Map<number,number>();let failRead=false;
 const order=(id:number,warehouseId=47)=>({id,article:'Fixture',warehouseId,createdAt:new Date().toISOString(),skus:['2057929376288'],chrtId:1});
 let fresh=[order(1)],assigned=[order(1)];
 const {app,db}=await createApp({key,worker:false,testPurchases:true,wb:{seller:async()=>({sid:'reserve',name:'Fixture'}),
  orders:async()=>{if(failRead)throw Error('WB unavailable');return fresh},
  supplies:async()=>({supplies:[],members:new Map(),orders:new Map(assigned.map(o=>[String(o.id),o]))}),
  marketplace:async(_token,path,method,body:any)=>{if(path==='/api/v3/warehouses')return [{id:47,name:'Казань'}];if(method==='PUT'){writes.push(body);for(const i of body.stocks)amounts.set(i.chrtId,i.amount);return {}}return {stocks:body.chrtIds.map((chrtId:number)=>({chrtId,amount:amounts.get(chrtId)||0}))};}
 }});
 const headers:any={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 const post=(url:string,payload:any={})=>app.inject({method:'POST',url,headers,payload});
 try{
  const r=await post('/api/auth/register',{email:'reserve@example.test',name:'Тестовый сотрудник',password:'Password-12345',phone:'+79991234567',consent:true});headers.cookie=String(r.headers['set-cookie']).split(';')[0];
  await post('/api/subscription/test-purchase',{plan:'start'});
  const uid=(await db.query<any>("SELECT id FROM users WHERE email='reserve@example.test'")).rows[0].id;
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status) VALUES('reserve',$1,$2,'reserve','Fixture','ready')",[uid,seal('synthetic',key)]);
  await db.query("INSERT INTO inventory_items(store_id,warehouse_id,chrt_id,nm_id,title,article,size,barcodes) VALUES('reserve','47','1','1','Fixture','','','[\"2057929376288\"]')");
  const item=randomUUID();await db.query("INSERT INTO internal_stock_items(id,location,source_id,title,article,barcodes,cell,address,quantity) VALUES($1,$2,'wb:1','Fixture','','[]','','',1)",[item,JSON.stringify(['store','reserve','47'])]);
  const preview='/api/stores/reserve/stocks/publish-preview?warehouse=47',publish='/api/stores/reserve/stocks/publish?warehouse=47';
  let p=await post(preview);assert.equal(p.statusCode,200,p.body);assert.equal(p.json().physical,1);assert.equal(p.json().reserved,1,'same order in new and supply counted once');assert.equal(p.json().quantity,0);
  const queued=await post(preview,{background:true,chrtIds:['1']});
  assert.equal(queued.statusCode,202);
  const task=queued.json().task;
  let result=await post(preview,{task});
  for(let n=0;result.statusCode===202&&n<20;n++){
    await new Promise(resolve=>setTimeout(resolve,10));
    result=await post(preview,{task});
  }
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.json().reserved,1);
  assert.equal(result.json().quantity,0);
  assert.equal(writes.length,0,'background preview does not publish stock');
  assert.equal((await post(publish,{id:p.json().id})).statusCode,200);assert.equal(writes.at(-1).stocks[0].amount,0,'one unit already reserved is not put back on sale');
  assert.equal((await db.query<any>('SELECT quantity FROM internal_stock_items WHERE id=$1',[item])).rows[0].quantity,1,'physical count stays intact');
  fresh=[];assigned=[order(2)];p=await post(preview);assert.equal(p.json().reserved,1,'order in open supply still reserves');
  fresh=[order(3)];const conflict=await post(publish,{id:p.json().id});assert.equal(conflict.statusCode,409);assert.deepEqual(conflict.json().remaining,['1']);assert.equal(conflict.json().completed,0);assert.equal(writes.length,1,'order arrived after preview: no stale write');
  p=await post(preview,{chrtIds:conflict.json().remaining});assert.equal(p.json().quantity,0);assert.equal(p.json().deficits,1,'shortage remains explicit');
  fresh=[order(4,49)];assigned=[];p=await post(preview);assert.equal(p.json().reserved,0,'other warehouse and removed/cancelled orders do not reserve');assert.equal(p.json().quantity,1);
  failRead=true;assert.notEqual((await post(preview)).statusCode,200);assert.equal(writes.length,1,'unavailable live orders never fall back to zero reserve');
  assert.equal(freeStock(1,2),0);assert.throws(()=>freeStock(1,NaN));
 }finally{await app.close();}
});
