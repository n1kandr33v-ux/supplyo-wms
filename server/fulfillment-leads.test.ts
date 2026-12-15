import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {registerLeads} from './fulfillment-leads.ts';
import type {Database} from './database.ts';

test('Public fulfillment form verifies recipient, consent and Telegram response',async()=>{
 const app=Fastify();
 let username='wrong',online=true;
 const sent:Record<string,unknown>[]=[];
 registerLeads(app,{query:async()=>({rows:[{telegram_id:'123'}]})} as unknown as Database,async(method,body)=>{
  assert.equal(body.chat_id,'123');
  if(method==='getChat')return {id:123,type:'private',username};
  if(!online)throw Error();
  sent.push(body);return {message_id:123};
 });
 const post=async(contact:string,consent=true)=>(await app.inject({method:'POST',url:'/api/fulfillment-request',payload:{contact,consent,website:''}})).statusCode;
 try{
  assert.equal(await post('123'),400);
  assert.equal(await post('@client_demo',false),400);
  assert.equal(await post('@client_demo'),503);
  assert.equal(sent.length,0);
  username='eleg1do';
  assert.equal(await post('t.me/client_demo'),200);
  assert.match(String(sent[0].text),/@client_demo/);
  assert.equal(await post('@client_demo'),429);
  assert.equal(await post('8 (900) 000-00-00'),200);
  assert.match(String(sent[1].text),/\+79000000000/);
  assert.equal(await post('@other_user'),429);
  online=false;
  assert.equal((await app.inject({method:'POST',headers:{'x-real-ip':'192.0.2.1'},url:'/api/fulfillment-request',payload:{contact:'@other_user',consent:true,website:''}})).statusCode,503);
 }finally{await app.close();}
});

test('Optional parameters reach Telegram, including zero sales',async()=>{
 const app=Fastify();let message='';
 registerLeads(app,{query:async()=>({rows:[{telegram_id:'123'}]})} as unknown as Database,async(method,body)=>{
  if(method==='getChat')return {id:123,type:'private',username:'eleg1do'};
  message=String(body.text);return {message_id:123};
 });
 const post=(details:object,contact='@demo_test')=>app.inject({method:'POST',url:'/api/fulfillment-request',payload:{contact,website:'',consent:true,details}});
 try{
  assert.equal((await post({batch:'a'.repeat(41)})).statusCode,400);
  assert.equal((await post({category:'Тест\nТелефон: 123'})).statusCode,400);
  assert.equal((await post({models:['FBS'],platforms:['Wildberries','Ozon'],batch:'500',perBox:'70',daily:'0',category:'Косметика',dimensions:'12×6×6',packing:'Не знаю',marking:'Да'})).statusCode,200);
  for(const v of ['FBS','Wildberries, Ozon','500','70','Продаж в день: 0','Косметика','12×6×6','Не знаю','Да','@demo_test'])assert.ok(message.includes(v));
  const answers={batch:'около 500 шт.',daily:'пока нет',perBox:'50–70',dimensions:'не знаю',category:'бытовая химия (50%)'};
  assert.equal((await post(answers,'@other_demo')).statusCode,200);
  for(const value of Object.values(answers))assert.ok(message.includes(value));
 }finally{await app.close();}
});
