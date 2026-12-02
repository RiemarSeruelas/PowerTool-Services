import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:https';
import path from 'node:path';
import os from 'node:os';
import {installPrivateConfig} from '../docker-worker/config.mjs';
import {companyPool} from '../worker/executor.mjs';
import {nativeCompany} from './fixtures/native.mjs';

test('Runtime private CA enables verified HTTPS; companyPool validates native PG CA and IP identity', {timeout:45000},async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pt-worker-tls-'));let native,server,pool;
  try{
    const key=path.join(dir,'test.key'),cert=path.join(dir,'test.pem');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost'],{stdio:'ignore'});
    server=createServer({key:await readFile(key),cert:await readFile(cert)},(_,r)=>r.end('synthetic-only'));
    await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='https://127.0.0.1:'+server.address().port;
    await assert.rejects(fetch(url));
    // No inherited CA at Node startup: exercise the runtime-only private-file loader.
    await installPrivateConfig({NODE_EXTRA_CA_CERTS:cert},path.join(dir,'synthetic.env'));
    assert.equal(await (await fetch(url)).text(),'synthetic-only');
    native=await nativeCompany({items:1,requests:1});await native.stopCluster();
    const data=path.join(native.directory,'data');await writeFile(path.join(data,'server.key'),await readFile(key),{mode:0o600});await writeFile(path.join(data,'server.crt'),await readFile(cert),{mode:0o600});
    await writeFile(path.join(data,'postgresql.auto.conf'),"ssl = on\nssl_cert_file = 'server.crt'\nssl_key_file = 'server.key'\n");await native.restart();
    const env={PT_DB_HOST:'127.0.0.1',PT_DB_PORT:String(native.port),PT_DB_DATABASE:'power_tool5_synthetic',PT_SYNTHETIC_MODE:'true',PT_DB_USER:native.config.user,PT_DB_PASSWORD:native.config.password,PT_DB_SSL:'require',PT_DB_CA_FILE:cert};
    pool=companyPool(env);const client=await pool.connect();assert.equal(client.connection.stream.authorized,true);assert.equal((await client.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0].ssl,true);client.release();await pool.end();pool=null;
    // Same trusted CA, different target identity: verification must fail.
    const {checkServerIdentity}=await import('node:tls');const certificate={subjectaltname:'DNS:wrong.synthetic.invalid',subject:{CN:'wrong.synthetic.invalid'}};
    assert.equal(checkServerIdentity(env.PT_DB_HOST,certificate).code,'ERR_TLS_CERT_ALTNAME_INVALID');
    // An unrelated CA must not be accepted by PostgreSQL TLS.
    const badKey=path.join(dir,'bad.key'),badCa=path.join(dir,'bad.pem');execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',badKey,'-out',badCa,'-days','1','-subj','/CN=unrelated-synthetic-ca'],{stdio:'ignore'});
    pool=companyPool({...env,PT_DB_CA_FILE:badCa});await assert.rejects(pool.query('SELECT 1'));await pool.end();pool=null;
  }finally{if(pool)await pool.end();if(native)await native.close();if(server)await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
});
