'use client';

import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';

export interface RoomLockEntry {
  locked: boolean;
  reason?: string;
  updatedAt: string;
  updatedBy?: string;
}

export type RoomLockMap = Record<string, RoomLockEntry>;

const LOCAL_STORAGE_KEY = 'ktx_room_locks_v1';
const SETTING_KEY = 'room_locks_v1';
const LEGACY_SENTINEL = {
  ktx: '__SYSTEM__',
  day_nha: '__ROOM_LOCKS__',
  phong_so: 'locks_v1',
};

export function buildRoomLockKey(ktx: string, day: string, room: string): string {
  return `${(ktx || '').trim()}||${(day || '').trim()}||${normalizeRoomLabel(room || '')}`;
}

export function loadLocalRoomLocks(): RoomLockMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as RoomLockMap;
    }
  } catch {
    // ignore corrupted local storage
  }
  return {};
}

export function saveLocalRoomLocks(map: RoomLockMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota
  }
}

export function isRoomLockedInMap(
  map: RoomLockMap | null | undefined,
  ktx: string,
  day: string,
  room: string
): boolean {
  if (!map) return false;
  const key = buildRoomLockKey(ktx, day, room);
  if (map[key]?.locked) return true;
  const rawKey = `${(ktx || '').trim()}||${(day || '').trim()}||${(room || '').trim()}`;
  return Boolean(map[rawKey]?.locked);
}

export function getRoomLockEntry(
  map: RoomLockMap | null | undefined,
  ktx: string,
  day: string,
  room: string
): RoomLockEntry | null {
  if (!map) return null;
  const key = buildRoomLockKey(ktx, day, room);
  if (map[key]?.locked) return map[key];
  const rawKey = `${(ktx || '').trim()}||${(day || '').trim()}||${(room || '').trim()}`;
  return map[rawKey]?.locked ? map[rawKey] : null;
}

export function extractLockedRoomKeySet(map: RoomLockMap | null | undefined): Set<string> {
  const set = new Set<string>();
  if (!map) return set;
  Object.entries(map).forEach(([key, val]) => {
    if (val?.locked) set.add(key);
  });
  return set;
}

export async function fetchRoomLocks(forceRefresh = false): Promise<RoomLockMap> {
  const local = loadLocalRoomLocks();
  try {
    const res = await fetchSystemSetting<RoomLockMap>(SETTING_KEY, LEGACY_SENTINEL, forceRefresh);
    if (res.found && res.value && typeof res.value === 'object' && !Array.isArray(res.value)) {
      saveLocalRoomLocks(res.value);
      return res.value;
    }
  } catch {
    // fallback to local
  }
  return local;
}

export async function setRoomLockState(
  currentMap: RoomLockMap,
  ktx: string,
  day: string,
  room: string,
  locked: boolean,
  options?: { reason?: string; updatedBy?: string }
): Promise<RoomLockMap> {
  const key = buildRoomLockKey(ktx, day, room);
  const next: RoomLockMap = { ...currentMap };
  if (locked) {
    next[key] = {
      locked: true,
      reason: (options?.reason || 'Tạm khóa (vệ sinh / sửa chữa)').trim(),
      updatedAt: new Date().toISOString(),
      updatedBy: options?.updatedBy || '',
    };
  } else {
    delete next[key];
    const rawKey = `${(ktx || '').trim()}||${(day || '').trim()}||${(room || '').trim()}`;
    delete next[rawKey];
  }

  saveLocalRoomLocks(next);
  try {
    await saveSystemSetting(SETTING_KEY, next, LEGACY_SENTINEL, options?.updatedBy);
  } catch {
    // non-blocking cloud sync
  }
  return next;
}
