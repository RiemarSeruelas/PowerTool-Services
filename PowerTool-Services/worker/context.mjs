import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {fault} from '../shared/protocol.mjs';

export const scope=new AsyncLocalStorage();
const tokens=new Map();
export function registerOperation(value){const token=randomUUID();tokens.set(token,value);return {token,close:()=>{value.cancelled=true;tokens.delete(token);}};}
export function operationMiddleware(req,res,next){
  if(req.path==='/api/health')return next();
  const context=tokens.get(req.get('X-PT-Operation'));
  if(!context)return res.status(401).json({code:'INTERNAL_OPERATION_REQUIRED',error:'INTERNAL_OPERATION_REQUIRED'});
  return scope.run(context,next);
}
export function current(){const value=scope.getStore();if(!value||value.cancelled)throw fault('OPERATION_CONTEXT_CLOSED',503,'database');return value;}
export async function query(sql,values=[]){
  return current().client.query(sql,values);
}
