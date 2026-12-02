-- OPERATOR-REVIEWED, OPTIONAL, run only on confirmation_powertool_machine after backup/restore.
-- No table rewrite or data mutation. CONCURRENTLY must run outside a transaction.
-- Verify duplicate equivalent indexes and actual EXPLAIN plans first.
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_request_state_date ON power_tool.power_tool_requests
  ((record->>'status'),(coalesce(record->>'archivedAt','')),(record->>'submittedAt'),id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_request_reference ON power_tool.power_tool_requests
  (upper(coalesce(record->>'referenceId',id)));
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_request_item ON power_tool.power_tool_requests ((record->>'itemId'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_item_qr ON power_tool.power_tool_items ((record->>'qrId'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_item_request ON power_tool.power_tool_items ((record->>'requestId'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_item_expiry ON power_tool.power_tool_items
  ((coalesce(record->>'archivedAt','')),(record->>'expiresAt'),id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS pt5_staff_username ON power_tool.power_tool_staff_accounts
  (lower(record->>'username'));
