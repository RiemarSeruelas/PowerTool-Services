export function validityDate(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const raw=value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed=new Date(raw+'T00:00:00.000Z');
    return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===raw ? raw : '';
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(raw) || !validityDate(raw.slice(0,10))) return '';
  const parsed=new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(parsed);
}
export function expiryDeadline(value) {
  const date=validityDate(value);
  return date ? Date.parse(date+'T23:59:59.999+08:00') : NaN;
}
export function usableValidityDate(value, now=Date.now()) {
  const date=validityDate(value);
  return date && expiryDeadline(date)>=now ? date : '';
}
export function existingValidityDate(request, category={}, item=null, now=Date.now()) {
  const values=request?.detailValues||{};
  const fields=category.detailFields||request?.detailsSnapshot||[];
  const expiryFields=fields.filter(field=>field.type==='date'&&/expir|valid|to.?date|until|next.?check/i.test(field.id+' '+field.label)&&!/from|start|issued/i.test(field.id+' '+field.label));
  const candidates=[request?.expiresAt,item?.expiresAt,request?.validityDate,values.toDate,category.expiresAt,category.validityDate,...expiryFields.map(field=>values[field.id])];
  return candidates.map(value=>usableValidityDate(value,now)).find(Boolean)||'';
}
