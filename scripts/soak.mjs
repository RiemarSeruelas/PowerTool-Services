// Native PostgreSQL + three real local Node processes. No remote URL or production DB is accepted.
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {processes,resource,root} from '../tests/fixtures/process-stack.mjs';
import {client} from '../tests/fixtures/stack.mjs';
import {delay} from '../shared/protocol.mjs';

const arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];};
const seconds=Number(arg('--seconds')||1800),out=path.resolve(arg('--output')||'evidence/soak-'+Date.now());
if(process.platform!=='linux'||seconds<15||seconds>7200)throw new Error('Use Linux/WSL and 15–7200 seconds; only >=1800 satisfies the soak gate.');
await mkdir(out,{recursive:true,mode:0o700});
const percentile=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.ceil(values.length*p)-1)]:0;
let stack,timer,sampling=false;const samples=[],requests=[],errors=[],writes=[];const started=Date.now();
const sources={};
for(const file of ['api/gateway.mjs','api/legacy-proxy.mjs','bridge/queue.mjs','bridge/server.mjs','worker/main.mjs','worker/executor.mjs','worker/store.mjs','worker/context.mjs','worker/audit.mjs','worker/usage.mjs','server/index.js','server/approval-validity.js','server/company-integration-logging.js','shared/protocol.mjs','shared/result-codec.mjs','src/App.jsx','src/api.js','src/transport.js','src/styles.css','vite.config.js','package.json','package-lock.json','Dockerfile','compose.yml','scripts/soak.mjs'])sources[file]=createHash('sha256').update(await readFile(path.join(root,file))).digest('hex');
async function sample(){
  if(sampling||!stack)return;sampling=true;
  try{const values=Object.fromEntries(await Promise.all(Object.entries(stack.children).map(async([name,p])=>[name,await resource(p.pid)])));const state=await stack.status();samples.push({at:Date.now(),processes:values,postgres:await resource(stack.company.pg.process.pid),queue:state});}
  catch(error){errors.push({stage:'sample',code:error.code||error.name});}finally{sampling=false;}
}
const result={status:'running',syntheticOnly:true,productionChanged:false,release:'5.0.0',users:10,requestedSeconds:seconds,sourceSha256:sources,limitations:['Native local Linux processes; Docker resource caps were not applied','Workstation/database and Ubuntu roles share this test host; no production WAN/TLS simulation','Live Power Tool baseline and live DockFlow identities were not inspected'],fixture:{items:1000,requests:1200}};
try{
  stack=await processes({out});result.postgresVersion=stack.company.version;result.resourceEnvelope=stack.resourceEnvelope();result.memoryMetric=stack.dockerMode?'Docker working-set':'Linux process RSS';
  if(stack.dockerMode)result.limitations[0]='Docker caps apply separately to API, bridge and worker; synthetic company PostgreSQL runs natively outside these containers';
  result.cpuAffinity=execFileSync('taskset',['-pc',String(process.pid)],{encoding:'utf8'}).trim().split(':').at(-1).trim();
  const apis=Array.from({length:10},()=>client(stack.base));
  const accounts=Array.from({length:10},(_,i)=>'load-reviewer-'+i);
  for(const username of accounts)await stack.company.pool.query("INSERT INTO power_tool.power_tool_staff_accounts(id,record) SELECT $1,record||$2::jsonb FROM power_tool.power_tool_staff_accounts WHERE record->>'username'='test-reviewer'",['synthetic-'+username,JSON.stringify({id:'synthetic-'+username,username,displayName:'Synthetic '+username})]);
  for(const [i,api] of apis.entries()){const login=await api('/auth/login','POST',{username:accounts[i],password:'synthetic-reviewer-password-5'});if(login.status!==200)throw new Error('Synthetic login failed');}
  result.distinctAccounts=10;result.sessionModel='Ten independent signed-cookie sessions and ten separate reviewer accounts';
  const baseline=[];for(let i=0;i<30;i++){const at=performance.now();const r=await apis[i%10]('/v5/page?kind=approved&limit=25&offset='+i);if(r.status!==200)throw new Error('Baseline read failed');baseline.push(performance.now()-at);}
  result.unloadedBaseline={requests:baseline.length,p50Ms:percentile(baseline,.5),p95Ms:percentile(baseline,.95)};
  result.acceptance={unexpectedErrors:0,maximumActiveJobs:8,p95BudgetMs:result.unloadedBaseline.p95Ms*3+100,rule:'Measured unloaded p95 * 3 + 100ms polling/measurement allowance; benchmark-specific, not a universal SLA'};
  const loadStart=Date.now(),end=loadStart+seconds*1000;result.loadStartedAt=new Date(loadStart).toISOString();
  await sample();timer=setInterval(()=>void sample(),5000);
  await Promise.all(apis.map(async(api,index)=>{
    let tick=0;
    while(Date.now()<end){
      const at=performance.now(),mode=tick++%12;let response;
      try{
        if(mode===11){const id=randomUUID(),body={itemName:'Soak synthetic '+index+'-'+tick,categoryId:'cat-portable-tool',site:'Dressings',submittedBy:'Synthetic client '+index,detailValues:{}};response=await api('/requests','POST',body,id);if(response.status===201){writes.push({id:response.body.id,operationId:id});if(tick%24===0){const replay=await api('/requests','POST',body,id);if(replay.body?.id!==response.body.id||replay.status!==201)errors.push({stage:'replay',status:replay.status});}}}
        else if(mode%4===0)response=await api('/categories');
        else if(mode%4===1)response=await api('/v5/summary');
        else response=await api('/v5/page?kind='+(mode%4===2?'approved':'pending')+'&limit=25&offset='+((index*25+tick)%250));
        const ms=performance.now()-at;requests.push({status:response.status,ms,mode:mode===11?'write':'read'});
        if(![200,201,304].includes(response.status))errors.push({stage:'load',status:response.status,code:response.body?.code});
      }catch(error){errors.push({stage:'load',code:error.code||error.name});}
      await delay(1200+index*15);
    }
  }));
  clearInterval(timer);await sample();result.actualLoadSeconds=(Date.now()-loadStart)/1000;
  const counts=(await stack.company.pool.query('SELECT count(*)::integer AS count FROM power_tool.power_tool_requests')).rows[0].count;
  if(counts!==1200+writes.length)errors.push({stage:'consistency',expected:1200+writes.length,actual:counts});
  if(new Set(writes.map(x=>x.id)).size!==writes.length)errors.push({stage:'duplicate-record'});
  for(const [file,sha] of Object.entries(sources))if(createHash('sha256').update(await readFile(path.join(root,file))).digest('hex')!==sha)errors.push({stage:'source-changed',file});
  const active=samples.map(x=>(x.queue.counts.pending||0)+(x.queue.counts.leased||0)+(x.queue.counts.review_required||0));
  if(Math.max(0,...active)>8)errors.push({stage:'queue-capacity'});
  const metrics={requests:requests.length,writes:writes.length,p50Ms:percentile(requests.map(x=>x.ms),.5),p95Ms:percentile(requests.map(x=>x.ms),.95),maxMs:Math.max(...requests.map(x=>x.ms)),statuses:requests.reduce((r,x)=>(r[x.status]=(r[x.status]||0)+1,r),{}),peakActiveJobs:Math.max(0,...active),peakRssBytes:Object.fromEntries(['api','bridge','worker'].map(name=>[name,Math.max(0,...samples.map(x=>x.processes[name].rssBytes||0))]))};
  if(metrics.p95Ms>result.acceptance.p95BudgetMs)errors.push({stage:'latency-budget',actual:metrics.p95Ms,budget:result.acceptance.p95BudgetMs});
  result.metrics=metrics;result.errors=errors;result.samples=samples;result.databaseConsistent=counts===1200+writes.length;
  result.status=errors.length?'failed':seconds>=1800?'30-minute-soak-passed':'short-smoke-passed';
}catch(error){result.status='failed';result.error={name:error.name,code:error.code,message:error.message};process.exitCode=1;}
finally{clearInterval(timer);await stack?.close();result.finishedAt=new Date().toISOString();result.totalSeconds=(Date.now()-started)/1000;await writeFile(path.join(out,'soak-result.json'),JSON.stringify(result,null,2));process.stdout.write('Soak report: '+path.join(out,'soak-result.json')+'\n');if(result.status==='failed')process.exitCode=1;}
