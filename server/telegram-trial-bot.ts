import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import type {FastifyInstance} from 'fastify';
import type {Database} from './database.ts';
import type {TelegramTrialConfig,TelegramTransport} from './telegram-trial.ts';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
type GrantResult={ok?:boolean;expires?:number;error?:string;status?:number;retryAfter?:number};
type Link={token_hash:string;user_id:string;telegram_id:string|null;expires_at:number};
const proof=z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
export async function registerTrialBot(app:FastifyInstance,db:Database,userId:(req:any)=>Promise<string|null>,config:TelegramTrialConfig|undefined,telegram:TelegramTransport|undefined,grant:(uid:string,id:string)=>Promise<GrantResult>){
 await db.exec(`CREATE TABLE IF NOT EXISTS telegram_trial_links(token_hash text PRIMARY KEY,user_id text NOT NULL REFERENCES users(id),telegram_id text,created_at bigint NOT NULL,expires_at bigint NOT NULL);
 CREATE INDEX IF NOT EXISTS telegram_trial_link_user ON telegram_trial_links(user_id);
 CREATE TABLE IF NOT EXISTS telegram_trial_bot_updates(update_id bigint PRIMARY KEY,received_at bigint NOT NULL,processed_at bigint);`);
 const ready=!!config?.webhookSecret&&!!telegram;
 async function sendApp(chatId:number){
  const name='supply-android-0.3.3.apk',url='https://supplyteam.ru/downloads/'+name;
  const caption='supply для Android · версия 0.3.3\n\n1. Скачайте и откройте APK-файл на телефоне (Android 8.0 и новее).\n2. Если Android попросит, разрешите установку для Telegram или файлового менеджера.\n3. После установки войдите в свой аккаунт supply.\n\nЕсли файл не открывается из Telegram, сохраните его в «Загрузки» и откройте оттуда.';
  let bytes:Buffer;
  try{bytes=await readFile(resolve('dist/downloads',name)).catch(()=>readFile(resolve('public/downloads',name)));}
  catch{await telegram!('sendMessage',{chat_id:chatId,text:caption,reply_markup:{inline_keyboard:[[{text:'Скачать приложение',url}]]}});return;}
  await telegram!('sendDocument',{chat_id:chatId,caption},{name,bytes,type:'application/vnd.android.package-archive'});
 }

 const find=async(token:string)=>(await db.query<Link>('SELECT * FROM telegram_trial_links WHERE token_hash=$1 AND expires_at>$2',[hash(token),Date.now()])).rows[0];
 app.post('/api/subscription/telegram-trial/bot-link',async(req,reply)=>{
  const uid=(await userId(req))!;
  if(!ready)return reply.code(503).send({error:'Подключение бота ещё настраивается.'});
  if((await db.query('SELECT user_id FROM telegram_trial_claims WHERE user_id=$1',[uid])).rows.length)return reply.code(409).send({error:'Пробный период уже активирован.'});
  const now=Date.now(),token=randomBytes(24).toString('base64url');
  const recent=await db.query<{n:number}>('SELECT count(*)::int n FROM telegram_trial_links WHERE user_id=$1 AND created_at>$2',[uid,now-60000]);
  if(recent.rows[0].n>=5)return reply.code(429).send({error:'Слишком много попыток. Повторите через минуту.'});
  await db.query('DELETE FROM telegram_trial_links WHERE expires_at<$1',[now]);
  await db.query('INSERT INTO telegram_trial_links VALUES($1,$2,NULL,$3,$4)',[hash(token),uid,now,now+1800000]);
  return {token,appUrl:'tg://resolve?domain='+config!.botUsername+'&start=trial_'+token,webUrl:'https://t.me/'+config!.botUsername+'?start=trial_'+token,command:'/start trial_'+token};
 });
 app.post('/api/subscription/telegram-trial/bot-status',async(req,reply)=>{
  const uid=(await userId(req))!,{token}=z.object({token:proof}).parse(req.body),link=await find(token);
  if(!link||link.user_id!==uid)return reply.code(404).send({error:'Ссылка истекла. Закройте это окно и откройте активацию заново.'});
  const claim=(await db.query<{expires_at:number}>('SELECT expires_at FROM telegram_trial_claims WHERE user_id=$1',[uid])).rows[0];
  return {connected:!!link.telegram_id,activated:!!claim,expires:claim?Number(claim.expires_at):null};
 });
 app.post('/api/subscription/telegram-trial/bot-activate',async(req,reply)=>{
  const uid=(await userId(req))!,{token}=z.object({token:proof}).parse(req.body),link=await find(token);
  if(!link||link.user_id!==uid)return reply.code(404).send({error:'Ссылка истекла. Откройте активацию заново.'});
  if(!link.telegram_id)return reply.code(409).send({error:'Сначала откройте бота и нажмите «Запустить».'});
  const result=await grant(uid,link.telegram_id);if(result.error)return reply.code(result.status??409).send(result);return result;
 });
 app.post('/api/telegram/trial/webhook',async(req,reply)=>{
  const provided=req.headers['x-telegram-bot-api-secret-token'];
  if(!ready||typeof provided!=='string'||!timingSafeEqual(createHash('sha256').update(provided).digest(),createHash('sha256').update(config!.webhookSecret!).digest()))return reply.code(403).send({error:'Forbidden'});
  const update=req.body as any;
  if(!Number.isSafeInteger(update?.update_id))return reply.code(400).send({error:'Invalid update'});
  const lock=await db.query('INSERT INTO telegram_trial_bot_updates VALUES($1,$2,NULL) ON CONFLICT(update_id) DO UPDATE SET received_at=$2 WHERE telegram_trial_bot_updates.processed_at IS NULL AND telegram_trial_bot_updates.received_at<$3 RETURNING update_id',[update.update_id,Date.now(),Date.now()-60000]);
  if(!lock.rows.length)return {ok:true};
  try{
   const m=update.message,callback=update.callback_query;
   if(m?.chat?.type==='private'&&m.from?.id===m.chat.id&&!m.from?.is_bot&&Number.isSafeInteger(m.from?.id)){
    const match=typeof m.text==='string'?m.text.match(/^\/start(?:@supplyteambot)? trial_([A-Za-z0-9_-]{32})$/):null;
    if(match){
     const token=match[1],link=await find(token);
     if(!link){await telegram!('sendMessage',{chat_id:m.chat.id,text:'Ссылка активации истекла. Откройте новую на supplyteam.ru.'});}
     else{
      const bound=await db.query('UPDATE telegram_trial_links SET telegram_id=$2 WHERE token_hash=$1 AND (telegram_id IS NULL OR telegram_id=$2) RETURNING token_hash',[hash(token),String(m.from.id)]);
      if(!bound.rows.length)await telegram!('sendMessage',{chat_id:m.chat.id,text:'Ссылка уже связана с другим Telegram. Получите новую на сайте.'});
      else await telegram!('sendMessage',{chat_id:m.chat.id,text:'30 дней supply бесплатно\n\nПодпишитесь на @supplyteamo и нажмите «Проверить подписку». После проверки активируем тариф «Старт» — до 5 кабинетов. Один раз, без карты и автосписаний.',reply_markup:{inline_keyboard:[[{text:'Подписаться на канал',url:'https://t.me/supplyteamo'}],[{text:'Проверить подписку',callback_data:'trial:'+token}]]}});
     }
    }else if(m.text==='/app'||m.text==='/start app')await sendApp(m.chat.id);
    else if(m.text==='/start'||m.text==='/help')await telegram!('sendMessage',{chat_id:m.chat.id,text:'Для пробного периода откройте supplyteam.ru → «Подписка» → «Попробовать бесплатно». Перейдите в бота по персональной ссылке.\n\n/app — скачать Android-приложение и получить инструкцию по установке.'});
   }
   if(callback?.message?.chat?.type==='private'&&!callback.from?.is_bot&&Number.isSafeInteger(callback.from?.id)&&callback.message.chat.id===callback.from.id&&typeof callback.data==='string'&&/^trial:[A-Za-z0-9_-]{32}$/.test(callback.data)){
    const token=callback.data.slice(6),link=await find(token);
    if(!link||link.telegram_id!==String(callback.from.id))await telegram!('answerCallbackQuery',{callback_query_id:callback.id,text:'Ссылка недействительна. Откройте новую на сайте.',show_alert:true});
    else{
     const existing=(await db.query('SELECT user_id FROM telegram_trial_claims WHERE user_id=$1 AND telegram_id=$2',[link.user_id,String(callback.from.id)])).rows.length;
     const result=existing?{ok:true}:await grant(link.user_id,String(callback.from.id));
     await telegram!('answerCallbackQuery',{callback_query_id:callback.id,text:result.error?result.error.slice(0,190):'Триал активирован!',show_alert:!!result.error});
     if(!result.error)await telegram!('editMessageText',{chat_id:callback.message.chat.id,message_id:callback.message.message_id,text:'Готово! Тариф «Старт» активирован на 30 дней. До 5 кабинетов.\n\nВернитесь на сайт — статус обновится автоматически.',reply_markup:{inline_keyboard:[[{text:'Вернуться в supply',url:'https://supplyteam.ru/#app'}]]}});
    }
   }
   await db.query('UPDATE telegram_trial_bot_updates SET processed_at=$2 WHERE update_id=$1',[update.update_id,Date.now()]);return {ok:true};
  }catch{
   await db.query('DELETE FROM telegram_trial_bot_updates WHERE update_id=$1 AND processed_at IS NULL',[update.update_id]);return reply.code(503).send({error:'Retry later'});
  }
 });
}
