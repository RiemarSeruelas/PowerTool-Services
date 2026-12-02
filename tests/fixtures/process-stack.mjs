import {spawn,execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,open,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {nativeCompany,freePort} from './native.mjs';
import {delay} from '../../shared/protocol.mjs';

export const root=fileURLToPath(new URL('../..',import.meta.url));
const dockerProcesses=new Map();
export async function processes({items=1000,requests=1200,out=null,networkControl=false}={}){
  const dockerMode=process.env.PT_STAGING_DOCKER==='true',tag=process.env.PT_STAGING_IMAGE_TAG||'5.0.0-candidate.1';
  if(dockerMode&&(process.platform!=='linux'||process.getuid()!==1000||!/^[a-zA-Z0-9._-]+$/.test(tag)))throw new Error('Docker staging needs an isolated native Ubuntu daemon and non-root UID1000; no permission or network bypass is attempted.');
  const directory=out||await mkdtemp(path.join(tmpdir(),'power-tool5-processes-'));
  const company=await nativeCompany({items,requests}),ports={bridge:await freePort(),api:await freePort()};
  const keys=Object.fromEntries(['app','worker','monitor','session','data'].map(k=>[k,randomBytes(32).toString('hex')]));
  const emptyEnv=path.join(directory,'empty.env');await writeFile(emptyEnv,'',{mode:0o600});
  const baseEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('PT_')&&!/^(DB_|PG|POSTGRES|COMPANY_|AUDIT_|EMAIL_|SMTP_|DOCKER_|DF_|ADMIN_|INITIAL_REVIEWER_|NODE_OPTIONS)/.test(k)));
  baseEnv.DOTENV_CONFIG_PATH=emptyEnv;baseEnv.NODE_ENV='test';
  const children={};let relay,networkOnline=true,networkAttempts=0;
  async function launch(name,script,env){
    const log=await open(path.join(directory,name+'.log'),'a',0o600);
    let child;
    if(dockerMode){
      const container='pt5check-'+keys.app.slice(0,10)+'-'+name;
      const options=['run','--rm','--name',container,'--network','host','--user','1000:1000','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--memory','512m','--memory-swap','512m','--cpus','0.5','--pids-limit','64','--tmpfs','/tmp:size=16m,mode=1777','--mount','type=bind,src='+directory+',dst='+directory];
      for(const [key,value] of Object.entries({...env,NODE_ENV:'test'}))options.push('--env',key+'='+value);
      child=spawn('docker',[...options,'power-tool5-'+name+':'+tag,'node','--max-old-space-size=256',script],{cwd:root,stdio:['ignore',log.fd,log.fd]});
      child.containerName=container;dockerProcesses.set(child.pid,container);
    }else child=spawn(process.execPath,['--max-old-space-size=256',script],{cwd:root,env:{...baseEnv,...env},stdio:['ignore',log.fd,log.fd]});
    await log.close();children[name]=child;return child;
  }
  const bridgeEnv={PT_QUEUE_FILE:path.join(directory,'queue.sqlite'),PT_QUEUE_DATA_KEY:keys.data,PT_APP_KEY:keys.app,PT_WORKER_KEY:keys.worker,PT_MONITOR_KEY:keys.monitor,PT_BRIDGE_PORT:String(ports.bridge),PT_BRIDGE_BIND:'127.0.0.1'};
  const apiEnv={PT_BRIDGE_INTERNAL_URL:'http://127.0.0.1:'+ports.bridge,PT_APP_KEY:keys.app,PT_SESSION_KEY:keys.session,PT_INTERNAL_HTTP:'true',PT_COOKIE_SECURE:'false',PORT:String(ports.api),POWER_TOOL_BIND_HOST:'127.0.0.1',PUBLIC_APP_URL:'http://127.0.0.1:'+ports.api+'/power-tool/'};
  const workerEnv={PT_DB_HOST:'127.0.0.1',PT_DB_PORT:String(company.port),PT_DB_DATABASE:'power_tool5_synthetic',PT_DB_USER:company.config.user,PT_DB_PASSWORD:company.config.password,PT_SYNTHETIC_MODE:'true',
    PT_WORKER_KEY:keys.worker,PT_WORKER_BRIDGE_URL:'http://127.0.0.1:'+ports.api+'/power-tool/api/bridge/',PT_ALLOW_LOCAL_HTTP:'true',PT_WORKER_POLL_MS:'100',PUBLIC_APP_URL:apiEnv.PUBLIC_APP_URL};
  if(networkControl){
    relay=createServer(async(req,res)=>{
      networkAttempts++;
      if(!networkOnline){req.resume();res.writeHead(503,{'Content-Type':'application/json'});res.end('{"code":"SYNTHETIC_NETWORK_CUT"}');return;}
      try{const r=await fetch(new URL(req.url,'http://127.0.0.1:'+ports.api),{method:req.method,headers:{Authorization:req.headers.authorization||'','Content-Type':'application/json'},body:req,duplex:'half',signal:AbortSignal.timeout(10000)});res.writeHead(r.status,{'Content-Type':'application/json'});res.end(Buffer.from(await r.arrayBuffer()));}catch{res.writeHead(503,{'Content-Type':'application/json'});res.end('{"code":"SYNTHETIC_RELAY_DOWN"}');}
    });await new Promise(r=>relay.listen(0,'127.0.0.1',r));workerEnv.PT_WORKER_BRIDGE_URL='http://127.0.0.1:'+relay.address().port+'/power-tool/api/bridge/';
  }
  async function wait(url,name,ready=true){
    const end=Date.now()+20000;
    while(Date.now()<end){
      const child=children[name];if(child&&child.exitCode!==null)throw new Error(name+' exited; see '+directory);
      try{const response=await fetch(url,{signal:AbortSignal.timeout(1000)});if(response.ok)return await response.json();}catch{}
      await delay(100);
    }throw new Error('Isolated '+name+' readiness timed out; see '+directory);
  }
  async function stop(name,signal='SIGTERM'){
    const child=children[name];if(!child||child.exitCode!==null||child.signalCode!==null)return;
    if(child.containerName){execFileSync('docker',signal==='SIGKILL'?['kill',child.containerName]:['stop','--time','10',child.containerName],{stdio:'ignore'});await Promise.race([new Promise(r=>child.once('exit',r)),delay(12000)]);return;}
    child.kill(signal);await Promise.race([new Promise(r=>child.once('exit',r)),delay(12000)]);
    if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}
  }
  try{
    await launch('bridge','bridge/server.mjs',bridgeEnv);await wait('http://127.0.0.1:'+ports.bridge+'/health/live','bridge');
    await launch('api','api/gateway.mjs',apiEnv);await wait('http://127.0.0.1:'+ports.api+'/power-tool/health/live','api');
    await launch('worker','worker/main.mjs',workerEnv);await wait('http://127.0.0.1:'+ports.api+'/power-tool/health/ready','worker');
    return {directory,company,keys,ports,children,dockerMode,base:'http://127.0.0.1:'+ports.api,
      setWorkerNetwork:open=>{networkOnline=open;},networkAttempts:()=>networkAttempts,
      resourceEnvelope:()=>dockerMode?Object.fromEntries(Object.entries(children).map(([name,p])=>{const row=JSON.parse(execFileSync('docker',['inspect',p.containerName],{encoding:'utf8'}))[0];return [name,{image:row.Image,memoryLimit:row.HostConfig.Memory,nanoCpus:row.HostConfig.NanoCpus,oomKilled:row.State.OOMKilled,restarts:row.RestartCount}];})):null,
      status:async()=>{const r=await fetch('http://127.0.0.1:'+ports.bridge+'/v1/status',{headers:{Authorization:'Bearer '+keys.monitor}});if(!r.ok)throw new Error('Status unavailable');return r.json();},
      restart:async name=>{await stop(name,'SIGKILL');await launch(name,name==='bridge'?'bridge/server.mjs':name==='worker'?'worker/main.mjs':'api/gateway.mjs',name==='bridge'?bridgeEnv:name==='worker'?workerEnv:apiEnv);await wait(name==='bridge'?'http://127.0.0.1:'+ports.bridge+'/health/live':'http://127.0.0.1:'+ports.api+'/power-tool/health/'+(name==='worker'?'ready':'live'),name);},
      stop,
      startWorker:()=>launch('worker','worker/main.mjs',workerEnv),
      waitReady:()=>wait('http://127.0.0.1:'+ports.api+'/power-tool/health/ready','worker'),
      close:async()=>{await stop('worker');await stop('api');await stop('bridge');if(relay)await new Promise(r=>relay.close(r));await company.close();}
    };
  }catch(error){await stop('worker');await stop('api');await stop('bridge');if(relay)await new Promise(r=>relay.close(r));await company.close();throw error;}
}

