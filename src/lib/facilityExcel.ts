import * as XLSX from 'xlsx';
import { saveWorkbook } from '@/lib/exportExcel';
import {
  BUNK_CAPACITY_MULTIPLIER,
  deriveBunkBedSets,
  deriveCapacityFromBunks,
  isCustomCapacity,
} from '@/lib/facilityCapacity';

export interface FacilityExcelRecord {
  ktx: string;
  day: string;
  phong_khu_vuc: string;
  so_bo_giuong: number;
  giuong: number;
  dieu_hoa: number;
  tu: number;
  quat: number;
  o_cam_dien: number;
  remote: number;
  bong_tuyp: number;
  ban_an: number;
  ghe_an: number;
  ghi_chu: string;
  room_type: 'accommodation' | 'functional';
  is_visible: boolean;
}

export type LegacyBedInterpretation = 'capacity' | 'bunk_sets';

export interface ParsedFacilityDraftRow extends FacilityExcelRecord {
  /** Present when the sheet only had a single ambiguous "Giường" column. */
  legacyBedValue: number | null;
  hasExplicitBunk: boolean;
  hasExplicitCapacity: boolean;
}

export interface FacilityWorkbookParseResult {
  draftRows: ParsedFacilityDraftRow[];
  needsLegacyBedConfirmation: boolean;
  legacyRowCount: number;
  sampleLegacyValues: number[];
  recommendedLegacyMode: LegacyBedInterpretation;
  sheetNamesUsed: string[];
  skippedGuideSheets: string[];
}

export const STANDARD_FACILITY_HEADERS = [
  'STT',
  'Khu KTX',
  'Dãy',
  'Phòng / Khu vực',
  'Loại phòng',
  'Hiển thị sơ đồ',
  'Giường tầng (bộ)',
  'Sức chứa (chỗ)',
  'Điều hòa',
  'Tủ',
  'Quạt',
  'Ổ cắm điện',
  'Remote',
  'Bóng tuýp',
  'Bàn ăn',
  'Ghế ăn',
  'Ghi chú',
] as const;

type ParsedColField =
  | 'stt'
  | 'ktx'
  | 'day'
  | 'phong_khu_vuc'
  | 'room_type'
  | 'is_visible'
  | 'so_bo_giuong'
  | 'suc_chua'
  | 'legacy_giuong'
  | 'dieu_hoa'
  | 'tu'
  | 'quat'
  | 'o_cam_dien'
  | 'remote'
  | 'bong_tuyp'
  | 'ban_an'
  | 'ghe_an'
  | 'ghi_chu';

function normalizeHeader(h: string): string {
  return h.toString().trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

function normalizeLoose(h: string): string {
  return stripDiacritics(normalizeHeader(h));
}

function normalizeDayNha(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^(?:dãy|day)\s+/i.test(trimmed)) return trimmed;
  if (/^\d+$/.test(trimmed)) return `Dãy ${trimmed}`;
  return trimmed;
}

function normalizeKtxName(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const match = trimmed.match(/^ktx\s*(\d+)$/i);
  if (match) return `KTX ${match[1]}`;
  if (/^\d+$/.test(trimmed)) return `KTX ${trimmed}`;
  return trimmed;
}

