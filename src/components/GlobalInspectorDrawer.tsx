'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BedDouble,
  Box,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileWarning,
  Loader2,
  Phone,
  Pin,
  PinOff,
  Plus,
  ShieldAlert,
  User,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace, makeRoomWorkspaceKey, makeWorkerWorkspaceKey } from '@/context/WorkspaceContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { calcSoNgay, DEFAULT_ROOM_CAPACITY } from '@/data/workers';
import { normalizeBedLabel } from '@/lib/bedSync';
import { fetchFacilitiesList, normalizeRoomLabel, type FacilityItem } from '@/lib/facilityCapacity';
import { fetchWorkerDisciplines, DISCIPLINE_SEVERITY_META, type DisciplineRecord } from '@/lib/disciplineService';
import {
  createInternalMaintenanceTicket,
  getTicketCategoryShortLabel,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_META,
  type TicketCategory,
  type TicketPriority,
} from '@/lib/maintenanceTickets';
import { daysSinceVN } from '@/lib/vnDate';
import { getEffectivePostMergerAddress } from '@/lib/vnAddress2025';

function sameText(a?: string | null, b?: string | null): boolean {
  return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
}

function sameRoom(a?: string | null, b?: string | null): boolean {
  const na = (normalizeRoomLabel(a || '') || (a || '')).trim().toLowerCase();
  const nb = (normalizeRoomLabel(b || '') || (b || '')).trim().toLowerCase();
  return Boolean(na && nb && na === nb);
}

