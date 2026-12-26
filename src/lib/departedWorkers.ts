import { Worker, removeAccents } from '@/data/workers';
import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { getVNDateString } from '@/lib/vnDate';
import { subscribeTableChanges } from '@/lib/realtimeHub';
import {
  embedAddress2025InNote,
  extractAddress2025FromNote,
  type AddressStandardizationStatus,
} from '@/lib/vnAddress2025';

export type DepartureReason = 'nghi_viec' | 'dieu_chuyen' | 'ra_ngoai_o' | 'khac';

export const DEPARTURE_RETENTION_DAYS = 60;
const SETTINGS_KEY = 'departed_workers_v1';
const LOCAL_STORAGE_KEY = 'ktx_departed_workers_v1';
const MAX_STORED_RECORDS = 1500;
export const DEPARTED_WORKERS_UPDATED_EVENT = 'ktx_departed_workers_updated';

export const DEPARTURE_REASON_META: Record<
  DepartureReason,
  { label: string; shortLabel: string; tone: 'warning' | 'info' | 'neutral' }
> = {
  nghi_viec: { label: 'Nghỉ việc', shortLabel: 'Nghỉ việc', tone: 'warning' },
  dieu_chuyen: { label: 'Điều chuyển', shortLabel: 'Điều chuyển', tone: 'info' },
  ra_ngoai_o: { label: 'Chuyển ra ngoài ở', shortLabel: 'Ra ngoài ở', tone: 'neutral' },
  khac: { label: 'Khác', shortLabel: 'Khác', tone: 'neutral' },
};

export interface DepartedWorkerRecord {
  id: string;
  workerId?: string;
  hoVaTen: string;
  maNV: string;
  ktx: string;
  day: string;
  phongSo: string;
  giuong?: string;
  donVi: string;
  tieuDoan: string;
  gioiTinh: string;
  ngaySinh: string;
  cccd: string;
  soDienThoai: string;
  hoKhauTinh: string;
  toTruong: string;
  sdtToTruong: string;
  ngayVaoKTX: string;
  cccdNgayCap?: string;
  cccdNgayHetHan?: string;
  cccdNoiCap?: string;
  cmndCu?: string;
  danToc?: string;
  quocTich?: string;
  queQuan?: string;
  ngheNghiep?: string;
  hoKhauMoi?: string;
  queQuanMoi?: string;
  diaChiStatus?: AddressStandardizationStatus;
  reason: DepartureReason;
  note?: string;
  departedDate: string; // YYYY-MM-DD (VN)
  departedAt: string; // ISO
  departedBy?: string;
  restoredAt?: string;
  source: 'departed_store' | 'stay_history' | 'deletion_log';
  stayHistoryIds?: string[];
  deletionLogIds?: string[];
}

export function inferDepartureReason(raw?: string | null): DepartureReason {
  const norm = removeAccents(String(raw || '')).toLowerCase();
  if (norm.includes('dieu chuyen') || norm.includes('chuyen cong tac') || norm.includes('chuyen don vi')) {
    return 'dieu_chuyen';
  }
  if (norm.includes('ngoai o') || norm.includes('ra ngoai') || norm.includes('thue tro') || norm.includes('ve nha')) {
    return 'ra_ngoai_o';
  }
  if (norm.includes('nghi viec') || norm.includes('nghi') || norm.includes('thoi viec') || norm.includes('sa thai')) {
    return 'nghi_viec';
  }
  return 'nghi_viec';
}

export function calcRemainingRetentionDays(departedAtOrDate?: string): number {
  if (!departedAtOrDate) return DEPARTURE_RETENTION_DAYS;
  const parsed = new Date(
    departedAtOrDate.length === 10 ? `${departedAtOrDate}T00:00:00+07:00` : departedAtOrDate
  );
  if (Number.isNaN(parsed.getTime())) return DEPARTURE_RETENTION_DAYS;
  const elapsedMs = Date.now() - parsed.getTime();
  const elapsedDays = Math.max(0, Math.floor(elapsedMs / 86_400_000));
  return Math.max(0, DEPARTURE_RETENTION_DAYS - elapsedDays);
}

export function formatDateDDMMYYYY(isoOrDate?: string): string {
  if (!isoOrDate) return '—';
  const trimmed = isoOrDate.trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const [y, m, d] = trimmed.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return trimmed;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

function readLocalStore(): DepartedWorkerRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DepartedWorkerRecord[]) : [];
  } catch {
    return [];
  }
}

