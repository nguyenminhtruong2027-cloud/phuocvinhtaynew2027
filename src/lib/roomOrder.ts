'use client';

import { naturalSortCompare } from '@/data/workers';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';

/**
 * Per-building custom room order map.
 * Key: `${ktx.trim()}||${day.trim()}`
 * Value: ordered list of normalized room labels (`normalizeRoomLabel(phong_khu_vuc)`).
 */
export type RoomOrderMap = Record<string, string[]>;

const LOCAL_STORAGE_KEY = 'ktx_room_order_v1';
const REMOTE_SENTINEL = {
  ktx: '__SYSTEM__',
  day_nha: '__ROOM_ORDER__',
  phong_so: 'order_v1',
};

const CACHE_TTL_MS = 10 * 60_000;
let _cachedOrder: RoomOrderMap | null = null;
let _cachedAt = 0;
let _inflight: Promise<RoomOrderMap> | null = null;

export function makeBuildingOrderKey(ktx: string, day: string): string {
  return `${(ktx || '').trim()}||${(day || '').trim()}`;
}

export function invalidateRoomOrderCache(): void {
  _cachedOrder = null;
  _cachedAt = 0;
  _inflight = null;
}

export function sanitizeRoomOrderMap(raw: unknown): RoomOrderMap {
  if (!raw || typeof raw !== 'object') return {};
  const out: RoomOrderMap = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, val]) => {
    const cleanKey = key.trim();
    if (!cleanKey || !Array.isArray(val)) return;
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of val) {
      if (typeof item !== 'string') continue;
      const norm = normalizeRoomLabel(item);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      list.push(norm);
    }
    if (list.length > 0) {
      out[cleanKey] = list;
    }
  });
  return out;
}

export function loadLocalRoomOrderMap(): RoomOrderMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeRoomOrderMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveLocalRoomOrderMap(map: RoomOrderMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function notifyRoomOrderUpdated(map: RoomOrderMap): void {
  _cachedOrder = map;
  _cachedAt = Date.now();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ktx_room_order_updated', { detail: map }));
  }
}

/**
 * Fetches authoritative per-building room slot ordering from Supabase `room_units`
 * sentinel row, falling back seamlessly to localStorage.
 */
