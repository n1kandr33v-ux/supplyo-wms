import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createApp} from "./app.ts";
import {digest,seal} from "./security.ts";

test("employee inherits employer access only within assigned warehouse; rights, revocation and expiry are live",async()=>{
 const key=randomBytes(32),calls:string[]=[];
 const orders=[{id:101,warehouseId:47,article:"Казань",skus:["111"],createdAt:new Date().toISOString()},{id:102,warehouseId:49,article:"Москва",skus:["222"],createdAt:new Date().toISOString()}];
 const {app,db}=await createApp({key,worker:false,testPurchases:true,wb:{seller:async()=>({sid:"test",name:"Test"}),orders:async()=>orders,marketplace:async(_token,path,method="GET")=>{calls.push(method+" "+path);if(path==="/api/v3/warehouses")return [{id:47,name:"Казань"},{id:49,name:"Москва"}];if(path.endsWith("/orders/new"))return {orders};return {}}}});
 const base={origin:"http://127.0.0.1:8095","x-supplyo-client":"web"};
 const post=(h:any,url:string,payload:any={})=>app.inject({method:"POST",url,headers:h,payload});
 const get=(h:any,url:string)=>app.inject({url,headers:h});
 async function user(email:string,paid=false){const r=await post(base,"/api/auth/register",{email,password:"Password-12345",name:email,phone:"+79991234567",consent:true});assert.equal(r.statusCode,200,r.body);const h={...base,cookie:String(r.headers["set-cookie"]).split(";")[0]};if(paid)assert.equal((await post(h,"/api/subscription/test-purchase",{plan:"start"})).statusCode,200);return h}
 try{
  const owner=await user("boss@example.test",true);
  const ownerId=(await db.query<any>("SELECT id FROM users WHERE email='boss@example.test'")).rows[0].id;
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status) VALUES('source',$1,$2,'source','Магазин','ready')",[ownerId,seal("synthetic-token",key)]);
  for(const o of orders)await db.query("INSERT INTO orders(store_id,id,article,skus,warehouse_id,created_at) VALUES('source',$1,$2,$3,$4,$5)",[String(o.id),o.article,JSON.stringify(o.skus),String(o.warehouseId),o.createdAt]);
  const beforeDashboard=calls.length;
  const ownDashboard=await get(owner,"/api/dashboard");assert.equal(ownDashboard.statusCode,200,ownDashboard.body);
  assert.deepEqual(ownDashboard.json().warehouses.map((w:any)=>[w.warehouse_id,w.new_orders]),[["47",1],["49",1]],"paid owner sees all cached store warehouses");
  assert.equal(calls.length,beforeDashboard,"dashboard never calls WB");
  await db.query("INSERT INTO store_warehouses(store_id,id,name) VALUES('source','50','Пустой склад')");
  assert.equal((await get(owner,"/api/dashboard")).json().warehouses.find((w:any)=>w.warehouse_id==='50').new_orders,0,"known warehouse is visible without orders");
  const warehouse={id:"physical",name:"ОптимумПак",city:"Казань",address:"Адрес",staff:["staff@example.test"],staffNames:{"staff@example.test":"Сотрудник"},staffRights:{"staff@example.test":["view","assembly","manage"]},wmsScopes:[{storeId:"source",warehouseId:"47"}]};
  const second={id:"second",name:"Другой склад",city:"Москва",address:"Адрес",staff:[]};
  assert.equal((await post(owner,"/api/workspace/warehouses",{version:0,data:[warehouse,second]})).statusCode,200);
  // Invite created before registration; membership is discovered without copying the owner's subscription.
  const staff=await user("staff@example.test"),outsider=await user("other@example.test");
  const me=(await get(staff,"/api/me")).json();assert.equal(me.subscription.active,false);assert.equal(me.employeeAccess.length,1);
  assert.deepEqual((await get(staff,"/api/dashboard")).json().warehouses.map((w:any)=>[w.warehouse_id,w.new_orders]),[["47",1]]);
  assert.deepEqual((await get(outsider,"/api/dashboard")).json(),{warehouses:[]});
  const stores=(await get(staff,"/api/stores")).json().stores;assert.equal(stores.length,1);assert.ok(!JSON.stringify(stores).includes("credential"));const id=stores[0].id;
  const scoped=await get(staff,`/api/stores/${id}/orders?warehouse=49`);assert.equal(scoped.statusCode,200,scoped.body);assert.deepEqual(scoped.json().orders.map((o:any)=>o.id),["101"]);
  assert.equal((await get(staff,"/api/stores/source/orders")).statusCode,404);
  assert.equal((await get(outsider,`/api/stores/${id}/orders`)).statusCode,403);
  const before=calls.length;assert.equal((await post(staff,`/api/stores/${id}/supplies/create`,{orders:["101"],name:"Нет прав"})).statusCode,403);assert.equal(calls.length,before);
  const team=me.employeeAccess[0].id;
  const ws=(await get(staff,"/api/workspace?team="+team)).json();assert.equal(ws.warehouses.data.length,1);assert.equal(ws.accounting.data.length,0);
  const edited={...warehouse,address:"Новый адрес"};
  const save=await post(staff,"/api/workspace/warehouses?team="+team,{version:ws.warehouses.version,data:[edited]});assert.equal(save.statusCode,200,save.body);
  assert.equal((await get(owner,"/api/workspace")).json().warehouses.data.length,2,"other warehouses are preserved");
  assert.equal((await post(staff,"/api/workspace/warehouses?team="+team,{version:save.json().version,data:[{...edited,staffRights:{"staff@example.test":["view","assembly","supplies","manage"]}}]})).statusCode,403);
  assert.equal((await post(staff,"/api/workspace/accounting?team="+team,{version:0,data:[]})).statusCode,403);
  // Remove assembly permission. Read remains available, mutations do not.
  const snapshot=(await get(owner,"/api/workspace")).json();
  const updated={...edited,staffRights:{"staff@example.test":["view"]}};
  assert.equal((await post(owner,"/api/workspace/warehouses",{version:snapshot.warehouses.version,data:[updated,second]})).statusCode,200);
  assert.equal((await post(staff,`/api/stores/${id}/items/101/scan`,{})).statusCode,403);
  assert.equal((await get(staff,"/api/workspace?team="+team)).statusCode,403);
  assert.equal((await get(staff,`/api/stores/${id}/orders`)).statusCode,200);
  await db.query("UPDATE subscriptions SET expires=0 WHERE user_id=$1",[ownerId]);
  assert.equal((await get(staff,"/api/stores")).json().stores.length,0);assert.equal((await get(staff,`/api/stores/${id}/orders`)).statusCode,403);
  await post(owner,"/api/subscription/test-purchase",{plan:"start"});
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[ownerId,JSON.stringify([{...updated,staff:[],staffRights:{}},second])]);
  assert.equal((await get(staff,"/api/me")).json().employeeAccess.length,0);assert.equal((await get(staff,"/api/stores")).json().stores.length,0);
 }finally{await app.close()}
});


