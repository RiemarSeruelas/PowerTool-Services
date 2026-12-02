// Read-only preflight: local legacy queue OR direct Express. Never skips guards.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
const argv = process.argv;
const config = argv.includes('--config-stdin') ? JSON.parse(readFileSync(0, 'utf8')) : process.env;
let failureCode = 'COMPANY_API_CONFIG', phase = 'configuration', activeMode;
async function main() {
  const mode = String(config.COMPANY_API_MODE || 'legacy').toLowerCase(); activeMode = mode;
  if (!['legacy', 'express'].includes(mode)) throw new Error('Choose legacy or express mode.');
  const prefix = mode === 'express' ? 'api/v1/' : 'api/';
  const key = String(config.COMPANY_API_KEY || '').trim(), raw = String(config.COMPANY_API_BASE_URL || '').trim();
  if (Buffer.byteLength(key) < 32 || /\s/.test(key) || /^(replace|change|your[-_])/i.test(key)) throw new Error('Set the matching existing 32+ byte COMPANY_API_KEY.');
  const base = new URL(raw.endsWith('/') ? raw : raw + '/');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.username || base.password || base.search || base.hash || mode === 'express' && /company-bridge/i.test(base.pathname)) throw new Error('Use the local queue root in legacy mode or the service root in Express mode.');
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && (mode === 'legacy' ? loopback || base.hostname === 'dockflow-api' : config.COMPANY_API_ALLOW_HTTP === 'true' && loopback))) throw new Error('Legacy HTTP is limited to the local queue; Express requires HTTPS.');
  const call = async (path, body) => {
    phase = path; failureCode = 'COMPANY_API_UNREACHABLE';
    const response = await fetch(new URL(path, base), { method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + key, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), 'X-Caller-Service': 'ubuntu-deploy-check', 'X-Request-ID': 'preflight-' + randomBytes(12).toString('hex') },
      body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(mode === 'legacy' ? 60_000 : 20_000) });
    failureCode = response.status === 401 ? 'COMPANY_API_AUTH' : mode === 'legacy' && response.status === 504 ? 'COMPANY_BRIDGE_TIMEOUT' : 'COMPANY_API_BAD_RESPONSE';
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 401 ? 'Integration key was rejected.' : 'Company operation returned HTTP ' + response.status + '.');
    return result;
  };
  if (mode === 'express') {
    const nonce = randomBytes(32).toString('hex'), handshake = await call('api/v1/handshake', { nonce, caller: 'dockflow' });
    failureCode = 'COMPANY_API_HANDSHAKE';
    const proof = typeof handshake.proof === 'string' && /^[0-9a-f]{64}$/i.test(handshake.proof) ? Buffer.from(handshake.proof, 'hex') : Buffer.alloc(0);
    const expected = createHmac('sha256', key).update(`dockflow-services:1:${nonce}:dockflow,power-tool:${handshake.serviceVersion}`).digest();
    if (!handshake.ok || handshake.service !== 'dockflow-services' || handshake.protocolVersion !== 1 || handshake.nonce !== nonce || handshake.serviceVersion !== '13.3.0' || JSON.stringify(handshake.applications) !== '["dockflow","power-tool"]' || proof.length !== expected.length || !timingSafeEqual(proof, expected)) throw new Error('Express handshake proof or protocol does not match.');
  }
  const only = argv.includes('--only-power-tool') || argv.includes('--local-power-tool') || argv.includes('--snapshot') ? 'power-tool' : argv.includes('--only-dockflow') || argv.includes('--local-dockflow') ? 'dockflow' : null;
  const dock = only === 'power-tool' ? null : await call(prefix + 'dockflow/health'), power = only === 'dockflow' ? null : await call(prefix + 'power-tool/health');
  failureCode = 'COMPANY_API_VERSION';
  // A relayed Express response retains these protocol fields even in legacy mode.
  if ((dock?.protocolVersion !== undefined && (dock.protocolVersion !== 1 || dock.serviceVersion !== '13.3.0' || ['DRESSINGS', 'SAVOURY'].some(area => dock.areas?.[area]?.worksheetVersion !== '13.2'))) || (power?.protocolVersion !== undefined && (power.protocolVersion !== 1 || power.serviceVersion !== '13.3.0' || power.approvalSafetyVersion !== '13.2'))) throw new Error('Install the matched standalone Express package and verify schemas.');
  if ((dock && !dock.ok) || (power && (!power.ok || power.provider !== 'postgresql'))) throw new Error('Company database or schema check failed; no deployment performed.');
  if (dock) for (const area of ['DRESSINGS', 'SAVOURY']) {
    const page = await call(prefix + 'dockflow/sap/' + area + '/page', { args: [0, 1, '', {}] });
    failureCode = 'COMPANY_API_READ';
    if (!page.result || !Array.isArray(page.result.rows) || !Array.isArray(page.result.columns)) throw new Error('Receiving Records read returned an invalid shape.');
  }
  let snapshot;
  if (power) {
    ({ result: snapshot } = await call(prefix + 'power-tool/read', {})); failureCode = 'COMPANY_API_SNAPSHOT';
    if (!snapshot || !snapshot.meta || !snapshot.usage || ['categories', 'legacyCategories', 'staffAccounts', 'requests', 'items'].some(field => !Array.isArray(snapshot[field]))) throw new Error('Power Tool database read returned an incomplete snapshot.');
  }
  if (argv.includes('--snapshot')) {
    await new Promise((resolve, reject) => process.stdout.write(JSON.stringify(snapshot), error => error ? reject(error) : resolve())); return;
  }
  for (const [flag, url, label] of [['--local-dockflow', 'http://127.0.0.1:3001/api/health', 'DockFlow'], ['--local-power-tool', 'http://127.0.0.1:5057/api/health', 'Power Tool']]) if (argv.includes(flag)) {
    failureCode = 'UBUNTU_API_VERSION'; phase = label + '-local-health';
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) }), health = await response.json();
    if (!response.ok || health.version !== '13.3.1' || health.companyApi?.mode !== mode) throw new Error(label + ' Ubuntu 13.3.1 health check failed.');
    if (label === 'Power Tool' && !health.companyApi?.lastSuccessfulReadAt) throw new Error('Power Tool has not completed a company-data read.');
  }
  console.log(mode === 'legacy' ? 'Legacy outbound bridge and real company database reads passed.' : 'Express authorization handshake and real company database checks passed.');
}
try { await main(); } catch (error) {
  const message = failureCode === 'COMPANY_API_UNREACHABLE' ? (activeMode === 'legacy' ? 'Cannot complete a call through the local queue. Check its address and authenticated worker activity.' : 'Cannot reach the direct HTTPS Express API. Check its existing approved route and TLS.') : failureCode === 'COMPANY_BRIDGE_TIMEOUT' ? 'The local queue accepted the call but no complete worker result arrived in 55 seconds. Check queued/claimed/result traces.' : String(error.message || 'API check failed').replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 250);
  console.error('Preflight failed [' + failureCode + '] phase=' + phase + ': ' + message); process.exitCode = 1;
}
