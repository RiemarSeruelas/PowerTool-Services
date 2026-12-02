# Operator checklist — PowerTool5Worker only

**Current decision: NO-GO for activation.** Run discovery first. This document prepares operator actions; none was executed on your production Ubuntu or AI workstation. Stop if the actual service/source does not match the supplied reference. Keep the original Ubuntu Power Tool container stopped.

## 1. AI workstation — Windows PowerShell 5.1, discovery only

Extract `PowerTool5Worker-Integration-1-Source.zip` into a new independent directory. The example root becomes `C:\PowerTool\releases\integration-1\power-tool`. Never extract over the current DockFlow Services folder.

Before creating/changing permissions, confirm these are new/approved **Power Tool-only** folders. Do not reset permissions on an existing shared company folder. Under the company-approved administrator account:

```powershell
$PtRelease = 'C:\PowerTool\releases\integration-1\power-tool'
$PtPrivate = 'C:\PowerTool\private'
New-Item -ItemType Directory -Path "$PtPrivate\reports","$PtPrivate\logs" -Force | Out-Null
$PtOwner = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $PtPrivate /inheritance:r /grant:r "${PtOwner}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Private folder ACL failed; stop.' }
powershell.exe -NoProfile -File "$PtRelease\ops\workstation-inventory.ps1" `
  -Output "$PtPrivate\reports\before.json"
```

Optionally add the actual `-DockFlowSource` and a small approved `-SenderSearchRoot`. The script does not start/stop/reconfigure anything, inspect DB rows, claim a queue job or print environment values. Missing access produces explicit UNKNOWN warnings. It hashes process command lines, source/config paths, task arguments and mount source paths; operators must correlate actual private paths locally. A listener owned by Docker Desktop is not proof of a host PostgreSQL server or of the correct company database.

Privately locate the actual DockFlow project, image/service/task/runtime and source. Compare hashes to `provenance/WORKSTATION-SOURCE-BOUNDARY.json`. A supplied source folder alone is not proof that its code is running. Do not install/rebuild the separate DockFlow Services ZIP or change its `/next` URL.

## 2. AI workstation — Windows PowerShell 5.1, independent runtime and files

Reported Node 24.13.1 fails Candidate 3's >=24.22.0/<25 requirement. Company IT must approve a **separate Node 24 runtime**, e.g. `C:\PowerTool\runtime\node.exe`. Do not replace the shared Node installation, edit global PATH or alter the existing DockFlow task/service. The following assumes IT supplied the approved runtime including npm:

```powershell
$PtNode = 'C:\PowerTool\runtime\node.exe'
& $PtNode --version
Set-Location -LiteralPath $PtRelease
& $PtNode (Join-Path (Split-Path -Parent $PtNode) 'node_modules\npm\bin\npm-cli.js') ci --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed; stop.' }
& $PtNode .\ops\verify-worker-source.mjs
if ($LASTEXITCODE -ne 0) { throw 'Source verification failed; stop.' }
if (Test-Path -LiteralPath "$PtPrivate\worker.env") { throw 'Private worker.env exists; preserve and review it separately.' }
Copy-Item -LiteralPath .\worker\.env.example -Destination "$PtPrivate\worker.env" -ErrorAction Stop
notepad.exe "$PtPrivate\worker.env"
```

Do not overwrite an existing private file: if `worker.env` already exists, preserve it and review a new version privately rather than running Copy-Item. Configure **only** the worker settings: approved HTTPS bridge URL ending `/power-tool/api/bridge/`, `power-tool-worker`, approved existing company DB host/port/user/password and `confirmation_powertool_machine`, TLS/CA and the correct `PUBLIC_APP_URL`. Privately transfer the **existing PT_WORKER_KEY only** from Ubuntu; do not generate a replacement or copy any DockFlow, app, monitor or queue-encryption key here. Never paste secrets into chat, arguments, scripts or Git.

Use the real dedicated company identity, then scope access to this PT folder only:

```powershell
$PtIdentity = 'DOMAIN\APPROVED_PT5_SERVICE_ACCOUNT'
& icacls.exe $PtPrivate /grant "${PtIdentity}:(RX)" | Out-Null
& icacls.exe "$PtPrivate\worker.env" /inheritance:r /grant:r "${PtOwner}:F" '*S-1-5-18:F' '*S-1-5-32-544:F' "${PtIdentity}:R" | Out-Null
& icacls.exe "$PtPrivate\logs" /grant "${PtIdentity}:(OI)(CI)M" | Out-Null
```

Check each icacls exit code. Company IT must additionally grant that identity read/execute to the new release/runtime and read access to the exact trusted CA files. Keep log/report retention under company policy; rotate/archive only PT log files (suggested 10 MiB per file / 7 days, subject to policy). The launcher creates new timestamped private stdout/stderr files; it does not silently delete or rotate them. Sanitize before sharing.

## 3. AI workstation — Windows PowerShell 5.1, read-only checks

```powershell
& $PtNode .\ops\workstation-check.mjs --env "$PtPrivate\worker.env" --network --database `
  --output "$PtPrivate\reports\readonly.json"
powershell.exe -NoProfile -File .\ops\worker-run.ps1 -Release $PtRelease `
  -PrivateEnv "$PtPrivate\worker.env" -NodePath $PtNode -CheckOnly
