import "dotenv/config";
import pg from "pg";

const { Pool } = pg;
const enabled = /^(1|true|yes|on)$/i.test(String(process.env.AUDIT_POSTGRES_ENABLED || "").trim());
let pool;
let ensurePromise;
let retryAfter = 0;

function identifier(value, label) {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(normalized)) {
    throw new Error(`${label} contains unsupported characters.`);
  }
  return `"${normalized}"`;
}

function required(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new Error(`${name} is required when AUDIT_POSTGRES_ENABLED=true.`);
  return value;
}

function schemaName() {
  return String(process.env.AUDIT_POSTGRES_SCHEMA || "Dockflow").trim() || "Dockflow";
}

function tableName(name) {
  return `${identifier(schemaName(), "AUDIT_POSTGRES_SCHEMA")}.${identifier(name, "audit table")}`;
}

function getPool() {
  if (!enabled) return null;
  if (!pool) {
    const PoolImplementation = globalThis.__POWER_TOOL_AUDIT_POSTGRES_POOL__ || Pool;
    pool = new PoolImplementation({
      host: required("AUDIT_POSTGRES_HOST"),
      port: Number(process.env.AUDIT_POSTGRES_PORT || 5432),
      database: required("AUDIT_POSTGRES_DB"),
      user: required("AUDIT_POSTGRES_USER"),
      password: required("AUDIT_POSTGRES_PASSWORD"),
      max: Math.max(1, Math.min(10, Number(process.env.AUDIT_POSTGRES_POOL_MAX || 3))),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: Math.max(1_000, Number(process.env.AUDIT_POSTGRES_CONNECT_TIMEOUT_MS || 5_000)),
      ssl: /^(1|true|yes|on)$/i.test(String(process.env.AUDIT_POSTGRES_SSL || "false"))
        ? { rejectUnauthorized: false }
        : false,
      application_name: "power-tool-access-audit"
    });
    pool.on("error", (error) => {
      console.warn(`[Access audit] PostgreSQL pool error: ${error.message}`);
    });
  }
  return pool;
}

