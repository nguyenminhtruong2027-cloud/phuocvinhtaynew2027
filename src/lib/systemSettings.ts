'use client';

import { createClient } from '@/lib/supabase/client';
import { CACHE_KEYS, getCachedData, invalidateDomainCaches, setCachedData } from '@/lib/clientCache';
import { subscribeTableChanges } from '@/lib/realtimeHub';

export interface LegacySentinelSpec {
  ktx: string;
  day_nha: string;
  phong_so: string;
}

// Track whether `public.system_settings` is missing in the current DB so we don't spam 404s
let _systemSettingsMissing: boolean | null = null;
let _settingsHasVersionCol: boolean | null = null;
let _versionedRpcMissing = false;

// Single batched cache for ALL `public.system_settings` rows (turns 6-8 separate calls into 1!)
// Live changes are pushed instantly via Realtime, so a 15-minute TTL eliminates redundant polling.
const SETTINGS_TTL_MS = 15 * 60_000;
let _allSettingsMap: Record<string, unknown> | null = null;
let _settingsVersions: Record<string, number> = {};
let _allSettingsLoadedAt = 0;
let _inflightAllSettings: Promise<Record<string, unknown> | null> | null = null;
let _realtimeBound = false;
const _legacySentinelCache = new Map<string, { found: boolean; value: unknown; checkedAt: number }>();

export interface SaveSystemSettingResult {
  saved: boolean;
  source: 'system_settings' | 'room_units' | 'none';
  version?: number;
  conflict?: boolean;
  currentVersion?: number;
  error?: string;
}

export function getSystemSettingVersion(key: string): number | undefined {
  const v = _settingsVersions[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function isMissingSystemSettingsError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('system_settings') && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find'));
}

function isMissingRpcError(err: { code?: string; message?: string } | null | undefined, fnName: string): boolean {
  if (!err) return false;
  if (err.code === 'PGRST202' || err.code === '42883') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes(fnName.toLowerCase()) && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find'));
}

export function resetSystemSettingsAvailabilityFlag(): void {
  _systemSettingsMissing = null;
  _settingsHasVersionCol = null;
  _versionedRpcMissing = false;
  _allSettingsMap = null;
  _settingsVersions = {};
  _allSettingsLoadedAt = 0;
  _inflightAllSettings = null;
  _legacySentinelCache.clear();
}

export function invalidateSystemSettingsCache(): void {
  _allSettingsMap = null;
  _allSettingsLoadedAt = 0;
  _inflightAllSettings = null;
  _legacySentinelCache.clear();
  invalidateDomainCaches('settings');
}

/**
 * Pre-warms the global `system_settings` cache from `get_dashboard_bootstrap()`
 * so subsequent `fetchSystemSetting()` calls execute in 0ms with 0 network requests.
 */
export function hydrateSystemSettingsMap(map: Record<string, unknown> | null | undefined): void {
  if (!map || typeof map !== 'object') return;
  _systemSettingsMissing = false;
  _allSettingsMap = { ...map };
  _allSettingsLoadedAt = Date.now();
  setCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL, _allSettingsMap, { persist: true });
}

function ensureSettingsRealtimeInvalidation(): void {
  if (_realtimeBound || typeof window === 'undefined') return;
  _realtimeBound = true;
  subscribeTableChanges('system_settings', (payload) => {
    const row = (payload.new || payload.old) as { key?: string; value?: unknown; version?: number } | undefined;
    if (payload.eventType === 'DELETE' && row?.key && _allSettingsMap) {
      const next = { ..._allSettingsMap };
      delete next[row.key];
      delete _settingsVersions[row.key];
      _allSettingsMap = next;
      _allSettingsLoadedAt = Date.now();
      setCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL, next, { persist: true });
      return;
    }
    if ((payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') && row?.key && _allSettingsMap) {
      const next = { ..._allSettingsMap, [row.key]: row.value };
      if (typeof row.version === 'number') {
        _settingsVersions = { ..._settingsVersions, [row.key]: row.version };
      }
      _allSettingsMap = next;
      _allSettingsLoadedAt = Date.now();
      setCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL, next, { persist: true });
      return;
    }
    _allSettingsLoadedAt = 0;
  });
}

/**
 * Fetches ALL key-value pairs from `public.system_settings` in ONE lightweight query
 * with 60s TTL, in-flight deduplication, L2 sessionStorage hydration, and Realtime patching.
 */
