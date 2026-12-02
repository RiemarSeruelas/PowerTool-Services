// Cold physical restore rehearsal of disposable native PG16.15; no corporate/live database accepted.
import {nativeCompany,freePort} from '../tests/fixtures/native.mjs';
import {createExecutor} from '../worker/executor.mjs';
import EmbeddedPostgres from 'embedded-postgres16';
import {Pool} from 'pg';
import {cp,mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const out=path.resolve(process.argv[2]||'evidence/restore-result.json');await mkdir(path.dirname(out),{recursive:true});
const report={status:'running',syntheticOnly:true,productionChanged:false,method:'cleanly stopped native PostgreSQL 16.15 cluster physical copy; not pg_dump/pg_restore',limitations:['Production custom-format dump and restore still require staging verification with company-approved client tools']};
let company,executor,restored,restoredPool,copy;
async function fingerprints(pool){const result={};for(const schema of ['power_tool','power_tool_pipeline']){const names=await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename',[schema]);for(const {tablename} of names.rows){const r=await pool.query('SELECT count(*)::int AS rows,md5(coalesce(string_agg(md5(to_jsonb(t)::text),\'\' ORDER BY md5(to_jsonb(t)::text)),\'\')) AS fingerprint FROM "'+schema+'"."'+tablename+'" t');result[schema+'.'+tablename]=r.rows[0];}}return result;}
try{
 company=await nativeCompany({items:200,requests:300});executor=await createExecutor({pool:company.pool});await executor.health();
 const operation={app:'power-tool',operationId:randomUUID(),principal:'visitor:restore',method:'POST',path:'/api/requests',body:{itemName:'Restore synthetic',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool'}};
 const saved=await executor.execute(operation);assert.equal(saved.status,201);const before=await fingerprints(company.pool);
 await executor.close();executor=null;await company.stopCluster();copy=await mkdtemp(path.join(tmpdir(),'pt5-restore-'));await cp(path.join(company.directory,'data'),path.join(copy,'data'),{recursive:true});
 const port=await freePort();restored=new EmbeddedPostgres({databaseDir:path.join(copy,'data'),user:company.config.user,password:company.config.password,port,persistent:true,createPostgresUser:false,autoRehydrateSymlinks:true,postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories='],onLog:()=>{},onError:()=>{}});await restored.start();
 restoredPool=new Pool({...company.config,port});const after=await fingerprints(restoredPool);assert.deepEqual(after,before);report.tableFingerprints=after;report.postgresVersion=company.version;
 executor=await createExecutor({pool:restoredPool});await executor.health();const replay=await executor.execute(operation);assert.equal(replay.replayed,true);assert.deepEqual(replay.body,saved.body);await executor.close();executor=null;restoredPool=null;
 report.checks=['business rows retained','staff/category/checklist/usage/audit fingerprints identical','durable operation receipt and exact response retained','replayed write does not create another record'];report.status='passed';
}catch(error){report.status='failed';report.error={message:error.message,code:error.code};process.exitCode=1;}
finally{await executor?.close();await restoredPool?.end();await restored?.stop();await company?.close();if(copy)await rm(copy,{recursive:true,force:true});await writeFile(out,JSON.stringify(report,null,2));process.stdout.write('Restore report: '+out+'\n');}