test("connecting another client preserves legacy single-warehouse employee access and scoped isolation",async()=>{
 const key=randomBytes(32),calls:string[]=[];
 const {app,db}=await createApp({key,worker:false,testPurchases:true,wb:{seller:async()=>({sid:"test",name:"Test"}),orders:async()=>[],marketplace:async(_token,path)=>{calls.push(path);return []}}});
 const base={origin:"http://127.0.0.1:8095","x-supplyo-client":"web"};
 const post=(h:any,url:string,payload:any={})=>app.inject({method:"POST",url,headers:h,payload});
 const get=(h:any,url:string)=>app.inject({url,headers:h});
 async function user(email:string,paid=false){const r=await post(base,"/api/auth/register",{email,password:"Password-12345",name:email,phone:"+79991234567",consent:true});assert.equal(r.statusCode,200,r.body);const headers={...base,cookie:String(r.headers["set-cookie"]).split(";")[0]};if(paid)assert.equal((await post(headers,"/api/subscription/test-purchase",{plan:"start"})).statusCode,200);return {headers,id:(await db.query<any>("SELECT id FROM users WHERE email=$1",[email])).rows[0].id}}
 try{
  const owner=await user("legacy-boss@example.test",true),client=await user("legacy-client@example.test"),staff=await user("legacy-staff@example.test");
  const warehouse={id:"physical",name:"ОптимумПак",city:"Казань",address:"Адрес",staff:["legacy-staff@example.test"],staffRights:{"legacy-staff@example.test":["view","assembly"]}};
  await db.query("INSERT INTO workspace_documents(user_id,kind,data,version) VALUES($1,'warehouses',$2::jsonb,1)",[owner.id,JSON.stringify([warehouse])]);
  for(const store of ["client-one","client-two","own-unassigned"]){
   await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status) VALUES($1,$2,$3,$1,$1,'ready')",[store,store==="own-unassigned"?owner.id:client.id,seal("synthetic-token",key)]);
   for(const wid of ["47","49"])await db.query("INSERT INTO orders(store_id,id,article,skus,warehouse_id,created_at) VALUES($1,$2,'Test','[\"111\"]'::jsonb,$3,$4)",[store,wid,wid,new Date().toISOString()]);
  }
  async function grant(id:string,store:string,wid:string){await db.query(`INSERT INTO client_access(id,store_id,owner_id,warehouse_id,warehouse_name,code_hash,expires,created,fulfillment_id,accepted) VALUES($1,$2,$3,$4,'Казань',$1,$5,$6,$7,$6)`,[id,store,client.id,wid,Date.now()+86400000,Date.now(),owner.id])}
  await grant("grant-one","client-one","47");
  const initial=(await get(staff.headers,"/api/stores")).json().stores;assert.equal(initial.length,1);const originalId=initial[0].id;
  await grant("grant-two","client-two","49");
  const after=(await get(staff.headers,"/api/stores")).json().stores;
  assert.equal(after.length,2,"second client does not erase existing access");assert.ok(after.some((s:any)=>s.id===originalId));
  assert.ok(after.every((s:any)=>s.employee&&!s.credential));
  for(const s of after){const r=await get(staff.headers,`/api/stores/${s.id}/orders?warehouse=${s.cabinet_id==="client-one"?"49":"47"}`);assert.equal(r.statusCode,200,r.body);assert.deepEqual(r.json().orders.map((o:any)=>o.id),[s.cabinet_id==="client-one"?"47":"49"])}
  assert.equal((await get(staff.headers,"/api/stores/own-unassigned/orders")).statusCode,404,"own stores require assignment");
  const dashboard=(await get(staff.headers,"/api/dashboard")).json().warehouses;assert.equal(dashboard.length,2);assert.ok(dashboard.every((w:any)=>w.new_orders===1));
  const clientDashboard=(await get(client.headers,"/api/dashboard")).json().warehouses;assert.ok(clientDashboard.every((w:any)=>w.fulfillments.includes("ОптимумПак")),"physical warehouse name survives second grant");
  const options=(await get(owner.headers,"/api/workspace/bindings")).json().options;assert.equal(options.filter((o:any)=>o.defaultAssigned).length,2);
  assert.equal(calls.filter(p=>p!=="/api/v3/warehouses").length,0,"reads do not mutate WB");
  await db.query("UPDATE client_access SET revoked=$1 WHERE id='grant-two'",[Date.now()]);
  assert.deepEqual((await get(staff.headers,"/api/stores")).json().stores.map((s:any)=>s.id),[originalId],"revocation affects only the revoked cabinet");
  assert.equal((await get(staff.headers,`/api/stores/${after.find((s:any)=>s.id!==originalId).id}/orders`)).statusCode,404);
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[owner.id,JSON.stringify([{...warehouse,wmsScopes:[]}])]);
  assert.equal((await get(staff.headers,"/api/stores")).json().stores.length,0,"explicit empty binding overrides legacy inheritance");
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[owner.id,JSON.stringify([warehouse,{...warehouse,id:"second",staff:[]}])]);
  assert.equal((await get(staff.headers,"/api/stores")).json().stores.length,0,"multiple physical warehouses require explicit assignment");
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[owner.id,JSON.stringify([warehouse])]);
  const added=await post(owner.headers,'/api/workspace/warehouses',{version:1,data:[{...warehouse,staffNames:{'legacy-staff@example.test':'Staff'}},{...warehouse,id:'new-physical',staff:[],staffNames:{},staffRights:{}}]});assert.equal(added.statusCode,200,added.body);
  const configured=(await get(owner.headers,'/api/workspace')).json().warehouses.data;
  assert.deepEqual(configured[1].wmsScopes,[],'new physical warehouses start with no marketplace access');
  assert.deepEqual(configured[0].wmsScopes,[{storeId:'grant-one',warehouseId:'47'}],'adding a warehouse preserves existing legacy grant');
  assert.deepEqual((await get(staff.headers,'/api/stores')).json().stores.map((s:any)=>s.id),[originalId]);
 }finally{await app.close()}
});

