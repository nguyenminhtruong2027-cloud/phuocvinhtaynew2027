'use client';

import {entryIssue, expiryReview, repeatedRooms} from '@/lib/operationReview';
import {getVNDateString} from '@/lib/vnDate';
import {createClient} from '@/lib/supabase/client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileWarning,
  Inbox,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useOperations } from '@/context/OperationsContext';
import { useWorkers } from '@/context/WorkerContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import {
  approveWorkflowProposal,
  fetchWorkflowProposals,
  rejectWorkflowProposal,
  type WorkflowProposalRecord,
} from '@/lib/workflowProposals';
import { acknowledgeShiftHandover, getShiftLabel } from '@/lib/shiftHandover';
import { getTicketCategoryShortLabel } from '@/lib/maintenanceTickets';
import { formatRoomDisplay } from '@/lib/facilityCapacity';

type InboxFilter = 'all' | 'urgent' | 'approvals' | 'review';

export default function UnifiedActionInboxDrawer() {
  const router = useRouter();
  const { currentUser, isAdmin, isTechnician, can } = useAuth();
  const { workers, refreshWorkers } = useWorkers();
  const { addLog } = useAudit();
  const { openRoom360, openWorker360 } = useWorkspace();
  const {
    actionInboxOpen,
    closeActionInbox,
    selectedKtxScope,
    activeTickets, facilitiesList,
    pendingRegCount,
    pendingCheckoutCount,
    pendingHandovers,
    overdueDisciplines, reviewDepartureCount,
    scopedTruth,
    policy,
    refreshOperations,
  } = useOperations();

  const [tab, setTab] = useState<InboxFilter>('all');
  const [proposals, setProposals] = useState<WorkflowProposalRecord[]>([]);
  const [loadingProposals, setLoadingProposals] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const canApproveProposals = isAdmin || can('proposals_approve');
  const canApproveQr = isAdmin || can('qr_approve');
  const canAckHandover = isAdmin || can('security_discipline') || can('maintenance_operate');

  const loadProposals = useCallback(async () => {
    if (isTechnician) {
      setProposals([]);
      return;
    }
    setLoadingProposals(true);
    try {
      const list = await fetchWorkflowProposals();
      setProposals(list.filter(p => p.status === 'pending'));
    } catch {
      setProposals([]);
    } finally {
      setLoadingProposals(false);
    }
  }, [isTechnician]);

  useEffect(() => {
    if (!actionInboxOpen) return;
    void loadProposals();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeActionInbox();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actionInboxOpen, loadProposals, closeActionInbox]);

  const urgentTickets = useMemo(
    () => activeTickets.filter(t => t.priority === 'urgent'),
    [activeTickets]
  );

  const normalTickets = useMemo(
    () => activeTickets.filter(t => t.priority !== 'urgent'),
    [activeTickets]
  );

  const scopedProposals = useMemo(() => {
    if (selectedKtxScope === 'all') return proposals;
    const norm = selectedKtxScope.trim().toLowerCase();
    return proposals.filter(
      p =>
        (p.source_ktx || '').trim().toLowerCase() === norm ||
        (p.target_ktx || '').trim().toLowerCase() === norm
    );
  }, [proposals, selectedKtxScope]);

  const slaSummary = useMemo(() => {
    const now = Date.now();
    const ticketThresholdMs = 24 * 60 * 60 * 1000;
    const proposalThresholdMs = 12 * 60 * 60 * 1000;
    const ownerCounts = new Map<string, number>();
    let overdueTicketCount = 0;

    for (const t of activeTickets) {
      const ts = t.created_at ? new Date(t.created_at).getTime() : NaN;
      if (!Number.isFinite(ts) || now - ts < ticketThresholdMs) continue;
      overdueTicketCount += 1;
      const owner = (t.assigned_to_name || '').trim() || 'Chưa phân công';
      ownerCounts.set(owner, (ownerCounts.get(owner) || 0) + 1);
    }

    let overdueProposalCount = 0;
    if (canApproveProposals) {
      for (const p of scopedProposals) {
        const ts = p.requested_at ? new Date(p.requested_at).getTime() : NaN;
        if (!Number.isFinite(ts) || now - ts < proposalThresholdMs) continue;
        overdueProposalCount += 1;
      }
    }

    const topOwners = Array.from(ownerCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([name, count]) => ({ name, count }));

    return { overdueTicketCount, overdueProposalCount, topOwners };
  }, [activeTickets, scopedProposals, canApproveProposals]);

  const [snapshotAlert, setSnapshotAlert] = useState('');
  const [reviewVersion, setReviewVersion] = useState(0);
  const today = getVNDateString();
  useEffect(() => {
    if (!actionInboxOpen || !isAdmin) return;
    let live = true;
    setSnapshotAlert('');
    const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0,10);
    void createClient().from('daily_occupancy_snapshots').select('snapshot_date')
      .eq('ktx', 'Tất cả KTX').eq('snapshot_date', yesterday).limit(1)
      .then(({data,error}) => {
        if (live) setSnapshotAlert(error ? 'Chưa xác minh được bản chốt hôm qua' :
          data?.length ? '' : 'Thiếu bản chốt toàn hệ thống ngày ' + yesterday.split('-').reverse().join('/'));
      });
    return () => { live = false; };
  }, [actionInboxOpen, isAdmin, today, reviewVersion]);

  const invalidEntries = useMemo(() => !actionInboxOpen || isTechnician ? [] :
    scopedTruth.activeWorkers.filter(w => entryIssue(w.ngayVaoKTX, today)), [actionInboxOpen, isTechnician, scopedTruth, today]);
  const duplicateRooms = useMemo(() => isAdmin && actionInboxOpen ? repeatedRooms(facilitiesList) : [], [facilitiesList, actionInboxOpen, isAdmin]);
  const expiring = useMemo(() => !actionInboxOpen || isTechnician ? [] :
    scopedTruth.activeWorkers.filter(w => w.tamTruStatus === 'registered' && expiryReview(w.tamTruHetHan,today)),
    [actionInboxOpen, isTechnician, scopedTruth, today]);
  const [attendance, setAttendance] = useState('');
  useEffect(() => {
    if (!actionInboxOpen || isTechnician) return;
    let live = true;
    setAttendance('');
    const residents = scopedTruth.activeWorkers;
    if (!residents.length) return;
    void import('@/lib/roomAttendance').then(async api => {
      const logs = await api.fetchRoomAttendanceLogs(policy.absenceAlertNights + 1, today);
      if (!live) return;
      const done = new Set(logs.filter(l => l.attendance_date === today)
        .map(l => api.buildAttendanceRoomKey(l.ktx, l.day, l.phong_so)));
      const rooms = new Set(residents.filter(w => w.ktx && w.day && w.phongSo)
        .map(w => api.buildAttendanceRoomKey(w.ktx,w.day,w.phongSo)));
      const missing = [...rooms].filter(key => !done.has(key)).length;
      const alerts = api.computeThreeNightAbsenceAlerts(logs, residents, today, policy.absenceAlertNights);
      setAttendance([missing ? missing + ' phòng đang ở chưa điểm danh hôm nay' : '',
        alerts.length ? alerts.length + ' người vắng liên tiếp cần kiểm tra' : ''].filter(Boolean).join(' · '));
    }).catch(() => { if (live) setAttendance('Chưa xác minh được điểm danh phòng'); });
    return () => { live = false; };
  }, [actionInboxOpen, isTechnician, today, policy.absenceAlertNights, scopedTruth.activeWorkers, reviewVersion]);
  const urgentCount =
    urgentTickets.length +
    (isTechnician ? 0 : overdueDisciplines.length + scopedTruth.overloadedRooms.length + scopedTruth.mixedGenderRooms.length);

  const approvalCount =
    (canApproveProposals ? scopedProposals.length : 0) +
    (canApproveQr && !isTechnician ? (pendingRegCount > 0 ? 1 : 0) + (pendingCheckoutCount > 0 ? 1 : 0) : 0) +
    (canAckHandover ? pendingHandovers.length : 0);

  const reviewCount = Number(!isTechnician && !!attendance) + Number(expiring.length > 0) + Number(isAdmin && !!snapshotAlert) + Number(duplicateRooms.length > 0) + Number(invalidEntries.length > 0) +
    (isTechnician
      ? 0
      : (reviewDepartureCount > 0 ? 1 : 0) + (scopedTruth.unbeddedWorkers.length > 0 ? 1 : 0) +
        (scopedTruth.overdueTamTruWorkers.length > 0 ? 1 : 0)) +
    (normalTickets.length > 0 ? 1 : 0);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    setReviewVersion(v => v + 1);
    try {
      await Promise.all([refreshOperations(), loadProposals()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleApproveProposal = async (proposal: WorkflowProposalRecord) => {
    if (!canApproveProposals || busyId) return;
    setBusyId(proposal.id);
    try {
      const reviewerName = currentUser?.name || currentUser?.email || 'Admin';
      const res = await approveWorkflowProposal(proposal, reviewerName, workers);
      if (!res.ok) {
        toast.error(res.error || 'Không thể phê duyệt đề xuất.');
        return;
      }
      addLog(currentUser?.email || reviewerName, 'WORKFLOW_PROPOSAL_APPROVE', res.auditSummary);
      toast.success('Đã phê duyệt và thực thi đề xuất.');
      setProposals(prev => prev.filter(p => p.id !== proposal.id));
      await Promise.all([refreshWorkers(), refreshOperations()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi phê duyệt đề xuất.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectProposal = async (proposal: WorkflowProposalRecord) => {
    if (!canApproveProposals || busyId) return;
    setBusyId(proposal.id);
    try {
      const reviewerName = currentUser?.name || currentUser?.email || 'Admin';
      await rejectWorkflowProposal(proposal.id, reviewerName, 'Từ chối từ Hộp thư công việc');
      addLog(
        currentUser?.email || reviewerName,
        'WORKFLOW_PROPOSAL_REJECT',
        `Từ chối đề xuất ${proposal.proposal_type} của ${proposal.requested_by_name}`
      );
      toast.info('Đã từ chối đề xuất.');
      setProposals(prev => prev.filter(p => p.id !== proposal.id));
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi từ chối đề xuất.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAckHandover = async (handoverId: string, shiftDate: string) => {
    if (!canAckHandover || busyId) return;
    setBusyId(handoverId);
    try {
      const receiverName = currentUser?.name || currentUser?.email || 'Cán bộ trực ca';
      await acknowledgeShiftHandover(handoverId, {
        id: currentUser?.id ?? null,
        name: receiverName,
        ackNotes: 'Ký nhận nhanh từ Hộp thư công việc',
      });
      addLog(currentUser?.email || receiverName, 'SHIFT_HANDOVER_ACK', `Ký nhận ca trực ngày ${shiftDate}`);
      toast.success(`Đã ký nhận bàn giao ca ngày ${shiftDate}`);
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể ký nhận bàn giao ca.');
    } finally {
      setBusyId(null);
    }
  };

  const go = (href: string) => {
    closeActionInbox();
    router.push(href);
  };

  if (!actionInboxOpen) return null;

  const showUrgent = tab === 'all' || tab === 'urgent';
  const showApprovals = tab === 'all' || tab === 'approvals';
  const showReview = tab === 'all' || tab === 'review';

  const isEmpty =
    (tab === 'all' && urgentCount === 0 && approvalCount === 0 && reviewCount === 0) ||
    (tab === 'urgent' && urgentCount === 0) ||
    (tab === 'approvals' && approvalCount === 0) ||
    (tab === 'review' && reviewCount === 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end modal-backdrop-scrim fade-in"
      onClick={closeActionInbox}
    >
      <aside
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Hộp thư công việc thống nhất"
        className="w-full max-h-[92dvh] sm:max-h-full sm:max-w-xl sm:h-full bg-surf border-t sm:border-t-0 sm:border-l border-bdr2 rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col overflow-hidden sheet-enter-bottom"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0 bg-surf">
          <span className="w-10 h-1 rounded-full bg-bdr3" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-bdr bg-surf flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-pri/10 border border-pri2/30 text-lnk flex items-center justify-center shrink-0">
              <Inbox size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-tx truncate">
                Hộp Thư Công Việc Thống Nhất
              </h2>
              <p className="text-xs text-mu truncate">
                {selectedKtxScope === 'all' ? 'Toàn bộ KTX' : selectedKtxScope} · Xử lý &amp; phê duyệt 1 chạm
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={refreshing}
              title="Làm mới đầu việc"
              className="p-2 rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={closeActionInbox}
              aria-label="Đóng hộp thư công việc"
              className="p-2 rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="px-4 sm:px-5 py-2 border-b border-bdr bg-act/30 flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0">
          {[
            { id: 'all' as const, label: 'Tất cả', count: urgentCount + approvalCount + reviewCount },
            { id: 'urgent' as const, label: 'Khẩn cấp', count: urgentCount },
            { id: 'approvals' as const, label: 'Chờ duyệt', count: approvalCount },
            { id: 'review' as const, label: 'Cần rà soát', count: reviewCount },
          ].map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'bg-pri text-white'
                  : 'bg-surf border border-bdr text-mu hover:text-tx hover:bg-act'
              }`}
            >
              <span>{item.label}</span>
              <span className="font-mono tabular-nums text-[11px] opacity-85">{item.count}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto scrollbar-thin p-4 sm:p-5 space-y-4 bg-bg/40">
          {(slaSummary.overdueTicketCount > 0 || slaSummary.overdueProposalCount > 0) && (
            <div className="rounded-xl border border-wn/45 tint-wn p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-wn inline-flex items-center gap-1.5">
                  <Clock size={13} />
                  Tồn đọng quá hạn xử lý
                </span>
                <span className="font-mono tabular-nums text-[11px] font-semibold text-tx">
                  {[
                    slaSummary.overdueTicketCount > 0 ? `${slaSummary.overdueTicketCount} phiếu >24h` : '',
                    slaSummary.overdueProposalCount > 0 ? `${slaSummary.overdueProposalCount} đề xuất >12h` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              {slaSummary.topOwners.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {slaSummary.topOwners.map(o => (
                    <span
                      key={o.name}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-surf border border-bdr text-[11px] font-medium text-tx"
                    >
                      <span className="truncate max-w-[140px]">{o.name}</span>
                      <span className="font-mono font-bold text-wn tabular-nums">{o.count}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {isEmpty ? (
            <div className="rounded-xl border border-bdr bg-surf p-10 text-center space-y-2">
              <CheckCircle2 size={28} className="text-ok mx-auto" />
              <p className="text-sm font-bold text-tx">Mọi đầu việc đều đã sạch sẽ</p>
              <p className="text-xs text-mu">
                Hiện không có sự cố khẩn, hồ sơ chờ duyệt hay tồn đọng nào cần xử lý ngay trong phạm vi này.
              </p>
            </div>
          ) : (
            <>
              {/* ── TIER 1: KHẨN CẤP NGAY ── */}
              {showUrgent && urgentCount > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-dgr inline-flex items-center gap-1.5">
                      <AlertTriangle size={13} />
                      Khẩn cấp cần xử lý ngay ({urgentCount})
                    </h3>
                  </div>

                  <div className="space-y-2">
                    {urgentTickets.map(t => (
                      <div
                        key={`urg-t-${t.id}`}
                        className="rounded-xl border border-dgr/35 bg-surf p-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-tx">
                            <Wrench size={13} className="text-dgr shrink-0" />
                            <span className="font-mono text-dgr">{t.ticket_code}</span>
                            <span className="truncate">
                              {t.day} · {formatRoomDisplay(t.phong_so)}
                            </span>
                          </div>
                          <p className="text-xs text-mu mt-1 line-clamp-2">
                            {getTicketCategoryShortLabel(t.category)} — {t.description}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            closeActionInbox();
                            openRoom360(t.ktx, t.day, t.phong_so);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-dgr text-white text-xs font-bold hover:opacity-95 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          Mở Phòng 360°
                        </button>
                      </div>
                    ))}

                    {!isTechnician &&
                      overdueDisciplines.map(d => (
                        <div
                          key={`urg-d-${d.id}`}
                          className="rounded-xl border border-wn/45 bg-surf p-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-tx">
                              <FileWarning size={13} className="text-wn shrink-0" />
                              <span className="truncate">Quá hạn bào chữa: {d.ho_va_ten}</span>
                            </div>
                            <p className="text-xs text-mu mt-1 line-clamp-1">
                              {d.title} · Ngày {d.incident_date}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (d.worker_id) {
                                closeActionInbox();
                                openWorker360(d.worker_id, { label: d.ho_va_ten });
                              } else {
                                go(`/shift-handover?tab=security&search=${encodeURIComponent(d.ho_va_ten)}`);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-xs font-bold text-tx cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            Xử lý →
                          </button>
                        </div>
                      ))}

                    {!isTechnician &&
                      scopedTruth.overloadedRooms.slice(0, 5).map(r => (
                        <div
                          key={`urg-ov-${r.ktx}-${r.day}-${r.room}`}
                          className="rounded-xl border border-dgr/35 bg-surf p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              Phòng quá tải: {r.day} · {formatRoomDisplay(r.room)}
                            </p>
                            <p className="text-xs text-mu font-mono tabular-nums">
                              {r.ktx} · Đang ở {r.count}/{r.capacity} chỗ
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              closeActionInbox();
                              openRoom360(r.ktx, r.day, r.room);
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-xs font-bold text-tx cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            Mở Phòng 360°
                          </button>
                        </div>
                      ))}

                    {!isTechnician &&
                      scopedTruth.mixedGenderRooms.slice(0, 5).map(r => (
                        <div
                          key={`urg-mg-${r.ktx}-${r.day}-${r.room}`}
                          className="rounded-xl border border-wn/45 bg-surf p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              Phòng ghép giới tính Nam/Nữ: {r.day} · {formatRoomDisplay(r.room)}
                            </p>
                            <p className="text-xs text-mu font-mono tabular-nums">
                              {r.ktx} · Nam {r.male} / Nữ {r.female}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              closeActionInbox();
                              openRoom360(r.ktx, r.day, r.room);
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-xs font-bold text-tx cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            Kiểm tra →
                          </button>
                        </div>
                      ))}
                  </div>
                </section>
              )}

              {/* ── TIER 2: CHỜ TÔI DUYỆT & BÀN GIAO CA ── */}
              {showApprovals && (approvalCount > 0 || loadingProposals) && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-lnk inline-flex items-center gap-1.5">
                      <ShieldAlert size={13} />
                      Chờ phê duyệt &amp; ký nhận ({approvalCount})
                    </h3>
                    {loadingProposals && <Loader2 size={13} className="animate-spin text-mu" />}
                  </div>

                  <div className="space-y-2">
                    {/* Pending Workflow Proposals with inline Approve / Reject */}
                    {canApproveProposals &&
                      scopedProposals.map(p => (
                        <div
                          key={p.id}
                          className="rounded-xl border border-bdr2 bg-surf p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-tx">
                                {p.proposal_type === 'cross_block_transfer'
                                  ? `Đề xuất chuyển liên dãy: ${p.worker_name || 'Công nhân'}`
                                  : p.proposal_type === 'room_unlock'
                                  ? `Đề xuất mở khóa phòng ${p.target_day} · P.${p.target_room}`
                                  : `Đề xuất thu hồi giường: ${p.worker_name || 'Công nhân'}`}
                              </p>
                              <p className="text-[11px] text-mu mt-0.5">
                                {p.source_day ? `${p.source_day} P.${p.source_room}` : ''}
                                {p.target_room ? ` → ${p.target_day} P.${p.target_room}${p.target_bed ? ` (G${p.target_bed})` : ''}` : ''}
                                {' · '}Bởi {p.requested_by_name}
                              </p>
                              {p.reason && (
                                <p className="text-xs text-tx/90 mt-1 bg-act/50 rounded-lg px-2.5 py-1.5">
                                  {p.reason}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => handleRejectProposal(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-mu hover:text-dgr cursor-pointer disabled:opacity-50"
                            >
                              <XCircle size={13} />
                              <span>Từ chối</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === p.id}
                              onClick={() => handleApproveProposal(p)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-pri text-white text-xs font-bold hover:opacity-95 cursor-pointer disabled:opacity-50"
                            >
                              {busyId === p.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                              <span>Duyệt &amp; thực thi</span>
                            </button>
                          </div>
                        </div>
                      ))}

                    {/* Pending Shift Handovers with inline 1-click Acknowledge */}
                    {canAckHandover &&
                      pendingHandovers.map(h => (
                        <div
                          key={h.id}
                          className="rounded-xl border border-bdr2 bg-surf p-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-tx">
                              <ClipboardCheck size={13} className="text-ok shrink-0" />
                              <span>
                                Sổ giao ca {h.shift_date} · {getShiftLabel(h.shift_type)}
                              </span>
                            </div>
                            <p className="text-[11px] text-mu mt-0.5">
                              Người giao: {h.handover_by_name} · {h.ktx_scope}
                            </p>
                            {h.pending_tasks && (
                              <p className="text-xs text-tx/90 mt-1 line-clamp-2">{h.pending_tasks}</p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={busyId === h.id}
                            onClick={() => handleAckHandover(h.id, h.shift_date)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-ok text-white text-xs font-bold hover:opacity-95 cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-50"
                          >
                            {busyId === h.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                            <span>Ký nhận ca</span>
                          </button>
                        </div>
                      ))}

                    {/* Pending QR Intake & Check-out */}
                    {canApproveQr && !isTechnician && pendingRegCount > 0 && (
                      <button
                        type="button"
                        onClick={() => go('/qr-portal')}
                        className="w-full rounded-xl border border-bdr bg-surf hover:bg-act/60 p-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <QrCode size={16} className="text-lnk shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              <span className="font-mono tabular-nums">{pendingRegCount}</span> hồ sơ tự đăng ký QR chờ duyệt
                            </p>
                            <p className="text-[11px] text-mu">Kiểm tra CCCD &amp; xếp phòng tự động</p>
                          </div>
                        </div>
                        <ArrowRight size={14} className="text-mu shrink-0" />
                      </button>
                    )}

                    {canApproveQr && !isTechnician && pendingCheckoutCount > 0 && (
                      <button
                        type="button"
                        onClick={() => go('/qr-portal')}
                        className="w-full rounded-xl border border-bdr bg-surf hover:bg-act/60 p-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <QrCode size={16} className="text-wn shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              <span className="font-mono tabular-nums">{pendingCheckoutCount}</span> yêu cầu trả phòng QR chờ xác nhận
                            </p>
                            <p className="text-[11px] text-mu">Xác nhận check-out &amp; giải phóng giường</p>
                          </div>
                        </div>
                        <ArrowRight size={14} className="text-mu shrink-0" />
                      </button>
                    )}
                  </div>
                </section>
              )}

              {showReview&&!isTechnician&&<div className="grid grid-cols-2 gap-2 text-xs">
                <button type="button" className="p-3 bg-surf border border-bdr rounded-xl text-lnk font-semibold" onClick={()=>go('/bed-management?dispatchReview=1')}>Đối soát giường và giữ chỗ</button>
                <button type="button" className="p-3 bg-surf border border-bdr rounded-xl text-lnk font-semibold" onClick={()=>go('/qr-portal?tab=bed_inspect')}>Kiểm kê bằng QR</button>
              </div>}
              {/* ── TIER 3: CẦN RÀ SOÁT ── */}
              {showReview && reviewCount > 0 && (
                <section className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Clock size={13} />
                    Cần rà soát trong ca
                  </h3>
                  <div className="space-y-2">
                    {isAdmin && snapshotAlert && <button type="button" className="block w-full rounded-xl border border-bdr p-3 text-left text-xs text-wn hover:bg-act" onClick={() => go('/user-management?tab=db-health&section=history')}>{snapshotAlert} · Xem lịch sử</button>}
                    {duplicateRooms.length > 0 && <button type="button" className="block w-full rounded-xl border border-bdr p-3 text-left text-xs text-wn hover:bg-act" onClick={() => go('/facilities?tab=zones')}>
                      Toàn hệ thống · {duplicateRooms.length} phòng có thông tin trùng · {duplicateRooms[0]}
                    </button>}
                    {attendance && !isTechnician && <button type="button" className="block w-full rounded-xl border border-bdr p-3 text-left text-xs text-wn hover:bg-act" onClick={() => go('/bed-management?tab=attendance')}>{attendance}</button>}
                    {expiring.length > 0 && <details className="rounded-xl border border-bdr p-3 text-xs">
                      <summary className="cursor-pointer text-wn">{expiring.length} hồ sơ cần kiểm tra hạn tạm trú · Trong 7 ngày, đã hết hạn hoặc thiếu hạn</summary>
                      <div className="max-h-52 overflow-y-auto">{expiring.map(w => <button key={w.id} type="button" className="block w-full py-2 text-left hover:bg-act" onClick={() => {
                        closeActionInbox(); openWorker360(w.id,{label:w.hoVaTen});
                      }}>{w.hoVaTen} · {expiryReview(w.tamTruHetHan,today)}</button>)}</div>
                    </details>}
                    {invalidEntries.length > 0 && <button type="button" className="block w-full rounded-xl border border-bdr p-3 text-left text-xs text-wn hover:bg-act" onClick={() => {
                      closeActionInbox();
                      openWorker360(invalidEntries[0].id, {label: invalidEntries[0].hoVaTen});
                    }}>{invalidEntries.length} hồ sơ cần kiểm tra ngày vào · Mở hồ sơ đầu tiên</button>}
                    {!isTechnician && scopedTruth.unbeddedWorkers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => go('/worker-management?quick=no_bed')}
                        className="w-full rounded-xl border border-bdr bg-surf hover:bg-act/60 p-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <BedDouble size={16} className="text-wn shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              <span className="font-mono tabular-nums">{scopedTruth.unbeddedWorkers.length}</span> công nhân chưa gắn giường
                            </p>
                            <p className="text-[11px] text-mu">Mở bộ lọc nhanh để bổ sung vị trí giường</p>
                          </div>
                        </div>
                        <ArrowRight size={14} className="text-mu shrink-0" />
                      </button>
                    )}

                    {!isTechnician && reviewDepartureCount > 0 && (
                      <button type="button" onClick={() => go('/departures?reason=review')}
                        className="w-full rounded-xl border border-bdr bg-surf hover:bg-act p-3 flex items-center justify-between text-left text-xs font-bold text-tx">
                        {reviewDepartureCount} hồ sơ rời KTX cần đối chiếu lý do
                        <ArrowRight size={14} />
                      </button>
                    )}
                    {!isTechnician && scopedTruth.overdueTamTruWorkers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => go('/worker-management?quick=overdue_tamtru')}
                        className="w-full rounded-xl border border-bdr bg-surf hover:bg-act/60 p-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Clock size={16} className="text-wn shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              <span className="font-mono tabular-nums">{scopedTruth.overdueTamTruWorkers.length}</span> công nhân quá hạn tạm trú (&gt;{policy.tamTruOverdueDays} ngày)
                            </p>
                            <p className="text-[11px] text-mu">Mở danh sách cần bổ sung hồ sơ tạm trú</p>
                          </div>
                        </div>
                        <ArrowRight size={14} className="text-mu shrink-0" />
                      </button>
                    )}

                    {normalTickets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => go('/facilities?tab=maintenance')}
                        className="w-full rounded-xl border border-bdr bg-surf hover:bg-act/60 p-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Wrench size={16} className="text-lnk shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-tx">
                              <span className="font-mono tabular-nums">{normalTickets.length}</span> phiếu bảo trì thông thường đang mở
                            </p>
                            <p className="text-[11px] text-mu">Chuyển đến Trung tâm Kỹ thuật &amp; Bảo trì</p>
                          </div>
                        </div>
                        <ArrowRight size={14} className="text-mu shrink-0" />
                      </button>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
