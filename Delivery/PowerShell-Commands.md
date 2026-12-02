# Power Tool Docker .3 — company AI workstation commands

No commands were run on your workstation/production by the author. This release only prepares source and reviewed candidate SQL. The complete source is under `PowerTool-Services` in this ZIP; only that directory belongs in the Git repository. `Delivery` contains this private handoff and is not part of the repository.

Use Windows PowerShell 5.1+ and the workstation's existing local Linux Docker engine. Do not upgrade Windows Node, restart/switch Docker, use another project's Compose file or stop existing DockFlow/company Power Tool containers. Do not print private env values or full Docker inspect/config output.

After publishing the reviewed source yourself, pull on the company workstation. Or extract into a separate release directory and set `$Source` to it, skipping Git commands. The companion patch is based on commit `84818c704b6c77d1f73adff315f16554604dd857`; use `git apply --check` in a clean review clone before applying, not a forced overwrite of newer work.

```powershell
$ErrorActionPreference = 'Stop'
$Source = 'C:\Users\enrique.guanlao\Projects\Reimar\PowerTool-Services'
$Private = 'C:\PowerTool\private'
$Tag = '5.0.0-worker-docker.3'
$Stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
Set-Location $Source
if (git status --porcelain) { throw 'Save/review your changes first; do not reset' }
git pull --ff-only
if ($LASTEXITCODE -ne 0) { throw 'Pull stopped; do not force' }
if ((Get-Content '.\DOCKER-WORKER-RELEASE.json' -Raw | ConvertFrom-Json).release -ne $Tag) { throw 'Reviewed .3 source is not installed yet' }
```

Keep `.2`, all prior source/settings and images. Back up the dedicated private `worker.env` and `docker.env` without modifying the other apps. Keep the approved private DB connection policy from `.2`; no CA is needed in explicitly approved non-TLS mode. Use only the independently approved dedicated worker DB role/password, matching the migration grants. Preserve the existing scoped Ubuntu `PT_WORKER_KEY`. Do not change existing shared service credentials to fit the migration.

In **private** `docker.env`, select `PT_WORKER_IMAGE_TAG=5.0.0-worker-docker.3`. Keep the protected worker file and trust directory paths; the trust directory may be empty in approved non-TLS mode. If an HTTPS inspection CA is configured, it must remain valid. Never disable Ubuntu HTTPS verification.

```powershell
notepad.exe "$Private\docker.env"
$Baseline = "$Private\docker3-other-containers-$Stamp.json"
& '.\ops\worker-docker.ps1' -Action Snapshot -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Baseline failed' }
& '.\ops\worker-docker.ps1' -Action Build -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Build failed; retain old images and do not overwrite a tag' }
& '.\ops\worker-docker.ps1' -Action Config -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Configuration failed' }
& '.\ops\worker-docker.ps1' -Action Preflight -PrivateDirectory $Private -ImageTag $Tag
if ($LASTEXITCODE -ne 0) { throw 'Schema/grants/preflight blocked activation; send only sanitized findings for DBA review' }
& '.\ops\worker-docker.ps1' -Action AssertUnchanged -PrivateDirectory $Private -Report $Baseline
if ($LASTEXITCODE -ne 0) { throw 'Review unrelated-container differences without restarting them' }
```

Config performs no DB write or claim. Preflight checks the real endpoints read-only only when YOU run it. Before the missing pipeline tables/grants are approved and added by the DBA, it is expected to stay blocked; no retry/restart or automatic SQL will fix that. It must recognize `power_tool."power_tool-logs"`, the existing event-pair UNIQUE and sequence permission. If a table/constraint/grant is missing, do not rename/create a second logs table.

The SQL to review is `sql/002-reviewed-pipeline-and-worker-grants.sql`. Read `docs/docker-worker/DBA-MIGRATION.md`: independent DBA review, approved backup and verified isolated restore must come first. That guide contains explicit DBA-only application instructions. Do not run SQL against the company DB from these Docker commands. No production migration is authorized by this delivery.

After a separately authorized DBA migration, repeat only Config/Preflight affected by the approved change and verify the unchanged-other-service baseline. Obtain activation sign-off only after company policy, credentials/schema/grants, backup/restore, receipt/pending-operation reconciliation, no duplicate worker and actual runtime checks. The existing Start helper remains gated on exact image/manifest and fresh private approval; no Start is performed here.

If you later authorize a worker rollout and it fails, stop only this new dedicated worker. Preserve receipts/queue/data, old images and approved source/settings. Follow the source runbook for a verified worker-only rollback; never drop the additive tables or restore old data over new commits. If the previous worker never became healthy, rollback is simply Stop:

```powershell
& '.\ops\worker-docker.ps1' -Action Stop -PrivateDirectory $Private -ImageTag $Tag
```

Review outcome: 23 final tests passed on synthetic native PostgreSQL 16.15; actual company 16.6 and Windows/Docker checks remain site gates. Author/automated technical review is complete; independent company DBA approval is pending. Nothing was deployed.
