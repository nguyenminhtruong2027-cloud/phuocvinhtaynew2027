'use client';

import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { getVNDateString } from '@/lib/vnDate';
import { loadOperationalPolicy } from '@/lib/operationalConfig';
import type { Worker } from '@/data/workers';

export interface RoomLeaderEntry {
  workerId: string;
  name: string;
  phone?: string;
  updatedAt: string;
}

export type RoomLeaderMap = Record<string, RoomLeaderEntry>;

export interface RoomAttendanceRecord {
  id?: string;
  attendance_date: string; // YYYY-MM-DD
  ktx: string;
  day: string;
  phong_so: string;
  room_leader_id?: string | null;
  room_leader_name?: string;
  total_residents: number;
  present_count: number;
  absent_unexcused_ids: string[];
  absent_excused_ids: string[];
  notes?: string;
  recorded_by?: string;
  recorded_at: string;
}

export interface ThreeNightAbsenceAlert {
  worker: Worker;
  dates: string[];
  roomKey: string;
}

const LEADERS_SETTING_KEY = 'room_leaders_map_v1';
const LEADERS_LOCAL_KEY = 'ktx_room_leaders_map_v1';
const FALLBACK_LOGS_SETTING_KEY = 'room_attendance_logs_fallback_v1';
const FALLBACK_LOGS_LOCAL_KEY = 'ktx_room_attendance_logs_fallback_v1';

let _tableMissing: boolean | null = null;

export function buildAttendanceRoomKey(ktx: string, day: string, room: string): string {
  return `${(ktx || '').trim()}||${(day || '').trim()}||${normalizeRoomLabel(room || '')}`;
}

export function buildAttendanceSlotKey(dateStr: string, ktx: string, day: string, room: string): string {
  return `${dateStr}::${buildAttendanceRoomKey(ktx, day, room)}`;
}

function shiftDateYMD(baseYmd: string, deltaDays: number): string {
  const parts = baseYmd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return baseYmd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getRecentDateRangeYMD(referenceYmd?: string, days = 7): string[] {
  const base = referenceYmd || getVNDateString();
  const list: string[] = [];
  for (let i = 0; i < days; i++) {
    list.push(shiftDateYMD(base, -i));
  }
  return list;
}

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

// ─── Room Leaders Map ───────────────────────────────────────────────────────

export function loadLocalRoomLeaders(): RoomLeaderMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LEADERS_LOCAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as RoomLeaderMap) : {};
  } catch {
    return {};
  }
}

let _leadersTableMissing: boolean | null = null;

export async function fetchRoomLeaders(): Promise<RoomLeaderMap> {
  // 1. Primary path: normalized public.room_leaders table
  if (_leadersTableMissing !== true) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('room_leaders')
        .select('room_key, worker_id, leader_name, leader_phone, updated_at');

      if (!error && Array.isArray(data)) {
        _leadersTableMissing = false;
        const map: RoomLeaderMap = {};
        for (const row of data as Array<{
          room_key: string;
          worker_id: string;
          leader_name: string;
          leader_phone?: string | null;
          updated_at?: string | null;
        }>) {
          if (row.room_key && row.worker_id) {
            map[row.room_key] = {
              workerId: row.worker_id,
              name: row.leader_name || '',
              phone: row.leader_phone || undefined,
              updatedAt: row.updated_at || new Date().toISOString(),
            };
          }
        }
        // Valid SQL query result (even if empty) is authoritative — prevents zombie room leaders from reappearing
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(LEADERS_LOCAL_KEY, JSON.stringify(map));
          } catch {}
        }
        return map;
      } else if (isMissingTableErr(error)) {
        _leadersTableMissing = true;
      }
    } catch {
      // fall through
    }
  }

  // 2. Legacy fallback: system_settings
  try {
    const remote = await fetchSystemSetting<RoomLeaderMap>(LEADERS_SETTING_KEY);
    if (remote.found && remote.value && typeof remote.value === 'object') {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(LEADERS_LOCAL_KEY, JSON.stringify(remote.value));
        } catch {}
      }
      return remote.value;
    }
  } catch {
    // fallback local
  }
  return loadLocalRoomLeaders();
}

