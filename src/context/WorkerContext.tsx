'use client';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { Worker } from '@/data/workers';
import { createClient } from '@/lib/supabase/client';
import { preserveDeletedWorkerEntries } from '@/lib/workerFluctuation';
import {
  fetchAuthoritativeDeletedTombstones,
  invalidateDeletedTombstoneCache,
  isWorkerTombstoned,
  recordLocalDeletedTombstones,
  subscribeCrossTabTombstones,
  verifyWorkerDeletionIntegrity,
} from '@/lib/workerDeletionIntegrity';
import {
  reconcileBedsWithWorkers,
  releaseAllOccupiedBeds,
  releaseBedsForWorkers,
  syncBedForWorkerSave,
} from '@/lib/bedSync';
import { useAuth } from '@/context/AuthContext';
import { isCoreRealtimeConnected, onRealtimeReconnect, subscribeTableChanges } from '@/lib/realtimeHub';
import { isMissingColumnError } from '@/lib/cccdHelpers';
import {
  CACHE_KEYS,
  getCachedData,
  getCachedDataAsync,
  invalidateDomainCaches,
  setCacheUserScope,
  setCachedData,
} from '@/lib/clientCache';
import { setKnownWorkersForStructure } from '@/lib/ktxStructure';
import { deleteWorkersAtomic, saveWorkerAtomic } from '@/lib/databaseUpgrade';
import {
  embedAddress2025InNote,
  extractAddress2025FromNote,
  type AddressStandardizationStatus,
} from '@/lib/vnAddress2025';
import { buildWorkerIndex, type WorkerIndex } from '@/lib/workerIndex';

const PUBLIC_PATHS = ['/sign-up-login', '/login', '/register', '/checkout', '/attendance', '/report-issue', '/portal'];
const WORKER_BROADCAST_CHANNEL = 'ktx_workers_delta_v2';

const EXTENDED_WORKER_DB_KEYS = [
  'cccd_ngay_cap',
  'cccd_ngay_het_han',
  'cccd_noi_cap',
  'cmnd_cu',
  'dan_toc',
  'quoc_tich',
  'que_quan',
  'nghe_nghiep',
  'tam_tru_loai',
  'tam_tru_ngay_dk',
  'tam_tru_het_han',
  'ngay_du_kien_ra',
  'tam_tru_ma_ho_so',
] as const;

const ADDRESS_2025_DB_KEYS = [
  'ho_khau_moi',
  'que_quan_moi',
  'dia_chi_status',
] as const;

function stripAddress2025Columns(row: Record<string, unknown>, embedIntoNote = true): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...row };
  const m = typeof copy.ho_khau_moi === 'string' ? copy.ho_khau_moi : '';
  const q = typeof copy.que_quan_moi === 'string' ? copy.que_quan_moi : '';
  const s = typeof copy.dia_chi_status === 'string' ? (copy.dia_chi_status as AddressStandardizationStatus) : undefined;
  for (const key of ADDRESS_2025_DB_KEYS) {
    delete copy[key];
  }
  if (embedIntoNote && (m.trim() || q.trim() || s)) {
    copy.ghi_chu = embedAddress2025InNote(String(copy.ghi_chu ?? ''), {
      hoKhauMoi: m,
      queQuanMoi: q,
      diaChiStatus: s,
    });
  }
  return copy;
}

function stripExtendedColumns(row: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = stripAddress2025Columns(row, true);
  for (const key of EXTENDED_WORKER_DB_KEYS) {
    delete copy[key];
  }
  return copy;
}

// ─── DB row ↔ Worker mapping ───────────────────────────────────────────────

function generateWorkerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function dbRowToWorker(row: Record<string, unknown>): Worker {
  const rawNotes = String(row.notes ?? row.ghi_chu ?? '');
  const { cleanNote, meta: embeddedAddr } = extractAddress2025FromNote(rawNotes);
  const hoKhauMoi = (row.ho_khau_moi ? String(row.ho_khau_moi) : '') || embeddedAddr.hoKhauMoi || '';
  const queQuanMoi = (row.que_quan_moi ? String(row.que_quan_moi) : '') || embeddedAddr.queQuanMoi || '';
  const diaChiStatus = (
    (row.dia_chi_status ? String(row.dia_chi_status) : '') ||
    embeddedAddr.diaChiStatus ||
    ''
  ) as Worker['diaChiStatus'];

  return {
    id: String(row.id ?? ''),
    stt: Number(row.stt ?? 0),
    hoVaTen: String(row.full_name ?? row.ho_va_ten ?? ''),
    maNV: String(row.worker_code ?? row.ma_nv ?? ''),
    tieuDoan: String(row.battalion ?? row.tieu_doan ?? ''),
    ktx: String(row.ktx ?? ''),
    donVi: String(row.company ?? row.unit ?? row.don_vi ?? ''),
    gioiTinh: String(row.gender ?? row.gioi_tinh ?? ''),
    ngaySinh: String(row.birth_date ?? row.ngay_sinh ?? row.date_of_birth ?? row.dob ?? ''),
    soDienThoai: String(row.phone ?? row.so_dien_thoai ?? ''),
    day: String(row.ktx_block_id ?? row.day ?? ''),
    phongSo: String(row.phong_so ?? ''),
    giuong: String(row.bed_id ?? row.giuong ?? ''),
    cccd: String(row.id_card ?? row.cccd ?? ''),
    hoKhauTinh: String(row.hometown ?? row.ho_khau_tinh ?? ''),
    toTruong: String(row.team_leader ?? row.to_truong ?? ''),
    sdtToTruong: String(row.team_leader_phone ?? row.sdt_to_truong ?? ''),
    ngayVaoKTX: String(row.ktx_join_date ?? row.ngay_vao_ktx ?? ''),
    ngayRaKTX: row.ngay_ra_ktx ? String(row.ngay_ra_ktx) : undefined,
    ghiChu: cleanNote,
    khoaTraCuu: String(row.khoa_tra_cuu ?? ''),
    avatar: row.avatar ? String(row.avatar) : undefined,
    tamTruStatus: (row.status ?? row.tam_tru_status ?? 'unregistered') as 'registered' | 'unregistered',
    cccdNgayCap: row.cccd_ngay_cap ? String(row.cccd_ngay_cap) : '',
    cccdNgayHetHan: row.cccd_ngay_het_han ? String(row.cccd_ngay_het_han) : '',
    cccdNoiCap: row.cccd_noi_cap ? String(row.cccd_noi_cap) : '',
    cmndCu: row.cmnd_cu ? String(row.cmnd_cu) : '',
    danToc: row.dan_toc ? String(row.dan_toc) : '',
    quocTich: row.quoc_tich ? String(row.quoc_tich) : '',
    queQuan: row.que_quan ? String(row.que_quan) : '',
    ngheNghiep: row.nghe_nghiep ? String(row.nghe_nghiep) : '',
    tamTruLoai: (row.tam_tru_loai === 'luu_tru' ? 'luu_tru' : 'tam_tru') as 'tam_tru' | 'luu_tru',
    tamTruNgayDK: row.tam_tru_ngay_dk ? String(row.tam_tru_ngay_dk) : '',
    tamTruHetHan: row.tam_tru_het_han ? String(row.tam_tru_het_han) : '',
    ngayDuKienRa: row.ngay_du_kien_ra ? String(row.ngay_du_kien_ra) : '',
    tamTruMaHoSo: row.tam_tru_ma_ho_so ? String(row.tam_tru_ma_ho_so) : '',
    hoKhauMoi,
    queQuanMoi,
    diaChiStatus: diaChiStatus || undefined,
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    deletedAt: row.deleted_at ? String(row.deleted_at) : undefined,
  };
}

function workerToDbRow(w: Worker, options?: { includeEmptyAvatar?: boolean; embedAddressInNote?: boolean }): Record<string, unknown> {
  const cleanNote = extractAddress2025FromNote(w.ghiChu).cleanNote;
  const noteToSave = options?.embedAddressInNote
    ? embedAddress2025InNote(cleanNote, {
        hoKhauMoi: w.hoKhauMoi,
        queQuanMoi: w.queQuanMoi,
        diaChiStatus: w.diaChiStatus,
      })
    : cleanNote;

  const row: Record<string, unknown> = {
    stt: w.stt,
    ho_va_ten: w.hoVaTen,
    ma_nv: w.maNV,
    tieu_doan: w.tieuDoan,
    ktx: w.ktx,
    don_vi: w.donVi,
    gioi_tinh: w.gioiTinh,
    ngay_sinh: w.ngaySinh,
    so_dien_thoai: w.soDienThoai,
    day: w.day,
    phong_so: w.phongSo,
    giuong: w.giuong ?? '',
    cccd: w.cccd,
    ho_khau_tinh: w.hoKhauTinh,
    to_truong: w.toTruong,
    sdt_to_truong: w.sdtToTruong,
    ngay_vao_ktx: w.ngayVaoKTX,
    ngay_ra_ktx: w.ngayRaKTX ?? null,
    ghi_chu: noteToSave,
    khoa_tra_cuu: w.khoaTraCuu || `${w.ktx}|${w.day}|${w.phongSo}`,
    tam_tru_status: w.tamTruStatus ?? 'unregistered',
    cccd_ngay_cap: w.cccdNgayCap ?? '',
    cccd_ngay_het_han: w.cccdNgayHetHan ?? '',
    cccd_noi_cap: w.cccdNoiCap ?? '',
    cmnd_cu: w.cmndCu ?? '',
    dan_toc: w.danToc ?? 'Kinh',
    quoc_tich: w.quocTich ?? 'Việt Nam',
    que_quan: w.queQuan ?? '',
    nghe_nghiep: w.ngheNghiep ?? '',
    tam_tru_loai: w.tamTruLoai ?? 'tam_tru',
    tam_tru_ngay_dk: w.tamTruNgayDK ?? '',
    tam_tru_het_han: w.tamTruHetHan ?? '',
    ngay_du_kien_ra: w.ngayDuKienRa ?? '',
    tam_tru_ma_ho_so: w.tamTruMaHoSo ?? '',
    ho_khau_moi: w.hoKhauMoi ?? '',
    que_quan_moi: w.queQuanMoi ?? '',
    dia_chi_status: w.diaChiStatus ?? '',
  };

  if (w.avatar !== undefined) {
    row.avatar = w.avatar;
  } else if (options?.includeEmptyAvatar) {
    row.avatar = '';
  }

  // Only include id if it is a valid UUID; insert paths generate a new id when absent.
  if (w.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(w.id)) {
    row.id = w.id;
  }

  return row;
}

