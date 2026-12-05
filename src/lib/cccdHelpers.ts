import type { Worker } from '@/data/workers';

export const VN_ETHNIC_GROUPS: string[] = [
  'Kinh',
  'Tày',
  'Thái',
  'Mường',
  'Khmer',
  'Hoa',
  'Nùng',
  'H’Mông',
  'Dao',
  'Gia Rai',
  'Ê Đê',
  'Ba Na',
  'Xơ Đăng',
  'Sán Chay',
  'Cơ Ho',
  'Chăm',
  'Sán Dìu',
  'Hrê',
  'Ra Glai',
  'Mnông',
  'Thổ',
  'Stiêng',
  'Khơ Mú',
  'Bru - Vân Kiều',
  'Cơ Tu',
  'Giáy',
  'Tà Ôi',
  'Mạ',
  'Co',
  'Chơ Ro',
  'Khác',
];

export const VN_NATIONALITIES: string[] = [
  'Việt Nam',
  'Lào',
  'Campuchia',
  'Trung Quốc',
  'Hàn Quốc',
  'Nhật Bản',
  'Đài Loan',
  'Thái Lan',
  'Khác',
];

export const CCCD_ISSUING_AUTHORITIES: string[] = [
  'Cục Cảnh sát QLHC về TTXH',
  'Bộ Công an',
  'Cục Cảnh sát ĐKQL cư trú và DLQG về dân cư',
];

export const OCCUPATION_SUGGESTIONS: string[] = [
  'Công nhân xây dựng',
  'Thợ điện nước (MEP)',
  'Thợ hàn / Cơ khí',
  'Thợ cốp pha / Sắt thép',
  'Thợ hoàn thiện / Sơn nước',
  'Kỹ sư giám sát',
  'Tổ trưởng thi công',
  'Lái máy / Vận hành thiết bị',
  'Nhân viên kho / Vật tư',
  'Bảo vệ / An ninh',
  'Nhân viên tạp vụ / Bếp',
];

export type TamTruLoai = 'tam_tru' | 'luu_tru';

export const TAM_TRU_TYPES: Array<{ value: TamTruLoai; label: string; shortLabel: string; description: string }> = [
  {
    value: 'tam_tru',
    label: 'Đăng ký tạm trú (≥ 30 ngày)',
    shortLabel: 'Tạm trú ≥30N',
    description: 'Áp dụng cho công nhân lưu trú từ 30 ngày trở lên (Mẫu CT01 / Cổng DVC Cư trú)',
  },
  {
    value: 'luu_tru',
    label: 'Thông báo lưu trú (< 30 ngày)',
    shortLabel: 'Lưu trú <30N',
    description: 'Áp dụng cho công nhân lưu trú ngắn hạn dưới 30 ngày (ASM / VNeID)',
  },
];

export function getTamTruLoaiLabel(loai?: string | null): string {
  const found = TAM_TRU_TYPES.find(t => t.value === loai);
  return found ? found.label : TAM_TRU_TYPES[0].label;
}

/** Parse DD/MM/YYYY or YYYY-MM-DD safely into a local Date (noon to avoid DST shifts) */
export function parseFlexibleVnDate(raw?: string | null): Date | null {
  const s = (raw || '').trim();
  if (!s) return null;

  // YYYY-MM-DD (optionally with time)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) return dt;
    return null;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const vnMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (vnMatch) {
    const d = Number(vnMatch[1]);
    const m = Number(vnMatch[2]);
    const y = Number(vnMatch[3]);
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) return dt;
    return null;
  }

  // Compact DDMMYYYY (from CCCD QR)
  const compactMatch = /^(\d{2})(\d{2})(\d{4})$/.exec(s);
  if (compactMatch) {
    const d = Number(compactMatch[1]);
    const m = Number(compactMatch[2]);
    const y = Number(compactMatch[3]);
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) return dt;
    return null;
  }

  return null;
}

