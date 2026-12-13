'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CreditCard,
  BedDouble,
  ChevronRight,
  CheckCircle2,
  FileCheck2,
} from 'lucide-react';
import type { Worker } from '@/data/workers';
import { useAuth } from '@/context/AuthContext';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { normalizeToDDMMYYYY } from '@/lib/cccdHelpers';
import { computeLegalAndBedCountdown, type ExpiryCountdownItem } from '@/lib/expiryRadar';

type CountdownTab = 'tamtru' | 'cccd' | 'vacant';

interface Props {
  workers: Worker[];
  selectedKtx: string;
}

export default function LegalCountdownCard({ workers, selectedKtx }: Props) {
  const { isAdmin, isTechnician, canWriteBlock } = useAuth();
  const [activeTab, setActiveTab] = useState<CountdownTab>('tamtru');
  const [showAll, setShowAll] = useState(false);

  const report = useMemo(() => {
    if (isTechnician) {
      return { tamTruExpiring: [], cccdExpiring: [], upcomingCheckouts: [], totalUrgent: 0 };
    }
    return computeLegalAndBedCountdown({
      workers,
      selectedKtx,
      isAdmin,
      canWriteBlock,
      tamTruWindowDays: 30,
      cccdWindowDays: 30,
      checkoutWindowDays: 7,
    });
  }, [workers, selectedKtx, isAdmin, isTechnician, canWriteBlock]);

  if (isTechnician) return null;

  // Compact green bar when nothing is approaching deadline
  if (report.totalUrgent === 0) {
    return (
      <div className="rounded-2xl border border-bdr bg-surf px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 size={16} className="text-ok shrink-0" />
          <p className="text-xs font-semibold text-tx truncate">
            Đếm ngược hạn pháp lý &amp; Giường sắp trống: Không có tạm trú / CCCD sắp hết hạn (30 ngày) hay dự kiến trả giường (7 ngày).
          </p>
        </div>
        <Link
          href="/worker-management?tab=tam_tru"
          className="text-xs font-semibold text-lnk hover:underline shrink-0"
        >
          Sổ tạm trú →
        </Link>
      </div>
    );
  }

  const effectiveTab: CountdownTab =
    (activeTab === 'tamtru' && report.tamTruExpiring.length > 0) ||
    (activeTab === 'cccd' && report.cccdExpiring.length > 0) ||
    (activeTab === 'vacant' && report.upcomingCheckouts.length > 0)
      ? activeTab
      : report.tamTruExpiring.length > 0
      ? 'tamtru'
      : report.cccdExpiring.length > 0
      ? 'cccd'
      : 'vacant';

  const currentItems: ExpiryCountdownItem[] =
    effectiveTab === 'tamtru'
      ? report.tamTruExpiring
      : effectiveTab === 'cccd'
      ? report.cccdExpiring
      : report.upcomingCheckouts;

  const visibleItems = showAll ? currentItems : currentItems.slice(0, 6);

  return (
    <div className="rounded-2xl border border-bdr bg-surf overflow-hidden">
      <div className="px-4 py-3 border-b border-bdr flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl tint-wn border border-wn/30 flex items-center justify-center shrink-0">
            <CalendarClock size={16} className="text-wn" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-tx truncate">
              Đếm ngược Hạn Pháp Lý &amp; Dự báo Giường Sắp Trống
            </h3>
            <p className="text-[11px] text-mu truncate">
              Chủ động gia hạn tạm trú/CCCD trước 30 ngày và chuẩn bị quỹ giường sắp giải phóng trong 7 ngày tới
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-page border border-bdr self-start sm:self-center overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => { setActiveTab('tamtru'); setShowAll(false); }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
              effectiveTab === 'tamtru' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
            }`}
          >
            <FileCheck2 size={12} />
            <span>Tạm trú ({report.tamTruExpiring.length})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('cccd'); setShowAll(false); }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
              effectiveTab === 'cccd' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
            }`}
          >
            <CreditCard size={12} />
            <span>CCCD ({report.cccdExpiring.length})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('vacant'); setShowAll(false); }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
              effectiveTab === 'vacant' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
            }`}
          >
            <BedDouble size={12} />
            <span>Sắp trống ≤7n ({report.upcomingCheckouts.length})</span>
          </button>
        </div>
      </div>

      <div className="divide-y divide-bdr">
        {visibleItems.map(item => {
          const loc = [
            item.worker.day,
            item.worker.phongSo ? formatRoomDisplay(item.worker.phongSo) : '',
            item.worker.giuong ? `G${item.worker.giuong}` : '',
          ]
            .filter(Boolean)
            .join(' · ');
          const badgeCls = item.isExpired
            ? 'bg-dgrbg text-dgr border-dgr/30'
            : item.daysLeft <= 7
            ? 'tint-wn text-wn border-wn/35'
            : 'bg-bdg text-lnk border-bdr2';

          return (
            <div
              key={`${effectiveTab}-${item.worker.id}`}
              className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-act/35 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-tx truncate">{item.worker.hoVaTen}</span>
                  {item.worker.maNV && (
                    <span className="text-[11px] font-mono text-mu">#{item.worker.maNV}</span>
                  )}
                  <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold font-tabular ${badgeCls}`}>
                    {item.label}
                  </span>
                </div>
                <div className="text-[11px] text-mu mt-0.5 flex flex-wrap items-center gap-x-2">
                  <span>{loc || 'Chưa xếp phòng'}</span>
                  {item.worker.donVi && <span>· {item.worker.donVi}</span>}
                  <span>· Ngày mốc: {normalizeToDDMMYYYY(item.dateStr)}</span>
                </div>
              </div>

              <Link
                href={`/worker-management?search=${encodeURIComponent(
                  item.worker.cccd || item.worker.maNV || item.worker.hoVaTen
                )}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-bdr2 bg-page hover:bg-act text-[11px] font-semibold text-lnk shrink-0"
              >
                <span>Xử lý</span>
                <ChevronRight size={12} />
              </Link>
            </div>
          );
        })}
      </div>

      {currentItems.length > 6 && (
        <div className="px-4 py-2 border-t border-bdr bg-page/40 flex items-center justify-between text-xs">
          <span className="text-mu">
            Đang hiển thị {visibleItems.length}/{currentItems.length} hồ sơ
          </span>
          <button
            type="button"
            onClick={() => setShowAll(v => !v)}
            className="font-semibold text-lnk hover:underline cursor-pointer"
          >
            {showAll ? 'Thu gọn' : `Xem tất cả (${currentItems.length})`}
          </button>
        </div>
      )}
    </div>
  );
}
