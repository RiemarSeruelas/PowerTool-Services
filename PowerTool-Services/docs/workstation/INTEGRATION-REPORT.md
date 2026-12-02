# PowerTool5Worker integration — review result

**2 December 2026 · Local kit ready for review · NO-GO for actual-site activation.**

The supplied Candidate 3 already contains the dedicated worker. The operator observations identify a missing PT5 worker and an incompatible installed Node24.13.1, while actual company DB address/version/grants and deployment identity remain unknown. A healthy UI/liveness endpoint does not establish DB connectivity; a404 operation lookup is not proof of no commit.

## What to use

- `PowerTool5Worker-Integration-1-Source.zip`: complete Candidate3 source plus narrowly scoped workstation setup, discovery, configuration/HTTPS/DB checks, task preparation, support lookup and instructions. Do not use it to redeploy the already-running Ubuntu API/UI/bridge.
- `PowerTool5Worker-START-HERE.md`: action-first Power Tool README, also at the ZIP root.
- `DockFlow-Services-README.md`: documentation-only replacement for the supplied Services repository README. No Services application/config/worker patch is supplied or authorized.
- This report and `Release-SHA256SUMS.txt`: review status and exact delivery hashes.

## Component decision

| Component | Decision | Action |
|---|---|---|
| Live DockFlow4.4.5 / existing company worker / pools / Portal | KEEP | No restart, rebuild, Compose change, key change or source replacement |
| Supplied DockFlow Services | KEEP | Runtime/config unchanged; README explains its legacy/reference role |
| Existing Ubuntu PT5 Candidate3 API and independent bridge | KEEP | No application update from this kit |
| Dedicated PowerTool5Worker | ADD after approval | Own task, source, scoped key, private env/logs and pinned Node path |
| Reported Node24.13.1 | REPAIR separately | Company-approved private Node>=24.22.0/<25; never replace shared Node/PATH |
| Company DB / schemas / restore / service grants | UNKNOWN | Explicit read-only discovery and DB-owner reviewed clone/backup/DDL |
| Agile sender / forwarding | UNKNOWN | Separate investigation; no speculative sender/worker patch |

## Current local evidence

**8 focused checks passed;0 current failures.** Seven unchanged passing configuration/redaction/source/gate tests were retained; the corrected native integration case passed separately. The initial fixture failure is retained in the logs with its explanation; it was an invalid renewal sequence, not a policy fix.

The new Node entrypoint launched the **unchanged supplied worker** over temporary trusted HTTPS against **native PostgreSQL16.15**. It proved private-env CA trust without an inherited NODE_EXTRA_CA_CERTS variable, bad scoped key rejection, untrusted-certificate refusal, heartbeat/DB readiness, read-only schema/grants/count checks, sign-in/category/register/approval/QR/renewal/usage, lost result acknowledgement without another record, process restart with exactly one receipt/operation audit, brief bounded network failure and DB-down rejection/recovery while liveness stayed available. All worker paths stayed under `/power-tool/`; no legacy DockFlow queue path was used.

Source verification confirms **37 Candidate3 runtime/application files unchanged**, including UI/API/queue/worker/business code, lockfile and build/deployment definitions. Supplied Services runtime/config is unchanged. The kit changes the Power Tool README and two workstation PowerShell wrappers, and adds focused helpers/tests/docs. It does not restore removed main-UI pending-save banners. Source hashes, exact changes and raw focused logs are in `provenance/` and `evidence/workstation/`. Prior application/30-minute/browser evidence is retained as historical; it was not repeated and is not a new actual-site pass.

## Actual-site gates still required

1. **AI workstation / Windows PowerShell5.1:** run redacted inventory; identify actual DockFlow installation/worker and Agile sender. Privately match actual service/container/task paths and source/image provenance. A mismatch means stop. Windows task/ACL/child lifecycle and these scripts were not executable in this Linux environment.
2. **Company IT:** install/approve separate compatible Node and least-privilege PT identity, trusted enterprise HTTPS and DB CA, private worker key/config/log ACLs. Test real Windows outbound HTTPS authentication with the existing scoped PT key. No app/monitor/queue/DockFlow keys go to the workstation.
3. **DB owner:** verify PG>=16, approved host, schemas/columns/defaults/grants/sequences, actual matching-major pg_dump/pg_restore and representative clone data. Review/rehearse additive receipt/audit SQL separately before authorizing production changes. Nothing auto-migrates or seeds.
4. **Isolated company staging:** functional/replay tests with authorized data and actual Windows worker; observe CPU/RSS/pool2/concurrency1 and shared-workstation headroom. Confirm existing Ubuntu512MiB/0.5CPU service limits from actual deployment, not repository assumptions.
5. **Ubuntu + workstation operator:** fresh before/after DockFlow identities/config/queue/latency no-op evidence; reconcile uncertain operation IDs against protected queue/receipt ledger; verify scoped PT status/read/write timestamps and approved routing.
6. **Operator sign-off:** reviewed manifest-pinned registration approval; preview, explicit registration, then separate start. No automatic production action is included.

Rollback is limited to pausing new PT writes, draining/reconciling and stopping/disabling **PowerTool5Worker**. Preserve volumes, keys, receipts and current DB; never restore an old DB over new writes, change DockFlow's worker URL, start the intentionally stopped old PT container or run the combined Compose stack.

Agile heartbeat remains independent. No sender repair was emitted because actual absence/breakage is unverified. The separate investigation specifies how to find the sender and when a5-minute, bounded-retry, policy-approved optional repair could be considered.

**No production connection, registration, start, SQL migration, Git push, rebuild or deployment was performed.**
