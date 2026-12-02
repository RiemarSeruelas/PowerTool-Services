# Company database safety and backups

Connection path: **company workstation → existing company PostgreSQL → `confirmation_powertool_machine.power_tool`**. Only the dedicated worker holds DB credentials. Ubuntu has no corporate DB port, host password or direct company pool.

PostgreSQL16 or newer is required for safe SQL date-input validation; native16.15 was tested here. Verify the actual company version in Phase0. An older server fails readiness instead of misclassifying invalid legacy dates.

The existing `power_tool_*` JSONB entity tables, meta, usage and logs stay in place. The worker never seeds, drops or automatically migrates them. Its readiness check uses `SELECT` and rejects an unverified schema/grant. Explicit additive `sql/001-power-tool-pipeline.sql` provides `power_tool_pipeline.operation_receipts` and `audit_events`; no DockFlow schema is used. Review/grant only the existing PT tables plus these new PT-only objects. Optional query indexes are in `002-optional-query-indexes.sql`; inspect plans/duplicates first, outside a transaction for CONCURRENTLY.

## Operator backup / restore rehearsal before cutover

Use a company-approved PostgreSQL client of the matching major version on the company workstation. Put credentials in an ACL-protected pgpass/service file, never command arguments or Git. The following is a manual **plan**, not something executed by this release:

```bash
pg_dump --dbname='service=powertool-approved' --format=custom --file='/PRIVATE_BACKUPS/power-tool-before-5.dump'
pg_restore --list '/PRIVATE_BACKUPS/power-tool-before-5.dump'
# Restore ONLY into a new disposable database on an isolated test server.
pg_restore --dbname='service=powertool-isolated-restore' --no-owner --no-acl --exit-on-error '/PRIVATE_BACKUPS/power-tool-before-5.dump'
```

Verify row counts and stable table fingerprints for categories, staff, requests, items, meta, usage and logs, plus receipt/audit tables if already installed. Open representative tools, renewal/checklist histories and QR links in the isolated app. Never point the restore service at production. Preserve the original dump and reports privately.

This release's completed restore test uses a **cold physical copy of a cleanly stopped synthetic native PG16.15 cluster** and checks all table fingerprints and replayed result identity. `pg_dump/pg_restore` binaries are unavailable in the development runtime; their production-style rehearsal remains pending. A physical PG16 backup is not a cross-major PG17 migration.

Queue backup: pause new writes, drain/reconcile all active jobs, confirm client acknowledgements, stop ONLY the new PT bridge for a consistent private volume copy, preserve its key separately, restart only that bridge. No live bridge was stopped here. Do not copy only the main SQLite file while ignoring active WAL files.

Application rollback keeps the current database and receipt ledger. **Never automatically restore a backup over newer production writes.** Retain operation IDs/results/audits; if there is uncertainty, keep admission paused and compare receipt state before deciding whether a new explicit submission is safe.

## Storage retention

Pending/uncertain write payloads are retained for reconciliation. Read queue results are cleaned after 1h; acknowledged write responses after24h become receipt-reconcilable metadata. The SQLite size ceiling fails closed. Company receipts/audits are append-only in this candidate; historical usage JSON is updated by bounded JSONB paths. Review DB storage/retention with the owner, including read receipts and long-lived usage maps. No legacy audit rows are silently deleted or trimmed.
