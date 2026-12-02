import {readFile,writeFile,rename} from 'node:fs/promises';
export const stateFile='/tmp/power-tool-worker-health.json';
export const healthAgeMs=45000,watchdogMs=180000;
const code=value=>/^[A-Z0-9_]{2,70}$/.test(value||'')?value:'WORKER_UNAVAILABLE';
export function createMonitor({now=Date.now}={}){
  const started=now();let contact=null,databaseReady=false,databaseCode='INITIALIZING',stopping=false;
  return {
    contact(){contact=now();},
    database(state){databaseReady=state.ready===true;databaseCode=databaseReady?null:code(state.code);},
    stop(){stopping=true;},
    expired(){return !stopping&&now()-(contact??started)>watchdogMs;},
    snapshot(){return {format:1,checkedAt:now(),startedAt:started,lastContactAt:contact,databaseReady,databaseCode,stopping};}
  };
}
export function health(state,now=Date.now()){
  if(state?.format!==1||!Number.isFinite(state.checkedAt)||!Number.isFinite(state.startedAt)||typeof state.stopping!=='boolean'||typeof state.databaseReady!=='boolean')return {ready:false,code:'HEALTH_STATE_INVALID'};
  if(state.stopping)return {ready:false,code:'WORKER_STOPPING'};
  if(state.checkedAt>now+1000||now-state.checkedAt>healthAgeMs)return {ready:false,code:'HEALTH_STATE_STALE'};
  if(!Number.isFinite(state.lastContactAt)||state.lastContactAt>now+1000||now-state.lastContactAt>healthAgeMs)return {ready:false,code:'BRIDGE_CONTACT_STALE'};
  if(!state.databaseReady)return {ready:false,code:code(state.databaseCode)};
  return {ready:true,code:null};
}
export async function writeState(state,file=stateFile){
  const temp=file+'.next';await writeFile(temp,JSON.stringify(state)+'\n',{mode:0o600});await rename(temp,file);
}
export async function readHealth(file=stateFile){try{return health(JSON.parse(await readFile(file,'utf8')));}catch{return {ready:false,code:'HEALTH_STATE_UNAVAILABLE'};}}
// Subclass only observes outcomes. Every protocol body, retry and lease is delegated.
export function observedWorker(Worker,monitor){return class extends Worker{
  async call(...args){const result=await super.call(...args);monitor.contact();return result;}
};}
