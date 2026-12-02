-- Run personally through an approved company-workstation psql service. No credentials in arguments.
-- Example: psql --dbname='service=powertool-approved' -X -f ops/company-baseline-readonly.sql
\set ON_ERROR_STOP on
SELECT current_database()='confirmation_powertool_machine' AS correct_database \gset
\if :correct_database
\else
  \echo 'STOP: this is not the approved Power Tool database; no records inspected.'
  \quit 2
\endif
BEGIN READ ONLY;
SET LOCAL statement_timeout='10s';
SELECT current_database() AS database,current_setting('server_version') AS version,
       current_setting('TimeZone') AS database_timezone,current_setting('max_connections') AS max_connections,
       current_setting('shared_buffers') AS shared_buffers,current_setting('work_mem') AS work_mem;
SELECT table_name,column_name,data_type FROM information_schema.columns
 WHERE table_schema='power_tool' ORDER BY table_name,ordinal_position;
SELECT c.relname AS table_name,pg_total_relation_size(c.oid) AS stored_bytes,
       has_table_privilege(current_user,c.oid,'SELECT') AS can_read,
       has_table_privilege(current_user,c.oid,'INSERT') AS can_insert,
       has_table_privilege(current_user,c.oid,'UPDATE') AS can_update,
       has_table_privilege(current_user,c.oid,'DELETE') AS can_delete
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='power_tool' AND c.relkind='r' ORDER BY c.relname;
SELECT 'requests' AS entity,count(*) AS rows,max(pg_column_size(record)) AS largest_stored_jsonb_bytes FROM power_tool.power_tool_requests
 UNION ALL SELECT 'items',count(*),max(pg_column_size(record)) FROM power_tool.power_tool_items
 UNION ALL SELECT 'categories',count(*),max(pg_column_size(record)) FROM power_tool.power_tool_categories
 UNION ALL SELECT 'staff',count(*),max(pg_column_size(record)) FROM power_tool.power_tool_staff_accounts;
SELECT coalesce(record->>'role','unknown') AS role,count(*) AS accounts
 FROM power_tool.power_tool_staff_accounts GROUP BY coalesce(record->>'role','unknown');
SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='power_tool' ORDER BY tablename,indexname;
ROLLBACK;
-- Only schema/config/aggregate sizes are returned. No passwords, names, request/photo bodies or rows.
