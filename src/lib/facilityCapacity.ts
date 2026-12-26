import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';

export type RoomCapacityMap = Record<string, number>;

export function normalizeRoomLabel(raw: string): string {
  if (!raw) return '';
  let cleaned = String(raw).normalize('NFC').trim();
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/^(?:phòng|phong|p[.\s]*)\s*/i, '').trim();
  }
  if (/^\d+$/.test(cleaned)) {
    return String(parseInt(cleaned, 10));
  }
  return cleaned.toLowerCase();
}

/**
 * Formats room name cleanly for grid badges, cell headers, and drawer titles:
 * - "Phòng 1" -> "P.1"
 * - "1" -> "P.1"
 * - "P.1" or "P1" -> "P.1"
 * - "Phòng 102" -> "P.102"
 * - "Phòng ở" -> "P.Ở"
 * - "Phòng ở 1" -> "P.1"
 * - Prevents redundant "P.Phòng ..." or truncated "P.Phòn..."
 */
export function formatRoomDisplay(raw: string): string {
  if (!raw) return 'P.—';
  const str = raw.trim();

  // If already starts with "P." or "P "
  const pMatch = str.match(/^P[.\s]+(.+)$/i);
  if (pMatch) {
    const rest = pMatch[1].trim();
    const cleanRest = rest.replace(/^Phòng\s*/i, '');
    return `P.${cleanRest || rest}`;
  }

  // If starts with "Phòng"
  const phongMatch = str.match(/^Phòng\s*(.*)$/i);
  if (phongMatch) {
    const rest = phongMatch[1].trim();
    if (rest) {
      const subDigit = rest.match(/^(?:ở\s*)?(\d+[A-Za-z]?)$/i);
      if (subDigit) {
        return `P.${subDigit[1]}`;
      }
      if (rest.toLowerCase() === 'ở') {
        return 'P.Ở';
      }
      // Named functional room like "Phòng BQL" / "Phòng Y tế" -> keep readable name
      if (!/\d/.test(rest)) {
        return rest;
      }
      return `P.${rest}`;
    }
    return 'Phòng';
  }

  // Pure digits or room codes containing a digit e.g. "1", "12", "102A", "A1"
  if (/^[a-zA-Z0-9_\-]+$/.test(str) && /\d/.test(str)) {
    return `P.${str}`;
  }

  // Named areas without digits (e.g. "BQL", "Kho", "Y tế", "Nhà ăn", "Bảo vệ")
  return str;
}

export function extractRoomNumber(raw: string): string {
  if (!raw) return '';
  let cleaned = String(raw).normalize('NFC').trim();
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/^(?:phòng|phong|p[.\s]*)\s*/i, '').trim();
  }
  if (/^\d+$/.test(cleaned)) {
    return String(parseInt(cleaned, 10));
  }
  return cleaned;
}

export function buildRoomKey(ktx: string, day: string, phong: string): string {
  return `${(ktx || '').trim()}||${(day || '').trim()}||${normalizeRoomLabel(phong)}`;
}

export const BUNK_CAPACITY_MULTIPLIER = 2;

export function deriveBunkBedSets(
  capacity: number,
  roomType?: 'accommodation' | 'functional'
): number {
  if (roomType === 'functional') return 0;
  const clean = Math.max(0, Math.floor(Number(capacity) || 0));
  return Math.ceil(clean / BUNK_CAPACITY_MULTIPLIER);
}

export function deriveCapacityFromBunks(
  bunkSets: number,
  roomType?: 'accommodation' | 'functional'
): number {
  if (roomType === 'functional') return 0;
  const clean = Math.max(0, Math.floor(Number(bunkSets) || 0));
  return clean * BUNK_CAPACITY_MULTIPLIER;
}

