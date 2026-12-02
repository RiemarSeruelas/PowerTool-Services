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
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "power-tool-agile-webhook-"));
const runtimeConfigFile = path.join(dataDir, "postgres-endpoint.json");
const secret = "test-only-agile-webhook-secret";
const fixedEndpoint = process.env.TEST_ENDPOINT_MODE === "fixed";
const baseUrl = `http://127.0.0.1:${port}`;
let output = "";

const child = spawn(process.execPath, ["server/index.js"], {
  cwd: path.resolve(import.meta.dirname, ".."),
  env: {
    ...process.env,
    PORT: String(port),
    POSTGRES_ENABLED: "false",
    POSTGRES_RUNTIME_CONFIG_FILE: runtimeConfigFile,
    POWER_TOOL_DATA_DIR: dataDir,
    ADMIN_USERNAME: "test-admin",
    ADMIN_PASSWORD: "test-admin-password",
    INITIAL_REVIEWER_USERNAME: "test-reviewer",
    INITIAL_REVIEWER_PASSWORD: "test-reviewer-password",
    AGILE_WIFI_WEBHOOK_SECRET: secret,
    AGILE_WIFI_ENDPOINT_MODE: fixedEndpoint ? "fixed" : "reported-ip"
  },
  stdio: ["ignore", "pipe", "pipe"]
});
child.stdout.on("data", (chunk) => { output += chunk; });
child.stderr.on("data", (chunk) => { output += chunk; });

async function waitForServer() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/network/agile-wifi`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Power Tool test server did not start.\n${output}`);
}

try {
  await waitForServer();
  const initial = await (await fetch(`${baseUrl}/api/network/agile-wifi`)).json();
  assert.equal(initial.configured, true);
  assert.equal(initial.connected, false);

  const event = {
    eventId: "agile-test-event-0001",
    occurredAt: new Date().toISOString(),
    agentId: "test-agent-01",
    status: "connected",
    databaseReachable: true
  };
  const denied = await fetch(`${baseUrl}/api/integrations/agile-wifi/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event)
  });
  assert.equal(denied.status, 401);

  const publicIpRejected = await fetch(`${baseUrl}/api/integrations/agile-wifi/webhook`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...event, eventId: "agile-test-public-ip", databaseHost: "8.8.8.8" })
  });
  assert.equal(publicIpRejected.status, 400);

  const accepted = await fetch(`${baseUrl}/api/integrations/agile-wifi/webhook`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...event, databaseHost: "10.20.30.40" })
  });
  assert.equal(accepted.status, 202);
  const acceptedBody = await accepted.json();
  assert.equal(acceptedBody.duplicate, false);
  assert.equal(acceptedBody.databaseHostAccepted, !fixedEndpoint);
  assert.equal(acceptedBody.databaseHostChanged, !fixedEndpoint);
  if (fixedEndpoint) await assert.rejects(fs.stat(runtimeConfigFile), { code: "ENOENT" });
  else {
    const persistedEndpoint = JSON.parse(await fs.readFile(runtimeConfigFile, "utf8"));
    assert.equal(persistedEndpoint.databaseHost, "10.20.30.40");
    assert.equal((await fs.stat(runtimeConfigFile)).mode & 0o777, 0o600);
  }

  const duplicate = await fetch(`${baseUrl}/api/integrations/agile-wifi/webhook`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...event, databaseHost: "10.20.30.40" })
  });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).duplicate, true);

  const current = await (await fetch(`${baseUrl}/api/network/agile-wifi`)).json();
  assert.equal(current.connected, true);
  assert.equal(current.endpointMode, fixedEndpoint ? "fixed" : "reported-ip");
  assert.equal(current.databaseReachable, true);
  assert.equal(Object.prototype.hasOwnProperty.call(current, "agentId"), false);
  console.log(`Agile WiFi webhook test passed in ${fixedEndpoint ? "fixed" : "reported-ip"} mode.`);
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", resolve);
    setTimeout(resolve, 2_000);
  });
  await fs.rm(dataDir, { recursive: true, force: true });
}
