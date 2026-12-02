-- DBA-ONLY SQL entry point. NEVER invoked by worker/preflight/start.
-- Requires an independently reviewed backup AND successful isolated restore.
-- Creates ONLY pipeline schema/tables/index and adds grants to ONE reviewed role.
-- Does not create/alter a login, rename/recreate/copy business tables, or change rows.
-- In the SAME approved DBA session, set pt5.worker_role, pt5.backup_restore_verified,
-- pt5.migration_approved as documented. Missing settings are a hard stop.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('power-tool5-reviewed-pipeline-migration',0));

DO $review$
DECLARE worker_name text:=current_setting('pt5.worker_role',true); target oid; role_info record;
BEGIN
  IF current_database()<>'confirmation_powertool_machine' OR current_setting('server_version_num')::int<160000 THEN
    RAISE EXCEPTION 'PT5_WRONG_DATABASE_OR_POSTGRES_VERSION';
  END IF;
  IF coalesce(current_setting('pt5.backup_restore_verified',true),'')<>'YES_ISOLATED_RESTORE_VERIFIED'
    OR coalesce(current_setting('pt5.migration_approved',true),'')<>'YES_REVIEWED_ADDITIVE_PIPELINE' THEN
    RAISE EXCEPTION 'PT5_DBA_BACKUP_RESTORE_AND_MIGRATION_APPROVAL_REQUIRED';
  END IF;
  SELECT oid,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls INTO role_info FROM pg_roles WHERE rolname=worker_name;
  IF NOT FOUND THEN RAISE EXCEPTION 'PT5_EXISTING_DEDICATED_WORKER_ROLE_REQUIRED'; END IF;
  IF worker_name=current_user OR role_info.rolsuper OR role_info.rolcreatedb OR role_info.rolcreaterole
    OR role_info.rolreplication OR role_info.rolbypassrls
    OR role_info.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) THEN
    RAISE EXCEPTION 'PT5_WORKER_ROLE_IS_TOO_POWERFUL_USE_SEPARATE_REVIEWED_ROLE';
  END IF;
  -- Row-shape reads are deliberate: fail BEFORE adding objects if source differs.
  PERFORM id,record,updated_at FROM power_tool.power_tool_categories LIMIT 0;
  PERFORM id,record,updated_at FROM power_tool.power_tool_legacy_categories LIMIT 0;
  PERFORM id,record,updated_at FROM power_tool.power_tool_staff_accounts LIMIT 0;
  PERFORM id,record,updated_at FROM power_tool.power_tool_requests LIMIT 0;
  PERFORM id,record,updated_at FROM power_tool.power_tool_items LIMIT 0;
  PERFORM singleton,record FROM power_tool.power_tool_meta LIMIT 0;
  PERFORM singleton,record FROM power_tool.power_tool_usage LIMIT 0;
  PERFORM id,event_type,event_key,session_id,ip_address,request_path,request_method,response_status,
    user_agent,target_id,details,created_at,last_seen_at FROM power_tool."power_tool-logs" LIMIT 0;
  target:='power_tool."power_tool-logs"'::regclass;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=target AND c.contype IN('u','p')
    AND NOT c.condeferrable AND c.convalidated AND
    (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM unnest(c.conkey) k(attnum)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum)=ARRAY['event_key','event_type']) THEN
    RAISE EXCEPTION 'PT5_LOG_EVENT_PAIR_NEEDS_EXISTING_NONDEFERRABLE_UNIQUE_CONSTRAINT';
  END IF;
END $review$;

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

