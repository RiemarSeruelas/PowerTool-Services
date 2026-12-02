import pg from 'pg';
import { getRuntimePostgresHost, initializeDataStore } from './dataStore.js';
import { companyApi } from './company-api-client.js';

if (process.env.COMPANY_API_BASE_URL) {
  try {
    const result = await companyApi('api/power-tool/health');
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(`Power Tool company Express API check failed: ${error.message}`);
    process.exitCode = 1;
  }
} else {

const schema = 'power_tool';
const tables = ['power_tool_logs', 'power_tool_categories', 'power_tool_items', 'power_tool_legacy_categories', 'power_tool_meta', 'power_tool_requests', 'power_tool_staff_accounts', 'power_tool_usage'];
await initializeDataStore(); // Loads the endpoint saved by the webhook, if present.
const client = new pg.Client({
  host: getRuntimePostgresHost(),
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB || 'confirmation_powertool_machine',
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  connectionTimeoutMillis: 5000,
  ssl: process.env.POSTGRES_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const identity = (await client.query('SELECT current_database() AS database, current_user AS account')).rows[0];
  const status = {};
  for (const table of tables) {
    const found = await client.query('SELECT 1 FROM information_schema.tables WHERE table_schema=$1 AND table_name=$2', [schema, table]);
    if (!found.rowCount) { status[table] = 'missing or no SELECT permission'; continue; }
    const result = await client.query(`SELECT COUNT(*)::bigint AS rows FROM "${schema}"."${table}"`);
    status[table] = Number(result.rows[0].rows);
  }
  await client.query('ROLLBACK');
  console.log(JSON.stringify({ ok: true, database: identity.database, account: identity.account, schema, rowCounts: status }, null, 2));
} catch (error) {
  console.error(`Power Tool company database check failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
}
