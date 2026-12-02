import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdirSync,chmodSync,statSync,statfsSync} from 'node:fs';
import {dirname} from 'node:path';
import {APP, fault, hash, seal, unseal, secret, validateJob} from '../shared/protocol.mjs';

export class Queue {
  constructor({file,key,maxJobs=8,maxBytes=32*1024**2,leaseMs=15000,deadlineMs=90000,clock=Date.now,workerStaleMs=20000}) {
    if(maxJobs<1||maxJobs>8||maxBytes>64*1024**2)throw fault('UNSAFE_QUEUE_LIMIT',500);
    this.file=file;this.key=secret(key,'queue_data_key');this.maxJobs=maxJobs;this.maxBytes=maxBytes;this.leaseMs=leaseMs;this.deadlineMs=deadlineMs;this.clock=clock;this.workerStaleMs=workerStaleMs;
    if(file!==':memory:'){mkdirSync(dirname(file),{recursive:true,mode:0o700});chmodSync(dirname(file),0o700);}
    this.db=new DatabaseSync(file);this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA max_page_count=131072; PRAGMA cache_size=-4096; PRAGMA journal_size_limit=33554432;');
    if(file!==':memory:')chmodSync(file,0o600);
    this.db.exec(`CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY,operation_id TEXT UNIQUE NOT NULL,principal TEXT NOT NULL,request_hash TEXT NOT NULL,correlation_id TEXT,
      operation TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,payload TEXT,payload_bytes INTEGER NOT NULL,
      created_ms INTEGER NOT NULL,deadline_ms INTEGER NOT NULL,lease_id TEXT,lease_until_ms INTEGER,worker_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,started_ms INTEGER,finished_ms INTEGER,response TEXT,error_code TEXT,http_status INTEGER,
      result_ack_ms INTEGER,queue_ms REAL,execution_ms REAL,db_ms REAL,request_bytes INTEGER,result_bytes INTEGER);
      CREATE INDEX IF NOT EXISTS jobs_state_time ON jobs(state,created_ms);
      CREATE TABLE IF NOT EXISTS workers(id TEXT PRIMARY KEY,last_seen_ms INTEGER NOT NULL,db_ready INTEGER NOT NULL,db_code TEXT,db_pool TEXT,last_poll_ms INTEGER,last_result_ms INTEGER);
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,at_ms INTEGER NOT NULL,job_id TEXT,kind TEXT NOT NULL,code TEXT);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      INSERT OR IGNORE INTO settings(key,value)VALUES('epoch',0);`);
    this.db.prepare("INSERT OR IGNORE INTO settings(key,value)VALUES('writes_open',1)").run();
    const stored=this.db.prepare("SELECT value FROM metadata WHERE key='key_fingerprint'").get();
    if(stored&&stored.value!==hash(this.key)){this.db.close();throw fault('QUEUE_DATA_KEY_MISMATCH',500,'configuration');}
    this.db.prepare("INSERT OR IGNORE INTO metadata(key,value)VALUES('key_fingerprint',?)").run(hash(this.key));
  }
  transaction(action){this.db.exec('BEGIN IMMEDIATE');try{const result=action();this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');if(['QUEUE_SATURATED','IDEMPOTENCY_CONFLICT','STALE_LEASE'].includes(error.code))this.event(null,error.code==='QUEUE_SATURATED'?'backpressure':'anomaly',error.code);throw error;}}
  event(id,kind,code=null){this.db.prepare('INSERT INTO events(at_ms,job_id,kind,code) VALUES(?,?,?,?)').run(this.clock(),id,kind,code);}
  expire(){
    const now=this.clock();
    const expired=this.db.prepare("SELECT id,kind FROM jobs WHERE state IN ('pending','leased') AND deadline_ms<=?").all(now);
    for(const row of expired){
      this.db.prepare('UPDATE jobs SET state=?,error_code=?,finished_ms=?,payload=CASE WHEN kind=\'write\' THEN payload ELSE NULL END,payload_bytes=CASE WHEN kind=\'write\' THEN payload_bytes ELSE 0 END WHERE id=?')
        .run(row.kind==='write'?'review_required':'failed',row.kind==='write'?'OUTCOME_REQUIRES_RECONCILIATION':'READ_DEADLINE',now,row.id);
      this.event(row.id,'deadline',row.kind==='write'?'OUTCOME_REQUIRES_RECONCILIATION':'READ_DEADLINE');
    }
    // Reconciliation is monotonic: losing a receipt-lookup lease must never turn an
    // expired/archived write back into an executable business operation.
    this.db.prepare("UPDATE jobs SET state=CASE WHEN kind='write' AND error_code IN ('OUTCOME_REQUIRES_RECONCILIATION','RECEIPT_LOOKUP_REQUIRED') THEN 'review_required' ELSE 'pending' END,lease_id=NULL,lease_until_ms=NULL,worker_id=NULL WHERE state='leased' AND lease_until_ms<=? AND deadline_ms>?").run(now,now);
  }
  submit(input){
    const info=validateJob(input),principal=hash(input.principal);
    return this.transaction(()=>{
      this.expire();
      const old=this.db.prepare('SELECT * FROM jobs WHERE operation_id=?').get(input.operationId);
      if(old){
        if(old.principal!==principal||old.request_hash!==info.requestHash)throw fault('IDEMPOTENCY_CONFLICT',409,'validation');
        if(old.state==='archived'){
          this.db.prepare("UPDATE jobs SET state='review_required',payload=?,payload_bytes=?,deadline_ms=?,attempts=0,error_code='RECEIPT_LOOKUP_REQUIRED' WHERE id=?")
            .run(seal(input,this.key),info.bytes,this.clock()+this.deadlineMs,old.id);
          return this.public(this.db.prepare('SELECT * FROM jobs WHERE id=?').get(old.id));
        }
        return this.public(old);
      }
      if(info.kind==='write'&&this.db.prepare("SELECT value FROM settings WHERE key='writes_open'").get().value!==1)throw fault('POWER_TOOL_MAINTENANCE',503,'admission');
      if(this.file!==':memory:'){const disk=statfsSync(dirname(this.file));if(disk.bavail*disk.bsize<128*1024**2+info.bytes*3)throw fault('QUEUE_STORAGE_RESERVE',503,'admission');}
      const capacity=this.db.prepare("SELECT count(*) AS count,coalesce(sum(payload_bytes),0) AS bytes FROM jobs WHERE state IN ('pending','leased','review_required')").get();
      if(capacity.count>=this.maxJobs||capacity.bytes+info.bytes>this.maxBytes)throw fault('QUEUE_SATURATED',429,'admission');
      const id=randomUUID(),now=this.clock();
      this.db.prepare(`INSERT INTO jobs(id,operation_id,principal,request_hash,correlation_id,operation,kind,state,payload,payload_bytes,created_ms,deadline_ms,request_bytes)
        VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?,?)`).run(id,input.operationId,principal,info.requestHash,input.correlationId||null,info.name,info.kind,seal(input,this.key),info.bytes,now,now+this.deadlineMs,info.bytes);
      this.event(id,'submitted');return this.public(this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id));
    });
  }
  heartbeat(workerId,{ready=false,code=null,pool={}}={}){
    if(!/^[a-zA-Z0-9._-]{3,80}$/.test(workerId))throw fault('INVALID_WORKER_ID',400);
    const known=this.db.prepare('SELECT id FROM workers WHERE last_seen_ms>? AND id<>?').get(this.clock()-this.workerStaleMs,workerId);
    if(known)throw fault('WORKER_ID_CONFLICT',409,'worker');
    this.db.prepare('INSERT INTO workers(id,last_seen_ms,db_ready,db_code,db_pool)VALUES(?,?,?,?,?) ON CONFLICT(id)DO UPDATE SET last_seen_ms=excluded.last_seen_ms,db_ready=excluded.db_ready,db_code=excluded.db_code,db_pool=excluded.db_pool')
      .run(workerId,this.clock(),ready?1:0,typeof code==='string'?code.slice(0,60):null,JSON.stringify({total:Number(pool.total)||0,idle:Number(pool.idle)||0,waiting:Number(pool.waiting)||0}));
  }
  lease(workerId){return this.transaction(()=>{
    this.expire();
    this.db.prepare('UPDATE workers SET last_poll_ms=? WHERE id=?').run(this.clock(),workerId);
    const worker=this.db.prepare('SELECT * FROM workers WHERE id=?').get(workerId);
    if(!worker||this.clock()-worker.last_seen_ms>this.workerStaleMs||!worker.db_ready)return null;
    if(this.db.prepare("SELECT id FROM jobs WHERE state='leased'").get())return null;
    const row=this.db.prepare("SELECT * FROM jobs WHERE state='pending' OR(state='review_required' AND attempts<6) ORDER BY created_ms,id LIMIT 1").get();
    if(!row)return null;
    const token=randomUUID(),now=this.clock();
    this.db.prepare("UPDATE jobs SET state='leased',lease_id=?,lease_until_ms=?,worker_id=?,attempts=attempts+1,started_ms=?,queue_ms=?,deadline_ms=? WHERE id=?")
      .run(token,now+this.leaseMs,workerId,now,now-row.created_ms,row.state==='review_required'?now+this.deadlineMs:row.deadline_ms,row.id);
    this.event(row.id,'leased');return {app:APP,jobId:row.id,leaseId:token,leaseUntil:now+this.leaseMs,reconcileOnly:row.state==='review_required',input:unseal(row.payload,this.key)};
  });}
  renew(id,token,workerId){
    const now=this.clock();
    const row=this.db.prepare("UPDATE jobs SET lease_until_ms=? WHERE id=? AND state='leased' AND lease_id=? AND worker_id=? AND lease_until_ms>? AND deadline_ms>? RETURNING id").get(now+this.leaseMs,id,token,workerId,now,now);
    if(!row)throw fault('STALE_LEASE',409,'lease');return {renewed:true,leaseUntil:now+this.leaseMs};
  }
  complete(id,token,workerId,result){return this.transaction(()=>{
    const row=this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    if(!row)throw fault('JOB_NOT_FOUND',404);
    const resultHash=hash(result);
    if(row.state==='succeeded'||row.state==='failed'){
      if(row.lease_id===token&&row.worker_id===workerId&&row.response&&hash(unseal(row.response,this.key))===resultHash)return {acknowledged:true,duplicate:true};
      throw fault('STALE_LEASE',409,'lease');
    }
    if(row.state!=='leased'||row.lease_id!==token||row.worker_id!==workerId||row.lease_until_ms<=this.clock())throw fault('STALE_LEASE',409,'lease');
    const bytes=Buffer.byteLength(JSON.stringify(result));
    if(bytes>22*1024**2||!Number.isInteger(result.status)||result.status<200||result.status>599)throw fault('RESULT_LIMIT',413,'worker');
    const terminal=result.status>=500?'failed':'succeeded',now=this.clock();
    this.db.prepare('UPDATE jobs SET state=?,response=?,result_bytes=?,finished_ms=?,execution_ms=?,db_ms=?,payload=NULL,payload_bytes=0,error_code=?,http_status=? WHERE id=?')
      .run(terminal,seal(result,this.key),bytes,now,now-row.started_ms,Math.max(0,Number(result.dbMs)||0),result.status>=500?(result.body?.code||'EXECUTION_FAILED'):null,result.status,id);
    if(row.kind==='write'&&result.status<400)this.db.prepare("UPDATE settings SET value=value+1 WHERE key='epoch'").run();
    this.event(id,'completed',result.status>=400?String(result.status):null);
    this.db.prepare('UPDATE workers SET last_result_ms=? WHERE id=?').run(now,workerId);
    return {acknowledged:true,duplicate:false};
  });}
  lookup(operationId,principal){
    this.expire();const row=this.db.prepare('SELECT * FROM jobs WHERE operation_id=? AND principal=?').get(operationId,hash(principal));
    if(!row)throw fault('JOB_NOT_FOUND',404,'lookup');return this.public(row);
  }
  public(row){return {app:APP,jobId:row.id,operationId:row.operation_id,operation:row.operation,state:row.state,createdAt:row.created_ms,deadline:row.deadline_ms,errorCode:row.error_code||null,result:row.response?unseal(row.response,this.key):null};}
  acknowledge(operationId,principal){const row=this.db.prepare('UPDATE jobs SET result_ack_ms=? WHERE operation_id=? AND principal=? RETURNING id').get(this.clock(),operationId,hash(principal));if(!row)throw fault('JOB_NOT_FOUND',404);return {acknowledged:true};}
  status(){
    this.expire();const now=this.clock();
    const worker=this.db.prepare('SELECT * FROM workers ORDER BY last_seen_ms DESC LIMIT 1').get();
    const online=Boolean(worker&&now-worker.last_seen_ms<=this.workerStaleMs),dbReady=online&&Boolean(worker.db_ready);
    const counts=Object.fromEntries(this.db.prepare('SELECT state,count(*) AS count FROM jobs GROUP BY state').all().map(x=>[x.state,x.count]));
    const samples=this.db.prepare('SELECT operation,queue_ms,execution_ms,db_ms,request_bytes,result_bytes,kind,finished_ms FROM jobs WHERE finished_ms IS NOT NULL ORDER BY finished_ms DESC LIMIT 2048').all();
    const operations={};for(const sample of samples){const value=operations[sample.operation]??={count:0,requestBytes:0,resultBytes:0};value.count++;value.requestBytes+=sample.request_bytes||0;value.resultBytes+=sample.result_bytes||0;}
    const stat=key=>{const values=samples.map(x=>x[key]).filter(x=>typeof x==='number').sort((a,b)=>a-b);return {samples:values.length,p50:values[Math.floor((values.length-1)*0.5)]||0,p95:values[Math.floor((values.length-1)*0.95)]||0,max:values.at(-1)||0};};
    const age=this.db.prepare("SELECT min(created_ms) AS oldest,sum(payload_bytes) AS bytes FROM jobs WHERE state IN ('pending','leased','review_required')").get();
    const backpressure=this.db.prepare("SELECT count(*) AS count FROM events WHERE kind='backpressure' AND at_ms>?").get(now-5*60*1000).count;
    const anomalies=this.db.prepare("SELECT count(*) AS count FROM events WHERE kind='anomaly' AND at_ms>?").get(now-5*60*1000).count;
    return {app:APP,live:true,ready:dbReady,stage:!online?'worker':!dbReady?'database':'ready',reasonCode:!online?'WORKER_SILENT':!dbReady?(worker.db_code||'DATABASE_UNAVAILABLE'):null,
      writeAdmissionOpen:this.db.prepare("SELECT value FROM settings WHERE key='writes_open'").get().value===1,
      unacknowledgedWrites:this.db.prepare("SELECT count(*) AS count FROM jobs WHERE kind='write' AND state='succeeded' AND http_status<400 AND result_ack_ms IS NULL").get().count,
      worker:{online,id:worker?.id||null,lastSeenAt:worker?.last_seen_ms||null,lastPollAt:worker?.last_poll_ms||null,lastResultAt:worker?.last_result_ms||null,dbReady,pool:worker?JSON.parse(worker.db_pool):null},counts,
      capacity:{maxJobs:this.maxJobs,maxBytes:this.maxBytes,activeBytes:age.bytes||0,oldestAgeMs:age.oldest?now-age.oldest:0},
      activeJobIds:this.db.prepare("SELECT id FROM jobs WHERE state IN ('pending','leased','review_required') ORDER BY created_ms LIMIT 8").all().map(x=>x.id),
      operations,timeouts:this.db.prepare("SELECT count(*) AS n FROM jobs WHERE error_code IN ('READ_DEADLINE','OUTCOME_REQUIRES_RECONCILIATION')").get().n,
      queueMs:stat('queue_ms'),executionMs:stat('execution_ms'),databaseMs:stat('db_ms'),requestBytes:stat('request_bytes'),resultBytes:stat('result_bytes'),
      lastSuccessfulRead:this.db.prepare("SELECT max(finished_ms) AS time FROM jobs WHERE kind='read' AND state='succeeded'").get().time,
      lastSuccessfulWrite:this.db.prepare("SELECT max(finished_ms) AS time FROM jobs WHERE kind='write' AND state='succeeded'").get().time,
      epoch:this.db.prepare("SELECT value FROM settings WHERE key='epoch'").get().value,
      alerts:[...(!online?['WORKER_SILENT']:[]),...(online&&!dbReady?['DATABASE_UNAVAILABLE']:[]),...(age.oldest&&now-age.oldest>30000?['SUSTAINED_QUEUE_AGE']:[]),...(backpressure>=10?['REPEATED_BACKPRESSURE']:[]),...(anomalies?['IDEMPOTENCY_OR_LEASE_ANOMALY']:[]),...(counts.review_required?['WRITE_RECONCILIATION_REQUIRED']:[])]};
  }
  cleanup(){
    // Retain unresolved writes. Acknowledged writes retain a company-DB receipt independently.
    const now=this.clock();this.db.prepare("DELETE FROM jobs WHERE kind='read' AND state IN ('succeeded','failed') AND finished_ms<?").run(now-3600000);
    this.db.prepare("UPDATE jobs SET state='archived',response=NULL,result_bytes=0 WHERE kind='write' AND state IN ('succeeded','failed') AND result_ack_ms IS NOT NULL AND finished_ms<?").run(now-86400000);
    this.db.prepare('DELETE FROM events WHERE id NOT IN(SELECT id FROM events ORDER BY id DESC LIMIT 10000)').run();
    this.db.exec('PRAGMA wal_checkpoint(PASSIVE)');
  }
  admission(open){this.db.prepare("UPDATE settings SET value=? WHERE key='writes_open'").run(open?1:0);this.event(null,open?'writes_opened':'writes_paused');return {writeAdmissionOpen:open};}
  close(){this.db.close();}
}
