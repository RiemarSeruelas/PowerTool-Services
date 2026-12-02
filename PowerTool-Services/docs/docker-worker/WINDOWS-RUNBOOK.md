# Worker Docker .3 — compatibility fix and Windows commands

Run only on the **company AI workstation** in Windows PowerShell 5.1+. Use the existing local Docker Desktop Linux engine. Do not upgrade Windows Node/PATH, restart/switch Docker, run the root multi-service Compose file, change Ubuntu or stop any other project's containers. All worker commands below use only `powertool-services` / `worker`.

## 1. Preserve current source/settings, then obtain the reviewed .3 source

The operator publishes the reviewed source themselves. Only after that, use `git pull --ff-only` below. Alternatively extract the complete ZIP into a new release directory, set `$Source` to it and skip Git commands. Do not overlay or reset unrelated work. The delivered source has placeholders; the separate private operator guide supplies the current workstation path and approved private endpoint.

```powershell
$ErrorActionPreference = 'Stop'
$Source = 'C:\YOUR-REVIEWED-CHECKOUT\PowerTool-Services'
$Private = 'C:\PowerTool\private'
$Tag = '5.0.0-worker-docker.3'
$Stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
Set-Location $Source
if (!(Test-Path -LiteralPath $Private -PathType Container)) { throw 'Create a dedicated ACL-protected private folder first; do not alter existing service ACLs' }
$SourceBackup = "$Private\source-before-docker3-$Stamp.zip"
$EnvBackup = "$Private\worker-before-docker3-$Stamp.env"
$ComposeBackup = "$Private\docker-before-docker3-$Stamp.env"
if (Test-Path "$Private\worker.env") { Copy-Item "$Private\worker.env" $EnvBackup }
if (Test-Path "$Private\docker.env") { Copy-Item "$Private\docker.env" $ComposeBackup }
if (git status --porcelain) { throw 'Save/review your Git changes first; do not reset or overwrite them' }
$TrackedSecrets = @(git ls-files | Where-Object { $_ -match '(^|/)(\.env|worker\.env|docker\.env)$|\.(pem|key|pfx|dump)$' })
if ($TrackedSecrets.Count) { throw 'Tracked private material requires review; do not archive or publish it' }
git archive --format=zip --output=$SourceBackup HEAD
if ($LASTEXITCODE -ne 0) { throw 'Source backup failed' }
git pull --ff-only
if ($LASTEXITCODE -ne 0) { throw 'Pull stopped; do not force' }
if ((Get-Content '.\DOCKER-WORKER-RELEASE.json' -Raw | ConvertFrom-Json).release -ne $Tag) { throw 'Reviewed .2 source is not installed yet' }
```

If a dedicated Docker worker is **already healthy**, capture its verified rollback first using its old source/helper and `SaveRollback`; preserve that entire source and private settings before updating. Coordinate Power Tool admission/drain/reconciliation before replacing it. If `.1` only built but Config failed, it is not a healthy rollback target: rollback for the first activation is **Stop the new worker**, leaving existing services untouched.

## 2. Private DB configuration: no PostgreSQL PEM in approved non-TLS mode

Keep the existing matching `PT_WORKER_KEY`, DB user/password and Agile secret private. Do not copy DockFlow keys or overwrite another application's environment. Edit only the dedicated worker's private file. If it does not yet exist, copy the placeholder template first:

```powershell
if (!(Test-Path "$Private\worker.env")) { Copy-Item '.\docs\docker-worker\worker.env.example' "$Private\worker.env" }
if (!(Test-Path "$Private\docker.env")) { Copy-Item '.\docs\docker-worker\docker.env.example' "$Private\docker.env" }
New-Item -ItemType Directory -Force -Path "$Private\ca" | Out-Null
notepad.exe "$Private\worker.env"
notepad.exe "$Private\docker.env"
```

