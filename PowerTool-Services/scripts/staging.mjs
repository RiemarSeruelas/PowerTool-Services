// Non-production entry point. Does not accept a remote API/DB URL or run production Compose.
import {spawn,execFileSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const docker=process.argv.includes('--docker'),out=path.resolve('evidence/staging-'+Date.now());await mkdir(out,{recursive:true});
const env={...process.env,PT_STAGING_DOCKER:docker?'true':'false'};
if(docker){execFileSync('docker',['info'],{stdio:'ignore'});for(const target of ['api','bridge','worker'])execFileSync('docker',['image','inspect','power-tool5-'+target+':'+(env.PT_STAGING_IMAGE_TAG||'5.0.0-candidate.1')],{stdio:'ignore'});}
async function run(args){const code=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,args,{env,stdio:'inherit'});p.once('error',reject);p.once('exit',resolve);});if(code!==0)throw new Error('Staging check failed: '+args[0]);}
try{await run(['scripts/network-fault.mjs',out+'/network']);await run(['scripts/faults.mjs','--output',out+'/faults']);await run(['scripts/large-payload.mjs',out+'/large-payload']);await run(['scripts/soak.mjs','--seconds','1800','--output',out+'/soak']);await writeFile(out+'/staging-result.json',JSON.stringify({status:'passed',syntheticOnly:true,productionChanged:false,dockerResourceCaps:docker,limitations:['Company workstation Windows service and real outward HTTPS/WAN still need isolated acceptance']},null,2));}catch(e){process.stderr.write(e.message+'\n');process.exitCode=1;}
