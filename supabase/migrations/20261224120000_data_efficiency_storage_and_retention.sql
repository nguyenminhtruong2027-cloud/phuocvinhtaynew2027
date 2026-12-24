-- ============================================================================
-- Data Efficiency, Evidence Storage Bucket, Hot-Path Indexes & Retention
-- File: supabase/migrations/20261224120000_data_efficiency_storage_and_retention.sql
-- ============================================================================
-- 100% idempotent & safe on any DB state.
-- 1. Creates Supabase Storage bucket `discipline-evidence` (2MB, JPEG/PNG/WebP)
--    with public read and internal-staff-only upload/update/delete policies.
-- 2. Adds guarded hot-path indexes for attendance, audit, workers, QR,
--    disciplines, shift handovers, and departed workers.
-- 3. Adds RPC `public.count_attendance_by_sessions(UUID[])` to eliminate
--    downloading thousands of attendance rows just to count check-ins.
-- 4. Upgrades `public.run_database_retention_cleanup(...)` to also clean old
--    departed_workers, shift_handover_logs, resolved maintenance_tickets,
--    room_attendance_logs, and worker_entry_log.
-- ============================================================================

-- 1. Storage bucket for discipline evidence photos (moves base64 out of Postgres)
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'discipline-evidence',
      'discipline-evidence',
      TRUE,
      2097152, -- 2 MB
      ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE SET
      public = TRUE,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END;
$$;

DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS "discipline_evidence_public_read" ON storage.objects;
    CREATE POLICY "discipline_evidence_public_read"
      ON storage.objects
      FOR SELECT
      USING (bucket_id = 'discipline-evidence');

    DROP POLICY IF EXISTS "discipline_evidence_staff_insert" ON storage.objects;
    CREATE POLICY "discipline_evidence_staff_insert"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'discipline-evidence'
        AND public.is_internal_staff_user()
      );

    DROP POLICY IF EXISTS "discipline_evidence_staff_update" ON storage.objects;
    CREATE POLICY "discipline_evidence_staff_update"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'discipline-evidence'
        AND public.is_internal_staff_user()
      )
      WITH CHECK (
        bucket_id = 'discipline-evidence'
        AND public.is_internal_staff_user()
      );

    DROP POLICY IF EXISTS "discipline_evidence_staff_delete" ON storage.objects;
    CREATE POLICY "discipline_evidence_staff_delete"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'discipline-evidence'
        AND public.is_internal_staff_user()
      );
  END IF;
END;
$$;

-- 2. Guarded hot-path indexes
DO $$
BEGIN
  IF to_regclass('public.attendance_records') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'attendance_records' AND column_name = 'session_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'attendance_records' AND column_name = 'status') THEN
    CREATE INDEX IF NOT EXISTS idx_attendance_records_session_status
      ON public.attendance_records (session_id, status);
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'action')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'timestamp') THEN
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action_timestamp_desc
      ON public.audit_logs (action, timestamp DESC);
  END IF;

  IF to_regclass('public.workers') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'updated_at') THEN
      CREATE INDEX IF NOT EXISTS idx_workers_updated_at_desc
        ON public.workers (updated_at DESC);
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'ngay_ra_ktx') THEN
      CREATE INDEX IF NOT EXISTS idx_workers_active_id
        ON public.workers (id)
        WHERE ngay_ra_ktx IS NULL OR ngay_ra_ktx = '';
    END IF;
  END IF;

  IF to_regclass('public.worker_registrations') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'worker_registrations' AND column_name = 'status')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'worker_registrations' AND column_name = 'ktx') THEN
    CREATE INDEX IF NOT EXISTS idx_worker_registrations_status_ktx
      ON public.worker_registrations (status, ktx);
  END IF;

  IF to_regclass('public.worker_disciplines') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'worker_disciplines' AND column_name = 'status')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'worker_disciplines' AND column_name = 'created_at') THEN
    CREATE INDEX IF NOT EXISTS idx_worker_disciplines_status_created_desc
      ON public.worker_disciplines (status, created_at DESC);
  END IF;

  IF to_regclass('public.shift_handover_logs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'shift_handover_logs' AND column_name = 'shift_date')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'shift_handover_logs' AND column_name = 'created_at') THEN
    CREATE INDEX IF NOT EXISTS idx_shift_handover_logs_date_created_desc
      ON public.shift_handover_logs (shift_date DESC, created_at DESC);
  END IF;

  IF to_regclass('public.departed_workers') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'departed_workers' AND column_name = 'departed_at')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'departed_workers' AND column_name = 'restored_at') THEN
    CREATE INDEX IF NOT EXISTS idx_departed_workers_active_departed_desc
      ON public.departed_workers (departed_at DESC)
      WHERE restored_at IS NULL;
  END IF;
END;
$$;