export async function saveRoomLeader(
  ktx: string,
  day: string,
  room: string,
  leader: RoomLeaderEntry | null
): Promise<RoomLeaderMap> {
  const current = await fetchRoomLeaders();
  const key = buildAttendanceRoomKey(ktx, day, room);
  const next: RoomLeaderMap = { ...current };
  if (leader) {
    next[key] = leader;
  } else {
    delete next[key];
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LEADERS_LOCAL_KEY, JSON.stringify(next));
    } catch {}
  }

  // 1. Primary path: atomic upsert/delete in public.room_leaders
  let savedToSql = false;
  if (_leadersTableMissing !== true) {
    try {
      const supabase = createClient();
      if (leader) {
        const { error } = await supabase.from('room_leaders').upsert(
          {
            room_key: key,
            ktx: (ktx || '').trim(),
            day: (day || '').trim(),
            phong_so: normalizeRoomLabel(room || ''),
            worker_id: leader.workerId,
            leader_name: leader.name,
            leader_phone: leader.phone || '',
            updated_at: leader.updatedAt || new Date().toISOString(),
          },
          { onConflict: 'room_key' }
        );
        if (!error) {
          _leadersTableMissing = false;
          savedToSql = true;
        } else if (isMissingTableErr(error)) {
          _leadersTableMissing = true;
        }
      } else {
        const { error } = await supabase.from('room_leaders').delete().eq('room_key', key);
        if (!error) {
          _leadersTableMissing = false;
          savedToSql = true;
        } else if (isMissingTableErr(error)) {
          _leadersTableMissing = true;
        }
      }
    } catch {
      // fall through
    }
  }

  if (!savedToSql) {
    await saveSystemSetting(LEADERS_SETTING_KEY, next);
  }
  return next;
}

// ─── Attendance Logs (Supabase table with seamless system_settings fallback) ─

function loadLocalFallbackLogs(): RoomAttendanceRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_LOGS_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RoomAttendanceRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalFallbackLogs(records: RoomAttendanceRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_LOGS_LOCAL_KEY, JSON.stringify(records));
  } catch {}
}

function pruneOldLogs(records: RoomAttendanceRecord[], keepDays = 21): RoomAttendanceRecord[] {
  const cutoff = shiftDateYMD(getVNDateString(), -keepDays);
  return records.filter(r => r.attendance_date >= cutoff);
}

export async function fetchRoomAttendanceLogs(daysBack = 7, referenceDate?: string): Promise<RoomAttendanceRecord[]> {
  const base = referenceDate || getVNDateString();
  const minWindow = Math.max(daysBack, loadOperationalPolicy().absenceAlertNights + 2, 4);
  const minDate = shiftDateYMD(base, -(minWindow - 1));

  if (_tableMissing !== true) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('room_attendance_logs')
        .select('*')
        .gte('attendance_date', minDate)
        .order('attendance_date', { ascending: false })
        .limit(3000);

      if (!error && Array.isArray(data)) {
        _tableMissing = false;
        return data.map((row: any) => ({
          id: row.id ? String(row.id) : undefined,
          attendance_date: String(row.attendance_date || ''),
          ktx: String(row.ktx || ''),
          day: String(row.day || ''),
          phong_so: String(row.phong_so || ''),
          room_leader_id: row.room_leader_id ? String(row.room_leader_id) : null,
          room_leader_name: String(row.room_leader_name || ''),
          total_residents: Number(row.total_residents || 0),
          present_count: Number(row.present_count || 0),
          absent_unexcused_ids: Array.isArray(row.absent_unexcused_ids)
            ? row.absent_unexcused_ids.map(String)
            : [],
          absent_excused_ids: Array.isArray(row.absent_excused_ids)
            ? row.absent_excused_ids.map(String)
            : [],
          notes: String(row.notes || ''),
          recorded_by: String(row.recorded_by || ''),
          recorded_at: String(row.recorded_at || new Date().toISOString()),
        }));
      }

      if (error && isMissingTableErr(error)) {
        _tableMissing = true;
      }
    } catch {
      // fall through to system_settings fallback
    }
  }

  // Fallback via system_settings + localStorage
  try {
    const remote = await fetchSystemSetting<RoomAttendanceRecord[]>(FALLBACK_LOGS_SETTING_KEY);
    if (remote.found && Array.isArray(remote.value)) {
      saveLocalFallbackLogs(remote.value);
      return remote.value.filter(r => r.attendance_date >= minDate);
    }
  } catch {
    // fallback local
  }
  return loadLocalFallbackLogs().filter(r => r.attendance_date >= minDate);
}

