'use client';

import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { getVNDateString } from '@/lib/vnDate';

export type GateLogType = 'curfew_late' | 'visitor';

export interface GateLogRecord {
  id: string;
  log_type: GateLogType;
  log_date: string; // YYYY-MM-DD
  ktx: string;
  day: string;
  phong_so: string;
  // For curfew_late
  worker_id?: string | null;
  worker_name?: string;
  ma_nv?: string;
  cccd?: string;
  don_vi?: string;
  curfew_hour_applied?: number;
  // For visitor
  visitor_name?: string;
  visitor_id_number?: string;
  visitor_phone?: string;
  purpose?: string;
  host_name?: string;
  // Timestamps
  check_in_at: string;
  check_out_at?: string | null;
  note?: string;
  recorded_by: string;
  created_at: string;
}

const SETTING_KEY = 'gate_activity_logs_v1';
const LOCAL_KEY = 'ktx_gate_activity_logs_v1';
export const GATE_LOGS_UPDATED_EVENT = 'ktx_gate_logs_updated';

let _tableMissing: boolean | null = null;
let _tableMissingCheckedAt = 0;
const TABLE_MISSING_RETRY_MS = 60_000;

function shouldTryTable(): boolean {
  if (_tableMissing !== true) return true;
  if (Date.now() - _tableMissingCheckedAt > TABLE_MISSING_RETRY_MS) {
    _tableMissing = null;
    return true;
  }
  return false;
}

function isMissingTableErr(err?: { code?: string; message?: string } | null): boolean {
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

function readLocal(): GateLogRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GateLogRecord[]) : [];
  } catch {
    return [];
  }
}

const GATE_LOG_COLUMNS =
  'id, log_type, log_date, ktx, day, phong_so, worker_id, worker_name, ma_nv, cccd, don_vi, curfew_hour_applied, visitor_name, visitor_id_number, visitor_phone, purpose, host_name, check_in_at, check_out_at, note, recorded_by, created_at';

function writeLocal(list: GateLogRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 150)));
    window.dispatchEvent(new CustomEvent(GATE_LOGS_UPDATED_EVENT));
  } catch {}
}

function shiftDateYMD(baseYmd: string, deltaDays: number): string {
  const parts = baseYmd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return baseYmd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

export async function fetchGateLogs(daysBack = 31): Promise<GateLogRecord[]> {
  const minDate = shiftDateYMD(getVNDateString(), -Math.max(1, daysBack));

  if (shouldTryTable()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('gate_activity_logs')
        .select(GATE_LOG_COLUMNS)
        .gte('log_date', minDate)
        .order('check_in_at', { ascending: false })
        .limit(800);

      if (!error && Array.isArray(data)) {
        _tableMissing = false;
        const rows = data as GateLogRecord[];
        writeLocal(rows);
        return rows;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true; _tableMissingCheckedAt = Date.now();
      }
    } catch {
      // fall through
    }
  }

  try {
    const remote = await fetchSystemSetting<GateLogRecord[]>(SETTING_KEY);
    if (remote.found && Array.isArray(remote.value)) {
      writeLocal(remote.value);
      return remote.value.filter(r => r.log_date >= minDate);
    }
  } catch {
    // local fallback
  }

  return readLocal().filter(r => r.log_date >= minDate);
}

