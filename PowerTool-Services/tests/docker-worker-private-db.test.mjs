import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {configuration,validateDockerEnv} from '../docker-worker/config.mjs';
import {runDockerChecks} from '../docker-worker/check.mjs';
import {validateWorkerEnv,parseWorkerEnv} from '../ops/workstation-config.mjs';
import {imageRoot} from '../docker-worker/verify-image.mjs';
import {companyPool} from '../worker/executor.mjs';
import {nativeCompany} from './fixtures/native.mjs';
import {seedCompany} from './fixtures/company.mjs';

// Deliberately synthetic private address. Nothing connects to it in these tests.
const approved=()=>({PT_WORKER_BRIDGE_URL:'https://dockflow.myvnc.com/power-tool/api/bridge/',PUBLIC_APP_URL:'https://dockflow.myvnc.com/power-tool/',PT_WORKER_ID:'power-tool-worker',PT_WORKER_KEY:'synthetic-worker-key-'.repeat(3),PT_DB_HOST:'10.20.30.40',PT_DB_PORT:'5432',PT_DB_DATABASE:'confirmation_powertool_machine',PT_DB_USER:'synthetic-user',PT_DB_PASSWORD:'synthetic-password',PT_DB_SSL:'disable',PT_DB_PRIVATE_NETWORK_APPROVED:'true',PT_DB_APPROVED_PRIVATE_ENDPOINT:'10.20.30.40:5432'});
const privateEnv=async(env,action)=>{const dir=await mkdtemp(path.join(os.tmpdir(),'pt-private-db-'));const file=path.join(dir,'worker.env');try{await writeFile(file,Object.entries(env).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n'),{mode:0o600});return await action(file);}finally{await rm(dir,{recursive:true,force:true});}};

test('Approved private Config and preflight configuration need no PostgreSQL PEM; stale DB CA is not read',async()=>{
  for(const extra of [{},{PT_DB_CA_FILE:'/run/company-ca/nonexistent-postgres-ca.pem'}])await privateEnv({...approved(),...extra},async file=>{
    const {env,summary}=await configuration(file);assert.equal(summary.databasePrivateNetworkApproved,true);assert.equal(summary.databaseTls,'disable');
    const pool=companyPool(env);assert.equal(pool.options.ssl,false);assert.equal(pool.options.max,2);await pool.end();
    const report=await runDockerChecks({file});assert.equal(report.status,'configuration-passed');assert.equal(report.databaseTlsVerification,false);assert.equal(report.bridgeHttpsVerification,true);assert.equal(report.workerStarted,false);assert.equal(report.jobClaimsMade,0);
    const text=JSON.stringify(report);for(const value of [env.PT_DB_PASSWORD,env.PT_WORKER_KEY,env.PT_DB_USER,env.PT_DB_HOST])assert.equal(text.includes(value),false);
  });
});
test('Private mode requires explicit policy approval and an exact private endpoint, never a silent default',()=>{
  for(const change of [{PT_DB_SSL:undefined},{PT_DB_SSL:'false'},{PT_DB_SSL:'prefer'},{PT_DB_PRIVATE_NETWORK_APPROVED:undefined},{PT_DB_PRIVATE_NETWORK_APPROVED:'false'},{PT_DB_PRIVATE_NETWORK_APPROVED:'1'},{PT_DB_APPROVED_PRIVATE_ENDPOINT:undefined},{PT_DB_APPROVED_PRIVATE_ENDPOINT:'10.20.30.41:5432'},{PT_DB_PORT:'5433'}])assert.throws(()=>validateWorkerEnv({...approved(),...change},{inherited:{}}));
  for(const host of ['198.51.100.22','8.8.8.8','172.15.1.1','172.32.1.1','192.167.1.1','127.0.0.1','169.254.1.1','localhost','approved.company.invalid','::1','fd00::1'])assert.throws(()=>validateWorkerEnv({...approved(),PT_DB_HOST:host,PT_DB_APPROVED_PRIVATE_ENDPOINT:host+':5432'},{inherited:{}}));
  for(const host of ['10.1.2.3','172.16.1.2','172.31.1.2','192.168.1.2'])assert.equal(validateWorkerEnv({...approved(),PT_DB_HOST:host,PT_DB_APPROVED_PRIVATE_ENDPOINT:host+':5432'},{inherited:{}}).databasePrivateNetworkApproved,true);
});
test('Verified PostgreSQL TLS is preserved, including mandatory Docker CA validation',async()=>{
  const tls={...approved(),PT_DB_SSL:'require'};assert.equal(validateWorkerEnv({...tls,PT_DB_HOST:'tls.company.invalid'},{inherited:{}}).databaseTls,'require');
  await privateEnv(tls,file=>assert.rejects(configuration(file),{code:'APPROVED_DATABASE_CA_REQUIRED'}));
  await privateEnv({...tls,PT_DB_CA_FILE:'/run/company-ca/missing.pem'},file=>assert.rejects(configuration(file),{code:'DB_CA_FILE_UNAVAILABLE'}));
  assert.throws(()=>validateDockerEnv({...tls,PT_DB_CA_FILE:'/app/ca.pem'}),{code:'CONTAINER_CA_PATH_REQUIRED'});
});
test('Database non-TLS never bypasses HTTPS trust, route, worker authentication or identity guards',async()=>{
  for(const change of [{PT_WORKER_BRIDGE_URL:'http://dockflow.myvnc.com/power-tool/api/bridge/'},{PUBLIC_APP_URL:'https://other.invalid/power-tool/'},{PT_WORKER_KEY:''},{PT_DB_DATABASE:'other'},{PT_WORKER_ID:'another-worker'}])assert.throws(()=>validateWorkerEnv({...approved(),...change},{inherited:{}}));
  assert.throws(()=>validateWorkerEnv(approved(),{inherited:{NODE_TLS_REJECT_UNAUTHORIZED:'0'}}),{code:'TLS_BYPASS_REJECTED'});
  assert.throws(()=>validateDockerEnv({...approved(),PT_WORKER_BRIDGE_URL:'https://other.invalid/power-tool/api/bridge/'}),{code:'APPROVED_BRIDGE_REQUIRED'});
  await privateEnv({...approved(),NODE_EXTRA_CA_CERTS:'/run/company-ca/missing-https.pem'},file=>assert.rejects(configuration(file),{code:'HTTPS_CA_FILE_UNAVAILABLE'}));
  await assert.rejects(configuration(path.join(imageRoot,'worker.env')),{code:'PRIVATE_ENV_MUST_BE_OUTSIDE_RELEASE'});
  assert.throws(()=>parseWorkerEnv('PT_DB_SSL=disable\nNODE_TLS_REJECT_UNAUTHORIZED=0'),{code:'WORKER_ENV_NAME_REJECTED'});
});
test('Read-only Docker preflight succeeds without PEM and reports missing schemas; native synthetic PG only', {timeout:45000},async()=>{
  const fixture=await nativeCompany({items:1,requests:1});let seed;
  try{
    await fixture.pool.query('CREATE DATABASE confirmation_powertool_machine');
    const config={...fixture.config,database:'confirmation_powertool_machine',ssl:false};seed=new Pool(config);await seedCompany(seed,{items:2,requests:1});
    const fingerprint=async()=>JSON.stringify((await seed.query("SELECT id,md5(record::text) AS hash FROM power_tool.power_tool_items ORDER BY id")).rows);
    const before=await fingerprint();const queries=[];
    await privateEnv(approved(),async file=>{
      const factory=()=>{const p=new Pool(config),connect=p.connect.bind(p);p.connect=async()=>{const c=await connect(),q=c.query.bind(c);c.query=(text,...args)=>{queries.push(text);return q(text,...args);};return c;};return p;};
      // Endpoint substitution exists only in this local test, never a CLI option.
      const probe=async url=>({httpStatus:url.pathname.endsWith('/ready')?503:200,status:'passed'});
      const report=await runDockerChecks({file,network:true,database:true,poolFactory:factory,probe});
      assert.equal(report.status,'configuration-passed');assert.equal(report.database.status,'passed');assert.equal(report.database.readOnlyTransaction,true);assert.equal(report.databaseSsl,'disable');assert.equal(report.bridgeHttpsVerification,true);assert.equal(report.jobClaimsMade,0);
      assert.ok(queries.includes('BEGIN READ ONLY'));assert.ok(queries.every(s=>/^(SELECT|BEGIN READ ONLY|SET LOCAL|ROLLBACK)/.test(s)));assert.equal(await fingerprint(),before);
      await seed.query('ALTER SCHEMA power_tool_pipeline RENAME TO synthetic_hidden_pipeline');
      const blocked=await runDockerChecks({file,database:true,poolFactory:factory});assert.equal(blocked.status,'blocked');assert.equal(blocked.database.code,'SCHEMA_OR_MINIMUM_GRANTS_REVIEW_REQUIRED');assert.equal(blocked.mutationsPerformed,false);
    });
  }finally{if(seed)await seed.end();await fixture.close();}
});
