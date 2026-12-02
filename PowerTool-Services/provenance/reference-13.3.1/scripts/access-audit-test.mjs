import assert from "node:assert/strict";
import { newDb } from "pg-mem";

const memory = newDb();
const adapter = memory.adapters.createPg();
globalThis.__POWER_TOOL_AUDIT_POSTGRES_POOL__ = adapter.Pool;
process.env.AUDIT_POSTGRES_ENABLED = "true";
process.env.AUDIT_POSTGRES_HOST = "memory";
process.env.AUDIT_POSTGRES_PORT = "5432";
process.env.AUDIT_POSTGRES_DB = "Dockflow";
process.env.AUDIT_POSTGRES_USER = "dockflow_app";
process.env.AUDIT_POSTGRES_PASSWORD = "test-only";
process.env.AUDIT_POSTGRES_SCHEMA = "Dockflow";

const {
  closeAccessAudit,
  initializeAccessAudit,
  recordAccessSession,
  recordUsageEvent
} = await import("../server/auditStore.js");

await initializeAccessAudit();
const first = await recordAccessSession({
  sessionId: "session-01",
  occurredAt: "2026-09-21T10:00:00.000Z",
  ipAddress: "10.0.0.7",
  requestPath: "/power-tool/",
  deviceType: "Mobile",
  browser: "Google Chrome",
  operatingSystem: "Android"
});
assert.equal(first.stored, true);
assert.equal(first.inserted, true);

const heartbeat = await recordAccessSession({
  sessionId: "session-01",
  occurredAt: "2026-09-21T10:01:00.000Z",
  ipAddress: "10.0.0.7",
  requestPath: "/power-tool/"
});
assert.equal(heartbeat.inserted, false);

await recordAccessSession({
  sessionId: "session-01",
  occurredAt: "2026-09-21T10:02:00.000Z",
  accountUsername: "reviewer.one",
  accountDisplayName: "Reviewer One",
  visitorType: "reviewer",
  identityVerified: true,
  authenticated: true
});
await recordAccessSession({
  sessionId: "session-01",
  occurredAt: "2026-09-21T10:03:00.000Z",
  markLogout: true
});

const queryPool = new adapter.Pool();
const access = await queryPool.query('SELECT * FROM "Dockflow"."power_tool_access_logs" WHERE session_id=$1', ["session-01"]);
assert.equal(access.rows.length, 1);
assert.equal(access.rows[0].account_username, "reviewer.one");
assert.equal(access.rows[0].identity_verified, true);
assert.equal(access.rows[0].authenticated, false);
assert.equal(access.rows[0].login_count, 1);
assert.equal(access.rows[0].session_status, "logged_out");
assert.equal(Number(access.rows[0].heartbeat_count), 4);

const usageEntry = {
  eventKey: "session-01:qr_open:QR-001",
  eventType: "qr_open",
  sessionId: "session-01",
  targetId: "QR-001",
  ipAddress: "10.0.0.7"
};
assert.equal((await recordUsageEvent(usageEntry)).inserted, true);
assert.equal((await recordUsageEvent(usageEntry)).stored, true);
const events = await queryPool.query('SELECT count(*)::int AS count FROM "Dockflow"."power_tool_usage_events"');
assert.equal(events.rows[0].count, 1);

await queryPool.end();
await closeAccessAudit();
delete globalThis.__POWER_TOOL_AUDIT_POSTGRES_POOL__;
console.log("Access audit test passed: visits, verified identity, logout state, and deduplicated usage events persist in PostgreSQL.");
