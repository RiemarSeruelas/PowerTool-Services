import express from 'express';
import {fault,secret} from '../shared/protocol.mjs';

export async function legacyProxy({origin,bridgeUrl,monitorKey,approved=false}){
  if(!approved)throw fault('LEGACY_SWITCH_REQUIRES_REVIEWED_RECONCILIATION',500,'rollback');
  const target=new URL(origin);
  if(!['127.0.0.1','localhost','power-tool-legacy'].includes(target.hostname)||target.protocol!=='http:'||target.username||target.password||target.pathname!=='/'||target.search||target.hash)throw fault('LEGACY_TARGET_REJECTED',500,'rollback');
  secret(monitorKey,'monitor_key');
  const response=await fetch(new URL('/v1/status',bridgeUrl),{headers:{Authorization:'Bearer '+monitorKey},signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw fault('ROLLBACK_STATUS_UNVERIFIED',500,'rollback');
  const state=await response.json();
  if(state.writeAdmissionOpen!==false||(state.counts.pending||0)+(state.counts.leased||0)+(state.counts.review_required||0)>0||state.unacknowledgedWrites>0)throw fault('ROLLBACK_QUEUE_NOT_RECONCILED',500,'rollback');
  const app=express();app.disable('x-powered-by');
  app.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-PT-Mode':'legacy'});if(req.get('Idempotency-Key'))return res.status(409).json({code:'LEGACY_RELOAD_REQUIRED',error:'Power Tool routing changed. Reload before any new submission.'});next();});
  app.use(express.raw({type:()=>true,limit:'20mb'}));
  app.use(async(req,res,next)=>{
    try{
      const path=req.originalUrl.startsWith('/power-tool/')?req.originalUrl.slice('/power-tool'.length):req.originalUrl;
      const url=new URL(path,target);if(url.origin!==target.origin)throw fault('LEGACY_PATH_REJECTED',400,'rollback');
      const r=await fetch(url,{method:req.method,headers:{'Content-Type':req.get('Content-Type')||'application/json',...(req.get('Authorization')?{Authorization:req.get('Authorization')}:{}),...(req.get('Cookie')?{Cookie:req.get('Cookie')}:{})},body:['GET','HEAD'].includes(req.method)?undefined:req.body,signal:AbortSignal.timeout(20000),redirect:'manual'});
      res.status(r.status);for(const key of ['content-type','location'])if(r.headers.has(key))res.set(key,r.headers.get(key));for(const value of r.headers.getSetCookie())res.append('Set-Cookie',value);res.send(Buffer.from(await r.arrayBuffer()));
    }catch(error){next(fault('LEGACY_BACKEND_UNAVAILABLE',503,'rollback'));}
  });
  app.use((error,_req,res,_next)=>res.status(error.status||503).json({error:error.code,code:error.code}));return app;
}
