import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {loadWorkerEnv,problem,validateDatabaseTransport,privateEnvOutsideRelease} from '../ops/workstation-config.mjs';
import {imageRoot} from './verify-image.mjs';
export const privateFile='/run/secrets/worker.env';
export async function configuration(file=privateFile){
  if(!privateEnvOutsideRelease(file,imageRoot))throw problem('PRIVATE_ENV_MUST_BE_OUTSIDE_RELEASE');
  const result=await loadWorkerEnv(file);
  validateDockerEnv(result.env);return result;
}
export function validateDockerEnv(env){
  if(env.PT_WORKER_BRIDGE_URL!=='https://dockflow.myvnc.com/power-tool/api/bridge/'||env.PUBLIC_APP_URL!=='https://dockflow.myvnc.com/power-tool/')throw problem('APPROVED_BRIDGE_REQUIRED');
  validateDatabaseTransport(env);
  if(Number(env.PT_DB_PORT||5432)!==5432)throw problem('APPROVED_DATABASE_PORT_REQUIRED');
  // The approved private address is supplied only in worker.env, never baked in.
  for(const name of [...(env.PT_DB_SSL==='require'?['PT_DB_CA_FILE']:[]),'NODE_EXTRA_CA_CERTS'])if(env[name]){
    const resolved=path.posix.resolve(env[name]);
    if(!resolved.startsWith('/run/company-ca/')||resolved!==env[name])throw problem('CONTAINER_CA_PATH_REQUIRED');
  }
  if(env.PT_DB_SSL==='require'&&!env.PT_DB_CA_FILE)throw problem('APPROVED_DATABASE_CA_REQUIRED');
  return true;
}
export async function installPrivateConfig(env,file=privateFile){
  if(env.NODE_EXTRA_CA_CERTS)setDefaultCACertificates([...getCACertificates('default'),await readFile(env.NODE_EXTRA_CA_CERTS,'utf8')]);
  Object.assign(process.env,env);
  process.env.DOTENV_CONFIG_PATH=file;
}
