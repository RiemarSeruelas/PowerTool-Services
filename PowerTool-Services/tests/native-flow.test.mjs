import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeCompany} from './fixtures/native.mjs';
import {syntheticStack,client} from './fixtures/stack.mjs';

test('native PostgreSQL16.15 executes the full dedicated path and survives a database restart',async()=>{
  const company=await nativeCompany({items:30,requests:20});
  const stack=await syntheticStack({company});
  try{
    const api=client(stack.gateway.url);
    assert.equal((await api('/categories')).status,200);
    const login=await api('/auth/login','POST',{username:'test-admin',password:'synthetic-admin-password-5'});
    assert.equal(login.status,200,JSON.stringify(login.body));
    const page=await api('/v5/page?kind=approved&limit=10');assert.equal(page.status,200,JSON.stringify(page.body));
    await company.restart();await stack.worker.heartbeat();
    assert.equal((await api('/v5/summary')).status,200);
    const receipts=await company.pool.query('SELECT count(*)::int AS count FROM power_tool_pipeline.operation_receipts');assert.ok(receipts.rows[0].count>=3);
  }finally{await stack.close();await company.close();}
});