const COLUMN_MAP_EXACT: Record<string, ParsedColField> = {
  'stt': 'stt',
  // KTX
  'ktx': 'ktx', 'khu ktx': 'ktx', 'ký túc xá': 'ktx', 'ky tuc xa': 'ktx', 'cơ sở': 'ktx', 'co so': 'ktx',
  // Dãy
  'dãy': 'day', 'day': 'day', 'dây': 'day', 'dãy/khu': 'day', 'day/khu': 'day', 'dãy nhà': 'day', 'day nha': 'day',
  // Loại phòng — MUST BE BEFORE general 'phong'
  'loại phòng': 'room_type', 'loai phong': 'room_type', 'loại': 'room_type', 'loai': 'room_type',
  'phân loại': 'room_type', 'phan loai': 'room_type', 'phân loại phòng': 'room_type', 'phan loai phong': 'room_type',
  'chức năng': 'room_type', 'chuc nang': 'room_type', 'room type': 'room_type', 'room_type': 'room_type',
  // Hiển thị sơ đồ
  'hiển thị sơ đồ': 'is_visible', 'hien thi so do': 'is_visible', 'hiển thị': 'is_visible', 'hien thi': 'is_visible',
  'hiển thị trên sơ đồ': 'is_visible', 'hien thi tren so do': 'is_visible', 'sơ đồ': 'is_visible', 'so do': 'is_visible',
  'ẩn/hiện': 'is_visible', 'an/hien': 'is_visible', 'is_visible': 'is_visible', 'visible': 'is_visible',
  // Phòng / Khu vực
  'phòng / khu vực': 'phong_khu_vuc', 'phong / khu vuc': 'phong_khu_vuc',
  'phòng/khu vực': 'phong_khu_vuc', 'phong/khu vuc': 'phong_khu_vuc',
  'phòng': 'phong_khu_vuc', 'phong': 'phong_khu_vuc',
  'phòng số': 'phong_khu_vuc', 'phong so': 'phong_khu_vuc',
  'tên phòng': 'phong_khu_vuc', 'ten phong': 'phong_khu_vuc',
  'số phòng': 'phong_khu_vuc', 'so phong': 'phong_khu_vuc',
  'khu vực': 'phong_khu_vuc', 'khu vuc': 'phong_khu_vuc',
  'phòng/khu': 'phong_khu_vuc', 'phong khu vuc': 'phong_khu_vuc',
  // Giường tầng (bộ) — explicit bunk sets
  'giường tầng (bộ)': 'so_bo_giuong', 'giuong tang (bo)': 'so_bo_giuong',
  'giường tầng': 'so_bo_giuong', 'giuong tang': 'so_bo_giuong',
  'số bộ giường tầng': 'so_bo_giuong', 'so bo giuong tang': 'so_bo_giuong',
  'số bộ giường': 'so_bo_giuong', 'so bo giuong': 'so_bo_giuong',
  'bộ giường tầng': 'so_bo_giuong', 'bo giuong tang': 'so_bo_giuong',
  'bộ giường': 'so_bo_giuong', 'bo giuong': 'so_bo_giuong',
  'số giường tầng': 'so_bo_giuong', 'so giuong tang': 'so_bo_giuong',
  'so_bo_giuong': 'so_bo_giuong',
  // Sức chứa (chỗ) — explicit capacity
  'sức chứa (chỗ)': 'suc_chua', 'suc chua (cho)': 'suc_chua',
  'sức chứa': 'suc_chua', 'suc chua': 'suc_chua',
  'số chỗ': 'suc_chua', 'so cho': 'suc_chua',
  'số chỗ nằm': 'suc_chua', 'so cho nam': 'suc_chua',
  'số chỗ ở': 'suc_chua', 'so cho o': 'suc_chua',
  'chỗ nằm': 'suc_chua', 'cho nam': 'suc_chua',
  'giường (chỗ)': 'suc_chua', 'giuong (cho)': 'suc_chua',
  'capacity': 'suc_chua', 'suc_chua': 'suc_chua',
  // Legacy ambiguous single column "Giường"
  'giường': 'legacy_giuong', 'giuong': 'legacy_giuong',
  'số giường': 'legacy_giuong', 'so giuong': 'legacy_giuong',
  // Thiết bị khác
  'điều hòa': 'dieu_hoa', 'dieu hoa': 'dieu_hoa', 'điều hoà': 'dieu_hoa', 'ac': 'dieu_hoa',
  'dieu hòa': 'dieu_hoa', 'điều hoa': 'dieu_hoa',
  'tủ': 'tu', 'tu': 'tu', 'số tủ': 'tu', 'tủ cá nhân': 'tu', 'tu ca nhan': 'tu', 'tủ đồ': 'tu', 'tu do': 'tu',
  'quạt': 'quat', 'quat': 'quat', 'số quạt': 'quat', 'quạt treo': 'quat', 'quat treo': 'quat',
  'ổ cắm': 'o_cam_dien', 'o cam': 'o_cam_dien', 'ổ cắm điện': 'o_cam_dien', 'o cam dien': 'o_cam_dien',
  'ổ điện': 'o_cam_dien', 'o dien': 'o_cam_dien', 'ổ cắm dien': 'o_cam_dien',
  'remote': 'remote', 'điều khiển': 'remote', 'dieu khien': 'remote', 'điều khiên': 'remote', 'remote đh': 'remote',
  'bóng tuýp': 'bong_tuyp', 'bong tuyp': 'bong_tuyp', 'bóng đèn': 'bong_tuyp', 'bong den': 'bong_tuyp',
  'tuýp': 'bong_tuyp', 'tuyp': 'bong_tuyp', 'bóng tuyp': 'bong_tuyp',
  'bàn ăn': 'ban_an', 'ban an': 'ban_an', 'bàn': 'ban_an',
  'ghế ăn': 'ghe_an', 'ghe an': 'ghe_an', 'ghế': 'ghe_an',
  'ghi chú': 'ghi_chu', 'ghi chu': 'ghi_chu', 'note': 'ghi_chu', 'notes': 'ghi_chu',
};