// ─── Context types ─────────────────────────────────────────────────────────

interface WorkerContextValue {
  workers: Worker[];
  /** Pre-compiled O(1) lookup maps & sub-3ms accent-stripped search index */
  workerIndex: WorkerIndex;
  workerCount: number;
  totalWorkerCount: number;
  loading: boolean;
  refreshing: boolean;
  addWorker: (worker: Worker) => Promise<void>;
  updateWorker: (worker: Worker) => Promise<void>;
  deleteWorker: (id: string) => Promise<void>;
  deleteWorkers: (ids: string[]) => Promise<void>;
  deleteAllWorkers: () => Promise<void>;
  importWorkers: (rows: Worker[]) => Promise<void>;
  updateTamTruStatus: (id: string, status: 'registered' | 'unregistered') => Promise<void>;
  updateTamTruDetails: (
    id: string,
    details: {
      tamTruStatus: 'registered' | 'unregistered';
      tamTruLoai?: 'tam_tru' | 'luu_tru';
      tamTruNgayDK?: string;
      tamTruHetHan?: string;
      tamTruMaHoSo?: string;
    }
  ) => Promise<void>;
  bulkUpdateKtx: (ids: string[], ktxValue: string) => Promise<void>;
  bulkUpdateWorkers: (
    ids: string[],
    patch: {
      tamTruStatus?: 'registered' | 'unregistered';
      tamTruLoai?: 'tam_tru' | 'luu_tru';
      tamTruNgayDK?: string;
      tamTruHetHan?: string;
      tamTruMaHoSo?: string;
      ktx?: string;
      day?: string;
      phongSo?: string;
      tieuDoan?: string;
      clearBedOnMove?: boolean;
    }
  ) => Promise<void>;
  bulkUpdateAddresses: (
    updates: Array<{
      id: string;
      hoKhauMoi: string;
      queQuanMoi?: string;
      diaChiStatus?: AddressStandardizationStatus;
    }>
  ) => Promise<void>;
  refreshWorkers: (options?: { forceFull?: boolean }) => Promise<void>;
  markWorkersDeleted: (ids: string[]) => void;
  setWorkers: React.Dispatch<React.SetStateAction<Worker[]>>;
}

const WorkerContext = createContext<WorkerContextValue | null>(null);

const FETCH_PAGE_SIZE = 1000;
const RECENTLY_DELETED_TTL_MS = 30_000;
const WORKER_LIST_COLUMNS_BASE =
  'id, stt, ho_va_ten, ma_nv, tieu_doan, ktx, don_vi, gioi_tinh, ngay_sinh, so_dien_thoai, day, phong_so, giuong, cccd, ho_khau_tinh, to_truong, sdt_to_truong, ngay_vao_ktx, ngay_ra_ktx, ghi_chu, khoa_tra_cuu, tam_tru_status, created_at';
const WORKER_LIST_COLUMNS_EXTENDED =
  `${WORKER_LIST_COLUMNS_BASE}, updated_at, cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu, dan_toc, quoc_tich, que_quan, nghe_nghiep, tam_tru_loai, tam_tru_ngay_dk, tam_tru_het_han, ngay_du_kien_ra, tam_tru_ma_ho_so`;
const WORKER_LIST_COLUMNS_FULL =
  `${WORKER_LIST_COLUMNS_EXTENDED}, ho_khau_moi, que_quan_moi, dia_chi_status`;

