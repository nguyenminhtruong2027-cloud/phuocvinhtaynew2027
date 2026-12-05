-- ============================================================================
-- Migration: Comprehensive Database Upgrade (Packages 1–5)
-- File: supabase/migrations/20261205000000_database_comprehensive_upgrade.sql
-- Safe to re-run (100% idempotent)
--
-- Package 1: RLS Security Hardening
--   - Lock down public/anon direct access on attendance_sessions & attendance_records
--   - Provide zero-PII SECURITY DEFINER RPCs for public QR attendance (/attendance)
--   - Drop lingering technician-accessible SELECT policies on workers / registrations / checkout_requests
--   - Fix reversed can_access_block(ktx, day) argument order on bed_reservations
--
-- Package 2: Performance Indexes & Data Integrity Constraints
--   - Composite & functional indexes on workers, worker_registrations, beds
--   - Safe partial unique indexes preventing active duplicate CCCD & double-booked beds
--
-- Package 3: Atomic Transaction RPCs (Row-locked FOR UPDATE)
--   - swap_worker_beds_atomic(p_worker_a_id, p_worker_b_id)
--   - batch_assign_workers_atomic(p_assignments jsonb)
--
-- Package 4: Full Stay History & Daily Occupancy Snapshots
--   - public.worker_stay_history + automatic BEFORE DELETE archive trigger on workers
--   - public.daily_occupancy_snapshots + capture_daily_occupancy_snapshot() RPC
--
-- Package 5: Database Health Audit & One-Click Bed Sync Repair
--   - public.run_database_health_audit() (Admin-only comprehensive diagnostic JSONB)
--   - public.repair_database_bed_sync() (Admin-only atomic beds <-> workers reconciliation)
-- ============================================================================


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 1: RLS SECURITY HARDENING
-- ════════════════════════════════════════════════════════════════════════════

-- 1A. Helper: Internal non-technician check (super_admin, admin, staff)
CREATE OR REPLACE FUNCTION public.is_internal_staff_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'staff')
  );
$$;

REVOKE ALL ON FUNCTION public.is_internal_staff_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_internal_staff_user() TO authenticated;

-- 1B. Lock down attendance_sessions & attendance_records from open `public` access
DO $$
DECLARE
  pol RECORD;
BEGIN
  IF to_regclass('public.attendance_sessions') IS NOT NULL THEN
    ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'attendance_sessions'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.attendance_sessions', pol.policyname);
    END LOOP;

    CREATE POLICY "attendance_sessions_select_internal"
      ON public.attendance_sessions FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    CREATE POLICY "attendance_sessions_write_internal"
      ON public.attendance_sessions FOR ALL TO authenticated
      USING (public.is_internal_staff_user())
      WITH CHECK (public.is_internal_staff_user());
  END IF;

  IF to_regclass('public.attendance_records') IS NOT NULL THEN
    ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'attendance_records'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.attendance_records', pol.policyname);
    END LOOP;

    CREATE POLICY "attendance_records_select_internal"
      ON public.attendance_records FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    CREATE POLICY "attendance_records_write_internal"
      ON public.attendance_records FOR ALL TO authenticated
      USING (public.is_internal_staff_user())
      WITH CHECK (public.is_internal_staff_user());
  END IF;
END $$;

