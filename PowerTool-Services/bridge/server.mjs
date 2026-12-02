import express from 'express';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {Queue} from './queue.mjs';
import {APP,VERSION,secret,same,integer,publicError,fault,validateJob} from '../shared/protocol.mjs';

export function bridgeApp({queue,appKey,workerKey,monitorKey,workerId='power-tool-worker'}) {
  for(const [key,value] of Object.entries({appKey,workerKey,monitorKey}))secret(value,key);
  if(new Set([appKey,workerKey,monitorKey,queue.key]).size!==4)throw fault('KEY_SCOPES_MUST_DIFFER',500,'configuration');
  const app=express();let reserved=0;app.disable('x-powered-by');
  app.use((req,res,next)=>{req.started=Date.now();req.correlationId=/^[a-zA-Z0-9-]{8,80}$/.test(req.get('X-Request-ID')||'')?req.get('X-Request-ID'):randomUUID();res.set('X-Request-ID',req.correlationId);next();});
  app.use((req,res,next)=>{if(req.method==='GET')return next();const bytes=req.get('Content-Length')===undefined?23*1024**2:Number(req.get('Content-Length'));if(!Number.isFinite(bytes)||bytes<0||bytes>23*1024**2)return next(fault('PAYLOAD_LIMIT',413,'admission'));if(reserved+bytes>32*1024**2)return next(fault('BRIDGE_BYTE_BACKPRESSURE',429,'admission'));reserved+=bytes;let done=false;const release=()=>{if(!done){done=true;reserved-=bytes;}};res.once('finish',release);res.once('close',release);next();});
  app.use(express.json({limit:'23mb'}));
  const auth=key=>(req,res,next)=>same(String(req.get('Authorization')||'').replace(/^Bearer /,''),key)?next():next(fault('AUTH_SCOPE_REJECTED',401,'authentication'));
  app.get('/health/live',(_req,res)=>res.json({app:APP,version:VERSION,live:true}));
  app.get('/health/ready',(_req,res)=>{const s=queue.status();res.status(s.ready?200:503).json({app:APP,ready:s.ready,stage:s.stage,reasonCode:s.reasonCode});});
  app.get('/v1/status',auth(monitorKey),(_req,res)=>res.json(queue.status()));
  app.post('/v1/control/admission',auth(monitorKey),(req,res)=>{if(typeof req.body?.open!=='boolean')throw fault('INVALID_ADMISSION_CONTROL',400);res.json(queue.admission(req.body.open));});
  app.get('/v1/dependency',auth(appKey),(_req,res)=>{const s=queue.status();res.json({ready:s.ready,stage:s.stage,reasonCode:s.reasonCode,writeAdmissionOpen:s.writeAdmissionOpen,epoch:s.epoch,worker:s.worker});});
  app.post('/v1/jobs',auth(appKey),(req,res)=>{
    validateJob(req.body);
    const existing=(()=>{try{return queue.lookup(req.body?.operationId,req.body?.principal);}catch(error){if(error.status!==404)throw error;return null;}})();
    if(!existing){const state=queue.status();if(!state.ready)throw fault(state.reasonCode,503,state.stage);}
    const result=queue.submit(req.body);res.status(result.result?200:202).json(result);
  });
  app.get('/v1/operations/:id',auth(appKey),(req,res)=>res.json(queue.lookup(req.params.id,req.get('X-PT-Principal')||'')));
  app.post('/v1/operations/:id/ack',auth(appKey),(req,res)=>res.json(queue.acknowledge(req.params.id,req.get('X-PT-Principal')||'')));
  app.post('/v1/worker/heartbeat',auth(workerKey),(req,res)=>{
    if(req.body?.app!==APP||req.body.workerId!==workerId)throw fault('WORKER_SCOPE_REJECTED',403,'authorization');
    queue.heartbeat(workerId,req.body.database);res.json({acknowledged:true});
  });
  app.post('/v1/worker/next',auth(workerKey),(req,res)=>{
    if(req.body?.app!==APP||req.body.workerId!==workerId)throw fault('WORKER_SCOPE_REJECTED',403,'authorization');
    res.json({job:queue.lease(workerId)});
  });
  app.post('/v1/worker/:id/renew',auth(workerKey),(req,res)=>{
    if(req.body?.workerId!==workerId)throw fault('WORKER_SCOPE_REJECTED',403,'authorization');
    res.json(queue.renew(req.params.id,req.body.leaseId,workerId));
  });
  app.post('/v1/worker/:id/result',auth(workerKey),(req,res)=>{
    if(req.body?.workerId!==workerId)throw fault('WORKER_SCOPE_REJECTED',403,'authorization');
    res.json(queue.complete(req.params.id,req.body.leaseId,workerId,req.body.result));
  });
  app.use((error,req,res,_next)=>{if(error.type==='entity.too.large')error=fault('PAYLOAD_LIMIT',413,'validation');else if(error.type==='entity.parse.failed')error=fault('INVALID_JSON',400,'validation');res.set('Cache-Control','no-store');if(error.status===429||error.status===503)res.set('Retry-After','2');const detail=publicError(error,req.correlationId,/^[a-f0-9-]{36}$/.test(req.params?.id||'')?req.params.id:null,req.method+' '+String(req.route?.path||'[bridge-route]'),Date.now()-req.started);process.stderr.write(JSON.stringify({event:'power_tool.bridge.error',...detail})+'\n');res.status(error.status||500).json(detail);});
  return app;
}

export function startBridge(env=process.env) {
  const queue=new Queue({file:env.PT_QUEUE_FILE||'/var/lib/power-tool/queue.sqlite',key:env.PT_QUEUE_DATA_KEY,
    maxJobs:integer(env.PT_QUEUE_MAX_JOBS,8,1,8),maxBytes:integer(env.PT_QUEUE_MAX_BYTES,32*1024**2,1024**2,64*1024**2)});
  const app=bridgeApp({queue,appKey:env.PT_APP_KEY,workerKey:env.PT_WORKER_KEY,monitorKey:env.PT_MONITOR_KEY,workerId:env.PT_WORKER_ID||'power-tool-worker'});
  const server=app.listen(Number(env.PT_BRIDGE_PORT||5065),env.PT_BRIDGE_BIND||'127.0.0.1');
  const cleanup=setInterval(()=>queue.cleanup(),60000);cleanup.unref();
  const stop=()=>{clearInterval(cleanup);server.close(()=>{queue.close();process.exit(0);});};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);return {app,queue,server};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startBridge();