export function WorkerProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, isAdmin, isTechnician, canWriteBlock, loading: authLoading } = useAuth();
  const pathname = usePathname();
  const isPublicPath = PUBLIC_PATHS.some(p => pathname?.startsWith(p));
  const shouldLoadWorkers = !authLoading && Boolean(currentUser) && !isTechnician && !isPublicPath;

  const [workers, setWorkers] = useState<Worker[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const supabase = useMemo(() => createClient(), []);
  const workerMetaByIdRef = useRef<Map<string, Worker>>(new Map());
  const workersRef = useRef<Worker[]>([]);
  const lastFetchedAtRef = useRef<number>(0);
  const fetchSeqRef = useRef<number>(0);
  const recentlyDeletedIdsRef = useRef<Map<string, number>>(new Map());
  const supportsExtendedSchemaRef = useRef<boolean>(true);
  const supportsAddress2025SchemaRef = useRef<boolean>(true);
  const hasWarmHydratedRef = useRef<boolean>(false);
  const maxUpdatedAtRef = useRef<string>('');

  const trackMaxUpdatedAt = useCallback((rows: Worker[]) => {
    let maxIso = '';
    for (const w of rows) {
      const ts = w.updatedAt || w.createdAt || '';
      if (ts && ts > maxIso) maxIso = ts;
    }
    if (maxIso) maxUpdatedAtRef.current = maxIso;
  }, []);

  const persistWorkersSnapshot = useCallback((rows: Worker[], broadcastToTabs = true) => {
    workersRef.current = rows;
    trackMaxUpdatedAt(rows);
    setKnownWorkersForStructure(rows);
    setCachedData(CACHE_KEYS.WORKERS_LIST, rows, { persist: true });
    if (broadcastToTabs && typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel(WORKER_BROADCAST_CHANNEL);
        ch.postMessage({ type: 'snapshot_updated', count: rows.length, maxUpdatedAt: maxUpdatedAtRef.current, at: Date.now() });
        ch.close();
      } catch {
        // non-blocking
      }
    }
  }, [trackMaxUpdatedAt]);

  /** Invalidate downstream domains (beds, dashboard, structure) WITHOUT wiping our freshly updated WORKERS_LIST snapshot. */
  const invalidateWorkersDownstream = useCallback(() => {
    invalidateDomainCaches('workers', { preserveKeys: [CACHE_KEYS.WORKERS_LIST] });
  }, []);

  const pruneRecentlyDeleted = useCallback(() => {
    const now = Date.now();
    for (const [id, deletedAt] of recentlyDeletedIdsRef.current.entries()) {
      if (now - deletedAt > RECENTLY_DELETED_TTL_MS) {
        recentlyDeletedIdsRef.current.delete(id);
      }
    }
  }, []);

  const isRecentlyDeleted = useCallback((id?: string | null): boolean => {
    if (!id) return false;
    const deletedAt = recentlyDeletedIdsRef.current.get(id);
    if (!deletedAt) return false;
    if (Date.now() - deletedAt > RECENTLY_DELETED_TTL_MS) {
      recentlyDeletedIdsRef.current.delete(id);
      return false;
    }
    return true;
  }, []);

  const markWorkersDeleted = useCallback((ids: string[]) => {
    const cleanIds = Array.from(new Set(ids.map(id => String(id || '').trim()).filter(Boolean)));
    if (cleanIds.length === 0) return;

    const now = Date.now();
    const hasNewDeletion = cleanIds.some(id => {
      const existing = workerMetaByIdRef.current.has(id);
      const prevTs = recentlyDeletedIdsRef.current.get(id) ?? 0;
      return existing || now - prevTs > 5000;
    });

    if (!hasNewDeletion) {
      return;
    }

    const idSet = new Set(cleanIds);
    // Bump fetchSeqRef so any earlier in-flight fetchWorkers resolves as stale and cannot restore these workers.
    fetchSeqRef.current += 1;
    invalidateDeletedTombstoneCache();
    recordLocalDeletedTombstones(cleanIds, now);
    cleanIds.forEach(id => {
      recentlyDeletedIdsRef.current.set(id, now);
      workerMetaByIdRef.current.delete(id);
    });

    setWorkers(prev => {
      const next = prev.filter(w => !idSet.has(w.id));
      if (next.length !== prev.length) {
        persistWorkersSnapshot(next);
      }
      return next.length === prev.length ? prev : next;
    });
    invalidateWorkersDownstream();
  }, [persistWorkersSnapshot, invalidateWorkersDownstream]);

  const fetchWorkers = useCallback(async (isRefresh = false) => {
    const seq = ++fetchSeqRef.current;
    if (isRefresh) setRefreshing(true);
    try {
      const tombstonesPromise = fetchAuthoritativeDeletedTombstones(supabase, 168, isRefresh);
      const allRows: Worker[] = [];

      const fetchPage = async (from: number, to: number, includeCount = false) => {
        const selectCols: string = supportsAddress2025SchemaRef.current
          ? WORKER_LIST_COLUMNS_FULL
          : supportsExtendedSchemaRef.current
          ? WORKER_LIST_COLUMNS_EXTENDED
          : WORKER_LIST_COLUMNS_BASE;

        // Server-side active-resident filter so historical checked-out rows never bloat egress or RAM
        const runSelect = (cols: string) => {
          const base = includeCount
            ? supabase.from('workers').select(cols, { count: 'exact' })
            : supabase.from('workers').select(cols);
          return base
            .or('ngay_ra_ktx.is.null,ngay_ra_ktx.eq.')
            .order('id', { ascending: true })
            .range(from, to);
        };

        let res = await runSelect(selectCols);
        let rowsData: Record<string, unknown>[] = ((res.data ?? []) as unknown as Record<string, unknown>[]);
        let queryError = res.error;
        let exactCount = includeCount ? res.count : null;

        if (queryError && supportsAddress2025SchemaRef.current && isMissingColumnError(queryError)) {
          supportsAddress2025SchemaRef.current = false;
          res = await runSelect(WORKER_LIST_COLUMNS_EXTENDED);
          rowsData = ((res.data ?? []) as unknown as Record<string, unknown>[]);
          queryError = res.error;
          exactCount = includeCount ? res.count : null;
        }

        if (queryError && supportsExtendedSchemaRef.current && isMissingColumnError(queryError)) {
          supportsExtendedSchemaRef.current = false;
          res = await runSelect(WORKER_LIST_COLUMNS_BASE);
          rowsData = ((res.data ?? []) as unknown as Record<string, unknown>[]);
          queryError = res.error;
          exactCount = includeCount ? res.count : null;
        }

        if (queryError) {
          throw new Error(queryError.message);
        }

        return {
          batch: rowsData.map(dbRowToWorker),
          count: exactCount,
        };
      };

      // Page 0: verify schema support, fetch first 1,000 rows, AND learn exact total row count in 1 round-trip
      const firstPage = await fetchPage(0, FETCH_PAGE_SIZE - 1, true);
      allRows.push(...firstPage.batch);

      if (firstPage.batch.length >= FETCH_PAGE_SIZE) {
        const totalExpected = typeof firstPage.count === 'number' ? firstPage.count : null;

        if (totalExpected !== null && totalExpected > FETCH_PAGE_SIZE) {
          // Parallel batched waves (concurrency = 4) for 3-4x faster cold sync at 6,000+ workers
          const remainingOffsets: number[] = [];
          for (let offset = FETCH_PAGE_SIZE; offset < totalExpected; offset += FETCH_PAGE_SIZE) {
            remainingOffsets.push(offset);
          }
          const PARALLEL_CONCURRENCY = 4;
          for (let i = 0; i < remainingOffsets.length; i += PARALLEL_CONCURRENCY) {
            if (seq !== fetchSeqRef.current) return;
            const waveOffsets = remainingOffsets.slice(i, i + PARALLEL_CONCURRENCY);
            const waveResults = await Promise.all(
              waveOffsets.map(offset => fetchPage(offset, offset + FETCH_PAGE_SIZE - 1, false))
            );
            for (const res of waveResults) {
              allRows.push(...res.batch);
            }
          }
        } else {
          // Fallback sequential loop if exact count was unavailable
          let from = FETCH_PAGE_SIZE;
          let hasMore = true;
          while (hasMore) {
            if (seq !== fetchSeqRef.current) return;
            const res = await fetchPage(from, from + FETCH_PAGE_SIZE - 1, false);
            allRows.push(...res.batch);
            if (res.batch.length < FETCH_PAGE_SIZE) {
              hasMore = false;
            } else {
              from += FETCH_PAGE_SIZE;
            }
          }
        }
      }

      const authoritativeTombstones = await tombstonesPromise;

      // Discard stale fetch if another mutation / newer fetch happened while this request was in-flight
      if (seq !== fetchSeqRef.current) return;

      pruneRecentlyDeleted();
      const metaMap = new Map<string, Worker>();
      const noIdRows: Worker[] = [];
      allRows.forEach(w => {
        // Keep active residents consistent with SQL health audit & dashboard counts
        if ((w.ngayRaKTX || '').trim() !== '') return;
        if (w.id) {
          if (isRecentlyDeleted(w.id) || isWorkerTombstoned(w.id, w.createdAt, authoritativeTombstones)) return;
          metaMap.set(w.id, w);
        } else {
          noIdRows.push(w);
        }
      });
      const uniqueRows = [...Array.from(metaMap.values()), ...noIdRows];
      uniqueRows.sort((a, b) => (a.stt ?? 0) - (b.stt ?? 0) || a.hoVaTen.localeCompare(b.hoVaTen));
      workerMetaByIdRef.current = metaMap;
      lastFetchedAtRef.current = Date.now();
      persistWorkersSnapshot(uniqueRows);
      setWorkers(uniqueRows);
    } catch (err: any) {
      console.warn('Load workers warning:', err?.message || err);
      if (seq === fetchSeqRef.current && !isRefresh && !hasWarmHydratedRef.current) {
        setWorkers([]);
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        if (isRefresh) setRefreshing(false);
        else setLoading(false);
      } else {
        setRefreshing(false);
        setLoading(false);
      }
    }
  }, [supabase, pruneRecentlyDeleted, isRecentlyDeleted, persistWorkersSnapshot]);

  const fetchWorkersDelta = useCallback(async (): Promise<boolean> => {
    if (!supportsExtendedSchemaRef.current || !maxUpdatedAtRef.current || workerMetaByIdRef.current.size === 0) {
      return false;
    }
    const seq = ++fetchSeqRef.current;
    setRefreshing(true);
    try {
      const sinceIso = maxUpdatedAtRef.current;
      const deltaSelectCols = supportsAddress2025SchemaRef.current
        ? WORKER_LIST_COLUMNS_FULL
        : WORKER_LIST_COLUMNS_EXTENDED;
      const countPromise = supabase
        .from('workers')
        .select('id', { count: 'exact', head: true })
        .or('ngay_ra_ktx.is.null,ngay_ra_ktx.eq.');

      // Multi-page delta fetch (up to 4 pages = 2,000 rows) so large Excel imports don't force a full reload
      const deltaRaw: Record<string, unknown>[] = [];
      let cursorIso = sinceIso;
      const DELTA_PAGE = 500;
      let hitHardCap = false;
      for (let page = 0; page < 4; page++) {
        const { data: pageData, error: pageErr } = await supabase
          .from('workers')
          .select(deltaSelectCols)
          .gt('updated_at', cursorIso)
          .order('updated_at', { ascending: true })
          .limit(DELTA_PAGE);
        if (pageErr) return false;
        const rows = (pageData ?? []) as unknown as Record<string, unknown>[];
        if (rows.length === 0) break;
        deltaRaw.push(...rows);
        if (rows.length < DELTA_PAGE) break;
        const lastTs = String(rows[rows.length - 1]?.updated_at || '');
        if (!lastTs || lastTs === cursorIso) {
          hitHardCap = true;
          break;
        }
        cursorIso = lastTs;
        if (page === 3) hitHardCap = true;
      }

      const countRes = await countPromise;
      if (seq !== fetchSeqRef.current) return true;
      if (countRes.error || hitHardCap) return false;

      const deltaRows = deltaRaw.map(dbRowToWorker);

      const nextMap = new Map(workerMetaByIdRef.current);
      pruneRecentlyDeleted();
      for (const w of deltaRows) {
        if (!w.id) continue;
        if ((w.ngayRaKTX || '').trim() !== '' || isRecentlyDeleted(w.id) || isWorkerTombstoned(w.id, w.createdAt)) {
          nextMap.delete(w.id);
        } else {
          nextMap.set(w.id, w);
        }
      }

      const serverActiveCount = typeof countRes.count === 'number' ? countRes.count : -1;
      // If remote hard deletes changed active count, do a full sync so zero ghost rows survive
      if (serverActiveCount >= 0 && nextMap.size !== serverActiveCount) {
        return false;
      }

      lastFetchedAtRef.current = Date.now();
      if (deltaRows.length > 0) {
        const merged = Array.from(nextMap.values()).sort(
          (a, b) => (a.stt ?? 0) - (b.stt ?? 0) || a.hoVaTen.localeCompare(b.hoVaTen)
        );
        workerMetaByIdRef.current = nextMap;
        persistWorkersSnapshot(merged);
        setWorkers(merged);
      }
      return true;
    } catch {
      return false;
    } finally {
      if (seq === fetchSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, [supabase, pruneRecentlyDeleted, isRecentlyDeleted, persistWorkersSnapshot]);

  useEffect(() => {
    if (authLoading) return;
    setCacheUserScope(currentUser?.id || null);
    if (!shouldLoadWorkers) {
      workerMetaByIdRef.current.clear();
      workersRef.current = [];
      hasWarmHydratedRef.current = false;
      maxUpdatedAtRef.current = '';
      setWorkers([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const applyWarmList = (warmWorkers: Worker[]) => {
      hasWarmHydratedRef.current = true;
      workersRef.current = warmWorkers;
      const warmMap = new Map<string, Worker>();
      warmWorkers.forEach(w => {
        if (w.id) warmMap.set(w.id, w);
      });
      workerMetaByIdRef.current = warmMap;
      trackMaxUpdatedAt(warmWorkers);
      setKnownWorkersForStructure(warmWorkers);
      setWorkers(warmWorkers);
      setLoading(false);
    };

    // Fast L1/L2 sync hydration (0ms)
    const warmWorkers = getCachedData<Worker[]>(CACHE_KEYS.WORKERS_LIST, 30 * 60 * 1000, { persist: true });
    if (warmWorkers && warmWorkers.length > 0) {
      applyWarmList(warmWorkers);
      void (async () => {
        const deltaOk = await fetchWorkersDelta();
        if (!deltaOk && !cancelled) {
          await fetchWorkers(true);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    // L3 IndexedDB async hydration for 6,000+ worker snapshots exceeding 2.4MB sessionStorage limit
    hasWarmHydratedRef.current = false;
    setLoading(true);
    void (async () => {
      const idbWorkers = await getCachedDataAsync<Worker[]>(CACHE_KEYS.WORKERS_LIST, 30 * 60 * 1000);
      if (cancelled) return;
      if (idbWorkers && idbWorkers.length > 0) {
        applyWarmList(idbWorkers);
        const deltaOk = await fetchWorkersDelta();
        if (!deltaOk && !cancelled) {
          await fetchWorkers(true);
        }
      } else {
        await fetchWorkers(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, currentUser?.id, shouldLoadWorkers, fetchWorkers, fetchWorkersDelta, trackMaxUpdatedAt]);

  useEffect(() => {
    if (!shouldLoadWorkers) return;

    // Coalesce burst Realtime events (e.g. 300-row batch import or multi-user edits) into a single state flush
    const pendingUpserts = new Map<string, Worker>();
    const pendingDeletes = new Set<string>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushRealtimeQueue = () => {
      flushTimer = null;
      if (pendingUpserts.size === 0 && pendingDeletes.size === 0) return;

      const deletes = Array.from(pendingDeletes);
      const upserts = Array.from(pendingUpserts.values());
      pendingDeletes.clear();
      pendingUpserts.clear();

      if (deletes.length > 0) {
        const preserved: Worker[] = [];
        deletes.forEach(id => {
          const prevMeta = workerMetaByIdRef.current.get(id);
          if (prevMeta) preserved.push(prevMeta);
        });
        if (preserved.length > 0) preserveDeletedWorkerEntries(preserved);
        markWorkersDeleted(deletes);
      }

      if (upserts.length > 0) {
        const deleteSet = new Set(deletes);
        const activeUpserts = upserts.filter(w => !deleteSet.has(w.id));
        if (activeUpserts.length > 0) {
          const upsertMap = new Map<string, Worker>();
          const removedViaCheckout = new Set<string>();
          activeUpserts.forEach(w => {
            if ((w.ngayRaKTX || '').trim() !== '') {
              removedViaCheckout.add(w.id);
              workerMetaByIdRef.current.delete(w.id);
            } else {
              upsertMap.set(w.id, w);
              if (w.id) workerMetaByIdRef.current.set(w.id, w);
            }
          });
          setWorkers(prev => {
            const seen = new Set<string>();
            const next: Worker[] = [];
            for (const w of prev) {
              if (removedViaCheckout.has(w.id)) continue;
              const patched = upsertMap.get(w.id);
              if (patched) {
                next.push(patched);
                seen.add(w.id);
              } else {
                next.push(w);
              }
            }
            let appended = false;
            for (const [id, w] of upsertMap.entries()) {
              if (!seen.has(id)) {
                next.push(w);
                appended = true;
              }
            }
            if (appended) {
              next.sort((a, b) => (a.stt ?? 0) - (b.stt ?? 0) || a.hoVaTen.localeCompare(b.hoVaTen));
            }
            persistWorkersSnapshot(next);
            return next;
          });
        }
      }
    };

    let deferredOverflowWhileHidden = false;

    const scheduleFlush = () => {
      // Pause React state churn & serialization while tab is hidden; coalesce into delta sync or instant flush on focus
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        if (pendingUpserts.size + pendingDeletes.size > 60) {
          pendingUpserts.clear();
          pendingDeletes.clear();
          deferredOverflowWhileHidden = true;
        }
        return;
      }
      const totalQueued = pendingUpserts.size + pendingDeletes.size;
      const delayMs = totalQueued > 15 ? 1200 : 350;
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flushRealtimeQueue, delayMs);
    };

    const unsubscribeWorkers = subscribeTableChanges('workers', (payload) => {
      if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
        const w = dbRowToWorker((payload.new || {}) as Record<string, unknown>);
        if (!w.id) return;
        if (isRecentlyDeleted(w.id) || isWorkerTombstoned(w.id, w.createdAt)) return;
        pendingDeletes.delete(w.id);
        pendingUpserts.set(w.id, w);
        scheduleFlush();
      } else if (payload.eventType === 'DELETE') {
        const deletedId = String((payload.old as Record<string, unknown> | undefined)?.id ?? '');
        if (!deletedId) return;
        pendingUpserts.delete(deletedId);
        pendingDeletes.add(deletedId);
        scheduleFlush();
      }
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      // When Realtime is connected, live patches already arrive immediately; only delta-sync after 5+ min away or hidden overflow
      const staleThresholdMs = isCoreRealtimeConnected() ? 5 * 60_000 : 60_000;
      if (deferredOverflowWhileHidden || Date.now() - lastFetchedAtRef.current > staleThresholdMs) {
        deferredOverflowWhileHidden = false;
        pendingUpserts.clear();
        pendingDeletes.clear();
        void (async () => {
          const deltaOk = await fetchWorkersDelta();
          if (!deltaOk) await fetchWorkers(true);
        })();
      } else if (pendingUpserts.size > 0 || pendingDeletes.size > 0) {
        flushRealtimeQueue();
      }
    };
    const handleExternalDeleted = (e: Event) => {
      const detail = (e as CustomEvent<{ ids?: string[] }>).detail;
      if (Array.isArray(detail?.ids) && detail.ids.length > 0) {
        markWorkersDeleted(detail.ids);
      }
    };
    const unsubscribeCrossTab = subscribeCrossTabTombstones(deletedIds => {
      if (deletedIds.length > 0) {
        markWorkersDeleted(deletedIds);
      }
    });
    const unsubscribeReconnect = onRealtimeReconnect(() => {
      void (async () => {
        const deltaOk = await fetchWorkersDelta();
        if (!deltaOk) await fetchWorkers(true);
      })();
    });

    // Cross-tab instant cache sharing so multiple open tabs on one computer stay in sync without redundant full queries
    let broadcastChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        broadcastChannel = new BroadcastChannel(WORKER_BROADCAST_CHANNEL);
        broadcastChannel.onmessage = (evt: MessageEvent) => {
          const msg = evt.data as { type?: string; maxUpdatedAt?: string } | null;
          if (!msg || msg.type !== 'snapshot_updated') return;
          if (msg.maxUpdatedAt && msg.maxUpdatedAt === maxUpdatedAtRef.current) return;
          void (async () => {
            const shared = await getCachedDataAsync<Worker[]>(CACHE_KEYS.WORKERS_LIST, 30 * 60 * 1000);
            if (!shared) return;
            const nextMap = new Map<string, Worker>();
            shared.forEach(w => {
              if (w.id && (w.ngayRaKTX || '').trim() === '') nextMap.set(w.id, w);
            });
            workerMetaByIdRef.current = nextMap;
            workersRef.current = shared;
            trackMaxUpdatedAt(shared);
            setKnownWorkersForStructure(shared);
            setWorkers(shared);
          })();
        };
      } catch {
        broadcastChannel = null;
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('ktx_workers_deleted', handleExternalDeleted);

    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      if (broadcastChannel) {
        try { broadcastChannel.close(); } catch {}
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('ktx_workers_deleted', handleExternalDeleted);
      unsubscribeCrossTab();
      unsubscribeReconnect();
      unsubscribeWorkers();
    };
  }, [shouldLoadWorkers, fetchWorkers, fetchWorkersDelta, isRecentlyDeleted, markWorkersDeleted, persistWorkersSnapshot, trackMaxUpdatedAt]);

  const refreshWorkers = useCallback(async (options?: { forceFull?: boolean }) => {
    if (!options?.forceFull) {
      const deltaOk = await fetchWorkersDelta();
      if (deltaOk) return;
    }
    await fetchWorkers(true);
  }, [fetchWorkers, fetchWorkersDelta]);

  const addWorker = useCallback(async (worker: Worker) => {
    const fullRow = workerToDbRow(worker, {
      includeEmptyAvatar: true,
      embedAddressInNote: !supportsAddress2025SchemaRef.current,
    });
    const id = fullRow.id ? String(fullRow.id) : generateWorkerId();
    fullRow.id = id;

    // Fast path: Phase 4 single-transaction atomic RPC (validates bed lock + normalizes + syncs beds)
    const atomicRow = supportsAddress2025SchemaRef.current ? fullRow : stripAddress2025Columns(fullRow, true);
    const atomicRes = await saveWorkerAtomic('insert', atomicRow);
    if (!atomicRes.rpcMissing) {
      if (!atomicRes.ok) {
        throw new Error(atomicRes.error || 'Không thể thêm công nhân.');
      }
      // Skip redundant 2nd DB round-trip when save_worker_atomic v2 already persisted 2025 address columns natively
      let latestUpdatedAt: string | undefined;
      const atomicWorkerRow = atomicRes.worker;
      const hasAnyAddr2025 = Boolean(
        (worker.hoKhauMoi || '').trim() ||
        (worker.queQuanMoi || '').trim() ||
        (worker.diaChiStatus || '').trim()
      );
      const atomicPersistedAddr2025 = Boolean(
        atomicWorkerRow &&
        'ho_khau_moi' in atomicWorkerRow &&
        String(atomicWorkerRow.ho_khau_moi ?? '') === String(worker.hoKhauMoi ?? '') &&
        String(atomicWorkerRow.que_quan_moi ?? '') === String(worker.queQuanMoi ?? '') &&
        String(atomicWorkerRow.dia_chi_status ?? '') === String(worker.diaChiStatus ?? '')
      );
      if (supportsAddress2025SchemaRef.current && hasAnyAddr2025 && !atomicPersistedAddr2025) {
        const { data: addrUpdated, error: addrErr } = await supabase
          .from('workers')
          .update({
            ho_khau_moi: worker.hoKhauMoi ?? '',
            que_quan_moi: worker.queQuanMoi ?? '',
            dia_chi_status: worker.diaChiStatus ?? '',
          })
          .eq('id', id)
          .select('updated_at')
          .maybeSingle();
        if (addrErr && isMissingColumnError(addrErr)) {
          supportsAddress2025SchemaRef.current = false;
          const { data: noteUpdated } = await supabase
            .from('workers')
            .update({
              ghi_chu: embedAddress2025InNote(worker.ghiChu, {
                hoKhauMoi: worker.hoKhauMoi,
                queQuanMoi: worker.queQuanMoi,
                diaChiStatus: worker.diaChiStatus,
              }),
            })
            .eq('id', id)
            .select('updated_at')
            .maybeSingle();
          if (noteUpdated?.updated_at) latestUpdatedAt = String(noteUpdated.updated_at);
        } else if (addrUpdated?.updated_at) {
          latestUpdatedAt = String(addrUpdated.updated_at);
        }
      }
      const mappedAtomic = atomicWorkerRow ? dbRowToWorker(atomicWorkerRow) : null;
      const savedWorker: Worker = mappedAtomic
        ? {
            ...mappedAtomic,
            hoKhauMoi: worker.hoKhauMoi || mappedAtomic.hoKhauMoi || '',
            queQuanMoi: worker.queQuanMoi || mappedAtomic.queQuanMoi || '',
            diaChiStatus: worker.diaChiStatus || mappedAtomic.diaChiStatus,
            updatedAt: latestUpdatedAt || mappedAtomic.updatedAt,
          }
        : {
            ...worker,
            id,
            khoaTraCuu: String(fullRow.khoa_tra_cuu || `${worker.ktx}|${worker.day}|${worker.phongSo}`),
            createdAt: worker.createdAt || new Date().toISOString(),
            updatedAt: latestUpdatedAt || new Date().toISOString(),
          };
      workerMetaByIdRef.current.set(id, savedWorker);
      setWorkers(prev => {
        const next = prev.some(w => w.id === id)
          ? prev.map(w => (w.id === id ? savedWorker : w))
          : [...prev, savedWorker].sort((a, b) => (a.stt ?? 0) - (b.stt ?? 0) || a.hoVaTen.localeCompare(b.hoVaTen));
        persistWorkersSnapshot(next);
        return next;
      });
      invalidateWorkersDownstream();
      return;
    }

    // Legacy fallback if Phase 4 SQL has not been deployed yet
    const payload = supportsAddress2025SchemaRef.current
      ? fullRow
      : supportsExtendedSchemaRef.current
      ? stripAddress2025Columns(fullRow, true)
      : stripExtendedColumns(fullRow);

    let { data: insertedRow, error } = await supabase
      .from('workers')
      .insert(payload)
      .select('created_at')
      .maybeSingle();

    if (error && supportsAddress2025SchemaRef.current && isMissingColumnError(error)) {
      supportsAddress2025SchemaRef.current = false;
      const fallback2025 = await supabase
        .from('workers')
        .insert(stripAddress2025Columns(fullRow, true))
        .select('created_at')
        .maybeSingle();
      insertedRow = fallback2025.data;
      error = fallback2025.error;
    }

    if (error && isMissingColumnError(error)) {
      supportsExtendedSchemaRef.current = false;
      const fallback = await supabase
        .from('workers')
        .insert(stripExtendedColumns(fullRow))
        .select('created_at')
        .maybeSingle();
      insertedRow = fallback.data;
      error = fallback.error;
    }

    if (error) throw new Error(error.message);
    const savedWorker: Worker = {
      ...worker,
      id,
      khoaTraCuu: String(fullRow.khoa_tra_cuu || `${worker.ktx}|${worker.day}|${worker.phongSo}`),
      createdAt: insertedRow?.created_at ? String(insertedRow.created_at) : (worker.createdAt || new Date().toISOString()),
    };
    await syncBedForWorkerSave(supabase, undefined, savedWorker);
    workerMetaByIdRef.current.set(id, savedWorker);
    setWorkers(prev => {
      const next = prev.some(w => w.id === id)
        ? prev.map(w => (w.id === id ? savedWorker : w))
        : [...prev, savedWorker].sort((a, b) => (a.stt ?? 0) - (b.stt ?? 0) || a.hoVaTen.localeCompare(b.hoVaTen));
      persistWorkersSnapshot(next);
      return next;
    });
    invalidateWorkersDownstream();
  }, [supabase, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const updateWorker = useCallback(async (worker: Worker) => {
    if (isWorkerTombstoned(worker.id, worker.createdAt)) {
      markWorkersDeleted([worker.id]);
      throw new Error('Hồ sơ công nhân này đã bị xóa khỏi hệ thống ở phiên khác, không thể ghi đè khôi phục.');
    }
    const prevWorker = workerMetaByIdRef.current.get(worker.id) || workersRef.current.find(w => w.id === worker.id);
    const isCheckingOut = (worker.ngayRaKTX || '').trim() !== '';
    const effectiveWorker: Worker = isCheckingOut ? { ...worker, giuong: '' } : worker;
    const fullRow = workerToDbRow(effectiveWorker, {
      embedAddressInNote: !supportsAddress2025SchemaRef.current,
    });

    // Fast path: Phase 4 atomic RPC with Optimistic Locking (updated_at) & server-side bed lock
    const expectedUpdatedAt = effectiveWorker.updatedAt || prevWorker?.updatedAt || null;
    const atomicRow = supportsAddress2025SchemaRef.current ? fullRow : stripAddress2025Columns(fullRow, true);
    const atomicRes = await saveWorkerAtomic('update', atomicRow, expectedUpdatedAt);
    if (!atomicRes.rpcMissing) {
      if (!atomicRes.ok) {
        if (atomicRes.notFound) {
          markWorkersDeleted([worker.id]);
        }
        throw new Error(atomicRes.error || 'Không thể cập nhật hồ sơ công nhân.');
      }
      // Only perform a secondary update if 2025 address fields actually changed AND save_worker_atomic v2 didn't persist them natively
      let latestUpdatedAt: string | undefined;
      const atomicWorkerRow = atomicRes.worker;
      const addr2025Changed =
        (worker.hoKhauMoi ?? '') !== (prevWorker?.hoKhauMoi ?? '') ||
        (worker.queQuanMoi ?? '') !== (prevWorker?.queQuanMoi ?? '') ||
        (worker.diaChiStatus ?? '') !== (prevWorker?.diaChiStatus ?? '');
      const atomicPersistedAddr2025 = Boolean(
        atomicWorkerRow &&
        'ho_khau_moi' in atomicWorkerRow &&
        String(atomicWorkerRow.ho_khau_moi ?? '') === String(worker.hoKhauMoi ?? '') &&
        String(atomicWorkerRow.que_quan_moi ?? '') === String(worker.queQuanMoi ?? '') &&
        String(atomicWorkerRow.dia_chi_status ?? '') === String(worker.diaChiStatus ?? '')
      );
      if (supportsAddress2025SchemaRef.current && addr2025Changed && !atomicPersistedAddr2025) {
        const { data: addrUpdated, error: addrErr } = await supabase
          .from('workers')
          .update({
            ho_khau_moi: worker.hoKhauMoi ?? '',
            que_quan_moi: worker.queQuanMoi ?? '',
            dia_chi_status: worker.diaChiStatus ?? '',
          })
          .eq('id', worker.id)
          .select('updated_at')
          .maybeSingle();
        if (addrErr && isMissingColumnError(addrErr)) {
          supportsAddress2025SchemaRef.current = false;
          const { data: noteUpdated } = await supabase
            .from('workers')
            .update({
              ghi_chu: embedAddress2025InNote(worker.ghiChu, {
                hoKhauMoi: worker.hoKhauMoi,
                queQuanMoi: worker.queQuanMoi,
                diaChiStatus: worker.diaChiStatus,
              }),
            })
            .eq('id', worker.id)
            .select('updated_at')
            .maybeSingle();
          if (noteUpdated?.updated_at) latestUpdatedAt = String(noteUpdated.updated_at);
        } else if (addrUpdated?.updated_at) {
          latestUpdatedAt = String(addrUpdated.updated_at);
        }
      }
      const mappedAtomic = atomicWorkerRow ? dbRowToWorker(atomicWorkerRow) : null;
      const updatedWorker: Worker = mappedAtomic
        ? {
            ...mappedAtomic,
            giuong: isCheckingOut ? '' : mappedAtomic.giuong,
            hoKhauMoi: effectiveWorker.hoKhauMoi ?? mappedAtomic.hoKhauMoi ?? '',
            queQuanMoi: effectiveWorker.queQuanMoi ?? mappedAtomic.queQuanMoi ?? '',
            diaChiStatus: effectiveWorker.diaChiStatus ?? mappedAtomic.diaChiStatus,
            updatedAt: latestUpdatedAt || mappedAtomic.updatedAt,
          }
        : {
            ...prevWorker,
            ...effectiveWorker,
            khoaTraCuu: String(fullRow.khoa_tra_cuu || `${effectiveWorker.ktx}|${effectiveWorker.day}|${effectiveWorker.phongSo}`),
            updatedAt: latestUpdatedAt || new Date().toISOString(),
          };
      if (isCheckingOut) {
        // Defense-in-depth: ensure any occupied bed row in public.beds is freed even if older SQL RPC is deployed
        await releaseBedsForWorkers(supabase, [effectiveWorker.id]).catch(() => {});
        workerMetaByIdRef.current.delete(effectiveWorker.id);
        setWorkers(prev => {
          const next = prev.filter(w => w.id !== effectiveWorker.id);
          persistWorkersSnapshot(next);
          return next;
        });
      } else {
        workerMetaByIdRef.current.set(effectiveWorker.id, updatedWorker);
        setWorkers(prev => {
          const next = prev.map(w => (w.id === effectiveWorker.id ? updatedWorker : w));
          persistWorkersSnapshot(next);
          return next;
        });
      }
      invalidateWorkersDownstream();
      return;
    }

    // Legacy fallback if Phase 4 SQL has not been deployed yet
    const payload = supportsAddress2025SchemaRef.current
      ? fullRow
      : supportsExtendedSchemaRef.current
      ? stripAddress2025Columns(fullRow, true)
      : stripExtendedColumns(fullRow);

    let { data: updatedRows, error } = await supabase
      .from('workers')
      .update(payload)
      .eq('id', worker.id)
      .select('id');

    if (error && supportsAddress2025SchemaRef.current && isMissingColumnError(error)) {
      supportsAddress2025SchemaRef.current = false;
      const fallback2025 = await supabase
        .from('workers')
        .update(stripAddress2025Columns(fullRow, true))
        .eq('id', worker.id)
        .select('id');
      updatedRows = fallback2025.data;
      error = fallback2025.error;
    }

    if (error && isMissingColumnError(error)) {
      supportsExtendedSchemaRef.current = false;
      const fallback = await supabase
        .from('workers')
        .update(stripExtendedColumns(fullRow))
        .eq('id', worker.id)
        .select('id');
      updatedRows = fallback.data;
      error = fallback.error;
    }

    if (error) throw new Error(error.message);
    if (!updatedRows || updatedRows.length === 0) {
      markWorkersDeleted([worker.id]);
      throw new Error('Hồ sơ công nhân không còn tồn tại trên máy chủ (đã bị xóa ở phiên khác).');
    }
    await syncBedForWorkerSave(supabase, prevWorker, effectiveWorker);
    const updatedWorker: Worker = {
      ...prevWorker,
      ...effectiveWorker,
      khoaTraCuu: String(fullRow.khoa_tra_cuu || `${effectiveWorker.ktx}|${effectiveWorker.day}|${effectiveWorker.phongSo}`),
    };
    if (isCheckingOut) {
      await releaseBedsForWorkers(supabase, [effectiveWorker.id]).catch(() => {});
      workerMetaByIdRef.current.delete(effectiveWorker.id);
      setWorkers(prev => {
        const next = prev.filter(w => w.id !== effectiveWorker.id);
        persistWorkersSnapshot(next);
        return next;
      });
    } else {
      workerMetaByIdRef.current.set(effectiveWorker.id, updatedWorker);
      setWorkers(prev => {
        const next = prev.map(w => (w.id === effectiveWorker.id ? updatedWorker : w));
        persistWorkersSnapshot(next);
        return next;
      });
    }
    invalidateWorkersDownstream();
  }, [supabase, markWorkersDeleted, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const deleteWorker = useCallback(async (id: string) => {
    const actorLabel = currentUser?.name || currentUser?.email || 'Admin';
    const workerToDelete = workerMetaByIdRef.current.get(id) || workersRef.current.find(w => w.id === id);
    if (workerToDelete) {
      preserveDeletedWorkerEntries([workerToDelete]);
    }

    // Fast path: Phase 4 single-transaction atomic delete (deletion log + workers delete + bed release)
    const atomicRes = await deleteWorkersAtomic([id], actorLabel);
    if (!atomicRes.rpcMissing) {
      if (!atomicRes.ok) {
        throw new Error(atomicRes.error || 'Không thể xóa hồ sơ công nhân này trên CSDL.');
      }
      markWorkersDeleted([id]);
      return;
    }

    // Legacy fallback if Phase 4 SQL has not been deployed yet
    if (workerToDelete) {
      try {
        await supabase
          .from('worker_deletion_log')
          .insert({
            worker_id: id,
            ho_va_ten: workerToDelete.hoVaTen || null,
            ma_nv: workerToDelete.maNV || null,
            ktx: workerToDelete.ktx || null,
            day: workerToDelete.day || null,
            deleted_at: new Date().toISOString(),
          });
      } catch {}
    }
    const { data: deletedRows, error } = await supabase
      .from('workers')
      .delete()
      .eq('id', id)
      .select('id');
    if (error) throw new Error(error.message);
    if (!deletedRows || deletedRows.length === 0) {
      const { data: stillExists } = await supabase
        .from('workers')
        .select('id')
        .eq('id', id)
        .maybeSingle();
      if (stillExists?.id) {
        throw new Error('Không đủ quyền hoặc không thể xóa hồ sơ công nhân này trên CSDL.');
      }
    }
    await releaseBedsForWorkers(supabase, [id]);
    const targetPayload = workerToDelete
      ? [{
          id,
          hoVaTen: workerToDelete.hoVaTen,
          maNV: workerToDelete.maNV,
          cccd: workerToDelete.cccd,
          soDienThoai: workerToDelete.soDienThoai,
          ktx: workerToDelete.ktx,
          day: workerToDelete.day,
          phongSo: workerToDelete.phongSo,
          giuong: workerToDelete.giuong,
        }]
      : [{ id }];
    const integrity = await verifyWorkerDeletionIntegrity(supabase, {
      workerIds: [id],
      codes: workerToDelete ? [workerToDelete.maNV, workerToDelete.cccd].filter((v): v is string => Boolean(v)) : [],
      hoVaTen: workerToDelete?.hoVaTen,
      soDienThoai: workerToDelete?.soDienThoai,
      account: actorLabel,
      sourceContext: 'WorkerContext.deleteWorker',
      targets: targetPayload,
    });
    if (!integrity.isClean) {
      throw new Error(integrity.message);
    }
    markWorkersDeleted([id]);
  }, [supabase, markWorkersDeleted, currentUser]);

  const deleteWorkers = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    const now = new Date().toISOString();
    const actorLabel = currentUser?.name || currentUser?.email || 'Admin';
    const currentWorkers = workersRef.current;
    const workersToDelete = ids
      .map(id => workerMetaByIdRef.current.get(id) || currentWorkers.find(wk => wk.id === id))
      .filter((w): w is Worker => Boolean(w));
    if (workersToDelete.length > 0) {
      preserveDeletedWorkerEntries(workersToDelete);
    }

    // Fast path: Phase 4 atomic batch delete (single transaction per chunk, no duplicate logs)
    const ATOMIC_CHUNK = 250;
    let usedAtomicDelete = true;
    const atomicDeletedAll: string[] = [];
    for (let i = 0; i < ids.length; i += ATOMIC_CHUNK) {
      const chunk = ids.slice(i, i + ATOMIC_CHUNK);
      const atomicRes = await deleteWorkersAtomic(chunk, actorLabel);
      if (atomicRes.rpcMissing) {
        usedAtomicDelete = false;
        break;
      }
      if (!atomicRes.ok) {
        throw new Error(atomicRes.error || 'Không thể xóa hàng loạt hồ sơ công nhân.');
      }
      atomicDeletedAll.push(...(atomicRes.deletedIds || chunk));
    }
    if (usedAtomicDelete) {
      markWorkersDeleted(atomicDeletedAll.length > 0 ? atomicDeletedAll : ids);
      return;
    }

    const logRows = ids.map(id => {
      const w = workerMetaByIdRef.current.get(id) || currentWorkers.find(wk => wk.id === id);
      return {
        worker_id: id,
        ho_va_ten: w?.hoVaTen || null,
        ma_nv: w?.maNV || null,
        ktx: w?.ktx || null,
        day: w?.day || null,
        deleted_at: now,
      };
    });
    if (logRows.length > 0) {
      try {
        await supabase.from('worker_deletion_log').insert(logRows);
      } catch {}
    }
    const deletedSet = new Set<string>();
    const CHUNK = 200;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const { data: deletedRows, error } = await supabase
        .from('workers')
        .delete()
        .in('id', chunk)
        .select('id');
      if (error) throw new Error(error.message);
      (deletedRows || []).forEach((r: any) => {
        if (r?.id) deletedSet.add(String(r.id));
      });
    }
    const { data: survivors, error: verifyErr } = await supabase
      .from('workers')
      .select('id')
      .in('id', ids.slice(0, 200));
    if (verifyErr) throw new Error(verifyErr.message);
    if (survivors && survivors.length > 0) {
      throw new Error(`Không thể xóa ${survivors.length} hồ sơ khỏi CSDL (kiểm tra quyền dãy/KTX).`);
    }
    const verifiedDeletedIds = deletedSet.size > 0 ? Array.from(deletedSet) : ids;
    await releaseBedsForWorkers(supabase, verifiedDeletedIds);
    const targetPayloads = verifiedDeletedIds.map(id => {
      const w = workerMetaByIdRef.current.get(id) || currentWorkers.find(wk => wk.id === id);
      return {
        id,
        hoVaTen: w?.hoVaTen,
        maNV: w?.maNV,
        cccd: w?.cccd,
        soDienThoai: w?.soDienThoai,
        ktx: w?.ktx,
        day: w?.day,
        phongSo: w?.phongSo,
        giuong: w?.giuong,
      };
    });
    const integrity = await verifyWorkerDeletionIntegrity(supabase, {
      workerIds: verifiedDeletedIds,
      account: actorLabel,
      sourceContext: 'WorkerContext.deleteWorkers',
      targets: targetPayloads,
    });
    if (!integrity.isClean) {
      throw new Error(integrity.message);
    }
    markWorkersDeleted(verifiedDeletedIds);
  }, [supabase, markWorkersDeleted, currentUser]);

  const deleteAllWorkers = useCallback(async () => {
    const now = new Date().toISOString();
    const actorLabel = currentUser?.name || currentUser?.email || 'Admin';
    const currentWorkers = workersRef.current;
    if (currentWorkers && currentWorkers.length > 0) {
      preserveDeletedWorkerEntries(currentWorkers);
    }
    const ids = (currentWorkers || []).map(w => w?.id).filter(Boolean) as string[];
    if (ids.length === 0) {
      await releaseAllOccupiedBeds(supabase);
      workersRef.current = [];
      setWorkers([]);
      invalidateDomainCaches('workers');
      return;
    }

    // Fast path: Phase 4 atomic chunk delete
    const ATOMIC_BATCH = 250;
    let usedAtomicAll = true;
    for (let i = 0; i < ids.length; i += ATOMIC_BATCH) {
      const chunk = ids.slice(i, i + ATOMIC_BATCH);
      const atomicRes = await deleteWorkersAtomic(chunk, actorLabel);
      if (atomicRes.rpcMissing) {
        usedAtomicAll = false;
        break;
      }
      if (!atomicRes.ok) {
        throw new Error(atomicRes.error || 'Không thể xóa toàn bộ hồ sơ công nhân.');
      }
    }
    if (usedAtomicAll) {
      await releaseAllOccupiedBeds(supabase);
      markWorkersDeleted(ids);
      return;
    }

    // Log deletions in batches before removing rows.
    const LOG_BATCH = 200;
    for (let i = 0; i < ids.length; i += LOG_BATCH) {
      const batch = ids.slice(i, i + LOG_BATCH).map(id => {
        const w = workerMetaByIdRef.current.get(id) || currentWorkers.find(wk => wk.id === id);
        return {
          worker_id: id,
          ho_va_ten: w?.hoVaTen || null,
          ma_nv: w?.maNV || null,
          ktx: w?.ktx || null,
          day: w?.day || null,
          deleted_at: now,
        };
      });
      try {
        await supabase.from('worker_deletion_log').insert(batch);
      } catch (logErr) {
        console.warn('[WorkerContext] Deletion log insert failed:', logErr);
      }
    }

    // Delete by explicit id chunks — never rely on `.neq('id', ...)` sentinel
    // (avoids uuid/text cast errors and oversized URL filters).
    const BATCH = 200;
    for (let i = 0; i < ids.length; i += BATCH) {
      const chunk = ids.slice(i, i + BATCH);
      const { error } = await supabase
        .from('workers')
        .delete()
        .in('id', chunk);
      if (error) throw new Error(error.message);
    }

    await releaseAllOccupiedBeds(supabase);
    const targetPayloads = ids.map(id => {
      const w = workerMetaByIdRef.current.get(id) || currentWorkers.find(wk => wk.id === id);
      return {
        id,
        hoVaTen: w?.hoVaTen,
        maNV: w?.maNV,
        cccd: w?.cccd,
        soDienThoai: w?.soDienThoai,
        ktx: w?.ktx,
        day: w?.day,
        phongSo: w?.phongSo,
        giuong: w?.giuong,
      };
    });
    const integrity = await verifyWorkerDeletionIntegrity(supabase, {
      workerIds: ids,
      account: actorLabel,
      sourceContext: 'WorkerContext.deleteAllWorkers',
      targets: targetPayloads,
    });
    if (!integrity.isClean) {
      throw new Error(integrity.message);
    }
    markWorkersDeleted(ids);
  }, [supabase, markWorkersDeleted, currentUser]);

  const importWorkers = useCallback(async (rows: Worker[]) => {
    if (rows.length === 0) return;
    const currentWorkers = workersRef.current;
    // Block stale sessions/imports from resurrecting worker_ids with a WORKER_HARD_DELETE tombstone
    const tombstones = await fetchAuthoritativeDeletedTombstones(supabase, 72);
    const safeRows = rows.filter(r => !r.id || !isWorkerTombstoned(r.id, r.createdAt, tombstones));
    if (safeRows.length === 0) {
      await fetchWorkers(true);
      return;
    }

    // Pre-validate duplicate active CCCD (against current active residents & within uploaded batch)
    // so the manager gets exact offending names/CCCDs instead of a generic 500-row batch failure.
    const normalizeCccdDigits = (val?: string) => String(val || '').replace(/\D/g, '');
    const existingByCccd = new Map<string, Worker>();
    currentWorkers.forEach(w => {
      const digits = normalizeCccdDigits(w.cccd);
      if (digits.length >= 9) existingByCccd.set(digits, w);
    });
    const batchSeenCccd = new Map<string, string>();
    const duplicateErrors: string[] = [];
    for (const r of safeRows) {
      const digits = normalizeCccdDigits(r.cccd);
      if (digits.length < 9) continue;
      const existing = existingByCccd.get(digits);
      if (existing && existing.id !== r.id) {
        duplicateErrors.push(`${r.hoVaTen || '(Không tên)'} (CCCD ${digits} trùng với ${existing.hoVaTen})`);
        continue;
      }
      const prevInBatch = batchSeenCccd.get(digits);
      if (prevInBatch) {
        duplicateErrors.push(`${r.hoVaTen || '(Không tên)'} (CCCD ${digits} bị lặp trong file với ${prevInBatch})`);
        continue;
      }
      batchSeenCccd.set(digits, r.hoVaTen || '(Không tên)');
    }
    if (duplicateErrors.length > 0) {
      const sample = duplicateErrors.slice(0, 5).join('; ');
      const extra = duplicateErrors.length > 5 ? ` và ${duplicateErrors.length - 5} dòng khác` : '';
      throw new Error(`Phát hiện ${duplicateErrors.length} hồ sơ trùng số CCCD đang lưu trú: ${sample}${extra}. Vui lòng xử lý trước khi nhập.`);
    }

    let nextStt = currentWorkers.length > 0 ? Math.max(...currentWorkers.map(w => w.stt || 0)) : 0;
    const rowsWithStt = safeRows.map(r => {
      if (r.stt && r.stt > 0) return r;
      nextStt += 1;
      return { ...r, stt: nextStt };
    });

    // Track which IDs are brand-new so we also record them in worker_entry_log
    const existingIds = new Set(currentWorkers.map(w => w.id));
    const dbRows = rowsWithStt.map(w => {
      const row = workerToDbRow(w);
      if (!row.id) row.id = generateWorkerId();
      return row;
    });

    // Batch size of 500 rows using upsert on the primary key
    const BATCH = 500;
    for (let i = 0; i < dbRows.length; i += BATCH) {
      const rawBatch = dbRows.slice(i, i + BATCH);
      const batch = supportsAddress2025SchemaRef.current
        ? rawBatch
        : supportsExtendedSchemaRef.current
        ? rawBatch.map(r => stripAddress2025Columns(r, true))
        : rawBatch.map(stripExtendedColumns);
      let { error } = await supabase
        .from('workers')
        .upsert(batch, { onConflict: 'id' });
      if (error && supportsAddress2025SchemaRef.current && isMissingColumnError(error)) {
        supportsAddress2025SchemaRef.current = false;
        const fallback2025 = await supabase
          .from('workers')
          .upsert(rawBatch.map(r => stripAddress2025Columns(r, true)), { onConflict: 'id' });
        error = fallback2025.error;
      }
      if (error && isMissingColumnError(error)) {
        supportsExtendedSchemaRef.current = false;
        const fallback = await supabase
          .from('workers')
          .upsert(rawBatch.map(stripExtendedColumns), { onConflict: 'id' });
        error = fallback.error;
      }
      if (error) throw new Error(error.message);
    }

    // Best-effort persist entry logs for brand-new imported workers (same-day fluctuation accuracy)
    const nowIso = new Date().toISOString();
    const newEntryLogs = dbRows
      .filter(r => r.id && !existingIds.has(String(r.id)))
      .map(r => ({
        worker_id: String(r.id),
        ho_va_ten: String(r.ho_va_ten || ''),
        ma_nv: r.ma_nv ? String(r.ma_nv) : null,
        ktx: String(r.ktx || ''),
        day: String(r.day || ''),
        entered_at: nowIso,
      }));
    if (newEntryLogs.length > 0) {
      for (let i = 0; i < newEntryLogs.length; i += 250) {
        try {
          await supabase
            .from('worker_entry_log')
            .upsert(newEntryLogs.slice(i, i + 250), { onConflict: 'worker_id', ignoreDuplicates: true });
        } catch {
          // non-blocking if table not created yet
        }
      }
    }

    if (safeRows.some(r => (r.giuong || '').trim() !== '' || existingIds.has(r.id))) {
      try {
        await reconcileBedsWithWorkers(supabase, { isAdmin, canWriteBlock });
      } catch (syncErr) {
        console.warn('[WorkerContext] Post-import bed reconcile warning:', syncErr);
      }
    }
    invalidateDomainCaches('workers');
    await fetchWorkers(true);
  }, [fetchWorkers, supabase, isAdmin, canWriteBlock]);

  const updateTamTruStatus = useCallback(async (id: string, status: 'registered' | 'unregistered') => {
    const { error } = await supabase
      .from('workers')
      .update({ tam_tru_status: status })
      .eq('id', id);
    if (error) throw new Error(error.message);
    const nowIso = new Date().toISOString();
    setWorkers(prev => {
      const next = prev.map(w => {
        if (w.id !== id) return w;
        const updated = { ...w, tamTruStatus: status, updatedAt: nowIso };
        workerMetaByIdRef.current.set(id, updated);
        return updated;
      });
      persistWorkersSnapshot(next);
      return next;
    });
    invalidateWorkersDownstream();
  }, [supabase, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const updateTamTruDetails = useCallback(async (
    id: string,
    details: {
      tamTruStatus: 'registered' | 'unregistered';
      tamTruLoai?: 'tam_tru' | 'luu_tru';
      tamTruNgayDK?: string;
      tamTruHetHan?: string;
      tamTruMaHoSo?: string;
    }
  ) => {
    const extendedPatch: Record<string, unknown> = {
      tam_tru_status: details.tamTruStatus,
    };
    if (details.tamTruLoai !== undefined) extendedPatch.tam_tru_loai = details.tamTruLoai;
    if (details.tamTruNgayDK !== undefined) extendedPatch.tam_tru_ngay_dk = details.tamTruNgayDK;
    if (details.tamTruHetHan !== undefined) extendedPatch.tam_tru_het_han = details.tamTruHetHan;
    if (details.tamTruMaHoSo !== undefined) extendedPatch.tam_tru_ma_ho_so = details.tamTruMaHoSo;

    const payload = supportsExtendedSchemaRef.current
      ? extendedPatch
      : { tam_tru_status: details.tamTruStatus };

    let { error } = await supabase
      .from('workers')
      .update(payload)
      .eq('id', id);

    if (error && isMissingColumnError(error)) {
      supportsExtendedSchemaRef.current = false;
      const fallback = await supabase
        .from('workers')
        .update({ tam_tru_status: details.tamTruStatus })
        .eq('id', id);
      error = fallback.error;
    }

    if (error) throw new Error(error.message);
    const nowIso = new Date().toISOString();
    setWorkers(prev => {
      const next = prev.map(w => {
        if (w.id !== id) return w;
        const updated: Worker = {
          ...w,
          tamTruStatus: details.tamTruStatus,
          ...(details.tamTruLoai !== undefined ? { tamTruLoai: details.tamTruLoai } : {}),
          ...(details.tamTruNgayDK !== undefined ? { tamTruNgayDK: details.tamTruNgayDK } : {}),
          ...(details.tamTruHetHan !== undefined ? { tamTruHetHan: details.tamTruHetHan } : {}),
          ...(details.tamTruMaHoSo !== undefined ? { tamTruMaHoSo: details.tamTruMaHoSo } : {}),
          updatedAt: nowIso,
        };
        workerMetaByIdRef.current.set(id, updated);
        return updated;
      });
      persistWorkersSnapshot(next);
      return next;
    });
    invalidateWorkersDownstream();
  }, [supabase, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const bulkUpdateKtx = useCallback(async (ids: string[], ktxValue: string) => {
    if (ids.length === 0) return;
    const BATCH = 200;
    for (let i = 0; i < ids.length; i += BATCH) {
      const batchIds = ids.slice(i, i + BATCH);
      const { error } = await supabase
        .from('workers')
        .update({ ktx: ktxValue, giuong: '' })
        .in('id', batchIds);
      if (error) throw new Error(error.message);
    }
    await releaseBedsForWorkers(supabase, ids);
    const idSet = new Set(ids);
    const nowIso = new Date().toISOString();
    setWorkers(prev => {
      const next = prev.map(w => {
        if (!idSet.has(w.id)) return w;
        const updated: Worker = {
          ...w,
          ktx: ktxValue,
          giuong: '',
          khoaTraCuu: `${ktxValue}|${w.day}|${w.phongSo}`,
          updatedAt: nowIso,
        };
        workerMetaByIdRef.current.set(w.id, updated);
        return updated;
      });
      persistWorkersSnapshot(next);
      return next;
    });
    invalidateWorkersDownstream();
  }, [supabase, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const bulkUpdateWorkers = useCallback(async (
    ids: string[],
    patch: {
      tamTruStatus?: 'registered' | 'unregistered';
      tamTruLoai?: 'tam_tru' | 'luu_tru';
      tamTruNgayDK?: string;
      tamTruHetHan?: string;
      tamTruMaHoSo?: string;
      ktx?: string;
      day?: string;
      phongSo?: string;
      tieuDoan?: string;
      clearBedOnMove?: boolean;
    }
  ) => {
    if (ids.length === 0) return;
    const basePatch: Record<string, unknown> = {};
    if (patch.tamTruStatus !== undefined) basePatch.tam_tru_status = patch.tamTruStatus;
    if (patch.ktx !== undefined) basePatch.ktx = patch.ktx;
    if (patch.day !== undefined) basePatch.day = patch.day;
    if (patch.phongSo !== undefined) basePatch.phong_so = patch.phongSo;
    if (patch.tieuDoan !== undefined) basePatch.tieu_doan = patch.tieuDoan;

    const isMovingRoom = patch.ktx !== undefined || patch.day !== undefined || patch.phongSo !== undefined;
    if (isMovingRoom && patch.clearBedOnMove !== false) {
      basePatch.giuong = '';
    }

    const extendedPatch: Record<string, unknown> = { ...basePatch };
    if (patch.tamTruLoai !== undefined) extendedPatch.tam_tru_loai = patch.tamTruLoai;
    if (patch.tamTruNgayDK !== undefined) extendedPatch.tam_tru_ngay_dk = patch.tamTruNgayDK;
    if (patch.tamTruHetHan !== undefined) extendedPatch.tam_tru_het_han = patch.tamTruHetHan;
    if (patch.tamTruMaHoSo !== undefined) extendedPatch.tam_tru_ma_ho_so = patch.tamTruMaHoSo;

    if (Object.keys(extendedPatch).length === 0) return;

    const BATCH = 200;
    for (let i = 0; i < ids.length; i += BATCH) {
      const batchIds = ids.slice(i, i + BATCH);
      const payload = supportsExtendedSchemaRef.current ? extendedPatch : basePatch;
      if (Object.keys(payload).length === 0) continue;

      let { error } = await supabase
        .from('workers')
        .update(payload)
        .in('id', batchIds);

      if (error && isMissingColumnError(error)) {
        supportsExtendedSchemaRef.current = false;
        if (Object.keys(basePatch).length > 0) {
          const fallback = await supabase
            .from('workers')
            .update(basePatch)
            .in('id', batchIds);
          error = fallback.error;
        } else {
          error = null;
        }
      }

      if (error) throw new Error(error.message);
    }

    if (isMovingRoom) {
      await releaseBedsForWorkers(supabase, ids);
    }

    const idSet = new Set(ids);
    const nowIso = new Date().toISOString();
    setWorkers(prev => {
      const next = prev.map(w => {
        if (!idSet.has(w.id)) return w;
        const nextKtx = patch.ktx !== undefined ? patch.ktx : w.ktx;
        const nextDay = patch.day !== undefined ? patch.day : w.day;
        const nextRoom = patch.phongSo !== undefined ? patch.phongSo : w.phongSo;
        const updated: Worker = {
          ...w,
          ...(patch.tamTruStatus !== undefined ? { tamTruStatus: patch.tamTruStatus } : {}),
          ...(patch.tamTruLoai !== undefined ? { tamTruLoai: patch.tamTruLoai } : {}),
          ...(patch.tamTruNgayDK !== undefined ? { tamTruNgayDK: patch.tamTruNgayDK } : {}),
          ...(patch.tamTruHetHan !== undefined ? { tamTruHetHan: patch.tamTruHetHan } : {}),
          ...(patch.tamTruMaHoSo !== undefined ? { tamTruMaHoSo: patch.tamTruMaHoSo } : {}),
          ...(patch.ktx !== undefined ? { ktx: patch.ktx } : {}),
          ...(patch.day !== undefined ? { day: patch.day } : {}),
          ...(patch.phongSo !== undefined ? { phongSo: patch.phongSo } : {}),
          ...(patch.tieuDoan !== undefined ? { tieuDoan: patch.tieuDoan } : {}),
          ...(isMovingRoom && patch.clearBedOnMove !== false ? { giuong: '' } : {}),
          khoaTraCuu: `${nextKtx}|${nextDay}|${nextRoom}`,
          updatedAt: nowIso,
        };
        workerMetaByIdRef.current.set(w.id, updated);
        return updated;
      });
      persistWorkersSnapshot(next);
      return next;
    });
    invalidateWorkersDownstream();
  }, [supabase, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const bulkUpdateAddresses = useCallback(async (
    updates: Array<{
      id: string;
      hoKhauMoi: string;
      queQuanMoi?: string;
      diaChiStatus?: AddressStandardizationStatus;
    }>
  ) => {
    if (updates.length === 0) return;
    const updateMap = new Map(updates.map(u => [u.id, u]));

    // Fast path: single atomic RPC call (reduces N parallel HTTP updates to 1 request, cutting Supabase Log Ingestion)
    if (supportsAddress2025SchemaRef.current) {
      let usedBulkRpc = true;
      const RPC_CHUNK = 500;
      for (let i = 0; i < updates.length; i += RPC_CHUNK) {
        const chunk = updates.slice(i, i + RPC_CHUNK).map(u => ({
          id: u.id,
          ho_khau_moi: u.hoKhauMoi,
          ...(u.queQuanMoi !== undefined ? { que_quan_moi: u.queQuanMoi } : {}),
          dia_chi_status: u.diaChiStatus || 'da_chuan_hoa_day_du',
        }));
        const { data: rpcData, error: rpcErr } = await supabase.rpc('bulk_update_addresses_atomic', {
          p_updates: chunk,
        });
        const missingRpc =
          rpcErr &&
          (rpcErr.code === 'PGRST202' ||
            rpcErr.code === '42883' ||
            String(rpcErr.message || '').toLowerCase().includes('could not find the function'));
        if (missingRpc) {
          usedBulkRpc = false;
          break;
        }
        if (rpcErr) throw new Error(rpcErr.message);
        const res = rpcData as { ok?: boolean; error?: string } | null;
        if (res && res.ok === false) throw new Error(res.error || 'Không thể cập nhật địa chỉ hàng loạt.');
      }
      if (usedBulkRpc) {
        const nowIso = new Date().toISOString();
        setWorkers(prev => {
          const next = prev.map(w => {
            const patch = updateMap.get(w.id);
            if (!patch) return w;
            const updated: Worker = {
              ...w,
              hoKhauMoi: patch.hoKhauMoi,
              ...(patch.queQuanMoi !== undefined ? { queQuanMoi: patch.queQuanMoi } : {}),
              diaChiStatus: patch.diaChiStatus || 'da_chuan_hoa_day_du',
              updatedAt: nowIso,
            };
            workerMetaByIdRef.current.set(w.id, updated);
            return updated;
          });
          persistWorkersSnapshot(next);
          return next;
        });
        invalidateWorkersDownstream();
        return;
      }
    }

    // Process in small concurrent waves if RPC migration hasn't been deployed yet
    const WAVE = 12;
    for (let i = 0; i < updates.length; i += WAVE) {
      const slice = updates.slice(i, i + WAVE);
      await Promise.all(
        slice.map(async item => {
          const existing = workerMetaByIdRef.current.get(item.id) || workersRef.current.find(w => w.id === item.id);
          if (supportsAddress2025SchemaRef.current) {
            const { error } = await supabase
              .from('workers')
              .update({
                ho_khau_moi: item.hoKhauMoi,
                ...(item.queQuanMoi !== undefined ? { que_quan_moi: item.queQuanMoi } : {}),
                dia_chi_status: item.diaChiStatus || 'da_chuan_hoa_day_du',
              })
              .eq('id', item.id);
            if (!error) return;
            if (!isMissingColumnError(error)) throw new Error(error.message);
            supportsAddress2025SchemaRef.current = false;
          }

          const nextNote = embedAddress2025InNote(existing?.ghiChu, {
            hoKhauMoi: item.hoKhauMoi,
            queQuanMoi: item.queQuanMoi ?? existing?.queQuanMoi,
            diaChiStatus: item.diaChiStatus || 'da_chuan_hoa_day_du',
          });
          const { error: noteErr } = await supabase
            .from('workers')
            .update({ ghi_chu: nextNote })
            .eq('id', item.id);
          if (noteErr) throw new Error(noteErr.message);
        })
      );
    }

    const nowIso = new Date().toISOString();
    setWorkers(prev => {
      const next = prev.map(w => {
        const patch = updateMap.get(w.id);
        if (!patch) return w;
        const updated: Worker = {
          ...w,
          hoKhauMoi: patch.hoKhauMoi,
          ...(patch.queQuanMoi !== undefined ? { queQuanMoi: patch.queQuanMoi } : {}),
          diaChiStatus: patch.diaChiStatus || 'da_chuan_hoa_day_du',
          updatedAt: nowIso,
        };
        workerMetaByIdRef.current.set(w.id, updated);
        return updated;
      });
      persistWorkersSnapshot(next);
      return next;
    });
    invalidateWorkersDownstream();
  }, [supabase, persistWorkersSnapshot, invalidateWorkersDownstream]);

  const workerIndex = useMemo<WorkerIndex>(() => buildWorkerIndex(workers), [workers]);

  const contextValue = useMemo<WorkerContextValue>(() => ({
    workers,
    workerIndex,
    workerCount: workers.length,
    totalWorkerCount: workers.length,
    loading,
    refreshing,
    addWorker,
    updateWorker,
    deleteWorker,
    deleteWorkers,
    deleteAllWorkers,
    importWorkers,
    updateTamTruStatus,
    updateTamTruDetails,
    bulkUpdateKtx,
    bulkUpdateWorkers,
    bulkUpdateAddresses,
    refreshWorkers,
    markWorkersDeleted,
    setWorkers,
  }), [
    workers,
    workerIndex,
    loading,
    refreshing,
    addWorker,
    updateWorker,
    deleteWorker,
    deleteWorkers,
    deleteAllWorkers,
    importWorkers,
    updateTamTruStatus,
    updateTamTruDetails,
    bulkUpdateKtx,
    bulkUpdateWorkers,
    bulkUpdateAddresses,
    refreshWorkers,
    markWorkersDeleted,
  ]);

  return (
    <WorkerContext.Provider value={contextValue}>
      {children}
    </WorkerContext.Provider>
  );
}

export function useWorkers() {
  const ctx = useContext(WorkerContext);
  if (!ctx) throw new Error('useWorkers must be used within WorkerProvider');
  return ctx;
}