export async function fetchAllSystemSettings(
  forceRefresh = false
): Promise<Record<string, unknown> | null> {
  if (_systemSettingsMissing === true && !forceRefresh) return null;
  ensureSettingsRealtimeInvalidation();

  const now = Date.now();
  if (!forceRefresh && _allSettingsMap && now - _allSettingsLoadedAt < SETTINGS_TTL_MS) {
    return _allSettingsMap;
  }

  if (!forceRefresh && !_allSettingsMap) {
    const warm = getCachedData<Record<string, unknown>>(CACHE_KEYS.SYSTEM_SETTINGS_ALL, SETTINGS_TTL_MS, { persist: true });
    if (warm) {
      _allSettingsMap = warm;
      _allSettingsLoadedAt = now;
      return warm;
    }
  }

  if (!forceRefresh && _inflightAllSettings) {
    return _inflightAllSettings;
  }

  _inflightAllSettings = (async () => {
    try {
      const supabase = createClient();
      let rows: Array<{ key?: string; value?: unknown; version?: number }> | null = null;
      let queryErr: { code?: string; message?: string } | null = null;

      if (_settingsHasVersionCol !== false) {
        const res = await supabase.from('system_settings').select('key, value, version');
        if (!res.error) {
          _settingsHasVersionCol = true;
          rows = (res.data || []) as Array<{ key?: string; value?: unknown; version?: number }>;
        } else if (String(res.error.message || '').toLowerCase().includes('version')) {
          _settingsHasVersionCol = false;
        } else {
          queryErr = res.error;
        }
      }

      if (!rows && !queryErr) {
        const fallback = await supabase.from('system_settings').select('key, value');
        if (fallback.error) {
          queryErr = fallback.error;
        } else {
          rows = (fallback.data || []) as Array<{ key?: string; value?: unknown }>;
        }
      }

      if (queryErr) {
        if (isMissingSystemSettingsError(queryErr)) {
          _systemSettingsMissing = true;
        }
        return _allSettingsMap;
      }

      _systemSettingsMissing = false;
      const map: Record<string, unknown> = {};
      const versions: Record<string, number> = { ..._settingsVersions };
      (rows || []).forEach((row) => {
        if (row?.key) {
          map[row.key] = row.value;
          if (typeof row.version === 'number') {
            versions[row.key] = row.version;
          }
        }
      });
      _allSettingsMap = map;
      _settingsVersions = versions;
      _allSettingsLoadedAt = Date.now();
      setCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL, map, { persist: true });
      return map;
    } catch {
      return _allSettingsMap;
    } finally {
      _inflightAllSettings = null;
    }
  })();

  return _inflightAllSettings;
}

/**
 * Reads a JSON configuration object from the batched `public.system_settings` cache first,
 * falling back seamlessly to the legacy `room_units` sentinel row if the
 * `system_settings` table has not been migrated yet or has no row for this key.
 */
export async function fetchSystemSetting<T>(
  key: string,
  legacySentinel?: LegacySentinelSpec,
  forceRefresh = false
): Promise<{ found: boolean; value: T | null; source: 'system_settings' | 'room_units' | 'none' }> {
  if (_systemSettingsMissing !== true) {
    const allMap = await fetchAllSystemSettings(forceRefresh);
    if (allMap && Object.prototype.hasOwnProperty.call(allMap, key)) {
      const val = allMap[key];
      if (val !== null && val !== undefined) {
        return { found: true, value: val as T, source: 'system_settings' };
      }
    }
  }

  if (legacySentinel) {
    const sentinelKey = `${legacySentinel.ktx}|${legacySentinel.day_nha}|${legacySentinel.phong_so}`;
    const cachedSentinel = _legacySentinelCache.get(sentinelKey);
    if (!forceRefresh && cachedSentinel && Date.now() - cachedSentinel.checkedAt < SETTINGS_TTL_MS) {
      if (cachedSentinel.found) {
        return { found: true, value: cachedSentinel.value as T, source: 'room_units' };
      }
      return { found: false, value: null, source: 'none' };
    }

    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('room_units')
        .select('room_label')
        .eq('ktx', legacySentinel.ktx)
        .eq('day_nha', legacySentinel.day_nha)
        .eq('phong_so', legacySentinel.phong_so)
        .maybeSingle();

      if (!error && data && typeof data.room_label === 'string' && data.room_label.trim()) {
        const raw = data.room_label.trim();
        const parsed =
          raw.startsWith('{') || raw.startsWith('[') ? (JSON.parse(raw) as T) : (raw as unknown as T);
        _legacySentinelCache.set(sentinelKey, { found: true, value: parsed, checkedAt: Date.now() });
        return { found: true, value: parsed, source: 'room_units' };
      }
      if (!error) {
        _legacySentinelCache.set(sentinelKey, { found: false, value: null, checkedAt: Date.now() });
      }
    } catch {
      // ignore fallback errors
    }
  }

  return { found: false, value: null, source: 'none' };
}