/** Format a Date as DD/MM/YYYY */
export function formatDateDDMMYYYY(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/** Normalize any valid date string into DD/MM/YYYY, or return trimmed original if not a date (e.g. 'Không thời hạn') */
export function normalizeToDDMMYYYY(raw?: string | null): string {
  const s = (raw || '').trim();
  if (!s) return '';
  const dt = parseFlexibleVnDate(s);
  return dt ? formatDateDDMMYYYY(dt) : s;
}

/** Get today's date in DD/MM/YYYY */
export function getTodayDDMMYYYY(): string {
  return formatDateDDMMYYYY(new Date());
}

/** Add months to a date string (or today) and return DD/MM/YYYY */
export function addMonthsToDateDDMMYYYY(baseDateStr: string | undefined, months: number): string {
  const base = parseFlexibleVnDate(baseDateStr) || new Date();
  const next = new Date(base.getFullYear(), base.getMonth() + months, base.getDate(), 12, 0, 0);
  return formatDateDDMMYYYY(next);
}

/**
 * Calculate Vietnamese CCCD expiry date per Luật Căn cước 2023 (age milestones: 25, 40, 60).
 * Rule:
 *  - If issued within 2 years before a milestone (age 23..25, 38..40, 58..60), it carries over to the next milestone.
 *  - Issued before age 23 -> expires on 25th birthday
 *  - Issued at age [23, 38) -> expires on 40th birthday
 *  - Issued at age [38, 58) -> expires on 60th birthday
 *  - Issued at age >= 58 -> 'Không thời hạn'
 */
export function suggestCccdExpiryDate(ngaySinh?: string, ngayCap?: string): string {
  const dob = parseFlexibleVnDate(ngaySinh);
  const issue = parseFlexibleVnDate(ngayCap);
  if (!dob || !issue) return '';
  if (issue.getTime() < dob.getTime()) return '';

  const dobDay = dob.getDate();
  const dobMonth = dob.getMonth();
  const dobYear = dob.getFullYear();

  const milestoneMinus2 = (age: number) => new Date(dobYear + age - 2, dobMonth, dobDay, 12, 0, 0);
  const milestoneBirthday = (age: number) => new Date(dobYear + age, dobMonth, dobDay, 12, 0, 0);

  if (issue.getTime() < milestoneMinus2(25).getTime()) {
    return formatDateDDMMYYYY(milestoneBirthday(25));
  }
  if (issue.getTime() < milestoneMinus2(40).getTime()) {
    return formatDateDDMMYYYY(milestoneBirthday(40));
  }
  if (issue.getTime() < milestoneMinus2(60).getTime()) {
    return formatDateDDMMYYYY(milestoneBirthday(60));
  }
  return 'Không thời hạn';
}

/**
 * Auto-suggest issuing authority based on issue date:
 *  - From 01/07/2024 (Luật Căn cước 2023 effective date): 'Bộ Công an'
 *  - Before 01/07/2024: 'Cục Cảnh sát QLHC về TTXH'
 */
export function suggestCccdIssuingAuthority(ngayCap?: string): string {
  const issue = parseFlexibleVnDate(ngayCap);
  if (!issue) return '';
  const lawEffectiveDate = new Date(2024, 6, 1, 0, 0, 0); // 01/07/2024
  return issue.getTime() >= lawEffectiveDate.getTime()
    ? 'Bộ Công an'
    : 'Cục Cảnh sát QLHC về TTXH';
}

export interface ExpiryStatusInfo {
  state: 'expired' | 'expiring' | 'valid' | 'lifetime' | 'unknown';
  daysLeft: number | null;
  label: string;
}

/** Check expiry status for CCCD or Temporary Residence expiry date */
export function getDateExpiryStatus(dateStr?: string | null, warnDays = 30): ExpiryStatusInfo {
  const s = (dateStr || '').trim();
  if (!s) return { state: 'unknown', daysLeft: null, label: 'Chưa cập nhật' };

  const lower = s.toLowerCase();
  if (lower.includes('không thời hạn') || lower.includes('khong thoi han') || lower.includes('vô thời hạn')) {
    return { state: 'lifetime', daysLeft: null, label: 'Không thời hạn' };
  }

  const target = parseFlexibleVnDate(s);
  if (!target) return { state: 'unknown', daysLeft: null, label: s };

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
  const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return {
      state: 'expired',
      daysLeft: diffDays,
      label: `Đã hết hạn ${Math.abs(diffDays)} ngày`,
    };
  }
  if (diffDays === 0) {
    return {
      state: 'expiring',
      daysLeft: 0,
      label: 'Hết hạn hôm nay',
    };
  }
  if (diffDays <= warnDays) {
    return {
      state: 'expiring',
      daysLeft: diffDays,
      label: `Còn ${diffDays} ngày`,
    };
  }
  return {
    state: 'valid',
    daysLeft: diffDays,
    label: 'Còn hạn',
  };
}

export type TamTruExportTemplate = 'ct01' | 'asm';

export interface TamTruValidationItem {
  workerId: string;
  hoVaTen: string;
  maNV: string;
  missingFields: string[];
  cccdExpired: boolean;
  tamTruExpiringOrExpired: boolean;
}

/** Validate whether a worker has all legal fields needed for CT01 or ASM export */
export function validateWorkerForTamTru(
  worker: Worker,
  template: TamTruExportTemplate
): TamTruValidationItem {
  const missing: string[] = [];
  if (!(worker.hoVaTen || '').trim()) missing.push('Họ và tên');
  if (!(worker.ngaySinh || '').trim()) missing.push('Ngày sinh');
  if (!(worker.gioiTinh || '').trim()) missing.push('Giới tính');

  const cleanCccd = (worker.cccd || worker.soCCCD || '').replace(/\D/g, '');
  if (cleanCccd.length < 9) missing.push('Số CCCD');

  if (!(worker.cccdNgayCap || '').trim()) missing.push('Ngày cấp CCCD');
  if (!(worker.hoKhauTinh || '').trim()) missing.push('Địa chỉ thường trú');

  if (template === 'ct01') {
    if (!(worker.cccdNoiCap || '').trim()) missing.push('Nơi cấp CCCD');
  }

  if (template === 'asm') {
    if (!(worker.ngayVaoKTX || '').trim()) missing.push('Từ ngày (Vào KTX)');
  }

  const cccdStatus = getDateExpiryStatus(worker.cccdNgayHetHan, 30);
  const tamTruStatus = worker.tamTruStatus === 'registered'
    ? getDateExpiryStatus(worker.tamTruHetHan, 15)
    : { state: 'unknown' as const };

  return {
    workerId: worker.id,
    hoVaTen: worker.hoVaTen || '(Chưa có tên)',
    maNV: worker.maNV || '',
    missingFields: missing,
    cccdExpired: cccdStatus.state === 'expired',
    tamTruExpiringOrExpired: tamTruStatus.state === 'expired' || tamTruStatus.state === 'expiring',
  };
}

/** Check if a Supabase error indicates missing schema columns (migration not yet executed) */
export function isMissingColumnError(err: unknown): boolean {
  const msg = String(
    (err as { message?: string; details?: string; code?: string })?.message ||
    (err as { details?: string })?.details ||
    err ||
    ''
  ).toLowerCase();
  const code = String((err as { code?: string })?.code || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('could not find the')
  );
}

