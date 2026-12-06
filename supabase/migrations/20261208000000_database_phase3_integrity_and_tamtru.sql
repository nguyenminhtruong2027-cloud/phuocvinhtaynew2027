-- ============================================================================
-- Migration: Phase 3 — Bug Fixes, RLS Lockdown, Atomic RPCs, Legal Residence
--            Batches & Free-Tier 500MB Retention Policy (Packages 12–16)
-- File: supabase/migrations/20261208000000_database_phase3_integrity_and_tamtru.sql
-- Safe to re-run (100% idempotent, zero Storage quota overhead)
--
-- Package 12: Critical Bug Fixes
--   - Fix archive_worker_stay_before_delete() referencing non-existent profiles.name
--     instead of profiles.full_name (which caused silent skip of worker_stay_history).
--   - Split _capture_daily_occupancy_snapshot_internal() so nightly pg_cron (23:55)
--     actually captures daily_occupancy_snapshots when auth.uid() IS NULL.
--
-- Package 13: RLS & Storage Lockdown
--   - Enforce internal role check inside can_access_block() so block-assigned
--     technicians cannot satisfy write policies on workers/beds/facilities/room_units.
--   - Clean up lingering legacy permissive policies (auth_all_*, authenticated_*).
--   - Harden shift_handover_logs RLS (isolate technicians, seal acknowledged logs,
--     prevent duplicate handover sheets per shift/date/scope).
--   - Revoke anonymous (anon) INSERT on storage.objects bucket `worker-avatars`
--     to protect Supabase 1GB Free Storage from anonymous upload spam.
--
-- Package 14: Atomic Transaction RPCs & Full Room Rename Cascade
--   - approve_worker_registration_atomic(): blacklist check + row-locked bed +
--     workers upsert + beds sync + reservation fulfill + registration approval.
--   - bulk_update_tam_tru_atomic(): block-scoped atomic batch update + tam_tru_batches log.
--   - Upgrade rename_rooms_cascade_atomic() to also cascade pending worker_registrations
--     and pending checkout_requests.
--
-- Package 15: Legal Residence Batches, Date Parser & Server-Side Expiry Alerts
--   - public.tam_tru_batches lightweight ledger of DVC / ASM submission batches.
--   - public.parse_vn_date(TEXT) IMMUTABLE safe date converter + functional DATE indexes.
--   - public.get_legal_expiry_alerts_summary() server-side CCCD / Tam tru expiry KPIs.
--
-- Package 16: Safe Data Retention Pruning (500MB Free Guard) & Health Audit v3
--   - public.run_database_retention_cleanup(p_audit_days, p_processed_qr_days, p_dry_run)
--   - Upgrade run_database_health_audit() with all Phase 3 security, schema & legal checks.
-- ============================================================================


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 12: CRITICAL BUG FIXES (STAY HISTORY TRIGGER + NIGHTLY CRON SNAPSHOT)
-- ════════════════════════════════════════════════════════════════════════════

-- 12A. Ensure CCCD/Tam Tru columns exist on workers & worker_stay_history (safe if run standalone)
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cccd_ngay_cap TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cccd_ngay_het_han TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cccd_noi_cap TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cmnd_cu TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS dan_toc TEXT DEFAULT 'Kinh';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS quoc_tich TEXT DEFAULT 'Việt Nam';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS que_quan TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS nghe_nghiep TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_loai TEXT DEFAULT 'tam_tru';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_ngay_dk TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_het_han TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS ngay_du_kien_ra TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_ma_ho_so TEXT DEFAULT '';
  END IF;

  IF to_regclass('public.worker_stay_history') IS NOT NULL THEN
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cccd_ngay_cap TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cccd_ngay_het_han TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cccd_noi_cap TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cmnd_cu TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS dan_toc TEXT DEFAULT 'Kinh';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS quoc_tich TEXT DEFAULT 'Việt Nam';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS que_quan TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS nghe_nghiep TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_loai TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_ngay_dk TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_het_han TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS ngay_du_kien_ra TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_ma_ho_so TEXT DEFAULT '';
  END IF;
END $$;

-- Fix: use profiles.full_name (NOT profiles.name!) so worker_stay_history ALWAYS archives on delete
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
  v_old JSONB := to_jsonb(OLD);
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

  IF auth.uid() IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.email), ''), '')
      INTO v_actor
    FROM public.profiles p
    WHERE p.id = auth.uid()
    LIMIT 1;
  END IF;

  INSERT INTO public.worker_stay_history (
    worker_id, ho_va_ten, ma_nv, cccd, gioi_tinh, ngay_sinh,
    so_dien_thoai, ho_khau_tinh, don_vi, tieu_doan, to_truong, sdt_to_truong,
    ktx, day, phong_so, giuong, ngay_vao_ktx, ngay_ra_ktx,
    tam_tru_status, ghi_chu, stay_days, archived_at, archived_by,
    cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu,
    dan_toc, quoc_tich, que_quan, nghe_nghiep,
    tam_tru_loai, tam_tru_ngay_dk, tam_tru_het_han, ngay_du_kien_ra, tam_tru_ma_ho_so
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
    COALESCE(v_actor, ''),
    COALESCE(v_old->>'cccd_ngay_cap', ''),
    COALESCE(v_old->>'cccd_ngay_het_han', ''),
    COALESCE(v_old->>'cccd_noi_cap', ''),
    COALESCE(v_old->>'cmnd_cu', ''),
    COALESCE(NULLIF(v_old->>'dan_toc', ''), 'Kinh'),
    COALESCE(NULLIF(v_old->>'quoc_tich', ''), 'Việt Nam'),
    COALESCE(v_old->>'que_quan', ''),
    COALESCE(v_old->>'nghe_nghiep', ''),
    COALESCE(v_old->>'tam_tru_loai', ''),
    COALESCE(v_old->>'tam_tru_ngay_dk', ''),
    COALESCE(v_old->>'tam_tru_het_han', ''),
    COALESCE(v_old->>'ngay_du_kien_ra', ''),
    COALESCE(v_old->>'tam_tru_ma_ho_so', '')
  );

  RETURN OLD;
EXCEPTION
  WHEN others THEN
    RAISE WARNING 'archive_worker_stay_before_delete failed for worker %: %', OLD.id, SQLERRM;
    RETURN OLD;
END;
$$;

