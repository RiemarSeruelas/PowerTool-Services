// Actual supplied Worker + new entrypoint, native PG16 and temporary trusted HTTPS.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:https';
import {mkdtemp,readFile,writeFile,rm,open} from 'node:fs/promises';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Pool} from 'pg';
import {randomUUID,createHash} from 'node:crypto';
import {processes,root} from '../fixtures/process-stack.mjs';
import {seedCompany} from '../fixtures/company.mjs';
import {client} from '../fixtures/stack.mjs';
import {delay} from '../../shared/protocol.mjs';
import {probeHttps,checkDatabase} from '../../ops/workstation-check.mjs';
const call=promisify(execFile);
test('workstation entrypoint: trusted TLS/auth, native DB/read-only check, one lost-ack write, restart and outage recovery', {timeout:100000},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pt5-company-handshake-'));let stack,db,tlsServer,child;const paths=[],statuses=[];let dropAck=false,dropped=0,networkDown=false;
  const stop=async()=>{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}child=null;};
  const until=async fn=>{for(let i=0;i<240;i++){if(await fn())return;await delay(100);}throw new Error('Synthetic handshake condition timed out');};
  try{
    stack=await processes({items:10,requests:10});await stack.stop('worker');
    await stack.company.pool.query('CREATE DATABASE confirmation_powertool_machine');db=new Pool({...stack.company.config,database:'confirmation_powertool_machine'});db.on('error',()=>{});await seedCompany(db,{items:10,requests:10});
    const readonly=await checkDatabase(db);assert.equal(readonly.status,'passed',JSON.stringify(readonly));assert.equal(readonly.readOnlyTransaction,true);
    const tempCert=dir+'/tls.crt',tempKey=dir+'/tls.key';await call('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-days','1','-nodes','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',tempKey,'-out',tempCert],{maxBuffer:65536});
    tlsServer=createServer({key:await readFile(tempKey),cert:await readFile(tempCert)},async(req,res)=>{
      paths.push(req.url);if(networkDown){req.resume();res.writeHead(503,{'Content-Type':'application/json'});return res.end('{"code":"SYNTHETIC_OUTAGE"}');}
      try{const upstream=await fetch(new URL(req.url,stack.base),{method:req.method,headers:{Authorization:req.headers.authorization||'','Content-Type':'application/json'},body:['GET','HEAD'].includes(req.method)?undefined:req,duplex:'half',signal:AbortSignal.timeout(10000)});statuses.push(upstream.status);const body=Buffer.from(await upstream.arrayBuffer());if(dropAck&&/\/result$/.test(req.url)&&upstream.ok){dropAck=false;dropped++;res.writeHead(503,{'Content-Type':'application/json'});res.end('{"code":"SYNTHETIC_LOST_ACK"}');}else{res.writeHead(upstream.status,{'Content-Type':'application/json'});res.end(body);}}catch{res.writeHead(503,{'Content-Type':'application/json'});res.end('{"code":"SYNTHETIC_PROXY_UNAVAILABLE"}');}
    });await new Promise(r=>tlsServer.listen(0,'127.0.0.1',r));const origin='https://127.0.0.1:'+tlsServer.address().port;
    assert.equal((await probeHttps(origin+'/power-tool/health/live',{extraCaFile:tempCert})).httpStatus,200);
    assert.equal((await probeHttps(origin+'/power-tool/health/live')).status,'failed','Untrusted TLS must not be silently accepted');
    const env={PT_WORKER_BRIDGE_URL:origin+'/power-tool/api/bridge/',PT_WORKER_KEY:stack.keys.worker,PT_WORKER_ID:'power-tool-worker',PT_WORKER_POLL_MS:'100',PUBLIC_APP_URL:origin+'/power-tool/',PT_DB_HOST:'127.0.0.1',PT_DB_PORT:String(stack.company.port),PT_DB_DATABASE:'confirmation_powertool_machine',PT_DB_USER:stack.company.config.user,PT_DB_PASSWORD:stack.company.config.password,PT_DB_SSL:'disable',NODE_EXTRA_CA_CERTS:tempCert};
    const privateEnv=dir+'/worker.env';
    const launch=async key=>{await writeFile(privateEnv,Object.entries({...env,PT_WORKER_KEY:key}).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n'),{mode:0o600});const log=await open(dir+'/worker.log','a',0o600);const inherited=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^PT_|^NODE_OPTIONS$|^NODE_EXTRA_CA_CERTS$|^COMPANY_|^PG|^DB_/.test(k)));child=spawn(process.execPath,['--max-old-space-size=256','ops/worker-entry.mjs','--env',privateEnv,'--allow-local-db-no-tls'],{cwd:root,env:inherited,stdio:['ignore',log.fd,log.fd]});await log.close();};
    await launch('wrong-synthetic-scoped-key-'.repeat(2));await until(async()=>statuses.includes(401));await stop();
    await launch(stack.keys.worker);await until(async()=>{const r=await fetch(stack.base+'/power-tool/health/ready');return r.status===200&&paths.some(x=>x.includes('/v1/worker/heartbeat'));});
    const api=client(stack.base);assert.equal((await api('/auth/login','POST',{username:'test-admin',password:'synthetic-admin-password-5'})).status,200);
    const category=(await api('/categories')).body.find(x=>x.id==='cat-portable-tool');assert.equal((await api('/categories/'+category.id,'PUT',{...category,reviewQuestions:[]})).status,200);
    const operationId=randomUUID(),body={itemName:'Workstation synthetic drill',site:'Dressings',submittedBy:'Synthetic fixture',categoryId:category.id,detailValues:{}};dropAck=true;
    const saved=await api('/requests','POST',body,operationId);assert.equal(saved.status,201,JSON.stringify(saved.body));await until(async()=>dropped===1);
    const approved=await api('/requests/'+saved.body.id+'/approve','POST',{role:'admin',specificCriteriaId:'angle-grinder',reviewAnswers:{},expiresAt:'2030-12-31'});assert.equal(approved.status,201,JSON.stringify(approved.body));const item=approved.body.item;
    assert.equal((await api('/items/qr/'+item.qrId)).body.id,item.id);
    assert.equal((await api('/items/'+item.id+'/renew','POST',{role:'admin',expiresAt:'2031-12-31',reviewAnswers:{}})).status,409,'Existing policy rejects renewal of a currently valid tool');
    assert.equal((await api('/items/'+item.id,'PATCH',{expiresAt:'2020-01-01'})).status,200);
    assert.equal((await api('/items/'+item.id+'/renew','POST',{role:'admin',expiresAt:'2031-12-31',reviewAnswers:{}})).status,200);
    assert.equal((await api('/usage/visit','POST',{sessionId:'synthetic-workstation-visit',path:'/power-tool/'})).status,200);
    await stop();await launch(stack.keys.worker);await until(async()=>(await fetch(stack.base+'/power-tool/health/ready')).status===200);
    assert.equal((await api('/requests','POST',body,operationId)).body.id,saved.body.id);
    assert.equal((await db.query('SELECT count(*)::integer AS n FROM power_tool_pipeline.operation_receipts WHERE operation_id=$1',[operationId])).rows[0].n,1);
    assert.equal((await db.query("SELECT count(*)::integer AS n FROM power_tool_pipeline.audit_events WHERE operation_id=$1 AND event_key='operation'",[operationId])).rows[0].n,1);
    const outageCalls=paths.length;networkDown=true;await delay(2200);assert.ok(paths.length-outageCalls<=12,'Network recovery must not busy-loop');assert.equal(child.exitCode,null);networkDown=false;await until(async()=>(await fetch(stack.base+'/power-tool/health/ready')).status===200);
    await stack.company.stopCluster();await until(async()=>{const r=await fetch(stack.base+'/power-tool/health/ready');return r.status===503;});assert.equal((await fetch(stack.base+'/power-tool/health/live')).status,200);
    assert.equal((await api('/requests','POST',{...body,itemName:'Must not fake-save during DB outage'})).status,503);
    await stack.company.pg.start();await until(async()=>(await fetch(stack.base+'/power-tool/health/ready')).status===200);
    assert.equal((await api('/v5/summary')).status,200);
    assert.ok(paths.every(x=>x.startsWith('/power-tool/')),'No worker request may use DockFlow legacy endpoints');
    const rows=(await db.query('SELECT count(*)::integer AS n FROM power_tool.power_tool_requests')).rows[0].n;assert.equal(rows,11);
    const fixtureReport={status:'passed',syntheticOnly:true,productionContacted:false,sourceWorkerTransportModified:false,postgresVersion:stack.company.version,checks:['new workstation launcher with existing Candidate3 Worker','trusted HTTPS and untrusted-certificate refusal','private-env CA loaded without inherited NODE_EXTRA_CA_CERTS','wrong scoped key401','worker heartbeat/DB readiness','read-only schema/grants/count check','sign-in/category/register/approve/QR/renew/usage','lost result acknowledgement without duplicate','worker process restart and one receipt/audit','brief synthetic network outage','native DB down: liveness remains, writes rejected; reconnect','no DockFlow bridge paths'],realWindowsTaskExecution:false,realCompanyRestore:false};
    const destination=process.env.PT_WORKSTATION_TEST_REPORT;if(destination)await writeFile(destination,JSON.stringify(fixtureReport,null,2)+'\n');
  }finally{await stop();if(tlsServer)await new Promise(r=>tlsServer.close(r));await db?.end();await stack?.close();await rm(dir,{recursive:true,force:true});}
});
