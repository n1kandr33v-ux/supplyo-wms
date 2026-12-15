import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createApp} from './app.ts';
import {seal} from './security.ts';
import {WbError} from './wb.ts';
import {createKizUploader} from './kiz-upload.ts';

test('KIZ prints from cache without upstream, persists four upload attempts and handles rescan during transmission',async()=>{
 const key=randomBytes(32),uploads:string[]=[],calls:string[]=[];let fail=true,hold:Promise<void>|null=null,release=()=>{};
 const {app,db,kizTick}=await createApp({key,worker:false,testPurchases:true,wb:{seller:async()=>({sid:'s',name:'S'}),orders:async()=>[],marketplace:async(_token,path,_method,body:any)=>{
  calls.push(path);
  if(path.endsWith('/meta/sgtin')){uploads.push(body.sgtins[0]);if(hold)await hold;if(fail)throw new WbError(500,0);return {};}
  if(path==='/api/marketplace/v3/orders/meta')return {orders:body.orders.map((id:number)=>({id,metaDetails:[{key:'sgtin',decision:'sgtinIntroduced'}]}))};
  throw Error('Unexpected upstream request: '+path);
 }}});
 const headers:any={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 const post=(url:string,payload:any={})=>app.inject({method:'POST',url,headers,payload});
 try{
  const r=await post('/api/auth/register',{email:'queue-owner@example.test',password:'Password-12345',name:'Owner',phone:'+79991234567',consent:true});headers.cookie=String(r.headers['set-cookie']).split(';')[0];
  await post('/api/subscription/test-purchase',{plan:'start'});
  const uid=(await db.query<any>("SELECT id FROM users WHERE email='queue-owner@example.test'")).rows[0].id;
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status) VALUES('queue-store',$1,$2,'queue','Queue','ready')",[uid,seal('synthetic-token',key)]);
  await db.query("INSERT INTO fulfillment_supplies(store_id,id,warehouse_id) VALUES('queue-store','supply','47')");
  await db.query("INSERT INTO fulfillment_items(store_id,id,supply_id,snapshot,label) VALUES('queue-store','1','supply',$1,'cached-sticker')",[JSON.stringify({warehouseId:47,requiredMeta:['sgtin'],skus:['barcode']})]);
  const scan=(code:string)=>post('/api/stores/queue-store/items/1/scan',{kiz:code});
  const code='010460123456789321ABCDEFGHIJKLM';
  assert.equal((await scan('4601234567890')).statusCode,400);assert.equal(calls.length,0);
  const first=await scan(code);assert.equal(first.statusCode,200,first.body);assert.equal(first.json().label,'cached-sticker');assert.equal(calls.length,0,'no WB request on cached scan');
  assert.equal((await post('/api/stores/queue-store/items/1/printed')).statusCode,200);
  const state=async()=>(await db.query<any>("SELECT * FROM fulfillment_items WHERE store_id='queue-store' AND id='1'")).rows[0];
  for(let n=1;n<=4;n++){
   await db.query('UPDATE fulfillment_kiz_jobs SET run_at=0');
   if(n===2){
    const restarted=await createKizUploader(db,async(_store,_order,saved)=>{uploads.push(saved);throw new WbError(500,0)},async()=>{});
    await restarted.tick();await restarted.close();
   }else await kizTick();
   assert.equal(uploads.length,n);assert.equal((await state()).printed,true);
   assert.equal((await state()).status,n===4?'Ошибка КИЗ':'Проверяется');
  }
  await kizTick();assert.equal(uploads.length,4,'no fifth transmission');assert.equal((await state()).label,'cached-sticker');
  const next=code.slice(0,-1)+'N',latest=code.slice(0,-1)+'P';
  fail=false;hold=new Promise<void>(resolve=>release=resolve);assert.equal((await scan(next)).statusCode,200);
  const pending=kizTick();while(uploads.length<5)await new Promise(r=>setTimeout(r,1));
  assert.equal((await scan(latest)).statusCode,200,'rescan returns while upstream is still blocked');
  const competing=await createKizUploader(db,async()=>{throw Error('leased job must not be claimed twice')},async()=>{});
  await competing.tick();await competing.close();assert.equal(uploads.length,5);
  release();await pending;hold=null;await kizTick();
  assert.equal(uploads.at(-1),latest);assert.equal((await state()).kiz,latest);assert.equal((await state()).status,'Готов');
  assert.ok(!calls.some(p=>p.includes('/stickers')||p.endsWith('/deliver')),'background retries never print or ship');
  assert.equal((await state()).printed,true);
  const beforeCrash=uploads.length;
  await db.query("UPDATE fulfillment_kiz_jobs SET state='queued',attempts=4,lease_until=0,lease_token='interrupted-last-attempt'");
  await kizTick();assert.equal((await state()).status,'Ошибка КИЗ','expired final claim resolves to a visible error after restart');
  assert.equal(uploads.length,beforeCrash,'recovery never sends a fifth attempt');
 }finally{release();await app.close()}
});
