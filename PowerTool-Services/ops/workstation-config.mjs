// Workstation-only configuration checks. No bridge leases, DDL or app writes.
import {readFile,stat} from 'node:fs/promises';
import {parse} from 'dotenv';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {isIP} from 'node:net';

export const allowedNames=new Set(['PT_WORKER_BRIDGE_URL','PT_WORKER_KEY','PT_WORKER_ID','PT_WORKER_POLL_MS','PUBLIC_APP_URL','PT_DB_HOST','PT_DB_PORT','PT_DB_DATABASE','PT_DB_USER','PT_DB_PASSWORD','PT_DB_SSL','PT_DB_CA_FILE','PT_DB_PRIVATE_NETWORK_APPROVED','PT_DB_APPROVED_PRIVATE_ENDPOINT','NODE_EXTRA_CA_CERTS','AGILE_WIFI_WEBHOOK_SECRET']);
export const problem=code=>Object.assign(new Error(code),{code});
export const digest=text=>createHash('sha256').update(String(text)).digest('hex');
export const safeCode=error=>/^[A-Z0-9_]{2,70}$/.test(String(error?.code||''))?error.code:'CHECK_FAILED';
export function privateEnvOutsideRelease(file,directory,platform=process.platform){const paths=platform==='win32'?path.win32:path;const relative=paths.relative(paths.resolve(directory),paths.resolve(file));return Boolean(relative&&(relative==='..'||relative.startsWith('..'+paths.sep)||paths.isAbsolute(relative)));}
export function supportedNode(version){const m=/^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));return Boolean(m&&+m[1]===24&&+m[2]>=22);}
export function parseWorkerEnv(text){
  const seen=new Set();
  for(const line of String(text).replace(/^\uFEFF/,'').split(/\r?\n/)){
    if(!line.trim()||line.trimStart().startsWith('#'))continue;
    const m=/^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if(!m||!allowedNames.has(m[1]))throw problem('WORKER_ENV_NAME_REJECTED');
    if(seen.has(m[1]))throw problem('DUPLICATE_ENV_NAME');seen.add(m[1]);
  }
  const env=parse(String(text));
  if(Object.keys(env).length!==seen.size)throw problem('INVALID_ENV_FORMAT');
  return env;
}
function approvedUrl(value,path){
  let url;try{url=new URL(value);}catch{throw problem('HTTPS_URL_REQUIRED');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!==path||/YOUR_APPROVED|APPROVED_HOST|EXAMPLE_HOST/i.test(url.hostname))throw problem('APPROVED_PT5_HTTPS_ROUTE_REQUIRED');
  return url;
}
export function validateDatabaseTransport(env,{allowLocalDatabaseWithoutTls=false}={}){
  if(env.PT_DB_SSL==='require')return {mode:'require',privateApproved:false};
  if(env.PT_DB_SSL!=='disable')throw problem('DB_SSL_MODE_MUST_BE_EXPLICIT');
  const host=env.PT_DB_HOST,port=Number(env.PT_DB_PORT||5432);
  // Preserve the existing explicit localhost-only synthetic test exception.
  if(allowLocalDatabaseWithoutTls&&['127.0.0.1','localhost','::1'].includes(host))return {mode:'disable',privateApproved:false,localException:true};
  const octets=String(host).split('.').map(Number);
  const privateIpv4=isIP(host||'')===4&&(octets[0]===10||octets[0]===172&&octets[1]>=16&&octets[1]<=31||octets[0]===192&&octets[1]===168);
  if(!privateIpv4)throw problem('DB_PLAINTEXT_REQUIRES_PRIVATE_IPV4');
  if(env.PT_DB_PRIVATE_NETWORK_APPROVED!=='true')throw problem('DB_PRIVATE_NETWORK_POLICY_APPROVAL_REQUIRED');
  if(port!==5432||env.PT_DB_DATABASE!=='confirmation_powertool_machine'||env.PT_DB_APPROVED_PRIVATE_ENDPOINT!==host+':'+port)throw problem('DB_PRIVATE_ENDPOINT_NOT_APPROVED');
  return {mode:'disable',privateApproved:true};
}
export function validateWorkerEnv(env,{version=process.versions.node,inherited=process.env,allowLocalDatabaseWithoutTls=false}={}){
  if(!supportedNode(version))throw problem('NODE_24_22_OR_LATER_REQUIRED');
  if(inherited.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw problem('TLS_BYPASS_REJECTED');
  if(inherited.NODE_OPTIONS&&!/^--max[-_]old[-_]space[-_]size=256$/.test(inherited.NODE_OPTIONS.trim()))throw problem('INHERITED_NODE_OPTIONS_REVIEW_REQUIRED');
  for(const name of Object.keys(env))if(!allowedNames.has(name))throw problem('WORKER_ENV_NAME_REJECTED');
  for(const name of ['PT_DB_HOST','PT_DB_USER','PT_DB_PASSWORD','PT_WORKER_KEY'])if(!env[name]||/^(YOUR_|SET_|REPLACE|CHANGE|<)/i.test(env[name]))throw problem('WORKER_PRIVATE_CONFIG_INCOMPLETE');
  if(Buffer.byteLength(env.PT_WORKER_KEY)<32||/\s/.test(env.PT_WORKER_KEY))throw problem('WORKER_KEY_INVALID');
  if(env.PT_DB_DATABASE!=='confirmation_powertool_machine')throw problem('COMPANY_DATABASE_TARGET_REJECTED');
  if(env.PT_WORKER_ID!=='power-tool-worker')throw problem('WORKER_ID_REQUIRES_MATCHED_BRIDGE');
  const bridge=approvedUrl(env.PT_WORKER_BRIDGE_URL,'/power-tool/api/bridge/');
  const app=approvedUrl(env.PUBLIC_APP_URL,'/power-tool/');
  if(bridge.origin!==app.origin)throw problem('PUBLIC_APP_ORIGIN_MISMATCH');
  const port=Number(env.PT_DB_PORT||5432),poll=Number(env.PT_WORKER_POLL_MS||250);
  if(!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(poll)||poll<100||poll>2000)throw problem('WORKER_LIMIT_INVALID');
  const transport=validateDatabaseTransport(env,{allowLocalDatabaseWithoutTls});
  return {bridgeOrigin:bridge.origin,bridgePath:bridge.pathname,publicAppPath:app.pathname,workerId:env.PT_WORKER_ID,database:'confirmation_powertool_machine',databaseHostFingerprint:digest(env.PT_DB_HOST),databasePort:port,databaseTls:transport.mode,databasePrivateNetworkApproved:transport.privateApproved,environmentNames:Object.keys(env).sort(),workerKeyPresent:true,workerKeyAuthenticated:'NOT_TESTED_BY_READ_ONLY_PREFLIGHT',poolMax:2,workerConcurrency:1,pollMs:poll};
}
export async function loadWorkerEnv(file,options={}){
  const env=parseWorkerEnv(await readFile(file,'utf8'));const summary=validateWorkerEnv(env,options);
  const caFiles=[...(env.PT_DB_SSL==='require'?[['PT_DB_CA_FILE','DB_CA_FILE_UNAVAILABLE']]:[]),['NODE_EXTRA_CA_CERTS','HTTPS_CA_FILE_UNAVAILABLE']];
  for(const [key,code] of caFiles)if(env[key]){try{if(!(await stat(env[key])).isFile())throw problem(code);}catch{throw problem(code);}}
  return {env,summary};
}
