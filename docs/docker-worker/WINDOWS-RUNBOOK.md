# Power Tool worker: Windows operator runbook

Run these commands on the **company AI workstation**, in Windows PowerShell 5.1 or later, using the existing Docker Desktop Linux engine. They are operator instructions; nothing has been deployed. Keep the current Docker context. Do not switch/restart Docker, change the workstation's Node, start the original multi-service Compose file, or stop any existing worker/task/project.

The helper accepts the existing local Windows Docker named-pipe endpoint only. Inherited remote Docker/Compose overrides are rejected; do not clear or change workstation settings blindly. If your approved engine uses another endpoint, stop for a separate local-environment review rather than pointing this helper at Ubuntu or another remote daemon.

The only new service is `powertool-services` / `worker`. Ubuntu keeps its existing Power Tool API/bridge at `https://dockflow.myvnc.com/power-tool/api/bridge/`. Company DB is `confirmation_powertool_machine` on the approved private address supplied by the operator, port 5432. Enter that address and approved credentials only in the private file below. No company address or credential is baked into the image.

## 1. Put source and private settings in separate places

Extract the delivered source ZIP into a new directory such as `C:\PowerTool\releases\worker-docker.1\PowerTool-Services`. Or use a clean clone and apply the supplied patch against the recorded base commit (see the handoff). Do not overlay a running service directory.

```powershell
$ErrorActionPreference = 'Stop'
$Source = 'C:\PowerTool\releases\worker-docker.1\PowerTool-Services'
$Private = 'C:\PowerTool\private'
$Who = [Security.Principal.WindowsIdentity]::GetCurrent().Name
if (Test-Path -LiteralPath $Private) { throw 'Private directory already exists. Choose a NEW dedicated directory and adjust the private template paths; preserve existing settings and ACLs' }
New-Item -ItemType Directory -Force -Path $Private | Out-Null
icacls.exe $Private /inheritance:r /grant:r "${Who}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'
if ($LASTEXITCODE -ne 0) { throw 'Private directory ACL failed' }
New-Item -ItemType Directory -Force -Path "$Private\ca" | Out-Null
Set-Location $Source
if ((Test-Path "$Private\worker.env") -or (Test-Path "$Private\docker.env")) { throw 'Private settings already exist; review and preserve them before continuing' }
Copy-Item '.\docs\docker-worker\worker.env.example' "$Private\worker.env"
Copy-Item '.\docs\docker-worker\docker.env.example' "$Private\docker.env"
Copy-Item '.\docs\docker-worker\approval.example.json' "$Private\activation-approval.json"
notepad.exe "$Private\worker.env"
notepad.exe "$Private\docker.env"
```

In `worker.env`, privately enter the approved company IP address, least-privilege DB username/password and **the existing matching Power Tool worker key**. Do not reuse DockFlow keys. Preserve the existing Agile webhook secret if that integration is enabled. Quote values containing spaces or `#` using dotenv syntax. No connection-string URL, `NODE_OPTIONS`, TLS bypass or arbitrary extra setting is accepted in this file.

Obtain the approved PostgreSQL CA from company IT; place it at `C:\PowerTool\private\ca\postgres-ca.pem`. If HTTPS inspection requires an additional approved CA, place it in the same directory and enable the documented `NODE_EXTRA_CA_CERTS` line. `PT_DB_CA_FILE` and `NODE_EXTRA_CA_CERTS` refer to **container paths** `/run/company-ca/...`, not Windows paths. Only trust CA files go here, never CA private keys/client private keys. The Postgres certificate must match the approved IP SAN when connecting by IP. If it does not, resolve the certificate/approved hostname with the DBA; never disable validation or silently change targets.

`docker.env` contains only the private file path, CA directory path and immutable local image tag. Forward slashes in its Windows paths are intentional. Do not print private files, dump full Docker inspect/config, upload raw logs, or commit private settings. Local Compose secrets are read-only file mounts, not encrypted secret storage; Docker administrators can access them. Windows ACLs and approved workstation access remain essential.

## 2. Baseline, build and configuration check (does not start a worker)

The helper verifies source hashes, private-path ACLs and explicit Compose scope. It uses Docker's Node, not installed workstation Node. Build creates a new image only. `Config` starts a one-shot local config check with **no DB/bridge connections** and zero claims.

```powershell
Set-Location $Source
$Tag = '5.0.0-worker-docker.1'
$Stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$Baseline = "$Private\other-containers-$Stamp.json"
& '.\ops\workstation-inventory.ps1' -Output "$Private\workstation-before-$Stamp.json"
& '.\ops\worker-docker.ps1' -Action Snapshot -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Snapshot failed' }
& '.\ops\worker-docker.ps1' -Action Build -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
& '.\ops\worker-docker.ps1' -Action Config -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Configuration or non-root secret/CA readability failed' }
```

Privately inspect the baseline for an existing Power Tool worker container, service, scheduled task or Node process. An unresolved existing worker is **NO-GO**: this package must not stop it, rename its identity or launch a duplicate. Existing DockFlow and Power Tool containers must remain untouched. If a worker must be handed over, arrange that as a separately reviewed operator action, with admission paused and operations reconciled; this guide does not perform it.