```

Configuration is strictly worker-scoped; project `.env` files, forbidden keys, TLS bypasses, unreviewed Node options, wrong routes/DB name and unsupported versions are rejected. Corporate HTTPS CA: private `NODE_EXTRA_CA_CERTS`; PostgreSQL CA: `PT_DB_CA_FILE`. Use `PT_DB_SSL=require`. Only for an independently verified **loopback** DB with an approved TLS exception, set `PT_DB_SSL=disable` and additionally pass `--allow-local-db-no-tls` / `-AllowLocalDatabaseWithoutTls` consistently. This exception never disables HTTPS validation.

`health/live=200` plus `health/ready=503 / WORKER_SILENT` can be the expected pre-start result. The checker deliberately does not send fake heartbeats or call `/next`; it cannot authenticate the worker key or prove a worker is running. Read-only success is not activation approval. DB failures may mean wrong host, PG<16, missing receipt schema, wrong columns or grants, not corruption. See [database acceptance](DATABASE-ACCEPTANCE.md).

## 4. Approved isolated staging — workstation PowerShell 5.1 and separate test DB

Use a company-approved isolated DB server/clone and isolated PT5 API/bridge; keep the DB name `confirmation_powertool_machine` on that separate server. Rehearse the same trusted outward HTTPS, real worker key scope, login/browse/register/QR/checklist/renewal/approval/usage and one stable-ID replay. Confirm one committed business change/receipt/audit, including lost acknowledgement and worker restart. Observe worker CPU/RSS, pool2/concurrency1 and impact on other workloads. Do not change production settings to stage a test.

After explicit staging approval, foreground launch uses the same launcher and logs, not a different worker:

```powershell
powershell.exe -NoProfile -File .\ops\worker-run.ps1 -Release $PtRelease `
  -PrivateEnv 'C:\PowerTool\private\STAGING-worker.env' -NodePath $PtNode
```

This is an **active worker**, unlike preflight; never point a staging/diagnostic worker at the production queue just to test a key. No new extended soak is started by this kit. Previous extended synthetic results are historical; actual-site capacity and resource limits remain acceptance tasks.

## 5. Company DB owner + operator — complete gates, then register only

Complete the backup/isolated restore and separately reviewed additive SQL/grants. Reconcile existing uncertain operations. Make a private copy of `ops/workstation-gates.example.json` with genuine evidence, all required approvals, UTC review time (within 24 hours) and SHA256 of this release's `FILE-MANIFEST.json`. Do not flip false values to bypass review.

```powershell
(Get-FileHash .\FILE-MANIFEST.json -Algorithm SHA256).Hash.ToLowerInvariant()
powershell.exe -NoProfile -File .\ops\register-worker-task.ps1 -Release $PtRelease `
  -PrivateEnv "$PtPrivate\worker.env" -NodePath $PtNode