export async function fetchRoomOrderMap(forceRefresh = false): Promise<RoomOrderMap> {
  const now = Date.now();
  if (!forceRefresh && _cachedOrder && now - _cachedAt < CACHE_TTL_MS) {
    return _cachedOrder;
  }
  if (!forceRefresh && _inflight) {
    return _inflight;
  }

  _inflight = (async () => {
    const local = loadLocalRoomOrderMap();
    try {
      const res = await fetchSystemSetting<RoomOrderMap>('room_order_v1', REMOTE_SENTINEL);
      if (res.found && res.value && typeof res.value === 'object') {
        const parsed = sanitizeRoomOrderMap(res.value);
        saveLocalRoomOrderMap(parsed);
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

/**
 * Persists custom room slot ordering locally and to Supabase so `/facilities`,
 * `/ktx-3d`, Dashboard, Room Grid, and Bed Management stay 100% synchronized.
 */
export async function saveRoomOrderMap(
  map: RoomOrderMap
): Promise<{ savedRemote: boolean; data: RoomOrderMap }> {
  const clean = sanitizeRoomOrderMap(map);
  saveLocalRoomOrderMap(clean);
  notifyRoomOrderUpdated(clean);

  try {
    const res = await saveSystemSetting('room_order_v1', clean, REMOTE_SENTINEL);
    return { savedRemote: res.saved, data: clean };
  } catch {
    return { savedRemote: false, data: clean };
  }
}

export async function saveBuildingRoomOrder(
  ktx: string,
  day: string,
  orderedRoomNames: string[],
  currentMap?: RoomOrderMap
): Promise<{ savedRemote: boolean; data: RoomOrderMap }> {
  const base = currentMap ? { ...currentMap } : await fetchRoomOrderMap();
  const key = makeBuildingOrderKey(ktx, day);
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const name of orderedRoomNames) {
    const norm = normalizeRoomLabel(name);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    normalized.push(norm);
  }
  if (normalized.length > 0) {
    base[key] = normalized;
  } else {
    delete base[key];
  }
  return saveRoomOrderMap(base);
}

export async function resetBuildingRoomOrder(
  ktx: string,
  day: string,
  currentMap?: RoomOrderMap
): Promise<{ savedRemote: boolean; data: RoomOrderMap }> {
  const base = currentMap ? { ...currentMap } : await fetchRoomOrderMap();
  const key = makeBuildingOrderKey(ktx, day);
  delete base[key];
  return saveRoomOrderMap(base);
}

/**
 * Comparator for two rooms within the same (ktx, day).
 * Respects saved custom order first; when no custom order is saved, places functional rooms
 * at the head of the row before accommodation rooms (Phòng 1, 2, 3...) via naturalSortCompare.
 */
export function compareRoomsInBuilding(
  ktx: string,
  day: string,
  roomA: string,
  roomB: string,
  orderMap: RoomOrderMap,
  roomTypes?: { a?: 'accommodation' | 'functional'; b?: 'accommodation' | 'functional' }
): number {
  const list = orderMap[makeBuildingOrderKey(ktx, day)];
  if (list && list.length > 0) {
    const idxA = list.indexOf(normalizeRoomLabel(roomA));
    const idxB = list.indexOf(normalizeRoomLabel(roomB));
    if (idxA !== -1 && idxB !== -1) {
      if (idxA !== idxB) return idxA - idxB;
    } else if (idxA !== -1) {
      return -1;
    } else if (idxB !== -1) {
      return 1;
    }
  }
  if (roomTypes) {
    const aFunc = roomTypes.a === 'functional' ? 0 : 1;
    const bFunc = roomTypes.b === 'functional' ? 0 : 1;
    if (aFunc !== bFunc) return aFunc - bFunc;
  }
  return naturalSortCompare(roomA || '', roomB || '');
}

/**
 * Swaps two rooms in-place within a building's room sequence (used by 3D Click-to-Swap).
 */
export function swapRoomsInSequence(
  currentRooms: string[],
  roomA: string,
  roomB: string
): string[] {
  const normList: string[] = [];
  const seen = new Set<string>();
  for (const r of currentRooms) {
    const n = normalizeRoomLabel(r);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    normList.push(n);
  }
  const idxA = normList.indexOf(normalizeRoomLabel(roomA));
  const idxB = normList.indexOf(normalizeRoomLabel(roomB));
  if (idxA === -1 || idxB === -1 || idxA === idxB) return normList;
  const next = [...normList];
  const tmp = next[idxA];
  next[idxA] = next[idxB];
  next[idxB] = tmp;
  return next;
}

/**
 * Moves a room to an exact 0-based index within its building's room sequence.
 */
export function reorderRoomSequence(
  currentRooms: string[],
  sourceRoom: string,
  targetIndex: number
): string[] {
  const normList: string[] = [];
  const seen = new Set<string>();
  for (const r of currentRooms) {
    const n = normalizeRoomLabel(r);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    normList.push(n);
  }
  const sourceNorm = normalizeRoomLabel(sourceRoom);
  const fromIdx = normList.indexOf(sourceNorm);
  if (fromIdx === -1) return normList;

  const clampedTarget = Math.max(0, Math.min(normList.length - 1, targetIndex));
  if (fromIdx === clampedTarget) return normList;

  const next = [...normList];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(clampedTarget, 0, moved);
  return next;
}

export function moveRoomToStart(currentRooms: string[], targetRoom: string): string[] {
  return reorderRoomSequence(currentRooms, targetRoom, 0);
}

export function moveRoomByStep(
  currentRooms: string[],
  targetRoom: string,
  delta: -1 | 1
): string[] {
  const normList = currentRooms.map(r => normalizeRoomLabel(r)).filter(Boolean);
  const targetNorm = normalizeRoomLabel(targetRoom);
  const idx = normList.indexOf(targetNorm);
  if (idx === -1) return normList;
  return reorderRoomSequence(normList, targetNorm, idx + delta);
}

/**
 * Produces a new sequence with all functional rooms placed at the front of the building
 * followed by all accommodation rooms (each preserving their current relative order).
 */
export function buildFunctionalFirstSequence(
  orderedRooms: Array<{ roomName: string; roomType?: 'accommodation' | 'functional' }>
): string[] {
  const functional: string[] = [];
  const accommodation: string[] = [];
  const seen = new Set<string>();

  for (const item of orderedRooms) {
    const norm = normalizeRoomLabel(item.roomName);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    if (item.roomType === 'functional') {
      functional.push(norm);
    } else {
      accommodation.push(norm);
    }
  }
  return [...functional, ...accommodation];
}
