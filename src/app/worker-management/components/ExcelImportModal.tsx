'use client';
import React,{ useState,useMemo,useCallback,useRef,useEffect } from 'react';
import { toast } from 'sonner';
import { ImportUnconfirmed } from '@/lib/excelTransaction';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import { Worker,DEFAULT_ROOM_CAPACITY } from '@/data/workers';
import { Download,Upload,X,FileText,AlertCircle,AlertTriangle,FileCheck,ChevronLeft,ChevronRight,Building2,ShieldAlert } from 'lucide-react';
import { exportToExcel } from '@/lib/lazyExcel';
import { fetchRoomCapacities,resolveRoomCapacity,normalizeRoomLabel,RoomCapacityMap } from '@/lib/facilityCapacity';
import { loadSavedRoomGenderMap,fetchRoomLabelsAuthoritative,normalizeGender } from '@/lib/roomGender';
import { getVNDateString } from '@/lib/vnDate';
import {
fetchBlacklist,matchBlacklistInMemory,
type BlacklistRecord
} from '@/lib/disciplineService';
import { normalizePhong,useLiveStructure } from './workerToolHelpers';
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

export default function ExcelImportModal({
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
