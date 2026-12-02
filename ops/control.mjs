// Monitor-only maintenance controls. Default is read-only status. Keys come from a private env.
import {writeFile} from 'node:fs/promises';
const command=process.argv[2]||'status',url=process.env.PT_MONITOR_URL;
if(!url||!process.env.PT_MONITOR_KEY)throw new Error('Set PT_MONITOR_URL and PT_MONITOR_KEY privately.');
const target=new URL(url);if(target.protocol!=='https:'&&!(target.hostname==='127.0.0.1'&&process.env.PT_ALLOW_LOCAL_HTTP==='true'))throw new Error('Monitor HTTPS required');
if(!['status','pause','resume'].includes(command))throw new Error('Use status, pause or resume');
const endpoint=command==='status'?'api/bridge/status':null;
if(!endpoint)throw new Error('Pause/resume is internal-only: use the documented bridge-local command, never a public control endpoint.');
const r=await fetch(new URL(endpoint,target),{headers:{Authorization:'Bearer '+process.env.PT_MONITOR_KEY},signal:AbortSignal.timeout(5000)});const result=await r.json();if(!r.ok)throw new Error(result.code||'Status unavailable');process.stdout.write(JSON.stringify(result,null,2)+'\n');
