// Optional log-only monitoring adapter. No email, chat message or production action is sent.
import {delay} from '../shared/protocol.mjs';
const root=new URL(process.env.PT_MONITOR_URL||'https://INVALID/'),key=process.env.PT_MONITOR_KEY;
if(!key||root.hostname==='invalid'||root.protocol!=='https:'&&!(root.hostname==='127.0.0.1'&&process.env.PT_ALLOW_LOCAL_HTTP==='true'))throw new Error('Set a private monitor key and approved HTTPS /power-tool/ URL.');
let stop=false,unavailable=0,last={};process.on('SIGINT',()=>stop=true);process.on('SIGTERM',()=>stop=true);
while(!stop){
 const time=Date.now(),alerts=[];let queue;
 try{
  const response=await fetch(new URL('api/bridge/status',root),{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(5000)});if(!response.ok)throw new Error('Monitor HTTP '+response.status);queue=await response.json();alerts.push(...queue.alerts);
  const ready=await fetch(new URL('health/ready',root),{signal:AbortSignal.timeout(5000)});unavailable=ready.ok?0:unavailable+1;
  if(unavailable>=3)alerts.push('REPEATED_503_OR_DEPENDENCY_FAILURE');
 }catch{unavailable++;if(unavailable>=3)alerts.push('PROLONGED_POWER_TOOL_CONNECTION_FAILURE');}
 for(const code of new Set(alerts))if(time-(last[code]||0)>120000){last[code]=time;process.stdout.write(JSON.stringify({event:'power_tool.alert',severity:'warning',code,at:new Date(time).toISOString(),pending:queue?.counts.pending||0,leased:queue?.counts.leased||0,oldestAgeMs:queue?.capacity.oldestAgeMs||null})+'\n');}
 await delay(10000);
}
