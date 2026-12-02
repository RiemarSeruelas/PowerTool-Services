import {randomBytes} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
const file=process.argv[2];if(!file||!path.isAbsolute(file))throw new Error('Supply an absolute private path outside the repository.');
if(path.resolve(file).startsWith(process.cwd()+path.sep))throw new Error('Keep generated secrets outside the Git project.');
await mkdir(path.dirname(file),{recursive:true,mode:0o700});
const values=Object.fromEntries(['PT_APP_KEY','PT_WORKER_KEY','PT_MONITOR_KEY','PT_SESSION_KEY','PT_QUEUE_DATA_KEY'].map(k=>[k,randomBytes(32).toString('hex')]));
await writeFile(file,'PT_IMAGE_TAG=5.0.0-candidate.1\nPT_BIND_PORT=5057\nPUBLIC_APP_URL=https://YOUR_APPROVED_HOST/power-tool/\nPT_WORKER_ID=power-tool-worker\n'+Object.entries(values).map(([k,v])=>k+'='+v).join('\n')+'\n',{mode:0o600,flag:'wx'});
process.stdout.write('Private environment created. Set the approved public URL; distribute only the worker key to the workstation.\n');