export async function resource(pid){
  try{
    if(dockerProcesses.has(pid)){
      const {stdout}=await promisify(execFile)('docker',['stats','--no-stream','--format','{{json .}}',dockerProcesses.get(pid)],{encoding:'utf8'});const row=JSON.parse(stdout);
      const match=row.MemUsage.split('/')[0].trim().match(/^([\d.]+)([A-Za-z]+)$/),units={B:1,KiB:1024,MiB:1024**2,GiB:1024**3,kB:1000,MB:1000**2,GB:1000**3};
      return {pid,container:dockerProcesses.get(pid),rssBytes:Number(match[1])*(units[match[2]]||1),cpuPercent:Number(row.CPUPerc.replace('%','')),memoryMetric:'Docker working-set, not RSS'};
    }
    const status=await readFile('/proc/'+pid+'/status','utf8'),stat=await readFile('/proc/'+pid+'/stat','utf8');
    const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');
    return {pid,rssBytes:Number(status.match(/VmRSS:\s+(\d+)/)?.[1]||0)*1024,highWaterBytes:Number(status.match(/VmHWM:\s+(\d+)/)?.[1]||0)*1024,swapBytes:Number(status.match(/VmSwap:\s+(\d+)/)?.[1]||0)*1024,cpuTicks:Number(fields[11])+Number(fields[12])};
  }catch{return {pid,unavailable:true};}
}
