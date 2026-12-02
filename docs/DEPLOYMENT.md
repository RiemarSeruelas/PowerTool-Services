# Future manual Power Tool-only deployment

**Nothing in this release has been deployed. Production is NO-GO until baseline and staging gates pass.** The user personally reviews and authorizes the maintenance window. Do not start the currently stopped legacy PT container or touch DockFlow4.4.5 as a staging shortcut.

## Prerequisites and separation

Complete `BASELINE-GATE.md`, all local/Docker/company-workstation staging, a verified private company DB backup/isolated restore, and the rollback rehearsal. Pin candidate API/bridge image IDs and manifest hash. Keep current DockFlow and old PT images, config, backups and container state. Review free space on the **actual Docker/containerd filesystem**, not just `/`.

Place the independent source under `/opt/power-tool/releases/5.0.0-candidate.1` (or an operator-approved equivalent), with a separate private env, e.g. `/opt/power-tool/private/5.0.env`. No host/source path in this document is proof of a current production route. Generate keys only on an approved admin machine:

```bash
node ops/generate-private-env.mjs /PRIVATE/power-tool-5.env
```

Set the approved public `/power-tool/` HTTPS URL. Distribute only `PT_WORKER_KEY` to the dedicated workstation worker. Keep app, session, monitor and queue-encryption keys on Ubuntu; never copy Ubuntu app/monitor keys to the browser or existing DockFlow worker. Retain the queue key securely.

Apply the reviewed additive PT schema SQL **manually on the company clone first**, then production only after approval and backup. No release script runs it automatically. The worker service needs only its own existing business schema and new receipt/audit grants. Leave DockFlow tables/services unchanged.

## Dedicated Windows worker

Install Node24.22.x and the complete PT source in an independent workstation release folder. Run `npm ci --omit=dev --ignore-scripts` there. Put `worker/.env.example` values in an ACL-protected private file, set the existing approved DB host/port and `confirmation_powertool_machine`, and configure trusted TLS. Prefer a distinct least-privilege service identity.

Preview, then register ONLY the dedicated task:

```powershell
powershell -NoProfile -File .\ops\register-worker-task.ps1 -Release C:\PowerTool\releases\5.0 -PrivateEnv C:\PowerTool\private\worker.env
# Only after approval:
powershell -NoProfile -File .\ops\register-worker-task.ps1 -Release C:\PowerTool\releases\5.0 -PrivateEnv C:\PowerTool\private\worker.env -Apply
```

The task name is **PowerTool5Worker**, below-normal priority, one instance, restart-on-failure. Registration does not start it. The existing DockFlow task/service is unchanged. Capture `Get-ScheduledTaskInfo -TaskName PowerTool5Worker` privately. Actual Windows service installation was not run here.

## Guarded Ubuntu action — plan first

Build/export candidate images on the isolated builder; load only those images on the production host after authorization. Do not build DockFlow or the combined platform. Fill a private copy of `ops/release-gates.example.json` with real evidence references, approved API/bridge image IDs in `candidateImages`, final `FILE-MANIFEST.json` SHA256, and the signed-off maintenance window. Do not change false values merely to bypass a gate.

```bash
python3 ops/deploy.py --env-file /PRIVATE/power-tool-5.env
# User-authorized future action ONLY:
python3 ops/deploy.py --env-file /PRIVATE/power-tool-5.env \
  --certificate /PRIVATE/reviewed-pt5-gates.json \
  --approve-power-tool-only --apply --output /PRIVATE/pt5-cutover.json
```

The only `up` command is project `power-tool5`, services `power-tool-bridge power-tool-api`, `--no-build --no-deps`. The script checks the manifest and installed image IDs, protects every other container (including stopped PT), and compares IDs/images/PIDs/start/restart state/mounts/networks. It never uses the old combined Compose stack, changes Docker storage, runs a DB restore, or reloads Portal/reverse proxy. It does not claim routing has changed or that readiness has passed merely because Compose succeeded.

## Public routing and acceptance

The candidate binds **host loopback5057**. Preserve `/power-tool/` and the outward worker endpoint `/power-tool/api/bridge/`. If existing public routing already points at this port/path, record that verified fact. If a gateway config change is necessary, prepare an exact PT-upstream-only diff, validate it, obtain separate approval, preserve the old file and choose a reload that does not recreate DockFlow/Portal. No generic proxy restart is authorized or included here.

Once the PT endpoint is approved/reachable, the user starts only the new task:

```powershell
Start-ScheduledTask -TaskName PowerTool5Worker
```

Check `/power-tool/health/live`, `/power-tool/health/ready`, protected bridge status, actual worker/DB connection, browser roles, request/checklist/approval/QR and audit receipt round-trips. Compare protected DockFlow IDs and queue/latency to its saved baseline. Observe normal traffic ≥30min. Verify the old PT container remains intentionally stopped. On ambiguity, pause PT writes and follow `ROLLBACK.md`; never restore an old database automatically.

Windows priority7 maps to background/below-normal scheduling; see the [Microsoft Task Scheduler priority reference](https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-priority-settingstype-element). A lower CPU priority does not replace measurement of workstation DB, memory and I/O contention.

For a later PT5-to-PT5 upgrade, pause admission and drain/reconcile the current PT queue before changing versions. Keep the prior PT image pair and queue volume/key; never treat durability as permission to change an unreviewed queue schema.
