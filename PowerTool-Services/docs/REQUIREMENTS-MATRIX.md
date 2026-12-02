# Work prompt coverage and release gates

Local implementation/testing and actual production acceptance are separate. Missing baseline evidence cannot be made “passed” by a synthetic test.

| Requirement | Implementation / evidence | Status |
|---|---|---|
| Actual stopped PT image/source/config/workstation/route baseline | `BASELINE-GATE.md`, read-only inventory utility; historical source/diff explicitly labelled | **PENDING → production NO-GO** |
| No live DockFlow4.4.5 modification/restart/rebuild/deploy | No production connection/action;268 exported app files match archive hashes; isolated source checks | Passed for actions performed; fresh live no-op inventory pending |
| Dedicated Ubuntu queue/endpoints/keys/state/worker | `bridge/`, `api/`, `worker/`; rejects other app/key scopes | Implemented; tested |
| Company-initiated HTTPS, no Ubuntu corporate DB port | Separate worker config, TLS verification; no DB credentials on Ubuntu | Implemented; actual company Windows/HTTPS acceptance pending |
| Pool2, concurrency1, queue≤8, resource budgets | Fixed pool/concurrency; hard queue bounds; separate512MiB/0.5CPU container examples | Native measured; Docker caps pending |
| Durable queue/restart/lease/ack/idempotency | Encrypted SQLite WAL, fenced claims, atomic company receipt/audit, retained uncertainty | Actual native process-kill and replay tests passed |
| Bounded queries, totals, filters, safe reference cache, single-flight | SQL page/projection/delta adapter,25-row UI,100 max;10s category cache; account-scoped GET coalescing | Tested incl literal search and Manila boundaries |
| Preserve workflows, roles and audits | Complete business code retained; native functional tests; ten before/after semantic outcomes; legacy regression scripts | Passed against available historical reference; actual live baseline pending |
| 10 concurrent client sessions≥30min | Source-bound native acceptance report, ten independent cookie sessions and ten separate reviewer accounts | See final verification report |
| Overload/backpressure/recovery |1000 above-capacity submissions with429/Retry-After; queue remains8 and recovers | Passed |
|60–120s outage, DB slow/down, expired key | Real60s relay cut, real worker stop, native DB outage, SQL sleep timeout and key-scope checks | Passed |
| No duplicate/lost write / no overwrite | Lost ack, committed receipt replay, unknown/no-receipt reconciliation, worker kill inside SQL, concurrent input/editor tests | Passed |
| Independent health/status/metrics/error tracing/alerts | Live vs ready, protected status, job/operation stats, structured errors/access metrics, log-only monitor | Implemented; host alert receiver intentionally not configured |
| DB backup and verified restore | Native16.15 cold physical synthetic restore + all table fingerprints/receipt replay | Passed method stated; production-style pg_dump/restore pending |
| PT-only rollout and rollback | Own Compose project, private keys/state, plan-first guarded script, queue drain and receipt rules, tested legacy switch | Component rehearsal passed; actual legacy target/routing pending |
| Full Git-ready PT source, lockfiles/env/examples/docs/tests/manifests | Complete `power-tool/` project; no credentials, DB dumps, node_modules or image layers | Delivered |
| Separate DF source export and independent instructions | Complete available4.4.5 application from verified archive; untouched app hashes; config examples labelled | Delivered; fresh running-image and current private-layer match pending |

The final production status remains **NO-GO**, regardless of local pass counts, until the actual baseline, company service/TLS/WAN, Docker resource envelope, private backup/restore, routing and rollback targets are verified and the user authorizes their own deployment.

Legacy compatibility scope: tests preserve the available reference's workflows and public detail/mutation shapes. Ordinary legacy list endpoints are now bounded; any external consumer that expected all records at once is a Phase0 migration/retest item. Very large legacy per-record histories and actual company data skew require profiling before production. No benchmark removes that gate.
