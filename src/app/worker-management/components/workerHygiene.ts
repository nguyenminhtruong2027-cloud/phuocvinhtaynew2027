import { Worker, removeAccents } from '@/data/workers';
import { residenceDaysVN } from '@/lib/vnDate';
import { loadOperationalPolicy } from '@/lib/operationalConfig';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { loadSavedRoomGenderMap, normalizeGender } from '@/lib/roomGender';

export function normDigits(v?: string | null): string {
  return (v || '').replace(/\D/g, '');
}

/** Format Vietnamese full name into clean Title Case without stripping diacritics */
export function formatVietnameseTitleCase(raw: string): string {
  const collapsed = (raw || '').trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';
  return collapsed
    .split(' ')
    .map(word => {
      if (!word) return '';
      const chars = Array.from(word);
      const first = chars[0].toLocaleUpperCase('vi-VN');
      const rest = chars.slice(1).join('').toLocaleLowerCase('vi-VN');
      return first + rest;
    })
    .join(' ');
}

export interface AutoFixProposal {
  worker: Worker;
  changes: Array<{
    field: 'ho_va_ten' | 'so_dien_thoai' | 'cccd';
    label: string;
    before: string;
    after: string;
  }>;
  dbPatch: Record<string, string>;
}

export interface VariantMergeGroup {
  field: 'don_vi' | 'to_truong';
  fieldLabel: string;
  canonical: string;
  variants: Array<{ value: string; count: number; workerIds: string[] }>;
  affectedWorkerIds: string[];
}

export interface GenderMismatchItem {
  worker: Worker;
  reason: string;
}

export interface HygieneSummary {
  dupCccd: Worker[];
  dupPhone: Worker[];
  missingInfo: Worker[];
  overdueTamTru: Worker[];
  noBed: Worker[];
  genderMismatches: GenderMismatchItem[];
  autoFixProposals: AutoFixProposal[];
  mergeGroups: VariantMergeGroup[];
  totalIssues: number;
}

