import { Worker, calcSoNgay, naturalSortCompare } from '@/data/workers';
import {
  exportToExcel,
  exportFormattedSheetToExcel,
  type ExcelFormalDocumentOptions,
  type ExcelSignatureSlot,
} from '@/lib/lazyExcel';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { daysSinceVN, getVNDateString } from '@/lib/vnDate';
import {
  getDateExpiryStatus,
  getTamTruLoaiLabel,
  normalizeToDDMMYYYY,
  parseFlexibleVnDate,
  validateWorkerForTamTru,
  type TamTruExportTemplate,
  type TamTruValidationItem,
} from '@/lib/cccdHelpers';
import { getEffectivePostMergerAddress } from '@/lib/vnAddress2025';
import { loadOperationalPolicy } from '@/lib/operationalConfig';

export type TamTruExportScope = 'unregistered' | 'overdue' | 'expiring' | 'today' | 'all';
export type { TamTruExportTemplate };

export interface TamTruDocumentMeta {
  includeFormalHeader?: boolean;
  fromDate?: string;
  toDate?: string;
  location?: string;
  customTitle?: string;
  placeDateLine?: string;
}

export const DEFAULT_TAM_TRU_SIGNATURES: ExcelSignatureSlot[] = [
  { title: 'CÔNG AN XÃ', subtitle: '(Ký, ghi rõ họ tên và đóng dấu)' },
  { title: 'BAN CHỈ HUY', subtitle: '(Ký, ghi rõ họ tên)' },
  { title: 'BAN QUẢN LÝ KÝ TÚC XÁ', subtitle: '(Ký, ghi rõ họ tên)' },
];

export function buildTamTruPlaceDateLine(place = 'Phước Vĩnh Tây'): string {
  const todayIso = getVNDateString(); // YYYY-MM-DD
  const [y, m, d] = todayIso.split('-');
  return `${place}, ngày ${d} tháng ${m} năm ${y}`;
}

export function buildTamTruDocumentTitle(params: {
  fromDate?: string;
  toDate?: string;
  location?: string;
  customTitle?: string;
}): string {
  if (params.customTitle?.trim()) return params.customTitle.trim().toUpperCase();
  const from = (params.fromDate || '').trim();
  const to = (params.toDate || '').trim();
  const loc = (params.location || '').trim() || 'KTX Phước Vĩnh Tây';

  let timeClause = '';
  if (from && to && from !== to) {
    timeClause = ` từ ngày ${from} đến ngày ${to}`;
  } else if (from) {
    timeClause = ` từ ngày ${from}`;
  } else if (to) {
    timeClause = ` đến ngày ${to}`;
  }

  return `DANH SÁCH CÔNG NHÂN ĐĂNG KÝ LƯU TRÚ${timeClause} Ở ${loc}`.toUpperCase();
}

export function inferDefaultTamTruDocMeta(
  list: Worker[],
  ktxFilter?: string
): Required<Pick<TamTruDocumentMeta, 'fromDate' | 'toDate' | 'location' | 'placeDateLine'>> {
  const todayIso = getVNDateString();
  const todayVN = normalizeToDDMMYYYY(todayIso);

  let earliestTs = Infinity;
  let earliestVN = '';
  for (const w of list) {
    const raw = (w.ngayVaoKTX || '').trim();
    if (!raw) continue;
    const d = parseFlexibleVnDate(raw);
    if (d && d.getTime() < earliestTs) {
      earliestTs = d.getTime();
      earliestVN = normalizeToDDMMYYYY(raw);
    }
  }

  const ktxSet = Array.from(new Set(list.map(w => (w.ktx || '').trim()).filter(Boolean)));
  const location =
    ktxFilter && ktxFilter !== 'all'
      ? ktxFilter.trim()
      : ktxSet.length === 1
      ? ktxSet[0]
      : ktxSet.length > 1
      ? ktxSet.join(', ')
      : 'KTX Phước Vĩnh Tây';

  return {
    fromDate: earliestVN || todayVN,
    toDate: todayVN,
    location,
    placeDateLine: buildTamTruPlaceDateLine(),
  };
}