export async function createGateLog(
  input: Omit<GateLogRecord, 'id' | 'created_at'>
): Promise<GateLogRecord> {
  const nowIso = new Date().toISOString();
  const draft: GateLogRecord = {
    ...input,
    id: `gate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    created_at: nowIso,
  };

  if (shouldTryTable()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('gate_activity_logs')
        .insert({
          log_type: input.log_type,
          log_date: input.log_date,
          ktx: input.ktx || '',
          day: input.day || '',
          phong_so: input.phong_so || '',
          worker_id: input.worker_id || null,
          worker_name: input.worker_name || '',
          ma_nv: input.ma_nv || '',
          cccd: input.cccd || '',
          don_vi: input.don_vi || '',
          curfew_hour_applied: input.curfew_hour_applied ?? null,
          visitor_name: input.visitor_name || '',
          visitor_id_number: input.visitor_id_number || '',
          visitor_phone: input.visitor_phone || '',
          purpose: input.purpose || '',
          host_name: input.host_name || '',
          check_in_at: input.check_in_at || nowIso,
          check_out_at: input.check_out_at || null,
          note: input.note || '',
          recorded_by: input.recorded_by,
        })
        .select(GATE_LOG_COLUMNS)
        .single();

      if (!error && data) {
        _tableMissing = false;
        const created = data as GateLogRecord;
        const local = readLocal();
        writeLocal([created, ...local.filter(r => r.id !== created.id)]);
        return created;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true; _tableMissingCheckedAt = Date.now();
      } else if (error) {
        throw new Error(error.message);
      }
    } catch (err) {
      if (shouldTryTable()) throw err;
    }
  }

  // Fallback via system_settings + localStorage
  const remote = await fetchSystemSetting<GateLogRecord[]>(SETTING_KEY).catch(() => ({ found: false, value: null }));
  const base = (remote.found && Array.isArray(remote.value) ? remote.value : null) || readLocal();
  const next = [draft, ...base].slice(0, 800);
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return draft;
}

export async function checkoutVisitorGateLog(id: string): Promise<GateLogRecord | null> {
  const nowIso = new Date().toISOString();

  if (shouldTryTable() && !id.startsWith('gate-')) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('gate_activity_logs')
        .update({ check_out_at: nowIso })
        .eq('id', id)
        .select(GATE_LOG_COLUMNS)
        .single();

      if (!error && data) {
        _tableMissing = false;
        const updated = data as GateLogRecord;
        const local = readLocal();
        writeLocal(local.map(r => (r.id === id ? updated : r)));
        return updated;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true; _tableMissingCheckedAt = Date.now();
      }
    } catch {
      // fallback
    }
  }

  const local = readLocal();
  let updatedRec: GateLogRecord | null = null;
  const next = local.map(r => {
    if (r.id !== id) return r;
    updatedRec = { ...r, check_out_at: nowIso };
    return updatedRec;
  });
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return updatedRec;
}

export async function deleteGateLog(id: string): Promise<boolean> {
  if (shouldTryTable() && !id.startsWith('gate-')) {
    try {
      const supabase = createClient();
      const { error } = await supabase.from('gate_activity_logs').delete().eq('id', id);
      if (!error) {
        _tableMissing = false;
        writeLocal(readLocal().filter(r => r.id !== id));
        return true;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true; _tableMissingCheckedAt = Date.now();
      }
    } catch {
      // fallback
    }
  }

  const next = readLocal().filter(r => r.id !== id);
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return true;
}

/**
 * Counts curfew late entries for a specific worker within the last 30 days.
 */
export function countMonthlyCurfewViolations(
  logs: GateLogRecord[],
  target: { workerId?: string | null; cccd?: string | null; maNv?: string | null }
): number {
  const cutoff = shiftDateYMD(getVNDateString(), -30);
  const normCccd = (target.cccd || '').trim();
  const normMa = (target.maNv || '').trim().toLowerCase();
  let count = 0;

  for (const log of logs) {
    if (log.log_type !== 'curfew_late') continue;
    if (log.log_date < cutoff) continue;
    if (target.workerId && log.worker_id && log.worker_id === target.workerId) {
      count++;
      continue;
    }
    if (normCccd && log.cccd && log.cccd.trim() === normCccd) {
      count++;
      continue;
    }
    if (normMa && log.ma_nv && log.ma_nv.trim().toLowerCase() === normMa) {
      count++;
    }
  }
  return count;
}

export function summarizeTodayGateActivity(logs: GateLogRecord[]): {
  todayCurfewCount: number;
  activeVisitorsCount: number;
  todayVisitorsTotal: number;
} {
  const today = getVNDateString();
  let todayCurfewCount = 0;
  let activeVisitorsCount = 0;
  let todayVisitorsTotal = 0;

  for (const log of logs) {
    if (log.log_type === 'curfew_late' && log.log_date === today) {
      todayCurfewCount++;
    } else if (log.log_type === 'visitor') {
      if (!log.check_out_at) activeVisitorsCount++;
      if (log.log_date === today) todayVisitorsTotal++;
    }
  }
  return { todayCurfewCount, activeVisitorsCount, todayVisitorsTotal };
}
