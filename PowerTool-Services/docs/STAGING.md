# Non-production Ubuntu staging

Use an isolated Ubuntu Linux VM with Node24/npm, Docker Engine/Compose v2 and a non-root UID1000 test user. Never run these tests in the live DockFlow release directory. Docker Desktop/WSL networking and Windows task behavior are not certified by native Linux results.

## Native checks completed here

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
npm run test:legacy
node scripts/backup-restore.mjs
node scripts/faults.mjs --output evidence/staging-faults
node scripts/large-payload.mjs evidence/staging-images
node scripts/browser.mjs evidence/staging-browser
node scripts/soak.mjs --seconds 1800 --output evidence/staging-soak
```

Each process fixture creates its own localhost PG16.15 cluster and synthetic tables/accounts. No credentials are read from a project `.env`. Fault scripts may kill **only their generated test processes** and terminate **only their synthetic DB worker connections**. Do not substitute a company DB URL. `serve-synthetic.mjs` provides an interactive test UI and cleans its private DB on Ctrl+C.

## Docker image and resource gate — PENDING, not executed in this development runtime

```bash
bash ops/build-images.sh 5.0.0-candidate.1
PT_STAGING_IMAGE_TAG=5.0.0-candidate.1 node scripts/staging.mjs --docker
```

The Docker mode uses only generated `pt5check-*` containers, host networking on the isolated Linux VM, loopback test HTTP, read-only filesystems, private fixture directories, 512MiB/no-swap and 0.5CPU limits per API/bridge/worker. It does not use the production Compose project, shared networks, volumes, old PT container, or DockFlow containers. Native fixture PostgreSQL remains outside those caps, simulating its separate company-workstation location. Reports identify whether memory is Linux RSS or Docker working-set; never compare them as identical metrics. No Docker daemon is available in this development session.

Record exact image IDs, base-image digest, source-manifest hash, applied cgroups, peaks, zero OOM/restart counts and the full 30-minute report. `ops/build-images.sh` builds only Power Tool targets. Image tags are not sufficient evidence; retain exact IDs in the reviewed certificate.

After those checks, separately rehearse the **actual company-workstation service identity and outward HTTPS** against a company-approved isolated PT database clone. Verify trusted certificates, separate key scopes, fixed connection settings, restart behavior, real WAN outages, backup/restore and rollback. Do not point staging at company production or the live stopped PT image.

## DockFlow isolation test — separate exported project, no build/restart of live DockFlow

Unzip the two projects as siblings (`power-tool/` and `dockflow/`). Install DockFlow's pinned dependencies in its exported copy only, then:

```bash
node scripts/isolation.mjs ../dockflow/app evidence/staging-isolation
```

This launches DockFlow's shipped synthetic JSON API harness and its unchanged bridge module with a deterministic synthetic SAP worker. It floods the independent PT queue while running operational reads and a27-row SDS import, checking pre-set latency tolerances and source hashes. This is useful isolation evidence, **not** a live SAP/PostgreSQL benchmark or a replacement for live no-op inventory.

The production release gate remains NO-GO until all missing baseline, actual Windows service/HTTPS, Docker cap, backup and routing items in `BASELINE-GATE.md` are reviewed. Never turn a short smoke test into a claimed 30-minute pass.

For a repeatable before/after business comparison using the included, explicitly historical reference source:

```bash
node scripts/semantic-parity.mjs provenance/reference-13.3.1 evidence/staging-parity
node scripts/profile-before-after.mjs evidence/staging-before-after.json
node scripts/query-plans.mjs evidence/staging-query-plans.json
```

The parity runner uses a temporary copy of the reference backend with the same installed dependencies, synthetic JSON data, and a separate native-PG5.0 stack. It compares meaningful workflow outcomes and validates generated record/reference/QR links; dynamic IDs/timestamps are not expected to match. It never treats that historical backend as the actual current stopped production image.
