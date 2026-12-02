import {current,query} from './context.mjs';
import {fault,canonical,route} from '../shared/protocol.mjs';
import {mergeUsage,emptyUsage} from './usage.mjs';
import {isIP} from 'node:net';

export const TABLES={categories:'power_tool_categories',legacyCategories:'power_tool_legacy_categories',staffAccounts:'power_tool_staff_accounts',requests:'power_tool_requests',items:'power_tool_items'};
const BASELINE=Symbol('bounded-baseline');
let connected=false,lastSuccess=null;
const schema='"power_tool"';
const table=key=>schema+'."'+TABLES[key]+'"';
const text=value=>String(value??'').trim();
const maxPage=100;
export function pageOptions(q={}){
  const limit=Number(q.limit||50),offset=Number(q.offset||0);
  if(!Number.isInteger(limit)||limit<1||limit>maxPage||!Number.isInteger(offset)||offset<0||offset>1000000)throw fault('INVALID_PAGE',400,'validation');
  return {limit,offset};
}
async function records(key,condition='true',values=[],limit=101,expression='record'){
  const rows=await query(`SELECT id,md5(record::text) AS version,${expression} AS record FROM ${table(key)} WHERE ${condition} ORDER BY id LIMIT $${values.length+1}`,[...values,limit]);
  remember(key,rows.rows);
  return rows.rows.map(x=>x.record);
}
function remember(key,rows){const ctx=current();ctx.versions??={};ctx.versions[key]??={};for(const row of rows)ctx.versions[key][row.id]=row.version;}
function snapshot(db){const baseline={collections:{},versions:structuredClone(current().versions||{}),usage:structuredClone(db.usage)};for(const key of Object.keys(TABLES))baseline.collections[key]=new Map(db[key].map(x=>[String(x.id),structuredClone(x)]));return baseline;}
function attach(db){Object.defineProperty(db,BASELINE,{value:snapshot(db),configurable:true});return db;}
async function scopedUsage(lock=false){
  const {input}=current(),b=input.body||{},ip=input.metadata?.ip||'unknown';
  const sid=text(b.sessionId).slice(0,120)||'anonymous-'+ip;
  const event=sid+':'+text(b.type).toLowerCase()+':'+(text(b.targetId).slice(0,120)||'unknown');
  const result=await query(`SELECT jsonb_build_object(
    'totalVisits',coalesce(record->'totalVisits','0'::jsonb),'totalQrOpens',coalesce(record->'totalQrOpens','0'::jsonb),
    'totalChecklistViews',coalesce(record->'totalChecklistViews','0'::jsonb),
    'sessions',CASE WHEN record->'sessions'->$1 IS NULL THEN '{}'::jsonb ELSE jsonb_build_object($1,record->'sessions'->$1) END,
    'ips',CASE WHEN record->'ips'->$2 IS NULL THEN '{}'::jsonb ELSE jsonb_build_object($2,record->'ips'->$2) END,
    'events',CASE WHEN record->'events'->$3 IS NULL THEN '{}'::jsonb ELSE jsonb_build_object($3,record->'events'->$3) END) AS record
    FROM ${schema}.power_tool_usage WHERE singleton=true ${lock?'FOR UPDATE':''}`,[sid,ip,event]);
  return result.rows[0]?.record||emptyUsage();
}
export async function readDb(){
  const {input}=current(),p=input.path,b=input.body||{},q=input.query||{},operation=route(input.method,p);
  const db={meta:{appName:'Power Tool',version:12},usage:emptyUsage(),...Object.fromEntries(Object.keys(TABLES).map(k=>[k,[]]))};
  if(operation.name==='categories'||/^(category|request|item)/.test(operation.name)||operation.name==='login'){
    db.categories=await records('categories','true',[],101);
    if(db.categories.length>100)throw fault('REFERENCE_LIMIT_REQUIRES_REVIEW',413,'database');
  }
  const names=[input.actor?.username,b.username,b.adminUsername,b.accountUsername,q.adminUsername].filter(Boolean).map(x=>text(x).toLowerCase());
  if(names.length)db.staffAccounts=await records('staffAccounts',"lower(record->>'username')=ANY($1::text[])",[names],101);
  if(operation.name==='staff.list'){
    db.staffAccounts=await records('staffAccounts','true',[],201);
    if(db.staffAccounts.length>200)throw fault('USE_PAGINATED_STAFF_ENDPOINT',413,'database');
  }
  if(operation.name==='staff.delete'){
    const id=decodeURIComponent(p.split('/').at(-1));
    const extra=await records('staffAccounts','id=$1',[id],2);
    db.staffAccounts=[...new Map([...db.staffAccounts,...extra].map(x=>[x.id,x])).values()];
  }
  if(operation.name==='requests.list'){
    const {limit,offset}=pageOptions(q),values=[];let condition='true';
    if(q.status){values.push(q.status);condition="record->>'status'=$1";}
    const result=await query(`SELECT id,md5(record::text) AS version,record-'toolImages'-'toolImage'-'reviewQuestionsSnapshot'-'specificReviewGroupsSnapshot' AS record FROM ${table('requests')} WHERE ${condition} ORDER BY (record->>'status'<>'pending'),record->>'submittedAt' DESC,id LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,limit,offset]);
    remember('requests',result.rows);
    db.requests=result.rows.map(x=>x.record);
  }
  if(operation.name==='request.detail'||operation.name==='request.change'){
    const parts=p.split('/'),byRef=parts[3]==='reference',id=decodeURIComponent(parts[byRef?4:3]);
    db.requests=await records('requests',byRef?"upper(coalesce(record->>'referenceId',id))=upper($1)":'id=$1',[id],2);
    if(db.requests[0]){
      const r=db.requests[0];db.items=await records('items',"id=$1 OR record->>'requestId'=$2",[r.itemId||'',r.id],3);
      db.legacyCategories=await records('legacyCategories','id=$1',[r.categoryId],2);
    }
  }
  if(operation.name==='items.list'){
    const {limit,offset}=pageOptions(q);const params=[],filters=[];
    if(q.includeArchived!=='true')filters.push("coalesce(record->>'archivedAt','')=''");
    if(q.categoryId){params.push(q.categoryId);filters.push("record->>'categoryId'=$"+params.length);}
    if(q.site){params.push('%'+q.site.toLowerCase()+'%');filters.push("lower(record->>'site') LIKE $"+params.length);}
    if(q.search){params.push('%'+q.search.toLowerCase()+'%');filters.push("lower(record::text) LIKE $"+params.length);}
    const result=await query(`SELECT id,md5(record::text) AS version,record-'toolImages'-'toolImage'-'reviewQuestionsSnapshot'-'renewalHistory' AS record FROM ${table('items')} WHERE ${filters.join(' AND ')||'true'} ORDER BY id LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,limit,offset]);remember('items',result.rows);db.items=result.rows.map(x=>x.record);
  }
  if(['item.detail','item.qr','item.update','item.change'].includes(operation.name)){
    const parts=p.split('/'),qr=parts[3]==='qr',id=decodeURIComponent(parts[qr?4:3]);
    db.items=await records('items',qr?"record->>'qrId'=$1":'id=$1',[id],2);
    if(db.items[0]){const item=db.items[0];db.requests=await records('requests',"id=$1 OR record->>'itemId'=$2",[item.requestId||'',item.id],3);}
  }
  if(operation.name==='usage'||operation.name==='login')db.usage=await scopedUsage();
  connected=true;lastSuccess=new Date().toISOString();return attach(db);
}