export function buildTamTruExcelDocOptions(
  list: Worker[],
  meta?: TamTruDocumentMeta,
  ktxFilter?: string
): ExcelFormalDocumentOptions {
  const defaults = inferDefaultTamTruDocMeta(list, ktxFilter);
  const fromDate = meta?.fromDate !== undefined ? meta.fromDate : defaults.fromDate;
  const toDate = meta?.toDate !== undefined ? meta.toDate : defaults.toDate;
  const location = meta?.location !== undefined ? meta.location : defaults.location;
  const placeDateLine = meta?.placeDateLine?.trim() || defaults.placeDateLine;
  const todayVN = normalizeToDDMMYYYY(getVNDateString());

  return {
    nationalHeader: true,
    title: buildTamTruDocumentTitle({
      fromDate,
      toDate,
      location,
      customTitle: meta?.customTitle,
    }),
    subtitle: `Địa điểm lưu trú: ${location || 'KTX Phước Vĩnh Tây'} · Tổng số: ${list.length} công nhân · Ngày xuất: ${todayVN}`,
    placeDateLine,
    signatures: DEFAULT_TAM_TRU_SIGNATURES,
  };
}

export interface TamTruExportResult {
  ok: boolean;
  count: number;
  fileName: string;
}

export interface TamTruValidationSummary {
  total: number;
  readyCount: number;
  missingCount: number;
  cccdExpiredCount: number;
  topMissingFields: Array<{ field: string; count: number }>;
  incompleteItems: TamTruValidationItem[];
}

function isCheckedOut(w: Worker): boolean {
  return Boolean(
    w.ngayRaKTX ||
    w.ghiChu?.includes('[Đã Check-out') ||
    w.ghiChu?.includes('[CHECKOUT]')
  );
}

function matchesEnteredToday(w: Worker, todayVN: string): boolean {
  const [y, m, d] = todayVN.split('-');
  const ddmmyyyy = `${d}/${m}/${y}`;
  const raw = (w.ngayVaoKTX || '').trim();
  if (raw === todayVN || raw === ddmmyyyy || raw.startsWith(todayVN)) return true;
  if (w.createdAt) {
    const days = daysSinceVN(w.createdAt);
    if (days === 0) return true;
  }
  return false;
}

export function filterWorkersForTamTru(
  workers: Worker[],
  scope: TamTruExportScope,
  ktxFilter?: string,
  overdueDaysOverride?: number
): Worker[] {
  const todayVN = getVNDateString();
  const overdueLimit = overdueDaysOverride ?? loadOperationalPolicy().tamTruOverdueDays;
  const active = workers.filter(w => {
    if (isCheckedOut(w)) return false;
    if (ktxFilter && ktxFilter !== 'all' && (w.ktx || '').trim() !== ktxFilter.trim()) {
      return false;
    }
    return true;
  });

  let filtered: Worker[];
  if (scope === 'unregistered') {
    filtered = active.filter(w => w.tamTruStatus !== 'registered');
  } else if (scope === 'overdue') {
    filtered = active.filter(w => {
      if (w.tamTruStatus === 'registered') return false;
      const days = daysSinceVN(w.ngayVaoKTX || w.createdAt);
      return days !== null && days > overdueLimit;
    });
  } else if (scope === 'expiring') {
    filtered = active.filter(w => {
      if (w.tamTruStatus !== 'registered') return false;
      const status = getDateExpiryStatus(w.tamTruHetHan, 15);
      return status.state === 'expired' || status.state === 'expiring';
    });
  } else if (scope === 'today') {
    filtered = active.filter(w => matchesEnteredToday(w, todayVN));
  } else {
    filtered = active;
  }

  return filtered.sort((a, b) => {
    const dCmp = naturalSortCompare(a.day || '', b.day || '');
    if (dCmp !== 0) return dCmp;
    const rCmp = naturalSortCompare(a.phongSo || '', b.phongSo || '');
    if (rCmp !== 0) return rCmp;
    return (a.hoVaTen || '').localeCompare(b.hoVaTen || '', 'vi');
  });
}