DO $grants$
DECLARE worker_name text:=current_setting('pt5.worker_role'); item record; rel oid; seq_name text; cols text[];
BEGIN
  -- Refuse incompatible pre-existing pipeline tables; never repair/delete them.
  FOR item IN SELECT * FROM (VALUES
    ('operation_receipts','operation_id','text'),('operation_receipts','principal_hash','text'),
    ('operation_receipts','request_hash','text'),('operation_receipts','response','bytea'),
    ('operation_receipts','response_status','integer'),('operation_receipts','operation','text'),
    ('operation_receipts','committed_at','timestamp with time zone'),
    ('audit_events','operation_id','text'),('audit_events','event_key','text'),
    ('audit_events','event_type','text'),('audit_events','record','jsonb'),
    ('audit_events','occurred_at','timestamp with time zone')) t(tbl,col,typ)
  LOOP
    IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='power_tool_pipeline'
      AND table_name=item.tbl AND column_name=item.col AND data_type=item.typ AND is_nullable='NO') THEN
      RAISE EXCEPTION 'PT5_EXISTING_PIPELINE_SHAPE_REQUIRES_DBA_REVIEW';
    END IF;
  END LOOP;
  FOREACH cols SLICE 1 IN ARRAY ARRAY[['operation_receipts','operation_id',''],['audit_events','event_key','operation_id']]
  LOOP
    rel:=to_regclass('power_tool_pipeline.'||cols[1]);
    IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='power_tool_pipeline' AND table_name=cols[1])
      <>(CASE WHEN cols[1]='operation_receipts' THEN 7 ELSE 5 END)
      OR NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='power_tool_pipeline' AND table_name=cols[1]
        AND column_name=(CASE WHEN cols[1]='operation_receipts' THEN 'committed_at' ELSE 'occurred_at' END) AND column_default IS NOT NULL) THEN
      RAISE EXCEPTION 'PT5_EXISTING_PIPELINE_COLUMNS_OR_DEFAULTS_REQUIRE_DBA_REVIEW';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=rel AND c.contype='p' AND NOT c.condeferrable
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM unnest(c.conkey) k(attnum)
        JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum)
        =(CASE WHEN cols[1]='operation_receipts' THEN ARRAY['operation_id'] ELSE ARRAY['event_key','operation_id'] END)) THEN
      RAISE EXCEPTION 'PT5_EXISTING_PIPELINE_PRIMARY_KEY_REQUIRES_DBA_REVIEW';
    END IF;
    IF EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
      WHERE c.oid=rel AND acl.grantee=0) THEN
      RAISE EXCEPTION 'PT5_PUBLIC_PIPELINE_PRIVILEGES_REQUIRE_DBA_REVIEW';
    END IF;
    IF has_table_privilege(worker_name,rel,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'PT5_EXISTING_WORKER_PIPELINE_PRIVILEGES_TOO_BROAD';
    END IF;
  END LOOP;
  IF has_schema_privilege(worker_name,'power_tool_pipeline','CREATE') THEN
    RAISE EXCEPTION 'PT5_WORKER_MUST_NOT_CREATE_PIPELINE_OBJECTS';
  END IF;
  -- Specific objects only; no ALL TABLES, default privileges, ownership or roles changed.
  EXECUTE format('GRANT CONNECT ON DATABASE confirmation_powertool_machine TO %I',worker_name);
  EXECUTE format('GRANT USAGE ON SCHEMA power_tool,power_tool_pipeline TO %I',worker_name);
  EXECUTE format('GRANT SELECT,INSERT ON power_tool_pipeline.operation_receipts,power_tool_pipeline.audit_events TO %I',worker_name);
  EXECUTE format('GRANT SELECT ON power_tool.power_tool_meta TO %I',worker_name);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON power_tool.power_tool_categories,power_tool.power_tool_legacy_categories,power_tool.power_tool_staff_accounts,power_tool.power_tool_requests,power_tool.power_tool_items,power_tool.power_tool_usage,power_tool."power_tool-logs" TO %I',worker_name);
  EXECUTE format('GRANT DELETE ON power_tool.power_tool_staff_accounts TO %I',worker_name);
  seq_name:=pg_get_serial_sequence('power_tool."power_tool-logs"','id');
  IF seq_name IS NOT NULL THEN EXECUTE format('GRANT USAGE ON SEQUENCE %s TO %I',seq_name,worker_name); END IF;
END $grants$;
COMMIT;
