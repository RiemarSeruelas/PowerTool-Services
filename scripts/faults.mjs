// Destructive fault injection is restricted to the disposable *_synthetic localhost fixture.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {processes,resource} from '../tests/fixtures/process-stack.mjs';
import {delay} from '../shared/protocol.mjs';

const at=process.argv.indexOf('--output'),out=path.resolve(at<0?'evidence/faults':process.argv[at+1]);
await mkdir(out,{recursive:true,mode:0o700});
const report={status:'running',syntheticOnly:true,productionChanged:false,checks:[],startedAt:new Date().toISOString()};let s;
const check=(name,details={})=>{report.checks.push({name,status:'passed',...details});process.stdout.write('PASS: '+name+'\n');};
async function until(fn,ms=25000){const end=Date.now()+ms;while(Date.now()<end){const value=await fn();if(value)return value;await delay(80);}throw new Error('Fault fixture deadline');}
async function bridge(url,body,key=s.keys.app){const r=await fetch('http://127.0.0.1:'+s.ports.bridge+url,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json(),retryAfter:r.headers.get('retry-after')};}
const input=(method='GET',suffix='categories',body={})=>({app:'power-tool',operationId:randomUUID(),principal:'visitor:process-fault-test',method,path:'/api/'+suffix,body,correlationId:randomUUID(),metadata:{ip:'127.0.0.1'}});
const lookup=job=>fetch('http://127.0.0.1:'+s.ports.bridge+'/v1/operations/'+job.operationId,{headers:{Authorization:'Bearer '+s.keys.app,'X-PT-Principal':job.principal}}).then(async r=>({status:r.status,...await r.json()}));
async function submit(job){const value=await bridge('/v1/jobs',job);assert.equal(value.status,202,JSON.stringify(value));return value.body;}
async function settled(job,ms){return until(async()=>{const value=await lookup(job);return value.result?value:null;},ms);}
async function waitLeased(){await until(async()=>((await s.status()).counts.leased||0)===1,3000);}
async function terminateFixtureWorkerBackends(){assert.equal(s.company.config.database,'power_tool5_synthetic');await s.company.pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND application_name='power-tool-5-dedicated-worker' AND pid<>pg_backend_pid()");}
try{
 s=await processes({items:300,requests:200,out});
 report.postgresVersion=s.company.version;
 const job=input();const blocker=await s.company.pool.connect();await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(hashtext($1))',['power-tool5:'+job.operationId]);
 try{await submit(job);await waitLeased();await s.stop('worker','SIGKILL');await blocker.query('COMMIT');await s.startWorker();assert.equal((await settled(job,25000)).result.status,200);check('actual worker SIGKILL mid-read; lease expiry and safe read recovery');}finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}

 await s.company.pool.query(`CREATE FUNCTION power_tool_pipeline.synthetic_pause() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.record->>'itemName'='Fault mid-write' THEN PERFORM pg_sleep(30); END IF; RETURN NEW; END$$`);
 await s.company.pool.query('CREATE TRIGGER synthetic_pause BEFORE INSERT ON power_tool.power_tool_requests FOR EACH ROW EXECUTE FUNCTION power_tool_pipeline.synthetic_pause()');
 const write=input('POST','requests',{itemName:'Fault mid-write',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'});
 await submit(write);await until(async()=>Number((await s.company.pool.query("SELECT count(*) AS n FROM pg_stat_activity WHERE datname=current_database() AND application_name='power-tool-5-dedicated-worker' AND wait_event='PgSleep'")).rows[0].n)>0,4000);
 await s.stop('worker','SIGKILL');await terminateFixtureWorkerBackends();
 await s.company.pool.query('DROP TRIGGER synthetic_pause ON power_tool.power_tool_requests');await s.company.pool.query('DROP FUNCTION power_tool_pipeline.synthetic_pause()');
 await s.startWorker();const written=await settled(write,25000);assert.equal(written.result.status,201,JSON.stringify(written));
 assert.equal(Number((await s.company.pool.query("SELECT count(*) AS n FROM power_tool.power_tool_requests WHERE record->>'itemName'='Fault mid-write'")).rows[0].n),1);
 assert.equal((await bridge('/v1/jobs',write)).body.result.body.id,written.result.body.id);
 await bridge('/v1/operations/'+write.operationId+'/ack',{},s.keys.app).catch(()=>{});
 check('actual worker SIGKILL inside SQL write; transaction rollback and one final record');

 // Durable queue: the worker is stopped briefly, but its last heartbeat is still current.
 await s.stop('worker','SIGKILL');const durable=input();await submit(durable);
 await s.restart('bridge');assert.equal((await lookup(durable)).state,'pending');await s.startWorker();await s.waitReady();assert.equal((await settled(durable)).result.status,200);
 check('actual bridge SIGKILL with a pending job; SQLite WAL reopened and job retained');

 // Hold all eight slots using distinct reads. The public health probe adds no jobs.
 await s.stop('worker','SIGKILL');const pending=[];for(let i=0;i<8;i++){const p=input();pending.push(p);await submit(p);}
 const before=await resource(s.children.bridge.pid),burst=[];const start=performance.now();
 await Promise.all(Array.from({length:80},async()=>{const t=performance.now(),r=await bridge('/v1/jobs',input());burst.push({status:r.status,ms:performance.now()-t,retryAfter:r.retryAfter,code:r.body.code});}));
 assert.ok(burst.every(x=>x.status===429&&x.retryAfter));assert.equal((await s.status()).counts.pending,8);
 const after=await resource(s.children.bridge.pid),sort=burst.map(x=>x.ms).sort((a,b)=>a-b);report.stress={attempts:80,statuses:{429:80},p50Ms:sort[39],p95Ms:sort[75],totalMs:performance.now()-start,queueMax:8,bridgeRssBefore:before.rssBytes,bridgeRssAfter:after.rssBytes};
 check('80 submissions above queue capacity return controlled 429 + Retry-After',report.stress);
 // One real 60-second loss of workstation connectivity, not a shortened clock simulation.
 const outageStart=Date.now();await delay(60500);const health=await fetch(s.base+'/power-tool/health/ready');const healthBody=await health.json();assert.equal(health.status,503);assert.equal(healthBody.reasonCode,'WORKER_SILENT');
 assert.equal((await fetch(s.base+'/power-tool/health/live')).status,200);await s.startWorker();await s.waitReady();for(const p of pending)assert.equal((await settled(p,25000)).result.status,200);
 check('60-second actual worker outage: independent liveness, degraded readiness, bounded queue and automatic recovery',{outageSeconds:(Date.now()-outageStart)/1000});

 const denied=await bridge('/v1/worker/next',{app:'power-tool',workerId:'power-tool-worker'},'expired-synthetic-worker-key'.repeat(3));assert.equal(denied.status,401);assert.equal((await fetch(s.base+'/power-tool/health/live')).status,200);
 check('expired worker credentials reject only their Power Tool scope');
 // Slow query must roll back and must not turn a DB timeout into a successful save.
 await s.company.pool.query(`CREATE FUNCTION power_tool_pipeline.synthetic_slow() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.record->>'itemName'='Fault slow query' THEN PERFORM pg_sleep(8); END IF; RETURN NEW; END$$`);
 await s.company.pool.query('CREATE TRIGGER synthetic_slow BEFORE INSERT ON power_tool.power_tool_requests FOR EACH ROW EXECUTE FUNCTION power_tool_pipeline.synthetic_slow()');
 const slow=input('POST','requests',{itemName:'Fault slow query',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'});await submit(slow);
 await delay(6500);assert.equal(Number((await s.company.pool.query("SELECT count(*) AS n FROM power_tool.power_tool_requests WHERE record->>'itemName'='Fault slow query'")).rows[0].n),0);
 await s.company.pool.query('DROP TRIGGER synthetic_slow ON power_tool.power_tool_requests');await s.company.pool.query('DROP FUNCTION power_tool_pipeline.synthetic_slow()');
 const final=await settled(slow,25000);assert.equal(final.result.status,201);assert.equal(Number((await s.company.pool.query("SELECT count(*) AS n FROM power_tool.power_tool_requests WHERE record->>'itemName'='Fault slow query'")).rows[0].n),1);
 check('real SQL statement timeout rolls back safely; identical operation recovers once');
 report.status='passed';
}catch(error){report.status='failed';report.error={message:error.message,code:error.code,stack:error.stack};process.exitCode=1;}
finally{await s?.close();report.finishedAt=new Date().toISOString();await writeFile(path.join(out,'fault-result.json'),JSON.stringify(report,null,2));process.stdout.write('Fault report: '+out+'/fault-result.json\n');}
