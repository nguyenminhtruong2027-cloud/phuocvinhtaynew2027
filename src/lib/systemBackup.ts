'use client';

import { mapLimited, readPages } from './verifiedPages';
import { createClient } from '@/lib/supabase/client';
import type { ExcelSheetInput } from '@/lib/exportExcel';
import { invalidateDomainCaches } from '@/lib/clientCache';
import { reconcileBedsWithWorkers } from '@/lib/bedSync';

export interface BackupTableSummary {
  key: string;
  label: string;
  sheetName: string;
  count: number;
  ok: boolean;
  error?: string;
}

export interface FullSystemBackupSnapshot {
  schemaVersion: string;
  systemName: string;
  generatedAt: string;
  generatedAtVN: string;
  actor: string;
  totalRecords: number;
  skippedTables?: string[];
  summaries: BackupTableSummary[];
  tables: Record<string, Record<string, unknown>[]>;
}

const BACKUP_TABLES: {
  key: string;
  label: string;
  sheetName: string;
  pk?: string;
  maxRows?: number;
  orderBy?: string;
  ktxColumn?: string;
  optional?: boolean;
}[] = [
  { key: 'ktx_zones', label: 'Danh mục Khu KTX (Multi-Hub)', sheetName: 'Danh_Muc_KTX', maxRows: 200, orderBy: 'sort_order', ktxColumn: 'name' },
  { key: 'workers', label: 'Danh sách Công nhân', sheetName: 'Cong_Nhan', maxRows: 15000, ktxColumn: 'ktx' },
  { key: 'beds', label: 'Quản lý Giường', sheetName: 'Giuong', maxRows: 15000, ktxColumn: 'ktx' },
  { key: 'bed_reservations', label: 'Giữ chỗ giường đoàn sắp vào', sheetName: 'Giu_Cho_Giuong', maxRows: 5000, orderBy: 'created_at', ktxColumn: 'ktx' },
  { key: 'facilities', label: 'Cơ sở vật chất', sheetName: 'Co_So_Vat_Chat', maxRows: 10000, ktxColumn: 'ktx' },
  { key: 'room_units', label: 'Cấu hình Phòng & Giới tính', sheetName: 'Cau_Hinh_Phong', maxRows: 5000, ktxColumn: 'ktx' },
  { key: 'room_locks', label: 'Trạng thái Khóa phòng', sheetName: 'Khoa_Phong', pk: 'room_key', maxRows: 5000, orderBy: 'updated_at', ktxColumn: 'ktx', optional: true },
  { key: 'room_leaders', label: 'Danh sách Trưởng phòng', sheetName: 'Truong_Phong', pk: 'room_key', maxRows: 5000, orderBy: 'updated_at', ktxColumn: 'ktx', optional: true },
  { key: 'system_settings', label: 'Cấu hình Hệ thống & 3D', sheetName: 'Cau_Hinh_He_Thong', pk: 'key', maxRows: 500, orderBy: 'key' },
  { key: 'maintenance_tickets', label: 'Phiếu Kỹ thuật & Bảo trì', sheetName: 'Phieu_Bao_Tri', maxRows: 5000, orderBy: 'created_at', ktxColumn: 'ktx' },
  { key: 'preventive_maintenance_schedules', label: 'Lịch Bảo trì Định kỳ', sheetName: 'Bao_Tri_Dinh_Ky', maxRows: 2000, orderBy: 'next_due_date', ktxColumn: 'ktx', optional: true },
  { key: 'worker_registrations', label: 'Hồ sơ Đăng ký QR', sheetName: 'Ho_So_QR', maxRows: 5000, orderBy: 'created_at', ktxColumn: 'ktx' },
  { key: 'checkout_requests', label: 'Đơn Báo dọn ra QR', sheetName: 'Don_Don_Ra_QR', maxRows: 5000, orderBy: 'created_at', ktxColumn: 'ktx', optional: true },
  { key: 'departed_workers', label: 'Danh sách CN đã rời KTX', sheetName: 'CN_Da_Roi_KTX', maxRows: 15000, orderBy: 'departed_at', ktxColumn: 'ktx', optional: true },
  { key: 'worker_entry_log', label: 'Nhật ký Biến động Vào', sheetName: 'Bien_Dong_Vao', maxRows: 5000, orderBy: 'entered_at', ktxColumn: 'ktx' },
  { key: 'worker_deletion_log', label: 'Nhật ký Biến động Ra', sheetName: 'Bien_Dong_Ra', maxRows: 5000, orderBy: 'deleted_at', ktxColumn: 'ktx' },
  { key: 'worker_stay_history', label: 'Kho Lịch sử Lưu trú', sheetName: 'Lich_Su_Luu_Tru', maxRows: 10000, orderBy: 'archived_at', ktxColumn: 'ktx' },
  { key: 'shift_handover_logs', label: 'Sổ Giao ca 24/7', sheetName: 'So_Giao_Ca', maxRows: 3000, orderBy: 'created_at' },
  { key: 'duty_assignments', label: 'Phân công Lịch trực', sheetName: 'Lich_Truc', maxRows: 3000, orderBy: 'duty_date', ktxColumn: 'duty_ktx', optional: true },
  { key: 'gate_activity_logs', label: 'Nhật ký Cổng & Về trễ', sheetName: 'Nhat_Ky_Cong', maxRows: 5000, orderBy: 'check_in_at', ktxColumn: 'ktx', optional: true },
  { key: 'workflow_proposals', label: 'Đề xuất & Phê duyệt nội bộ', sheetName: 'De_Xuat_Duyet', maxRows: 5000, orderBy: 'requested_at', ktxColumn: 'source_ktx', optional: true },
  { key: 'attendance_sessions', label: 'Phiên Điểm danh QR', sheetName: 'Phien_Diem_Danh', maxRows: 3000, orderBy: 'opened_at', ktxColumn: 'zone_ktx', optional: true },
  { key: 'attendance_records', label: 'Kết quả Điểm danh QR', sheetName: 'Ket_Qua_Diem_Danh', maxRows: 15000, orderBy: 'checked_in_at', ktxColumn: 'ktx', optional: true },
  { key: 'room_attendance_logs', label: 'Điểm danh Phòng hàng đêm', sheetName: 'Diem_Danh_Phong', maxRows: 10000, orderBy: 'attendance_date', ktxColumn: 'ktx', optional: true },
  { key: 'tam_tru_batches', label: 'Nhật ký Đợt nộp Tạm trú', sheetName: 'Dot_Nop_Tam_Tru', maxRows: 2000, orderBy: 'created_at' },
  { key: 'daily_occupancy_snapshots', label: 'Snapshot Quân số Hàng ngày', sheetName: 'Snapshot_Hang_Ngay', maxRows: 3000, orderBy: 'snapshot_date', ktxColumn: 'ktx' },
  { key: 'worker_disciplines', label: 'Sổ Vi phạm & Kỷ luật KTX', sheetName: 'Vi_Pham_Ky_Luat', maxRows: 5000, orderBy: 'created_at' },
  { key: 'worker_blacklist', label: 'Danh sách Đen (Blacklist)', sheetName: 'Danh_Sach_Den', maxRows: 5000, orderBy: 'created_at' },
  { key: 'ktx_zone_events', label: 'Nhật ký Đóng/Mở Khu KTX', sheetName: 'Su_Kien_Khu_KTX', maxRows: 2000, orderBy: 'changed_at', optional: true },
  { key: 'profiles', label: 'Tài khoản & Phân quyền', sheetName: 'Tai_Khoan', maxRows: 1000 },
  { key: 'audit_logs', label: 'Nhật ký Hệ thống', sheetName: 'Nhat_Ky_He_Thong', maxRows: 2000, orderBy: 'timestamp' },
];

