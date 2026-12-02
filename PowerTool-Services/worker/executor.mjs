import {gzipSync,gunzipSync} from 'node:zlib';
import {Pool} from 'pg';
import {readFileSync} from 'node:fs';
import {fault,hash,validateJob} from '../shared/protocol.mjs';
import {registerOperation} from './context.mjs';

export function companyPool(env=process.env){
  const host=String(env.PT_DB_HOST||'').trim(),database=String(env.PT_DB_DATABASE||'confirmation_powertool_machine');
  if(!host||!env.PT_DB_USER||!env.PT_DB_PASSWORD)throw fault('COMPANY_DATABASE_CONFIG_REQUIRED',500,'configuration');
  const synthetic=env.PT_SYNTHETIC_MODE==='true'&&['127.0.0.1','localhost'].includes(host)&&database.endsWith('_synthetic');
  if(database!=='confirmation_powertool_machine'&&!synthetic)throw fault('COMPANY_DATABASE_TARGET_REJECTED',500,'configuration');
  const ssl=env.PT_DB_SSL==='require'?{rejectUnauthorized:true,...(env.PT_DB_CA_FILE?{ca:readFileSync(env.PT_DB_CA_FILE,'utf8')}:{})}:false;
  const pool=new Pool({host,port:Number(env.PT_DB_PORT||5432),database,user:env.PT_DB_USER,password:env.PT_DB_PASSWORD,
    max:2,connectionTimeoutMillis:2500,idleTimeoutMillis:30000,query_timeout:7000,ssl,application_name:'power-tool-5-dedicated-worker'});
  pool.on('error',()=>{});return pool;
}

async function boundedJson(response,max=40*1024**2){
  const reader=response.body.getReader(),chunks=[];let bytes=0;
  while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>max){await reader.cancel();throw fault('RESULT_LIMIT',413,'worker');}chunks.push(Buffer.from(value));}
  try{return JSON.parse(Buffer.concat(chunks).toString());}catch{throw fault('INVALID_BUSINESS_RESPONSE',503,'worker');}
}

