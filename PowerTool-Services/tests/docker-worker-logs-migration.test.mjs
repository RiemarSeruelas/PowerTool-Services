// Native LOCAL PostgreSQL only. No live addresses/credentials or production access.
import {describe,it,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {nativeCompany} from './fixtures/native.mjs';
import {seedCompany} from './fixtures/company.mjs';
import {checkDatabase} from '../ops/workstation-check.mjs';
import {createExecutor} from '../worker/executor.mjs';
import {scope} from '../worker/context.mjs';
import {recordPowerToolLog} from '../worker/store.mjs';

describe('native hyphenated logs and additive least-privilege pipeline migration',{concurrency:false},()=>{
  let fixture,admin,worker,executor,sql,original,logOid;
  const role='pt5_fixture_'+randomBytes(5).toString('hex'),password=randomBytes(24).toString('hex');
  const fingerprint=async()=>JSON.stringify((await admin.query(`SELECT 'items' AS kind,id,md5(record::text) AS hash FROM power_tool.power_tool_items
    UNION ALL SELECT 'staff',id,md5(record::text) FROM power_tool.power_tool_staff_accounts
    UNION ALL SELECT 'logs',id::text,md5(row_to_json(l)::text) FROM power_tool."power_tool-logs" l ORDER BY kind,id`)).rows);
  async function migrate({pool=admin,approved=true,workerRole=role}={}){
    const c=await pool.connect();
    try{
      await c.query("SELECT set_config('pt5.worker_role',$1,false),set_config('pt5.backup_restore_verified',$2,false),set_config('pt5.migration_approved',$3,false)",
        [workerRole,approved?'YES_ISOLATED_RESTORE_VERIFIED':'',approved?'YES_REVIEWED_ADDITIVE_PIPELINE':'']);
      await c.query(sql);
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  }
  before(async()=>{
    fixture=await nativeCompany({items:2,requests:1,pipeline:false});await fixture.pool.query('CREATE DATABASE confirmation_powertool_machine');
    admin=new Pool({...fixture.config,database:'confirmation_powertool_machine'});admin.on('error',()=>{});await seedCompany(admin,{items:2,requests:1,pipeline:false});
    // Test-only role provisioning; migration itself never creates/alters logins.
    await admin.query('CREATE ROLE '+role+" LOGIN PASSWORD '"+password+"'");
    worker=new Pool({...fixture.config,database:'confirmation_powertool_machine',user:role,password});worker.on('error',()=>{});
    sql=await readFile(new URL('../sql/002-reviewed-pipeline-and-worker-grants.sql',import.meta.url),'utf8');
    await admin.query(`INSERT INTO power_tool."power_tool-logs"(event_type,event_key,details) VALUES('existing','preserved','{"synthetic":true}')`);
    original=await fingerprint();logOid=(await admin.query("SELECT 'power_tool.\"power_tool-logs\"'::regclass::oid AS id")).rows[0].id;
  });
  after(async()=>{if(executor)await executor.close();else if(worker)await worker.end();if(admin)await admin.end();await fixture?.close();});
  it('preflight recognizes the actual quoted logs and UNIQUE pair while missing pipeline blocks readiness',async()=>{
    const r=await checkDatabase(admin);assert.equal(r.status,'blocked');assert.equal(r.constraints.logsUpsertUnique,true);
    assert.ok(r.tables.some(t=>t.table==='"power_tool"."power_tool-logs"'&&t.present));
    assert.equal((await admin.query("SELECT to_regclass('power_tool.power_tool_logs') AS wrong")).rows[0].wrong,null);
  });
  it('requires DBA backup/restore approval and exact target database before adding objects',async()=>{
    await assert.rejects(migrate({approved:false}),/PT5_DBA_BACKUP_RESTORE_AND_MIGRATION_APPROVAL_REQUIRED/);
    await assert.rejects(migrate({pool:fixture.pool}),/PT5_WRONG_DATABASE_OR_POSTGRES_VERSION/);
    await assert.rejects(migrate({workerRole:fixture.config.user}),/PT5_WORKER_ROLE_IS_TOO_POWERFUL/);
    assert.equal((await admin.query("SELECT to_regnamespace('power_tool_pipeline') AS pipeline")).rows[0].pipeline,null);
  });
  it('adds pipeline objects/scoped grants without changing an existing logs table or any business rows',async()=>{
    await migrate();assert.equal(await fingerprint(),original);
    assert.equal((await admin.query("SELECT 'power_tool.\"power_tool-logs\"'::regclass::oid AS id")).rows[0].id,logOid);
    const r=await checkDatabase(worker);assert.equal(r.status,'passed',JSON.stringify(r));assert.equal(r.logSequence.usageAllowed,true);
    assert.ok(r.logSequence.name.includes('power_tool-logs'));assert.ok(Object.values(r.constraints).every(Boolean));
    assert.equal((await admin.query("SELECT to_regclass('power_tool.power_tool_logs') AS wrong")).rows[0].wrong,null);
  });
  it('reruns safely and denies worker pipeline mutation/DDL rights beyond SELECT and INSERT',async()=>{
    await migrate();assert.equal(await fingerprint(),original);
    for(const q of ['UPDATE power_tool_pipeline.operation_receipts SET operation=operation WHERE false','DELETE FROM power_tool_pipeline.audit_events WHERE false','TRUNCATE power_tool_pipeline.operation_receipts','CREATE TABLE power_tool_pipeline.forbidden(id int)'])await assert.rejects(worker.query(q),{code:'42501'});
    const grants=(await admin.query("SELECT has_schema_privilege($1,'power_tool','CREATE') AS business_create,has_schema_privilege($1,'power_tool_pipeline','CREATE') AS pipeline_create,has_table_privilege($1,'power_tool.\"power_tool-logs\"','DELETE') AS log_delete",[role])).rows[0];
    assert.deepEqual(grants,{business_create:false,pipeline_create:false,log_delete:false});
  });
  it('upserts the actual quoted log by the existing event pair, preserving ID and created_at',async()=>{
    const upsert=async details=>{const c=await worker.connect();try{await c.query('BEGIN');const r=await scope.run({client:c,cancelled:false},()=>recordPowerToolLog({eventType:'synthetic-upsert',eventKey:'same-key',details}));await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
    const first=await upsert({revision:1});const created=(await admin.query(`SELECT created_at FROM power_tool."power_tool-logs" WHERE id=$1`,[first.id])).rows[0].created_at;
    const second=await upsert({revision:2});assert.equal(second.id,first.id);
    const rows=(await admin.query(`SELECT id,details,created_at,last_seen_at FROM power_tool."power_tool-logs" WHERE event_type='synthetic-upsert' AND event_key='same-key'`)).rows;
    assert.equal(rows.length,1);assert.equal(rows[0].details.revision,2);assert.equal(rows[0].created_at.toISOString(),created.toISOString());assert.ok(rows[0].last_seen_at>=rows[0].created_at);
  });
  let input,stored;
  it('scoped worker health passes and concurrent duplicate operations commit one business write/receipt',async()=>{
    executor=await createExecutor({pool:worker,publicUrl:'https://synthetic.invalid/power-tool/'});assert.equal((await executor.health()).ready,true);
    input={app:'power-tool',operationId:randomUUID(),correlationId:randomUUID(),principal:'synthetic-visitor',method:'POST',path:'/api/requests',query:{},body:{itemName:'Synthetic quoted-log test tool',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool',toolImages:['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nGQAAAAASUVORK5CYII='],detailValues:{}}};
    const results=await Promise.all([executor.execute(input),executor.execute(input)]);
    assert.equal(results[0].status,201,JSON.stringify(results));assert.equal(results[1].status,201);assert.deepEqual(results[0].body,results[1].body);assert.equal(results.filter(r=>r.replayed).length,1);stored=results[0];
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE id=$1',[stored.body.id])).rows[0].n,1);
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM power_tool_pipeline.operation_receipts WHERE operation_id=$1',[input.operationId])).rows[0].n,1);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM power_tool_pipeline.audit_events WHERE operation_id=$1 AND event_key='operation'",[input.operationId])).rows[0].n,1);
  });
  it('persisted receipts replay after DB restart; conflicts and unknown reconciliation never duplicate writes',async()=>{
    await fixture.restart();const replay=await executor.execute(input);assert.equal(replay.replayed,true);assert.deepEqual(replay.body,stored.body);
    const conflict=await executor.execute({...input,body:{...input.body,itemName:'changed'}});assert.equal(conflict.status,409);assert.equal(conflict.body.code,'IDEMPOTENCY_CONFLICT');
    const absent=await executor.execute({...input,operationId:randomUUID()},{reconcileOnly:true});assert.equal(absent.outcome,'not_committed');
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE id=$1',[stored.body.id])).rows[0].n,1);
  });
  it('missing UNIQUE or sequence privileges block preflight, and migration refuses to repair business schema',async()=>{
    const sequence=(await admin.query("SELECT pg_get_serial_sequence('power_tool.\"power_tool-logs\"','id') AS name")).rows[0].name;
    await admin.query('REVOKE USAGE ON SEQUENCE '+sequence+' FROM '+role);assert.equal((await checkDatabase(worker)).status,'blocked');await admin.query('GRANT USAGE ON SEQUENCE '+sequence+' TO '+role);
    const constraint=(await admin.query("SELECT conname FROM pg_constraint WHERE conrelid='power_tool.\"power_tool-logs\"'::regclass AND contype='u'")).rows[0].conname;
    await admin.query('ALTER TABLE power_tool."power_tool-logs" DROP CONSTRAINT "'+constraint.replaceAll('"','""')+'"');
    assert.equal((await checkDatabase(worker)).constraints.logsUpsertUnique,false);
    await assert.rejects(migrate(),/PT5_LOG_EVENT_PAIR_NEEDS_EXISTING_NONDEFERRABLE_UNIQUE_CONSTRAINT/);
    // Restore only this disposable test fixture; no production schema repair exists.
    await admin.query('ALTER TABLE power_tool."power_tool-logs" ADD CONSTRAINT "'+constraint.replaceAll('"','""')+'" UNIQUE(event_type,event_key)');
  });
  it('refuses pre-existing excessive pipeline privileges without silently revoking them',async()=>{
    await admin.query('GRANT UPDATE ON power_tool_pipeline.operation_receipts TO '+role);
    await assert.rejects(migrate(),/PT5_EXISTING_WORKER_PIPELINE_PRIVILEGES_TOO_BROAD/);
    assert.equal((await admin.query("SELECT has_table_privilege($1,'power_tool_pipeline.operation_receipts','UPDATE') AS allowed",[role])).rows[0].allowed,true);
    await admin.query('REVOKE UPDATE ON power_tool_pipeline.operation_receipts FROM '+role);
  });
});
