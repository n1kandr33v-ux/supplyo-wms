import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {createApp} from './app.ts';
import {verifyTelegram,telegramPayload} from './telegram-trial.ts';
const token='12345:synthetic-secret';
function signed(id=123,age=0){const data={id,first_name:'Тест',auth_date:Math.floor(Date.now()/1000)-age};const check=Object.entries(data).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');return {...data,hash:createHmac('sha256',createHash('sha256').update(token).digest()).update(check).digest('hex')};}
test('Telegram proof rejects forgery and expired/future credentials',()=>{
 assert.equal(verifyTelegram(signed(),token),'123');
 assert.throws(()=>verifyTelegram({...signed(),id:456},token));
 assert.throws(()=>verifyTelegram(signed(123,301),token));
 assert.throws(()=>verifyTelegram(signed(123,-60),token));
 assert.throws(()=>verifyTelegram({...signed(),extra:'injected'},token));
});
test('Telegram trial is membership-gated, one-time across accounts, and preserves paid access',async()=>{
 let status='left',fail=false,calls=0;
 const {app,db}=await createApp({key:randomBytes(32),worker:false,telegramTrial:{token,botUsername:'supplyteambot',channel:'@supplyteamo'},telegramTransport:async(method,body)=>{calls++;assert.equal(method,'getChatMember');assert.equal(body.chat_id,'@supplyteamo');if(fail)throw Error('offline');return {status,user:{id:body.user_id}};}});
 const base={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 async function register(email:string){const r=await app.inject({method:'POST',url:'/api/auth/register',headers:base,payload:{name:'Test User',email,phone:'+79991234567',password:'Test-password-123',consent:true}});assert.equal(r.statusCode,200,r.body);return {...base,cookie:r.headers['set-cookie']!.toString().split(';')[0]};}
 async function activate(headers:any,id=123){await db.query('DELETE FROM telegram_trial_attempts');return app.inject({method:'POST',url:'/api/subscription/telegram-trial/activate',headers,payload:signed(id)});}
 try{
  assert.equal((await app.inject({url:'/api/subscription/telegram-trial'})).statusCode,401);
  const one=await register('one@example.test'),two=await register('two@example.test');
  assert.equal((await activate(one)).statusCode,409);assert.equal((await db.query('SELECT * FROM subscriptions')).rows.length,0);
  fail=true;assert.equal((await activate(one)).statusCode,503);fail=false;
  status='member';const start=Date.now(),r=await activate(one);assert.equal(r.statusCode,200,r.body);
  const sub=(await db.query<any>('SELECT * FROM subscriptions')).rows[0];assert.equal(sub.cabinet_limit,5);assert.equal(sub.is_test,true);assert.ok(Number(sub.expires)>=start+30*86400000);
  assert.equal((await activate(one,456)).statusCode,409);assert.equal((await activate(two)).statusCode,409);
  assert.equal((await db.query('SELECT * FROM telegram_trial_claims')).rows.length,1);
  assert.equal((await app.inject({url:'/api/subscription/telegram-trial',headers:one})).json().used,true);
  const uid=(await db.query<any>("SELECT id FROM users WHERE email='two@example.test'")).rows[0].id,paidExpiry=Date.now()+60*86400000;
  await db.query('INSERT INTO subscriptions VALUES($1,$2,25,false)',[uid,paidExpiry]);
  assert.equal((await activate(two,456)).statusCode,409);
  assert.equal(Number((await db.query<any>('SELECT expires FROM subscriptions WHERE user_id=$1',[uid])).rows[0].expires),paidExpiry);
  assert.equal((await db.query('SELECT * FROM telegram_trial_claims')).rows.length,1);
  await db.query('DELETE FROM telegram_trial_attempts');
  await app.inject({method:'POST',url:'/api/subscription/telegram-trial/activate',headers:two,payload:signed(456)});
  const before=calls;assert.equal((await app.inject({method:'POST',url:'/api/subscription/telegram-trial/activate',headers:two,payload:signed(456)})).statusCode,429);assert.equal(calls,before);
 }finally{await app.close();}
});

test('native bot flow verifies webhook secret, link ownership, membership and replay safety',async()=>{
 const sent:{method:string;body:any;file?:{name:string;bytes:Buffer;type:string}}[]=[];let member=false;
 const secret='synthetic-webhook-secret';
 const {app,db}=await createApp({key:randomBytes(32),worker:false,telegramTrial:{token,botUsername:'supplyteambot',channel:'@supplyteamo',webhookSecret:secret},telegramTransport:async(method,body,file)=>{sent.push({method,body,file});if(method==='getChatMember')return {status:member?'member':'left',user:{id:body.user_id}};return true;}});
 const base={origin:'http://127.0.0.1:8095','x-supplyo-client':'web'};
 const signup=async(email:string)=>{const r=await app.inject({method:'POST',url:'/api/auth/register',headers:base,payload:{name:'Native Bot User',email,phone:'+79991234567',password:'Test-password-123',consent:true}});assert.equal(r.statusCode,200,r.body);return {...base,cookie:r.headers['set-cookie']!.toString().split(';')[0]};};
 const post=(url:string,headers:any,payload:any)=>app.inject({method:'POST',url,headers,payload});
 const webhook=(payload:any,provided=secret)=>post('/api/telegram/trial/webhook',{'x-telegram-bot-api-secret-token':provided},payload);
 try{
  const owner=await signup('bot@example.test'),other=await signup('other-bot@example.test');
  assert.equal((await post('/api/subscription/telegram-trial/bot-link',{},{})).statusCode,403);
  const response=await post('/api/subscription/telegram-trial/bot-link',owner,{});assert.equal(response.statusCode,200,response.body);const link=response.json();assert.match(link.appUrl,/^tg:\/\/resolve/);assert.equal(link.token.length,32);
  assert.equal((await post('/api/subscription/telegram-trial/bot-status',other,{token:link.token})).statusCode,404);
  const start={update_id:1,message:{chat:{id:123,type:'private'},from:{id:123,is_bot:false},text:'/start trial_'+link.token}};
  assert.equal((await webhook(start,'forged-secret')).statusCode,403);assert.equal(sent.length,0);
  assert.equal((await webhook(start)).statusCode,200);assert.equal(sent[0].method,'sendMessage');
  assert.equal((await post('/api/subscription/telegram-trial/bot-status',owner,{token:link.token})).json().connected,true);
  const calls=sent.length;assert.equal((await webhook(start)).statusCode,200);assert.equal(sent.length,calls,'duplicate update is acknowledged without replay');
  const cb=(id:number,from=123)=>({update_id:id,callback_query:{id:'cb'+id,data:'trial:'+link.token,from:{id:from,is_bot:false},message:{message_id:25,chat:{id:from,type:'private'}}}});
  await webhook(cb(2,456));assert.equal((await db.query('SELECT * FROM telegram_trial_claims')).rows.length,0,'another Telegram user cannot claim link');
  await webhook(cb(3));assert.equal((await db.query('SELECT * FROM telegram_trial_claims')).rows.length,0,'non-member is not activated');
  member=true;await db.query('DELETE FROM telegram_trial_attempts');await webhook(cb(4));
  const claim=(await db.query<any>('SELECT * FROM telegram_trial_claims')).rows[0];assert.equal(claim.telegram_id,'123');
  const sub=(await db.query<any>('SELECT * FROM subscriptions')).rows[0];assert.equal(sub.cabinet_limit,5);assert.equal(sub.is_test,true);
  assert.equal((await post('/api/subscription/telegram-trial/bot-status',owner,{token:link.token})).json().activated,true);
  await webhook(cb(5));assert.equal((await db.query('SELECT * FROM telegram_trial_claims')).rows.length,1);assert.equal(Number((await db.query<any>('SELECT expires FROM subscriptions')).rows[0].expires),Number(sub.expires));
  const appUpdate={update_id:6,message:{chat:{id:123,type:'private'},from:{id:123,is_bot:false},text:'/app'}};
  assert.equal((await webhook(appUpdate)).statusCode,200);
  const document=sent.find(x=>x.method==='sendDocument');assert.equal(document?.file?.name,'supply-android-0.3.3.apk');assert.equal(document?.file?.bytes.subarray(0,2).toString(),'PK');assert.ok(document?.body.caption.includes('Android 8.0'));
  const docs=sent.filter(x=>x.method==='sendDocument').length;await webhook(appUpdate);assert.equal(sent.filter(x=>x.method==='sendDocument').length,docs);
  await webhook({...appUpdate,update_id:7,message:{...appUpdate.message,text:'/start app'}});assert.equal(sent.filter(x=>x.method==='sendDocument').length,docs+1);
  const expired=(await post('/api/subscription/telegram-trial/bot-link',other,{})).json();await db.query('UPDATE telegram_trial_links SET expires_at=0 WHERE user_id<>$1',[claim.user_id]);
  assert.equal((await post('/api/subscription/telegram-trial/bot-status',other,{token:expired.token})).statusCode,404);
 }finally{await app.close();}
});

test('Telegram multipart upload preserves APK bytes and JSON transport remains unchanged',()=>{
 const file={name:'supply.apk',bytes:Buffer.from([80,75,0,255,13,10]),type:'application/vnd.android.package-archive'};
 const body=telegramPayload({chat_id:123,caption:'Установка'},file);assert.match(body.contentType,/^multipart\/form-data; boundary=supply-/);
 assert.ok(body.payload.includes(file.bytes));assert.ok(body.payload.toString().includes('filename="supply.apk"'));assert.ok(body.payload.toString().includes('name="chat_id"\r\n\r\n123'));
 assert.deepEqual(JSON.parse(telegramPayload({chat_id:123,text:'Привет'}).payload.toString()),{chat_id:123,text:'Привет'});
 assert.throws(()=>telegramPayload({}, {...file,name:'bad\r\nname.apk'}));
});
