'use client';
import {reviewImport} from '@/lib/stayChecks'
import {useHubFilter} from '@/lib/useHubView';
import {isActiveResident} from '@/data/workers';
import {applyPlacementBatch} from '@/lib/smartRoomAssign';
import React, { useState, useMemo, useCallback, useRef, useEffect, useDeferredValue } from 'react';
import dynamic from 'next/dynamic';
const StayReview=dynamic(()=>import('@/components/StayReview'),{ssr:false});
import { toast } from 'sonner';
import { ImportUnconfirmed } from '@/lib/excelTransaction';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import { Worker, getProfileStatus, calcSoNgay, DEFAULT_ROOM_CAPACITY, removeAccents } from '@/data/workers';
import WorkerTable from './WorkerTable';
import WorkerFilters from './WorkerFilters';
import BulkActionBar from './BulkActionBar';
import TamTruBatchPanel, { type TamTruCardFilterType } from './TamTruBatchPanel';
import Link from 'next/link';
import { Plus, Download, Upload, X, FileText, AlertCircle, AlertTriangle, FileCheck, ChevronDown, ChevronLeft, ChevronRight, Trash2, Building2, CheckSquare, Filter, Users, ArrowRightLeft, ShieldAlert, UserMinus, MoreHorizontal, Sparkles, Clock, BedDouble, CheckCircle2, CalendarCheck, Columns3, Bookmark, BookmarkPlus, RotateCcw, Rows3, MapPin } from 'lucide-react';
import { exportToExcel, exportFormattedSheetToExcel } from '@/lib/lazyExcel';
import {
  buildFullTamTruExportRows,
  buildFullWorkerExportRows,
  buildTamTruDocumentTitle,
  buildTamTruExcelDocOptions,
  DEFAULT_TAM_TRU_SIGNATURES,
  inferDefaultTamTruDocMeta,
} from '@/lib/tamTruExport';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { AdaptiveActionMenu } from '@/components/ui/AdaptiveActionMenu';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useSearchParams } from 'next/navigation';
import { useKtxStructure, normalizeDayLabel, normalizeKtxLabel } from '@/lib/ktxStructure';
import { resolveCanonicalKtxName } from '@/lib/ktxZones';
import { formatAssignedBlocksSummary } from '@/lib/blockScope';
import { FacilityItem, fetchFacilitiesList, fetchRoomCapacities, resolveRoomCapacity, normalizeRoomLabel, RoomCapacityMap } from '@/lib/facilityCapacity';
import { findActiveReservationForBed, fulfillReservationForBed } from '@/lib/bedReservations';
import { loadSavedRoomGenderMap, fetchRoomLabelsAuthoritative, normalizeGender } from '@/lib/roomGender';
import { BatchAssignmentPlanItem } from '@/lib/smartRoomAssign';
import { residenceDaysVN, getVNDateString } from '@/lib/vnDate';
import {
  fetchBlacklist,
  fetchDisciplineSummaryIndex,
  matchBlacklistInMemory,
  type BlacklistRecord,
  type DisciplineLookupIndex,
} from '@/lib/disciplineService';
import { CACHE_KEYS, getCachedData, setCachedData } from '@/lib/clientCache';
import {
  DEFAULT_WORKER_TABLE_PREFS,
  TOGGLEABLE_WORKER_COLUMNS,
  type SavedWorkerView,
  type WorkerTableColumnKey,
  type WorkerTableDensity,
  type WorkerTablePrefs,
  loadSavedWorkerViews,
  loadWorkerTablePrefs,
  saveSavedWorkerViews,
  saveWorkerTablePrefs,
} from '@/lib/workerTablePrefs';
import { analyzeWorkerHygiene } from './DataHygieneModal';
import { getTamTruLoaiLabel, getDateExpiryStatus, normalizeToDDMMYYYY } from '@/lib/cccdHelpers';
import type { TamTruBatchUpdatePayload } from './TamTruBatchUpdateModal';
import type { DepartureConfirmPayload } from './DeleteConfirmModal';
import { bulkUpdateTamTruAtomic } from '@/lib/databaseUpgrade';
import { DEPARTURE_REASON_META, recordDepartedWorkers, syncV3 } from '@/lib/departedWorkers';
import { analyzeVietnameseAddress } from '@/lib/vnAddress2025';

const WorkerFormModal = dynamic(() => import('./WorkerFormModal'), { ssr: false });
const WorkerDetailModal = dynamic(() => import('./WorkerDetailModal'), { ssr: false });
const DeleteConfirmModal = dynamic(() => import('./DeleteConfirmModal'), { ssr: false });
const BatchSmartAssignModal = dynamic(() => import('./BatchSmartAssignModal'), { ssr: false });
const BatchCheckoutReconcileModal = dynamic(() => import('./BatchCheckoutReconcileModal'), { ssr: false });
const DataHygieneModal = dynamic(() => import('./DataHygieneModal'), { ssr: false });
const TamTruBatchUpdateModal = dynamic(() => import('./TamTruBatchUpdateModal'), { ssr: false });
const QuickReentryModal = dynamic(() => import('./QuickReentryModal'), { ssr: false });
const AddressStandardizationModal = dynamic(() => import('@/components/AddressStandardizationModal'), { ssr: false });
const TeamsManagementClient = dynamic(() => import('@/app/teams/components/TeamsManagementClient'), { ssr: false });

export interface FilterState {
  search: string;
  ktx: string;
  building: string;
  room: string;
  platoon: string;
  profileStatus: string;
  toTruong: string;
  province: string;
  tamTruStatus: string;
}

const DEFAULT_FILTERS: FilterState = {
  search: '', ktx: '', building: '', room: '', platoon: '',
  profileStatus: '', toTruong: '', province: '', tamTruStatus: '',
};

/** Get current Vietnam time (UTC+7) as ISO string */
function nowVN(): string {
  const now = new Date();
  const vnOffset = 7 * 60;
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + vnOffset * 60000).toISOString();
}

/** Format a date string to DD/MM/YYYY in UTC+7 */
function formatDateVN(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const vnOffset = 7 * 60;
  const utc = d.getTime() + d.getTimezoneOffset() * 60000;
  const vnDate = new Date(utc + vnOffset * 60000);
  return `${vnDate.getDate().toString().padStart(2,'0')}/${(vnDate.getMonth()+1).toString().padStart(2,'0')}/${vnDate.getFullYear()}`;
}

/**
 * Format ngaySinh to DD/MM/YYYY.
 * Handles: ISO timestamp (YYYY-MM-DDTHH:mm:ss.sssZ), ISO date (YYYY-MM-DD),
 *          DD/MM/YYYY, D/M/YYYY, M/D/YYYY, year-only, empty/null.
 * Returns "-" if value is empty or unparseable.
 */
function formatNgaySinh(raw: string | number | undefined | null): string {
  if (raw === null || raw === undefined) return '-';
  const s = String(raw).trim();
  if (s === '' || s === 'null' || s === 'undefined') return '-';

  // ISO timestamp: YYYY-MM-DDTHH:mm:ss... (e.g. 2000-01-15T00:00:00.000Z)
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const day = String(d.getUTCDate()).padStart(2, '0');
      const month = String(d.getUTCMonth() + 1).padStart(2, '0');
      const year = d.getUTCFullYear();
      return `${day}/${month}/${year}`;
    }
  }

  // ISO date: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
  }

  // Already DD/MM/YYYY (two-digit day and month)
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;

  // Slash-separated: M/D/YYYY or D/M/YYYY or MM/DD/YYYY
  const slashParts = s.split('/');
  if (slashParts.length === 3) {
    const [a, b, c] = slashParts;
    const numA = parseInt(a, 10);
    const numB = parseInt(b, 10);
    const numC = parseInt(c, 10);
    if (!isNaN(numA) && !isNaN(numB) && !isNaN(numC) && numC > 1000) {
      // If first part > 12, it must be day (DD/MM/YYYY)
      if (numA > 12) {
        return `${String(numA).padStart(2, '0')}/${String(numB).padStart(2, '0')}/${numC}`;
      }
      // If second part > 12, it must be day in position 2 → M/D/YYYY
      if (numB > 12) {
        return `${String(numB).padStart(2, '0')}/${String(numA).padStart(2, '0')}/${numC}`;
      }
      // Both ≤ 12: ambiguous — treat as DD/MM/YYYY (Vietnamese convention)
      return `${String(numA).padStart(2, '0')}/${String(numB).padStart(2, '0')}/${numC}`;
    }
  }

  // Numeric timestamp (milliseconds)
  if (/^\d{10,13}$/.test(s)) {
    const ts = parseInt(s, 10);
    const d = new Date(s.length === 10 ? ts * 1000 : ts);
    if (!isNaN(d.getTime())) {
      const day = String(d.getUTCDate()).padStart(2, '0');
      const month = String(d.getUTCMonth() + 1).padStart(2, '0');
      const year = d.getUTCFullYear();
      return `${day}/${month}/${year}`;
    }
  }

  // Year only (e.g. "1985")
  if (/^\d{4}$/.test(s)) return s;

  // Fallback: return as-is if non-empty
  return s;
}

