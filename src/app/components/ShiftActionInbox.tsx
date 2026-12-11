'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  BedDouble,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileWarning,
  QrCode,
  Wrench,
} from 'lucide-react';
import type { Worker } from '@/data/workers';
import type { MaintenanceTicket } from '@/lib/maintenanceTickets';
import {
  computeThreeNightAbsenceAlerts,
  fetchRoomAttendanceLogs,
  type ThreeNightAbsenceAlert,
} from '@/lib/roomAttendance';
import { daysSinceVN } from '@/lib/vnDate';
import {
  loadOperationalPolicy,
  OPERATIONAL_POLICY_UPDATED_EVENT,
  type OperationalPolicy,
} from '@/lib/operationalConfig';

function isAllKtxScope(ktx?: string | null): boolean {
  const norm = (ktx || '').trim().toLowerCase();
  return !norm || norm === 'all' || norm === 'tất cả' || norm === 'tat ca';
}

interface ShiftActionInboxProps {
  workers: Worker[];
  selectedKtx: string;
  pendingQrSummary: { registrations: number; checkouts: number };
  maintenanceTickets: MaintenanceTicket[];
  layout?: 'grid' | 'list';
  overloadedRooms?: number;
  onClickOverloaded?: () => void;
  missingDataCount?: number;
  onClickMissingData?: () => void;
  onClickMaintenance?: () => void;
}

interface InboxItem {
  id: string;
  label: string;
  count: number;
  unit: string;
  detail: string;
  href?: string;
  onClick?: () => void;
  severity: 'danger' | 'warning' | 'info' | 'clear';
  icon: React.ComponentType<{ className?: string }>;
}

const SEVERITY_ORDER: Record<InboxItem['severity'], number> = {
  danger: 0,
  warning: 1,
  info: 2,
  clear: 3,
};

