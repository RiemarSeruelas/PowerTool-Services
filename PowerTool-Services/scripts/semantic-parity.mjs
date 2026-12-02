// Compare the shipped historical business backend with the dedicated native-PG pipeline.
// Dynamic IDs/timestamps differ by design; verify links and compare semantic outcome fields.
import {cp,mkdtemp,symlink,writeFile,mkdir,open,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {freePort} from '../tests/fixtures/native.mjs';
import {processes,root} from '../tests/fixtures/process-stack.mjs';
import {client} from '../tests/fixtures/stack.mjs';
import {delay} from '../shared/protocol.mjs';
const reference=path.resolve(process.argv[2]||'provenance/reference-13.3.1'),out=path.resolve(process.argv[3]||'evidence/semantic-parity');await mkdir(out,{recursive:true,mode:0o700});
let s,old,temporary;const report={status:'running',syntheticOnly:true,productionChanged:false,scope:'Historical source business outcomes with same installed dependencies; not a verified active-production baseline',comparisons:[]};
const select=(o,keys)=>Object.fromEntries(keys.map(k=>[k,o[k]]));
async function scenario(api){
 const states={};const account=await api('/auth/login','POST',{username:'test-admin',password:'synthetic-admin-password-5'});assert.equal(account.status,200);
 const categories=(await api('/categories')).body;states.categories=categories.map(x=>({id:x.id,name:x.name}));
 const category={...categories.find(x=>x.id==='cat-portable-tool'),reviewQuestions:[{id:'guard',label:'Guard complete?',type:'yesno',required:true,options:[]}]};assert.equal((await api('/categories/cat-portable-tool','PUT',category)).status,200);
 const created=await api('/requests','POST',{itemName:'Parity synthetic drill',site:'Dressings',submittedBy:'Synthetic applicant',categoryId:category.id,detailValues:{}});assert.equal(created.status,201);const req=created.body;states.request=select(req,['itemName','site','submittedBy','status','categoryId','currentApprovalRole']);
 const lookup=await api('/requests/reference/'+req.referenceId);assert.equal(lookup.status,200);assert.equal(lookup.body.referenceId,req.referenceId);assert.equal(lookup.body.itemName,req.itemName);
 const bad=await api('/requests/'+req.id+'/approve','POST',{role:'admin',expiresAt:'2030-12-31',specificCriteriaId:'angle-grinder',reviewAnswers:{}});assert.equal(bad.status,400);states.requiredChecklist=bad.status;
 const body={role:'admin',expiresAt:'2030-12-31',specificCriteriaId:'angle-grinder',reviewAnswers:{guard:'Yes'},reviewedBy:account.body.displayName||account.body.username};const approved=await api('/requests/'+req.id+'/approve','POST',body);assert.equal(approved.status,201,JSON.stringify(approved.body));const item=approved.body.item;states.approval=select(item,['itemName','site','categoryId','categoryName','expiresAt','toolType','reviewAnswers']);assert.ok(item.qrImageDataUrl.startsWith('data:image/svg+xml;base64,'));
 const qr=await api('/items/qr/'+item.qrId);assert.equal(qr.status,200);assert.equal(qr.body.id,item.id);assert.equal(qr.body.referenceId,req.referenceId);states.qr=qr.body.validity.status;
 const edited=await api('/items/'+item.id,'PATCH',{itemName:'Parity renamed',expiresAt:'2020-01-01'});assert.equal(edited.status,200);assert.equal(edited.body.validity.status,'expired');
 const renewed=await api('/items/'+item.id+'/renew','POST',{role:'admin',expiresAt:'2031-12-31',reviewAnswers:{guard:'Yes'},reviewedBy:account.body.displayName||account.body.username,renewedBy:account.body.displayName||account.body.username,reviewNote:'Synthetic renewal'});assert.equal(renewed.status,200,JSON.stringify(renewed.body));states.renewal={expiresAt:renewed.body.expiresAt,history:renewed.body.renewalHistory.length,validity:renewed.body.validity.status};
 states.archive=(await api('/items/'+item.id+'/archive','POST',{})).body.validity.status;states.restore=(await api('/items/'+item.id+'/restore','POST',{})).body.validity.status;
 const staff=await api('/staff/reviewers','POST',{adminUsername:'test-admin',adminPassword:'synthetic-admin-password-5',username:'parity.reviewer',password:'parity-test-password'});assert.equal(staff.status,201);assert.ok(!('password'in staff.body));states.staff={created:staff.status,role:staff.body.role,deleted:(await api('/staff/reviewers/'+staff.body.id,'DELETE',{adminUsername:'test-admin',adminPassword:'synthetic-admin-password-5'})).status};
 const sid='parity-session-'+randomUUID();assert.equal((await api('/usage/visit','POST',{sessionId:sid,path:'/power-tool/'})).status,200);const event={sessionId:sid,type:'qr_open',targetId:item.id,path:'/power-tool/'};states.usage={first:(await api('/usage/event','POST',event)).body.counted,second:(await api('/usage/event','POST',event)).body.counted};
 return states;
}
try{
 temporary=await mkdtemp(path.join(tmpdir(),'pt5-parity-reference-'));const source=path.join(temporary,'app');await cp(reference,source,{recursive:true});await symlink(path.join(root,'node_modules'),path.join(source,'node_modules'),'dir');const port=await freePort(),empty=path.join(temporary,'empty.env');await writeFile(empty,'',{mode:0o600});
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(PT_|POSTGRES|PG|DB_|COMPANY_|AUDIT_|NODE_OPTIONS|ADMIN_|INITIAL_REVIEWER_)/.test(k)));Object.assign(env,{DOTENV_CONFIG_PATH:empty,PORT:String(port),POWER_TOOL_BIND_HOST:'127.0.0.1',NODE_ENV:'test',POWER_TOOL_DATA_DIR:path.join(temporary,'data'),POSTGRES_ENABLED:'false',POSTGRES_ONLY:'false',AUDIT_POSTGRES_ENABLED:'false',COMPANY_API_BASE_URL:'',ADMIN_USERNAME:'test-admin',ADMIN_PASSWORD:'synthetic-admin-password-5',INITIAL_REVIEWER_USERNAME:'test-reviewer',INITIAL_REVIEWER_PASSWORD:'synthetic-reviewer-password-5',PUBLIC_APP_URL:'https://synthetic.invalid/power-tool/'});
 const log=await open(out+'/reference.log','w',0o600);old=spawn(process.execPath,['server/index.js'],{cwd:source,env,stdio:['ignore',log.fd,log.fd]});await log.close();let ready=false;for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+port+'/api/health')).ok){ready=true;break;}}catch{}if(old.exitCode!==null)break;await delay(100);}assert.ok(ready,'Historical synthetic reference failed to start');
 const legacyClient=async(url,method='GET',body)=>{const r=await fetch('http://127.0.0.1:'+port+'/api'+url,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};};const before=await scenario(legacyClient);s=await processes({items:0,requests:0,out});const after=await scenario(client(s.base));assert.deepEqual(after,before);report.status='passed';report.comparisons=Object.keys(before);report.semanticOutcomes=after;
}catch(error){report.status='failed';report.error={message:error.message,stack:error.stack};process.exitCode=1;}
finally{await s?.close();if(old&&old.exitCode===null){old.kill('SIGTERM');await new Promise(r=>old.once('exit',r));}if(temporary)await rm(temporary,{recursive:true,force:true});await writeFile(out+'/parity-result.json',JSON.stringify(report,null,2));process.stdout.write('Parity report: '+out+'/parity-result.json\n');}
