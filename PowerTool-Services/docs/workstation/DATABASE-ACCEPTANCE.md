# Company PostgreSQL acceptance — operator/DB owner only

## Read-only discovery

Run the kit's `workstation-check.mjs --database` only from the company workstation with the independently approved connection. It uses a separate one-connection pool and `BEGIN READ ONLY`, 5-second server statement/1-second lock timeouts, no automatic DDL, application calls or queue claims. It checks actual database identity, PostgreSQL >=16, required schema/columns, minimal table privileges, log sequence USAGE, counts, stored sizes and index names. DB addresses/user/password/records/images are not exported; server identity is a fingerprint. The existing `ops/company-baseline-readonly.sql` is also retained.

A `com.docker.backend.exe` listener on localhost only identifies a port owner. It does not establish which server/database/version is behind it. A missing `power_tool_pipeline` schema means review/install of additive metadata is pending, not that user data is corrupt. Read-only preflight is necessary but does not verify all column defaults/types/constraints, real writes, record/QR/history integrity or restore correctness.

## Backup and actual isolated restore — company side, Windows PowerShell 5.1

Company IT/DB owner must provide matching-major `pg_dump.exe`, `pg_restore.exe`, `psql.exe` and ACL-protected pg service/password files. Do not put passwords in arguments, environment reports or Git. Verify versions before proceeding:

```powershell
$PtPgBin = 'C:\APPROVED_POSTGRES_CLIENT\bin'
& "$PtPgBin\pg_dump.exe" --version
& "$PtPgBin\pg_restore.exe" --version
& "$PtPgBin\psql.exe" --dbname='service=pt5-approved' -X -c 'SHOW server_version;'
```

Only after backup approval, use a new private filename and preserve its original hash/catalog:

```powershell
$PtDump = 'C:\PowerTool\private\backups\before-integration-1.dump'
& "$PtPgBin\pg_dump.exe" --dbname='service=pt5-approved' --format=custom --file=$PtDump
if ($LASTEXITCODE -ne 0) { throw 'Backup failed; stop.' }
Get-FileHash -LiteralPath $PtDump -Algorithm SHA256
& "$PtPgBin\pg_restore.exe" --list $PtDump > 'C:\PowerTool\private\backups\catalog.private.txt'
if ($LASTEXITCODE -ne 0) { throw 'Catalog verification failed; stop.' }
```

The owner must provision a **new isolated server/port**, not a production destination. The staging worker keeps database name `confirmation_powertool_machine` on that separate clone. Privately prove service `pt5-isolated-restore` reaches that isolated server before restore; the identical database name alone is insufficient proof.

```powershell
& "$PtPgBin\psql.exe" --dbname='service=pt5-isolated-restore' -X -c 'SELECT current_database(),inet_server_addr(),inet_server_port();'
# Restore ONLY after independently verifying the isolated destination:
& "$PtPgBin\pg_restore.exe" --dbname='service=pt5-isolated-restore' --no-owner --no-acl --exit-on-error $PtDump
if ($LASTEXITCODE -ne 0) { throw 'Isolated restore failed; stop.' }
```

Never run restore against `pt5-approved`. Keep address output/catalog/dump private; none belongs in the source ZIP or shared evidence. Verify counts/table fingerprints and representative categories, staff permissions, requests, tools, photos, QR/checklist/renewal/history, usage and audit in the clone. Run representative PT5 functions/replay against the clone and isolated bridge. This work did **not** perform an actual company backup/restore; prior synthetic cold PG16 restore evidence is a different method.

## Additive receipt/audit change — separate approval

`sql/001-power-tool-pipeline.sql` is the supplied Candidate 3 script, unchanged. It creates only the PT receipt/audit schema/tables and verifies existing PT table names. It does not contain service-role grants. Review names, types, constraints/defaults and least-privilege grants against the real installation. Rehearse it on the clone first, then production only with a separate approved change and verified backup. No launcher, preflight or registration script executes it.

Existing business entities need SELECT/INSERT/UPDATE; reviewer deletion needs DELETE on its staff table. Usage/log writes and their serial sequence privileges must be verified. Receipt/audit access needs SELECT/INSERT. The owner must review actual handler requirements and role inheritance; the preflight's minimum checks are not an authorization to grant broad permissions. Do not grant access to DockFlow schemas or rename/drop/reseed existing tables.

## Unknown operations — read-only support procedure

404/JOB_NOT_FOUND can mean a different owning session/key, expired/cleaned queue entry, different bridge, or lost queue metadata; it does not prove the business transaction did not commit. Preserve queue/key and original operation/principal/request identities. Do not replay through a second transport or create another operation ID until support has reconciled the exact company receipt and current record.

`ops/operation-receipt-readonly.sql` accepts a support-known operation ID and returns only receipt metadata/fingerprints, never the response/photo body:

```powershell
& "$PtPgBin\psql.exe" --dbname='service=pt5-approved' -X `
  -v operation_id='ACTUAL_OPERATION_ID' -f .\ops\operation-receipt-readonly.sql
```

A receipt's response status and actor/input fingerprints must match the original operation. An absent row is not final proof while a transaction may still be in flight, another ledger/legacy transport may have been used, or state/ownership is unresolved. Keep admission paused until authorized support determines the outcome. No automated data restore or bulk replay is included.