export async function upsertRoomAttendanceLog(record: RoomAttendanceRecord): Promise<RoomAttendanceRecord> {
  const normalized: RoomAttendanceRecord = {
    ...record,
    ktx: (record.ktx || '').trim(),
    day: (record.day || '').trim(),
    phong_so: normalizeRoomLabel(record.phong_so || '') || (record.phong_so || '').trim(),
    absent_unexcused_ids: Array.from(new Set(record.absent_unexcused_ids || [])),
    absent_excused_ids: Array.from(new Set(record.absent_excused_ids || [])),
    recorded_at: record.recorded_at || new Date().toISOString(),
  };

  if (_tableMissing !== true) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('room_attendance_logs')
        .upsert(
          {
            attendance_date: normalized.attendance_date,
            ktx: normalized.ktx,
            day: normalized.day,
            phong_so: normalized.phong_so,
            room_leader_id: normalized.room_leader_id || null,
            room_leader_name: normalized.room_leader_name || '',
            total_residents: normalized.total_residents,
            present_count: normalized.present_count,
            absent_unexcused_ids: normalized.absent_unexcused_ids,
            absent_excused_ids: normalized.absent_excused_ids,
            notes: normalized.notes || '',
            recorded_by: normalized.recorded_by || '',
            recorded_at: normalized.recorded_at,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'attendance_date,ktx,day,phong_so' }
        )
        .select('*')
        .maybeSingle();

      if (!error) {
        _tableMissing = false;
        return {
          ...normalized,
          id: data?.id ? String(data.id) : normalized.id,
        };
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true;
      } else {
        throw new Error(error.message);
      }
    } catch (err) {
      if (_tableMissing !== true) throw err;
    }
  }

  // Fallback persistence in system_settings + localStorage
  const remoteExisting = await fetchSystemSetting<RoomAttendanceRecord[]>(FALLBACK_LOGS_SETTING_KEY);
  const existing = (remoteExisting.found && Array.isArray(remoteExisting.value) ? remoteExisting.value : null) || loadLocalFallbackLogs();
  const slotKey = buildAttendanceSlotKey(
    normalized.attendance_date,
    normalized.ktx,
    normalized.day,
    normalized.phong_so
  );
  const filtered = pruneOldLogs(
    existing.filter(
      r => buildAttendanceSlotKey(r.attendance_date, r.ktx, r.day, r.phong_so) !== slotKey
    )
  );
  const next = [normalized, ...filtered];
  saveLocalFallbackLogs(next);
  await saveSystemSetting(FALLBACK_LOGS_SETTING_KEY, next);
  return normalized;
}

/**
 * Computes active workers who have been marked unexcused absent for N consecutive nights
 * (using operational policy `absenceAlertNights`, default 3).
 * Morning-safe: checks both the N-night streak ending on `referenceDate` (d0)
 * AND the N-night streak ending yesterday (d1) when the worker has NOT been logged present/excused on d0 yet.
 */
