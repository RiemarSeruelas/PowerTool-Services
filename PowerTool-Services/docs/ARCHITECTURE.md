# Dedicated Power Tool transport

```mermaid
flowchart TD
  U["Browser · /power-tool/"] --> A["Power Tool API · own session key"]
  A --> Q["Power Tool queue · 8 jobs · encrypted SQLite WAL"]
  W["PowerTool5Worker · company workstation"] -->|"outward HTTPS · scoped worker key"| A
  Q -->|"fenced lease and result"| A
  W -->|"pool 2 · concurrency 1 · local/private DB path"| P["confirmation_powertool_machine · power_tool"]
```

DockFlow **4.4.5 LIVE** remains a separate, unchanged system. Neither the new API nor the new worker polls its company bridge. The historical diagram in the work prompt mentions 4.4.4; this release uses the explicit updated 4.4.5 boundary.

## Request map

| Step | Read | Write |
|---|---|---|
| Browser | Coalesce same account/query; at most two safe attempts | Save stable operation ID and SHA-256 input hash before submission |
| Gateway | Authenticate signed cookie; bounded admission; reference cache only | Enforce role and key; never trust a browser-supplied actor role |
| Queue | Encrypt payload, one fenced lease; finite deadline | Encrypt payload, bind principal/input; retain uncertainty for receipt reconciliation |
| Company worker | Query one entity/page with SQL-side filters | Lock operation ID; read targeted records; optimistic versions; apply JSONB deltas |
| PostgreSQL | Return bounded fields; details only when opened | Business update, exact result receipt and audit commit together |
| Return | Expired read shows a retry state | Browser acknowledges a parsed result; lost response uses receipt lookup |

SQLite is used instead of Redis or a new Ubuntu PostgreSQL service: one private file, WAL/FULL durability, 4MiB page cache and a 512MiB database ceiling. It is a distinct Power Tool volume and key. Durability across real bridge kills is tested. Do not place it on NFS or share it between bridge processes. One bridge instance is the supported topology.

Old company business rows are not converted into a new model. `worker/store.mjs` adapts the existing handler interface to a bounded transaction. List projections never become full-record replacements: field deltas and an MD5 version of the complete stored JSON guard external edits. Existing QR, checklist and approval generation remains in `server/index.js`.

The queue encryption key must be retained with protected queue backups. Losing the volume/key can lose pending-input identity; stop admission and reconcile company receipts before any retry or rollback. Never silently create a fresh queue after a storage/key failure.
