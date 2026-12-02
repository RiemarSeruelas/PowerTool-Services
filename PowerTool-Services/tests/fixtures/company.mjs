import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {hashPassword} from '../../server/passwords.js';

export class PGlitePool {
  constructor(database){this.database=database;this.totalCount=1;this.idleCount=1;this.waitingCount=0;this.tail=Promise.resolve();this.down=false;}
  async raw(sql,values=[]){if(this.down)throw Object.assign(new Error('synthetic database disconnected'),{code:'08006'});const result=await this.database.query(sql,values);return {...result,rowCount:result.affectedRows??result.rows?.length??0};}
  async connect(){
    const before=this.tail;let unlock;this.tail=new Promise(resolve=>unlock=resolve);this.waitingCount++;
    await before;this.waitingCount--;this.idleCount=0;
    let released=false;return {query:(s,v)=>this.raw(s,v),release:()=>{if(!released){released=true;this.idleCount=1;unlock();}}};
  }
  async query(sql,values=[]){const client=await this.connect();try{return await client.query(sql,values);}finally{client.release();}}
  async end(){await this.tail;await this.database.close();}
  on(){}
}

export async function seedCompany(pool,{items=120,requests=60,pipeline=true}={}){
  process.env.ADMIN_USERNAME='test-admin';process.env.ADMIN_PASSWORD='synthetic-admin-password-5';
  process.env.INITIAL_REVIEWER_USERNAME='test-reviewer';process.env.INITIAL_REVIEWER_PASSWORD='synthetic-reviewer-password-5';
  const {createInitialDb}=await import('../../server/jsonDataStore.js');
  const initial=createInitialDb();
  const client=await pool.connect();
  try{
    await client.query('CREATE SCHEMA power_tool');
    for(const table of ['power_tool_categories','power_tool_legacy_categories','power_tool_staff_accounts','power_tool_requests','power_tool_items'])await client.query(`CREATE TABLE power_tool.${table}(id text PRIMARY KEY,record jsonb NOT NULL,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now())`);
    for(const table of ['power_tool_meta','power_tool_usage'])await client.query(`CREATE TABLE power_tool.${table}(singleton boolean PRIMARY KEY DEFAULT true,record jsonb NOT NULL,updated_at timestamptz DEFAULT now())`);
    await client.query(`CREATE TABLE power_tool."power_tool-logs"(id bigserial PRIMARY KEY,event_type text NOT NULL,event_key text NOT NULL,session_id text DEFAULT '',ip_address text DEFAULT 'unknown',request_path text DEFAULT '',request_method text DEFAULT '',response_status integer DEFAULT 200,user_agent text DEFAULT '',target_id text DEFAULT '',details jsonb DEFAULT '{}',created_at timestamptz DEFAULT now(),last_seen_at timestamptz DEFAULT now(),UNIQUE(event_type,event_key))`);
    await client.query('INSERT INTO power_tool.power_tool_meta(singleton,record)VALUES(true,$1::jsonb)',[JSON.stringify(initial.meta)]);
    await client.query('INSERT INTO power_tool.power_tool_usage(singleton,record)VALUES(true,$1::jsonb)',[JSON.stringify(initial.usage)]);
    for(const [key,table] of Object.entries({categories:'power_tool_categories',legacyCategories:'power_tool_legacy_categories',staffAccounts:'power_tool_staff_accounts'})){
      for(const row of initial[key]||[])await client.query(`INSERT INTO power_tool.${table}(id,record)VALUES($1,$2::jsonb)`,[row.id,JSON.stringify(row)]);
    }
    for(const [kind,count] of [['items',items],['requests',requests]]){
      const records=Array.from({length:count},(_,i)=>({id:kind+'-'+String(i).padStart(6,'0'),itemName:'Synthetic tool '+i,itemCode:'TEST-'+i,qrId:'TEST-QR-'+i,
        categoryId:'cat-portable-tool',categoryName:'Portable Tools',toolType:'Portable Tools',site:i%2?'Dressings':'Savoury',
        status:i%3?'approved':'pending',approvalFlow:['reviewer','admin'],approvals:[],currentApprovalRole:i%3?'':'reviewer-or-admin',
        submittedAt:new Date(Date.now()-i*60000).toISOString(),registeredAt:new Date().toISOString(),
        expiresAt:i%5?'2030-12-31':'2020-01-01',archivedAt:i%13===0?'2026-01-01T00:00:00Z':null,
        toolImages:['data:image/png;base64,'+'A'.repeat(2048)],toolImage:'data:image/png;base64,'+'A'.repeat(2048),
        detailValues:{machine:'Synthetic'},reviewAnswers:{},renewalHistory:[],qrBrand:'power-tool-v2',qrPayload:'POWERTOOL:TEST-QR-'+i,qrImageDataUrl:''}));
      if(records.length)await client.query(`INSERT INTO power_tool.power_tool_${kind}(id,record) SELECT value->>'id',value FROM jsonb_array_elements($1::jsonb)`,[JSON.stringify(records)]);
    }
    await client.query('CREATE INDEX fixture_request_status ON power_tool.power_tool_requests((record->>\'status\'))');
    await client.query('CREATE INDEX fixture_item_qr ON power_tool.power_tool_items((record->>\'qrId\'))');
  }finally{client.release();}
  if(!pipeline)return {initial,engine:'fixture without pipeline tables; migration review required'};
  const migration=await readFile(new URL('../../sql/001-power-tool-pipeline.sql',import.meta.url),'utf8');
  // Split only this fixed reviewed DDL, never untrusted request SQL.
  for(const statement of migration.split(';').map(x=>x.trim()).filter(Boolean))await pool.query(statement);
  return {initial,engine:'PGlite PostgreSQL WASM (not native PostgreSQL certification)'};
}

export async function companyFixture(options={}){
  const database=new PGlite();await database.waitReady;const pool=new PGlitePool(database);await seedCompany(pool,options);return {pool,database,close:()=>pool.end()};
}
