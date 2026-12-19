'use client';

import { naturalSortCompare } from '@/data/workers';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';

/**
 * Per-KTX custom ordering of Days / Zones (e.g. placing "Khu Nhà ăn" between "Dãy 3" and "Dãy 4"
 * to match the physical 3D campus layout).
 * Key: `ktx.trim()`
 * Value: ordered list of exact day/zone display labels.
 */
export type DayOrderMap = Record<string, string[]>;

const LOCAL_STORAGE_KEY = 'ktx_day_order_v1';
const REMOTE_SENTINEL = {
  ktx: '__SYSTEM__',
  day_nha: '__DAY_ORDER__',
  phong_so: 'order_v1',
};

const CACHE_TTL_MS = 10 * 60_000;
let _cachedOrder: DayOrderMap | null = null;
let _cachedAt = 0;
let _inflight: Promise<DayOrderMap> | null = null;

function normDayKey(raw: string): string {
  return String(raw || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function isDiningZoneLabel(day: string): boolean {
  return /nhà\s*ăn|nha\s*an/i.test(day || '');
}

/**
 * Builds the default 3D-synced North-to-South campus order for a KTX's days:
 * - Standard Vincons campus layout: Dãy 1 -> Dãy 2 -> Dãy 3 -> Khu Nhà ăn -> Dãy 4 -> Dãy 5 -> Dãy 6 -> other zones
 * - If no Dãy 3/4 numeric pattern exists, falls back cleanly to natural sort.
 */
export function build3DSiteDefaultDayOrder(days: string[]): string[] {
  const unique = Array.from(
    new Set(days.map(d => String(d || '').trim()).filter(Boolean))
  ).sort(naturalSortCompare);

  const diningZones = unique.filter(isDiningZoneLabel);
  if (diningZones.length === 0) return unique;

  const nonDining = unique.filter(d => !isDiningZoneLabel(d));
  const day3Idx = nonDining.findIndex(d => /^(?:dãy|day)\s*0*3$/i.test(d.trim()));
  const day4Idx = nonDining.findIndex(d => /^(?:dãy|day)\s*0*4$/i.test(d.trim()));

  if (day3Idx !== -1) {
    const out = [...nonDining];
    out.splice(day3Idx + 1, 0, ...diningZones);
    return out;
  }
  if (day4Idx !== -1) {
    const out = [...nonDining];
    out.splice(day4Idx, 0, ...diningZones);
    return out;
  }

  return unique;
}

export function sanitizeDayOrderMap(raw: unknown): DayOrderMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: DayOrderMap = {};
  Object.entries(raw as Record<string, unknown>).forEach(([ktx, val]) => {
    const cleanKtx = ktx.trim();
    if (!cleanKtx || !Array.isArray(val)) return;
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of val) {
      if (typeof item !== 'string') continue;
      const clean = item.trim();
      const norm = normDayKey(clean);
      if (!clean || !norm || seen.has(norm)) continue;
      seen.add(norm);
      list.push(clean);
    }
    if (list.length > 0) {
      out[cleanKtx] = list;
    }
  });
  return out;
}

export function loadLocalDayOrderMap(): DayOrderMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeDayOrderMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveLocalDayOrderMap(map: DayOrderMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function notifyDayOrderUpdated(map: DayOrderMap): void {
  _cachedOrder = map;
  _cachedAt = Date.now();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ktx_day_order_updated', { detail: map }));
  }
}

