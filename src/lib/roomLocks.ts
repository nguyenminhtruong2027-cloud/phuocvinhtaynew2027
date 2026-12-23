'use client';

import { createClient } from '@/lib/supabase/client';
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

let _roomLocksTableMissing: boolean | null = null;

function isMissingTableErr(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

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

export async function fetchRoomLocks(forceRefresh = false, requireServer = false): Promise<RoomLockMap> {
  const local = loadLocalRoomLocks();

  // 1. Primary path: normalized public.room_locks table (zero race condition)
  if (_roomLocksTableMissing !== true) {
    try {
      const supabase = createClient();
      const { data, error,count } = await supabase
        .from('room_locks')
        .select('room_key, locked, reason, updated_by, updated_at',{count:'exact'})
        .eq('locked', true);

      if (!error && Array.isArray(data)&&(!requireServer||count===data.length)) {
        _roomLocksTableMissing = false;
        const map: RoomLockMap = {};
        for (const row of data as Array<{
          room_key: string;
          locked: boolean;
          reason?: string | null;
          updated_by?: string | null;
          updated_at?: string | null;
        }>) {
          if (row.room_key && row.locked) {
            map[row.room_key] = {
              locked: true,
              reason: row.reason || 'Tạm khóa (vệ sinh / sửa chữa)',
              updatedAt: row.updated_at || new Date().toISOString(),
              updatedBy: row.updated_by || '',
            };
          }
        }
        // Table exists and responded cleanly: always authoritative (including 0 locked rooms)
        saveLocalRoomLocks(map);
        return map;
      } else if (isMissingTableErr(error)) {
        _roomLocksTableMissing = true;
      }
    } catch {
      // fall through
    }
  }

  // 2. Fallback path: system_settings JSON blob
  if(requireServer)throw new Error('Chưa xác minh danh sách phòng khóa.')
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
  const rawKey = `${(ktx || '').trim()}||${(day || '').trim()}||${(room || '').trim()}`;
  const nowIso = new Date().toISOString();
  const cleanReason = (options?.reason || 'Tạm khóa (vệ sinh / sửa chữa)').trim();
  const next: RoomLockMap = { ...currentMap };

  if (locked) {
    next[key] = {
      locked: true,
      reason: cleanReason,
      updatedAt: nowIso,
      updatedBy: options?.updatedBy || '',
    };
  } else {
    delete next[key];
    delete next[rawKey];
  }

  saveLocalRoomLocks(next);

  // 1. Primary path: atomic per-room upsert or delete in public.room_locks
  let savedToSql = false;
  if (_roomLocksTableMissing !== true) {
    try {
      const supabase = createClient();
      if (locked) {
        const { error } = await supabase.from('room_locks').upsert(
          {
            room_key: key,
            ktx: (ktx || '').trim(),
            day: (day || '').trim(),
            phong_so: normalizeRoomLabel(room || ''),
            locked: true,
            reason: cleanReason,
            updated_by: options?.updatedBy || '',
            updated_at: nowIso,
          },
          { onConflict: 'room_key' }
        );
        if (!error) {
          _roomLocksTableMissing = false;
          savedToSql = true;
        } else if (isMissingTableErr(error)) {
          _roomLocksTableMissing = true;
        }
      } else {
        const keysToDelete = rawKey !== key ? [key, rawKey] : [key];
        const { error } = await supabase.from('room_locks').delete().in('room_key', keysToDelete);
        if (!error) {
          _roomLocksTableMissing = false;
          savedToSql = true;
        } else if (isMissingTableErr(error)) {
          _roomLocksTableMissing = true;
        }
      }
    } catch {
      // fall through
    }
  }

  // 2. Fallback path: system_settings JSON blob
  if (!savedToSql) {
    try {
      await saveSystemSetting(SETTING_KEY, next, LEGACY_SENTINEL, options?.updatedBy);
    } catch {
      // non-blocking cloud sync
    }
  }
  return next;
}
