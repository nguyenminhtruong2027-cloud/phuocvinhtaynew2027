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
    // Phase 3 checks
    stay_history_trigger_fixed?: boolean;
    cron_snapshot_fixed?: boolean;
    legacy_rls_cleaned?: boolean;
    shift_handover_hardened?: boolean;
    storage_anon_insert_blocked?: boolean;
    phase3_atomic_rpcs_ready?: boolean;
    cccd_tamtru_schema_ready?: boolean;
    retention_cleanup_ready?: boolean;
    // Phase 4 checks
    phase4_canonical_triggers_ready?: boolean;
    phase4_atomic_worker_rpcs_ready?: boolean;
    phase4_dashboard_bootstrap_ready?: boolean;
    phase4_perf_indexes_ready?: boolean;
  };
  indexes: AuditedIndexStatus[];
  integrity: {
    duplicate_cccd: DuplicateCccdItem[];
    duplicate_ma_nv: DuplicateMaNvItem[];
    orphan_beds: number;
    unlinked_workers: number;
    expired_reservations?: number;
    stale_attendance_sessions?: number;
    unnormalized_dates?: number;
    unnormalized_cccd?: number;
    unnormalized_locations?: number;
    garbage_beds?: number;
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
    tam_tru_batches?: number;
  };
  legal_alerts?: LegalExpiryAlertsSummary | null;
}

export interface LegalUrgentItem {
  id: string;
  ho_va_ten: string;
  ma_nv: string;
  cccd: string;
  ktx: string;
  day: string;
  phong_so: string;
  cccd_ngay_het_han: string;
  tam_tru_status: string;
  tam_tru_het_han: string;
  ngay_vao_ktx: string;
  alert_type:
    | 'tam_tru_expired'
    | 'cccd_expired'
    | 'tam_tru_overdue'
    | 'tam_tru_expiring'
    | 'cccd_expiring';
}

export interface LegalExpiryAlertsSummary {
  generated_at: string;
  today: string;
  total_active_workers: number;
  cccd_expired: number;
  cccd_expiring_soon: number;
  tam_tru_expired: number;
  tam_tru_expiring_soon: number;
  tam_tru_unregistered_overdue: number;
  tam_tru_unregistered_total: number;
  batches_count: number;
  urgent_items: LegalUrgentItem[];
}

export interface TamTruBatchRow {
  id: string;
  batch_code: string;
  tam_tru_status: 'registered' | 'unregistered';
  tam_tru_loai: 'tam_tru' | 'luu_tru';
  ngay_dk: string;
  het_han: string;
  worker_count: number;
  ktx_scope: string;
  source_label: string;
  notes: string;
  submitted_by: string;
  created_at: string;
}

export interface RetentionCleanupResult {
  ok: boolean;
  dry_run: boolean;
  audit_days: number;
  processed_qr_days: number;
  departed_days?: number;
  handover_days?: number;
  ticket_days?: number;
  attendance_days?: number;
  entry_log_days?: number;
  audit_logs_affected: number;
  registrations_affected: number;
  checkouts_affected: number;
  reservations_affected: number;
  departed_affected?: number;
  handovers_affected?: number;
  tickets_affected?: number;
  attendance_affected?: number;
  entry_logs_affected?: number;
  total_affected: number;
  ran_at?: string;
  error?: string;
}

