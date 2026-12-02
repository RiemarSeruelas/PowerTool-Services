import express from 'express';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {APP,VERSION,fault,secret,hash,sign,verify,same,delay,backoff,route,publicError} from '../shared/protocol.mjs';
import {unpackResult} from '../shared/result-codec.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

class Admission {
  constructor(max=6,waiting=24){this.max=max;this.waiting=waiting;this.active=0;this.queue=[];}
  async enter(){
    if(this.active<this.max){this.active++;return;}
    if(this.queue.length>=this.waiting)throw fault('API_BACKPRESSURE',429,'admission');
    await new Promise((resolve,reject)=>{
      const entry={resolve:()=>{clearTimeout(entry.timer);resolve();}};
      entry.timer=setTimeout(()=>{this.queue=this.queue.filter(x=>x!==entry);reject(fault('API_BACKPRESSURE',429,'admission'));},3000);
      this.queue.push(entry);
    });
  }
  leave(){const next=this.queue.shift();if(next)next.resolve();else this.active--;}
}

export function gatewayApp({bridgeUrl,appKey,sessionKey,allowHttp=false,publicUrl='http://127.0.0.1:5057/power-tool/',secureCookie=true,timeoutMs=20000,legacyUrl=null,agileKey=null}) {
  secret(appKey,'app_key');secret(sessionKey,'session_key');
  if(appKey===sessionKey)throw fault('KEY_SCOPES_MUST_DIFFER',500);
  const target=new URL(bridgeUrl);
  if(!['https:','http:'].includes(target.protocol)||target.username||target.password||target.search||target.hash)throw fault('INVALID_BRIDGE_URL',500,'configuration');
  if(target.protocol==='http:'&&!allowHttp)throw fault('HTTPS_REQUIRED',500,'configuration');
  if(legacyUrl&&(!new URL(legacyUrl).hostname.match(/^(127\.0\.0\.1|localhost)$/)))throw fault('LEGACY_TARGET_MUST_BE_LOCAL',500);
  const app=express();const gates=new Admission(),flights=new Map(),cache=new Map();let statusCache;
  const reservedBytes={browser:0,worker:0};
  app.disable('x-powered-by');app.set('trust proxy',1);
  app.use((req,res,next)=>{req.started=Date.now();req.id=randomUUID();res.set({'X-Request-ID':req.id,'Cache-Control':'no-store'});if(req.url.startsWith('/power-tool/'))req.url=req.url.slice('/power-tool'.length);res.once('finish',()=>{if(req.ptOperation||res.statusCode>=400)process.stdout.write(JSON.stringify({event:'power_tool.api.completed',correlationId:req.id,operation:req.ptOperation||'[gateway-control-or-probe]',jobId:req.ptJobId||null,status:res.statusCode,durationMs:Date.now()-req.started,responseBytes:Number(res.get('Content-Length')||0)})+'\n');});next();});
  app.use((req,res,next)=>{
    if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
    const bytes=req.get('Content-Length')===undefined?20*1024**2:Number(req.get('Content-Length'));
    if(!Number.isFinite(bytes)||bytes<0||bytes>23*1024**2)return next(fault('PAYLOAD_LIMIT',413,'admission'));
    // Reserve result-delivery capacity separately: an accepted photo upload must not block
    // the worker response needed to finish that very upload.
    const channel=req.path.startsWith('/api/bridge/v1/worker/')?'worker':'browser';
    const budget=(channel==='worker'?24:32)*1024**2;
    if(reservedBytes[channel]+bytes>budget)return next(fault('API_BYTE_BACKPRESSURE',429,'admission'));
    reservedBytes[channel]+=bytes;let released=false;const release=()=>{if(!released){released=true;reservedBytes[channel]-=bytes;}};
    res.once('finish',release);res.once('close',release);next();
  });
  app.use(express.json({limit:'23mb'}));
  app.use((req,res,next)=>{
    const origin=req.get('Origin');
    if(origin&&origin!==new URL(publicUrl).origin)return next(fault('ORIGIN_REJECTED',403,'authentication'));
    next();
  });
  function cookie(req,res){
    const tokens=Object.fromEntries(String(req.get('Cookie')||'').split(';').map(x=>x.trim().split('=')));
    let session=verify(tokens.pt5_session,sessionKey);
    if(!session){session={id:randomUUID(),actor:null,exp:Date.now()+8*3600000};setCookie(res,session);}
    return session;
  }
  function setCookie(res,session){res.append('Set-Cookie','pt5_session='+sign(session,sessionKey)+'; Path=/power-tool/; HttpOnly; SameSite=Lax'+(secureCookie?'; Secure':'')+'; Max-Age=28800');}
  async function bridge(path,{method='GET',data,key=appKey,principal=null}={}){
    let response;
    try {response=await fetch(new URL(path,target),{method,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...(principal?{'X-PT-Principal':principal}:{})},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(5000),redirect:'error'});}
    catch{throw fault('BRIDGE_UNAVAILABLE',503,'bridge');}
    const value=await response.json().catch(()=>null);
    if(!response.ok)throw fault(value?.code||'BRIDGE_UNAVAILABLE',response.status,'bridge');return value;
  }
  async function dependency(){
    if(statusCache&&Date.now()-statusCache.at<1500)return statusCache.value;
    const value=await bridge('/v1/dependency');statusCache={at:Date.now(),value};return value;
  }
  app.get(['/health/live','/api/health/live'],(_req,res)=>res.json({app:APP,version:VERSION,live:true}));
  app.get(['/health/ready','/api/health/ready','/api/health'],async(req,res,next)=>{
    try {const d=await dependency();res.status(d.ready?200:503).json({ok:d.ready,app:APP,version:VERSION,live:true,ready:d.ready,writeAdmissionOpen:d.writeAdmissionOpen,stage:d.stage,reasonCode:d.reasonCode,workerConnected:d.worker.online,databaseConnected:d.worker.dbReady,
      companyApi:{mode:'dedicated',transport:'power-tool-worker-v1'},database:{ok:d.ready,provider:d.ready?'postgresql':'unavailable',postgresOnly:true,fallback:false,schema:'power_tool',dependency:'dedicated-workstation-worker',reasonCode:d.reasonCode},
      agileWifi:{configured:true,connected:d.worker.online,applicationDatabaseReady:d.ready,databaseReachable:d.worker.dbReady,status:d.ready?'connected':'disconnected'}});}catch(error){next(error);}
  });
  app.get('/api/network/agile-wifi',async(_req,res,next)=>{
    try {const d=await dependency();res.json({configured:true,endpointMode:'dedicated-outbound-worker',connected:d.worker.online,applicationDatabaseReady:d.ready,status:d.ready?'connected':'disconnected',databaseReachable:d.worker.dbReady});}catch(error){next(error);}
  });
  app.post('/api/auth/logout',(req,res)=>{setCookie(res,{id:randomUUID(),actor:null,exp:Date.now()+8*3600000});cache.clear();res.json({ok:true});});
  app.get('/api/auth/session',(req,res)=>res.json({account:cookie(req,res).actor||null}));
  app.all(/^\/api\/bridge\/v1\/worker\/(heartbeat|next|[^/]+\/(renew|result))$/,async(req,res,next)=>{
    if(req.method!=='POST')return next(fault('METHOD_NOT_ALLOWED',405));
    try {
      const response=await fetch(new URL(req.path.replace('/api/bridge',''),target),{method:'POST',headers:{Authorization:req.get('Authorization')||'','Content-Type':'application/json','X-Request-ID':req.id},body:JSON.stringify(req.body),signal:AbortSignal.timeout(8000),redirect:'error'});
      res.status(response.status).type('json').send(await response.text());
    }catch{next(fault('BRIDGE_UNAVAILABLE',503,'bridge'));}
  });
  app.get('/api/bridge/status',async(req,res,next)=>{
    try {const r=await fetch(new URL('/v1/status',target),{headers:{Authorization:req.get('Authorization')||''},signal:AbortSignal.timeout(5000)});res.status(r.status).type('json').send(await r.text());}catch{next(fault('BRIDGE_UNAVAILABLE',503));}
  });
  app.get('/api/operations/:id',async(req,res,next)=>{
    try {const session=cookie(req,res),principal=session.loginReceipt?.operationId===req.params.id?session.loginReceipt.principal:session.actor?'staff:'+session.actor.username:'visitor:'+session.id;
      const result=await bridge('/v1/operations/'+encodeURIComponent(req.params.id),{principal});
      if(result.result)result.result=unpackResult(result.result);
      res.json(result);
    }catch(error){next(error);}
  });
  app.post('/api/operations/:id/ack',async(req,res,next)=>{
    try {const session=cookie(req,res),principal=session.loginReceipt?.operationId===req.params.id?session.loginReceipt.principal:session.actor?'staff:'+session.actor.username:'visitor:'+session.id;res.json(await bridge('/v1/operations/'+encodeURIComponent(req.params.id)+'/ack',{method:'POST',principal,data:{}}));}catch(error){next(error);}
  });
  async function execute(input){
    let current=await bridge('/v1/jobs',{method:'POST',data:input});const until=Date.now()+timeoutMs;
    while(!current.result&&Date.now()<until&&!['review_required','failed'].includes(current.state)){
      await delay(100);current=await bridge('/v1/operations/'+encodeURIComponent(input.operationId),{principal:input.principal});
    }
    return current;
  }
  app.use('/api',async(req,res,next)=>{
    try {
      const pathname='/api'+req.path;
      const operation=route(req.method,pathname);req.ptOperation=operation.name;const session=cookie(req,res),actor=session.actor;
      if(operation.roles.length&&!operation.roles.includes(actor?.role))throw fault('LOGIN_REQUIRED',401,'authentication');
      if(operation.name==='network.heartbeat'&&!same(String(req.get('Authorization')||'').replace(/^Bearer /,''),agileKey))throw fault('WEBHOOK_AUTH_REJECTED',401,'authentication');
      let principal=actor?'staff:'+actor.username:'visitor:'+session.id;
      const query=Object.fromEntries(Object.entries(req.query).map(([key,value])=>[key,String(value)]));
      const body=structuredClone(req.body||{});
      if(actor){
        if(pathname.startsWith('/api/staff/')){query.adminUsername=actor.username;body.adminUsername=actor.username;}
        if(operation.roles.length){body.role=actor.role;for(const key of ['approvedBy','rejectedBy','reviewedBy','renewedBy'])if(key in body)body[key]=actor.displayName||actor.username;}
      }
      if(pathname.startsWith('/api/usage/')){body.accountUsername=actor?.username||'';body.accountRole=actor?.role||'';}
      let operationId=req.get('Idempotency-Key');
      if(operation.kind==='write'&&(!operationId||!/^[a-zA-Z0-9:._-]{8,128}$/.test(operationId)))throw fault('IDEMPOTENCY_KEY_REQUIRED',400,'validation');
      operationId||=randomUUID();
      if(operation.name==='login')principal=session.loginReceipt?.operationId===operationId?session.loginReceipt.principal:'visitor:'+session.id;
      const input={app:APP,operationId,principal,actor:operation.name==='login'?null:actor||null,method:req.method,path:pathname,query,body,correlationId:req.id,
        metadata:{publicUrl,ip:req.ip?.slice(0,80)||'unknown',userAgent:(req.get('User-Agent')||'').slice(0,300)}};
      const identity=hash({principal,actor:input.actor,method:input.method,path:pathname,query,body});
      const ref=operation.name==='categories',state=ref?await dependency():null;
      const old=cache.get(identity);
      if(ref&&old&&Date.now()<old.until&&old.epoch===state.epoch){
        res.set('ETag',old.etag);if(req.get('If-None-Match')===old.etag)return res.status(304).end();return res.json(old.body);
      }
      const flightKey=operation.kind==='read'?identity:principal+':'+operationId+':'+identity;
      let pending=flights.get(flightKey);
      if(!pending){
        pending=(async()=>{await gates.enter();try{return await execute(input);}finally{gates.leave();}})();
        flights.set(flightKey,pending);pending.finally(()=>flights.delete(flightKey)).catch(()=>{});
      }
      const finished=await pending;
      req.ptJobId=finished.jobId;
      if(!finished.result){
        res.set('Retry-After','2');return res.status(202).json({status:'pending',code:finished.errorCode||'OUTCOME_PENDING',operationId,jobId:finished.jobId,correlationId:req.id,stage:'reconciliation',durationMs:Date.now()-req.started});
      }
      const {status,body:responseBody,headers={}}=unpackResult(finished.result);
      for(const key of ['x-pt-total','x-pt-next','etag'])if(headers[key])res.set(key,headers[key]);
      if(operation.name==='login'&&status===200&&responseBody?.username){session.actor={username:responseBody.username,displayName:responseBody.displayName,role:responseBody.role};session.loginReceipt={operationId,principal};setCookie(res,session);cache.clear();}
      if(ref&&status===200){const etag='"'+hash({principal,body:responseBody})+'"';res.set('ETag',etag);cache.set(identity,{body:responseBody,etag,epoch:state.epoch,until:Date.now()+10000});if(cache.size>100)cache.delete(cache.keys().next().value);}
      if(status>=400){res.set('Retry-After',status===429||status===503?'2':'0');return res.status(status).json({...responseBody,operationId,jobId:finished.jobId,correlationId:req.id,stage:status>=500?'database':'business',durationMs:Date.now()-req.started});}
      if(operation.kind==='write'){cache.clear();statusCache=null;}
      res.status(status).json(responseBody);
      // Only the browser acknowledges a parsed response; writing to a socket is not delivery proof.
    }catch(error){next(error);}
  });
  app.use(express.static(path.join(root,'dist'),{index:false}));
  app.get(/.*/,(_req,res)=>res.sendFile(path.join(root,'dist/index.html')));
  app.use((error,req,res,_next)=>{if(error.type==='entity.too.large')error=fault('PAYLOAD_LIMIT',413,'validation');else if(error.type==='entity.parse.failed')error=fault('INVALID_JSON',400,'validation');if(error.status===429||error.status===503)res.set('Retry-After','2');res.status(error.status||500).json(publicError(error,req.id,req.ptJobId||null,req.ptOperation||'[gateway-admission]',Date.now()-req.started));});
  return app;
}

