'use client';

import { createClient } from '@/lib/supabase/client';

export interface AuditedTableStatus {
  name: string;
  exists: boolean;
  rls_enabled: boolean;
}

export interface OpenRlsWarning {
  table: string;
  policy: string;
  cmd: string;
  roles: string[];
}

export interface AuditedIndexStatus {
  name: string;
  exists: boolean;
}

export interface DuplicateCccdItem {
  cccd: string;
  count: number;
  names: string;
}

export interface DuplicateMaNvItem {
  ma_nv: string;
  count: number;
  names: string;
}

export interface DatabaseHealthAuditReport {
  audited_at: string;
  tables: AuditedTableStatus[];
  open_rls_warnings: OpenRlsWarning[];
  security_checks: {
    attendance_locked: boolean;
    technician_isolated: boolean;
    bed_reservations_fixed: boolean;
    atomic_rpcs_ready: boolean;
    stay_history_trigger_ready: boolean;
    storage_avatars_locked?: boolean;
    logs_append_only?: boolean;
    qr_blacklist_trigger_ready?: boolean;
    rename_cascade_rpc_ready?: boolean;
    trigram_search_ready?: boolean;
    housekeeping_ready?: boolean;
  };
  indexes: AuditedIndexStatus[];
  integrity: {
    duplicate_cccd: DuplicateCccdItem[];
    duplicate_ma_nv: DuplicateMaNvItem[];
    orphan_beds: number;
    unlinked_workers: number;
    expired_reservations?: number;
    stale_attendance_sessions?: number;
  };
  counts: {
    workers: number;
    facilities: number;
    beds: number;
    stay_history: number;
    daily_snapshots: number;
    shift_handovers: number;
    audit_logs: number;
    maintenance_tickets: number;
  };
}

export interface RepairBedSyncResult {
  ok: boolean;
  released_orphans?: number;
  synced_occupied?: number;
  error?: string;
}

export interface CaptureSnapshotResult {
  ok: boolean;
  snapshot_date?: string;
  captured_scopes?: number;
  error?: string;
}

export interface HousekeepingResult {
  ok: boolean;
  expired_reservations?: number;
  closed_sessions?: number;
  cleaned_temp_beds?: number;
  snapshot_captured?: boolean;
  ran_at?: string;
  error?: string;
}

export interface TableStorageStat {
  table_name: string;
  row_estimate: number;
  dead_tuples: number;
  total_bytes: number;
  table_bytes: number;
  index_bytes: number;
  total_pretty: string;
  last_vacuum: string | null;
}

export interface DatabaseStorageTelemetry {
  collected_at: string;
  total_bytes: number;
  total_pretty: string;
  pg_cron_enabled: boolean;
  tables: TableStorageStat[];
}

export interface DailyOccupancySnapshot {
  id: string;
  snapshot_date: string;
  ktx: string;
  total_workers: number;
  total_capacity: number;
  vacant_beds: number;
  male_count: number;
  female_count: number;
  missing_tam_tru: number;
  unassigned_beds: number;
  checkins_count: number;
  checkouts_count: number;
  open_tickets: number;
  captured_at: string;
}

export interface WorkerStayHistoryRow {
  id: string;
  worker_id: string;
  ho_va_ten: string;
  ma_nv: string;
  cccd: string;
  gioi_tinh: string;
  ngay_sinh: string;
  so_dien_thoai: string;
  ho_khau_tinh: string;
  don_vi: string;
  tieu_doan: string;
  to_truong: string;
  sdt_to_truong: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  ngay_vao_ktx: string;
  ngay_ra_ktx: string;
  tam_tru_status: string;
  ghi_chu: string;
  stay_days: number | null;
  archived_at: string;
  archived_by: string;
}

export const UPGRADE_MIGRATION_FILE =
  'supabase/migrations/20261205000000_database_comprehensive_upgrade.sql';

export const PHASE2_MIGRATION_FILE =
  'supabase/migrations/20261206000000_database_phase2_hardening_and_performance.sql';

export function isUpgradeRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

