// Operator-run, read-only: configuration, public HTTPS health and explicit DB metadata.
import {request} from 'node:https';
import {rootCertificates} from 'node:tls';
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {loadWorkerEnv,safeCode,problem,digest} from './workstation-config.mjs';
export async function probeHttps(url,{extraCaFile}={}){
  const target=new URL(url);
  if(target.protocol!=='https:'||target.username||target.password||target.hash||target.search)throw problem('HTTPS_URL_REQUIRED');
  const ca=extraCaFile?[...rootCertificates,await readFile(extraCaFile,'utf8')]:undefined;
  return await new Promise(resolve=>{
    const req=request(target,{method:'GET',rejectUnauthorized:true,ca,timeout:8000},res=>{
      let bytes=0;const chunks=[];
      res.on('data',chunk=>{bytes+=chunk.length;if(bytes>65536){req.destroy();resolve({status:'failed',code:'HEALTH_RESPONSE_LIMIT'});}else chunks.push(chunk);});
      res.on('end',()=>{
        let body={};try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{}
        const candidate=body.reasonCode||body.code;const code=/^[A-Z0-9_]{2,70}$/.test(candidate||'')?candidate:null;
        const stage=['api','bridge','worker','database','ready'].includes(body.stage)?body.stage:null;
        resolve({status:res.statusCode===200?'passed':'degraded',httpStatus:res.statusCode,ready:typeof body.ready==='boolean'?body.ready:null,workerConnected:typeof body.workerConnected==='boolean'?body.workerConnected:null,databaseConnected:typeof body.databaseConnected==='boolean'?body.databaseConnected:null,stage,code,atUtc:new Date().toISOString()});
      });
    });
    req.on('timeout',()=>{req.destroy();resolve({status:'failed',code:'HTTPS_TIMEOUT'});});
    req.on('error',error=>resolve({status:'failed',code:safeCode(error),atUtc:new Date().toISOString()}));req.end();
  });
}
const entities=['power_tool_categories','power_tool_legacy_categories','power_tool_staff_accounts','power_tool_requests','power_tool_items'];
const identifier=name=>'"'+name.replaceAll('"','""')+'"';
const logsTable='power_tool."power_tool-logs"';
async function keyConstraint(client,table,columns,{unique=false}={}){
  return (await client.query(`SELECT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass($1)
    AND c.contype=ANY($2::"char"[]) AND NOT c.condeferrable AND c.convalidated
    AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM unnest(c.conkey) k(attnum)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum)=$3::text[]) AS valid`,[table,unique?['u','p']:['p'],[...columns].sort()])).rows[0].valid;
}
export async function checkDatabase(pool){
  const report={status:'failed',readOnly:true,mutationsPerformed:false,tables:[]};let client;
  try{
    client=await pool.connect();await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='5000ms'");await client.query("SET LOCAL lock_timeout='1000ms'");
    const meta=(await client.query("SELECT current_database() AS database,current_setting('server_version') AS version,current_setting('server_version_num')::integer AS version_num,current_setting('transaction_read_only') AS read_only,inet_server_addr()::text AS server_address,inet_server_port() AS server_port")).rows[0];
    if(meta.database!=='confirmation_powertool_machine')throw problem('COMPANY_DATABASE_TARGET_REJECTED');
    report.database=meta.database;report.postgresVersion=meta.version;report.readOnlyTransaction=meta.read_only==='on';report.serverIdentityFingerprint=digest([meta.server_address,meta.server_port,meta.database].join('|'));
    if(meta.version_num<160000)throw problem('POSTGRES_16_OR_LATER_REQUIRED');
    if(!report.readOnlyTransaction)throw problem('READ_ONLY_TRANSACTION_REQUIRED');
    const expected=[...entities.map(name=>({schema:'power_tool',name,columns:['id','record','updated_at'],write:true,remove:name==='power_tool_staff_accounts'})),
      {schema:'power_tool',name:'power_tool_meta',columns:['singleton','record'],write:false},
      {schema:'power_tool',name:'power_tool_usage',columns:['singleton','record'],write:true},
      {schema:'power_tool',name:'power_tool-logs',columns:['id','event_type','event_key','session_id','ip_address','request_path','request_method','response_status','user_agent','target_id','details','created_at','last_seen_at'],write:true},
      {schema:'power_tool_pipeline',name:'operation_receipts',columns:['operation_id','principal_hash','request_hash','response','response_status','operation','committed_at'],write:true,insertOnly:true},
      {schema:'power_tool_pipeline',name:'audit_events',columns:['operation_id','event_key','event_type','record','occurred_at'],write:true,insertOnly:true}];
    let ready=true;
    for(const item of expected){
      const qualified=identifier(item.schema)+'.'+identifier(item.name);
      const exists=(await client.query('SELECT to_regclass($1) IS NOT NULL AS present',[qualified])).rows[0].present;
      if(!exists){report.tables.push({table:qualified,present:false});ready=false;continue;}
      const columns=(await client.query('SELECT column_name,data_type FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position',[item.schema,item.name])).rows;
      const grants=(await client.query("SELECT has_schema_privilege(current_user,$1,'USAGE') AS schema_usage,has_table_privilege(current_user,$2,'SELECT') AS select,has_table_privilege(current_user,$2,'INSERT') AS insert,has_table_privilege(current_user,$2,'UPDATE') AS update,has_table_privilege(current_user,$2,'DELETE') AS delete",[item.schema,qualified])).rows[0];
      const missing=item.columns.filter(name=>!columns.some(c=>c.column_name===name));
      const row={table:qualified,present:true,columns,missingColumns:missing,grants};
      if(grants.select){const q=await client.query('SELECT count(*)::text AS rows,pg_total_relation_size($1::regclass)::text AS stored_bytes FROM '+qualified,[qualified]);Object.assign(row,q.rows[0]);}
      if(!grants.schema_usage||!grants.select||missing.length||item.write&&(!grants.insert||!item.insertOnly&&!grants.update)||item.remove&&!grants.delete)ready=false;
      report.tables.push(row);
    }
    const sequences=(await client.query("SELECT c.relname AS sequence,has_sequence_privilege(current_user,c.oid,'USAGE') AS usage FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='power_tool' AND c.relkind='S' ORDER BY c.relname")).rows;
    report.sequences=sequences;
    const logsPresent=report.tables.some(t=>t.table===identifier('power_tool')+'.'+identifier('power_tool-logs')&&t.present);
    if(logsPresent){
      const logSequence=(await client.query("SELECT pg_get_serial_sequence($1,'id') AS name",[logsTable])).rows[0]?.name;
      report.logSequence={name:logSequence||null,usageAllowed:null};
      if(logSequence){const ok=(await client.query("SELECT has_sequence_privilege(current_user,$1,'USAGE') AS allowed",[logSequence])).rows[0].allowed;report.logSequence.usageAllowed=ok;if(!ok)ready=false;}
    }
    report.constraints={logsUpsertUnique:logsPresent&&await keyConstraint(client,logsTable,['event_type','event_key'],{unique:true}),
      receiptPrimaryKey:await keyConstraint(client,'power_tool_pipeline.operation_receipts',['operation_id']),
      auditPrimaryKey:await keyConstraint(client,'power_tool_pipeline.audit_events',['operation_id','event_key'])};
    if(!Object.values(report.constraints).every(Boolean))ready=false;
    report.indexes=(await client.query("SELECT schemaname,tablename,indexname FROM pg_indexes WHERE schemaname IN ('power_tool','power_tool_pipeline') ORDER BY schemaname,tablename,indexname")).rows;
    await client.query('ROLLBACK');report.status=ready?'passed':'blocked';report.code=ready?null:'SCHEMA_OR_MINIMUM_GRANTS_REVIEW_REQUIRED';
    report.limitation='Read-only grants/metadata checks do not replace a representative transaction, column/default/constraint review, or a staging restore.';
  }catch(error){report.code=safeCode(error);if(client)await client.query('ROLLBACK').catch(()=>{});}
  finally{client?.release();}
  return report;
}
export async function runChecks({privateEnv,network=false,database=false,allowLocalDatabaseWithoutTls=false}={}){
  const report={atUtc:new Date().toISOString(),status:'failed',productionMutationsPerformed:false,workerStarted:false,jobClaimsMade:0};
  try{
    const {env,summary}=await loadWorkerEnv(privateEnv,{allowLocalDatabaseWithoutTls});report.configuration=summary;report.node=process.versions.node;
    report.transport={bridgeHttpsVerification:true,databaseSsl:summary.databaseTls,databaseTlsVerification:summary.databaseTls==='require',databasePrivateNetworkApproved:summary.databasePrivateNetworkApproved};
    if(network){report.https={liveness:await probeHttps(new URL('health/live',env.PUBLIC_APP_URL),{extraCaFile:env.NODE_EXTRA_CA_CERTS}),readiness:await probeHttps(new URL('health/ready',env.PUBLIC_APP_URL),{extraCaFile:env.NODE_EXTRA_CA_CERTS})};}
    if(database){const {Pool}=await import('pg');const ssl=env.PT_DB_SSL==='require'?{rejectUnauthorized:true,...(env.PT_DB_CA_FILE?{ca:await readFile(env.PT_DB_CA_FILE,'utf8')}:{})}:false;
      const pool=new Pool({host:env.PT_DB_HOST,port:Number(env.PT_DB_PORT||5432),database:env.PT_DB_DATABASE,user:env.PT_DB_USER,password:env.PT_DB_PASSWORD,ssl,max:1,connectionTimeoutMillis:5000,query_timeout:6000,application_name:'power-tool5-readonly-preflight'});pool.on('error',()=>{});
      try{report.database=await checkDatabase(pool);}finally{await pool.end();}
    }
    report.status=report.database&&report.database.status!=='passed'||report.https&&report.https.liveness.status!=='passed'?'blocked':'read-only-checks-passed';
    report.activation='NO-GO until actual source match, scoped worker authentication, DB backup/restore, additive schema approval, staging functionality/resources and operator approval are recorded. Readiness may remain WORKER_SILENT until an authorized worker is started.';
  }catch(error){report.code=safeCode(error);}
  return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
  try{
    if(!arg('--env')||!arg('--output'))throw problem('PRIVATE_ENV_AND_OUTPUT_REQUIRED');
    const report=await runChecks({privateEnv:arg('--env'),network:process.argv.includes('--network'),database:process.argv.includes('--database'),allowLocalDatabaseWithoutTls:process.argv.includes('--allow-local-db-no-tls')});
    await writeFile(arg('--output'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify({status:report.status,code:report.code||null,reportSaved:true,mutationsPerformed:false}));if(report.status!=='read-only-checks-passed')process.exitCode=1;
  }catch(error){console.error(JSON.stringify({status:'failed',code:safeCode(error)}));process.exitCode=1;}
}