const DEPARTED_FULL_COLS =
  'id, worker_id, ho_va_ten, ma_nv, ktx, day, phong_so, giuong, don_vi, tieu_doan, gioi_tinh, ngay_sinh, cccd, so_dien_thoai, ho_khau_tinh, to_truong, sdt_to_truong, ngay_vao_ktx, cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu, dan_toc, quoc_tich, que_quan, nghe_nghiep, reason, note, departed_date, departed_at, departed_by, restored_at';
const DEPARTED_LITE_COLS = 'id, worker_id, ktx, day, departed_date, departed_at, restored_at';

const DEPARTED_CACHE_TTL_MS = 2 * 60_000;
let _departedFullCache: { data: DepartedWorkerRecord[]; at: number } | null = null;
let _departedFullInflight: Promise<DepartedWorkerRecord[]> | null = null;
let _departedLiteCache: { data: DepartedWorkerLite[]; at: number } | null = null;
let _departedLiteInflight: Promise<DepartedWorkerLite[]> | null = null;
let _departedRealtimeBound = false;

export interface DepartedWorkerLite {
  id: string;
  workerId?: string;
  ktx: string;
  day: string;
  departedDate: string;
  departedAt: string;
  restoredAt?: string;
}

export function invalidateDepartedCache(): void {
  _departedFullCache = null;
  _departedLiteCache = null;
}

function ensureDepartedRealtimeInvalidation(): void {
  if (_departedRealtimeBound || typeof window === 'undefined') return;
  _departedRealtimeBound = true;
  subscribeTableChanges('departed_workers', () => {
    invalidateDepartedCache();
    window.dispatchEvent(new CustomEvent(DEPARTED_WORKERS_UPDATED_EVENT));
  });
}

function writeLocalStore(records: DepartedWorkerRecord[], notify = true) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(records.slice(0, 150)));
    if (notify) {
      invalidateDepartedCache();
      window.dispatchEvent(new CustomEvent(DEPARTED_WORKERS_UPDATED_EVENT));
    }
  } catch {
    // non-blocking
  }
}

let _departedTableMissing: boolean | null = null;

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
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

function buildIdentityKey(hoVaTen: string, maNV: string, cccd: string): string {
  const digits = (cccd || '').replace(/\D/g, '');
  if (digits.length >= 9) return `cccd:${digits}`;
  const nameNorm = removeAccents(hoVaTen || '').toLowerCase().trim();
  const codeNorm = (maNV || '').toLowerCase().trim();
  return `nc:${nameNorm}|${codeNorm}`;
}

function rowToDepartedRecord(row: Record<string, unknown>): DepartedWorkerRecord {
  const reasonRaw = String(row.reason || 'nghi_viec') as DepartureReason;
  const reason: DepartureReason =
    reasonRaw === 'nghi_viec' || reasonRaw === 'dieu_chuyen' || reasonRaw === 'ra_ngoai_o' || reasonRaw === 'khac'
      ? reasonRaw
      : 'nghi_viec';
  const rawNote = row.note ? String(row.note) : '';
  const { cleanNote, meta: embeddedAddr } = extractAddress2025FromNote(rawNote);
  return {
    id: String(row.id || ''),
    workerId: row.worker_id ? String(row.worker_id) : undefined,
    hoVaTen: String(row.ho_va_ten || ''),
    maNV: String(row.ma_nv || ''),
    ktx: String(row.ktx || ''),
    day: String(row.day || ''),
    phongSo: String(row.phong_so || ''),
    giuong: row.giuong ? String(row.giuong) : undefined,
    donVi: String(row.don_vi || ''),
    tieuDoan: String(row.tieu_doan || ''),
    gioiTinh: String(row.gioi_tinh || 'Nam'),
    ngaySinh: String(row.ngay_sinh || ''),
    cccd: String(row.cccd || ''),
    soDienThoai: String(row.so_dien_thoai || ''),
    hoKhauTinh: String(row.ho_khau_tinh || ''),
    toTruong: String(row.to_truong || ''),
    sdtToTruong: String(row.sdt_to_truong || ''),
    ngayVaoKTX: String(row.ngay_vao_ktx || ''),
    cccdNgayCap: row.cccd_ngay_cap ? String(row.cccd_ngay_cap) : undefined,
    cccdNgayHetHan: row.cccd_ngay_het_han ? String(row.cccd_ngay_het_han) : undefined,
    cccdNoiCap: row.cccd_noi_cap ? String(row.cccd_noi_cap) : undefined,
    cmndCu: row.cmnd_cu ? String(row.cmnd_cu) : undefined,
    danToc: row.dan_toc ? String(row.dan_toc) : undefined,
    quocTich: row.quoc_tich ? String(row.quoc_tich) : undefined,
    queQuan: row.que_quan ? String(row.que_quan) : undefined,
    ngheNghiep: row.nghe_nghiep ? String(row.nghe_nghiep) : undefined,
    hoKhauMoi: (row.ho_khau_moi ? String(row.ho_khau_moi) : '') || embeddedAddr.hoKhauMoi || undefined,
    queQuanMoi: (row.que_quan_moi ? String(row.que_quan_moi) : '') || embeddedAddr.queQuanMoi || undefined,
    diaChiStatus:
      ((row.dia_chi_status ? String(row.dia_chi_status) : '') as AddressStandardizationStatus) ||
      embeddedAddr.diaChiStatus ||
      undefined,
    reason,
    note: cleanNote || undefined,
    departedDate: String(row.departed_date || getVNDateString()),
    departedAt: String(row.departed_at || row.departed_date || new Date().toISOString()),
    departedBy: row.departed_by ? String(row.departed_by) : undefined,
    restoredAt: row.restored_at ? String(row.restored_at) : undefined,
    source: 'departed_store',
  };
}

