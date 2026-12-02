# Power Tool 5.0 — independent release candidate

This is the **complete Power Tool project**, not a DockFlow update or a patch-only kit. Production was not contacted or changed. The intentionally stopped legacy Power Tool container stays stopped.

**Production status: NO-GO pending baseline and host staging verification.** Local synthetic implementation results are in `evidence/` and `docs/VERIFICATION.md`. Current stopped Power Tool image/source/config and the current workstation service were not supplied; this tree preserves the complete available historical 13.3.1 app, with the dedicated 5.0 pipeline added. Do not call that historical source a verified current production baseline.

## What changed

Power Tool has its own Ubuntu API, encrypted durable SQLite queue, scoped keys, and dedicated outward HTTPS workstation worker. Pool size is 2, worker concurrency 1, queue capacity 8. Duplicate image data is encoded once internally and restored before the public API response, preserving the existing total-image allowance. The existing company database stays `confirmation_powertool_machine`, schema `power_tool`. Ubuntu receives no company DB password or inbound company DB connection.

Ordinary staff pages now fetch 25 projected rows with exact filtered totals; details/photos/checklists load on demand. Safe category reads coalesce/cache for 10 seconds. A mutation is one business job, committed with its durable result receipt and audit. Unknown writes show a pending state and are reconciled, not automatically re-created.

Existing equipment forms, Portable/ELC categories, reviewer/admin authorization, inspections, approval/rejection, expiry/renewal, archive/restore, QR links/JPG export, builder, accounts and usage audits remain in the source. The reference app has dashboard counts and QR export; it does not contain a separate CSV/report module to invent here.

## Directory map

| Path | Purpose |
|---|---|
| `src/`, `index.html`, `vite.config.js` | Complete existing React/Vite UI plus bounded records and pending-operation status |
| `api/` | Dedicated gateway, browser sessions and guarded legacy proxy |
| `bridge/` | Power Tool-only durable queue, leases, backpressure and status |
| `worker/` | Dedicated company workstation worker and targeted PostgreSQL store |
| `server/` | Preserved business handlers and legacy compatibility modules |
| `shared/` | Scoped protocol, encryption, validation and safe error contracts |
| `sql/` | Explicit operator-reviewed additive receipt/audit DDL and optional indexes |
| `tests/`, `scripts/` | Native PostgreSQL fixtures, regression, browser, load, restore and fault checks |
| `ops/` | Independent build, private configuration, inventory, staging and deployment guards |
| `docs/`, `provenance/`, `evidence/` | Architecture, runbooks, source lineage, diff and measured results |

## Local build and tests — isolated Linux/Ubuntu/WSL only

Use Node 24.22.x, npm and a non-root Linux user. Native PG16.15 test binaries are a pinned dev dependency; they create disposable localhost databases only. No Docker or live DB is needed for the native tests. Installation downloads are pinned in `package-lock.json`.

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
npm run test:legacy
node scripts/backup-restore.mjs
node scripts/faults.mjs --output evidence/local-faults
node scripts/browser.mjs evidence/local-browser
npm run test:soak
```

The 30-minute test starts ten independent cookie sessions. Shortening it is a smoke test and cannot pass the soak gate. It binds source hashes into its report. Fixtures refuse a corporate/non-synthetic DB target. Use a separate disposable machine for load/fault tests, never production.

For an interactive synthetic UI, use `node scripts/serve-synthetic.mjs`; the printed credentials are fixture-only. For Docker caps and independent image verification, see `docs/STAGING.md`. `npm run dev` additionally requires deliberate private gateway/bridge/worker configuration; it does not invent corporate connection settings.

## Review, deploy and rollback independently

Read `docs/DEPLOYMENT.md`, `docs/ROLLBACK.md`, `docs/DATABASE.md` and `docs/BASELINE-GATE.md`. `ops/deploy.py` defaults to planning. It can request only the two Power Tool services in project `power-tool5`, with no shared networks/volumes. No script deploys DockFlow, Portal or company PostgreSQL, starts the old Power Tool container, or changes public routing.

`Dockerfile` builds separate `api`, `bridge` and `worker` targets. Actual Docker builds/resource-cap runs remain pending in this environment; native evidence is labelled accordingly. Pin resolved base/image digests after the isolated Docker rehearsal.

## Git setup — user publishes

```bash
git init
git add .
git commit -m "Power Tool 5.0 dedicated pipeline candidate"
git tag -a v5.0.0-candidate.1 -m "Local tested candidate; production baseline and staging gates pending"
```

Do not add `.env`, generated keys, databases, customer records or `node_modules`. No remote or Git push was performed. DockFlow is delivered as the separate `DockFlow-4.4.5-Full-Source.zip` project.

Git attributes preserve exact release bytes across platforms so checksum verification still works after a clone. Normalize line endings only as a separately reviewed source change with regenerated manifests.
