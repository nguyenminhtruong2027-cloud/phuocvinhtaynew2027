'use client';

import type { Worker } from '@/data/workers';
import type { DepartedWorkerRecord } from '@/lib/departedWorkers';
import { parseFlexibleVnDate, normalizeToDDMMYYYY } from '@/lib/cccdHelpers';
import { exportFormattedSheetToExcel } from '@/lib/exportExcel';
import { getVNDateString } from '@/lib/vnDate';

export type ReconciliationGroupBy = 'donVi' | 'tieuDoan';

export interface ContractorReconciliationRow {
  groupKey: string;
  groupName: string;
  openingCount: number;
  checkInCount: number;
  checkOutCount: number;
  closingCount: number;
  residentDays: number;
  avgDailyHeadcount: number;
  peakWorkers: number;
}

export interface ContractorReconciliationReport {
  fromDate: string; // YYYY-MM-DD
  toDate: string;   // YYYY-MM-DD
  periodDays: number;
  rows: ContractorReconciliationRow[];
  totals: {
    openingCount: number;
    checkInCount: number;
    checkOutCount: number;
    closingCount: number;
    residentDays: number;
    avgDailyHeadcount: number;
  };
}

const DAY_MS = 86_400_000;

function toUtcDayStartMs(raw?: string | null): number | null {
  if (!raw) return null;
  const d = parseFlexibleVnDate(raw);
  if (!d) return null;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

interface NormalizedStay {
  uid: string;
  groupName: string;
  ktx: string;
  day: string;
  entryMs: number;
  exitMs: number | null; // null means still active
}

/**
 * Reconciles headcount and exact resident-days per Contractor (`donVi`) or Battalion (`tieuDoan`)
 * over an inclusive date range `[fromDateYmd, toDateYmd]`, combining both active `workers`
 * and archived `departed_workers`.
 */
export function computeContractorReconciliation(input: {
  activeWorkers: Worker[];
  departedRecords: DepartedWorkerRecord[];
  fromDateYmd: string;
  toDateYmd: string;
  groupBy: ReconciliationGroupBy;
  ktxFilter?: string;
  dayFilter?: string;
  allowBlockFn?: (day: string, ktx: string) => boolean;
}): ContractorReconciliationReport {
  const {
    activeWorkers,
    departedRecords,
    fromDateYmd,
    toDateYmd,
    groupBy,
    ktxFilter = 'all',
    dayFilter = 'all',
    allowBlockFn,
  } = input;

  const startMs = toUtcDayStartMs(fromDateYmd) ?? toUtcDayStartMs(getVNDateString())!;
  const rawEndMs = toUtcDayStartMs(toDateYmd) ?? startMs;
  const endMs = Math.max(startMs, rawEndMs);
  const periodDays = Math.max(1, Math.floor((endMs - startMs) / DAY_MS) + 1);

  const stays: NormalizedStay[] = [];
  const seenKeys = new Set<string>();

  const matchesScope = (ktx: string, day: string): boolean => {
    if (allowBlockFn && day && !allowBlockFn(day, ktx)) return false;
    if (ktxFilter && ktxFilter !== 'all' && ktx.trim() !== ktxFilter.trim()) return false;
    if (dayFilter && dayFilter !== 'all' && day.trim() !== dayFilter.trim()) return false;
    return true;
  };

  // 1. Active workers (and any still-in-table checked-out workers)
  for (const w of activeWorkers) {
    if (!matchesScope(w.ktx || '', w.day || '')) continue;
    const entryMs = toUtcDayStartMs(w.ngayVaoKTX || w.createdAt);
    if (entryMs === null) continue;
    const exitMs = w.ngayRaKTX ? toUtcDayStartMs(w.ngayRaKTX) : null;
    const groupName =
      groupBy === 'tieuDoan'
        ? (w.tieuDoan || '').trim() || 'Chưa phân Tiểu đoàn'
        : (w.donVi || '').trim() || 'Chưa phân Đơn vị';

    const dedup = `w:${w.id}`;
    seenKeys.add(dedup);
    if (w.cccd) seenKeys.add(`cccd:${w.cccd.trim()}::${entryMs}`);

    stays.push({
      uid: dedup,
      groupName,
      ktx: w.ktx || '',
      day: w.day || '',
      entryMs,
      exitMs,
    });
  }

  // 2. Archived departed workers (skip restored ones already counted as active if same entry date)
  for (const d of departedRecords) {
    if (!matchesScope(d.ktx || '', d.day || '')) continue;
    if (d.restoredAt) continue;
    const entryMs = toUtcDayStartMs(d.ngayVaoKTX || d.departedDate);
    const exitMs = toUtcDayStartMs(d.departedDate || d.departedAt);
    if (entryMs === null) continue;

    if (d.cccd && seenKeys.has(`cccd:${d.cccd.trim()}::${entryMs}`)) continue;
    if (d.workerId && seenKeys.has(`w:${d.workerId}`)) continue;

    const groupName =
      groupBy === 'tieuDoan'
        ? (d.tieuDoan || '').trim() || 'Chưa phân Tiểu đoàn'
        : (d.donVi || '').trim() || 'Chưa phân Đơn vị';

    stays.push({
      uid: `dep:${d.id}`,
      groupName,
      ktx: d.ktx || '',
      day: d.day || '',
      entryMs,
      exitMs: exitMs ?? entryMs,
    });
  }

  const groupMap = new Map<
    string,
    {
      groupName: string;
      openingCount: number;
      checkInCount: number;
      checkOutCount: number;
      closingCount: number;
      residentDays: number;
      touchedCount: number;
    }
  >();

  for (const s of stays) {
    const effectiveExit = s.exitMs;
    // Skip stays completely outside [startMs, endMs]
    if (s.entryMs > endMs) continue;
    if (effectiveExit !== null && effectiveExit < startMs) continue;

    const key = s.groupName.toLowerCase();
    const cur = groupMap.get(key) || {
      groupName: s.groupName,
      openingCount: 0,
      checkInCount: 0,
      checkOutCount: 0,
      closingCount: 0,
      residentDays: 0,
      touchedCount: 0,
    };

    cur.touchedCount += 1;

    // Opening headcount: present at start of period (entered before startMs and still here on startMs)
    if (s.entryMs < startMs && (effectiveExit === null || effectiveExit >= startMs)) {
      cur.openingCount += 1;
    }

    // Check-in during period: [startMs, endMs]
    if (s.entryMs >= startMs && s.entryMs <= endMs) {
      cur.checkInCount += 1;
    }

    // Check-out during period: [startMs, endMs]
    if (effectiveExit !== null && effectiveExit >= startMs && effectiveExit <= endMs) {
      cur.checkOutCount += 1;
    }

    // Closing headcount: still active after endMs (or didn't depart on/before endMs)
    if (s.entryMs <= endMs && (effectiveExit === null || effectiveExit > endMs)) {
      cur.closingCount += 1;
    }

    // Exact resident-days overlap within [startMs, endMs]
    const overlapStart = Math.max(s.entryMs, startMs);
    const overlapEnd = effectiveExit !== null ? Math.min(effectiveExit, endMs) : endMs;
    if (overlapEnd >= overlapStart) {
      cur.residentDays += Math.floor((overlapEnd - overlapStart) / DAY_MS) + 1;
    }

    groupMap.set(key, cur);
  }

  const rows: ContractorReconciliationRow[] = Array.from(groupMap.entries())
    .map(([groupKey, g]) => ({
      groupKey,
      groupName: g.groupName,
      openingCount: g.openingCount,
      checkInCount: g.checkInCount,
      checkOutCount: g.checkOutCount,
      closingCount: g.closingCount,
      residentDays: g.residentDays,
      avgDailyHeadcount: Number((g.residentDays / periodDays).toFixed(1)),
      peakWorkers: g.touchedCount,
    }))
    .sort((a, b) => b.residentDays - a.residentDays || b.closingCount - a.closingCount);

  const totals = rows.reduce(
    (acc, r) => ({
      openingCount: acc.openingCount + r.openingCount,
      checkInCount: acc.checkInCount + r.checkInCount,
      checkOutCount: acc.checkOutCount + r.checkOutCount,
      closingCount: acc.closingCount + r.closingCount,
      residentDays: acc.residentDays + r.residentDays,
      avgDailyHeadcount: 0,
    }),
    {
      openingCount: 0,
      checkInCount: 0,
      checkOutCount: 0,
      closingCount: 0,
      residentDays: 0,
      avgDailyHeadcount: 0,
    }
  );
  totals.avgDailyHeadcount = Number((totals.residentDays / periodDays).toFixed(1));

  return {
    fromDate: fromDateYmd,
    toDate: toDateYmd,
    periodDays,
    rows,
    totals,
  };
}

export function exportContractorReconciliationExcel(
  report: ContractorReconciliationReport,
  groupBy: ReconciliationGroupBy,
  ktxLabel = 'Tất cả KTX'
): boolean {
  if (report.rows.length === 0) return false;
  const fromVN = normalizeToDDMMYYYY(report.fromDate);
  const toVN = normalizeToDDMMYYYY(report.toDate);
  const groupColTitle = groupBy === 'tieuDoan' ? 'Tiểu đoàn / Đội' : 'Đơn vị / Nhà thầu';

  const sheetRows: Record<string, string | number>[] = report.rows.map((r, idx) => ({
    'STT': idx + 1,
    [groupColTitle]: r.groupName,
    'Quân số đầu kỳ': r.openingCount,
    'Vào mới trong kỳ': r.checkInCount,
    'Rời KTX trong kỳ': r.checkOutCount,
    'Quân số cuối kỳ': r.closingCount,
    'Tổng ngày-người lưu trú': r.residentDays,
    'Bình quân người/ngày': r.avgDailyHeadcount,
  }));

  sheetRows.push({
    'STT': '',
    [groupColTitle]: 'TỔNG CỘNG',
    'Quân số đầu kỳ': report.totals.openingCount,
    'Vào mới trong kỳ': report.totals.checkInCount,
    'Rời KTX trong kỳ': report.totals.checkOutCount,
    'Quân số cuối kỳ': report.totals.closingCount,
    'Tổng ngày-người lưu trú': report.totals.residentDays,
    'Bình quân người/ngày': report.totals.avgDailyHeadcount,
  });

  const fileName = `DoiSoatQuanSo_KTX_${report.fromDate}_den_${report.toDate}.xlsx`;
  const [y, m, d] = getVNDateString().split('-');

  return exportFormattedSheetToExcel(sheetRows, fileName, 'DoiSoat_NgayCong', {
    nationalHeader: true,
    title: `BẢNG ĐỐI SOÁT QUÂN SỐ & NGÀY CÔNG LƯU TRÚ KTX (${fromVN} – ${toVN})`,
    subtitle: `Phạm vi: ${ktxLabel} · Chu kỳ: ${report.periodDays} ngày · Tổng cộng: ${report.totals.residentDays.toLocaleString('vi-VN')} ngày-người`,
    placeDateLine: `Phước Vĩnh Tây, ngày ${d} tháng ${m} năm ${y}`,
    signatures: [
      { title: 'BAN QUẢN LÝ KÝ TÚC XÁ', subtitle: '(Lập biểu, ký ghi rõ họ tên)' },
      { title: 'ĐẠI DIỆN NHÀ THẦU / ĐƠN VỊ', subtitle: '(Xác nhận đối soát)' },
      { title: 'BAN CHỈ HUY DỰ ÁN', subtitle: '(Phê duyệt)' },
    ],
  });
}