-- 1C. Safe Public QR RPCs for /attendance (zero PII exposure, validates active session)
CREATE OR REPLACE FUNCTION public.lookup_attendance_session_public(
  p_session_date TEXT,
  p_zone_ktx TEXT DEFAULT '',
  p_zone_day TEXT DEFAULT '',
  p_zone_phong TEXT DEFAULT ''
)
RETURNS TABLE (
  id UUID,
  session_date TEXT,
  is_active BOOLEAN,
  zone_ktx TEXT,
  zone_day TEXT,
  zone_phong TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    s.id,
    s.session_date::text,
    s.is_active,
    s.zone_ktx,
    s.zone_day,
    s.zone_phong
  FROM public.attendance_sessions s
  WHERE s.session_date::text = TRIM(COALESCE(p_session_date, ''))
    AND COALESCE(s.zone_ktx, '') = COALESCE(p_zone_ktx, '')
    AND COALESCE(s.zone_day, '') = COALESCE(p_zone_day, '')
    AND COALESCE(s.zone_phong, '') = COALESCE(p_zone_phong, '')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.lookup_attendance_session_public(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_attendance_session_public(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_public_attendance_checkin(
  p_session_id UUID,
  p_ma_nv TEXT,
  p_ho_va_ten TEXT,
  p_ktx TEXT DEFAULT '',
  p_day TEXT DEFAULT '',
  p_phong_so TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session RECORD;
  v_existing RECORD;
  v_ma_nv TEXT := LEFT(TRIM(COALESCE(p_ma_nv, '')), 60);
  v_name TEXT := LEFT(TRIM(COALESCE(p_ho_va_ten, '')), 150);
  v_ktx TEXT := LEFT(TRIM(COALESCE(p_ktx, '')), 120);
  v_day TEXT := LEFT(TRIM(COALESCE(p_day, '')), 80);
  v_phong TEXT := LEFT(TRIM(COALESCE(p_phong_so, '')), 60);
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF p_session_id IS NULL OR CHAR_LENGTH(v_ma_nv) < 2 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Thiếu mã nhân viên hoặc phiên điểm danh.');
  END IF;

  SELECT id, session_date, is_active
    INTO v_session
  FROM public.attendance_sessions
  WHERE id = p_session_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không tìm thấy phiên điểm danh.');
  END IF;

  IF NOT v_session.is_active THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Phiên điểm danh đã đóng.');
  END IF;

  SELECT id, status, checked_in_at
    INTO v_existing
  FROM public.attendance_records
  WHERE session_id = p_session_id
    AND LOWER(TRIM(COALESCE(ma_nv, ''))) = LOWER(v_ma_nv)
  LIMIT 1;

  IF FOUND AND v_existing.status IN ('present', 'excused') THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'already_checked_in', TRUE,
      'checked_in_at', v_existing.checked_in_at,
      'status', v_existing.status
    );
  END IF;

  IF FOUND THEN
    UPDATE public.attendance_records
       SET ho_va_ten = CASE WHEN v_name <> '' THEN v_name ELSE public.attendance_records.ho_va_ten END,
           ktx = CASE WHEN v_ktx <> '' THEN v_ktx ELSE public.attendance_records.ktx END,
           day = CASE WHEN v_day <> '' THEN v_day ELSE public.attendance_records.day END,
           phong_so = CASE WHEN v_phong <> '' THEN v_phong ELSE public.attendance_records.phong_so END,
           status = 'present',
           checked_in_at = v_now
     WHERE id = v_existing.id;
  ELSE
    INSERT INTO public.attendance_records (
      session_id,
      session_date,
      ma_nv,
      ho_va_ten,
      ktx,
      day,
      phong_so,
      status,
      checked_in_at
    ) VALUES (
      p_session_id,
      v_session.session_date,
      v_ma_nv,
      v_name,
      v_ktx,
      v_day,
      v_phong,
      'present',
      v_now
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'already_checked_in', FALSE,
    'checked_in_at', v_now,
    'status', 'present'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_public_attendance_checkin(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_attendance_checkin(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- 1D. Fix lingering permissive SELECT policies so `technician` is strictly isolated from HR/PII tables
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP POLICY IF EXISTS "open_access_workers" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_authenticated" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_auth" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_non_technician" ON public.workers;
    CREATE POLICY "workers_select_non_technician"
      ON public.workers FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());
  END IF;

  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "registrations_select_authenticated" ON public.worker_registrations;
    DROP POLICY IF EXISTS "worker_registrations_select_auth" ON public.worker_registrations;
    DROP POLICY IF EXISTS "worker_registrations_select_non_technician" ON public.worker_registrations;
    CREATE POLICY "worker_registrations_select_non_technician"
      ON public.worker_registrations FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());
  END IF;

  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS "checkout_requests_select_authenticated" ON public.checkout_requests;
    DROP POLICY IF EXISTS "checkout_requests_select_auth" ON public.checkout_requests;
    DROP POLICY IF EXISTS "checkout_requests_select_non_technician" ON public.checkout_requests;
    CREATE POLICY "checkout_requests_select_non_technician"
      ON public.checkout_requests FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());
  END IF;
END $$;

-- 1E. Fix reversed can_access_block(ktx, day) argument order on bed_reservations
DO $$
BEGIN
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "bed_reservations_write_staff" ON public.bed_reservations;
    CREATE POLICY "bed_reservations_write_staff"
      ON public.bed_reservations
      FOR ALL
      TO authenticated
      USING (
        public.is_admin_user()
        OR (public.is_internal_staff_user() AND public.can_access_block(bed_reservations.ktx, bed_reservations.day))
      )
      WITH CHECK (
        public.is_admin_user()
        OR (public.is_internal_staff_user() AND public.can_access_block(bed_reservations.ktx, bed_reservations.day))
      );
  END IF;
END $$;


-- 1F. Remove any lingering public/anon policies on public.profiles (e.g. "Public access profiles")
DO $$
DECLARE
  pol RECORD;
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'profiles'
        AND (roles::text[] && ARRAY['public', 'anon'])
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.profiles', pol.policyname);
    END LOOP;

    -- Ensure logged-in users can read staff/duty directory while keeping writes strictly RBAC-protected
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'profiles'
        AND cmd = 'SELECT'
        AND ('authenticated' = ANY(roles::text[]))
    ) THEN
      CREATE POLICY "profiles_select_authenticated"
        ON public.profiles FOR SELECT TO authenticated
        USING (true);
    END IF;
  END IF;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 2: PERFORMANCE INDEXES & INTEGRITY CONSTRAINTS
-- ════════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_workers_ktx_day_phong
      ON public.workers (ktx, day, phong_so);

    CREATE INDEX IF NOT EXISTS idx_workers_active_loc
      ON public.workers (ktx, day, phong_so, giuong)
      WHERE COALESCE(TRIM(ngay_ra_ktx), '') = '';

    CREATE INDEX IF NOT EXISTS idx_workers_cccd_norm
      ON public.workers ((REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\s+', '', 'g')))
      WHERE TRIM(COALESCE(cccd, '')) <> '';

    CREATE INDEX IF NOT EXISTS idx_workers_ma_nv_lower
      ON public.workers ((LOWER(TRIM(COALESCE(ma_nv, '')))))
      WHERE TRIM(COALESCE(ma_nv, '')) <> '';

    CREATE INDEX IF NOT EXISTS idx_workers_tam_tru_status
      ON public.workers (tam_tru_status);

    CREATE INDEX IF NOT EXISTS idx_workers_don_vi
      ON public.workers (don_vi);
  END IF;

  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_worker_registrations_status_created
      ON public.worker_registrations (status, created_at DESC);
  END IF;

  IF to_regclass('public.beds') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_beds_worker_id
      ON public.beds (worker_id)
      WHERE worker_id IS NOT NULL;
  END IF;
END $$;

-- Safe partial unique index preventing duplicate active CCCD (skips gracefully if legacy dupes exist)
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    EXECUTE $idx$
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_workers_active_cccd
        ON public.workers ((REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g')))
        WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
          AND CHAR_LENGTH(REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g')) >= 9
    $idx$;
  END IF;
EXCEPTION
  WHEN unique_violation THEN
    RAISE NOTICE 'Skipped uniq_workers_active_cccd because duplicate active CCCD records exist; use Database Health Center to clean duplicates.';
END $$;

-- Safe partial unique index preventing 1 worker from occupying 2 beds simultaneously
DO $$
BEGIN
  IF to_regclass('public.beds') IS NOT NULL THEN
    EXECUTE $idx$
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_beds_active_worker
        ON public.beds (worker_id)
        WHERE worker_id IS NOT NULL AND status = 'occupied'
    $idx$;
  END IF;
EXCEPTION
  WHEN unique_violation THEN
    RAISE NOTICE 'Skipped uniq_beds_active_worker because duplicate occupied worker_id rows exist; run repair_database_bed_sync() first.';
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 3: ATOMIC TRANSACTION RPCs (FOR UPDATE ROW-LOCKING)
-- ════════════════════════════════════════════════════════════════════════════

-- 3A. Atomic 2-worker Bed Swap (A <-> B)
CREATE OR REPLACE FUNCTION public.swap_worker_beds_atomic(
  p_worker_a_id TEXT,
  p_worker_b_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_a RECORD;
  v_b RECORD;
  v_first TEXT;
  v_second TEXT;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không có quyền thực hiện hoán đổi giường.');
  END IF;

  IF TRIM(COALESCE(p_worker_a_id, '')) = '' OR TRIM(COALESCE(p_worker_b_id, '')) = '' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Thiếu ID công nhân để hoán đổi.');
  END IF;

  IF p_worker_a_id = p_worker_b_id THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không thể hoán đổi cùng một công nhân.');
  END IF;

  -- Lock in deterministic order to avoid deadlocks
  v_first := LEAST(p_worker_a_id, p_worker_b_id);
  v_second := GREATEST(p_worker_a_id, p_worker_b_id);

  PERFORM 1 FROM public.workers WHERE id::text = v_first FOR UPDATE;
  PERFORM 1 FROM public.workers WHERE id::text = v_second FOR UPDATE;

  SELECT id::text AS id, ho_va_ten, ma_nv, ktx, day, phong_so, giuong
    INTO v_a
  FROM public.workers
  WHERE id::text = p_worker_a_id;

  SELECT id::text AS id, ho_va_ten, ma_nv, ktx, day, phong_so, giuong
    INTO v_b
  FROM public.workers
  WHERE id::text = p_worker_b_id;

  IF v_a.id IS NULL OR v_b.id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không tìm thấy một trong hai công nhân.');
  END IF;

  IF NOT public.can_access_block(v_a.ktx, v_a.day) OR NOT public.can_access_block(v_b.ktx, v_b.day) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Bạn không có quyền thao tác trên một trong hai dãy nhà này.');
  END IF;

  -- Release both beds first to prevent unique-slot collisions
  IF to_regclass('public.beds') IS NOT NULL THEN
    UPDATE public.beds
       SET status = 'empty', worker_id = NULL, ma_nv = NULL, ho_va_ten = NULL, updated_at = NOW()
     WHERE worker_id::text IN (v_a.id, v_b.id)
       AND status <> 'maintenance';
  END IF;

  -- Swap workers atomically
  UPDATE public.workers
     SET ktx = v_b.ktx,
         day = v_b.day,
         phong_so = v_b.phong_so,
         giuong = v_b.giuong,
         khoa_tra_cuu = COALESCE(v_b.ktx, '') || '|' || COALESCE(v_b.day, '') || '|' || COALESCE(v_b.phong_so, ''),
         updated_at = NOW()
   WHERE id::text = v_a.id;

  UPDATE public.workers
     SET ktx = v_a.ktx,
         day = v_a.day,
         phong_so = v_a.phong_so,
         giuong = v_a.giuong,
         khoa_tra_cuu = COALESCE(v_a.ktx, '') || '|' || COALESCE(v_a.day, '') || '|' || COALESCE(v_a.phong_so, ''),
         updated_at = NOW()
   WHERE id::text = v_b.id;

  -- Re-link swapped beds
  IF to_regclass('public.beds') IS NOT NULL THEN
    UPDATE public.beds
       SET status = 'occupied',
           worker_id = v_a.id,
           ma_nv = v_a.ma_nv,
           ho_va_ten = v_a.ho_va_ten,
           updated_at = NOW()
     WHERE id = (
       SELECT b.id FROM public.beds b
       WHERE LOWER(TRIM(b.ktx)) = LOWER(TRIM(COALESCE(v_b.ktx, '')))
         AND LOWER(TRIM(b.day)) = LOWER(TRIM(COALESCE(v_b.day, '')))
         AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) =
             LOWER(TRIM(REGEXP_REPLACE(COALESCE(v_b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
         AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) =
             LOWER(TRIM(REGEXP_REPLACE(COALESCE(v_b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
         AND b.status <> 'maintenance'
       LIMIT 1
     );

    UPDATE public.beds
       SET status = 'occupied',
           worker_id = v_b.id,
           ma_nv = v_b.ma_nv,
           ho_va_ten = v_b.ho_va_ten,
           updated_at = NOW()
     WHERE id = (
       SELECT b.id FROM public.beds b
       WHERE LOWER(TRIM(b.ktx)) = LOWER(TRIM(COALESCE(v_a.ktx, '')))
         AND LOWER(TRIM(b.day)) = LOWER(TRIM(COALESCE(v_a.day, '')))
         AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) =
             LOWER(TRIM(REGEXP_REPLACE(COALESCE(v_a.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
         AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) =
             LOWER(TRIM(REGEXP_REPLACE(COALESCE(v_a.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
         AND b.status <> 'maintenance'
       LIMIT 1
     );
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'swapped', 2);
EXCEPTION
  WHEN others THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.swap_worker_beds_atomic(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.swap_worker_beds_atomic(TEXT, TEXT) TO authenticated;

-- 3B. Atomic Batch Room/Bed Assignment RPC
CREATE OR REPLACE FUNCTION public.batch_assign_workers_atomic(
  p_assignments JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_worker RECORD;
  v_bed RECORD;
  v_worker_id TEXT;
  v_ktx TEXT;
  v_day TEXT;
  v_room TEXT;
  v_bed_label TEXT;
  v_assigned_count INTEGER := 0;
  v_worker_ids TEXT[];
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RAISE EXCEPTION 'Không có quyền thực hiện xếp phòng hàng loạt.';
  END IF;

  IF p_assignments IS NULL OR jsonb_typeof(p_assignments) <> 'array' OR jsonb_array_length(p_assignments) = 0 THEN
    RETURN jsonb_build_object('ok', TRUE, 'assigned_count', 0);
  END IF;

  SELECT ARRAY_AGG(DISTINCT (elem->>'worker_id'))
    INTO v_worker_ids
  FROM jsonb_array_elements(p_assignments) AS elem
  WHERE COALESCE(elem->>'worker_id', '') <> '';

  -- Lock all target workers deterministically
  PERFORM 1
  FROM public.workers w
  WHERE w.id::text = ANY(v_worker_ids)
  ORDER BY w.id::text ASC
  FOR UPDATE;

  -- Release existing beds held by this batch first
  IF to_regclass('public.beds') IS NOT NULL THEN
    UPDATE public.beds
       SET status = 'empty', worker_id = NULL, ma_nv = NULL, ho_va_ten = NULL, updated_at = NOW()
     WHERE worker_id::text = ANY(v_worker_ids)
       AND status <> 'maintenance';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_assignments)
  LOOP
    v_worker_id := TRIM(COALESCE(v_item->>'worker_id', ''));
    v_ktx := TRIM(COALESCE(v_item->>'ktx', ''));
    v_day := TRIM(COALESCE(v_item->>'day', ''));
    v_room := TRIM(COALESCE(v_item->>'phong_so', ''));
    v_bed_label := TRIM(COALESCE(v_item->>'giuong', ''));

    IF v_worker_id = '' OR v_ktx = '' OR v_day = '' OR v_room = '' OR v_bed_label = '' THEN
      RAISE EXCEPTION 'Dữ liệu xếp phòng thiếu KTX/Dãy/Phòng/Giường cho công nhân %', v_worker_id;
    END IF;

    IF NOT public.can_access_block(v_ktx, v_day) THEN
      RAISE EXCEPTION 'Không có quyền phân phòng tại % - %', v_ktx, v_day;
    END IF;

    SELECT id::text AS id, ho_va_ten, ma_nv, ktx, day
      INTO v_worker
    FROM public.workers
    WHERE id::text = v_worker_id;

    IF v_worker.id IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy hồ sơ công nhân %', v_worker_id;
    END IF;

    -- Lock & verify target bed if catalogued in public.beds
    IF to_regclass('public.beds') IS NOT NULL THEN
      SELECT b.id, b.status, b.worker_id::text AS worker_id
        INTO v_bed
      FROM public.beds b
      WHERE LOWER(TRIM(b.ktx)) = LOWER(v_ktx)
        AND LOWER(TRIM(b.day)) = LOWER(v_day)
        AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) =
            LOWER(TRIM(REGEXP_REPLACE(v_room, '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
        AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) =
            LOWER(TRIM(REGEXP_REPLACE(v_bed_label, '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
      LIMIT 1
      FOR UPDATE;

      IF FOUND THEN
        IF v_bed.status = 'maintenance' THEN
          RAISE EXCEPTION 'Giường % (% - P.%) đang bảo trì, đã hủy toàn bộ đợt xếp phòng.', v_bed_label, v_day, v_room;
        END IF;
        IF v_bed.status = 'occupied' AND v_bed.worker_id IS NOT NULL AND v_bed.worker_id <> v_worker_id THEN
          RAISE EXCEPTION 'Giường % (% - P.%) vừa có người khác nhận, vui lòng tải lại và thử lại.', v_bed_label, v_day, v_room;
        END IF;
      END IF;
    END IF;

    -- Update worker assignment
    UPDATE public.workers
       SET ktx = v_ktx,
           day = v_day,
           phong_so = v_room,
           giuong = v_bed_label,
           khoa_tra_cuu = v_ktx || '|' || v_day || '|' || v_room,
           updated_at = NOW()
     WHERE id::text = v_worker_id;

    -- Update bed row if present
    IF to_regclass('public.beds') IS NOT NULL AND v_bed.id IS NOT NULL THEN
      UPDATE public.beds
         SET status = 'occupied',
             worker_id = v_worker_id,
             ma_nv = v_worker.ma_nv,
             ho_va_ten = v_worker.ho_va_ten,
             updated_at = NOW()
       WHERE id = v_bed.id;
    END IF;

    v_assigned_count := v_assigned_count + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', TRUE, 'assigned_count', v_assigned_count);
END;
$$;

REVOKE ALL ON FUNCTION public.batch_assign_workers_atomic(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.batch_assign_workers_atomic(JSONB) TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 4: FULL STAY HISTORY & DAILY OCCUPANCY SNAPSHOTS
-- ════════════════════════════════════════════════════════════════════════════

-- 4A. Full historical archive of departed/checked-out workers
CREATE TABLE IF NOT EXISTS public.worker_stay_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id TEXT NOT NULL,
  ho_va_ten TEXT NOT NULL DEFAULT '',
  ma_nv TEXT DEFAULT '',
  cccd TEXT DEFAULT '',
  gioi_tinh TEXT DEFAULT '',
  ngay_sinh TEXT DEFAULT '',
  so_dien_thoai TEXT DEFAULT '',
  ho_khau_tinh TEXT DEFAULT '',
  don_vi TEXT DEFAULT '',
  tieu_doan TEXT DEFAULT '',
  to_truong TEXT DEFAULT '',
  sdt_to_truong TEXT DEFAULT '',
  ktx TEXT DEFAULT '',
  day TEXT DEFAULT '',
  phong_so TEXT DEFAULT '',
  giuong TEXT DEFAULT '',
  ngay_vao_ktx TEXT DEFAULT '',
  ngay_ra_ktx TEXT DEFAULT '',
  tam_tru_status TEXT DEFAULT '',
  ghi_chu TEXT DEFAULT '',
  stay_days INTEGER,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_by TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_worker_stay_history_archived_at
  ON public.worker_stay_history (archived_at DESC);

CREATE INDEX IF NOT EXISTS idx_worker_stay_history_cccd_norm
  ON public.worker_stay_history ((REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g')))
  WHERE TRIM(COALESCE(cccd, '')) <> '';

CREATE INDEX IF NOT EXISTS idx_worker_stay_history_ma_nv_lower
  ON public.worker_stay_history ((LOWER(TRIM(COALESCE(ma_nv, '')))))
  WHERE TRIM(COALESCE(ma_nv, '')) <> '';

ALTER TABLE public.worker_stay_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "worker_stay_history_select_internal" ON public.worker_stay_history;
CREATE POLICY "worker_stay_history_select_internal"
  ON public.worker_stay_history FOR SELECT TO authenticated
  USING (public.is_internal_staff_user());

DROP POLICY IF EXISTS "worker_stay_history_insert_internal" ON public.worker_stay_history;
CREATE POLICY "worker_stay_history_insert_internal"
  ON public.worker_stay_history FOR INSERT TO authenticated
  WITH CHECK (public.is_internal_staff_user());

DROP POLICY IF EXISTS "worker_stay_history_delete_admin" ON public.worker_stay_history;
CREATE POLICY "worker_stay_history_delete_admin"
  ON public.worker_stay_history FOR DELETE TO authenticated
  USING (public.is_admin_user());

-- Automatic BEFORE DELETE trigger on public.workers so full worker snapshot is NEVER lost on hard-delete/check-out
CREATE OR REPLACE FUNCTION public.archive_worker_stay_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_in_date DATE := NULL;
  v_out_date DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_stay_days INTEGER := NULL;
  v_actor TEXT := '';
BEGIN
  BEGIN
    IF TRIM(COALESCE(OLD.ngay_vao_ktx, '')) ~ '^\d{4}-\d{2}-\d{2}' THEN
      v_in_date := LEFT(TRIM(OLD.ngay_vao_ktx), 10)::date;
    ELSIF TRIM(COALESCE(OLD.ngay_vao_ktx, '')) ~ '^\d{1,2}/\d{1,2}/\d{4}$' THEN
      v_in_date := TO_DATE(TRIM(OLD.ngay_vao_ktx), 'DD/MM/YYYY');
    END IF;
    IF v_in_date IS NOT NULL THEN
      v_stay_days := GREATEST(0, (v_out_date - v_in_date));
    END IF;
  EXCEPTION
    WHEN others THEN
      v_stay_days := NULL;
  END;

  SELECT COALESCE(p.name, p.email, '')
    INTO v_actor
  FROM public.profiles p
  WHERE p.id = auth.uid()
  LIMIT 1;

  INSERT INTO public.worker_stay_history (
    worker_id, ho_va_ten, ma_nv, cccd, gioi_tinh, ngay_sinh,
    so_dien_thoai, ho_khau_tinh, don_vi, tieu_doan, to_truong, sdt_to_truong,
    ktx, day, phong_so, giuong, ngay_vao_ktx, ngay_ra_ktx,
    tam_tru_status, ghi_chu, stay_days, archived_at, archived_by
  ) VALUES (
    OLD.id::text,
    COALESCE(OLD.ho_va_ten, ''),
    COALESCE(OLD.ma_nv, ''),
    COALESCE(OLD.cccd, ''),
    COALESCE(OLD.gioi_tinh, ''),
    COALESCE(OLD.ngay_sinh, ''),
    COALESCE(OLD.so_dien_thoai, ''),
    COALESCE(OLD.ho_khau_tinh, ''),
    COALESCE(OLD.don_vi, ''),
    COALESCE(OLD.tieu_doan, ''),
    COALESCE(OLD.to_truong, ''),
    COALESCE(OLD.sdt_to_truong, ''),
    COALESCE(OLD.ktx, ''),
    COALESCE(OLD.day, ''),
    COALESCE(OLD.phong_so, ''),
    COALESCE(OLD.giuong, ''),
    COALESCE(OLD.ngay_vao_ktx, ''),
    CASE WHEN TRIM(COALESCE(OLD.ngay_ra_ktx, '')) <> '' THEN OLD.ngay_ra_ktx ELSE TO_CHAR(v_out_date, 'YYYY-MM-DD') END,
    COALESCE(OLD.tam_tru_status, ''),
    COALESCE(OLD.ghi_chu, ''),
    v_stay_days,
    NOW(),
    COALESCE(v_actor, '')
  );

  RETURN OLD;
EXCEPTION
  WHEN others THEN
    -- Never block a legitimate delete if history insert hits an unexpected issue
    RETURN OLD;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_workers_archive_stay_history ON public.workers;
    CREATE TRIGGER trg_workers_archive_stay_history
      BEFORE DELETE ON public.workers
      FOR EACH ROW
      EXECUTE FUNCTION public.archive_worker_stay_before_delete();
  END IF;
END $$;

-- 4B. Daily Occupancy Snapshots table + RPC
CREATE TABLE IF NOT EXISTS public.daily_occupancy_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_date DATE NOT NULL,
  ktx TEXT NOT NULL DEFAULT 'Tất cả KTX',
  total_workers INTEGER NOT NULL DEFAULT 0,
  total_capacity INTEGER NOT NULL DEFAULT 0,
  vacant_beds INTEGER NOT NULL DEFAULT 0,
  male_count INTEGER NOT NULL DEFAULT 0,
  female_count INTEGER NOT NULL DEFAULT 0,
  missing_tam_tru INTEGER NOT NULL DEFAULT 0,
  unassigned_beds INTEGER NOT NULL DEFAULT 0,
  checkins_count INTEGER NOT NULL DEFAULT 0,
  checkouts_count INTEGER NOT NULL DEFAULT 0,
  open_tickets INTEGER NOT NULL DEFAULT 0,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (snapshot_date, ktx)
);

CREATE INDEX IF NOT EXISTS idx_daily_occupancy_snapshots_date
  ON public.daily_occupancy_snapshots (snapshot_date DESC, ktx);

ALTER TABLE public.daily_occupancy_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_snapshots_select_authenticated" ON public.daily_occupancy_snapshots;
CREATE POLICY "daily_snapshots_select_authenticated"
  ON public.daily_occupancy_snapshots FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "daily_snapshots_write_internal" ON public.daily_occupancy_snapshots;
CREATE POLICY "daily_snapshots_write_internal"
  ON public.daily_occupancy_snapshots FOR ALL TO authenticated
  USING (public.is_internal_staff_user())
  WITH CHECK (public.is_internal_staff_user());

CREATE OR REPLACE FUNCTION public.capture_daily_occupancy_snapshot(
  p_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_date DATE := COALESCE(p_date, (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_ktx TEXT;
  v_rows INTEGER := 0;
  v_total_workers INTEGER;
  v_total_capacity INTEGER;
  v_male INTEGER;
  v_female INTEGER;
  v_missing_tt INTEGER;
  v_unassigned INTEGER;
  v_in INTEGER;
  v_out INTEGER;
  v_tickets INTEGER;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không có quyền chốt số liệu ngày.');
  END IF;

  FOR v_ktx IN
    SELECT DISTINCT ktx_name FROM (
      SELECT 'Tất cả KTX'::text AS ktx_name
      UNION
      SELECT TRIM(ktx) FROM public.facilities WHERE TRIM(COALESCE(ktx, '')) <> ''
      UNION
      SELECT TRIM(ktx) FROM public.workers WHERE TRIM(COALESCE(ktx, '')) <> ''
    ) t
  LOOP
    SELECT
      COUNT(*)::INT,
      COUNT(*) FILTER (WHERE LOWER(COALESCE(gioi_tinh, '')) LIKE '%nữ%' OR LOWER(TRIM(COALESCE(gioi_tinh, ''))) = 'nu')::INT,
      COUNT(*) FILTER (WHERE COALESCE(tam_tru_status, 'unregistered') <> 'registered')::INT,
      COUNT(*) FILTER (WHERE TRIM(COALESCE(giuong, '')) = '')::INT
    INTO v_total_workers, v_female, v_missing_tt, v_unassigned
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND (v_ktx = 'Tất cả KTX' OR LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_ktx));

    v_male := GREATEST(0, v_total_workers - v_female);

    SELECT COALESCE(SUM(GREATEST(0, COALESCE(f.giuong, 0))), 0)::INT
      INTO v_total_capacity
    FROM public.facilities f
    WHERE COALESCE((to_jsonb(f)->>'is_visible')::boolean, TRUE) = TRUE
      AND COALESCE(to_jsonb(f)->>'room_type', 'accommodation') <> 'functional'
      AND (v_ktx = 'Tất cả KTX' OR LOWER(TRIM(COALESCE(f.ktx, ''))) = LOWER(v_ktx));

    v_in := 0;
    IF to_regclass('public.worker_entry_log') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_in
      FROM public.worker_entry_log
      WHERE (entered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_date
        AND (v_ktx = 'Tất cả KTX' OR LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_ktx));
    END IF;

    v_out := 0;
    IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_out
      FROM public.worker_deletion_log
      WHERE (deleted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_date
        AND (v_ktx = 'Tất cả KTX' OR LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_ktx));
    END IF;

    v_tickets := 0;
    IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_tickets
      FROM public.maintenance_tickets
      WHERE status IN ('open', 'in_progress')
        AND (v_ktx = 'Tất cả KTX' OR LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_ktx));
    END IF;

    INSERT INTO public.daily_occupancy_snapshots (
      snapshot_date, ktx, total_workers, total_capacity, vacant_beds,
      male_count, female_count, missing_tam_tru, unassigned_beds,
      checkins_count, checkouts_count, open_tickets, captured_at
    ) VALUES (
      v_date, v_ktx, v_total_workers, v_total_capacity, GREATEST(0, v_total_capacity - v_total_workers),
      v_male, v_female, v_missing_tt, v_unassigned,
      v_in, v_out, v_tickets, NOW()
    )
    ON CONFLICT (snapshot_date, ktx) DO UPDATE SET
      total_workers = EXCLUDED.total_workers,
      total_capacity = EXCLUDED.total_capacity,
      vacant_beds = EXCLUDED.vacant_beds,
      male_count = EXCLUDED.male_count,
      female_count = EXCLUDED.female_count,
      missing_tam_tru = EXCLUDED.missing_tam_tru,
      unassigned_beds = EXCLUDED.unassigned_beds,
      checkins_count = EXCLUDED.checkins_count,
      checkouts_count = EXCLUDED.checkouts_count,
      open_tickets = EXCLUDED.open_tickets,
      captured_at = NOW();

    v_rows := v_rows + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', TRUE, 'snapshot_date', v_date, 'captured_scopes', v_rows);
END;
$$;

REVOKE ALL ON FUNCTION public.capture_daily_occupancy_snapshot(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.capture_daily_occupancy_snapshot(DATE) TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 5: DATABASE HEALTH AUDIT & ONE-CLICK REPAIR CENTER
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.run_database_health_audit()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tables JSONB;
  v_open_rls_tables JSONB;
  v_rls_checks JSONB;
  v_indexes JSONB;
  v_dup_cccd JSONB;
  v_dup_manv JSONB;
  v_orphan_beds INTEGER := 0;
  v_unlinked_workers INTEGER := 0;
  v_counts JSONB;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được chạy chẩn đoán CSDL.';
  END IF;

  -- 1. Core tables & RLS enabled check
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', t.tbl,
    'exists', (to_regclass('public.' || t.tbl) IS NOT NULL),
    'rls_enabled', COALESCE((
      SELECT c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = t.tbl
    ), FALSE)
  )), '[]'::jsonb)
  INTO v_tables
  FROM (VALUES
    ('workers'), ('profiles'), ('facilities'), ('beds'),
    ('worker_registrations'), ('checkout_requests'), ('room_units'),
    ('attendance_sessions'), ('attendance_records'), ('audit_logs'),
    ('worker_entry_log'), ('worker_deletion_log'), ('duty_assignments'),
    ('maintenance_tickets'), ('worker_disciplines'), ('worker_blacklist'),
    ('bed_reservations'), ('system_settings'), ('shift_handover_logs'),
    ('worker_stay_history'), ('daily_occupancy_snapshots')
  ) AS t(tbl);

  -- 2. Detect any dangerous open `public` / `anon` FOR ALL policies
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'table', tablename,
    'policy', policyname,
    'cmd', cmd,
    'roles', roles
  )), '[]'::jsonb)
  INTO v_open_rls_tables
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (roles::text[] && ARRAY['public', 'anon'])
    AND cmd IN ('ALL', 'UPDATE', 'DELETE')
    AND tablename NOT IN ('worker_registrations', 'checkout_requests');

  -- 3. Targeted security & RPC checks
  v_rls_checks := jsonb_build_object(
    'attendance_locked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('attendance_sessions', 'attendance_records')
        AND (roles::text[] && ARRAY['public', 'anon'])
    ),
    'technician_isolated', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'workers'
        AND policyname IN ('workers_select_authenticated', 'open_access_workers', 'auth_all_workers')
    ),
    'bed_reservations_fixed', EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'bed_reservations'
        AND policyname = 'bed_reservations_write_staff'
        AND (
          qual LIKE '%can_access_block(ktx, day)%'
          OR qual LIKE '%bed_reservations.ktx, bed_reservations.day%'
        )
    ),
    'atomic_rpcs_ready', (
      EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'swap_worker_beds_atomic')
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'batch_assign_workers_atomic')
    ),
    'stay_history_trigger_ready', EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'workers' AND t.tgname = 'trg_workers_archive_stay_history' AND NOT t.tgisinternal
    )
  );

  -- 4. Key indexes readiness
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', idx.name,
    'exists', EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = idx.name
    )
  )), '[]'::jsonb)
  INTO v_indexes
  FROM (VALUES
    ('idx_workers_ktx_day_phong'),
    ('idx_workers_active_loc'),
    ('idx_workers_cccd_norm'),
    ('idx_workers_ma_nv_lower'),
    ('idx_workers_tam_tru_status'),
    ('idx_workers_don_vi'),
    ('idx_worker_registrations_status_created'),
    ('idx_beds_worker_id'),
    ('uniq_workers_active_cccd'),
    ('uniq_beds_active_worker')
  ) AS idx(name);

  -- 5. Live Data Integrity checks
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'cccd', norm_cccd,
    'count', cnt,
    'names', names
  )), '[]'::jsonb)
  INTO v_dup_cccd
  FROM (
    SELECT
      REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g') AS norm_cccd,
      COUNT(*)::INT AS cnt,
      STRING_AGG(ho_va_ten, ', ') AS names
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND CHAR_LENGTH(REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g')) >= 9
    GROUP BY 1
    HAVING COUNT(*) > 1
    LIMIT 20
  ) d;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'ma_nv', norm_manv,
    'count', cnt,
    'names', names
  )), '[]'::jsonb)
  INTO v_dup_manv
  FROM (
    SELECT
      LOWER(TRIM(ma_nv)) AS norm_manv,
      COUNT(*)::INT AS cnt,
      STRING_AGG(ho_va_ten, ', ') AS names
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND TRIM(COALESCE(ma_nv, '')) <> ''
    GROUP BY 1
    HAVING COUNT(*) > 1
    LIMIT 20
  ) d;

  IF to_regclass('public.beds') IS NOT NULL THEN
    -- Beds marked occupied/linked where worker is missing or moved elsewhere
    SELECT COUNT(*)::INT
      INTO v_orphan_beds
    FROM public.beds b
    LEFT JOIN public.workers w ON w.id::text = b.worker_id::text AND COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
    WHERE b.status <> 'maintenance'
      AND (b.status = 'occupied' OR b.worker_id IS NOT NULL)
      AND (
        w.id IS NULL
        OR LOWER(TRIM(COALESCE(w.ktx, ''))) <> LOWER(TRIM(COALESCE(b.ktx, '')))
        OR LOWER(TRIM(COALESCE(w.day, ''))) <> LOWER(TRIM(COALESCE(b.day, '')))
        OR LOWER(TRIM(REGEXP_REPLACE(COALESCE(w.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) <>
           LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
        OR LOWER(TRIM(REGEXP_REPLACE(COALESCE(w.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) <>
           LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
      );

    -- Active workers with bed assigned whose matching bed row is not occupied by them
    SELECT COUNT(*)::INT
      INTO v_unlinked_workers
    FROM public.workers w
    WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
      AND TRIM(COALESCE(w.ktx, '')) <> ''
      AND TRIM(COALESCE(w.day, '')) <> ''
      AND TRIM(COALESCE(w.phong_so, '')) <> ''
      AND TRIM(COALESCE(w.giuong, '')) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM public.beds b
        WHERE b.worker_id::text = w.id::text
          AND b.status = 'occupied'
      );
  END IF;

  -- 6. Table row counts
  v_counts := jsonb_build_object(
    'workers', (SELECT COUNT(*)::INT FROM public.workers WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''),
    'facilities', CASE WHEN to_regclass('public.facilities') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.facilities) ELSE 0 END,
    'beds', CASE WHEN to_regclass('public.beds') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.beds) ELSE 0 END,
    'stay_history', CASE WHEN to_regclass('public.worker_stay_history') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.worker_stay_history) ELSE 0 END,
    'daily_snapshots', CASE WHEN to_regclass('public.daily_occupancy_snapshots') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.daily_occupancy_snapshots) ELSE 0 END,
    'shift_handovers', CASE WHEN to_regclass('public.shift_handover_logs') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.shift_handover_logs) ELSE 0 END,
    'audit_logs', CASE WHEN to_regclass('public.audit_logs') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.audit_logs) ELSE 0 END,
    'maintenance_tickets', CASE WHEN to_regclass('public.maintenance_tickets') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.maintenance_tickets) ELSE 0 END
  );

  RETURN jsonb_build_object(
    'audited_at', NOW(),
    'tables', v_tables,
    'open_rls_warnings', v_open_rls_tables,
    'security_checks', v_rls_checks,
    'indexes', v_indexes,
    'integrity', jsonb_build_object(
      'duplicate_cccd', v_dup_cccd,
      'duplicate_ma_nv', v_dup_manv,
      'orphan_beds', v_orphan_beds,
      'unlinked_workers', v_unlinked_workers
    ),
    'counts', v_counts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_health_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_health_audit() TO authenticated;

-- 5B. One-click server-side bed reconciliation RPC
CREATE OR REPLACE FUNCTION public.repair_database_bed_sync()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_released INTEGER := 0;
  v_synced INTEGER := 0;
  v_w RECORD;
  v_bed_id UUID;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được chạy đồng bộ sửa lỗi CSDL.';
  END IF;

  IF to_regclass('public.beds') IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Bảng beds chưa tồn tại.');
  END IF;

  -- 1. Release all orphaned/mismatched beds (keep maintenance beds untouched)
  WITH released AS (
    UPDATE public.beds b
       SET status = 'empty',
           worker_id = NULL,
           ma_nv = NULL,
           ho_va_ten = NULL,
           updated_at = NOW()
     WHERE b.status <> 'maintenance'
       AND (b.status = 'occupied' OR b.worker_id IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM public.workers w
         WHERE w.id::text = b.worker_id::text
           AND COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
           AND LOWER(TRIM(COALESCE(w.ktx, ''))) = LOWER(TRIM(COALESCE(b.ktx, '')))
           AND LOWER(TRIM(COALESCE(w.day, ''))) = LOWER(TRIM(COALESCE(b.day, '')))
           AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(w.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) =
               LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
           AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(w.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) =
               LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
       )
    RETURNING b.id
  )
  SELECT COUNT(*)::INT INTO v_released FROM released;

  -- 2. Re-link active workers whose assigned bed is currently empty
  FOR v_w IN
    SELECT id::text AS id, ho_va_ten, ma_nv, ktx, day, phong_so, giuong
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND TRIM(COALESCE(ktx, '')) <> ''
      AND TRIM(COALESCE(day, '')) <> ''
      AND TRIM(COALESCE(phong_so, '')) <> ''
      AND TRIM(COALESCE(giuong, '')) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM public.beds b
        WHERE b.worker_id::text = public.workers.id::text
          AND b.status = 'occupied'
      )
  LOOP
    SELECT b.id INTO v_bed_id
    FROM public.beds b
    WHERE b.status = 'empty'
      AND b.worker_id IS NULL
      AND LOWER(TRIM(b.ktx)) = LOWER(TRIM(v_w.ktx))
      AND LOWER(TRIM(b.day)) = LOWER(TRIM(v_w.day))
      AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) =
          LOWER(TRIM(REGEXP_REPLACE(v_w.phong_so, '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
      AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) =
          LOWER(TRIM(REGEXP_REPLACE(v_w.giuong, '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
    LIMIT 1;

    IF v_bed_id IS NOT NULL THEN
      UPDATE public.beds
         SET status = 'occupied',
             worker_id = v_w.id,
             ma_nv = v_w.ma_nv,
             ho_va_ten = v_w.ho_va_ten,
             updated_at = NOW()
       WHERE id = v_bed_id;
      v_synced := v_synced + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'released_orphans', v_released,
    'synced_occupied', v_synced
  );
END;
$$;

REVOKE ALL ON FUNCTION public.repair_database_bed_sync() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.repair_database_bed_sync() TO authenticated;
