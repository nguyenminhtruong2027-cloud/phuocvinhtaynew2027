-- ============================================================================
-- Audit Log Speed Indexes (entity_id B-tree + optional pg_trgm GIN on detail)
-- File: supabase/migrations/20261224130000_audit_trgm_and_entity_index.sql
-- ============================================================================
-- 100% idempotent & safe on any DB state.
-- 1. Adds partial B-tree index on `audit_logs (entity_id, timestamp DESC)` so
--    WorkerDetailModal timeline queries hit the index directly (no full scan).
-- 2. Attempts to enable `pg_trgm` and add a GIN trigram index on
--    `audit_logs.detail` for fast fallback keyword searches; silently skips
--    if the project restricts CREATE EXTENSION.
-- ============================================================================

DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'entity_id'
     )
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'timestamp'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_id_timestamp_desc
      ON public.audit_logs (entity_id, timestamp DESC)
      WHERE entity_id IS NOT NULL AND entity_id <> '';
  END IF;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'detail'
     ) THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_trgm;
      CREATE INDEX IF NOT EXISTS idx_audit_logs_detail_trgm
        ON public.audit_logs USING gin (detail gin_trgm_ops);
    EXCEPTION WHEN insufficient_privilege OR feature_not_supported OR undefined_file THEN
      RAISE NOTICE 'Skipping pg_trgm GIN index on audit_logs.detail (extension unavailable or restricted).';
    END;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