export default function ShiftActionInbox({
  workers,
  selectedKtx,
  pendingQrSummary,
  maintenanceTickets,
  layout = 'grid',
  overloadedRooms,
  onClickOverloaded,
  missingDataCount,
  onClickMissingData,
  onClickMaintenance,
}: ShiftActionInboxProps) {
  const router = useRouter();
  const [absenceAlerts, setAbsenceAlerts] = useState<ThreeNightAbsenceAlert[]>([]);
  const [policy, setPolicy] = useState<OperationalPolicy>(() => loadOperationalPolicy());

  useEffect(() => {
    const onPolicyUpdated = () => setPolicy(loadOperationalPolicy());
    window.addEventListener(OPERATIONAL_POLICY_UPDATED_EVENT, onPolicyUpdated);
    return () => window.removeEventListener(OPERATIONAL_POLICY_UPDATED_EVENT, onPolicyUpdated);
  }, []);

  const allKtx = isAllKtxScope(selectedKtx);

  useEffect(() => {
    let alive = true;
    const activeWorkers = workers.filter((w) => !w.ngayRaKTX);
    if (activeWorkers.length === 0) {
      setAbsenceAlerts([]);
      return;
    }
    fetchRoomAttendanceLogs(7)
      .then((logs) => {
        if (!alive) return;
        const scoped = allKtx
          ? activeWorkers
          : activeWorkers.filter((w) => (w.ktx || '').trim() === selectedKtx.trim());
        setAbsenceAlerts(computeThreeNightAbsenceAlerts(logs, scoped));
      })
      .catch(() => {
        if (alive) setAbsenceAlerts([]);
      });
    return () => {
      alive = false;
    };
  }, [workers, selectedKtx, allKtx]);

  const items = useMemo<InboxItem[]>(() => {
    const activeWorkers = workers.filter(
      (w) => !w.ngayRaKTX && (allKtx || (w.ktx || '').trim() === selectedKtx.trim())
    );

    const unassignedCount = activeWorkers.filter(
      (w) => !w.phongSo?.trim() || !w.giuong?.trim()
    ).length;

    const overdueTamTruCount = activeWorkers.filter((w) => {
      if ((w.tamTruStatus || 'unregistered') === 'registered') return false;
      const days = daysSinceVN(w.ngayVaoKTX || w.createdAt || '');
      return days !== null && days > policy.tamTruOverdueDays;
    }).length;

    const pendingQrCount =
      (pendingQrSummary?.registrations || 0) + (pendingQrSummary?.checkouts || 0);

    const openTickets = (maintenanceTickets || []).filter(
      (t) =>
        (t.status === 'open' || t.status === 'in_progress') &&
        (allKtx || !t.ktx || t.ktx.trim() === selectedKtx.trim())
    );
    const urgentTickets = openTickets.filter((t) => t.priority === 'urgent');

    const threeNightCount = absenceAlerts.length;

    const list: InboxItem[] = [
      {
        id: 'tam_tru_overdue',
        label: `Quá hạn tạm trú >${policy.tamTruOverdueDays} ngày`,
        count: overdueTamTruCount,
        unit: 'CN',
        detail: overdueTamTruCount > 0 ? 'Cần chốt đợt khai báo Công an' : 'Đúng hạn khai báo',
        href: '/worker-management?tab=tam_tru&overdue=1',
        severity: overdueTamTruCount > 0 ? 'danger' : 'clear',
        icon: FileCheck2,
      },
      {
        id: 'absence_3nights',
        label: 'Vắng không phép 3 đêm',
        count: threeNightCount,
        unit: 'CN',
        detail: threeNightCount > 0 ? 'Nguy cơ tự ý bỏ KTX' : 'Điểm danh ổn định',
        href: '/bed-management?tab=attendance',
        severity: threeNightCount > 0 ? 'danger' : 'clear',
        icon: ClipboardCheck,
      },
      {
        id: 'maintenance_open',
        label: urgentTickets.length > 0 ? 'Sự cố CSVC khẩn cấp' : 'Sự cố CSVC đang mở',
        count: urgentTickets.length > 0 ? urgentTickets.length : openTickets.length,
        unit: 'phiếu',
        detail:
          urgentTickets.length > 0
            ? `Tổng ${openTickets.length} phiếu chưa đóng`
            : openTickets.length > 0
            ? 'Chờ kỹ thuật tiếp nhận'
            : 'Thiết bị vận hành tốt',
        href: '/facilities?tab=maintenance',
        onClick: onClickMaintenance,
        severity:
          urgentTickets.length > 0
            ? 'danger'
            : openTickets.length > 0
            ? 'warning'
            : 'clear',
        icon: Wrench,
      },
      {
        id: 'unassigned',
        label: 'Chưa xếp giường',
        count: unassignedCount,
        unit: 'CN',
        detail: unassignedCount > 0 ? 'Cần phân phòng / giường' : 'Đã xếp đủ chỗ',
        href: '/bed-management?tab=batch',
        severity: unassignedCount > 0 ? 'warning' : 'clear',
        icon: BedDouble,
      },
      {
        id: 'qr_pending',
        label: 'Phiếu QR chờ duyệt',
        count: pendingQrCount,
        unit: 'phiếu',
        detail:
          pendingQrCount > 0
            ? `${pendingQrSummary.registrations} vào · ${pendingQrSummary.checkouts} ra`
            : 'Không có phiếu tồn',
        href: '/qr-portal',
        severity: pendingQrCount > 0 ? 'info' : 'clear',
        icon: QrCode,
      },
    ];

    if (typeof overloadedRooms === 'number' && (overloadedRooms > 0 || layout === 'list')) {
      list.push({
        id: 'overloaded_rooms',
        label: 'Phòng quá tải sức chứa',
        count: overloadedRooms,
        unit: 'phòng',
        detail: overloadedRooms > 0 ? 'Cần điều chuyển giảm tải' : 'Không có phòng quá tải',
        onClick: onClickOverloaded,
        severity: overloadedRooms > 0 ? 'danger' : 'clear',
        icon: AlertTriangle,
      });
    }

    if (typeof missingDataCount === 'number' && missingDataCount > 0) {
      list.push({
        id: 'missing_data',
        label: 'Hồ sơ thiếu CCCD / SĐT',
        count: missingDataCount,
        unit: 'CN',
        detail: 'Bổ sung để đồng bộ tạm trú',
        onClick: onClickMissingData,
        severity: 'warning',
        icon: FileWarning,
      });
    }

    if (layout === 'list') {
      return [...list].sort(
        (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.count - a.count
      );
    }

    return list;
  }, [
    workers,
    selectedKtx,
    allKtx,
    pendingQrSummary,
    maintenanceTickets,
    absenceAlerts,
    policy.tamTruOverdueDays,
    overloadedRooms,
    onClickOverloaded,
    missingDataCount,
    onClickMissingData,
    onClickMaintenance,
    layout,
  ]);

  const totalActionable = items.reduce((sum, item) => sum + item.count, 0);

  const handleItemClick = (item: InboxItem) => {
    if (item.onClick) {
      item.onClick();
    } else if (item.href) {
      router.push(item.href);
    }
  };

  if (layout === 'list') {
    return (
      <section
        aria-label="Hộp việc cần xử lý đầu ca"
        className="rounded-2xl border border-bdr bg-surf overflow-hidden flex flex-col"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-bdr">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-tx tracking-tight">
              Việc cần xử lý ưu tiên
            </h2>
            <p className="text-[11px] text-mu mt-0.5 truncate">
              Sắp xếp theo mức độ khẩn · bấm để xử lý ngay
            </p>
          </div>
          <div className="shrink-0 text-xs font-semibold">
            {totalActionable === 0 ? (
              <span className="inline-flex items-center gap-1 text-ok">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Sạch việc
              </span>
            ) : (
              <span className="font-mono tabular-nums text-tx font-bold">
                {totalActionable.toLocaleString('vi-VN')} việc
              </span>
            )}
          </div>
        </div>

        <div className="divide-y divide-bdr">
          {items.map((item) => {
            const Icon = item.icon;
            const countColor =
              item.severity === 'danger'
                ? 'text-dgr'
                : item.severity === 'warning'
                ? 'text-wn'
                : item.severity === 'info'
                ? 'text-lnk'
                : 'text-mu';
            const iconColor =
              item.severity === 'danger'
                ? 'text-dgr'
                : item.severity === 'warning'
                ? 'text-wn'
                : item.severity === 'info'
                ? 'text-lnk'
                : 'text-ok';

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleItemClick(item)}
                className="group w-full text-left px-4 py-2.5 hover:bg-act/60 transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-semibold truncate ${item.count > 0 ? 'text-tx' : 'text-mu'}`}>
                      {item.label}
                    </p>
                    <p className="text-[11px] text-mu truncate">{item.detail}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <span className={`text-sm font-extrabold font-mono tabular-nums ${countColor}`}>
                      {item.count.toLocaleString('vi-VN')}
                    </span>
                    <span className="text-[10px] font-medium text-mu ml-1">{item.unit}</span>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-mu opacity-50 group-hover:opacity-100 group-hover:text-lnk group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                </div>
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Hộp việc cần xử lý đầu ca"
      className="rounded-xl border border-bdr bg-surf p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-bdr">
        <div>
          <h2 className="text-sm font-bold text-tx tracking-tight">
            Việc cần xử lý đầu ca
          </h2>
          <p className="text-xs text-mu mt-0.5">
            Bấm trực tiếp vào từng đầu việc để mở đúng màn hình đã lọc sẵn.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          {totalActionable === 0 ? (
            <span className="inline-flex items-center gap-1.5 text-ok">
              <CheckCircle2 className="w-4 h-4" />
              Đầu ca sạch việc
            </span>
          ) : (
            <span className="text-tx font-mono tabular-nums">
              {totalActionable.toLocaleString('vi-VN')} đầu việc cần xử lý
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {items.map((item) => {
          const Icon = item.icon;
          const countColor =
            item.severity === 'danger'
              ? 'text-dgr'
              : item.severity === 'warning'
              ? 'text-wn'
              : item.severity === 'info'
              ? 'text-lnk'
              : 'text-mu';
          const iconColor =
            item.severity === 'danger'
              ? 'text-dgr'
              : item.severity === 'warning'
              ? 'text-wn'
              : item.severity === 'info'
              ? 'text-lnk'
              : 'text-ok';
          const borderTone =
            item.severity === 'danger'
              ? 'border-dgr/35 hover:border-dgr/60'
              : item.severity === 'warning'
              ? 'border-wn/35 hover:border-wn/60'
              : item.severity === 'info'
              ? 'border-lnk/30 hover:border-lnk/55'
              : 'border-bdr hover:border-bdr2';

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleItemClick(item)}
              className={`group text-left rounded-lg border bg-page/60 hover:bg-act/60 p-3 transition-colors flex flex-col justify-between gap-2 ${borderTone}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-tx truncate">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-mu opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>

              <div className="flex items-baseline gap-1.5">
                <span className={`text-xl font-extrabold font-mono tabular-nums leading-none ${countColor}`}>
                  {item.count.toLocaleString('vi-VN')}
                </span>
                <span className="text-[11px] font-medium text-mu">{item.unit}</span>
              </div>

              <p className="text-[11px] text-mu truncate">{item.detail}</p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
