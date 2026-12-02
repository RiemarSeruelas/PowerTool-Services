// Accept private logs on stdin; export only explicitly safe structured fields.
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export function safeLogLine(line){
  let r;try{r=JSON.parse(line);}catch{return null;}
  const out={};
  for(const key of ['atUtc','timestamp'])if(typeof r[key]==='string'&&/^\d{4}-\d\d-\d\dT[0-9:.]+Z$/.test(r[key]))out[key]=r[key];
  for(const key of ['code','reason'])if(typeof r[key]==='string'&&/^[A-Z0-9_]{2,70}$/.test(r[key]))out[key]=r[key];
  if(['database','worker','api','bridge','lease','authentication','authorization','validation','configuration'].includes(r.stage))out.stage=r.stage;
  if(typeof r.event==='string'&&/^(power_tool|service|request|connection|initialization)\.[a-z_.]{1,70}$/.test(r.event))out.event=r.event;
  for(const key of ['jobId','correlationId','requestId'])if(typeof r[key]==='string'&&/^[a-f0-9-]{36}$/.test(r[key]))out[key]=r[key];
  for(const key of ['status','durationMs','poolMax','concurrency'])if(typeof r[key]==='number'&&Number.isFinite(r[key]))out[key]=r[key];
  return Object.keys(out).length?out:null;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>2097152){console.error('{"code":"LOG_INPUT_LIMIT"}');process.exitCode=1;input='';break;}}
  for(const line of input.split(/\r?\n/)){const r=safeLogLine(line);if(r)console.log(JSON.stringify(r));}
}
