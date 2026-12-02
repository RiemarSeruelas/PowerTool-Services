import {it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
it('deployment planning does not run Docker and incomplete production gates fail before any Docker action',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'pt5-deploy-plan-'));try{
  const file=path.join(dir,'private.env'),cert=path.join(dir,'gates.json');await writeFile(file,'PT_IMAGE_TAG=synthetic\n',{mode:0o600});await writeFile(cert,'{}',{mode:0o600});
  const env={...process.env,PATH:'/usr/bin:/bin',DOCKER_HOST:'unix:///NO-SUCH-DOCKER'};const plan=spawnSync('python3',['ops/deploy.py','--env-file',file],{env,encoding:'utf8'});assert.equal(plan.status,0,plan.stderr);const parsed=JSON.parse(plan.stdout);assert.equal(parsed.mode,'plan');assert.deepEqual(parsed.services,['power-tool-bridge','power-tool-api']);assert.ok(!parsed.command.includes('dockflow'));
  const apply=spawnSync('python3',['ops/deploy.py','--env-file',file,'--certificate',cert,'--apply','--approve-power-tool-only'],{env,encoding:'utf8'});assert.notEqual(apply.status,0);assert.match(apply.stderr,/NO-GO/);assert.doesNotMatch(apply.stderr,/docker.*not found/i);
 }finally{await rm(dir,{recursive:true,force:true});}
});