export function summarizeTamTruValidation(
  list: Worker[],
  template: TamTruExportTemplate
): TamTruValidationSummary {
  const fieldCounts = new Map<string, number>();
  const incompleteItems: TamTruValidationItem[] = [];
  let cccdExpiredCount = 0;

  for (const w of list) {
    const res = validateWorkerForTamTru(w, template);
    if (res.cccdExpired) cccdExpiredCount++;
    if (res.missingFields.length > 0) {
      incompleteItems.push(res);
      for (const f of res.missingFields) {
        fieldCounts.set(f, (fieldCounts.get(f) ?? 0) + 1);
      }
    }
  }

  const topMissingFields = Array.from(fieldCounts.entries())
    .map(([field, count]) => ({ field, count }))
    .sort((a, b) => b.count - a.count);

  return {
    total: list.length,
    readyCount: list.length - incompleteItems.length,
    missingCount: incompleteItems.length,
    cccdExpiredCount,
    topMissingFields,
    incompleteItems,
  };
}

/**
 * Canonical full-field row builder for exporting Worker Lists (Danh sách công nhân / Báo cáo KTX).
 * Guarantees 100% of CCCD identity fields, KTX room/bed info, unit/team leader info, and temporary residence fields.
 */
export function buildFullWorkerExportRows(list: Worker[]): Record<string, string | number>[] {
  return list.map((w, idx) => {
    const soNgay = calcSoNgay(w.ngayVaoKTX, w.ngayRaKTX);
    const tamTruExpiry = w.tamTruStatus === 'registered' ? getDateExpiryStatus(w.tamTruHetHan, 15) : null;
    const statusText =
      w.tamTruStatus === 'registered'
        ? tamTruExpiry?.state === 'expired' || tamTruExpiry?.state === 'expiring'
          ? `Đã đăng ký (${tamTruExpiry.label})`
          : 'Đã đăng ký'
        : 'Chưa đăng ký';

    const postMerger = getEffectivePostMergerAddress(w.hoKhauTinh, w.hoKhauMoi);

    return {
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
      'Quê quán (theo CCCD)': w.queQuan || '',
      'Nơi thường trú (theo CCCD)': w.hoKhauTinh || '',
      'Địa chỉ sau sáp nhập (2025)': postMerger.address || '',
      'Nghề nghiệp': (w.ngheNghiep || '').trim() || '',
      'Số điện thoại': w.soDienThoai || '',
      'KTX': w.ktx || '',
      'Dãy nhà': w.day || '',
      'Phòng': w.phongSo || '',
      'Giường': w.giuong || '',
      'Đơn vị': w.donVi || '',
      'Tiểu đoàn': w.tieuDoan || '',
      'Tổ trưởng': w.toTruong || '',
      'SĐT Tổ trưởng': w.sdtToTruong || '',
      'Ngày vào KTX': normalizeToDDMMYYYY(w.ngayVaoKTX),
      'Ngày ra KTX': normalizeToDDMMYYYY(w.ngayRaKTX),
      'Dự kiến lưu trú đến': normalizeToDDMMYYYY(w.ngayDuKienRa),
      'Số ngày lưu trú': soNgay ?? '',
      'Loại hình cư trú': getTamTruLoaiLabel(w.tamTruLoai),
      'Trạng thái tạm trú': statusText,
      'Ngày ĐK tạm trú': normalizeToDDMMYYYY(w.tamTruNgayDK),
      'Hạn tạm trú': normalizeToDDMMYYYY(w.tamTruHetHan),
      'Mã hồ sơ DVC': w.tamTruMaHoSo || '',
      'Ghi chú': w.ghiChu || '',
    };
  });
}

/**
 * Canonical full-field row builder for Temporary Residence declarations (Mẫu CT01 / ASM / Đợt nộp Công an xã).
 * Ensures every CCCD, personal, residence, KTX, and temporary-residence column is always exported completely.
 */
