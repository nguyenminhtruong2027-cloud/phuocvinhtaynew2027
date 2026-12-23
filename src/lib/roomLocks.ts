'use client';

import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { getVNDateString } from '@/lib/vnDate';

export type RoomLockMode = 'intake_only' | 'full_block';

export const ROOM_LOCK_REASON_PRESETS = [
  'Sửa chữa / Bảo trì',
  'Vệ sinh / Khử khuẩn',
  'Giữ phòng cho đoàn',
  'Niêm phong / Kiểm tra',
  'Tạm ngưng vận hành',
] as const;

export interface RoomLockEntry {
  locked: boolean;
  reason?: string;
  lockMode?: RoomLockMode;
  unlockAt?: string | null;
  updatedAt: string;
  updatedBy?: string;
}

export interface SetRoomLockOptions {
  reason?: string;
  updatedBy?: string;
  lockMode?: RoomLockMode;
  unlockAt?: string | null;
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
let _roomLocksExtColsMissing: boolean | null = null;

function isMissingColumnErr(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('could not find')))
  );
}

function isMissingTableErr(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (isMissingColumnErr(err)) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation') && msg.includes('does not exist'))
  );
}

function formatPersistenceError(err: { code?: string; message?: string } | null | undefined, fallback: string): string {
  if (!err) return fallback;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').trim();
  if (code === '42501' || msg.toLowerCase().includes('row-level security') || msg.toLowerCase().includes('permission denied')) {
    return 'Bạn không có quyền khóa/mở khóa phòng này (RLS / phân quyền).';
  }
  if (msg.toLowerCase().includes('failed to fetch') || msg.toLowerCase().includes('network')) {
    return 'Mất kết nối máy chủ — chưa lưu được trạng thái khóa phòng.';
  }
  return msg || fallback;
}

export function normalizeRoomLockMode(mode?: string | null): RoomLockMode {
  return mode === 'full_block' ? 'full_block' : 'intake_only';
}

export function getRoomLockModeLabel(mode?: RoomLockMode | null): string {
  return mode === 'full_block' ? 'Khóa toàn bộ' : 'Chỉ khóa nhận thêm';
}