export function resolveFacilityBunkSets(row: {
  giuong?: number | null;
  so_bo_giuong?: number | null;
  room_type?: 'accommodation' | 'functional';
}): number {
  if (row?.so_bo_giuong !== null && row?.so_bo_giuong !== undefined && row?.so_bo_giuong !== ('' as unknown as number)) {
    const parsed = Number(row.so_bo_giuong);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return deriveBunkBedSets(Number(row?.giuong ?? 0), row?.room_type);
}

export function isCustomCapacity(
  bunkSets: number,
  capacity: number,
  roomType?: 'accommodation' | 'functional'
): boolean {
  if (roomType === 'functional') return false;
  const b = Math.max(0, Math.floor(Number(bunkSets) || 0));
  const c = Math.max(0, Math.floor(Number(capacity) || 0));
  return c !== b * BUNK_CAPACITY_MULTIPLIER;
}

export function isMissingBunkColumnError(error: unknown): boolean {
  if (!error) return false;
  const msg =
    typeof error === 'string'
      ? error
      : typeof (error as { message?: unknown }).message === 'string'
        ? String((error as { message: string }).message)
        : '';
  const lower = msg.toLowerCase();
  return (
    lower.includes('so_bo_giuong') &&
    (lower.includes('column') || lower.includes('schema cache') || lower.includes('does not exist') || lower.includes('could not find'))
  );
}

// ─── Fallback storage for `so_bo_giuong` overrides before SQL migration runs ──
const BUNK_OVERRIDES_LOCAL_KEY = 'ktx_facility_bunk_sets_v1';
const BUNK_OVERRIDES_SENTINEL = {
  ktx: '__SYSTEM__',
  day_nha: '__FACILITY_BUNKS__',
  phong_so: 'bunk_sets_v1',
};

export type BunkOverridesMap = Record<string, number>;

function sanitizeBunkOverridesMap(raw: unknown): BunkOverridesMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: BunkOverridesMap = {};
  Object.entries(raw as Record<string, unknown>).forEach(([k, v]) => {
    const cleanKey = k.trim();
    const num = Number(v);
    if (cleanKey && Number.isFinite(num) && num >= 0) {
      out[cleanKey] = Math.floor(num);
    }
  });
  return out;
}

export function loadLocalBunkOverrides(): BunkOverridesMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BUNK_OVERRIDES_LOCAL_KEY);
    if (!raw) return {};
    return sanitizeBunkOverridesMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveLocalBunkOverrides(map: BunkOverridesMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BUNK_OVERRIDES_LOCAL_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export async function fetchBunkOverridesMap(): Promise<BunkOverridesMap> {
  const local = loadLocalBunkOverrides();
  try {
    const res = await fetchSystemSetting<BunkOverridesMap>('facility_bunks_v1', BUNK_OVERRIDES_SENTINEL);
    if (res.found && res.value && typeof res.value === 'object') {
      const parsed = sanitizeBunkOverridesMap(res.value);
      saveLocalBunkOverrides(parsed);
      return parsed;
    }
  } catch {
    // fallback to local
  }
  return local;
}

export async function saveBunkOverridesBatch(
  entries: Array<{
    ktx: string;
    day: string;
    phong_khu_vuc: string;
    so_bo_giuong: number;
    giuong: number;
    room_type?: 'accommodation' | 'functional';
  }>
): Promise<void> {
  if (!entries || entries.length === 0) return;
  const current = await fetchBunkOverridesMap();
  const next: BunkOverridesMap = { ...current };

  for (const item of entries) {
    const key = buildRoomKey(item.ktx, item.day, item.phong_khu_vuc);
    if (!key) continue;
    const expected = deriveBunkBedSets(item.giuong, item.room_type);
    const cleanBunks = Math.max(0, Math.floor(Number(item.so_bo_giuong) || 0));
    if (cleanBunks === expected) {
      delete next[key];
    } else {
      next[key] = cleanBunks;
    }
  }

  saveLocalBunkOverrides(next);
  try {
    await saveSystemSetting('facility_bunks_v1', next, BUNK_OVERRIDES_SENTINEL);
  } catch {
    // non-blocking fallback
  }
}

export interface FacilityItem {
  id?: string;
  ktx: string;
  day: string;
  phong_khu_vuc: string;
  /** Số bộ giường tầng vật lý (tài sản CSVC). 1 bộ = 2 chỗ mặc định. */
  so_bo_giuong?: number | null;
  /** Sức chứa thực tế (số chỗ nằm / số giường đơn G1..GN). */
  giuong: number;
  dieu_hoa?: number;
  tu?: number;
  quat?: number;
  o_cam_dien?: number;
  remote?: number;
  bong_tuyp?: number;
  ban_an?: number;
  ghe_an?: number;
  ghi_chu?: string;
  room_type?: 'accommodation' | 'functional';
  is_visible?: boolean;
  [key: string]: any;
}

function normalizeKtxKeyCompact(raw?: string | null): string {
  return String(raw || '').normalize('NFC').replace(/[\s\-_.]+/g, '').toLowerCase();
}

function normalizeDayKeyLocal(raw?: string | null): string {
  let cleaned = String(raw || '').normalize('NFC').trim();
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/^(?:dãy|day|khu|block|d[.\s]*)\s*/i, '').trim();
  }
  if (/^\d+$/.test(cleaned)) {
    return String(parseInt(cleaned, 10));
  }
  return cleaned.toLowerCase();
}

function buildNormalizedRoomLookupKey(ktx: string, day: string, phong: string): string {
  return `${normalizeKtxKeyCompact(ktx)}||${normalizeDayKeyLocal(day)}||${normalizeRoomLabel(phong)}`;
}