export const BACKUP_TABLES_COUNT = BACKUP_TABLES.length;

function formatVNFileTimestamp(date: Date): string {
  const vnOffset = 7 * 60;
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const vn = new Date(utc + vnOffset * 60000);
  const yyyy = vn.getFullYear();
  const mm = String(vn.getMonth() + 1).padStart(2, '0');
  const dd = String(vn.getDate()).padStart(2, '0');
  const hh = String(vn.getHours()).padStart(2, '0');
  const mi = String(vn.getMinutes()).padStart(2, '0');
  return `${yyyy}${mm}${dd}_${hh}${mi}`;
}

function flattenRowForExcel(row: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  Object.entries(row).forEach(([k, v]) => {
    if (v === null || v === undefined) {
      out[k] = '';
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.map(item => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ');
    } else {
      try {
        out[k] = JSON.stringify(v);
      } catch {
        out[k] = String(v);
      }
    }
  });
  return out;
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: string }).code || '').toUpperCase();
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    (msg.includes('relation ') && msg.includes('does not exist'))
  );
}

async function fetchPagedTable(
  table: string,
  maxRows = 5000,
  orderBy?: string,
  pk?: string
): Promise<{ rows: Record<string, unknown>[]; ok: boolean; missingTable?: boolean; error?: string }> {
  const supabase = createClient();

  // Special case for profiles: prefer SECURITY DEFINER RPC so Super Admin gets all profiles reliably
  if (table === 'profiles') {
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('get_all_profiles');
      if (!rpcErr && Array.isArray(rpcData)) {
        return { rows: rpcData as Record<string, unknown>[], ok: true };
      }
    } catch {
      // fall through to direct select
    }
  }

  const primary = pk || (table === 'system_settings' ? 'key' : 'id');
  try {
    const rows = await readPages<Record<string,unknown>>((from,to) => {
      let query = supabase.from(table).select('*',{count:'exact'});
      if (orderBy && orderBy !== primary) query = query.order(orderBy,{ascending:false});
      return query.order(primary).range(from,to);
    }, Math.max(maxRows,100000), row=>String(row[primary] ?? ''));
    return { rows, ok:true };
  } catch (err) {
    return {
      rows: [],
      ok: false,
      missingTable: isMissingTableError(err),
      error: err instanceof Error ? err.message : 'Lỗi kết nối bảng dữ liệu',
    };
  }
}

