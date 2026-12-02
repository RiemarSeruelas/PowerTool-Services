import { companyApi } from './company-api-client.js';

const baselines = new WeakMap();
let provider = 'unavailable';
let lastPostgresConnectedAt = '';
let lastPostgresError = '';

function active() {
  provider = 'postgresql';
  lastPostgresConnectedAt = new Date().toISOString();
  lastPostgresError = '';
}

function failed(error) {
  provider = 'unavailable';
  lastPostgresError = String(error?.message || error);
  throw error;
}

export function getDataStoreState() {
  return {
    provider, configuredProvider: 'postgresql', postgresOnly: true,
    fallback: false, fallbackDirty: false,
    lastPostgresConnectedAt: lastPostgresConnectedAt || null,
    lastPostgresError: lastPostgresError || null,
  };
}

export async function initializeDataStore() { provider = 'unavailable'; return getDataStoreState(); }

export async function reconnectPostgres() {
  try {
    const result = await companyApi('api/power-tool/health');
    if (!result.ok || result.provider !== 'postgresql') throw new Error('Company Power Tool database is unavailable');
    active();
    return getDataStoreState();
  } catch (error) { return failed(error); }
}

export async function checkDb() {
  await reconnectPostgres();
  return { ok: true, provider: 'postgresql', schema: 'power_tool' };
}

export async function readDb() {
  try {
    const { result: db } = await companyApi('api/power-tool/read', {});
    if (!db || typeof db !== 'object') throw new Error('Company API returned invalid Power Tool records');
    baselines.set(db, structuredClone(db));
    active();
    return db;
  } catch (error) { return failed(error); }
}

export async function writeDb(db) {
  const before = baselines.get(db);
  if (!before) throw new Error('Read Power Tool records before writing them.');
  try {
    const { result } = await companyApi('api/power-tool/write', { before, after: db });
    baselines.set(result, structuredClone(result));
    active();
    return result;
  } catch (error) { return failed(error); }
}

export async function recordPowerToolLog(entry = {}) {
  try { return (await companyApi('api/power-tool/log', { entry })).result; }
  catch (error) { return failed(error); }
}

export function getRuntimePostgresHost() { return ''; }
export function validateRuntimePostgresHost() { throw new Error('Database host is configured on the AI workstation API.'); }
export async function switchRuntimePostgresHost() { throw new Error('Database host is fixed on the AI workstation API.'); }
export function getDbPath() { return 'Company Power Tool API'; }
export async function closeDb() {}