function departedRecordToRow(rec: DepartedWorkerRecord): Record<string, unknown> {
  const noteWithAddr = embedAddress2025InNote(rec.note || '', {
    hoKhauMoi: rec.hoKhauMoi,
    queQuanMoi: rec.queQuanMoi,
    diaChiStatus: rec.diaChiStatus,
  });
  return {
    id: rec.id,
    identity_key: buildIdentityKey(rec.hoVaTen, rec.maNV, rec.cccd),
    worker_id: rec.workerId || null,
    ho_va_ten: rec.hoVaTen,
    ma_nv: rec.maNV,
    ktx: rec.ktx,
    day: rec.day,
    phong_so: rec.phongSo,
    giuong: rec.giuong || '',
    don_vi: rec.donVi,
    tieu_doan: rec.tieuDoan,
    gioi_tinh: rec.gioiTinh || 'Nam',
    ngay_sinh: rec.ngaySinh,
    cccd: rec.cccd,
    so_dien_thoai: rec.soDienThoai,
    ho_khau_tinh: rec.hoKhauTinh,
    to_truong: rec.toTruong,
    sdt_to_truong: rec.sdtToTruong,
    ngay_vao_ktx: rec.ngayVaoKTX,
    cccd_ngay_cap: rec.cccdNgayCap || '',
    cccd_ngay_het_han: rec.cccdNgayHetHan || '',
    cccd_noi_cap: rec.cccdNoiCap || '',
    cmnd_cu: rec.cmndCu || '',
    dan_toc: rec.danToc || '',
    quoc_tich: rec.quocTich || '',
    que_quan: rec.queQuan || '',
    nghe_nghiep: rec.ngheNghiep || '',
    reason: rec.reason,
    note: noteWithAddr || null,
    departed_date: rec.departedDate,
    departed_at: rec.departedAt,
    departed_by: rec.departedBy || null,
    restored_at: rec.restoredAt || null,
    updated_at: new Date().toISOString(),
  };
}