export function buildFullTamTruExportRows(
  list: Worker[],
  overdueDaysOverride?: number
): Record<string, string | number>[] {
  const overdueLimit = overdueDaysOverride ?? loadOperationalPolicy().tamTruOverdueDays;
  return list.map((w, idx) => {
    const stayDays = daysSinceVN(w.ngayVaoKTX || w.createdAt);
    const isOverdue = w.tamTruStatus !== 'registered' && stayDays !== null && stayDays > overdueLimit;
    const tamTruExpiry = w.tamTruStatus === 'registered' ? getDateExpiryStatus(w.tamTruHetHan, 15) : null;

    let statusText = 'Chưa đăng ký';
    if (w.tamTruStatus === 'registered') {
      if (tamTruExpiry?.state === 'expired' || tamTruExpiry?.state === 'expiring') {
        statusText = `Đã ĐK (${tamTruExpiry.label})`;
      } else {
        statusText = 'Đã đăng ký';
      }
    } else if (isOverdue) {
      statusText = `Quá hạn (${stayDays} ngày)`;
    }

    const postMerger = getEffectivePostMergerAddress(w.hoKhauTinh, w.hoKhauMoi);

    return {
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
      'Quê quán (theo CCCD)': w.queQuan || '',
      'Nơi thường trú (theo CCCD)': w.hoKhauTinh || '',
      'Địa chỉ sau sáp nhập (2025)': postMerger.address || '',
      'Nghề nghiệp': (w.ngheNghiep || '').trim() || '',
      'Số điện thoại': w.soDienThoai || '',
      'Nơi tạm trú (KTX)': w.ktx || 'KTX Phước Vĩnh Tây',
      'Dãy nhà': w.day || '',
      'Phòng': w.phongSo ? formatRoomDisplay(w.phongSo) : '',
      'Giường': w.giuong || '',
      'Đơn vị / Nhà thầu': w.donVi || '',
      'Tiểu đoàn / Đội': w.tieuDoan || '',
      'Tổ trưởng': w.toTruong || '',
      'SĐT Tổ trưởng': w.sdtToTruong || '',
      'Loại hình cư trú': getTamTruLoaiLabel(w.tamTruLoai),
      'Ngày vào KTX': normalizeToDDMMYYYY(w.ngayVaoKTX),
      'Dự kiến lưu trú đến': normalizeToDDMMYYYY(w.ngayDuKienRa),
      'Số ngày lưu trú': stayDays !== null ? stayDays : '',
      'Trạng thái tạm trú': statusText,
      'Ngày ĐK tạm trú': normalizeToDDMMYYYY(w.tamTruNgayDK),
      'Hạn tạm trú': normalizeToDDMMYYYY(w.tamTruHetHan),
      'Mã hồ sơ DVC': w.tamTruMaHoSo || '',
      'Ghi chú': w.ghiChu || '',
    };
  });
}

/**
 * Exports standard Vietnamese temporary-residence declaration Excel sheet:
 * - template = 'ct01': Full CT01 / Local Police submission sheet
 * - template = 'asm': ASM / Cổng DVC Cư trú import-ready sheet (with complete CCCD & residence fields)
 */
