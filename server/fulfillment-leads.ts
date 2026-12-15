import type { FastifyInstance } from 'fastify';
import type { Database } from './database.ts';
import type { TelegramTransport } from './telegram-trial.ts';
import { isIP } from 'node:net';
import { z } from 'zod';

export function normalizeContact(input:string) {
 const value=input.trim();
 const match=/^(?:@|(?:https?:\/\/)?t\.me\/)?([a-zA-Z][a-zA-Z0-9_]{3,30}[a-zA-Z0-9])\/?$/i.exec(value);
 if(match)return '@'+match[1];
 if(!/^\+?[\d ()-]+$/.test(value))return null;
 let digits=value.replace(/\D/g,'');
 if(!value.startsWith('+')){
  if(digits.length===10)digits='7'+digits;
  else if(digits.length===11&&digits.startsWith('8'))digits='7'+digits.slice(1);
  else if(!/^7\d{10}$/.test(digits))return null;
 }
 if(!/^[1-9]\d{9,14}$/.test(digits)||(digits.startsWith('7')&&digits.length!==11))return null;
 return '+'+digits;
}

const decision=z.enum(['Да','Нет','Не знаю','Уточнить']).transform(v=>v==='Уточнить'?'Не знаю':v).optional();
const answer=(limit:number)=>z.string().max(limit).regex(/^[^\p{Cc}\u2028\u2029]*$/u).optional();
const detailsSchema=z.object({
 models:z.array(z.enum(['FBS','FBO / FBW'])).max(2).optional(),
 platforms:z.array(z.enum(['Wildberries','Ozon'])).max(2).optional(),
 packing:decision,marking:decision,
 category:answer(80),dimensions:answer(48),
 batch:answer(40),perBox:answer(40),daily:answer(40)
}).strict();

function notification(contact:string,d:z.infer<typeof detailsSchema>={}){
 const lines=[
  ['Площадки',d.platforms?.join(', ')],['Модель отгрузки',d.models?.join(', ')],
  ['Категория товара',d.category],['Габариты единицы, см',d.dimensions],
  ['Единиц в партии',d.batch],['Штук в коробе 60 × 40 × 40 см',d.perBox],
  ['Продаж в день',d.daily],['Дополнительная упаковка',d.packing],['Маркировка «Честный знак»',d.marking]
 ].filter(([,v])=>v).map(([label,v])=>label+': '+v);
 return ['supply · Заявка на расчёт фулфилмента','',(contact.startsWith('@')?'Telegram: ':'Телефон: ')+contact,...(lines.length?['',...lines]:[])].join('\n');
}

export function registerLeads(app:FastifyInstance,db:Database,telegram?:TelegramTransport){
 const limits=new Map<string,number>();
 const recent=new Set<string>();
 let total=0;
 const reset=setInterval(()=>{limits.clear();recent.clear();total=0;},600000);
 reset.unref();
 app.addHook('onClose',async()=>{clearInterval(reset);});
 app.post('/api/fulfillment-request',{bodyLimit:4096},async(req,reply)=>{
  const raw=req.headers['x-real-ip'];
  const ip=typeof raw==='string'&&isIP(raw)?raw:req.ip;
  const count=limits.get(ip)||0;
  if(count>=6||total>=60)return reply.code(429).send({error:'Слишком много попыток. Попробуйте через 10 минут.'});
  if(!count&&limits.size>=5000)return reply.code(429).send({error:'Попробуйте позже.'});
  limits.set(ip,count+1);
  const input=z.object({contact:z.string().max(80),consent:z.literal(true),website:z.literal(''),details:detailsSchema.optional()}).strict().safeParse(req.body);
  if(!input.success&&input.error.issues.some(issue=>issue.path[0]==='details'))return reply.code(400).send({error:'Проверьте параметры партии.'});
  const contact=input.success&&normalizeContact(input.data.contact);
  if(!input.success||!contact)return reply.code(400).send({error:'Укажите Telegram в формате @username или номер телефона и подтвердите согласие.'});
  if(!telegram)return reply.code(503).send({error:'Приём заявок временно недоступен. Напишите нам в Telegram.'});
  const key=contact.toLowerCase();
  if(recent.has(key))return reply.code(429).send({error:'Заявка на этот контакт уже отправлена или отправляется. Повторите через 10 минут.'});
  recent.add(key);total++;
  try{
   const {rows}=await db.query<{telegram_id:string}>(
    "SELECT telegram_id FROM telegram_trial_claims t JOIN users u ON u.id=t.user_id WHERE u.email=$1 AND telegram_id IS NOT NULL",['eleg1doqwer@gmail.com']);
   const target=rows[0]?.telegram_id;
   if(rows.length!==1||!target)throw Error();
   const chat=await telegram('getChat',{chat_id:target});
   if(chat?.type!=='private'||String(chat.id)!==target||chat.username?.toLowerCase()!=='eleg1do')throw Error();
   const sent=await telegram('sendMessage',{chat_id:target,text:notification(contact,input.data.details),disable_web_page_preview:true});
   if(!sent?.message_id)throw Error();
   return {ok:true};
  }catch{
   recent.delete(key);
   return reply.code(503).send({error:'Не удалось подтвердить отправку. Попробуйте ещё раз или напишите нам в Telegram.'});
  }
 });
}
