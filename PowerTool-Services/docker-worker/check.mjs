// Read-only. No worker start, heartbeat, job claim, migration or business write.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {configuration,installPrivateConfig,privateFile} from './config.mjs';
import {verifyImage} from './verify-image.mjs';
import {checkDatabase,probeHttps} from '../ops/workstation-check.mjs';
import {safeCode} from '../ops/workstation-config.mjs';
export async function runDockerChecks({file=privateFile,network=false,database=false,poolFactory,probe=probeHttps}={}){
  let pool;
  try{
    const {env,summary}=await configuration(file);await installPrivateConfig(env);
    const report={status:'configuration-passed',workerStarted:false,jobClaimsMade:0,mutationsPerformed:false,node:process.versions.node,
      bridgeHttpsVerification:true,databaseSsl:summary.databaseTls,databaseTlsVerification:summary.databaseTls==='require',databasePrivateNetworkApproved:summary.databasePrivateNetworkApproved};
    if(network){
      report.https={live:await probe(new URL('health/live',env.PUBLIC_APP_URL),{extraCaFile:env.NODE_EXTRA_CA_CERTS}),ready:await probe(new URL('health/ready',env.PUBLIC_APP_URL),{extraCaFile:env.NODE_EXTRA_CA_CERTS})};
      if(report.https.live.httpStatus!==200||![200,503].includes(report.https.ready.httpStatus))report.status='blocked';
    }
    if(database){
      if(!poolFactory){const {companyPool}=await import('../worker/executor.mjs');poolFactory=companyPool;}
      pool=poolFactory(env);report.database=await checkDatabase(pool);if(report.database.status!=='passed')report.status='blocked';
    }
    report.activation='NO-GO without company transport-policy approval, workstation/backup/restore/pending-operation checks and operator sign-off.';
    return report;
  }catch(error){return {status:'failed',code:safeCode(error),workerStarted:false,jobClaimsMade:0,mutationsPerformed:false};}
  finally{if(pool)await pool.end().catch(()=>{});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    await verifyImage();const report=await runDockerChecks({network:process.argv.includes('--network'),database:process.argv.includes('--database')});
    console.log(JSON.stringify(report));if(report.status!=='configuration-passed')process.exitCode=1;
  }catch(error){console.error(JSON.stringify({status:'failed',code:safeCode(error),workerStarted:false}));process.exitCode=1;}
}
