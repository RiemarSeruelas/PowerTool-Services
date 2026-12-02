import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
export function compareInventory(before,after){
  const changed=[],unknown=[];
  for(const name of ['DOCKER_INVENTORY_UNAVAILABLE','WINDOWS_PROCESS_SERVICE_DISCOVERY_UNAVAILABLE','SCHEDULED_TASK_DISCOVERY_UNAVAILABLE'])if([...(before.warnings||[]),...(after.warnings||[])].includes(name))unknown.push(name);
  const ptOnly=name=>String(name||'').replace(/^\//,'')==='PowerTool5Worker';
  for(const section of ['containers','services','tasks']){
    const a=(before[section]||[]).filter(x=>!ptOnly(x.name)),b=(after[section]||[]).filter(x=>!ptOnly(x.name));
    for(const old of a){const current=b.find(x=>x.name===old.name);const fields=section==='containers'?['id','image','status','startedAt','pid','restarts','oomKilled','composeFilesSha256','environmentNames','mounts','networkNames']:section==='services'?['state','startMode','commandSha256']:['state','actions'];
      if(!current||fields.some(key=>JSON.stringify(old[key])!==JSON.stringify(current[key])))changed.push({section,name:old.name});}
    for(const item of b)if(!a.some(x=>x.name===item.name))changed.push({section,name:item.name,reason:'unexpected-new-component'});
  }
  const workers=(before.nodeProcesses||[]).filter(x=>x.mentionsDockFlow);
  if(!workers.length)unknown.push('EXISTING_DOCKFLOW_WORKER_NOT_IDENTIFIED');
  for(const old of workers)if(!(after.nodeProcesses||[]).some(x=>x.pid===old.pid&&x.commandSha256===old.commandSha256))changed.push({section:'dockflow-worker',reason:'pid-or-command-identity-changed'});
  return {status:changed.length?'changed':unknown.length?'unverified':'inventory-identities-unchanged',changed,unknown,limitation:'Does not prove data/latency unchanged, identify a worker hidden inside a container, or verify actual running source solely from a supplied folder.',productionActionsPerformed:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{const result=compareInventory(JSON.parse(await readFile(process.argv[2],'utf8')),JSON.parse(await readFile(process.argv[3],'utf8')));await writeFile(process.argv[4],JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({status:result.status}));if(result.status!=='inventory-identities-unchanged')process.exitCode=1;}catch{console.error('{"status":"failed","code":"PRIVATE_INVENTORY_COMPARISON_FAILED"}');process.exitCode=1;}}
