import 'dotenv/config';
import {pathToFileURL} from 'node:url';
import {createExecutor} from './executor.mjs';
import {APP,secret,fault,delay,backoff,publicError,integer} from '../shared/protocol.mjs';
import {packResult} from '../shared/result-codec.mjs';

export class Worker {
  constructor({url,key,executor,id='power-tool-worker',allowLocalHttp=false,pollMs=500,heartbeatMs=5000}){
    this.url=new URL(url);this.key=secret(key,'worker_key');this.executor=executor;this.id=id;this.pollMs=pollMs;this.heartbeatMs=heartbeatMs;this.stopRequested=false;
    const local=['127.0.0.1','localhost','[::1]'].includes(this.url.hostname);
    if(this.url.username||this.url.password||this.url.search||this.url.hash||this.url.protocol!=='https:'&&!(allowLocalHttp&&local&&this.url.protocol==='http:'))throw fault('WORKER_HTTPS_REQUIRED',500,'configuration');
    if(process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw fault('TLS_VERIFICATION_REQUIRED',500,'configuration');
  }
  async call(path,body){
    const response=await fetch(new URL(path,this.url),{method:'POST',headers:{Authorization:'Bearer '+this.key,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)});
    const result=await response.json();if(!response.ok)throw fault(result.code||'BRIDGE_UNAVAILABLE',response.status,'bridge');return result;
  }
  async heartbeat(){
    const database=await this.executor.health();this.databaseReady=database.ready;
    await this.call('v1/worker/heartbeat',{app:APP,workerId:this.id,database});
  }
  async step(){
    if(!this.databaseReady)return false;
    const {job}=await this.call('v1/worker/next',{app:APP,workerId:this.id});if(!job)return false;
    const started=performance.now();
    const controller=new AbortController();this.active=controller;let lost=false;
    const renewal=setInterval(()=>{
      this.call('v1/worker/'+job.jobId+'/renew',{workerId:this.id,leaseId:job.leaseId}).catch(()=>{lost=true;controller.abort();});
    },4000);renewal.unref();
    try {
      const result=packResult(await this.executor.execute(job.input,{signal:controller.signal,reconcileOnly:Boolean(job.reconcileOnly)}));
      if(lost)throw fault('LEASE_LOST',503,'lease');
      // Retry only result delivery, with exactly the same immutable response and fencing token.
      for(let attempt=0;;attempt++){
        try{await this.call('v1/worker/'+job.jobId+'/result',{workerId:this.id,leaseId:job.leaseId,result});break;}
        catch(error){if(attempt>=2||error.status===409||error.status===401)throw error;await delay(backoff(attempt,250,2000));}
      }
      return true;
    }catch(error){
      this.lastFailure={code:error.code||'EXECUTION_FAILED',jobId:job.jobId,operation:job.input.path.replace(/\/[^/]+(?=\/|$)/g,'/:segment')};
      process.stderr.write(JSON.stringify(publicError(error,job.input.correlationId,job.jobId,job.input.method+' '+job.input.path.split('/').slice(0,3).join('/'),performance.now()-started))+'\n');
      return false;
    }finally{clearInterval(renewal);this.active=null;}
  }
  async start(){
    let failures=0,lastHeartbeat=0;
    while(!this.stopRequested){
      try{
        if(Date.now()-lastHeartbeat>=this.heartbeatMs){await this.heartbeat();lastHeartbeat=Date.now();}
        const handled=await this.step();failures=this.databaseReady?0:failures+1;
        if(!handled)await delay(this.databaseReady?this.pollMs:backoff(failures,1000,10000));
      }catch(error){
        failures++;this.lastFailure={code:error.code||'WORKER_NETWORK_UNAVAILABLE'};
        await delay(backoff(failures,500,10000));
      }
    }
  }
  stop(){this.stopRequested=true;this.active?.abort();}
}

export async function startWorker(env=process.env){
  const executor=await createExecutor({publicUrl:env.PUBLIC_APP_URL});
  const worker=new Worker({url:env.PT_WORKER_BRIDGE_URL,key:env.PT_WORKER_KEY,executor,id:env.PT_WORKER_ID||'power-tool-worker',allowLocalHttp:env.PT_ALLOW_LOCAL_HTTP==='true',pollMs:integer(env.PT_WORKER_POLL_MS,250,100,2000)});
  const stop=()=>worker.stop();process.on('SIGINT',stop);process.on('SIGTERM',stop);
  try{await worker.start();}finally{await executor.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startWorker().catch(error=>{console.error(JSON.stringify(publicError(error,null)));process.exitCode=1;});
