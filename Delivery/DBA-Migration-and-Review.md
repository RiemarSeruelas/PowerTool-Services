# DBA review and additive migration — Docker .3

**Do not execute against production until independent company DBA approval, a verified backup and successful isolated restore.** This is an author-reviewed, native-fixture-tested migration candidate, not a claim of company DBA sign-off. No company database was contacted during development.

Confirmed target: PostgreSQL **16.6**, database `confirmation_powertool_machine`, business schema `power_tool`, existing **`power_tool."power_tool-logs"`**. Tests used native PostgreSQL **16.15**, not the exact 16.6 binary. SQL uses PG16-compatible catalog/SQL features; the actual 16.6 rehearsal remains a DBA gate.

Use `sql/002-reviewed-pipeline-and-worker-grants.sql` as the explicit production migration entry point. `001-power-tool-pipeline.sql` remains the standalone staging/schema definition, now checking the quoted logs table; it does not substitute for the guarded permissions procedure. Neither script is executed by Docker Build, Config, Preflight, Start or the worker. SQL scripts are excluded from the worker image build context.

## What changes, and what does not

The migration checks the exact database/version, the existing business columns and the existing non-deferrable unique log event pair before adding objects. It creates only:

- `power_tool_pipeline` schema if absent;
- `power_tool_pipeline.operation_receipts`, keyed by `operation_id`, with compressed exact response/hash/status/operation and commit time;
- `power_tool_pipeline.audit_events`, keyed by `(operation_id,event_key)`, with event JSON/time;
- one audit-time index.

It preserves the logs table name, OID, existing rows, ID default/sequence and unique constraint. It does not rename, drop, recreate or duplicate that table, move data or run DML against business records. No login/password, role membership, object ownership, default privilege, PUBLIC grant or unrelated object is changed.

Grants go only to the explicitly named existing dedicated worker role:

| Object | Added permission |
| --- | --- |
| Existing target database | CONNECT |
| `power_tool`, `power_tool_pipeline` | USAGE |
| Two named pipeline tables | SELECT, INSERT only |
| `power_tool_meta` | SELECT |
| Five named category/staff/request/item tables; usage; quoted logs | SELECT, INSERT, UPDATE |
| `power_tool_staff_accounts` | DELETE for the existing authorized staff workflow |
| Actual sequence returned by `pg_get_serial_sequence('power_tool."power_tool-logs"','id')` | USAGE only, when present |

No blanket ALL TABLES/default-privilege grant, schema CREATE, pipeline UPDATE/DELETE/TRUNCATE, business-table DELETE (except staff), grant option, role escalation or new business-table creation is added. Existing excess permissions are not silently removed. The script refuses a superuser/DB-owner/powerful worker role, PUBLIC pipeline privileges, incompatible existing pipeline tables/keys/defaults, or pre-existing broad pipeline mutation/DDL rights. Such a failure needs DBA review, not a forced rerun or automatic privilege revocation.

Use a separate approved worker login, **not an account shared with DockFlow or the existing company Power Tool containers**. The DBA must independently review role memberships and all existing effective rights; this script adds scoped grants and cannot establish organization-wide least privilege or company transport policy by itself. It does not create/change credentials.

## Required independent review record

Record reviewer/date, source and SQL SHA256, approved target identity/16.6 version, the worker role and memberships, current table definitions/defaults, the logs unique constraint/sequence, existing pipeline state and ACLs, backup location/hash and successful isolated restore evidence. Verify the same existing business table OIDs/data fingerprints before/after rehearsal and that only expected additive objects/grants appear. Keep those records private.

Review/test the migration on the restored isolated instance first, including wrong-database/missing-approval failure, rerun safety, worker Preflight, log upsert, receipt replay and duplicate-operation behavior. Never start a staging worker against the live Ubuntu queue.

## Backup and isolated restore first — DBA-operated example

Use approved PostgreSQL 16 client tools and private `pg_service.conf` / passfile entries. No Windows Node upgrade is needed. Service names below are placeholders the DBA must configure/review privately. The restore service must point to a separate isolated instance and an empty disposable target; **never the company source**. These commands are instructions only, not executed by this release.

