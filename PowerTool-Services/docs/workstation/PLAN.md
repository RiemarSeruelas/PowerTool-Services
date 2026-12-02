# Integration plan — 2 December 2026

Scope: prepare an operator-run company-workstation package using Candidate 3. No production access or activation.

1. Keep DockFlow Services application, configuration and legacy worker unchanged. Its README alone will explain its reference role and the separate PT5 protocol. Verify every other supplied Services file remains unchanged.
2. Retain Candidate 3 API, UI, queue, company worker and transaction code byte-for-byte. Do not restore removed pending-save banners. Add only read-only workstation discovery/DB/HTTPS checks, safe report tools and narrow task/runtime setup guards.
3. Refuse Node 24.13.1: the supplied lockfile/project requires Node >=24.22.0 and <25. Validate scoped worker-only configuration, trusted TLS, reviewed database target and separate service identity before launch. Existing task registration remains preview-first and never starts the task.
4. Discover actual Docker/services/tasks/processes and optional Agile sender through a redacted Windows PowerShell 5.1 inventory. No actual workstation access is available here: running source, company DB, installed sender and production identity remain UNKNOWN until the operator returns the report. A mismatch means stop, not replacement.
5. Provide read-only PostgreSQL version/schema/grant/count checks and an explicit owner-reviewed backup/isolated restore/migration procedure. Never enqueue a job merely to test connectivity or equate a missing queue entry with no commit.
6. Run focused local configuration/redaction/HTTPS and existing dedicated-worker contract/replay/restart checks on synthetic data. Reuse prior extended evidence as historical, without a new soak, browser build or DockFlow application test/deployment. Label Windows/real-WAN/resource acceptance pending.
7. Return the worker source ZIP, a standalone documentation-only Services README and action-first Power Tool README, manifests/checksums, install/health/stop/rollback commands labelled by machine and shell, Agile investigation report and concise NO-GO gates.

KEEP: live DockFlow, its pools/worker/queue, existing Ubuntu PT API/bridge and stopped original PT container. ADD: independent PowerTool5Worker after operator approval. REPAIR: no Agile sender patch without evidence it is absent/broken. UNKNOWN: actual deployment/source match, DB host/version/grants, sender, trusted company TLS and workstation resource headroom.
