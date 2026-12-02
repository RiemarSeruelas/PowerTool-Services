import {readFile,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
// Integrity verification must work before npm ci; use Node built-ins only.
const problem=code=>Object.assign(new Error(code),{code});
export const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
export async function verifyWorkerSource(directory=root){
  const manifest=JSON.parse(await readFile(path.join(directory,'FILE-MANIFEST.json'),'utf8'));
  for(const item of manifest.files){
    const file=path.resolve(directory,item.path);
    if(!file.startsWith(path.resolve(directory)+path.sep)||(await lstat(file)).isSymbolicLink())throw problem('SOURCE_PATH_REJECTED');
    if(createHash('sha256').update(await readFile(file)).digest('hex')!==item.sha256)throw problem('SOURCE_HASH_MISMATCH');
  }
  try{await lstat(path.join(directory,'.env'));throw problem('PROJECT_ENV_REJECTED');}catch(error){if(error.code!=='ENOENT')throw error;}
  return {status:'passed',files:manifest.files.length};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1]))verifyWorkerSource().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('{"status":"failed","code":"SOURCE_VERIFICATION_FAILED"}');process.exitCode=1;});