export async function writeDb(db){
  const baseline=db[BASELINE];if(!baseline)throw fault('BASELINE_REQUIRED',409,'database');
  for(const key of Object.keys(TABLES)){
    const previous=baseline.collections[key],next=new Map(db[key].map(x=>[String(x.id),x]));
    for(const [id,value] of next){
      const before=previous.get(id);if(before&&canonical(before)===canonical(value))continue;
      let result;
      if(before){
        const delta=Object.fromEntries(Object.entries(value).filter(([field,v])=>canonical(before[field])!==canonical(v)));
        const removed=Object.keys(before).filter(field=>!(field in value));
        result=await query(`UPDATE ${table(key)} SET record=(record-$1::text[])||$2::jsonb,updated_at=now() WHERE id=$3 AND md5(record::text)=$4 RETURNING id,md5(record::text) AS version`,[removed,JSON.stringify(delta),id,baseline.versions[key]?.[id]]);
      }
      else{result=await query(`INSERT INTO ${table(key)}(id,record)VALUES($1,$2::jsonb) ON CONFLICT(id)DO NOTHING RETURNING id,md5(record::text) AS version`,[id,JSON.stringify(value)]);}
      if(result.rowCount!==1)throw fault(key==='requests'?'APPROVAL_CONFLICT':'EDIT_CONFLICT',409,'database');
      if(result.rows[0]?.version){current().versions[key]??={};current().versions[key][id]=result.rows[0].version;}
    }
    for(const [id,before] of previous)if(!next.has(id)){
      const result=await query(`DELETE FROM ${table(key)} WHERE id=$1 AND md5(record::text)=$2 RETURNING id`,[id,baseline.versions[key]?.[id]]);
      if(result.rowCount!==1)throw fault('EDIT_CONFLICT',409,'database');
    }
  }
  if(canonical(db.usage)!==canonical(baseline.usage)){
    const stored=await scopedUsage(true),merged=mergeUsage(stored,baseline.usage,db.usage);
    const totals=Object.fromEntries(['totalVisits','totalQrOpens','totalChecklistViews'].map(k=>[k,merged[k]]));
    await query(`UPDATE ${schema}.power_tool_usage SET record=record||$1::jsonb,updated_at=now() WHERE singleton=true`,[JSON.stringify(totals)]);
    for(const key of ['sessions','events','ips']){
      for(const [id,value] of Object.entries(merged[key])){
        if(canonical(stored[key][id])===canonical(value))continue;
        await query(`UPDATE ${schema}.power_tool_usage SET record=jsonb_set(jsonb_set(record,ARRAY[$1]::text[],coalesce(record->$1,'{}'::jsonb),true),ARRAY[$1,$2]::text[],$3::jsonb,true),updated_at=now() WHERE singleton=true`,[key,id,JSON.stringify(value)]);
      }
    }
    db.usage=merged;
  }
  return attach(db);
}

