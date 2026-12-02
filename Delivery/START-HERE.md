# Power Tool worker Docker .3

`PowerTool-Services/` is the complete Git-ready project, based on current verified main commit `84818c704b6c77d1f73adff315f16554604dd857`. `Delivery/` contains operator-only commands, SQL/review copies, the matching patch and handoff evidence; do not commit that private operator folder.

This update targets the existing `power_tool."power_tool-logs"` table without changing its name/data/constraints. Start with `Delivery/PowerShell-Commands.md`; independently review the DBA guide and SQL before any database application. Do not run production SQL without backup/isolated-restore verification and independent company DBA approval.

23 focused tests passed. Native tests used PostgreSQL 16.15; the actual 16.6/Windows/Docker environment still needs review. No production or remote Git write was performed. All real credentials/env files, keys, dumps and company records are excluded.

GitHub permissions are read-only, so apply the reviewed source/patch yourself. Keep old images, source and backups. No container restart, data deletion or pending-operation retry is part of this delivery.
