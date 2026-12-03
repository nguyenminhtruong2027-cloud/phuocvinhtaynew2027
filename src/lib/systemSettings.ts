'use client';

import { createClient } from '@/lib/supabase/client';

export interface LegacySentinelSpec {
  ktx: string;
  day_nha: string;
  phong_so: string;
}

// Track whether `public.system_settings` is missing in the current DB so we don't spam 404s
let _systemSettingsMissing: boolean | null = null;

function isMissingSystemSettingsError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('system_settings') && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find'));
}

export function resetSystemSettingsAvailabilityFlag(): void {
  _systemSettingsMissing = null;
}

/**
 * Reads a JSON configuration object from `public.system_settings` first,
 * falling back seamlessly to the legacy `room_units` sentinel row if the
 * `system_settings` table has not been migrated yet or has no row for this key.
 */
export async function fetchSystemSetting<T>(
  key: string,
  legacySentinel?: LegacySentinelSpec
): Promise<{ found: boolean; value: T | null; source: 'system_settings' | 'room_units' | 'none' }> {
  const supabase = createClient();

  if (_systemSettingsMissing !== true) {
    try {
      const { data, error } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', key)
        .maybeSingle();

      if (error) {
        if (isMissingSystemSettingsError(error)) {
          _systemSettingsMissing = true;
        }
      } else {
        _systemSettingsMissing = false;
        if (data && data.value !== null && data.value !== undefined) {
          return { found: true, value: data.value as T, source: 'system_settings' };
        }
      }
    } catch {
      // fall through to legacy sentinel
    }
  }

  if (legacySentinel) {
    try {
      const { data, error } = await supabase
        .from('room_units')
        .select('room_label')
        .eq('ktx', legacySentinel.ktx)
        .eq('day_nha', legacySentinel.day_nha)
        .eq('phong_so', legacySentinel.phong_so)
        .maybeSingle();

      if (!error && data && typeof data.room_label === 'string' && data.room_label.trim()) {
        const raw = data.room_label.trim();
        if (raw.startsWith('{') || raw.startsWith('[')) {
          return { found: true, value: JSON.parse(raw) as T, source: 'room_units' };
        }
        return { found: true, value: raw as unknown as T, source: 'room_units' };
      }
    } catch {
      // ignore fallback errors
    }
  }

  return { found: false, value: null, source: 'none' };
}

/**
 * Persists a JSON configuration object to `public.system_settings`.
 * Falls back transparently to the legacy `room_units` sentinel row if
 * `system_settings` is not yet deployed in Supabase.
 */
export async function saveSystemSetting<T>(
  key: string,
  value: T,
  legacySentinel?: LegacySentinelSpec,
  updatedBy?: string
): Promise<{ saved: boolean; source: 'system_settings' | 'room_units' | 'none' }> {
  const supabase = createClient();

  if (_systemSettingsMissing !== true) {
    try {
      const { error } = await supabase.from('system_settings').upsert(
        {
          key,
          value: value as unknown as Record<string, unknown>,
          updated_at: new Date().toISOString(),
          updated_by: updatedBy || '',
        },
        { onConflict: 'key' }
      );
      if (!error) {
        _systemSettingsMissing = false;
        return { saved: true, source: 'system_settings' };
      }
      if (isMissingSystemSettingsError(error)) {
        _systemSettingsMissing = true;
      }
    } catch {
      // fall through to legacy sentinel
    }
  }

  if (legacySentinel) {
    try {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      const { error } = await supabase.from('room_units').upsert(
        {
          ktx: legacySentinel.ktx,
          day_nha: legacySentinel.day_nha,
          phong_so: legacySentinel.phong_so,
          room_label: serialized,
        },
        { onConflict: 'ktx,day_nha,phong_so' }
      );
      if (!error) {
        return { saved: true, source: 'room_units' };
      }
    } catch {
      // ignore
    }
  }

  return { saved: false, source: 'none' };
}

