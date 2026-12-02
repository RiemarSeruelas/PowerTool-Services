import { createHmac,createHash,randomBytes,randomUUID,timingSafeEqual } from 'node:crypto';
import { integrationContext,integrationLog } from './company-integration-logging.js';
import { companyBaseUrl } from './company-api-url.js';
const CALLER = 'power-tool';
const methods='describe|sync|page|byKeys|all|forShipment|forClearance|add|save';
const allowed=new RegExp('^api/(?:dockflow/(?:health|sap/(?:DRESSINGS|SAVOURY)/(?:'+methods+'))|power-tool/(?:health|read|write|log))$');
let cached, pending, connectionState;
let lastSuccessAt=null,lastSuccessfulReadAt=null,lastFailureAt=null,lastFailureCode=null;
function failure(message,code,upstreamStatus){return Object.assign(new Error(message),{code,status:upstreamStatus===401?503:upstreamStatus>=400&&upstreamStatus<=599?upstreamStatus:503,upstreamStatus});}
function configuration() {
  const mode=String(process.env.COMPANY_API_MODE || 'legacy').trim().toLowerCase();
  if(!['legacy','express'].includes(mode))throw failure('COMPANY_API_MODE must be legacy or express','COMPANY_API_CONFIG');
  const raw=String(process.env.COMPANY_API_BASE_URL||'').trim(),key=String(process.env.COMPANY_API_KEY||'').trim();
  if(!raw||!key||mode==='express'&&(Buffer.byteLength(key)<32||/\s/.test(key)||/^(replace|change|your[-_])/i.test(key)))throw failure('Set COMPANY_API_BASE_URL and a matching 32+ byte COMPANY_API_KEY','COMPANY_API_CONFIG');
  let base;try{base=companyBaseUrl(raw,mode,process.env.COMPANY_API_ALLOW_HTTP==='true');}catch{throw failure('Legacy needs the local queue URL; Express needs the direct HTTPS service root','COMPANY_API_CONFIG');}
  return {base,key,mode,identity:mode+':'+base.href+':'+createHash('sha256').update(key).digest('hex')};
}
function headers(config,requestId) {
  const result={Authorization:'Bearer '+config.key,'X-Request-ID':requestId,'X-Caller-Service':CALLER+'-backend'};
  const req=integrationContext()?.request;
  const account=req?.user;
  const name=account?.name||account?.username||req?.body?.approvedBy||req?.body?.submittedBy;
  const role=account?.role||req?.body?.role;
  if(typeof name==='string'&&typeof role==='string')result['X-Actor-Context']=Buffer.from(JSON.stringify({name:name.slice(0,120),role:role.slice(0,60)})).toString('base64url');
  return result;
}
async function request(config,path,data,requestId,timeout=15000) {
  const target=new URL(path,config.base);
  let response;
  try{response=await fetch(target,{method:data===undefined?'GET':'POST',headers:{...headers(config,requestId),...(data===undefined?{}:{'Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(timeout),redirect:'error'});}
  catch(error){const result=failure('Workstation API is unreachable from the Ubuntu backend','COMPANY_API_UNREACHABLE');result.cause=error;throw result;}
  let payload;try{payload=await response.json();}catch{throw failure('Workstation API returned invalid JSON','COMPANY_API_BAD_RESPONSE',response.status);}
  if(!response.ok){const error=failure(response.status===401?'Workstation authorization key was rejected':String(payload.error||'Workstation request failed').slice(0,300),response.status===401?'COMPANY_API_AUTH':String(payload.code||(config.mode==='legacy'&&response.status===504?'COMPANY_BRIDGE_TIMEOUT':'COMPANY_API_ERROR')),response.status);throw error;}
  return payload;
}
function connection(ok,config,error) {
  if(ok){lastSuccessAt=new Date().toISOString();lastFailureCode=null;}else{lastFailureAt=new Date().toISOString();lastFailureCode=error?.code||'COMPANY_API_ERROR';}
  const state=ok?'connected':String(error?.code||'unavailable');
  if(connectionState===state)return;connectionState=state;
  integrationLog('CONNECTION',ok?'connection.workstation.connected':'connection.workstation.failed',{service:CALLER+'-backend',target:config?.base?.origin,transport:config.mode==='legacy'?'legacy-api-bridge':'direct-express-api',...(error?{failure:{code:error.code,message:error.message}}:{})});
}
export async function companyHandshake({force=false}={}) {
  const config=configuration(),requestId=integrationContext()?.request?.id||randomUUID();
  if(config.mode==='legacy')return {ok:true,mode:'legacy',authenticatedHandshake:false};
  if(!force&&cached?.identity===config.identity&&Date.now()-cached.at<30000)return cached.result;
  if(!force&&pending?.identity===config.identity)return pending.promise;
  const promise=(async()=>{
    const nonce=randomBytes(32).toString('hex');
    try{
      const result=await request(config,'api/v1/handshake',{nonce,caller:CALLER},requestId,7000);
      const valid=result.ok===true&&result.service==='dockflow-services'&&result.protocolVersion===1&&result.nonce===nonce&&JSON.stringify(result.applications)===JSON.stringify(['dockflow','power-tool'])&&typeof result.serviceVersion==='string';
      const expected=createHmac('sha256',config.key).update(`dockflow-services:1:${nonce}:dockflow,power-tool:${result.serviceVersion}`).digest();
      const proof=typeof result.proof==='string'&&/^[0-9a-f]{64}$/i.test(result.proof)?Buffer.from(result.proof,'hex'):Buffer.alloc(0);
      if(!valid||proof.length!==expected.length||!timingSafeEqual(proof,expected))throw failure('Workstation handshake proof or API protocol is invalid','COMPANY_API_HANDSHAKE');
      cached={identity:config.identity,at:Date.now(),result:{ok:true,service:result.service,serviceVersion:result.serviceVersion,protocolVersion:1,applications:result.applications}};
      connection(true,config);integrationLog('CONNECTION','connection.handshake.verified',{service:CALLER+'-backend',requestId,protocolVersion:1,upstreamServiceVersion:result.serviceVersion});
      return cached.result;
    }catch(error){cached=undefined;connection(false,config,error);throw error;}
  })();
  pending={identity:config.identity,promise};
  try{return await promise;}finally{if(pending?.promise===promise)pending=undefined;}
}
export async function companyApi(path,data) {
  if(!allowed.test(path))throw failure('Invalid company API path','COMPANY_API_CONFIG');
  const config=configuration(),requestId=integrationContext()?.request?.id||randomUUID(),started=performance.now();
  await companyHandshake();
  const versioned=config.mode==='legacy'?path:path.replace(/^api\//,'api/v1/');
  const health=path.endsWith('/health');
  if(!health)integrationLog('USER_REQUEST','request.workstation.started',{service:CALLER+'-backend',requestId,path:versioned,method:data===undefined?'GET':'POST'});
  try{
    const result=await request(config,versioned,data,requestId,config.mode==='legacy'?60000:15000);connection(true,config);
    if(!health&&!/\/(sync|add|save|write|log)$/.test(path))lastSuccessfulReadAt=new Date().toISOString();
    if(!health)integrationLog('USER_REQUEST','request.workstation.completed',{service:CALLER+'-backend',requestId,path:versioned,status:200,durationMs:Math.round(performance.now()-started),rowCount:result.result?.rows?.length,resultCount:Array.isArray(result.result)?result.result.length:undefined});
    return result;
  }catch(error){if(error.code==='COMPANY_API_AUTH'||error.code==='COMPANY_API_UNREACHABLE')cached=undefined;connection(false,config,error);
    if(!health)integrationLog('USER_REQUEST','request.workstation.failed',{service:CALLER+'-backend',requestId,path:versioned,durationMs:Math.round(performance.now()-started),failure:{code:error.code,message:error.message},upstreamStatus:error.upstreamStatus});throw error;}
}
export function cachedCompanyConnection(){const legacy=String(process.env.COMPANY_API_MODE||'legacy').toLowerCase()==='legacy';return {mode:legacy?'legacy':'express',transport:legacy?'legacy-api-bridge':'direct-express-api',configured:!!process.env.COMPANY_API_BASE_URL,authenticated:legacy?false:!!cached&&Date.now()-cached.at<30000,lastVerifiedAt:cached?new Date(cached.at).toISOString():null,lastSuccessAt,lastSuccessfulReadAt,lastFailureAt,lastFailureCode};}
export async function companyConnectionStatus() {
  try{
    const handshake=await companyHandshake({force:true});const areas={};
    for(const app of ['dockflow','power-tool'])try{const health=await companyApi(`api/${app}/health`);areas[app]={ok:!!health.ok,serviceVersion:health.serviceVersion};}catch(error){areas[app]={ok:false,code:error.code};}
    return {ok:Object.values(areas).every(area=>area.ok),...cachedCompanyConnection(),handshake,services:areas};
  }catch(error){return {ok:false,...cachedCompanyConnection(),failure:{code:error.code,message:error.message}};}
}
