import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {nativeCompany} from './fixtures/native.mjs';
import {createExecutor} from '../worker/executor.mjs';
import {delay} from '../shared/protocol.mjs';
it('a handler resuming after the HTTP deadline cannot write outside its rolled-back transaction',async()=>{
 const company=await nativeCompany({items:0,requests:0}),raw=company.pool;let pause=true,executor;
 const pool={query:(...a)=>raw.query(...a),end:()=>raw.end(),get totalCount(){return raw.totalCount;},get idleCount(){return raw.idleCount;},get waitingCount(){return raw.waitingCount;},connect:async()=>{
  const client=await raw.connect();return {release:()=>client.release(),query:async(sql,values=[])=>{
   const result=await client.query(sql,values);
   // A real handler is paused after its SELECT completed, until after the12s HTTP deadline.
   if(pause&&sql.startsWith('SELECT id,md5')&&sql.includes('"power_tool"."power_tool_categories"')){pause=false;await delay(13500);}
   return result;
  }};
 }};
 try{
  executor=await createExecutor({pool});await executor.health();const operationId=randomUUID();
  await assert.rejects(executor.execute({app:'power-tool',operationId,principal:'visitor:deadline-proof',method:'POST',path:'/api/requests',body:{itemName:'Must never appear after timeout',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'}}),error=>error.status===503);
  await delay(2200);
  assert.equal(Number((await raw.query('SELECT count(*) AS n FROM power_tool.power_tool_requests')).rows[0].n),0);
  assert.equal(Number((await raw.query('SELECT count(*) AS n FROM power_tool_pipeline.operation_receipts WHERE operation_id=$1',[operationId])).rows[0].n),0);
 }finally{await executor?.close();await company.close();}
});
