import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Queue} from '../bridge/queue.mjs';
import {validateJob,backoff} from '../shared/protocol.mjs';

const key=randomBytes(32).toString('hex');
const input=(write=false)=>({app:'power-tool',operationId:randomUUID(),principal:'visitor:test',method:write?'POST':'GET',path:write?'/api/requests':'/api/categories',body:write?{password:'do-not-log-secret',itemName:'Synthetic'}:{},correlationId:randomUUID()});
test('queue caps active jobs, encrypts payloads, survives reopening and rejects cross-app leases',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pt5-queue-')),file=path.join(dir,'queue.sqlite');let queue=new Queue({file,key});
  try{
    const jobs=Array.from({length:8},()=>input(true));for(const job of jobs)queue.submit(job);
    assert.throws(()=>queue.submit(input()),error=>error.code==='QUEUE_SATURATED');
    assert.throws(()=>validateJob({...input(),app:'dockflow'}),error=>error.code==='APP_SCOPE_REJECTED');
    assert.throws(()=>validateJob({...input(),path:'/api/dockflow/sap/DRESSINGS/all'}),error=>error.code==='OPERATION_NOT_ALLOWED');
    queue.close();assert.ok(!(await readFile(file)).includes(Buffer.from('do-not-log-secret')));queue=new Queue({file,key});
    assert.equal(queue.status().counts.pending,8);queue.heartbeat('power-tool-worker',{ready:true});const lease=queue.lease('power-tool-worker');assert.ok(lease);assert.equal(lease.input.body.password,'do-not-log-secret');
    assert.equal(queue.lease('power-tool-worker'),null,'concurrency is one');
    assert.throws(()=>queue.complete(lease.jobId,randomUUID(),'power-tool-worker',{status:200,body:{}}),error=>error.code==='STALE_LEASE');
    const result={status:200,body:{id:'saved'}};assert.equal(queue.complete(lease.jobId,lease.leaseId,'power-tool-worker',result).acknowledged,true);assert.equal(queue.complete(lease.jobId,lease.leaseId,'power-tool-worker',result).duplicate,true);
  }finally{queue.close();await rm(dir,{recursive:true,force:true});}
});
test('write deadline produces receipt reconciliation rather than blind execution',()=>{
  let now=0;const queue=new Queue({file:':memory:',key,clock:()=>now,leaseMs:100,deadlineMs:200,workerStaleMs:10000});
  try{const job=input(true);queue.submit(job);queue.heartbeat('power-tool-worker',{ready:true});const first=queue.lease('power-tool-worker');now=201;queue.expire();const recovery=queue.lease('power-tool-worker');assert.equal(recovery.reconcileOnly,true);assert.equal(recovery.input.operationId,job.operationId);assert.notEqual(recovery.leaseId,first.leaseId);}finally{queue.close();}
});
test('jittered backoff stays bounded without busy-looping',()=>{
  for(let i=0;i<30;i++){const value=backoff(i,250,10000,()=>1);assert.ok(value>=187.5&&value<=10000);}
});

test('an expired write remains receipt-only after repeated reconciliation-worker lease loss',()=>{
 let now=0;const queue=new Queue({file:':memory:',key,clock:()=>now,leaseMs:100,deadlineMs:200,workerStaleMs:10000});
 try{
  const job=input(true);queue.submit(job);queue.heartbeat('power-tool-worker',{ready:true});queue.lease('power-tool-worker');now=201;queue.expire();
  for(let attempt=0;attempt<5;attempt++){
   const lookup=queue.lease('power-tool-worker');assert.ok(lookup);assert.equal(lookup.reconcileOnly,true,'No restart may change receipt reconciliation into a fresh write');now+=101;queue.expire();
  }
  assert.equal(queue.lease('power-tool-worker'),null,'Retry budget must terminate after six total claims');assert.equal(queue.status().counts.review_required,1);
 }finally{queue.close();}
});
