import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const port = await availablePort();
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "power-tool-strict-server-"));
const baseUrl = `http://127.0.0.1:${port}`;
let output = "";

const child = spawn(process.execPath, ["server/index.js"], {
  cwd: path.resolve(import.meta.dirname, ".."),
  env: {
    ...process.env,
    PORT: String(port),
    POSTGRES_ENABLED: "true",
    POSTGRES_ONLY: "true",
    POSTGRES_HOST: "127.0.0.1",
    POSTGRES_PORT: "1",
    POSTGRES_DB: "company_database",
    POSTGRES_USER: "power_tool_test",
    POSTGRES_PASSWORD: "not-logged",
    POSTGRES_SCHEMA: "app",
    POSTGRES_CONNECT_TIMEOUT_MS: "1000",
    POSTGRES_RETRY_INTERVAL_MS: "5000",
    POWER_TOOL_DATA_DIR: dataDir,
    ADMIN_USERNAME: "test-admin",
    ADMIN_PASSWORD: "test-admin-password",
    INITIAL_REVIEWER_USERNAME: "test-reviewer",
    INITIAL_REVIEWER_PASSWORD: "test-reviewer-password",
    AGILE_WIFI_WEBHOOK_SECRET: "test-only-agile-secret"
  },
  stdio: ["ignore", "pipe", "pipe"]
});
child.stdout.on("data", (chunk) => { output += chunk; });
child.stderr.on("data", (chunk) => { output += chunk; });

async function waitForStatusEndpoint() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/network/agile-wifi`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Power Tool strict-mode server did not start.\n${output}`);
}

try {
  await waitForStatusEndpoint();
  await new Promise((resolve) => setTimeout(resolve, 250));

  const healthResponse = await fetch(`${baseUrl}/api/health`);
  const health = await healthResponse.json();
  assert.equal(healthResponse.status, 503);
  assert.equal(health.ok, false);
  assert.equal(health.database.postgresOnly, true);
  assert.equal(health.database.fallback, false);
  assert.equal(health.database.provider, "unavailable");

  const dataResponse = await fetch(`${baseUrl}/api/categories`);
  const dataBody = await dataResponse.json();
  assert.equal(dataResponse.status, 503);
  assert.equal(dataBody.error, "Connect to AgileWifi");
  assert.deepEqual(await fs.readdir(dataDir), []);
  console.log("PostgreSQL-only server test passed: database outages return 503 and leave no local data copy.");
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    child.once("exit", resolve);
    setTimeout(resolve, 2_000).unref();
  });
  await fs.rm(dataDir, { recursive: true, force: true });
}
