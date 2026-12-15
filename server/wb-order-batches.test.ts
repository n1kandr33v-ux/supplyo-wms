import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachOrderBatches} from './wb-order-batches.ts';
import {WbError} from './wb-model.ts';
test('251 orders: persist batches, reconcile a lost response and resume only the missing orders',async()=>{
 const orders=Array.from({length:251},(_,id)=>({id:id+1})),remote=new Set<number>(),saved=new Set<number>(),sizes:number[]=[];
 let fail=true;
 const send=async(ids:number[])=>{sizes.push(ids.length);assert.ok(ids.length<=100);if(fail&&sizes.length===2)throw new WbError(429,60);ids.forEach(id=>remote.add(id));if(sizes.length===3)throw Error('response lost');};
 const save=async(rows:typeof orders)=>{rows.forEach(o=>saved.add(o.id));};
 await assert.rejects(attachOrderBatches(orders,send,async()=>[...remote],save),/100 из 251/);
 assert.equal(saved.size,100);fail=false;
 await attachOrderBatches(orders,send,async()=>[...remote],save,true);
 assert.deepEqual(sizes,[100,100,100,51]);assert.equal(remote.size,251);assert.equal(saved.size,251);
 await attachOrderBatches(orders,send,async()=>[...remote],save,true);assert.equal(sizes.length,4);
});
test('429 respects retry delay and never retries a partially accepted batch blindly',async()=>{
 const orders=[{id:1},{id:2}],waits:number[]=[],saved:number[]=[];let calls=0;
 await attachOrderBatches(orders,async()=>{if(++calls===1)throw new WbError(429,2);},async()=>[],async rows=>{saved.push(...rows.map(o=>o.id));},false,async ms=>{waits.push(ms);});
 assert.deepEqual(waits,[2000]);assert.equal(calls,2);assert.deepEqual(saved,[1,2]);
});

test("WB retries the same stock read after its cooldown and does not replay a rejected write",async()=>{
 const realFetch=globalThis.fetch;
 const {marketplace}=await import('./wb.ts');
 const calls:{method:string;body:unknown;at:number}[]=[];
 globalThis.fetch=async (_input,init)=>{
  calls.push({method:String(init?.method),body:init?.body,at:Date.now()});
  return calls.length===2
   ? new Response('{"stocks":[]}',{headers:{"X-Ratelimit-Remaining":"1"}})
   : new Response('',{status:429,headers:{"X-Ratelimit-Retry":"1"}});
 };
 try{
  const path='/api/v3/stocks/1937111';
  await marketplace('read-retry-test',path,'POST',{chrtIds:[1,2]});
  assert.equal(calls.length,2);
  assert.deepEqual(calls.map(c=>[c.method,c.body]),[["POST",'{"chrtIds":[1,2]}'],["POST",'{"chrtIds":[1,2]}']]);
  assert.ok(calls[1].at-calls[0].at>=950);
  await assert.rejects(marketplace('write-no-retry-test',path,'PUT',{stocks:[{chrtId:1,amount:1}]}),/429/);
  assert.equal(calls.length,3);
 }finally{globalThis.fetch=realFetch;}
});
