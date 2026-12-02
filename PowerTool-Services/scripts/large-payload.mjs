import {processes,resource} from '../tests/fixtures/process-stack.mjs';
import {client} from '../tests/fixtures/stack.mjs';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const out=path.resolve(process.argv[2]||'evidence/large-payload');await mkdir(out,{recursive:true,mode:0o700});let s,timer;const samples=[];const report={status:'running',syntheticOnly:true,productionChanged:false};
try{
 s=await processes({items:20,requests:10,out});const api=client(s.base);timer=setInterval(async()=>{samples.push(Object.fromEntries(await Promise.all(Object.entries(s.children).map(async([name,p])=>[name,await resource(p.pid)]))));},50);
 // Exactly the existing app's total-image limit: two valid-prefix base64 strings, each under 12M chars.
 const prefix='data:image/png;base64,',images=[prefix+'A'.repeat(9000000-prefix.length),prefix+'B'.repeat(8999900-prefix.length)];
 const body={itemName:'Large synthetic image request',site:'Dressings',submittedBy:'Synthetic',categoryId:'cat-portable-tool',toolImages:images},key=randomUUID();const t=performance.now();const response=await api('/requests','POST',body,key);assert.equal(response.status,201,JSON.stringify(response.body)?.slice(0,200));
 const replay=await api('/requests','POST',body,key);assert.equal(replay.status,201);assert.equal(replay.body.id,response.body.id);
 assert.equal(Number((await s.company.pool.query('SELECT count(*) AS n FROM power_tool.power_tool_requests WHERE id=$1',[response.body.id])).rows[0].n),1);
 const rejected=await api('/requests','POST',{...body,toolImages:['data:image/png;base64,'+'A'.repeat(12000001)]});assert.equal(rejected.status,400);
 report.status='passed';report.requestBytes=Buffer.byteLength(JSON.stringify(body));report.durationIncludingReplayMs=performance.now()-t;report.peakRssBytes=Object.fromEntries(['api','bridge','worker'].map(name=>[name,Math.max(0,...samples.map(x=>x[name].rssBytes||0))]));report.checks=['existing total photo limit preserved','exact replay without duplicate record','oversized individual photo rejected'];
}catch(error){report.status='failed';report.error={message:error.message,code:error.code};process.exitCode=1;}
finally{clearInterval(timer);await s?.close();await writeFile(path.join(out,'large-payload-result.json'),JSON.stringify(report,null,2));process.stdout.write('Large payload report: '+out+'/large-payload-result.json\n');}
