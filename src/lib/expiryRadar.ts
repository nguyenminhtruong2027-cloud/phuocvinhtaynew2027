'use client';

import type { Worker } from '@/data/workers';
import { getDateExpiryStatus } from '@/lib/cccdHelpers';
import { matchesKtxScope } from '@/lib/operationalTruth';

export interface ExpiryCountdownItem {
  worker: Worker;
  dateStr: string;
  daysLeft: number; // < 0 means expired/overdue
  isExpired: boolean;
  label: string;
}

export interface LegalAndBedCountdownReport {
  tamTruExpiring: ExpiryCountdownItem[];
  cccdExpiring: ExpiryCountdownItem[];
  upcomingCheckouts: ExpiryCountdownItem[];
  totalUrgent: number;
}

function isWorkerActive(w: Worker): boolean {
  return !(
    (w.ngayRaKTX || '').trim() ||
    w.ghiChu?.includes('[Đã Check-out') ||
    w.ghiChu?.includes('[CHECKOUT]')
  );
}

/**
 * Computes proactive countdown lists for:
 * 1. Temporary residence (`tamTruHetHan`) expired or expiring within `tamTruWindowDays` (default 30d)
 * 2. CCCD (`cccdNgayHetHan`) expired or expiring within `cccdWindowDays` (default 30d)
 * 3. Expected departures (`ngayDuKienRa`) within `checkoutWindowDays` (default 7d) for upcoming vacant bed forecasting
 */
export function computeLegalAndBedCountdown(input: {
  workers: Worker[];
  selectedKtx?: string;
  isAdmin?: boolean;
  canWriteBlock?: (day: string, ktx?: string) => boolean;
  tamTruWindowDays?: number;
  cccdWindowDays?: number;
  checkoutWindowDays?: number;
}): LegalAndBedCountdownReport {
  const {
    workers,
    selectedKtx = 'all',
    isAdmin = true,
    canWriteBlock,
    tamTruWindowDays = 30,
    cccdWindowDays = 30,
    checkoutWindowDays = 7,
  } = input;

  const tamTruExpiring: ExpiryCountdownItem[] = [];
  const cccdExpiring: ExpiryCountdownItem[] = [];
  const upcomingCheckouts: ExpiryCountdownItem[] = [];

  for (const w of workers) {
    if (!isWorkerActive(w)) continue;
    if (!matchesKtxScope(w.ktx, selectedKtx)) continue;
    if (!isAdmin && canWriteBlock && w.day && !canWriteBlock(w.day, w.ktx)) continue;

    // 1. Temporary residence expiry countdown
    if (w.tamTruStatus === 'registered' && w.tamTruHetHan) {
      const st = getDateExpiryStatus(w.tamTruHetHan, tamTruWindowDays);
      if ((st.state === 'expired' || st.state === 'expiring') && st.daysLeft !== null) {
        tamTruExpiring.push({
          worker: w,
          dateStr: w.tamTruHetHan,
          daysLeft: st.daysLeft,
          isExpired: st.state === 'expired',
          label: st.label,
        });
      }
    }

    // 2. CCCD expiry countdown
    if (w.cccdNgayHetHan) {
      const st = getDateExpiryStatus(w.cccdNgayHetHan, cccdWindowDays);
      if ((st.state === 'expired' || st.state === 'expiring') && st.daysLeft !== null) {
        cccdExpiring.push({
          worker: w,
          dateStr: w.cccdNgayHetHan,
          daysLeft: st.daysLeft,
          isExpired: st.state === 'expired',
          label: st.label,
        });
      }
    }

    // 3. Upcoming planned checkout (vacant bed forecast)
    if (w.ngayDuKienRa) {
      const st = getDateExpiryStatus(w.ngayDuKienRa, checkoutWindowDays);
      if (st.daysLeft !== null && st.daysLeft <= checkoutWindowDays && st.daysLeft >= -7) {
        upcomingCheckouts.push({
          worker: w,
          dateStr: w.ngayDuKienRa,
          daysLeft: st.daysLeft,
          isExpired: st.daysLeft < 0,
          label:
            st.daysLeft < 0
              ? `Quá dự kiến ra ${Math.abs(st.daysLeft)} ngày`
              : st.daysLeft === 0
              ? 'Dự kiến trả phòng hôm nay'
              : `Còn ${st.daysLeft} ngày trả phòng`,
        });
      }
    }
  }

  const sortByUrgency = (a: ExpiryCountdownItem, b: ExpiryCountdownItem) =>
    a.daysLeft - b.daysLeft || (a.worker.hoVaTen || '').localeCompare(b.worker.hoVaTen || '', 'vi');

  tamTruExpiring.sort(sortByUrgency);
  cccdExpiring.sort(sortByUrgency);
  upcomingCheckouts.sort(sortByUrgency);

  return {
    tamTruExpiring,
    cccdExpiring,
    upcomingCheckouts,
    totalUrgent: tamTruExpiring.length + cccdExpiring.length + upcomingCheckouts.length,
  };
}