After company security approval, privately set the approved RFC1918 IPv4 in **both** `PT_DB_HOST` and `PT_DB_APPROVED_PRIVATE_ENDPOINT=HOST:5432`, `PT_DB_SSL=disable`, `PT_DB_PRIVATE_NETWORK_APPROVED=true`, port 5432 and database `confirmation_powertool_machine`. Omit/remove `PT_DB_CA_FILE`; even a stale value is ignored in this mode. Do not put `PGSSL=false` or `POSTGRES_SSL=false` in this worker file: it uses the explicit `PT_DB_SSL=disable` setting.

The opt-in is deliberate site approval, not a company policy bypass. If policy prohibits plaintext PostgreSQL, leave approval false and use the TLS template with approved trust/certificate identity instead. No automatic downgrade occurs on a TLS error.

Keep the existing HTTPS bridge/app routes. A configured `NODE_EXTRA_CA_CERTS` remains required and validated independently. If no HTTPS inspection CA is required, omit that setting too; the `$Private\ca` directory can be **empty**. Do not create `postgres-ca.pem` or fake certificates for non-TLS mode.

In private `docker.env`, retain the dedicated file/directory paths and change only `PT_WORKER_IMAGE_TAG=5.0.0-worker-docker.3`. The protected trust path must exist (empty is allowed). Keep Windows ACLs limited to the approved operator, SYSTEM and Administrators; the helper checks them. Do not weaken existing directory ACLs, print env contents, dump full Docker config/inspect, share private reports, or upload private backups.

## 3. Baseline, Docker Build, Config and read-only Preflight

This release recognizes `power_tool."power_tool-logs"`; it does not create/rename a business logs table. PostgreSQL 16.6 is supported by the PG16+ version guard. Missing `power_tool_pipeline` objects keep Preflight blocked. Follow `DBA-MIGRATION.md` for independent review, backup/isolated restore, approved SQL and scoped role grants; never run a migration as an automatic response to Preflight failure. No SQL migration runs during Build/Config/Preflight/Start.


```powershell
$Baseline = "$Private\other-containers-docker3-$Stamp.json"
& '.\ops\worker-docker.ps1' -Action Snapshot -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Baseline failed' }
& '.\ops\worker-docker.ps1' -Action Build -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Build failed; keep .1 and use a new immutable tag for any further rebuild' }
& '.\ops\worker-docker.ps1' -Action Config -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Private configuration failed' }
& '.\ops\worker-docker.ps1' -Action Preflight -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Preflight blocked activation; review its sanitized code' }
& '.\ops\worker-docker.ps1' -Action AssertUnchanged -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Other-container baseline changed; review without restarting anything' }
```

Build refuses to overwrite any existing selected image tag. It does not rebuild existing containers. Config checks source/private settings only: zero database calls or job claims. Preflight contacts the real approved HTTPS/database endpoints only when **you** run it. It uses read-only metadata/count queries with bounded statement/lock timeouts, no schema/data writes, heartbeat or claims. Its report distinguishes `bridgeHttpsVerification=true` from `databaseSsl=disable` / `databaseTlsVerification=false`. A worker-silent 503 readiness response may occur before activation; it does not approve Start.

Before Start, confirm all of these privately: exact approved endpoint and company non-TLS policy; correct credentials; schema/columns/defaults/constraints/indexes and minimum grants; approved company DB backup and isolated restore; Ubuntu queue backup/status and pending/leased/result-pending/uncertain operations reconciled against existing receipts; no duplicate dedicated worker/container/service/task; actual image resource limits/non-root secret access; authenticated bridge path/key and staged functionality/replay; operator authorization. Missing schema/grants are reported, never auto-migrated. Do not delete queue files, retry unknown writes with new IDs or restore an older database over current commits.

## 4. Approved Start and Verify — not part of this delivery

Copy the **new** approval example to a new private file; do not reuse a `.1` approval. Review each field and evidence reference. `approvedDatabaseAddressAndSecurityModeMatched` and `databaseTransportPolicyApproved` must be true only after site approval. Pin exact manifest/image IDs, set GO and a fresh UTC review time (valid 24 hours). This is operator attestation, not certification made by flipping flags.

