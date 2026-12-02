# Power Tool 5.0 verification and handoff

Production decision: **NO-GO** until the listed baseline and staging gates close. Nothing was connected to or deployed in production. No live DockFlow4.4.5 source, configuration, container, worker, storage or data was modified, restarted or rebuilt.

## Measured local results

| Check | Result |
|---|---|
| Automated contracts |32 passed;0 failed/skipped/cancelled |
| Before/after semantic parity |10 workflow outcomes match the included historical reference |
| Native engine | PostgreSQL16.15; local Linux, two-CPU affinity for the soak |
| Normal load |10 separate reviewer accounts and cookie sessions; 1801.5s; 11,618 requests; 964 committed new requests |
| Unexpected business errors / inconsistent records |0 /0 |
| Normal HTTP p50 / p95 |242.9 /593.1ms; budget 771.1ms set before the workload |
| Normal peak sampled RSS | API 200.6MiB; bridge 210.2MiB; worker 200.4MiB |
| Normal peak interval CPU | API 11.1%; bridge 59.6%; worker 8.6%;100% is one logical CPU |
| Overload |1000 excess submissions, all429 with Retry-After; queue max8; recovery 421ms |
| Stress p50 / p95 |37.4 /90.3ms for controlled429 responses |
| Maximum photo case |18,000,043 request bytes; one record, exact replay; RSS peaks API 372.0MiB / bridge 410.7MiB / worker 419.1MiB |
| Payload comparison | Historical whole read 10,499,049bytes;25-row projected page 15,953bytes; different scopes, not a live speed claim |
| Browsers |375px and1366px, light/dark; navigation, role login, pagination/search, detail/photo, QR JPG export and retry recovery |
| Restore | Cold physical copy of cleanly stopped synthetic native PG16.15; all table fingerprints and replayed receipt match |

Raw logs retain expected startup-readiness 503 responses before the dedicated worker is ready, plus deliberate error responses in the separate fault runs. The normal business-error count excludes those probes and injected faults.

The normal memory observation lasts30minutes and includes warmup; detailed first/last five-minute windows are in `evidence/verification-summary.json`. It does not prove that longer-term growth is impossible. PostgreSQL duration/pool and queue p50/p95 are recorded separately in the raw soak samples. PostgreSQL parent RSS is not the whole database cluster's memory.

## Failure and isolation evidence

Real process kills cover worker mid-read, worker inside SQL write and queue restart with pending work. A real60s relay outage kept the worker alive with bounded backoff. Native database outage, SQL timeout, expired credentials, lost result acknowledgement, unknown/no-receipt reconciliation, repeated requests and conflicting edits were tested. A receipt-only reconciliation marker stays receipt-only after repeated worker lease loss, with a finite retry budget. A real handler held beyond its HTTP deadline is also prevented from writing after its transaction has rolled back and its client has been released.

The separate unchanged DockFlow synthetic harness processed SAP replies, operational reads and27 SDS proposals during Power Tool overload. Its source hashes/PID and results remained correct; queue peak remained within its pre-set tolerance and latency passed the recorded budget. This uses the shipped JSON test harness and a deterministic SAP worker, **not** live DockFlow or a production PostgreSQL clone.

## Which source package and which deployment

| Question | Answer |
|---|---|
| Which ZIP is Power Tool | `PowerTool-5.0-Full-Source.zip`, clean root `power-tool/`; complete frontend/backend/queue/worker/tests/SQL/examples/docs |
| Which ZIP is DockFlow | `DockFlow-4.4.5-Full-Source.zip`, root `dockflow/`; all268 available4.4.5 application files unchanged from the verified archive, plus availability/runbook wrappers |
| Can Power Tool build/test independently | Yes; fresh pinned install and Vite build passed. Native tests pass. Docker build/caps and actual Windows/HTTPS remain pending |
| Can DockFlow build/test independently | Its original API/web Dockerfile, lockfile and tests are present; no Power Tool dependency. Dependencies installed only in exported copy; no DockFlow rebuild/deployment was performed |
| Can deployments/rollbacks be independent | Own PT release directory and Compose project, two PT services only, guarded legacy switch and separate PowerTool5Worker task. Actual production targets/layers remain gated; no claim of certified live cutover commands |
| Still shared | Physical host/domain/TLS/gateway, company workstation host and physical DB server resources may remain shared; queues/processes/credentials/state/deployment scopes are separate |
| Required workstation service | Dedicated `PowerTool5Worker` process/task; existing DockFlow worker unchanged |
| Existing DB path | Company workstation to existing `confirmation_powertool_machine`, schema `power_tool`; additive `power_tool_pipeline` receipt/audit schema only by explicit reviewed SQL; no Ubuntu corporate DB credentials/port |
| Unverified files/config | Current stopped PT image-source export and redacted config; actual current workstation service files; live4.4.5 image/container and private Compose/env/gateway layers. All268 available DF application files match their archive |

## Limits and review gates

The reference Power Tool13.3.1 source is historical, not a verified active production baseline. The source diff is labelled accordingly. PostgreSQL16+ is required for safe date-input checks; actual company version/schema/grants must be verified. Legacy list routes are now bounded; external consumers expecting an unbounded snapshot need inventory/adaptation. Large per-record histories, legacy usage singleton cost, DB receipt/audit retention and actual company data skew require profiling.

The proposed Docker budgets are512MiB/0.5CPU per Ubuntu API/bridge with Node old-space256MiB, pool2, concurrency1 and at most8 jobs. Native RSS/CPU and local HTTP results do not certify cgroups, Windows, corporate TLS or WAN transfer times. Large-image behaviour needs the real HTTPS staging check.

The completed restore test is a synthetic cold physical16.15 restore, not pg_dump/pg_restore or a cross-major migration. Actual private backup/restore, compatible legacy target/network, routing and protected-container no-op checks are production gates. No script may bypass them, restore a DB automatically, start the intentionally stopped PT container or run the old combined platform stack.

Start with `docs/STAGING.md` and `docs/BASELINE-GATE.md`. The user owns Git publishing, review and all future production commands. Both projects contain raw file inventories/checksums and independent runbooks.
