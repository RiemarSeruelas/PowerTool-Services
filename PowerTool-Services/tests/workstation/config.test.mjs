import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseWorkerEnv,validateWorkerEnv,supportedNode,safeCode,privateEnvOutsideRelease} from '../../ops/workstation-config.mjs';
import {verifyWorkerSource} from '../../ops/verify-worker-source.mjs';
import {validateApproval,requiredGates} from '../../ops/workstation-approval.mjs';
import {compareInventory} from '../../ops/compare-workstation-inventory.mjs';
import {safeLogLine} from '../../ops/worker-log-summary.mjs';
const config=()=>({PT_WORKER_BRIDGE_URL:'https://approved.invalid/power-tool/api/bridge/',PUBLIC_APP_URL:'https://approved.invalid/power-tool/',PT_WORKER_KEY:'synthetic-key-only-'.repeat(3),PT_WORKER_ID:'power-tool-worker',PT_DB_HOST:'private-db.synthetic.invalid',PT_DB_PORT:'5432',PT_DB_DATABASE:'confirmation_powertool_machine',PT_DB_USER:'synthetic-role',PT_DB_PASSWORD:'synthetic-password-#= value',PT_DB_SSL:'require'});
const options={version:'24.22.3',inherited:{}};
test('workstation rejects the observed Node24.13.1 and pins the supplied engine range',()=>{
  assert.equal(supportedNode('24.13.1'),false);assert.equal(supportedNode('24.22.0'),true);assert.equal(supportedNode('25.0.0'),false);
  assert.throws(()=>validateWorkerEnv(config(),{...options,version:'24.13.1'}),{code:'NODE_24_22_OR_LATER_REQUIRED'});
});
test('worker-only env parser preserves quoted secret characters but rejects other apps, duplicates and invalid lines',()=>{
  assert.equal(parseWorkerEnv('PT_DB_PASSWORD="a # b=c"\n').PT_DB_PASSWORD,'a # b=c');
  for(const text of ['PT_APP_KEY=forbidden','COMPANY_API_KEY=forbidden','NODE_TLS_REJECT_UNAUTHORIZED=0','PT_DB_HOST=a\nPT_DB_HOST=b','this is not an env line'])assert.throws(()=>parseWorkerEnv(text));
});
test('configuration report omits credentials/internal host; HTTPS scope and DB TLS are enforced',()=>{
  assert.equal(privateEnvOutsideRelease('c:\\PowerTool\\Release\\worker.env','C:\\PowerTool\\Release','win32'),false);
  assert.equal(privateEnvOutsideRelease('C:\\PowerTool\\private\\worker.env','C:\\PowerTool\\Release','win32'),true);
  const env=config(),summary=JSON.stringify(validateWorkerEnv(env,options));
  for(const value of [env.PT_DB_HOST,env.PT_DB_USER,env.PT_DB_PASSWORD,env.PT_WORKER_KEY])assert.ok(!summary.includes(value));
  for(const delta of [{PT_WORKER_BRIDGE_URL:'https://approved.invalid/dockflow/api/integrations/company-bridge/'},{PT_DB_DATABASE:'Dockflow'},{PT_DB_SSL:'disable'},{PUBLIC_APP_URL:'https://other.invalid/power-tool/'}])assert.throws(()=>validateWorkerEnv({...env,...delta},options));
  assert.throws(()=>validateWorkerEnv(env,{...options,inherited:{NODE_TLS_REJECT_UNAUTHORIZED:'0'}}));
  assert.equal(validateWorkerEnv({...env,PT_DB_HOST:'127.0.0.1',PT_DB_SSL:'disable'},{...options,allowLocalDatabaseWithoutTls:true}).databaseTls,'disable');
});
test('source check rejects tampering and project .env without printing content',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pt5-source-test-'));
  try{await writeFile(dir+'/worker.txt','known');await writeFile(dir+'/FILE-MANIFEST.json',JSON.stringify({files:[{path:'worker.txt',sha256:createHash('sha256').update('known').digest('hex')}]}));assert.equal((await verifyWorkerSource(dir)).status,'passed');await writeFile(dir+'/worker.txt','changed');await assert.rejects(verifyWorkerSource(dir),{code:'SOURCE_HASH_MISMATCH'});await writeFile(dir+'/worker.txt','known');await writeFile(dir+'/.env','PRIVATE_DO_NOT_EMIT=anything');await assert.rejects(verifyWorkerSource(dir),{code:'PROJECT_ENV_REJECTED'});}finally{await rm(dir,{recursive:true,force:true});}
});
test('registration approval fails closed on missing gates, wrong source and stale review',()=>{
  const v={status:'GO',manifestSha256:'hash',reviewedAtUtc:new Date().toISOString(),evidenceReferences:['private-staging-proof'],...Object.fromEntries(requiredGates.map(k=>[k,true]))};
  assert.equal(validateApproval(v,'hash'),true);assert.equal(validateApproval({...v,backupAndIsolatedRestorePassed:false},'hash'),false);assert.equal(validateApproval(v,'other'),false);assert.equal(validateApproval({...v,reviewedAtUtc:'2020-01-01T00:00:00Z'},'hash'),false);
});
test('no-op comparison never treats absent discovery as proof and detects changed DockFlow identities',()=>{
  assert.equal(compareInventory({},{}).status,'unverified');
  const baseline={containers:[{name:'/dockflow-api',id:'same',image:'same',pid:9}],services:[],tasks:[],nodeProcesses:[{pid:99,commandSha256:'old',mentionsDockFlow:true}],warnings:[]};
  assert.equal(compareInventory(baseline,structuredClone(baseline)).status,'inventory-identities-unchanged');
  const changed=structuredClone(baseline);changed.containers[0].image='new';assert.equal(compareInventory(baseline,changed).status,'changed');
  const missing=structuredClone(baseline);missing.warnings=['DOCKER_INVENTORY_UNAVAILABLE'];assert.equal(compareInventory(baseline,missing).status,'unverified');
});
test('log export is an allowlist rather than raw message/command/env output',()=>{
  const marker='SYNTHETIC_PASSWORD_OR_TOKEN_DO_NOT_EMIT';const value=safeLogLine(JSON.stringify({atUtc:'2026-12-02T00:00:00Z',event:'power_tool.workstation.starting',code:'WORKER_SILENT',message:marker,commandLine:'node --password='+marker,env:{PT_WORKER_KEY:marker},body:marker}));
  assert.equal(value.code,'WORKER_SILENT');assert.ok(!JSON.stringify(value).includes(marker));assert.equal(safeLogLine('password='+marker),null);assert.equal(safeCode({code:'secret value containing spaces'}),'CHECK_FAILED');
});