-- 12B. Internal daily snapshot engine callable by BOTH pg_cron (auth.uid() IS NULL) & authenticated RPC
CREATE OR REPLACE FUNCTION public._capture_daily_occupancy_snapshot_internal(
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
  IF to_regclass('public.daily_occupancy_snapshots') IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Thiếu bảng daily_occupancy_snapshots.');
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

REVOKE ALL ON FUNCTION public._capture_daily_occupancy_snapshot_internal(DATE) FROM PUBLIC;

-- Authenticated wrapper delegates to internal engine
CREATE OR REPLACE FUNCTION public.capture_daily_occupancy_snapshot(
  p_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không có quyền chốt số liệu ngày.');
  END IF;
  RETURN public._capture_daily_occupancy_snapshot_internal(p_date);
END;
$$;

REVOKE ALL ON FUNCTION public.capture_daily_occupancy_snapshot(DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.capture_daily_occupancy_snapshot(DATE) TO authenticated;

-- Fix _run_housekeeping_internal() so nightly pg_cron ALWAYS captures daily snapshot
CREATE OR REPLACE FUNCTION public._run_housekeeping_internal()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_expired_res INTEGER := 0;
  v_closed_sessions INTEGER := 0;
  v_cleaned_temp_beds INTEGER := 0;
  v_snapshot_res JSONB := '{}'::jsonb;
  v_snapshot_ok BOOLEAN := FALSE;
BEGIN
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    UPDATE public.bed_reservations
       SET status = 'expired',
           updated_at = NOW()
     WHERE status = 'active'
       AND expected_date < v_today;
    GET DIAGNOSTICS v_expired_res = ROW_COUNT;
  END IF;

  IF to_regclass('public.attendance_sessions') IS NOT NULL THEN
    UPDATE public.attendance_sessions
       SET is_active = FALSE
     WHERE is_active = TRUE
       AND session_date::text < TO_CHAR(v_today - 2, 'YYYY-MM-DD');
    GET DIAGNOSTICS v_closed_sessions = ROW_COUNT;
  END IF;

  IF to_regclass('public.beds') IS NOT NULL THEN
    DELETE FROM public.beds
     WHERE status = 'empty'
       AND worker_id IS NULL
       AND phong_so LIKE '__REN_%';
    GET DIAGNOSTICS v_cleaned_temp_beds = ROW_COUNT;
  END IF;

  IF to_regclass('public.daily_occupancy_snapshots') IS NOT NULL THEN
    v_snapshot_res := public._capture_daily_occupancy_snapshot_internal(v_today);
    v_snapshot_ok := COALESCE((v_snapshot_res->>'ok')::boolean, FALSE);
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'expired_reservations', v_expired_res,
    'closed_sessions', v_closed_sessions,
    'cleaned_temp_beds', v_cleaned_temp_beds,
    'snapshot_captured', v_snapshot_ok,
    'ran_at', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public._run_housekeeping_internal() FROM PUBLIC;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 13: RLS LOCKDOWN (CAN_ACCESS_BLOCK, LEGACY POLICIES, SHIFT HANDOVER,
--             & ANONYMOUS STORAGE UPLOAD REVOCATION)
-- ════════════════════════════════════════════════════════════════════════════

-- 13A. Enforce internal staff role inside can_access_block() so technician never bypasses
CREATE OR REPLACE FUNCTION public.can_access_block(p_ktx TEXT, p_day TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_admin_user()
    OR EXISTS (
      SELECT 1
      FROM public.profiles p,
           UNNEST(COALESCE(p.assigned_blocks, '{}'::text[])) AS blk
      WHERE p.id = auth.uid()
        AND p.role = 'staff'
        AND (
          LOWER(TRIM(blk)) = LOWER(TRIM(COALESCE(p_ktx, '')) || ' - ' || TRIM(COALESCE(p_day, '')))
          OR (
            POSITION(' - ' IN blk) = 0
            AND LOWER(TRIM(blk)) = LOWER(TRIM(COALESCE(p_day, '')))
          )
        )
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_block(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_block(TEXT, TEXT) TO authenticated;

-- 13B. Drop lingering legacy permissive policies on core tables & re-assert strict scoped policies
DO $$
BEGIN
  -- workers
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP POLICY IF EXISTS "open_access_workers" ON public.workers;
    DROP POLICY IF EXISTS "auth_all_workers" ON public.workers;
    DROP POLICY IF EXISTS "authenticated_select_workers" ON public.workers;
    DROP POLICY IF EXISTS "authenticated_insert_workers" ON public.workers;
    DROP POLICY IF EXISTS "authenticated_update_workers" ON public.workers;
    DROP POLICY IF EXISTS "authenticated_delete_workers" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_authenticated" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_auth" ON public.workers;

    DROP POLICY IF EXISTS "workers_select_non_technician" ON public.workers;
    CREATE POLICY "workers_select_non_technician"
      ON public.workers FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    DROP POLICY IF EXISTS "workers_insert_scoped" ON public.workers;
    CREATE POLICY "workers_insert_scoped"
      ON public.workers FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));

    DROP POLICY IF EXISTS "workers_update_scoped" ON public.workers;
    CREATE POLICY "workers_update_scoped"
      ON public.workers FOR UPDATE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day))
      WITH CHECK (
        public.is_admin_user()
        OR (
          public.is_internal_staff_user()
          AND (COALESCE(TRIM(day), '') = '' OR public.can_access_block(ktx, day))
        )
      );

    DROP POLICY IF EXISTS "workers_delete_scoped" ON public.workers;
    CREATE POLICY "workers_delete_scoped"
      ON public.workers FOR DELETE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day));
  END IF;

  -- facilities (preserve public SELECT for /register and technician scoped UPDATE)
  IF to_regclass('public.facilities') IS NOT NULL THEN
    DROP POLICY IF EXISTS "public_all_facilities" ON public.facilities;
    DROP POLICY IF EXISTS "auth_write_facilities" ON public.facilities;
    DROP POLICY IF EXISTS "authenticated_read_facilities" ON public.facilities;
    DROP POLICY IF EXISTS "authenticated_insert_facilities" ON public.facilities;
    DROP POLICY IF EXISTS "authenticated_update_facilities" ON public.facilities;
    DROP POLICY IF EXISTS "authenticated_delete_facilities" ON public.facilities;

    DROP POLICY IF EXISTS "facilities_select_public" ON public.facilities;
    DROP POLICY IF EXISTS "public_read_facilities" ON public.facilities;
    CREATE POLICY "facilities_select_public"
      ON public.facilities FOR SELECT TO anon, authenticated
      USING (true);

    DROP POLICY IF EXISTS "facilities_insert_scoped" ON public.facilities;
    CREATE POLICY "facilities_insert_scoped"
      ON public.facilities FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));

    DROP POLICY IF EXISTS "facilities_update_scoped" ON public.facilities;
    CREATE POLICY "facilities_update_scoped"
      ON public.facilities FOR UPDATE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day))
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));

    DROP POLICY IF EXISTS "facilities_delete_scoped" ON public.facilities;
    CREATE POLICY "facilities_delete_scoped"
      ON public.facilities FOR DELETE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day));
  END IF;

  -- beds (preserve technician scoped UPDATE)
  IF to_regclass('public.beds') IS NOT NULL THEN
    DROP POLICY IF EXISTS "public_all_beds" ON public.beds;
    DROP POLICY IF EXISTS "auth_all_beds" ON public.beds;

    DROP POLICY IF EXISTS "beds_select_authenticated" ON public.beds;
    CREATE POLICY "beds_select_authenticated"
      ON public.beds FOR SELECT TO authenticated
      USING (true);

    DROP POLICY IF EXISTS "beds_insert_scoped" ON public.beds;
    CREATE POLICY "beds_insert_scoped"
      ON public.beds FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));

    DROP POLICY IF EXISTS "beds_update_scoped" ON public.beds;
    CREATE POLICY "beds_update_scoped"
      ON public.beds FOR UPDATE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day))
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));

    DROP POLICY IF EXISTS "beds_delete_scoped" ON public.beds;
    CREATE POLICY "beds_delete_scoped"
      ON public.beds FOR DELETE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day));
  END IF;

  -- room_units
  IF to_regclass('public.room_units') IS NOT NULL THEN
    DROP POLICY IF EXISTS "public_all_room_units" ON public.room_units;
    DROP POLICY IF EXISTS "auth_all_room_units" ON public.room_units;

    DROP POLICY IF EXISTS "room_units_insert_scoped" ON public.room_units;
    CREATE POLICY "room_units_insert_scoped"
      ON public.room_units FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day_nha));

    DROP POLICY IF EXISTS "room_units_update_scoped" ON public.room_units;
    CREATE POLICY "room_units_update_scoped"
      ON public.room_units FOR UPDATE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day_nha))
      WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day_nha));

    DROP POLICY IF EXISTS "room_units_delete_scoped" ON public.room_units;
    CREATE POLICY "room_units_delete_scoped"
      ON public.room_units FOR DELETE TO authenticated
      USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day_nha));
  END IF;

  -- duty_assignments (read internal staff, write admin only)
  IF to_regclass('public.duty_assignments') IS NOT NULL THEN
    DROP POLICY IF EXISTS "public_all_duty_assignments" ON public.duty_assignments;
    DROP POLICY IF EXISTS "auth_all_duty_assignments" ON public.duty_assignments;
    DROP POLICY IF EXISTS "duty_assignments_select_internal" ON public.duty_assignments;
    DROP POLICY IF EXISTS "duty_assignments_write_admin" ON public.duty_assignments;

    CREATE POLICY "duty_assignments_select_internal"
      ON public.duty_assignments FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    CREATE POLICY "duty_assignments_write_admin"
      ON public.duty_assignments FOR ALL TO authenticated
      USING (public.is_admin_user())
      WITH CHECK (public.is_admin_user());
  END IF;
END $$;

-- 13C. Harden shift_handover_logs (isolate technicians, seal acknowledged logs, prevent dupes)
DO $$
BEGIN
  IF to_regclass('public.shift_handover_logs') IS NOT NULL THEN
    ALTER TABLE public.shift_handover_logs ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "shift_handover_select" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_insert" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_update" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_delete" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_select_internal" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_insert_internal" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_update_sealed" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_delete_admin" ON public.shift_handover_logs;

    CREATE POLICY "shift_handover_select_internal"
      ON public.shift_handover_logs FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    CREATE POLICY "shift_handover_insert_internal"
      ON public.shift_handover_logs FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user());

    -- Once acknowledged, handover record is sealed (only Admin can amend)
    CREATE POLICY "shift_handover_update_sealed"
      ON public.shift_handover_logs FOR UPDATE TO authenticated
      USING (
        public.is_admin_user()
        OR (public.is_internal_staff_user() AND COALESCE(status, 'pending') <> 'acknowledged')
      )
      WITH CHECK (
        public.is_admin_user()
        OR public.is_internal_staff_user()
      );

    CREATE POLICY "shift_handover_delete_admin"
      ON public.shift_handover_logs FOR DELETE TO authenticated
      USING (public.is_admin_user());
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.shift_handover_logs') IS NOT NULL THEN
    EXECUTE $idx$
      CREATE UNIQUE INDEX IF NOT EXISTS uniq_shift_handover_slot
        ON public.shift_handover_logs (
          shift_date,
          shift_type,
          LOWER(TRIM(COALESCE(ktx_scope, 'Tất cả KTX')))
        )
    $idx$;
  END IF;
