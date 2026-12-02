import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {companyFixture} from './company.mjs';
import {createExecutor} from '../../worker/executor.mjs';
import {Worker} from '../../worker/main.mjs';
import {Queue} from '../../bridge/queue.mjs';
import {bridgeApp} from '../../bridge/server.mjs';
import {gatewayApp} from '../../api/gateway.mjs';
import {delay} from '../../shared/protocol.mjs';

export async function listen(app){const server=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});return {server,url:'http://127.0.0.1:'+server.address().port};}
export async function syntheticStack({items=120,requests=60,timeoutMs=10000,pollMs=20,company=null}={}){
  const directory=await mkdtemp(path.join(tmpdir(),'power-tool5-synthetic-'));
  const keys=Object.fromEntries(['app','worker','monitor','session','data'].map(k=>[k,randomBytes(32).toString('hex')]));
  company||=await companyFixture({items,requests});
  const executor=await createExecutor({pool:company.pool,publicUrl:'http://127.0.0.1:5057/power-tool/'});
  const queue=new Queue({file:path.join(directory,'queue.sqlite'),key:keys.data,leaseMs:15000});
  const bridge=await listen(bridgeApp({queue,appKey:keys.app,workerKey:keys.worker,monitorKey:keys.monitor}));
  const gateway=await listen(gatewayApp({bridgeUrl:bridge.url,appKey:keys.app,sessionKey:keys.session,allowHttp:true,secureCookie:false,timeoutMs}));
  const worker=new Worker({url:gateway.url+'/power-tool/api/bridge/',key:keys.worker,executor,allowLocalHttp:true,pollMs,heartbeatMs:500});
  await worker.heartbeat();const running=worker.start();
  return {directory,keys,company,executor,queue,bridge,gateway,worker,running,
    close:async()=>{worker.stop();await running;await new Promise(r=>gateway.server.close(r));await new Promise(r=>bridge.server.close(r));queue.close();await executor.close();await rm(directory,{recursive:true,force:true});}};
}

export function client(base){
  let cookie='';
  return async function request(url,method='GET',body,operationId){
    const key=operationId||randomUUID();
    const response=await fetch(base+'/power-tool/api'+url,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(method!=='GET'?{'Idempotency-Key':key}:{} )},body:body===undefined?undefined:JSON.stringify(body)});
    const sets=response.headers.getSetCookie?.()||[response.headers.get('set-cookie')].filter(Boolean);if(sets.length)cookie=sets.at(-1).split(';')[0];
    const value=await response.json().catch(()=>null);
    if(method!=='GET'&&response.status<300&&response.status!==202)await fetch(base+'/power-tool/api/operations/'+key+'/ack',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:'{}'}).catch(()=>{});
    return {status:response.status,body:value,response};
  };
}
