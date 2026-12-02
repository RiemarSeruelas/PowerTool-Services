# Agile Wi-Fi heartbeat — separate investigation, no repair applied

**Decision: UNKNOWN; no sender patch is supplied.** The exact supplied DockFlow Services source has no installed/scheduled sender proving that automatic reporting is active. That does not prove the actual workstation has no other sender. Adding one now could duplicate an agent or violate network policy.

The supplied operator observation showed the latest stored report on **9 October 2026 at 10:06 Asia/Manila**, with historical forwarding enabled. A later workstation egress address was different. These are observations, not verified current state or fixed configuration; private addresses are deliberately not copied into this kit.

1. Use the read-only Windows inventory to find relevant tasks/services/processes/event filters. Privately review the actual task/script, last run time, LastTaskResult and enabled network triggers. Optional bounded script search reports hashes/basenames only (depth3, up to100 folders/500 scripts); no match does not establish absence. Read logs locally and export only redacted stage/status/time/code.
2. On Ubuntu, read the latest agile_wifi_reports timestamp and recent authenticated webhook/access status using existing approved diagnostics. A historical forwarded=true or one manual accepted request does not prove ongoing automatic reports. Do not trigger a synthetic production webhook merely as a discovery probe.
3. Privately verify sender authentication, delivery status, allowlist/firewall/proxy policy and the actual forwarding target. The supplied forwarding setting used a loopback URL; inspect the real container network to establish what loopback means. Never blindly replace it with the workstation's current DHCP IP or an assumed host port.
4. If a real missing/broken sender is established, propose a **separate optional repair** for operator/IT approval: dedicated private secret, approved HTTPS endpoint, roughly5-minute cadence, bounded jitter and at most2 retries per event, a verified/coalesced network-change trigger, single instance, rotation/retention/rate limits and no DB credentials. Verify that an existing agent cannot already send the same reports before registration. Do not change DockFlow's queue or worker as part of that repair.

PowerTool5Worker does not consume IP heartbeat reports to discover its DB. It initiates outward HTTPS; PT_DB_HOST is an independently approved private configuration value. A working heartbeat would not fix a missing PT5 worker, an unsupported Node runtime, wrong worker key or missing receipt schema.

Remaining actual-site evidence: sender identity/source hash, task/service state and last run outcome, current received timestamp, approved endpoint/key scope, forwarding route/network interpretation and IT change approval.