-- 3. RPC: Aggregate attendance counts by session IDs (zero row download)
CREATE OR REPLACE FUNCTION public.count_attendance_by_sessions(
  p_session_ids UUID[]
)
RETURNS TABLE(session_id UUID, present_count BIGINT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RAISE EXCEPTION 'Chỉ nhân sự nội bộ mới được xem thống kê điểm danh.';
  END IF;

  IF p_session_ids IS NULL OR array_length(p_session_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT ar.session_id, COUNT(*)::BIGINT AS present_count
  FROM public.attendance_records ar
  WHERE ar.session_id = ANY(p_session_ids)
    AND ar.status IN ('present', 'excused')
  GROUP BY ar.session_id;
END;
$$;

REVOKE ALL ON FUNCTION public.count_attendance_by_sessions(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_attendance_by_sessions(UUID[]) TO authenticated;

-- 4. Upgrade public.run_database_retention_cleanup(...) with safe extended cleanup
-- Drop old 3-arg signature to prevent overload ambiguity for positional or named RPC calls.
DROP FUNCTION IF EXISTS public.run_database_retention_cleanup(INTEGER, INTEGER, BOOLEAN);

CREATE OR REPLACE FUNCTION public.run_database_retention_cleanup(
  p_audit_days INTEGER DEFAULT 180,
  p_processed_qr_days INTEGER DEFAULT 120,
  p_dry_run BOOLEAN DEFAULT FALSE,
  p_departed_days INTEGER DEFAULT 90,
  p_handover_days INTEGER DEFAULT 180,
  p_ticket_days INTEGER DEFAULT 180,
  p_attendance_days INTEGER DEFAULT 180,
  p_entry_log_days INTEGER DEFAULT 365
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
  v_departed_days INTEGER := GREATEST(30, COALESCE(p_departed_days, 90));
  v_handover_days INTEGER := GREATEST(60, COALESCE(p_handover_days, 180));
  v_ticket_days INTEGER := GREATEST(60, COALESCE(p_ticket_days, 180));
  v_attendance_days INTEGER := GREATEST(60, COALESCE(p_attendance_days, 180));
  v_entry_log_days INTEGER := GREATEST(180, COALESCE(p_entry_log_days, 365));

  v_audit_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_audit_days);
  v_qr_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_qr_days);
  v_res_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_res_days);
  v_departed_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_departed_days);
  v_handover_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_handover_days);
  v_ticket_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_ticket_days);
  v_attendance_cutoff DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE - v_attendance_days;
  v_entry_log_cutoff TIMESTAMPTZ := NOW() - make_interval(days => v_entry_log_days);

  v_audit_col TEXT := NULL;
  v_entry_col TEXT := NULL;
  v_reg_has_reviewed BOOLEAN := FALSE;
  v_co_has_reviewed BOOLEAN := FALSE;
  v_ticket_has_resolved BOOLEAN := FALSE;
  v_ticket_has_updated BOOLEAN := FALSE;
  v_departed_has_restored BOOLEAN := FALSE;

  v_audit_cnt INTEGER := 0;
  v_reg_cnt INTEGER := 0;
  v_co_cnt INTEGER := 0;
  v_res_cnt INTEGER := 0;
  v_departed_cnt INTEGER := 0;
  v_handover_cnt INTEGER := 0;
  v_ticket_cnt INTEGER := 0;
  v_attendance_cnt INTEGER := 0;
  v_entry_log_cnt INTEGER := 0;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được dọn gọn nhật ký & đơn cũ.';
  END IF;

  -- audit_logs (`timestamp` or `created_at`)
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

  -- worker_registrations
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

  -- checkout_requests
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

  -- bed_reservations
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

  -- departed_workers (restored records or departed older than p_departed_days)
  IF to_regclass('public.departed_workers') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'departed_workers' AND column_name = 'departed_at') THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'departed_workers'
        AND column_name = 'restored_at'
    ) INTO v_departed_has_restored;

    IF p_dry_run THEN
      IF v_departed_has_restored THEN
        SELECT COUNT(*)::INT INTO v_departed_cnt
        FROM public.departed_workers
        WHERE departed_at < v_departed_cutoff
           OR (restored_at IS NOT NULL AND restored_at < v_departed_cutoff);
      ELSE
        SELECT COUNT(*)::INT INTO v_departed_cnt
        FROM public.departed_workers
        WHERE departed_at < v_departed_cutoff;
      END IF;
    ELSE
      IF v_departed_has_restored THEN
        DELETE FROM public.departed_workers
        WHERE departed_at < v_departed_cutoff
           OR (restored_at IS NOT NULL AND restored_at < v_departed_cutoff);
      ELSE
        DELETE FROM public.departed_workers
        WHERE departed_at < v_departed_cutoff;
      END IF;
      GET DIAGNOSTICS v_departed_cnt = ROW_COUNT;
    END IF;
  END IF;

  -- shift_handover_logs (only acknowledged records older than p_handover_days)
  IF to_regclass('public.shift_handover_logs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'shift_handover_logs' AND column_name = 'status')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'shift_handover_logs' AND column_name = 'created_at') THEN
    IF p_dry_run THEN
      SELECT COUNT(*)::INT INTO v_handover_cnt
      FROM public.shift_handover_logs
      WHERE status = 'acknowledged'
        AND created_at < v_handover_cutoff;
    ELSE
      DELETE FROM public.shift_handover_logs
      WHERE status = 'acknowledged'
        AND created_at < v_handover_cutoff;
      GET DIAGNOSTICS v_handover_cnt = ROW_COUNT;
    END IF;
  END IF;

  -- maintenance_tickets (only resolved tickets older than p_ticket_days)
  IF to_regclass('public.maintenance_tickets') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'maintenance_tickets' AND column_name = 'status')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'maintenance_tickets' AND column_name = 'created_at') THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'maintenance_tickets' AND column_name = 'resolved_at'
    ) INTO v_ticket_has_resolved;
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'maintenance_tickets' AND column_name = 'updated_at'
    ) INTO v_ticket_has_updated;

    IF p_dry_run THEN
      IF v_ticket_has_resolved AND v_ticket_has_updated THEN
        SELECT COUNT(*)::INT INTO v_ticket_cnt
        FROM public.maintenance_tickets
        WHERE status = 'resolved'
          AND COALESCE(resolved_at, updated_at, created_at) < v_ticket_cutoff;
      ELSIF v_ticket_has_resolved THEN
        SELECT COUNT(*)::INT INTO v_ticket_cnt
        FROM public.maintenance_tickets
        WHERE status = 'resolved'
          AND COALESCE(resolved_at, created_at) < v_ticket_cutoff;
      ELSE
        SELECT COUNT(*)::INT INTO v_ticket_cnt
        FROM public.maintenance_tickets
        WHERE status = 'resolved'
          AND created_at < v_ticket_cutoff;
      END IF;
    ELSE
      IF v_ticket_has_resolved AND v_ticket_has_updated THEN
        DELETE FROM public.maintenance_tickets
        WHERE status = 'resolved'
          AND COALESCE(resolved_at, updated_at, created_at) < v_ticket_cutoff;
      ELSIF v_ticket_has_resolved THEN
        DELETE FROM public.maintenance_tickets
        WHERE status = 'resolved'
          AND COALESCE(resolved_at, created_at) < v_ticket_cutoff;
      ELSE
        DELETE FROM public.maintenance_tickets
        WHERE status = 'resolved'
          AND created_at < v_ticket_cutoff;
      END IF;
      GET DIAGNOSTICS v_ticket_cnt = ROW_COUNT;
    END IF;
  END IF;

  -- room_attendance_logs (older than p_attendance_days)
  IF to_regclass('public.room_attendance_logs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'room_attendance_logs' AND column_name = 'attendance_date') THEN
    IF p_dry_run THEN
      SELECT COUNT(*)::INT INTO v_attendance_cnt
      FROM public.room_attendance_logs
      WHERE attendance_date < v_attendance_cutoff;
    ELSE
      DELETE FROM public.room_attendance_logs
      WHERE attendance_date < v_attendance_cutoff;
      GET DIAGNOSTICS v_attendance_cnt = ROW_COUNT;
    END IF;
  END IF;

  -- worker_entry_log (`entered_at` or `created_at`)
  IF to_regclass('public.worker_entry_log') IS NOT NULL THEN
    SELECT c.column_name
      INTO v_entry_col
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = 'worker_entry_log'
      AND c.column_name IN ('entered_at', 'created_at')
    ORDER BY CASE WHEN c.column_name = 'entered_at' THEN 0 ELSE 1 END
    LIMIT 1;

    IF v_entry_col IS NOT NULL THEN
      IF p_dry_run THEN
        EXECUTE format(
          'SELECT COUNT(*)::INT FROM public.worker_entry_log WHERE %I < $1',
          v_entry_col
        ) INTO v_entry_log_cnt USING v_entry_log_cutoff;
      ELSE
        EXECUTE format(
          'DELETE FROM public.worker_entry_log WHERE %I < $1',
          v_entry_col
        ) USING v_entry_log_cutoff;
        GET DIAGNOSTICS v_entry_log_cnt = ROW_COUNT;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'dry_run', p_dry_run,
    'audit_days', v_audit_days,
    'processed_qr_days', v_qr_days,
    'departed_days', v_departed_days,
    'handover_days', v_handover_days,
    'ticket_days', v_ticket_days,
    'attendance_days', v_attendance_days,
    'entry_log_days', v_entry_log_days,
    'audit_logs_affected', v_audit_cnt,
    'registrations_affected', v_reg_cnt,
    'checkouts_affected', v_co_cnt,
    'reservations_affected', v_res_cnt,
    'departed_affected', v_departed_cnt,
    'handovers_affected', v_handover_cnt,
    'tickets_affected', v_ticket_cnt,
    'attendance_affected', v_attendance_cnt,
    'entry_logs_affected', v_entry_log_cnt,
    'total_affected',
      v_audit_cnt + v_reg_cnt + v_co_cnt + v_res_cnt +
      v_departed_cnt + v_handover_cnt + v_ticket_cnt +
      v_attendance_cnt + v_entry_log_cnt,
    'ran_at', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_retention_cleanup(
  INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_retention_cleanup(
  INTEGER, INTEGER, BOOLEAN, INTEGER, INTEGER, INTEGER, INTEGER, INTEGER
) TO authenticated;

NOTIFY pgrst, 'reload schema';
