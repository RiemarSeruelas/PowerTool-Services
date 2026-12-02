// Historical transport reference only. This is NOT a verified live-production benchmark.
import express from 'express';
import {nativeCompany} from '../tests/fixtures/native.mjs';
import {listen} from '../tests/fixtures/stack.mjs';
import {createExecutor} from '../worker/executor.mjs';
import {randomUUID,randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const fixture=await nativeCompany({items:1000,requests:1200});let server,executor;const calls=[];
async function fullSnapshot(){const db={};for(const [key,table] of Object.entries({categories:'power_tool_categories',legacyCategories:'power_tool_legacy_categories',staffAccounts:'power_tool_staff_accounts',requests:'power_tool_requests',items:'power_tool_items'}))db[key]=(await fixture.pool.query('SELECT record FROM power_tool.'+table+' ORDER BY id')).rows.map(x=>x.record);for(const key of ['meta','usage'])db[key]=(await fixture.pool.query('SELECT record FROM power_tool.power_tool_'+key+' WHERE singleton=true')).rows[0].record;return db;}
try{
 const app=express();app.use(express.json({limit:'32mb'}));app.post('/api/power-tool/read',async(_req,res)=>{const result={result:await fullSnapshot()};calls.push({endpoint:'read',requestBytes:2,responseBytes:Buffer.byteLength(JSON.stringify(result))});res.json(result);});
 // Echo-only baseline measures legacy before/after transfer; it intentionally does not overwrite rows.
 app.post('/api/power-tool/write',(req,res)=>{const result={result:req.body.after};calls.push({endpoint:'write',requestBytes:Buffer.byteLength(JSON.stringify(req.body)),responseBytes:Buffer.byteLength(JSON.stringify(result))});res.json(result);});
 server=await listen(app);process.env.COMPANY_API_BASE_URL=server.url+'/';process.env.COMPANY_API_KEY=randomBytes(32).toString('hex');process.env.COMPANY_API_MODE='legacy';
 const old=await import('../server/remoteDataStore.js');const timings=[];
 for(let i=0;i<10;i++){const start=performance.now();await old.readDb();timings.push(performance.now()-start);}
 const snapshot=await old.readDb();snapshot.items[0].site='Dressings';const start=performance.now();await old.writeDb(snapshot);const oldWriteMs=performance.now()-start;
 executor=await createExecutor({pool:fixture.pool});await executor.health();const after=[];let read;
 for(let i=0;i<10;i++){const t=performance.now();read=await executor.execute({app:'power-tool',operationId:randomUUID(),principal:'staff:test-reviewer',actor:{username:'test-reviewer',role:'reviewer'},method:'GET',path:'/api/v5/page',query:{kind:'approved',limit:'25',offset:String(i)}});assert.equal(read.status,200);after.push(performance.now()-t);}
 const mutation={app:'power-tool',operationId:randomUUID(),principal:'staff:test-admin',actor:{username:'test-admin',role:'admin'},method:'PATCH',path:'/api/items/items-000001',body:{itemName:'Profile synthetic edit'}};const t=performance.now(),written=await executor.execute(mutation);assert.equal(written.status,200);const newWriteMs=performance.now()-t;
 const percentile=(x,p)=>[...x].sort((a,b)=>a-b)[Math.ceil(x.length*p)-1],oldRead=calls.find(x=>x.endpoint==='read'),oldWrite=calls.find(x=>x.endpoint==='write'),newReadBytes=Buffer.byteLength(JSON.stringify(read.body));
 const report={status:'passed',syntheticOnly:true,productionChanged:false,scope:'Shipped historical full-snapshot client over local HTTP versus dedicated bounded company executor. New timing excludes Ubuntu queue/WAN; use soak for full-pipeline latency. Historical write is echo-only, no legacy production data mutation.',fixture:{items:1000,requests:1200},reference:{source:'historical 13.3.1 remoteDataStore.js preserved in this project',read:{count:10,p50Ms:percentile(timings,.5),p95Ms:percentile(timings,.95),...oldRead},write:{ms:oldWriteMs,...oldWrite},mutationJobContract:'At least one full read plus one full before/after write'},dedicated:{read:{count:10,p50Ms:percentile(after,.5),p95Ms:percentile(after,.95),responseBytes:newReadBytes,pageRows:read.body.rows.length,total:read.body.total},write:{ms:newWriteMs,requestBytes:Buffer.byteLength(JSON.stringify(mutation)),responseBytes:Buffer.byteLength(JSON.stringify(written.body))},mutationJobContract:'One business operation job; targeted company transaction and durable receipt'},readPayloadReductionPercent:(1-newReadBytes/oldRead.responseBytes)*100,knownLimits:['Actual stopped Power Tool source/config still unavailable','Detail photo uploads retain original 20MiB application limit','Existing usage singleton is patched server-side; large historical usage JSON still has a database-side cost']};
 await writeFile(process.argv[2]||'evidence/before-after.json',JSON.stringify(report,null,2));
}finally{await new Promise(r=>server?server.server.close(r):r());if(executor)await executor.close();await fixture.close();}
