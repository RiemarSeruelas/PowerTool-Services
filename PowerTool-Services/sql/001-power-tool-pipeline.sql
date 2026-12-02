-- Explicit operator/staging migration, never run automatically by app or worker.
-- Run only in confirmation_powertool_machine (or a disposable synthetic test DB).
-- Existing power_tool business tables/rows are neither renamed, migrated nor dropped.
BEGIN;
CREATE SCHEMA IF NOT EXISTS power_tool_pipeline;
CREATE TABLE IF NOT EXISTS power_tool_pipeline.operation_receipts (
  operation_id text PRIMARY KEY,
  principal_hash text NOT NULL,
  request_hash text NOT NULL,
  response bytea NOT NULL,
  response_status integer NOT NULL,
  operation text NOT NULL,
  committed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS power_tool_pipeline.audit_events (
  operation_id text NOT NULL,
  event_key text NOT NULL,
  event_type text NOT NULL,
  record jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(operation_id,event_key)
);
CREATE INDEX IF NOT EXISTS pt5_audit_time_idx ON power_tool_pipeline.audit_events(occurred_at DESC);
-- Read-only verification of the expected existing schema. Missing source/schema is a NO-GO.
SELECT id,record,updated_at FROM power_tool.power_tool_categories LIMIT 0;
SELECT id,record,updated_at FROM power_tool.power_tool_legacy_categories LIMIT 0;
SELECT id,record,updated_at FROM power_tool.power_tool_staff_accounts LIMIT 0;
SELECT id,record,updated_at FROM power_tool.power_tool_requests LIMIT 0;
SELECT id,record,updated_at FROM power_tool.power_tool_items LIMIT 0;
SELECT singleton,record FROM power_tool.power_tool_usage LIMIT 0;
SELECT id,event_type,event_key,session_id,ip_address,request_path,request_method,response_status,user_agent,target_id,details,created_at,last_seen_at FROM power_tool."power_tool-logs" LIMIT 0;
COMMIT;
