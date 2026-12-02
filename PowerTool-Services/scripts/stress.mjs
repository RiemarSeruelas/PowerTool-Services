// Intentional overload of the disposable Power Tool queue, measured separately from normal traffic.
import {processes,resource} from '../tests/fixtures/process-stack.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import {delay} from '../shared/protocol.mjs';
const out=path.resolve(process.argv[2]||'evidence/stress');await mkdir(out,{recursive:true,mode:0o700});let s,timer,busy=false;const samples=[],attempts=[];const result={status:'running',syntheticOnly:true,productionChanged:false};
try{
 s=await processes({items:100,requests:100,out});await s.stop('worker','SIGKILL');
 const submit=async()=>{const t=performance.now();const r=await fetch('http://127.0.0.1:'+s.ports.bridge+'/v1/jobs',{method:'POST',headers:{Authorization:'Bearer '+s.keys.app,'Content-Type':'application/json'},body:JSON.stringify({app:'power-tool',operationId:randomUUID(),principal:'visitor:stress',method:'GET',path:'/api/categories'})});await r.arrayBuffer();return {status:r.status,ms:performance.now()-t,retryAfter:r.headers.get('retry-after')};};for(let i=0;i<8;i++)assert.equal((await submit()).status,202);
 const sample=async()=>{if(busy)return;busy=true;try{samples.push({at:Date.now(),bridge:await resource(s.children.bridge.pid),api:await resource(s.children.api.pid)});}finally{busy=false;}};await sample();timer=setInterval(()=>void sample(),25);
 const started=Date.now();await Promise.all(Array.from({length:40},async()=>{for(let i=0;i<25;i++)attempts.push(await submit());}));await sample();clearInterval(timer);
 assert.ok(attempts.every(x=>x.status===429&&x.retryAfter));assert.equal((await s.status()).counts.pending,8);const times=attempts.map(x=>x.ms).sort((a,b)=>a-b),ticks=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
 const cpu=samples.slice(1).map((x,i)=>(x.bridge.cpuTicks-samples[i].bridge.cpuTicks)/ticks/((x.at-samples[i].at)/1000)*100).filter(Number.isFinite);
 const recovered=Date.now();await s.startWorker();await s.waitReady();for(let i=0;i<100;i++){if(((await s.status()).counts.pending||0)+((await s.status()).counts.leased||0)===0)break;await delay(100);}const state=await s.status();assert.equal((state.counts.pending||0)+(state.counts.leased||0),0);
 result.status='passed';result.attempts=attempts.length;result.statuses={429:attempts.length};result.p50Ms=times[Math.ceil(times.length*.5)-1];result.p95Ms=times[Math.ceil(times.length*.95)-1];result.loadSeconds=(Date.now()-started)/1000;result.recoveryMs=Date.now()-recovered;result.peakBridgeRssBytes=Math.max(...samples.map(x=>x.bridge.rssBytes));result.peakBridgeCpuPercentOneCore=Math.max(...cpu);result.cpuSampling='Linux clock ticks, 25ms target intervals; short samples are quantized, not a cgroup limit';result.queueMax=8;result.samples=samples;
}catch(error){result.status='failed';result.error={message:error.message,code:error.code};process.exitCode=1;}
finally{clearInterval(timer);await s?.close();await writeFile(out+'/stress-result.json',JSON.stringify(result,null,2));process.stdout.write('Stress report: '+out+'/stress-result.json\n');}
