import {it} from 'node:test';
import assert from 'node:assert/strict';
import {createTransport} from '../src/transport.js';
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v)};};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
it('browser coalesces concurrent GETs and refuses a late cross-session response',async()=>{
 let finish,count=0;const transport=createTransport({root:'/api',storage:storage(),fetchImpl:()=>{count++;return new Promise(r=>finish=r);}});
 const a=transport.request('/items'),b=transport.request('/items');await new Promise(r=>setTimeout(r,0));assert.equal(count,1);transport.session('different-account');finish(reply([]));await assert.rejects(a,/Session changed/);await assert.rejects(b,/Session changed/);
});
it('a pending read is never presented as successfully loaded records',async()=>{
 const t=createTransport({root:'/api',storage:storage(),fetchImpl:async()=>reply({operationId:'pending-read'},202)});await assert.rejects(t.request('/items'),e=>e.code==='READ_PENDING');
});
it('lost browser save response is looked up with the same key and never blindly resent',async()=>{
 let writes=0,lookups=0,ack=0;const t=createTransport({root:'/api',storage:storage(),randomId:()=> 'operation-test-0001',fetchImpl:async(url,options)=>{
  if(url.endsWith('/ack')){ack++;return reply({acknowledged:true});}
  if(url.includes('/operations/')){lookups++;return reply({result:{status:201,body:{id:'committed-only-once'}}});}
  writes++;throw new TypeError('Synthetic connection dropped after commit');
 }});
 const options={method:'POST',body:JSON.stringify({itemName:'same input'})};await assert.rejects(t.request('/requests',options),e=>e.code==='OUTCOME_PENDING');assert.equal(writes,1);
 await assert.rejects(t.request('/requests',{...options,body:'{"itemName":"changed"}'}),e=>e.code==='OUTCOME_PENDING');
 assert.deepEqual(await t.request('/requests',options),{id:'committed-only-once'});assert.equal(writes,1);assert.equal(lookups,1);assert.equal(ack,1);assert.equal(t.pending().length,0);
});
it('only an explicit user retry reuses the same stable key after a not-found lookup',async()=>{
 const keys=[];let first=true;const t=createTransport({root:'/api',storage:storage(),randomId:()=> 'operation-test-0002',fetchImpl:async(url,options)=>{
  if(url.endsWith('/ack'))return reply({acknowledged:true});if(url.includes('/operations/'))return reply({code:'JOB_NOT_FOUND'},404);
  keys.push(options.headers['Idempotency-Key']);if(first){first=false;throw new TypeError('Offline before submit');}return reply({id:'once'},201);
 }});const options={method:'POST',body:'{}'};await assert.rejects(t.request('/requests',options));assert.equal(keys.length,1);await t.request('/requests',options);assert.deepEqual(keys,['operation-test-0002','operation-test-0002']);
});
