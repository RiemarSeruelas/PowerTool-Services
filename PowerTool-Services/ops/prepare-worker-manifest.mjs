// Maintainer command after reviewed code changes; never run against private files.
import {readdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url))),files=[];
for(const folder of ['worker','shared','server','docker-worker'])for(const name of (await readdir(path.join(root,folder))).sort()){
  if(/\.(?:js|mjs)$/.test(name))files.push({sourcePath:folder+'/'+name,imagePath:folder+'/'+name});
}
for(const name of ['package.json','package-lock.json'])files.push({sourcePath:'docker-worker/'+name,imagePath:name});
for(const name of ['workstation-config.mjs','workstation-check.mjs'])files.push({sourcePath:'ops/'+name,imagePath:'ops/'+name});
for(const file of files)file.sha256=createHash('sha256').update(await readFile(path.join(root,file.sourcePath))).digest('hex');
files.sort((a,b)=>a.imagePath.localeCompare(b.imagePath));
await writeFile(path.join(root,'docker-worker/WORKER-IMAGE-MANIFEST.json'),JSON.stringify({format:1,release:'5.0.0-worker-docker.3',files},null,2)+'\n');
const contextFiles=[...new Set([...files.map(f=>f.sourcePath),'docker-worker/WORKER-IMAGE-MANIFEST.json','Dockerfile.worker','Dockerfile.worker.dockerignore'])].sort();
const directories=[...new Set(contextFiles.filter(f=>f.includes('/')).map(f=>f.split('/')[0]))].sort();
await writeFile(path.join(root,'Dockerfile.worker.dockerignore'),'# Generated exact build-context allowlist. Unknown files and private settings stay out.\n**\n'+directories.map(f=>'!'+f+'/\n'+f+'/**').join('\n')+'\n'+contextFiles.map(f=>'!'+f).join('\n')+'\n');
console.log(JSON.stringify({status:'worker-image-manifest-written',files:files.length}));
