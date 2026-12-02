import {query,current} from './context.mjs';
import {hash} from '../shared/protocol.mjs';

export async function initializeAccessAudit(){return {enabled:true,schema:'power_tool_pipeline'};}
export async function closeAccessAudit(){}
async function append(eventKey,type,record){
  const ctx=current();
  const result=await query(`INSERT INTO power_tool_pipeline.audit_events(operation_id,event_key,event_type,record)
    VALUES($1,$2,$3,$4::jsonb)ON CONFLICT(operation_id,event_key)DO NOTHING RETURNING event_key`,[ctx.input.operationId,eventKey,type,JSON.stringify(record)]);
  return {stored:true,inserted:result.rowCount===1};
}
export const recordAccessSession=entry=>append('access:'+String(entry.sessionId||''),'access_session',entry);
export const recordUsageEvent=entry=>append('usage:'+String(entry.eventKey||hash(entry)),'usage_event',entry);
