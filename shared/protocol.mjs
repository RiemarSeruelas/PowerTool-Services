import {createHash, createHmac, randomBytes, timingSafeEqual, createCipheriv, createDecipheriv} from 'node:crypto';

export const APP = 'power-tool';
export const VERSION = '5.0.0';
export function fault(code, status=503, stage='bridge', extra={}) {
  return Object.assign(new Error(code), {code,status,stage,...extra});
}
export function canonical(value) {
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (value && typeof value==='object') return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export const hash = value => createHash('sha256').update(typeof value==='string'?value:canonical(value)).digest('hex');
export function secret(value,name='secret') {
  if (typeof value!=='string'||Buffer.byteLength(value)<32||/^(replace|change|example)/i.test(value)) throw fault('CONFIG_'+name.toUpperCase(),500,'configuration');
  return value;
}
export function same(a,b) {
  const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));
  return x.length>0&&x.length===y.length&&timingSafeEqual(x,y);
}
export function seal(value,key) {
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',createHash('sha256').update(key).digest(),iv);
  const bytes=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);
  return Buffer.concat([iv,c.getAuthTag(),bytes]).toString('base64');
}
export function unseal(value,key) {
  const data=Buffer.from(value,'base64'),d=createDecipheriv('aes-256-gcm',createHash('sha256').update(key).digest(),data.subarray(0,12));
  d.setAuthTag(data.subarray(12,28));return JSON.parse(Buffer.concat([d.update(data.subarray(28)),d.final()]).toString());
}
export function sign(value,key) {
  const data=Buffer.from(JSON.stringify(value)).toString('base64url');
  return data+'.'+createHmac('sha256',key).update(data).digest('base64url');
}
export function verify(value,key) {
  try {
    const [data,signature]=String(value||'').split('.');
    if(!same(signature,createHmac('sha256',key).update(data).digest('base64url')))return null;
    const result=JSON.parse(Buffer.from(data,'base64url').toString());
    return result.exp>Date.now()?result:null;
  } catch{return null;}
}
export function integer(value, fallback, min, max) {
  const number=Number(value??fallback);
  if(!Number.isInteger(number)||number<min||number>max)throw fault('CONFIG_LIMIT',500,'configuration');
  return number;
}
export const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function backoff(attempt,base=250,max=10000,random=Math.random) {
  return Math.min(max,base*2**Math.min(8,attempt)*(0.75+random()*0.5));
}
export function route(method,path) {
  const m=String(method).toUpperCase();
  if(typeof path!=='string'||path.length>250||path.includes('..')||!path.startsWith('/api/'))throw fault('OPERATION_NOT_ALLOWED',403,'authorization');
  const rules=[
    ['POST',/^\/api\/auth\/login$/,'login',[]],
    ['GET',/^\/api\/categories$/,'categories',[]],
    ['PUT',/^\/api\/categories\/[^/]+$/,'category.update',['admin']],
    ['GET',/^\/api\/staff\/(accounts|reviewers)$/,'staff.list',['admin']],
    ['POST',/^\/api\/staff\/reviewers$/,'staff.create',['admin']],
    ['DELETE',/^\/api\/staff\/reviewers\/[^/]+$/,'staff.delete',['admin']],
    ['GET',/^\/api\/requests$/,'requests.list',['reviewer','admin']],
    ['POST',/^\/api\/requests$/,'request.create',[]],
    ['GET',/^\/api\/requests\/(reference\/)?[^/]+$/,'request.detail',[]],
    ['POST',/^\/api\/requests\/[^/]+\/(approve|reject|review|archive|restore)$/,'request.change',['reviewer','admin']],
    ['GET',/^\/api\/items$/,'items.list',['reviewer','admin']],
    ['GET',/^\/api\/items\/qr\/[^/]+$/,'item.detail',[]],
    ['GET',/^\/api\/items\/[^/]+\/qr$/,'item.qr',[]],
    ['PATCH',/^\/api\/items\/[^/]+$/,'item.update',['reviewer','admin']],
    ['POST',/^\/api\/items\/[^/]+\/(renew|archive|restore)$/,'item.change',['reviewer','admin']],
    ['POST',/^\/api\/usage\/(visit|event|session\/logout|session\/end)$/,'usage',[]],
    ['GET',/^\/api\/v5\/page$/,'bounded.read',['reviewer','admin']],
    ['GET',/^\/api\/v5\/summary$/,'bounded.read',[]],
    ['GET',/^\/api\/v5\/staff$/,'staff.page',['admin']],
    ['POST',/^\/api\/integrations\/agile-wifi\/webhook$/,'network.heartbeat',[]],
    ['GET',/^\/api\/network\/agile-wifi$/,'network.status',[]],
  ];
  const found=rules.find(([verb,re])=>verb===m&&re.test(path));
  if(!found)throw fault('OPERATION_NOT_ALLOWED',403,'authorization');
  return {name:found[2],roles:found[3],kind:m==='GET'?'read':'write'};
}
export function validateJob(input,maxBytes=20*1024**2) {
  if(!input||input.app!==APP)throw fault('APP_SCOPE_REJECTED',403,'authorization');
  if(!/^[a-zA-Z0-9:._-]{8,128}$/.test(input.operationId||''))throw fault('INVALID_OPERATION_ID',400,'validation');
  if(typeof input.principal!=='string'||input.principal.length>150||!input.principal)throw fault('INVALID_PRINCIPAL',400,'validation');
  const operation=route(input.method,input.path);
  if(operation.roles.length&&!operation.roles.includes(input.actor?.role))throw fault('ROLE_REQUIRED',403,'authorization');
  if(input.query&&Object.keys(input.query).length>20)throw fault('QUERY_LIMIT',400,'validation');
  const bytes=Buffer.byteLength(JSON.stringify(input));
  if(bytes>maxBytes)throw fault('PAYLOAD_LIMIT',413,'validation');
  return {...operation,bytes,requestHash:hash({principal:input.principal,actor:input.actor||null,method:input.method,path:input.path,query:input.query||{},body:input.body||{}})};
}
export function publicError(error,correlationId,jobId=null,operation=null,durationMs=0) {
  return {error:error.code||'DEPENDENCY_UNAVAILABLE',code:error.code||'DEPENDENCY_UNAVAILABLE',correlationId,stage:error.stage||'api',jobId,operation,durationMs,reason:error.code||'DEPENDENCY_UNAVAILABLE'};
}
