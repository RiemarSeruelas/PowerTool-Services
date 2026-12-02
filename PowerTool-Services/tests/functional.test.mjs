import {describe,it,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {nativeCompany} from './fixtures/native.mjs';
import {syntheticStack,client} from './fixtures/stack.mjs';

const tinyImage='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nGQAAAAASUVORK5CYII=';
describe('native company PostgreSQL business compatibility through the dedicated pipeline',()=>{
  let company,stack,admin,visitor,reviewer,categories,created,item;
  before(async()=>{
    company=await nativeCompany({items:120,requests:60});stack=await syntheticStack({company});
    admin=client(stack.gateway.url);visitor=client(stack.gateway.url);reviewer=client(stack.gateway.url);
    assert.equal((await admin('/auth/login','POST',{username:'test-admin',password:'synthetic-admin-password-5'})).status,200);
    assert.equal((await reviewer('/auth/login','POST',{username:'test-reviewer',password:'synthetic-reviewer-password-5'})).status,200);
    categories=(await visitor('/categories')).body;
  });
  after(async()=>{await stack?.close();await company?.close();});
  it('preserves fixed ELC/Portable categories and blocks public builder access',async()=>{
    assert.deepEqual(categories.map(x=>x.id),['cat-elc','cat-portable-tool']);
    assert.equal((await visitor('/categories/cat-portable-tool','PUT',categories[1])).status,401);
    assert.equal((await reviewer('/categories/cat-portable-tool','PUT',categories[1])).status,401);
    const portable={...categories[1],reviewQuestions:[{id:'guard',label:'Guard complete?',type:'yesno',required:true,options:[]}]};
    const result=await admin('/categories/cat-portable-tool','PUT',portable);assert.equal(result.status,200,JSON.stringify(result.body));
  });
  it('creates a request once and returns the identical receipt after a repeated operation',async()=>{
    const id=randomUUID(),body={itemName:'Synthetic controlled drill',site:'Dressings',submittedBy:'Synthetic applicant',categoryId:'cat-portable-tool',toolImages:[tinyImage],detailValues:{}};
    const first=await visitor('/requests','POST',body,id);assert.equal(first.status,201,JSON.stringify(first.body));
    const replay=await visitor('/requests','POST',body,id);assert.equal(replay.status,201);assert.deepEqual(replay.body,first.body);created=first.body;
    assert.equal((await company.pool.query('SELECT count(*)::int AS n FROM power_tool.power_tool_requests WHERE id=$1',[created.id])).rows[0].n,1);
    assert.equal((await visitor('/requests','POST',{...body,itemName:'Changed'},id)).status,409);
  });
  it('retains reference lookup, required checklists and one winning approval/QR',async()=>{
    const ref=await visitor('/requests/reference/'+created.referenceId);assert.equal(ref.status,200,JSON.stringify(ref.body));
    const bad=await admin('/requests/'+created.id+'/approve','POST',{role:'admin',expiresAt:'2030-12-31',specificCriteriaId:'angle-grinder',reviewAnswers:{}});assert.equal(bad.status,400,JSON.stringify(bad.body));
    const id=randomUUID(),body={role:'admin',expiresAt:'2030-12-31',specificCriteriaId:'angle-grinder',reviewAnswers:{guard:'Yes'},reviewedBy:'Synthetic admin'};
    const good=await admin('/requests/'+created.id+'/approve','POST',body,id);assert.equal(good.status,201,JSON.stringify(good.body));item=good.body.item;assert.ok(item.qrId);assert.ok(item.qrImageDataUrl.startsWith('data:image/svg+xml;base64,'));
    assert.deepEqual((await admin('/requests/'+created.id+'/approve','POST',body,id)).body,good.body);
    const again=await reviewer('/requests/'+created.id+'/approve','POST',{...body,role:'reviewer'});assert.equal(again.status,200,JSON.stringify(again.body));assert.equal(again.body.item.id,item.id);
    const qr=await visitor('/items/qr/'+item.qrId);assert.equal(qr.status,200,JSON.stringify(qr.body));assert.equal(qr.body.id,item.id);assert.equal(qr.body.referenceId,created.referenceId);
  });
  it('keeps item editing, renewal history, archive and restore and protects anonymous writes',async()=>{
    assert.equal((await visitor('/items/'+item.id,'PATCH',{itemName:'Forbidden'})).status,401);
    const edited=await admin('/items/'+item.id,'PATCH',{itemName:'Renamed synthetic tool'});assert.equal(edited.status,200);assert.equal(edited.body.itemName,'Renamed synthetic tool');
    assert.ok(edited.body.toolImages?.length,'Projection must never remove full detail images');
    const renew=await admin('/items/items-000005/renew','POST',{expiresAt:'2031-12-31',role:'admin',reviewAnswers:{},reviewNote:'Synthetic renewal'});assert.equal(renew.status,200,JSON.stringify(renew.body));assert.equal(renew.body.renewalHistory.length,1);
    assert.equal((await admin('/items/'+item.id+'/archive','POST',{archiveNote:'Synthetic'})).body.validity.status,'archived');
    assert.equal((await admin('/items/'+item.id+'/restore','POST',{})).body.validity.status,'valid');
  });
  it('preserves staff password confirmation, no password disclosure and last-reviewer protection',async()=>{
    const denied=await admin('/staff/reviewers','POST',{adminUsername:'test-admin',adminPassword:'wrong',username:'test.new',password:'test-password-new'});assert.equal(denied.status,403);
    const added=await admin('/staff/reviewers','POST',{adminUsername:'test-admin',adminPassword:'synthetic-admin-password-5',username:'test.new',password:'test-password-new'});assert.equal(added.status,201,JSON.stringify(added.body));assert.ok(!('password'in added.body));
    const page=await admin('/v5/staff?limit=2');assert.equal(page.status,200);assert.equal(page.body.rows.length,2);assert.ok(page.body.total>=3);assert.ok(page.body.rows.every(x=>!('password'in x)));
    const empty=await admin('/v5/staff?limit=2&offset=9999');assert.equal(empty.body.rows.length,0);assert.equal(empty.body.total,page.body.total);assert.equal(empty.body.reviewerCount,2);
    assert.equal((await admin('/staff/reviewers/'+added.body.id,'DELETE',{adminPassword:'synthetic-admin-password-5'})).status,200);
    const row=(await company.pool.query("SELECT id FROM power_tool.power_tool_staff_accounts WHERE record->>'username'='test-reviewer'")).rows[0];
    assert.equal((await admin('/staff/reviewers/'+row.id,'DELETE',{adminPassword:'synthetic-admin-password-5'})).status,409);
  });
  it('retains usage/QR/checklist audits and deduplicates repeated business event keys',async()=>{
    const sessionId='synthetic-session-'+randomUUID();
    assert.equal((await visitor('/usage/visit','POST',{sessionId,path:'/power-tool/'})).status,200);
    const event={sessionId,path:'/power-tool/',type:'qr_open',targetId:item.id};
    const first=await visitor('/usage/event','POST',event),second=await visitor('/usage/event','POST',event);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.counted,true);assert.equal(second.body.counted,false);
    const totals=(await company.pool.query('SELECT record FROM power_tool.power_tool_usage WHERE singleton=true')).rows[0].record;assert.equal(totals.totalQrOpens,1);
    assert.ok((await company.pool.query('SELECT count(*)::int AS n FROM power_tool."power_tool-logs"')).rows[0].n>=1);
    assert.ok((await company.pool.query('SELECT count(*)::int AS n FROM power_tool_pipeline.audit_events')).rows[0].n>=1);
  });
  it('bounds every list page, returns exact totals and filters beyond the first page',async()=>{
    const first=await admin('/v5/page?kind=approved&limit=10&offset=0');assert.equal(first.status,200);assert.equal(first.body.rows.length,10);assert.ok(first.body.total>10);assert.equal(first.body.nextOffset,10);
    const second=await admin('/v5/page?kind=approved&limit=10&offset=10');assert.equal(second.status,200);assert.notEqual(second.body.rows[0].id,first.body.rows[0].id);
    assert.ok(second.body.rows.every(x=>!('toolImages'in x)&&!('renewalHistory'in x)));
    const filtered=await admin('/v5/page?kind=approved&search='+encodeURIComponent('Renamed synthetic'));assert.equal(filtered.body.total,1);assert.equal(filtered.body.rows[0].id,item.id);
    assert.equal((await admin('/v5/page?kind=approved&limit=999999')).status,400);
  });
  it('list validity matches Manila date conversion and rejects malformed dates; search is literal',async()=>{
    const previous=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.now()-86400000));
    await company.pool.query("UPDATE power_tool.power_tool_items SET record=record||$1::jsonb WHERE id='items-000002'",[JSON.stringify({itemName:'Timezone boundary marker',expiresAt:previous+'T23:30:00-12:00',archivedAt:null})]);
    assert.equal((await admin('/v5/page?kind=approved&search=Timezone%20boundary%20marker')).body.total,1);
    await company.pool.query("UPDATE power_tool.power_tool_items SET record=record||$1::jsonb WHERE id='items-000002'",[JSON.stringify({expiresAt:'9999-99-99'})]);
    assert.equal((await admin('/v5/page?kind=approved&search=Timezone%20boundary%20marker')).body.total,0);
    await company.pool.query("UPDATE power_tool.power_tool_items SET record=record||$1::jsonb WHERE id='items-000002'",[JSON.stringify({itemName:'Literal _% marker',expiresAt:'2030-12-31'})]);
    assert.equal((await admin('/v5/page?kind=approved&search='+encodeURIComponent('_%'))).body.total,1);
  });
});