export async function runDatabaseHealthAudit(): Promise<{
  report: DatabaseHealthAuditReport | null;
  migrationMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('run_database_health_audit');

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { report: null, migrationMissing: true };
    }
    return { report: null, migrationMissing: false, error: error.message };
  }

  return {
    report: (data || null) as DatabaseHealthAuditReport | null,
    migrationMissing: false,
  };
}

export async function repairDatabaseBedSync(): Promise<{
  result: RepairBedSyncResult | null;
  migrationMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('repair_database_bed_sync');

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { result: null, migrationMissing: true };
    }
    return { result: null, migrationMissing: false, error: error.message };
  }

  return {
    result: (data || { ok: false, error: 'Phản hồi trống' }) as RepairBedSyncResult,
    migrationMissing: false,
  };
}

export async function runDatabaseHousekeeping(): Promise<{
  result: HousekeepingResult | null;
  migrationMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('run_database_housekeeping');

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { result: null, migrationMissing: true };
    }
    return { result: null, migrationMissing: false, error: error.message };
  }

  return {
    result: (data || { ok: false, error: 'Phản hồi trống' }) as HousekeepingResult,
    migrationMissing: false,
  };
}

export async function fetchDatabaseStorageTelemetry(): Promise<{
  telemetry: DatabaseStorageTelemetry | null;
  migrationMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('get_database_storage_telemetry');

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { telemetry: null, migrationMissing: true };
    }
    return { telemetry: null, migrationMissing: false, error: error.message };
  }

  return {
    telemetry: (data || null) as DatabaseStorageTelemetry | null,
    migrationMissing: false,
  };
}

export async function captureDailyOccupancySnapshot(
  dateStr?: string
): Promise<{
  result: CaptureSnapshotResult | null;
  migrationMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const payload = dateStr ? { p_date: dateStr } : {};
  const { data, error } = await supabase.rpc('capture_daily_occupancy_snapshot', payload);

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { result: null, migrationMissing: true };
    }
    return { result: null, migrationMissing: false, error: error.message };
  }

  return {
    result: (data || { ok: false, error: 'Phản hồi trống' }) as CaptureSnapshotResult,
    migrationMissing: false,
  };
}

export async function fetchDailyOccupancySnapshots(limit = 60): Promise<{
  data: DailyOccupancySnapshot[];
  tableMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const safeLimit = Math.min(Math.max(1, limit), 300);
  const { data, error } = await supabase
    .from('daily_occupancy_snapshots')
    .select('*')
    .order('snapshot_date', { ascending: false })
    .order('ktx', { ascending: true })
    .limit(safeLimit);

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { data: [], tableMissing: true };
    }
    return { data: [], tableMissing: false, error: error.message };
  }

  return {
    data: (data || []) as DailyOccupancySnapshot[],
    tableMissing: false,
  };
}

export async function fetchWorkerStayHistory(limit = 150): Promise<{
  data: WorkerStayHistoryRow[];
  tableMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const safeLimit = Math.min(Math.max(1, limit), 500);
  const { data, error } = await supabase
    .from('worker_stay_history')
    .select('*')
    .order('archived_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { data: [], tableMissing: true };
    }
    return { data: [], tableMissing: false, error: error.message };
  }

  return {
    data: (data || []) as WorkerStayHistoryRow[],
    tableMissing: false,
  };
}

export async function searchWorkerStayHistoryFast(
  query: string,
  limit = 80
): Promise<{
  data: WorkerStayHistoryRow[];
  usedServerTrigram: boolean;
  tableMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const safeLimit = Math.min(Math.max(1, limit), 300);
  const { data, error } = await supabase.rpc('search_stay_history_fast', {
    p_query: query.trim(),
    p_limit: safeLimit,
  });

  if (!error && Array.isArray(data)) {
    return {
      data: data as WorkerStayHistoryRow[],
      usedServerTrigram: true,
      tableMissing: false,
    };
  }

  if (error && !isUpgradeRpcMissingError(error)) {
    return {
      data: [],
      usedServerTrigram: false,
      tableMissing: false,
      error: error.message,
    };
  }

  const fallback = await fetchWorkerStayHistory(200);
  return {
    data: fallback.data,
    usedServerTrigram: false,
    tableMissing: fallback.tableMissing,
    error: fallback.error,
  };
}
