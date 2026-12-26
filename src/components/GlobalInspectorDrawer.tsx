'use client';

import {useHubFilter} from '@/lib/useHubView';
import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BedDouble,
  Box,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileWarning,
  History,
  Loader2,
  LogOut,
  MapPin,
  Phone,
  Pin,
  PinOff,
  Plus,
  Printer,
  ShieldAlert,
  User,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  useWorkspace,
  makeRoomWorkspaceKey,
  makeWorkerWorkspaceKey,
  makeUnitWorkspaceKey,
} from '@/context/WorkspaceContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useEditingLock, EditingCollisionBanner } from '@/context/PresenceContext';
import { calcSoNgay, compareKtxNames, DEFAULT_ROOM_CAPACITY, naturalSortCompare } from '@/data/workers';
import { normalizeBedLabel } from '@/lib/bedSync';
import { fetchFacilitiesList, normalizeRoomLabel, type FacilityItem } from '@/lib/facilityCapacity';
import {
  fetchWorkerDisciplines,
  DISCIPLINE_SEVERITY_META,
  type DisciplineRecord,
} from '@/lib/disciplineService';
import {
  acceptMaintenanceTicket,
  createInternalMaintenanceTicket,
  getTicketCategoryShortLabel,
  resolveMaintenanceTicket,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_META,
  type TicketCategory,
  type TicketPriority,
} from '@/lib/maintenanceTickets';
import {
  DEPARTURE_REASON_META,
  recordDepartedWorkers, syncV3, departureIssue,
  type DepartureReason,
} from '@/lib/departedWorkers';
import { normalizeGender } from '@/lib/roomGender';
import { daysSinceVN, getVNDateString } from '@/lib/vnDate';
import {
  getEffectivePostMergerAddress,
  type AddressStandardizationStatus,
} from '@/lib/vnAddress2025';
import { fetchRoomBedAvailability, type RoomBedAvailability } from '@/lib/workerHierarchy';
import { isActiveResident, isUnbeddedResident, matchesKtxScope } from '@/lib/operationalTruth';
import { printWorkerProfileA4 } from '@/lib/workerProfilePrint';
import { useKtxZones } from '@/lib/ktxZones';
import ParallelAddressAssistant from '@/components/ParallelAddressAssistant';

function sameText(a?: string | null, b?: string | null): boolean {
  return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
}

function sameRoom(a?: string | null, b?: string | null): boolean {
  const na = (normalizeRoomLabel(a || '') || (a || '')).trim().toLowerCase();
  const nb = (normalizeRoomLabel(b || '') || (b || '')).trim().toLowerCase();
  return Boolean(na && nb && na === nb);
}

type WorkerInlinePanel = 'none' | 'move' | 'address' | 'checkout';