test('WB and own Ozon require explicit warehouse assignment, preserve legacy grants, and keep personal entitlement separate',async()=>{
 const key=randomBytes(32),ozon=await import('./ozon.ts');
 const {app,db}=await createApp({key,worker:false,testPurchases:true,ozon:{...ozon.ozonClient,warehouses:async()=>[{id:'70',name:'Ozon A'},{id:'80',name:'Ozon B'}]},wb:{seller:async()=>({sid:'s',name:'WB'}),orders:async()=>[],marketplace:async()=>[{id:47,name:'WB A'}]}});
 const base={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 const post=(h:any,url:string,payload:any={})=>app.inject({method:'POST',url,headers:h,payload});const get=(h:any,url:string)=>app.inject({url,headers:h});
 const user=async(email:string,paid=false)=>{const r=await post(base,'/api/auth/register',{email,password:'Password-12345',name:email,phone:'+79991234567',consent:true});assert.equal(r.statusCode,200);const h={...base,cookie:String(r.headers['set-cookie']).split(';')[0]};if(paid)await post(h,'/api/subscription/test-purchase',{plan:'start'});return {h,id:(await db.query<any>('SELECT id FROM users WHERE email=$1',[email])).rows[0].id};};
 try{
  const boss=await user('assignment-boss@example.test',true),client=await user('assignment-client@example.test'),staff=await user('assignment-staff@example.test',true);
  await db.query("INSERT INTO stores(id,user_id,credential,fingerprint,name,status,marketplace) VALUES('client-wb',$1,$2,'f-wb','Client WB','ready','wb'),('boss-ozon',$3,$4,'f-ozon','Boss Ozon','ready','ozon'),('personal',$5,$2,'f-personal','Personal WB','ready','wb')",[client.id,seal('fake-wb-token',key),boss.id,seal(JSON.stringify({clientId:'123',apiKey:'synthetic-ozon-key-long-enough'}),key),staff.id]);
  await db.query("INSERT INTO client_access VALUES('wb-grant','client-wb',$1,'47','WB A','unique-hash',$2,$3,$4,$3,NULL)",[client.id,Date.now()+86400000,Date.now(),boss.id]);
  const warehouse={id:'physical',name:'Team warehouse',city:'City',address:'Address',staff:['assignment-staff@example.test'],staffNames:{'assignment-staff@example.test':'Staff'},staffRights:{'assignment-staff@example.test':['view','assembly','stocks']}};
  await db.query("INSERT INTO workspace_documents(user_id,kind,data,version) VALUES($1,'warehouses',$2::jsonb,1)",[boss.id,JSON.stringify([warehouse])]);
  const before=(await get(staff.h,'/api/stores')).json().stores;assert.equal(before.filter((x:any)=>x.employee).length,1);assert.equal(before.find((x:any)=>x.employee).marketplace,'wb');assert.ok(before.some((x:any)=>x.id==='personal'));
  const options=(await get(boss.h,'/api/workspace/bindings')).json().options;assert.ok(options.some((o:any)=>o.storeId==='boss-ozon'&&o.warehouseId==='70'));
  const linked={...warehouse,wmsScopes:[{storeId:'wb-grant',warehouseId:'47'},{storeId:'boss-ozon',warehouseId:'70'}]};
  const saved=await post(boss.h,'/api/workspace/warehouses',{version:1,data:[linked]});assert.equal(saved.statusCode,200,saved.body);
  const after=(await get(staff.h,'/api/stores')).json().stores;assert.equal(after.filter((x:any)=>x.employee).length,2);const oz=after.find((x:any)=>x.employee&&x.marketplace==='ozon');assert.ok(oz);
  assert.deepEqual((await get(staff.h,'/api/stores/'+oz.id+'/warehouses')).json().warehouses.map((x:any)=>x.id),['70']);
  const duplicate=await post(boss.h,'/api/workspace/warehouses',{version:saved.json().version,data:[linked,{id:'second',name:'Second',city:'City',address:'Address',staff:[],wmsScopes:[{storeId:'boss-ozon',warehouseId:'70'}]}]});assert.equal(duplicate.statusCode,400,duplicate.body);
  await db.query('DELETE FROM subscriptions WHERE user_id=$1',[staff.id]);assert.equal((await get(staff.h,'/api/stores/personal/orders')).statusCode,403,'employee membership must not unlock personal store orders');assert.equal((await get(staff.h,'/api/stores/'+oz.id+'/warehouses')).statusCode,200);
  await db.query("INSERT INTO client_access(id,store_id,owner_id,warehouse_id,warehouse_name,code_hash,expires,created) VALUES('new-client-grant','client-wb',$1,'49','New warehouse',$2,$3,$4)",[client.id,digest('NEWCLIENT'),Date.now()+86400000,Date.now()]);
  const redeemed=await post(boss.h,'/api/access/redeem',{code:'NEWCLIENT'});assert.equal(redeemed.statusCode,200,redeemed.body);
  const withNew=(await get(staff.h,'/api/stores')).json().stores;assert.ok(withNew.some((x:any)=>x.employee&&x.warehouse_name==='New warehouse'),'new client automatically appears for existing single-warehouse staff');
  const refreshed=(await get(boss.h,'/api/workspace')).json().warehouses;
  assert.equal(refreshed.version,saved.json().version+1,'accepting client invalidates stale assignment forms');
  const revoked=await post(boss.h,'/api/workspace/warehouses',{version:refreshed.version,data:[{...linked,wmsScopes:[{storeId:'wb-grant',warehouseId:'47'}]}]});assert.equal(revoked.statusCode,200,revoked.body);
  assert.equal((await get(staff.h,'/api/stores/'+oz.id+'/warehouses')).statusCode,404);assert.equal((await get(staff.h,'/api/stores')).json().stores.filter((x:any)=>x.employee).length,1);
  const second={id:'second-physical',name:'Second',city:'City',address:'Address',staff:[],wmsScopes:[]};
  const snapshot=(await get(boss.h,'/api/workspace')).json().warehouses;
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[boss.id,JSON.stringify([...snapshot.data,second])]);
  await db.query("INSERT INTO client_access(id,store_id,owner_id,warehouse_id,warehouse_name,code_hash,expires,created) VALUES('multi-client-grant','client-wb',$1,'50','Third warehouse',$2,$3,$4)",[client.id,digest('MULTICLIENT'),Date.now()+86400000,Date.now()]);
  assert.equal((await post(boss.h,'/api/access/redeem',{code:'MULTICLIENT'})).statusCode,400,'multiple warehouses require selection');
  assert.equal((await post(boss.h,'/api/access/redeem',{code:'MULTICLIENT',warehouseId:'foreign'})).statusCode,400,'foreign warehouse rejected without consuming code');
  const assigned=await post(boss.h,'/api/access/redeem',{code:'MULTICLIENT',warehouseId:second.id});assert.equal(assigned.statusCode,200,assigned.body);
  const final=(await get(boss.h,'/api/workspace')).json().warehouses.data;
  assert.ok(final[1].wmsScopes.some((b:any)=>b.storeId==='multi-client-grant'));
  assert.ok(!final[0].wmsScopes.some((b:any)=>b.storeId==='multi-client-grant'));
  assert.ok(!(await get(staff.h,'/api/stores')).json().stores.some((x:any)=>x.warehouse_name==='Third warehouse'),'employees of another physical warehouse never inherit new client');

 }finally{await app.close();}
});