function findRoomCapacityValue(
  map: RoomCapacityMap,
  ktx: string,
  day: string,
  phong: string
): { found: boolean; value: number } {
  const exactKey = buildRoomKey(ktx, day, phong);
  if (Object.prototype.hasOwnProperty.call(map, exactKey)) {
    const val = map[exactKey];
    return { found: true, value: Number.isFinite(val) && val >= 0 ? val : 0 };
  }
  const targetNorm = buildNormalizedRoomLookupKey(ktx, day, phong);
  let matched = false;
  let resolvedVal = 0;
  for (const [k, rawVal] of Object.entries(map)) {
    const parts = k.split('||');
    if (parts.length < 3) continue;
    const normK = buildNormalizedRoomLookupKey(parts[0], parts[1], parts.slice(2).join('||'));
    if (normK !== targetNorm) continue;
    const v = Number.isFinite(rawVal) && rawVal >= 0 ? rawVal : 0;
    if (!matched) {
      matched = true;
      resolvedVal = v;
    } else if (v === 0) {
      // Conflicting duplicate where one row is functional/hidden (0 beds): prefer 0 safely
      resolvedVal = 0;
      break;
    } else {
      resolvedVal = v;
    }
  }
  return { found: matched, value: resolvedVal };
}

export function buildRoomCapacityMapFromFacilities(facilities: FacilityItem[]): RoomCapacityMap {
  const map: RoomCapacityMap = {};
  const blockedNormKeys = new Set<string>();
  const keyToNorm = new Map<string, string>();

  // First pass: record every normalized room that has a functional or hidden row
  for (const row of facilities) {
    const key = buildRoomKey(row?.ktx ?? '', row?.day ?? '', row?.phong_khu_vuc ?? '');
    if (!key || key === '||||') continue;
    const normKey = buildNormalizedRoomLookupKey(row?.ktx ?? '', row?.day ?? '', row?.phong_khu_vuc ?? '');
    keyToNorm.set(key, normKey);
    const roomType = row?.room_type || 'accommodation';
    const isVisible = row?.is_visible !== false;
    if (roomType === 'functional' || !isVisible) {
      blockedNormKeys.add(normKey);
      map[key] = 0;
    }
  }

  // Second pass: populate accommodation rows, but force 0 if any duplicate row is hidden/functional
  for (const row of facilities) {
    const key = buildRoomKey(row?.ktx ?? '', row?.day ?? '', row?.phong_khu_vuc ?? '');
    if (!key || key === '||||') continue;
    const normKey = keyToNorm.get(key) || buildNormalizedRoomLookupKey(row?.ktx ?? '', row?.day ?? '', row?.phong_khu_vuc ?? '');
    if (blockedNormKeys.has(normKey)) {
      map[key] = 0;
      continue;
    }
    const roomType = row?.room_type || 'accommodation';
    const isVisible = row?.is_visible !== false;
    if (roomType === 'functional' || !isVisible) {
      map[key] = 0;
      continue;
    }
    const count = Number(row?.giuong ?? 0);
    if (Number.isFinite(count) && count >= 0) {
      map[key] = Math.floor(count);
    }
  }
  return map;
}

export function hasExplicitRoomCapacity(
  map: RoomCapacityMap,
  ktx: string,
  day: string,
  phong: string
): boolean {
  return findRoomCapacityValue(map, ktx, day, phong).found;
}

/**
 * Resolves authoritative room capacity:
 * - If the room exists in the facilities catalog (even when explicitly 0 beds / uninstalled),
 *   returns that exact number (e.g. 0, 10, 20) — NEVER inflates 0-bed rooms into 20 ghost beds.
 * - Only falls back to `fallback` (default 20) for legacy worker-only rooms not catalogued in facilities.
 */
export function resolveRoomCapacity(
  map: RoomCapacityMap,
  ktx: string,
  day: string,
  phong: string,
  fallback = 20
): number {
  const res = findRoomCapacityValue(map, ktx, day, phong);
  return res.found ? res.value : fallback;
}

const FACILITIES_CACHE_TTL_MS = 10 * 60_000;
let _cachedFacilities: FacilityItem[] | null = null;
let _cachedFacilitiesAt = 0;
let _inflightFacilities: Promise<FacilityItem[]> | null = null;
let _facilityInvalidationBound = false;

export function invalidateFacilitiesCache(): void {
  _cachedFacilities = null;
  _cachedFacilitiesAt = 0;
  _inflightFacilities = null;
}

function bindFacilityCacheInvalidation(): void {
  if (_facilityInvalidationBound || typeof window === 'undefined') return;
  _facilityInvalidationBound = true;
  window.addEventListener('ktx_facilities_updated', () => {
    invalidateFacilitiesCache();
  });
}