export interface PurgeReentryHistoryResult {
  ok: boolean;
  history_deleted: number;
  deletion_log_hidden: number;
  deletion_log_deleted: number;
  hard_delete_mode: boolean;
  total_affected: number;
  error?: string;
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

export const PHASE3_MIGRATION_FILE =
  'supabase/migrations/20261208000000_database_phase3_integrity_and_tamtru.sql';

export const REENTRY_PURGE_MIGRATION_FILE =
  'supabase/migrations/20261209000000_reentry_history_purge_rpc.sql';

export const PHASE4_MIGRATION_FILE =
  'supabase/migrations/20261223150000_db_health_audit_and_missing_schema_safe.sql';

export const RETENTION_FIX_MIGRATION_FILE =
  'supabase/migrations/20261223160000_fix_retention_cleanup_audit_logs_column.sql';

export const PHASE5_MIGRATION_FILE =
  'supabase/migrations/20261211000000_scale_6000_room_attendance_and_indexes.sql';

export function isUpgradeRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  // Column / type errors (e.g. 42703 column "created_at" does not exist) are SQL bugs
  // inside an existing function — NEVER report them as a missing migration!
  if (code === '42703' || code === '42704' || msg.includes('column ') && msg.includes('does not exist')) {
    return false;
  }
  return (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('in the schema cache') ||
    (msg.includes('relation ') && msg.includes('does not exist')) ||
    (msg.includes('function ') && msg.includes('does not exist'))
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

const DAILY_SNAPSHOT_COLS =
  'id, snapshot_date, ktx, total_workers, total_capacity, vacant_beds, male_count, female_count, missing_tam_tru, unassigned_beds, checkins_count, checkouts_count, open_tickets, captured_at';

const WORKER_STAY_HISTORY_COLS =
  'id, worker_id, ho_va_ten, ma_nv, cccd, gioi_tinh, ngay_sinh, so_dien_thoai, ho_khau_tinh, don_vi, tieu_doan, to_truong, sdt_to_truong, ktx, day, phong_so, giuong, ngay_vao_ktx, ngay_ra_ktx, tam_tru_status, ghi_chu, stay_days, archived_at, archived_by';

const TAM_TRU_BATCH_COLS =
  'id, batch_code, tam_tru_status, tam_tru_loai, ngay_dk, het_han, worker_count, ktx_scope, source_label, notes, submitted_by, created_at';

export async function fetchDailyOccupancySnapshots(limit = 60): Promise<{
  data: DailyOccupancySnapshot[];
  tableMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const safeLimit = Math.min(Math.max(1, limit), 300);
  const { data, error } = await supabase
    .from('daily_occupancy_snapshots')
    .select(DAILY_SNAPSHOT_COLS)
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
    .select(WORKER_STAY_HISTORY_COLS)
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

export async function approveWorkerRegistrationAtomic(
  registrationId: string,
  workerId: string,
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  rpcMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('approve_worker_registration_atomic', {
    p_registration_id: registrationId,
    p_worker_id: workerId,
    p_payload: payload,
  });

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { ok: false, rpcMissing: true };
    }
    return { ok: false, rpcMissing: false, error: error.message };
  }

  const res = (data || {}) as { ok?: boolean; error?: string };
  if (!res.ok) {
    return { ok: false, rpcMissing: false, error: res.error || 'Duyệt hồ sơ thất bại.' };
  }
  return { ok: true, rpcMissing: false };
}

export async function bulkUpdateTamTruAtomic(params: {
  workerIds: string[];
  status: 'registered' | 'unregistered';
  loai?: 'tam_tru' | 'luu_tru';
  ngayDK?: string;
  hetHan?: string;
  maHoSo?: string;
  sourceLabel?: string;
  notes?: string;
}): Promise<{
  ok: boolean;
  rpcMissing: boolean;
  updatedCount?: number;
  skippedCount?: number;
  batchId?: string | null;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('bulk_update_tam_tru_atomic', {
    p_worker_ids: params.workerIds,
    p_status: params.status,
    p_loai: params.loai ?? 'tam_tru',
    p_ngay_dk: params.ngayDK ?? '',
    p_het_han: params.hetHan ?? '',
    p_ma_ho_so: params.maHoSo ?? '',
    p_source_label: params.sourceLabel ?? '',
    p_notes: params.notes ?? '',
  });

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { ok: false, rpcMissing: true };
    }
    return { ok: false, rpcMissing: false, error: error.message };
  }

  const res = (data || {}) as {
    ok?: boolean;
    updated_count?: number;
    skipped_count?: number;
    batch_id?: string | null;
    error?: string;
  };
  if (!res.ok) {
    return { ok: false, rpcMissing: false, error: res.error || 'Cập nhật tạm trú hàng loạt thất bại.' };
  }
  return {
    ok: true,
    rpcMissing: false,
    updatedCount: res.updated_count ?? params.workerIds.length,
    skippedCount: res.skipped_count ?? 0,
    batchId: res.batch_id ?? null,
  };
}

