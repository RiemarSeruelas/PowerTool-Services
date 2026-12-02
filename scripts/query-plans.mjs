import {nativeCompany} from '../tests/fixtures/native.mjs';
import {readFile,writeFile} from 'node:fs/promises';
const fixture=await nativeCompany({items:2000,requests:2000});
try{
 const ddl=await readFile(new URL('../sql/002-optional-query-indexes.sql',import.meta.url),'utf8');for(const statement of ddl.split(';').filter(x=>x.trim()))await fixture.pool.query(statement);
 await fixture.pool.query('ANALYZE power_tool.power_tool_items');
 const queries={qr:"SELECT record FROM power_tool.power_tool_items WHERE record->>'qrId'='TEST-QR-119' LIMIT 2",request:"SELECT record FROM power_tool.power_tool_requests WHERE upper(coalesce(record->>'referenceId',id))=upper('requests-000001') LIMIT 2",page:"SELECT record-'toolImages'-'toolImage' FROM power_tool.power_tool_items ORDER BY record->>'expiresAt',id LIMIT 25"};
 const plans={};for(const [name,sql] of Object.entries(queries))plans[name]=(await fixture.pool.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+sql)).rows[0]['QUERY PLAN'];
 await writeFile(process.argv[2]||'evidence/query-plans.json',JSON.stringify({status:'passed',syntheticOnly:true,rowsPerEntity:2000,plans,limitation:'Substring search and exact aggregate counts still scan qualifying rows on the company DB; no photos or full collections are transferred to Ubuntu'},null,2));
}finally{await fixture.close();}
