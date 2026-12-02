// Explicitly read-only; does not start the worker or claim/register/renew a job.
import {configuration,installPrivateConfig} from './config.mjs';
import {verifyImage} from './verify-image.mjs';
import {checkDatabase,probeHttps} from '../ops/workstation-check.mjs';
import {safeCode} from '../ops/workstation-config.mjs';
let pool;
try{
  await verifyImage();const {env}=await configuration();await installPrivateConfig(env);
  const report={status:'configuration-passed',workerStarted:false,jobClaimsMade:0,mutationsPerformed:false,node:process.versions.node,tlsVerification:true};
  if(process.argv.includes('--network')){
    report.https={live:await probeHttps(new URL('health/live',env.PUBLIC_APP_URL),{extraCaFile:env.NODE_EXTRA_CA_CERTS}),ready:await probeHttps(new URL('health/ready',env.PUBLIC_APP_URL),{extraCaFile:env.NODE_EXTRA_CA_CERTS})};
    if(report.https.live.httpStatus!==200||![200,503].includes(report.https.ready.httpStatus))report.status='blocked';
  }
  if(process.argv.includes('--database')){
    const {companyPool}=await import('../worker/executor.mjs');pool=companyPool(env);
    report.database=await checkDatabase(pool);if(report.database.status!=='passed')report.status='blocked';
  }
  report.activation='NO-GO without signed-off workstation, backup/restore, pending-operation, scope and authentication checks.';
  console.log(JSON.stringify(report));if(report.status==='blocked')process.exitCode=1;
}catch(error){console.error(JSON.stringify({status:'failed',code:safeCode(error),workerStarted:false}));process.exitCode=1;}
finally{if(pool)await pool.end().catch(()=>{});}