export async function fetchFullSystemBackupSnapshot(
  actor: string,
  ktxScope?: string
): Promise<FullSystemBackupSnapshot> {
  const now = new Date();
  const generatedAt = now.toISOString();
  const generatedAtVN = now.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const normalizedScope = (ktxScope || '').trim();
  const isScopedSingleKtx = Boolean(normalizedScope && normalizedScope.toLowerCase() !== 'all');
  const scopeLower = normalizedScope.toLowerCase();

  const results = await mapLimited(BACKUP_TABLES, async (cfg) => {
      const res = await fetchPagedTable(cfg.key, cfg.maxRows ?? 5000, cfg.orderBy, cfg.pk);
      if (isScopedSingleKtx && cfg.ktxColumn && res.rows.length > 0) {
        const col = cfg.ktxColumn;
        const filteredRows = res.rows.filter(
          row => String(row[col] ?? '').trim().toLowerCase() === scopeLower
        );
        return { cfg, res: { ...res, rows: filteredRows } };
      }
      return { cfg, res };
  });

  const tables: Record<string, Record<string, unknown>[]> = {};
  const summaries: BackupTableSummary[] = [];
  const skippedTables: string[] = [];
  let totalRecords = 0;

  results.forEach(({ cfg, res }) => {
    // Gracefully skip optional newer tables that do not exist yet on older DB schemas
    // so backups stay 100% consistent with parseAndValidateBackupJson().
    if (cfg.optional && !res.ok && res.missingTable) {
      skippedTables.push(cfg.key);
      return;
    }
    tables[cfg.key] = res.rows;
    totalRecords += res.rows.length;
    summaries.push({
      key: cfg.key,
      label: cfg.label,
      sheetName: cfg.sheetName,
      count: res.rows.length,
      ok: res.ok,
      error: res.error,
    });
  });

  return {
    schemaVersion: '1.2',
    systemName: isScopedSingleKtx
      ? `${normalizedScope} — Bản sao lưu theo khu KTX`
      : 'Hệ thống Quản lý Ký túc xá (Multi-KTX Hub)',
    generatedAt,
    generatedAtVN,
    actor,
    totalRecords,
    ...(skippedTables.length > 0 ? { skippedTables } : {}),
    summaries,
    tables,
  };
}

function buildBackupScopeSlug(ktxScope?: string): string {
  const clean = (ktxScope || '').trim();
  if (!clean || clean.toLowerCase() === 'all') return 'MultiKTX_FullBackup';
  const ascii = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return `KTX_${ascii || 'Zone'}_Backup`;
}