```powershell
$Approval = "$Private\activation-docker3-$Stamp.json"
Copy-Item '.\docs\docker-worker\approval.example.json' $Approval
(Get-FileHash '.\FILE-MANIFEST.json' -Algorithm SHA256).Hash.ToLowerInvariant()
docker.exe image inspect "powertool-services-worker:$Tag" --format '{{.Id}}'
if ($LASTEXITCODE -ne 0) { throw 'Candidate image unavailable' }
notepad.exe $Approval
# Continue ONLY after every required review and explicit activation approval.
& '.\ops\worker-docker.ps1' -Action Start -PrivateDirectory $Private -ImageTag $Tag -Approval $Approval
if ($LASTEXITCODE -ne 0) { throw 'Start blocked' }
& '.\ops\worker-docker.ps1' -Action Verify -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Worker not healthy yet or runtime limits failed; review locally' }
& '.\ops\worker-docker.ps1' -Action AssertUnchanged -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Review unrelated-container changes without restarting them' }
```

Allow initial startup (health start period 45 seconds). Check approved Power Tool readiness/functions and receipts; keep current DockFlow and company Power Tool containers running. The helper rejects remote Docker endpoints, private settings inside source and unsafe inherited overrides. It never switches contexts or restarts Docker. Use the existing Node runtime in the image, not Windows Node.

Sanitized errors: `DB_PRIVATE_NETWORK_POLICY_APPROVAL_REQUIRED` means no explicit site approval; `DB_PRIVATE_ENDPOINT_NOT_APPROVED` means the exact address/port approval differs; `DB_PLAINTEXT_REQUIRES_PRIVATE_IPV4` rejects non-private/DNS targets; `DB_SSL_MODE_MUST_BE_EXPLICIT` rejects missing/unknown modes; `DB_CA_FILE_UNAVAILABLE` matters only for TLS mode; `HTTPS_CA_FILE_UNAVAILABLE` remains blocking for HTTPS inspection. A schema/grant failure is `SCHEMA_OR_MINIMUM_GRANTS_REVIEW_REQUIRED`. Never fix those by changing credentials/grants/schema automatically.

## 5. Stop / rollback

If there was **no previously healthy dedicated worker**, rollback first activation with this command only, preserving images, settings and receipts. It does not stop the older company Power Tool project or DockFlow:

```powershell
& '.\ops\worker-docker.ps1' -Action Stop -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Scoped worker stop failed; retain evidence' }
```

Do not start `.1` with the same missing-CA configuration: that would recreate the known failure. Resolve policy/configuration first. No database or queue restore is needed for this compatibility rollback.

For a later update from an **already healthy** `.2` worker, capture rollback before changing source/settings:

```powershell
$Rollback = "$Private\rollback-healthy-docker3-$Stamp.json"
& '.\ops\worker-docker.ps1' -Action SaveRollback -PrivateDirectory $Private -ImageTag $Tag -RollbackFile $Rollback
if ($LASTEXITCODE -ne 0) { throw 'Healthy rollback capture failed' }
```

Retain the exact source directory, environment, CA/trust contents, private paths and saved image tag. After an authorized failed update: pause Power Tool admission, drain/reconcile operations, Stop only the new worker, return to the saved source directory, restore the exact private settings if changed and create a fresh private rollback approval pinned to the saved image/manifest. Then:

```powershell
# Run from the retained OLD reviewed source, using its exact private config.
& '.\ops\worker-docker.ps1' -Action Rollback -PrivateDirectory $Private -RollbackFile $Rollback -Approval "$Private\rollback-approval.json"
if ($LASTEXITCODE -ne 0) { throw 'Exact rollback blocked; retain all evidence' }
$Saved = Get-Content -LiteralPath $Rollback -Raw | ConvertFrom-Json
& '.\ops\worker-docker.ps1' -Action Verify -PrivateDirectory $Private -ImageTag $Saved.imageTag
```

Persist the selected healthy tag in private `docker.env`, verify authenticated readiness/receipts and an authorized function check before resuming admission. Do not prune images, run broad `compose down`, remove volumes, restart unrelated containers, restore old DB data or automatically retry pending writes.