export async function fetchTamTruBatches(limit = 40): Promise<{
  data: TamTruBatchRow[];
  tableMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const safeLimit = Math.min(Math.max(1, limit), 100);
  const { data, error } = await supabase
    .from('tam_tru_batches')
    .select(TAM_TRU_BATCH_COLS)
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { data: [], tableMissing: true };
    }
    return { data: [], tableMissing: false, error: error.message };
  }

  return {
    data: (data || []) as TamTruBatchRow[],
    tableMissing: false,
  };
}

export async function fetchLegalExpiryAlertsSummary(
  cccdWarnDays = 30,
  tamtruWarnDays = 15,
  unregisteredGraceDays = 7
): Promise<{
  summary: LegalExpiryAlertsSummary | null;
  rpcMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('get_legal_expiry_alerts_summary', {
    p_cccd_warn_days: cccdWarnDays,
    p_tamtru_warn_days: tamtruWarnDays,
    p_unregistered_grace_days: unregisteredGraceDays,
  });

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { summary: null, rpcMissing: true };
    }
    return { summary: null, rpcMissing: false, error: error.message };
  }

  return {
    summary: (data || null) as LegalExpiryAlertsSummary | null,
    rpcMissing: false,
  };
}

export async function runDatabaseRetentionCleanup(
  auditDays = 180,
  processedQrDays = 120,
  dryRun = true,
  extras?: {
    departedDays?: number;
    handoverDays?: number;
    ticketDays?: number;
    attendanceDays?: number;
    entryLogDays?: number;
  }
): Promise<{
  result: RetentionCleanupResult | null;
  rpcMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const payload = {
    p_audit_days: auditDays,
    p_processed_qr_days: processedQrDays,
    p_dry_run: dryRun,
    ...(extras?.departedDays ? { p_departed_days: extras.departedDays } : {}),
    ...(extras?.handoverDays ? { p_handover_days: extras.handoverDays } : {}),
    ...(extras?.ticketDays ? { p_ticket_days: extras.ticketDays } : {}),
    ...(extras?.attendanceDays ? { p_attendance_days: extras.attendanceDays } : {}),
    ...(extras?.entryLogDays ? { p_entry_log_days: extras.entryLogDays } : {}),
  };

  let { data, error } = await supabase.rpc('run_database_retention_cleanup', payload);

  // Graceful fallback if DB still has legacy 3-argument signature
  if (error && extras && Object.keys(extras).length > 0 && isUpgradeRpcMissingError(error)) {
    const retry = await supabase.rpc('run_database_retention_cleanup', {
      p_audit_days: auditDays,
      p_processed_qr_days: processedQrDays,
      p_dry_run: dryRun,
    });
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { result: null, rpcMissing: true };
    }
    return { result: null, rpcMissing: false, error: error.message };
  }

  return {
    result: (data || null) as RetentionCleanupResult | null,
    rpcMissing: false,
  };
}

export async function purgeReentryHistoryAtomic(params: {
  historyIds: string[];
  deletionLogIds: string[];
  hardDeleteDeletionLog?: boolean;
  sampleLabels?: string[];
}): Promise<{
  ok: boolean;
  rpcMissing: boolean;
  result?: PurgeReentryHistoryResult;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('purge_reentry_history_atomic', {
    p_history_ids: params.historyIds,
    p_deletion_log_ids: params.deletionLogIds,
    p_hard_delete_deletion_log: Boolean(params.hardDeleteDeletionLog),
    p_sample_labels: (params.sampleLabels || []).slice(0, 6),
  });

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { ok: false, rpcMissing: true };
    }
    return { ok: false, rpcMissing: false, error: error.message };
  }

  const res = (data || {}) as Partial<PurgeReentryHistoryResult>;
  if (!res.ok) {
    return {
      ok: false,
      rpcMissing: false,
      error: res.error || 'Không thể xóa hồ sơ tái nhập.',
    };
  }

  return {
    ok: true,
    rpcMissing: false,
    result: {
      ok: true,
      history_deleted: res.history_deleted ?? 0,
      deletion_log_hidden: res.deletion_log_hidden ?? 0,
      deletion_log_deleted: res.deletion_log_deleted ?? 0,
      hard_delete_mode: Boolean(res.hard_delete_mode),
      total_affected: res.total_affected ?? 0,
    },
  };
}

