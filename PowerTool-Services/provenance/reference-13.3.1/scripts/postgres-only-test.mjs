import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DataType, newDb } from "pg-mem";

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "power-tool-postgres-only-"));
const memory = newDb();
memory.public.registerFunction({
  name: "hashtext",
  args: [DataType.text],
  returns: DataType.integer,
  implementation: () => 1
});
memory.public.registerFunction({
  name: "pg_advisory_xact_lock",
  args: [DataType.integer],
  returns: DataType.integer,
  implementation: () => 1
});

const adapter = memory.adapters.createPg();
let postgresOnline = false;

function refusedConnection() {
  const error = new Error("connect ECONNREFUSED company-postgres:5432");
  error.code = "ECONNREFUSED";
  return error;
}

class SwitchingPool {
  constructor(options) {
    this.inner = new adapter.Pool(options);
  }

  on(...args) {
    return this.inner.on(...args);
  }

  async connect() {
    if (!postgresOnline) throw refusedConnection();
    return this.inner.connect();
  }

  async query(...args) {
    if (!postgresOnline) throw refusedConnection();
    return this.inner.query(...args);
  }

  async end() {
    return this.inner.end();
  }
}

globalThis.__POWER_TOOL_POSTGRES_POOL__ = SwitchingPool;
process.env.POSTGRES_ENABLED = "true";
process.env.POSTGRES_ONLY = "true";
process.env.POSTGRES_HOST = "company-postgres";
process.env.POSTGRES_PORT = "5432";
process.env.POSTGRES_DB = "mydatabase";
process.env.POSTGRES_USER = "myuser";
process.env.POSTGRES_PASSWORD = "not-logged";
process.env.POSTGRES_SCHEMA = "app";
process.env.POWER_TOOL_DATA_DIR = dataDir;
process.env.ADMIN_USERNAME = "test-admin";
process.env.ADMIN_PASSWORD = "strict-admin-password";
process.env.INITIAL_REVIEWER_USERNAME = "test-reviewer";
process.env.INITIAL_REVIEWER_PASSWORD = "strict-reviewer-password";

const {
  closeDb,
  getDataStoreState,
  initializeDataStore,
  readDb,
  reconnectPostgres,
  writeDb
} = await import("../server/dataStore.js");

await initializeDataStore();
assert.equal(getDataStoreState().provider, "unavailable");
assert.equal(getDataStoreState().fallback, false);
assert.equal(getDataStoreState().postgresOnly, true);
await assert.rejects(readDb(), /PostgreSQL is unavailable/);
await assert.rejects(reconnectPostgres(), /ECONNREFUSED/);
assert.deepEqual(await fs.readdir(dataDir), []);

postgresOnline = true;
await reconnectPostgres();
assert.equal(getDataStoreState().provider, "postgresql");
const database = await readDb();
database.requests.push({ id: "strict-request", itemName: "Company DB only", status: "pending" });
await writeDb(database);
assert.deepEqual(await fs.readdir(dataDir), []);

postgresOnline = false;
await assert.rejects(readDb(), /ECONNREFUSED/);
assert.equal(getDataStoreState().provider, "unavailable");
assert.equal(getDataStoreState().fallback, false);
assert.deepEqual(await fs.readdir(dataDir), []);

await closeDb();
delete globalThis.__POWER_TOOL_POSTGRES_POOL__;
await fs.rm(dataDir, { recursive: true, force: true });

console.log("PostgreSQL-only test passed: no local Power Tool data copy is created during startup, writes, or outages.");