export function analyzeWorkerHygiene(
  workers: Worker[],
  tamTruOverdueDaysOverride?: number
): HygieneSummary {
  const cccdMap = new Map<string, Worker[]>();
  const phoneMap = new Map<string, Worker[]>();
  const roomGenderBuckets = new Map<string, { males: Worker[]; females: Worker[] }>();
  const donViVariantMap = new Map<string, Map<string, string[]>>();
  const toTruongVariantMap = new Map<string, Map<string, string[]>>();

  const missingInfo: Worker[] = [];
  const overdueTamTru: Worker[] = [];
  const noBed: Worker[] = [];
  const autoFixProposals: AutoFixProposal[] = [];

  const roomGenderMap = typeof window !== 'undefined' ? loadSavedRoomGenderMap() : {};
  const tamTruOverdueDays = tamTruOverdueDaysOverride ?? loadOperationalPolicy().tamTruOverdueDays;

  for (const w of workers) {
    if (w.ngayRaKTX || w.ghiChu?.includes('[Đã Check-out') || w.ghiChu?.includes('[CHECKOUT]')) continue;

    const cccd = normDigits(w.cccd);
    if (cccd.length >= 9) {
      const list = cccdMap.get(cccd) || [];
      list.push(w);
      cccdMap.set(cccd, list);
    }

    const phone = normDigits(w.soDienThoai);
    if (phone.length >= 9) {
      const list = phoneMap.get(phone) || [];
      list.push(w);
      phoneMap.set(phone, list);
    }

    if (cccd.length < 9 || phone.length < 9 || !(w.ngaySinh || '').trim()) {
      missingInfo.push(w);
    }

    if (w.tamTruStatus !== 'registered') {
      const d = residenceDaysVN(w.ngayVaoKTX);
      if (d !== null && d > tamTruOverdueDays) {
        overdueTamTru.push(w);
      }
    }

    if (!(w.giuong || '').trim()) {
      noBed.push(w);
    }

    // Track room gender consistency
    if (w.ktx && w.day && w.phongSo) {
      const rk = `${w.ktx.trim()}||${w.day.trim()}||${normalizeRoomLabel(w.phongSo)}`;
      const bucket = roomGenderBuckets.get(rk) || { males: [], females: [] };
      const g = normalizeGender(w.gioiTinh);
      if (g === 'nu') bucket.females.push(w);
      else if (g === 'nam') bucket.males.push(w);
      roomGenderBuckets.set(rk, bucket);
    }

    // Track auto-fix formatting proposals
    const changes: AutoFixProposal['changes'] = [];
    const dbPatch: Record<string, string> = {};

    const rawName = w.hoVaTen || '';
    const formattedName = formatVietnameseTitleCase(rawName);
    if (rawName && formattedName && rawName !== formattedName) {
      changes.push({ field: 'ho_va_ten', label: 'Họ tên', before: rawName, after: formattedName });
      dbPatch.ho_va_ten = formattedName;
    }

    const rawPhone = w.soDienThoai || '';
    const cleanPhone = rawPhone.replace(/\D/g, '');
    if (rawPhone && cleanPhone.length >= 9 && rawPhone !== cleanPhone) {
      changes.push({ field: 'so_dien_thoai', label: 'SĐT', before: rawPhone, after: cleanPhone });
      dbPatch.so_dien_thoai = cleanPhone;
    }

    const rawCccd = w.cccd || '';
    const cleanCccd = rawCccd.replace(/\D/g, '');
    if (rawCccd && cleanCccd.length >= 9 && rawCccd !== cleanCccd) {
      changes.push({ field: 'cccd', label: 'CCCD', before: rawCccd, after: cleanCccd });
      dbPatch.cccd = cleanCccd;
    }

    if (changes.length > 0) {
      autoFixProposals.push({ worker: w, changes, dbPatch });
    }

    // Track case/whitespace/accent variants for donVi & toTruong
    if (w.donVi?.trim()) {
      const normKey = removeAccents(w.donVi.trim().replace(/\s+/g, ' ')).toLowerCase();
      const variants = donViVariantMap.get(normKey) || new Map<string, string[]>();
      const ids = variants.get(w.donVi) || [];
      ids.push(w.id);
      variants.set(w.donVi, ids);
      donViVariantMap.set(normKey, variants);
    }

    if (w.toTruong?.trim()) {
      const normKey = removeAccents(w.toTruong.trim().replace(/\s+/g, ' ')).toLowerCase();
      const variants = toTruongVariantMap.get(normKey) || new Map<string, string[]>();
      const ids = variants.get(w.toTruong) || [];
      ids.push(w.id);
      variants.set(w.toTruong, ids);
      toTruongVariantMap.set(normKey, variants);
    }
  }

  // Gender mismatches (mixed room OR conflicting with admin-assigned room gender)
  const genderMismatches: GenderMismatchItem[] = [];
  const mismatchSeen = new Set<string>();
  for (const [rk, bucket] of roomGenderBuckets.entries()) {
    const override = roomGenderMap[rk];
    if (override === 'male') {
      for (const w of bucket.females) {
        if (!mismatchSeen.has(w.id)) {
          mismatchSeen.add(w.id);
          genderMismatches.push({ worker: w, reason: 'Công nhân Nữ đang xếp trong Phòng Nam' });
        }
      }
    } else if (override === 'female') {
      for (const w of bucket.males) {
        if (!mismatchSeen.has(w.id)) {
          mismatchSeen.add(w.id);
          genderMismatches.push({ worker: w, reason: 'Công nhân Nam đang xếp trong Phòng Nữ' });
        }
      }
    } else if (bucket.males.length > 0 && bucket.females.length > 0) {
      const minority = bucket.males.length >= bucket.females.length ? bucket.females : bucket.males;
      const roomMajorityLabel = bucket.males.length >= bucket.females.length ? 'Nam' : 'Nữ';
      for (const w of minority) {
        if (!mismatchSeen.has(w.id)) {
          mismatchSeen.add(w.id);
          genderMismatches.push({
            worker: w,
            reason: `Phòng đang ở lẫn Nam/Nữ (đa số ${roomMajorityLabel})`,
          });
        }
      }
    }
  }

  // Build variant merge groups (when same normalized text appears with >= 2 different spellings/casings)
  const mergeGroups: VariantMergeGroup[] = [];
  const collectMerges = (
    source: Map<string, Map<string, string[]>>,
    field: 'don_vi' | 'to_truong',
    fieldLabel: string
  ) => {
    for (const variantMap of source.values()) {
      if (variantMap.size < 2) continue;
      const variants = Array.from(variantMap.entries())
        .map(([value, workerIds]) => ({ value, count: workerIds.length, workerIds }))
        .sort((a, b) => b.count - a.count);
      const canonical =
        field === 'to_truong'
          ? formatVietnameseTitleCase(variants[0].value)
          : variants[0].value.trim().replace(/\s+/g, ' ');
      const affectedWorkerIds = variants
        .filter(v => v.value !== canonical)
        .flatMap(v => v.workerIds);
      if (affectedWorkerIds.length > 0) {
        mergeGroups.push({ field, fieldLabel, canonical, variants, affectedWorkerIds });
      }
    }
  };
  collectMerges(donViVariantMap, 'don_vi', 'Đơn vị / Nhà thầu');
  collectMerges(toTruongVariantMap, 'to_truong', 'Tổ trưởng');

  const dupCccd: Worker[] = [];
  cccdMap.forEach(group => {
    if (group.length > 1) dupCccd.push(...group);
  });

  const dupPhone: Worker[] = [];
  phoneMap.forEach(group => {
    if (group.length > 1) dupPhone.push(...group);
  });

  const uniqueIssueIds = new Set<string>([
    ...dupCccd.map(w => w.id),
    ...dupPhone.map(w => w.id),
    ...missingInfo.map(w => w.id),
    ...overdueTamTru.map(w => w.id),
    ...genderMismatches.map(m => m.worker.id),
  ]);

  return {
    dupCccd,
    dupPhone,
    missingInfo,
    overdueTamTru,
    noBed,
    genderMismatches,
    autoFixProposals,
    mergeGroups,
    totalIssues: uniqueIssueIds.size,
  };
}
