# Health, failures and alerts

| Endpoint | Authentication | Meaning |
|---|---|---|
| `/power-tool/health/live` | None | Gateway process is alive; no worker job or DB probe |
| `/power-tool/health/ready` | None | Separate worker/DB booleans and reason; HTTP503 while dependency unavailable |
| `/power-tool/api/bridge/status` | Dedicated monitor bearer key | Queue states, IDs, age, bytes, pool, last poll/result/read/write, p50/p95 and alerts |
| `/power-tool/api/operations/:id` | Signed owning browser session | Durable outcome lookup; cannot read another principal's operation |
| Internal `/v1/control/admission` | Monitor key, bridge-local network only | Pause/resume new writes; never public through the gateway |

Successful saves mean the company transaction committed. A202 means **pending**, not saved. `READ_PENDING` asks the user to refresh safely; an unknown write remains visible with its operation ID. Reusing an operation ID with another input/principal returns409. Expired worker/auth keys reject only their scoped PT endpoints.

Reason/stage examples: `QUEUE_SATURATED` →429/admission; `WORKER_SILENT` →503/worker; `DATABASE_UNAVAILABLE` →503/database; `BRIDGE_UNAVAILABLE` →503/bridge; `STALE_LEASE` →409/lease; `OUTCOME_REQUIRES_RECONCILIATION` →pending/reconciliation. Errors include correlation ID, reason, stage, operation/job when known and duration. “jobId:null” means rejection happened before a job was admitted, not a lost identifier.

Use a private header/config file for monitor requests rather than placing tokens in shell history. `ops/control.mjs status` reads private environment keys. Sample diagnostics:

```bash
# No payload/credential output:
docker compose --project-name power-tool5 --env-file /PRIVATE/power-tool-5.env -f compose.yml ps
docker compose --project-name power-tool5 --env-file /PRIVATE/power-tool-5.env -f compose.yml logs --tail 100 power-tool-bridge power-tool-api
```

The worker emits normalized request paths and structured errors without personal payloads/passwords. Retain logs privately; customer logs do not belong in Git. Configure monitor alerts for worker silence >20s, dependency failure, oldest queued age >30s, ≥10 backpressure events/5min, review_required and idempotency/lease anomalies. Also alert on repeated HTTP503/504 using the dedicated proxy/access metrics and sustained queue growth; container health alone is insufficient. Integration with an external alert receiver is an operator task, not configured or sent by this release.

The status percentiles cover at most2048 completed jobs, not a lifetime histogram. Queue/result metadata has bounded read/response retention, but company receipts/audits and legacy usage maps need a reviewed storage policy. Watch disk reserve/capacity, process RSS, cgroup memory, CPU, DB query/pool wait and queue time separately.

An optional ready-to-run log-only alert adapter is `ops/watch-status.mjs`. With a private `PT_MONITOR_URL=https://APPROVED_HOST/power-tool/` and `PT_MONITOR_KEY`, it polls every10s, emits deduplicated JSON alerts for queue/lease/idempotency problems and repeated/prolonged dependency failures. It sends no messages and makes no service changes. Feed those log lines to the approved host monitoring system; do not put its key in a public health probe.

Compatibility route note: `/api/items` and `/api/requests` remain available, with bounded defaults (50, max100) instead of a complete database snapshot. The shipped UI uses `/api/v5/page` for correct global filtering/totals and paginated staff endpoints. External integrations that assumed an unbounded legacy list must be identified in Phase0 and adapted/retested. Record, reference, QR, inspection and mutation routes remain present. Ubuntu health/worker transport no longer calls the old `/api/power-tool/read|write` snapshot protocol.
