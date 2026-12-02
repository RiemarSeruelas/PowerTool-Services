# Configuration and resource inventory

Real values belong in private files outside Git. Use independent keys; none are sent to the browser. Workstation DB credentials are never present on Ubuntu.

| Component | Variables / fixed limits | Initial budget |
|---|---|---|
| Ubuntu API | `PT_APP_KEY`, `PT_SESSION_KEY`, `PT_BRIDGE_INTERNAL_URL`, `PUBLIC_APP_URL`, `PT_COOKIE_SECURE` | Node old-space 256MiB; Docker 512MiB / 0.5 CPU; 6 active + 24 waiting, max 3s admission wait |
| Ubuntu bridge | `PT_APP_KEY`, `PT_WORKER_KEY`, `PT_MONITOR_KEY`, `PT_QUEUE_DATA_KEY`, `PT_QUEUE_FILE` | Node 256MiB; Docker 512MiB / 0.5 CPU; one process |
| Queue | `PT_QUEUE_MAX_JOBS` ≤8, `PT_QUEUE_MAX_BYTES` default 32MiB | 20MiB business input, 22MiB deduplicated wire result (legacy public/detail JSON is decoded with a40MiB bound), separate 32MiB browser + 24MiB worker-result ingress reservations, SQLite max 512MiB; free reserve 128MiB + 3×incoming bytes |
| Company worker | `PT_WORKER_BRIDGE_URL`, `PT_WORKER_KEY`, `PT_WORKER_ID`, `PT_WORKER_POLL_MS` 100–2000ms | One process, one operation at a time, below-normal workstation priority; old-space 256MiB |
| Company DB | `PT_DB_HOST/PORT/DATABASE/USER/PASSWORD/SSL/CA_FILE` | Pool 2; connect 2.5s, query 5s server / 7s client, lock 2s, idle transaction 15s |
| Lease/retry | Fixed protocol defaults | Lease 15s, renew 4s, worker-silent 20s; deadline 90s; bounded result-delivery retry 3 attempts; exponential jitter ≤10s |
| UI | Default `/power-tool/`; optional build `VITE_APP_BASE_PATH`, `VITE_API_ROOT` | Staff page 25, API max100; search debounce300ms; categories10s; visit heartbeat unchanged |
| Rollback | `PT_TRANSPORT=legacy`, `PT_LEGACY_ORIGIN`, `PT_MONITOR_KEY`, `PT_LEGACY_SWITCH_APPROVED=true` | Startup rejects nonlocal targets, open/unreconciled queues and unacknowledged writes |

The proposed Ubuntu budgets leave host capacity for DockFlow. Native testing measures RSS and CPU but does **not** enforce Docker cgroups. Accept caps only after the separate Docker staging rehearsal. Do not increase concurrency, queue size or DB pool to mask slow SQL. On a shared workstation, measure its actual CPU/RAM/DB headroom before choosing the worker priority/budget.

`PT_INTERNAL_HTTP=true` is restricted operationally to the private Docker network; worker corporate transport is always authenticated HTTPS with certificate verification. `PT_ALLOW_LOCAL_HTTP=true` / `PT_SYNTHETIC_MODE=true` are test-only loopback flags and must not appear in production worker configuration.

Existing Wi-Fi webhook status can be authenticated with `PT_AGILE_WEBHOOK_KEY` at the API and the same `AGILE_WIFI_WEBHOOK_SECRET` on the worker. It records connectivity status; it cannot rewrite the worker's DB host. If existing production behavior requires an automatic address change, that remains a baseline integration decision, not an assumed capability.