/**
 * Persists a JSON configuration object to `public.system_settings` and updates the shared cache immediately.
 * Falls back transparently to the legacy `room_units` sentinel row if
 * `system_settings` is not yet deployed in Supabase.
 */
export async function saveSystemSetting<T>(
  key: string,
  value: T,
  legacySentinel?: LegacySentinelSpec,
  updatedBy?: string,
  expectedVersion?: number
): Promise<SaveSystemSettingResult> {
  const supabase = createClient();

  if (_systemSettingsMissing !== true) {
    if (!_versionedRpcMissing) {
      try {
        const versionArg = expectedVersion ?? _settingsVersions[key] ?? null;
        const { data, error } = await supabase.rpc('save_system_setting_versioned', {
          p_key: key,
          p_value: value as unknown as Record<string, unknown>,
          p_expected_version: versionArg,
          p_updated_by: updatedBy || '',
        });
        if (!error && data && typeof data === 'object') {
          const payload = data as {
            ok?: boolean;
            conflict?: boolean;
            version?: number;
            current_version?: number;
            error?: string;
          };
          if (payload.conflict) {
            return {
              saved: false,
              source: 'system_settings',
              conflict: true,
              currentVersion: payload.current_version,
              error: payload.error || 'Cấu hình đã được cập nhật bởi phiên khác. Vui lòng tải lại trước khi lưu.',
            };
          }
          if (payload.ok !== false) {
            _systemSettingsMissing = false;
            _allSettingsMap = { ...(_allSettingsMap || {}), [key]: value };
            if (typeof payload.version === 'number') {
              _settingsVersions = { ..._settingsVersions, [key]: payload.version };
            }
            _allSettingsLoadedAt = Date.now();
            setCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL, _allSettingsMap, { persist: true });
            return { saved: true, source: 'system_settings', version: payload.version };
          }
          return { saved: false, source: 'system_settings', error: payload.error || 'Không thể lưu cấu hình.' };
        }
        if (error) {
          if (isMissingRpcError(error, 'save_system_setting_versioned')) {
            _versionedRpcMissing = true;
          } else if (isMissingSystemSettingsError(error)) {
            _systemSettingsMissing = true;
          } else {
            return { saved: false, source: 'system_settings', error: error.message };
          }
        }
      } catch {
        // fall through to direct upsert
      }
    }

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
          _allSettingsMap = { ...(_allSettingsMap || {}), [key]: value };
          _allSettingsLoadedAt = Date.now();
          setCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL, _allSettingsMap, { persist: true });
          return { saved: true, source: 'system_settings' };
        }
        if (isMissingSystemSettingsError(error)) {
          _systemSettingsMissing = true;
        }
      } catch {
        // fall through to legacy sentinel
      }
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
DROP POLICY IF EXISTS "system_settings_write_admin_keys" ON public.system_settings;
CREATE POLICY "system_settings_write_admin_keys"
  ON public.system_settings FOR ALL TO authenticated
  USING (
    "key" IN ('operational_policy', 'ktx_zones_registry_v1', 'fluctuation_baseline_v1', 'campus_layout_v1', 'facility_bunks_v1', 'ktx3d_labels_v1')
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin'))
  )
  WITH CHECK (
    "key" IN ('operational_policy', 'ktx_zones_registry_v1', 'fluctuation_baseline_v1', 'campus_layout_v1', 'facility_bunks_v1', 'ktx3d_labels_v1')
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin'))
  );

DROP POLICY IF EXISTS "system_settings_write_operational_keys" ON public.system_settings;
CREATE POLICY "system_settings_write_operational_keys"
  ON public.system_settings FOR ALL TO authenticated
  USING (
    "key" NOT IN ('operational_policy', 'ktx_zones_registry_v1', 'fluctuation_baseline_v1', 'campus_layout_v1', 'facility_bunks_v1', 'ktx3d_labels_v1')
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff'))
  )
  WITH CHECK (
    "key" NOT IN ('operational_policy', 'ktx_zones_registry_v1', 'fluctuation_baseline_v1', 'campus_layout_v1', 'facility_bunks_v1', 'ktx3d_labels_v1')
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'staff'))
  );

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
      USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND (p.role IN ('super_admin', 'admin') OR (p.role = 'staff' AND public.can_access_block(bed_reservations.ktx, bed_reservations.day)))))
      WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND (p.role IN ('super_admin', 'admin') OR (p.role = 'staff' AND public.can_access_block(bed_reservations.ktx, bed_reservations.day)))));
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
