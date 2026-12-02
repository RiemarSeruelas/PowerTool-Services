# Power Tool 5.0 Docker worker — review decision

**GO: source review and isolated workstation staging. NO-GO: production activation until the runbook gates are reviewed and authorized.** Nothing was deployed, pushed to GitHub or connected to company/production endpoints.

Implemented: dedicated digest-pinned Node 24.22.1 worker Dockerfile; exact build-context allowlist; independent `powertool-services` Compose project; file-mounted private settings and approved CA; verified HTTPS/Postgres TLS; non-root/read-only runtime; 0.5 CPU / 512 MiB limits; local health and 180-second bridge-silence watchdog; protected PowerShell build/check/start/update/rollback workflow. No ports, Docker socket, database service or shared business-data mounts.

Seven new focused tests passed (zero failures): local health/staleness/watchdog rules; atomic private health state; unchanged protocol delegation; strict private config/TLS guards and summary redaction; runtime integrity/tampering; real synthetic PostgreSQL worker/read/restart recovery; runtime CA loading and real native PostgreSQL TLS with untrusted-CA rejection. TLS hostname rejection also checks Node's identity verifier. No extended soak was started.

Static checks passed for worker-only Compose scope, resource settings, exact context/integrity allowlists, new JavaScript syntax and absence of private env/CA/key/dump files and the provided internal DB address in the delivered source. All business handlers, UI, worker protocol, receipt/queue logic, SQL and original application dependencies match the GitHub baseline byte-for-byte. The minimal worker lock has 114 dependency packages and no frontend/dev dependencies.

The exact minimal dependency closure passed an isolated loopback embedded-engine smoke check. An offline `npm ci` attempt could not finish because one package was absent from this environment's npm cache (`ENOTCACHED`); its evidence is retained. Matching installed versions were used for that smoke check. This is not proof of a fresh image build.

**Not executed here:** Docker image build, Compose runtime/cgroup checks, Windows PowerShell parser/runtime, company DB metadata/grants/backup/restore, production worker key authentication and pending-operation review. Docker and PowerShell were not installed in this environment. Dedicated CI source/build and Windows parser jobs are included but have not been run on GitHub. The original broader tests remain historical evidence; they were not repeated for unchanged business code.

Required actual-environment checks are listed in `WINDOWS-RUNBOOK.md`; `approval.example.json` deliberately starts NO-GO with every gate false. Never treat passing local tests or manually flipped approval flags as production certification.

Git baseline: `RiemarSeruelas/PowerTool-Services` at `f33f64b9d89df028f01af8d9453e6c845d090230`. Connected GitHub access permits pull only; apply the companion patch to a clean branch or use the complete source ZIP. Remote repository was not changed. All included runtime values are public routes, placeholders or synthetic test data. Keep actual credentials and company data in the protected private directory, and trust the workstation/Docker administrators.

See `evidence/docker-worker/result.json` and its logs for concise machine-readable scope and results.
