// One bounded native PG run, using synthetic localhost services only. No Docker required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from '../worker/main.mjs';
import {createExecutor} from '../worker/executor.mjs';
import {createMonitor,observedWorker,health} from '../docker-worker/monitor.mjs';
import {processes} from './fixtures/process-stack.mjs';
import {delay} from '../shared/protocol.mjs';

test('Observed existing worker completes native PG job and keeps health after DB/bridge recovery', {timeout:60000},async()=>{
  const h=await processes({items:10,requests:10});let worker,executor,running;
  try{
    await h.stop('worker');const monitor=createMonitor();
    executor=await createExecutor({pool:h.company.pool,publicUrl:h.base+'/power-tool/'});
    const original=executor.health.bind(executor);executor.health=async()=>{const result=await original();monitor.database(result);return result;};
    const W=observedWorker(Worker,monitor);worker=new W({url:h.base+'/power-tool/api/bridge/',key:h.keys.worker,executor,allowLocalHttp:true,pollMs:100,heartbeatMs:1000});
    running=worker.start();
    for(let i=0;i<100&&!health(monitor.snapshot()).ready;i++)await delay(50);
    assert.equal(health(monitor.snapshot()).ready,true);
    const r=await fetch(h.base+'/power-tool/api/categories');assert.equal(r.status,200);assert.ok(Array.isArray(await r.json()));
    // Renewal contacts count as progress; the local health reader makes no requests.
    const at=monitor.snapshot().lastContactAt;health(monitor.snapshot());assert.equal(monitor.snapshot().lastContactAt,at);
    await h.company.stopCluster();monitor.database(await original());assert.equal(health(monitor.snapshot()).ready,false);
    await h.company.restart();
    for(let i=0;i<120&&!health(monitor.snapshot()).ready;i++)await delay(100);
    assert.equal(health(monitor.snapshot()).ready,true);
    worker.stop();await running;running=null;
  }finally{worker?.stop();if(running)await running;if(executor)await executor.close();await h.close();}
});
