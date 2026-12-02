# Power Tool 5.0 — company workstation worker

This is the complete Power Tool source project. This update runs **only the existing outbound worker** in Docker on your company AI workstation. The Ubuntu Power Tool API/bridge stays where it is. DockFlow stays in its existing services.

| What | Where | Purpose |
| --- | --- | --- |
| `Dockerfile.worker`, `compose.worker.yml` | Company AI workstation, existing Linux Docker engine | Independent `powertool-services` worker; Node 24.22.1 inside the image |
| `worker.env`, `docker.env`, approved CA files | Protected `C:\PowerTool\private`, outside Git | Approved bridge key, company DB credentials, private paths and image selection |
| Existing Power Tool API/bridge | Ubuntu, unchanged | HTTPS bridge and durable queue |
| Existing company PostgreSQL | Company network, unchanged | `confirmation_powertool_machine`, approved address on port 5432, verified TLS |
| Existing DockFlow-Services | Existing project/services, unchanged | DockFlow runs independently; Power Tool can be unavailable while DockFlow continues |

**Start here: [Windows deployment, verification, update and rollback](docs/docker-worker/WINDOWS-RUNBOOK.md).** No installed Node change, scheduled task, Ubuntu rebuild or new database is needed. Use only `compose.worker.yml` with project `powertool-services`. The original Dockerfile and other Compose files remain for existing deployments.

Limits: 0.5 CPU, 512 MiB container memory, 256 MiB V8 old-space, DB pool 2, concurrency 1. No published ports, Docker socket, shared business-data volume or frontend build. The worker runs non-root with a read-only root filesystem. Private settings are mounted at runtime as a Compose secret, outside image layers and Docker's configured environment. Local Compose secrets are file mounts, not an encrypted vault; keep Windows ACLs restricted and trust Docker administrators.

The original worker protocol, leases, queue protections, transactional receipts and business handlers are unchanged. Health checks read a local status file without making DB queries or taking jobs. Restart policy handles exits. After 180 seconds without a successful bridge call, only this worker stops itself and can restart. A reachable bridge with a DB outage keeps bounded reconnects and degraded health. A manually stopped worker stays stopped. Docker Desktop must already be running for auto-start.

**GO for source review and isolated workstation tests; NO-GO for production activation until actual-server checks are signed off.** Docker and PowerShell were unavailable in the author's development environment. No production service or company DB was contacted. See [test report](docs/docker-worker/REVIEW-REPORT.md) and `evidence/docker-worker/`.

The full application source, tests and historical evidence remain included. The worker image has a separate minimal pinned dependency lock in `docker-worker/`; original application packages and lock are unchanged. Older scheduled-task instructions are retained as historical alternatives, not steps for this Docker setup.

The companion patch targets the exact GitHub base in `DOCKER-WORKER-RELEASE.json`. Use a clean branch or extract the complete ZIP into a new directory. No remote push or production deployment was performed.
