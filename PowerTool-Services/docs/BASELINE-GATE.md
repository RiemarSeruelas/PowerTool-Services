# Baseline verification — mandatory before production

**NO-GO:** the available Power Tool 13.3.1 source is a historical reference, not a verified export of the intentionally stopped production image. The current workstation source/config/task and public upstream config were not provided. No remote connection was made to obtain them.

Run only read-only probes first. On the server, without starting the stopped Power Tool container:

```bash
python3 ops/inventory-readonly.py --output /home/reimar/private-review/pt5-inventory.json
```

The report includes image/container IDs, mounts, Compose labels and environment **names**, without credentials, data, or container exec. Compare the stopped PT image's allowlisted application source (`package.json`, lockfile, `src`, `server`, static assets) with the reference file hashes and diff in `provenance/`. An operator may use `docker cp STOPPED_NAME:/app/server DEST` and the corresponding allowlisted paths; never copy `.env`, data, uploads, tokens or customer logs into Git.

On the company workstation, inventory the existing DockFlow and Power Tool service/task names, executable/source hashes, version, environment **names**, working directories and outbound endpoint paths. Do not stop/reconfigure the DockFlow worker. Privately verify actual DB host/path, port, database, schema, grants and TLS policy. There is no automatic DHCP/notification-driven DB-host switch in the new worker: the existing approved DB connection is fixed in its private service configuration.

Verify current `/power-tool/` and worker HTTPS upstream routes, including whether a gateway strips `/power-tool` before proxying. Inventory live DockFlow 4.4.5 API/web image IDs and container IDs, queue status and latency. Record before/after no-op checks around future staging/cutover. This development session did not prove live image identities or live latency unchanged; it made no live requests or changes.

If the actual PT source differs, incorporate the missing functionality and re-run the release tests **before** proceeding. Do not overwrite a newer stopped app with an older reference. The current source diff is deliberately named `REFERENCE-13.3.1.diff`, never “verified-active-baseline.diff”.

`ops/company-baseline-readonly.sql` provides an operator-run psql inventory for the approved company connection. It refuses another database name, uses a read-only transaction/10s timeout, and returns version/timezone, columns, grants, aggregate sizes/counts and indexes without customer record bodies, names or passwords. Do not execute it from Ubuntu against an exposed corporate port. Stored JSONB sizes are compressed storage sizes, not a guarantee that an individual decoded detail response fits the40MiB bound; inspect oversized legacy histories privately before acceptance.
