import {describe,it,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {nativeCompany} from './fixtures/native.mjs';
import {syntheticStack,client} from './fixtures/stack.mjs';
import {scope} from '../worker/context.mjs';
import {readDb,writeDb} from '../worker/store.mjs';
import {Queue} from '../bridge/queue.mjs';
import {fault,delay,hash} from '../shared/protocol.mjs';
import {bridgeApp} from '../bridge/server.mjs';
import {listen} from './fixtures/stack.mjs';

describe('native PostgreSQL fault/replay/security contract',()=>{
  let company,stack,api;
  before(async()=>{company=await nativeCompany({items:20,requests:10});stack=await syntheticStack({company});api=client(stack.gateway.url);await api('/auth/login','POST',{username:'test-admin',password:'synthetic-admin-password-5'});});
  after(async()=>{await stack?.close();await company?.close();});
  it('lost result acknowledgement retries delivery only, never the business write',async()=>{
    const old=stack.worker.call.bind(stack.worker);let losses=0;
    stack.worker.call=async(path,body)=>{const value=await old(path,body);if(path.endsWith('/result')&&losses++===0)throw fault('SYNTHETIC_ACK_LOST',503,'network');return value;};
    try{
      const result=await api('/requests','POST',{itemName:'Ack-lost synthetic',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool',detailValues:{}});
      assert.equal(result.status,201,JSON.stringify(result.body));await delay(800);
      const count=(await company.pool.query("SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE record->>'itemName'='Ack-lost synthetic'")).rows[0].n;
      assert.equal(count,1);assert.ok(losses>=2);
    }finally{stack.worker.call=old;}
  });
  it('simultaneous different inputs cannot share the same in-flight operation result',async()=>{
    const operationId=randomUUID(),base={site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'};
    const responses=await Promise.all([api('/requests','POST',{...base,itemName:'Concurrent input A'},operationId),api('/requests','POST',{...base,itemName:'Concurrent input B'},operationId)]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);
    assert.equal((await company.pool.query('SELECT count(*)::int AS n FROM power_tool_pipeline.operation_receipts WHERE operation_id=$1',[operationId])).rows[0].n,1);
  });
  it('a committed outcome is recovered by receipt-only replay without a second write',async()=>{
    const id=randomUUID(),input={app:'power-tool',operationId:id,principal:'visitor:restart-proof',method:'POST',path:'/api/requests',body:{itemName:'Restart-receipt synthetic',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'},metadata:{ip:'127.0.0.1'},correlationId:randomUUID()};
    const first=await stack.executor.execute(input);assert.equal(first.status,201);
    const replay=await stack.executor.execute(input,{reconcileOnly:true});assert.equal(replay.status,201);assert.equal(replay.replayed,true);assert.deepEqual(replay.body,first.body);
    const count=(await company.pool.query('SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE id=$1',[first.body.id])).rows[0].n;assert.equal(count,1);
    assert.equal((await stack.executor.execute({...input,body:{...input.body,itemName:'Changed input'}})).status,409);
  });
  it('an uncertain operation with no committed receipt is reconciled without re-executing it',async()=>{
    const input={app:'power-tool',operationId:randomUUID(),principal:'visitor:none',method:'POST',path:'/api/requests',body:{itemName:'Must not execute',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'}};
    const result=await stack.executor.execute(input,{reconcileOnly:true});assert.equal(result.status,409);assert.equal(result.body.code,'NOT_COMMITTED');
    assert.equal((await company.pool.query("SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE record->>'itemName'='Must not execute'")).rows[0].n,0);
  });
  it('a concurrent external edit is not overwritten, including fields omitted from list projections',async()=>{
    const connection=await company.pool.connect();await connection.query('BEGIN');
    const context={client:connection,input:{method:'PATCH',path:'/api/items/items-000001',body:{},query:{}},dbMs:0};
    try{
      await scope.run(context,async()=>{
        const db=await readDb();
        await company.pool.query("UPDATE power_tool.power_tool_items SET record=jsonb_set(record,'{itemName}','\"External winner\"'::jsonb) WHERE id='items-000001'");
        db.items[0].site='Savoury';await assert.rejects(writeDb(db),error=>error.code==='EDIT_CONFLICT');
      });
      await connection.query('ROLLBACK');
      const row=(await company.pool.query("SELECT record FROM power_tool.power_tool_items WHERE id='items-000001'")).rows[0].record;assert.equal(row.itemName,'External winner');assert.ok(row.toolImages.length);
    }finally{await connection.query('ROLLBACK').catch(()=>{});connection.release();}
  });
  it('scoped keys and app ownership prevent cross-app leasing or submission',async()=>{
    const base=stack.bridge.url;
    const wrong=await fetch(base+'/v1/worker/next',{method:'POST',headers:{Authorization:'Bearer '+stack.keys.app,'Content-Type':'application/json'},body:JSON.stringify({app:'power-tool',workerId:'power-tool-worker'})});assert.equal(wrong.status,401);
    const cross=await fetch(base+'/v1/worker/next',{method:'POST',headers:{Authorization:'Bearer '+stack.keys.worker,'Content-Type':'application/json'},body:JSON.stringify({app:'dockflow',workerId:'dockflow-worker'})});assert.equal(cross.status,403);
    const monitor=await fetch(base+'/v1/status',{headers:{Authorization:'Bearer '+stack.keys.worker}});assert.equal(monitor.status,401);
    const healthBefore=stack.queue.status().counts;for(let i=0;i<10;i++)await fetch(stack.gateway.url+'/power-tool/health/live');assert.deepEqual(stack.queue.status().counts,healthBefore);
  });
  it('malformed JSON has correlation, operation, duration and reason before job admission',async()=>{
    const r=await fetch(stack.bridge.url+'/v1/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:'{malformed'});assert.equal(r.status,400);const body=await r.json();assert.ok(body.correlationId);assert.ok(body.operation);assert.equal(body.code,'INVALID_JSON');assert.equal(typeof body.durationMs,'number');assert.equal(body.jobId,null);
  });
  it('database and worker health are distinct and no database outage returns a fake save',async()=>{
    await company.stopCluster();await stack.worker.heartbeat();
    const health=await api('/health');assert.equal(health.status,503);assert.equal(health.body.workerConnected,true);assert.equal(health.body.databaseConnected,false);
    const failed=await api('/requests','POST',{itemName:'Outage forbidden',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'});assert.equal(failed.status,503);assert.equal(failed.body.code,'DATABASE_UNAVAILABLE');
    await company.pg.start();await stack.worker.heartbeat();await delay(1600);assert.equal((await api('/health')).status,200);
    assert.equal((await company.pool.query("SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE record->>'itemName'='Outage forbidden'")).rows[0].n,0);
  });
});

it('lease fencing rejects an expired result after reassignment',async()=>{
  let time=Date.now();const file=process.env.PT_RESTART_TEST_FILE;
  const key=randomBytes(32).toString('hex');let queue=new Queue({file:':memory:',key,clock:()=>time,leaseMs:1000,deadlineMs:10000});
  try{
    const job={app:'power-tool',operationId:randomUUID(),principal:'visitor:restart',method:'GET',path:'/api/categories'};
    queue.submit(job);queue.heartbeat('power-tool-worker',{ready:true});const old=queue.lease('power-tool-worker');time+=1100;
    const next=queue.lease('power-tool-worker');assert.ok(next);assert.notEqual(next.leaseId,old.leaseId);
    assert.throws(()=>queue.complete(old.jobId,old.leaseId,'power-tool-worker',{status:200,body:[]}),e=>e.code==='STALE_LEASE');
  }finally{queue.close();}
});
