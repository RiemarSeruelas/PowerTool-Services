import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

const backendPort = 19057;
const proxyPort = 19080;
const prefix = "/power-tool";
const temporaryData = await mkdtemp(path.join(os.tmpdir(), "power-tool-path-test-"));
const indexHtml = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");

assert.match(indexHtml, /\/power-tool\/assets\//, "Vite assets must include the public path prefix.");

const backend = spawn(process.execPath, ["server/index.js"], {
  cwd: new URL("..", import.meta.url),
  env: {
    ...process.env,
    PORT: String(backendPort),
    POSTGRES_ENABLED: "false",
    POSTGRES_ONLY: "false",
    POWER_TOOL_DATA_DIR: temporaryData,
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "path-test-admin-password",
    INITIAL_REVIEWER_USERNAME: "reviewer",
    INITIAL_REVIEWER_PASSWORD: "path-test-reviewer-password",
    PUBLIC_APP_URL: `http://127.0.0.1:${proxyPort}${prefix}`,
    CORS_ORIGINS: `http://127.0.0.1:${proxyPort}`,
    AGILE_WIFI_WEBHOOK_SECRET: "path-test-webhook-secret"
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let backendOutput = "";
backend.stdout.on("data", (chunk) => { backendOutput += chunk; });
backend.stderr.on("data", (chunk) => { backendOutput += chunk; });

const proxy = createServer((incoming, outgoing) => {
  if (incoming.url !== prefix && !incoming.url.startsWith(`${prefix}/`)) {
    outgoing.statusCode = 404;
    outgoing.end("not found");
    return;
  }
  const upstreamPath = incoming.url.slice(prefix.length) || "/";
  const upstream = httpRequest({
    hostname: "127.0.0.1",
    port: backendPort,
    method: incoming.method,
    path: upstreamPath,
    headers: {
      ...incoming.headers,
      host: `127.0.0.1:${proxyPort}`,
      "x-forwarded-host": `127.0.0.1:${proxyPort}`,
      "x-forwarded-proto": "http",
      "x-forwarded-prefix": prefix
    }
  }, (response) => {
    outgoing.writeHead(response.statusCode || 502, response.headers);
    response.pipe(outgoing);
  });
  upstream.on("error", (error) => {
    outgoing.statusCode = 502;
    outgoing.end(error.message);
  });
  incoming.pipe(upstream);
});

async function waitForBackend() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${backendPort}/api/health`);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Power Tool server did not start.\n${backendOutput}`);
}

try {
  await waitForBackend();
  await new Promise((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(proxyPort, "127.0.0.1", resolve);
  });

  const page = await fetch(`http://127.0.0.1:${proxyPort}${prefix}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  const assetPath = html.match(/(?:src|href)="(\/power-tool\/assets\/[^"]+)"/)?.[1];
  assert.ok(assetPath, "Prefixed asset URL was not found in the production page.");

  const asset = await fetch(`http://127.0.0.1:${proxyPort}${assetPath}`);
  assert.equal(asset.status, 200, "A prefixed production asset could not be loaded.");

  const health = await fetch(`http://127.0.0.1:${proxyPort}${prefix}/api/health`);
  assert.equal(health.status, 200, "The prefixed API route was not forwarded.");
  assert.equal((await health.json()).ok, true);

  const directQrPage = await fetch(`http://127.0.0.1:${proxyPort}${prefix}/item/QR-PATH-TEST`);
  assert.equal(directQrPage.status, 200, "A direct prefixed QR URL did not return the application.");
  assert.match(await directQrPage.text(), /<div id="root"><\/div>/);

  console.log("Path-prefix test passed: page, assets, API, and direct QR routes work under /power-tool/.");
} finally {
  await new Promise((resolve) => proxy.close(resolve));
  backend.kill("SIGTERM");
  await new Promise((resolve) => {
    backend.once("exit", resolve);
    setTimeout(resolve, 2000);
  });
  await rm(temporaryData, { recursive: true, force: true });
}