export async function exportTamTruDeclaration(
  workers: Worker[],
  scope: TamTruExportScope,
  ktxFilter?: string,
  template: TamTruExportTemplate = 'ct01',
  docMeta?: TamTruDocumentMeta
): Promise<TamTruExportResult> {
  const todayVN = getVNDateString();
  const overdueLimit = loadOperationalPolicy().tamTruOverdueDays;
  const list = filterWorkersForTamTru(workers, scope, ktxFilter, overdueLimit);

  const scopeSlug =
    scope === 'unregistered'
      ? 'ChuaDK'
      : scope === 'overdue'
      ? `QuaHan${overdueLimit}Ngay`
      : scope === 'expiring'
      ? 'SapHetHanTamTru'
      : scope === 'today'
      ? 'VaoMoiHomNay'
      : 'ToanBo';

  const tplPrefix = template === 'asm' ? 'ASM_LuuTru' : 'CT01_TamTru';
  const fileName = `${tplPrefix}_${scopeSlug}_${todayVN}.xlsx`;

  if (list.length === 0) {
    return { ok: false, count: 0, fileName };
  }

  const useFormalLayout =
    docMeta?.includeFormalHeader !== undefined
      ? docMeta.includeFormalHeader
      : template !== 'asm';

  const formalOptions = useFormalLayout
    ? buildTamTruExcelDocOptions(list, docMeta, ktxFilter)
    : undefined;

  if (template === 'asm') {
    const asmRows = list.map((w, idx) => {
      const roomLabel = [w.day, w.phongSo ? formatRoomDisplay(w.phongSo) : '']
        .filter(Boolean)
        .join(' - ');
      const postMerger = getEffectivePostMergerAddress(w.hoKhauTinh, w.hoKhauMoi);
      return {
        'STT': idx + 1,
        'Họ và tên': w.hoVaTen || '',
        'Mã NV': w.maNV || '',
        'Ngày sinh': normalizeToDDMMYYYY(w.ngaySinh),
        'Giới tính': w.gioiTinh || '',
        'Dân tộc': (w.danToc || '').trim() || 'Kinh',
        'Quốc tịch': (w.quocTich || '').trim() || 'Việt Nam',
        'Số định danh cá nhân / CCCD': w.cccd || w.soCCCD || '',
        'Số CMND cũ': w.cmndCu || '',
        'Ngày cấp CCCD': normalizeToDDMMYYYY(w.cccdNgayCap),
        'Có giá trị đến': normalizeToDDMMYYYY(w.cccdNgayHetHan),
        'Nơi cấp CCCD': w.cccdNoiCap || '',
        'Quê quán (theo CCCD)': w.queQuan || '',
        'Địa chỉ thường trú (theo CCCD)': w.hoKhauTinh || '',
        'Địa chỉ sau sáp nhập (2025)': postMerger.address || '',
        'Số điện thoại': w.soDienThoai || '',
        'Lý do lưu trú / Nghề nghiệp': (w.ngheNghiep || '').trim() || 'Công nhân làm việc',
        'Nơi tạm trú (KTX)': w.ktx || 'KTX Phước Vĩnh Tây',
        'Số phòng': roomLabel,
        'Giường': w.giuong || '',
        'Đơn vị': w.donVi || '',
        'Tiểu đoàn': w.tieuDoan || '',
        'Tổ trưởng': w.toTruong || '',
        'SĐT Tổ trưởng': w.sdtToTruong || '',
        'Loại hình cư trú': getTamTruLoaiLabel(w.tamTruLoai),
        'Từ ngày': normalizeToDDMMYYYY(w.ngayVaoKTX),
        'Đến ngày': normalizeToDDMMYYYY(w.ngayDuKienRa || w.tamTruHetHan),
        'Trạng thái tạm trú': w.tamTruStatus === 'registered' ? 'Đã đăng ký' : 'Chưa đăng ký',
        'Ngày ĐK tạm trú': normalizeToDDMMYYYY(w.tamTruNgayDK),
        'Hạn tạm trú': normalizeToDDMMYYYY(w.tamTruHetHan),
        'Mã hồ sơ DVC': w.tamTruMaHoSo || '',
        'Ghi chú': w.ghiChu || '',
      };
    });
    const ok = formalOptions
      ? await exportFormattedSheetToExcel(asmRows, fileName, 'ASM_LuuTru', formalOptions)
      : await exportToExcel(asmRows, fileName, 'ASM_LuuTru');
    return { ok, count: list.length, fileName };
  }

  const ct01Rows = buildFullTamTruExportRows(list);

  const ok = formalOptions
    ? await exportFormattedSheetToExcel(ct01Rows, fileName, 'KhaiBaoTamTru_CT01', formalOptions)
    : await exportToExcel(ct01Rows, fileName, 'KhaiBaoTamTru_CT01');
  return { ok, count: list.length, fileName };
}