# ONLY after gates and operator approval:
powershell.exe -NoProfile -File .\ops\register-worker-task.ps1 -Release $PtRelease `
  -PrivateEnv "$PtPrivate\worker.env" -NodePath $PtNode `
  -ApprovalFile "$PtPrivate\reviewed-gates.json" -Apply
```

The preview validates configuration/source but creates no task. Registration prompts locally for the dedicated company identity; no credentials in commands/logs. An existing task is refused, never overwritten. Registration does not start it; it has an at-startup trigger after registration. No existing service/task is modified.

## 6. Authorized activation / health — exact machines

**AI workstation / Windows PowerShell 5.1**, only after operator approval:

```powershell
Start-ScheduledTask -TaskName PowerTool5Worker
Get-ScheduledTask -TaskName PowerTool5Worker | Select-Object TaskName,State
Get-ScheduledTaskInfo -TaskName PowerTool5Worker | Select-Object LastRunTime,LastTaskResult
Get-Content -LiteralPath 'C:\PowerTool\private\logs\ACTUAL.err.log' -Tail 100 | & $PtNode .\ops\worker-log-summary.mjs
```

LastTaskResult=0 alone does not prove DB access; a continuously running task can have an in-progress result. The launcher pins Node, sets only its child below-normal and logs privately. Verify child lifecycle and log ACLs on Windows; Linux tests do not certify them.

**Ubuntu / Bash, read-only**, no Compose action:

```bash
curl --silent --show-error --max-time 10 https://dockflow.myvnc.com/power-tool/health/live
curl --silent --show-error --max-time 10 https://dockflow.myvnc.com/power-tool/health/ready
sudo docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
```

Privately inspect protected PT bridge status using the existing Ubuntu monitor key **on Ubuntu only**, without claiming `/next`. Require `workerConnected=true`, `databaseConnected=true`, advancing poll/read/write timestamps and expected operation IDs/receipts. Compare saved DockFlow API/web/legacy-worker images, container/task identities, configuration and queue/latency baseline. Never redeploy Ubuntu PT/DockFlow just to start the company worker.

**AI workstation / Windows PowerShell 5.1**, after authorized work:

```powershell
powershell.exe -NoProfile -File .\ops\workstation-inventory.ps1 -Output "$PtPrivate\reports\after.json"
& $PtNode .\ops\compare-workstation-inventory.mjs "$PtPrivate\reports\before.json" `
  "$PtPrivate\reports\after.json" "$PtPrivate\reports\noop-comparison.json"
```

A no-op comparison flags changes/unknowns; it is not proof of unchanged DB data/latency or a container-hidden worker. Docker/workstation missing access remains UNKNOWN. Obtain separate protected Ubuntu evidence; do not treat repository source hashes as live identity proof.

## 7. Rollback / hold — Power Tool only

First pause **new PT writes** on Ubuntu using the existing bridge-local monitor control (`POST /v1/control/admission`, `{"open":false}`); do not transfer that monitor key to Windows. Keep the worker running until pending/leased/review-required jobs and unacknowledged successful writes are reconciled. Retain queue volume/key, operation IDs and company receipts. A support lookup returning 404 is not permission to resubmit.

Once drained/reconciled, **AI workstation / Windows PowerShell 5.1**:

```powershell
Stop-ScheduledTask -TaskName PowerTool5Worker
Disable-ScheduledTask -TaskName PowerTool5Worker
Get-ScheduledTask -TaskName PowerTool5Worker | Select-Object TaskName,State
```

Confirm only this worker/its child stopped. If an urgent failure forces stopping mid-write, keep writes paused and reconcile afterward. Do not stop the old DockFlow worker, Docker engine, Portal or database; do not start the intentionally stopped old Power Tool container, delete any queue/receipt, change legacy routes, or restore an old DB over new writes. Restoring a previous PT worker release needs a separate reviewed compatibility/queue check. Keep all existing production app/bridge images in place.