/** Normalize a header string: remove newlines, trim whitespace, uppercase for comparison */
function normalizeHeader(h: string): string {
  return String(h ?? '').replace(/\n/g, ' ').replace(/\r/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Safely convert a cell value to string, preserving leading zeros for CCCD/SĐT */
function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

/** Normalize building/day name: "3" → "Dãy 3", "Dãy 3" stays as-is */
function normalizeDayNha(raw: string): string {
  if (!raw) return raw;
  const trimmed = raw.trim();
  if (/^(dãy|day)\s+/i.test(trimmed)) return trimmed;
  if (/^\d+$/.test(trimmed)) return `Dãy ${trimmed}`;
  return trimmed;
}

/** Normalize room number: strip "Phòng", "P.", leading zeros: "Phòng 1" -> "1", "P.02" -> "2", "1" -> "1" */
function normalizePhong(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const clean = trimmed.replace(/^(?:phòng|p[.\s]*)\s*/i, '').trim();
  const num = parseInt(clean, 10);
  if (!isNaN(num) && /^\d+$/.test(clean)) return String(num);
  return clean || trimmed;
}

/** Normalize KTX value from Excel to standard format (e.g. "KTX 1", "KTX 2", "KTX 10") */
function normalizeKtxValue(raw: string): string {
  if (!raw) return '';
  const s = raw.trim();
  const match = s.match(/^ktx\s*(\d+)$/i);
  if (match) return `KTX ${match[1]}`;
  return s;
}

/** Parsed row from real Excel file */
interface ParsedWorkerRow {
  hoTen: string;
  maCongNhan: string;
  soCCCD: string;
  cmndCu: string;
  cccdNgayCap: string;
  cccdNgayHetHan: string;
  cccdNoiCap: string;
  danToc: string;
  quocTich: string;
  queQuanCccd: string;
  ngheNghiep: string;
  soDienThoai: string;
  dayNha: string;
  soPhong: string;
  ngaySinh: string;
  queQuan: string;
  hoKhauMoi: string;
  toTruong: string;
  sdtToTruong: string;
  ngayVao: string;
  ngayDuKienRa: string;
  tamTruNgayDK: string;
  tamTruHetHan: string;
  tamTruMaHoSo: string;
  ghiChu: string;
  ktxFromExcel: string;
  gioiTinh: string;
  donVi: string;
  tieuDoan: string;
  giuong: string;
}

const PREVIEW_HEADERS = ['Trạng thái & Cảnh báo', 'KTX', 'Họ và Tên', 'Giới tính', 'Mã NV', 'CCCD', 'SĐT', 'Dãy', 'Phòng', 'Ngày Sinh', 'Quê Quán', 'Tổ Trưởng', 'Ngày Vào KTX', 'Ghi Chú'];
const PREVIEW_PAGE_SIZE = 20;

type DuplicateResolutionMode = 'skip' | 'update' | 'add_all';
type ImportPreviewFilter = 'all' | 'new' | 'duplicate' | 'warning';

function normDupMaNV(val?: string | null): string {
  const s = (val || '').trim().toLowerCase();
  if (!s || s === '-' || s === 'chờ mã' || s === 'cho ma') return '';
  return s;
}

function normDupCCCD(val?: string | null): string {
  const s = (val || '').trim().replace(/\s+/g, '');
  if (!s || s === '-') return '';
  return s;
}

interface RowAnalysis {
  status: 'new' | 'dup_system' | 'dup_in_file';
  reason: string;
  matchedWorker?: Worker;
}

interface OverloadPreviewItem {
  ktx: string;
  day: string;
  room: string;
  existingCount: number;
  incomingCount: number;
  projectedCount: number;
  capacity: number;
}

function ExcelImportModal({
  onClose,
  onImport,
  existingWorkers,
}: {
  onClose: () => void;
  onImport: (rows: Worker[]) => Promise<void>;
  existingWorkers: Worker[];
}) {
  const { ktxNames } = useLiveStructure();
  const [parsedRows, setParsedRows] = useState<ParsedWorkerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [previewPage, setPreviewPage] = useState(1);
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);
  const [selectedKtx, setSelectedKtx] = useState<string>('');
  const [hasKtxColumn, setHasKtxColumn] = useState(false);
  const [excluded,setExcluded]=useState<string[]>([])
  const columns={
    hoVaTen:'Họ tên',maNV:'Mã NV',cccd:'CCCD',gioiTinh:'Giới tính',ngaySinh:'Ngày sinh',donVi:'Đơn vị',tieuDoan:'Tiểu đoàn',soDienThoai:'Điện thoại',ngayVaoKTX:'Ngày vào',ghiChu:'Ghi chú',
    hoKhauTinh:'Hộ khẩu',hoKhauMoi:'Địa chỉ mới',queQuan:'Quê quán',ngheNghiep:'Nghề nghiệp',danToc:'Dân tộc',quocTich:'Quốc tịch',cmndCu:'CMND',cccdNgayCap:'Ngày cấp CCCD',cccdNgayHetHan:'Hạn CCCD',cccdNoiCap:'Nơi cấp CCCD',tamTruNgayDK:'Ngày đăng ký',tamTruHetHan:'Hạn tạm trú',tamTruMaHoSo:'Mã tạm trú'
  }
  const [dupMode, setDupMode] = useState<DuplicateResolutionMode>('skip');
  const [capacities, setCapacities] = useState<RoomCapacityMap>({});
  const [roomGenderMap, setRoomGenderMap] = useState<Record<string, 'male' | 'female' | 'auto'>>(() => loadSavedRoomGenderMap());
  const [previewFilter, setPreviewFilter] = useState<ImportPreviewFilter>('all');
  const [showOverloadDetails, setShowOverloadDetails] = useState(false);
  const [blacklistRecords, setBlacklistRecords] = useState<BlacklistRecord[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    fetchRoomCapacities()
      .then(map => {
        if (active) setCapacities(map);
      })
      .catch(() => {});
    fetchRoomLabelsAuthoritative()
      .then(res => {
        if (active && res.ok) {
          setRoomGenderMap(prev => ({ ...prev, ...res.data }));
        }
      })
      .catch(() => {});
    fetchBlacklist()
      .then(res => {
        if (active && !res.tableMissing) {
          setBlacklistRecords(res.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const existingByMaNV = useMemo(() => {
    const map = new Map<string, Worker>();
    existingWorkers.forEach(w => {
      const k = normDupMaNV(w.maNV);
      if (k && !map.has(k)) map.set(k, w);
    });
    return map;
  }, [existingWorkers]);

  const existingByCCCD = useMemo(() => {
    const map = new Map<string, Worker>();
    existingWorkers.forEach(w => {
      const k = normDupCCCD(w.cccd);
      if (k && !map.has(k)) map.set(k, w);
    });
    return map;
  }, [existingWorkers]);

  const rowAnalyses = useMemo<RowAnalysis[]>(() => {
    const seenMaNV = new Set<string>();
    const seenCCCD = new Set<string>();

    return parsedRows.map(row => {
      const mKey = normDupMaNV(row.maCongNhan);
      const cKey = normDupCCCD(row.soCCCD);

      const inFileMa = mKey ? seenMaNV.has(mKey) : false;
      const inFileCCCD = cKey ? seenCCCD.has(cKey) : false;
      if (mKey) seenMaNV.add(mKey);
      if (cKey) seenCCCD.add(cKey);

      if (inFileMa || inFileCCCD) {
        return {
          status: 'dup_in_file',
          reason: inFileMa && inFileCCCD ? 'Trùng Mã NV & CCCD trong file' : inFileMa ? 'Trùng Mã NV trong file' : 'Trùng CCCD trong file',
        };
      }

      const matchMa = mKey ? existingByMaNV.get(mKey) : undefined;
      const matchCCCD = cKey ? existingByCCCD.get(cKey) : undefined;
      const matched = matchMa || matchCCCD;
      if (matched) {
        return {
          status: 'dup_system',
          reason: matchMa && matchCCCD ? 'Trùng Mã NV & CCCD' : matchMa ? 'Trùng Mã NV' : 'Trùng CCCD',
          matchedWorker: matched,
        };
      }

      return { status: 'new', reason: 'Mới' };
    });
  }, [parsedRows, existingByMaNV, existingByCCCD]);

  const dupStats = useMemo(() => {
    let newCount = 0;
    let sysDupCount = 0;
    let fileDupCount = 0;
    rowAnalyses.forEach(a => {
      if (a.status === 'new') newCount++;
      else if (a.status === 'dup_system') sysDupCount++;
      else fileDupCount++;
    });
    return { newCount, sysDupCount, fileDupCount };
  }, [rowAnalyses]);

  const parseExcelFile = (file: File) => {
    setFileName(file.name);
    setParseError('');
    setParsedRows([]);
    setTotal(0);
    setPreviewPage(1);
    setPreviewFilter('all');
    setHasKtxColumn(false);

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const data = e.target?.result;
        const XLSX = await import('xlsx');
        const wb = XLSX.read(data, { type: 'array', cellText: true, cellDates: true });
        if (wb.SheetNames.length !== 1) throw new Error('Vui lòng dùng tệp có đúng một trang tính để tránh bỏ sót dữ liệu.');
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rawAoA: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][];

        if (!rawAoA || rawAoA.length === 0) {
          setParseError('File trống hoặc không đọc được dữ liệu.');
          return;
        }

        let headerRowIndex = -1;
        for (let i = 0; i < Math.min(10, rawAoA.length); i++) {
          const rowNormalized = (rawAoA[i] as unknown[]).map(c => normalizeHeader(String(c)));
          if (rowNormalized.some(h => h.includes('HỌ VÀ TÊN') || h.includes('HO VA TEN') || h === 'HỌ VÀ TÊN')) {
            headerRowIndex = i;
            break;
          }
        }
        if (headerRowIndex === -1) headerRowIndex = 2;

        const headerRow = (rawAoA[headerRowIndex] as unknown[]).map(c => normalizeHeader(String(c)));
        const colMap: Record<string, number> = {};
        headerRow.forEach((h, idx) => { colMap[h] = idx; });

        const findCol = (...names: string[]): number => {
          for (const name of names) {
            const normalized = normalizeHeader(name);
            if (colMap[normalized] !== undefined) return colMap[normalized];
            const found = Object.keys(colMap).find(k => k.includes(normalized) || normalized.includes(k));
            if (found !== undefined) return colMap[found];
          }
          return -1;
        };

        const iHoTen = findCol('HỌ VÀ TÊN', 'HO VA TEN', 'HỌ TÊN', 'HO TEN');
        const iMaNV = findCol('MÃ NV', 'MA NV', 'MÃ NHÂN VIÊN', 'MA NHAN VIEN', 'MANV');
        const iCCCD = findCol('SỐ CCCD / ĐDCN', 'SO CCCD / DDCN', 'SỐ ĐDCN / CCCD', 'SỐ CCCD', 'SO CCCD', 'CCCD', 'CCCD/CMND');
        const iCmndCu = findCol('SỐ CMND CŨ', 'SO CMND CU', 'CMND CŨ', 'CMND CU');
        const iCccdNgayCap = findCol('NGÀY CẤP CCCD', 'NGAY CAP CCCD', 'NGÀY CẤP', 'NGAY CAP');
        const iCccdHetHan = findCol('CÓ GIÁ TRỊ ĐẾN', 'CO GIA TRI DEN', 'NGÀY HẾT HẠN CCCD', 'NGAY HET HAN CCCD', 'HẠN CCCD', 'HAN CCCD');
        const iCccdNoiCap = findCol('NƠI CẤP CCCD', 'NOI CAP CCCD', 'NƠI CẤP', 'NOI CAP');
        const iDanToc = findCol('DÂN TỘC', 'DAN TOC');
        const iQuocTich = findCol('QUỐC TỊCH', 'QUOC TICH');
        const iNgheNghiep = findCol('NGHỀ NGHIỆP', 'NGHE NGHIEP', 'LÝ DO LƯU TRÚ', 'LY DO LUU TRU');
        const iSDT = findCol('SỐ ĐIỆN THOẠI', 'SO DIEN THOAI', 'SĐT', 'SDT', 'ĐIỆN THOẠI', 'DIEN THOAI');
        const iDay = findCol('DÃY NHÀ', 'DAY NHA', 'DÃY', 'DAY');
        const iPhong = findCol('PHÒNG SỐ', 'PHONG SO', 'PHÒNG', 'PHONG', 'SỐ PHÒNG', 'SO PHONG');
        const iNgaySinh = findCol('NGÀY THÁNG NĂM SINH', 'NGAY THANG NAM SINH', 'NGÀY SINH', 'NGAY SINH', 'NS');
        const iHoKhau = findCol('NƠI THƯỜNG TRÚ (THEO CCCD)', 'NOI THUONG TRU (THEO CCCD)', 'NƠI THƯỜNG TRÚ (HỘ KHẨU)', 'NOI THUONG TRU (HO KHAU)', 'ĐỊA CHỈ THƯỜNG TRÚ', 'DIA CHI THUONG TRU', 'NƠI THƯỜNG TRÚ', 'NOI THUONG TRU', 'HỘ KHẨU (TỈNH/TP)', 'HO KHAU (TINH/TP)', 'HỘ KHẨU', 'HO KHAU', 'TỈNH/TP', 'TINH/TP');
        const iHoKhauMoi = findCol('ĐỊA CHỈ SAU SÁP NHẬP (2025)', 'DIA CHI SAU SAP NHAP (2025)', 'ĐỊA CHỈ SAU SÁP NHẬP', 'DIA CHI SAU SAP NHAP', 'ĐỊA CHỈ MỚI (2025)', 'DIA CHI MOI (2025)', 'HO_KHAU_MOI');
        const iQueQuanCccd = findCol('QUÊ QUÁN (THEO CCCD)', 'QUE QUAN (THEO CCCD)', 'QUÊ QUÁN', 'QUE QUAN');
        const iToTruong = findCol('TỔ TRƯỞNG', 'TO TRUONG');
        const iSdtToTruong = findCol('SĐT TỔ TRƯỞNG', 'SDT TO TRUONG');
        const iNgayVao = findCol('NGÀY VÀO KTX', 'NGAY VAO KTX', 'NGÀY VÀO', 'NGAY VAO');
        const iNgayDuKienRa = findCol('DỰ KIẾN LƯU TRÚ ĐẾN', 'DU KIEN LUU TRU DEN', 'DỰ KIẾN ĐẾN NGÀY', 'DU KIEN DEN NGAY');
        const iTamTruNgayDK = findCol('NGÀY ĐK TẠM TRÚ', 'NGAY DK TAM TRU', 'NGÀY KHAI BÁO TẠM TRÚ', 'NGAY KHAI BAO TAM TRU');
        const iTamTruHetHan = findCol('HẠN TẠM TRÚ', 'HAN TAM TRU');
        const iTamTruMaHoSo = findCol('MÃ HỒ SƠ DVC', 'MA HO SO DVC', 'MÃ HỒ SƠ', 'MA HO SO');
        const iGhiChu = findCol('GHI CHÚ', 'GHI CHU', 'GHICHU');
        const iKtx = findCol('NƠI TẠM TRÚ (KTX)', 'NOI TAM TRU (KTX)', 'KTX', 'KÝ TÚC XÁ', 'KY TUC XA', 'KTX_NAME');
        const iGioiTinh = findCol('GIỚI TÍNH', 'GIOI TINH', 'GIOITINH', 'GENDER', 'GT');
        const iDonVi = findCol('ĐƠN VỊ / NHÀ THẦU', 'DON VI / NHA THAU', 'ĐƠN VỊ', 'DON VI', 'DONVI', 'NHÀ THẦU', 'NHA THAU', 'UNIT');
        const iTieuDoan = findCol('TIỂU ĐOÀN / ĐỘI', 'TIEU DOAN / DOI', 'TIỂU ĐOÀN', 'TIEU DOAN', 'TRUNG ĐOÀN', 'TRUNG DOAN', 'TIEUDOAN');
        const iGiuong = findCol('SỐ GIƯỜNG', 'SO GIUONG', 'GIƯỜNG', 'GIUONG', 'BED', 'GIƯỜNG SỐ');

        const foundKtxCol = iKtx >= 0;
        setHasKtxColumn(foundKtxCol);

        const dataRows: ParsedWorkerRow[] = [];
        for (let i = headerRowIndex + 1; i < rawAoA.length; i++) {
          const row = rawAoA[i] as unknown[];
          const hoTen = iHoTen >= 0 ? cellToString(row[iHoTen]) : '';
          if (!hoTen && row.some(cell => cellToString(cell))) throw new Error('Thiếu họ tên ở dòng ' + (i + 1));
          if (!hoTen) continue;

          let cccdRaw = iCCCD >= 0 ? cellToString(row[iCCCD]) : '';
          if (cccdRaw && /^\d+$/.test(cccdRaw) && cccdRaw.length < 12) {
            cccdRaw = cccdRaw.padStart(12, '0');
          }

          let sdtRaw = iSDT >= 0 ? cellToString(row[iSDT]) : '';
          if (sdtRaw && /^\d+$/.test(sdtRaw) && !sdtRaw.startsWith('0') && sdtRaw.length === 9) {
            sdtRaw = '0' + sdtRaw;
          }

          let sdtTTRaw = iSdtToTruong >= 0 ? cellToString(row[iSdtToTruong]) : '';
          if (sdtTTRaw && /^\d+$/.test(sdtTTRaw) && !sdtTTRaw.startsWith('0') && sdtTTRaw.length === 9) {
            sdtTTRaw = '0' + sdtTTRaw;
          }

          const parseExcelDate = (val: unknown): string => {
            if (!val) return '';
            const s = cellToString(val);
            if (!s) return '';
            if (val instanceof Date) {
              if (Number.isNaN(val.getTime())) throw new Error('Ngày không hợp lệ ở dòng ' + (i + 1));
              return [val.getDate(), val.getMonth()+1, val.getFullYear()].map(n=>String(n).padStart(2,'0')).join('/');
            }
            if (!/^(?:\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{1,2}-\d{1,2})$/.test(s))
              throw new Error('Ngày thiếu hoặc sai định dạng ở dòng ' + (i + 1));
            const parts = s.split(/[./-]/).map(Number);
            const [d,m,y] = s.indexOf('-') === 4 ? parts.reverse() : parts;
            const date = new Date(Date.UTC(y,m-1,d));
            if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m-1 || date.getUTCDate() !== d)
              throw new Error('Ngày không tồn tại ở dòng ' + (i + 1));
            return [d,m,y].map(n=>String(n).padStart(2,'0')).join('/');
          };

          const ktxFromExcel = foundKtxCol ? normalizeKtxValue(cellToString(row[iKtx])) : '';
          const hoKhauVal = iHoKhau >= 0 ? cellToString(row[iHoKhau]) : '';
          const queQuanCccdVal = iQueQuanCccd >= 0 ? cellToString(row[iQueQuanCccd]) : '';

          dataRows.push({
            hoTen,
            maCongNhan: iMaNV >= 0 ? cellToString(row[iMaNV]) : '',
            soCCCD: cccdRaw,
            cmndCu: iCmndCu >= 0 ? cellToString(row[iCmndCu]) : '',
            cccdNgayCap: iCccdNgayCap >= 0 ? parseExcelDate(row[iCccdNgayCap]) : '',
            cccdNgayHetHan: iCccdHetHan >= 0 ? parseExcelDate(row[iCccdHetHan]) : '',
            cccdNoiCap: iCccdNoiCap >= 0 ? cellToString(row[iCccdNoiCap]) : '',
            danToc: iDanToc >= 0 ? cellToString(row[iDanToc]) : '',
            quocTich: iQuocTich >= 0 ? cellToString(row[iQuocTich]) : '',
            queQuanCccd: queQuanCccdVal,
            ngheNghiep: iNgheNghiep >= 0 ? cellToString(row[iNgheNghiep]) : '',
            soDienThoai: sdtRaw,
            dayNha: iDay >= 0 ? cellToString(row[iDay]) : '',
            soPhong: iPhong >= 0 ? cellToString(row[iPhong]) : '',
            ngaySinh: iNgaySinh >= 0 ? parseExcelDate(row[iNgaySinh]) : '',
            queQuan: hoKhauVal || queQuanCccdVal,
            hoKhauMoi: iHoKhauMoi >= 0 ? cellToString(row[iHoKhauMoi]) : '',
            toTruong: iToTruong >= 0 ? cellToString(row[iToTruong]) : '',
            sdtToTruong: sdtTTRaw,
            ngayVao: iNgayVao >= 0 ? parseExcelDate(row[iNgayVao]) : '',
            ngayDuKienRa: iNgayDuKienRa >= 0 ? parseExcelDate(row[iNgayDuKienRa]) : '',
            tamTruNgayDK: iTamTruNgayDK >= 0 ? parseExcelDate(row[iTamTruNgayDK]) : '',
            tamTruHetHan: iTamTruHetHan >= 0 ? parseExcelDate(row[iTamTruHetHan]) : '',
            tamTruMaHoSo: iTamTruMaHoSo >= 0 ? cellToString(row[iTamTruMaHoSo]) : '',
            ghiChu: iGhiChu >= 0 ? cellToString(row[iGhiChu]) : '',
            ktxFromExcel,
            gioiTinh: iGioiTinh >= 0 ? cellToString(row[iGioiTinh]) : '',
            donVi: iDonVi >= 0 ? cellToString(row[iDonVi]) : '',
            tieuDoan: iTieuDoan >= 0 ? cellToString(row[iTieuDoan]) : '',
            giuong: iGiuong >= 0 ? cellToString(row[iGiuong]) : '',
          });
        }

        if (dataRows.length === 0) {
          setParseError('Không tìm thấy dữ liệu. Hãy kiểm tra lại cấu trúc file (tiêu đề cột phải có "HỌ VÀ TÊN").');
          return;
        }

        setParsedRows(dataRows);
        setTotal(dataRows.length);
      } catch (err) {
        setParseError(`Lỗi đọc file: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) parseExcelFile(file);
  };

  const getEffectiveKtx = useCallback((row: ParsedWorkerRow): string => {
    if (hasKtxColumn && row.ktxFromExcel) return row.ktxFromExcel;
    return selectedKtx || (ktxNames[0] || '');
  }, [hasKtxColumn, selectedKtx, ktxNames]);

  const rowBlacklistMatches = useMemo(() => {
    return parsedRows.map(row => {
      const res = matchBlacklistInMemory(blacklistRecords, row.soCCCD, row.maCongNhan);
      return res.isBanned ? (res.matchedRecord ?? null) : null;
    });
  }, [parsedRows, blacklistRecords]);

  const effectiveImportIndices = useMemo(() => {
    const idxs: number[] = [];
    parsedRows.forEach((_, idx) => {
      const analysis = rowAnalyses[idx];
      if (!analysis) return;
      // Blacklist Guard: always auto-skip workers in active Blacklist
      if (rowBlacklistMatches[idx]) return;
      if (dupMode === 'skip') {
        if (analysis.status === 'new') idxs.push(idx);
      } else if (dupMode === 'update') {
        if (analysis.status === 'new' || analysis.status === 'dup_system') idxs.push(idx);
      } else {
        idxs.push(idx);
      }
    });
    return idxs;
  }, [parsedRows, rowAnalyses, rowBlacklistMatches, dupMode]);

  const capacityCheck = useMemo(() => {
    const updatedExistingIds = new Set<string>();
    if (dupMode === 'update') {
      effectiveImportIndices.forEach(idx => {
        const matched = rowAnalyses[idx]?.matchedWorker;
        if (matched?.id) updatedExistingIds.add(matched.id);
      });
    }

    const existingByRoom = new Map<string, number>();
    existingWorkers.forEach(w => {
      if (updatedExistingIds.has(w.id)) return;
      if (!w.ktx || !w.day || !w.phongSo) return;
      const key = `${w.ktx.trim()}||${w.day.trim()}||${normalizeRoomLabel(w.phongSo)}`;
      existingByRoom.set(key, (existingByRoom.get(key) || 0) + 1);
    });

    const incomingByRoom = new Map<string, { ktx: string; day: string; room: string; count: number }>();
    effectiveImportIndices.forEach(idx => {
      const row = parsedRows[idx];
      const ktx = getEffectiveKtx(row).trim();
      const day = normalizeDayNha(row.dayNha).trim();
      const roomNormDisplay = normalizePhong(row.soPhong).trim();
      if (!ktx || !day || !roomNormDisplay) return;
      const key = `${ktx}||${day}||${normalizeRoomLabel(roomNormDisplay)}`;
      const cur = incomingByRoom.get(key);
      if (cur) cur.count++;
      else incomingByRoom.set(key, { ktx, day, room: roomNormDisplay, count: 1 });
    });

    const overloadedList: OverloadPreviewItem[] = [];
    const overloadedRoomKeys = new Set<string>();
    incomingByRoom.forEach((info, key) => {
      const existingCount = existingByRoom.get(key) || 0;
      const projectedCount = existingCount + info.count;
      const cap = resolveRoomCapacity(capacities, info.ktx, info.day, info.room, DEFAULT_ROOM_CAPACITY);
      if (projectedCount > cap) {
        overloadedRoomKeys.add(key);
        overloadedList.push({
          ktx: info.ktx,
          day: info.day,
          room: info.room,
          existingCount,
          incomingCount: info.count,
          projectedCount,
          capacity: cap,
        });
      }
    });

    overloadedList.sort((a, b) => (b.projectedCount - b.capacity) - (a.projectedCount - a.capacity));
    return { overloadedList, overloadedRoomKeys };
  }, [effectiveImportIndices, rowAnalyses, dupMode, existingWorkers, parsedRows, getEffectiveKtx, capacities]);

  const rowDiagnostics = useMemo(() => {
    const existingGenderByRoom = new Map<string, { male: number; female: number }>();
    existingWorkers.forEach(w => {
      if (!w.ktx || !w.day || !w.phongSo) return;
      const key = `${w.ktx.trim()}||${w.day.trim()}||${normalizeRoomLabel(w.phongSo)}`;
      const entry = existingGenderByRoom.get(key) || { male: 0, female: 0 };
      const g = normalizeGender(w.gioiTinh);
      if (g === 'nam') entry.male++;
      else if (g === 'nu') entry.female++;
      existingGenderByRoom.set(key, entry);
    });

    const incomingGenderByRoom = new Map<string, { male: number; female: number }>();
    parsedRows.forEach(row => {
      const ktx = getEffectiveKtx(row).trim();
      const day = normalizeDayNha(row.dayNha).trim();
      const phong = normalizePhong(row.soPhong).trim();
      if (!ktx || !day || !phong) return;
      const key = `${ktx}||${day}||${normalizeRoomLabel(phong)}`;
      const entry = incomingGenderByRoom.get(key) || { male: 0, female: 0 };
      const g = normalizeGender(row.gioiTinh);
      if (g === 'nam') entry.male++;
      else if (g === 'nu') entry.female++;
      incomingGenderByRoom.set(key, entry);
    });

    const normalizedSavedGender = new Map<string, 'male' | 'female'>();
    Object.entries(roomGenderMap).forEach(([rawKey, val]) => {
      if (val !== 'male' && val !== 'female') return;
      const parts = rawKey.split('||');
      if (parts.length === 3) {
        normalizedSavedGender.set(
          `${parts[0].trim()}||${parts[1].trim()}||${normalizeRoomLabel(parts[2])}`,
          val
        );
      }
    });

    return parsedRows.map((row, idx) => {
      const analysis = rowAnalyses[idx];
      const ktx = getEffectiveKtx(row).trim();
      const dayNorm = normalizeDayNha(row.dayNha).trim();
      const phongNorm = normalizePhong(row.soPhong).trim();
      const roomKey = ktx && dayNorm && phongNorm ? `${ktx}||${dayNorm}||${normalizeRoomLabel(phongNorm)}` : '';
      const isOverloaded = roomKey ? capacityCheck.overloadedRoomKeys.has(roomKey) : false;

      let genderMismatch: string | null = null;
      const rowGender = normalizeGender(row.gioiTinh);
      if (roomKey && rowGender !== 'other') {
        const assigned = normalizedSavedGender.get(roomKey);
        if (assigned === 'male' && rowGender === 'nu') {
          genderMismatch = 'Lệch giới tính (Phòng Nam)';
        } else if (assigned === 'female' && rowGender === 'nam') {
          genderMismatch = 'Lệch giới tính (Phòng Nữ)';
        } else {
          const existingG = existingGenderByRoom.get(roomKey);
          if (existingG) {
            if (existingG.male > 0 && existingG.female === 0 && rowGender === 'nu') {
              genderMismatch = 'Lệch giới tính (Đang ở Nam)';
            } else if (existingG.female > 0 && existingG.male === 0 && rowGender === 'nam') {
              genderMismatch = 'Lệch giới tính (Đang ở Nữ)';
            }
          }
          if (!genderMismatch) {
            const incomingG = incomingGenderByRoom.get(roomKey);
            if (incomingG && incomingG.male > 0 && incomingG.female > 0) {
              genderMismatch = 'Trộn Nam/Nữ trong cùng phòng';
            }
          }
        }
      }

      const fieldWarnings: string[] = [];
      if (!dayNorm || !phongNorm) {
        fieldWarnings.push('Thiếu Dãy/Phòng');
      }
      if (!normDupMaNV(row.maCongNhan) && !normDupCCCD(row.soCCCD)) {
        fieldWarnings.push('Thiếu Mã NV & CCCD');
      }
      const cccdDigits = (row.soCCCD || '').replace(/\D/g, '');
      if (row.soCCCD && cccdDigits.length > 0 && cccdDigits.length !== 9 && cccdDigits.length !== 12) {
        fieldWarnings.push('CCCD chưa đúng 9/12 số');
      }
      const phoneDigits = (row.soDienThoai || '').replace(/\D/g, '');
      if (row.soDienThoai && phoneDigits.length > 0 && (phoneDigits.length < 9 || phoneDigits.length > 11)) {
        fieldWarnings.push('SĐT chưa hợp lệ');
      }

      let roomChangeNote: string | null = null;
      if (analysis?.matchedWorker && dayNorm && phongNorm) {
        const oldLoc = `${analysis.matchedWorker.day || '?'} - P.${analysis.matchedWorker.phongSo || '?'}`;
        const newLoc = `${dayNorm} - P.${phongNorm}`;
        if (oldLoc !== newLoc) {
          roomChangeNote = `Đổi phòng: ${oldLoc} → ${newLoc}`;
        }
      }

      const blacklistMatch = rowBlacklistMatches[idx] || null;
      const blacklistReason = blacklistMatch
        ? `DANH SÁCH ĐEN: ${blacklistMatch.reason}`
        : null;

      const hasWarning = Boolean(blacklistReason || genderMismatch || isOverloaded || fieldWarnings.length > 0);
      const issueReasons: string[] = [];
      if (blacklistReason) issueReasons.push(blacklistReason);
      if (analysis && analysis.status !== 'new') issueReasons.push(analysis.reason);
      if (genderMismatch) issueReasons.push(genderMismatch);
      if (isOverloaded) issueReasons.push('Phòng vượt sức chứa');
      if (fieldWarnings.length > 0) issueReasons.push(...fieldWarnings);

      return {
        blacklistReason,
        isOverloaded,
        genderMismatch,
        fieldWarnings,
        roomChangeNote,
        hasWarning,
        hasAnyIssue: Boolean(blacklistReason) || (analysis ? analysis.status !== 'new' : false) || hasWarning,
        issueReasons,
      };
    });
  }, [parsedRows, rowAnalyses, rowBlacklistMatches, existingWorkers, roomGenderMap, getEffectiveKtx, capacityCheck.overloadedRoomKeys]);

  const warningStats = useMemo(() => {
    let warningCount = 0;
    let genderMismatchCount = 0;
    let blacklistCount = 0;
    let issueExportCount = 0;
    rowDiagnostics.forEach(d => {
      if (d.hasWarning) warningCount++;
      if (d.genderMismatch) genderMismatchCount++;
      if (d.blacklistReason) blacklistCount++;
      if (d.hasAnyIssue) issueExportCount++;
    });
    return { warningCount, genderMismatchCount, blacklistCount, issueExportCount };
  }, [rowDiagnostics]);

  const filteredPreviewIndices = useMemo(() => {
    const out: number[] = [];
    parsedRows.forEach((_, idx) => {
      const analysis = rowAnalyses[idx];
      const diag = rowDiagnostics[idx];
      if (previewFilter === 'all') out.push(idx);
      else if (previewFilter === 'new' && analysis?.status === 'new') out.push(idx);
      else if (previewFilter === 'duplicate' && analysis?.status !== 'new') out.push(idx);
      else if (previewFilter === 'warning' && diag?.hasWarning) out.push(idx);
    });
    return out;
  }, [parsedRows, rowAnalyses, rowDiagnostics, previewFilter]);

  const previewTotalPages = Math.max(1, Math.ceil(filteredPreviewIndices.length / PREVIEW_PAGE_SIZE));
  const safePreviewPage = Math.min(previewPage, previewTotalPages);
  const previewIndicesPage = filteredPreviewIndices.slice(
    (safePreviewPage - 1) * PREVIEW_PAGE_SIZE,
    safePreviewPage * PREVIEW_PAGE_SIZE
  );

  const handleExportIssueRows = async () => {
    const issueRows = parsedRows
      .map((row, idx) => {
        const analysis = rowAnalyses[idx];
        const diag = rowDiagnostics[idx];
        if (!diag?.hasAnyIssue) return null;
        return {
          'DÒNG': idx + 1,
          'TRẠNG THÁI': analysis?.status === 'new' ? 'Mới (Có cảnh báo)' : analysis?.reason || 'Trùng lặp',
          'CẢNH BÁO / LÝ DO': diag.issueReasons.join(' | '),
          'KTX': getEffectiveKtx(row),
          'HỌ VÀ TÊN': row.hoTen,
          'GIỚI TÍNH': row.gioiTinh,
          'MÃ NV': row.maCongNhan,
          'CCCD': row.soCCCD,
          'SĐT': row.soDienThoai,
          'DÃY': normalizeDayNha(row.dayNha),
          'PHÒNG': normalizePhong(row.soPhong),
          'SỐ GIƯỜNG': row.giuong,
          'ĐƠN VỊ': row.donVi,
          'GHI CHÚ': row.ghiChu,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    if (issueRows.length === 0) {
      toast.info('Không có dòng lỗi hoặc cảnh báo nào để xuất.');
      return;
    }

    const today = getVNDateString().replace(/-/g, '');
    if (!(await exportToExcel(issueRows, `Dong_loi_canh_bao_import_${today}.xlsx`, 'Dong_Loi_Canh_Bao'))) return;
    toast.success(`Đã xuất ${issueRows.length} dòng lỗi/cảnh báo ra file Excel.`);
  };

  const canConfirm = parsedRows.length > 0 && effectiveImportIndices.length > 0 && (hasKtxColumn || selectedKtx !== '');

  const handleConfirm = async () => {
    if (!hasKtxColumn && selectedKtx === '') {
      toast.error('Vui lòng chọn KTX trước khi nhập dữ liệu.');
      return;
    }
    if (effectiveImportIndices.length === 0) {
      toast.warning('Không có dòng hợp lệ nào để nhập theo chế độ xử lý trùng lặp hiện tại.');
      return;
    }
    if (warningStats.blacklistCount || dupStats.fileDupCount) {
      toast.error('Chưa nhập. Hãy xử lý dòng trùng trong tệp hoặc thuộc danh sách chặn trước.');
      return;
    }
    if (effectiveImportIndices.length < parsedRows.length && !(await confirmDialog({
      title: 'Xác nhận bỏ qua hồ sơ có sẵn',
      message: 'Bỏ qua ' + (parsedRows.length-effectiveImportIndices.length) + ' hồ sơ đã có theo lựa chọn của bạn. Chỉ nhập ' + effectiveImportIndices.length + ' hồ sơ còn lại trong một giao dịch?',
      confirmLabel: 'Tiếp tục', tone: 'warning'
    }))) return;
    const batchTs = Date.now();
    const workersToCommit: Worker[] = effectiveImportIndices.map((idx, seq) => {
      const r = parsedRows[idx];
      const analysis = rowAnalyses[idx];
      const matched = dupMode === 'update' ? analysis?.matchedWorker : undefined;
      const ktxValue = getEffectiveKtx(r);
      const dayNorm = normalizeDayNha(r.dayNha);
      const phongNorm = normalizePhong(r.soPhong);
      const next:Worker = {
        id: matched?.id || `import-${batchTs}-${seq}`,
        stt: matched?.stt || 0,
        hoVaTen: r.hoTen,
        maNV: r.maCongNhan || matched?.maNV || '',
        tieuDoan: r.tieuDoan || matched?.tieuDoan || '',
        ktx: ktxValue,
        donVi: r.donVi || matched?.donVi || '',
        gioiTinh: r.gioiTinh || matched?.gioiTinh || '',
        ngaySinh: r.ngaySinh || matched?.ngaySinh || '',
        soDienThoai: r.soDienThoai || matched?.soDienThoai || '',
        day: dayNorm || matched?.day || '',
        phongSo: phongNorm || matched?.phongSo || '',
        giuong: r.giuong || matched?.giuong || '',
        cccd: r.soCCCD || matched?.cccd || '',
        cmndCu: r.cmndCu || matched?.cmndCu || '',
        cccdNgayCap: r.cccdNgayCap || matched?.cccdNgayCap || '',
        cccdNgayHetHan: r.cccdNgayHetHan || matched?.cccdNgayHetHan || '',
        cccdNoiCap: r.cccdNoiCap || matched?.cccdNoiCap || '',
        danToc: r.danToc || matched?.danToc || 'Kinh',
        quocTich: r.quocTich || matched?.quocTich || 'Việt Nam',
        queQuan: r.queQuanCccd || matched?.queQuan || '',
        ngheNghiep: r.ngheNghiep || matched?.ngheNghiep || '',
        hoKhauTinh: r.queQuan || matched?.hoKhauTinh || '',
        hoKhauMoi: r.hoKhauMoi || matched?.hoKhauMoi || '',
        toTruong: r.toTruong || matched?.toTruong || '',
        sdtToTruong: r.sdtToTruong || matched?.sdtToTruong || '',
        ngayVaoKTX: r.ngayVao || matched?.ngayVaoKTX || '',
        ngayDuKienRa: r.ngayDuKienRa || matched?.ngayDuKienRa || '',
        ghiChu: r.ghiChu || matched?.ghiChu || '',
        khoaTraCuu: `${ktxValue}|${dayNorm || matched?.day || ''}|${phongNorm || matched?.phongSo || ''}`,
        tamTruStatus: matched?.tamTruStatus ?? ('unregistered' as const),
        tamTruLoai: matched?.tamTruLoai ?? 'tam_tru',
        tamTruNgayDK: r.tamTruNgayDK || matched?.tamTruNgayDK || '',
        tamTruHetHan: r.tamTruHetHan || matched?.tamTruHetHan || '',
        tamTruMaHoSo: r.tamTruMaHoSo || matched?.tamTruMaHoSo || '',
      };
      if(matched){
        for(const key of Object.keys(columns) as (keyof typeof columns)[]){
          if(excluded.includes(key))Object.assign(next,{[key]:matched[key]})
        }
      }
      return next
    });
    if(capacityCheck.overloadedList.length>0&&!(await confirmDialog({title:'Cảnh báo vượt sức chứa',message:'Có '+capacityCheck.overloadedList.length+' phòng dự kiến vượt sức chứa. Xem tiếp bước kiểm tra cuối?',confirmLabel:'Tiếp tục kiểm tra',tone:'warning'})))return
    setImporting(true);
    try {
      await onImport(workersToCommit);
      if (capacityCheck.overloadedList.length > 0) {
        toast.warning(`Lưu ý: Có ${capacityCheck.overloadedList.length} phòng vượt sức chứa sau khi nhập.`);
      }
      onClose();
    } catch (error) {
      if (error instanceof ImportUnconfirmed) onClose();
      toast.error(error instanceof Error?error.message:'Chưa xác nhận nhập dữ liệu. Hãy đối soát trước khi thử lại.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl border border-bdr3 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border flex-shrink-0">
          <div>
            <h2 className="text-base font-bold text-foreground">Nhập từ Excel</h2>
            <p className="text-xs text-muted-foreground mt-0.5">Hỗ trợ file .xlsx / .xls — Tự động nhận diện tiêu đề từ hàng 3</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors"><X size={16} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="p-4 rounded-xl border-2 border-primary/30 bg-primary/5">
            <div className="flex items-center gap-2 mb-2">
              <Building2 size={16} className="text-primary" />
              <p className="text-sm font-bold text-foreground">Chọn KTX để nhập dữ liệu <span className="text-dgr">*</span></p>
            </div>
            <div className="flex gap-3 flex-wrap">
              {ktxNames.map(ktx => (
                <label key={ktx} className={`flex items-center gap-2 px-4 py-2.5 rounded-lg border-2 cursor-pointer transition-all font-semibold text-sm ${selectedKtx === ktx ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:border-primary/50'}`}>
                  <input type="radio" name="ktx-select" value={ktx} checked={selectedKtx === ktx} onChange={() => setSelectedKtx(ktx)} className="hidden" />
                  {ktx}
                </label>
              ))}
            </div>
            {hasKtxColumn && (
              <div className="mt-2 flex items-center gap-1.5 text-xs text-ok bg-okbg border border-ok2/35 rounded-lg px-3 py-1.5">
                <FileCheck size={12} />
                <span>File Excel có cột KTX — hệ thống sẽ ưu tiên đọc từ cột đó.</span>
              </div>
            )}
            {!hasKtxColumn && selectedKtx === '' && parsedRows.length > 0 && (
              <p className="mt-2 text-xs text-dgr font-semibold">⚠ Vui lòng chọn KTX trước khi xác nhận nhập.</p>
            )}
          </div>

          <div
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${dragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-muted/30'}`}
          >
            <Upload size={32} className="mx-auto mb-2 text-muted-foreground" />
            <p className="text-sm font-semibold text-foreground">Kéo thả file vào đây</p>
            <p className="text-xs text-muted-foreground mt-1">hoặc click để chọn file · Hỗ trợ .xlsx và .xls</p>
            {fileName && <p className="text-xs text-primary mt-2 font-semibold">📄 {fileName}</p>}
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={e => { const f = e.target.files?.[0]; if (f) parseExcelFile(f); }}
            />
          </div>

          <div className="p-3 rounded-lg tint-info border border-bdr2">
            <div className="flex items-start gap-2">
              <FileText size={14} className="text-lnk mt-0.5 flex-shrink-0" />
              <div className="text-xs text-lnk space-y-0.5">
                <p className="font-semibold">Cột được nhận diện tự động:</p>
                <p className="text-tx/85">KTX · HỌ VÀ TÊN · MÃ NV · GIỚI TÍNH · ĐƠN VỊ · TIỂU ĐOÀN · CCCD · SỐ ĐIỆN THOẠI · DÃY · PHÒNG SỐ · SỐ GIƯỜNG · NGÀY SINH · HỘ KHẨU · TỔ TRƯỞNG · SĐT TỔ TRƯỞNG · NGÀY VÀO KTX · GHI CHÚ</p>
              </div>
            </div>
          </div>

          {parseError && (
            <div className="flex items-start gap-2 p-3 rounded-lg tint-dgr border border-dgr/35">
              <AlertCircle size={14} className="text-dgr mt-0.5 flex-shrink-0" />
              <p className="text-xs text-dgr">{parseError}</p>
            </div>
          )}

          {parsedRows.length > 0 && (
            <div className="space-y-3">
              {/* Smart diagnostics summary */}
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-okbg text-ok text-xs font-bold border border-ok2/35">
                      ✓ Đọc {total} dòng · Mới hợp lệ: {dupStats.newCount}
                    </span>
                    {dupStats.sysDupCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md tint-wn text-wn text-xs font-bold border border-wn/40">
                        <AlertTriangle size={12} /> Trùng hệ thống: {dupStats.sysDupCount}
                      </span>
                    )}
                    {dupStats.fileDupCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md tint-wn text-wn text-xs font-bold border border-wn/40">
                        <AlertCircle size={12} /> Trùng trong file: {dupStats.fileDupCount}
                      </span>
                    )}
                    {capacityCheck.overloadedList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowOverloadDetails(v => !v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md tint-dgr text-dgr text-xs font-bold border border-dgr/40 hover:opacity-90 transition-opacity"
                      >
                        <AlertTriangle size={12} />
                        <span>Cảnh báo quá tải: {capacityCheck.overloadedList.length} phòng</span>
                      </button>
                    )}
                    {warningStats.blacklistCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-dgr text-white text-xs font-extrabold shadow-sm">
                        <ShieldAlert size={12} /> Chặn Blacklist: {warningStats.blacklistCount} (dừng cả tệp)
                      </span>
                    )}
                    {warningStats.genderMismatchCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md tint-dgr text-dgr text-xs font-bold border border-dgr/40">
                        <AlertTriangle size={12} /> Lệch giới tính: {warningStats.genderMismatchCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {warningStats.issueExportCount > 0 && (
                      <button
                        type="button"
                        onClick={handleExportIssueRows}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-card border border-dgr/40 text-dgr hover:bg-dgrbg text-xs font-semibold transition-colors cursor-pointer"
                        title="Tải về file Excel chỉ chứa các dòng trùng lặp hoặc có cảnh báo để kiểm tra lại"
                      >
                        <Download size={12} />
                        <span>Xuất {warningStats.issueExportCount} dòng lỗi/cảnh báo</span>
                      </button>
                    )}
                    <span className="text-xs text-muted-foreground font-tabular">(Trang {safePreviewPage}/{previewTotalPages})</span>
                  </div>
                </div>

                {/* Preview filter tabs */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {([
                    { id: 'all', label: 'Tất cả', count: total },
                    { id: 'new', label: 'Mới hợp lệ', count: dupStats.newCount },
                    { id: 'duplicate', label: 'Trùng lặp', count: dupStats.sysDupCount + dupStats.fileDupCount },
                    { id: 'warning', label: 'Cảnh báo', count: warningStats.warningCount },
                  ] as { id: ImportPreviewFilter; label: string; count: number }[]).map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setPreviewFilter(tab.id);
                        setPreviewPage(1);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        previewFilter === tab.id
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-card text-foreground border-border hover:border-primary/50'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className={`px-1.5 py-0.2 rounded text-[10px] font-tabular ${
                        previewFilter === tab.id ? 'bg-white/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                      }`}>
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Duplicate resolution options */}
                {(dupStats.sysDupCount > 0 || dupStats.fileDupCount > 0) && (
                  <div className="pt-2 border-t border-border/70 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                    <span className="text-xs font-semibold text-foreground">Xử lý dòng trùng Mã NV / CCCD:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {([
                        { id: 'skip', label: 'Bỏ qua dòng trùng (Khuyến nghị)' },
                        { id: 'update', label: 'Cập nhật ghi đè hồ sơ cũ' },
                        { id: 'add_all', label: 'Vẫn thêm mới tất cả' },
                      ] as { id: DuplicateResolutionMode; label: string }[]).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDupMode(opt.id)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            dupMode === opt.id
                              ? 'bg-primary text-primary-foreground border-primary'
                              : 'bg-card text-foreground border-border hover:border-primary/50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {dupMode==='update'&&<details className="rounded-xl bg-page border border-bdr p-3 text-xs">
                  <summary className="cursor-pointer font-semibold">Cột cập nhật hồ sơ cũ · {Object.keys(columns).length-excluded.length}/{Object.keys(columns).length}</summary>
                  <p className="mt-2 text-mu">Bỏ chọn để giữ giá trị cũ. Thay đổi khu, phòng hoặc giường cần dùng Điều chuyển.</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">{Object.entries(columns).map(([key,label])=>
                    <label className="flex items-center gap-2" key={key}><input type="checkbox" checked={!excluded.includes(key)} onChange={()=>setExcluded(old=>old.includes(key)?old.filter(k=>k!==key):[...old,key])}/>{label}</label>)}</div>
                </details>}
                {/* Expandable overloaded rooms preview */}
                {capacityCheck.overloadedList.length > 0 && showOverloadDetails && (
                  <div className="pt-2 border-t border-dgr/30 space-y-1.5 max-h-36 overflow-y-auto">
                    <p className="text-xs font-semibold text-dgr">
                      Các phòng dự kiến vượt định mức giường (hệ thống vẫn cho phép lưu nếu cần thiết):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {capacityCheck.overloadedList.map((item, idx) => (
                        <div key={idx} className="text-xs px-2.5 py-1.5 rounded-lg tint-dgr border border-dgr/35 text-dgr flex items-center justify-between">
                          <span className="font-semibold">{item.ktx} · {item.day} · P.{item.room}</span>
                          <span className="font-tabular font-bold">
                            {item.existingCount}+{item.incomingCount} = {item.projectedCount}/{item.capacity}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 sticky top-0">
                    <tr>
                      <th className="px-2 py-1.5 text-left font-semibold text-muted-foreground whitespace-nowrap w-8">#</th>
                      {PREVIEW_HEADERS.map(h => (
                        <th key={h} className="px-2 py-1.5 text-left font-semibold text-muted-foreground whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewIndicesPage.length === 0 ? (
                      <tr>
                        <td colSpan={PREVIEW_HEADERS.length + 1} className="px-3 py-8 text-center text-muted-foreground">
                          Không có dòng nào thuộc bộ lọc này.
                        </td>
                      </tr>
                    ) : (
                      previewIndicesPage.map((absIdx) => {
                        const row = parsedRows[absIdx];
                        const analysis = rowAnalyses[absIdx];
                        const diag = rowDiagnostics[absIdx];
                        const effectiveKtx = getEffectiveKtx(row);
                        const dayNorm = normalizeDayNha(row.dayNha);
                        const phongNorm = normalizePhong(row.soPhong);
                        const willSkip =
                          Boolean(diag?.blacklistReason) ||
                          (dupMode === 'skip' && analysis?.status !== 'new') ||
                          (dupMode === 'update' && analysis?.status === 'dup_in_file');

                        return (
                          <tr key={absIdx} className={`border-t border-border hover:bg-muted/20 ${diag?.blacklistReason ? 'tint-dgr/40' : ''} ${willSkip ? 'opacity-65' : ''}`}>
                            <td className="px-2 py-1.5 text-muted-foreground font-tabular">{absIdx + 1}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <div className="flex items-center gap-1 flex-wrap max-w-[230px]">
                                {diag?.blacklistReason ? (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-dgr text-white" title={diag.blacklistReason}>
                                    BLACKLIST · Dừng nhập
                                  </span>
                                ) : analysis?.status === 'new' ? (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-okbg text-ok border border-ok2/35">Mới</span>
                                ) : analysis?.status === 'dup_system' ? (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold tint-wn text-wn border border-wn/40" title={diag?.roomChangeNote || analysis.reason}>
                                    {analysis.reason}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold tint-wn text-wn border border-wn/40" title={analysis?.reason}>
                                    Trùng file
                                  </span>
                                )}
                                {diag?.roomChangeNote && dupMode === 'update' && (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-bdg text-lnk border border-bdr2" title={diag.roomChangeNote}>
                                    Đổi phòng
                                  </span>
                                )}
                                {diag?.genderMismatch && !willSkip && (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold tint-dgr text-dgr border border-dgr/40" title={diag.genderMismatch}>
                                    Lệch GT
                                  </span>
                                )}
                                {diag?.isOverloaded && !willSkip && (
                                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold tint-dgr text-dgr border border-dgr/40" title="Phòng sẽ quá tải">
                                    Quá tải
                                  </span>
                                )}
                                {diag?.fieldWarnings && diag.fieldWarnings.length > 0 && (
                                  <span
                                    className="px-1.5 py-0.5 rounded-md text-[10px] font-bold tint-wn text-wn border border-wn/40"
                                    title={diag.fieldWarnings.join(' · ')}
                                  >
                                    {diag.fieldWarnings[0]}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-bold bg-primary/10 text-primary border border-primary/20">
                                {effectiveKtx || '—'}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-foreground font-medium whitespace-nowrap max-w-[160px] truncate">{row.hoTen || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap">{row.gioiTinh || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap">{row.maCongNhan || '—'}</td>
                            <td className="px-2 py-1.5 font-tabular text-foreground whitespace-nowrap">{row.soCCCD || '—'}</td>
                            <td className="px-2 py-1.5 font-tabular text-foreground whitespace-nowrap">{row.soDienThoai || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap">{dayNorm || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap">{phongNorm || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap">{row.ngaySinh || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap max-w-[120px] truncate">{row.queQuan || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap max-w-[120px] truncate">{row.toTruong || '—'}</td>
                            <td className="px-2 py-1.5 text-foreground whitespace-nowrap">{row.ngayVao || '—'}</td>
                            <td className="px-2 py-1.5 text-muted-foreground whitespace-nowrap max-w-[100px] truncate">{row.ghiChu || '—'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {previewTotalPages > 1 && (
                <div className="flex items-center justify-center gap-2 mt-2">
                  <button onClick={() => setPreviewPage(p => Math.max(1, p - 1))} disabled={safePreviewPage === 1} className="p-1 rounded hover:bg-muted disabled:opacity-40">
                    <ChevronLeft size={14} />
                  </button>
                  <span className="text-xs text-muted-foreground font-tabular">{safePreviewPage} / {previewTotalPages}</span>
                  <button onClick={() => setPreviewPage(p => Math.min(previewTotalPages, p + 1))} disabled={safePreviewPage === previewTotalPages} className="p-1 rounded hover:bg-muted disabled:opacity-40">
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center justify-between flex-shrink-0">
          <p className="text-xs text-muted-foreground">
            {total > 0 ? (
              <span className={effectiveImportIndices.length > 0 ? 'text-ok font-semibold' : 'text-wn font-semibold'}>
                {effectiveImportIndices.length > 0
                  ? `${effectiveImportIndices.length}/${total} công nhân sẽ được ${dupMode === 'update' ? 'thêm / cập nhật' : 'nhập'}`
                  : 'Không có dòng nào sẽ được nhập (tất cả bị trùng đang ở chế độ Bỏ qua)'}
              </span>
            ) : 'Chưa có file nào được chọn'}
          </p>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-secondary text-xs" disabled={importing}>Hủy</button>
            <button
              onClick={handleConfirm}
              disabled={!canConfirm || importing}
              className="btn-primary text-xs disabled:opacity-50"
            >
              <FileCheck size={14} />
              {importing ? 'Đang nhập...' : `Xác nhận nhập ${effectiveImportIndices.length > 0 ? `${effectiveImportIndices.length} công nhân` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Bulk Assign KTX Modal
function BulkAssignKtxModal({
  workers,
  onClose,
  onAssign,
}: {
  workers: Worker[];
  onClose: () => void;
  onAssign: (ids: string[], ktx: string) => Promise<void>;
}) {
  const { ktxNames } = useLiveStructure();
  const noKtxWorkers = useMemo(
    () =>
      workers.filter(
        w =>
          (!w.ktx || w.ktx.trim() === '') &&
          !w.ngayRaKTX &&
          !w.ghiChu?.includes('[Đã Check-out') &&
          !w.ghiChu?.includes('[CHECKOUT]')
      ),
    [workers]
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(noKtxWorkers.map(w => w.id)));
  const [targetKtx, setTargetKtx] = useState<string>(() => ktxNames[0] || '');
  const [assigning, setAssigning] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  useEffect(() => {
    if (ktxNames.length > 0 && (!targetKtx || !ktxNames.includes(targetKtx))) {
      setTargetKtx(ktxNames[0]);
    }
  }, [ktxNames, targetKtx]);

  const totalPages = Math.ceil(noKtxWorkers.length / PAGE_SIZE);
  const pageRows = noKtxWorkers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const toggleAll = () => {
    if (selectedIds.size === noKtxWorkers.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(noKtxWorkers.map(w => w.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAssign = async () => {
    if (selectedIds.size === 0) {
      toast.error('Chưa chọn công nhân nào.');
      return;
    }
    setAssigning(true);
    try {
      await onAssign(Array.from(selectedIds), targetKtx);
      toast.success(`Đã gán ${selectedIds.size} công nhân về ${targetKtx}`);
      onClose();
    } catch (err) {
      toast.error(`Lỗi: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    } finally {
      setAssigning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl border border-bdr3 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border flex-shrink-0">
          <div>
            <h2 className="text-base font-bold text-foreground flex items-center gap-2">
              <CheckSquare size={18} className="text-primary" />
              Gán nhanh KTX cho công nhân chưa có KTX
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">{noKtxWorkers.length} công nhân chưa được gán KTX</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors"><X size={16} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="p-4 rounded-xl border-2 border-primary/30 bg-primary/5">
            <p className="text-sm font-bold text-foreground mb-3">Gán về KTX:</p>
            <div className="flex gap-3 flex-wrap">
              {ktxNames.map(ktx => (
                <label key={ktx} className={`flex items-center gap-2 px-5 py-2.5 rounded-lg border-2 cursor-pointer transition-all font-bold text-sm ${targetKtx === ktx ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:border-primary/50'}`}>
                  <input type="radio" name="bulk-ktx" value={ktx} checked={targetKtx === ktx} onChange={() => setTargetKtx(ktx)} className="hidden" />
                  {ktx}
                </label>
              ))}
            </div>
          </div>

          {noKtxWorkers.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground">
              <CheckSquare size={40} className="mx-auto mb-3 opacity-30" />
              <p className="text-sm font-semibold">Tất cả công nhân đã có KTX!</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={selectedIds.size === noKtxWorkers.length && noKtxWorkers.length > 0}
                    onChange={toggleAll}
                    className="w-4 h-4 accent-primary rounded"
                  />
                  <span className="text-sm font-semibold text-foreground">Chọn tất cả ({noKtxWorkers.length} công nhân)</span>
                </label>
                <span className="text-xs text-muted-foreground">Đã chọn: {selectedIds.size}</span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="px-3 py-2 w-8"></th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">#</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Họ và Tên</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Mã NV</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Dãy</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Phòng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((w, i) => (
                      <tr key={w.id} className={`border-t border-border hover:bg-muted/20 ${selectedIds.has(w.id) ? 'bg-primary/5' : ''}`}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(w.id)}
                            onChange={() => toggleOne(w.id)}
                            className="w-4 h-4 accent-primary rounded"
                          />
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{(page - 1) * PAGE_SIZE + i + 1}</td>
                        <td className="px-3 py-2 font-medium text-foreground max-w-[180px] truncate">{w.hoVaTen}</td>
                        <td className="px-3 py-2 text-foreground">{w.maNV || '—'}</td>
                        <td className="px-3 py-2 text-foreground">{w.day || '—'}</td>
                        <td className="px-3 py-2 text-foreground">{w.phongSo || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-2">
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="p-1 rounded hover:bg-muted disabled:opacity-40"><ChevronLeft size={14} /></button>
                  <span className="text-xs text-muted-foreground">{page} / {totalPages}</span>
                  <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="p-1 rounded hover:bg-muted disabled:opacity-40"><ChevronRight size={14} /></button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center justify-between flex-shrink-0">
          <p className="text-xs text-muted-foreground">
            {selectedIds.size > 0 ? (
              <span className="text-primary font-semibold">Sẽ gán {selectedIds.size} công nhân → {targetKtx}</span>
            ) : 'Chưa chọn công nhân nào'}
          </p>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-secondary text-xs" disabled={assigning}>Hủy</button>
            <button
              onClick={handleAssign}
              disabled={selectedIds.size === 0 || assigning || noKtxWorkers.length === 0}
              className="btn-primary text-xs disabled:opacity-50"
            >
              <CheckSquare size={14} />
              {assigning ? 'Đang gán...' : `Gán ${selectedIds.size} công nhân về ${targetKtx}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// TamTru Export Modal (with 1-Click Batch Mark Registered after export)
function TamTruExportModal({
  workers,
  onClose,
  onOpenBatchUpdate,
  canWriteBlock,
  isAdmin,
}: {
  workers: Worker[];
  onClose: () => void;
  onOpenBatchUpdate: (ids: string[]) => void;
  canWriteBlock: (day: string, ktx?: string) => boolean;
  isAdmin: boolean;
}) {
  const { policy } = useOperations();
  const overdueDays = policy.tamTruOverdueDays;
  const [filter, setFilter] = useState<'unregistered' | 'overdue' | 'all'>('unregistered');
  const [template, setTemplate] = useState<'ct01_asm' | 'compact'>('ct01_asm');
  const [exportedUnregisteredIds, setExportedUnregisteredIds] = useState<string[]>([]);

  const unregisteredList = useMemo(
    () => workers.filter(w => w.tamTruStatus !== 'registered' && !w.ngayRaKTX),
    [workers]
  );
  const overdueList = useMemo(
    () =>
      unregisteredList.filter(w => {
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > overdueDays;
      }),
    [unregisteredList, overdueDays]
  );

  const targetList = filter === 'all' ? workers : filter === 'overdue' ? overdueList : unregisteredList;

  const defaultDocMeta = useMemo(() => inferDefaultTamTruDocMeta(targetList), [targetList]);
  const [includeFormalHeader, setIncludeFormalHeader] = useState(true);
  const [fromDate, setFromDate] = useState(() => inferDefaultTamTruDocMeta(workers).fromDate);
  const [toDate, setToDate] = useState(() => inferDefaultTamTruDocMeta(workers).toDate);
  const [stayLocation, setStayLocation] = useState(() => inferDefaultTamTruDocMeta(workers).location);
  const [customTitle, setCustomTitle] = useState('');
  const [userEditedMeta, setUserEditedMeta] = useState(false);

  useEffect(() => {
    if (!userEditedMeta) {
      setFromDate(defaultDocMeta.fromDate);
      setToDate(defaultDocMeta.toDate);
      setStayLocation(defaultDocMeta.location);
    }
  }, [defaultDocMeta, userEditedMeta]);

  const previewTitle = useMemo(
    () =>
      buildTamTruDocumentTitle({
        fromDate,
        toDate,
        location: stayLocation,
        customTitle,
      }),
    [fromDate, toDate, stayLocation, customTitle]
  );

  const missingLegalMetaCount = useMemo(
    () => targetList.filter(w => !w.cccd?.trim() || !w.hoKhauTinh?.trim() || !w.cccdNgayCap?.trim()).length,
    [targetList]
  );

  const handleExport = async () => {
    const data: Record<string, unknown>[] =
      template === 'ct01_asm'
        ? buildFullTamTruExportRows(targetList)
        : targetList.map((w, idx) => ({
            'STT': idx + 1,
            'Họ và tên': w.hoVaTen || '',
            'Mã NV': w.maNV || '',
            'Ngày sinh': normalizeToDDMMYYYY(w.ngaySinh),
            'Giới tính': w.gioiTinh || '',
            'Dân tộc': (w.danToc || '').trim() || 'Kinh',
            'Quốc tịch': (w.quocTich || '').trim() || 'Việt Nam',
            'Số CCCD / ĐDCN': w.cccd || w.soCCCD || '',
            'Số CMND cũ': w.cmndCu || '',
            'Ngày cấp CCCD': normalizeToDDMMYYYY(w.cccdNgayCap),
            'Có giá trị đến': normalizeToDDMMYYYY(w.cccdNgayHetHan),
            'Nơi cấp CCCD': w.cccdNoiCap || '',
            'Quê quán': w.queQuan || '',
            'Nơi thường trú (Hộ khẩu)': w.hoKhauTinh || '',
            'SĐT': w.soDienThoai || '',
            'KTX': w.ktx || '',
            'Dãy nhà': w.day || '',
            'Phòng': w.phongSo || '',
            'Giường': w.giuong || '',
            'Ngày vào KTX': normalizeToDDMMYYYY(w.ngayVaoKTX),
            'Trạng thái tạm trú': w.tamTruStatus === 'registered' ? 'Đã đăng ký' : 'Chưa đăng ký',
            'Ngày ĐK tạm trú': normalizeToDDMMYYYY(w.tamTruNgayDK),
            'Hạn tạm trú': normalizeToDDMMYYYY(w.tamTruHetHan),
          }));

    const vnDate = formatDateVN(nowVN()).replace(/\//g, '-');
    const suffix = filter === 'all' ? 'TatCa' : filter === 'overdue' ? `QuaHan${overdueDays}Ngay` : 'ChuaDangKy';
    const tplTag = template === 'ct01_asm' ? 'CT01_ASM' : 'RutGon';
    const fileName = `KTX_TamTru_${tplTag}_${suffix}_${vnDate}.xlsx`;

    if (includeFormalHeader) {
      const docOptions = buildTamTruExcelDocOptions(targetList, {
        includeFormalHeader: true,
        fromDate,
        toDate,
        location: stayLocation,
        customTitle,
      });
      if (!(await exportFormattedSheetToExcel(data, fileName, 'Tạm trú', docOptions))) return;
    } else {
      if (!(await exportToExcel(data, fileName, 'Tạm trú'))) return;
    }
    toast.success(`Đã xuất ${data.length} bản ghi tạm trú (${template === 'ct01_asm' ? 'Mẫu CT01/ASM' : 'Mẫu rút gọn'})`);

    const eligibleIds = targetList
      .filter(w => w.tamTruStatus !== 'registered' && (isAdmin || canWriteBlock(w.day, w.ktx)))
      .map(w => w.id);

    if (eligibleIds.length > 0) {
      setExportedUnregisteredIds(eligibleIds);
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm" onClick={onClose}>
      <div
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden sheet-enter-bottom"
        onClick={e => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-bdr2" />
        </div>
        <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-border shrink-0">
          <h2 className="text-base font-bold text-foreground">Xuất file Tạm Trú (Công An / DVC)</h2>
          <button onClick={onClose} className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors"><X size={16} /></button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
          {exportedUnregisteredIds.length > 0 ? (
            <div className="rounded-xl bg-okbg/30 border border-ok2/50 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 size={18} className="text-ok shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <p className="text-sm font-bold text-tx">Đã tải xong file Excel khai báo!</p>
                  <p className="text-xs text-mu leading-relaxed">
                    Nếu bạn <strong className="text-tx">chưa nộp Công an ngay</strong>, hãy bấm <strong>Để sau</strong>. Khi nào Công an duyệt xong, chỉ cần bấm nút <strong className="text-lnk">&quot;Cập nhật Tạm Trú&quot;</strong> trên thanh công cụ và tải ngược lại đúng file Excel này là hệ thống tự đối chiếu đánh dấu Đã ĐK cho cả đợt.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg border border-bdr2 bg-surf text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                >
                  Để sau (đợi duyệt)
                </button>
                <button
                  type="button"
                  onClick={() => onOpenBatchUpdate(exportedUnregisteredIds)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-ok2 hover:opacity-90 text-ok2-fg text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 size={13} />
                  <span>Cập nhật Đã ĐK ngay ({exportedUnregisteredIds.length})</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Template Selector */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">Mẫu file Excel:</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTemplate('ct01_asm')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      template === 'ct01_asm'
                        ? 'border-pri2 bg-bdg/60 text-tx'
                        : 'border-border hover:bg-muted/30 text-mu'
                    }`}
                  >
                    <p className="text-xs font-bold text-tx">Chuẩn CT01 / ASM (Đầy đủ)</p>
                    <p className="text-[10px] text-mu mt-0.5">Toàn bộ 33 cột CCCD, KTX &amp; tạm trú</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplate('compact')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      template === 'compact'
                        ? 'border-pri2 bg-bdg/60 text-tx'
                        : 'border-border hover:bg-muted/30 text-mu'
                    }`}
                  >
                    <p className="text-xs font-bold text-tx">Mẫu đối chiếu gọn</p>
                    <p className="text-[10px] text-mu mt-0.5">23 cột (đủ toàn bộ CCCD &amp; lưu trú)</p>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground">Chọn danh sách cần xuất (theo bộ lọc hiện tại):</p>
                <label className="flex items-center gap-3 p-2.5 rounded-xl border border-border cursor-pointer hover:bg-muted/30">
                  <input type="radio" name="tamtru-filter" value="unregistered" checked={filter === 'unregistered'} onChange={() => setFilter('unregistered')} className="accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">Chưa đăng ký tạm trú</p>
                    <p className="text-xs text-muted-foreground font-tabular">{unregisteredList.length} công nhân</p>
                  </div>
                </label>
                <label className="flex items-center gap-3 p-2.5 rounded-xl border border-border cursor-pointer hover:bg-muted/30">
                  <input type="radio" name="tamtru-filter" value="overdue" checked={filter === 'overdue'} onChange={() => setFilter('overdue')} className="accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-wn">Quá hạn &gt; {overdueDays} ngày chưa đăng ký</p>
                    <p className="text-xs text-muted-foreground font-tabular">{overdueList.length} công nhân ưu tiên nộp gấp</p>
                  </div>
                </label>
                <label className="flex items-center gap-3 p-2.5 rounded-xl border border-border cursor-pointer hover:bg-muted/30">
                  <input type="radio" name="tamtru-filter" value="all" checked={filter === 'all'} onChange={() => setFilter('all')} className="accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">Tất cả (theo bộ lọc)</p>
                    <p className="text-xs text-muted-foreground font-tabular">{workers.length} bản ghi</p>
                  </div>
                </label>
              </div>

              {/* Formal Header Title & 3-Party Signatures */}
              <div className="rounded-xl border border-bdr2 bg-act/30 p-3 space-y-2.5">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs font-bold text-tx">
                    Tiêu đề biểu mẫu &amp; Khung chữ ký trình ký
                  </span>
                  <input
                    type="checkbox"
                    checked={includeFormalHeader}
                    onChange={e => setIncludeFormalHeader(e.target.checked)}
                    className="accent-primary w-4 h-4 cursor-pointer"
                  />
                </label>

                {includeFormalHeader && (
                  <div className="space-y-2 pt-0.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-mu mb-0.5">Từ ngày</label>
                        <input
                          type="text"
                          value={fromDate}
                          onChange={e => { setFromDate(e.target.value); setUserEditedMeta(true); }}
                          placeholder="DD/MM/YYYY"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-mu mb-0.5">Đến ngày (để trống nếu không cần)</label>
                        <input
                          type="text"
                          value={toDate}
                          onChange={e => { setToDate(e.target.value); setUserEditedMeta(true); }}
                          placeholder="DD/MM/YYYY"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-mu mb-0.5">Địa điểm lưu trú (ở ...)</label>
                      <input
                        type="text"
                        value={stayLocation}
                        onChange={e => { setStayLocation(e.target.value); setUserEditedMeta(true); }}
                        placeholder="VD: KTX Phước Vĩnh Tây"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-mu mb-0.5">Tiêu đề tùy chỉnh (để trống để tự ghép)</label>
                      <input
                        type="text"
                        value={customTitle}
                        onChange={e => setCustomTitle(e.target.value)}
                        placeholder={previewTitle}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                      />
                    </div>

                    <div className="rounded-lg bg-surf border border-bdr px-3 py-2 space-y-1.5">
                      <p className="text-[10px] font-bold text-tx text-center leading-snug">
                        {previewTitle}
                      </p>
                      <div className="grid grid-cols-3 gap-1 pt-1 border-t border-bdr text-center">
                        {DEFAULT_TAM_TRU_SIGNATURES.map(sig => (
                          <div key={sig.title} className="text-[9px] font-bold text-mu leading-tight">
                            {sig.title}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {missingLegalMetaCount > 0 && targetList.length > 0 && (
                <div className="flex items-start gap-2 p-2.5 rounded-xl tint-wn border border-wn/35 text-[11px] text-wn">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>
                    Có <strong>{missingLegalMetaCount}/{targetList.length}</strong> người còn thiếu Ngày cấp CCCD hoặc Địa chỉ thường trú (vẫn xuất bình thường, nên bổ sung trước khi nộp DVC).
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {exportedUnregisteredIds.length === 0 && (
          <div className="px-5 py-3 border-t border-border flex justify-end gap-2 shrink-0">
            <button onClick={onClose} className="btn-secondary text-xs">Hủy</button>
            <button onClick={handleExport} disabled={targetList.length === 0} className="btn-primary text-xs disabled:opacity-50">
              <FileCheck size={14} />Xuất Excel ({targetList.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Delete All Confirm Modal
function DeleteAllConfirmModal({ onConfirm, onClose, loading }: { onConfirm: () => void; onClose: () => void; loading?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl w-full max-w-md border border-dgr/40 overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-dgr/25 tint-dgr">
          <div className="flex-shrink-0 w-10 h-10 rounded-xl craft-icon-rose flex items-center justify-center">
            <AlertCircle size={20} />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-dgr">CẢNH BÁO: Xóa toàn bộ dữ liệu</h2>
            <p className="text-xs text-mu">Hành động này không thể hoàn tác</p>
          </div>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-tx font-medium">
            Bạn có chắc chắn muốn xóa <span className="text-dgr font-bold">TOÀN BỘ</span> danh sách công nhân hiện tại không?
          </p>
          <div className="tint-dgr border border-dgr/35 rounded-xl p-3">
            <p className="text-xs text-dgr font-bold">Hành động này không thể hoàn tác!</p>
            <ul className="mt-1 text-xs text-mu space-y-0.5 list-disc list-inside">
              <li>Toàn bộ dữ liệu công nhân sẽ bị xóa vĩnh viễn</li>
              <li>Dữ liệu trên Supabase sẽ bị xóa hoàn toàn</li>
              <li>Bạn sẽ cần Import lại từ file Excel mới</li>
            </ul>
          </div>
        </div>
        <div className="px-5 py-3 border-t border-bdr flex justify-end gap-2">
          <button onClick={onClose} disabled={loading} className="btn-secondary text-sm">Hủy bỏ</button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white text-sm font-semibold transition-opacity disabled:opacity-60 cursor-pointer"
          >
            <Trash2 size={14} />
            {loading ? 'Đang xóa...' : 'Đồng ý xóa'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Bulk Delete by Filter Modal ───────────────────────────────────────────
function BulkDeleteByFilterModal({
  workers,
  onClose,
  onDelete,
}: {
  workers: Worker[];
  onClose: () => void;
  onDelete: (ids: string[]) => Promise<void>;
}) {
  const [filterType, setFilterType] = useState<'ktx' | 'day' | 'phong'>('ktx');
  const [selKtx, setSelKtx] = useState('');
  const [selDay, setSelDay] = useState('');
  const [selPhong, setSelPhong] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const ktxList = [...new Set(workers.map(w => w.ktx).filter(Boolean))].sort();
  const dayList = useMemo(() => {
    let base = selKtx ? workers.filter(w => w.ktx === selKtx) : workers;
    return [...new Set(base.map(w => w.day).filter(Boolean))].sort();
  }, [workers, selKtx]);
  const phongList = useMemo(() => {
    let base = workers;
    if (selKtx) base = base.filter(w => w.ktx === selKtx);
    if (selDay) base = base.filter(w => w.day === selDay);
    return [...new Set(base.map(w => w.phongSo).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
  }, [workers, selKtx, selDay]);

  const targetWorkers = useMemo(() => {
    let list = workers;
    if (filterType === 'ktx') {
      if (!selKtx) return [];
      list = list.filter(w => w.ktx === selKtx);
    } else if (filterType === 'day') {
      if (!selKtx || !selDay) return [];
      list = list.filter(w => w.ktx === selKtx && w.day === selDay);
    } else {
      if (!selKtx || !selDay || !selPhong) return [];
      list = list.filter(w => w.ktx === selKtx && w.day === selDay && w.phongSo === selPhong);
    }
    return list;
  }, [workers, filterType, selKtx, selDay, selPhong]);

  const handleDelete = async () => {
    if (targetWorkers.length === 0) return;
    setDeleting(true);
    try {
      await onDelete(targetWorkers.map(w => w.id));
      toast.success(`Đã xóa ${targetWorkers.length} công nhân`);
      onClose();
    } catch (err) {
      toast.error(`Lỗi xóa: ${err instanceof Error ? err.message : 'Không thể xóa'}`);
    } finally {
      setDeleting(false);
    }
  };

  const filterLabel = filterType === 'ktx' ? (selKtx ||'—')
    : filterType === 'day'
    ? `${selKtx || '—'} · ${selDay || '—'}`
    : `${selKtx || '—'} · ${selDay || '—'} · P.${selPhong || '—'}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl w-full max-w-lg border border-dgr/40 overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-dgr/25 tint-dgr">
          <div className="flex-shrink-0 w-10 h-10 rounded-xl craft-icon-rose flex items-center justify-center">
            <Trash2 size={20} />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-dgr">Xóa hàng loạt theo bộ lọc</h2>
            <p className="text-xs text-mu">Chỉ Admin mới có quyền thực hiện</p>
          </div>
          <button onClick={onClose} className="ml-auto p-2 rounded-lg text-mu hover:text-tx hover:bg-act"><X size={16} /></button>
        </div>

        <div className="p-5 space-y-4">
          {/* Filter type */}
          <div>
            <p className="text-sm font-semibold text-foreground mb-2">Xóa theo:</p>
            <div className="flex gap-2">
              {(['ktx', 'day', 'phong'] as const).map(t => (
                <button
                  key={t}
                  onClick={() => { setFilterType(t); setConfirmed(false); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${filterType === t ? 'bg-dgr text-white border-dgr' : 'bg-surf text-tx border-bdr hover:border-dgr/40'}`}
                >
                  {t === 'ktx' ? 'Theo KTX' : t === 'day' ? 'Theo Dãy' : 'Theo Phòng'}
                </button>
              ))}
            </div>
          </div>

          {/* Selectors */}
          <div className="flex flex-wrap gap-3">
            <div className="form-group min-w-[130px]">
              <label className="label-field">KTX <span className="text-dgr">*</span></label>
              <select value={selKtx} onChange={e => { setSelKtx(e.target.value); setSelDay(''); setSelPhong(''); setConfirmed(false); }} className="input-field">
                <option value="">Chọn KTX</option>
                {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            {(filterType === 'day' || filterType === 'phong') && (
              <div className="form-group min-w-[130px]">
                <label className="label-field">Dãy <span className="text-dgr">*</span></label>
                <select value={selDay} onChange={e => { setSelDay(e.target.value); setSelPhong(''); setConfirmed(false); }} className="input-field" disabled={!selKtx}>
                  <option value="">Chọn Dãy</option>
                  {dayList.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
            )}
            {filterType === 'phong' && (
              <div className="form-group min-w-[110px]">
                <label className="label-field">Phòng <span className="text-dgr">*</span></label>
                <select value={selPhong} onChange={e => { setSelPhong(e.target.value); setConfirmed(false); }} className="input-field" disabled={!selDay}>
                  <option value="">Chọn Phòng</option>
                  {phongList.map(p => <option key={p} value={p}>P.{p}</option>)}
                </select>
              </div>
            )}
          </div>

          {/* Preview count */}
          {targetWorkers.length > 0 && (
            <div className="p-3 rounded-xl tint-dgr border border-dgr/35">
              <p className="text-sm font-semibold text-dgr">
                Sẽ xóa <span className="text-xl font-bold font-tabular">{targetWorkers.length}</span> công nhân thuộc {filterLabel}
              </p>
              <p className="text-xs text-mu mt-1">⚠ Hành động này không thể hoàn tác!</p>
            </div>
          )}
          {targetWorkers.length === 0 && selKtx && (
            <p className="text-xs text-muted-foreground">Không có công nhân nào phù hợp với bộ lọc đã chọn.</p>
          )}

          {/* Confirm checkbox */}
          {targetWorkers.length > 0 && (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={e => setConfirmed(e.target.checked)}
                className="w-4 h-4 accent-red-600 rounded"
              />
              <span className="text-sm text-foreground">
                Tôi xác nhận muốn xóa <strong>{targetWorkers.length}</strong> công nhân thuộc <strong>{filterLabel}</strong>
              </span>
            </label>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex justify-end gap-2">
          <button onClick={onClose} disabled={deleting} className="btn-secondary text-sm">Hủy</button>
          <button
            onClick={handleDelete}
            disabled={!confirmed || targetWorkers.length === 0 || deleting}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white text-sm font-semibold transition-opacity disabled:opacity-50 cursor-pointer"
          >
            <Trash2 size={14} />
            {deleting ? 'Đang xóa...' : `Xóa ${targetWorkers.length} công nhân`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Bulk Transfer Workers Modal (Room / Building / Battalion) ───────────────
function BulkTransferWorkersModal({
  selectedWorkers,
  allWorkers,
  roomCapacities,
  onClose,
  onTransfer,
  isAdmin,
  canWriteBlock,
}: {
  selectedWorkers: Worker[];
  allWorkers: Worker[];
  roomCapacities: RoomCapacityMap;
  onClose: () => void;
  onTransfer: (target: {
    ktx: string;
    day: string;
    phongSo: string;
    tieuDoanMode: 'keep' | 'clear' | 'set';
    tieuDoan: string;
  }) => Promise<void>;
  isAdmin: boolean;
  canWriteBlock: (day: string, ktx?: string) => boolean;
}) {
  const { ktxGroups, ktxNames, visible } = useLiveStructure();

  const ktxOptions = useMemo(() => {
    const set = new Set<string>(ktxNames);
    allWorkers.forEach(w => { if (w.ktx?.trim()) set.add(w.ktx.trim()); });
    return [...set].filter(visible).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [ktxNames, allWorkers, visible]);

  const authorizedSelected = useMemo(
    () => selectedWorkers.filter(w => isAdmin || canWriteBlock(w.day, w.ktx)),
    [selectedWorkers, isAdmin, canWriteBlock]
  );
  const skippedCount = selectedWorkers.length - authorizedSelected.length;

  const [targetKtx, setTargetKtx] = useState<string>(() => ktxOptions[0] || 'KTX Phước Vĩnh Tây');
  const [targetDay, setTargetDay] = useState<string>('');
  const [targetRoom, setTargetRoom] = useState<string>('');
  const [tieuDoanMode, setTieuDoanMode] = useState<'keep' | 'clear' | 'set'>('keep');
  const [targetTieuDoan, setTargetTieuDoan] = useState<string>('8');
  const [submitting, setSubmitting] = useState(false);

  const dayOptions = useMemo(() => {
    const set = new Set<string>();
    const group = ktxGroups.find(g => g.ktx === targetKtx);
    if (group) {
      group.blocks.forEach(b => {
        const d = b.includes(' - ') ? b.split(' - ').slice(1).join(' - ').trim() : b;
        if (d) set.add(d);
      });
    }
    allWorkers.forEach(w => {
      if (w.ktx === targetKtx && w.day?.trim()) set.add(w.day.trim());
    });
    return [...set]
      .filter(d => isAdmin || canWriteBlock(d, targetKtx))
      .sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [ktxGroups, allWorkers, targetKtx, isAdmin, canWriteBlock]);

  useEffect(() => {
    if (dayOptions.length > 0 && (!targetDay || !dayOptions.includes(targetDay))) {
      setTargetDay(dayOptions[0]);
    }
  }, [dayOptions, targetDay]);

  const roomOptions = useMemo(() => {
    const set = new Set<string>();
    allWorkers.forEach(w => {
      if (w.ktx === targetKtx && w.day === targetDay && w.phongSo?.trim()) {
        set.add(w.phongSo.trim());
      }
    });
    return [...set].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [allWorkers, targetKtx, targetDay]);

  const currentTargetCount = useMemo(() => {
    if (!targetKtx || !targetDay || !targetRoom.trim()) return 0;
    const normR = normalizePhong(targetRoom.trim());
    const authIds = new Set(authorizedSelected.map(w => w.id));
    return allWorkers.filter(
      w =>
        !authIds.has(w.id) &&
        w.ktx === targetKtx &&
        w.day === targetDay &&
        normalizePhong(w.phongSo) === normR
    ).length;
  }, [allWorkers, authorizedSelected, targetKtx, targetDay, targetRoom]);

  const targetCapacity = useMemo(() => {
    if (!targetKtx || !targetDay || !targetRoom.trim()) return DEFAULT_ROOM_CAPACITY;
    return resolveRoomCapacity(roomCapacities, targetKtx, targetDay, targetRoom.trim(), DEFAULT_ROOM_CAPACITY);
  }, [roomCapacities, targetKtx, targetDay, targetRoom]);

  const projectedCount = currentTargetCount + authorizedSelected.length;
  const targetAuthorized = isAdmin || (targetDay.trim() ? canWriteBlock(targetDay.trim(), targetKtx.trim()) : false);
  const canSubmit =
    authorizedSelected.length > 0 &&
    Boolean(targetKtx.trim() && targetDay.trim() && targetRoom.trim()) &&
    targetAuthorized &&
    !submitting;

  const handleConfirm = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onTransfer({
        ktx: targetKtx.trim(),
        day: targetDay.trim(),
        phongSo: targetRoom.trim(),
        tieuDoanMode,
        tieuDoan: targetTieuDoan.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 fade-in">
      <div className="modal-enter bg-card border border-border rounded-2xl shadow-modal w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/30">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-bdg border border-bdr2 flex items-center justify-center text-lnk">
              <ArrowRightLeft size={17} />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground">Chuyển phòng / Dãy / Tiểu đoàn hàng loạt</h2>
              <p className="text-xs text-muted-foreground">Áp dụng cho {selectedWorkers.length} công nhân đã chọn</p>
            </div>
          </div>
          <button onClick={onClose} disabled={submitting} className="p-2 rounded-lg hover:bg-muted text-muted-foreground">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {skippedCount > 0 && (
            <div className="p-3 rounded-xl tint-wn border border-wn text-xs text-wn">
              Có <strong>{skippedCount}</strong> công nhân thuộc khu vực ngoài phạm vi phụ trách sẽ được bỏ qua. Chỉ chuyển <strong>{authorizedSelected.length}</strong> công nhân hợp lệ.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">KTX đích *</label>
              <select
                value={targetKtx}
                onChange={e => { setTargetKtx(e.target.value); setTargetDay(''); }}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
              >
                {ktxOptions.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Dãy đích *</label>
              {dayOptions.length > 0 ? (
                <select
                  value={targetDay}
                  onChange={e => setTargetDay(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
                >
                  {dayOptions.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              ) : (
                <input
                  value={targetDay}
                  onChange={e => setTargetDay(e.target.value)}
                  placeholder="VD: Dãy 1"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
                />
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1">Phòng đích * (chọn nhanh hoặc nhập tên phòng)</label>
            <input
              list="bulk-transfer-room-list"
              value={targetRoom}
              onChange={e => setTargetRoom(e.target.value)}
              placeholder="VD: Phòng 1 hoặc 1"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
            />
            <datalist id="bulk-transfer-room-list">
              {roomOptions.map(r => <option key={r} value={r} />)}
            </datalist>
          </div>

          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1">Tiểu đoàn</label>
            <div className="grid grid-cols-3 gap-2">
              {([
                { value: 'keep', label: 'Giữ nguyên' },
                { value: 'set', label: 'Gán TĐ mới' },
                { value: 'clear', label: 'Xóa TĐ' },
              ] as const).map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTieuDoanMode(opt.value)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors ${
                    tieuDoanMode === opt.value
                      ? 'bg-bdg text-lnk border-bdr2'
                      : 'bg-background text-muted-foreground border-border hover:bg-muted/40'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {tieuDoanMode === 'set' && (
              <input
                value={targetTieuDoan}
                onChange={e => setTargetTieuDoan(e.target.value)}
                placeholder="VD: 8, 111, 113..."
                className="mt-2 w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
              />
            )}
          </div>

          {targetRoom.trim() && targetDay.trim() && (
            <div className={`p-3 rounded-xl border text-xs space-y-1 ${
              projectedCount > targetCapacity
                ? 'tint-wn border-wn text-wn'
                : 'bg-muted/40 border-border text-muted-foreground'
            }`}>
              <p>
                Phòng đích <strong className="text-foreground">{targetKtx} · {targetDay} · {targetRoom}</strong> hiện có{' '}
                <strong className="text-foreground font-tabular">{currentTargetCount}</strong> người → sau khi chuyển:{' '}
                <strong className="font-tabular">{projectedCount}/{targetCapacity}</strong> người.
              </p>
              {projectedCount > targetCapacity && (
                <p className="font-semibold">⚠ Sẽ vượt định mức giường của phòng ({targetCapacity} người) — hệ thống vẫn cho phép lưu.</p>
              )}
              <p className="opacity-80">Giường cũ của các công nhân được chuyển sẽ tự động được giải phóng.</p>
            </div>
          )}

          {!targetAuthorized && targetDay.trim() && (
            <p className="text-xs text-dgr font-medium">Bạn không có quyền ghi vào {targetKtx} - {targetDay}.</p>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex justify-end gap-2 bg-muted/20">
          <button type="button" onClick={onClose} disabled={submitting} className="btn-secondary text-xs">Hủy</button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canSubmit}
            className="btn-primary text-xs disabled:opacity-50"
          >
            <ArrowRightLeft size={13} />
            {submitting ? 'Đang chuyển...' : `Chuyển ${authorizedSelected.length} công nhân`}
          </button>
        </div>
      </div>
    </div>
  );
}

export function WorkerManagementClient() {
  const { workers, loading, addWorker, updateWorker, deleteWorkers, deleteAllWorkers, importWorkers, updateTamTruStatus, bulkUpdateKtx, bulkUpdateWorkers, bulkUpdateAddresses, refreshWorkers } = useWorkers();
  const searchParams = useSearchParams();
  const [hubTab, setHubTab] = useState<'residents' | 'tam_tru' | 'teams'>(() => {
    const t = searchParams?.get('tab');
    if (t === 'tam_tru' || t === 'teams') return t;
    return 'residents';
  });
  const [tamTruCardFilter, setTamTruCardFilter] = useState<TamTruCardFilterType>(() => {
    if (searchParams?.get('overdue') === '1') return 'overdue3';
    return 'all';
  });
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [sortKey, setSortKey] = useState<keyof Worker>('stt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [viewingWorker, setViewingWorker] = useState<Worker | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showQuickReentry, setShowQuickReentry] = useState(false);
  const [reentryPrefill, setReentryPrefill] = useState<Partial<Worker> | null>(null);
  const [stayReview,setStayReview]=useState(()=>searchParams.get('stayReview')==='1');
  const [showImport, setShowImport] = useState(false);
  const [showTamTruExport, setShowTamTruExport] = useState(false);
  const [tamTruBatchState, setTamTruBatchState] = useState<{
    open: boolean;
    targetIds: string[];
    initialTab: 'selected' | 'reconcile';
  }>({ open: false, targetIds: [], initialTab: 'reconcile' });
  const [showDataHygiene, setShowDataHygiene] = useState(false);
  const [showAddressStandardize, setShowAddressStandardize] = useState(false);
  const [quickChip, setQuickChip] = useState<'none' | 'overdue_tamtru' | 'missing_cccd_phone' | 'entered_today' | 'no_bed'>('none');
  const [tablePrefs, setTablePrefs] = useState<WorkerTablePrefs>(DEFAULT_WORKER_TABLE_PREFS);
  const [savedViews, setSavedViews] = useState<SavedWorkerView[]>([]);
  const [showColumnPopover, setShowColumnPopover] = useState(false);
  const [showSaveViewInput, setShowSaveViewInput] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const columnPopoverRef = useRef<HTMLDivElement>(null);
  const [showBulkAssignKtx, setShowBulkAssignKtx] = useState(false);
  const [showBulkTransfer, setShowBulkTransfer] = useState(false);
  const [showBulkDeleteFilter, setShowBulkDeleteFilter] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Worker | Worker[] | null>(null);
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [deleteAllLoading, setDeleteAllLoading] = useState(false);

  const { currentUser, canDeleteSingle, canBulkDelete, canDeleteAll, isAdmin, canWriteBlock, preferences, updatePreferences } = useAuth();
  const { addLog } = useAudit();
  const { policy, selectedKtxScope } = useOperations();
  const hydratedCloudPrefsUserRef = useRef<string | null>(null);
  const addressNeedsReviewCount = useMemo(() => {
    const scopeLower = (selectedKtxScope || 'all').trim().toLowerCase();
    let count = 0;
    for (const w of workers) {
      if ((w.ngayRaKTX || '').trim()) continue;
      if (scopeLower !== 'all' && scopeLower !== '' && (w.ktx || '').trim().toLowerCase() !== scopeLower) continue;
      if ((w.hoKhauMoi || '').trim()) continue;
      if (analyzeVietnameseAddress(w.hoKhauTinh).needsReview) count++;
    }
    return count;
  }, [workers, selectedKtxScope]);
  const [compactTableView, setCompactTableView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem('ktx_worker_table_compact_v1') !== '0';
  });
  const toggleCompactTableView = useCallback((next: boolean) => {
    setCompactTableView(next);
    try {
      localStorage.setItem('ktx_worker_table_compact_v1', next ? '1' : '0');
    } catch {}
    void updatePreferences({ workerTableCompact: next });
  }, [updatePreferences]);
  const prevGlobalKtxRef = useRef<string | null>(null);
  const [roomCapacities, setRoomCapacities] = useState<RoomCapacityMap>(() => getCachedData<RoomCapacityMap>(CACHE_KEYS.BEDS_CAPACITIES) ?? {});
  const [facilitiesCatalog, setFacilitiesCatalog] = useState<FacilityItem[]>(() => getCachedData<FacilityItem[]>(CACHE_KEYS.BEDS_FACILITIES) ?? []);
  const [showBatchSmartAssign, setShowBatchSmartAssign] = useState(false);
  const [applyingSmartAssign, setApplyingSmartAssign] = useState(false);
  const [batchReconcileTab, setBatchReconcileTab] = useState<'batch-checkout' | 'reconcile' | null>(() => {
    const act = searchParams?.get('action');
    if (act === 'batch-checkout') return 'batch-checkout';
    if (act === 'reconcile') return 'reconcile';
    return null;
  });
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement>(null);
  const [excelMenuOpen, setExcelMenuOpen] = useState(false);
  const excelMenuRef = useRef<HTMLDivElement>(null);
  const [bulkToolsMenuOpen, setBulkToolsMenuOpen] = useState(false);
  const bulkToolsMenuRef = useRef<HTMLDivElement>(null);
  const [disciplineIndex, setDisciplineIndex] = useState<DisciplineLookupIndex | null>(null);

  useEffect(() => {
    setTablePrefs(loadWorkerTablePrefs());
    setSavedViews(loadSavedWorkerViews());
    let active = true;
    fetchDisciplineSummaryIndex()
      .then(idx => {
        if (active) setDisciplineIndex(idx);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Hydrate cloud-synced table prefs & saved views once per logged-in user
  useEffect(() => {
    if (!currentUser?.id || hydratedCloudPrefsUserRef.current === currentUser.id) return;
    if (!preferences || Object.keys(preferences).length === 0) return;
    hydratedCloudPrefsUserRef.current = currentUser.id;
    if (typeof preferences.workerTableCompact === 'boolean') {
      setCompactTableView(preferences.workerTableCompact);
    }
    if (preferences.workerTableDensity || Array.isArray(preferences.workerTableHiddenColumns)) {
      const mergedPrefs: WorkerTablePrefs = {
        density: preferences.workerTableDensity || DEFAULT_WORKER_TABLE_PREFS.density,
        hiddenColumns: (preferences.workerTableHiddenColumns as WorkerTableColumnKey[]) || DEFAULT_WORKER_TABLE_PREFS.hiddenColumns,
      };
      setTablePrefs(mergedPrefs);
      saveWorkerTablePrefs(mergedPrefs);
    }
    if (Array.isArray(preferences.savedWorkerViews) && preferences.savedWorkerViews.length > 0) {
      const hydratedViews = preferences.savedWorkerViews as unknown as SavedWorkerView[];
      setSavedViews(hydratedViews);
      saveSavedWorkerViews(hydratedViews);
    }
  }, [currentUser?.id, preferences]);

  useEffect(() => {
    if (!showColumnPopover) return;
    const handleOutside = (e: MouseEvent) => {
      if (columnPopoverRef.current && !columnPopoverRef.current.contains(e.target as Node)) {
        setShowColumnPopover(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showColumnPopover]);

  useEffect(() => {
    if (!excelMenuOpen && !bulkToolsMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (excelMenuOpen && excelMenuRef.current && !excelMenuRef.current.contains(target)) {
        setExcelMenuOpen(false);
      }
      if (bulkToolsMenuOpen && bulkToolsMenuRef.current && !bulkToolsMenuRef.current.contains(target)) {
        setBulkToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [excelMenuOpen, bulkToolsMenuOpen]);

  useEffect(() => {
    let active = true;
    const loadCapacities = () => {
      fetchRoomCapacities()
        .then(map => {
          if (active) {
            setCachedData(CACHE_KEYS.BEDS_CAPACITIES, map);
            setRoomCapacities(map);
          }
        })
        .catch(() => {});
      fetchFacilitiesList(false)
        .then(list => {
          if (active && list) {
            setCachedData(CACHE_KEYS.BEDS_FACILITIES, list);
            setFacilitiesCatalog(list);
          }
        })
        .catch(() => {});
    };
    loadCapacities();
    if (typeof window !== 'undefined') {
      window.addEventListener('ktx_facilities_updated', loadCapacities);
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('ktx_facilities_updated', loadCapacities);
      }
    };
  }, []);

  // Audit logging must never interrupt the primary operation.
  const writeAuditLog = useCallback((actionType: 'CREATE' | 'UPDATE' | 'DELETE' | 'IMPORT', details: string) => {
    try {
      const performerEmail = currentUser?.email ?? 'unknown';
      const timestamp = formatDateVN(nowVN());
      addLog(performerEmail, actionType, `[${timestamp}] ${details}`);
    } catch {
      // Logging failure is intentionally ignored so the user operation succeeds.
    }
  }, [addLog, currentUser]);

  // Handle URL filter params from dashboard / operational alerts / Command Palette & URL reload
  const lastSyncedQsRef = useRef<string | null>(null);
  const urlHydratedRef = useRef(false);

  useEffect(() => {
    const rawQs = searchParams?.toString() || '';
    if (lastSyncedQsRef.current !== null && rawQs === lastSyncedQsRef.current) {
      return;
    }

    const filterParam = searchParams?.get('filter');
    const ktxParam = searchParams?.get('ktx');
    const buildingParam = searchParams?.get('building');
    const roomParam = searchParams?.get('room');
    const platoonParam = searchParams?.get('platoon');
    const toTruongParam = searchParams?.get('toTruong');
    const provinceParam = searchParams?.get('province');
    const tamTruParam = searchParams?.get('tamTru');
    const searchParam = searchParams?.get('search');
    const pageParam = searchParams?.get('page');

    const hasAnyFilterParam = Boolean(
      filterParam ||
      ktxParam ||
      buildingParam ||
      roomParam ||
      platoonParam ||
      toTruongParam ||
      provinceParam ||
      tamTruParam ||
      searchParam ||
      pageParam
    );

    if (hasAnyFilterParam || urlHydratedRef.current) {
      setFilters({
        ...DEFAULT_FILTERS,
        ...(filterParam === 'missing_room' || filterParam === 'no_room'
          ? { profileStatus: 'no_room' }
          : filterParam === 'missing_cccd_sdt' || filterParam === 'full'
          ? { profileStatus: filterParam }
          : {}),
        ...(ktxParam ? { ktx: ktxParam } : {}),
        ...(buildingParam ? { building: buildingParam } : {}),
        ...(roomParam ? { room: roomParam } : {}),
        ...(platoonParam ? { platoon: platoonParam } : {}),
        ...(toTruongParam ? { toTruong: toTruongParam } : {}),
        ...(provinceParam ? { province: provinceParam } : {}),
        ...(tamTruParam === 'registered' || tamTruParam === 'unregistered' || tamTruParam === 'overdue'
          ? { tamTruStatus: tamTruParam }
          : {}),
        ...(searchParam ? { search: searchParam } : {}),
      });
      const parsedPage = pageParam ? parseInt(pageParam, 10) : 1;
      setPage(Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1);
    }
    urlHydratedRef.current = true;
    lastSyncedQsRef.current = rawQs;
  }, [searchParams]);

  // Sync current filters & page back to URL cleanly without triggering Next navigation reload
  useEffect(() => {
    if (!urlHydratedRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (hubTab !== 'residents') params.set('tab', hubTab);
    if (hubTab === 'tam_tru' && searchParams?.get('overdue') === '1') params.set('overdue', '1');
    const viewParam = searchParams?.get('view');
    if (viewParam) params.set('view', viewParam);
    if (filters.search) params.set('search', filters.search);
    if (filters.ktx) params.set('ktx', filters.ktx);
    if (filters.building) params.set('building', filters.building);
    if (filters.room) params.set('room', filters.room);
    if (filters.platoon) params.set('platoon', filters.platoon);
    if (filters.profileStatus) params.set('filter', filters.profileStatus);
    if (filters.toTruong) params.set('toTruong', filters.toTruong);
    if (filters.province) params.set('province', filters.province);
    if (filters.tamTruStatus) params.set('tamTru', filters.tamTruStatus);
    if (page > 1) params.set('page', String(page));

    const nextQs = params.toString();
    if (nextQs === lastSyncedQsRef.current) return;
    lastSyncedQsRef.current = nextQs;
    const nextUrl = nextQs ? `${window.location.pathname}?${nextQs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  }, [filters, page, searchParams, hubTab]);

  // Keep hubTab synced with ?tab= deep links
  useEffect(() => {
    const t = searchParams?.get('tab');
    if (t === 'tam_tru' || t === 'teams') {
      setHubTab(t);
    } else if (t === 'residents') {
      setHubTab('residents');
    }
  }, [searchParams]);

  // Open WorkerDetailModal directly once per ?view=workerId param from CommandPalette
  const lastHandledViewRef = useRef<string | null>(null);
  useEffect(() => {
    const viewId = searchParams?.get('view');
    if (!viewId) {
      lastHandledViewRef.current = null;
      return;
    }
    if (lastHandledViewRef.current === viewId || workers.length === 0) return;
    const match = workers.find(w => w.id === viewId);
    if (match) {
      lastHandledViewRef.current = viewId;
      setViewingWorker(match);
    }
  }, [searchParams, workers]);

  // Handle CommandPalette quick operational shortcuts (?quick=..., ?open=..., ?action=...)
  useEffect(() => {
    const quickParam = searchParams?.get('quick');
    if (quickParam === 'overdue_tamtru') {
      setQuickChip('overdue_tamtru');
      setPage(1);
    } else if (quickParam === 'missing_info' || quickParam === 'missing_cccd_phone') {
      setQuickChip('missing_cccd_phone');
      setPage(1);
    } else if (quickParam === 'no_bed') {
      setQuickChip('no_bed');
      setPage(1);
    } else if (quickParam === 'today' || quickParam === 'entered_today') {
      setQuickChip('entered_today');
      setPage(1);
    }

    const openParam = searchParams?.get('open');
    if (openParam === 'hygiene') {
      setShowDataHygiene(true);
    } else if (openParam === 'reentry') {
      setShowQuickReentry(true);
    }

    const actParam = searchParams?.get('action');
    if (actParam === 'batch-checkout' || actParam === 'reconcile') {
      setBatchReconcileTab(actParam);
    } else if (actParam === 'add') {
      setReentryPrefill(null);
      setShowAddModal(true);
    }
  }, [searchParams]);

  // Sync GlobalTopBar KTX Scope with worker table filter
  useEffect(() => {
    const hasExplicitUrlKtx = Boolean(searchParams?.get('ktx'));
    if (prevGlobalKtxRef.current === null) {
      prevGlobalKtxRef.current = selectedKtxScope;
      if (!hasExplicitUrlKtx && selectedKtxScope && selectedKtxScope !== 'all') {
        setFilters(prev => (prev.ktx === selectedKtxScope ? prev : { ...prev, ktx: selectedKtxScope, building: '', room: '', toTruong: '' }));
      }
      return;
    }
    if (prevGlobalKtxRef.current !== selectedKtxScope) {
      prevGlobalKtxRef.current = selectedKtxScope;
      const nextKtx = selectedKtxScope === 'all' ? '' : selectedKtxScope;
      setFilters(prev => (prev.ktx === nextKtx ? prev : { ...prev, ktx: nextKtx, building: '', room: '', toTruong: '' }));
      setPage(1);
    }
  }, [selectedKtxScope, searchParams]);

  const hiddenColumnsSet = useMemo(() => new Set<string>(tablePrefs.hiddenColumns), [tablePrefs.hiddenColumns]);

  const toggleTableColumn = useCallback((col: WorkerTableColumnKey) => {
    setTablePrefs(prev => {
      const exists = prev.hiddenColumns.includes(col);
      const hiddenColumns = exists
        ? prev.hiddenColumns.filter(c => c !== col)
        : [...prev.hiddenColumns, col];
      const next: WorkerTablePrefs = { ...prev, hiddenColumns };
      saveWorkerTablePrefs(next);
      void updatePreferences({ workerTableHiddenColumns: hiddenColumns });
      return next;
    });
  }, [updatePreferences]);

  const updateTableDensity = useCallback((density: WorkerTableDensity) => {
    setTablePrefs(prev => {
      const next: WorkerTablePrefs = { ...prev, density };
      saveWorkerTablePrefs(next);
      void updatePreferences({ workerTableDensity: density });
      return next;
    });
  }, [updatePreferences]);

  const resetTablePrefs = useCallback(() => {
    saveWorkerTablePrefs(DEFAULT_WORKER_TABLE_PREFS);
    setTablePrefs(DEFAULT_WORKER_TABLE_PREFS);
    void updatePreferences({
      workerTableDensity: DEFAULT_WORKER_TABLE_PREFS.density,
      workerTableHiddenColumns: DEFAULT_WORKER_TABLE_PREFS.hiddenColumns,
    });
    toast.info('Đã khôi phục cấu hình cột & mật độ mặc định');
  }, [updatePreferences]);

  const handleSaveCurrentView = useCallback(() => {
    const trimmed = newViewName.trim();
    if (!trimmed) {
      toast.warning('Nhập tên bộ lọc muốn lưu');
      return;
    }
    const mappedChip: SavedWorkerView['quickChip'] =
      quickChip === 'missing_cccd_phone'
        ? 'missing_info'
        : quickChip === 'entered_today'
        ? 'today'
        : quickChip;
    const entry: SavedWorkerView = {
      id: `view-${Date.now()}`,
      name: trimmed,
      filters: { ...filters },
      quickChip: mappedChip,
      createdAt: Date.now(),
    };
    setSavedViews(prev => {
      const next = [entry, ...prev.filter(v => v.name.toLowerCase() !== trimmed.toLowerCase())].slice(0, 12);
      saveSavedWorkerViews(next);
      void updatePreferences({ savedWorkerViews: next as unknown as NonNullable<typeof preferences.savedWorkerViews> });
      return next;
    });
    setNewViewName('');
    setShowSaveViewInput(false);
    toast.success(`Đã lưu bộ lọc "${trimmed}" (đồng bộ theo tài khoản)`);
  }, [newViewName, filters, quickChip, updatePreferences, preferences]);

  const handleApplySavedView = useCallback((view: SavedWorkerView) => {
    setFilters({ ...DEFAULT_FILTERS, ...view.filters });
    const mappedChip =
      view.quickChip === 'missing_info'
        ? 'missing_cccd_phone'
        : view.quickChip === 'today'
        ? 'entered_today'
        : view.quickChip;
    setQuickChip(mappedChip);
    setPage(1);
    toast.info(`Đã áp dụng bộ lọc "${view.name}"`);
  }, []);

  const handleDeleteSavedView = useCallback((id: string) => {
    setSavedViews(prev => {
      const next = prev.filter(v => v.id !== id);
      saveSavedWorkerViews(next);
      void updatePreferences({ savedWorkerViews: next as unknown as NonNullable<typeof preferences.savedWorkerViews> });
      return next;
    });
  }, [updatePreferences, preferences]);

  const noKtxCount = useMemo(
    () =>
      workers.filter(
        w =>
          (!w.ktx || w.ktx.trim() === '') &&
          !w.ngayRaKTX &&
          !w.ghiChu?.includes('[Đã Check-out') &&
          !w.ghiChu?.includes('[CHECKOUT]')
      ).length,
    [workers]
  );

  const searchIndexById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workers) {
      map.set(
        w.id,
        removeAccents(
          `${w.hoVaTen || ''} ${w.maNV || ''} ${w.cccd || ''} ${w.soDienThoai || ''} ${w.toTruong || ''} ${w.day || ''} ${w.phongSo || ''} ${w.hoKhauTinh || ''}`
        )
      );
    }
    return map;
  }, [workers]);

  const deferredSearch = useDeferredValue(filters.search);

  const {visible:hubVisible,zones:reviewZones,preview:reviewHidden,loading:reviewLoading}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  const filtered = useMemo(() => {
    let list = workers.filter(w=>hubVisible(w.ktx));
    const s = removeAccents(deferredSearch);
    if (s) {
      list = list.filter(w => (searchIndexById.get(w.id) || '').includes(s));
    }
    if (filters.ktx) list = list.filter(w => w.ktx === filters.ktx);
    if (filters.building) list = list.filter(w => w.day === filters.building);
    if (filters.room) {
      const normR = normalizePhong(filters.room);
      list = list.filter(w => w.phongSo === filters.room || normalizePhong(w.phongSo) === normR);
    }
    if (filters.platoon === '__none__') list = list.filter(w => !w.tieuDoan);
    else if (filters.platoon) list = list.filter(w => w.tieuDoan === filters.platoon);
    if (filters.profileStatus) list = list.filter(w => getProfileStatus(w) === filters.profileStatus);
    // Tổ Trưởng filter: exact match or accent-insensitive match
    if (filters.toTruong) {
      const target = removeAccents(filters.toTruong);
      list = list.filter(w => removeAccents(w.toTruong || '') === target || removeAccents(w.toTruong || '').includes(target));
    }
    if (filters.province) {
      const targetProv = removeAccents(filters.province);
      list = list.filter(w => removeAccents(w.hoKhauTinh || '').includes(targetProv));
    }
    if (filters.tamTruStatus === 'overdue') {
      list = list.filter(w => {
        if ((w.tamTruStatus || 'unregistered') === 'registered') return false;
        if (w.ngayRaKTX || w.ghiChu?.includes('[Đã Check-out') || w.ghiChu?.includes('[CHECKOUT]')) return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > policy.tamTruOverdueDays;
      });
    } else if (filters.tamTruStatus) {
      list = list.filter(w => (w.tamTruStatus || 'unregistered') === filters.tamTruStatus);
    }
    if (hubTab === 'tam_tru' && tamTruCardFilter === 'overdue3') {
      list = list.filter(w => {
        if (w.ngayRaKTX || (w.tamTruStatus || 'unregistered') === 'registered') return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > policy.tamTruOverdueDays;
      });
    } else if (hubTab === 'tam_tru' && (tamTruCardFilter === 'expiring' || tamTruCardFilter === 'expired')) {
      list = list.filter(w => {
        if (w.ngayRaKTX || w.tamTruStatus !== 'registered') return false;
        return getDateExpiryStatus(w.tamTruHetHan, 15).state === tamTruCardFilter;
      });
    }

    // 1-Tap Quick Smart Filter Chips
    if (quickChip === 'overdue_tamtru') {
      list = list.filter(w => {
        if ((w.tamTruStatus || 'unregistered') === 'registered' || w.ngayRaKTX) return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > policy.tamTruOverdueDays;
      });
    } else if (quickChip === 'missing_cccd_phone') {
      list = list.filter(w => {
        if (w.ngayRaKTX) return false;
        const cccdLen = (w.cccd || '').replace(/\D/g, '').length;
        const phoneLen = (w.soDienThoai || '').replace(/\D/g, '').length;
        return cccdLen < 9 || phoneLen < 9;
      });
    } else if (quickChip === 'entered_today') {
      list = list.filter(w => {
        if (w.ngayRaKTX) return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days === 0;
      });
    } else if (quickChip === 'no_bed') {
      list = list.filter(w => isActiveResident(w) && !(w.giuong || '').trim());
    }

    list.sort((a, b) => {
      if (sortKey === 'stt') {
        const cmp = Number(a.stt ?? 0) - Number(b.stt ?? 0);
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const av = String(a[sortKey] ?? '');
      const bv = String(b[sortKey] ?? '');
      const cmp = av.localeCompare(bv, 'vi', { numeric: true, sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [hubVisible,workers, searchIndexById, deferredSearch, filters.ktx, filters.building, filters.room, filters.platoon, filters.profileStatus, filters.toTruong, filters.province, filters.tamTruStatus, quickChip, sortKey, sortDir, hubTab, tamTruCardFilter, policy.tamTruOverdueDays]);

  const hygieneStats = useMemo(
    () => analyzeWorkerHygiene(workers, policy.tamTruOverdueDays),
    [workers, policy.tamTruOverdueDays]
  );
  const enteredTodayCount = useMemo(
    () => workers.filter(w => isActiveResident(w) && residenceDaysVN(w.ngayVaoKTX) === 0).length,
    [workers]
  );

  const handleBulkMarkTamTruByIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const userEmail = currentUser?.email ?? 'unknown';
      const userName = currentUser?.name ?? userEmail;
      const now = formatDateVN(nowVN());
      try {
        let updatedCount = ids.length;
        const rpcRes = await bulkUpdateTamTruAtomic({
          workerIds: ids,
          status: 'registered',
          sourceLabel: 'Đánh dấu nhanh Đã ĐK',
        });
        if (rpcRes.rpcMissing) {
          await bulkUpdateWorkers(ids, { tamTruStatus: 'registered' });
        } else if (!rpcRes.ok) {
          throw new Error(rpcRes.error || 'Không thể cập nhật tạm trú hàng loạt.');
        } else {
          updatedCount = rpcRes.updatedCount ?? ids.length;
          await refreshWorkers();
        }
        addLog(
          `${userName} (${userEmail})`,
          'Đổi trạng thái tạm trú',
          `[${now}] Đánh dấu Đã ĐK tạm trú hàng loạt cho ${updatedCount} công nhân`
        );
        toast.success(`Đã đánh dấu ${updatedCount} công nhân sang "Đã ĐK tạm trú"`);
      } catch (err) {
        toast.error(`Lỗi cập nhật tạm trú: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
      }
    },
    [currentUser, bulkUpdateWorkers, refreshWorkers, addLog]
  );

  const isVirtualAllMode = pageSize === 0;
  const totalPages = isVirtualAllMode ? 1 : Math.ceil(filtered.length / pageSize);
  const paginated = isVirtualAllMode ? filtered : filtered.slice((page - 1) * pageSize, page * pageSize);
  // Row offset for sequential STT: first row on current page = (page-1)*pageSize + 1
  const rowOffset = isVirtualAllMode ? 0 : (page - 1) * pageSize;

  const handleSort = useCallback((key: keyof Worker) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  }, [sortKey]);

  const checkRoomCapacity = useCallback((ktx: string, day: string, phongSo: string, excludeId?: string): { count: number; capacity: number; overCapacity: boolean } => {
    const normP = normalizePhong(phongSo);
    const count = workers.filter(w =>
      w.ktx === ktx && w.day === day && (w.phongSo === phongSo || normalizePhong(w.phongSo) === normP) && w.id !== excludeId
    ).length;
    const capacity = resolveRoomCapacity(roomCapacities, ktx, day, phongSo, DEFAULT_ROOM_CAPACITY);
    return { count, capacity, overCapacity: count >= capacity };
  }, [workers, roomCapacities]);

  const handleSave = useCallback(async (rawData: Worker): Promise<boolean> => {
    const baseKtx = normalizeKtxLabel(rawData.ktx || '');
    const normalizedKtx = resolveCanonicalKtxName(baseKtx) || baseKtx;
    const normalizedDay = normalizeDayLabel(rawData.day || '');
    const data: Worker = {
      ...rawData,
      ktx: normalizedKtx,
      day: normalizedDay,
      khoaTraCuu: `${normalizedKtx}|${normalizedDay}|${rawData.phongSo || ''}`,
    };
    const old = workers.find(w => w.id === data.id);
    const isNew = !old;

    if (!isAdmin) {
      const scopeHint = formatAssignedBlocksSummary(currentUser?.assignedBlocks);
      if (!isNew && old && !canWriteBlock(old.day, old.ktx)) {
        toast.error(
          `Bạn không có quyền sửa công nhân đang thuộc ${old.ktx} - ${old.day}. Phạm vi phụ trách: ${scopeHint}.`
        );
        return false;
      }
      if (!canWriteBlock(data.day, data.ktx)) {
        toast.error(
          `Bạn không có quyền ${isNew ? 'thêm' : 'chuyển'} công nhân ở ${data.ktx} - ${data.day}. Phạm vi phụ trách: ${scopeHint}.`
        );
        return false;
      }
    }

    // Soft capacity & bed reservation warning
    const isBedAssigned = Boolean(data.ktx && data.day && data.phongSo && (data.giuong || '').trim());
    const isBedChanged = Boolean(
      isBedAssigned &&
      (isNew ||
        !old ||
        old.ktx !== data.ktx ||
        old.day !== data.day ||
        old.phongSo !== data.phongSo ||
        (old.giuong || '').trim() !== (data.giuong || '').trim())
    );
    if (isBedChanged) {
      const activeRes = await findActiveReservationForBed({
        ktx: data.ktx,
        day: data.day,
        phong_so: data.phongSo,
        giuong: data.giuong || '',
      });
      if (activeRes) {
        const wUnit = removeAccents((data.donVi || '').trim()).toLowerCase();
        const rGroup = removeAccents((activeRes.group_name || '').trim()).toLowerCase();
        const sameGroup = Boolean(wUnit && rGroup) && (rGroup.includes(wUnit) || wUnit.includes(rGroup));
        if (!sameGroup) {
          toast.warning(
            `Giường ${data.giuong} (${data.day} · P.${data.phongSo}) đang giữ chỗ cho "${activeRes.group_name}" (${activeRes.expected_date}) — sẽ tự chốt giữ chỗ khi lưu.`
          );
        }
      }
    }

    if (!isNew && old) {
      const isRoomChange = old.ktx !== data.ktx || old.day !== data.day || old.phongSo !== data.phongSo;
      if (isRoomChange) {
        const { count, capacity, overCapacity } = checkRoomCapacity(data.ktx, data.day, data.phongSo, data.id);
        if (capacity <= 0) {
          toast.warning(`⚠️ Phòng ${data.phongSo} hiện có 0 giường (chưa lắp đặt) — hãy kiểm tra lại Cơ Sở Vật Chất.`);
        } else if (overCapacity) {
          toast.warning(`⚠️ Phòng quá tải: ${count + 1}/${capacity} người — vẫn lưu được.`);
        }
      }
    } else {
      const { count, capacity, overCapacity } = checkRoomCapacity(data.ktx, data.day, data.phongSo);
      if (capacity <= 0) {
        toast.warning(`⚠️ Phòng ${data.phongSo} hiện có 0 giường (chưa lắp đặt) — hãy kiểm tra lại Cơ Sở Vật Chất.`);
      } else if (overCapacity) {
        toast.warning(`⚠️ Phòng quá tải: ${count + 1}/${capacity} người — vẫn lưu được.`);
      }
    }

    try {
      if (isNew) {
        await addWorker(data);
        // Instant movement log: +Vào
        writeAuditLog('CREATE', `Thêm công nhân: ${data.hoVaTen} (Mã NV: ${data.maNV || data.cccd || 'N/A'})`);
        toast.success('Đã thêm công nhân mới');
      } else {
        const isRoomChange = Boolean(old && (old.ktx !== data.ktx || old.day !== data.day || old.phongSo !== data.phongSo));
        await updateWorker(data);
        if (isRoomChange) {
          // Instant movement log: Chuyển phòng
          writeAuditLog('UPDATE', `Cập nhật công nhân: ${data.hoVaTen} (Mã NV: ${data.maNV || data.cccd || 'N/A'}) — chuyển phòng`);
        } else {
          writeAuditLog('UPDATE', `Cập nhật công nhân: ${data.hoVaTen} (Mã NV: ${data.maNV || data.cccd || 'N/A'})`);
        }
        toast.success('Đã cập nhật thông tin công nhân');
      }
      if (isBedChanged) {
        void fulfillReservationForBed(
          { ktx: data.ktx, day: data.day, phong_so: data.phongSo, giuong: data.giuong || '' },
          data.id
        );
      }
    } catch (err) {
      toast.error(`Lỗi: ${err instanceof Error ? err.message : 'Không thể lưu dữ liệu'}`);
      return false;
    }

    setEditingWorker(null);
    setShowAddModal(false);
    setReentryPrefill(null);
    return true;
  }, [workers, currentUser, writeAuditLog, checkRoomCapacity, addWorker, updateWorker, isAdmin, canWriteBlock]);

  const handleDelete = useCallback(async (targets: Worker | Worker[], payload: DepartureConfirmPayload) => {
    const arr = Array.isArray(targets) ? targets : [targets];
    const ids = arr.map(t => t.id);
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const reason = payload.reason;
    const reasonLabel = DEPARTURE_REASON_META[reason]?.label ?? 'Khác';
    const archiveForRestore = payload?.archiveForRestore ?? true;
    try {
      const selectedIds=new Set(ids)
      if(!ids.length||selectedIds.size!==ids.length||arr.some(w=>!isAdmin&&!canWriteBlock(w.day,w.ktx)))throw new Error('Kiểm tra lại quyền xử lý danh sách.')
      const live=new Map(workers.map(w=>[w.id,w]))
      if(arr.some(w=>!live.has(w.id)||live.get(w.id)?.updatedAt!==w.updatedAt))throw new Error('Hồ sơ đã thay đổi. Hãy chọn lại.')
      if((arr.length>1||!archiveForRestore)&&!(await confirmDialog({title:archiveForRestore?'Xác nhận chuyển ra':'Xác nhận xóa hồ sơ',message:(archiveForRestore?'Chuyển ra: ':'Xóa hẳn: ')+arr.length+' hồ sơ · '+arr.filter(w=>w.giuong).length+' có giường · '+arr.filter(w=>w.tamTruStatus==='registered').length+' đã đăng ký tạm trú. Tiếp tục?',confirmLabel:archiveForRestore?'Chuyển ra':'Xóa hẳn',tone:'danger'})))return
      if (archiveForRestore && !syncV3) {
        await recordDepartedWorkers(arr, {
          reason,
          note: payload?.note,
          departedDate: payload?.departedDate,
          actor: userName,
        });
      }
      await deleteWorkers(ids,archiveForRestore && syncV3 ? {...payload,versions:new Map(arr.map(w=>[w.id,w.updatedAt]))} : undefined);
      setSelectedIds(new Set());
      setDeleteTarget(null);
      arr.forEach(w => {
        writeAuditLog(
          'DELETE',
          `${archiveForRestore ? `Chuyển ra (${reasonLabel})` : 'Xóa hồ sơ'}: ${w.hoVaTen} (Mã NV: ${w.maNV || w.cccd || 'N/A'})${payload?.note ? ` · ${payload.note}` : ''}`
        );
      });
      toast.success(
        archiveForRestore
          ? `Đã chuyển ${ids.length} công nhân sang Điều chuyển · Nghỉ việc (${reasonLabel}, lưu 60 ngày)`
          : `Đã xóa hẳn ${ids.length} hồ sơ công nhân`
      );
    } catch (err) {
      toast.error(`Lỗi xử lý: ${err instanceof Error ? err.message : 'Không thể thực hiện'}`);
    }
  }, [currentUser, writeAuditLog, deleteWorkers,workers,isAdmin,canWriteBlock]);

  const handleBulkDeleteByFilter = useCallback(async (ids: string[]) => {
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    const chosen=new Set(ids)
    const targets = workers.filter(w => chosen.has(w.id))
    if(!ids.length||targets.length!==ids.length||targets.some(w=>!isAdmin&&!canWriteBlock(w.day,w.ktx)))throw new Error('Phạm vi đã thay đổi. Chọn lại hồ sơ.')
    if(!(await confirmDialog({title:'Xóa hàng loạt theo bộ lọc',message:'Xóa '+ids.length+' hồ sơ theo bộ lọc? Có '+targets.filter(w=>w.giuong).length+' hồ sơ gắn giường. Nếu nghỉ việc, hãy dùng Điều chuyển · Nghỉ việc.',confirmLabel:'Xóa '+ids.length+' hồ sơ',tone:'danger'})))throw new Error('Đã hủy xóa.')
    await deleteWorkers(ids);
    setSelectedIds(new Set());
    writeAuditLog('DELETE', `Xóa hàng loạt ${ids.length} công nhân theo bộ lọc`);
    targets.forEach(w => {
      writeAuditLog('DELETE', `Xóa công nhân: ${w.hoVaTen} (Mã NV: ${w.maNV || w.cccd || 'N/A'})`);
    });
  }, [currentUser, writeAuditLog, deleteWorkers, workers,canWriteBlock,isAdmin]);

  const handleDeleteAll = useCallback(async () => {
    setDeleteAllLoading(true);
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    try {
      await deleteAllWorkers();
      writeAuditLog('DELETE', 'Xóa toàn bộ danh sách công nhân');
      setShowDeleteAll(false);
      setSelectedIds(new Set());
      setPage(1);
      toast.success('Đã xóa sạch dữ liệu công nhân.', { duration: 5000 });
    } catch (err) {
      toast.error(`Lỗi xóa tất cả: ${err instanceof Error ? err.message : 'Không thể xóa'}`);
    } finally {
      setDeleteAllLoading(false);
    }
  }, [currentUser, writeAuditLog, deleteAllWorkers]);

  const handleToggleTamTru = useCallback(async (worker: Worker) => {
    const prevStatus: 'registered' | 'unregistered' =
      worker.tamTruStatus === 'registered' ? 'registered' : 'unregistered';
    const newStatus: 'registered' | 'unregistered' =
      prevStatus === 'registered' ? 'unregistered' : 'registered';
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    try {
      await updateTamTruStatus(worker.id, newStatus);
      addLog(
        `${userName} (${userEmail})`,
        'Đổi trạng thái tạm trú',
        `[${now}] ${worker.hoVaTen} (${worker.maNV || 'N/A'}): ${prevStatus === 'registered' ? 'Đã ĐK → Chưa ĐK' : 'Chưa ĐK → Đã ĐK'}`
      );
      toast.success(
        `${worker.hoVaTen}: ${newStatus === 'registered' ? 'Đã đăng ký tạm trú' : 'Chưa đăng ký tạm trú'}`,
        {
          duration: 6000,
          action: {
            label: 'Hoàn tác',
            onClick: () => {
              void updateTamTruStatus(worker.id, prevStatus)
                .then(() => {
                  toast.info(`Đã hoàn tác tạm trú của ${worker.hoVaTen}`);
                })
                .catch(() => {
                  toast.error('Không thể hoàn tác trạng thái tạm trú');
                });
            },
          },
        }
      );
    } catch (err) {
      toast.error(`Lỗi: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    }
  }, [currentUser, addLog, updateTamTruStatus]);

  const handleBulkAssignKtx = useCallback(async (ids: string[], ktxValue: string) => {
    await bulkUpdateKtx(ids, ktxValue);
    writeAuditLog('UPDATE', `Gán ${ids.length} công nhân về ${ktxValue}`);
  }, [bulkUpdateKtx, writeAuditLog]);

  const handleConfirmTamTruBatchUpdate = useCallback(
    async (payload: TamTruBatchUpdatePayload) => {
      if (payload.ids.length === 0) return;
      const userEmail = currentUser?.email ?? 'unknown';
      const userName = currentUser?.name ?? userEmail;
      const now = formatDateVN(nowVN());
      try {
        let updatedCount = payload.ids.length;
        const rpcRes = await bulkUpdateTamTruAtomic({
          workerIds: payload.ids,
          status: payload.tamTruStatus,
          loai: payload.tamTruLoai,
          ngayDK: payload.tamTruNgayDK,
          hetHan: payload.tamTruHetHan,
          maHoSo: payload.tamTruMaHoSo,
          sourceLabel: payload.sourceLabel,
        });

        if (rpcRes.rpcMissing) {
          await bulkUpdateWorkers(payload.ids, {
            tamTruStatus: payload.tamTruStatus,
            ...(payload.tamTruLoai !== undefined ? { tamTruLoai: payload.tamTruLoai } : {}),
            ...(payload.tamTruNgayDK !== undefined ? { tamTruNgayDK: payload.tamTruNgayDK } : {}),
            ...(payload.tamTruHetHan !== undefined ? { tamTruHetHan: payload.tamTruHetHan } : {}),
            ...(payload.tamTruMaHoSo !== undefined ? { tamTruMaHoSo: payload.tamTruMaHoSo } : {}),
          });
        } else if (!rpcRes.ok) {
          throw new Error(rpcRes.error || 'Không thể cập nhật tạm trú hàng loạt.');
        } else {
          updatedCount = rpcRes.updatedCount ?? payload.ids.length;
          await refreshWorkers();
        }

        const metaParts = [
          payload.tamTruNgayDK ? `Ngày ĐK ${payload.tamTruNgayDK}` : '',
          payload.tamTruHetHan ? `Hạn ${payload.tamTruHetHan}` : '',
          payload.tamTruMaHoSo ? `Mã HS ${payload.tamTruMaHoSo}` : '',
        ].filter(Boolean);
        addLog(
          `${userName} (${userEmail})`,
          'Đổi trạng thái tạm trú',
          `[${now}] ${payload.sourceLabel}: cập nhật ${updatedCount} công nhân → ${
            payload.tamTruStatus === 'registered' ? 'Đã ĐK tạm trú' : 'Chưa ĐK tạm trú'
          }${metaParts.length > 0 ? ` (${metaParts.join(' · ')})` : ''}`
        );
        setSelectedIds(new Set());
        toast.success(
          `Đã cập nhật ${updatedCount} công nhân sang "${
            payload.tamTruStatus === 'registered' ? 'Đã ĐK tạm trú' : 'Chưa ĐK tạm trú'
          }"${payload.tamTruHetHan ? ` (hạn ${payload.tamTruHetHan})` : ''}`
        );
      } catch (err) {
        toast.error(`Lỗi cập nhật hàng loạt: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
        throw err;
      }
    },
    [currentUser, bulkUpdateWorkers, refreshWorkers, addLog]
  );

  const handleBulkTamTru = useCallback(async (status: 'registered' | 'unregistered') => {
    const selected = workers.filter(w => selectedIds.has(w.id));
    const authorized = selected.filter(w => isAdmin || canWriteBlock(w.day, w.ktx));
    if (authorized.length === 0) {
      toast.error('Bạn không có quyền cập nhật trạng thái tạm trú cho các công nhân đã chọn.');
      return;
    }
    const ids = authorized.map(w => w.id);
    if (status === 'registered') {
      // Open batch details modal so staff can set 1-time Ngày ĐK, Hạn tạm trú & Mã hồ sơ DVC
      setTamTruBatchState({ open: true, targetIds: ids, initialTab: 'selected' });
      return;
    }
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    try {
      let updatedCount = ids.length;
      const rpcRes = await bulkUpdateTamTruAtomic({
        workerIds: ids,
        status,
        sourceLabel: 'Cập nhật hàng loạt',
      });
      if (rpcRes.rpcMissing) {
        await bulkUpdateWorkers(ids, { tamTruStatus: status });
      } else if (!rpcRes.ok) {
        throw new Error(rpcRes.error || 'Không thể cập nhật tạm trú hàng loạt.');
      } else {
        updatedCount = rpcRes.updatedCount ?? ids.length;
        await refreshWorkers();
      }
      addLog(
        `${userName} (${userEmail})`,
        'Đổi trạng thái tạm trú',
        `[${now}] Cập nhật hàng loạt ${updatedCount} công nhân → Chưa ĐK tạm trú`
      );
      setSelectedIds(new Set());
      toast.success(`Đã cập nhật ${updatedCount} công nhân sang "Chưa ĐK tạm trú"`);
    } catch (err) {
      toast.error(`Lỗi cập nhật hàng loạt: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    }
  }, [workers, selectedIds, isAdmin, canWriteBlock, currentUser, bulkUpdateWorkers, refreshWorkers, addLog]);

  const handleBulkTransfer = useCallback(async (target: {
    ktx: string;
    day: string;
    phongSo: string;
    tieuDoanMode: 'keep' | 'clear' | 'set';
    tieuDoan: string;
  }) => {
    const selected = workers.filter(w => selectedIds.has(w.id));
    const authorized = selected.filter(w => isAdmin || canWriteBlock(w.day, w.ktx));
    if (authorized.length === 0) {
      toast.error('Không có công nhân hợp lệ trong phạm vi quyền của bạn.');
      return;
    }
    if (!isAdmin && !canWriteBlock(target.day, target.ktx)) {
      toast.error(`Bạn không có quyền chuyển công nhân sang ${target.ktx} - ${target.day}.`);
      return;
    }

    const ids = authorized.map(w => w.id);
    const authIdSet = new Set(ids);
    const normR = normalizePhong(target.phongSo);
    const currentDestCount = workers.filter(
      w =>
        !authIdSet.has(w.id) &&
        w.ktx === target.ktx &&
        w.day === target.day &&
        normalizePhong(w.phongSo) === normR
    ).length;

    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());

    try {
      await bulkUpdateWorkers(ids, {
        ktx: target.ktx,
        day: target.day,
        phongSo: target.phongSo,
        ...(target.tieuDoanMode === 'set'
          ? { tieuDoan: target.tieuDoan }
          : target.tieuDoanMode === 'clear'
          ? { tieuDoan: '' }
          : {}),
        clearBedOnMove: true,
      });

      addLog(
        `${userName} (${userEmail})`,
        'Chuyển phòng',
        `[${now}] Chuyển hàng loạt ${ids.length} công nhân sang ${target.ktx} · ${target.day} · ${target.phongSo}${
          target.tieuDoanMode === 'set' ? ` (TĐ ${target.tieuDoan})` : target.tieuDoanMode === 'clear' ? ' (Xóa TĐ)' : ''
        }`
      );

      setSelectedIds(new Set());
      setShowBulkTransfer(false);

      const targetCapacity = resolveRoomCapacity(roomCapacities, target.ktx, target.day, target.phongSo, DEFAULT_ROOM_CAPACITY);
      if (currentDestCount + ids.length > targetCapacity) {
        toast.warning(
          `Đã chuyển ${ids.length} công nhân sang ${target.day} - ${target.phongSo} (Quá tải: ${currentDestCount + ids.length}/${targetCapacity} người)`
        );
      } else {
        toast.success(`Đã chuyển ${ids.length} công nhân sang ${target.ktx} · ${target.day} · ${target.phongSo}`);
      }
    } catch (err) {
      toast.error(`Lỗi chuyển phòng hàng loạt: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    }
  }, [workers, selectedIds, isAdmin, canWriteBlock, currentUser, bulkUpdateWorkers, addLog, roomCapacities]);

  const handleApplyBatchSmartAssign = useCallback(
    async (plan: BatchAssignmentPlanItem[]) => {
      const valid = plan.filter(p => p.assigned !== null);
      if (valid.length === 0) return;
      setApplyingSmartAssign(true);
      try {
        const byId = new Map(workers.map(w=>[w.id,w]));
        const plan = valid.map(item=>{
          const target=item.assigned!;
          const existing=byId.get(item.workerId);
          if(!existing || !(isAdmin || (canWriteBlock(existing.day,existing.ktx) && canWriteBlock(target.day,target.ktx))))
            throw new Error('Phạm vi phân công thay đổi. Hãy tải lại danh sách.');
          return {workerId:item.workerId,...target};
        });
        const okCount = await applyPlacementBatch(plan);
        await refreshWorkers();
        writeAuditLog(
          'UPDATE',
          `Xếp phòng & giường tự động thông minh cho ${okCount} công nhân`
        );
        setSelectedIds(new Set());
        setShowBatchSmartAssign(false);
        toast.success(`Đã xếp phòng & giường tự động cho ${okCount} công nhân!`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi xếp phòng tự động');
      } finally {
        setApplyingSmartAssign(false);
      }
    },
    [workers, isAdmin, canWriteBlock, refreshWorkers, writeAuditLog]
  );

  const handleExport = useCallback(async () => {
    const data = buildFullWorkerExportRows(filtered);
    const vnDate = formatDateVN(nowVN()).replace(/\//g, '-');
    const fileName = `KTX_CongNhan_${vnDate}.xlsx`;
    if (!(await exportToExcel(data, fileName, 'Danh sách'))) return;
    toast.success(`Đã xuất ${filtered.length} bản ghi đầy đủ thông tin CCCD & lưu trú`);
  }, [filtered]);

  const handleImport = useCallback(async (rows: Worker[]) => {
    const proposed = rows.map(r => {
      const baseKtx = normalizeKtxLabel(r.ktx || '');
      const ktx = resolveCanonicalKtxName(baseKtx) || baseKtx;
      const day = normalizeDayLabel(r.day || '');
      return {
        ...r,
        ktx,
        day,
        khoaTraCuu: `${ktx}|${day}|${r.phongSo || ''}`,
      };
    });

    const permitted=proposed.filter(w=>isAdmin||canWriteBlock(w.day,w.ktx))
    if(permitted.length !== proposed.length) throw new Error('Dừng nhập toàn bộ. Có ' + (proposed.length-permitted.length) + ' dòng ngoài phạm vi phụ trách.')
    const review=reviewImport(permitted,workers)
    if(review.errors.length)throw new Error(review.errors.slice(0,5).join(' · ')+(review.errors.length>5?' · Tổng '+review.errors.length+' lỗi':''))
    const normalizedRows=review.checked
    const existing=new Map(workers.map(w=>[w.id,w]))
    const plan=[]
    for(const w of normalizedRows){
      const old=existing.get(w.id)
      if((old&&!isAdmin&&!canWriteBlock(old.day,old.ktx))||(w.ktx&&!hubVisible(w.ktx)))throw new Error('Kiểm tra quyền và khu của hồ sơ trước khi nhập.')
      w.khoaTraCuu=[w.ktx,w.day,w.phongSo||''].join('|')
      if(!old&&w.giuong)plan.push({ktx:w.ktx,day:w.day,room:w.phongSo,bed:w.giuong,workerId:w.id})
    }
    if(plan.length){
      const {validateTargets,fetchRoomAllocationConstraints}=await import('@/lib/smartRoomAssign')
      validateTargets(plan,await fetchRoomAllocationConstraints())
    }
    if(!(await confirmDialog({title:'Kiểm tra trước khi nhập',message:'Thêm mới: '+(normalizedRows.length-review.updates)+' · Cập nhật: '+review.updates+'\nGiữ lại '+review.preserved+' ô đã có dữ liệu · Lưu trong một giao dịch.\nTiếp tục?',confirmLabel:'Nhập dữ liệu',tone:'warning'})))throw new Error('Đã dừng nhập trước khi ghi.')
    const refreshed = await importWorkers(normalizedRows);
    if (!refreshed) {
      toast.warning('Đã lưu toàn bộ. Hãy tải lại danh sách, không nhập lại tệp.');
      return;
    }
    writeAuditLog('IMPORT', `Import ${normalizedRows.length} công nhân từ file Excel/CSV`);
    toast.success(`Đã nhập thành công ${normalizedRows.length} công nhân vào hệ thống`);
  }, [writeAuditLog, importWorkers, isAdmin, canWriteBlock,workers,hubVisible]);

  const hubStats = useMemo(() => {
    const activeResidents = workers.filter(w => isActiveResident(w));
    let tamTruReg = 0;
    let tamTruUnreg = 0;
    let tamTruOverdue3 = 0;
    let tamTruExpiring = 0;
    let tamTruExpired = 0;
    for (const w of activeResidents) {
      if (w.tamTruStatus === 'registered') {
        tamTruReg++;
        const exp = getDateExpiryStatus(w.tamTruHetHan, 15);
        if (exp.state === 'expired') tamTruExpired++;
        else if (exp.state === 'expiring') tamTruExpiring++;
      } else {
        tamTruUnreg++;
        const d = residenceDaysVN(w.ngayVaoKTX);
        if (d !== null && d > policy.tamTruOverdueDays) tamTruOverdue3++;
      }
    }
    return { activeResidents, tamTruReg, tamTruUnreg, tamTruOverdue3, tamTruExpiring, tamTruExpired };
  }, [workers, policy.tamTruOverdueDays]);

  if (loading) {
    return (
      <div className="min-h-screen bg-page text-tx">
        <div className="px-3 sm:px-6 lg:px-8 xl:px-10 py-4 sm:py-5 max-w-screen-2xl mx-auto space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-bdr">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl skeleton-pulse" />
              <div className="h-6 w-48 rounded-lg skeleton-pulse" />
            </div>
            <div className="flex gap-2">
              <div className="h-9 w-28 rounded-xl skeleton-pulse" />
              <div className="h-9 w-36 rounded-xl skeleton-pulse" />
            </div>
          </div>
          <div className="h-14 rounded-2xl border border-bdr bg-surf p-3 flex gap-3">
            {[1, 2, 3, 4].map(i => <div key={i} className="h-8 flex-1 rounded-lg skeleton-pulse" />)}
          </div>
          <div className="rounded-2xl border border-bdr bg-surf p-4 space-y-3">
            {[1, 2, 3, 4, 5, 6, 7, 8].map(i => (
              <div key={i} className="h-10 w-full rounded-lg skeleton-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-transparent text-tx">
      <div className={`px-3 sm:px-6 lg:px-8 xl:px-10 py-3 sm:py-4 max-w-screen-2xl mx-auto space-y-3 transition-[padding] duration-150 ${selectedIds.size > 0 ? 'pb-24' : ''}`}>
        {/* ── Layer 1: Unified Header + 3-Tab Hub Switcher + Actions ── */}
        <div className="pvt-module flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-bdr">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2.5 shrink-0">
              <CraftIconBadge icon={Users} badgeIcon={FileCheck} tone="blue" size="sm" />
              <div className="flex flex-wrap items-baseline gap-2">
                <h1 className="text-base sm:text-lg font-extrabold text-tx tracking-tight whitespace-nowrap">
                  Quản Lý Công Nhân
                </h1>
                <span className="text-xs text-mu font-mono tabular-nums font-semibold whitespace-nowrap">
                  {workers.length.toLocaleString('vi-VN')} hồ sơ
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-surf border border-bdr w-fit overflow-x-auto max-w-full">
              {[
                { id: 'residents' as const, label: 'Đang ở', count: hubStats.activeResidents.length },
                { id: 'tam_tru' as const, label: 'Tạm trú', count: hubStats.tamTruUnreg },
                { id: 'teams' as const, label: 'Tổ đội & Đơn vị', count: undefined },
              ].map(t => {
                const active = hubTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setHubTab(t.id);
                      if (t.id === 'tam_tru' && tamTruCardFilter === 'all' && !filters.tamTruStatus) {
                        setFilters(prev => ({ ...prev, tamTruStatus: 'unregistered' }));
                        setTamTruCardFilter('unregistered');
                        setPage(1);
                      } else if (t.id === 'residents' && tamTruCardFilter !== 'all') {
                        setTamTruCardFilter('all');
                        setFilters(prev => ({ ...prev, tamTruStatus: '' }));
                        setPage(1);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-pri text-white shadow-sm' : 'text-mu hover:text-tx hover:bg-act/60'
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.count !== undefined && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          active
                            ? 'text-white/90'
                            : t.id === 'tam_tru' && t.count > 0
                            ? 'text-wn font-extrabold'
                            : 'text-mu'
                        }`}
                      >
                        {t.count.toLocaleString('vi-VN')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Mobile Compact Action Bar (< lg) ── */}
          <div className="flex lg:hidden items-center gap-2 relative" ref={mobileMoreRef}>
            {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
              <button
                type="button"
                onClick={() => { setReentryPrefill(null); setShowAddModal(true); }}
                className="flex-1 flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl btn-glow-primary text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Plus size={15} />
                <span>Thêm Công Nhân</span>
              </button>
            )}

            {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
              <button
                type="button"
                onClick={() => setBatchReconcileTab('batch-checkout')}
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border border-dgr/40 bg-dgrbg/60 text-dgr text-xs font-bold hover:bg-dgrbg transition-colors cursor-pointer whitespace-nowrap"
              >
                <UserMinus size={14} />
                <span>Check-out</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMoreOpen(prev => !prev)}
              aria-label="Thêm thao tác"
              className="relative flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 rounded-xl border border-bdr3 bg-surf text-tx hover:bg-act transition-colors cursor-pointer shrink-0"
            >
              <MoreHorizontal size={18} />
              {isAdmin && noKtxCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] flex items-center justify-center rounded-full bg-dgr text-white text-[10px] font-bold px-1">
                  {noKtxCount}
                </span>
              )}
            </button>

            <AdaptiveActionMenu
              open={mobileMoreOpen}
              onClose={() => setMobileMoreOpen(false)}
              anchorRef={mobileMoreRef}
              title="Thao tác Quản lý Công nhân"
              width={256}
            >
                {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowQuickReentry(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <RotateCcw size={15} className="text-ok shrink-0" />
                    <span>Tái nhập KTX (CN cũ)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); setShowImport(true); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <Upload size={15} className="text-lnk shrink-0" />
                  <span>Nhập từ Excel</span>
                </button>
{isAdmin&&<button type="button" className="flex gap-2 px-3 py-2 text-xs text-tx font-semibold hover:bg-act w-full" onClick={()=>{setMobileMoreOpen(false);setStayReview(true)}}><RotateCcw size={15}/>Kiểm soát lưu trú</button>}
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); handleExport(); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <Download size={15} className="text-lnk shrink-0" />
                  <span>Xuất Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); setShowTamTruExport(true); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <FileCheck size={15} className="text-ok shrink-0" />
                  <span>Xuất danh sách Tạm Trú</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setTamTruBatchState({ open: true, targetIds: Array.from(selectedIds), initialTab: 'reconcile' });
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-ok hover:bg-okbg/40 text-left cursor-pointer"
                >
                  <CheckCircle2 size={15} className="text-ok shrink-0" />
                  <span>Cập nhật Tạm Trú (Nạp file)</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); setShowAddressStandardize(true); }}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <MapPin size={15} className="text-wn shrink-0" />
                    <span>Chuẩn hóa địa chỉ 2025</span>
                  </span>
                  {addressNeedsReviewCount > 0 && (
                    <span className="text-[11px] font-mono tabular-nums font-bold text-wn">
                      {addressNeedsReviewCount}
                    </span>
                  )}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowBulkAssignKtx(true); }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Building2 size={15} className="text-lnk shrink-0" />
                      <span>Gán KTX hàng loạt</span>
                    </span>
                    {noKtxCount > 0 && (
                      <span className="min-w-[20px] h-5 flex items-center justify-center rounded-full bg-dgr text-white text-[10px] font-bold px-1.5">
                        {noKtxCount}
                      </span>
                    )}
                  </button>
                )}
                {(canBulkDelete || canDeleteAll) && <div className="my-1 border-t border-bdr" />}
                {canBulkDelete && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowBulkDeleteFilter(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                  >
                    <Filter size={15} className="shrink-0" />
                    <span>Xóa theo bộ lọc</span>
                  </button>
                )}
                {canDeleteAll && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowDeleteAll(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-bold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                  >
                    <Trash2 size={15} className="shrink-0" />
                    <span>Xóa tất cả hồ sơ</span>
                  </button>
                )}
            </AdaptiveActionMenu>
          </div>

          {/* ── Desktop Action Buttons (lg+): Clean 3-Control Architecture ── */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <div className="relative" ref={excelMenuRef}>
              <button
                type="button"
                onClick={() => { setExcelMenuOpen(v => !v); setBulkToolsMenuOpen(false); }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download size={14} className="text-mu" />
                <span>Excel</span>
                <ChevronDown size={13} className={`text-mu transition-transform ${excelMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {excelMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-bdr2 bg-surf shadow-xl py-1.5 z-50">
                  <button
                    type="button"
                    onClick={() => { setExcelMenuOpen(false); setShowImport(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Upload size={14} className="text-ok shrink-0" />
                    <span>Nhập danh sách từ Excel</span>
                  </button>
{isAdmin&&<button type="button" className="flex gap-2 px-3 py-2 text-xs text-tx font-semibold hover:bg-act w-full" onClick={()=>{setExcelMenuOpen(false);setStayReview(true)}}><RotateCcw size={15}/>Kiểm soát lưu trú</button>}
                  <button
                    type="button"
                    onClick={() => { setExcelMenuOpen(false); handleExport(); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Download size={14} className="text-lnk shrink-0" />
                    <span>Xuất Excel danh sách đang lọc</span>
                  </button>
                  <div className="my-1 border-t border-bdr" />
                  <Link
                    href="/bed-management?tab=batch&intake=1"
                    onClick={() => setExcelMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-lnk hover:bg-act text-left"
                  >
                    <Users size={14} className="shrink-0" />
                    <span>Đón đoàn lớn (Import → Xếp phòng → In A4)</span>
                  </Link>
                </div>
              )}
            </div>

            <div className="relative" ref={bulkToolsMenuRef}>
              <button
                type="button"
                onClick={() => { setBulkToolsMenuOpen(v => !v); setExcelMenuOpen(false); }}
                className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles size={14} className="text-mu" />
                <span>Hàng loạt</span>
                {noKtxCount > 0 && (
                  <span className="ml-0.5 text-[11px] font-mono font-bold text-dgr">
                    ({noKtxCount})
                  </span>
                )}
                <ChevronDown size={13} className={`text-mu transition-transform ${bulkToolsMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {bulkToolsMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-bdr2 bg-surf shadow-xl py-1.5 z-50">
                  <button
                    type="button"
                    onClick={() => { setBulkToolsMenuOpen(false); setShowDataHygiene(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Sparkles size={14} className="text-wn shrink-0" />
                    <span>Chuẩn hóa &amp; Lọc trùng dữ liệu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setBulkToolsMenuOpen(false); setShowAddressStandardize(true); }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <MapPin size={14} className="text-wn shrink-0" />
                      <span>Chuẩn hóa địa chỉ 2025 (63→34)</span>
                    </span>
                    {addressNeedsReviewCount > 0 && (
                      <span className="text-[11px] font-mono tabular-nums font-bold text-wn">
                        {addressNeedsReviewCount}
                      </span>
                    )}
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => { setBulkToolsMenuOpen(false); setShowBulkAssignKtx(true); }}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Building2 size={14} className="text-lnk shrink-0" />
                        <span>Gán KTX hàng loạt</span>
                      </span>
                      {noKtxCount > 0 && (
                        <span className="text-[11px] font-mono font-bold text-dgr">{noKtxCount}</span>
                      )}
                    </button>
                  )}
                  {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
                    <>
                      <button
                        type="button"
                        onClick={() => { setBulkToolsMenuOpen(false); setBatchReconcileTab('batch-checkout'); }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                      >
                        <UserMinus size={14} className="text-wn shrink-0" />
                        <span>Đối soát &amp; Check-out loạt</span>
                      </button>
                      <Link
                        href="/departures"
                        onClick={() => setBulkToolsMenuOpen(false)}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-ok hover:bg-act text-left"
                      >
                        <RotateCcw size={14} className="shrink-0" />
                        <span>Điều chuyển · Nghỉ việc / Tái nhập</span>
                      </Link>
                    </>
                  )}
                  {(canBulkDelete || canDeleteAll) && (
                    <>
                      <div className="my-1 border-t border-bdr" />
                      {canBulkDelete && (
                        <button
                          type="button"
                          onClick={() => { setBulkToolsMenuOpen(false); setShowBulkDeleteFilter(true); }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                        >
                          <Filter size={14} className="shrink-0" />
                          <span>Xóa hồ sơ theo bộ lọc</span>
                        </button>
                      )}
                      {canDeleteAll && (
                        <button
                          type="button"
                          onClick={() => { setBulkToolsMenuOpen(false); setShowDeleteAll(true); }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                        >
                          <Trash2 size={14} className="shrink-0" />
                          <span>Xóa tất cả hồ sơ (Super Admin)</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
              <button
                type="button"
                onClick={() => { setReentryPrefill(null); setShowAddModal(true); }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-glow-primary text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus size={15} />
                <span>Thêm Công Nhân</span>
              </button>
            )}
          </div>
        </div>

        {hubTab === 'tam_tru' && (
          <TamTruBatchPanel
            activeResidents={hubStats.activeResidents}
            selectedIds={selectedIds}
            counts={{
              overdue3: hubStats.tamTruOverdue3,
              unregistered: hubStats.tamTruUnreg,
              registered: hubStats.tamTruReg,
              expiring: hubStats.tamTruExpiring,
              expired: hubStats.tamTruExpired,
            }}
            activeFilter={tamTruCardFilter}
            onSelectCardFilter={nextId => {
              setTamTruCardFilter(nextId);
              setFilters(prev => ({
                ...prev,
                tamTruStatus:
                  nextId === 'all'
                    ? ''
                    : nextId === 'unregistered' || nextId === 'overdue3'
                      ? 'unregistered'
                      : 'registered',
              }));
              setPage(1);
            }}
            onOpenBatchUpdate={() =>
              setTamTruBatchState({
                open: true,
                targetIds: Array.from(selectedIds),
                initialTab: selectedIds.size > 0 ? 'selected' : 'reconcile',
              })
            }
            onOpenTamTruExport={() => setShowTamTruExport(true)}
            onOpenAddressStandardize={() => setShowAddressStandardize(true)}
            addressNeedsReviewCount={addressNeedsReviewCount}
            onBulkUpdateFallback={bulkUpdateWorkers}
            onRefreshWorkers={refreshWorkers}
            actorName={currentUser?.name || currentUser?.email || 'Quản lý'}
            onAuditLog={detail => {
              try {
                addLog(currentUser?.email || 'system', 'Đổi trạng thái tạm trú', detail);
              } catch {}
            }}
          />
        )}

      {hubTab === 'teams' ? (
        <TeamsManagementClient embedded />
      ) : (
        <>
      <WorkerFilters filters={filters} onChange={f => { setFilters(f); setPage(1); }} workers={workers} />

      {/* 1-Tap Quick Smart Filter Chips + Column/Density Picker + Data Hygiene Trigger */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2 grow min-w-0">
          <button
            type="button"
            style={{display: quickChip !== 'overdue_tamtru' && hygieneStats.overdueTamTru.length === 0 ? 'none' : undefined}}
            onClick={() => { setQuickChip(c => c === 'overdue_tamtru' ? 'none' : 'overdue_tamtru'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'overdue_tamtru'
                ? 'tint-wn border-wn text-wn shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <Clock size={13} className={hygieneStats.overdueTamTru.length > 0 ? 'text-wn' : ''} />
            <span>Quá hạn tạm trú &gt;{policy.tamTruOverdueDays} ngày</span>
            <span className="font-tabular font-bold">{hygieneStats.overdueTamTru.length}</span>
          </button>

          <button
            type="button"
            style={{display: quickChip !== 'missing_cccd_phone' && hygieneStats.missingInfo.length === 0 ? 'none' : undefined}}
            onClick={() => { setQuickChip(c => c === 'missing_cccd_phone' ? 'none' : 'missing_cccd_phone'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'missing_cccd_phone'
                ? 'tint-wn border-wn text-wn shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <AlertTriangle size={13} className={hygieneStats.missingInfo.length > 0 ? 'text-wn' : ''} />
            <span>Thiếu CCCD/SĐT</span>
            <span className="font-tabular font-bold">{hygieneStats.missingInfo.length}</span>
          </button>

          <button
            type="button"
            onClick={() => { setQuickChip(c => c === 'entered_today' ? 'none' : 'entered_today'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'entered_today'
                ? 'bg-okbg/40 border-ok2 text-ok shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <CalendarCheck size={13} className="text-ok" />
            <span>Vào hôm nay</span>
            <span className="font-tabular font-bold">{enteredTodayCount}</span>
          </button>

          <button
            type="button"
            onClick={() => { setQuickChip(c => c === 'no_bed' ? 'none' : 'no_bed'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'no_bed'
                ? 'bg-bdg border-pri2 text-lnk shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <BedDouble size={13} className="text-lnk" />
            <span>Chưa gắn giường</span>
            <span className="font-tabular font-bold">{hygieneStats.noBed.length}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Desktop Smart 7-Column / Full 16-Column Mode Switcher */}
          <div
            className="hidden md:inline-flex items-center p-0.5 rounded-lg bg-surf border border-bdr2 shrink-0"
            role="group"
            aria-label="Chế độ hiển thị bảng công nhân"
          >
            <button
              type="button"
              onClick={() => toggleCompactTableView(true)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                compactTableView ? 'bg-pri text-white' : 'text-mu hover:text-tx'
              }`}
              title="Gọn 7 cột chính — không cần cuộn ngang trên laptop"
            >
              Gọn 7 cột
            </button>
            <button
              type="button"
              onClick={() => toggleCompactTableView(false)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                !compactTableView ? 'bg-pri text-white' : 'text-mu hover:text-tx'
              }`}
              title="Đầy đủ 16 cột chi tiết (có thể ẩn/hiện từng cột)"
            >
              Đầy đủ
            </button>
          </div>

          {/* Desktop Column Visibility & Density Picker */}
          <div ref={columnPopoverRef} className="relative hidden md:block">
            <button
              type="button"
              onClick={() => setShowColumnPopover(prev => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                showColumnPopover || (!compactTableView && tablePrefs.hiddenColumns.length > 0) || tablePrefs.density === 'compact'
                  ? 'bg-bdg border-pri2/50 text-lnk'
                  : 'bg-surf border-bdr2 text-tx hover:bg-act'
              }`}
              title="Chọn mật độ dòng và ẩn/hiện cột bảng"
            >
              <Columns3 size={13} />
              <span>{compactTableView ? 'Mật độ' : 'Cột & Mật độ'}</span>
              {!compactTableView && tablePrefs.hiddenColumns.length > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-pri text-white text-[10px] font-tabular font-bold">
                  -{tablePrefs.hiddenColumns.length}
                </span>
              )}
            </button>

            {showColumnPopover && (
              <div className="absolute right-0 top-full mt-1.5 w-72 rounded-2xl dropdown-menu-panel p-3 z-40 fade-in space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-mu flex items-center gap-1">
                      <Rows3 size={12} /> Mật độ dòng
                    </span>
                    <button
                      type="button"
                      onClick={resetTablePrefs}
                      className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                    >
                      Mặc định
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      { id: 'comfortable', label: 'Tiêu chuẩn' },
                      { id: 'compact', label: 'Gọn (nhiều dòng)' },
                    ] as const).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateTableDensity(opt.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                          tablePrefs.density === opt.id
                            ? 'bg-pri text-white border-pri'
                            : 'bg-surf text-tx border-bdr hover:bg-act'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {!compactTableView && (
                  <div className="border-t border-bdr pt-2.5 space-y-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-mu block">
                      Hiển thị cột trên bảng
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 max-h-56 overflow-y-auto scrollbar-thin pr-1">
                      {TOGGLEABLE_WORKER_COLUMNS.map(col => {
                        const visible = !hiddenColumnsSet.has(col.key);
                        return (
                          <label
                            key={col.key}
                            className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-act cursor-pointer text-xs text-tx select-none"
                          >
                            <input
                              type="checkbox"
                              checked={visible}
                              onChange={() => toggleTableColumn(col.key)}
                              className="w-3.5 h-3.5 rounded accent-primary cursor-pointer"
                            />
                            <span className="truncate">{col.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {!showSaveViewInput && savedViews.length === 0 && (
            <button
              type="button"
              onClick={() => setShowSaveViewInput(true)}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-dashed border-bdr2 text-[11px] font-semibold text-mu hover:text-lnk hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
              title="Lưu tổ hợp bộ lọc hiện tại để mở nhanh lần sau"
            >
              <BookmarkPlus size={12} />
              <span>Lưu bộ lọc</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowDataHygiene(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border border-bdr2 bg-surf text-lnk hover:bg-act transition-colors cursor-pointer shrink-0"
          >
            <Sparkles size={13} />
            <span className="hidden xl:inline">Làm sạch dữ liệu</span>
            <span className="xl:hidden">Làm sạch</span>
            {hygieneStats.totalIssues > 0 && (
              <span className="px-1.5 py-0.2 rounded-md bg-wn/20 text-wn font-tabular text-[11px]">
                {hygieneStats.totalIssues}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Saved Filter Views Strip (only shown when views exist or adding a new view) */}
      {(savedViews.length > 0 || showSaveViewInput) && (
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <span className="text-[11px] font-bold text-mu inline-flex items-center gap-1 mr-0.5">
            <Bookmark size={12} /> Bộ lọc đã lưu:
          </span>
          {savedViews.map(v => (
            <div
              key={v.id}
              className="inline-flex items-center rounded-lg border border-bdr2 bg-surf hover:border-pri2/50 overflow-hidden transition-colors"
            >
              <button
                type="button"
                onClick={() => handleApplySavedView(v)}
                className="px-2.5 py-1 text-[11px] font-semibold text-tx hover:text-lnk hover:bg-act/60 transition-colors cursor-pointer"
                title="Bấm để áp dụng nhanh bộ lọc này"
              >
                {v.name}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteSavedView(v.id)}
                aria-label={`Xóa bộ lọc ${v.name}`}
                className="px-1.5 py-1 text-mu hover:text-dgr hover:bg-dgrbg/50 border-l border-bdr transition-colors cursor-pointer"
              >
                <X size={11} />
              </button>
            </div>
          ))}
          {showSaveViewInput ? (
            <div className="inline-flex items-center gap-1 bg-surf border border-pri2/60 rounded-lg px-2 py-0.5">
              <input
                autoFocus
                value={newViewName}
                onChange={e => setNewViewName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSaveCurrentView();
                  if (e.key === 'Escape') { setShowSaveViewInput(false); setNewViewName(''); }
                }}
                placeholder="VD: KTX 1 chưa ĐK tạm trú..."
                className="bg-transparent text-xs text-tx placeholder-mu focus:outline-none w-44 py-0.5"
              />
              <button
                type="button"
                onClick={handleSaveCurrentView}
                className="px-2 py-0.5 rounded bg-pri text-white text-[11px] font-bold cursor-pointer"
              >
                Lưu
              </button>
              <button
                type="button"
                onClick={() => { setShowSaveViewInput(false); setNewViewName(''); }}
                className="p-0.5 text-mu hover:text-tx cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowSaveViewInput(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-dashed border-bdr2 text-[11px] font-semibold text-lnk hover:bg-bdg/50 transition-colors cursor-pointer"
            >
              <BookmarkPlus size={12} />
              <span>Lưu bộ lọc hiện tại</span>
            </button>
          )}
        </div>
      )}

      <BulkActionBar
        selectedCount={selectedIds.size}
        onDelete={canBulkDelete ? () => setDeleteTarget(workers.filter(w => selectedIds.has(w.id))) : undefined}
        onBulkTamTru={handleBulkTamTru}
        onBulkSmartAssign={() => setShowBatchSmartAssign(true)}
        onBulkMove={() => setShowBulkTransfer(true)}
        onClear={() => setSelectedIds(new Set())}
      />

      <WorkerTable
        workers={paginated}
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={handleSort}
        selectedIds={selectedIds}
        onSelectChange={setSelectedIds}
        allIds={paginated.map(w => w.id)}
        onView={setViewingWorker}
        onEdit={setEditingWorker}
        onDelete={canDeleteSingle ? w => setDeleteTarget(w) : undefined}
        onToggleTamTru={handleToggleTamTru}
        canWriteBlock={canWriteBlock}
        rowOffset={rowOffset}
        hiddenColumns={hiddenColumnsSet}
        density={tablePrefs.density}
        getDisciplineSummary={disciplineIndex?.getSummary}
        compactView={compactTableView}
        activeWorkerId={viewingWorker?.id ?? null}
      />

      {/* Pagination */}
      <div className="mt-4 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs sm:text-sm text-mu">
          <span>Hiển thị</span>
          <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }} className="bg-surf border border-bdr text-tx rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-pri2">
            {[20, 50, 100, 200].map(n => <option key={n} value={n}>{n}</option>)}
            <option value={0}>Tất cả (Cuộn ảo 60fps)</option>
          </select>
          <span>bản ghi (Tổng: <strong className="text-tx font-tabular">{filtered.length.toLocaleString('vi-VN')}</strong>)</span>
        </div>
        {!isVirtualAllMode && (
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(1)} disabled={page === 1} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">«</button>
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">‹</button>
            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              const p = Math.max(1, Math.min(totalPages - 4, page - 2)) + i;
              return (
                <button key={p} onClick={() => setPage(p)} className={`min-w-[36px] min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition-all ${page === p ? 'bg-primary text-primary-foreground' : 'btn-ghost'}`}>{p}</button>
              );
            })}
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages || totalPages === 0} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">›</button>
            <button onClick={() => setPage(totalPages)} disabled={page === totalPages || totalPages === 0} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">»</button>
          </div>
        )}
      </div>
        </>
      )}

      {showAddModal && (
        <WorkerFormModal
          worker={null}
          prefillData={reentryPrefill}
          onSave={handleSave}
          onClose={() => { setShowAddModal(false); setReentryPrefill(null); }}
          allWorkers={workers}
        />
      )}
      {showQuickReentry && (
        <QuickReentryModal
          activeWorkers={workers}
          onSelectReentry={prefill => {
            setShowQuickReentry(false);
            setReentryPrefill(prefill);
            setShowAddModal(true);
          }}
          onClose={() => setShowQuickReentry(false)}
        />
      )}
      {editingWorker && <WorkerFormModal worker={editingWorker} onSave={handleSave} onClose={() => setEditingWorker(null)} allWorkers={workers} />}
      {viewingWorker && (() => {
        const idx = paginated.findIndex(item => item.id === viewingWorker.id);
        return (
          <WorkerDetailModal
            worker={viewingWorker}
            onClose={() => setViewingWorker(null)}
            onEdit={w => { setViewingWorker(null); setEditingWorker(w); }}
            canEdit={canWriteBlock(viewingWorker.day, viewingWorker.ktx)}
            onDelete={canDeleteSingle && canWriteBlock(viewingWorker.day, viewingWorker.ktx) ? w => { setViewingWorker(null); setDeleteTarget(w); } : undefined}
            onNavigatePrev={idx > 0 ? () => setViewingWorker(paginated[idx - 1]) : undefined}
            onNavigateNext={idx >= 0 && idx < paginated.length - 1 ? () => setViewingWorker(paginated[idx + 1]) : undefined}
            positionLabel={idx >= 0 ? `${idx + 1}/${paginated.length}` : undefined}
          />
        );
      })()}
      {deleteTarget && canDeleteSingle && <DeleteConfirmModal target={deleteTarget} onConfirm={(payload) => handleDelete(deleteTarget, payload)} onClose={() => setDeleteTarget(null)} />}
      {isAdmin&&stayReview&&<StayReview scope={filters.ktx||(selectedKtxScope==='all'?'':selectedKtxScope)||''} workers={workers} zones={reviewZones} preview={reviewHidden} loading={reviewLoading} close={()=>setStayReview(false)} refresh={()=>refreshWorkers({forceFull:true})}/>}
      {showImport && <ExcelImportModal onClose={() => setShowImport(false)} onImport={handleImport} existingWorkers={workers} />}
      {showTamTruExport && (
        <TamTruExportModal
          workers={filtered}
          onClose={() => setShowTamTruExport(false)}
          onOpenBatchUpdate={ids => {
            setShowTamTruExport(false);
            setTamTruBatchState({ open: true, targetIds: ids, initialTab: 'selected' });
          }}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
        />
      )}
      {tamTruBatchState.open && (
        <TamTruBatchUpdateModal
          allWorkers={workers}
          initialTargetIds={tamTruBatchState.targetIds}
          initialTab={tamTruBatchState.initialTab}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
          onConfirm={handleConfirmTamTruBatchUpdate}
          onClose={() => setTamTruBatchState(prev => ({ ...prev, open: false }))}
        />
      )}
      {showDataHygiene && (
        <DataHygieneModal
          workers={workers}
          onClose={() => setShowDataHygiene(false)}
          onEditWorker={w => {
            setShowDataHygiene(false);
            setEditingWorker(w);
          }}
          onBulkMarkTamTru={handleBulkMarkTamTruByIds}
          onAutoFixed={async summaryDetail => {
            await refreshWorkers();
            writeAuditLog('UPDATE', summaryDetail);
          }}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
        />
      )}
      {showAddressStandardize && (
        <AddressStandardizationModal
          open={showAddressStandardize}
          onClose={() => setShowAddressStandardize(false)}
          workers={workers}
          ktxScope={selectedKtxScope}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
          onSaveBatch={async updates => {
            await bulkUpdateAddresses(updates);
            writeAuditLog(
              'UPDATE',
              `Chuẩn hóa địa chỉ sau sáp nhập 2025 cho ${updates.length} công nhân`
            );
          }}
        />
      )}
      {showBulkAssignKtx && isAdmin && <BulkAssignKtxModal workers={workers} onClose={() => setShowBulkAssignKtx(false)} onAssign={handleBulkAssignKtx} />}
      {showBulkTransfer && (
        <BulkTransferWorkersModal
          selectedWorkers={workers.filter(w => selectedIds.has(w.id))}
          allWorkers={workers}
          roomCapacities={roomCapacities}
          onClose={() => setShowBulkTransfer(false)}
          onTransfer={handleBulkTransfer}
          isAdmin={isAdmin}
          canWriteBlock={canWriteBlock}
        />
      )}
      {showBatchSmartAssign && (
        <BatchSmartAssignModal
          selectedWorkers={workers.filter(w => selectedIds.has(w.id))}
          allWorkers={workers}
          facilities={facilitiesCatalog}
          roomGenderMap={loadSavedRoomGenderMap()}
          applying={applyingSmartAssign}
          onApplyPlan={handleApplyBatchSmartAssign}
          onClose={() => setShowBatchSmartAssign(false)}
          isAdmin={isAdmin}
          canWriteBlock={canWriteBlock}
        />
      )}
      {batchReconcileTab && (
        <BatchCheckoutReconcileModal
          workers={workers}
          initialTab={batchReconcileTab}
          onClose={() => setBatchReconcileTab(null)}
        />
      )}
      {showDeleteAll && isAdmin && <DeleteAllConfirmModal onConfirm={handleDeleteAll} onClose={() => setShowDeleteAll(false)} loading={deleteAllLoading} />}
      {showBulkDeleteFilter && isAdmin && <BulkDeleteByFilterModal workers={workers} onClose={() => setShowBulkDeleteFilter(false)} onDelete={handleBulkDeleteByFilter} />}
      </div>
    </div>
  );
}

function useLiveStructure() {
  const {currentUser} = useAuth();
  const {visible} = useHubFilter(currentUser?.id, currentUser?.role === 'super_admin');
  const {ktxNames, ktxGroups} = useKtxStructure();
  return {visible, ktxGroups, ktxNames: useMemo(() => ktxNames.filter(visible), [ktxNames, visible])};
}
