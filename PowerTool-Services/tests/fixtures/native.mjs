import EmbeddedPostgres from 'embedded-postgres16';
import {Pool} from 'pg';
import net from 'node:net';
import {mkdtemp,appendFile,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {seedCompany} from './company.mjs';

export async function freePort(){const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));return port;}
export async function nativeCompany(options={}){
  const directory=await mkdtemp(path.join(tmpdir(),'power-tool5-native-')),port=await freePort(),password=randomBytes(24).toString('hex');
  const log=path.join(directory,'postgres.log');
  const pg=new EmbeddedPostgres({databaseDir:path.join(directory,'data'),user:'power_tool_test',password,port,persistent:true,createPostgresUser:false,autoRehydrateSymlinks:true,
    initdbFlags:['--locale=C','--encoding=UTF8'],postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories=','-c','shared_buffers=32MB','-c','max_connections=20','-c','work_mem=2MB'],
    onLog:message=>appendFile(log,String(message)+'\n').catch(()=>{}),onError:message=>appendFile(log,String(message)+'\n').catch(()=>{})});
  async function stop(){if(pg.process&&pg.process.exitCode!==null){pg.process=undefined;return;}await pg.stop();}
  const keepAlive=setInterval(()=>{},1000);
  try{
    const old=process.umask(0o077);try{await pg.initialise();}finally{process.umask(old);}
    await pg.start();
    const bootstrap=new Pool({host:'127.0.0.1',port,user:'power_tool_test',password,database:'postgres',max:1});
    try{await bootstrap.query('CREATE DATABASE power_tool5_synthetic');}finally{await bootstrap.end();}
    const config={host:'127.0.0.1',port,user:'power_tool_test',password,database:'power_tool5_synthetic',max:2,connectionTimeoutMillis:2500,query_timeout:7000};
    const pool=new Pool(config);pool.on('error',()=>{});await seedCompany(pool,options);
    const version=(await pool.query('SELECT version() AS version')).rows[0].version;
    if(!version.includes('PostgreSQL 16.15'))throw new Error('Unexpected native test version');
    return {pool,pg,port,directory,config,version,log,
      restart:async()=>{await stop();await pg.start();},
      stopCluster:stop,
      close:async()=>{if(!pool.ended)await pool.end();await stop();await rm(directory,{recursive:true,force:true});}};
  }catch(error){await stop().catch(()=>{});throw error||new Error('Native PostgreSQL startup failed; see '+log);}
  finally{clearInterval(keepAlive);}
}