export function computeThreeNightAbsenceAlerts(
  logs: RoomAttendanceRecord[],
  activeWorkers: Worker[],
  referenceDate?: string,
  requiredNights?: number
): ThreeNightAbsenceAlert[] {
  const n = Math.max(
    2,
    Math.min(14, Math.round(requiredNights ?? loadOperationalPolicy().absenceAlertNights))
  );
  const base = referenceDate || getVNDateString();
  const currentStreakDates: string[] = [];
  const prevStreakDates: string[] = [];
  for (let i = 0; i < n; i++) {
    currentStreakDates.push(shiftDateYMD(base, -i));
    prevStreakDates.push(shiftDateYMD(base, -(i + 1)));
  }
  const relevantDates = new Set<string>([...currentStreakDates, ...prevStreakDates]);

  const unexcusedByWorker = new Map<string, Set<string>>();
  // Rooms that already completed attendance on `base` (d0)
  const loggedRoomsOnBase = new Set<string>();
  const absentOrExcusedOnBase = new Set<string>();

  for (const log of logs) {
    if (!relevantDates.has(log.attendance_date)) continue;
    if (log.attendance_date === base) {
      loggedRoomsOnBase.add(buildAttendanceRoomKey(log.ktx, log.day, log.phong_so));
      for (const wid of log.absent_unexcused_ids || []) {
        if (wid) absentOrExcusedOnBase.add(wid);
      }
      // Excused workers count as resolved/accounted on d0, so only unexcused breaks presence
    }
    for (const wid of log.absent_unexcused_ids || []) {
      if (!wid) continue;
      const set = unexcusedByWorker.get(wid) || new Set<string>();
      set.add(log.attendance_date);
      unexcusedByWorker.set(wid, set);
    }
  }

  const alerts: ThreeNightAbsenceAlert[] = [];
  for (const w of activeWorkers) {
    if (!w.id || (w.ngayRaKTX || '').trim()) continue;
    const datesSet = unexcusedByWorker.get(w.id);
    if (!datesSet || datesSet.size < n) continue;

    const roomKey = buildAttendanceRoomKey(w.ktx, w.day, w.phongSo);
    const hasCurrentStreak = currentStreakDates.every(d => datesSet.has(d));
    if (hasCurrentStreak) {
      alerts.push({
        worker: w,
        dates: [...currentStreakDates].reverse(),
        roomKey,
      });
      continue;
    }

    // Morning-safe check: if worker's room hasn't been logged today (d0) yet,
    // keep alerting on the consecutive N-night streak ending yesterday (d1)
    const accountedPresentOrExcusedToday =
      loggedRoomsOnBase.has(roomKey) && !absentOrExcusedOnBase.has(w.id);
    if (!accountedPresentOrExcusedToday && prevStreakDates.every(d => datesSet.has(d))) {
      alerts.push({
        worker: w,
        dates: [...prevStreakDates].reverse(),
        roomKey,
      });
    }
  }

  alerts.sort((a, b) => {
    const locA = `${a.worker.ktx}|${a.worker.day}|${a.worker.phongSo}`;
    const locB = `${b.worker.ktx}|${b.worker.day}|${b.worker.phongSo}`;
    return locA.localeCompare(locB, 'vi', { numeric: true });
  });

  return alerts;
}

export interface QrCheckedInSummary {
  maNvSet: Set<string>;
  nameSet: Set<string>;
  totalRecords: number;
  sessionCount: number;
}

/**
 * Fetches workers who have already checked in via QR attendance (`attendance_sessions` + `attendance_records`)
 * on a given YYYY-MM-DD date, so Room Night Attendance can auto-recognize them and prevent double-marking.
 */
export async function fetchQrCheckedInWorkerKeysForDate(dateYmd: string): Promise<QrCheckedInSummary> {
  const empty: QrCheckedInSummary = {
    maNvSet: new Set(),
    nameSet: new Set(),
    totalRecords: 0,
    sessionCount: 0,
  };
  if (!dateYmd) return empty;
  try {
    const supabase = createClient();
    const { data: sessions, error: sessErr } = await supabase
      .from('attendance_sessions')
      .select('id')
      .eq('session_date', dateYmd)
      .limit(50);

    if (sessErr || !Array.isArray(sessions) || sessions.length === 0) return empty;
    const sessionIds = sessions.map((s: { id: string }) => s.id).filter(Boolean);
    if (sessionIds.length === 0) return empty;

    const { data: records, error: recErr } = await supabase
      .from('attendance_records')
      .select('ma_nv, ho_va_ten, status')
      .in('session_id', sessionIds)
      .limit(10000);

    if (recErr || !Array.isArray(records)) return empty;

    const maNvSet = new Set<string>();
    const nameSet = new Set<string>();
    let totalRecords = 0;

    for (const r of records as Array<{ ma_nv?: string | null; ho_va_ten?: string | null; status?: string | null }>) {
      const st = (r.status || 'present').toLowerCase();
      if (st !== 'present' && st !== 'excused') continue;
      totalRecords++;
      const ma = (r.ma_nv || '').trim().toLowerCase();
      const name = (r.ho_va_ten || '').trim().toLowerCase();
      if (ma && ma !== '-' && ma !== 'chờ mã') maNvSet.add(ma);
      if (name) nameSet.add(name);
    }

    return {
      maNvSet,
      nameSet,
      totalRecords,
      sessionCount: sessionIds.length,
    };
  } catch {
    return empty;
  }
}