// ─── Phase 4: Speed, Canonical Normalization, Optimistic Locking & Latency ──

export interface DashboardBootstrapSnapshot {
  server_time: string;
  today: string;
  settings: Record<string, unknown>;
  profiles: Array<{
    id: string;
    full_name: string;
    email: string;
    role: string;
    assigned_blocks: string[];
  }>;
  maintenance_beds: Array<{
    id: string;
    ktx: string;
    day: string;
    phong_so: string;
    giuong: string;
  }>;
  open_tickets_count: number;
  pending_qr: {
    registrations: number;
    checkouts: number;
  };
  today_fluctuation: {
    date: string;
    entered: number;
    left: number;
  };
}

export interface SaveWorkerAtomicResult {
  ok: boolean;
  rpcMissing: boolean;
  conflict?: boolean;
  bedConflict?: boolean;
  notFound?: boolean;
  worker?: Record<string, unknown>;
  error?: string;
}

export interface DeleteWorkersAtomicResult {
  ok: boolean;
  rpcMissing: boolean;
  deletedCount?: number;
  deletedIds?: string[];
  releasedBeds?: number;
  error?: string;
}

export interface NormalizeCanonicalResult {
  ok: boolean;
  workers_normalized: number;
  beds_normalized: number;
  facilities_normalized: number;
  garbage_beds_removed: number;
  ran_at?: string;
  error?: string;
}

export interface QueryLatencyMetric {
  key: string;
  label: string;
  ms: number;
  status: 'fast' | 'normal' | 'slow' | 'missing';
}

let _bootstrapRpcMissing: boolean | null = null;
let _atomicWorkerRpcMissing: boolean | null = null;

export function resetPhase4RpcFlags(): void {
  _bootstrapRpcMissing = null;
  _atomicWorkerRpcMissing = null;
}

export async function fetchDashboardBootstrap(): Promise<{
  snapshot: DashboardBootstrapSnapshot | null;
  rpcMissing: boolean;
  error?: string;
}> {
  if (_bootstrapRpcMissing === true) {
    return { snapshot: null, rpcMissing: true };
  }
  const supabase = createClient();
  const { data, error } = await supabase.rpc('get_dashboard_bootstrap');

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      _bootstrapRpcMissing = true;
      return { snapshot: null, rpcMissing: true };
    }
    return { snapshot: null, rpcMissing: false, error: error.message };
  }

  _bootstrapRpcMissing = false;
  return {
    snapshot: (data || null) as DashboardBootstrapSnapshot | null,
    rpcMissing: false,
  };
}

export async function saveWorkerAtomic(
  mode: 'insert' | 'update',
  workerPayload: Record<string, unknown>,
  expectedUpdatedAt?: string | null
): Promise<SaveWorkerAtomicResult> {
  if (_atomicWorkerRpcMissing === true) {
    return { ok: false, rpcMissing: true };
  }
  const supabase = createClient();
  const { data, error } = await supabase.rpc('save_worker_atomic', {
    p_mode: mode,
    p_worker: workerPayload,
    p_expected_updated_at: expectedUpdatedAt || null,
  });

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      _atomicWorkerRpcMissing = true;
      return { ok: false, rpcMissing: true };
    }
    return { ok: false, rpcMissing: false, error: error.message };
  }

  _atomicWorkerRpcMissing = false;
  const res = (data || {}) as {
    ok?: boolean;
    conflict?: boolean;
    bed_conflict?: boolean;
    not_found?: boolean;
    worker?: Record<string, unknown>;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      rpcMissing: false,
      conflict: Boolean(res.conflict),
      bedConflict: Boolean(res.bed_conflict),
      notFound: Boolean(res.not_found),
      error: res.error || 'Không thể lưu hồ sơ công nhân.',
    };
  }

  return {
    ok: true,
    rpcMissing: false,
    worker: res.worker,
  };
}

