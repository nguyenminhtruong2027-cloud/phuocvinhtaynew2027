-- ============================================================================
-- Safe Standalone Patch: Fix public.run_database_retention_cleanup()
-- ============================================================================
-- Root cause:
--   In 20261208000000_database_phase3_integrity_and_tamtru.sql,
--   run_database_retention_cleanup() queried `audit_logs.created_at`,
--   but `public.audit_logs` uses column `timestamp` (not `created_at`).
--   That caused PostgreSQL error 42703 (`column "created_at" does not exist`),
--   which the UI previously misread as "Phase 3 SQL missing" and kept asking
--   admins to re-run 20261208000000.
--
-- Safety:
--   - ONLY updates public.run_database_retention_cleanup(INTEGER, INTEGER, BOOLEAN).
--   - Does NOT touch save_worker_atomic, delete_workers_atomic, RLS policies,
--     triggers, tables, or any other RPC.
--   - 100% idempotent & works whether audit_logs uses `timestamp` or `created_at`.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.run_database_retention_cleanup(
  p_audit_days INTEGER DEFAULT 180,
  p_processed_qr_days INTEGER DEFAULT 120,
  p_dry_run BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_audit_days INTEGER := GREATEST(90, COALESCE(p_audit_days, 180));
  v_qr_days INTEGER := GREATEST(60, COALESCE(p_processed_qr_days, 120));
  v_res_days INTEGER := GREATEST(90, COALESCE(p_processed_qr_days, 120));
  v_audit_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_audit_days);
  v_qr_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_qr_days);
  v_res_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_res_days);
  v_audit_col TEXT := NULL;
  v_reg_has_reviewed BOOLEAN := FALSE;
  v_co_has_reviewed BOOLEAN := FALSE;
  v_audit_cnt INTEGER := 0;
  v_reg_cnt INTEGER := 0;
  v_co_cnt INTEGER := 0;
  v_res_cnt INTEGER := 0;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được dọn gọn nhật ký & đơn cũ.';
  END IF;

  -- Detect actual timestamp column on public.audit_logs (`timestamp` or `created_at`)
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    SELECT c.column_name
      INTO v_audit_col
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'audit_logs'
      AND c.column_name IN ('timestamp', 'created_at')
    ORDER BY CASE WHEN c.column_name = 'timestamp' THEN 0 ELSE 1 END
    LIMIT 1;

    IF v_audit_col IS NOT NULL THEN
      IF p_dry_run THEN
        EXECUTE format(
          'SELECT COUNT(*)::INT FROM public.audit_logs WHERE %I < $1',
          v_audit_col
        ) INTO v_audit_cnt USING v_audit_cutoff;
      ELSE
        EXECUTE format(
          'DELETE FROM public.audit_logs WHERE %I < $1',
          v_audit_col
        ) USING v_audit_cutoff;
        GET DIAGNOSTICS v_audit_cnt = ROW_COUNT;
      END IF;
    END IF;
  END IF;

  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'worker_registrations'
        AND column_name = 'reviewed_at'
    ) INTO v_reg_has_reviewed;

    IF p_dry_run THEN
      IF v_reg_has_reviewed THEN
        SELECT COUNT(*)::INT INTO v_reg_cnt
        FROM public.worker_registrations
        WHERE status IN ('approved', 'rejected')
          AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
      ELSE
        SELECT COUNT(*)::INT INTO v_reg_cnt
        FROM public.worker_registrations
        WHERE status IN ('approved', 'rejected')
          AND created_at < v_qr_cutoff;
      END IF;
    ELSE
      IF v_reg_has_reviewed THEN
        DELETE FROM public.worker_registrations
        WHERE status IN ('approved', 'rejected')
          AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
      ELSE
        DELETE FROM public.worker_registrations
        WHERE status IN ('approved', 'rejected')
          AND created_at < v_qr_cutoff;
      END IF;
      GET DIAGNOSTICS v_reg_cnt = ROW_COUNT;
    END IF;
  END IF;

  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'checkout_requests'
        AND column_name = 'reviewed_at'
    ) INTO v_co_has_reviewed;

    IF p_dry_run THEN
      IF v_co_has_reviewed THEN
        SELECT COUNT(*)::INT INTO v_co_cnt
        FROM public.checkout_requests
        WHERE status IN ('approved', 'rejected')
          AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
      ELSE
        SELECT COUNT(*)::INT INTO v_co_cnt
        FROM public.checkout_requests
        WHERE status IN ('approved', 'rejected')
          AND created_at < v_qr_cutoff;
      END IF;
    ELSE
      IF v_co_has_reviewed THEN
        DELETE FROM public.checkout_requests
        WHERE status IN ('approved', 'rejected')
          AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
      ELSE
        DELETE FROM public.checkout_requests
        WHERE status IN ('approved', 'rejected')
          AND created_at < v_qr_cutoff;
      END IF;
      GET DIAGNOSTICS v_co_cnt = ROW_COUNT;
    END IF;
  END IF;

  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    IF p_dry_run THEN
      SELECT COUNT(*)::INT INTO v_res_cnt
      FROM public.bed_reservations
      WHERE status IN ('expired', 'cancelled', 'fulfilled')
        AND updated_at < v_res_cutoff;
    ELSE
      DELETE FROM public.bed_reservations
      WHERE status IN ('expired', 'cancelled', 'fulfilled')
        AND updated_at < v_res_cutoff;
      GET DIAGNOSTICS v_res_cnt = ROW_COUNT;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'dry_run', p_dry_run,
    'audit_days', v_audit_days,
    'processed_qr_days', v_qr_days,
    'audit_logs_affected', v_audit_cnt,
    'registrations_affected', v_reg_cnt,
    'checkouts_affected', v_co_cnt,
    'reservations_affected', v_res_cnt,
    'total_affected', v_audit_cnt + v_reg_cnt + v_co_cnt + v_res_cnt,
    'ran_at', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_retention_cleanup(INTEGER, INTEGER, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_retention_cleanup(INTEGER, INTEGER, BOOLEAN) TO authenticated;

NOTIFY pgrst, 'reload schema';
