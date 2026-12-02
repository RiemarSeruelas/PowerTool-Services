import {readFile,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const imageRoot=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
export async function verifyImage(root=imageRoot,{source=false}={}){
  const manifest=JSON.parse(await readFile(path.join(root,'docker-worker/WORKER-IMAGE-MANIFEST.json'),'utf8'));
  if(manifest.format!==1||!manifest.files.length)throw Error('IMAGE_MANIFEST_INVALID');
  const seen=new Set();
  for(const item of manifest.files){
    const name=source?item.sourcePath:item.imagePath,full=path.resolve(root,name);
    if(seen.has(item.imagePath)||!full.startsWith(path.resolve(root)+path.sep)||(await lstat(full)).isSymbolicLink())throw Error('IMAGE_SOURCE_PATH_REJECTED');
    seen.add(item.imagePath);
    if(createHash('sha256').update(await readFile(full)).digest('hex')!==item.sha256)throw Error('IMAGE_SOURCE_HASH_MISMATCH');
  }
  return {status:'image-source-verified',files:seen.size};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log(JSON.stringify(await verifyImage(imageRoot,{source:process.argv.includes('--source')})));}
  catch{console.error('{"status":"failed","code":"IMAGE_SOURCE_VERIFICATION_FAILED"}');process.exitCode=1;}
}