const FACILITIES_SELECT_COLS =
  'id, ktx, day, phong_khu_vuc, so_bo_giuong, giuong, dieu_hoa, tu, quat, o_cam_dien, remote, bong_tuyp, ban_an, ghe_an, ghi_chu, room_type, is_visible';
const FACILITIES_SELECT_COLS_LEGACY =
  'id, ktx, day, phong_khu_vuc, giuong, dieu_hoa, tu, quat, o_cam_dien, remote, bong_tuyp, ban_an, ghe_an, ghi_chu, room_type, is_visible';
let _supportsNativeBunkCol = true;

/** Fetch all physical facilities from the database catalog (paginated, cached & deduplicated) */
export async function fetchFacilitiesList(forceRefresh = false): Promise<FacilityItem[]> {
  bindFacilityCacheInvalidation();
  const now = Date.now();
  if (!forceRefresh && _cachedFacilities && now - _cachedFacilitiesAt < FACILITIES_CACHE_TTL_MS) {
    return _cachedFacilities;
  }
  if (!forceRefresh && _inflightFacilities) {
    return _inflightFacilities;
  }

  _inflightFacilities = (async () => {
    const supabase = createClient();
    const PAGE_SIZE = 1000;
    const allRows: any[] = [];
    try {
      let from = 0;
      for (let page = 0; page < 30; page++) {
        const selectCols: string = _supportsNativeBunkCol
          ? FACILITIES_SELECT_COLS
          : FACILITIES_SELECT_COLS_LEGACY;
        const primaryRes = await supabase
          .from('facilities')
          .select(selectCols)
          .order('day', { ascending: true })
          .order('phong_khu_vuc', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);

        let data: Record<string, unknown>[] | null = (primaryRes.data as Record<string, unknown>[] | null) ?? null;
        let error = primaryRes.error;

        if (error && _supportsNativeBunkCol && isMissingBunkColumnError(error)) {
          _supportsNativeBunkCol = false;
          const legacyCols: string = FACILITIES_SELECT_COLS_LEGACY;
          const fallback = await supabase
            .from('facilities')
            .select(legacyCols)
            .order('day', { ascending: true })
            .order('phong_khu_vuc', { ascending: true })
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          data = (fallback.data as Record<string, unknown>[] | null) ?? null;
          error = fallback.error;
        }

        if (error) {
          console.warn('[facilityCapacity] fetchFacilitiesList error:', error.message);
          break;
        }
        const chunk = data || [];
        allRows.push(...chunk);
        if (chunk.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }

      const needsLegacyOverrides =
        !_supportsNativeBunkCol ||
        allRows.some((row: any) => row?.so_bo_giuong === undefined || row?.so_bo_giuong === null);
      const bunkOverrides = needsLegacyOverrides ? await fetchBunkOverridesMap() : {};
      const byId = new Map<string, FacilityItem>();
      allRows.forEach((row: any, idx: number) => {
        const id = String(row?.id ?? `fac-${idx}`);
        const roomType = (row.room_type || 'accommodation') as 'accommodation' | 'functional';
        const hasNativeBunks = row.so_bo_giuong !== undefined && row.so_bo_giuong !== null;
        const roomKey = buildRoomKey(row?.ktx ?? '', row?.day ?? '', row?.phong_khu_vuc ?? '');
        const resolvedBunks = hasNativeBunks
          ? Math.max(0, Math.floor(Number(row.so_bo_giuong) || 0))
          : bunkOverrides[roomKey] !== undefined
            ? bunkOverrides[roomKey]
            : deriveBunkBedSets(Number(row?.giuong ?? 0), roomType);
        byId.set(id, {
          ...row,
          id,
          so_bo_giuong: resolvedBunks,
          room_type: roomType,
          is_visible: row.is_visible !== false,
        });
      });
      const result = Array.from(byId.values());
      _cachedFacilities = result;
      _cachedFacilitiesAt = Date.now();
      return result;
    } catch (err) {
      console.warn('[facilityCapacity] fetchFacilitiesList error:', err);
      return _cachedFacilities ?? [];
    } finally {
      _inflightFacilities = null;
    }
  })();

  return _inflightFacilities;
}

/** Fetch per-room bed capacity from the cached `facilities` catalog. Only accommodation & visible rooms. */
export async function fetchRoomCapacities(forceRefresh = false): Promise<RoomCapacityMap> {
  const facilities = await fetchFacilitiesList(forceRefresh);
  return buildRoomCapacityMapFromFacilities(facilities);
}

export function getRoomCapacity(
  map: RoomCapacityMap,
  ktx: string,
  day: string,
  phong: string
): number {
  const res = findRoomCapacityValue(map, ktx, day, phong);
  return res.found ? res.value : 0;
}