EXCEPTION
  WHEN unique_violation THEN
    RAISE NOTICE 'Skipped uniq_shift_handover_slot because duplicate shift handover rows already exist.';
END $$;

-- 13D. Revoke anonymous Storage INSERT on `worker-avatars` (protect 1GB Free Storage quota)
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (
        policyname IN ('worker_avatars_insert', 'worker_avatars_anon_insert', 'Allow public uploads')
        OR (
          (roles::text[] && ARRAY['public', 'anon'])
          AND cmd IN ('INSERT', 'ALL')
          AND (COALESCE(qual, '') LIKE '%worker-avatars%' OR COALESCE(with_check, '') LIKE '%worker-avatars%')
        )
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;

  DROP POLICY IF EXISTS "worker_avatars_insert_internal_only" ON storage.objects;
  CREATE POLICY "worker_avatars_insert_internal_only"
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
      bucket_id = 'worker-avatars'
      AND public.is_internal_staff_user()
      AND COALESCE(NULLIF((metadata->>'size'), '')::bigint, 0) <= 2097152
      AND (
        LOWER(COALESCE(metadata->>'mimetype', '')) IN ('image/jpeg', 'image/png', 'image/webp')
        OR LOWER(name) ~ '\.(jpg|jpeg|png|webp)$'
      )
    );
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'Storage worker-avatars policy notice: %', SQLERRM;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 15A–C (PLACED BEFORE PACKAGE 14 SO ATOMIC TAM TRU RPC CAN LOG BATCHES)
-- ════════════════════════════════════════════════════════════════════════════

