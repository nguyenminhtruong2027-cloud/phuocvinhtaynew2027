'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowUpRight,
  BedDouble,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  FileCheck2,
  FileWarning,
  Loader2,
  QrCode,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { Worker } from '@/data/workers';
import {
  acceptMaintenanceTicket,
  getTicketCategoryShortLabel,
  resolveMaintenanceTicket,
  type MaintenanceTicket,
} from '@/lib/maintenanceTickets';
import {
  computeThreeNightAbsenceAlerts,
  fetchRoomAttendanceLogs,
  type ThreeNightAbsenceAlert,
} from '@/lib/roomAttendance';
import { daysSinceVN } from '@/lib/vnDate';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import {
  isActiveResident,
  isAllKtxScope,
  isMissingIdentity,
  isOverdueTamTru,
  isUnbeddedResident,
  matchesKtxScope,
} from '@/lib/operationalTruth';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';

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
  expandable?: boolean;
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
  const { updateTamTruStatus, bulkUpdateWorkers } = useWorkers();
  const {
    policy,
    scopedIntegrityAlertCount,
    openIntegrityCenter,
    refreshOperations,
  } = useOperations();
  const { openWorker360, openRoom360 } = useWorkspace();
  const { currentUser, isTechnician } = useAuth();
  const { addLog } = useAudit();

  const [absenceAlerts, setAbsenceAlerts] = useState<ThreeNightAbsenceAlert[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const allKtx = isAllKtxScope(selectedKtx);

  // Close accordion when switching KTX scope so stale expanded rows never linger
  useEffect(() => {
    setExpandedId(null);
  }, [selectedKtx]);

  useEffect(() => {
    let alive = true;
    const activeWorkers = workers.filter(isActiveResident);
    if (activeWorkers.length === 0) {
      setAbsenceAlerts([]);
      return;
    }
    fetchRoomAttendanceLogs(7)
      .then((logs) => {
        if (!alive) return;
        const scoped = allKtx
          ? activeWorkers
          : activeWorkers.filter((w) => matchesKtxScope(w.ktx, selectedKtx));
        setAbsenceAlerts(computeThreeNightAbsenceAlerts(logs, scoped));
      })
      .catch(() => {
        if (alive) setAbsenceAlerts([]);
      });
    return () => {
      alive = false;
    };
  }, [workers, selectedKtx, allKtx]);

  const scopedData = useMemo(() => {
    const activeWorkers = workers.filter(
      (w) => isActiveResident(w) && matchesKtxScope(w.ktx, selectedKtx)
    );

    const unbeddedWorkers = activeWorkers.filter(isUnbeddedResident);

    const overdueTamTruWorkers = activeWorkers
      .filter((w) => isOverdueTamTru(w, policy.tamTruOverdueDays))
      .sort((a, b) => {
        const da = daysSinceVN(a.ngayVaoKTX || a.createdAt || '') ?? 0;
        const db = daysSinceVN(b.ngayVaoKTX || b.createdAt || '') ?? 0;
        return db - da;
      });

    const missingIdentityWorkers = activeWorkers.filter(isMissingIdentity);

    const openTickets = (maintenanceTickets || [])
      .filter(
        (t) =>
          (t.status === 'open' || t.status === 'in_progress') &&
          matchesKtxScope(t.ktx, selectedKtx, { treatEmptyAsGlobal: true })
      )
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority === 'urgent' ? -1 : 1;
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      });

    const urgentTickets = openTickets.filter((t) => t.priority === 'urgent');

    return {
      activeWorkers,
      unbeddedWorkers,
      overdueTamTruWorkers,
      missingIdentityWorkers,
      openTickets,
      urgentTickets,
    };
  }, [workers, selectedKtx, policy.tamTruOverdueDays, maintenanceTickets]);

  const items = useMemo<InboxItem[]>(() => {
    const overdueCount = scopedData.overdueTamTruWorkers.length;
    const unassignedCount = scopedData.unbeddedWorkers.length;
    const pendingQrCount =
      (pendingQrSummary?.registrations || 0) + (pendingQrSummary?.checkouts || 0);
    const openTickets = scopedData.openTickets;
    const urgentTickets = scopedData.urgentTickets;
    const threeNightCount = absenceAlerts.length;
    const effectiveMissingCount =
      typeof missingDataCount === 'number'
        ? missingDataCount
        : scopedData.missingIdentityWorkers.length;

    const list: InboxItem[] = [
      {
        id: 'tam_tru_overdue',
        label: `Quá hạn tạm trú >${policy.tamTruOverdueDays} ngày`,
        count: overdueCount,
        unit: 'CN',
        detail: overdueCount > 0 ? 'Bấm mở xử lý chốt ĐK tại chỗ' : 'Đúng hạn khai báo',
        href: '/worker-management?tab=tam_tru&overdue=1',
        expandable: overdueCount > 0,
        severity: overdueCount > 0 ? 'danger' : 'clear',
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
            ? `Tổng ${openTickets.length} phiếu chưa đóng · bấm nhận xử lý`
            : openTickets.length > 0
            ? 'Bấm mở tiếp nhận hoặc hoàn tất nhanh'
            : 'Thiết bị vận hành tốt',
        href: '/facilities?tab=maintenance',
        onClick: onClickMaintenance,
        expandable: openTickets.length > 0,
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
        detail: unassignedCount > 0 ? 'Bấm mở xếp phòng / giường nhanh' : 'Đã xếp đủ chỗ',
        href: '/bed-management?tab=batch',
        expandable: unassignedCount > 0,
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
        expandable: pendingQrCount > 0,
        severity: pendingQrCount > 0 ? 'info' : 'clear',
        icon: QrCode,
      },
    ];

    if (!isTechnician) {
      list.push({
        id: 'integrity_health',
        label: 'Lệch dữ liệu & Đồng bộ KTX',
        count: scopedIntegrityAlertCount,
        unit: 'mục',
        detail:
          scopedIntegrityAlertCount > 0
            ? 'Mở Trung tâm Quét & Tự sửa 1 chạm'
            : 'Dữ liệu KTX khớp hoàn toàn',
        onClick: openIntegrityCenter,
        severity: scopedIntegrityAlertCount > 0 ? 'warning' : 'clear',
        icon: ShieldCheck,
      });
    }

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

    if (effectiveMissingCount > 0) {
      list.push({
        id: 'missing_data',
        label: 'Hồ sơ thiếu CCCD / SĐT',
        count: effectiveMissingCount,
        unit: 'CN',
        detail: 'Bấm mở danh sách cập nhật nhanh',
        href: '/worker-management',
        onClick: onClickMissingData,
        expandable: scopedData.missingIdentityWorkers.length > 0,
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
    scopedData,
    pendingQrSummary,
    absenceAlerts.length,
    policy.tamTruOverdueDays,
    isTechnician,
    scopedIntegrityAlertCount,
    openIntegrityCenter,
    overloadedRooms,
    onClickOverloaded,
    missingDataCount,
    onClickMissingData,
    onClickMaintenance,
    layout,
  ]);

  const totalActionable = items.reduce((sum, item) => sum + item.count, 0);

  const navigateOrRun = (item: InboxItem) => {
    if (item.onClick) {
      item.onClick();
    } else if (item.href) {
      router.push(item.href);
    }
  };

  const handleRowClick = (item: InboxItem) => {
    if (layout === 'list' && item.expandable && item.count > 0) {
      setExpandedId((prev) => (prev === item.id ? null : item.id));
      return;
    }
    navigateOrRun(item);
  };

  // ── Inline Quick Actions ──────────────────────────────────────────────────

  const handleQuickMarkTamTru = async (worker: Worker) => {
    const key = `tamtru:${worker.id}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      await updateTamTruStatus(worker.id, 'registered');
      addLog(
        currentUser?.email || currentUser?.name || 'system',
        'Đổi trạng thái tạm trú',
        `Hộp việc ca trực: Chốt đã đăng ký tạm trú cho ${worker.hoVaTen} (${worker.maNV || 'Chưa mã NV'})`
      );
      toast.success(`Đã chốt tạm trú cho ${worker.hoVaTen}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái tạm trú.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBulkMarkTamTru = async (batch: Worker[]) => {
    if (busyKey || batch.length === 0) return;
    setBusyKey('tamtru:bulk');
    try {
      const ids = batch.map((w) => w.id);
      await bulkUpdateWorkers(ids, { tamTruStatus: 'registered' });
      addLog(
        currentUser?.email || currentUser?.name || 'system',
        'Đổi trạng thái tạm trú',
        `Hộp việc ca trực: Chốt nhóm ${ids.length} công nhân đã đăng ký tạm trú`
      );
      toast.success(`Đã chốt tạm trú cho ${ids.length} công nhân`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể chốt tạm trú hàng loạt.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTicketQuickAction = async (ticket: MaintenanceTicket) => {
    const key = `ticket:${ticket.id}`;
    if (busyKey) return;
    setBusyKey(key);
    const actorId = currentUser?.id || 'staff';
    const actorName = currentUser?.name || 'Kỹ thuật KTX';
    const actorAccount = currentUser?.email || actorName;
    try {
      if (ticket.status === 'open') {
        await acceptMaintenanceTicket(ticket.id, actorId, actorName);
        addLog(
          actorAccount,
          'MAINTENANCE_TICKET_UPDATE',
          `Hộp việc ca trực: Tiếp nhận phiếu ${ticket.ticket_code} (${formatRoomDisplay(ticket.phong_so)} · ${ticket.day})`
        );
        toast.success(`Đã tiếp nhận phiếu ${ticket.ticket_code}`);
      } else {
        await resolveMaintenanceTicket(
          ticket.id,
          actorId,
          actorName,
          'Đã xử lý nhanh trực tiếp từ Hộp việc ca trực'
        );
        addLog(
          actorAccount,
          'MAINTENANCE_TICKET_RESOLVE',
          `Hộp việc ca trực: Hoàn tất phiếu ${ticket.ticket_code} (${formatRoomDisplay(ticket.phong_so)} · ${ticket.day})`
        );
        toast.success(`Đã hoàn tất phiếu ${ticket.ticket_code}`);
      }
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật phiếu sự cố.');
    } finally {
      setBusyKey(null);
    }
  };

  const renderInlineDrawer = (item: InboxItem) => {
    if (item.id === 'tam_tru_overdue') {
      const topBatch = scopedData.overdueTamTruWorkers.slice(0, 6);
      const remaining = Math.max(0, scopedData.overdueTamTruWorkers.length - topBatch.length);
      return (
        <div className="bg-page/70 border-t border-bdr px-3.5 py-2.5 space-y-2">
          <div className="divide-y divide-bdr/70 rounded-lg border border-bdr bg-surf overflow-hidden">
            {topBatch.map((w) => {
              const days = daysSinceVN(w.ngayVaoKTX || w.createdAt || '') ?? 0;
              const isBusy = busyKey === `tamtru:${w.id}`;
              return (
                <div
                  key={w.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 min-h-[44px]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      openWorker360(w.id, {
                        label: w.hoVaTen,
                        sublabel: [w.maNV, w.phongSo ? `P.${w.phongSo}` : ''].filter(Boolean).join(' · '),
                      })
                    }
                    className="min-w-0 flex-1 text-left group cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-tx group-hover:text-lnk truncate transition-colors">
                      {w.hoVaTen}
                    </p>
                    <p className="text-[11px] text-mu truncate">
                      {w.phongSo ? `${formatRoomDisplay(w.phongSo)} · ${w.day || w.ktx}` : w.ktx || 'Chưa xếp phòng'}
                      {' · '}
                      <span className="font-mono tabular-nums text-dgr font-semibold">Quá {days} ngày</span>
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => handleQuickMarkTamTru(w)}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md border border-ok/35 bg-ok/10 hover:bg-ok/20 text-ok px-2.5 min-h-[32px] text-[11px] font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Check className="w-3 h-3" />
                    )}
                    Đã ĐK
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            {topBatch.length > 1 ? (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => handleBulkMarkTamTru(topBatch)}
                className="inline-flex items-center gap-1.5 rounded-md border border-ok/40 bg-ok/10 hover:bg-ok/20 text-ok px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              >
                {busyKey === 'tamtru:bulk' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="w-3.5 h-3.5" />
                )}
                Chốt nhóm ({topBatch.length})
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => navigateOrRun(item)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
            >
              {remaining > 0 ? `Mở toàn bộ (+${remaining} CN)` : 'Mở toàn bộ'}
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    }

    if (item.id === 'unassigned') {
      const topBatch = scopedData.unbeddedWorkers.slice(0, 6);
      const remaining = Math.max(0, scopedData.unbeddedWorkers.length - topBatch.length);
      return (
        <div className="bg-page/70 border-t border-bdr px-3.5 py-2.5 space-y-2">
          <div className="divide-y divide-bdr/70 rounded-lg border border-bdr bg-surf overflow-hidden">
            {topBatch.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between gap-2 px-3 py-2 min-h-[44px]"
              >
                <button
                  type="button"
                  onClick={() =>
                    openWorker360(w.id, {
                      label: w.hoVaTen,
                      sublabel: w.maNV || w.ktx || undefined,
                      initialAction: 'move',
                    })
                  }
                  className="min-w-0 flex-1 text-left group cursor-pointer"
                >
                  <p className="text-xs font-semibold text-tx group-hover:text-lnk truncate transition-colors">
                    {w.hoVaTen}
                  </p>
                  <p className="text-[11px] text-mu truncate">
                    {[w.maNV, w.gioiTinh, w.ktx].filter(Boolean).join(' · ') || 'Chưa phân khu'}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openWorker360(w.id, {
                      label: w.hoVaTen,
                      sublabel: w.maNV || w.ktx || undefined,
                      initialAction: 'move',
                    })
                  }
                  className="shrink-0 inline-flex items-center gap-1 rounded-md border border-lnk/35 bg-lnk/10 hover:bg-lnk/20 text-lnk px-2.5 min-h-[32px] text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  <BedDouble className="w-3 h-3" />
                  Xếp giường
                </button>
              </div>
            ))}
          </div>
          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              onClick={() => navigateOrRun(item)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
            >
              {remaining > 0 ? `Mở xếp hàng loạt (+${remaining} CN)` : 'Mở xếp hàng loạt'}
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    }

    if (item.id === 'maintenance_open') {
      const topTickets = scopedData.openTickets.slice(0, 5);
      const remaining = Math.max(0, scopedData.openTickets.length - topTickets.length);
      return (
        <div className="bg-page/70 border-t border-bdr px-3.5 py-2.5 space-y-2">
          <div className="divide-y divide-bdr/70 rounded-lg border border-bdr bg-surf overflow-hidden">
            {topTickets.map((t) => {
              const isBusy = busyKey === `ticket:${t.id}`;
              const isOpen = t.status === 'open';
              return (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 min-h-[44px]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      openRoom360(t.ktx, t.day, t.phong_so, {
                        label: `${formatRoomDisplay(t.phong_so)} · ${t.day}`,
                        sublabel: t.ktx,
                      })
                    }
                    className="min-w-0 flex-1 text-left group cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-tx group-hover:text-lnk truncate transition-colors">
                      {t.priority === 'urgent' && (
                        <span className="text-dgr font-bold mr-1">[Khẩn]</span>
                      )}
                      {formatRoomDisplay(t.phong_so)} · {t.day} · {getTicketCategoryShortLabel(t.category)}
                    </p>
                    <p className="text-[11px] text-mu truncate">
                      {t.description || 'Không có mô tả'}
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() => handleTicketQuickAction(t)}
                    className={`shrink-0 inline-flex items-center gap-1 rounded-md border px-2.5 min-h-[32px] text-[11px] font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                      isOpen
                        ? 'border-wn/40 bg-wn/10 hover:bg-wn/20 text-wn'
                        : 'border-ok/40 bg-ok/10 hover:bg-ok/20 text-ok'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Check className="w-3 h-3" />
                    )}
                    {isOpen ? 'Tiếp nhận' : 'Hoàn tất'}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              onClick={() => navigateOrRun(item)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
            >
              {remaining > 0 ? `Mở toàn bộ (+${remaining} phiếu)` : 'Mở toàn bộ'}
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    }

    if (item.id === 'missing_data') {
      const topBatch = scopedData.missingIdentityWorkers.slice(0, 6);
      const remaining = Math.max(0, scopedData.missingIdentityWorkers.length - topBatch.length);
      return (
        <div className="bg-page/70 border-t border-bdr px-3.5 py-2.5 space-y-2">
          <div className="divide-y divide-bdr/70 rounded-lg border border-bdr bg-surf overflow-hidden">
            {topBatch.map((w) => {
              const missingLabels: string[] = [];
              if (!(w.cccd || '').trim()) missingLabels.push('Thiếu CCCD');
              if (!(w.soDienThoai || '').trim()) missingLabels.push('Thiếu SĐT');
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() =>
                    openWorker360(w.id, {
                      label: w.hoVaTen,
                      sublabel: w.maNV || w.ktx || undefined,
                    })
                  }
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] text-left hover:bg-act/50 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-tx truncate">{w.hoVaTen}</p>
                    <p className="text-[11px] text-mu truncate">
                      {w.phongSo ? `${formatRoomDisplay(w.phongSo)} · ${w.day || w.ktx}` : w.ktx || 'Chưa xếp phòng'}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] font-semibold text-wn">
                    {missingLabels.join(' · ')}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              onClick={() => navigateOrRun(item)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
            >
              {remaining > 0 ? `Mở danh sách thiếu (+${remaining} CN)` : 'Mở danh sách thiếu'}
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      );
    }

    if (item.id === 'qr_pending') {
      return (
        <div className="bg-page/70 border-t border-bdr px-3.5 py-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => router.push('/qr-portal?tab=registration')}
              className="flex items-center justify-between gap-2 rounded-lg border border-bdr bg-surf hover:border-lnk/50 hover:bg-act/50 px-3 py-2.5 min-h-[44px] text-left transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-tx truncate">Đăng ký vào</p>
                <p className="text-[11px] text-mu truncate">Duyệt hồ sơ QR</p>
              </div>
              <span className="font-mono tabular-nums text-sm font-extrabold text-lnk shrink-0">
                {pendingQrSummary.registrations}
              </span>
            </button>
            <button
              type="button"
              onClick={() => router.push('/qr-portal?tab=checkout_approval')}
              className="flex items-center justify-between gap-2 rounded-lg border border-bdr bg-surf hover:border-lnk/50 hover:bg-act/50 px-3 py-2.5 min-h-[44px] text-left transition-colors cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-tx truncate">Trả phòng</p>
                <p className="text-[11px] text-mu truncate">Duyệt rời KTX</p>
              </div>
              <span className="font-mono tabular-nums text-sm font-extrabold text-wn shrink-0">
                {pendingQrSummary.checkouts}
              </span>
            </button>
          </div>
        </div>
      );
    }

    return null;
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
              Bấm mở xử lý trực tiếp tại chỗ · đồng bộ theo KTX đang chọn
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
          {items.filter((it) => it.count > 0).length === 0 ? (
            <div className="px-4 py-6 text-center space-y-1">
              <CheckCircle2 className="w-6 h-6 text-ok mx-auto" />
              <p className="text-xs font-semibold text-tx">Không còn việc tồn đọng</p>
              <p className="text-[11px] text-mu">
                Tạm trú, điểm danh, bảo trì, giường và hồ sơ QR đều đang ổn định.
              </p>
            </div>
          ) : (
            items
              .filter((it) => it.count > 0)
              .map((item) => {
                const Icon = item.icon;
                const isExpanded = expandedId === item.id && item.expandable && item.count > 0;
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
                  <div key={item.id}>
                    <button
                      type="button"
                      aria-expanded={item.expandable && item.count > 0 ? isExpanded : undefined}
                      onClick={() => handleRowClick(item)}
                      className={`group w-full text-left px-4 py-2.5 min-h-[48px] hover:bg-act/60 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                        isExpanded ? 'bg-act/40' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold truncate text-tx">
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
                        {item.expandable && item.count > 0 ? (
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-mu transition-transform duration-200 ${
                              isExpanded ? 'rotate-180 text-lnk' : 'opacity-60 group-hover:opacity-100'
                            }`}
                          />
                        ) : (
                          <ArrowUpRight className="w-3.5 h-3.5 text-mu opacity-50 group-hover:opacity-100 group-hover:text-lnk group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                        )}
                      </div>
                    </button>

                    {isExpanded && renderInlineDrawer(item)}
                  </div>
                );
              })
          )}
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
              onClick={() => navigateOrRun(item)}
              className={`group text-left rounded-lg border bg-page/60 hover:bg-act/60 p-3 transition-colors flex flex-col justify-between gap-2 cursor-pointer ${borderTone}`}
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