function resolveColumnField(rawHeader: string): ParsedColField | null {
  const norm = normalizeHeader(rawHeader);
  const loose = normalizeLoose(rawHeader);
  if (!norm) return null;
  if (COLUMN_MAP_EXACT[norm]) return COLUMN_MAP_EXACT[norm];
  if (COLUMN_MAP_EXACT[loose]) return COLUMN_MAP_EXACT[loose];

  if (loose.includes('loai phong') || loose.includes('phan loai') || loose.includes('chuc nang') || loose === 'loai') return 'room_type';
  if (loose.includes('hien thi') || loose.includes('an/hien') || (loose.includes('so do') && !loose.includes('phong'))) return 'is_visible';
  if (loose === 'ktx' || loose.includes('khu ktx') || loose.includes('ky tuc xa') || loose.includes('co so')) return 'ktx';
  if (loose.includes('day') || loose.includes('khu nha')) return 'day';

  // Explicit bunk bed sets BEFORE generic giuong
  if (loose.includes('giuong tang') || loose.includes('bo giuong') || (loose.includes('giuong') && loose.includes('bo'))) {
    return 'so_bo_giuong';
  }
  // Explicit capacity BEFORE generic giuong
  if (loose.includes('suc chua') || loose.includes('so cho') || loose.includes('cho nam') || (loose.includes('giuong') && loose.includes('cho'))) {
    return 'suc_chua';
  }
  if (loose.includes('giuong')) return 'legacy_giuong';

  if (loose.includes('dieu hoa') || loose.includes('may lanh')) return 'dieu_hoa';
  if (loose.includes('o cam') || loose.includes('o dien')) return 'o_cam_dien';
  if (loose.includes('bong tuyp') || loose.includes('bong den') || loose.includes('tuyp')) return 'bong_tuyp';
  if (loose.includes('ban an') || loose === 'ban') return 'ban_an';
  if (loose.includes('ghe an') || loose === 'ghe') return 'ghe_an';
  if (loose.includes('remote') || loose.includes('dieu khien')) return 'remote';
  if (loose.includes('quat')) return 'quat';
  if (loose.includes('tu ca nhan') || loose.includes('tu do') || loose === 'tu' || loose === 'so tu') return 'tu';
  if (loose.includes('ghi chu') || loose.includes('note')) return 'ghi_chu';
  if (loose.includes('phong') || loose.includes('khu vuc')) return 'phong_khu_vuc';

  return null;
}

function isGuideSheetName(sheetName: string): boolean {
  const loose = normalizeLoose(sheetName);
  return (
    loose.includes('huong dan') ||
    loose.includes('huong_dan') ||
    loose === 'guide' ||
    loose === 'readme' ||
    loose === 'ghi chu' ||
    loose === 'notes'
  );
}

function resolveKtxFromSheetName(sheetName: string, fallbackKtx: string): string {
  const trimmed = sheetName.trim();
  const loose = normalizeLoose(trimmed);
  if (
    loose.includes('mau_csvc') ||
    loose.includes('mau csvc') ||
    loose.includes('co so vat chat') ||
    loose.includes('danh sach') ||
    loose === 'sheet1'
  ) {
    return fallbackKtx;
  }
  const compact = loose.replace(/\s+/g, '');
  const match = compact.match(/ktx(\d+)/);
  if (match) return `KTX ${match[1]}`;
  return trimmed || fallbackKtx;
}