-- 15A. Lightweight Temporary Residence Submission Batches Ledger
CREATE TABLE IF NOT EXISTS public.tam_tru_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code TEXT NOT NULL DEFAULT '',
  tam_tru_status TEXT NOT NULL DEFAULT 'registered'
    CHECK (tam_tru_status IN ('registered', 'unregistered')),
  tam_tru_loai TEXT NOT NULL DEFAULT 'tam_tru'
    CHECK (tam_tru_loai IN ('tam_tru', 'luu_tru')),
  ngay_dk TEXT NOT NULL DEFAULT '',
  het_han TEXT NOT NULL DEFAULT '',
  worker_count INTEGER NOT NULL DEFAULT 0,
  ktx_scope TEXT NOT NULL DEFAULT '',
  source_label TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  submitted_by TEXT NOT NULL DEFAULT '',
  submitted_by_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tam_tru_batches_created
  ON public.tam_tru_batches (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tam_tru_batches_code
  ON public.tam_tru_batches (LOWER(TRIM(batch_code)))
  WHERE TRIM(COALESCE(batch_code, '')) <> '';

ALTER TABLE public.tam_tru_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tam_tru_batches_select_internal" ON public.tam_tru_batches;
CREATE POLICY "tam_tru_batches_select_internal"
  ON public.tam_tru_batches FOR SELECT TO authenticated
  USING (public.is_internal_staff_user());

DROP POLICY IF EXISTS "tam_tru_batches_insert_internal" ON public.tam_tru_batches;
CREATE POLICY "tam_tru_batches_insert_internal"
  ON public.tam_tru_batches FOR INSERT TO authenticated
  WITH CHECK (public.is_internal_staff_user());

DROP POLICY IF EXISTS "tam_tru_batches_update_admin" ON public.tam_tru_batches;
CREATE POLICY "tam_tru_batches_update_admin"
  ON public.tam_tru_batches FOR UPDATE TO authenticated
  USING (public.is_admin_user())
  WITH CHECK (public.is_admin_user());

DROP POLICY IF EXISTS "tam_tru_batches_delete_admin" ON public.tam_tru_batches;
CREATE POLICY "tam_tru_batches_delete_admin"
  ON public.tam_tru_batches FOR DELETE TO authenticated
  USING (public.is_admin_user());

-- 15B. Safe IMMUTABLE Vietnamese date parser (DD/MM/YYYY, YYYY-MM-DD, DD-MM-YYYY -> DATE)
CREATE OR REPLACE FUNCTION public.parse_vn_date(p_text TEXT)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_s TEXT := TRIM(COALESCE(p_text, ''));
  v_parts TEXT[];
  v_d INTEGER;
  v_m INTEGER;
  v_y INTEGER;
  v_res DATE;
BEGIN
  IF v_s = '' THEN
    RETURN NULL;
  END IF;

  -- YYYY-MM-DD (or ISO timestamp)
  IF v_s ~ '^\d{4}-\d{2}-\d{2}' THEN
    v_y := SUBSTRING(v_s FROM 1 FOR 4)::INT;
    v_m := SUBSTRING(v_s FROM 6 FOR 2)::INT;
    v_d := SUBSTRING(v_s FROM 9 FOR 2)::INT;
  -- DD/MM/YYYY or DD-MM-YYYY
  ELSIF v_s ~ '^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}$' THEN
    v_parts := REGEXP_SPLIT_TO_ARRAY(v_s, '[/\-.]');
    v_d := v_parts[1]::INT;
    v_m := v_parts[2]::INT;
    v_y := v_parts[3]::INT;
  ELSE
    RETURN NULL;
  END IF;

  IF v_y < 1900 OR v_y > 2150 OR v_m < 1 OR v_m > 12 OR v_d < 1 OR v_d > 31 THEN
    RETURN NULL;
  END IF;

  v_res := make_date(v_y, v_m, v_d);
  RETURN v_res;
EXCEPTION
  WHEN others THEN
    RETURN NULL;
END;
$$;

-- 15C. Functional chronological DATE indexes on CCCD expiry & Tam tru expiry
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_workers_cccd_het_han_date
      ON public.workers ((public.parse_vn_date(cccd_ngay_het_han)))
      WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
        AND public.parse_vn_date(cccd_ngay_het_han) IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_workers_tam_tru_het_han_date
      ON public.workers ((public.parse_vn_date(tam_tru_het_han)))
      WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
        AND public.parse_vn_date(tam_tru_het_han) IS NOT NULL;
  END IF;
END $$;

-- 15D. Server-side Legal Expiry & Temporary Residence Alerts Summary RPC
CREATE OR REPLACE FUNCTION public.get_legal_expiry_alerts_summary(
  p_cccd_warn_days INTEGER DEFAULT 30,
  p_tamtru_warn_days INTEGER DEFAULT 15,
  p_unregistered_grace_days INTEGER DEFAULT 7
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_cccd_days INTEGER := LEAST(GREATEST(1, COALESCE(p_cccd_warn_days, 30)), 180);
  v_tt_days INTEGER := LEAST(GREATEST(1, COALESCE(p_tamtru_warn_days, 15)), 180);
  v_grace_days INTEGER := LEAST(GREATEST(1, COALESCE(p_unregistered_grace_days, 7)), 90);
  v_total_active INTEGER := 0;
  v_cccd_expired INTEGER := 0;
  v_cccd_soon INTEGER := 0;
  v_tt_expired INTEGER := 0;
  v_tt_soon INTEGER := 0;
  v_tt_unreg_overdue INTEGER := 0;
  v_tt_unreg_total INTEGER := 0;
  v_batches_count INTEGER := 0;
  v_urgent JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RAISE EXCEPTION 'Không có quyền xem tổng hợp cảnh báo pháp lý.';
  END IF;

  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (
      WHERE public.parse_vn_date(cccd_ngay_het_han) IS NOT NULL
        AND public.parse_vn_date(cccd_ngay_het_han) < v_today
    )::INT,
    COUNT(*) FILTER (
      WHERE public.parse_vn_date(cccd_ngay_het_han) IS NOT NULL
        AND public.parse_vn_date(cccd_ngay_het_han) >= v_today
        AND public.parse_vn_date(cccd_ngay_het_han) <= v_today + v_cccd_days
    )::INT,
    COUNT(*) FILTER (
      WHERE COALESCE(tam_tru_status, 'unregistered') = 'registered'
        AND public.parse_vn_date(tam_tru_het_han) IS NOT NULL
        AND public.parse_vn_date(tam_tru_het_han) < v_today
    )::INT,
    COUNT(*) FILTER (
      WHERE COALESCE(tam_tru_status, 'unregistered') = 'registered'
        AND public.parse_vn_date(tam_tru_het_han) IS NOT NULL
        AND public.parse_vn_date(tam_tru_het_han) >= v_today
        AND public.parse_vn_date(tam_tru_het_han) <= v_today + v_tt_days
    )::INT,
    COUNT(*) FILTER (
      WHERE COALESCE(tam_tru_status, 'unregistered') <> 'registered'
        AND public.parse_vn_date(ngay_vao_ktx) IS NOT NULL
        AND (v_today - public.parse_vn_date(ngay_vao_ktx)) >= v_grace_days
    )::INT,
    COUNT(*) FILTER (
      WHERE COALESCE(tam_tru_status, 'unregistered') <> 'registered'
    )::INT
  INTO
    v_total_active, v_cccd_expired, v_cccd_soon,
    v_tt_expired, v_tt_soon, v_tt_unreg_overdue, v_tt_unreg_total
  FROM public.workers
  WHERE COALESCE(TRIM(ngay_ra_ktx), '') = '';

  IF to_regclass('public.tam_tru_batches') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_batches_count FROM public.tam_tru_batches;
  END IF;

  SELECT COALESCE(jsonb_agg(item_row), '[]'::jsonb)
    INTO v_urgent
  FROM (
    SELECT jsonb_build_object(
      'id', w.id,
      'ho_va_ten', COALESCE(w.ho_va_ten, ''),
      'ma_nv', COALESCE(w.ma_nv, ''),
      'cccd', COALESCE(w.cccd, ''),
      'ktx', COALESCE(w.ktx, ''),
      'day', COALESCE(w.day, ''),
      'phong_so', COALESCE(w.phong_so, ''),
      'cccd_ngay_het_han', COALESCE(w.cccd_ngay_het_han, ''),
      'tam_tru_status', COALESCE(w.tam_tru_status, 'unregistered'),
      'tam_tru_het_han', COALESCE(w.tam_tru_het_han, ''),
      'ngay_vao_ktx', COALESCE(w.ngay_vao_ktx, ''),
      'alert_type', CASE
        WHEN COALESCE(w.tam_tru_status, 'unregistered') = 'registered'
          AND public.parse_vn_date(w.tam_tru_het_han) < v_today THEN 'tam_tru_expired'
        WHEN public.parse_vn_date(w.cccd_ngay_het_han) < v_today THEN 'cccd_expired'
        WHEN COALESCE(w.tam_tru_status, 'unregistered') <> 'registered'
          AND public.parse_vn_date(w.ngay_vao_ktx) IS NOT NULL
          AND (v_today - public.parse_vn_date(w.ngay_vao_ktx)) >= v_grace_days THEN 'tam_tru_overdue'
        WHEN COALESCE(w.tam_tru_status, 'unregistered') = 'registered'
          AND public.parse_vn_date(w.tam_tru_het_han) <= v_today + v_tt_days THEN 'tam_tru_expiring'
        ELSE 'cccd_expiring'
      END
    ) AS item_row
    FROM public.workers w
    WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
      AND (
        (public.parse_vn_date(w.cccd_ngay_het_han) IS NOT NULL AND public.parse_vn_date(w.cccd_ngay_het_han) <= v_today + v_cccd_days)
        OR (
          COALESCE(w.tam_tru_status, 'unregistered') = 'registered'
          AND public.parse_vn_date(w.tam_tru_het_han) IS NOT NULL
          AND public.parse_vn_date(w.tam_tru_het_han) <= v_today + v_tt_days
        )
        OR (
          COALESCE(w.tam_tru_status, 'unregistered') <> 'registered'
          AND public.parse_vn_date(w.ngay_vao_ktx) IS NOT NULL
          AND (v_today - public.parse_vn_date(w.ngay_vao_ktx)) >= v_grace_days
        )
      )
    ORDER BY
      LEAST(
        COALESCE(public.parse_vn_date(w.tam_tru_het_han), DATE '2099-12-31'),
        COALESCE(public.parse_vn_date(w.cccd_ngay_het_han), DATE '2099-12-31'),
        COALESCE(public.parse_vn_date(w.ngay_vao_ktx) + v_grace_days, DATE '2099-12-31')
      ) ASC
    LIMIT 15
  ) sub;

  RETURN jsonb_build_object(
    'generated_at', NOW(),
    'today', v_today,
    'total_active_workers', v_total_active,
    'cccd_expired', v_cccd_expired,
    'cccd_expiring_soon', v_cccd_soon,
    'tam_tru_expired', v_tt_expired,
    'tam_tru_expiring_soon', v_tt_soon,
    'tam_tru_unregistered_overdue', v_tt_unreg_overdue,
    'tam_tru_unregistered_total', v_tt_unreg_total,
    'batches_count', v_batches_count,
    'urgent_items', v_urgent
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_legal_expiry_alerts_summary(INTEGER, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_legal_expiry_alerts_summary(INTEGER, INTEGER, INTEGER) TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 14: ATOMIC TRANSACTION RPCs & FULL ROOM RENAME CASCADE
-- ════════════════════════════════════════════════════════════════════════════

-- 14A. Atomic QR Registration Approval RPC (Blacklist + Bed Lock + Workers + Beds + Reg Status)
CREATE OR REPLACE FUNCTION public.approve_worker_registration_atomic(
  p_registration_id UUID,
  p_worker_id UUID,
  p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg RECORD;
  v_bed RECORD;
  v_ban RECORD;
  v_ktx TEXT := TRIM(COALESCE(p_payload->>'ktx', ''));
  v_day TEXT := TRIM(COALESCE(p_payload->>'day', ''));
  v_room TEXT := TRIM(COALESCE(p_payload->>'phong_so', ''));
  v_bed_num TEXT := TRIM(COALESCE(p_payload->>'giuong', ''));
  v_cccd TEXT := TRIM(COALESCE(p_payload->>'cccd', ''));
  v_cccd_digits TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_payload->>'cccd', '')), '\D', '', 'g');
  v_ma_nv TEXT := TRIM(COALESCE(p_payload->>'ma_nv', ''));
  v_ho_va_ten TEXT := TRIM(COALESCE(p_payload->>'ho_va_ten', ''));
  v_stt INTEGER := COALESCE(NULLIF(TRIM(COALESCE(p_payload->>'stt', '')), '')::INT, 1);
  v_tam_tru_status TEXT := CASE WHEN COALESCE(p_payload->>'tam_tru_status', '') = 'registered' THEN 'registered' ELSE 'unregistered' END;
  v_tam_tru_loai TEXT := CASE WHEN COALESCE(p_payload->>'tam_tru_loai', '') = 'luu_tru' THEN 'luu_tru' ELSE 'tam_tru' END;
  v_norm_room TEXT := LOWER(TRIM(REGEXP_REPLACE(COALESCE(p_payload->>'phong_so', ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')));
  v_norm_bed TEXT := LOWER(TRIM(REGEXP_REPLACE(COALESCE(p_payload->>'giuong', ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')));
  v_now TIMESTAMPTZ := NOW();
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không có quyền duyệt hồ sơ đăng ký.');
  END IF;

  IF p_registration_id IS NULL OR p_worker_id IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Thiếu mã đơn đăng ký hoặc mã hồ sơ công nhân.');
  END IF;

  IF NOT public.can_access_block(v_ktx, v_day) THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Bạn không có quyền xếp phòng vào khu/dãy này.');
  END IF;

  -- 1. Lock registration row to prevent concurrent double-approval
  SELECT * INTO v_reg
  FROM public.worker_registrations
  WHERE id = p_registration_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không tìm thấy đơn đăng ký.');
  END IF;

  IF COALESCE(v_reg.status, '') = 'approved' THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Đơn đăng ký này đã được duyệt trước đó.');
  END IF;

  -- 2. Server-side Blacklist check
  IF to_regclass('public.worker_blacklist') IS NOT NULL
     AND (CHAR_LENGTH(v_cccd_digits) >= 9 OR v_ma_nv <> '') THEN
    SELECT reason, severity, banned_until
      INTO v_ban
    FROM public.worker_blacklist b
    WHERE b.is_active = TRUE
      AND (b.banned_until IS NULL OR b.banned_until >= v_today)
      AND (
        (CHAR_LENGTH(v_cccd_digits) >= 9 AND REGEXP_REPLACE(COALESCE(b.cccd, ''), '\D', '', 'g') = v_cccd_digits)
        OR (v_ma_nv <> '' AND LOWER(TRIM(COALESCE(b.ma_nv, ''))) = LOWER(v_ma_nv))
      )
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'ok', FALSE,
        'error', 'Công nhân thuộc Danh sách Đen cấm nhập KTX: ' || COALESCE(v_ban.reason, 'Vi phạm nội quy')
      );
    END IF;
  END IF;

  -- 3. Lock target bed row (if bed assigned) & verify availability
  IF v_ktx <> '' AND v_day <> '' AND v_norm_room <> '' AND v_norm_bed <> '' AND to_regclass('public.beds') IS NOT NULL THEN
    SELECT b.*
      INTO v_bed
    FROM public.beds b
    WHERE LOWER(TRIM(COALESCE(b.ktx, ''))) = LOWER(v_ktx)
      AND LOWER(TRIM(COALESCE(b.day, ''))) = LOWER(v_day)
      AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) = v_norm_room
      AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) = v_norm_bed
    ORDER BY b.id
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      IF v_bed.status = 'maintenance' THEN
        RETURN jsonb_build_object('ok', FALSE, 'error', 'Giường ' || v_bed_num || ' đang bảo trì, không thể xếp.');
      END IF;
      IF v_bed.status = 'occupied'
         AND v_bed.worker_id IS NOT NULL
         AND v_bed.worker_id::text <> p_worker_id::text THEN
        RETURN jsonb_build_object(
          'ok', FALSE,
          'error', 'Giường ' || v_bed_num || ' (P.' || v_room || ') vừa có người khác được xếp vào. Vui lòng chọn giường khác.'
        );
      END IF;
    END IF;
  END IF;

  -- 4. Upsert worker row atomically (all base + 13 CCCD/tam-tru fields)
  INSERT INTO public.workers (
    id, stt, ho_va_ten, ma_nv, tieu_doan, ktx, don_vi, gioi_tinh,
    ngay_sinh, so_dien_thoai, day, phong_so, giuong, cccd, ho_khau_tinh,
    to_truong, sdt_to_truong, ngay_vao_ktx, ngay_ra_ktx, ghi_chu,
    khoa_tra_cuu, avatar, tam_tru_status,
    cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu,
    dan_toc, quoc_tich, que_quan, nghe_nghiep, tam_tru_loai, ngay_du_kien_ra
  ) VALUES (
    p_worker_id,
    v_stt,
    v_ho_va_ten,
    v_ma_nv,
    COALESCE(p_payload->>'tieu_doan', ''),
    v_ktx,
    COALESCE(p_payload->>'don_vi', ''),
    COALESCE(p_payload->>'gioi_tinh', ''),
    COALESCE(p_payload->>'ngay_sinh', ''),
    COALESCE(p_payload->>'so_dien_thoai', ''),
    v_day,
    v_room,
    v_bed_num,
    v_cccd,
    COALESCE(NULLIF(p_payload->>'ho_khau_tinh', ''), COALESCE(p_payload->>'que_quan', '')),
    COALESCE(p_payload->>'to_truong', ''),
    COALESCE(p_payload->>'sdt_to_truong', ''),
    COALESCE(p_payload->>'ngay_vao_ktx', ''),
    '',
    COALESCE(p_payload->>'ghi_chu', ''),
    v_ktx || '|' || v_day || '|' || v_room,
    COALESCE(p_payload->>'avatar', ''),
    v_tam_tru_status,
    COALESCE(p_payload->>'cccd_ngay_cap', ''),
    COALESCE(p_payload->>'cccd_ngay_het_han', ''),
    COALESCE(p_payload->>'cccd_noi_cap', ''),
    COALESCE(p_payload->>'cmnd_cu', ''),
    COALESCE(NULLIF(p_payload->>'dan_toc', ''), 'Kinh'),
    COALESCE(NULLIF(p_payload->>'quoc_tich', ''), 'Việt Nam'),
    COALESCE(p_payload->>'que_quan', ''),
    COALESCE(p_payload->>'nghe_nghiep', ''),
    v_tam_tru_loai,
    COALESCE(p_payload->>'ngay_du_kien_ra', '')
  )
  ON CONFLICT (id) DO UPDATE SET
    ho_va_ten = EXCLUDED.ho_va_ten,
    ma_nv = EXCLUDED.ma_nv,
    tieu_doan = EXCLUDED.tieu_doan,
    ktx = EXCLUDED.ktx,
    don_vi = EXCLUDED.don_vi,
    gioi_tinh = EXCLUDED.gioi_tinh,
    ngay_sinh = EXCLUDED.ngay_sinh,
    so_dien_thoai = EXCLUDED.so_dien_thoai,
    day = EXCLUDED.day,
    phong_so = EXCLUDED.phong_so,
    giuong = EXCLUDED.giuong,
    cccd = EXCLUDED.cccd,
    ho_khau_tinh = EXCLUDED.ho_khau_tinh,
    to_truong = EXCLUDED.to_truong,
    sdt_to_truong = EXCLUDED.sdt_to_truong,
    ngay_vao_ktx = EXCLUDED.ngay_vao_ktx,
    ngay_ra_ktx = '',
    ghi_chu = EXCLUDED.ghi_chu,
    khoa_tra_cuu = EXCLUDED.khoa_tra_cuu,
    tam_tru_status = EXCLUDED.tam_tru_status,
    cccd_ngay_cap = EXCLUDED.cccd_ngay_cap,
    cccd_ngay_het_han = EXCLUDED.cccd_ngay_het_han,
    cccd_noi_cap = EXCLUDED.cccd_noi_cap,
    cmnd_cu = EXCLUDED.cmnd_cu,
    dan_toc = EXCLUDED.dan_toc,
    quoc_tich = EXCLUDED.quoc_tich,
    que_quan = EXCLUDED.que_quan,
    nghe_nghiep = EXCLUDED.nghe_nghiep,
    tam_tru_loai = EXCLUDED.tam_tru_loai,
    ngay_du_kien_ra = EXCLUDED.ngay_du_kien_ra;

  -- 5. Sync beds atomically (release any old bed held by worker, occupy new bed)
  IF to_regclass('public.beds') IS NOT NULL THEN
    UPDATE public.beds
       SET status = 'empty',
           worker_id = NULL,
           ho_va_ten = NULL,
           ma_nv = NULL,
           don_vi = NULL
     WHERE worker_id::text = p_worker_id::text
       AND status <> 'maintenance';

    IF v_bed.id IS NOT NULL THEN
      UPDATE public.beds
         SET status = 'occupied',
             worker_id = p_worker_id,
             ho_va_ten = v_ho_va_ten,
             ma_nv = v_ma_nv,
             don_vi = COALESCE(p_payload->>'don_vi', '')
       WHERE id = v_bed.id;
    ELSIF v_ktx <> '' AND v_day <> '' AND v_room <> '' AND v_bed_num <> '' THEN
      INSERT INTO public.beds (ktx, day, phong_so, giuong, status, worker_id, ho_va_ten, ma_nv, don_vi)
      VALUES (v_ktx, v_day, v_room, v_bed_num, 'occupied', p_worker_id, v_ho_va_ten, v_ma_nv, COALESCE(p_payload->>'don_vi', ''))
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  -- 6. Auto-fulfill matching active bed reservation
  IF v_ktx <> '' AND v_day <> '' AND v_norm_room <> '' AND v_norm_bed <> '' AND to_regclass('public.bed_reservations') IS NOT NULL THEN
    UPDATE public.bed_reservations
       SET status = 'fulfilled',
           fulfilled_worker_id = p_worker_id::text,
           updated_at = v_now
     WHERE status = 'active'
       AND LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_ktx)
       AND LOWER(TRIM(COALESCE(day, ''))) = LOWER(v_day)
       AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) = v_norm_room
       AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) = v_norm_bed;
  END IF;

  -- 7. Mark registration approved
  UPDATE public.worker_registrations
     SET ho_va_ten = v_ho_va_ten,
         ma_nv = v_ma_nv,
         so_cccd = v_cccd,
         so_dien_thoai = COALESCE(p_payload->>'so_dien_thoai', ''),
         ngay_sinh = COALESCE(p_payload->>'ngay_sinh', ''),
         que_quan = COALESCE(NULLIF(p_payload->>'que_quan', ''), COALESCE(p_payload->>'ho_khau_tinh', '')),
         gioi_tinh = COALESCE(p_payload->>'gioi_tinh', ''),
         don_vi = COALESCE(p_payload->>'don_vi', ''),
         tieu_doan = COALESCE(p_payload->>'tieu_doan', ''),
         to_truong = COALESCE(p_payload->>'to_truong', ''),
         sdt_to_truong = COALESCE(p_payload->>'sdt_to_truong', ''),
         ho_khau_tinh = COALESCE(p_payload->>'ho_khau_tinh', ''),
         ktx = v_ktx,
         day = v_day,
         phong_so = v_room,
         giuong = v_bed_num,
         ngay_vao_ktx = COALESCE(p_payload->>'ngay_vao_ktx', ''),
         ghi_chu = COALESCE(p_payload->>'ghi_chu', ''),
         status = 'approved',
         reviewed_by = auth.uid(),
         reviewed_at = v_now
   WHERE id = p_registration_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'worker_id', p_worker_id,
    'registration_id', p_registration_id
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'Trùng dữ liệu duy nhất (CCCD đang lưu trú hoặc giường đã có người). Vui lòng kiểm tra lại.'
    );
  WHEN others THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_worker_registration_atomic(UUID, UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_worker_registration_atomic(UUID, UUID, JSONB) TO authenticated;

-- 14B. Atomic Batch Temporary Residence Update RPC (+ automatic tam_tru_batches ledger entry)
CREATE OR REPLACE FUNCTION public.bulk_update_tam_tru_atomic(
  p_worker_ids UUID[],
  p_status TEXT,
  p_loai TEXT DEFAULT 'tam_tru',
  p_ngay_dk TEXT DEFAULT '',
  p_het_han TEXT DEFAULT '',
  p_ma_ho_so TEXT DEFAULT '',
  p_source_label TEXT DEFAULT '',
  p_notes TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT := LOWER(TRIM(COALESCE(p_status, '')));
  v_loai TEXT := CASE WHEN LOWER(TRIM(COALESCE(p_loai, ''))) = 'luu_tru' THEN 'luu_tru' ELSE 'tam_tru' END;
  v_ngay_dk TEXT := LEFT(TRIM(COALESCE(p_ngay_dk, '')), 30);
  v_het_han TEXT := LEFT(TRIM(COALESCE(p_het_han, '')), 30);
  v_ma_ho_so TEXT := LEFT(TRIM(COALESCE(p_ma_ho_so, '')), 80);
  v_source TEXT := LEFT(TRIM(COALESCE(p_source_label, '')), 160);
  v_notes TEXT := LEFT(TRIM(COALESCE(p_notes, '')), 400);
  v_actor TEXT := '';
  v_total_req INTEGER := COALESCE(array_length(p_worker_ids, 1), 0);
  v_updated INTEGER := 0;
  v_ktx_scope TEXT := '';
  v_batch_id UUID := NULL;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không có quyền cập nhật trạng thái tạm trú.');
  END IF;

  IF v_total_req = 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Danh sách công nhân trống.');
  END IF;

  IF v_status NOT IN ('registered', 'unregistered') THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Trạng thái tạm trú không hợp lệ.');
  END IF;

  SELECT COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.email), ''), '')
    INTO v_actor
  FROM public.profiles p
  WHERE p.id = auth.uid()
  LIMIT 1;

  -- Compute KTX scope across authorized targets
  SELECT STRING_AGG(DISTINCT NULLIF(TRIM(w.ktx), ''), ', ')
    INTO v_ktx_scope
  FROM public.workers w
  WHERE w.id = ANY(p_worker_ids)
    AND public.can_access_block(w.ktx, w.day);

  -- Atomic update with strict block-level authorization per row
  IF v_status = 'registered' THEN
    UPDATE public.workers w
       SET tam_tru_status = 'registered',
           tam_tru_loai = v_loai,
           tam_tru_ngay_dk = CASE WHEN v_ngay_dk <> '' THEN v_ngay_dk ELSE COALESCE(w.tam_tru_ngay_dk, '') END,
           tam_tru_het_han = CASE WHEN v_het_han <> '' THEN v_het_han ELSE COALESCE(w.tam_tru_het_han, '') END,
           tam_tru_ma_ho_so = CASE WHEN v_ma_ho_so <> '' THEN v_ma_ho_so ELSE COALESCE(w.tam_tru_ma_ho_so, '') END
     WHERE w.id = ANY(p_worker_ids)
       AND public.can_access_block(w.ktx, w.day);
  ELSE
    UPDATE public.workers w
       SET tam_tru_status = 'unregistered'
     WHERE w.id = ANY(p_worker_ids)
       AND public.can_access_block(w.ktx, w.day);
  END IF;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'Không có công nhân nào được cập nhật (có thể nằm ngoài dãy bạn phụ trách).'
    );
  END IF;

  -- Record submission batch in tam_tru_batches ledger
  IF to_regclass('public.tam_tru_batches') IS NOT NULL THEN
    INSERT INTO public.tam_tru_batches (
      batch_code, tam_tru_status, tam_tru_loai, ngay_dk, het_han,
      worker_count, ktx_scope, source_label, notes, submitted_by, submitted_by_id
    ) VALUES (
      CASE
        WHEN v_ma_ho_so <> '' THEN v_ma_ho_so
        ELSE 'TT-' || TO_CHAR(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DDMMYY-HH24MI')
      END,
      v_status,
      v_loai,
      v_ngay_dk,
      v_het_han,
      v_updated,
      COALESCE(v_ktx_scope, ''),
      v_source,
      v_notes,
      COALESCE(v_actor, ''),
      auth.uid()
    )
    RETURNING id INTO v_batch_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'updated_count', v_updated,
    'skipped_count', GREATEST(0, v_total_req - v_updated),
    'batch_id', v_batch_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_update_tam_tru_atomic(UUID[], TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_update_tam_tru_atomic(UUID[], TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 14C. Upgrade rename_rooms_cascade_atomic() to also cascade pending QR registrations & checkout requests
CREATE OR REPLACE FUNCTION public.rename_rooms_cascade_atomic(
  p_ops JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_fac RECORD;
  v_worker RECORD;
  v_ticket RECORD;
  v_reg RECORD;
  v_co RECORD;
  v_next_phong TEXT;
  v_renamed_rooms INTEGER := 0;
  v_updated_beds INTEGER := 0;
  v_updated_workers INTEGER := 0;
  v_updated_units INTEGER := 0;
  v_updated_reservations INTEGER := 0;
  v_updated_tickets INTEGER := 0;
  v_updated_registrations INTEGER := 0;
  v_updated_checkouts INTEGER := 0;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Không có quyền đổi tên / đánh số phòng.');
  END IF;

  IF p_ops IS NULL OR jsonb_typeof(p_ops) <> 'array' OR jsonb_array_length(p_ops) = 0 THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Danh sách đổi tên phòng trống.');
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _tmp_rename_ops (
    facility_id TEXT,
    ktx TEXT,
    day TEXT,
    old_name TEXT,
    new_name TEXT,
    old_canonical TEXT,
    new_canonical TEXT,
    old_norm TEXT,
    new_norm TEXT
  ) ON COMMIT DROP;
  TRUNCATE _tmp_rename_ops;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_ops)
  LOOP
    SELECT id, ktx, day, phong_khu_vuc
      INTO v_fac
    FROM public.facilities
    WHERE id::text = COALESCE(v_item->>'facility_id', '')
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Không tìm thấy phòng có id=%', COALESCE(v_item->>'facility_id', '');
    END IF;

    IF NOT public.can_access_block(v_fac.ktx, v_fac.day) THEN
      RAISE EXCEPTION 'Bạn không có quyền đổi tên phòng thuộc dãy % (%).', v_fac.day, v_fac.ktx;
    END IF;

    IF TRIM(COALESCE(v_item->>'new_name', '')) = '' THEN
      RAISE EXCEPTION 'Tên phòng mới không được để trống (phòng cũ: %).', v_fac.phong_khu_vuc;
    END IF;

    INSERT INTO _tmp_rename_ops (
      facility_id, ktx, day, old_name, new_name,
      old_canonical, new_canonical, old_norm, new_norm
    ) VALUES (
      v_fac.id::text,
      TRIM(v_fac.ktx),
      TRIM(v_fac.day),
      TRIM(v_fac.phong_khu_vuc),
      TRIM(v_item->>'new_name'),
      public.canonical_room_code(v_fac.phong_khu_vuc),
      public.canonical_room_code(v_item->>'new_name'),
      public.norm_room_token(v_fac.phong_khu_vuc),
      public.norm_room_token(v_item->>'new_name')
    );
  END LOOP;

  -- 1. Two-phase update on facilities
  UPDATE public.facilities f
     SET phong_khu_vuc = '__REN_' || f.id::text
    FROM _tmp_rename_ops o
   WHERE f.id::text = o.facility_id
     AND o.old_name <> o.new_name;

  UPDATE public.facilities f
     SET phong_khu_vuc = o.new_name
    FROM _tmp_rename_ops o
   WHERE f.id::text = o.facility_id
     AND o.old_name <> o.new_name;
  GET DIAGNOSTICS v_renamed_rooms = ROW_COUNT;

  -- 2. Two-phase update on beds
  IF to_regclass('public.beds') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_bed_moves (
      bed_id TEXT PRIMARY KEY,
      target_phong TEXT
    ) ON COMMIT DROP;
    TRUNCATE _tmp_bed_moves;

    INSERT INTO _tmp_bed_moves (bed_id, target_phong)
    SELECT b.id::text, o.new_canonical
    FROM public.beds b
    JOIN _tmp_rename_ops o
      ON LOWER(TRIM(b.ktx)) = LOWER(o.ktx)
     AND LOWER(TRIM(b.day)) = LOWER(o.day)
     AND public.norm_room_token(b.phong_so) = o.old_norm
     AND o.old_norm <> o.new_norm
    ON CONFLICT (bed_id) DO NOTHING;

    UPDATE public.beds b
       SET phong_so = '__REN_' || b.id::text
      FROM _tmp_bed_moves m
     WHERE b.id::text = m.bed_id;

    UPDATE public.beds b
       SET phong_so = m.target_phong
      FROM _tmp_bed_moves m
     WHERE b.id::text = m.bed_id;
    GET DIAGNOSTICS v_updated_beds = ROW_COUNT;
  END IF;

  -- 3. Update workers
  IF to_regclass('public.workers') IS NOT NULL THEN
    FOR v_worker IN
      SELECT w.id, w.ktx, w.day, w.phong_so, o.new_name, o.new_canonical
      FROM public.workers w
      JOIN _tmp_rename_ops o
        ON LOWER(TRIM(COALESCE(w.ktx, ''))) = LOWER(o.ktx)
       AND LOWER(TRIM(COALESCE(w.day, ''))) = LOWER(o.day)
       AND public.norm_room_token(w.phong_so) = o.old_norm
       AND o.old_norm <> o.new_norm
    LOOP
      IF COALESCE(v_worker.phong_so, '') ~* '^phòng\s+' AND v_worker.new_name ~* '^phòng\s+' THEN
        v_next_phong := v_worker.new_name;
      ELSE
        v_next_phong := v_worker.new_canonical;
      END IF;

      UPDATE public.workers
         SET phong_so = v_next_phong,
             khoa_tra_cuu = COALESCE(v_worker.ktx, '') || '|' || COALESCE(v_worker.day, '') || '|' || v_next_phong
       WHERE id = v_worker.id;
      v_updated_workers := v_updated_workers + 1;
    END LOOP;
  END IF;

  -- 4. Two-phase update on room_units
  IF to_regclass('public.room_units') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_ru_moves (
      ru_id UUID PRIMARY KEY,
      target_phong TEXT
    ) ON COMMIT DROP;
    TRUNCATE _tmp_ru_moves;

    INSERT INTO _tmp_ru_moves (ru_id, target_phong)
    SELECT ru.id,
      CASE
        WHEN COALESCE(ru.phong_so, '') ~* '^phòng\s+' AND o.new_name ~* '^phòng\s+' THEN o.new_name
        ELSE o.new_canonical
      END
    FROM public.room_units ru
    JOIN _tmp_rename_ops o
      ON LOWER(TRIM(COALESCE(ru.ktx, ''))) = LOWER(o.ktx)
     AND LOWER(TRIM(COALESCE(ru.day_nha, ''))) = LOWER(o.day)
     AND public.norm_room_token(ru.phong_so) = o.old_norm
     AND o.old_norm <> o.new_norm
    WHERE COALESCE(ru.ktx, '') NOT IN ('__SYSTEM__', '__SYSTEM_CONFIG__')
    ON CONFLICT (ru_id) DO NOTHING;

    UPDATE public.room_units ru
       SET phong_so = '__REN_' || ru.id::text,
           updated_at = NOW()
      FROM _tmp_ru_moves m
     WHERE ru.id = m.ru_id;

    UPDATE public.room_units ru
       SET phong_so = m.target_phong,
           updated_at = NOW()
      FROM _tmp_ru_moves m
     WHERE ru.id = m.ru_id;
    GET DIAGNOSTICS v_updated_units = ROW_COUNT;
  END IF;

  -- 5. Two-phase update on bed_reservations
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_res_moves (
      res_id UUID PRIMARY KEY,
      target_phong TEXT
    ) ON COMMIT DROP;
    TRUNCATE _tmp_res_moves;

    INSERT INTO _tmp_res_moves (res_id, target_phong)
    SELECT br.id, o.new_canonical
    FROM public.bed_reservations br
    JOIN _tmp_rename_ops o
      ON LOWER(TRIM(COALESCE(br.ktx, ''))) = LOWER(o.ktx)
     AND LOWER(TRIM(COALESCE(br.day, ''))) = LOWER(o.day)
     AND public.norm_room_token(br.phong_so) = o.old_norm
     AND o.old_norm <> o.new_norm
    ON CONFLICT (res_id) DO NOTHING;

    UPDATE public.bed_reservations br
       SET phong_so = '__REN_' || br.id::text,
           updated_at = NOW()
      FROM _tmp_res_moves m
     WHERE br.id = m.res_id;

    UPDATE public.bed_reservations br
       SET phong_so = m.target_phong,
           updated_at = NOW()
      FROM _tmp_res_moves m
     WHERE br.id = m.res_id;
    GET DIAGNOSTICS v_updated_reservations = ROW_COUNT;
  END IF;

  -- 6. Update maintenance_tickets
  IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    FOR v_ticket IN
      SELECT t.id, t.phong_so, o.new_name, o.new_canonical
      FROM public.maintenance_tickets t
      JOIN _tmp_rename_ops o
        ON LOWER(TRIM(COALESCE(t.ktx, ''))) = LOWER(o.ktx)
       AND LOWER(TRIM(COALESCE(t.day, ''))) = LOWER(o.day)
       AND public.norm_room_token(t.phong_so) = o.old_norm
       AND o.old_norm <> o.new_norm
    LOOP
      v_next_phong := CASE
        WHEN COALESCE(v_ticket.phong_so, '') ~* '^phòng\s+' AND v_ticket.new_name ~* '^phòng\s+' THEN v_ticket.new_name
        ELSE v_ticket.new_canonical
      END;
      UPDATE public.maintenance_tickets SET phong_so = v_next_phong, updated_at = NOW() WHERE id = v_ticket.id;
      v_updated_tickets := v_updated_tickets + 1;
    END LOOP;
  END IF;

  -- 7. Update pending worker_registrations (NEW in Phase 3)
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    FOR v_reg IN
      SELECT r.id, r.phong_so, o.new_name, o.new_canonical
      FROM public.worker_registrations r
      JOIN _tmp_rename_ops o
        ON LOWER(TRIM(COALESCE(r.ktx, ''))) = LOWER(o.ktx)
       AND LOWER(TRIM(COALESCE(r.day, ''))) = LOWER(o.day)
       AND public.norm_room_token(r.phong_so) = o.old_norm
       AND o.old_norm <> o.new_norm
      WHERE COALESCE(r.status, 'pending') = 'pending'
    LOOP
      v_next_phong := CASE
        WHEN COALESCE(v_reg.phong_so, '') ~* '^phòng\s+' AND v_reg.new_name ~* '^phòng\s+' THEN v_reg.new_name
        ELSE v_reg.new_canonical
      END;
      UPDATE public.worker_registrations SET phong_so = v_next_phong WHERE id = v_reg.id;
      v_updated_registrations := v_updated_registrations + 1;
    END LOOP;
  END IF;

  -- 8. Update pending checkout_requests (NEW in Phase 3)
  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    FOR v_co IN
      SELECT c.id, c.phong_so, o.new_name, o.new_canonical
      FROM public.checkout_requests c
      JOIN _tmp_rename_ops o
        ON LOWER(TRIM(COALESCE(c.ktx, ''))) = LOWER(o.ktx)
       AND LOWER(TRIM(COALESCE(c.day, ''))) = LOWER(o.day)
       AND public.norm_room_token(c.phong_so) = o.old_norm
       AND o.old_norm <> o.new_norm
      WHERE COALESCE(c.status, 'pending') = 'pending'
    LOOP
      v_next_phong := CASE
        WHEN COALESCE(v_co.phong_so, '') ~* '^phòng\s+' AND v_co.new_name ~* '^phòng\s+' THEN v_co.new_name
        ELSE v_co.new_canonical
      END;
      UPDATE public.checkout_requests SET phong_so = v_next_phong, updated_at = NOW() WHERE id = v_co.id;
      v_updated_checkouts := v_updated_checkouts + 1;
    END LOOP;
  END IF;

  -- 9. Clean up abandoned empty beds on stale old room names
  IF to_regclass('public.beds') IS NOT NULL THEN
    DELETE FROM public.beds b
    WHERE b.status = 'empty'
      AND b.worker_id IS NULL
      AND EXISTS (
        SELECT 1 FROM _tmp_rename_ops o
        WHERE LOWER(TRIM(b.ktx)) = LOWER(o.ktx)
          AND LOWER(TRIM(b.day)) = LOWER(o.day)
          AND o.old_norm <> o.new_norm
          AND public.norm_room_token(b.phong_so) = o.old_norm
          AND NOT EXISTS (
            SELECT 1 FROM _tmp_rename_ops o2
            WHERE LOWER(o2.ktx) = LOWER(o.ktx)
              AND LOWER(o2.day) = LOWER(o.day)
              AND o2.new_norm = o.old_norm
          )
      );
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'renamed_rooms', v_renamed_rooms,
    'updated_beds', v_updated_beds,
    'updated_workers', v_updated_workers,
    'updated_units', v_updated_units,
    'updated_reservations', v_updated_reservations,
    'updated_tickets', v_updated_tickets,
    'updated_registrations', v_updated_registrations,
    'updated_checkouts', v_updated_checkouts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rename_rooms_cascade_atomic(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rename_rooms_cascade_atomic(JSONB) TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 16: SAFE DATA RETENTION PRUNING (500MB FREE GUARD) & HEALTH AUDIT V3
-- ════════════════════════════════════════════════════════════════════════════

-- 16A. Controlled Retention Pruning RPC (Admin-only, enforces hard safety floors, supports dry_run)
-- NEVER touches: workers, worker_stay_history, worker_blacklist, worker_disciplines,
--                tam_tru_batches, daily_occupancy_snapshots, shift_handover_logs.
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
  v_audit_cnt INTEGER := 0;
  v_reg_cnt INTEGER := 0;
  v_co_cnt INTEGER := 0;
  v_res_cnt INTEGER := 0;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được dọn gọn nhật ký & đơn cũ.';
  END IF;

  IF p_dry_run THEN
    IF to_regclass('public.audit_logs') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_audit_cnt
      FROM public.audit_logs
      WHERE created_at < v_audit_cutoff;
    END IF;

    IF to_regclass('public.worker_registrations') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_reg_cnt
      FROM public.worker_registrations
      WHERE status IN ('approved', 'rejected')
        AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
    END IF;

    IF to_regclass('public.checkout_requests') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_co_cnt
      FROM public.checkout_requests
      WHERE status IN ('approved', 'rejected')
        AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
    END IF;

    IF to_regclass('public.bed_reservations') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_res_cnt
      FROM public.bed_reservations
      WHERE status IN ('expired', 'cancelled', 'fulfilled')
        AND updated_at < v_res_cutoff;
    END IF;
  ELSE
    IF to_regclass('public.audit_logs') IS NOT NULL THEN
      DELETE FROM public.audit_logs
      WHERE created_at < v_audit_cutoff;
      GET DIAGNOSTICS v_audit_cnt = ROW_COUNT;
    END IF;

    IF to_regclass('public.worker_registrations') IS NOT NULL THEN
      DELETE FROM public.worker_registrations
      WHERE status IN ('approved', 'rejected')
        AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
      GET DIAGNOSTICS v_reg_cnt = ROW_COUNT;
    END IF;

    IF to_regclass('public.checkout_requests') IS NOT NULL THEN
      DELETE FROM public.checkout_requests
      WHERE status IN ('approved', 'rejected')
        AND COALESCE(reviewed_at, created_at) < v_qr_cutoff;
      GET DIAGNOSTICS v_co_cnt = ROW_COUNT;
    END IF;

    IF to_regclass('public.bed_reservations') IS NOT NULL THEN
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


-- 16B. Upgrade run_database_health_audit() to Phase 3 (checks all 19 security items + legal alerts)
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
  v_expired_res INTEGER := 0;
  v_stale_sessions INTEGER := 0;
  v_counts JSONB;
  v_legal_alerts JSONB := NULL;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được chạy chẩn đoán CSDL.';
  END IF;

  -- 1. Core tables & RLS enabled check (22 tables including tam_tru_batches)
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
    ('worker_stay_history'), ('daily_occupancy_snapshots'), ('tam_tru_batches')
  ) AS t(tbl);

  -- 2. Detect dangerous open public/anon write policies (including anon INSERT on worker-avatars!)
  SELECT COALESCE(jsonb_agg(row_warn), '[]'::jsonb)
  INTO v_open_rls_tables
  FROM (
    SELECT jsonb_build_object(
      'table', tablename,
      'policy', policyname,
      'cmd', cmd,
      'roles', roles
    ) AS row_warn
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (roles::text[] && ARRAY['public', 'anon'])
      AND cmd IN ('ALL', 'UPDATE', 'DELETE')
      AND tablename NOT IN ('worker_registrations', 'checkout_requests')
    UNION ALL
    SELECT jsonb_build_object(
      'table', 'storage.objects',
      'policy', policyname,
      'cmd', cmd,
      'roles', roles
    ) AS row_warn
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (roles::text[] && ARRAY['public', 'anon'])
      AND cmd IN ('ALL', 'INSERT', 'UPDATE', 'DELETE')
      AND (COALESCE(qual, '') LIKE '%worker-avatars%' OR COALESCE(with_check, '') LIKE '%worker-avatars%')
  ) w;

  -- 3. Phase 1 + Phase 2 + Phase 3 security & RPC checks
  v_rls_checks := jsonb_build_object(
    -- Phase 1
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
    ),
    -- Phase 2
    'storage_avatars_locked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND (roles::text[] && ARRAY['public', 'anon'])
        AND cmd IN ('ALL', 'UPDATE', 'DELETE')
        AND COALESCE(qual, '') LIKE '%worker-avatars%'
    ),
    'logs_append_only', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('audit_logs', 'worker_entry_log', 'worker_deletion_log')
        AND cmd IN ('ALL', 'UPDATE', 'DELETE')
    ),
    'qr_blacklist_trigger_ready', EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'worker_registrations' AND t.tgname = 'trg_guard_worker_registration_insert' AND NOT t.tgisinternal
    ),
    'rename_cascade_rpc_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'rename_rooms_cascade_atomic'
    ),
    'trigram_search_ready', EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = 'idx_workers_vn_trgm_search'
    ),
    'housekeeping_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'run_database_housekeeping'
    ),
    -- Phase 3
    'stay_history_trigger_fixed', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = 'archive_worker_stay_before_delete'
        AND pg_get_functiondef(p.oid) LIKE '%full_name%'
        AND pg_get_functiondef(p.oid) NOT LIKE '%p.name%'
    ),
    'cron_snapshot_fixed', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = '_capture_daily_occupancy_snapshot_internal'
    ),
    'legacy_rls_cleaned', (
      EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = 'can_access_block'
          AND pg_get_functiondef(p.oid) LIKE '%staff%'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND policyname IN (
            'auth_all_beds', 'auth_write_facilities', 'auth_all_room_units',
            'auth_all_duty_assignments', 'authenticated_insert_workers',
            'authenticated_update_workers', 'authenticated_delete_workers'
          )
      )
    ),
    'shift_handover_hardened', (
      EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'shift_handover_logs'
          AND policyname = 'shift_handover_update_sealed'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'shift_handover_logs'
          AND policyname IN ('shift_handover_select', 'shift_handover_insert', 'shift_handover_update')
      )
    ),
    'storage_anon_insert_blocked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND (roles::text[] && ARRAY['public', 'anon'])
        AND cmd IN ('INSERT', 'ALL')
        AND (COALESCE(qual, '') LIKE '%worker-avatars%' OR COALESCE(with_check, '') LIKE '%worker-avatars%')
    ),
    'phase3_atomic_rpcs_ready', (
      EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'approve_worker_registration_atomic')
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'bulk_update_tam_tru_atomic')
    ),
    'cccd_tamtru_schema_ready', (
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'cccd_ngay_het_han'
      )
      AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'tam_tru_het_han'
      )
      AND to_regclass('public.tam_tru_batches') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_legal_expiry_alerts_summary')
    ),
    'retention_cleanup_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'run_database_retention_cleanup'
    )
  );

  -- 4. Key indexes readiness (Phase 1 + Phase 2 + Phase 3)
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
    ('uniq_beds_active_worker'),
    ('idx_workers_vn_trgm_search'),
    ('idx_stay_history_vn_trgm_search'),
    ('idx_workers_cccd_het_han_date'),
    ('idx_workers_tam_tru_het_han_date'),
    ('idx_tam_tru_batches_created'),
    ('uniq_shift_handover_slot')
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

  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_expired_res
    FROM public.bed_reservations
    WHERE status = 'active' AND expected_date < v_today;
  END IF;

  IF to_regclass('public.attendance_sessions') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_stale_sessions
    FROM public.attendance_sessions
    WHERE is_active = TRUE
      AND session_date::text < TO_CHAR(v_today - 2, 'YYYY-MM-DD');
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
    'maintenance_tickets', CASE WHEN to_regclass('public.maintenance_tickets') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.maintenance_tickets) ELSE 0 END,
    'tam_tru_batches', CASE WHEN to_regclass('public.tam_tru_batches') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.tam_tru_batches) ELSE 0 END
  );

  -- 7. Legal expiry summary (Phase 3)
  v_legal_alerts := public.get_legal_expiry_alerts_summary(30, 15, 7);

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
      'unlinked_workers', v_unlinked_workers,
      'expired_reservations', v_expired_res,
      'stale_attendance_sessions', v_stale_sessions
    ),
    'counts', v_counts,
    'legal_alerts', v_legal_alerts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_health_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_health_audit() TO authenticated;
