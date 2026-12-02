\set ON_ERROR_STOP on
\if :{?operation_id}
\else
  \echo 'STOP: supply the support-known operation_id; no lookup performed.'
  \quit 2
\endif
SELECT current_database()='confirmation_powertool_machine' AS correct_database \gset
\if :correct_database
\else
  \echo 'STOP: wrong database; no receipt inspected.'
  \quit 2
\endif
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT operation_id,principal_hash,request_hash,response_status,operation,committed_at
FROM power_tool_pipeline.operation_receipts WHERE operation_id=:'operation_id';
ROLLBACK;
-- No response bodies, keys, personal records or mutations. No row alone is not proof of no commit.