export async function recordPowerToolLog(entry={}){
  const eventType=text(entry.eventType).slice(0,60),eventKey=text(entry.eventKey).slice(0,360);
  if(!eventType||!eventKey)throw fault('AUDIT_KEY_REQUIRED',400,'audit');
  const row=await query(`INSERT INTO ${schema}."power_tool-logs"(event_type,event_key,session_id,ip_address,request_path,request_method,response_status,user_agent,target_id,details)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)ON CONFLICT(event_type,event_key)DO UPDATE SET details=EXCLUDED.details,last_seen_at=now() RETURNING id`,
    [eventType,eventKey,text(entry.sessionId).slice(0,120),text(entry.ipAddress).slice(0,120)||'unknown',text(entry.requestPath).slice(0,500),text(entry.requestMethod).slice(0,20),Number(entry.responseStatus)||200,text(entry.userAgent).slice(0,1000),text(entry.targetId).slice(0,180),JSON.stringify(entry.details||{})]);
  return {stored:true,id:row.rows[0].id};
}

function listWhere(kind,search=''){
  const archived="coalesce(record->>'archivedAt','')<>''",active="coalesce(record->>'archivedAt','')=''";
  // ISO date-only values remain valid through the Manila end of that day.
  const raw="btrim(coalesce(record->>'expiresAt',''))";
  const date=`CASE WHEN ${raw} ~ '^\\d{4}-\\d{2}-\\d{2}$' AND pg_input_is_valid(${raw},'date') THEN ${raw} WHEN ${raw} ~ '^\\d{4}-\\d{2}-\\d{2}T' AND pg_input_is_valid(${raw},'timestamptz') THEN to_char(${raw}::timestamptz AT TIME ZONE 'Asia/Manila','YYYY-MM-DD') ELSE '' END`;
  const valid=date+">=to_char(now() AT TIME ZONE 'Asia/Manila','YYYY-MM-DD')";
  const rules={pending:['requests',active+" AND record->>'status'='pending'"],rejected:['requests',active+" AND record->>'status'='rejected'"],approved:['items',active+' AND '+valid],expired:['items',active+' AND NOT('+valid+')'],'archived-requests':['requests',archived],'archived-items':['items',archived]};
  if(!rules[kind])throw fault('INVALID_LIST_KIND',400,'validation');
  const [key,condition]=rules[kind];return {key,condition:condition+(search?" AND lower(concat_ws(' ',record->>'itemName',record->>'itemCode',record->>'site',record->>'qrId',record->>'referenceId',record->>'categoryName',record->>'toolType')) LIKE $1":''),values:search?['%'+search.toLowerCase().replace(/[\\%_]/g,'\\$&')+'%']:[]};
}
export async function page(q={}){
  const {limit,offset}=pageOptions(q),kind=q.kind||'pending',{key,condition,values}=listWhere(kind,text(q.search));
  const projection="record - 'toolImage' - 'toolImages' - 'reviewAnswers' - 'detailsSnapshot' - 'reviewQuestionsSnapshot' - 'specificReviewGroupsSnapshot' - 'renewalHistory'";
  const order=key==='requests'?"record->>'submittedAt' DESC,id":"record->>'expiresAt',id";
  const result=await query(`SELECT ${projection} AS record,count(*)OVER()::integer AS total FROM ${table(key)} WHERE ${condition} ORDER BY ${order} LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,limit,offset]);
  const rows=result.rows.map(x=>x.record);let total=result.rows[0]?.total;
  if(total===undefined)total=Number((await query(`SELECT count(*)::integer AS total FROM ${table(key)} WHERE ${condition}`,values)).rows[0].total);
  return {rows,total,limit,offset,nextOffset:offset+rows.length<total?offset+rows.length:null,kind};
}
export async function summary(){
  const result={};for(const kind of ['pending','rejected','approved','expired','archived-requests','archived-items']){
    const {key,condition}=listWhere(kind);result[kind]=Number((await query(`SELECT count(*)::integer AS total FROM ${table(key)} WHERE ${condition}`)).rows[0].total);
  }
  result.archived=result['archived-requests']+result['archived-items'];return result;
}
export async function staffPage(q={}){
  const {limit,offset}=pageOptions(q);
  const rows=await query(`SELECT record-'password' AS record,count(*)OVER()::integer AS total FROM ${table('staffAccounts')} ORDER BY (record->>'role'<>'admin'),record->>'username',id LIMIT $1 OFFSET $2`,[limit,offset]);
  const totals=(await query(`SELECT count(*)::integer AS total,count(*)FILTER(WHERE lower(record->>'role')='reviewer')::integer AS reviewers FROM ${table('staffAccounts')}`)).rows[0];
  const total=totals.total;return {rows:rows.rows.map(x=>x.record),total,reviewerCount:totals.reviewers,limit,offset,nextOffset:offset+rows.rows.length<total?offset+limit:null};
}
export async function reviewerCount(){return Number((await query(`SELECT count(*)::integer AS total FROM ${table('staffAccounts')} WHERE lower(record->>'role')='reviewer'`)).rows[0].total);}
export function getDataStoreState(){return {provider:connected?'postgresql':'unavailable',configuredProvider:'postgresql',postgresOnly:true,fallback:false,fallbackDirty:false,lastPostgresConnectedAt:lastSuccess,lastPostgresError:null};}
export function setConnectionStatus(value){connected=value;if(value)lastSuccess=new Date().toISOString();}
export async function initializeDataStore(){return getDataStoreState();}
export async function reconnectPostgres(){connected=true;return getDataStoreState();}
export async function checkDb(){return {ok:connected,provider:connected?'postgresql':'unavailable',schema:'power_tool'};}
export const getDbPath=()=> 'Dedicated Power Tool company PostgreSQL';
export const getRuntimePostgresHost=()=>'';
export function validateRuntimePostgresHost(value){const host=String(value||'').trim(),parts=host.split('.').map(Number);if(isIP(host)!==4||!(parts[0]===10||parts[0]===172&&parts[1]>=16&&parts[1]<=31||parts[0]===192&&parts[1]===168))throw fault('PRIVATE_DATABASE_IP_REQUIRED',400,'validation');return host;}
export async function switchRuntimePostgresHost(){throw fault('WORKSTATION_CONFIGURATION_REQUIRED',409,'configuration');}
export async function closeDb(){}