async function ensureTables() {
  if (!enabled) return false;
  if (Date.now() < retryAfter) return false;
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const client = await getPool().connect();
      try {
        await client.query("BEGIN");
        await client.query(`CREATE SCHEMA IF NOT EXISTS ${identifier(schemaName(), "AUDIT_POSTGRES_SCHEMA")}`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${tableName("power_tool_access_logs")} (
            session_id text PRIMARY KEY,
            first_seen_at timestamptz NOT NULL DEFAULT now(),
            last_seen_at timestamptz NOT NULL DEFAULT now(),
            ip_address text NOT NULL DEFAULT 'unknown',
            request_path text NOT NULL DEFAULT '',
            user_agent text NOT NULL DEFAULT '',
            device_type text NOT NULL DEFAULT 'Desktop',
            browser text NOT NULL DEFAULT 'Unknown',
            operating_system text NOT NULL DEFAULT 'Unknown',
            visitor_type text NOT NULL DEFAULT 'visitor',
            account_username text NOT NULL DEFAULT '',
            account_display_name text NOT NULL DEFAULT '',
            identity_verified boolean NOT NULL DEFAULT false,
            authenticated boolean NOT NULL DEFAULT false,
            login_count integer NOT NULL DEFAULT 0,
            logged_in_at timestamptz,
            logged_out_at timestamptz,
            ended_at timestamptz,
            session_status text NOT NULL DEFAULT 'active',
            heartbeat_count bigint NOT NULL DEFAULT 1
          )
        `);
        await client.query(`CREATE INDEX IF NOT EXISTS power_tool_access_last_seen_idx ON ${tableName("power_tool_access_logs")} (last_seen_at DESC)`);
        await client.query(`CREATE INDEX IF NOT EXISTS power_tool_access_account_idx ON ${tableName("power_tool_access_logs")} (account_username, last_seen_at DESC)`);
        await client.query(`
          CREATE TABLE IF NOT EXISTS ${tableName("power_tool_usage_events")} (
            event_key text PRIMARY KEY,
            event_type text NOT NULL,
            session_id text NOT NULL,
            target_id text NOT NULL DEFAULT '',
            ip_address text NOT NULL DEFAULT 'unknown',
            occurred_at timestamptz NOT NULL DEFAULT now()
          )
        `);
        await client.query(`CREATE INDEX IF NOT EXISTS power_tool_usage_events_time_idx ON ${tableName("power_tool_usage_events")} (occurred_at DESC)`);
        await client.query("COMMIT");
        retryAfter = 0;
        return true;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    })().catch((error) => {
      ensurePromise = undefined;
      retryAfter = Date.now() + 30_000;
      throw error;
    });
  }
  return ensurePromise;
}

function limited(value, maximum, fallback = "") {
  const normalized = String(value ?? "").trim();
  return (normalized || fallback).slice(0, maximum);
}

export async function initializeAccessAudit() {
  if (!enabled) return { enabled: false };
  await ensureTables();
  console.log(`[Access audit] DigitalOcean PostgreSQL logging enabled (schema ${schemaName()}).`);
  return { enabled: true, schema: schemaName() };
}

export async function recordAccessSession(entry = {}) {
  if (!enabled) return { stored: false, reason: "disabled" };
  if (!await ensureTables()) return { stored: false, reason: "temporarily-unavailable" };
  const sessionId = limited(entry.sessionId, 120);
  if (!sessionId) throw new Error("Access audit sessionId is required.");
  const timestamp = entry.occurredAt || new Date().toISOString();
  const markLogout = Boolean(entry.markLogout);
  const markEnded = Boolean(entry.markEnded);
  const authenticated = Boolean(entry.authenticated) && !markLogout && !markEnded;
  const result = await getPool().query(`
    INSERT INTO ${tableName("power_tool_access_logs")} AS audit (
      session_id, first_seen_at, last_seen_at, ip_address, request_path, user_agent,
      device_type, browser, operating_system, visitor_type, account_username,
      account_display_name, identity_verified, authenticated, login_count,
      logged_in_at, logged_out_at, ended_at, session_status, heartbeat_count
    ) VALUES (
      $1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
      CASE WHEN $12 AND $13 THEN 1 ELSE 0 END,
      CASE WHEN $13 THEN $2::timestamptz ELSE NULL END,
      CASE WHEN $14 THEN $2::timestamptz ELSE NULL END,
      CASE WHEN $15 THEN $2::timestamptz ELSE NULL END,
      CASE WHEN $15 THEN 'ended' WHEN $14 THEN 'logged_out' ELSE 'active' END, 1
    )
    ON CONFLICT (session_id) DO UPDATE SET
      last_seen_at = EXCLUDED.last_seen_at,
      ip_address = EXCLUDED.ip_address,
      request_path = CASE WHEN EXCLUDED.request_path = '' THEN audit.request_path ELSE EXCLUDED.request_path END,
      user_agent = CASE WHEN EXCLUDED.user_agent = '' THEN audit.user_agent ELSE EXCLUDED.user_agent END,
      device_type = EXCLUDED.device_type,
      browser = EXCLUDED.browser,
      operating_system = EXCLUDED.operating_system,
      visitor_type = CASE WHEN EXCLUDED.visitor_type = 'visitor' THEN audit.visitor_type ELSE EXCLUDED.visitor_type END,
      account_username = CASE WHEN EXCLUDED.account_username = '' THEN audit.account_username ELSE EXCLUDED.account_username END,
      account_display_name = CASE WHEN EXCLUDED.account_display_name = '' THEN audit.account_display_name ELSE EXCLUDED.account_display_name END,
      identity_verified = audit.identity_verified OR EXCLUDED.identity_verified,
      authenticated = CASE WHEN $14 OR $15 THEN false ELSE audit.authenticated OR EXCLUDED.authenticated END,
      login_count = audit.login_count + CASE WHEN $12 AND $13 THEN 1 ELSE 0 END,
      logged_in_at = CASE WHEN $12 AND $13 THEN EXCLUDED.last_seen_at ELSE audit.logged_in_at END,
      logged_out_at = CASE WHEN $14 THEN EXCLUDED.last_seen_at ELSE audit.logged_out_at END,
      ended_at = CASE WHEN $15 THEN EXCLUDED.last_seen_at ELSE audit.ended_at END,
      session_status = CASE WHEN $15 THEN 'ended' WHEN $14 THEN 'logged_out' ELSE 'active' END,
      heartbeat_count = audit.heartbeat_count + 1
    RETURNING (heartbeat_count = 1) AS inserted
  `, [
    sessionId,
    timestamp,
    limited(entry.ipAddress, 120, "unknown"),
    limited(entry.requestPath, 500),
    limited(entry.userAgent, 1000),
    limited(entry.deviceType, 40, "Desktop"),
    limited(entry.browser, 80, "Unknown"),
    limited(entry.operatingSystem, 80, "Unknown"),
    limited(entry.visitorType, 40, "visitor"),
    limited(entry.accountUsername, 120),
    limited(entry.accountDisplayName, 180),
    Boolean(entry.identityVerified),
    authenticated,
    markLogout,
    markEnded
  ]);
  return { stored: true, inserted: Boolean(result.rows[0]?.inserted) };
}

export async function recordUsageEvent(entry = {}) {
  if (!enabled) return { stored: false, reason: "disabled" };
  if (!await ensureTables()) return { stored: false, reason: "temporarily-unavailable" };
  const result = await getPool().query(`
    INSERT INTO ${tableName("power_tool_usage_events")} (event_key, event_type, session_id, target_id, ip_address)
    VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (event_key) DO NOTHING
  `, [
    limited(entry.eventKey, 360),
    limited(entry.eventType, 60),
    limited(entry.sessionId, 120),
    limited(entry.targetId, 180),
    limited(entry.ipAddress, 120, "unknown")
  ]);
  return { stored: true, inserted: result.rowCount === 1 };
}

export async function closeAccessAudit() {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  ensurePromise = undefined;
  retryAfter = 0;
  await current.end();
}
