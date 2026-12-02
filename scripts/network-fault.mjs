import {processes} from '../tests/fixtures/process-stack.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {delay} from '../shared/protocol.mjs';
const out=path.resolve(process.argv[2]||'evidence/network-fault');await mkdir(out,{recursive:true,mode:0o700});let s;
const result={status:'running',syntheticOnly:true,productionChanged:false};
try{
 s=await processes({items:20,requests:20,out,networkControl:true});const workerPid=s.children.worker.pid;
 const before=s.networkAttempts(),at=Date.now();s.setWorkerNetwork(false);await delay(60500);const health=await fetch(s.base+'/power-tool/health/ready'),body=await health.json();assert.equal(health.status,503);assert.equal(body.reasonCode,'WORKER_SILENT');assert.equal((await fetch(s.base+'/power-tool/health/live')).status,200);
 const attempts=s.networkAttempts()-before;assert.ok(attempts<=35,'Retry amplification during outage');assert.equal(s.children.worker.exitCode,null);assert.equal(s.children.worker.pid,workerPid);
 s.setWorkerNetwork(true);await s.waitReady();result.status='passed';result.actualOutageSeconds=(Date.now()-at)/1000;result.connectionAttempts=attempts;result.sameWorkerProcess=true;result.checks=['actual 60s relay connection cut','worker remains running with bounded exponential jitter retries','liveness independent and readiness degraded','automatic recovery after connection returns'];
}catch(e){result.status='failed';result.error={message:e.message,code:e.code};process.exitCode=1;}
finally{await s?.close();await writeFile(out+'/network-result.json',JSON.stringify(result,null,2));process.stdout.write('Network report: '+out+'/network-result.json\n');}
