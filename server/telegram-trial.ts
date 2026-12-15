import {registerTrialBot} from './telegram-trial-bot.ts';
import {request as httpsRequest} from 'node:https';
import {isIP} from 'node:net';
import type {FastifyInstance} from 'fastify';
import type {Database,Queries} from './database.ts';
import {createHash,createHmac,timingSafeEqual,randomBytes} from 'node:crypto';
import {z} from 'zod';

export type TelegramTrialConfig={token:string;botUsername:string;channel:string;fallbackIPv4?:string;webhookSecret?:string};
export type TelegramFile={name:string;bytes:Buffer;type:string};
export type TelegramTransport=(method:string,body:Record<string,unknown>,file?:TelegramFile)=>Promise<any>;
export function telegramPayload(body:Record<string,unknown>,file?:TelegramFile){
 if(!file)return {payload:Buffer.from(JSON.stringify(body)),contentType:'application/json'};
 if(!/^[a-zA-Z0-9._-]+$/.test(file.name)||!/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(file.type)||file.bytes.length>50*1024*1024)throw Error('Invalid Telegram file');
 const boundary='supply-'+randomBytes(18).toString('hex'),parts:Buffer[]=[];
 for(const [key,value] of Object.entries(body)){
  if(!/^[a-z_]+$/.test(key))throw Error('Invalid Telegram field');
  parts.push(Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="'+key+'"\r\n\r\n'+(typeof value==='string'?value:JSON.stringify(value))+'\r\n'));
 }
 parts.push(Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="document"; filename="'+file.name+'"\r\nContent-Type: '+file.type+'\r\n\r\n'),file.bytes,Buffer.from('\r\n--'+boundary+'--\r\n'));
 return {payload:Buffer.concat(parts),contentType:'multipart/form-data; boundary='+boundary};
}
const authorization=z.object({id:z.number().int().positive().safe(),auth_date:z.number().int().positive(),first_name:z.string().max(256),last_name:z.string().max(256).optional(),username:z.string().max(64).optional(),photo_url:z.string().max(2048).optional(),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export function verifyTelegram(input:unknown,token:string,now=Date.now()){
 const data=authorization.parse(input);
 if(data.auth_date*1000>now+30000||now-data.auth_date*1000>300000)throw Error('Expired Telegram authorization');
 const check=Object.entries(data).filter(([key])=>key!=='hash').sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>key+'='+value).join('\n');
 const expected=createHmac('sha256',createHash('sha256').update(token).digest()).update(check).digest();
 if(!timingSafeEqual(expected,Buffer.from(data.hash,'hex')))throw Error('Invalid Telegram signature');
 return String(data.id);
}
export function telegramTransport(token:string,fallbackIPv4?:string):TelegramTransport{
 if(fallbackIPv4&&isIP(fallbackIPv4)!==4)throw Error('Invalid Telegram fallback address');
 async function request(method:string,body:Record<string,unknown>,address?:string,file?:TelegramFile):Promise<any>{
  const {payload,contentType}=telegramPayload(body,file);
  const result=await new Promise<any>((resolve,reject)=>{
   // The URL, Host, SNI and certificate checks always target api.telegram.org.
   // Only the network address changes if the primary route is unavailable.
   const req=httpsRequest('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':contentType,'Content-Length':payload.length},signal:AbortSignal.timeout(6000),...(address?{family:4,autoSelectFamily:false,lookup:(_host:any,_options:any,callback:any)=>callback(null,address,4)}:{})},res=>{
    let size=0;const chunks:Buffer[]=[];
    res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>262144){res.destroy(Error('Telegram response too large'));return;}chunks.push(chunk);});
    res.on('error',reject);res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(Error('Invalid Telegram response'));}});
   });
   req.on('error',reject);req.end(payload);
  });
  return result;
 }
 return async(method,body,file)=>{
  let result:any;
  try{result=await request(method,body,undefined,file);}catch{if(!fallbackIPv4)throw Error('Telegram unavailable');result=await request(method,body,fallbackIPv4,file);}
  if(!result.ok)throw Error('Telegram unavailable');return result.result;
 };
}
export async function registerTelegramTrial(app:FastifyInstance,db:Database,userId:(req:any)=>Promise<string|null>,count:(uid:string,tx:Queries)=>Promise<number>,config?:TelegramTrialConfig,transport?:TelegramTransport){
 await db.exec(`CREATE TABLE IF NOT EXISTS telegram_trial_claims(user_id text PRIMARY KEY REFERENCES users(id),telegram_id text UNIQUE NOT NULL,activated_at bigint NOT NULL,expires_at bigint NOT NULL);
 CREATE TABLE IF NOT EXISTS telegram_trial_attempts(user_id text PRIMARY KEY REFERENCES users(id),next_at bigint NOT NULL);`);
 const telegram=transport??(config?telegramTransport(config.token,config.fallbackIPv4):undefined);
 const claimed=async(uid:string)=>(await db.query<{expires_at:number}>('SELECT expires_at FROM telegram_trial_claims WHERE user_id=$1',[uid])).rows[0];
 app.get('/api/subscription/telegram-trial',async req=>{
  const uid=(await userId(req))!,claim=await claimed(uid);
  return {enabled:!!config,used:!!claim,expires:claim?Number(claim.expires_at):null,botUsername:config?.botUsername??null,channelUrl:'https://t.me/supplyteamo',plan:'start',days:30,limit:5};
 });
 async function grant(uid:string,telegramId:string){
  if(!config||!telegram)return {error:'Активация триала пока недоступна.',status:503};
  if(await claimed(uid))return {error:'Вы уже использовали пробный период.',status:409};
  const now=Date.now();
  const attempt=await db.query('INSERT INTO telegram_trial_attempts VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET next_at=$2 WHERE telegram_trial_attempts.next_at<=$3 RETURNING user_id',[uid,now+15000,now]);
  if(!attempt.rows.length)return {error:'Подождите перед повторной проверкой.',status:429,retryAfter:15};
  let member:any;
  try{member=await telegram('getChatMember',{chat_id:config.channel,user_id:Number(telegramId)});}catch{return {error:'Telegram не ответил на проверку. Попробуйте позже — триал не активирован.',status:503};}
  if(String(member?.user?.id)!==telegramId)return {error:'Не удалось подтвердить Telegram. Повторите позже.',status:503};
  if(!['member','administrator','creator'].includes(member.status)&&!(member.status==='restricted'&&member.is_member===true))return {error:'Сначала подпишитесь на @supplyteamo, затем повторите проверку.',status:409};
  return db.transaction(async tx=>{
   await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[uid]);
   if((await tx.query('SELECT user_id FROM telegram_trial_claims WHERE user_id=$1 OR telegram_id=$2',[uid,telegramId])).rows.length)return {error:'Пробный период для этого аккаунта supply или Telegram уже использован.',status:409};
   const sub=(await tx.query<{expires:number;is_test:boolean}>('SELECT expires,is_test FROM subscriptions WHERE user_id=$1 FOR UPDATE',[uid])).rows[0];
   if(sub&&Number(sub.expires)>Date.now())return {error:'У вас уже есть активная подписка. Триал её не заменяет.',status:409};
   if(await count(uid,tx)>5)return {error:'Для тарифа «Старт» доступно до 5 кабинетов. У вас подключено больше.',status:409};
   const activated=Date.now(),expires=activated+30*86400000;
   const inserted=await tx.query('INSERT INTO telegram_trial_claims VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING user_id',[uid,telegramId,activated,expires]);
   if(!inserted.rows.length)return {error:'Пробный период для этого Telegram уже использован.',status:409};
   await tx.query('INSERT INTO subscriptions(user_id,expires,cabinet_limit,is_test) VALUES($1,$2,5,true) ON CONFLICT(user_id) DO UPDATE SET expires=$2,cabinet_limit=5,is_test=true',[uid,expires]);
   return {ok:true,expires};
  });
 }
 app.post('/api/subscription/telegram-trial/activate',async(req,reply)=>{
  const uid=(await userId(req))!;
  if(!config||!telegram)return reply.code(503).send({error:'Активация триала пока недоступна.'});
  if(await claimed(uid))return reply.code(409).send({error:'Вы уже использовали пробный период.'});
  let telegramId:string;
  try{telegramId=verifyTelegram(req.body,config.token);}catch{return reply.code(400).send({error:'Подтвердите Telegram ещё раз: проверка истекла или данные неверны.'});}
  const result=await grant(uid,telegramId);
  if('error' in result)return reply.code(result.status??409).send(result);
  return result;
 });
 await registerTrialBot(app,db,userId,config,telegram,grant);
}