If the image build cannot download the digest-pinned Node image or dependencies through company networking, resolve approved Docker proxy/trust settings with IT; do not change Docker engine/network settings while other projects are running. Do not bypass CA verification. No secrets are provided at build time.

## 3. Read-only workstation/DB preflight

This step contacts the **approved production endpoints read-only**, only when you choose to run it. It does not claim a job, send heartbeat, migrate schema, register a worker or write business rows.

```powershell
& '.\ops\worker-docker.ps1' -Action Preflight -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Read-only preflight blocked activation' }
& '.\ops\worker-docker.ps1' -Action AssertUnchanged -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Other-container baseline needs review' }
```

Preflight checks HTTPS liveness/readiness, verified DB TLS, database identity, PG >=16, expected table/column metadata, schema/table/sequence grants and counts. A 503 readiness response can be expected before an approved worker starts; it is **not an activation pass**. DB access is in a read-only transaction with bounded statement/lock timeouts. The report omits credentials, host values and row contents. It does not prove business transactions, grants/defaults/constraints, schema compatibility or key authentication end-to-end.

Before activation, record evidence for every gate in `activation-approval.json`:

- Match this source and image to the intended deployment; retain workstation/DockFlow/Ubuntu baselines and confirm no competing worker.
- DBA verifies approved address/certificate, exact DB, column types/defaults/indexes/constraints and least-privilege grants for `power_tool` and `power_tool_pipeline`. Worker pool is two connections; do not raise grants to superuser. Existing additive SQL is for DBA review, never auto-run against production.
- Take an approved native company DB backup **outside Git**, restore it to an isolated DB and verify representative counts/fingerprints and receipts. Also preserve Ubuntu bridge queue/state and exact current images/config. This package does not take or restore production backups automatically. Do not run restore commands against the company DB.
- In isolated workstation staging, verify image build/start, non-root CA/secret access, actual CPU/memory limits, sign-in/read/write/QR/renew/usage behavior, restart/replay and lost-result handling. Use synthetic/anonymized data and separate bridge keys/queue; never start a test worker against the live queue. Existing synthetic protocol tests are not proof of these workstation conditions.
- Privately inspect the existing Ubuntu queue via the established authorized Power Tool monitor and pending-operation procedures. Record waiting/leased/result-pending/uncertain operations. Reconcile uncertain IDs against `ops/operation-receipt-readonly.sql`; do not delete queue files or retry writes under new IDs. A missing receipt/404 alone does not prove no commit.
- Confirm bridge route, scoped key and identity with the bridge operator; actual authentication must be observed during the authorized activation. Capacity and tested rollback must be reviewed. No fixed additional soak is required by this package; use the site's agreed staging acceptance.

Keep the approval private. Set all named gates true **only after evidence exists**, set `status` to `GO`, `reviewedAtUtc` to the current UTC time, and include evidence references. Bind approval to the exact manifest and image:

```powershell
$Manifest = (Get-FileHash '.\FILE-MANIFEST.json' -Algorithm SHA256).Hash.ToLowerInvariant()
$Image = (docker.exe image inspect "powertool-services-worker:$Tag" --format '{{.Id}}').Trim()
if ($LASTEXITCODE -ne 0) { throw 'Candidate image missing' }
$Manifest
$Image
notepad.exe "$Private\activation-approval.json"
```

These two displayed values are hashes only. The approval expires after 24 hours. It is an operator attestation, not proof created by flipping booleans. This delivery's production decision is **NO-GO until those actual-environment checks are complete**.

## 4. Activate only after your final review/authorization

Coordinate any Power Tool maintenance window and pending-operation review first. `Start` validates the private approval and starts/recreates only this project's worker, using the already built local image. It does not rebuild, pull, stop other services or create a DB.

```powershell
& '.\ops\worker-docker.ps1' -Action Start -PrivateDirectory $Private -ImageTag $Tag -Approval "$Private\activation-approval.json"
if ($LASTEXITCODE -ne 0) { throw 'Worker activation stopped' }
& '.\ops\worker-docker.ps1' -Action Verify -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Worker not healthy yet: wait for initial DB/HTTPS handshake and review locally' }
& '.\ops\worker-docker.ps1' -Action AssertUnchanged -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Unrelated container baseline changed; review without restarting anything' }
& '.\ops\workstation-inventory.ps1' -Output "$Private\workstation-after-$Stamp.json"
```

`Verify` outputs only image ID, health/restarts/OOM and resource settings. Allow initial startup (health start period 45 seconds). Observe actual Power Tool readiness at `https://dockflow.myvnc.com/power-tool/health/ready`, an approved functional check and successful authenticated worker/DB status. Compare workstation service/task/source and Ubuntu baselines privately. Container comparison detects changes; a change may be unrelated activity and is not automatically attributed to this deployment. Do not post private reports publicly.

For a secret-safe resource snapshot of only the worker:

