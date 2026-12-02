import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createMonitor,health,observedWorker,writeState,readHealth,watchdogMs} from '../docker-worker/monitor.mjs';
import {validateDockerEnv} from '../docker-worker/config.mjs';
import {verifyImage,imageRoot} from '../docker-worker/verify-image.mjs';
import {validateWorkerEnv,parseWorkerEnv} from '../ops/workstation-config.mjs';

test('Docker health requires current bridge contact and database; watchdog does not restart a reachable DB outage',()=>{
  let now=100000;const m=createMonitor({now:()=>now});
  assert.equal(health(m.snapshot(),now).ready,false);m.contact();m.database({ready:true});assert.equal(health(m.snapshot(),now).ready,true);
  now+=46000;assert.equal(health(m.snapshot(),now).code,'BRIDGE_CONTACT_STALE');
  m.contact();m.database({ready:false,code:'DATABASE_UNAVAILABLE'});assert.equal(health(m.snapshot(),now).code,'DATABASE_UNAVAILABLE');
  now+=watchdogMs-1;m.contact();assert.equal(m.expired(),false);
  now+=watchdogMs+1;assert.equal(m.expired(),true);m.stop();assert.equal(m.expired(),false);assert.equal(health(m.snapshot(),now).code,'WORKER_STOPPING');
});
test('Local health rejects corrupted/future/stale states and writes a private atomic JSON file',async()=>{
  let now=200000;const m=createMonitor({now:()=>now});m.contact();m.database({ready:true});
  assert.equal(health({...m.snapshot(),checkedAt:now+2000},now).ready,false);
  assert.equal(health(m.snapshot(),now+46000).code,'HEALTH_STATE_STALE');assert.equal(health({},now).code,'HEALTH_STATE_INVALID');
  const dir=await mkdtemp(path.join(os.tmpdir(),'pt-docker-health-'));
  try{const file=path.join(dir,'state.json');await writeState({...m.snapshot(),checkedAt:Date.now(),lastContactAt:Date.now()},file);assert.equal((await readHealth(file)).ready,true);
    assert.equal((await readFile(file,'utf8')).includes('password'),false);
    await writeFile(file,'broken');assert.equal((await readHealth(file)).code,'HEALTH_STATE_UNAVAILABLE');
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('Monitor delegates every protocol argument/result unchanged; only successful calls refresh liveness',async()=>{
  let now=1;const m=createMonitor({now:()=>now}),calls=[];const body={workerId:'synthetic',leaseId:'synthetic-fence'};const response={receipt:'synthetic'};
  class Stub{async call(p,b){calls.push([p,b]);if(p==='failure')throw Error('synthetic');return response;}}
  const W=observedWorker(Stub,m),w=new W();
  for(const p of ['v1/worker/heartbeat','v1/worker/next','v1/worker/job/renew','v1/worker/job/result']){now++;assert.equal(await w.call(p,body),response);assert.equal(calls.at(-1)[1],body);assert.equal(m.snapshot().lastContactAt,now);}
  now++;await assert.rejects(w.call('failure',body));assert.equal(m.snapshot().lastContactAt,now-1);
});
const config=()=>({PT_WORKER_BRIDGE_URL:'https://dockflow.myvnc.com/power-tool/api/bridge/',PUBLIC_APP_URL:'https://dockflow.myvnc.com/power-tool/',PT_WORKER_ID:'power-tool-worker',PT_WORKER_KEY:'synthetic-key-'.repeat(4),PT_DB_HOST:'synthetic-approved.invalid',PT_DB_PORT:'5432',PT_DB_DATABASE:'confirmation_powertool_machine',PT_DB_USER:'synthetic',PT_DB_PASSWORD:'synthetic-password',PT_DB_SSL:'require',PT_DB_CA_FILE:'/run/company-ca/postgres-ca.pem'});
test('Docker config rejects TLS bypass, alternate origins/database, root paths and unapproved environment names',()=>{
  const env=config();assert.equal(validateDockerEnv(env),true);validateWorkerEnv(env,{version:'24.22.3',inherited:{}});
  for(const patch of [{PT_DB_SSL:'disable'},{PT_DB_PORT:'5433'},{PT_WORKER_BRIDGE_URL:'https://other.invalid/power-tool/api/bridge/'},{PT_DB_CA_FILE:'/app/private.pem'},{PT_DB_CA_FILE:'/run/company-ca/../private.pem'}])assert.throws(()=>validateDockerEnv({...env,...patch}));
  assert.throws(()=>validateWorkerEnv({...env,PT_DB_DATABASE:'other'},{inherited:{}}));
  assert.throws(()=>validateWorkerEnv(env,{inherited:{NODE_TLS_REJECT_UNAUTHORIZED:'0'}}));
  assert.throws(()=>parseWorkerEnv('PT_DB_PASSWORD=synthetic\nNODE_OPTIONS=--inspect'));
  const summary=JSON.stringify(validateWorkerEnv(env,{inherited:{}}));for(const secret of [env.PT_WORKER_KEY,env.PT_DB_PASSWORD,env.PT_DB_HOST])assert.equal(summary.includes(secret),false);
});
test('Runtime manifest verifies source, maps the minimal dependency lock and rejects changed executable bytes',async()=>{
  const report=await verifyImage(imageRoot,{source:true});assert.ok(report.files>20);
  const manifest=JSON.parse(await readFile(new URL('../docker-worker/WORKER-IMAGE-MANIFEST.json',import.meta.url)));
  assert.equal(manifest.files.find(f=>f.imagePath==='package-lock.json').sourcePath,'docker-worker/package-lock.json');
  const dir=await mkdtemp(path.join(os.tmpdir(),'pt-docker-manifest-'));
  try{
    const {mkdir}=await import('node:fs/promises');await mkdir(path.join(dir,'docker-worker'));
    await writeFile(path.join(dir,'entry.mjs'),'changed');await writeFile(path.join(dir,'docker-worker/WORKER-IMAGE-MANIFEST.json'),JSON.stringify({format:1,files:[{imagePath:'entry.mjs',sha256:createHash('sha256').update('original').digest('hex')}]}));
    await assert.rejects(verifyImage(dir),/HASH_MISMATCH/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
