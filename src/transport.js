// No browser credential for the queue/worker is ever used here.
export function createTransport({root,fetchImpl=fetch,storage=globalThis.sessionStorage,randomId=()=>crypto.randomUUID(),notify=()=>{}}){
  const messages={WORKER_SILENT:'Power Tool cannot reach its company workstation. Wait a moment, then retry.',DATABASE_UNAVAILABLE:'The company database is temporarily unavailable. Wait a moment, then retry.',BRIDGE_UNAVAILABLE:'Power Tool is temporarily unavailable. Wait a moment, then retry.',QUEUE_SATURATED:'Power Tool is busy. Wait a moment, then retry.',API_BACKPRESSURE:'Power Tool is busy. Wait a moment, then retry.',LOGIN_REQUIRED:'Sign in again to continue.',ACCOUNT_REVOKED:'Your staff access changed. Sign in again to continue.'};
  const message=(body,fallback)=>messages[body?.code]||body?.error||fallback;
  const flights=new Map(),cache=new Map();let epoch=0,owner='anonymous',pending=[];
  try{owner=storage.getItem('pt5-owner')||owner;pending=JSON.parse(storage.getItem('pt5-pending')||'[]');}catch{}
  const persist=()=>{try{storage.setItem('pt5-pending',JSON.stringify(pending));}catch{}notify();};
  async function fingerprint(value){
    const bytes=new TextEncoder().encode(value);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function raw(path,options={}){
    const response=await fetchImpl(root+path,{...options,credentials:'same-origin',headers:{'Content-Type':'application/json',...(options.headers||{})}});
    const text=await response.text();let body=null;
    try{body=text?JSON.parse(text):null;}catch{throw new Error('The Power Tool API returned an invalid response.');}
    return {response,body};
  }
  const unknown=entry=>Object.assign(new Error('Save outcome pending. Check operation '+entry.id+' before submitting again.'),{code:'OUTCOME_PENDING',operationId:entry.id});
  async function lookup(id){return raw('/operations/'+encodeURIComponent(id));}
  async function request(path,options={}){
    const method=(options.method||'GET').toUpperCase(),write=!['GET','HEAD'].includes(method),capturedEpoch=epoch;
    if(!write){
      const key=owner+':'+path;
      if(cache.has(key)&&cache.get(key).until>Date.now())return cache.get(key).value;
      if(flights.has(key))return flights.get(key);
      const task=(async()=>{
        for(let attempt=0;;attempt++){
          let result;
          try{result=await raw(path,options);}catch(error){if(attempt>=1)throw error;await new Promise(r=>setTimeout(r,250+Math.random()*200));continue;}
          if(result.response.status===202)throw Object.assign(new Error('This read is still pending. Refresh this view shortly.'),{code:'READ_PENDING',operationId:result.body?.operationId});
          if([429,503].includes(result.response.status)&&attempt<1){await new Promise(r=>setTimeout(r,Math.min(2000,Math.max(250,Number(result.response.headers.get('Retry-After')||1)*1000))));continue;}
          if(!result.response.ok)throw Object.assign(new Error(message(result.body,'Power Tool is temporarily unavailable.')),{code:result.body?.code});
          if(capturedEpoch!==epoch)throw new Error('Session changed. Refresh this view.');
          if(path==='/categories')cache.set(key,{value:result.body,until:Date.now()+10000});return result.body;
        }
      })().finally(()=>flights.delete(key));flights.set(key,task);return task;
    }
    const bodyHash=await fingerprint(method+':'+path+':'+String(options.body||''));
    let entry=pending.find(x=>x.owner===owner&&x.path===path&&x.method===method);
    if(entry&&entry.hash!==bodyHash)throw unknown(entry);
    if(entry){
      const status=await lookup(entry.id).catch(()=>null);
      if(status?.body?.result){
        const result=status.body.result;pending=pending.filter(x=>x.id!==entry.id);persist();
        if(result.status>=400)throw Object.assign(new Error(message(result.body,'Previous operation failed safely.')),{code:result.body?.code});
        raw('/operations/'+encodeURIComponent(entry.id)+'/ack',{method:'POST',body:'{}'}).catch(()=>{});
        cache.clear();return result.body;
      }
      if(status&&status.response.status!==404)throw unknown(entry);
      // A user-initiated retry uses the SAME key; the company transaction receipt is authoritative.
    }else{
      if(pending.filter(x=>x.owner===owner).length>=32)throw new Error('Resolve pending operations before sending more changes.');
      entry={id:randomId(),owner,path,method,hash:bodyHash,at:Date.now()};pending.push(entry);persist();
    }
    let result;
    try{result=await raw(path,{...options,headers:{...options.headers,'Idempotency-Key':entry.id}});}catch{throw unknown(entry);}
    if(result.response.status===202)throw unknown(entry);
    if(result.response.status>=500){throw unknown(entry);}
    pending=pending.filter(x=>x.id!==entry.id);persist();cache.clear();
    if(!result.response.ok)throw Object.assign(new Error(message(result.body,'Request failed.')),{code:result.body?.code,operationId:entry.id});
    raw('/operations/'+encodeURIComponent(entry.id)+'/ack',{method:'POST',body:'{}'}).catch(()=>{});
    return result.body;
  }
  return {request,lookup,pending:()=>pending.filter(x=>x.owner===owner),
    session(username){owner=username||'anonymous';epoch++;cache.clear();flights.clear();try{storage.setItem('pt5-owner',owner);}catch{}notify();},
    async reconcile(id){const status=await lookup(id);if(!status.response.ok)throw new Error('Operation status is not available yet.');if(!status.body.result&&status.body.state==='archived'){pending=pending.filter(x=>x.id!==id);persist();return {status:200,body:{message:'This save was completed and acknowledged earlier. Refresh the latest record.'}};}if(!status.body.result)throw unknown({id});pending=pending.filter(x=>x.id!==id);persist();raw('/operations/'+encodeURIComponent(id)+'/ack',{method:'POST',body:'{}'}).catch(()=>{});return status.body.result;}};
}