export default function GlobalInspectorDrawer() {
  const router = useRouter();
  const { currentUser, isTechnician, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { workers, updateTamTruStatus } = useWorkers();
  const { activeTickets, policy, refreshOperations } = useOperations();
  const {
    activeTarget,
    historyStack,
    openWorker360,
    openRoom360,
    goBackInspector,
    closeInspector,
    togglePin,
    isPinned,
  } = useWorkspace();

  const [disciplines, setDisciplines] = useState<DisciplineRecord[]>([]);
  const [loadingDisciplines, setLoadingDisciplines] = useState(false);
  const [togglingTamTru, setTogglingTamTru] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Room facilities metadata + inline maintenance form
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [showQuickTicketForm, setShowQuickTicketForm] = useState(false);
  const [ticketCategory, setTicketCategory] = useState<TicketCategory>('electric');
  const [ticketPriority, setTicketPriority] = useState<TicketPriority>('normal');
  const [ticketDesc, setTicketDesc] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);

  // Keyboard shortcuts: Esc closes; Alt+ArrowLeft steps back inside drawer + body scroll lock
  useEffect(() => {
    if (!activeTarget) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeInspector();
      } else if (e.altKey && e.key === 'ArrowLeft' && historyStack.length > 0) {
        e.preventDefault();
        goBackInspector();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [activeTarget, historyStack.length, closeInspector, goBackInspector]);

  // Reset quick ticket form whenever target changes
  useEffect(() => {
    setShowQuickTicketForm(false);
    setTicketDesc('');
    setTicketPriority('normal');
  }, [activeTarget?.key]);

  // Load cached facilities list when opening a room
  useEffect(() => {
    if (!activeTarget || activeTarget.type !== 'room' || facilities.length > 0) return;
    let alive = true;
    fetchFacilitiesList(false)
      .then(list => {
        if (alive && Array.isArray(list)) setFacilities(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeTarget, facilities.length]);

  const currentWorker = useMemo(() => {
    if (!activeTarget || activeTarget.type !== 'worker') return null;
    return workers.find(w => w.id === activeTarget.workerId) || null;
  }, [activeTarget, workers]);

  // Lazy load disciplines for the inspected worker
  useEffect(() => {
    if (!currentWorker || isTechnician) {
      setDisciplines([]);
      return;
    }
    let alive = true;
    setLoadingDisciplines(true);
    fetchWorkerDisciplines({
      worker_id: currentWorker.id,
      cccd: currentWorker.cccd,
      ma_nv: currentWorker.maNV,
      ho_va_ten: currentWorker.hoVaTen,
    })
      .then(list => {
        if (alive) setDisciplines(list || []);
      })
      .catch(() => {
        if (alive) setDisciplines([]);
      })
      .finally(() => {
        if (alive) setLoadingDisciplines(false);
      });
    return () => {
      alive = false;
    };
  }, [currentWorker, isTechnician]);

  // Room residents + facility + tickets (for Room mode)
  const roomContext = useMemo(() => {
    if (!activeTarget || activeTarget.type !== 'room') return null;
    const { ktx, day, room } = activeTarget;
    const residents = workers
      .filter(
        w =>
          !w.ngayRaKTX &&
          (!ktx || sameText(w.ktx, ktx)) &&
          (!day || sameText(w.day, day)) &&
          sameRoom(w.phongSo, room)
      )
      .sort((a, b) => (a.giuong || 'ZZZ').localeCompare(b.giuong || 'ZZZ', 'vi', { numeric: true }));

    const fac =
      facilities.find(
        f =>
          (!ktx || sameText(f.ktx, ktx)) &&
          (!day || sameText(f.day, day)) &&
          sameRoom(f.phong_khu_vuc, room)
      ) || null;

    const capacity = fac ? Math.max(0, Number(fac.giuong ?? 0)) : DEFAULT_ROOM_CAPACITY;
    const tickets = activeTickets.filter(
      t =>
        (!ktx || !t.ktx || sameText(t.ktx, ktx)) &&
        (!day || !t.day || sameText(t.day, day)) &&
        sameRoom(t.phong_so, room)
    );

    let male = 0;
    let female = 0;
    let unregTamTru = 0;
    for (const r of residents) {
      const g = (r.gioiTinh || '').toLowerCase();
      if (g.includes('nữ') || g === 'nu') female++;
      else if (g.includes('nam')) male++;
      if (r.tamTruStatus !== 'registered') unregTamTru++;
    }

    return { ktx, day, room, residents, fac, capacity, tickets, male, female, unregTamTru };
  }, [activeTarget, workers, facilities, activeTickets]);

  // Active maintenance tickets for current worker's room (for Worker mode)
  const workerRoomTickets = useMemo(() => {
    if (!currentWorker || !currentWorker.phongSo) return [];
    return activeTickets.filter(
      t =>
        (!currentWorker.ktx || !t.ktx || sameText(t.ktx, currentWorker.ktx)) &&
        (!currentWorker.day || !t.day || sameText(t.day, currentWorker.day)) &&
        sameRoom(t.phong_so, currentWorker.phongSo)
    );
  }, [currentWorker, activeTickets]);

  if (!activeTarget) return null;

  const copyValue = async (key: string, label: string, val?: string) => {
    const clean = (val || '').trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedField(key);
      toast.success(`Đã sao chép ${label}`);
      setTimeout(() => setCopiedField(null), 1400);
    } catch {
      toast.error('Không thể tự động sao chép.');
    }
  };

  // Build pin payload
  const pinInput =
    activeTarget.type === 'worker'
      ? {
          type: 'worker' as const,
          key: makeWorkerWorkspaceKey(activeTarget.workerId),
          workerId: activeTarget.workerId,
          label: currentWorker?.hoVaTen || activeTarget.label,
          sublabel: currentWorker
            ? [currentWorker.maNV, currentWorker.phongSo ? `P.${currentWorker.phongSo}` : 'Chưa phòng']
                .filter(Boolean)
                .join(' · ')
            : activeTarget.sublabel,
        }
      : {
          type: 'room' as const,
          key: makeRoomWorkspaceKey(activeTarget.ktx, activeTarget.day, activeTarget.room),
          ktx: activeTarget.ktx,
          day: activeTarget.day,
          room: activeTarget.room,
          label: `P.${activeTarget.room}`,
          sublabel: [activeTarget.day, activeTarget.ktx].filter(Boolean).join(' · '),
        };

  const pinned = isPinned(pinInput.key);

  const handleToggleWorkerTamTru = async () => {
    if (!currentWorker || togglingTamTru) return;
    if (!canWriteBlock(currentWorker.day, currentWorker.ktx)) {
      toast.error('Bạn không có quyền cập nhật công nhân ngoài phạm vi phụ trách.');
      return;
    }
    const nextStatus = currentWorker.tamTruStatus === 'registered' ? 'unregistered' : 'registered';
    setTogglingTamTru(true);
    try {
      await updateTamTruStatus(currentWorker.id, nextStatus);
      addLog(
        currentUser?.email || 'system',
        'Đổi trạng thái tạm trú',
        `Hồ sơ 360°: ${currentWorker.hoVaTen} → ${nextStatus === 'registered' ? 'Đã đăng ký' : 'Chưa đăng ký'}`
      );
      toast.success(
        nextStatus === 'registered'
          ? `Đã đánh dấu Đã ĐK tạm trú cho ${currentWorker.hoVaTen}`
          : `Đã chuyển sang Chưa ĐK tạm trú cho ${currentWorker.hoVaTen}`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật tạm trú');
    } finally {
      setTogglingTamTru(false);
    }
  };

  const handleCreateQuickTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomContext || submittingTicket) return;
    if (ticketDesc.trim().length < 3) {
      toast.error('Vui lòng nhập mô tả sự cố (tối thiểu 3 ký tự).');
      return;
    }
    setSubmittingTicket(true);
    try {
      const created = await createInternalMaintenanceTicket({
        ktx: roomContext.ktx || 'KTX Phước Vĩnh Tây',
        day: roomContext.day || 'Chưa rõ dãy',
        phong_so: roomContext.room,
        category: ticketCategory,
        priority: ticketPriority,
        description: ticketDesc.trim(),
        reporter_name: currentUser?.name || currentUser?.email || 'Quản lý KTX',
      });
      addLog(
        currentUser?.email || 'system',
        'MAINTENANCE_TICKET_CREATE',
        `Ngăn kéo 360° tạo phiếu ${created.ticket_code} cho ${roomContext.day} · P.${roomContext.room}: ${ticketDesc.trim()}`
      );
      toast.success(`Đã tạo phiếu bảo trì ${created.ticket_code} cho P.${roomContext.room}`);
      setTicketDesc('');
      setShowQuickTicketForm(false);
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo phiếu bảo trì');
    } finally {
      setSubmittingTicket(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end modal-backdrop-scrim fade-in"
      onClick={closeInspector}
    >
      <aside
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Ngăn kéo 360 độ: ${pinInput.label}`}
        className="w-full max-h-[92dvh] sm:max-h-full sm:max-w-2xl sm:h-full bg-surf border-t sm:border-t-0 sm:border-l border-bdr2 rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col overflow-hidden sheet-enter-bottom"
      >
        {/* Mobile Drag Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0 bg-surf">
          <span className="w-10 h-1 rounded-full bg-bdr3" />
        </div>

        {/* ── Drawer Top Header ── */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-bdr bg-surf flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {historyStack.length > 0 && (
              <button
                type="button"
                onClick={goBackInspector}
                title="Quay lại mục trước (Alt + ←)"
                className="w-10 h-10 sm:w-auto sm:h-auto sm:p-2 inline-flex items-center justify-center rounded-xl bg-act hover:bg-bdg border border-bdr text-tx transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft size={15} />
              </button>
            )}
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                activeTarget.type === 'worker'
                  ? 'bg-bdg border-bdr2 text-lnk font-extrabold text-base'
                  : 'bg-okbg/60 border-ok2/40 text-ok'
              }`}
            >
              {activeTarget.type === 'worker' ? (
                (currentWorker?.hoVaTen || activeTarget.label).split(' ').pop()?.charAt(0)?.toUpperCase() || 'W'
              ) : (
                <Building2 size={18} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-sm sm:text-base font-extrabold text-tx truncate leading-tight">
                  {pinInput.label}
                </h2>
                <span className="text-[10px] font-bold uppercase tracking-wider text-lnk shrink-0">
                  360°
                </span>
              </div>
              <p className="text-xs text-mu truncate mt-0.5 font-tabular">
                {pinInput.sublabel || (activeTarget.type === 'worker' ? 'Công nhân lưu trú' : 'Phòng KTX')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => togglePin(pinInput)}
              title={pinned ? 'Bỏ ghim khỏi thanh đa nhiệm' : 'Ghim lên thanh đầu trang để mở lại nhanh'}
              className={`inline-flex items-center justify-center gap-1.5 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                pinned
                  ? 'bg-bdg border-pri2/50 text-lnk'
                  : 'bg-bg hover:bg-act border-bdr text-mu hover:text-tx'
              }`}
            >
              {pinned ? <PinOff size={15} /> : <Pin size={15} />}
              <span className="hidden sm:inline">{pinned ? 'Đã ghim' : 'Ghim'}</span>
            </button>
            <button
              type="button"
              onClick={closeInspector}
              aria-label="Đóng ngăn kéo 360 độ"
              className="w-10 h-10 sm:w-auto sm:h-auto sm:p-2 inline-flex items-center justify-center rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* ── Drawer Body ── */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-bg/40">
          {/* ═══════════════ MODE A: WORKER 360° ═══════════════ */}
          {activeTarget.type === 'worker' && (
            currentWorker ? (
              <>
                {(() => {
                  const soNgay = calcSoNgay(currentWorker.ngayVaoKTX, currentWorker.ngayRaKTX);
                  const daysSinceIn = daysSinceVN(currentWorker.ngayVaoKTX || currentWorker.createdAt || '');
                  const isTamTruOk = currentWorker.tamTruStatus === 'registered';
                  const isOverdueTamTru = !isTamTruOk && daysSinceIn !== null && daysSinceIn > policy.tamTruOverdueDays;
                  const bedLabel = currentWorker.giuong ? `G${normalizeBedLabel(currentWorker.giuong) || currentWorker.giuong}` : '';
                  const hasRoom = Boolean(currentWorker.phongSo?.trim());

                  return (
                    <>
                      {/* Pillar 1 & 2: Lưu trú + Tạm trú (2-Column Grid) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Pillar 1: Vị trí lưu trú (Clickable → flips straight to Room 360°) */}
                        <section className="rounded-xl border border-bdr bg-surf p-3.5 flex flex-col justify-between gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                              <BedDouble size={13} className="text-lnk" />
                              Vị trí lưu trú
                            </span>
                            {soNgay !== null && (
                              <span className="text-[11px] font-mono tabular-nums font-semibold text-mu">
                                {soNgay} ngày
                              </span>
                            )}
                          </div>

                          {hasRoom ? (
                            <button
                              type="button"
                              onClick={() => openRoom360(currentWorker.ktx, currentWorker.day, currentWorker.phongSo)}
                              className="group w-full text-left rounded-lg border border-bdr hover:border-pri2/50 bg-act/40 hover:bg-act px-3 py-2.5 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-extrabold text-tx font-mono tabular-nums group-hover:text-lnk">
                                  {[currentWorker.day, `P.${currentWorker.phongSo}`, bedLabel].filter(Boolean).join(' · ')}
                                </p>
                                <ArrowUpRight size={14} className="text-mu group-hover:text-lnk shrink-0" />
                              </div>
                              <p className="text-[11px] text-mu mt-0.5 truncate">
                                {currentWorker.ktx || 'Chưa gán KTX'} · Bấm để xem Phòng 360°
                              </p>
                            </button>
                          ) : (
                            <div className="rounded-lg border border-wn/35 tint-wn px-3 py-2.5">
                              <p className="text-xs font-bold text-wn inline-flex items-center gap-1.5">
                                <AlertTriangle size={13} />
                                Chưa xếp phòng / giường
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  closeInspector();
                                  router.push('/bed-management?tab=batch');
                                }}
                                className="mt-1 text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                              >
                                Mở xếp phòng tự động →
                              </button>
                            </div>
                          )}

                          <p className="text-[11px] text-mu font-tabular">
                            Ngày vào KTX: <strong className="text-tx font-mono">{currentWorker.ngayVaoKTX || '—'}</strong>
                          </p>
                        </section>

                        {/* Pillar 2: Tạm trú 1 chạm */}
                        <section className="rounded-xl border border-bdr bg-surf p-3.5 flex flex-col justify-between gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                              <CheckCircle2 size={13} className={isTamTruOk ? 'text-ok' : 'text-wn'} />
                              Khai báo tạm trú
                            </span>
                            {isOverdueTamTru && (
                              <span className="text-[11px] font-bold text-dgr font-mono tabular-nums">
                                Quá hạn {daysSinceIn}n
                              </span>
                            )}
                          </div>

                          <div>
                            <p className={`text-sm font-extrabold ${isTamTruOk ? 'text-ok' : isOverdueTamTru ? 'text-dgr' : 'text-wn'}`}>
                              {isTamTruOk ? 'Đã đăng ký tạm trú' : 'Chưa đăng ký tạm trú'}
                            </p>
                            <p className="text-[11px] text-mu mt-0.5 font-tabular">
                              {isTamTruOk
                                ? currentWorker.tamTruHetHan
                                  ? `Hạn lưu trú: ${currentWorker.tamTruHetHan}`
                                  : currentWorker.tamTruNgayDK
                                  ? `Ngày ĐK: ${currentWorker.tamTruNgayDK}`
                                  : 'Hợp lệ'
                                : `Quy định khai báo trong ${policy.tamTruOverdueDays} ngày đầu`}
                            </p>
                          </div>

                          {!isTechnician && (
                            <button
                              type="button"
                              disabled={togglingTamTru}
                              onClick={handleToggleWorkerTamTru}
                              className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                                isTamTruOk
                                  ? 'bg-act border-bdr2 text-tx hover:bg-bdg'
                                  : 'bg-pri border-pri text-white hover:opacity-95'
                              }`}
                            >
                              {togglingTamTru ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : isTamTruOk ? (
                                <Clock size={13} />
                              ) : (
                                <CheckCircle2 size={13} />
                              )}
                              <span>{isTamTruOk ? 'Chuyển sang Chưa ĐK' : 'Đánh dấu Đã ĐK ngay'}</span>
                            </button>
                          )}
                        </section>
                      </div>

                      {/* Identity & Full CCCD Strip */}
                      <section className="rounded-xl border border-bdr bg-surf p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-mu">
                          <User size={13} className="text-lnk" />
                          <span>Thông tin nhân sự &amp; CCCD</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                          <div>
                            <p className="text-[10.5px] text-mu">Mã NV / Đơn vị</p>
                            <p className="font-bold text-tx font-mono tabular-nums mt-0.5 truncate">
                              {[currentWorker.maNV || '—', currentWorker.donVi || null, currentWorker.tieuDoan ? `TD ${currentWorker.tieuDoan}` : null].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Số điện thoại</p>
                            <div className="flex items-center gap-1 mt-0.5">
                              {currentWorker.soDienThoai ? (
                                <>
                                  <a href={`tel:${currentWorker.soDienThoai.replace(/\s+/g, '')}`} className="font-bold text-lnk font-mono tabular-nums hover:underline">
                                    {currentWorker.soDienThoai}
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => copyValue('sdt', 'SĐT', currentWorker.soDienThoai)}
                                    className="p-0.5 text-mu hover:text-tx cursor-pointer"
                                    title="Sao chép SĐT"
                                  >
                                    {copiedField === 'sdt' ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
                                  </button>
                                </>
                              ) : (
                                <span className="font-semibold text-dgr">Thiếu SĐT</span>
                              )}
                            </div>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Số CCCD / ĐDCN</p>
                            <div className="flex items-center gap-1 mt-0.5">
                              {currentWorker.cccd ? (
                                <>
                                  <span className="font-bold text-tx font-mono tabular-nums">{currentWorker.cccd}</span>
                                  <button
                                    type="button"
                                    onClick={() => copyValue('cccd', 'CCCD', currentWorker.cccd)}
                                    className="p-0.5 text-mu hover:text-tx cursor-pointer"
                                    title="Sao chép CCCD"
                                  >
                                    {copiedField === 'cccd' ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
                                  </button>
                                </>
                              ) : (
                                <span className="font-semibold text-dgr inline-flex items-center gap-1">
                                  <AlertCircle size={11} /> Thiếu CCCD
                                </span>
                              )}
                            </div>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Ngày sinh / Giới tính</p>
                            <p className="font-semibold text-tx mt-0.5 font-tabular">
                              {[currentWorker.ngaySinh || '—', currentWorker.gioiTinh || null].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Dân tộc / Quốc tịch</p>
                            <p className="font-semibold text-tx mt-0.5 truncate">
                              {`${(currentWorker.danToc || '').trim() || 'Kinh'} · ${(currentWorker.quocTich || '').trim() || 'Việt Nam'}`}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">CMND cũ</p>
                            <p className="font-semibold text-tx font-mono tabular-nums mt-0.5 truncate">
                              {currentWorker.cmndCu || '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Ngày cấp CCCD</p>
                            <p className="font-semibold text-tx font-mono tabular-nums mt-0.5">
                              {currentWorker.cccdNgayCap || '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Có giá trị đến</p>
                            <p className="font-semibold text-tx font-mono tabular-nums mt-0.5">
                              {currentWorker.cccdNgayHetHan || '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Tổ trưởng</p>
                            <p className="font-semibold text-tx mt-0.5 truncate">{currentWorker.toTruong || '—'}</p>
                          </div>
                          <div className="col-span-2 sm:col-span-3">
                            <p className="text-[10.5px] text-mu">Nơi cấp CCCD</p>
                            <p className="font-semibold text-tx mt-0.5 break-words">{currentWorker.cccdNoiCap || '—'}</p>
                          </div>
                          <div className="col-span-2 sm:col-span-3">
                            <p className="text-[10.5px] text-mu">Quê quán (theo CCCD)</p>
                            <p className="font-semibold text-tx mt-0.5 break-words">{currentWorker.queQuan || '—'}</p>
                          </div>
                          <div className="col-span-2 sm:col-span-3">
                            <p className="text-[10.5px] text-mu">Nơi thường trú (theo CCCD)</p>
                            <p className="font-semibold text-tx mt-0.5 break-words">{currentWorker.hoKhauTinh || '—'}</p>
                          </div>
                          {(() => {
                            const post2025 = getEffectivePostMergerAddress(
                              currentWorker.hoKhauTinh,
                              currentWorker.hoKhauMoi
                            );
                            return (
                              <div className="col-span-2 sm:col-span-3">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-[10.5px] text-mu">Địa chỉ sau sáp nhập (2025)</p>
                                  {post2025.address && (
                                    <button
                                      type="button"
                                      onClick={() => copyValue('hoKhauMoi', 'Địa chỉ sau sáp nhập', post2025.address)}
                                      className="p-0.5 text-mu hover:text-tx cursor-pointer"
                                      title="Sao chép địa chỉ sau sáp nhập"
                                    >
                                      {copiedField === 'hoKhauMoi' ? (
                                        <Check size={11} className="text-ok" />
                                      ) : (
                                        <Copy size={11} />
                                      )}
                                    </button>
                                  )}
                                </div>
                                <p className={`font-semibold mt-0.5 break-words ${post2025.address ? 'text-lnk' : 'text-mu'}`}>
                                  {post2025.address || '—'}
                                </p>
                                {post2025.isAutoFallback && (
                                  <p className="text-[10px] text-wn mt-0.5">
                                    Tự quy đổi 63→34 tỉnh (chưa tra cứu cấp xã/phường)
                                  </p>
                                )}
                              </div>
                            );
                          })()}
                          {currentWorker.ngheNghiep && (
                            <div className="col-span-2 sm:col-span-3">
                              <p className="text-[10.5px] text-mu">Nghề nghiệp / Lý do lưu trú</p>
                              <p className="font-semibold text-tx mt-0.5 break-words">{currentWorker.ngheNghiep}</p>
                            </div>
                          )}
                        </div>
                      </section>

                      {/* Pillar 3: Kỷ luật & Vi phạm NBC */}
                      {!isTechnician && (
                        <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                          <div className="px-3.5 py-2.5 border-b border-bdr flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                              <ShieldAlert size={13} className={disciplines.length > 0 ? 'text-dgr' : 'text-ok'} />
                              Kỷ luật &amp; Vi phạm ({disciplines.length})
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                closeInspector();
                                router.push(
                                  `/shift-handover?tab=security&action=new&workerId=${encodeURIComponent(currentWorker.id)}`
                                );
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-dgr hover:underline cursor-pointer"
                            >
                              <FileWarning size={12} />
                              <span>Lập biên bản</span>
                            </button>
                          </div>
                          <div className="p-3.5">
                            {loadingDisciplines ? (
                              <div className="flex items-center gap-2 text-xs text-mu">
                                <Loader2 size={13} className="animate-spin" />
                                <span>Đang tải hồ sơ kỷ luật...</span>
                              </div>
                            ) : disciplines.length === 0 ? (
                              <p className="text-xs text-ok font-medium">Không có biên bản vi phạm nào.</p>
                            ) : (
                              <div className="divide-y divide-bdr -my-1">
                                {disciplines.slice(0, 4).map(rec => {
                                  const sev = DISCIPLINE_SEVERITY_META[rec.severity];
                                  return (
                                    <div key={rec.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                                      <div className="min-w-0">
                                        <p className="font-bold text-tx truncate">{rec.title}</p>
                                        <p className="text-[11px] text-mu mt-0.5 line-clamp-1">{rec.description || '—'}</p>
                                      </div>
                                      <span className={`text-[11px] font-bold shrink-0 ${sev?.tone === 'rose' ? 'text-dgr' : 'text-wn'}`}>
                                        {sev?.label || rec.severity}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </section>
                      )}

                      {/* Pillar 4: Sự cố CSVC tại phòng đang ở */}
                      <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                        <div className="px-3.5 py-2.5 border-b border-bdr flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                            <Wrench size={13} className={workerRoomTickets.length > 0 ? 'text-wn' : 'text-ok'} />
                            Bảo trì CSVC tại phòng ({workerRoomTickets.length})
                          </span>
                          {hasRoom && (
                            <button
                              type="button"
                              onClick={() => openRoom360(currentWorker.ktx, currentWorker.day, currentWorker.phongSo)}
                              className="text-[11px] font-bold text-lnk hover:underline cursor-pointer"
                            >
                              Báo hỏng / Xem phòng →
                            </button>
                          )}
                        </div>
                        <div className="p-3.5">
                          {workerRoomTickets.length === 0 ? (
                            <p className="text-xs text-mu">
                              {hasRoom ? `Phòng ${currentWorker.phongSo} hiện không có phiếu sự cố đang mở.` : 'Công nhân chưa gắn phòng.'}
                            </p>
                          ) : (
                            <div className="divide-y divide-bdr -my-1">
                              {workerRoomTickets.slice(0, 4).map(t => (
                                <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                                  <div className="min-w-0">
                                    <p className="font-semibold text-tx truncate">
                                      <span className="font-mono text-mu mr-1.5">{t.ticket_code}</span>
                                      {getTicketCategoryShortLabel(t.category)} — {t.description}
                                    </p>
                                  </div>
                                  <span className={`text-[11px] font-bold shrink-0 ${t.priority === 'urgent' ? 'text-dgr' : 'text-wn'}`}>
                                    {t.status === 'in_progress' ? 'Đang sửa' : 'Chờ xử lý'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </section>
                    </>
                  );
                })()}
              </>
            ) : (
              <div className="rounded-xl border border-bdr bg-surf p-8 text-center space-y-2">
                <p className="text-sm font-bold text-tx">Không tìm thấy công nhân trong danh sách đang ở</p>
                <p className="text-xs text-mu">Công nhân này có thể đã chuyển ra KTX hoặc vừa bị xóa.</p>
              </div>
            )
          )}

          {/* ═══════════════ MODE B: ROOM 360° ═══════════════ */}
          {activeTarget.type === 'room' && roomContext && (
            <>
              {/* Pillar 1: Capacity & Equipment Summary */}
              <section className="rounded-xl border border-bdr bg-surf p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-mu">
                      Công suất &amp; Hiện trạng phòng
                    </p>
                    <div className="flex items-baseline gap-2 mt-1 font-mono tabular-nums">
                      <span className="text-2xl font-extrabold text-tx">
                        {roomContext.residents.length}/{roomContext.capacity}
                      </span>
                      <span className="text-xs text-mu">người</span>
                      <span
                        className={`text-xs font-bold ${
                          roomContext.residents.length > roomContext.capacity
                            ? 'text-dgr'
                            : roomContext.residents.length === roomContext.capacity
                            ? 'text-wn'
                            : 'text-ok'
                        }`}
                      >
                        {roomContext.residents.length > roomContext.capacity
                          ? `· Quá tải +${roomContext.residents.length - roomContext.capacity}`
                          : `· Trống ${Math.max(0, roomContext.capacity - roomContext.residents.length)} chỗ`}
                      </span>
                    </div>
                  </div>
                  <div className="text-right text-xs font-tabular">
                    <p className="font-semibold text-tx">
                      Nam {roomContext.male} · Nữ {roomContext.female}
                    </p>
                    {roomContext.unregTamTru > 0 && (
                      <p className="text-[11px] font-bold text-wn mt-0.5">
                        {roomContext.unregTamTru} CN chưa ĐK tạm trú
                      </p>
                    )}
                  </div>
                </div>

                <div className="w-full h-1.5 rounded-full bg-bdr2 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      roomContext.residents.length > roomContext.capacity
                        ? 'bg-dgr'
                        : roomContext.residents.length >= roomContext.capacity * 0.9
                        ? 'bg-wn'
                        : 'bg-ok2'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        roomContext.capacity > 0 ? Math.round((roomContext.residents.length / roomContext.capacity) * 100) : 0
                      )}%`,
                    }}
                  />
                </div>

                {roomContext.fac && (
                  <div className="pt-2 border-t border-bdr flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-mu font-tabular">
                    <span>Giường tầng: <strong className="text-tx">{roomContext.fac.so_bo_giuong ?? Math.ceil((roomContext.fac.giuong || 0) / 2)}</strong></span>
                    <span>· Tủ cá nhân: <strong className="text-tx">{roomContext.fac.tu || 0}</strong></span>
                    <span>· Điều hòa: <strong className="text-tx">{roomContext.fac.dieu_hoa || 0}</strong></span>
                    <span>· Quạt: <strong className="text-tx">{roomContext.fac.quat || 0}</strong></span>
                    {roomContext.fac.ghi_chu && (
                      <span className="w-full text-wn font-semibold mt-0.5">Ghi chú: {roomContext.fac.ghi_chu}</span>
                    )}
                  </div>
                )}
              </section>

              {/* Pillar 2: Maintenance Tickets + Inline Quick Report */}
              <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                <div className="px-4 py-2.5 border-b border-bdr flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Wrench size={13} className={roomContext.tickets.length > 0 ? 'text-wn' : 'text-ok'} />
                    Phiếu bảo trì đang mở ({roomContext.tickets.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowQuickTicketForm(v => !v)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-lnk hover:underline cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>{showQuickTicketForm ? 'Đóng form' : 'Báo hỏng nhanh'}</span>
                  </button>
                </div>

                {showQuickTicketForm && (
                  <form onSubmit={handleCreateQuickTicket} className="p-3.5 bg-act/40 border-b border-bdr space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={ticketCategory}
                        onChange={e => setTicketCategory(e.target.value as TicketCategory)}
                        aria-label="Hạng mục sự cố"
                        className="rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                      >
                        {TICKET_CATEGORIES.map(cat => (
                          <option key={cat} value={cat}>
                            {TICKET_CATEGORY_META[cat].label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={ticketPriority}
                        onChange={e => setTicketPriority(e.target.value as TicketPriority)}
                        aria-label="Mức độ ưu tiên"
                        className="rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                      >
                        <option value="normal">Bình thường</option>
                        <option value="urgent">Khẩn cấp</option>
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      value={ticketDesc}
                      onChange={e => setTicketDesc(e.target.value)}
                      placeholder="Mô tả nhanh sự cố tại phòng này (VD: Quạt trần số 2 không quay, chảy nước máy lạnh...)"
                      className="w-full rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowQuickTicketForm(false)}
                        className="px-3 py-1.5 rounded-lg border border-bdr text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        disabled={submittingTicket}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri text-white text-xs font-bold hover:opacity-95 disabled:opacity-50 cursor-pointer"
                      >
                        {submittingTicket && <Loader2 size={12} className="animate-spin" />}
                        <span>Gửi phiếu bảo trì</span>
                      </button>
                    </div>
                  </form>
                )}

                <div className="p-3.5">
                  {roomContext.tickets.length === 0 ? (
                    <p className="text-xs text-ok font-medium">Thiết bị phòng đang vận hành bình thường, không có phiếu tồn.</p>
                  ) : (
                    <div className="divide-y divide-bdr -my-1">
                      {roomContext.tickets.map(t => (
                        <div key={t.id} className="py-2 flex items-start justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-bold text-tx">
                              <span className="font-mono text-mu mr-1.5">{t.ticket_code}</span>
                              {getTicketCategoryShortLabel(t.category)}
                            </p>
                            <p className="text-[11px] text-mu mt-0.5">{t.description}</p>
                          </div>
                          <span className={`text-[11px] font-bold shrink-0 ${t.priority === 'urgent' ? 'text-dgr' : 'text-wn'}`}>
                            {t.status === 'in_progress' ? 'Đang sửa' : t.priority === 'urgent' ? 'Khẩn' : 'Mới'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Pillar 3: Room Residents (Click any resident → flips straight to Worker 360°) */}
              <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                <div className="px-4 py-2.5 border-b border-bdr flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Users size={13} className="text-lnk" />
                    Cư dân trong phòng ({roomContext.residents.length})
                  </span>
                  <span className="text-[11px] text-mu">Bấm vào công nhân để mở Hồ sơ 360°</span>
                </div>

                {roomContext.residents.length === 0 ? (
                  <p className="p-4 text-xs text-mu">Phòng đang trống (0 công nhân).</p>
                ) : (
                  <div className="divide-y divide-bdr">
                    {roomContext.residents.map(res => {
                      const bed = res.giuong ? `G${normalizeBedLabel(res.giuong) || res.giuong}` : 'Chưa giường';
                      const missingCccd = !res.cccd?.trim();
                      const unreg = res.tamTruStatus !== 'registered';
                      return (
                        <button
                          key={res.id}
                          type="button"
                          onClick={() =>
                            openWorker360(res.id, {
                              label: res.hoVaTen,
                              sublabel: [res.maNV, `P.${roomContext.room}`, bed].filter(Boolean).join(' · '),
                            })
                          }
                          className="group w-full text-left px-4 py-2.5 hover:bg-act/60 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[11px] font-mono tabular-nums font-bold text-lnk shrink-0">
                                {bed}
                              </span>
                              <span className="text-xs font-bold text-tx truncate group-hover:text-lnk">
                                {res.hoVaTen}
                              </span>
                            </div>
                            <p className="text-[11px] text-mu truncate mt-0.5 font-tabular">
                              {[res.maNV || null, res.soDienThoai || null, res.toTruong || null].filter(Boolean).join(' · ') || '—'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {missingCccd && <span className="text-[10.5px] font-bold text-dgr">Thiếu CCCD</span>}
                            {unreg && <span className="text-[10.5px] font-bold text-wn">Chưa ĐK</span>}
                            <ArrowUpRight size={13} className="text-mu opacity-60 group-hover:opacity-100 group-hover:text-lnk" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* ── Drawer Footer: Contextual Cross-Module Actions (Safe-area thumb bar on mobile) ── */}
        <div className="px-4 sm:px-5 pt-3 pb-[calc(14px+env(safe-area-inset-bottom,0px))] sm:py-3 border-t border-bdr bg-surf flex flex-wrap items-center justify-between gap-2 shrink-0">
          {activeTarget.type === 'worker' && currentWorker ? (
            <>
              <div className="flex items-center gap-2 flex-wrap flex-1 sm:flex-none">
                <button
                  type="button"
                  onClick={() => {
                    closeInspector();
                    router.push(`/worker-management?view=${encodeURIComponent(currentWorker.id)}`);
                  }}
                  className="flex-1 sm:flex-none min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-pri text-white text-xs font-bold hover:opacity-95 cursor-pointer whitespace-nowrap"
                >
                  <ExternalLink size={13} />
                  <span>Hồ sơ &amp; Sửa</span>
                </button>
                {currentWorker.phongSo && (
                  <button
                    type="button"
                    onClick={() => {
                      const p = new URLSearchParams();
                      if (currentWorker.ktx) p.set('ktx', currentWorker.ktx);
                      if (currentWorker.day) p.set('day', currentWorker.day);
                      p.set('room', currentWorker.phongSo);
                      closeInspector();
                      router.push(`/ktx-3d?${p.toString()}`);
                    }}
                    className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                  >
                    <Box size={13} className="text-lnk" />
                    <span>3D</span>
                  </button>
                )}
              </div>
              {currentWorker.soDienThoai && (
                <a
                  href={`tel:${currentWorker.soDienThoai.replace(/\s+/g, '')}`}
                  className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl border border-ok2/40 bg-okbg/40 text-ok text-xs font-bold hover:bg-okbg/70 whitespace-nowrap"
                >
                  <Phone size={13} />
                  <span>Gọi điện</span>
                </a>
              )}
            </>
          ) : roomContext ? (
            <>
              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    const p = new URLSearchParams();
                    if (roomContext.ktx) p.set('ktx', roomContext.ktx);
                    if (roomContext.day) p.set('day', roomContext.day);
                    p.set('room', roomContext.room);
                    closeInspector();
                    router.push(`/bed-management?${p.toString()}`);
                  }}
                  className="flex-1 sm:flex-none min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-pri text-white text-xs font-bold hover:opacity-95 cursor-pointer whitespace-nowrap"
                >
                  <BedDouble size={13} />
                  <span>Sơ đồ giường</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const p = new URLSearchParams();
                    if (roomContext.ktx) p.set('ktx', roomContext.ktx);
                    if (roomContext.day) p.set('day', roomContext.day);
                    p.set('room', roomContext.room);
                    closeInspector();
                    router.push(`/ktx-3d?${p.toString()}`);
                  }}
                  className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                >
                  <Box size={13} className="text-lnk" />
                  <span>Xem 3D</span>
                </button>
                {!isTechnician && (
                  <button
                    type="button"
                    onClick={() => {
                      const p = new URLSearchParams();
                      if (roomContext.ktx) p.set('ktx', roomContext.ktx);
                      if (roomContext.day) p.set('building', roomContext.day);
                      p.set('room', roomContext.room);
                      closeInspector();
                      router.push(`/worker-management?${p.toString()}`);
                    }}
                    className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                  >
                    <Users size={13} className="text-mu" />
                    <span>Công nhân</span>
                  </button>
                )}
              </div>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