export async function deleteWorkersAtomic(
  workerIds: string[],
  actor?: string
): Promise<DeleteWorkersAtomicResult> {
  if (_atomicWorkerRpcMissing === true) {
    return { ok: false, rpcMissing: true };
  }
  const cleanIds = Array.from(new Set(workerIds.map(id => String(id || '').trim()).filter(Boolean)));
  if (cleanIds.length === 0) {
    return { ok: true, rpcMissing: false, deletedCount: 0, deletedIds: [], releasedBeds: 0 };
  }

  const supabase = createClient();
  const { data, error } = await supabase.rpc('delete_workers_atomic', {
    p_worker_ids: cleanIds,
    p_actor: actor || 'Admin',
  });

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      _atomicWorkerRpcMissing = true;
      return { ok: false, rpcMissing: true };
    }
    return { ok: false, rpcMissing: false, error: error.message };
  }

  _atomicWorkerRpcMissing = false;
  const res = (data || {}) as {
    ok?: boolean;
    deleted_count?: number;
    deleted_ids?: string[];
    released_beds?: number;
    error?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      rpcMissing: false,
      error: res.error || 'Không thể xóa hồ sơ công nhân.',
    };
  }

  const confirmed=Array.isArray(res.deleted_ids)?res.deleted_ids.map(String):[]
  const returned=new Set(confirmed)
  if(res.deleted_count!==cleanIds.length||confirmed.length!==cleanIds.length||cleanIds.some(id=>!returned.has(id)))
    return {ok:false,rpcMissing:false,error:'Máy chủ chưa xác nhận đủ hồ sơ. Hãy tải lại và đối soát.'}
  return {
    ok: true,
    rpcMissing: false,
    deletedCount: res.deleted_count,
    deletedIds: confirmed,
    releasedBeds: res.released_beds ?? 0,
  };
}

export async function normalizeAllDataCanonical(): Promise<{
  result: NormalizeCanonicalResult | null;
  rpcMissing: boolean;
  error?: string;
}> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('normalize_all_data_canonical');

  if (error) {
    if (isUpgradeRpcMissingError(error)) {
      return { result: null, rpcMissing: true };
    }
    return { result: null, rpcMissing: false, error: error.message };
  }

  return {
    result: (data || null) as NormalizeCanonicalResult | null,
    rpcMissing: false,
  };
}

export async function measureDatabaseQueryLatencies(): Promise<QueryLatencyMetric[]> {
  const supabase = createClient();

  const timeQuery = async (
    key: string,
    label: string,
    fn: () => Promise<{ error: { code?: string; message?: string } | null }>
  ): Promise<QueryLatencyMetric> => {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const { error } = await fn();
      const ms = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start));
      if (error && isUpgradeRpcMissingError(error)) {
        return { key, label, ms, status: 'missing' };
      }
      return {
        key,
        label,
        ms,
        status: ms <= 250 ? 'fast' : ms <= 700 ? 'normal' : 'slow',
      };
    } catch {
      return { key, label, ms: 0, status: 'missing' };
    }
  };

  return Promise.all([
    timeQuery('settings', 'Cấu hình hệ thống (system_settings)', async () => {
      const r = await supabase.from('system_settings').select('key').limit(20);
      return { error: r.error };
    }),
    timeQuery('workers_head', 'Quét chỉ mục Công nhân (workers)', async () => {
      const r = await supabase.from('workers').select('id', { count: 'exact', head: true });
      return { error: r.error };
    }),
    timeQuery('facilities', 'Danh mục Cơ sở vật chất (facilities)', async () => {
      const r = await supabase.from('facilities').select('id, ktx, day, giuong').limit(200);
      return { error: r.error };
    }),
    timeQuery('bootstrap', 'Gói khởi động nhanh (get_dashboard_bootstrap)', async () => {
      const r = await supabase.rpc('get_dashboard_bootstrap');
      return { error: r.error };
    }),
  ]);
}

