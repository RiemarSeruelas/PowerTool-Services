import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
const context = new AsyncLocalStorage();
const secretPattern = /password|secret|token|api.?key|authorization|cookie/i;
const original = { log:console.log.bind(console), error:console.error.bind(console) };
function scrub(value) {
  if(typeof value==='string') {
    let text=value.replace(/[\u0000-\u001f\u007f]/g,' ');
    for(const [key,secret] of Object.entries(process.env)) if(secretPattern.test(key)&&secret?.length>=4) text=text.split(secret).join('[REDACTED]');
    return text.replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]')
      .replace(/(https?:\/\/|postgres(?:ql)?:\/\/)[^/\s@]+@/gi,'$1[REDACTED]@')
      .replace(/\b(password|secret|token|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,'$1=[REDACTED]').slice(0,500);
  }
  if(Array.isArray(value))return value.slice(0,30).map(scrub);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,secretPattern.test(key)||['body','args','rows','records','proof','payload','data','before','after','parameters','values','detail','query','connectionString'].includes(key)?'[REDACTED]':scrub(item)]));
  return value;
}
export function integrationContext(){return context.getStore();}
export function integrationLog(category,event,fields={}) {
  const current=context.getStore();
  const requestId=current?.request?.id;
  const entry={timestamp:new Date().toISOString(),category,event,service:current?.caller,requestId,...fields};
  (fields.failure?original.error:original.log)(JSON.stringify(scrub(entry)));
}
export function companyRequestContext(caller) {
  return (req,res,next)=>{
    if(!req.id)req.id=/^[\w.-]{1,128}$/.test(String(req.get('x-request-id')||''))?req.get('x-request-id'):randomUUID();
    res.setHeader('X-Request-ID',req.id);
    const started=performance.now(),fields={request:req,caller};
    res.once('finish',()=>context.run(fields,()=>{
      if(req.path==='/api/health'||req.path.startsWith('/api/integrations/company-bridge/'))return;
      integrationLog('USER_REQUEST','request.completed',{method:req.method,path:req.route?.path||'[application-route]',status:res.statusCode,durationMs:Math.round(performance.now()-started)});
    }));
    context.run(fields,next);
  };
}
export function installIntegrationConsole(caller) {
  for(const method of ['log','info','warn','error'])console[method]=(...parts)=>{
    if(method==='log'||method==='info')return;
    const error=parts.find(part=>part instanceof Error);
    const text=parts.map(part=>typeof part==='string'?part:error===part?part.message:'[details omitted]').join(' ');
    integrationLog(integrationContext()?'USER_REQUEST':'CONNECTION','runtime.error',{service:caller,failure:{code:error?.code||/\b(42P18|42P01|42703|ECONNREFUSED|ETIMEDOUT)\b/.exec(text)?.[1],message:text.replace(/"[^"\r\n]*"|'[^'\r\n]*'/g,'[REDACTED_VALUE]')}});
  };
  integrationLog('INITIALIZATION','service.integration_initialized',{service:caller,mode:process.env.PT_EMBEDDED_ENGINE==='true'?'dedicated':String(process.env.COMPANY_API_MODE||'legacy').toLowerCase(),transport:process.env.PT_EMBEDDED_ENGINE==='true'?'power-tool-worker-v1':String(process.env.COMPANY_API_MODE||'legacy').toLowerCase()==='legacy'?'legacy-api-bridge':'direct-express-api',protocolVersion:process.env.PT_EMBEDDED_ENGINE==='true'?1:String(process.env.COMPANY_API_MODE||'legacy').toLowerCase()==='legacy'?null:1});
}
