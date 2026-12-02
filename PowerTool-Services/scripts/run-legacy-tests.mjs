// These legacy scripts use synthetic stores/pg-mem, never a configured production .env.
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
const dir=await mkdtemp(path.join(tmpdir(),'pt5-legacy-')),envfile=path.join(dir,'empty.env');await writeFile(envfile,'',{mode:0o600});
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(PT_|POSTGRES|PG|DB_|COMPANY_|AUDIT_|SMTP_|EMAIL_|ADMIN_|INITIAL_REVIEWER_|DATA_FILE|NODE_OPTIONS)/.test(k))));env.DOTENV_CONFIG_PATH=envfile;
let failed=false;
try{for(const name of ['offline-fallback','postgres-only','postgres-only-server','agile-wifi-webhook','access-audit','path-prefix','migration','postgres-store']){
 const file='scripts/'+name+'-test.mjs';process.stdout.write('\nLegacy reference regression: '+file+'\n');
 const code=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,[file],{env,stdio:'inherit'});p.once('error',reject);p.once('exit',resolve);});if(code!==0){failed=true;break;}
}}finally{await rm(dir,{recursive:true,force:true});}
if(failed)process.exitCode=1;