export async function exportFullSystemExcelBackup(
  actor: string,
  ktxScope?: string
): Promise<FullSystemBackupSnapshot> {
  const snapshot = await fetchFullSystemBackupSnapshot(actor, ktxScope);
  const stamp = formatVNFileTimestamp(new Date(snapshot.generatedAt));

  const failed = snapshot.summaries.filter(s=>!s.ok);
  if (failed.length) throw new Error('Bản sao Excel không đủ dữ liệu: '+failed.map(s=>s.label).join(', '));
  const overviewRows = snapshot.summaries.map((s, idx) => ({
    'STT': idx + 1,
    'PHÂN HỆ DỮ LIỆU': s.label,
    'BẢNG DATABASE': s.key,
    'TÊN SHEET': s.sheetName,
    'SỐ BẢN GHI': s.count,
    'TRẠNG THÁI': s.ok ? 'Thành công' : `Chưa khả dụng (${s.error || 'Chưa tạo bảng'})`,
    'PHẠM VI': ktxScope && ktxScope !== 'all' ? ktxScope : 'Toàn hệ thống (Hợp nhất)',
    'NGƯỜI SAO LƯU': snapshot.actor,
    'THỜI GIAN (VN)': snapshot.generatedAtVN,
  }));

  const sheets: ExcelSheetInput[] = [
    {
      name: 'Tong_Quan_Sao_Luu',
      data: overviewRows,
    },
    ...snapshot.summaries.map((s) => ({
      name: s.sheetName,
      data: (snapshot.tables[s.key] || []).map(flattenRowForExcel),
      emptyHeaders: ['GHI_CHU'],
    })),
  ];

  const { exportMultiSheetExcel } = await import('@/lib/exportExcel');
  if (!exportMultiSheetExcel(sheets, `${buildBackupScopeSlug(ktxScope)}_${stamp}.xlsx`, false)) throw new Error('Không tạo được tệp Excel đầy đủ.');
  return snapshot;
}