export async function createExecutor({pool,publicUrl='http://127.0.0.1:5057/power-tool/',queryTimeoutMs=5000}={}){
  if(!pool)pool=companyPool();
  process.env.PT_EMBEDDED_ENGINE='true';process.env.POSTGRES_ENABLED='true';process.env.POSTGRES_ONLY='true';
  process.env.AGILE_WIFI_ENDPOINT_MODE='fixed';process.env.POSTGRES_SCHEMA='power_tool';process.env.PUBLIC_APP_URL=publicUrl;
  delete process.env.COMPANY_API_BASE_URL;
  const engineModule=await import('../server/index.js');
  const engine=await engineModule.startEmbeddedEngine();
  let available=false,lastCode='INITIALIZING',schemaVerified=false;
  async function health(){
    try {
      await pool.query('SELECT 1');
      if(!schemaVerified){
      await pool.query("SELECT pg_input_is_valid('2026-01-01','date')");
      for(const name of ['power_tool_categories','power_tool_legacy_categories','power_tool_staff_accounts','power_tool_requests','power_tool_items'])await pool.query('SELECT id,record,updated_at FROM power_tool.'+name+' LIMIT 0');
      await pool.query('SELECT operation_id,response FROM power_tool_pipeline.operation_receipts LIMIT 0');
      await pool.query('SELECT operation_id,event_key FROM power_tool_pipeline.audit_events LIMIT 0');
      await pool.query('SELECT singleton,record FROM power_tool.power_tool_usage LIMIT 0');
      await pool.query('SELECT event_type,event_key FROM power_tool."power_tool-logs" LIMIT 0');
      schemaVerified=true;
      }
      available=true;lastCode=null;
    }catch(error){available=false;lastCode=['42P01','42703','42501','42883'].includes(error.code)?'DB_SCHEMA_OR_GRANT_UNVERIFIED':'DATABASE_UNAVAILABLE';}
    engineModule.setEngineReady(available,lastCode);
    return {ready:available,code:lastCode,pool:{total:pool.totalCount||0,idle:pool.idleCount||0,waiting:pool.waitingCount||0}};
  }
  async function execute(input,{signal,reconcileOnly=false}={}){
    const info=validateJob(input),rawClient=await pool.connect();
    const context={input,dbMs:0,queries:0,cancelled:false};
    const client={query:async(sql,values=[])=>{const started=performance.now();try{return await rawClient.query(sql,values);}finally{context.dbMs+=performance.now()-started;context.queries++;}}};
    context.client=client;let registered,transaction=false;
    const cancel=()=>{context.cancelled=true;};signal?.addEventListener('abort',cancel,{once:true});
    try {
      await client.query('BEGIN');transaction=true;
      await client.query("SET LOCAL statement_timeout='"+Math.min(10000,Math.max(100,queryTimeoutMs))+"ms'");
      await client.query("SET LOCAL lock_timeout='2000ms'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout='15000ms'");
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['power-tool5:'+input.operationId]);
      if(input.actor){
        const result=await client.query("SELECT record FROM power_tool.power_tool_staff_accounts WHERE lower(record->>'username')=lower($1) LIMIT 2",[input.actor.username]);
        const actor=result.rows[0]?.record;
        if(!actor||actor.active===false||actor.role!==input.actor.role)throw fault('ACCOUNT_REVOKED',403,'authorization');
      }
      const saved=await client.query('SELECT principal_hash,request_hash,response FROM power_tool_pipeline.operation_receipts WHERE operation_id=$1',[input.operationId]);
      if(saved.rows[0]){
        const row=saved.rows[0];
        if(row.principal_hash!==hash(input.principal)||row.request_hash!==info.requestHash)throw fault('IDEMPOTENCY_CONFLICT',409,'database');
        const response=JSON.parse(gunzipSync(Buffer.from(row.response)).toString());
        await client.query('COMMIT');transaction=false;return {...response,replayed:true,dbMs:context.dbMs};
      }
      if(reconcileOnly){await client.query('ROLLBACK');transaction=false;return {status:409,body:{error:'The previous operation did not commit. Review and submit it again explicitly.',code:'NOT_COMMITTED',operationId:input.operationId},headers:{},outcome:'not_committed',dbMs:context.dbMs};}
      if(context.cancelled)throw fault('LEASE_LOST',503,'lease');
      await client.query('SAVEPOINT business_operation');
      registered=registerOperation(context);
      const url=new URL(input.path,engine.url);for(const [key,value] of Object.entries(input.query||{}))url.searchParams.set(key,String(value));
      const response=await fetch(url,{method:input.method,headers:{'Content-Type':'application/json','X-PT-Operation':registered.token,
        'X-Forwarded-For':input.metadata?.ip||'127.0.0.1','User-Agent':input.metadata?.userAgent||'PowerTool5',
        ...(info.name==='network.heartbeat'?{Authorization:'Bearer '+process.env.AGILE_WIFI_WEBHOOK_SECRET}:{})},
        body:input.method==='GET'?undefined:JSON.stringify(input.body||{}),signal:AbortSignal.timeout(12000)});
      const body=await boundedJson(response),result={status:response.status,body,headers:{},dbMs:context.dbMs,queries:context.queries};
      for(const key of ['x-pt-total','x-pt-next','etag'])if(response.headers.get(key))result.headers[key]=response.headers.get(key);
      if(response.status>=400)await client.query('ROLLBACK TO SAVEPOINT business_operation');
      if(response.status>=500)throw fault(body.code||'DATABASE_UNAVAILABLE',503,'database');
      if(context.cancelled)throw fault('LEASE_LOST',503,'lease');
      await client.query(`INSERT INTO power_tool_pipeline.operation_receipts(operation_id,principal_hash,request_hash,response,response_status,operation)
        VALUES($1,$2,$3,$4,$5,$6)`,[input.operationId,hash(input.principal),info.requestHash,gzipSync(Buffer.from(JSON.stringify(result))),result.status,info.name]);
      await client.query(`INSERT INTO power_tool_pipeline.audit_events(operation_id,event_key,event_type,record)VALUES($1,'operation','business_operation',$2::jsonb)`,
        [input.operationId,JSON.stringify({correlationId:input.correlationId||null,operation:info.name,method:input.method,status:result.status,principalHash:hash(input.principal),actorRole:input.actor?.role||'visitor',durationDbMs:context.dbMs})]);
      await client.query('COMMIT');transaction=false;
      return result;
    }catch(error){
      // A timed-out loopback handler can still resume asynchronously. Close its SQL
      // context before rollback/release so it cannot write using a returned client.
      context.cancelled=true;
      if(transaction)await client.query('ROLLBACK').catch(()=>{});
      if(error.status&&error.status<500)return {status:error.status,body:{error:error.code,code:error.code},headers:{},dbMs:context.dbMs};
      available=false;lastCode=error.code||'DATABASE_UNAVAILABLE';engineModule.setEngineReady(false,lastCode);
      throw fault(error.code||'DATABASE_UNAVAILABLE',503,'database');
    }finally{registered?.close();signal?.removeEventListener('abort',cancel);rawClient.release();}
  }
  return {execute,health,engine,pool,close:async()=>{await engine.close();await pool.end();}};
}