export const OPERATIONAL_UPGRADE_SECURITY_SQL = `-- Nâng cấp vận hành, Bảng system_settings, Che CCCD công khai & Siết quyền RLS
DO $$
BEGIN
  IF to_regclass('public.facilities') IS NOT NULL THEN
    ALTER TABLE public.facilities ADD COLUMN IF NOT EXISTS so_bo_giuong INTEGER;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT DEFAULT ''
);

ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "system_settings_select_auth" ON public.system_settings;
CREATE POLICY "system_settings_select_auth"
  ON public.system_settings FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "system_settings_write_staff" ON public.system_settings;
CREATE POLICY "system_settings_write_staff"
  ON public.system_settings FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff')));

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
      END,
      CASE WHEN LEFT(TRIM(COALESCE(room_label, '')), 1) IN ('{', '[') THEN room_label::jsonb ELSE to_jsonb(COALESCE(room_label, '')) END,
      now()
    FROM public.room_units
    WHERE ktx IN ('__SYSTEM__', '__SYSTEM_CONFIG__')
      AND ((day_nha = '__ROOM_ORDER__' AND phong_so = 'order_v1') OR (day_nha = '__FACILITY_BUNKS__' AND phong_so = 'bunk_sets_v1') OR (day_nha IN ('__3D_LABELS__', '__KTX3D_LABELS__') AND phong_so = 'labels_v1') OR (day_nha = '__FLUCTUATION__' AND phong_so = 'baseline_date') OR day_nha IN ('__3D_BLUEPRINT__', '__CAMPUS_LAYOUT__'))
    ON CONFLICT (key) DO NOTHING;
  END IF;
EXCEPTION WHEN others THEN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.lookup_worker_qr(p_code TEXT)
RETURNS TABLE (id UUID, ho_va_ten TEXT, ma_nv TEXT, cccd TEXT, ktx TEXT, day TEXT, phong_so TEXT, giuong TEXT, don_vi TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT w.id, w.ho_va_ten, w.ma_nv,
    CASE
      WHEN auth.uid() IS NOT NULL THEN w.cccd
      WHEN LENGTH(TRIM(COALESCE(w.cccd, ''))) >= 6 THEN LEFT(TRIM(w.cccd), 3) || REPEAT('*', GREATEST(3, LENGTH(TRIM(w.cccd)) - 6)) || RIGHT(TRIM(w.cccd), 3)
      WHEN LENGTH(TRIM(COALESCE(w.cccd, ''))) > 0 THEN '***'
      ELSE ''
    END AS cccd,
    w.ktx, w.day, w.phong_so, w.giuong, w.don_vi
  FROM public.workers w
  WHERE TRIM(COALESCE(p_code, '')) <> ''
    AND (TRIM(LOWER(COALESCE(w.ma_nv, ''))) = TRIM(LOWER(COALESCE(p_code, ''))) OR TRIM(LOWER(COALESCE(w.cccd, ''))) = TRIM(LOWER(COALESCE(p_code, ''))))
  LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.lookup_worker_qr(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_worker_qr(TEXT) TO anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP POLICY IF EXISTS "workers_select_auth" ON public.workers;
    DROP POLICY IF EXISTS "auth_all_workers" ON public.workers;
    DROP POLICY IF EXISTS "workers_select_non_technician" ON public.workers;
    CREATE POLICY "workers_select_non_technician" ON public.workers FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff')));
  END IF;
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "worker_registrations_select_auth" ON public.worker_registrations;
    DROP POLICY IF EXISTS "auth_select_worker_registrations" ON public.worker_registrations;
    DROP POLICY IF EXISTS "auth_all_worker_registrations" ON public.worker_registrations;
    DROP POLICY IF EXISTS "worker_registrations_select_non_technician" ON public.worker_registrations;
    CREATE POLICY "worker_registrations_select_non_technician" ON public.worker_registrations FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff')));
  END IF;
  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    DROP POLICY IF EXISTS "checkout_requests_select_auth" ON public.checkout_requests;
    DROP POLICY IF EXISTS "auth_select_checkout_requests" ON public.checkout_requests;
    DROP POLICY IF EXISTS "auth_all_checkout_requests" ON public.checkout_requests;
    DROP POLICY IF EXISTS "checkout_requests_select_non_technician" ON public.checkout_requests;
    CREATE POLICY "checkout_requests_select_non_technician" ON public.checkout_requests FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff')));
  END IF;
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "bed_reservations_write_staff" ON public.bed_reservations;
    CREATE POLICY "bed_reservations_write_staff" ON public.bed_reservations FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND (p.role IN ('super_admin', 'admin') OR (p.role = 'staff' AND public.can_access_block(bed_reservations.day, bed_reservations.ktx)))))
      WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND (p.role IN ('super_admin', 'admin') OR (p.role = 'staff' AND public.can_access_block(bed_reservations.day, bed_reservations.ktx)))));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lookup_room_bed_reservations(p_ktx TEXT, p_day TEXT)
RETURNS TABLE (phong_so TEXT, giuong TEXT, group_name TEXT, expected_date DATE)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.phong_so, r.giuong, r.group_name, r.expected_date
  FROM public.bed_reservations r
  WHERE r.status = 'active' AND r.ktx = p_ktx AND r.day = p_day
    AND r.expected_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
$$;
REVOKE ALL ON FUNCTION public.lookup_room_bed_reservations(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_room_bed_reservations(TEXT, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_operational_upgrade_ready()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT to_regclass('public.system_settings') IS NOT NULL
    AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'facilities' AND column_name = 'so_bo_giuong');
$$;
REVOKE ALL ON FUNCTION public.check_operational_upgrade_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_operational_upgrade_ready() TO authenticated;`;