test('new own store connection automatically reaches staff only for one physical and one marketplace warehouse',async()=>{
 const key=randomBytes(32);const {app,db,tick}=await createApp({key,worker:false,testPurchases:true,wb:{seller:async()=>({sid:'auto-seller',name:'Own connected store'}),orders:async()=>[],marketplace:async()=>[{id:47,name:'Only marketplace warehouse'}]}});
 const base={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 const post=(h:any,url:string,payload:any)=>app.inject({method:'POST',url,headers:h,payload});
 async function user(email:string){const r=await post(base,'/api/auth/register',{email,password:'Password-12345',name:email,phone:'+79991234567',consent:true});assert.equal(r.statusCode,200);return {...base,cookie:String(r.headers['set-cookie']).split(';')[0]};}
 try{
  const boss=await user('auto-boss@example.test'),staff=await user('auto-staff@example.test');
  await post(boss,'/api/subscription/test-purchase',{plan:'start'});
  const uid=(await db.query<any>("SELECT id FROM users WHERE email='auto-boss@example.test'")).rows[0].id;
  const physical={id:'physical',name:'Only physical warehouse',city:'City',address:'Address',staff:['auto-staff@example.test'],staffNames:{'auto-staff@example.test':'Staff'},staffRights:{'auto-staff@example.test':['view','assembly']},wmsScopes:[]};
  await db.query("INSERT INTO workspace_documents(user_id,kind,data,version) VALUES($1,'warehouses',$2::jsonb,1)",[uid,JSON.stringify([physical])]);
  const connected=await post(boss,'/api/stores',{token:'auto-store-synthetic-token-123456'});assert.equal(connected.statusCode,202,connected.body);await tick();
  const storeId=connected.json().id;const ws=(await app.inject({url:'/api/workspace',headers:boss})).json().warehouses;
  assert.deepEqual(ws.data[0].wmsScopes,[{storeId,warehouseId:'47'}]);assert.equal(ws.version,2);
  const entries=(await app.inject({url:'/api/stores',headers:staff})).json().stores;assert.equal(entries.length,1);assert.equal(entries[0].cabinet_id,storeId);assert.equal(entries[0].employee,true);
  const {createEmployees}=await import('./employees.ts'),{createAccess}=await import('./access.ts');const employeeApi=createEmployees(db,await createAccess(db),async()=>[{id:'47',name:'A'},{id:'49',name:'B'}]);
  const store=(await db.query<any>('SELECT * FROM stores WHERE id=$1',[storeId])).rows[0];
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[uid,JSON.stringify([physical])]);
  await employeeApi.assignNewOwnStore(store);assert.equal((await employeeApi.list((await db.query<any>("SELECT id FROM users WHERE email='auto-staff@example.test'")).rows[0].id)).length,0,'multiple marketplace warehouses require explicit choice');
  await db.query("UPDATE workspace_documents SET data=$2::jsonb WHERE user_id=$1 AND kind='warehouses'",[uid,JSON.stringify([physical,{...physical,id:'second',staff:[]}])]);
  await employeeApi.assignNewOwnStore(store,[{id:'47',name:'Only'}]);
  assert.deepEqual((await app.inject({url:'/api/workspace',headers:boss})).json().warehouses.data.map((w:any)=>w.wmsScopes),[[],[]],'multiple physical warehouses require explicit choice');
 }finally{await app.close()}
});
