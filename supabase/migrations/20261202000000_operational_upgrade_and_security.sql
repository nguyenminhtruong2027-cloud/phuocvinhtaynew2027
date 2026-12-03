-- ============================================================================
-- Migration: Operational Upgrade, System Settings & Security Hardening
-- File: supabase/migrations/20261202000000_operational_upgrade_and_security.sql
--
-- Includes (all idempotent / safe to re-run):
--   1. Dedicated `public.system_settings` table + auto-migration of legacy
--      sentinel rows from `room_units` (room order, 3D labels, bunk overrides,
--      fluctuation baseline, 3D campus layout).
--   2. Mask raw CCCD in `public.lookup_worker_qr(p_code)` for unauthenticated
--      (`anon`) visitors while preserving full data for authenticated staff.
--   3. Lock `technician` role out of sensitive HR/PII tables (`workers`,
--      `worker_registrations`, `checkout_requests`) at the database RLS level.
--   4. Enforce block-scoped RLS (`can_access_block`) on `public.bed_reservations`
--      so staff can only manage reservations within their assigned blocks.
--   5. Ensure `facilities.so_bo_giuong` column exists & expose
--      `public.check_operational_upgrade_ready()` health check RPC.
-- ============================================================================

-- 1. Ensure `so_bo_giuong` column exists on `facilities`
DO $$
BEGIN
  IF to_regclass('public.facilities') IS NOT NULL THEN
    ALTER TABLE public.facilities
      ADD COLUMN IF NOT EXISTS so_bo_giuong INTEGER;
  END IF;
END $$;

-- 2. Dedicated `public.system_settings` table
CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT DEFAULT ''
);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "system_settings_select_auth" ON public.system_settings;
CREATE POLICY "system_settings_select_auth"
  ON public.system_settings
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "system_settings_write_staff" ON public.system_settings;
CREATE POLICY "system_settings_write_staff"
  ON public.system_settings
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('super_admin', 'admin', 'staff')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('super_admin', 'admin', 'staff')
    )
  );

-- Migrate legacy sentinel JSON configs from `room_units` into `system_settings` (non-destructive)
DO $$
BEGIN
  IF to_regclass('public.room_units') IS NOT NULL THEN
    INSERT INTO public.system_settings (key, value, updated_at)
    SELECT
      CASE
        WHEN day_nha = '__ROOM_ORDER__' AND phong_so = 'order_v1' THEN 'room_order_v1'
        WHEN day_nha = '__FACILITY_BUNKS__' AND phong_so = 'bunk_sets_v1' THEN 'facility_bunks_v1'
        WHEN day_nha IN ('__3D_LABELS__', '__KTX3D_LABELS__') AND phong_so = 'labels_v1' THEN 'ktx3d_labels_v1'
        WHEN day_nha = '__FLUCTUATION__' AND phong_so = 'baseline_date' THEN 'fluctuation_baseline_v1'
        WHEN day_nha IN ('__3D_BLUEPRINT__', '__CAMPUS_LAYOUT__') THEN 'campus_layout_v1'
        ELSE NULL
      END AS setting_key,
      CASE
        WHEN LEFT(TRIM(COALESCE(room_label, '')), 1) IN ('{', '[')
          THEN room_label::jsonb
        ELSE to_jsonb(COALESCE(room_label, ''))
      END AS setting_val,
      now()
    FROM public.room_units
    WHERE ktx IN ('__SYSTEM__', '__SYSTEM_CONFIG__')
      AND (
        (day_nha = '__ROOM_ORDER__' AND phong_so = 'order_v1')
        OR (day_nha = '__FACILITY_BUNKS__' AND phong_so = 'bunk_sets_v1')
        OR (day_nha IN ('__3D_LABELS__', '__KTX3D_LABELS__') AND phong_so = 'labels_v1')
        OR (day_nha = '__FLUCTUATION__' AND phong_so = 'baseline_date')
        OR (day_nha IN ('__3D_BLUEPRINT__', '__CAMPUS_LAYOUT__'))
      )
    ON CONFLICT (key) DO NOTHING;
  END IF;
EXCEPTION
  WHEN others THEN
    -- Ignore malformed legacy JSON rows during backfill
    NULL;
END $$;

