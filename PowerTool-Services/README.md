# Power Tool 5.0 — independent workstation Docker worker

Use this complete source project to build **`5.0.0-worker-docker.3`** on the company AI workstation. It preserves `.2` private-network compatibility and fixes the dedicated worker to use the existing `power_tool."power_tool-logs"` table. No business table is renamed, recreated or duplicated. It does not deploy Ubuntu, change Windows Node, or manage DockFlow/other Power Tool containers.

| Files | Purpose / location |
| --- | --- |
| `Dockerfile.worker`, `compose.worker.yml` | Only the outbound worker; project `powertool-services`, service `worker`; Node 24.22.1 inside Docker |
| `worker.env`, `docker.env` | Protected `C:\PowerTool\private`, outside Git; approved existing credentials/key and private deployment settings |
| Existing Ubuntu API/bridge | Unchanged: `https://dockflow.myvnc.com/power-tool/api/bridge/` |
| Existing company PostgreSQL | Unchanged: `confirmation_powertool_machine`, schema `power_tool`, approved endpoint on port 5432 |

**Follow [Windows commands and rollback](docs/docker-worker/WINDOWS-RUNBOOK.md).** Do not run the original multi-service Compose file. Keep old images and backups. The full app source remains included; the worker logs-table reference, health/preflight checks, additive migration and related tests/manifests change. Existing queue/receipt transaction behavior is retained.

## Two explicit database modes

| Setting | Requirements | PostgreSQL certificate |
| --- | --- | --- |
| `PT_DB_SSL=disable` | Company security approval; RFC1918 IPv4; `PT_DB_PRIVATE_NETWORK_APPROVED=true`; exact private `PT_DB_APPROVED_PRIVATE_ENDPOINT=HOST:5432` matching `PT_DB_HOST` | Omit `PT_DB_CA_FILE`; a stale value is ignored, never read |
| `PT_DB_SSL=require` | Approved database connection with verified TLS | Docker requires a valid `PT_DB_CA_FILE`; see `worker.tls.env.example` |

A missing/unknown SSL mode never defaults to plaintext. Non-TLS mode rejects public IPs, DNS names, loopback, unapproved opt-ins and mismatched endpoints. The private template starts with approval **false**. If policy prohibits non-TLS database access, do not enable it; arrange approved verified TLS instead. Approval flags are operator attestations, not proof of company policy.

**Ubuntu HTTPS verification and `PT_WORKER_KEY` authentication remain mandatory in both modes.** If `NODE_EXTRA_CA_CERTS` is configured for HTTPS inspection, its CA must still exist. The protected read-only trust directory may be empty when no CA is needed. Never create a fake PEM file or set `NODE_TLS_REJECT_UNAUTHORIZED=0`.

Private settings are file-mounted, outside Git/image layers/Docker's configured environment. Local Compose secrets are file mounts, not encrypted storage; restrict Windows ACLs and trust Docker administrators. Git templates contain placeholders, not company addresses, credentials or data. Enter real connection details privately.

Limits are unchanged: 0.5 CPU, 512 MiB container memory, 256 MiB Node old-space, pool 2, concurrency 1, no published ports, non-root/read-only root. Existing protocol, queue leases, business behavior, receipt transactions and replay protections are retained; log SQL now targets the confirmed hyphenated table. Health/restart behavior is unchanged; Docker Desktop must already be running.

Code and focused tests are ready for review. **Production activation remains NO-GO** until company transport policy, actual schema/grants, backups/isolated restore, pending receipts, authentication and operator authorization are verified. No production/company connection, deployment or Git operation was performed. See [review report](docs/docker-worker/REVIEW-REPORT.md) and `evidence/docker-worker-logs/`. Historical `.1` evidence remains separately labeled; no soak was repeated.

## Confirmed PostgreSQL 16.6 schema

The dedicated worker uses **`power_tool."power_tool-logs"`**, including its existing `UNIQUE (event_type,event_key)` and ID sequence. Preflight validates that same quoted name and blocks if the required constraint/permissions are missing. Legacy `server/dataStore.js` and its legacy verifier remain unchanged and are not the dedicated worker storage path.

The missing pipeline tables require independent company DBA review, backup and isolated restore before any production SQL. See [DBA migration and review](docs/docker-worker/DBA-MIGRATION.md) and `sql/002-reviewed-pipeline-and-worker-grants.sql`. The worker image does not contain or execute that migration. Do not run `001` directly as the production permissions procedure; `002` is the guarded DBA entry point.

Technical validation used native PostgreSQL 16.15 with the actual quoted logs shape, a non-owner worker role, preflight/grant checks, upsert and duplicate-operation/receipt tests. PostgreSQL 16.6 is the operator-confirmed target, not a claim that its exact binary was tested here. Docker, Windows and independent company DBA approval remain actual-environment gates.
