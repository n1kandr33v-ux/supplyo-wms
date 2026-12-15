import {randomBytes} from 'node:crypto';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {validateMarking} from '../src/lib/marking.ts';

export const kizToolEmails=['a911jn@mail.ru'];
const token=z.string().regex(/^[a-f0-9]{32}$/);
const code=z.string().min(1).max(256);
const ttl=12*60*60*1000;

export function registerKizTool(app:FastifyInstance, owner: (req:FastifyRequest)=>Promise<string|null>){
 const pairs=new Map<string,{token:string;expires:number;connected:boolean;scans:string[]}>();
 app.get('/api/kiz-tool/pair',async(req,reply)=>{
  const uid=await owner(req);
  if(!uid)return reply.code(403).send({error:'Раздел недоступен.'});
  const pair=pairs.get(uid);
  const id=token.parse((req.query as {token?:string}).token);
  if(!pair||pair.token!==id||pair.expires<=Date.now())return reply.code(410).send({error:'Подключение истекло. Создайте новый QR на компьютере.'});
  return reply.header('Cache-Control','no-store').send({scans:pair.scans.slice(z.coerce.number().int().nonnegative().default(0).parse((req.query as {after?:string}).after)),connected:pair.connected,expires:pair.expires});
 });
 app.post('/api/kiz-tool/pair',async(req,reply)=>{
  const uid=await owner(req);
  if(!uid)return reply.code(403).send({error:'Раздел недоступен.'});
  const pair={token:randomBytes(16).toString('hex'),expires:Date.now()+ttl,connected:false,scans:[]};
  pairs.set(uid,pair);
  return {token:pair.token,expires:pair.expires};
 });
 app.post('/api/kiz-tool/connect',async(req,reply)=>{
  const uid=await owner(req);
  if(!uid)return reply.code(403).send({error:'Раздел недоступен.'});
  const pair=pairs.get(uid);
  const {token:id}=z.object({token}).parse(req.body);
  if(!pair||pair.token!==id||pair.expires<=Date.now())return reply.code(410).send({error:'Создайте новый QR на компьютере.'});
  pair.connected=true;
  return {ok:true};
 });
 app.post('/api/kiz-tool/disconnect',async(req,reply)=>{
  const uid=await owner(req);
  if(!uid)return reply.code(403).send({error:'Раздел недоступен.'});
  const {token:id}=z.object({token}).parse(req.body);
  if(pairs.get(uid)?.token===id)pairs.delete(uid);
  return {ok:true};
 });
 app.post('/api/kiz-tool/scan',async(req,reply)=>{
  const uid=await owner(req);
  if(!uid)return reply.code(403).send({error:'Раздел недоступен.'});
  const data=z.object({token:token.optional(),code}).parse(req.body);
  const mark=validateMarking(data.code);
  if(!mark.valid||!mark.code.includes('\x1d'))return reply.code(400).send({error:'Нужен полный КИЗ с проверочной частью. Отсканируйте Data Matrix ещё раз.'});
  if(data.token){
   const pair=pairs.get(uid);
   if(!pair||pair.token!==data.token||pair.expires<=Date.now())return reply.code(410).send({error:'Подключение истекло. Создайте новый QR на компьютере.'});
   pair.connected=true;
   if(!pair.scans.includes(mark.code)||(req.body as {variants?:boolean}).variants===true){
    if(pair.scans.length>=2000)return reply.code(409).send({error:'Достигнут лимит в 2000 сканов. Создайте новое подключение.'});
    pair.scans.push(mark.code);
   }
  }
  return {code:mark.code};
 });
}