export async function startGateway(env=process.env){
  if((env.PT_TRANSPORT||'dedicated')==='legacy'){
    const {legacyProxy}=await import('./legacy-proxy.mjs');
    const app=await legacyProxy({origin:env.PT_LEGACY_ORIGIN,bridgeUrl:env.PT_BRIDGE_INTERNAL_URL,monitorKey:env.PT_MONITOR_KEY,approved:env.PT_LEGACY_SWITCH_APPROVED==='true'});
    const server=app.listen(Number(env.PORT||5057),env.POWER_TOOL_BIND_HOST||'127.0.0.1');
    const stop=()=>server.close(()=>process.exit(0));process.on('SIGINT',stop);process.on('SIGTERM',stop);return {app,server};
  }
  const app=gatewayApp({bridgeUrl:env.PT_BRIDGE_INTERNAL_URL||'http://power-tool-bridge:5065',appKey:env.PT_APP_KEY,sessionKey:env.PT_SESSION_KEY,
    allowHttp:env.PT_INTERNAL_HTTP==='true',publicUrl:env.PUBLIC_APP_URL||'http://127.0.0.1:5057/power-tool/',secureCookie:env.PT_COOKIE_SECURE!=='false',agileKey:env.PT_AGILE_WEBHOOK_KEY||null});
  const server=app.listen(Number(env.PORT||5057),env.POWER_TOOL_BIND_HOST||'127.0.0.1');
  const stop=()=>server.close(()=>process.exit(0));process.on('SIGINT',stop);process.on('SIGTERM',stop);return {app,server};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startGateway().catch(error=>{process.stderr.write(JSON.stringify(publicError(error,null))+'\n');process.exitCode=1;});
