'use client';

import {useHubFilter} from '@/lib/useHubView';
import dynamic from 'next/dynamic';
import { readPages } from '@/lib/verifiedPages';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClipboardCheck,
  Sun,
  Moon,
  RefreshCw,
  Plus,
  CheckCircle2,
  Clock,
  Copy,
  Check,
  Printer,
  Trash2,
  AlertTriangle,
  Users,
  BedDouble,
  QrCode,
  Wrench,
  ShieldAlert,
  ArrowRight,
  Search,
  UserCheck,
  FileText,
  Sparkles,
  Database,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useAudit } from '@/context/AuditContext';
import { useOperations } from '@/context/OperationsContext';
import { createClient } from '@/lib/supabase/client';
import { fetchFacilitiesList, FacilityItem } from '@/lib/facilityCapacity';
import {
  fetchMaintenanceTickets,
  getTicketSlaStatus,
  MaintenanceTicket,
} from '@/lib/maintenanceTickets';
import { getTodayDateVietnam } from '@/lib/dutyRoster';
import { formatDraftAgeVN, useFormDraft } from '@/lib/useFormDraft';
import {
  ShiftHandoverLog,
  ShiftSnapshotMetrics,
  ShiftChecklistItem,
  ShiftType,
  detectCurrentShiftVN,
  getShiftLabel,
  buildDefaultHandoverChecklist,
  fetchShiftHandovers,
  fetchPendingHandovers,
  createShiftHandover,
  acknowledgeShiftHandover,
  deleteShiftHandover,
  formatShiftHandoverForZalo,
  printShiftHandoverA4,
} from '@/lib/shiftHandover';
import {
  fetchGateLogs,
  summarizeTodayGateActivity,
  GATE_LOGS_UPDATED_EVENT,
} from '@/lib/gateLogService';
import {
  loadOperationalPolicy,
  OPERATIONAL_POLICY_UPDATED_EVENT,
  type OperationalPolicy,
} from '@/lib/operationalConfig';
import { fetchProfilesCached } from '@/lib/profilesCache';
import { fetchWorkerFluctuationReport } from '@/lib/workerFluctuation';
import { isActiveResident } from '@/data/workers';
import { CraftIconBadge } from '@/components/ui/CraftIcon';

interface StaffOption {
  id: string;
  name: string;
  role: string;
}

interface PendingQrRow {
  id: string;
  ktx?: string | null;
  ghi_chu?: string | null;
}