export async function exportFullSystemJsonBackup(
  actor: string,
  ktxScope?: string
): Promise<FullSystemBackupSnapshot> {
  const snapshot = await fetchFullSystemBackupSnapshot(actor, ktxScope);
  const stamp = formatVNFileTimestamp(new Date(snapshot.generatedAt));
  const failed = snapshot.summaries.filter(s=>!s.ok);
  if (failed.length) throw new Error('Chưa thể tạo bản khôi phục. Không xác minh được: '+failed.map(s=>s.label).join(', '));
  const jsonContent = JSON.stringify(snapshot);
  if (new Blob([jsonContent]).size > 25*1024*1024) throw new Error('Bản sao vượt giới hạn khôi phục 25 MB. Cần chia phạm vi.');
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });

  if (typeof window !== 'undefined') {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = `${buildBackupScopeSlug(ktxScope)}_${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    }, 1000);
  }

  return snapshot;
}

// ─── Backup Diff & Safe Restore Engine (Super Admin Only) ───────────────────

export interface RestorableTableMeta {
  key: string;
  label: string;
  pk: string;
}

/**
 * Explicit allowlist of operational tables eligible for restore.
 * `profiles` and `audit_logs` are intentionally excluded to protect
 * authentication roles and preserve tamper-evident audit history.
 */
export const RESTORABLE_TABLES: RestorableTableMeta[] = [
  { key: 'ktx_zones', label: 'Danh mục Khu KTX (Multi-Hub)', pk: 'id' },
  { key: 'workers', label: 'Danh sách Công nhân', pk: 'id' },
  { key: 'beds', label: 'Quản lý Giường', pk: 'id' },
  { key: 'bed_reservations', label: 'Giữ chỗ giường đoàn sắp vào', pk: 'id' },
  { key: 'facilities', label: 'Cơ sở vật chất', pk: 'id' },
  { key: 'room_units', label: 'Cấu hình Phòng & Giới tính', pk: 'id' },
  { key: 'system_settings', label: 'Cấu hình Hệ thống & 3D', pk: 'key' },
  { key: 'maintenance_tickets', label: 'Phiếu Kỹ thuật & Bảo trì', pk: 'id' },
  { key: 'worker_registrations', label: 'Hồ sơ Đăng ký QR', pk: 'id' },
  { key: 'shift_handover_logs', label: 'Sổ Giao ca 24/7', pk: 'id' },
  { key: 'tam_tru_batches', label: 'Nhật ký Đợt nộp Tạm trú', pk: 'id' },
  { key: 'worker_disciplines', label: 'Sổ Vi phạm & Kỷ luật KTX', pk: 'id' },
  { key: 'worker_blacklist', label: 'Danh sách Đen (Blacklist)', pk: 'id' },
];

export type RestoreMode = 'missing_only' | 'upsert';

export interface TableDiffResult {
  key: string;
  label: string;
  backupCount: number;
  liveCount: number;
  missingCount: number;
  existingCount: number;
  missingRows: Record<string, unknown>[];
  allRows: Record<string, unknown>[];
  available: boolean;
  error?: string;
}

export interface BackupRestoreTableOutcome {
  key: string;
  label: string;
  attempted: number;
  restored: number;
  ok: boolean;
  error?: string;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeRowRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    clean[k] = v;
  }
  return clean;
}

export function parseAndValidateBackupJson(rawText: string): {
  snapshot: FullSystemBackupSnapshot | null;
  error?: string;
} {
  if (!rawText || rawText.length > 25 * 1024 * 1024) {
    return { snapshot: null, error: 'Tệp sao lưu rỗng hoặc vượt quá giới hạn 25MB.' };
  }
  try {
    const parsed = JSON.parse(rawText) as Partial<FullSystemBackupSnapshot>;
    if (!parsed || typeof parsed !== 'object' || !parsed.tables || typeof parsed.tables !== 'object') {
      return { snapshot: null, error: 'Định dạng JSON không hợp lệ (thiếu cấu trúc tables của gói sao lưu KTX).' };
    }

    if (!Array.isArray(parsed.summaries) || !parsed.summaries.length ||
        RESTORABLE_TABLES.some(t=>!parsed.summaries?.some(s=>s.key===t.key)) ||
        new Set(parsed.summaries.map(s=>s.key)).size!==parsed.summaries.length ||
        parsed.summaries.some(s=>!s.ok || !Array.isArray(parsed.tables?.[s.key]) || parsed.tables?.[s.key]?.length!==s.count) ||
        parsed.totalRecords !== parsed.summaries.reduce((sum,s)=>sum+s.count,0)) {
      return {snapshot:null,error:'Không thể xác minh tính đầy đủ của bản sao. Vui lòng kiểm tra lại tệp.'};
    }
    const sanitizedTables: Record<string, Record<string, unknown>[]> = {};
    let totalRecords = 0;

    for (const meta of RESTORABLE_TABLES) {
      const rawArr = (parsed.tables as Record<string, unknown>)[meta.key];
      if (!Array.isArray(rawArr)) {
        sanitizedTables[meta.key] = [];
        continue;
      }
      const rows: Record<string, unknown>[] = [];
      for (const item of rawArr) {
        const clean = sanitizeRowRecord(item);
        if (!clean || !String(clean[meta.pk]??'').trim()) return {snapshot:null,error:'Bản ghi thiếu khóa trong '+meta.label};
        rows.push(clean);
      }
      if(new Set(rows.map(r=>String(r[meta.pk]))).size!==rows.length)return {snapshot:null,error:'Trùng khóa trong '+meta.label};
      sanitizedTables[meta.key] = rows;
      totalRecords += rows.length;
    }

    if (totalRecords === 0) {
      return { snapshot: null, error: 'Gói sao lưu không chứa bản ghi nào thuộc các bảng vận hành có thể khôi phục.' };
    }

    return {
      snapshot: {
        schemaVersion: String(parsed.schemaVersion || '1.0'),
        systemName: String(parsed.systemName || 'KTX Phước Vĩnh Tây'),
        generatedAt: String(parsed.generatedAt || ''),
        generatedAtVN: String(parsed.generatedAtVN || 'Không rõ thời gian'),
        actor: String(parsed.actor || 'Không rõ'),
        totalRecords,
        summaries: Array.isArray(parsed.summaries) ? parsed.summaries : [],
        tables: sanitizedTables,
      },
    };
  } catch {
    return { snapshot: null, error: 'Không thể giải mã tệp JSON. Vui lòng chọn đúng file .json xuất từ hệ thống.' };
  }
}

async function fetchLivePrimaryKeys(
  table: string,
  pk: string
): Promise<{ ids: Set<string>; ok: boolean; error?: string }> {
  const supabase = createClient();
  const ids = new Set<string>();
  try {
    const rows=await readPages<Record<string,unknown>>((from,to)=>supabase.from(table).select(pk,{count:'exact'}).order(pk).range(from,to) as unknown as PromiseLike<{data:Record<string,unknown>[]|null;error:{message:string}|null;count:number|null}>,100000,row=>String(row[pk]??''));
    rows.forEach(row=>ids.add(String(row[pk])));
    return { ids, ok: true };
  } catch (err) {
    return { ids, ok: false, error: err instanceof Error ? err.message : 'Lỗi truy vấn bảng hiện tại' };
  }
}

export async function diffBackupAgainstLive(
  snapshot: FullSystemBackupSnapshot
): Promise<TableDiffResult[]> {
  const diffs = await mapLimited(RESTORABLE_TABLES, async (meta): Promise<TableDiffResult> => {
      const allRows = snapshot.tables[meta.key] || [];
      const live = await fetchLivePrimaryKeys(meta.key, meta.pk);
      if (!live.ok) {
        return {
          key: meta.key,
          label: meta.label,
          backupCount: allRows.length,
          liveCount: 0,
          missingCount: 0,
          existingCount: 0,
          missingRows: [],
          allRows,
          available: false,
          error: live.error,
        };
      }

      const missingRows: Record<string, unknown>[] = [];
      let existingCount = 0;
      for (const row of allRows) {
        const pkVal = row[meta.pk];
        if (pkVal !== null && pkVal !== undefined && live.ids.has(String(pkVal))) {
          existingCount++;
        } else {
          missingRows.push(row);
        }
      }

      return {
        key: meta.key,
        label: meta.label,
        backupCount: allRows.length,
        liveCount: live.ids.size,
        missingCount: missingRows.length,
        existingCount,
        missingRows,
        allRows,
        available: true,
      };
  });

  return diffs;
}

export async function restoreBackupTables(params: {
  diffs: TableDiffResult[];
  selectedTableKeys: string[];
  mode: RestoreMode;
  onProgress?: (tableLabel: string, current: number, total: number) => void;
}): Promise<BackupRestoreTableOutcome[]> {
  const { diffs, selectedTableKeys, mode, onProgress } = params;
  const supabase = createClient();

  // Verify active authenticated Super Admin session before any write
  const { data: authData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !authData?.user) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản Super Admin.');
  }
  const { data: profileRow, error: profErr } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', authData.user.id)
    .maybeSingle();
  if (profErr || (profileRow as { role?: string } | null)?.role !== 'super_admin') {
    throw new Error('Chỉ tài khoản Super Admin mới có quyền thực hiện khôi phục sao lưu hệ thống.');
  }

  const allowedKeys = new Set(RESTORABLE_TABLES.map(t => t.key));
  const selectedSet = new Set(selectedTableKeys.filter(k => allowedKeys.has(k)));
  const targets = diffs.filter(d => selectedSet.has(d.key) && d.available);

  const outcomes: BackupRestoreTableOutcome[] = [];
  const CHUNK_SIZE = 100;

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const meta = RESTORABLE_TABLES.find(m => m.key === t.key)!;
    const rowsToWrite = mode === 'missing_only' ? t.missingRows : t.allRows;

    onProgress?.(t.label, i + 1, targets.length);

    if (rowsToWrite.length === 0) {
      outcomes.push({
        key: t.key,
        label: t.label,
        attempted: 0,
        restored: 0,
        ok: true,
      });
      continue;
    }

    let restored = 0;
    let tableError: string | undefined;

    for (let offset = 0; offset < rowsToWrite.length; offset += CHUNK_SIZE) {
      const chunk = rowsToWrite.slice(offset, offset + CHUNK_SIZE);
      const { error } = await supabase
        .from(t.key)
        .upsert(chunk, {
          onConflict: meta.pk,
          ignoreDuplicates: mode === 'missing_only',
        });

      if (error) {
        tableError = error.message;
        break;
      }
      restored += chunk.length;
    }

    outcomes.push({
      key: t.key,
      label: t.label,
      attempted: rowsToWrite.length,
      restored,
      ok: !tableError,
      error: tableError,
    });
  }

  const restoredWorkersOrBeds = outcomes.some(
    o => (o.key === 'workers' || o.key === 'beds') && o.restored > 0
  );
  if (restoredWorkersOrBeds) {
    try {
      await reconcileBedsWithWorkers(supabase, { isAdmin: true });
    } catch (syncErr) {
      console.warn('[systemBackup] Post-restore bed reconcile warning:', syncErr);
    }
  }
  if (outcomes.some(o => o.restored > 0)) {
    invalidateDomainCaches('all');
  }

  return outcomes;
}