-- 3. Mask raw CCCD in public QR self-lookup RPC for unauthenticated (`anon`) callers
CREATE OR REPLACE FUNCTION public.lookup_worker_qr(p_code TEXT)
RETURNS TABLE (
  id UUID,
  ho_va_ten TEXT,
  ma_nv TEXT,
  cccd TEXT,
  ktx TEXT,
  day TEXT,
  phong_so TEXT,
  giuong TEXT,
  don_vi TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    w.id,
    w.ho_va_ten,
    w.ma_nv,
    CASE
      WHEN auth.uid() IS NOT NULL THEN w.cccd
      WHEN LENGTH(TRIM(COALESCE(w.cccd, ''))) >= 6 THEN
        LEFT(TRIM(w.cccd), 3) || REPEAT('*', GREATEST(3, LENGTH(TRIM(w.cccd)) - 6)) || RIGHT(TRIM(w.cccd), 3)
      WHEN LENGTH(TRIM(COALESCE(w.cccd, ''))) > 0 THEN '***'
      ELSE ''
    END AS cccd,
    w.ktx,
    w.day,
    w.phong_so,
    w.giuong,
    w.don_vi
  FROM public.workers w
  WHERE TRIM(COALESCE(p_code, '')) <> ''
    AND (
      TRIM(LOWER(COALESCE(w.ma_nv, ''))) = TRIM(LOWER(COALESCE(p_code, '')))
      OR TRIM(LOWER(COALESCE(w.cccd, ''))) = TRIM(LOWER(COALESCE(p_code, '')))
    )
  LIMIT 5;
$$;

REVOKE ALL ON FUNCTION public.lookup_worker_qr(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_worker_qr(TEXT) TO anon, authenticated;

-- 4. Lock `technician` role out of worker HR/PII tables at the database RLS level
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP POLICY IF EXISTS "workers_select_auth" ON public.workers;
    DROP POLICY IF EXISTS "auth_all_workers" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_non_technician" ON public.workers;
    CREATE POLICY "workers_select_non_technician"
      ON public.workers
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.role IN ('super_admin', 'admin', 'staff')
        )
      );
  END IF;

  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "worker_registrations_select_auth" ON public.worker_registrations;
    DROP POLICY IF EXISTS "auth_select_worker_registrations" ON public.worker_registrations;
    DROP POLICY IF EXISTS "auth_all_worker_registrations" ON public.worker_registrations;
    DROP POLICY IF EXISTS "worker_registrations_select_non_technician" ON public.worker_registrations;
    CREATE POLICY "worker_registrations_select_non_technician"
      ON public.worker_registrations
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.role IN ('super_admin', 'admin', 'staff')
        )
      );
  END IF;

  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS "checkout_requests_select_auth" ON public.checkout_requests;
    DROP POLICY IF EXISTS "auth_select_checkout_requests" ON public.checkout_requests;
    DROP POLICY IF EXISTS "auth_all_checkout_requests" ON public.checkout_requests;
    DROP POLICY IF EXISTS "checkout_requests_select_non_technician" ON public.checkout_requests;
    CREATE POLICY "checkout_requests_select_non_technician"
      ON public.checkout_requests
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.role IN ('super_admin', 'admin', 'staff')
        )
      );
  END IF;
END $$;

-- 5. Enforce block-scoped RLS (`can_access_block`) on `bed_reservations`
DO $$
BEGIN
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "bed_reservations_write_staff" ON public.bed_reservations;
    CREATE POLICY "bed_reservations_write_staff"
      ON public.bed_reservations
      FOR ALL
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()
            AND (
              p.role IN ('super_admin', 'admin')
              OR (p.role = 'staff' AND public.can_access_block(bed_reservations.day, bed_reservations.ktx))
            )
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid()
            AND (
              p.role IN ('super_admin', 'admin')
              OR (p.role = 'staff' AND public.can_access_block(bed_reservations.day, bed_reservations.ktx))
            )
        )
      );
  END IF;
END $$;

-- 6. Public-safe read-only RPC to display active reserved bed slots on /register (no PII)
CREATE OR REPLACE FUNCTION public.lookup_room_bed_reservations(p_ktx TEXT, p_day TEXT)
RETURNS TABLE (
  phong_so TEXT,
  giuong TEXT,
  group_name TEXT,
  expected_date DATE
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.phong_so, r.giuong, r.group_name, r.expected_date
  FROM public.bed_reservations r
  WHERE r.status = 'active'
    AND r.ktx = p_ktx
    AND r.day = p_day
    AND r.expected_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
$$;

REVOKE ALL ON FUNCTION public.lookup_room_bed_reservations(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_room_bed_reservations(TEXT, TEXT) TO anon, authenticated;

-- 7. Health check RPC for Admin Migration Diagnostics
CREATE OR REPLACE FUNCTION public.check_operational_upgrade_ready()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    to_regclass('public.system_settings') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'facilities'
        AND column_name = 'so_bo_giuong'
    );
$$;

REVOKE ALL ON FUNCTION public.check_operational_upgrade_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_operational_upgrade_ready() TO authenticated;