```powershell
$ErrorActionPreference = 'Stop'
$Private = 'C:\PowerTool\private'
$Source = 'C:\YOUR-REVIEWED-CHECKOUT\PowerTool-Services'
$Stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$env:PGSERVICEFILE = "$Private\pg_service.conf"
$env:PGPASSFILE = "$Private\pgpass.conf"
$Backup = "$Private\pt5-before-pipeline-$Stamp.dump"
# DBA must verify both private service destinations before these commands.
pg_dump.exe --dbname='service=pt5_company_dba' --format=custom --file=$Backup
if ($LASTEXITCODE -ne 0) { throw 'Backup failed; migration blocked' }
Get-FileHash -LiteralPath $Backup -Algorithm SHA256
pg_restore.exe --list $Backup | Out-File "$Private\restore-list-$Stamp.txt"
if ($LASTEXITCODE -ne 0) { throw 'Backup inspection failed' }
pg_restore.exe --dbname='service=pt5_isolated_restore' --single-transaction --exit-on-error --no-owner --no-privileges $Backup
if ($LASTEXITCODE -ne 0) { throw 'Isolated restore failed; migration blocked' }
```

Inspect source/restored metadata, expected row counts/fingerprints and protected receipts. Confirm credentials and approved non-TLS/TLS policy independently. Configure any required isolated test role outside this migration. Do not share backup/passfile/service file contents, actual usernames/passwords, row data or queue files in Git/chat. Do not use `--clean`, production restore or broad database cleanup to make a rehearsal pass.

## Explicit DBA application after approval

In the **same approved DBA connection** before the migration, set these session-only context values. They do not change PostgreSQL server configuration. They are reviewer attestations, not proof created by setting flags:

```sql
SELECT set_config('pt5.worker_role','APPROVED_EXISTING_DEDICATED_WORKER_ROLE',false);
SELECT set_config('pt5.backup_restore_verified','YES_ISOLATED_RESTORE_VERIFIED',false);
SELECT set_config('pt5.migration_approved','YES_REVIEWED_ADDITIVE_PIPELINE',false);
```

The DBA can use their approved SQL client: set context, execute the reviewed `002` SQL in that session, inspect completion. Or place the reviewed context statements (no password) in an ACL-protected private `dba-approved-context.sql` and explicitly invoke psql. Rehearse against the isolated restored canonical database first, then production only in its separately authorized window:

```powershell
# Source service/application requires FINAL independent DBA authorization first.
psql.exe --no-psqlrc --dbname='service=pt5_company_dba' --set=ON_ERROR_STOP=1 --file="$Private\dba-approved-context.sql" --file="$Source\sql\002-reviewed-pipeline-and-worker-grants.sql"
if ($LASTEXITCODE -ne 0) { throw 'Migration stopped; keep evidence and inspect before any retry' }
```

All changes are in one transaction with a 3-second lock timeout, 30-second statement timeout and migration advisory lock. Missing approval, wrong database, unexpected shape or unsafe privileges abort it. On failure in a GUI session issue `ROLLBACK`; psql with ON_ERROR_STOP exits and the connection rolls back. Do not bypass guards, rename a business table, add a duplicate log table or retry blindly.

After authorized migration, verify original table OIDs/fingerprints/constraints and scoped grants, then have the workstation operator run Docker **Config and read-only Preflight under the dedicated worker credentials**. Preflight must pass with `logsUpsertUnique`, `receiptPrimaryKey`, `auditPrimaryKey` true and sequence USAGE when applicable. It makes no business writes or job claims. If anything is missing, return to DBA review; the worker never auto-migrates.

## Activation and rollback boundaries

DB migration approval is separate from worker activation. Review pending/leased/result-pending/uncertain operations and receipts; no automatic resubmission/new operation IDs or queue deletion. Obtain operator authorization only after verified schema/grants, backup/restore, transport/key checks, no duplicate worker and unchanged other-service baselines.

For a failed worker rollout, stop/roll back only the dedicated worker as documented. Leave additive pipeline tables, receipts and audits intact. Do not drop them, revoke another service's privileges, restore an old backup over new commits, or stop legacy Power Tool/DockFlow containers as a rollback shortcut. If the previous worker never became healthy, stopping the new worker is the safe return to that prior state.

## Technical review performed vs. pending

Completed here: author source review; native PG16.15 compile/execution; unchanged table OID/row-fingerprint checks; guarded failure/atomicity; rerun; non-owner role/grant denial; quoted log upsert; concurrent single receipt/write; persisted replay after DB restart; idempotency conflict and reconciliation checks. These automated assertions independently check database outcomes, not just SQL text.

Pending: independent **company DBA** review/sign-off, actual PostgreSQL 16.6 backup/isolated restore and metadata/ACL confirmation, actual Docker/Windows runtime checks and production activation approval. Do not represent the local technical review as completed company authorization.

PostgreSQL 16 references: https://www.postgresql.org/docs/16/sql-grant.html and https://www.postgresql.org/docs/16/functions-info.html
