# Power Tool 5.0 — company workstation connection kit

Use this kit to connect the **already-running Power Tool 5.0 Ubuntu API/bridge** to the existing company Power Tool PostgreSQL database. It adds a separate company-side **PowerTool5Worker** task. It is not an Ubuntu UI update, a replacement for DockFlow Services, or a production-ready approval.

**First action: inventory the AI workstation. Do not start a worker, register a task, run SQL changes or replace an existing service yet.** Actual company source, database address/grants, TLS, backups and sender are still unverified. No production machine was accessed or changed while preparing this kit.

## What each thing is for

| Item | What it does | What you do with it |
|---|---|---|
| This `power-tool/` folder | Candidate 3 source plus workstation-only checks, launcher and instructions | Extract into a new independent release directory on the company AI workstation; follow the steps below |
| `worker/main.mjs` | Existing PT5 worker: polls outward over HTTPS and executes bounded company DB operations | Run through `ops/worker-run.ps1`; do not edit its protocol |
| `ops/workstation-inventory.ps1` | Finds relevant Docker containers, Windows services/tasks, Node processes and potential Agile senders without exporting secrets | Run first in **Windows PowerShell 5.1**; keep the report private |
| `ops/workstation-check.mjs` | Explicit read-only configuration, trusted HTTPS and PostgreSQL schema/grant checks | Run after the approved Node and pinned dependencies are installed |
| `ops/register-worker-task.ps1` | Preview-first registration of **PowerTool5Worker only** | Preview first; `-Apply` requires a separately reviewed approval file; registration does not start it |
| `worker/.env.example` | Names of company-worker settings, not real credentials | Copy outside the release and fill privately; copy only the existing PT worker key, never DockFlow/app/monitor/queue keys |
| `sql/001-power-tool-pipeline.sql` | Existing additive receipt/audit schema | DB owner reviews and applies separately only after approval and backup/restore |
| Supplied DockFlow Services ZIP | Older combined Express/legacy-worker source reference | Leave the installed service, worker, pools, queue and Compose stack unchanged; do not point it at PT5 |
| Agile Wi-Fi sender | Separate IP-reporting task/agent, not the PT5 data path | Investigate independently; no sender repair is supplied without proof it is absent or broken |

The PT5 path is **company workstation → authenticated outward HTTPS → PT5 queue**, and **company workstation → approved existing PostgreSQL**. Ubuntu must not connect to a newly exposed corporate DB port. PT5 does not depend on the Agile IP heartbeat.

## Do this in order

1. **AI workstation / Windows PowerShell 5.1:** run the inventory below. Privately match the real service/task/container paths to the supplied source. A mismatch means stop and report it, not overwrite it.
2. **Company IT / AI workstation:** provide a separate approved Node **>=24.22.0 and <25**. The reported Node **24.13.1 is too old for Candidate 3**. Do not replace shared Node or change DockFlow's PATH/service runtime. Pin the chosen `node.exe` with `-NodePath`.
3. **AI workstation:** install this release's locked dependencies; prepare ACL-protected worker settings outside the release. Confirm the approved company DB address rather than guessing from `127.0.0.1:5432` or `com.docker.backend.exe`.
4. **AI workstation:** run the read-only HTTPS/DB checks. A live UI and `/health/live` do not mean company data is available. A read-only pass does not approve activation or authenticate the worker key.
5. **DB owner / isolated clone:** verify PostgreSQL >=16, schemas/grants, real backup/restore, representative flows and receipt/replay safety. Review additive SQL separately.
6. **Operator:** complete the actual-site gates, preview task registration, and only after approval register/start **PowerTool5Worker**. Observe resources and confirm the existing DockFlow identities/queue remain unchanged.

### First command: inventory only — AI workstation, Windows PowerShell 5.1

After extracting the ZIP, set the actual extracted folder. Use an existing company-approved private reports directory with restricted ACLs:

```powershell
$PtRelease = 'C:\PowerTool\releases\integration-1\power-tool'
$PtPrivate = 'C:\PowerTool\private'
powershell.exe -NoProfile -File "$PtRelease\ops\workstation-inventory.ps1" `
  -Output "$PtPrivate\inventory-before.json"
```

Optional: add `-DockFlowSource 'C:\ACTUAL_EXISTING_DOCKFLOW_FOLDER'` and `-SenderSearchRoot 'C:\APPROVED_SMALL_SEARCH_FOLDER'` after privately locating them. The bounded sender search reports candidates, never proof of absence. No task/service/container is changed. Do not paste raw environment files, credentials or unfiltered logs into chat.

### Next commands: install/configure/check only — AI workstation, Windows PowerShell 5.1

See [the operator checklist](docs/workstation/OPERATOR-CHECKLIST.md) for private-directory ACLs and the full ordered procedure. Use the actual approved private Node path, not the old shared PATH:

```powershell
$PtNode = 'C:\PowerTool\runtime\node.exe'
Set-Location -LiteralPath $PtRelease
& $PtNode (Join-Path (Split-Path -Parent $PtNode) 'node_modules\npm\bin\npm-cli.js') ci --omit=dev --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed; stop.' }
# Copy worker/.env.example to the protected private folder and edit it locally.
& $PtNode .\ops\workstation-check.mjs --env "$PtPrivate\worker.env" `
  --network --database --output "$PtPrivate\readonly-check.json"
```

Do not put credentials in these commands or Git. For an explicitly approved **loopback-only** DB without TLS, the checker/launcher additionally needs `--allow-local-db-no-tls` / `-AllowLocalDatabaseWithoutTls`; remote plaintext DB connections are rejected. HTTPS verification is never bypassed.

## Where to go next

- [Operator install, health, launch, stop and rollback checklist](docs/workstation/OPERATOR-CHECKLIST.md) — exact machine/shell for each block.
- [Database acceptance and backup/isolated restore](docs/workstation/DATABASE-ACCEPTANCE.md).
- [Separate Agile Wi-Fi investigation](docs/workstation/AGILE-INVESTIGATION.md).
- [GO/NO-GO and component matrix](docs/workstation/INTEGRATION-REPORT.md).
- [One-page implementation plan](docs/workstation/PLAN.md).
- `evidence/workstation/` and `provenance/WORKSTATION-CHANGES.json` — current focused results and exact scope.

This ZIP retains complete Candidate 3 source and its lockfile for traceability; `src/`, `api/`, `bridge/`, `compose.yml`, `Dockerfile`, SQL and worker business/transport files are not Ubuntu redeployment instructions. Historical app evidence remains in `evidence/` and prior docs; it is not new actual-site evidence. The removed main-UI pending-save banners have not been restored. Authorized support reconciles uncertain operations through the queue and company receipt ledger; **404/JOB_NOT_FOUND does not prove no commit**.

Production activation remains **NO-GO** until the checklist's actual-site gates pass and the operator signs off. There is no new extended soak, global Node upgrade, DockFlow rebuild, combined-stack action, sender deployment or production activation in this work.
