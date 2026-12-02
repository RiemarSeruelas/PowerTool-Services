// Launch the supplied Candidate 3 worker, not a new transport.
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {loadWorkerEnv,safeCode,privateEnvOutsideRelease} from './workstation-config.mjs';
import {verifyWorkerSource,root} from './verify-worker-source.mjs';
const index=process.argv.indexOf('--env');
try{
  if(index<0||!process.argv[index+1])throw Object.assign(new Error(),{code:'PRIVATE_ENV_REQUIRED'});
  const privateFile=path.resolve(process.argv[index+1]);
  if(!privateEnvOutsideRelease(privateFile,root))throw Object.assign(new Error(),{code:'PRIVATE_ENV_MUST_BE_OUTSIDE_RELEASE'});
  const {env,summary}=await loadWorkerEnv(privateFile,{allowLocalDatabaseWithoutTls:process.argv.includes('--allow-local-db-no-tls')});
  await verifyWorkerSource();
  if(process.argv.includes('--check-config'))console.log(JSON.stringify({status:'configuration-and-source-verified',atUtc:new Date().toISOString(),...summary}));
  else{
    // NODE_EXTRA_CA_CERTS is normally read only at process startup. Our private
    // env is loaded here, so append its CA to this dedicated process's trust
    // before the unchanged worker makes its first fetch. Verification stays on.
    if(env.NODE_EXTRA_CA_CERTS)setDefaultCACertificates([...getCACertificates('default'),await readFile(env.NODE_EXTRA_CA_CERTS,'utf8')]);
    Object.assign(process.env,env);process.env.DOTENV_CONFIG_PATH=privateFile;
    console.log(JSON.stringify({event:'power_tool.workstation.starting',atUtc:new Date().toISOString(),node:process.versions.node,workerId:summary.workerId,poolMax:2,concurrency:1}));
    const {startWorker}=await import('../worker/main.mjs');await startWorker(process.env);
  }
}catch(error){console.error(JSON.stringify({status:'failed',atUtc:new Date().toISOString(),code:safeCode(error)}));process.exitCode=1;}
