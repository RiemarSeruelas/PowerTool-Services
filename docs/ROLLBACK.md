# Power Tool-only rollback and reconciliation

Rollback is a separate reviewed action; it must not restart DockFlow4.4.5, its workstation worker, Portal, PostgreSQL or shared infrastructure. Native tests rehearse the guarded legacy proxy, including blocking pending/unacknowledged writes and stale-client submissions. Actual production legacy target/source/routing remains unverified.

1. Pause **new PT writes** with the monitor-only bridge-local control. Keep API reads/result lookup and the dedicated worker running until uncertain outcomes are settled. Example after a reviewed production action:

```bash
docker compose --project-name power-tool5 --env-file /PRIVATE/power-tool-5.env \
  -f compose.yml exec -T power-tool-bridge node --input-type=module - <<'JS'
const r=await fetch('http://127.0.0.1:5065/v1/control/admission',{method:'POST',headers:{Authorization:'Bearer '+process.env.PT_MONITOR_KEY,'Content-Type':'application/json'},body:JSON.stringify({open:false})});
console.log(r.status,await r.text());
JS
```

2. Inspect protected status. Require `writeAdmissionOpen=false`, zero pending/leased/review_required, and zero successful unacknowledged writes. Keep receipts, queue volume/key and audits. Browser “Check status” acknowledges parsed results. For abandoned clients, an authorized operator must verify the exact company receipt, principal and resulting record before a private app-key acknowledgement; do not bulk-ack unknown outcomes. No receipt means no committed business change: create a **new explicit** operation only after that determination.
3. Stop only **PowerTool5Worker** after draining. Recheck queue and company receipts. Unknown commit, unavailable DB, missing key or ambiguous results means **hold**, not blind replay through legacy.
4. Choose a verified compatible legacy PT release and privately bound origin, tested beforehand. Keep its current DB, including additive receipt/audit schema. Do not seed or restore production rows. Do not start the intentionally stopped original container until the user explicitly approves that recovery action.
5. The optional `PT_TRANSPORT=legacy` gateway mode needs `PT_LEGACY_ORIGIN=http://127.0.0.1:VERIFIED_PRIVATE_PORT/`, private `PT_MONITOR_KEY`, and `PT_LEGACY_SWITCH_APPROVED=true`. Its startup checks the paused/reconciled queue, accepts local targets only and rejects stale5.0 writes carrying an idempotency key with `LEGACY_RELOAD_REQUIRED`. Prepare a separate, reviewed API-only override; recreate only the **new PT API**. Alternatively the operator may restore the exact saved PT public upstream after those same checks. Never run combined-platform `compose up` or `down`.
6. Recheck roles, records, QR/checklists, audits and DockFlow no-op baseline. Tell users to reload before new submissions. Retain PT5 queue, receipts, configs and images. To return to PT5, switch its API back to `dedicated`, start only its worker, verify readiness, then reopen writes with the same bridge control `{open:true}`.

Legacy PT transport may again depend on the old shared company bridge. That is an acknowledged emergency fallback limitation, not a claim that legacy gains PT5 queue isolation. Review load/admission before enabling it. The dedicated5.0 worker and receipt ledger are the normal supported independent path.

`compose.rollback.example.yml` supplies the API-only flag wiring. After the private legacy target/network has itself been staged and approved, the narrowly scoped manual command is:

```bash
docker compose --project-name power-tool5 --env-file /PRIVATE/reviewed-rollback.env \
  -f compose.yml -f compose.rollback.example.yml \
  up -d --no-build --no-deps power-tool-api
```

This override does not invent or start a reachable legacy backend. In Docker, `127.0.0.1` means that container, not the Ubuntu host. Do not use a guessed host port, attach a shared DockFlow network, or start the stopped legacy container to make it work. Actual legacy reachability and compatibility are unresolved baseline gates; the local synthetic rollback test proves the switch contract only.
