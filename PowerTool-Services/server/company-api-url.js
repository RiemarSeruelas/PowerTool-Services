// Legacy URLs are local queue addresses, not workstation listener addresses.
export function companyBaseUrl(raw, mode, allowLoopbackHttp = false) {
  const base = new URL(raw.endsWith('/') ? raw : raw + '/');
  if (base.username || base.password || base.search || base.hash) throw new Error('Company API URL must not contain credentials, query or fragment');
  if (mode === 'express' && /company-bridge/i.test(base.pathname)) throw new Error('Express mode requires the workstation service root');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  const legacyLocal = loopback || base.hostname === 'dockflow-api';
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && (mode === 'legacy' ? legacyLocal : allowLoopbackHttp && loopback))) throw new Error('Legacy HTTP is limited to the local queue; Express requires HTTPS');
  return base;
}
