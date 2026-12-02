import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticStack,client} from './fixtures/stack.mjs';

test('dedicated queue/workstation/company database performs bounded reads and authenticates existing roles',async()=>{
  const stack=await syntheticStack({items:12,requests:6});
  try{
    const api=client(stack.gateway.url);
    const health=await api('/health');assert.equal(health.status,200,JSON.stringify(health.body));
    const categories=await api('/categories');assert.equal(categories.status,200,JSON.stringify(categories.body));assert.equal(categories.body.length,2);
    assert.equal((await api('/v5/page?kind=approved&limit=5')).status,401);
    const login=await api('/auth/login','POST',{username:'test-admin',password:'synthetic-admin-password-5'});assert.equal(login.status,200,JSON.stringify(login.body));assert.equal(login.body.role,'admin');
    const page=await api('/v5/page?kind=approved&limit=5');assert.equal(page.status,200,JSON.stringify(page.body));assert.ok(page.body.rows.length<=5);assert.ok(page.body.rows.every(x=>!('toolImages'in x)));
    const staff=await api('/staff/accounts?adminUsername=test-admin');assert.equal(staff.status,200,JSON.stringify(staff.body));assert.ok(staff.body.every(x=>!('password'in x)));
    const totals=await api('/v5/summary');assert.equal(totals.status,200,JSON.stringify(totals.body));
  }finally{await stack.close();}
});