export async function fetchDayOrderMap(forceRefresh = false): Promise<DayOrderMap> {
  const now = Date.now();
  if (!forceRefresh && _cachedOrder && now - _cachedAt < CACHE_TTL_MS) {
    return _cachedOrder;
  }
  if (!forceRefresh && _inflight) {
    return _inflight;
  }

  _inflight = (async () => {
    const local = loadLocalDayOrderMap();
    try {
      const res = await fetchSystemSetting<DayOrderMap>('day_order_v1', REMOTE_SENTINEL);
      if (res.found && res.value && typeof res.value === 'object') {
        const parsed = sanitizeDayOrderMap(res.value);
        saveLocalDayOrderMap(parsed);
        _cachedOrder = parsed;
        _cachedAt = Date.now();
        return parsed;
      }
    } catch {
      // fallback to local
    }
    _cachedOrder = local;
    _cachedAt = Date.now();
    return local;
  })().finally(() => {
    _inflight = null;
  });

  return _inflight;
}

export async function saveKtxDayOrder(
  ktx: string,
  orderedDays: string[],
  currentMap?: DayOrderMap
): Promise<{ savedRemote: boolean; map: DayOrderMap }> {
  const base = currentMap ? { ...currentMap } : await fetchDayOrderMap();
  const cleanKtx = (ktx || '').trim();
  const seen = new Set<string>();
  const cleanedList: string[] = [];
  for (const d of orderedDays) {
    const clean = String(d || '').trim();
    const norm = normDayKey(clean);
    if (!clean || !norm || seen.has(norm)) continue;
    seen.add(norm);
    cleanedList.push(clean);
  }

  const next: DayOrderMap = { ...base };
  if (cleanedList.length > 0) {
    next[cleanKtx] = cleanedList;
  } else {
    delete next[cleanKtx];
  }

  saveLocalDayOrderMap(next);
  notifyDayOrderUpdated(next);

  try {
    const res = await saveSystemSetting('day_order_v1', next, REMOTE_SENTINEL);
    return { savedRemote: res.saved, map: next };
  } catch {
    return { savedRemote: false, map: next };
  }
}

/**
 * Resolves the authoritative ordered list of days for a KTX:
 * - If an explicit custom order exists in `dayOrderMap[ktx]`, uses it and appends any newly added days
 *   in 3D-smart order.
 * - Otherwise uses `build3DSiteDefaultDayOrder(days)` so Khu Nhà ăn sits cleanly between Dãy 3 and Dãy 4.
 */
export function resolveOrderedDaysForKtx(
  ktx: string,
  days: string[],
  dayOrderMap: DayOrderMap
): string[] {
  const defaultOrder = build3DSiteDefaultDayOrder(days);
  const custom = dayOrderMap[(ktx || '').trim()];
  if (!custom || custom.length === 0) {
    return defaultOrder;
  }

  const availableByNorm = new Map<string, string>();
  defaultOrder.forEach(d => availableByNorm.set(normDayKey(d), d));

  const ordered: string[] = [];
  const used = new Set<string>();

  for (const c of custom) {
    const norm = normDayKey(c);
    const match = availableByNorm.get(norm);
    if (match && !used.has(norm)) {
      ordered.push(match);
      used.add(norm);
    }
  }

  for (const d of defaultOrder) {
    const norm = normDayKey(d);
    if (!used.has(norm)) {
      ordered.push(d);
      used.add(norm);
    }
  }

  return ordered;
}

/**
 * Comparator for two day/zone labels within a KTX using custom drag-and-drop order
 * or the automatic 3D-synced default order.
 */
export function compareDaysInKtx(
  ktx: string,
  dayA: string,
  dayB: string,
  dayOrderMap: DayOrderMap,
  allDaysInKtx: string[]
): number {
  const normA = normDayKey(dayA);
  const normB = normDayKey(dayB);
  if (normA === normB) return 0;

  const sequence = resolveOrderedDaysForKtx(ktx, allDaysInKtx, dayOrderMap);
  const idxA = sequence.findIndex(d => normDayKey(d) === normA);
  const idxB = sequence.findIndex(d => normDayKey(d) === normB);

  if (idxA !== -1 && idxB !== -1) return idxA - idxB;
  if (idxA !== -1) return -1;
  if (idxB !== -1) return 1;
  return naturalSortCompare(dayA || '', dayB || '');
}