export default function GlobalInspectorDrawer() {
  const router = useRouter();
  const { currentUser, isAdmin, isTechnician, canWriteBlock } = useAuth();
  const {visible:hubVisible}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  const { addLog } = useAudit();
  const { workers, workerIndex, updateWorker, deleteWorker, deleteWorkers, updateTamTruStatus } = useWorkers();
  const { activeTickets, allActiveTickets, policy, selectedKtxScope, refreshOperations } = useOperations();
  const { zones: ktxZones } = useKtxZones();
  const {
    activeTarget,
    historyStack,
    openWorker360,
    openRoom360,
    openUnit360,
    goBackInspector,
    closeInspector,
    togglePin,
    isPinned,
  } = useWorkspace();

  const otherEditors = useEditingLock(activeTarget?.key || null, activeTarget?.label || undefined);

  const [disciplines, setDisciplines] = useState<DisciplineRecord[]>([]);
  const [loadingDisciplines, setLoadingDisciplines] = useState(false);
  const [togglingTamTru, setTogglingTamTru] = useState(false);
  const [togglingResidentTamTruId, setTogglingResidentTamTruId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Worker 360° inline workbench state
  const [workerPanel, setWorkerPanel] = useState<WorkerInlinePanel>('none');
  const [moveKtx, setMoveKtx] = useState('');
  const [moveDay, setMoveDay] = useState('');
  const [moveRoom, setMoveRoom] = useState('');
  const [moveBed, setMoveBed] = useState('');
  const [moveBedAvail, setMoveBedAvail] = useState<RoomBedAvailability | null>(null);
  const [loadingMoveBeds, setLoadingMoveBeds] = useState(false);
  const [savingMove, setSavingMove] = useState(false);

  const [draftHoKhauMoi, setDraftHoKhauMoi] = useState('');
  const [draftDiaChiStatus, setDraftDiaChiStatus] = useState<AddressStandardizationStatus | undefined>(undefined);
  const [savingAddress, setSavingAddress] = useState(false);

  const [checkoutReason, setCheckoutReason] = useState<DepartureReason | ''>('');
  const [checkoutDate, setCheckoutDate] = useState(() => getVNDateString());
  const [checkoutNote, setCheckoutNote] = useState('');
  const [submittingCheckout, setSubmittingCheckout] = useState(false);

  // Room facilities metadata + inline maintenance form + inline assign unbedded worker
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [showQuickTicketForm, setShowQuickTicketForm] = useState(false);
  const [ticketCategory, setTicketCategory] = useState<TicketCategory>('electric');
  const [ticketPriority, setTicketPriority] = useState<TicketPriority>('normal');
  const [ticketDesc, setTicketDesc] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [processingTicketId, setProcessingTicketId] = useState<string | null>(null);

  const [showAssignUnbedded, setShowAssignUnbedded] = useState(false);
  const [assignSearch, setAssignSearch] = useState('');
  const [assignWorkerId, setAssignWorkerId] = useState('');
  const [assignBed, setAssignBed] = useState('');
  const [roomBedAvail, setRoomBedAvail] = useState<RoomBedAvailability | null>(null);
  const [loadingRoomBeds, setLoadingRoomBeds] = useState(false);
  const [savingAssign, setSavingAssign] = useState(false);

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

  // Load cached facilities list whenever drawer opens (used for Room 360° AND Worker Move picker)
  useEffect(() => {
    if (!activeTarget || facilities.length > 0) return;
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
    return workerIndex.byId.get(activeTarget.workerId) || workers.find(w => w.id === activeTarget.workerId) || null;
  }, [activeTarget, workerIndex, workers]);

  const unitContext = useMemo(() => {
    if (!activeTarget || activeTarget.type !== 'unit') return null;
    const members = workerIndex.getUnitWorkers(activeTarget.unitName);
    const total = members.length;
    let tamTruRegistered = 0;
    let unbedded = 0;
    let male = 0;
    let female = 0;
    const roomMap = new Map<string, { ktx: string; day: string; room: string; count: number }>();
    const leaderCounts = new Map<string, number>();

    for (const w of members) {
      if (w.tamTruStatus === 'registered') tamTruRegistered++;
      if (isUnbeddedResident(w)) unbedded++;
      const g = normalizeGender(w.gioiTinh);
      if (g === 'nam') male++;
      else if (g === 'nu') female++;
      const leader = (w.toTruong || '').trim();
      if (leader) leaderCounts.set(leader, (leaderCounts.get(leader) || 0) + 1);
      const room = normalizeRoomLabel(w.phongSo || '') || (w.phongSo || '').trim();
      if (room) {
        const rk = `${w.ktx || ''}||${w.day || ''}||${room}`;
        const prev = roomMap.get(rk);
        if (prev) prev.count++;
        else roomMap.set(rk, { ktx: w.ktx || '', day: w.day || '', room, count: 1 });
      }
    }

    const rooms = Array.from(roomMap.values()).sort(
      (a, b) => b.count - a.count || naturalSortCompare(a.room, b.room)
    );
    const leaders = Array.from(leaderCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    return {
      unitName: activeTarget.unitName,
      members: [...members].sort((a, b) => (a.hoVaTen || '').localeCompare(b.hoVaTen || '', 'vi')),
      total,
      tamTruRegistered,
      tamTruPercent: total > 0 ? Math.round((tamTruRegistered / total) * 100) : 0,
      unbedded,
      male,
      female,
      rooms,
      leaders,
    };
  }, [activeTarget, workerIndex]);

  // Reset inline forms & apply initialAction whenever target changes
  useEffect(() => {
    setShowQuickTicketForm(false);
    setTicketDesc('');
    setTicketPriority('normal');
    setShowAssignUnbedded(activeTarget?.type === 'room' && activeTarget.initialAction === 'assign_unbedded');
    setAssignSearch('');
    setAssignWorkerId('');
    setAssignBed('');

    if (activeTarget?.type === 'worker') {
      const action = activeTarget.initialAction;
      if (action === 'move' || action === 'address' || action === 'checkout') {
        setWorkerPanel(action);
      } else {
        setWorkerPanel('none');
      }
    } else {
      setWorkerPanel('none');
    }
    setCheckoutReason('');
    setCheckoutDate(getVNDateString());
    setCheckoutNote('');
  }, [activeTarget?.key, activeTarget?.initialAction, activeTarget?.type]);

  // Pre-fill move & address drafts when opening those panels for currentWorker
  useEffect(() => {
    if (!currentWorker) return;
    if (workerPanel === 'move') {
      const fallbackKtx =
        (currentWorker.ktx || '').trim() ||
        (selectedKtxScope !== 'all' ? selectedKtxScope : '');
      setMoveKtx(fallbackKtx);
      setMoveDay((currentWorker.day || '').trim());
      setMoveRoom(normalizeRoomLabel(currentWorker.phongSo || '') || (currentWorker.phongSo || '').trim());
      setMoveBed(normalizeBedLabel(currentWorker.giuong || '') || (currentWorker.giuong || '').trim());
    } else if (workerPanel === 'address') {
      setDraftHoKhauMoi((currentWorker.hoKhauMoi || '').trim());
      setDraftDiaChiStatus(currentWorker.diaChiStatus);
    }
  }, [workerPanel, currentWorker, selectedKtxScope]);

  // Build cascading KTX -> Dãy -> Phòng catalog for inline Move picker
  const locationCatalog = useMemo(() => {
    const ktxSet = new Set<string>();
    const daysByKtx = new Map<string, Set<string>>();
    const roomsByKtxDay = new Map<string, Set<string>>();

    const add = (ktx?: string, day?: string, room?: string) => {
      const k = (ktx || '').trim();
      const d = (day || '').trim();
      const r = normalizeRoomLabel(room || '') || (room || '').trim();
      if (!k) return;
      ktxSet.add(k);
      if (d) {
        if (!daysByKtx.has(k)) daysByKtx.set(k, new Set());
        daysByKtx.get(k)!.add(d);
        if (r) {
          const kd = `${k}||${d}`;
          if (!roomsByKtxDay.has(kd)) roomsByKtxDay.set(kd, new Set());
          roomsByKtxDay.get(kd)!.add(r);
        }
      }
    };

    for (const z of ktxZones) {
      if (z.name && z.status !== 'archived') add(z.name);
    }
    for (const f of facilities) {
      if ((f.room_type || 'accommodation') !== 'accommodation' || f.is_visible === false) continue;
      add(f.ktx, f.day, f.phong_khu_vuc);
    }
    for (const w of workers) {
      if (!isActiveResident(w)) continue;
      add(w.ktx, w.day, w.phongSo);
    }

    return {
      ktxList: Array.from(ktxSet).filter(hubVisible).sort(compareKtxNames),
      getDays: (k: string) => Array.from(daysByKtx.get(k) || []).sort(naturalSortCompare),
      getRooms: (k: string, d: string) =>
        Array.from(roomsByKtxDay.get(`${k}||${d}`) || []).sort(naturalSortCompare),
    };
  }, [hubVisible,ktxZones, facilities, workers]);

  // Fetch live bed availability when moving a worker
  useEffect(() => {
    if (workerPanel !== 'move' || !moveKtx || !moveDay || !moveRoom) {
      setMoveBedAvail(null);
      return;
    }
    let alive = true;
    setLoadingMoveBeds(true);
    fetchRoomBedAvailability(moveKtx, moveDay, moveRoom)
      .then(avail => {
        if (!alive) return;
        setMoveBedAvail(avail);
        if (avail.emptyBeds.length > 0 && !avail.emptyBeds.includes(moveBed)) {
          // Keep current bed if staying in the same room; otherwise pick first empty bed
          const stayingSameRoom =
            currentWorker &&
            sameText(currentWorker.ktx, moveKtx) &&
            sameText(currentWorker.day, moveDay) &&
            sameRoom(currentWorker.phongSo, moveRoom);
          if (!stayingSameRoom) {
            setMoveBed(avail.emptyBeds[0]);
          }
        }
      })
      .catch(() => {
        if (alive) setMoveBedAvail(null);
      })
      .finally(() => {
        if (alive) setLoadingMoveBeds(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workerPanel, moveKtx, moveDay, moveRoom]);

  // Check gender warning for target room in Worker Move workbench
  const moveTargetGenderWarning = useMemo(() => {
    if (workerPanel !== 'move' || !currentWorker || !moveKtx || !moveDay || !moveRoom) return null;
    const wGender = normalizeGender(currentWorker.gioiTinh);
    if (wGender !== 'nam' && wGender !== 'nu') return null;
    const roomPeers = workers.filter(
      w =>
        w.id !== currentWorker.id &&
        isActiveResident(w) &&
        sameText(w.ktx, moveKtx) &&
        sameText(w.day, moveDay) &&
        sameRoom(w.phongSo, moveRoom)
    );
    const hasOpposite = roomPeers.some(p => {
      const g = normalizeGender(p.gioiTinh);
      return (g === 'nam' || g === 'nu') && g !== wGender;
    });
    if (!hasOpposite) return null;
    return `Cảnh báo: P.${moveRoom} hiện đang có cư dân khác giới tính với ${currentWorker.hoVaTen} (${currentWorker.gioiTinh}).`;
  }, [workerPanel, currentWorker, moveKtx, moveDay, moveRoom, workers]);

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

  const ticketsSource = allActiveTickets.length > 0 ? allActiveTickets : activeTickets;

  // Room residents + facility + tickets (for Room mode)
  const roomContext = useMemo(() => {
    if (!activeTarget || activeTarget.type !== 'room') return null;
    const { ktx, day, room } = activeTarget;
    const residents = workers
      .filter(
        w =>
          isActiveResident(w) &&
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
    const tickets = ticketsSource.filter(
      t =>
        (!ktx || !t.ktx || sameText(t.ktx, ktx)) &&
        (!day || !t.day || sameText(t.day, day)) &&
        sameRoom(t.phong_so, room)
    );

    let male = 0;
    let female = 0;
    let unregTamTru = 0;
    for (const r of residents) {
      const g = normalizeGender(r.gioiTinh);
      if (g === 'nu') female++;
      else if (g === 'nam') male++;
      if (r.tamTruStatus !== 'registered') unregTamTru++;
    }

    const roomDominantGender: 'nam' | 'nu' | null =
      male > 0 && female === 0 ? 'nam' : female > 0 && male === 0 ? 'nu' : null;

    return { ktx, day, room, residents, fac, capacity, tickets, male, female, unregTamTru, roomDominantGender };
  }, [activeTarget, workers, facilities, ticketsSource]);

  // Unbedded workers eligible to be assigned into this room
  const unbeddedCandidates = useMemo(() => {
    if (!roomContext || !showAssignUnbedded) return [];
    const q = assignSearch.trim().toLowerCase();
    const list = workers.filter(w => {
      if (!isUnbeddedResident(w)) return false;
      if (roomContext.ktx && (w.ktx || '').trim() && !matchesKtxScope(w.ktx, roomContext.ktx)) {
        return false;
      }
      if (!isAdmin && !canWriteBlock(roomContext.day, roomContext.ktx)) return false;
      if (!q) return true;
      return (
        w.hoVaTen?.toLowerCase().includes(q) ||
        w.maNV?.toLowerCase().includes(q) ||
        w.cccd?.toLowerCase().includes(q) ||
        w.soDienThoai?.toLowerCase().includes(q)
      );
    });
    // Sort same-gender workers to the top
    return list.sort((a, b) => {
      if (roomContext.roomDominantGender) {
        const aMatch = normalizeGender(a.gioiTinh) === roomContext.roomDominantGender ? 0 : 1;
        const bMatch = normalizeGender(b.gioiTinh) === roomContext.roomDominantGender ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
      }
      return (a.hoVaTen || '').localeCompare(b.hoVaTen || '', 'vi');
    });
  }, [roomContext, showAssignUnbedded, workers, assignSearch, isAdmin, canWriteBlock]);

  const roomCtxKtx = roomContext?.ktx;
  const roomCtxDay = roomContext?.day;
  const roomCtxRoom = roomContext?.room;

  // Fetch room empty beds when opening inline Assign Unbedded Worker panel
  useEffect(() => {
    if (!showAssignUnbedded || !roomCtxKtx || !roomCtxDay || !roomCtxRoom) {
      setRoomBedAvail(null);
      return;
    }
    let alive = true;
    setLoadingRoomBeds(true);
    fetchRoomBedAvailability(roomCtxKtx, roomCtxDay, roomCtxRoom)
      .then(avail => {
        if (!alive) return;
        setRoomBedAvail(avail);
        if (avail.emptyBeds.length > 0) {
          setAssignBed(prev => (prev && avail.emptyBeds.includes(prev) ? prev : avail.emptyBeds[0]));
        }
      })
      .catch(() => {
        if (alive) setRoomBedAvail(null);
      })
      .finally(() => {
        if (alive) setLoadingRoomBeds(false);
      });
    return () => {
      alive = false;
    };
  }, [showAssignUnbedded, roomCtxKtx, roomCtxDay, roomCtxRoom]);

  // Active maintenance tickets for current worker's room (for Worker mode)
  const workerRoomTickets = useMemo(() => {
    if (!currentWorker || !currentWorker.phongSo) return [];
    return ticketsSource.filter(
      t =>
        (!currentWorker.ktx || !t.ktx || sameText(t.ktx, currentWorker.ktx)) &&
        (!currentWorker.day || !t.day || sameText(t.day, currentWorker.day)) &&
        sameRoom(t.phong_so, currentWorker.phongSo)
    );
  }, [currentWorker, ticketsSource]);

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
      : activeTarget.type === 'unit'
      ? {
          type: 'unit' as const,
          key: makeUnitWorkspaceKey(activeTarget.unitName),
          unitName: activeTarget.unitName,
          label: activeTarget.unitName,
          sublabel: unitContext
            ? `${unitContext.total} CN · ${unitContext.rooms.length} phòng`
            : activeTarget.sublabel || 'Nhà thầu / Đơn vị',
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

  const handleSaveWorkerMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentWorker || savingMove) return;
    const k = moveKtx.trim();
    const d = moveDay.trim();
    const r = normalizeRoomLabel(moveRoom.trim()) || moveRoom.trim();
    const b = normalizeBedLabel(moveBed.trim()) || moveBed.trim();

    if (!k || !d || !r) {
      toast.error('Vui lòng chọn đầy đủ KTX, Dãy và Phòng.');
      return;
    }
    if (!isAdmin && !canWriteBlock(d, k)) {
      toast.error('Bạn không có quyền chuyển công nhân sang dãy/KTX ngoài phạm vi phụ trách.');
      return;
    }

    setSavingMove(true);
    try {
      const isCrossKtx =
        Boolean((currentWorker.ktx || '').trim()) &&
        !sameText(currentWorker.ktx, k);
      const oldLoc = [currentWorker.ktx, currentWorker.day, currentWorker.phongSo ? `P.${currentWorker.phongSo}` : '', currentWorker.giuong ? `G${currentWorker.giuong}` : '']
        .filter(Boolean)
        .join(' · ') || 'Chưa xếp';
      await updateWorker({
        ...currentWorker,
        ktx: k,
        day: d,
        phongSo: r,
        giuong: b,
        khoaTraCuu: `${k}|${d}|${r}`,
      });
      addLog(
        currentUser?.email || 'system',
        isCrossKtx ? 'CROSS_KTX_TRANSFER' : 'Chuyển phòng',
        `Ngăn kéo 360°${isCrossKtx ? ' (Liên KTX)' : ''}: ${currentWorker.hoVaTen} (${oldLoc} → ${k} · ${d} · P.${r}${b ? ` · G${b}` : ''})`
      );
      toast.success(
        isCrossKtx
          ? `Đã điều chuyển liên KTX ${currentWorker.hoVaTen} sang ${k} · ${d} · P.${r}${b ? ` · G${b}` : ''}`
          : `Đã xếp ${currentWorker.hoVaTen} vào ${d} · P.${r}${b ? ` · G${b}` : ''}`
      );
      setWorkerPanel('none');
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể chuyển phòng/đổi giường.');
    } finally {
      setSavingMove(false);
    }
  };

  const handleSaveWorkerAddress2025 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentWorker || savingAddress) return;
    if (!isAdmin && !canWriteBlock(currentWorker.day, currentWorker.ktx)) {
      toast.error('Bạn không có quyền cập nhật hồ sơ ngoài phạm vi phụ trách.');
      return;
    }
    setSavingAddress(true);
    try {
      await updateWorker({
        ...currentWorker,
        hoKhauMoi: draftHoKhauMoi.trim(),
        diaChiStatus: draftHoKhauMoi.trim()
          ? draftDiaChiStatus || 'da_chuan_hoa_day_du'
          : 'chua_ra_soat',
      });
      addLog(
        currentUser?.email || 'system',
        'Sửa',
        `Ngăn kéo 360° (Địa chỉ 2025): ${currentWorker.hoVaTen} → ${draftHoKhauMoi.trim() || '(trống)'}`
      );
      toast.success(`Đã lưu địa chỉ sau sáp nhập 2025 cho ${currentWorker.hoVaTen}`);
      setWorkerPanel('none');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu địa chỉ 2025.');
    } finally {
      setSavingAddress(false);
    }
  };

  const handleQuickWorkerCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentWorker || submittingCheckout) return;
    if (!isAdmin && !canWriteBlock(currentWorker.day, currentWorker.ktx)) {
      toast.error('Bạn không có quyền thực hiện trả phòng ngoài phạm vi phụ trách.');
      return;
    }
    const issue=departureIssue(true,checkoutReason || null,checkoutDate,checkoutNote,getVNDateString());
    if (!checkoutReason || issue) {toast.error(issue);return;}
    setSubmittingCheckout(true);
    try {
      const actor = currentUser?.name || currentUser?.email || 'Quản lý KTX';
      if(syncV3) {
        await deleteWorkers([currentWorker.id],{reason:checkoutReason,note:checkoutNote,departedDate:checkoutDate,versions:new Map([[currentWorker.id,currentWorker.updatedAt]])});
      } else {
      await recordDepartedWorkers([currentWorker], {
        reason: checkoutReason,
        note: checkoutNote.trim() || undefined,
        departedDate: checkoutDate || getVNDateString(),
        actor,
      });
      await deleteWorker(currentWorker.id);
      }
      addLog(
        currentUser?.email || 'system',
        'CHECKOUT_APPROVED',
        `Ngăn kéo 360°: Trả phòng nhanh ${currentWorker.hoVaTen} (${DEPARTURE_REASON_META[checkoutReason].label}, ngày ${checkoutDate})`
      );
      toast.success(`Đã hoàn tất trả phòng & giải phóng giường cho ${currentWorker.hoVaTen}`);
      await refreshOperations();
      closeInspector();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể hoàn tất trả phòng.');
    } finally {
      setSubmittingCheckout(false);
    }
  };

  const handleQuickMarkResidentTamTru = async (
    e: React.MouseEvent,
    workerId: string,
    workerName: string,
    day: string,
    ktx: string
  ) => {
    e.stopPropagation();
    if (togglingResidentTamTruId) return;
    if (!isAdmin && !canWriteBlock(day, ktx)) {
      toast.error('Bạn không có quyền cập nhật ngoài phạm vi phụ trách.');
      return;
    }
    setTogglingResidentTamTruId(workerId);
    try {
      await updateTamTruStatus(workerId, 'registered');
      addLog(
        currentUser?.email || 'system',
        'Đổi trạng thái tạm trú',
        `Phòng 360°: ${workerName} → Đã đăng ký`
      );
      toast.success(`Đã đánh dấu Đã ĐK tạm trú cho ${workerName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật tạm trú');
    } finally {
      setTogglingResidentTamTruId(null);
    }
  };

  const handleAssignUnbeddedToRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomContext || !assignWorkerId || savingAssign) return;
    const targetWorker = workers.find(w => w.id === assignWorkerId);
    if (!targetWorker) {
      toast.error('Không tìm thấy công nhân đã chọn.');
      return;
    }
    if (!isAdmin && !canWriteBlock(roomContext.day, roomContext.ktx)) {
      toast.error('Bạn không có quyền xếp giường cho phòng ngoài phạm vi phụ trách.');
      return;
    }
    const cleanBed = normalizeBedLabel(assignBed.trim()) || assignBed.trim();
    setSavingAssign(true);
    try {
      await updateWorker({
        ...targetWorker,
        ktx: roomContext.ktx || targetWorker.ktx,
        day: roomContext.day,
        phongSo: roomContext.room,
        giuong: cleanBed,
        khoaTraCuu: `${roomContext.ktx || targetWorker.ktx}|${roomContext.day}|${roomContext.room}`,
      });
      addLog(
        currentUser?.email || 'system',
        'BED_REASSIGN',
        `Phòng 360°: Xếp ${targetWorker.hoVaTen} vào ${roomContext.day} · P.${roomContext.room}${cleanBed ? ` · G${cleanBed}` : ''}`
      );
      toast.success(
        `Đã xếp ${targetWorker.hoVaTen} vào P.${roomContext.room}${cleanBed ? ` · G${cleanBed}` : ''}`
      );
      setAssignWorkerId('');
      setAssignBed('');
      setShowAssignUnbedded(false);
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xếp giường cho công nhân.');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleAdvanceRoomTicket = async (ticketId: string, ticketCode: string, status: 'open' | 'in_progress') => {
    if (processingTicketId || !currentUser) return;
    setProcessingTicketId(ticketId);
    try {
      const actorName = currentUser.name || currentUser.email || 'Quản lý KTX';
      if (status === 'open') {
        await acceptMaintenanceTicket(ticketId, currentUser.id, actorName);
        toast.success(`Đã tiếp nhận phiếu ${ticketCode}`);
      } else {
        await resolveMaintenanceTicket(ticketId, currentUser.id, actorName, 'Đã hoàn tất xử lý từ Ngăn kéo 360°');
        toast.success(`Đã hoàn tất phiếu ${ticketCode}`);
      }
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái phiếu.');
    } finally {
      setProcessingTicketId(null);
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
                  : activeTarget.type === 'unit'
                  ? 'bg-wn/10 border-wn/40 text-wn'
                  : 'bg-okbg/60 border-ok2/40 text-ok'
              }`}
            >
              {activeTarget.type === 'worker' ? (
                (currentWorker?.hoVaTen || activeTarget.label).split(' ').pop()?.charAt(0)?.toUpperCase() || 'W'
              ) : activeTarget.type === 'unit' ? (
                <Briefcase size={18} />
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
                {pinInput.sublabel ||
                  (activeTarget.type === 'worker'
                    ? 'Công nhân lưu trú'
                    : activeTarget.type === 'unit'
                    ? 'Nhà thầu / Đơn vị'
                    : 'Phòng KTX')}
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
          <EditingCollisionBanner peers={otherEditors} />
          {/* ═══════════════ MODE A: WORKER 360° ═══════════════ */}
          {activeTarget.type === 'worker' && (
            currentWorker ? (
              <>
                {(() => {
                  const soNgay = calcSoNgay(currentWorker.ngayVaoKTX, currentWorker.ngayRaKTX);
                  const daysSinceIn = daysSinceVN(currentWorker.ngayVaoKTX || currentWorker.createdAt || '');
                  const isTamTruOk = currentWorker.tamTruStatus === 'registered';
                  const isOverdueTamTru = !isTamTruOk && daysSinceIn !== null && daysSinceIn > policy.tamTruOverdueDays;
                  const bedLabel = currentWorker.giuong
                    ? `G${normalizeBedLabel(currentWorker.giuong) || currentWorker.giuong}`
                    : '';
                  const hasRoom = Boolean(currentWorker.phongSo?.trim());
                  const moveDaysList = moveKtx ? locationCatalog.getDays(moveKtx) : [];
                  const moveRoomsList = moveKtx && moveDay ? locationCatalog.getRooms(moveKtx, moveDay) : [];

                  return (
                    <>
                      {/* Pillar 1 & 2: Lưu trú + Tạm trú (2-Column Grid) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Pillar 1: Vị trí lưu trú */}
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
                                  {[currentWorker.day, `P.${currentWorker.phongSo}`, bedLabel]
                                    .filter(Boolean)
                                    .join(' · ')}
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
                              {!isTechnician && (
                                <button
                                  type="button"
                                  onClick={() => setWorkerPanel(workerPanel === 'move' ? 'none' : 'move')}
                                  className="mt-1 text-[11px] font-bold text-lnk hover:underline cursor-pointer"
                                >
                                  Xếp giường ngay tại đây →
                                </button>
                              )}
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
                              className={`w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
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

                      {/* ── In-Place 360° Action Workbench (Zero Page-Hopping) ── */}
                      {!isTechnician && (
                        <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                          <div className="grid grid-cols-3 divide-x divide-bdr">
                            <button
                              type="button"
                              onClick={() => setWorkerPanel(p => (p === 'move' ? 'none' : 'move'))}
                              className={`min-h-[44px] px-2.5 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                workerPanel === 'move'
                                  ? 'bg-bdg/70 text-lnk'
                                  : 'bg-surf text-tx hover:bg-act'
                              }`}
                            >
                              <ArrowLeftRight size={13} className="shrink-0" />
                              <span className="truncate">{hasRoom ? 'Đổi phòng' : 'Xếp giường'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setWorkerPanel(p => (p === 'address' ? 'none' : 'address'))}
                              className={`min-h-[44px] px-2.5 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                workerPanel === 'address'
                                  ? 'bg-bdg/70 text-lnk'
                                  : 'bg-surf text-tx hover:bg-act'
                              }`}
                            >
                              <MapPin size={13} className="shrink-0" />
                              <span className="truncate">Địa chỉ 2025</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setWorkerPanel(p => (p === 'checkout' ? 'none' : 'checkout'))}
                              className={`min-h-[44px] px-2.5 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                workerPanel === 'checkout'
                                  ? 'bg-dgrbg text-dgr'
                                  : 'bg-surf text-dgr hover:bg-dgrbg/40'
                              }`}
                            >
                              <LogOut size={13} className="shrink-0" />
                              <span className="truncate">Trả phòng</span>
                            </button>
                          </div>

                          {/* Panel 1: Inline Move / Assign Bed */}
                          {workerPanel === 'move' && (
                            <form
                              onSubmit={handleSaveWorkerMove}
                              className="p-3.5 border-t border-bdr bg-act/30 space-y-3"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-bold text-tx">
                                  {hasRoom ? 'Chuyển phòng / Đổi giường trực tiếp' : 'Xếp phòng & giường trực tiếp'}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setWorkerPanel('none')}
                                  className="text-[11px] text-mu hover:text-tx cursor-pointer"
                                >
                                  Đóng
                                </button>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <div>
                                  <label className="text-[10.5px] font-semibold text-mu block mb-1">Khu KTX</label>
                                  <select
                                    value={moveKtx}
                                    onChange={e => {
                                      const nextK = e.target.value;
                                      setMoveKtx(nextK);
                                      const nextDays = locationCatalog.getDays(nextK);
                                      const firstD = nextDays[0] || '';
                                      setMoveDay(firstD);
                                      const nextRooms = firstD ? locationCatalog.getRooms(nextK, firstD) : [];
                                      setMoveRoom(nextRooms[0] || '');
                                      setMoveBed('');
                                    }}
                                    className="w-full min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                                  >
                                    <option value="">-- Chọn KTX --</option>
                                    {locationCatalog.ktxList.map(k => (
                                      <option key={k} value={k}>
                                        {k}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[10.5px] font-semibold text-mu block mb-1">Dãy nhà</label>
                                  <select
                                    value={moveDay}
                                    onChange={e => {
                                      const nextD = e.target.value;
                                      setMoveDay(nextD);
                                      const nextRooms = moveKtx ? locationCatalog.getRooms(moveKtx, nextD) : [];
                                      setMoveRoom(nextRooms[0] || '');
                                      setMoveBed('');
                                    }}
                                    disabled={!moveKtx}
                                    className="w-full min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-pri2 disabled:opacity-50"
                                  >
                                    <option value="">-- Chọn Dãy --</option>
                                    {moveDaysList.map(d => (
                                      <option key={d} value={d}>
                                        {d}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[10.5px] font-semibold text-mu block mb-1">Phòng</label>
                                  <select
                                    value={moveRoom}
                                    onChange={e => {
                                      setMoveRoom(e.target.value);
                                      setMoveBed('');
                                    }}
                                    disabled={!moveDay}
                                    className="w-full min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-pri2 disabled:opacity-50"
                                  >
                                    <option value="">-- Chọn Phòng --</option>
                                    {moveRoomsList.map(r => (
                                      <option key={r} value={r}>
                                        Phòng {r}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              {/* Live Empty Beds Picker */}
                              {moveKtx && moveDay && moveRoom && (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-semibold text-mu">
                                      Chọn giường trống {moveBedAvail ? `(${moveBedAvail.emptyBeds.length}/${moveBedAvail.capacity} trống)` : ''}
                                    </span>
                                    <input
                                      type="text"
                                      value={moveBed}
                                      onChange={e => setMoveBed(e.target.value)}
                                      placeholder="Số giường..."
                                      className="w-24 rounded-lg border border-bdr2 bg-surf px-2 py-1 text-xs font-mono text-tx focus:outline-none focus:border-pri2"
                                    />
                                  </div>
                                  {loadingMoveBeds ? (
                                    <div className="flex items-center gap-1.5 text-[11px] text-mu py-1">
                                      <Loader2 size={12} className="animate-spin" />
                                      <span>Đang kiểm tra giường trống...</span>
                                    </div>
                                  ) : moveBedAvail && moveBedAvail.emptyBeds.length > 0 ? (
                                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                      {moveBedAvail.emptyBeds.map(bedNum => {
                                        const active = normalizeBedLabel(moveBed) === normalizeBedLabel(bedNum);
                                        return (
                                          <button
                                            key={bedNum}
                                            type="button"
                                            onClick={() => setMoveBed(bedNum)}
                                            className={`min-w-[40px] min-h-[34px] px-2 rounded-lg border text-xs font-mono font-bold transition-colors cursor-pointer ${
                                              active
                                                ? 'bg-pri border-pri text-white'
                                                : 'bg-surf border-bdr2 text-tx hover:bg-act'
                                            }`}
                                          >
                                            G{bedNum}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    <p className="text-[11px] text-wn font-medium">
                                      Phòng này hiện không còn giường trống tự động — bạn có thể chọn phòng khác hoặc nhập số giường thủ công.
                                    </p>
                                  )}
                                </div>
                              )}

                              {moveTargetGenderWarning && (
                                <div className="flex items-start gap-2 rounded-lg border border-wn/45 tint-wn px-2.5 py-2 text-[11px] text-wn font-semibold">
                                  <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                                  <span>{moveTargetGenderWarning}</span>
                                </div>
                              )}

                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setWorkerPanel('none')}
                                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-bdr bg-surf text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                                >
                                  Hủy
                                </button>
                                <button
                                  type="submit"
                                  disabled={savingMove || !moveKtx || !moveDay || !moveRoom}
                                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-pri text-white text-xs font-bold hover:opacity-95 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  {savingMove && <Loader2 size={12} className="animate-spin" />}
                                  <span>Lưu vị trí &amp; đồng bộ giường</span>
                                </button>
                              </div>
                            </form>
                          )}

                          {/* Panel 2: Inline 2025 Parallel Address Assistant */}
                          {workerPanel === 'address' && (
                            <form
                              onSubmit={handleSaveWorkerAddress2025}
                              className="p-3.5 border-t border-bdr bg-act/30 space-y-2.5"
                            >
                              <div className="text-[11px] text-mu">
                                Địa chỉ gốc trên CCCD:{' '}
                                <strong className="text-tx">{currentWorker.hoKhauTinh || 'Chưa có'}</strong>
                              </div>
                              <ParallelAddressAssistant
                                compact
                                oldAddress={currentWorker.hoKhauTinh || ''}
                                newAddress={draftHoKhauMoi}
                                onNewAddressChange={(val, status) => {
                                  setDraftHoKhauMoi(val);
                                  if (status) setDraftDiaChiStatus(status);
                                }}
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setWorkerPanel('none')}
                                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-bdr bg-surf text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                                >
                                  Hủy
                                </button>
                                <button
                                  type="submit"
                                  disabled={savingAddress}
                                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-pri text-white text-xs font-bold hover:opacity-95 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  {savingAddress && <Loader2 size={12} className="animate-spin" />}
                                  <span>Lưu địa chỉ 2025</span>
                                </button>
                              </div>
                            </form>
                          )}

                          {/* Panel 3: Inline Quick Check-out */}
                          {workerPanel === 'checkout' && (
                            <form
                              onSubmit={handleQuickWorkerCheckout}
                              className="p-3.5 border-t border-bdr bg-dgrbg/25 space-y-2.5"
                            >
                              <p className="text-xs font-bold text-dgr">
                                Xác nhận trả phòng &amp; giải phóng giường cho {currentWorker.hoVaTen}
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="text-[10.5px] font-semibold text-mu block mb-1">Lý do rời KTX</label>
                                  <select
                                    value={checkoutReason}
                                    onChange={e => setCheckoutReason(e.target.value as DepartureReason)}
                                    className="w-full min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-dgr"
                                  >
                                    <option value="">Chọn lý do rời KTX</option>
                                    {(Object.keys(DEPARTURE_REASON_META) as DepartureReason[]).map(r => (
                                      <option key={r} value={r}>
                                        {DEPARTURE_REASON_META[r].label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="text-[10.5px] font-semibold text-mu block mb-1">Ngày rời KTX</label>
                                  <input
                                    type="date"
                                    value={checkoutDate}
                                    onChange={e => setCheckoutDate(e.target.value)}
                                    className="w-full min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-mono text-tx focus:outline-none focus:border-dgr"
                                  />
                                </div>
                              </div>
                              <input
                                type="text"
                                value={checkoutNote}
                                onChange={e => setCheckoutNote(e.target.value)}
                                placeholder="Ghi chú bàn giao chìa khóa / tài sản (không bắt buộc)..."
                                className="w-full min-h-[38px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs text-tx focus:outline-none focus:border-dgr"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setWorkerPanel('none')}
                                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-bdr bg-surf text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                                >
                                  Hủy
                                </button>
                                <button
                                  type="submit"
                                  disabled={submittingCheckout}
                                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-dgr text-white text-xs font-bold hover:opacity-95 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  {submittingCheckout && <Loader2 size={12} className="animate-spin" />}
                                  <span>Hoàn tất trả phòng</span>
                                </button>
                              </div>
                            </form>
                          )}
                        </section>
                      )}

                      {/* Identity & Full CCCD Strip */}
                      <section className="rounded-xl border border-bdr bg-surf p-3.5 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-mu">
                          <User size={13} className="text-lnk" />
                          <span>Thông tin nhân sự &amp; CCCD</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                          <div>
                            <p className="text-[10.5px] text-mu">Mã NV / Đơn vị</p>
                            <div className="font-bold text-tx font-mono tabular-nums mt-0.5 truncate flex items-center gap-1 flex-wrap">
                              <span>{currentWorker.maNV || '—'}</span>
                              {currentWorker.donVi && (
                                <>
                                  <span className="text-mu">·</span>
                                  <button
                                    type="button"
                                    onClick={() => openUnit360(currentWorker.donVi!)}
                                    className="text-lnk hover:underline font-sans font-bold cursor-pointer truncate max-w-[140px]"
                                    title={`Mở hồ sơ 360° đơn vị ${currentWorker.donVi}`}
                                  >
                                    {currentWorker.donVi}
                                  </button>
                                </>
                              )}
                              {currentWorker.tieuDoan && (
                                <span className="text-mu font-sans text-[11px]">· TD {currentWorker.tieuDoan}</span>
                              )}
                            </div>
                          </div>
                          <div>
                            <p className="text-[10.5px] text-mu">Số điện thoại</p>
                            <div className="flex items-center gap-1 mt-0.5">
                              {currentWorker.soDienThoai ? (
                                <>
                                  <a
                                    href={`tel:${currentWorker.soDienThoai.replace(/\s+/g, '')}`}
                                    className="font-bold text-lnk font-mono tabular-nums hover:underline"
                                  >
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
                                  <div className="flex items-center gap-2">
                                    {!isTechnician && (
                                      <button
                                        type="button"
                                        onClick={() => setWorkerPanel('address')}
                                        className="text-[10.5px] font-bold text-lnk hover:underline cursor-pointer"
                                      >
                                        Chuẩn hóa nhanh
                                      </button>
                                    )}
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

                      {/* Pillar 5: Dòng thời gian hoạt động hợp nhất (Unified Activity Timeline) */}
                      <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                        <div className="px-3.5 py-2.5 border-b border-bdr flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                            <History size={13} className="text-lnk" />
                            Dòng thời gian hồ sơ
                          </span>
                          <span className="text-[10.5px] text-mu font-mono tabular-nums">
                            {soNgay > 0 ? `${soNgay} ngày lưu trú` : 'Mới nhập KTX'}
                          </span>
                        </div>
                        <div className="p-3.5 space-y-2.5 text-xs">
                          <div className="flex items-start gap-2.5">
                            <span className="w-2 h-2 rounded-full bg-ok mt-1.5 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-tx">
                                Nhập KTX {currentWorker.ktx || ''}{hasRoom ? ` · ${currentWorker.day} · P.${currentWorker.phongSo}` : ''}
                              </p>
                              <p className="text-[11px] text-mu font-mono tabular-nums">
                                {currentWorker.ngayVaoKTX || 'Chưa ghi nhận ngày vào'}
                                {isTamTruOk ? ' · Đã ĐK tạm trú' : ' · Chưa ĐK tạm trú'}
                              </p>
                            </div>
                          </div>
                          {disciplines.slice(0, 3).map(rec => (
                            <div key={`tl-d-${rec.id}`} className="flex items-start gap-2.5">
                              <span className="w-2 h-2 rounded-full bg-dgr mt-1.5 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-tx truncate">Biên bản: {rec.title}</p>
                                <p className="text-[11px] text-mu font-mono tabular-nums">
                                  {rec.incident_date} · {DISCIPLINE_SEVERITY_META[rec.severity]?.label || rec.severity}
                                </p>
                              </div>
                            </div>
                          ))}
                          {workerRoomTickets.slice(0, 2).map(t => (
                            <div key={`tl-t-${t.id}`} className="flex items-start gap-2.5">
                              <span className="w-2 h-2 rounded-full bg-wn mt-1.5 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-tx truncate">
                                  Bảo trì {t.ticket_code}: {getTicketCategoryShortLabel(t.category)}
                                </p>
                                <p className="text-[11px] text-mu truncate">{t.description}</p>
                              </div>
                            </div>
                          ))}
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
                        roomContext.capacity > 0
                          ? Math.round((roomContext.residents.length / roomContext.capacity) * 100)
                          : 0
                      )}%`,
                    }}
                  />
                </div>

                {roomContext.fac && (
                  <div className="pt-2 border-t border-bdr flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-mu font-tabular">
                    <span>
                      Giường tầng: <strong className="text-tx">{roomContext.fac.so_bo_giuong ?? Math.ceil((roomContext.fac.giuong || 0) / 2)}</strong>
                    </span>
                    <span>
                      · Tủ cá nhân: <strong className="text-tx">{roomContext.fac.tu || 0}</strong>
                    </span>
                    <span>
                      · Điều hòa: <strong className="text-tx">{roomContext.fac.dieu_hoa || 0}</strong>
                    </span>
                    <span>
                      · Quạt: <strong className="text-tx">{roomContext.fac.quat || 0}</strong>
                    </span>
                    {roomContext.fac.ghi_chu && (
                      <span className="w-full text-wn font-semibold mt-0.5">Ghi chú: {roomContext.fac.ghi_chu}</span>
                    )}
                  </div>
                )}
              </section>

              {/* Pillar 2: Maintenance Tickets + Inline Quick Report & Status Advance */}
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
                    <p className="text-xs text-ok font-medium">
                      Thiết bị phòng đang vận hành bình thường, không có phiếu tồn.
                    </p>
                  ) : (
                    <div className="divide-y divide-bdr -my-1">
                      {roomContext.tickets.map(t => (
                        <div key={t.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-tx">
                              <span className="font-mono text-mu mr-1.5">{t.ticket_code}</span>
                              {getTicketCategoryShortLabel(t.category)}
                            </p>
                            <p className="text-[11px] text-mu mt-0.5 line-clamp-2">{t.description}</p>
                          </div>
                          {(t.status === 'open' || t.status === 'in_progress') && (
                            <button
                              type="button"
                              disabled={processingTicketId === t.id}
                              onClick={() =>
                                void handleAdvanceRoomTicket(t.id, t.ticket_code, t.status as 'open' | 'in_progress')
                              }
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-bold shrink-0 inline-flex items-center gap-1 cursor-pointer ${
                                t.status === 'open'
                                  ? 'border-pri2/40 bg-bdg/60 text-lnk hover:bg-bdg'
                                  : 'border-ok2/45 bg-okbg/40 text-ok hover:bg-okbg/70'
                              }`}
                            >
                              {processingTicketId === t.id && <Loader2 size={11} className="animate-spin" />}
                              <span>{t.status === 'open' ? 'Tiếp nhận' : 'Hoàn tất'}</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Pillar 3: Room Residents + Inline Assign Unbedded Worker + 1-Tap Tam Tru */}
              <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                <div className="px-4 py-2.5 border-b border-bdr flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Users size={13} className="text-lnk" />
                    Cư dân trong phòng ({roomContext.residents.length})
                  </span>
                  {!isTechnician && (
                    <button
                      type="button"
                      onClick={() => setShowAssignUnbedded(v => !v)}
                      className="inline-flex items-center gap-1 text-xs font-bold text-lnk hover:underline cursor-pointer"
                    >
                      <UserPlus size={13} />
                      <span>{showAssignUnbedded ? 'Đóng' : 'Xếp CN chưa giường'}</span>
                    </button>
                  )}
                </div>

                {showAssignUnbedded && !isTechnician && (
                  <form
                    onSubmit={handleAssignUnbeddedToRoom}
                    className="p-3.5 bg-act/35 border-b border-bdr space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-tx">
                        Xếp công nhân chưa có giường vào P.{roomContext.room}
                      </p>
                      <span className="text-[11px] text-mu font-tabular">
                        {unbeddedCandidates.length} CN chờ giường
                      </span>
                    </div>

                    <input
                      type="text"
                      value={assignSearch}
                      onChange={e => setAssignSearch(e.target.value)}
                      placeholder="Lọc theo tên, Mã NV, CCCD..."
                      className="w-full min-h-[38px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs text-tx focus:outline-none focus:border-pri2"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={assignWorkerId}
                        onChange={e => setAssignWorkerId(e.target.value)}
                        className="sm:col-span-2 min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                      >
                        <option value="">-- Chọn công nhân chưa giường --</option>
                        {unbeddedCandidates.slice(0, 60).map(w => (
                          <option key={w.id} value={w.id}>
                            {w.hoVaTen} ({w.gioiTinh || '?'}){w.maNV ? ` · #${w.maNV}` : ''}
                          </option>
                        ))}
                      </select>
                      <select
                        value={assignBed}
                        onChange={e => setAssignBed(e.target.value)}
                        disabled={loadingRoomBeds}
                        className="min-h-[40px] rounded-lg border border-bdr2 bg-surf px-2.5 py-1.5 text-xs font-mono font-bold text-tx focus:outline-none focus:border-pri2"
                      >
                        <option value="">
                          {loadingRoomBeds
                            ? 'Đang tải giường...'
                            : roomBedAvail && roomBedAvail.emptyBeds.length > 0
                            ? '-- Chọn giường --'
                            : 'Chưa gắn số giường'}
                        </option>
                        {(roomBedAvail?.emptyBeds || []).map(b => (
                          <option key={b} value={b}>
                            Giường {b}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAssignUnbedded(false)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-bdr bg-surf text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        disabled={!assignWorkerId || savingAssign}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-pri text-white text-xs font-bold hover:opacity-95 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {savingAssign && <Loader2 size={12} className="animate-spin" />}
                        <span>Xếp vào phòng</span>
                      </button>
                    </div>
                  </form>
                )}

                {roomContext.residents.length === 0 ? (
                  <p className="p-4 text-xs text-mu">Phòng đang trống (0 công nhân).</p>
                ) : (
                  <div className="divide-y divide-bdr">
                    {roomContext.residents.map(res => {
                      const bed = res.giuong ? `G${normalizeBedLabel(res.giuong) || res.giuong}` : 'Chưa giường';
                      const missingCccd = !res.cccd?.trim();
                      const unreg = res.tamTruStatus !== 'registered';
                      return (
                        <div
                          key={res.id}
                          className="group px-4 py-2.5 hover:bg-act/60 transition-colors flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openWorker360(res.id, {
                                label: res.hoVaTen,
                                sublabel: [res.maNV, `P.${roomContext.room}`, bed].filter(Boolean).join(' · '),
                              })
                            }
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[11px] font-mono tabular-nums font-bold text-lnk shrink-0">
                                {bed}
                              </span>
                              <span className="text-xs font-bold text-tx truncate group-hover:text-lnk">
                                {res.hoVaTen}
                              </span>
                            </div>
                            <p className="text-[11px] text-mu truncate mt-0.5 font-tabular">
                              {[res.maNV || null, res.soDienThoai || null, res.toTruong || null]
                                .filter(Boolean)
                                .join(' · ') || '—'}
                            </p>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            {missingCccd && <span className="text-[10.5px] font-bold text-dgr">Thiếu CCCD</span>}
                            {unreg && !isTechnician ? (
                              <button
                                type="button"
                                disabled={togglingResidentTamTruId === res.id}
                                onClick={e =>
                                  void handleQuickMarkResidentTamTru(e, res.id, res.hoVaTen, res.day, res.ktx)
                                }
                                title="Bấm để đánh dấu Đã đăng ký tạm trú"
                                className="min-h-[30px] px-2 py-0.5 rounded-lg border border-wn/45 tint-wn hover:bg-okbg/50 hover:text-ok hover:border-ok2/50 text-[10.5px] font-bold text-wn inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                {togglingResidentTamTruId === res.id ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : (
                                  <Check size={10} />
                                )}
                                <span>Chốt ĐK</span>
                              </button>
                            ) : unreg ? (
                              <span className="text-[10.5px] font-bold text-wn">Chưa ĐK</span>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                openWorker360(res.id, {
                                  label: res.hoVaTen,
                                  sublabel: [res.maNV, `P.${roomContext.room}`, bed].filter(Boolean).join(' · '),
                                })
                              }
                              aria-label={`Mở hồ sơ 360 độ của ${res.hoVaTen}`}
                              className="p-1 text-mu hover:text-lnk cursor-pointer"
                            >
                              <ArrowUpRight size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}

          {/* ═══════════════ MODE C: UNIT / CONTRACTOR 360° ═══════════════ */}
          {activeTarget.type === 'unit' && unitContext && (
            <>
              <section className="rounded-xl border border-bdr bg-surf p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-mu">
                      Tổng quân số đơn vị / nhà thầu
                    </p>
                    <div className="flex items-baseline gap-2 mt-1 font-mono tabular-nums">
                      <span className="text-2xl font-extrabold text-tx">{unitContext.total}</span>
                      <span className="text-xs text-mu">công nhân đang ở KTX</span>
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <p className="text-[11px] text-mu">Tạm trú hoàn tất</p>
                    <p className={`text-lg font-extrabold ${unitContext.tamTruPercent >= 90 ? 'text-ok' : 'text-wn'}`}>
                      {unitContext.tamTruPercent}%
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mu border-t border-bdr pt-2.5 font-tabular">
                  <span>
                    Phân bổ <strong className="text-tx font-mono">{unitContext.rooms.length}</strong> phòng
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Nam <strong className="text-tx font-mono">{unitContext.male}</strong> / Nữ <strong className="text-tx font-mono">{unitContext.female}</strong>
                  </span>
                  {unitContext.unbedded > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-wn font-semibold">
                        <strong className="font-mono">{unitContext.unbedded}</strong> chưa gắn giường
                      </span>
                    </>
                  )}
                </div>

                {unitContext.leaders.length > 0 && (
                  <div className="border-t border-bdr pt-2.5 text-xs">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-mu mb-1.5">
                      Tổ trưởng phụ trách ({unitContext.leaders.length})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {unitContext.leaders.slice(0, 8).map(l => (
                        <span
                          key={l.name}
                          className="text-xs text-tx bg-act/70 border border-bdr rounded-lg px-2 py-1 font-medium"
                        >
                          {l.name} <span className="font-mono text-mu">({l.count})</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Rooms occupied by this contractor */}
              <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-bdr flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Building2 size={13} className="text-ok" />
                    Phân bổ phòng ({unitContext.rooms.length})
                  </span>
                  <span className="text-[10.5px] text-ic">Bấm để mở Phòng 360°</span>
                </div>
                {unitContext.rooms.length === 0 ? (
                  <p className="p-4 text-xs text-mu">Chưa có công nhân nào được gán phòng.</p>
                ) : (
                  <div className="p-3 flex flex-wrap gap-2">
                    {unitContext.rooms.slice(0, 30).map(r => (
                      <button
                        key={`${r.ktx}-${r.day}-${r.room}`}
                        type="button"
                        onClick={() => openRoom360(r.ktx, r.day, r.room)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-act/60 hover:bg-act border border-bdr text-xs font-semibold text-tx transition-colors cursor-pointer"
                      >
                        <span>{r.day ? `${r.day} · ` : ''}P.{r.room}</span>
                        <span className="font-mono tabular-nums text-[11px] text-lnk font-bold">{r.count}</span>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* Members list */}
              <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-bdr flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Users size={13} className="text-lnk" />
                    Danh sách công nhân ({unitContext.members.length})
                  </span>
                </div>
                <div className="divide-y divide-bdr max-h-80 overflow-y-auto scrollbar-thin">
                  {unitContext.members.slice(0, 60).map(w => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => openWorker360(w.id, { label: w.hoVaTen })}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-act/60 text-left transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-tx truncate">{w.hoVaTen}</p>
                        <p className="text-[11px] text-mu truncate font-tabular">
                          {[w.maNV, w.day, w.phongSo ? `P.${w.phongSo}` : 'Chưa phòng', w.giuong ? `G${w.giuong}` : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <span className={`text-[11px] font-semibold shrink-0 ${w.tamTruStatus === 'registered' ? 'text-ok' : 'text-wn'}`}>
                        {w.tamTruStatus === 'registered' ? 'Tạm trú OK' : 'Chưa ĐK'}
                      </span>
                    </button>
                  ))}
                  {unitContext.members.length > 60 && (
                    <p className="px-3.5 py-2 text-[11px] text-mu text-center">
                      Hiển thị 60/{unitContext.members.length} người. Bấm &quot;Mở danh sách lọc&quot; bên dưới để xem toàn bộ.
                    </p>
                  )}
                </div>
              </section>
            </>
          )}
        </div>

        {/* ── Drawer Footer: Contextual Cross-Module Actions ── */}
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
                  <span>Hồ sơ đầy đủ</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    printWorkerProfileA4({
                      worker: currentWorker,
                      printedBy: currentUser?.name || currentUser?.email || '',
                    })
                  }
                  title="In phiếu hồ sơ lưu trú A4 có chữ ký xác nhận"
                  className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                >
                  <Printer size={13} className="text-lnk" />
                  <span>In phiếu</span>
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
          ) : unitContext ? (
            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
              <button
                type="button"
                onClick={() => {
                  closeInspector();
                  router.push(`/worker-management?search=${encodeURIComponent(unitContext.unitName)}`);
                }}
                className="flex-1 sm:flex-none min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-xl bg-pri text-white text-xs font-bold hover:opacity-95 cursor-pointer whitespace-nowrap"
              >
                <Users size={13} />
                <span>Mở danh sách lọc đơn vị</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  closeInspector();
                  router.push('/worker-management?tab=teams');
                }}
                className="min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
              >
                <Briefcase size={13} className="text-lnk" />
                <span>Tổ đội &amp; Zalo</span>
              </button>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