```powershell
$Worker = (docker.exe ps -q --filter 'label=com.docker.compose.project=powertool-services' --filter 'label=com.docker.compose.service=worker').Trim()
if (!$Worker) { throw 'Worker missing' }
docker.exe stats --no-stream --format 'CPU={{.CPUPerc}} Memory={{.MemUsage}} PIDs={{.PIDs}}' $Worker
```

Automatic restart applies after process exits and Docker engine startup. Docker health status alone does not restart containers: the worker's own 180-second bridge-silence watchdog exits only its process. Successful lease renewals count as contact. A DB outage with a reachable bridge stays degraded and reconnects. A deliberately stopped worker stays stopped. Docker Desktop must already run under the workstation's approved startup policy; this package does not change it.

## 5. Update independently

First retain the current Docker worker's image, source directory and private settings. These commands apply once this dedicated Docker worker is healthy; they do not migrate an existing differently managed worker.

```powershell
Set-Location $Source
$Stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$Rollback = "$Private\rollback-$Stamp.json"
& '.\ops\worker-docker.ps1' -Action SaveRollback -PrivateDirectory $Private -ImageTag $Tag -RollbackFile $Rollback
if ($LASTEXITCODE -ne 0) { throw 'Rollback capture failed' }
Copy-Item "$Private\worker.env" "$Private\worker-before-$Stamp.env"
Copy-Item "$Private\docker.env" "$Private\docker-before-$Stamp.env"
```

Extract the reviewed new source into **another** release directory, set `$NextSource` and a new immutable `$NextTag`, and build/check there while the old worker continues. Never overwrite a running release or reuse an image tag.

```powershell
$NextSource = 'C:\PowerTool\releases\NEXT-REVIEWED-RELEASE\PowerTool-Services'
$NextTag = 'NEXT-REVIEWED-IMMUTABLE-TAG'
Set-Location $NextSource
& '.\ops\worker-docker.ps1' -Action Build -PrivateDirectory $Private -ImageTag $NextTag
if ($LASTEXITCODE -ne 0) { throw 'Candidate build failed' }
& '.\ops\worker-docker.ps1' -Action Config -PrivateDirectory $Private -ImageTag $NextTag
if ($LASTEXITCODE -ne 0) { throw 'Candidate configuration failed' }
& '.\ops\worker-docker.ps1' -Action Preflight -PrivateDirectory $Private -ImageTag $NextTag
if ($LASTEXITCODE -ne 0) { throw 'Candidate preflight failed' }
```

Have the bridge operator pause **Power Tool write admission only** and drain/reconcile active/result-pending operations. Do not stop DockFlow or delete/requeue operations. Complete new reviewed activation evidence pinned to the new manifest/image; preserve separate old and new approval records. Once authorized, use `Start -ImageTag $NextTag -Approval <new-private-approval>` and `Verify` from the new source. Compose replaces the one worker under the same project/identity. Persist `PT_WORKER_IMAGE_TAG` in private `docker.env` to that tag after success. Resume Power Tool admission after functional/receipt checks. No automatic DB migration is performed.

## 6. Roll back only this worker

Pause Power Tool admission, preserve diagnostics privately and reconcile any in-flight/uncertain operations first. Stop only the new dedicated worker:

```powershell
Set-Location $NextSource
& '.\ops\worker-docker.ps1' -Action Stop -PrivateDirectory $Private -ImageTag $NextTag
if ($LASTEXITCODE -ne 0) { throw 'Worker stop failed' }
Set-Location $Source
```

If private settings changed, privately restore the exact retained `worker.env`, CA/trust settings and paths used by the old image; retain the failed configuration for investigation. Have the operator create `rollback-approval.json` with fresh evidence, the old manifest hash and saved image ID, all gates reviewed again and the current UTC time. Use the saved old source directory:

```powershell
& '.\ops\worker-docker.ps1' -Action Rollback -PrivateDirectory $Private -RollbackFile $Rollback -Approval "$Private\rollback-approval.json"
if ($LASTEXITCODE -ne 0) { throw 'Exact worker rollback blocked; retain evidence' }
$Saved = Get-Content -LiteralPath $Rollback -Raw | ConvertFrom-Json
& '.\ops\worker-docker.ps1' -Action Verify -PrivateDirectory $Private -ImageTag $Saved.imageTag
if ($LASTEXITCODE -ne 0) { throw 'Rolled-back worker verification failed' }
& '.\ops\worker-docker.ps1' -Action AssertUnchanged -PrivateDirectory $Private -Report $Baseline
```

Persist the rollback image tag in private `docker.env`. Verify authenticated bridge readiness, receipts and an authorized function check before resuming Power Tool admission. This is an **application-worker rollback**, not a database/queue restore. Do not restore an older DB over new committed data. Never use broad `docker compose down`, `down -v`, prune, queue deletion, daemon restart, or another project's commands as a recovery shortcut.

## References

- Docker Compose secrets: https://docs.docker.com/compose/how-tos/use-secrets/
- Container restart policy: https://docs.docker.com/engine/containers/start-containers-automatically/
- Compose service resource settings: https://docs.docker.com/reference/compose-file/services/
- node-postgres verified TLS: https://node-postgres.com/features/ssl
