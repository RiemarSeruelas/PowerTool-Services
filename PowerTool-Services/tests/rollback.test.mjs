import {it} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {randomBytes,randomUUID} from 'node:crypto';
import {Queue} from '../bridge/queue.mjs';
import {bridgeApp} from '../bridge/server.mjs';
import {legacyProxy} from '../api/legacy-proxy.mjs';
import {listen} from './fixtures/stack.mjs';
it('Power Tool-only legacy switch requires paused/reconciled queue and blocks stale-client writes',async()=>{
 const keys=Object.fromEntries(['app','worker','monitor','data'].map(k=>[k,randomBytes(32).toString('hex')]));const queue=new Queue({file:':memory:',key:keys.data});let bridge,legacy,proxy;
 try{
  bridge=await listen(bridgeApp({queue,appKey:keys.app,workerKey:keys.worker,monitorKey:keys.monitor}));const old=express();let legacyWrites=0;
  old.get('/api/health',(_req,res)=>res.json({mode:'legacy',ok:true}));old.post('/api/requests',(_req,res)=>{legacyWrites++;res.json({id:'legacy-record'});});legacy=await listen(old);
  const config={origin:legacy.url,bridgeUrl:bridge.url,monitorKey:keys.monitor,approved:true};
  await assert.rejects(legacyProxy({...config,approved:false}),e=>e.code==='LEGACY_SWITCH_REQUIRES_REVIEWED_RECONCILIATION');await assert.rejects(legacyProxy(config),e=>e.code==='ROLLBACK_QUEUE_NOT_RECONCILED');
  const input={app:'power-tool',operationId:randomUUID(),principal:'visitor:rollback',method:'POST',path:'/api/requests',body:{}};queue.submit(input);queue.admission(false);
  await assert.rejects(legacyProxy(config),e=>e.code==='ROLLBACK_QUEUE_NOT_RECONCILED');queue.heartbeat('power-tool-worker',{ready:true});const job=queue.lease('power-tool-worker');queue.complete(job.jobId,job.leaseId,'power-tool-worker',{status:201,body:{id:'new-mode-record'}});
  await assert.rejects(legacyProxy(config),e=>e.code==='ROLLBACK_QUEUE_NOT_RECONCILED');queue.acknowledge(input.operationId,input.principal);proxy=await listen(await legacyProxy(config));
  const health=await fetch(proxy.url+'/power-tool/api/health');assert.equal(health.status,200);assert.equal((await health.json()).mode,'legacy');
  const stale=await fetch(proxy.url+'/power-tool/api/requests',{method:'POST',headers:{'Idempotency-Key':input.operationId,'Content-Type':'application/json'},body:'{}'});assert.equal(stale.status,409);assert.equal(legacyWrites,0);
  assert.equal((await fetch(proxy.url+'/power-tool/api/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,200);assert.equal(legacyWrites,1);
 }finally{for(const x of [proxy,legacy,bridge])if(x)await new Promise(r=>x.server.close(r));queue.close();}
});