export function normalizeUnlockDate(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export function isRoomLockOverdue(entry?: RoomLockEntry | null, todayYmd?: string): boolean {
  if (!entry?.locked) return false;
  const due = normalizeUnlockDate(entry.unlockAt);
  if (!due) return false;
  const today = normalizeUnlockDate(todayYmd) || getVNDateString();
  if (!today) return false;
  return due < today;
}

export function isMaintenanceLockReason(reason?: string | null): boolean {
  const s = String(reason || '').toLowerCase();
  return s.includes('sửa chữa') || s.includes('bảo trì') || s.includes('hỏng') || s.includes('khắc phục');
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

type RoomLockDbRow = {
  room_key: string;
  locked: boolean;
  reason?: string | null;
  lock_mode?: string | null;
  unlock_at?: string | null;
  updated_by?: string | null;
  updated_at?: string | null;
};

function timestampsMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return a === b;
  return Math.abs(ta - tb) < 2000;
}

export async function fetchRoomLocks(forceRefresh = false, requireServer = false): Promise<RoomLockMap> {
  const local = loadLocalRoomLocks();

  // 1. Primary path: normalized public.room_locks table (zero race condition)
  if (_roomLocksTableMissing !== true) {
    try {
      const supabase = createClient();
      const useExt = _roomLocksExtColsMissing !== true;
      let usedCoreFallback = !useExt;
      let rows: RoomLockDbRow[] | null = null;
      let queryError: { code?: string; message?: string } | null = null;
      let queryCount: number | null = null;

      if (useExt) {
        const extRes = await supabase
          .from('room_locks')
          .select('room_key, locked, reason, lock_mode, unlock_at, updated_by, updated_at', { count: 'exact' })
          .eq('locked', true);
        if (extRes.error && isMissingColumnErr(extRes.error)) {
          _roomLocksExtColsMissing = true;
          usedCoreFallback = true;
          const coreRes = await supabase
            .from('room_locks')
            .select('room_key, locked, reason, updated_by, updated_at', { count: 'exact' })
            .eq('locked', true);
          rows = (coreRes.data as RoomLockDbRow[] | null) ?? null;
          queryError = coreRes.error;
          queryCount = coreRes.count;
        } else {
          rows = (extRes.data as RoomLockDbRow[] | null) ?? null;
          queryError = extRes.error;
          queryCount = extRes.count;
        }
      } else {
        const coreRes = await supabase
          .from('room_locks')
          .select('room_key, locked, reason, updated_by, updated_at', { count: 'exact' })
          .eq('locked', true);
        rows = (coreRes.data as RoomLockDbRow[] | null) ?? null;
        queryError = coreRes.error;
        queryCount = coreRes.count;
      }

      if (!queryError && Array.isArray(rows) && (!requireServer || queryCount === rows.length)) {
        _roomLocksTableMissing = false;
        if (!usedCoreFallback) _roomLocksExtColsMissing = false;
        const map: RoomLockMap = {};
        for (const row of rows) {
          if (row.room_key && row.locked) {
            const localEntry = local[row.room_key];
            const canReuseLocalExt =
              usedCoreFallback &&
              Boolean(localEntry?.locked) &&
              timestampsMatch(localEntry?.updatedAt, row.updated_at);
            map[row.room_key] = {
              locked: true,
              reason: row.reason || 'Tạm khóa (vệ sinh / sửa chữa)',
              lockMode: usedCoreFallback
                ? normalizeRoomLockMode(canReuseLocalExt ? localEntry?.lockMode : undefined)
                : normalizeRoomLockMode(row.lock_mode),
              unlockAt: usedCoreFallback
                ? (canReuseLocalExt ? normalizeUnlockDate(localEntry?.unlockAt) : null)
                : normalizeUnlockDate(row.unlock_at),
              updatedAt: row.updated_at || new Date().toISOString(),
              updatedBy: row.updated_by || '',
            };
          }
        }
        // Table exists and responded cleanly: always authoritative (including 0 locked rooms)
        saveLocalRoomLocks(map);
        return map;
      } else if (isMissingTableErr(queryError)) {
        _roomLocksTableMissing = true;
      }
    } catch {
      // fall through
    }
  }

  // 2. Fallback path: system_settings JSON blob
  if (requireServer) throw new Error('Chưa xác minh danh sách phòng khóa.');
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
  options?: SetRoomLockOptions
): Promise<RoomLockMap> {
  const cleanKtx = (ktx || '').trim();
  const cleanDay = (day || '').trim();
  const cleanRoom = normalizeRoomLabel(room || '');
  const key = buildRoomLockKey(cleanKtx, cleanDay, room);
  const rawKey = `${cleanKtx}||${cleanDay}||${(room || '').trim()}`;
  const nowIso = new Date().toISOString();
  const cleanReason = (options?.reason || 'Tạm khóa (vệ sinh / sửa chữa)').trim();
  const lockMode = normalizeRoomLockMode(options?.lockMode);
  const unlockAt = normalizeUnlockDate(options?.unlockAt);
  const next: RoomLockMap = { ...currentMap };

  if (locked) {
    next[key] = {
      locked: true,
      reason: cleanReason,
      lockMode,
      unlockAt,
      updatedAt: nowIso,
      updatedBy: options?.updatedBy || '',
    };
  } else {
    delete next[key];
    delete next[rawKey];
  }

  // 1. Primary path: atomic per-room upsert or delete in public.room_locks
  // Persist BEFORE updating localStorage to prevent silent "khóa ảo" on RLS/network errors.
  let savedToSql = false;
  if (_roomLocksTableMissing !== true) {
    const supabase = createClient();
    if (locked) {
      const corePayload = {
        room_key: key,
        ktx: cleanKtx,
        day: cleanDay,
        phong_so: cleanRoom,
        locked: true,
        reason: cleanReason,
        updated_by: options?.updatedBy || '',
        updated_at: nowIso,
      };
      const useExt = _roomLocksExtColsMissing !== true;
      let upsertRes = useExt
        ? await supabase
            .from('room_locks')
            .upsert({ ...corePayload, lock_mode: lockMode, unlock_at: unlockAt }, { onConflict: 'room_key' })
        : await supabase.from('room_locks').upsert(corePayload, { onConflict: 'room_key' });

      if (upsertRes.error && useExt && isMissingColumnErr(upsertRes.error)) {
        _roomLocksExtColsMissing = true;
        upsertRes = await supabase.from('room_locks').upsert(corePayload, { onConflict: 'room_key' });
      }

      if (!upsertRes.error) {
        _roomLocksTableMissing = false;
        if (useExt && _roomLocksExtColsMissing !== true) _roomLocksExtColsMissing = false;
        savedToSql = true;
      } else if (isMissingTableErr(upsertRes.error)) {
        _roomLocksTableMissing = true;
      } else {
        throw new Error(formatPersistenceError(upsertRes.error, 'Không thể khóa phòng trên máy chủ.'));
      }
    } else {
      const keysToDelete = rawKey !== key ? [key, rawKey] : [key];
      const delRes = await supabase.from('room_locks').delete().in('room_key', keysToDelete);
      if (!delRes.error) {
        _roomLocksTableMissing = false;
        savedToSql = true;
      } else if (isMissingTableErr(delRes.error)) {
        _roomLocksTableMissing = true;
      } else {
        throw new Error(formatPersistenceError(delRes.error, 'Không thể mở khóa phòng trên máy chủ.'));
      }
    }
  }

  // 2. Fallback path ONLY when public.room_locks table does not exist yet
  if (!savedToSql) {
    try {
      await saveSystemSetting(SETTING_KEY, next, LEGACY_SENTINEL, options?.updatedBy);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      throw new Error(msg || 'Không thể lưu trạng thái khóa phòng lên máy chủ.');
    }
  }

  saveLocalRoomLocks(next);
  return next;
}

export interface BulkRoomLockResult {
  map: RoomLockMap;
  succeeded: Array<{ ktx: string; day: string; room: string }>;
  failed: Array<{ ktx: string; day: string; room: string; error: string }>;
}

export async function setRoomLocksBulk(
  currentMap: RoomLockMap,
  rooms: Array<{ ktx: string; day: string; room: string }>,
  locked: boolean,
  options?: SetRoomLockOptions
): Promise<BulkRoomLockResult> {
  let workingMap = { ...currentMap };
  const succeeded: BulkRoomLockResult['succeeded'] = [];
  const failed: BulkRoomLockResult['failed'] = [];

  for (const r of rooms) {
    try {
      workingMap = await setRoomLockState(workingMap, r.ktx, r.day, r.room, locked, options);
      succeeded.push(r);
    } catch (err) {
      failed.push({
        ...r,
        error: err instanceof Error ? err.message : 'Lỗi không xác định',
      });
    }
  }

  return { map: workingMap, succeeded, failed };
}