function formatDateTimeVN(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatShortTimeVN(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function normalizeDatePrefix(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const vnMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (vnMatch) {
    return `${vnMatch[3]}-${vnMatch[2].padStart(2, '0')}-${vnMatch[1].padStart(2, '0')}`;
  }
  return trimmed.slice(0, 10);
}

export default function ShiftHandoverClient() {
  const [draftOpen,setDraftOpen]=useState(false);
  const { currentUser, isAdmin, isTechnician } = useAuth();
  const { workers } = useWorkers();
  const { addLog } = useAudit();
  const { selectedKtxScope, reviewDepartureCount } = useOperations();

  const currentShiftInfo = useMemo(() => detectCurrentShiftVN(), []);
  const todayVN = useMemo(() => getTodayDateVietnam(), []);
  const [curfewHour, setCurfewHour] = useState<number>(() => loadOperationalPolicy().curfewHour);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPolicyUpdated = (e: Event) => {
      const detail = (e as CustomEvent<OperationalPolicy>).detail;
      if (detail && typeof detail.curfewHour === 'number') {
        setCurfewHour(detail.curfewHour);
      } else {
        setCurfewHour(loadOperationalPolicy().curfewHour);
      }
    };
    window.addEventListener(OPERATIONAL_POLICY_UPDATED_EVENT, onPolicyUpdated);
    return () => window.removeEventListener(OPERATIONAL_POLICY_UPDATED_EVENT, onPolicyUpdated);
  }, []);

  // Data state
  const [logs, setLogs] = useState<ShiftHandoverLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [queueStale, setQueueStale] = useState(false);
  const [isTableMissing, setIsTableMissing] = useState(false);

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [activeTickets, setActiveTickets] = useState<MaintenanceTicket[]>([]);
  const [pendingQrRows, setPendingQrRows] = useState<PendingQrRow[]>([]);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [todayFluctuation, setTodayFluctuation] = useState<{ entered: number; left: number } | null>(null);
  const [gateSummary, setGateSummary] = useState<{
    todayCurfewCount: number;
    activeVisitorsCount: number;
    todayVisitorsTotal: number;
  }>({ todayCurfewCount: 0, activeVisitorsCount: 0, todayVisitorsTotal: 0 });
  const [loadingSnapshot, setLoadingSnapshot] = useState(true);
  const [snapshotIssue, setSnapshotIssue] = useState('');
  const snapshotVersion = React.useRef(0);

  // View state
  const [panelMode, setPanelMode] = useState<'compose' | 'detail'>('compose');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterShift, setFilterShift] = useState<'all' | ShiftType>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending_ack' | 'acknowledged'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Composer form state
  const [shiftDate, setShiftDate] = useState(currentShiftInfo.date);
  const [shiftType, setShiftType] = useState<ShiftType>(currentShiftInfo.shiftType);
  const [ktxScope, setKtxScope] = useState<string>(() =>
    selectedKtxScope === 'all' ? 'Tất cả KTX' : selectedKtxScope
  );

  useEffect(() => {
    setKtxScope(selectedKtxScope === 'all' ? 'Tất cả KTX' : selectedKtxScope);
  }, [selectedKtxScope]);
  const [checklist, setChecklist] = useState<ShiftChecklistItem[]>(() =>
    buildDefaultHandoverChecklist()
  );
  const [handoverNotes, setHandoverNotes] = useState('');
  const [taskText,setTaskText]=useState('');
  const [taskOwner,setTaskOwner]=useState('');
  const [taskDue,setTaskDue]=useState('');
  const [pendingTasks, setPendingTasks] = useState('');
  const [incidentsSummary, setIncidentsSummary] = useState('');
  const [receiverId, setReceiverId] = useState<string>('');
  const [receiverCustomName, setReceiverCustomName] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const {
    hasDraft: hasHandoverDraft,
    draftSavedAt: handoverDraftSavedAt,
    saveDraft: saveHandoverDraft,
    consumeDraft: consumeHandoverDraft,
    clearDraft: clearHandoverDraft,
  } = useFormDraft<{
    handoverNotes: string;
    pendingTasks: string;
    incidentsSummary: string;
  }>('shift_handover_create');

  useEffect(() => {
    if (!handoverNotes.trim() && !pendingTasks.trim() && !incidentsSummary.trim()) return;
    saveHandoverDraft({
      handoverNotes,
      pendingTasks,
      incidentsSummary,
    });
  }, [handoverNotes, pendingTasks, incidentsSummary, saveHandoverDraft]);

  // Acknowledgement & feedback state
  const [ackName, setAckName] = useState('');
  const [ackNotes, setAckNotes] = useState('');
  const [acknowledging, setAcknowledging] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'ok' | 'wn' | 'dgr'; text: string } | null>(null);

  const showToast = useCallback((tone: 'ok' | 'wn' | 'dgr', text: string) => {
    setToast({ tone, text });
    setTimeout(() => {
      setToast(prev => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  useEffect(() => {
    if (currentUser?.name && !ackName) {
      setAckName(currentUser.name);
    }
  }, [currentUser?.name, ackName]);

  const loadHandoverLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const [res, pending] = await Promise.all([
        fetchShiftHandovers(80, true),
        fetchPendingHandovers().catch(() => null),
      ]);
      setQueueStale(pending === null);
      const history = res.data.filter(row => row.status !== 'pending_ack');
      const rows = pending ? [...pending, ...history] : res.data;
      setLogs(rows);
      setIsTableMissing(res.isTableMissing);
      setSelectedId(prev => {
        if (prev && rows.some(x => x.id === prev)) return prev;
        return rows[0]?.id ?? null;
      });
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  const loadLiveSources = useCallback(async () => {
    const version = ++snapshotVersion.current;
    setLoadingSnapshot(true);
    setTodayFluctuation(null);
    const supabase = createClient();
    const scopeKtx = ktxScope === 'Tất cả KTX' ? '' : ktxScope;
    try {
      const [facList, maintRes, qrRes, profilesList, fluctRes] = await Promise.allSettled([
        fetchFacilitiesList(false, true),
        fetchMaintenanceTickets({ activeOnly: true }),
        readPages<PendingQrRow>((from, to) => supabase.from('worker_registrations')
          .select('id, ktx, ghi_chu', {count:'exact'}).eq('status', 'pending')
          .order('id').range(from, to), 100000, row => row.id),
        fetchProfilesCached(false),
        fetchWorkerFluctuationReport({
          dateFrom: todayVN,
          dateTo: todayVN,
          ktx: scopeKtx,
          day: '',
          cutoffMode: 'realtime',
        }),
      ]);

      if (version !== snapshotVersion.current) return;
      const failed = [
        facList.status === 'rejected' && 'phòng',
        (maintRes.status === 'rejected' || maintRes.value.tableMissing) && 'bảo trì',
        qrRes.status === 'rejected' && 'phiếu QR',
        (fluctRes.status === 'rejected' || !fluctRes.value?.today) && 'biến động',
      ].filter(Boolean);
      setSnapshotIssue(failed.join(', '));
      if (facList.status === 'fulfilled' && Array.isArray(facList.value)) {
        setFacilities(facList.value);
      }
      if (maintRes.status === 'fulfilled' && !maintRes.value.tableMissing) {
        setActiveTickets(maintRes.value.tickets);
      }
      if (qrRes.status === 'fulfilled') {
        setPendingQrRows(qrRes.value);
      }
      if (profilesList.status === 'fulfilled' && Array.isArray(profilesList.value)) {
        setStaffOptions(
          profilesList.value
            .map(p => ({
              id: p.id,
              name: String(p.full_name || p.email?.split('@')[0] || '').trim(),
              role: String(p.role || 'staff'),
            }))
            .filter(p => Boolean(p.name))
        );
      }
      if (fluctRes.status === 'fulfilled' && fluctRes.value?.today) {
        setTodayFluctuation({
          entered: Number(fluctRes.value.today.so_tang || 0),
          left: Number(fluctRes.value.today.so_giam || 0),
        });
      }
    } finally {
      if (version === snapshotVersion.current) setLoadingSnapshot(false);
    }
  }, [ktxScope, todayVN]);

  const loadGateSummary = useCallback(async () => {
    if (isTechnician) return;
    try {
      const gateRows = await fetchGateLogs(1);
      setGateSummary(summarizeTodayGateActivity(gateRows));
    } catch {
      // non-blocking
    }
  }, [isTechnician]);

  useEffect(() => {
    void loadHandoverLogs();
    void loadLiveSources();
    void loadGateSummary();
  }, [loadHandoverLogs, loadLiveSources, loadGateSummary]);

  useEffect(() => {
    if (typeof window === 'undefined' || isTechnician) return;
    const onGateUpdated = () => void loadGateSummary();
    window.addEventListener(GATE_LOGS_UPDATED_EVENT, onGateUpdated);
    return () => window.removeEventListener(GATE_LOGS_UPDATED_EVENT, onGateUpdated);
  }, [loadGateSummary, isTechnician]);

  // Distinct KTX scope choices
  const {visible:hubVisible}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  const ktxOptions = useMemo(() => {
    const set = new Set<string>();
    for (const f of facilities) {
      if (f.ktx?.trim()) set.add(f.ktx.trim());
    }
    for (const w of workers) {
      if (w.ktx?.trim()) set.add(w.ktx.trim());
    }
    return ['Tất cả KTX', ...Array.from(set).filter(hubVisible).sort((a, b) => a.localeCompare(b, 'vi'))];
  }, [facilities, workers,hubVisible]);

  // Live operational metrics filtered by selected KTX scope
  const liveSnapshot: ShiftSnapshotMetrics = useMemo(() => {
    const scopeAll = ktxScope === 'Tất cả KTX';
    const matchKtx = (val?: string | null) =>
      hubVisible(val) && (scopeAll || (val || '').trim().toLowerCase() === ktxScope.trim().toLowerCase());

    const activeWorkers = workers.filter(w => isActiveResident(w) && matchKtx(w.ktx));
    const totalWorkers = activeWorkers.length;

    const totalCapacity = facilities.reduce((acc, f) => {
      if (f.is_visible === false || f.room_type === 'functional') return acc;
      if (!matchKtx(f.ktx)) return acc;
      return acc + Math.max(0, Number(f.giuong || 0));
    }, 0);

    const vacantBeds = Math.max(0, totalCapacity - totalWorkers);

    const fallbackCheckIns = activeWorkers.filter(
      w => normalizeDatePrefix(w.ngayVaoKTX) === todayVN
    ).length;

    const todayCheckIns = todayFluctuation ? todayFluctuation.entered : fallbackCheckIns;
    const todayCheckOuts = todayFluctuation ? todayFluctuation.left : 0;

    const scopedQr = pendingQrRows.filter(r => matchKtx(r.ktx));
    const pendingQrCheckouts = scopedQr.filter(r =>
      String(r.ghi_chu || '').trim().startsWith('[CHECKOUT]')
    ).length;
    const pendingQrRegistrations = scopedQr.length - pendingQrCheckouts;

    const nowMs = Date.now();
    const scopedTickets = activeTickets.filter(t => matchKtx(t.ktx));
    const openMaintenanceTickets = scopedTickets.length;
    const overdueSlaTickets = scopedTickets.filter(
      t => getTicketSlaStatus(t, nowMs).state === 'overdue'
    ).length;

    const missingTamTruCount = activeWorkers.filter(
      w => w.tamTruStatus !== 'registered'
    ).length;

    const unassignedBedCount = activeWorkers.filter(w => !w.giuong?.trim()).length;

    return {
      totalWorkers,
      totalCapacity,
      vacantBeds,
      todayCheckIns,
      todayCheckOuts,
      pendingQrRegistrations,
      pendingQrCheckouts,
      openMaintenanceTickets,
      overdueSlaTickets,
      missingTamTruCount,
      unassignedBedCount,
      capturedAt: new Date().toISOString(),
    };
  }, [hubVisible, ktxScope, workers, facilities, pendingQrRows, activeTickets, todayVN, todayFluctuation]);

  const pendingAckLogs = useMemo(
    () => logs.filter(l => l.status === 'pending_ack')
      .sort((a, b) => a.shift_date.localeCompare(b.shift_date) || a.created_at.localeCompare(b.created_at)),
    [logs]
  );

  const selectedLog = useMemo(
    () => logs.find(l => l.id === selectedId) ?? null,
    [logs, selectedId]
  );

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs.filter(l => {
      if (filterShift !== 'all' && l.shift_type !== filterShift) return false;
      if (filterStatus !== 'all' && l.status !== filterStatus) return false;
      if (!q) return true;
      const hay = [
        l.shift_date,
        l.ktx_scope,
        l.handover_by_name,
        l.handover_to_name || '',
        l.handover_notes,
        l.pending_tasks,
        l.incidents_summary,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [logs, filterShift, filterStatus, searchTerm]);

  const checkedCount = useMemo(
    () => checklist.filter(c => c.checked).length,
    [checklist]
  );

  const handleToggleChecklist = (id: string) => {
    setChecklist(prev =>
      prev.map(item => (item.id === id ? { ...item, checked: !item.checked } : item))
    );
  };

  const handleCheckAll = () => {
    const allChecked = checkedCount === checklist.length;
    setChecklist(prev => prev.map(item => ({ ...item, checked: !allChecked })));
  };

  const appendPendingTaskSnippet = (line: string) => {
    setPendingTasks(prev => {
      const trimmed = prev.trim();
      if (trimmed.includes(line)) return prev;
      return trimmed ? `${trimmed}\n- ${line}` : `- ${line}`;
    });
  };

  const appendGateSummaryToHandoverNotes = () => {
    const summaryLine = `Sổ cổng hôm nay: ${gateSummary.todayCurfewCount} trường hợp về muộn sau ${curfewHour}h, ${gateSummary.activeVisitorsCount} khách đang trong KTX (tổng ${gateSummary.todayVisitorsTotal} lượt khách trong ngày).`;
    setHandoverNotes(prev => {
      const trimmed = prev.trim();
      if (trimmed.includes(summaryLine)) return prev;
      return trimmed ? `${trimmed}\n${summaryLine}` : summaryLine;
    });
  };

  const handleStartNewCompose = () => {
    const freshShift = detectCurrentShiftVN();
    setShiftDate(freshShift.date);
    setShiftType(freshShift.shiftType);
    setChecklist(buildDefaultHandoverChecklist());
    setHandoverNotes('');
    setPendingTasks('');
    setIncidentsSummary('');
    setReceiverId('');
    setReceiverCustomName('');
    setPanelMode('compose');
  };

  const handleCreateHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loadingSnapshot || snapshotIssue) return;
    if(taskText.trim()||taskOwner.trim()||taskDue){
      showToast('wn','Hãy thêm đầu việc vào bàn giao hoặc xóa phần đang nhập trước khi gửi.');
      return;
    }
    setSubmitting(true);
    try {
      const selectedStaff = staffOptions.find(s => s.id === receiverId);
      const finalReceiverName =
        selectedStaff?.name || receiverCustomName.trim() || null;

      const { record, savedRemote, isTableMissing: missing } = await createShiftHandover({
        shift_date: shiftDate,
        shift_type: shiftType,
        ktx_scope: ktxScope,
        handover_by_id: currentUser?.id ?? null,
        handover_by_name: currentUser?.name || currentUser?.email || 'Cán bộ trực ban',
        handover_to_id: selectedStaff?.id ?? null,
        handover_to_name: finalReceiverName,
        status: 'pending_ack',
        snapshot_metrics: { ...liveSnapshot, capturedAt: new Date().toISOString() },
        checklist,
        handover_notes: handoverNotes.trim(),
        pending_tasks: pendingTasks.trim(),
        incidents_summary: incidentsSummary.trim(),
      });

      if (missing) setIsTableMissing(true);
      if (!savedRemote) {
        showToast('wn','Chỉ lưu trên thiết bị. Đã giữ bản nháp, hãy kiểm tra lịch sử máy chủ trước khi gửi lại.');
        return;
      }
      clearHandoverDraft();
      setHandoverNotes('');
      setPendingTasks('');
      setIncidentsSummary('');
      setLogs(prev => [record, ...prev.filter(x => x.id !== record.id)]);
      setSelectedId(record.id);
      setPanelMode('detail');

      addLog(
        currentUser?.name || currentUser?.email || 'Cán bộ trực ban',
        'SHIFT_HANDOVER_CREATE',
        `Bàn giao ca ${record.shift_date} · ${getShiftLabel(record.shift_type)} (${record.ktx_scope}): ${record.snapshot_metrics.totalWorkers}/${record.snapshot_metrics.totalCapacity} chỗ, ${record.snapshot_metrics.openMaintenanceTickets} sự cố mở${finalReceiverName ? `, gửi ${finalReceiverName}` : ''}`
      );

      showToast('ok','Đã lưu biên bản giao ca lên hệ thống và chuyển chờ ca sau ký nhận.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcknowledge = async (log: ShiftHandoverLog) => {
    if (acknowledging) return;
    const signer = ackName.trim() || currentUser?.name || currentUser?.email || 'Cán bộ nhận ca';
    setAcknowledging(true);
    try {
      const { record, savedRemote } = await acknowledgeShiftHandover(log.id, {
        id: currentUser?.id ?? null,
        name: signer,
        ackNotes: ackNotes.trim(),
      });
      if (!savedRemote || !record) {
        showToast('wn', 'Máy chủ chưa xác nhận nhận ca. Giữ nguyên biên bản, kiểm tra mạng và thử lại.');
        return;
      }
      if (record) {
        setLogs(prev => prev.map(x => (x.id === log.id ? record : x)));
        setAckNotes('');
        addLog(
          signer,
          'SHIFT_HANDOVER_ACK',
          `${signer} đã ký xác nhận nhận ca ${record.shift_date} · ${getShiftLabel(record.shift_type)} (${record.ktx_scope})`
        );
        showToast('ok', `Đã ký xác nhận nhận ca thành công (${signer}).`);
      }
    } finally {
      setAcknowledging(false);
    }
  };

  const handleDeleteLog = async (log: ShiftHandoverLog) => {
    const {deletedRemote} = await deleteShiftHandover(log.id);
    if (!deletedRemote) {
      showToast('wn','Chưa xác nhận được việc xóa. Biên bản vẫn được giữ trên máy.');
      return;
    }
    setLogs(prev => {
      const remaining = prev.filter(x => x.id !== log.id);
      setSelectedId(remaining[0]?.id ?? null);
      if (remaining.length === 0) setPanelMode('compose');
      return remaining;
    });
    setConfirmDeleteId(null);
    showToast('ok', 'Đã xóa biên bản giao ca.');
  };

  const handleCopyZalo = async (log: ShiftHandoverLog) => {
    const text = formatShiftHandoverForZalo(log);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(log.id);
      showToast('ok', 'Đã sao chép báo cáo giao ca chuẩn Zalo.');
      setTimeout(() => setCopiedId(prev => (prev === log.id ? null : prev)), 2200);
    } catch {
      showToast('dgr', 'Trình duyệt chặn copy tự động, vui lòng thử lại.');
    }
  };

  const renderMetricsGrid = (m: ShiftSnapshotMetrics) => {
    const occPct =
      m.totalCapacity > 0 ? Math.min(100, Math.round((m.totalWorkers / m.totalCapacity) * 100)) : 0;

    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div className="rounded-xl bg-page/70 border border-bdr px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-mu">
            <span>Quân số hiện diện</span>
            <Users size={13} className="text-lnk" />
          </div>
          <p className="mt-1 text-base font-bold text-tx font-tabular">
            {m.totalWorkers.toLocaleString('vi-VN')}
            <span className="text-xs font-medium text-mu"> / {m.totalCapacity}</span>
          </p>
          <p className="text-[11px] text-mu font-tabular">Lấp đầy {occPct}%</p>
        </div>

        <div className="rounded-xl bg-page/70 border border-bdr px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-mu">
            <span>Công suất còn dư</span>
            <BedDouble size={13} className="text-ok" />
          </div>
          <p className="mt-1 text-base font-bold text-ok font-tabular">
            {m.vacantBeds.toLocaleString('vi-VN')}
          </p>
          <p className="text-[11px] text-mu">Chưa trừ chỗ khóa, giữ và chờ bàn giao</p>
        </div>

        <div className="rounded-xl bg-page/70 border border-bdr px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-mu">
            <span>Biến động trong ngày</span>
            <ArrowRight size={13} className="text-lnk" />
          </div>
          <p className="mt-1 text-base font-bold text-tx font-tabular">
            <span className="text-ok">+{m.todayCheckIns}</span>
            <span className="mx-1.5 text-bdr2">/</span>
            <span className="text-wn">-{m.todayCheckOuts}</span>
          </p>
          <p className="text-[11px] text-mu">Vào mới / Check-out</p>
        </div>

        <div className="rounded-xl bg-page/70 border border-bdr px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-mu">
            <span>Hồ sơ QR chờ duyệt</span>
            <QrCode size={13} className={m.pendingQrRegistrations + m.pendingQrCheckouts > 0 ? 'text-wn' : 'text-mu'} />
          </div>
          <p
            className={`mt-1 text-base font-bold font-tabular ${
              m.pendingQrRegistrations + m.pendingQrCheckouts > 0 ? 'text-wn' : 'text-tx'
            }`}
          >
            {m.pendingQrRegistrations + m.pendingQrCheckouts}
          </p>
          <p className="text-[11px] text-mu font-tabular">
            {m.pendingQrRegistrations} ĐK · {m.pendingQrCheckouts} Check-out
          </p>
        </div>

        <div className="rounded-xl bg-page/70 border border-bdr px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-mu">
            <span>Bảo trì đang mở</span>
            <Wrench size={13} className={m.overdueSlaTickets > 0 ? 'text-dgr' : m.openMaintenanceTickets > 0 ? 'text-wn' : 'text-mu'} />
          </div>
          <p
            className={`mt-1 text-base font-bold font-tabular ${
              m.overdueSlaTickets > 0
                ? 'text-dgr'
                : m.openMaintenanceTickets > 0
                  ? 'text-wn'
                  : 'text-tx'
            }`}
          >
            {m.openMaintenanceTickets}
            {m.overdueSlaTickets > 0 && (
              <span className="ml-1.5 text-[11px] font-semibold text-dgr">
                ({m.overdueSlaTickets} quá SLA)
              </span>
            )}
          </p>
          <p className="text-[11px] text-mu">Phiếu kỹ thuật mở</p>
        </div>

        <div className="rounded-xl bg-page/70 border border-bdr px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-mu">
            <span>Tạm trú &amp; Xếp giường</span>
            <ShieldAlert size={13} className={m.missingTamTruCount + m.unassignedBedCount > 0 ? 'text-wn' : 'text-ok'} />
          </div>
          <p className="mt-1 text-base font-bold text-tx font-tabular">
            {m.missingTamTruCount}
            <span className="mx-1 text-xs font-normal text-mu">TT ·</span>
            {m.unassignedBedCount}
            <span className="ml-1 text-xs font-normal text-mu">chưa giường</span>
          </p>
          <p className="text-[11px] text-mu">Hồ sơ cần bổ sung</p>
        </div>
      </div>
    );
  };

  return (
    <div className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-5">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-bdr">
        <div className="flex items-start gap-3">
          <CraftIconBadge
            icon={ClipboardCheck}
            tone="blue"
            size="lg"
            interactive={false}
          />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-extrabold text-tx tracking-tight">
                Sổ Giao Ca &amp; Trực Ban 24/7
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-surf border border-bdr2 text-tx">
                {currentShiftInfo.shiftType === 'day' ? (
                  <Sun size={13} className="text-wn" />
                ) : (
                  <Moon size={13} className="text-lnk" />
                )}
                <span>{currentShiftInfo.label}</span>
              </span>
            </div>
            <p className="text-xs sm:text-sm text-mu mt-0.5">
              Chốt số liệu vận hành theo ca, bàn giao tồn đọng &amp; ký xác nhận giữa các kíp trực KTX.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadLiveSources();
              void loadHandoverLogs();
            }}
            disabled={loadingSnapshot || loadingLogs}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              className={loadingSnapshot || loadingLogs ? 'animate-spin text-lnk' : 'text-mu'}
            />
            <span>Làm mới số liệu</span>
          </button>

          <button
            type="button"
            onClick={handleStartNewCompose}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
          >
            <Plus size={15} />
            <span>Lập phiếu giao ca</span>
          </button>
        </div>
      </div>

      <button className="text-sm text-pri font-bold py-2" aria-expanded={draftOpen} onClick={()=>setDraftOpen(v=>!v)}>{draftOpen?'Đóng':'Mở'} sổ nháp giao ca · Tài sản</button>
      {draftOpen&&<ShiftPlan/>}
      {toast && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-semibold ${
            toast.tone === 'ok'
              ? 'tint-ok text-ok border-ok/30'
              : toast.tone === 'wn'
                ? 'tint-wn text-wn border-wn/30'
                : 'tint-dgr text-dgr border-dgr/30'
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Pending Ack Banner */}
      {pendingAckLogs.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl tint-wn border border-wn/35">
          <div className="flex items-start sm:items-center gap-2.5">
            <Clock size={17} className="text-wn shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-xs sm:text-sm text-tx">
              <span className="font-bold text-wn">
                Có {pendingAckLogs.length} biên bản giao ca đang chờ ca sau ký nhận
              </span>
              <span className="text-mu ml-1.5">
                (Chờ lâu nhất: {pendingAckLogs[0].shift_date} ·{' '}
                {pendingAckLogs[0].shift_type === 'day' ? 'Ca ngày' : 'Ca đêm'} — người giao{' '}
                {pendingAckLogs[0].handover_by_name})
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedId(pendingAckLogs[0].id);
              setPanelMode('detail');
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-wn/40 text-xs font-bold text-tx transition-colors cursor-pointer shrink-0"
          >
            <UserCheck size={14} className="text-wn" />
            <span>Mở &amp; Ký nhận ngay</span>
          </button>
        </div>
      )}

      {/* Optional Supabase Migration Hint */}
      {snapshotIssue && <p role="alert" className="rounded-xl border border-amber-500 p-3 text-sm">
        Chưa thể chốt biên bản. Cần xác minh lại số liệu {snapshotIssue}.
        <button className="ml-2 underline" disabled={loadingSnapshot} onClick={loadLiveSources}>Tải lại</button>
      </p>}
      {queueStale && <p role="alert" className="rounded-xl border border-amber-500 p-3 text-sm">
        Chưa xác minh được danh sách chờ ký. Sổ đang hiển thị có thể thiếu biên bản.
        <button className="ml-2 underline" onClick={loadHandoverLogs}>Thử lại</button>
      </p>}
      {isTableMissing && (
        <div className="flex items-start gap-2.5 px-4 py-2.5 rounded-xl bg-surf border border-bdr2 text-xs text-mu">
          <Database size={15} className="text-lnk shrink-0 mt-0.5" />
          <p>
            Đang lưu sổ giao ca cục bộ trên trình duyệt này. Để đồng bộ sổ giao ca 24/7 giữa các máy
            và điện thoại trực ban, Quản trị viên chạy file migration{' '}
            <code className="px-1.5 py-0.5 rounded bg-act text-tx font-mono text-[11px]">
              supabase/migrations/20261204100000_shift_handover_logs.sql
            </code>{' '}
            trong Supabase SQL Editor.
          </p>
        </div>
      )}

      {/* Main Two-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: Composer OR Detail */}
        <div className="xl:col-span-7 space-y-4">
          {panelMode === 'compose' ? (
            <form
              onSubmit={handleCreateHandover}
              className="rounded-2xl bg-surf border border-bdr p-4 sm:p-5 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-bdr">
                <div>
                  <h2 className="text-base font-bold text-tx">Lập biên bản giao ca mới</h2>
                  <p className="text-xs text-mu mt-0.5">
                    Hệ thống tự chốt số liệu vận hành thực tế tại thời điểm bàn giao.
                  </p>
                </div>
                {logs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(selectedId || logs[0].id);
                      setPanelMode('detail');
                    }}
                    className="text-xs font-semibold text-lnk hover:underline cursor-pointer"
                  >
                    Xem biên bản gần nhất →
                  </button>
                )}
              </div>

              {/* Shift Metadata Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-mu mb-1.5">
                    Ngày trực ban
                  </label>
                  <input
                    type="date"
                    value={shiftDate}
                    onChange={e => setShiftDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-mu mb-1.5">
                    Kíp trực
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-page border border-bdr2">
                    <button
                      type="button"
                      onClick={() => setShiftType('day')}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        shiftType === 'day'
                          ? 'bg-surf text-tx border border-bdr2 shadow-xs'
                          : 'text-mu hover:text-tx'
                      }`}
                    >
                      <Sun size={13} className="text-wn" />
                      <span>Ca ngày</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShiftType('night')}
                      className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        shiftType === 'night'
                          ? 'bg-surf text-tx border border-bdr2 shadow-xs'
                          : 'text-mu hover:text-tx'
                      }`}
                    >
                      <Moon size={13} className="text-lnk" />
                      <span>Ca đêm</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-mu mb-1.5">
                    Phạm vi bàn giao
                  </label>
                  <select
                    value={ktxScope}
                    onChange={e => setKtxScope(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                  >
                    {ktxOptions.map(opt => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Live Snapshot KPI Grid */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-tx">
                    Số liệu chốt ca tự động ({ktxScope})
                  </p>
                  <span className="text-[11px] text-mu font-tabular">
                    {loadingSnapshot
                      ? 'Đang lấy số liệu...'
                      : `Cập nhật lúc ${formatShortTimeVN(liveSnapshot.capturedAt)}`}
                  </span>
                </div>
                {renderMetricsGrid(liveSnapshot)}
              </div>

              {/* Operational Checklist */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-bold text-tx">Checklist kiểm tra bàn giao ca</p>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold font-tabular ${
                        checkedCount === checklist.length
                          ? 'tint-ok text-ok'
                          : 'bg-act text-mu border border-bdr'
                      }`}
                    >
                      {checkedCount}/{checklist.length} đạt
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCheckAll}
                    className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                  >
                    {checkedCount === checklist.length ? 'Bỏ chọn tất cả' : 'Đánh dấu tất cả đạt'}
                  </button>
                </div>

                <div className="space-y-1.5">
                  {checklist.map(item => (
                    <label
                      key={item.id}
                      className={`flex items-start gap-2.5 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                        item.checked
                          ? 'bg-act/60 border-ok/35 text-tx'
                          : 'bg-page/50 border-bdr text-mu hover:text-tx hover:border-bdr2'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={() => handleToggleChecklist(item.id)}
                        className="mt-0.5 accent-emerald-600 rounded cursor-pointer"
                      />
                      <span className={item.checked ? 'font-medium text-tx' : ''}>
                        {item.label}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Structured Notes */}
              <div className="space-y-3.5">
                {hasHandoverDraft && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-wn/35 bg-wn/10 px-3 py-2 text-xs">
                    <span className="text-tx">
                      Phát hiện bản nháp bàn giao chưa gửi ({formatDraftAgeVN(handoverDraftSavedAt)}).
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const draft = consumeHandoverDraft();
                          if (draft) {
                            setHandoverNotes(draft.handoverNotes || '');
                            setPendingTasks(draft.pendingTasks || '');
                            setIncidentsSummary(draft.incidentsSummary || '');
                            showToast('ok', 'Đã khôi phục bản nháp bàn giao ca.');
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-surf border border-bdr2 font-semibold text-tx hover:bg-act cursor-pointer"
                      >
                        Khôi phục
                      </button>
                      <button
                        type="button"
                        onClick={() => clearHandoverDraft()}
                        className="px-2 py-1 rounded-lg text-mu hover:text-dgr hover:bg-surf cursor-pointer"
                      >
                        Bỏ qua
                      </button>
                    </div>
                  </div>
                )}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-bold text-tx">
                      1. Diễn biến chính trong ca trực
                    </label>
                    {!isTechnician &&
                      (gateSummary.todayCurfewCount > 0 ||
                        gateSummary.activeVisitorsCount > 0 ||
                        gateSummary.todayVisitorsTotal > 0) && (
                        <button
                          type="button"
                          onClick={appendGateSummaryToHandoverNotes}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act hover:bg-surf border border-bdr2 text-[11px] font-medium text-tx cursor-pointer"
                          title={`Chèn nhanh số liệu Sổ cổng hôm nay (${gateSummary.todayCurfewCount} về muộn sau ${curfewHour}h · ${gateSummary.activeVisitorsCount} khách đang trong KTX)`}
                        >
                          <Sparkles size={11} className="text-wn" />
                          <span>
                            + Chèn Sổ cổng ({gateSummary.todayCurfewCount} muộn · {gateSummary.activeVisitorsCount} khách)
                          </span>
                        </button>
                      )}
                  </div>
                  <textarea
                    rows={3}
                    value={handoverNotes}
                    onChange={e => setHandoverNotes(e.target.value)}
                    placeholder="Ví dụ: Đón mới 12 công nhân tổ Cơ khí vào Dãy 2, bàn giao đủ chìa khóa & kiểm tra chiếu sáng hành lang..."
                    className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-xs text-tx placeholder:text-mu/70 focus:outline-none focus:border-pri2 resize-y"
                  />
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="text-xs font-bold text-tx">
                      2. Tồn đọng bàn giao ca sau theo dõi tiếp
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {liveSnapshot.pendingQrRegistrations + liveSnapshot.pendingQrCheckouts > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            appendPendingTaskSnippet(
                              `Duyệt ${liveSnapshot.pendingQrRegistrations} hồ sơ QR đăng ký và ${liveSnapshot.pendingQrCheckouts} yêu cầu check-out đang chờ.`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act hover:bg-surf border border-bdr2 text-[11px] font-medium text-tx cursor-pointer"
                        >
                          <Sparkles size={11} className="text-wn" />
                          <span>+ Chèn QR chờ</span>
                        </button>
                      )}
                      {liveSnapshot.openMaintenanceTickets > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            appendPendingTaskSnippet(
                              `Theo dõi ${liveSnapshot.openMaintenanceTickets} phiếu bảo trì đang mở${liveSnapshot.overdueSlaTickets > 0 ? ` (${liveSnapshot.overdueSlaTickets} phiếu quá hạn SLA)` : ''}.`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act hover:bg-surf border border-bdr2 text-[11px] font-medium text-tx cursor-pointer"
                        >
                          <Sparkles size={11} className="text-dgr" />
                          <span>+ Chèn bảo trì</span>
                        </button>
                      )}
                      {liveSnapshot.unassignedBedCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            appendPendingTaskSnippet(
                              `Xếp giường cho ${liveSnapshot.unassignedBedCount} công nhân hiện chưa gắn số giường.`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act hover:bg-surf border border-bdr2 text-[11px] font-medium text-tx cursor-pointer"
                        >
                          <Sparkles size={11} className="text-lnk" />
                          <span>+ Chèn chưa giường</span>
                        </button>
                      )}
                      {reviewDepartureCount > 0 && ktxScope === (selectedKtxScope === 'all' ? 'Tất cả KTX' : selectedKtxScope) && (
                        <button type="button" className="rounded-md bg-act border border-bdr2 px-2 py-1 text-xs text-tx"
                          onClick={() => appendPendingTaskSnippet('Đối chiếu lý do rời KTX cho ' + reviewDepartureCount + ' hồ sơ trong mục Điều chuyển.')}>
                          + Đối chiếu rời KTX ({reviewDepartureCount})
                        </button>
                      )}
                      {liveSnapshot.missingTamTruCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            appendPendingTaskSnippet(
                              `Bổ sung khai báo tạm trú cho ${liveSnapshot.missingTamTruCount} công nhân chưa hoàn tất.`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act hover:bg-surf border border-bdr2 text-[11px] font-medium text-tx cursor-pointer"
                        >
                          <Sparkles size={11} className="text-wn" />
                          <span>+ Chèn tạm trú</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mb-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                    <input className="rounded-lg bg-page border border-bdr p-2" aria-label="Đầu việc" placeholder="Đầu việc" maxLength={220} value={taskText} onChange={e=>setTaskText(e.target.value)}/>
                    <input className="rounded-lg bg-page border border-bdr p-2" aria-label="Người phụ trách" placeholder="Người phụ trách" maxLength={80} value={taskOwner} onChange={e=>setTaskOwner(e.target.value)}/>
                    <input className="rounded-lg bg-page border border-bdr p-2" aria-label="Hạn xử lý" type="datetime-local" value={taskDue} onChange={e=>setTaskDue(e.target.value)}/>
                    <button type="button" className="rounded-lg bg-pri p-2 text-primary-foreground disabled:opacity-50" disabled={!taskText.trim()||!taskOwner.trim()||!taskDue} onClick={()=>{
                      appendPendingTaskSnippet('[ ] '+taskText.trim()+' · '+taskOwner.trim()+' · '+taskDue.replace('T',' '));
                      setTaskText('');setTaskOwner('');setTaskDue('');
                    }}>Thêm vào bàn giao</button>
                    <button type="button" className="text-left text-pri2 font-bold" onClick={()=>{
                      const prev=logs.filter(l=>l.ktx_scope===ktxScope).sort((a,b)=>b.created_at.localeCompare(a.created_at))[0];
                      const lines=prev?.pending_tasks.split('\n').filter(line=>line.startsWith('- [ ] '))||[];
                      if(!lines.length) showToast('wn','Không có việc đánh dấu [ ] ở biên bản gần nhất cùng phạm vi.');
                      lines.forEach(line=>appendPendingTaskSnippet(line.slice(2)));
                    }}>Lấy việc [ ] từ ca trước</button>
                    <p className="text-mu">Đổi [ ] thành [x] khi đã xử lý để ngừng chuyển tiếp.</p>
                  </div>
                  <textarea
                    rows={3}
                    value={pendingTasks}
                    onChange={e => setPendingTasks(e.target.value)}
                    placeholder="Ghi rõ đầu việc ca sau cần xử lý tiếp (hoặc bấm nút chèn nhanh số liệu thực tế ở trên)..."
                    className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-xs text-tx placeholder:text-mu/70 focus:outline-none focus:border-pri2 resize-y"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-tx mb-1.5">
                    3. Sự cố an ninh, kỷ luật &amp; thiết bị phát sinh
                  </label>
                  <textarea
                    rows={2}
                    value={incidentsSummary}
                    onChange={e => setIncidentsSummary(e.target.value)}
                    placeholder="Để trống nếu an ninh & cơ sở vật chất trong ca hoàn toàn ổn định..."
                    className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-xs text-tx placeholder:text-mu/70 focus:outline-none focus:border-pri2 resize-y"
                  />
                </div>
              </div>

              {/* Handover Receiver Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-bdr">
                <div>
                  <label className="block text-[11px] font-semibold text-mu mb-1.5">
                    Cán bộ giao ca
                  </label>
                  <div className="px-3 py-2 rounded-xl bg-act/60 border border-bdr text-xs font-semibold text-tx">
                    {currentUser?.name || currentUser?.email || 'Cán bộ trực ban'}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-mu mb-1.5">
                    Người nhận ca dự kiến (không bắt buộc)
                  </label>
                  {staffOptions.length > 0 ? (
                    <select
                      value={receiverId}
                      onChange={e => setReceiverId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                    >
                      <option value="">-- Để ca sau tự ký nhận --</option>
                      {staffOptions.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.role === 'technician' ? 'Kỹ thuật' : s.role === 'staff' ? 'Chuyên viên' : 'Quản trị'})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={receiverCustomName}
                      onChange={e => setReceiverCustomName(e.target.value)}
                      placeholder="Nhập họ tên cán bộ nhận ca..."
                      className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                    />
                  )}
                </div>
              </div>

              {/* Submit Row */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={submitting || loadingSnapshot || !!snapshotIssue}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                >
                  <ClipboardCheck size={16} />
                  <span>{submitting ? 'Đang lưu biên bản...' : 'Lưu & Chuyển giao ca'}</span>
                </button>
              </div>
            </form>
          ) : selectedLog ? (
            <div className="rounded-2xl bg-surf border border-bdr p-4 sm:p-5 space-y-5">
              {/* Detail Header */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3.5 border-b border-bdr">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act border border-bdr2 text-xs font-bold text-tx">
                      {selectedLog.shift_type === 'day' ? (
                        <Sun size={13} className="text-wn" />
                      ) : (
                        <Moon size={13} className="text-lnk" />
                      )}
                      <span>{selectedLog.shift_type === 'day' ? 'Ca ngày' : 'Ca đêm'}</span>
                    </span>
                    <h2 className="text-base sm:text-lg font-extrabold text-tx font-tabular">
                      Ngày {selectedLog.shift_date}
                    </h2>
                    {selectedLog.status === 'acknowledged' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md tint-ok text-ok border border-ok/30 text-[11px] font-bold">
                        <CheckCircle2 size={12} />
                        <span>Đã ký nhận ca</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md tint-wn text-wn border border-wn/30 text-[11px] font-bold">
                        <Clock size={12} />
                        <span>Chờ ca sau ký nhận</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-mu">
                    Phạm vi: <strong className="text-tx">{selectedLog.ktx_scope}</strong> · Mã phiếu:{' '}
                    <span className="font-mono">{selectedLog.id.slice(0, 8).toUpperCase()}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyZalo(selectedLog)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-act hover:bg-page border border-bdr2 text-xs font-semibold text-tx transition-colors cursor-pointer"
                  >
                    {copiedId === selectedLog.id ? (
                      <Check size={13} className="text-ok" />
                    ) : (
                      <Copy size={13} className="text-lnk" />
                    )}
                    <span>{copiedId === selectedLog.id ? 'Đã copy Zalo' : 'Copy Zalo'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => printShiftHandoverA4(selectedLog)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-act hover:bg-page border border-bdr2 text-xs font-semibold text-tx transition-colors cursor-pointer"
                  >
                    <Printer size={13} className="text-mu" />
                    <span>In A4</span>
                  </button>
                  {isAdmin &&
                    (confirmDeleteId === selectedLog.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteLog(selectedLog)}
                          className="px-2.5 py-1.5 rounded-lg bg-dgr text-white text-xs font-bold cursor-pointer"
                        >
                          Xác nhận xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 rounded-lg bg-act text-mu text-xs font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedLog.id)}
                        title="Xóa biên bản"
                        className="p-1.5 rounded-lg bg-act hover:bg-dgrbg text-mu hover:text-dgr border border-bdr2 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    ))}
                </div>
              </div>

              {/* Dual-signature Parties Card */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-page/70 border border-bdr p-3">
                  <p className="text-[11px] font-semibold text-mu">Cán bộ bàn giao ca</p>
                  <p className="text-sm font-bold text-tx mt-0.5">{selectedLog.handover_by_name}</p>
                  <p className="text-[11px] text-mu mt-1 font-tabular">
                    Giao lúc: {formatDateTimeVN(selectedLog.handed_over_at)}
                  </p>
                </div>
                <div className="rounded-xl bg-page/70 border border-bdr p-3">
                  <p className="text-[11px] font-semibold text-mu">Cán bộ nhận ca</p>
                  <p className="text-sm font-bold text-tx mt-0.5">
                    {selectedLog.handover_to_name || 'Chưa ký nhận'}
                  </p>
                  <p className="text-[11px] text-mu mt-1 font-tabular">
                    {selectedLog.acknowledged_at
                      ? `Ký nhận lúc: ${formatDateTimeVN(selectedLog.acknowledged_at)}`
                      : 'Đang chờ ca sau xác nhận'}
                  </p>
                </div>
              </div>

              {/* Incoming Shift Acknowledgement Box */}
              {selectedLog.status !== 'acknowledged' && (
                <div className="rounded-xl tint-wn border border-wn/35 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <UserCheck size={16} className="text-wn" />
                    <h3 className="text-xs sm:text-sm font-bold text-tx">
                      Xác nhận nhận ca trực ban
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-mu mb-1">
                        Họ tên cán bộ nhận ca
                      </label>
                      <input
                        type="text"
                        value={ackName}
                        onChange={e => setAckName(e.target.value)}
                        placeholder="Nhập họ tên người ký nhận..."
                        className="w-full px-3 py-2 rounded-xl bg-surf border border-bdr2 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-mu mb-1">
                        Ghi chú nhận ca (tuỳ chọn)
                      </label>
                      <input
                        type="text"
                        value={ackNotes}
                        onChange={e => setAckNotes(e.target.value)}
                        placeholder="Vd: Đã nhận đủ chìa khóa & đối chiếu quân số"
                        className="w-full px-3 py-2 rounded-xl bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={acknowledging}
                      onClick={() => void handleAcknowledge(selectedLog)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 size={14} />
                      <span>{acknowledging ? 'Đang ký nhận...' : 'Ký xác nhận nhận ca'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Snapshot Metrics */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-tx">Số liệu vận hành chốt tại thời điểm giao ca</p>
                {renderMetricsGrid(selectedLog.snapshot_metrics)}
              </div>

              {/* Checklist Summary */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-tx">Kết quả Checklist kiểm tra</p>
                  <span className="text-xs font-bold text-ok font-tabular">
                    {selectedLog.checklist.filter(c => c.checked).length}/{selectedLog.checklist.length} đạt
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {selectedLog.checklist.map(item => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-page/60 border border-bdr text-xs"
                    >
                      <span className="text-tx">{item.label}</span>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          item.checked ? 'tint-ok text-ok' : 'tint-wn text-wn'
                        }`}
                      >
                        {item.checked ? 'Đạt' : 'Chưa xong'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Notes Display */}
              <div className="space-y-3">
                <div className="rounded-xl bg-page/60 border border-bdr p-3.5">
                  <p className="text-[11px] font-bold text-mu uppercase tracking-wider mb-1">
                    1. Diễn biến chính trong ca
                  </p>
                  <p className="text-xs sm:text-sm text-tx whitespace-pre-wrap leading-relaxed">
                    {selectedLog.handover_notes.trim() || 'Không có ghi nhận bất thường.'}
                  </p>
                </div>

                <div className="rounded-xl bg-page/60 border border-bdr p-3.5">
                  <p className="text-[11px] font-bold text-mu uppercase tracking-wider mb-1">
                    2. Tồn đọng bàn giao ca sau
                  </p>
                  <p className="text-xs sm:text-sm text-tx whitespace-pre-wrap leading-relaxed">
                    {selectedLog.pending_tasks.trim() || 'Không có đầu việc tồn đọng.'}
                  </p>
                </div>

                <div className="rounded-xl bg-page/60 border border-bdr p-3.5">
                  <p className="text-[11px] font-bold text-mu uppercase tracking-wider mb-1">
                    3. Sự cố an ninh &amp; thiết bị
                  </p>
                  <p className="text-xs sm:text-sm text-tx whitespace-pre-wrap leading-relaxed">
                    {selectedLog.incidents_summary.trim() || 'An ninh & cơ sở vật chất ổn định.'}
                  </p>
                </div>

                {selectedLog.ack_notes?.trim() && (
                  <div className="rounded-xl tint-ok border border-ok/30 p-3.5">
                    <p className="text-[11px] font-bold text-ok uppercase tracking-wider mb-1">
                      Ghi chú xác nhận của người nhận ca
                    </p>
                    <p className="text-xs sm:text-sm text-tx whitespace-pre-wrap leading-relaxed">
                      {selectedLog.ack_notes}
                    </p>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-surf border border-bdr p-10 text-center space-y-3">
              <FileText size={28} className="mx-auto text-mu" />
              <p className="text-sm font-bold text-tx">Chưa chọn biên bản giao ca nào</p>
              <button
                type="button"
                onClick={handleStartNewCompose}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri text-white text-xs font-bold cursor-pointer"
              >
                <Plus size={14} />
                <span>Lập biên bản đầu tiên</span>
              </button>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Shift Handover History */}
        <div className="xl:col-span-5 rounded-2xl bg-surf border border-bdr p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-tx">Lịch sử sổ giao ca</h2>
              <p className="text-[11px] text-mu font-tabular">
                {filteredLogs.length} / {logs.length} biên bản gần đây
              </p>
            </div>
            {panelMode === 'detail' && (
              <button
                type="button"
                onClick={handleStartNewCompose}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-act hover:bg-page border border-bdr2 text-[11px] font-bold text-lnk cursor-pointer"
              >
                <Plus size={12} />
                <span>Phiếu mới</span>
              </button>
            )}
          </div>

          {/* Filters */}
          <div className="space-y-2">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-mu pointer-events-none"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Tìm theo ngày, tên cán bộ, nội dung bàn giao..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-page border border-bdr2 text-xs text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'day', 'night'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilterShift(st)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                    filterShift === st
                      ? 'bg-act border-pri2/50 text-tx'
                      : 'bg-page/60 border-bdr text-mu hover:text-tx'
                  }`}
                >
                  {st === 'all' ? 'Tất cả ca' : st === 'day' ? 'Ca ngày' : 'Ca đêm'}
                </button>
              ))}

              <span className="h-3.5 w-px bg-bdr mx-0.5" />

              {(['all', 'pending_ack', 'acknowledged'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilterStatus(st)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                    filterStatus === st
                      ? 'bg-act border-pri2/50 text-tx'
                      : 'bg-page/60 border-bdr text-mu hover:text-tx'
                  }`}
                >
                  {st === 'all' ? 'Mọi trạng thái' : st === 'pending_ack' ? 'Chờ ký nhận' : 'Đã ký nhận'}
                </button>
              ))}
            </div>
          </div>

          {/* History List */}
          <div className="space-y-2 max-h-[680px] overflow-y-auto pr-0.5 scrollbar-thin">
            {loadingLogs ? (
              <div className="py-12 text-center text-xs text-mu">Đang tải lịch sử giao ca...</div>
            ) : filteredLogs.length === 0 ? (
              <div className="py-10 text-center space-y-2 rounded-xl bg-page/50 border border-dashed border-bdr2 px-4">
                <AlertTriangle size={20} className="mx-auto text-mu" />
                <p className="text-xs font-semibold text-tx">Chưa có biên bản giao ca nào</p>
                <p className="text-[11px] text-mu">
                  Lập biên bản đầu tiên ở khung bên trái để bắt đầu lưu vết bàn giao trực ban 24/7.
                </p>
              </div>
            ) : (
              filteredLogs.map(log => {
                const isSelected = panelMode === 'detail' && selectedId === log.id;
                const isPending = log.status !== 'acknowledged';
                const m = log.snapshot_metrics;
                return (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(log.id);
                      setPanelMode('detail');
                      setConfirmDeleteId(null);
                    }}
                    className={`w-full text-left rounded-xl p-3 border transition-colors cursor-pointer space-y-2 ${
                      isSelected
                        ? 'bg-act border-pri2/60'
                        : 'bg-page/60 border-bdr hover:bg-act/60 hover:border-bdr2'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {log.shift_type === 'day' ? (
                          <Sun size={13} className="text-wn shrink-0" />
                        ) : (
                          <Moon size={13} className="text-lnk shrink-0" />
                        )}
                        <span className="text-xs font-bold text-tx font-tabular">
                          {log.shift_date}
                        </span>
                        <span className="text-[11px] text-mu truncate">
                          · {log.shift_type === 'day' ? 'Ca ngày' : 'Ca đêm'}
                        </span>
                      </div>

                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-md text-[10.5px] font-bold ${
                          isPending
                            ? 'tint-wn text-wn border border-wn/30'
                            : 'tint-ok text-ok border border-ok/30'
                        }`}
                      >
                        {isPending ? 'Chờ ký nhận' : 'Đã bàn giao'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-mu gap-2">
                      <span className="truncate">
                        <strong className="text-tx">{log.handover_by_name}</strong>
                        <span className="mx-1">→</span>
                        <span>{log.handover_to_name || 'Chưa ký'}</span>
                      </span>
                      <span className="shrink-0 font-tabular text-tx font-semibold">
                        {m.totalWorkers}/{m.totalCapacity}
                      </span>
                    </div>

                    {(log.pending_tasks.trim() || m.openMaintenanceTickets > 0 || m.pendingQrRegistrations + m.pendingQrCheckouts > 0) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-bdr/70 text-[11px] text-mu font-tabular">
                        <span>{log.ktx_scope}</span>
                        {m.openMaintenanceTickets > 0 && (
                          <span className="text-wn font-semibold">
                            · {m.openMaintenanceTickets} bảo trì mở
                          </span>
                        )}
                        {m.pendingQrRegistrations + m.pendingQrCheckouts > 0 && (
                          <span className="text-lnk font-semibold">
                            · {m.pendingQrRegistrations + m.pendingQrCheckouts} QR chờ
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const ShiftPlan=dynamic(()=>import('@/app/components/ShiftPlan'));