function parseOptionalNonNegInt(cellVal: unknown): number | null {
  if (cellVal === undefined || cellVal === null) return null;
  if (typeof cellVal === 'string' && cellVal.trim() === '') return null;
  const num = Number(cellVal);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

function parseSheetToDraftRows(
  sheet: XLSX.WorkSheet,
  defaultKtxName: string
): { rows: ParsedFacilityDraftRow[]; hasLegacyOnly: boolean } {
  const jsonData: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  if (!jsonData || jsonData.length < 2) return { rows: [], hasLegacyOnly: false };

  const SEARCH_LIMIT = Math.min(12, jsonData.length);
  let headerRowIdx = -1;
  let bestMatchCount = 0;

  for (let i = 0; i < SEARCH_LIMIT; i++) {
    const row = jsonData[i] || [];
    let matchCount = 0;
    let hasStt = false;
    row.forEach(cell => {
      const field = resolveColumnField(String(cell ?? ''));
      if (field === 'stt') hasStt = true;
      else if (field) matchCount++;
    });
    if (hasStt && matchCount >= 3) {
      headerRowIdx = i;
      break;
    }
    if (matchCount > bestMatchCount) {
      bestMatchCount = matchCount;
      headerRowIdx = i;
    }
  }

  if (headerRowIdx === -1) return { rows: [], hasLegacyOnly: false };

  const headerRow = jsonData[headerRowIdx] || [];
  const headerMap: Record<number, ParsedColField> = {};
  let sttColIdx = -1;
  let hasBunkCol = false;
  let hasCapCol = false;
  let hasLegacyBedCol = false;

  headerRow.forEach((cell, colIdx) => {
    const field = resolveColumnField(String(cell ?? ''));
    if (field === 'stt') {
      sttColIdx = colIdx;
    } else if (field) {
      headerMap[colIdx] = field;
      if (field === 'so_bo_giuong') hasBunkCol = true;
      if (field === 'suc_chua') hasCapCol = true;
      if (field === 'legacy_giuong') hasLegacyBedCol = true;
    }
  });

  // If both legacy_giuong AND suc_chua exist in the same sheet, treat legacy_giuong as so_bo_giuong
  if (hasLegacyBedCol && hasCapCol && !hasBunkCol) {
    Object.keys(headerMap).forEach(idxStr => {
      const idx = Number(idxStr);
      if (headerMap[idx] === 'legacy_giuong') {
        headerMap[idx] = 'so_bo_giuong';
      }
    });
    hasBunkCol = true;
    hasLegacyBedCol = false;
  }
  // If both legacy_giuong AND so_bo_giuong exist, treat legacy_giuong as suc_chua
  if (hasLegacyBedCol && hasBunkCol && !hasCapCol) {
    Object.keys(headerMap).forEach(idxStr => {
      const idx = Number(idxStr);
      if (headerMap[idx] === 'legacy_giuong') {
        headerMap[idx] = 'suc_chua';
      }
    });
    hasCapCol = true;
    hasLegacyBedCol = false;
  }

  const hasLegacyOnly = hasLegacyBedCol && !hasBunkCol && !hasCapCol;
  const results: ParsedFacilityDraftRow[] = [];

  for (let i = headerRowIdx + 1; i < jsonData.length; i++) {
    const row = jsonData[i];
    if (!row || row.every(c => c === '' || c === null || c === undefined)) continue;

    let ktx = defaultKtxName;
    let day = '';
    let phong_khu_vuc = '';
    let room_type: 'accommodation' | 'functional' = 'accommodation';
    let is_visible = true;
    let hasExplicitRoomType = false;
    let hasExplicitVisibility = false;

    let rawBunk: number | null = null;
    let rawCap: number | null = null;
    let rawLegacyBed: number | null = null;

    let dieu_hoa = 0;
    let tu = 0;
    let quat = 0;
    let o_cam_dien = 0;
    let remote = 0;
    let bong_tuyp = 0;
    let ban_an = 0;
    let ghe_an = 0;
    let ghi_chu = '';

    Object.entries(headerMap).forEach(([colIdxStr, field]) => {
      const colIdx = Number(colIdxStr);
      const cellVal = row[colIdx];
      if (cellVal === undefined || cellVal === null) return;
      const strVal = String(cellVal).trim();

      switch (field) {
        case 'ktx':
          if (strVal) ktx = normalizeKtxName(strVal);
          break;
        case 'day':
          if (strVal) day = normalizeDayNha(strVal);
          break;
        case 'phong_khu_vuc':
          if (strVal) phong_khu_vuc = strVal;
          break;
        case 'room_type': {
          const lower = strVal.toLowerCase();
          if (
            lower.includes('chức năng') ||
            lower.includes('chuc nang') ||
            lower.includes('functional') ||
            lower.includes('bql') ||
            lower.includes('kho') ||
            lower.includes('y tế') ||
            lower.includes('y te')
          ) {
            room_type = 'functional';
            hasExplicitRoomType = true;
          } else if (
            lower.includes('ở') ||
            lower.includes('o') ||
            lower.includes('accommodation') ||
            lower.includes('công nhân') ||
            lower.includes('cong nhan')
          ) {
            room_type = 'accommodation';
            hasExplicitRoomType = true;
          }
          break;
        }
        case 'is_visible': {
          const lower = strVal.toLowerCase();
          if (
            lower === 'ẩn' ||
            lower === 'an' ||
            lower === 'hide' ||
            lower === 'hidden' ||
            lower === 'false' ||
            lower === '0' ||
            lower === 'không' ||
            lower === 'khong'
          ) {
            is_visible = false;
            hasExplicitVisibility = true;
          } else if (
            lower === 'hiện' ||
            lower === 'hien' ||
            lower === 'show' ||
            lower === 'true' ||
            lower === '1' ||
            lower === 'có' ||
            lower === 'co'
          ) {
            is_visible = true;
            hasExplicitVisibility = true;
          }
          break;
        }
        case 'so_bo_giuong':
          rawBunk = parseOptionalNonNegInt(cellVal);
          break;
        case 'suc_chua':
          rawCap = parseOptionalNonNegInt(cellVal);
          break;
        case 'legacy_giuong':
          rawLegacyBed = parseOptionalNonNegInt(cellVal);
          break;
        case 'dieu_hoa':
          dieu_hoa = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'tu':
          tu = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'quat':
          quat = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'o_cam_dien':
          o_cam_dien = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'remote':
          remote = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'bong_tuyp':
          bong_tuyp = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'ban_an':
          ban_an = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'ghe_an':
          ghe_an = parseOptionalNonNegInt(cellVal) ?? 0;
          break;
        case 'ghi_chu':
          ghi_chu = strVal;
          break;
      }
    });

    // Safeguard: room name mistakenly filled with "Phòng ở" or "Phòng chức năng"
    const normPhong = normalizeLoose(phong_khu_vuc);
    if (normPhong === 'phong o' || normPhong === 'phong chuc nang') {
      const sttVal = sttColIdx >= 0 ? String(row[sttColIdx] ?? '').trim() : '';
      if (sttVal && /^\d+$/.test(sttVal)) {
        phong_khu_vuc = `Phòng ${sttVal}`;
        if (!hasExplicitRoomType) {
          room_type = normPhong === 'phong chuc nang' ? 'functional' : 'accommodation';
        }
      }
    }

    // Auto-detect functional rooms by name if not explicit
    const lowerName = stripDiacritics(phong_khu_vuc.toLowerCase());
    if (
      lowerName.includes('nha an') ||
      lowerName.includes('y te') ||
      lowerName.includes('kho') ||
      lowerName.includes('bql') ||
      lowerName.includes('bao ve') ||
      lowerName.includes('hanh chinh') ||
      lowerName.includes('chuc nang')
    ) {
      if (!hasExplicitRoomType) room_type = 'functional';
      if (!hasExplicitVisibility) is_visible = false;
    }

    // Skip summary / total rows (TỔNG CỘNG, "90 phòng", etc.)
    const rawKtxLower = (ktx || '').toLowerCase();
    const rawDayLower = (day || '').toLowerCase();
    const rawPhongLower = (phong_khu_vuc || '').toLowerCase();
    const rawSttLower = sttColIdx >= 0 ? String(row[sttColIdx] ?? '').trim().toLowerCase() : '';
    if (
      rawSttLower.includes('tổng') ||
      rawSttLower.includes('tong') ||
      rawKtxLower.includes('tổng') ||
      rawKtxLower.includes('tong') ||
      rawDayLower.includes('tổng') ||
      rawDayLower.includes('tong') ||
      rawPhongLower.includes('tổng cộng') ||
      rawPhongLower.includes('tong cong') ||
      /^\d+\s*phòng$/i.test(rawPhongLower.trim())
    ) {
      continue;
    }

    // Skip blank pre-formatted template rows (no Dãy and no Phòng)
    if (!day && !phong_khu_vuc) continue;

    // Resolve bunk sets & capacity
    let so_bo_giuong = 0;
    let giuong = 0;

    if (room_type === 'functional') {
      so_bo_giuong = rawBunk ?? 0;
      giuong = rawCap !== null ? rawCap : (rawBunk !== null ? rawBunk * BUNK_CAPACITY_MULTIPLIER : 0);
    } else if (hasLegacyOnly) {
      const v = rawLegacyBed ?? 0;
      giuong = v;
      so_bo_giuong = deriveBunkBedSets(v, 'accommodation');
    } else {
      if (rawBunk !== null && rawCap !== null) {
        so_bo_giuong = rawBunk;
        giuong = rawCap;
      } else if (rawBunk !== null) {
        so_bo_giuong = rawBunk;
        giuong = deriveCapacityFromBunks(rawBunk, 'accommodation');
      } else if (rawCap !== null) {
        giuong = rawCap;
        so_bo_giuong = deriveBunkBedSets(rawCap, 'accommodation');
      }
    }

    results.push({
      ktx,
      day,
      phong_khu_vuc,
      so_bo_giuong,
      giuong,
      dieu_hoa,
      tu,
      quat,
      o_cam_dien,
      remote,
      bong_tuyp,
      ban_an,
      ghe_an,
      ghi_chu,
      room_type,
      is_visible,
      legacyBedValue: hasLegacyOnly && room_type === 'accommodation' ? (rawLegacyBed ?? 0) : null,
      hasExplicitBunk: rawBunk !== null,
      hasExplicitCapacity: rawCap !== null,
    });
  }

  return { rows: results, hasLegacyOnly };
}

export function parseFacilityWorkbook(
  workbook: XLSX.WorkBook,
  fallbackKtx = 'KTX Phước Vĩnh Tây'
): FacilityWorkbookParseResult {
  const allDrafts: ParsedFacilityDraftRow[] = [];
  const sheetNamesUsed: string[] = [];
  const skippedGuideSheets: string[] = [];
  let legacyRowCount = 0;
  const legacyPositiveValues: number[] = [];

  for (const sheetName of workbook.SheetNames) {
    if (isGuideSheetName(sheetName)) {
      skippedGuideSheets.push(sheetName);
      continue;
    }
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const defaultKtx = resolveKtxFromSheetName(sheetName, fallbackKtx);
    const { rows, hasLegacyOnly } = parseSheetToDraftRows(sheet, defaultKtx);
    if (rows.length > 0) {
      sheetNamesUsed.push(sheetName);
      allDrafts.push(...rows);
      if (hasLegacyOnly) {
        rows.forEach(r => {
          if (r.legacyBedValue !== null && r.legacyBedValue > 0) {
            legacyRowCount++;
            legacyPositiveValues.push(r.legacyBedValue);
          }
        });
      }
    }
  }

  // Recommend default interpretation for legacy single "Giường" column
  let recommendedLegacyMode: LegacyBedInterpretation = 'capacity';
  if (legacyPositiveValues.length > 0) {
    const sorted = [...legacyPositiveValues].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    recommendedLegacyMode = median <= 12 ? 'bunk_sets' : 'capacity';
  }

  const sampleLegacyValues = Array.from(new Set(legacyPositiveValues)).slice(0, 6);

  return {
    draftRows: allDrafts,
    needsLegacyBedConfirmation: legacyRowCount > 0,
    legacyRowCount,
    sampleLegacyValues,
    recommendedLegacyMode,
    sheetNamesUsed,
    skippedGuideSheets,
  };
}

export function finalizeParsedFacilityRows(
  draftRows: ParsedFacilityDraftRow[],
  legacyMode: LegacyBedInterpretation = 'capacity'
): {
  records: FacilityExcelRecord[];
  customCapacityCount: number;
} {
  let customCapacityCount = 0;
  const records: FacilityExcelRecord[] = draftRows.map(draft => {
    let so_bo_giuong = draft.so_bo_giuong;
    let giuong = draft.giuong;

    if (draft.room_type === 'functional') {
      so_bo_giuong = Math.max(0, Math.floor(Number(draft.so_bo_giuong) || 0));
      giuong = Math.max(0, Math.floor(Number(draft.giuong) || 0));
    } else if (draft.legacyBedValue !== null) {
      if (legacyMode === 'bunk_sets') {
        so_bo_giuong = draft.legacyBedValue;
        giuong = draft.legacyBedValue * BUNK_CAPACITY_MULTIPLIER;
      } else {
        giuong = draft.legacyBedValue;
        so_bo_giuong = deriveBunkBedSets(draft.legacyBedValue, 'accommodation');
      }
    }

    if (isCustomCapacity(so_bo_giuong, giuong, draft.room_type)) {
      customCapacityCount++;
    }

    return {
      ktx: draft.ktx,
      day: draft.day,
      phong_khu_vuc: draft.phong_khu_vuc,
      so_bo_giuong,
      giuong,
      dieu_hoa: draft.dieu_hoa,
      tu: draft.tu,
      quat: draft.quat,
      o_cam_dien: draft.o_cam_dien,
      remote: draft.remote,
      bong_tuyp: draft.bong_tuyp,
      ban_an: draft.ban_an,
      ghe_an: draft.ghe_an,
      ghi_chu: draft.ghi_chu,
      room_type: draft.room_type,
      is_visible: draft.is_visible,
    };
  });

  return { records, customCapacityCount };
}

/**
 * Generates and downloads the standardized 2-sheet Excel import template (`Mau_CSVC` + `Huong_dan`)
 * with auto-calculating capacity formulas (`=IF(E2="Phòng chức năng",0,IF(G2="","",G2*2))`).
 */
export function downloadFacilityTemplateExcel(defaultKtxName = 'KTX Phước Vĩnh Tây'): boolean {
  const ktx = (defaultKtxName || 'KTX Phước Vĩnh Tây').trim();

  const headerRow = [...STANDARD_FACILITY_HEADERS];
  const sampleRows: (string | number)[][] = [
    [
      1,
      ktx,
      'Dãy 1',
      'Phòng 1',
      'Phòng ở',
      'Hiện',
      10,
      20,
      2,
      20,
      4,
      10,
      2,
      6,
      0,
      0,
      'Phòng ở tiêu chuẩn (10 bộ giường tầng = 20 chỗ)',
    ],
    [
      2,
      ktx,
      'Dãy 1',
      'Phòng 2',
      'Phòng ở',
      'Hiện',
      10,
      18,
      2,
      18,
      4,
      10,
      2,
      6,
      0,
      0,
      'Ví dụ ngoại lệ: 10 bộ nhưng giới hạn 18 chỗ (gõ đè trực tiếp)',
    ],
    [
      3,
      ktx,
      'Dãy 1',
      'Phòng Y Tế',
      'Phòng chức năng',
      'Ẩn',
      0,
      0,
      1,
      2,
      2,
      4,
      1,
      2,
      1,
      2,
      'Phòng chức năng (không tính sức chứa)',
    ],
  ];

  // Add 100 ready-to-fill blank rows below the examples
  const TEMPLATE_EXTRA_ROWS = 100;
  const aoa: (string | number)[][] = [headerRow, ...sampleRows];
  for (let i = 0; i < TEMPLATE_EXTRA_ROWS; i++) {
    aoa.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
  }

  const wsMain = XLSX.utils.aoa_to_sheet(aoa);

  // Set live Excel formula for standard row 2 (`=IF(E2="Phòng chức năng",0,IF(G2="","",G2*2))`)
  // Row 3 intentionally keeps hardcoded value `18` to demonstrate manual override!
  // Row 4 and blank rows 5..104 all carry the auto-formula.
  const applyFormulaRow = (excelRowNum: number, cachedVal?: number) => {
    const cellRef = `H${excelRowNum}`;
    const cell: XLSX.CellObject = {
      t: 'n',
      f: `IF(E${excelRowNum}="Phòng chức năng",0,IF(G${excelRowNum}="","",G${excelRowNum}*${BUNK_CAPACITY_MULTIPLIER}))`,
    };
    if (cachedVal !== undefined) {
      cell.v = cachedVal;
    }
    wsMain[cellRef] = cell;
  };

  applyFormulaRow(2, 20);
  applyFormulaRow(4, 0);
  for (let r = 5; r <= 4 + TEMPLATE_EXTRA_ROWS; r++) {
    applyFormulaRow(r);
  }

  wsMain['!cols'] = [
    { wch: 6 },  // STT
    { wch: 22 }, // Khu KTX
    { wch: 11 }, // Dãy
    { wch: 18 }, // Phòng / Khu vực
    { wch: 18 }, // Loại phòng
    { wch: 15 }, // Hiển thị sơ đồ
    { wch: 18 }, // Giường tầng (bộ)
    { wch: 16 }, // Sức chứa (chỗ)
    { wch: 11 }, // Điều hòa
    { wch: 8 },  // Tủ
    { wch: 8 },  // Quạt
    { wch: 13 }, // Ổ cắm điện
    { wch: 10 }, // Remote
    { wch: 12 }, // Bóng tuýp
    { wch: 10 }, // Bàn ăn
    { wch: 10 }, // Ghế ăn
    { wch: 44 }, // Ghi chú
  ];

  // Sheet 2: Instructions
  const guideRows = [
    {
      'Cột': 'STT',
      'Bắt buộc': 'Khuyên dùng',
      'Định dạng / Giá trị hợp lệ': 'Số thứ tự 1, 2, 3...',
      'Quy tắc & Ghi chú': 'Giúp hệ thống nhận diện chính xác dòng tiêu đề khi Import.',
    },
    {
      'Cột': 'Khu KTX',
      'Bắt buộc': 'Có',
      'Định dạng / Giá trị hợp lệ': `VD: ${ktx}`,
      'Quy tắc & Ghi chú': 'Nhập đúng tên Khu KTX đang quản lý.',
    },
    {
      'Cột': 'Dãy',
      'Bắt buộc': 'Có',
      'Định dạng / Giá trị hợp lệ': 'VD: Dãy 1, Dãy 2... (gõ số 1 tự hiểu Dãy 1)',
      'Quy tắc & Ghi chú': 'Tên dãy nhà chứa phòng.',
    },
    {
      'Cột': 'Phòng / Khu vực',
      'Bắt buộc': 'Có',
      'Định dạng / Giá trị hợp lệ': 'VD: Phòng 1, Phòng 2, Phòng Y Tế...',
      'Quy tắc & Ghi chú': 'Tên phòng/khu vực duy nhất trong mỗi Dãy.',
    },
    {
      'Cột': 'Loại phòng',
      'Bắt buộc': 'Không',
      'Định dạng / Giá trị hợp lệ': 'Phòng ở  |  Phòng chức năng',
      'Quy tắc & Ghi chú': 'Mặc định là "Phòng ở". Chọn "Phòng chức năng" sẽ tự đưa Sức chứa về 0.',
    },
    {
      'Cột': 'Hiển thị sơ đồ',
      'Bắt buộc': 'Không',
      'Định dạng / Giá trị hợp lệ': 'Hiện  |  Ẩn',
      'Quy tắc & Ghi chú': 'Mặc định "Hiện" với phòng ở và "Ẩn" với phòng chức năng.',
    },
    {
      'Cột': 'Giường tầng (bộ)',
      'Bắt buộc': 'Có (phòng ở)',
      'Định dạng / Giá trị hợp lệ': 'Số nguyên >= 0 (VD: 10)',
      'Quy tắc & Ghi chú': 'Số bộ giường tầng vật lý để kiểm kê tài sản. 1 bộ giường tầng = 2 chỗ.',
    },
    {
      'Cột': 'Sức chứa (chỗ)',
      'Bắt buộc': 'Tự tính',
      'Định dạng / Giá trị hợp lệ': 'Mặc định = Giường tầng (bộ) × 2 (VD: 20)',
      'Quy tắc & Ghi chú': 'Cài sẵn công thức tự nhân 2. Nếu phòng có ngoại lệ (hỏng 1 tầng, giường đơn...), cứ gõ đè số chỗ thực tế — hệ thống sẽ lưu cả 2 số.',
    },
    {
      'Cột': 'Điều hòa → Ghế ăn',
      'Bắt buộc': 'Không',
      'Định dạng / Giá trị hợp lệ': 'Số nguyên >= 0',
      'Quy tắc & Ghi chú': 'Bỏ trống sẽ tự hiểu là 0.',
    },
    {
      'Cột': 'Ghi chú',
      'Bắt buộc': 'Không',
      'Định dạng / Giá trị hợp lệ': 'Văn bản tự do',
      'Quy tắc & Ghi chú': 'Có từ khóa "hỏng / sửa / bảo trì / lỗi / cháy" sẽ tự đánh dấu cảnh báo sự cố.',
    },
  ];

  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  wsGuide['!cols'] = [
    { wch: 20 },
    { wch: 14 },
    { wch: 38 },
    { wch: 68 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsMain, 'Mau_CSVC');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Huong_dan');

  return saveWorkbook(wb, 'Mau_Nhap_CSVC_KTX_Chuan.xlsx');
}

/**
 * Exports facilities list in the exact 17-column standard round-trip format
 * (export -> edit -> re-import with zero data loss).
 */
export function exportFacilitiesToExcel(
  rows: FacilityExcelRecord[],
  fileName: string,
  totals: Record<string, number>
): boolean {
  const exportData: Record<string, string | number>[] = rows.map((r, idx) => ({
    'STT': idx + 1,
    'Khu KTX': r.ktx,
    'Dãy': r.day,
    'Phòng / Khu vực': r.phong_khu_vuc,
    'Loại phòng': r.room_type === 'functional' ? 'Phòng chức năng' : 'Phòng ở',
    'Hiển thị sơ đồ': r.is_visible ? 'Hiện' : 'Ẩn',
    'Giường tầng (bộ)': r.so_bo_giuong,
    'Sức chứa (chỗ)': r.giuong,
    'Điều hòa': r.dieu_hoa,
    'Tủ': r.tu,
    'Quạt': r.quat,
    'Ổ cắm điện': r.o_cam_dien,
    'Remote': r.remote,
    'Bóng tuýp': r.bong_tuyp,
    'Bàn ăn': r.ban_an,
    'Ghế ăn': r.ghe_an,
    'Ghi chú': r.ghi_chu || '',
  }));

  exportData.push({
    'STT': '',
    'Khu KTX': 'TỔNG CỘNG',
    'Dãy': '',
    'Phòng / Khu vực': `${rows.length} phòng`,
    'Loại phòng': '',
    'Hiển thị sơ đồ': '',
    'Giường tầng (bộ)': totals['so_bo_giuong'] || 0,
    'Sức chứa (chỗ)': totals['giuong'] || 0,
    'Điều hòa': totals['dieu_hoa'] || 0,
    'Tủ': totals['tu'] || 0,
    'Quạt': totals['quat'] || 0,
    'Ổ cắm điện': totals['o_cam_dien'] || 0,
    'Remote': totals['remote'] || 0,
    'Bóng tuýp': totals['bong_tuyp'] || 0,
    'Bàn ăn': totals['ban_an'] || 0,
    'Ghế ăn': totals['ghe_an'] || 0,
    'Ghi chú': '',
  });

  const ws = XLSX.utils.json_to_sheet(exportData);
  ws['!cols'] = [
    { wch: 6 },
    { wch: 22 },
    { wch: 11 },
    { wch: 18 },
    { wch: 18 },
    { wch: 15 },
    { wch: 18 },
    { wch: 16 },
    { wch: 11 },
    { wch: 8 },
    { wch: 8 },
    { wch: 13 },
    { wch: 10 },
    { wch: 12 },
    { wch: 10 },
    { wch: 10 },
    { wch: 36 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Co_so_vat_chat');
  return saveWorkbook(wb, fileName);
}