export async function loadDepartedStore(forceRefresh = false): Promise<DepartedWorkerRecord[]> {
  ensureDepartedRealtimeInvalidation();
  const now = Date.now();
  if (!forceRefresh && _departedFullCache && now - _departedFullCache.at < DEPARTED_CACHE_TTL_MS) {
    return _departedFullCache.data;
  }
  if (!forceRefresh && _departedFullInflight) {
    return _departedFullInflight;
  }

  _departedFullInflight = (async () => {
    const local = readLocalStore();

    // 1. Primary path: normalized SQL table (explicit columns, no select('*'))
    if (_departedTableMissing !== true) {
      try {
        const supabase = createClient();
        const PAGE_SIZE = 1000;
        const collected: Record<string, unknown>[] = [];
        let queryError: { code?: string; message?: string } | null = null;
        for (let from = 0; from < MAX_STORED_RECORDS; from += PAGE_SIZE) {
          const to = Math.min(from + PAGE_SIZE - 1, MAX_STORED_RECORDS - 1);
          const { data, error } = await supabase
            .from('departed_workers')
            .select(DEPARTED_FULL_COLS)
            .is('restored_at', null)
            .order('departed_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to);
          if (error) {
            queryError = error;
            break;
          }
          const batch = (data || []) as unknown as Record<string, unknown>[];
          collected.push(...batch);
          if (batch.length < to - from + 1) break;
        }

        if (!queryError) {
          _departedTableMissing = false;
          const rows = collected.map(rowToDepartedRecord);
          // Do NOT dispatch update event on read hydration (prevents infinite refetch loop)
          writeLocalStore(rows, false);
          _departedFullCache = { data: rows, at: Date.now() };
          return rows;
        } else if (isMissingTableError(queryError)) {
          _departedTableMissing = true;
        }
      } catch {
        // fall through to system_settings
      }
    }

    // 2. Legacy fallback: system_settings JSON blob (properly unwrapping { found, value })
    try {
      const remote = await fetchSystemSetting<DepartedWorkerRecord[]>(SETTINGS_KEY);
      if (remote.found && Array.isArray(remote.value)) {
        writeLocalStore(remote.value, false);
        _departedFullCache = { data: remote.value, at: Date.now() };
        return remote.value;
      }
    } catch {
      // fallback to localStorage
    }
    return local;
  })().finally(() => {
    _departedFullInflight = null;
  });

  return _departedFullInflight;
}

/**
 * Lightweight departed-worker slice for OperationsContext counters & scope filtering.
 * Avoids pulling 30+ PII columns across all internal routes.
 */
export async function loadDepartedLite(forceRefresh = false): Promise<DepartedWorkerLite[]> {
  ensureDepartedRealtimeInvalidation();
  const now = Date.now();
  if (!forceRefresh && _departedLiteCache && now - _departedLiteCache.at < DEPARTED_CACHE_TTL_MS) {
    return _departedLiteCache.data;
  }
  if (!forceRefresh && _departedLiteInflight) {
    return _departedLiteInflight;
  }

  _departedLiteInflight = (async () => {
    if (_departedTableMissing !== true) {
      try {
        const supabase = createClient();
        const PAGE_SIZE = 1000;
        const collected: Record<string, unknown>[] = [];
        let queryError: { code?: string; message?: string } | null = null;
        for (let from = 0; from < MAX_STORED_RECORDS; from += PAGE_SIZE) {
          const to = Math.min(from + PAGE_SIZE - 1, MAX_STORED_RECORDS - 1);
          const { data, error } = await supabase
            .from('departed_workers')
            .select(DEPARTED_LITE_COLS)
            .is('restored_at', null)
            .order('departed_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to);
          if (error) {
            queryError = error;
            break;
          }
          const batch = (data || []) as unknown as Record<string, unknown>[];
          collected.push(...batch);
          if (batch.length < to - from + 1) break;
        }

        if (!queryError) {
          _departedTableMissing = false;
          const lite = collected.map((row) => ({
            id: String(row.id || ''),
            workerId: row.worker_id ? String(row.worker_id) : undefined,
            ktx: String(row.ktx || ''),
            day: String(row.day || ''),
            departedDate: String(row.departed_date || ''),
            departedAt: String(row.departed_at || ''),
            restoredAt: row.restored_at ? String(row.restored_at) : undefined,
          }));
          _departedLiteCache = { data: lite, at: Date.now() };
          return lite;
        } else if (isMissingTableError(queryError)) {
          _departedTableMissing = true;
        }
      } catch {
        // fall through to full cache/fallback
      }
    }

    const fallback = _departedFullCache?.data ?? readLocalStore();
    return fallback.map((r) => ({
      id: r.id,
      workerId: r.workerId,
      ktx: r.ktx,
      day: r.day,
      departedDate: r.departedDate,
      departedAt: r.departedAt,
      restoredAt: r.restoredAt,
    }));
  })().finally(() => {
    _departedLiteInflight = null;
  });

  return _departedLiteInflight;
}

async function saveDepartedStoreFallback(records: DepartedWorkerRecord[]): Promise<void> {
  const trimmed = records.slice(0, MAX_STORED_RECORDS);
  writeLocalStore(trimmed);
  try {
    await saveSystemSetting(SETTINGS_KEY, trimmed);
  } catch {
    // localStorage still updated
  }
}

export async function recordDepartedWorkers(
  workers: Worker[],
  opts: {
    reason: DepartureReason;
    note?: string;
    departedDate?: string;
    actor?: string;
  }
): Promise<DepartedWorkerRecord[]> {
  if (!workers || workers.length === 0) return [];
  const nowIso = new Date().toISOString();
  const departedDate = opts.departedDate || getVNDateString();
  const cleanNote = (opts.note || '').trim();

  const newEntries: DepartedWorkerRecord[] = workers.map((w, idx) => ({
    id: `dep-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    workerId: w.id,
    hoVaTen: (w.hoVaTen || '').trim(),
    maNV: (w.maNV || '').trim(),
    ktx: (w.ktx || '').trim(),
    day: (w.day || '').trim(),
    phongSo: (w.phongSo || '').trim(),
    giuong: (w.giuong || '').trim(),
    donVi: (w.donVi || '').trim(),
    tieuDoan: (w.tieuDoan || '').trim(),
    gioiTinh: (w.gioiTinh || 'Nam').trim(),
    ngaySinh: (w.ngaySinh || '').trim(),
    cccd: (w.cccd || w.soCCCD || '').trim(),
    soDienThoai: (w.soDienThoai || '').trim(),
    hoKhauTinh: (w.hoKhauTinh || '').trim(),
    toTruong: (w.toTruong || '').trim(),
    sdtToTruong: (w.sdtToTruong || '').trim(),
    ngayVaoKTX: (w.ngayVaoKTX || '').trim(),
    cccdNgayCap: (w.cccdNgayCap || '').trim(),
    cccdNgayHetHan: (w.cccdNgayHetHan || '').trim(),
    cccdNoiCap: (w.cccdNoiCap || '').trim(),
    cmndCu: (w.cmndCu || '').trim(),
    danToc: (w.danToc || '').trim(),
    quocTich: (w.quocTich || '').trim(),
    queQuan: (w.queQuan || '').trim(),
    ngheNghiep: (w.ngheNghiep || '').trim(),
    hoKhauMoi: (w.hoKhauMoi || '').trim() || undefined,
    queQuanMoi: (w.queQuanMoi || '').trim() || undefined,
    diaChiStatus: w.diaChiStatus || undefined,
    reason: opts.reason,
    note: cleanNote || undefined,
    departedDate,
    departedAt: nowIso,
    departedBy: opts.actor || undefined,
    source: 'departed_store',
  }));

  // Deduplicate within the incoming batch by identity_key
  const dedupedBatchMap = new Map<string, DepartedWorkerRecord>();
  for (const entry of newEntries) {
    dedupedBatchMap.set(buildIdentityKey(entry.hoVaTen, entry.maNV, entry.cccd), entry);
  }
  const dedupedEntries = Array.from(dedupedBatchMap.values());

  // 1. Primary path: atomic per-row upsert into public.departed_workers (zero race condition)
  let savedToSqlTable = false;
  if (_departedTableMissing !== true) {
    try {
      const supabase = createClient();
      const payload = dedupedEntries.map(departedRecordToRow);
      const { error } = await supabase
        .from('departed_workers')
        .upsert(payload, { onConflict: 'identity_key' });
      if (!error) {
        _departedTableMissing = false;
        savedToSqlTable = true;
      } else if (isMissingTableError(error)) {
        _departedTableMissing = true;
      }
    } catch {
      // fall through to fallback
    }
  }

  // Update local cache immediately and emit update event
  const localExisting = readLocalStore();
  const newKeys = new Set(dedupedEntries.map(e => buildIdentityKey(e.hoVaTen, e.maNV, e.cccd)));
  const filteredLocal = localExisting.filter(
    e => !newKeys.has(buildIdentityKey(e.hoVaTen, e.maNV, e.cccd))
  );
  const mergedLocal = [...dedupedEntries, ...filteredLocal];

  if (savedToSqlTable) {
    writeLocalStore(mergedLocal);
    return dedupedEntries;
  }

  // 2. Fallback path: system_settings JSON blob + localStorage
  const existing = await loadDepartedStore();
  const filteredExisting = existing.filter(
    e => !newKeys.has(buildIdentityKey(e.hoVaTen, e.maNV, e.cccd))
  );
  await saveDepartedStoreFallback([...dedupedEntries, ...filteredExisting]);
  return dedupedEntries;
}

export async function markDepartedWorkersRestored(recordIds: string[]): Promise<void> {
  if (recordIds.length === 0) return;
  const idSet = new Set(recordIds);
  const nowIso = new Date().toISOString();

  // 1. Primary path: atomic update on public.departed_workers
  let updatedInSql = false;
  if (_departedTableMissing !== true) {
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('departed_workers')
        .update({ restored_at: nowIso, updated_at: nowIso })
        .in('id', recordIds);
      if (!error) {
        _departedTableMissing = false;
        updatedInSql = true;
      } else if (isMissingTableError(error)) {
        _departedTableMissing = true;
      }
    } catch {
      // fall through
    }
  }

  const localNext = readLocalStore().filter(r => !idSet.has(r.id));
  if (updatedInSql) {
    writeLocalStore(localNext);
    return;
  }

  // 2. Legacy fallback
  const existing = await loadDepartedStore();
  const next = existing.filter(r => !idSet.has(r.id));
  if (next.length !== existing.length) {
    await saveDepartedStoreFallback(next);
  } else {
    writeLocalStore(next);
  }
}

export async function fetchAllDepartedWorkers(activeWorkers: Worker[] = []): Promise<DepartedWorkerRecord[]> {
  const activeCccd = new Set<string>();
  const activeNameCode = new Set<string>();
  for (const w of activeWorkers) {
    if (w.ngayRaKTX) continue;
    const digits = (w.cccd || '').replace(/\D/g, '');
    if (digits.length >= 9) activeCccd.add(digits);
    const n = removeAccents(w.hoVaTen || '').toLowerCase().trim();
    const c = (w.maNV || '').toLowerCase().trim();
    if (n && c) activeNameCode.add(`${n}|${c}`);
  }

  const isCurrentlyActive = (name: string, maNV: string, cccd: string) => {
    const digits = (cccd || '').replace(/\D/g, '');
    if (digits.length >= 9 && activeCccd.has(digits)) return true;
    const n = removeAccents(name || '').toLowerCase().trim();
    const c = (maNV || '').toLowerCase().trim();
    if (n && c && activeNameCode.has(`${n}|${c}`)) return true;
    return false;
  };

  const supabase = createClient();
  const STAY_COLS =
    'id, ho_va_ten, ma_nv, cccd, so_dien_thoai, don_vi, tieu_doan, gioi_tinh, ngay_sinh, ho_khau_tinh, to_truong, sdt_to_truong, ktx, day, phong_so, ngay_vao_ktx, ngay_ra_ktx, ghi_chu, archived_at';
  const STAY_COLS_FALLBACK =
    'id, ho_va_ten, ma_nv, cccd, so_dien_thoai, don_vi, tieu_doan, gioi_tinh, ngay_sinh, ho_khau_tinh, to_truong, sdt_to_truong, ktx, day, phong_so, ngay_ra_ktx, archived_at';
  const DEL_COLS =
    'id, ho_va_ten, ma_nv, don_vi, ktx, day, phong_so, ngay_vao_ktx, deleted_at, hidden_from_reentry';
  const DEL_COLS_FALLBACK =
    'id, ho_va_ten, ma_nv, don_vi, ktx, day, phong_so, ngay_vao_ktx, deleted_at';

  const fetchStay = async () => {
    const PAGE_SIZE = 1000;
    const collected: Record<string, unknown>[] = [];
    let useFallbackCols = false;
    for (let from = 0; from < 5000; from += PAGE_SIZE) {
      const cols = useFallbackCols ? STAY_COLS_FALLBACK : STAY_COLS;
      let res = await supabase
        .from('worker_stay_history')
        .select(cols)
        .order('archived_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (res.error && res.error.code === '42703' && !useFallbackCols) {
        useFallbackCols = true;
        res = await supabase
          .from('worker_stay_history')
          .select(STAY_COLS_FALLBACK)
          .order('archived_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
      }
      if (res.error) return { data: collected.length > 0 ? collected : null };
      const batch = (res.data || []) as unknown as Record<string, unknown>[];
      collected.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return { data: collected };
  };

  const fetchDel = async () => {
    const PAGE_SIZE = 1000;
    const collected: Record<string, unknown>[] = [];
    let useFallbackCols = false;
    for (let from = 0; from < 5000; from += PAGE_SIZE) {
      let res = useFallbackCols
        ? await supabase
            .from('worker_deletion_log')
            .select(DEL_COLS_FALLBACK)
            .order('deleted_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1)
        : await supabase
            .from('worker_deletion_log')
            .select(DEL_COLS)
            .or('hidden_from_reentry.is.null,hidden_from_reentry.eq.false')
            .order('deleted_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
      if (
        res.error &&
        !useFallbackCols &&
        (res.error.code === '42703' || res.error.message?.includes('hidden_from_reentry'))
      ) {
        useFallbackCols = true;
        res = await supabase
          .from('worker_deletion_log')
          .select(DEL_COLS_FALLBACK)
          .order('deleted_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
      }
      if (res.error) return { data: collected.length > 0 ? collected : null };
      const batch = (res.data || []) as unknown as Record<string, unknown>[];
      collected.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return { data: collected };
  };

  const [stored, stayRes, delRes] = await Promise.all([
    loadDepartedStore(),
    fetchStay().catch(() => ({ data: null })),
    fetchDel().catch(() => ({ data: null })),
  ]);

  const byKey = new Map<string, DepartedWorkerRecord>();
  const nameCodeToKey = new Map<string, string>();

  // 1. Authoritative structured departed records (with explicit reason & full fields)
  for (const rec of stored) {
    if (!rec.hoVaTen || rec.restoredAt) continue;
    if (isCurrentlyActive(rec.hoVaTen, rec.maNV, rec.cccd)) continue;
    if (calcRemainingRetentionDays(rec.departedAt || rec.departedDate) <= 0) continue;
    const key = buildIdentityKey(rec.hoVaTen, rec.maNV, rec.cccd);
    byKey.set(key, rec);
    const nc = `${removeAccents(rec.hoVaTen).toLowerCase()}|${(rec.maNV || '').toLowerCase()}`;
    nameCodeToKey.set(nc, key);
  }

  // 2. Merge historical rows from worker_stay_history
  const stayRows = (stayRes?.data || []) as unknown as Record<string, unknown>[];
  for (const row of stayRows) {
    const name = String(row.ho_va_ten || '').trim();
    if (!name) continue;
    const maNV = String(row.ma_nv || '').trim();
    const cccd = String(row.cccd || '').trim();
    if (isCurrentlyActive(name, maNV, cccd)) continue;

    const rawDate = String(row.archived_at || row.ngay_ra_ktx || '');
    if (calcRemainingRetentionDays(rawDate) <= 0) continue;

    const key = buildIdentityKey(name, maNV, cccd);
    const nc = `${removeAccents(name).toLowerCase()}|${maNV.toLowerCase()}`;
    const existingKey = byKey.has(key) ? key : nameCodeToKey.get(nc);
    const rowId = String(row.id || '').trim();

    if (existingKey) {
      const ex = byKey.get(existingKey)!;
      if (rowId) {
        ex.stayHistoryIds = [...(ex.stayHistoryIds || []), rowId];
      }
      continue;
    }

    const note = String(row.ghi_chu || '').trim();
    const departedDate = String(row.ngay_ra_ktx || row.archived_at || getVNDateString()).slice(0, 10);
    const rec: DepartedWorkerRecord = {
      id: `stay-${rowId || Math.random().toString(36).slice(2, 9)}`,
      hoVaTen: name,
      maNV,
      ktx: String(row.ktx || '').trim(),
      day: String(row.day || '').trim(),
      phongSo: String(row.phong_so || '').trim(),
      donVi: String(row.don_vi || '').trim(),
      tieuDoan: String(row.tieu_doan || '').trim(),
      gioiTinh: String(row.gioi_tinh || 'Nam').trim(),
      ngaySinh: String(row.ngay_sinh || '').trim(),
      cccd,
      soDienThoai: String(row.so_dien_thoai || '').trim(),
      hoKhauTinh: String(row.ho_khau_tinh || '').trim(),
      toTruong: String(row.to_truong || '').trim(),
      sdtToTruong: String(row.sdt_to_truong || '').trim(),
      ngayVaoKTX: String(row.ngay_vao_ktx || '').trim(),
      reason: inferDepartureReason(note),
      note: note || undefined,
      departedDate,
      departedAt: String(row.archived_at || departedDate),
      source: 'stay_history',
      stayHistoryIds: rowId ? [rowId] : [],
    };
    byKey.set(key, rec);
    nameCodeToKey.set(nc, key);
  }

  // 3. Merge rows from worker_deletion_log
  const delRows = (delRes?.data || []) as unknown as Record<string, unknown>[];
  for (const row of delRows) {
    if (row.hidden_from_reentry === true) continue;
    const name = String(row.ho_va_ten || '').trim();
    if (!name) continue;
    const maNV = String(row.ma_nv || '').trim();
    if (isCurrentlyActive(name, maNV, '')) continue;

    const rawDate = String(row.deleted_at || '');
    if (calcRemainingRetentionDays(rawDate) <= 0) continue;

    const nc = `${removeAccents(name).toLowerCase()}|${maNV.toLowerCase()}`;
    const existingKey = nameCodeToKey.get(nc);
    const rowId = String(row.id || '').trim();
    if (existingKey) {
      const ex = byKey.get(existingKey)!;
      if (rowId) {
        ex.deletionLogIds = [...(ex.deletionLogIds || []), rowId];
      }
      continue;
    }

    const key = `nc:${nc}`;
    const departedDate = rawDate ? rawDate.slice(0, 10) : getVNDateString();
    const rec: DepartedWorkerRecord = {
      id: `del-${rowId || Math.random().toString(36).slice(2, 9)}`,
      hoVaTen: name,
      maNV,
      ktx: String(row.ktx || '').trim(),
      day: String(row.day || '').trim(),
      phongSo: String(row.phong_so || '').trim(),
      donVi: String(row.don_vi || '').trim(),
      tieuDoan: '',
      gioiTinh: 'Nam',
      ngaySinh: '',
      cccd: '',
      soDienThoai: '',
      hoKhauTinh: '',
      toTruong: '',
      sdtToTruong: '',
      ngayVaoKTX: String(row.ngay_vao_ktx || '').trim(),
      reason: 'nghi_viec',
      departedDate,
      departedAt: rawDate || departedDate,
      source: 'deletion_log',
      deletionLogIds: rowId ? [rowId] : [],
    };
    byKey.set(key, rec);
    nameCodeToKey.set(nc, key);
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const da = b.departedAt || b.departedDate || '';
    const db = a.departedAt || a.departedDate || '';
    return da.localeCompare(db);
  });
}

export function buildRestoredWorker(rec: DepartedWorkerRecord): Worker {
  const todayVN = getVNDateString();
  const reasonLabel = DEPARTURE_REASON_META[rec.reason]?.label || 'Rời KTX';
  const restoreTag = `[Khôi phục từ ${reasonLabel} · ${formatDateDDMMYYYY(todayVN)}]`;
  return {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `w-restored-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    stt: 0,
    hoVaTen: rec.hoVaTen,
    maNV: rec.maNV,
    tieuDoan: rec.tieuDoan,
    ktx: rec.ktx,
    day: rec.day,
    phongSo: rec.phongSo,
    giuong: '', // Clear bed so staff can safely assign an unoccupied bed without collision
    donVi: rec.donVi,
    gioiTinh: rec.gioiTinh || 'Nam',
    ngaySinh: rec.ngaySinh,
    cccd: rec.cccd,
    soDienThoai: rec.soDienThoai,
    hoKhauTinh: rec.hoKhauTinh,
    toTruong: rec.toTruong,
    sdtToTruong: rec.sdtToTruong,
    ngayVaoKTX: todayVN,
    ngayRaKTX: undefined,
    ghiChu: rec.note ? `${rec.note} ${restoreTag}`.trim() : restoreTag,
    tamTruStatus: 'unregistered',
    cccdNgayCap: rec.cccdNgayCap,
    cccdNgayHetHan: rec.cccdNgayHetHan,
    cccdNoiCap: rec.cccdNoiCap,
    cmndCu: rec.cmndCu,
    danToc: rec.danToc || 'Kinh',
    quocTich: rec.quocTich || 'Việt Nam',
    queQuan: rec.queQuan,
    ngheNghiep: rec.ngheNghiep,
    hoKhauMoi: rec.hoKhauMoi || '',
    queQuanMoi: rec.queQuanMoi || '',
    diaChiStatus: rec.diaChiStatus,
  };
}
