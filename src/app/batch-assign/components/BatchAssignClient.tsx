'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  LayoutGrid,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Table2,
  Target,
  Undo2,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useWorkers } from '@/context/WorkerContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useOperations } from '@/context/OperationsContext';
import { compareKtxNames, naturalSortCompare, removeAccents, Worker } from '@/data/workers';
import {
  FacilityItem,
  fetchFacilitiesList,
  formatRoomDisplay,
  normalizeRoomLabel,
} from '@/lib/facilityCapacity';
import {
  fetchRoomLabelsAuthoritative,
  getRoomGenderInfo,
  loadSavedRoomGenderMap,
} from '@/lib/roomGender';
import {
  BatchAssignmentPlanItem,
  fetchRoomAllocationConstraints,
  formatBatchPlanForZalo,
  hasFacilityIssueNote,
  planBatchSmartAssignments,
  toRoomGenderBucket,
} from '@/lib/smartRoomAssign';
import {
  buildRoomLockKey,
  extractLockedRoomKeySet,
  fetchRoomLocks,
  loadLocalRoomLocks,
  RoomLockMap,
} from '@/lib/roomLocks';
import { releaseBedsForWorkers, syncBedForWorkerSave } from '@/lib/bedSync';
import { createClient } from '@/lib/supabase/client';
import { daysSinceVN, getVNDateString } from '@/lib/vnDate';
import { exportToExcel } from '@/lib/exportExcel';
import { printDoorRosterSheets, type DoorRosterRoomPayload } from '@/lib/doorRosterPrint';
import GroupExcelIntakeModal from './GroupExcelIntakeModal';

type SourcePreset = 'unbedded' | 'by_unit' | 'recent_7d' | 'all';
type PackingStrategy = 'cohesion' | 'empty_first';
type TargetMode = 'auto' | 'direct_rooms';

interface DirectRoomSelection {
  key: string;
  ktx: string;
  day: string;
  room: string;
}

interface CommittedUndoEntry {
  workerId: string;
  workerName: string;
  maNV: string;
  prevKtx: string;
  prevDay: string;
  prevRoom: string;
  prevBed: string;
}

interface LastCommittedBatch {
  committedAt: string;
  roomCount: number;
  rooms: Array<{ ktx: string; day: string; room: string }>;
  entries: CommittedUndoEntry[];
}

export interface BatchAssignClientProps {
  embedded?: boolean;
  externalRoomLocks?: RoomLockMap;
  initialOpenIntake?: boolean;
  onCommitted?: () => void;
}

function isWorkerActive(w: Worker): boolean {
  if (w.ngayRaKTX && w.ngayRaKTX.trim() !== '') return false;
  if (w.ghiChu?.includes('[Đã Check-out') || w.ghiChu?.includes('[CHECKOUT]')) return false;
  return true;
}

function isWorkerUnbedded(w: Worker): boolean {
  return !(w.day || '').trim() || !(w.phongSo || '').trim() || !(w.giuong || '').trim();
}

export default function BatchAssignClient({
  embedded = false,
  externalRoomLocks,
  initialOpenIntake = false,
  onCommitted,
}: BatchAssignClientProps = {}) {
  const { workers, loading: workersLoading, refreshWorkers, importWorkers } = useWorkers();
  const { currentUser, isAdmin, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { selectedKtxScope } = useOperations();

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [roomGenderMap, setRoomGenderMap] = useState<Record<string, 'male' | 'female' | 'auto'>>(
    () => loadSavedRoomGenderMap()
  );
  const [internalRoomLocks, setInternalRoomLocks] = useState<RoomLockMap>(() => loadLocalRoomLocks());
  const [blockedBedsByRoom, setBlockedBedsByRoom] = useState<Map<string, Set<string>>>(() => new Map());
  const [metaLoading, setMetaLoading] = useState(true);

  const effectiveRoomLocks = externalRoomLocks ?? internalRoomLocks;
  const lockedRoomKeys = useMemo(
    () => extractLockedRoomKeySet(effectiveRoomLocks),
    [effectiveRoomLocks]
  );

  // Step 1: Source & Selection state
  const [sourcePreset, setSourcePreset] = useState<SourcePreset>('unbedded');
  const [searchQuery, setSearchQuery] = useState('');
  const [genderFilter, setGenderFilter] = useState<'all' | 'male' | 'female'>('all');
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [initializedSelection, setInitializedSelection] = useState(false);

  // Step 2: Simplified 2-Mode Target Selection (Auto Smart vs Direct Target Rooms)
  const [targetMode, setTargetMode] = useState<TargetMode>('auto');
  const [targetKtx, setTargetKtx] = useState<string>(() =>
    selectedKtxScope && selectedKtxScope !== 'all' ? selectedKtxScope : 'all'
  );
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [packingStrategy, setPackingStrategy] = useState<PackingStrategy>('cohesion');
  const [strictAvoidIssues, setStrictAvoidIssues] = useState<boolean>(true);
  const [keepExistingRoom, setKeepExistingRoom] = useState<boolean>(true);
  const [directRooms, setDirectRooms] = useState<DirectRoomSelection[]>([]);
  const [directDayFilter, setDirectDayFilter] = useState<string>('ALL');
  const [previewMode, setPreviewMode] = useState<'rooms' | 'table'>('rooms');

  // Sync with GlobalTopBar KTX scope and clear stale day/room picks on campus switch
  useEffect(() => {
    const nextKtx = selectedKtxScope && selectedKtxScope !== 'all' ? selectedKtxScope : 'all';
    setTargetKtx(nextKtx);
    setSelectedDays([]);
    setDirectRooms([]);
    setDirectDayFilter('ALL');
  }, [selectedKtxScope]);

  // Step 3: Manual per-worker overrides, commit & 1-click Undo state
  const [manualOverrides, setManualOverrides] = useState<
    Record<string, { ktx: string; day: string; room: string }>
  >({});
  const [committing, setCommitting] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [commitProgress, setCommitProgress] = useState('');
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [lastCommittedBatch, setLastCommittedBatch] = useState<LastCommittedBatch | null>(null);
  const [showIntakeModal, setShowIntakeModal] = useState<boolean>(Boolean(initialOpenIntake));
  const [printingRosters, setPrintingRosters] = useState<boolean>(false);

  const loadMetadata = useCallback(async () => {
    setMetaLoading(true);
    try {
      const [facList, genderMap, locksMap, constraints] = await Promise.all([
        fetchFacilitiesList(),
        fetchRoomLabelsAuthoritative(),
        externalRoomLocks ? Promise.resolve(externalRoomLocks) : fetchRoomLocks(),
        fetchRoomAllocationConstraints(),
      ]);
      setFacilities(facList);
      setRoomGenderMap(genderMap?.data || {});
      setBlockedBedsByRoom(constraints.blockedBedsByRoom);
      if (!externalRoomLocks) {
        setInternalRoomLocks(locksMap);
      }
    } catch (err) {
      console.warn('[batch-assign] loadMetadata error:', err);
    } finally {
      setMetaLoading(false);
    }
  }, [externalRoomLocks]);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  // Writable accommodation facilities scoped to RBAC
  const writableFacilities = useMemo(() => {
    return facilities.filter(f => {
      if ((f.room_type || 'accommodation') !== 'accommodation') return false;
      if (f.is_visible === false) return false;
      if (!f.ktx?.trim() || !f.day?.trim() || !f.phong_khu_vuc?.trim()) return false;
      if (!isAdmin && !canWriteBlock(f.day, f.ktx)) return false;
      return Number(f.giuong || 0) > 0;
    });
  }, [facilities, isAdmin, canWriteBlock]);

  const ktxOptions = useMemo(() => {
    const set = new Set<string>();
    writableFacilities.forEach(f => set.add(f.ktx.trim()));
    return Array.from(set).sort(compareKtxNames);
  }, [writableFacilities]);

  const dayOptions = useMemo(() => {
    const set = new Set<string>();
    writableFacilities.forEach(f => {
      if (targetKtx !== 'all' && f.ktx.trim() !== targetKtx) return;
      set.add(f.day.trim());
    });
    return Array.from(set).sort(naturalSortCompare);
  }, [writableFacilities, targetKtx]);

  // Active workers in writable scope (when isolated to 1 KTX, keep workers in that KTX + unassigned newcomers with empty KTX)
  const activeWritableWorkers = useMemo(() => {
    const scopeLower = (selectedKtxScope || 'all').trim().toLowerCase();
    return workers.filter(w => {
      if (!isWorkerActive(w)) return false;
      if (!isAdmin && w.day && !canWriteBlock(w.day, w.ktx)) return false;
      if (scopeLower !== 'all' && scopeLower !== '') {
        const wKtx = (w.ktx || '').trim().toLowerCase();
        if (wKtx && wKtx !== scopeLower) return false;
      }
      return true;
    });
  }, [workers, isAdmin, canWriteBlock, selectedKtxScope]);

  // Auto-select unbedded workers on first load
  useEffect(() => {
    if (initializedSelection || workersLoading) return;
    const unbedded = activeWritableWorkers.filter(isWorkerUnbedded);
    if (unbedded.length > 0) {
      setSelectedIds(new Set(unbedded.slice(0, 60).map(w => w.id)));
    }
    setInitializedSelection(true);
  }, [activeWritableWorkers, initializedSelection, workersLoading]);

  const presetCounts = useMemo(() => {
    let unbedded = 0;
    let recent7d = 0;
    activeWritableWorkers.forEach(w => {
      if (isWorkerUnbedded(w)) unbedded++;
      const days = daysSinceVN(w.ngayVaoKTX);
      if (days !== null && days >= 0 && days <= 7) recent7d++;
    });
    return {
      unbedded,
      recent7d,
      all: activeWritableWorkers.length,
    };
  }, [activeWritableWorkers]);

  const unitOptions = useMemo(() => {
    const map = new Map<string, { total: number; unbedded: number }>();
    activeWritableWorkers.forEach(w => {
      const u = (w.donVi || 'Chưa rõ đơn vị').trim();
      const cur = map.get(u) || { total: 0, unbedded: 0 };
      cur.total++;
      if (isWorkerUnbedded(w)) cur.unbedded++;
      map.set(u, cur);
    });
    return Array.from(map.entries())
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => b.total - a.total);
  }, [activeWritableWorkers]);

  const filteredCandidates = useMemo(() => {
    const q = removeAccents(searchQuery.trim()).toLowerCase();
    return activeWritableWorkers
      .filter(w => {
        if (sourcePreset === 'unbedded' && !isWorkerUnbedded(w)) return false;
        if (sourcePreset === 'recent_7d') {
          const days = daysSinceVN(w.ngayVaoKTX);
          if (days === null || days < 0 || days > 7) return false;
        }
        if (genderFilter !== 'all') {
          const g = toRoomGenderBucket(w.gioiTinh);
          if (g !== genderFilter) return false;
        }
        if (unitFilter !== 'all') {
          const u = (w.donVi || 'Chưa rõ đơn vị').trim();
          if (u !== unitFilter) return false;
        }
        if (q) {
          const hay = removeAccents(
            `${w.hoVaTen} ${w.maNV} ${w.cccd} ${w.donVi} ${w.tieuDoan} ${w.toTruong} ${w.day} ${w.phongSo}`
          ).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aUnb = isWorkerUnbedded(a) ? 0 : 1;
        const bUnb = isWorkerUnbedded(b) ? 0 : 1;
        if (aUnb !== bUnb) return aUnb - bUnb;
        const uCmp = (a.donVi || '').localeCompare(b.donVi || '', 'vi');
        if (uCmp !== 0) return uCmp;
        return (a.hoVaTen || '').localeCompare(b.hoVaTen || '', 'vi');
      });
  }, [activeWritableWorkers, sourcePreset, genderFilter, unitFilter, searchQuery]);

  const selectedWorkers = useMemo(
    () => activeWritableWorkers.filter(w => selectedIds.has(w.id)),
    [activeWritableWorkers, selectedIds]
  );

  // Baseline room availability (excluding selected workers currently being reassigned)
  const roomBaselineMap = useMemo(() => {
    const selectedSet = new Set(selectedWorkers.map(w => w.id));
    const map = new Map<
      string,
      {
        key: string;
        ktx: string;
        day: string;
        room: string;
        capacity: number;
        existingCount: number;
        freeSlots: number;
        gender: 'male' | 'female' | 'empty' | 'mixed';
        hasIssue: boolean;
        isLocked: boolean;
      }
    >();

    const existingByRoom = new Map<string, Worker[]>();
    workers.forEach(w => {
      if (!isWorkerActive(w) || selectedSet.has(w.id)) return;
      const k = (w.ktx || '').trim();
      const d = (w.day || '').trim();
      const r = normalizeRoomLabel(w.phongSo || '');
      if (!k || !d || !r) return;
      const key = `${k}||${d}||${r}`;
      const list = existingByRoom.get(key) || [];
      list.push(w);
      existingByRoom.set(key, list);
    });

    writableFacilities.forEach(f => {
      const k = f.ktx.trim();
      const d = f.day.trim();
      const r = normalizeRoomLabel(f.phong_khu_vuc);
      if (!k || !d || !r) return;
      const key = `${k}||${d}||${r}`;
      const rawKey = `${k}||${d}||${f.phong_khu_vuc.trim()}`;
      const existing = existingByRoom.get(key) || [];
      const adminG = roomGenderMap[rawKey] || roomGenderMap[key];
      const gInfo = getRoomGenderInfo(
        existing,
        adminG === 'male' ? 'Nam' : adminG === 'female' ? 'Nữ' : null
      );
      const cap = Math.max(0, Math.floor(Number(f.giuong || 0)));
      const blockedSet = blockedBedsByRoom.get(key);
      const blockedCount = blockedSet ? blockedSet.size : 0;
      const isLocked = lockedRoomKeys.has(buildRoomLockKey(k, d, r)) || lockedRoomKeys.has(rawKey);
      map.set(key, {
        key,
        ktx: k,
        day: d,
        room: r,
        capacity: cap,
        existingCount: existing.length,
        freeSlots: Math.max(0, cap - existing.length - blockedCount),
        gender: gInfo.gender,
        hasIssue: hasFacilityIssueNote(f.ghi_chu),
        isLocked,
      });
    });

    return map;
  }, [workers, selectedWorkers, writableFacilities, roomGenderMap, lockedRoomKeys, blockedBedsByRoom]);

  // Direct room picker list
  const directRoomPickerList = useMemo(() => {
    return Array.from(roomBaselineMap.values())
      .filter(r => {
        if (targetKtx !== 'all' && r.ktx !== targetKtx) return false;
        if (directDayFilter !== 'ALL' && r.day !== directDayFilter) return false;
        return r.freeSlots > 0 && !r.isLocked;
      })
      .sort((a, b) => {
        const dCmp = naturalSortCompare(a.day, b.day);
        if (dCmp !== 0) return dCmp;
        return naturalSortCompare(a.room, b.room);
      });
  }, [roomBaselineMap, targetKtx, directDayFilter]);

  const directRoomsTotalSlots = useMemo(() => {
    return directRooms.reduce((sum, sel) => sum + (roomBaselineMap.get(sel.key)?.freeSlots || 0), 0);
  }, [directRooms, roomBaselineMap]);

  // Live Smart / Direct Batch Plan
  const plan: BatchAssignmentPlanItem[] = useMemo(() => {
    if (selectedWorkers.length === 0 || writableFacilities.length === 0) return [];
    const allowedDays = selectedDays.length > 0 ? selectedDays : undefined;

    return planBatchSmartAssignments(
      selectedWorkers.map(w => ({
        id: w.id,
        hoVaTen: w.hoVaTen,
        maNV: w.maNV,
        gioiTinh: w.gioiTinh,
        donVi: w.donVi,
        tieuDoan: w.tieuDoan,
        toTruong: w.toTruong,
        ktx: w.ktx,
        day: w.day,
        phongSo: w.phongSo,
        giuong: w.giuong,
      })),
      workers,
      writableFacilities,
      roomGenderMap,
      {
        targetKtx: targetKtx !== 'all' ? targetKtx : undefined,
        preferPhase1: selectedDays.length === 0 && isAdmin,
        allowedDays,
        preferEmptyRooms: packingStrategy === 'empty_first',
        strictAvoidIssues,
        keepExistingRoom: targetMode === 'auto' ? keepExistingRoom : false,
        manualRoomOverrides: manualOverrides,
        lockedRoomKeys,
        blockedBedsByRoom,
        directTargetRooms:
          targetMode === 'direct_rooms' && directRooms.length > 0
            ? directRooms.map(r => ({ ktx: r.ktx, day: r.day, room: r.room }))
            : undefined,
        strictDirectTargetOnly: targetMode === 'direct_rooms' && directRooms.length > 0,
      }
    );
  }, [
    selectedWorkers,
    workers,
    writableFacilities,
    roomGenderMap,
    targetKtx,
    selectedDays,
    packingStrategy,
    strictAvoidIssues,
    keepExistingRoom,
    manualOverrides,
    lockedRoomKeys,
    blockedBedsByRoom,
    targetMode,
    directRooms,
    isAdmin,
  ]);

  const assignedItems = useMemo(() => plan.filter(p => p.assigned !== null), [plan]);
  const unassignedItems = useMemo(() => plan.filter(p => p.assigned === null), [plan]);
  const selectedAlreadyHasRoomCount = useMemo(
    () => selectedWorkers.filter(w => Boolean((w.day || '').trim() && normalizeRoomLabel(w.phongSo || ''))).length,
    [selectedWorkers]
  );
  const allKeptExistingRoom = useMemo(
    () => assignedItems.length > 0 && assignedItems.every(i => i.assigned?.keptExistingRoom),
    [assignedItems]
  );

  const roomGroups = useMemo(() => {
    const byRoom = new Map<
      string,
      {
        key: string;
        ktx: string;
        day: string;
        room: string;
        capacity: number;
        existingCount: number;
        gender: 'male' | 'female' | 'empty' | 'mixed';
        hasIssue: boolean;
        items: BatchAssignmentPlanItem[];
      }
    >();

    assignedItems.forEach(item => {
      const a = item.assigned!;
      const key = `${a.ktx}||${a.day}||${a.room}`;
      let grp = byRoom.get(key);
      if (!grp) {
        const base = roomBaselineMap.get(key);
        grp = {
          key,
          ktx: a.ktx,
          day: a.day,
          room: a.room,
          capacity: base?.capacity || 20,
          existingCount: base?.existingCount || 0,
          gender: base?.gender || 'empty',
          hasIssue: base?.hasIssue || false,
          items: [],
        };
        byRoom.set(key, grp);
      }
      grp.items.push(item);
    });

    return Array.from(byRoom.values()).sort((a, b) => {
      const kCmp = compareKtxNames(a.ktx, b.ktx);
      if (kCmp !== 0) return kCmp;
      const dCmp = naturalSortCompare(a.day, b.day);
      if (dCmp !== 0) return dCmp;
      return naturalSortCompare(a.room, b.room);
    });
  }, [assignedItems, roomBaselineMap]);

  const getOverrideRoomOptions = useCallback(
    (workerGenderRaw: string) => {
      const g = toRoomGenderBucket(workerGenderRaw);
      return Array.from(roomBaselineMap.values())
        .filter(r => {
          if (targetKtx !== 'all' && r.ktx !== targetKtx) return false;
          if (r.isLocked) return false;
          if (r.existingCount >= r.capacity) return false;
          if (g === 'male' && (r.gender === 'female' || r.gender === 'mixed')) return false;
          if (g === 'female' && (r.gender === 'male' || r.gender === 'mixed')) return false;
          return true;
        })
        .sort((a, b) => {
          const dCmp = naturalSortCompare(a.day, b.day);
          if (dCmp !== 0) return dCmp;
          return naturalSortCompare(a.room, b.room);
        });
    },
    [roomBaselineMap, targetKtx]
  );

  const toggleWorkerSelection = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      filteredCandidates.forEach(w => next.add(w.id));
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
    setManualOverrides({});
  };

  const handleToggleDayChip = (day: string) => {
    setSelectedDays(prev => (prev.includes(day) ? prev.filter(d => d !== day) : [...prev, day]));
  };

  const handleToggleDirectRoom = (room: DirectRoomSelection) => {
    setDirectRooms(prev => {
      const exists = prev.some(r => r.key === room.key);
      if (exists) return prev.filter(r => r.key !== room.key);
      return [...prev, room];
    });
  };

  const handleCopyZalo = async () => {
    if (assignedItems.length === 0) {
      toast.info('Chưa có công nhân nào được xếp phòng để sao chép');
      return;
    }
    const label =
      unitFilter !== 'all'
        ? unitFilter
        : sourcePreset === 'unbedded'
          ? 'Công nhân chưa có giường'
          : sourcePreset === 'recent_7d'
            ? 'Đợt vào mới 7 ngày'
            : 'Phân phòng hàng loạt';
    const text = formatBatchPlanForZalo(plan, label);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedZalo(true);
      toast.success('Đã sao chép danh sách phân phòng chuẩn Zalo cho Tổ trưởng');
      setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      toast.error('Không thể sao chép vào bộ nhớ tạm');
    }
  };

  const handleExportPlanExcel = () => {
    if (assignedItems.length === 0) {
      toast.info('Chưa có phương án phân phòng để xuất Excel');
      return;
    }
    const rows = assignedItems.map((item, idx) => ({
      STT: idx + 1,
      'Họ và tên': item.workerName,
      'Mã NV': item.maNV || '',
      'Giới tính': item.gioiTinh || '',
      'Đơn vị / Nhà thầu': item.donVi || '',
      'Vị trí cũ': item.currentLocation || 'Chưa xếp giường',
      'KTX mới': item.assigned?.ktx || '',
      'Dãy mới': item.assigned?.day || '',
      'Phòng mới': item.assigned ? formatRoomDisplay(item.assigned.room) : '',
      'Giường': item.assigned ? `G.${item.assigned.bed}` : '',
      'Ghi chú ghép phòng': item.assigned?.reasons.join(' · ') || '',
    }));
    exportToExcel(rows, `Phan_phong_hang_loat_${getVNDateString()}`, 'PhanPhong');
    toast.success(`Đã xuất Excel phương án xếp ${rows.length} công nhân`);
  };

  const handleCommitBatch = async () => {
    if (committing || assignedItems.length === 0) return;
    setCommitting(true);
    const supabase = createClient();
    const workerById = new Map(workers.map(w => [w.id, w]));

    // Snapshot previous positions for 1-click Undo
    const undoEntries: CommittedUndoEntry[] = assignedItems.map(item => {
      const prev = workerById.get(item.workerId);
      return {
        workerId: item.workerId,
        workerName: item.workerName,
        maNV: prev?.maNV || item.maNV || '',
        prevKtx: prev?.ktx || '',
        prevDay: prev?.day || '',
        prevRoom: prev?.phongSo || '',
        prevBed: prev?.giuong || '',
      };
    });

    let successCount = 0;
    let failCount = 0;

    try {
      setCommitProgress(`Đang đồng bộ ${assignedItems.length} công nhân...`);
      const rpcPayload = assignedItems.map(item => ({
        worker_id: item.workerId,
        ktx: item.assigned!.ktx,
        day: item.assigned!.day,
        phong_so: item.assigned!.room,
        giuong: item.assigned!.bed,
      }));

      const { data: rpcRes, error: rpcErr } = await supabase.rpc('batch_assign_workers_atomic', {
        p_assignments: rpcPayload,
      });

      const isMissingRpc =
        rpcErr &&
        (rpcErr.code === 'PGRST202' ||
          rpcErr.code === '42883' ||
          String(rpcErr.message || '').toLowerCase().includes('could not find the function'));

      if (!rpcErr && rpcRes && typeof rpcRes === 'object' && (rpcRes as { ok?: boolean }).ok) {
        successCount = Number((rpcRes as { assigned_count?: number }).assigned_count ?? assignedItems.length);
      } else if (!isMissingRpc && rpcErr) {
        toast.error(rpcErr.message || 'Xếp phòng hàng loạt bị hủy để bảo toàn dữ liệu.');
        return;
      } else {
        for (let i = 0; i < assignedItems.length; i++) {
          const item = assignedItems[i];
          const a = item.assigned!;
          const prevWorker = workerById.get(item.workerId);
          setCommitProgress(`Đang đồng bộ ${i + 1}/${assignedItems.length} giường...`);

          const { error } = await supabase
            .from('workers')
            .update({
              ktx: a.ktx,
              day: a.day,
              phong_so: a.room,
              giuong: a.bed,
              khoa_tra_cuu: `${a.ktx}|${a.day}|${a.room}`,
            })
            .eq('id', item.workerId);

          if (error) {
            failCount++;
            console.warn('[batch-assign] worker update failed:', item.workerName, error.message);
            continue;
          }

          const nextWorkerPayload: Worker = {
            ...(prevWorker || ({} as Worker)),
            id: item.workerId,
            maNV: prevWorker?.maNV || item.maNV || '',
            hoVaTen: item.workerName,
            ktx: a.ktx,
            day: a.day,
            phongSo: a.room,
            giuong: a.bed,
          };
          await syncBedForWorkerSave(supabase, prevWorker, nextWorkerPayload);
          successCount++;
        }
      }

      if (successCount > 0) {
        const actor = currentUser?.name || currentUser?.email || 'Quản trị viên';
        addLog(
          actor,
          'BED_REASSIGN',
          `Xếp phòng hàng loạt (${targetMode === 'direct_rooms' ? 'Chỉ định phòng' : 'Tự động'}) cho ${successCount} công nhân vào ${roomGroups.length} phòng (${roomGroups
            .slice(0, 4)
            .map(g => `${g.day} ${formatRoomDisplay(g.room)}`)
            .join(', ')}${roomGroups.length > 4 ? '...' : ''})`
        );
        setLastCommittedBatch({
          committedAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          roomCount: roomGroups.length,
          rooms: roomGroups.map(g => ({ ktx: g.ktx, day: g.day, room: g.room })),
          entries: undoEntries,
        });
        await refreshWorkers();
        await loadMetadata();
        onCommitted?.();
        setSelectedIds(new Set());
        setManualOverrides({});
        setDirectRooms([]);
      }

      if (failCount === 0) {
        toast.success(`Đã xếp phòng & đồng bộ giường thành công cho ${successCount} công nhân`);
      } else {
        toast.warning(`Hoàn tất ${successCount} công nhân, lỗi ${failCount} trường hợp`);
      }
    } finally {
      setCommitting(false);
      setCommitProgress('');
    }
  };

  const handleUndoLastBatch = async () => {
    if (!lastCommittedBatch || undoing) return;
    setUndoing(true);
    const supabase = createClient();
    const entries = lastCommittedBatch.entries;
    try {
      setCommitProgress(`Đang hoàn tác ${entries.length} công nhân...`);
      const ids = entries.map(e => e.workerId);
      await releaseBedsForWorkers(supabase, ids);

      let restored = 0;
      for (const e of entries) {
        const hasPrevLocation = Boolean(e.prevKtx && e.prevDay && e.prevRoom && e.prevBed);
        const { error } = await supabase
          .from('workers')
          .update({
            ktx: e.prevKtx || '',
            day: e.prevDay || '',
            phong_so: e.prevRoom || '',
            giuong: e.prevBed || '',
            khoa_tra_cuu: hasPrevLocation ? `${e.prevKtx}|${e.prevDay}|${e.prevRoom}` : '',
          })
          .eq('id', e.workerId);
        if (!error) {
          restored++;
          if (hasPrevLocation) {
            await syncBedForWorkerSave(supabase, undefined, {
              id: e.workerId,
              hoVaTen: e.workerName,
              maNV: e.maNV,
              ktx: e.prevKtx,
              day: e.prevDay,
              phongSo: e.prevRoom,
              giuong: e.prevBed,
            } as Worker);
          }
        }
      }

      const actor = currentUser?.name || currentUser?.email || 'Quản trị viên';
      addLog(actor, 'BED_REASSIGN', `Hoàn tác đợt xếp phòng hàng loạt (${restored} công nhân)`);
      setLastCommittedBatch(null);
      await refreshWorkers();
      await loadMetadata();
      onCommitted?.();
      setSelectedIds(new Set(entries.map(e => e.workerId)));
      toast.success(`Đã hoàn tác đợt xếp phòng cho ${restored} công nhân`);
    } catch (err) {
      toast.error(`Không thể hoàn tác: ${err instanceof Error ? err.message : 'Lỗi kết nối'}`);
    } finally {
      setUndoing(false);
      setCommitProgress('');
    }
  };

  const handlePrintCommittedA4 = async () => {
    if (!lastCommittedBatch || lastCommittedBatch.rooms.length === 0 || printingRosters) return;
    setPrintingRosters(true);
    try {
      const payloads: DoorRosterRoomPayload[] = lastCommittedBatch.rooms.map(r => {
        const normRoom = normalizeRoomLabel(r.room);
        const fac = facilities.find(
          f =>
            (f.ktx || '').trim() === r.ktx &&
            (f.day || '').trim() === r.day &&
            normalizeRoomLabel(f.phong_khu_vuc || '') === normRoom
        );
        const capacity = Math.max(1, Number(fac?.giuong || 20));
        const roomResidents = workers.filter(
          w =>
            isWorkerActive(w) &&
            (w.ktx || '').trim() === r.ktx &&
            (w.day || '').trim() === r.day &&
            normalizeRoomLabel(w.phongSo || '') === normRoom
        );
        const byBedNum = new Map<number, Worker>();
        roomResidents.forEach(w => {
          const n = parseInt(String(w.giuong || '').replace(/\D/g, ''), 10);
          if (!isNaN(n) && n > 0 && !byBedNum.has(n)) byBedNum.set(n, w);
        });
        const beds: DoorRosterRoomPayload['beds'] = [];
        for (let n = 1; n <= capacity; n++) {
          const occupant = byBedNum.get(n);
          beds.push({
            bedNumber: String(n),
            bunkSet: Math.ceil(n / 2),
            tierLabel: n % 2 === 1 ? 'Tầng dưới' : 'Tầng trên',
            status: occupant ? 'occupied' : 'empty',
            hoVaTen: occupant?.hoVaTen || '',
            maNV: occupant?.maNV || '',
            donVi: occupant?.donVi || '',
            soDienThoai: occupant?.soDienThoai || '',
            ghiChu: occupant?.ghiChu || '',
          });
        }
        const femaleCount = roomResidents.filter(w => toRoomGenderBucket(w.gioiTinh) === 'female').length;
        const maleCount = roomResidents.length - femaleCount;
        const genderLabel =
          femaleCount > 0 && maleCount === 0
            ? 'Phòng Nữ'
            : maleCount > 0 && femaleCount === 0
              ? 'Phòng Nam'
              : roomResidents.length === 0
                ? 'Trống'
                : 'Hỗn hợp';
        const firstUnit = roomResidents.find(w => w.donVi)?.donVi;
        const firstLeader = roomResidents.find(w => w.toTruong)?.toTruong;
        return {
          ktx: r.ktx,
          day: r.day,
          room: r.room,
          genderLabel,
          capacity,
          occupiedCount: roomResidents.length,
          primaryUnit: firstUnit,
          teamLeader: firstLeader,
          beds,
        };
      });

      await printDoorRosterSheets(payloads);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể in danh sách dán cửa A4.');
    } finally {
      setPrintingRosters(false);
    }
  };

  const isLoading = workersLoading || metaLoading;

  return (
    <div className={embedded ? 'space-y-4 pb-20' : 'max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-5 pb-24'}>
      {showIntakeModal && (
        <GroupExcelIntakeModal
          existingWorkers={workers}
          defaultKtx={targetKtx !== 'all' ? targetKtx : ktxOptions[0] || 'KTX Phước Vĩnh Tây'}
          onImportWorkers={importWorkers}
          onImportedIds={(ids, unitHint) => {
            setSourcePreset('unbedded');
            if (unitHint) setUnitFilter('all');
            setSelectedIds(new Set(ids));
            setInitializedSelection(true);
          }}
          onClose={() => setShowIntakeModal(false)}
        />
      )}

      {/* Standalone Header (hidden when embedded in BedManagementClient) */}
      {!embedded && (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs text-mu">
              <Link href="/bed-management" className="hover:text-tx transition-colors">
                Quản Lý Phòng &amp; Giường
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-tx font-medium">Xếp Phòng Hàng Loạt</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-tx">
              Xếp Phòng Hàng Loạt
            </h1>
            <p className="text-xs sm:text-sm text-mu max-w-2xl">
              Gom tự động theo Đơn vị &amp; Giới tính hoặc chỉ định thẳng phòng muốn xếp vào, hỗ trợ hoàn tác 1 chạm.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadMetadata()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-bdr bg-surf hover:bg-act text-xs font-semibold text-tx transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw size={14} className={metaLoading ? 'animate-spin' : ''} />
            <span>Đồng bộ phòng</span>
          </button>
        </div>
      )}

      {/* 1-Click Batch A4 Door Roster Print + Undo Banner right after a batch commit */}
      {lastCommittedBatch && (
        <div className="rounded-xl border border-ok2/50 bg-okbg/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-tx min-w-0">
            <CheckCircle2 size={16} className="text-ok shrink-0" />
            <span>
              Vừa xếp xong <strong>{lastCommittedBatch.entries.length} công nhân</strong> vào{' '}
              <strong>{lastCommittedBatch.roomCount} phòng</strong> lúc {lastCommittedBatch.committedAt}.
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              disabled={printingRosters}
              onClick={() => void handlePrintCommittedA4()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {printingRosters ? <Loader2 size={13} className="animate-spin" /> : <Printer size={13} />}
              <span>{printingRosters ? 'Đang tạo bản in...' : `In trọn bộ A4 dán cửa (${lastCommittedBatch.roomCount} phòng)`}</span>
            </button>
            <button
              type="button"
              disabled={undoing}
              onClick={() => void handleUndoLastBatch()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-wn/60 bg-surf hover:bg-act text-xs font-bold text-wn transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {undoing ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} />}
              <span>{undoing ? 'Đang hoàn tác...' : 'Hoàn tác'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLastCommittedBatch(null)}
              className="p-1 rounded-md text-mu hover:text-tx cursor-pointer"
              aria-label="Đóng thông báo hoàn tác"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-bdr rounded-xl bg-surf divide-y lg:divide-y-0 lg:divide-x divide-bdr overflow-hidden">
        <div className="px-4 py-3">
          <div className="text-xs text-mu">Đang chọn xếp phòng</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-tx">
              {selectedWorkers.length}
            </span>
            <span className="text-xs text-mu tabular-nums">
              / {presetCounts.unbedded} chưa có giường
            </span>
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-mu">Xếp được chỗ phù hợp</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-ok">
              {assignedItems.length}
            </span>
            <span className="text-xs text-mu">chuẩn Nam/Nữ</span>
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-mu">Số phòng phân bổ</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-lnk">
              {roomGroups.length}
            </span>
            <span className="text-xs text-mu">
              {targetMode === 'direct_rooms' ? 'phòng chỉ định' : 'phòng tự động'}
            </span>
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-mu">Chưa đủ chỗ</div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold font-mono tabular-nums ${
                unassignedItems.length > 0 ? 'text-dgr' : 'text-mu'
              }`}
            >
              {unassignedItems.length}
            </span>
            <span className="text-xs text-mu">
              {unassignedItems.length > 0 ? 'cần chọn thêm phòng' : 'đủ công suất'}
            </span>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-bdr bg-surf p-12 flex flex-col items-center justify-center gap-3 text-mu">
          <Loader2 size={24} className="animate-spin text-pri2" />
          <p className="text-sm font-medium">Đang tải danh sách công nhân và công suất phòng...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* LEFT PANEL: Step 1 — Select Workers */}
          <section className="xl:col-span-5 rounded-xl border border-bdr bg-surf overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-bdr bg-side flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-tx">01. Chọn công nhân</h2>
                <p className="text-xs text-mu mt-0.5">
                  Lọc theo chưa có giường, đơn vị hoặc đợt mới vào
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowIntakeModal(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-pri/45 bg-pri/10 text-pri hover:bg-pri/20 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  title="Nhập Excel đoàn mới 100–300 người, tự kiểm tra trùng & Blacklist trước khi xếp phòng"
                >
                  <Upload size={12} />
                  <span>Nhập Excel đoàn mới</span>
                </button>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="text-xs font-semibold text-mu hover:text-dgr transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Bỏ chọn ({selectedIds.size})
                  </button>
                )}
              </div>
            </div>

            <div className="p-3.5 border-b border-bdr space-y-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-lg bg-act border border-bdr text-[11px]">
                {(
                  [
                    { id: 'unbedded', label: `Chưa giường (${presetCounts.unbedded})` },
                    { id: 'by_unit', label: 'Theo Đơn vị' },
                    { id: 'recent_7d', label: `Mới 7 ngày (${presetCounts.recent7d})` },
                    { id: 'all', label: `Tất cả (${presetCounts.all})` },
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSourcePreset(tab.id)}
                    className={`px-2 py-1.5 rounded-md font-semibold transition-colors whitespace-nowrap truncate cursor-pointer ${
                      sourcePreset === tab.id ? 'bg-surf text-tx shadow-xs' : 'text-mu hover:text-tx'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <div className="sm:col-span-5 relative">
                  <Search
                    size={14}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mu pointer-events-none"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên, Mã NV..."
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-bdr bg-page text-xs text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-tx cursor-pointer"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <select
                  value={unitFilter}
                  onChange={e => setUnitFilter(e.target.value)}
                  className="sm:col-span-5 rounded-lg border border-bdr bg-page px-2.5 py-1.5 text-xs text-tx focus:outline-none focus:border-pri2"
                >
                  <option value="all">Tất cả Đơn vị ({unitOptions.length})</option>
                  {unitOptions.map(u => (
                    <option key={u.name} value={u.name}>
                      {u.name} ({u.total} · {u.unbedded} trống)
                    </option>
                  ))}
                </select>

                <select
                  value={genderFilter}
                  onChange={e => setGenderFilter(e.target.value as 'all' | 'male' | 'female')}
                  className="sm:col-span-2 rounded-lg border border-bdr bg-page px-2 py-1.5 text-xs text-tx focus:outline-none focus:border-pri2"
                >
                  <option value="all">GT</option>
                  <option value="male">Nam</option>
                  <option value="female">Nữ</option>
                </select>
              </div>

              <div className="flex items-center justify-between text-xs text-mu">
                <span className="tabular-nums">
                  Hiển thị <strong className="text-tx">{filteredCandidates.length}</strong> công nhân
                </span>
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  disabled={filteredCandidates.length === 0}
                  className="font-semibold text-lnk hover:underline disabled:opacity-40 cursor-pointer"
                >
                  Chọn tất cả đang lọc
                </button>
              </div>
            </div>

            <div className="max-h-[520px] overflow-y-auto divide-y divide-bdr">
              {filteredCandidates.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <Users size={24} className="mx-auto text-mu opacity-60" />
                  <p className="text-xs font-semibold text-tx">
                    {sourcePreset === 'unbedded'
                      ? 'Toàn bộ công nhân đang ở đều đã có giường!'
                      : 'Không tìm thấy công nhân khớp bộ lọc'}
                  </p>
                  <p className="text-xs text-mu">
                    Chuyển sang “Theo Đơn vị” hoặc “Tất cả” nếu muốn chuyển phòng hàng loạt cho một nhóm.
                  </p>
                </div>
              ) : (
                filteredCandidates.map(w => {
                  const checked = selectedIds.has(w.id);
                  const hasRoom = Boolean((w.day || '').trim() && (w.phongSo || '').trim());
                  const hasBed = Boolean((w.giuong || '').trim());
                  const unbedded = isWorkerUnbedded(w);
                  const g = toRoomGenderBucket(w.gioiTinh);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => toggleWorkerSelection(w.id)}
                      className={`w-full px-4 py-2.5 text-left flex items-center gap-3 transition-colors cursor-pointer ${
                        checked ? 'bg-bdg/35' : 'hover:bg-act/55'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          checked ? 'bg-pri border-pri text-white' : 'border-bdr2 bg-page'
                        }`}
                      >
                        {checked && <Check size={11} strokeWidth={3} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-tx truncate">{w.hoVaTen}</span>
                          <span
                            className={`text-[11px] font-mono tabular-nums shrink-0 ${
                              unbedded ? 'text-wn font-semibold' : 'text-mu'
                            }`}
                          >
                            {hasRoom && !hasBed
                              ? `${w.day} · ${formatRoomDisplay(w.phongSo)} · Chưa giường`
                              : !hasRoom
                                ? 'Chưa có phòng'
                                : `${w.day} · ${formatRoomDisplay(w.phongSo)} · G.${w.giuong}`}
                          </span>
                        </div>
                        <div className="text-[11px] text-mu truncate mt-0.5 flex items-center gap-1.5">
                          <span
                            className={
                              g === 'female'
                                ? 'text-pink-tone font-medium'
                                : g === 'male'
                                  ? 'text-lnk font-medium'
                                  : ''
                            }
                          >
                            {g === 'female' ? 'Nữ' : g === 'male' ? 'Nam' : 'Chưa rõ GT'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{w.donVi || 'Chưa rõ đơn vị'}</span>
                          {w.maNV && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{w.maNV}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* RIGHT PANEL: Step 2 — Choose Target (Auto vs Direct Room) & Live Preview */}
          <section className="xl:col-span-7 rounded-xl border border-bdr bg-surf overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-bdr bg-side flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-tx">02. Chọn cách xếp &amp; Xem trước</h2>
                <p className="text-xs text-mu mt-0.5">
                  Để máy tự gom thông minh hoặc chọn thẳng phòng bạn muốn xếp vào
                </p>
              </div>

              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-act border border-bdr text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewMode('rooms')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    previewMode === 'rooms' ? 'bg-surf text-tx shadow-xs' : 'text-mu hover:text-tx'
                  }`}
                >
                  <LayoutGrid size={13} />
                  <span>Theo Phòng ({roomGroups.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('table')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    previewMode === 'table' ? 'bg-surf text-tx shadow-xs' : 'text-mu hover:text-tx'
                  }`}
                >
                  <Table2 size={13} />
                  <span>Bảng &amp; Chỉnh tay</span>
                </button>
              </div>
            </div>

            {/* Simplified 2-Mode Target Bar */}
            <div className="p-4 border-b border-bdr bg-page/40 space-y-3">
              {/* Mode Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-act border border-bdr text-xs">
                  <button
                    type="button"
                    onClick={() => setTargetMode('auto')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      targetMode === 'auto' ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    <Wand2 size={13} />
                    <span>Tự động gom thông minh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetMode('direct_rooms')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      targetMode === 'direct_rooms' ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    <Target size={13} />
                    <span>Chỉ định thẳng phòng đích</span>
                    {directRooms.length > 0 && (
                      <span className="font-mono font-tabular">({directRooms.length})</span>
                    )}
                  </button>
                </div>

                {ktxOptions.length > 1 && (
                  <select
                    value={targetKtx}
                    onChange={e => {
                      setTargetKtx(e.target.value);
                      setSelectedDays([]);
                      setDirectRooms([]);
                    }}
                    className="rounded-lg border border-bdr bg-surf px-2.5 py-1.5 text-xs font-semibold text-tx focus:outline-none"
                  >
                    <option value="all">Tất cả KTX ({ktxOptions.length})</option>
                    {ktxOptions.map(k => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {targetMode === 'auto' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    {/* Day quick filter */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-mu">Dãy ưu tiên:</span>
                      <button
                        type="button"
                        onClick={() => setSelectedDays([])}
                        className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
                          selectedDays.length === 0
                            ? 'bg-surf border-pri2 text-lnk'
                            : 'bg-page border-bdr text-mu hover:text-tx'
                        }`}
                      >
                        Tất cả dãy
                      </button>
                      {dayOptions.map(day => {
                        const active = selectedDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => handleToggleDayChip(day)}
                            className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-pri border-pri text-white'
                                : 'bg-surf border-bdr text-mu hover:text-tx'
                            }`}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>

                    {/* Packing Mode */}
                    <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-act border border-bdr text-xs">
                      <button
                        type="button"
                        onClick={() => setPackingStrategy('cohesion')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                          packingStrategy === 'cohesion' ? 'bg-surf text-tx shadow-xs' : 'text-mu hover:text-tx'
                        }`}
                      >
                        Lấp phòng cũ trước
                      </button>
                      <button
                        type="button"
                        onClick={() => setPackingStrategy('empty_first')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                          packingStrategy === 'empty_first' ? 'bg-surf text-tx shadow-xs' : 'text-mu hover:text-tx'
                        }`}
                      >
                        Mở phòng trống mới
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-mu">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <label className="inline-flex items-center gap-2 text-tx font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={keepExistingRoom}
                          onChange={e => setKeepExistingRoom(e.target.checked)}
                          className="rounded border-bdr accent-pri cursor-pointer"
                        />
                        <span>
                          Giữ nguyên phòng hiện tại (chỉ xếp giường)
                          {selectedAlreadyHasRoomCount > 0 && (
                            <span className="text-ok font-semibold ml-1 tabular-nums">
                              · {selectedAlreadyHasRoomCount} người đã có phòng
                            </span>
                          )}
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-tx cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={strictAvoidIssues}
                          onChange={e => setStrictAvoidIssues(e.target.checked)}
                          className="rounded border-bdr accent-pri cursor-pointer"
                        />
                        <span>Tránh phòng đang có ghi chú bảo trì</span>
                      </label>
                    </div>
                    {lockedRoomKeys.size > 0 && (
                      <span className="inline-flex items-center gap-1 text-wn font-medium">
                        <Lock size={12} /> Tự bỏ qua {lockedRoomKeys.size} phòng đang khóa
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                /* Direct Target Room Picker */
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 overflow-x-auto">
                      <button
                        type="button"
                        onClick={() => setDirectDayFilter('ALL')}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          directDayFilter === 'ALL'
                            ? 'bg-act text-tx border border-bdr2'
                            : 'text-mu hover:text-tx'
                        }`}
                      >
                        Tất cả dãy
                      </button>
                      {dayOptions.map(day => (
                        <button
                          key={day}
                          type="button"
                          onClick={() => setDirectDayFilter(day)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                            directDayFilter === day
                              ? 'bg-act text-tx border border-bdr2'
                              : 'text-mu hover:text-tx'
                          }`}
                        >
                          {day}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-mu font-tabular">
                        Đã chọn <strong className="text-tx">{directRooms.length} phòng</strong> ({directRoomsTotalSlots} chỗ trống / cần {selectedWorkers.length})
                      </span>
                      {directRooms.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setDirectRooms([])}
                          className="text-dgr font-semibold hover:underline cursor-pointer"
                        >
                          Xóa chọn
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto pr-1">
                    {directRoomPickerList.map(r => {
                      const orderIdx = directRooms.findIndex(d => d.key === r.key);
                      const isPicked = orderIdx >= 0;
                      return (
                        <button
                          key={r.key}
                          type="button"
                          onClick={() =>
                            handleToggleDirectRoom({
                              key: r.key,
                              ktx: r.ktx,
                              day: r.day,
                              room: r.room,
                            })
                          }
                          className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            isPicked
                              ? 'border-pri bg-bdg/55 text-tx'
                              : 'border-bdr bg-surf hover:bg-act/60 text-tx'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-xs font-bold">
                            <span className="truncate">
                              {r.day} · {formatRoomDisplay(r.room)}
                            </span>
                            {isPicked && (
                              <span className="font-mono text-[10px] text-lnk shrink-0">
                                #{orderIdx + 1}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-mu font-tabular">
                            <span className="text-ok font-semibold">{r.freeSlots} trống</span>
                            <span>
                              {r.gender === 'female'
                                ? 'Nữ'
                                : r.gender === 'male'
                                  ? 'Nam'
                                  : 'Trống'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Preview Content */}
            <div className="flex-1 max-h-[520px] overflow-y-auto p-4">
              {selectedWorkers.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Wand2 size={26} className="mx-auto text-mu opacity-60" />
                  <p className="text-sm font-semibold text-tx">
                    Chọn công nhân ở cột bên trái để tạo phương án xếp phòng
                  </p>
                  <p className="text-xs text-mu max-w-md mx-auto">
                    Hệ thống sẽ tự tính giường trống chuẩn Nam/Nữ trước khi bạn bấm xác nhận lưu.
                  </p>
                </div>
              ) : targetMode === 'direct_rooms' && directRooms.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Target size={26} className="mx-auto text-lnk opacity-75" />
                  <p className="text-sm font-semibold text-tx">
                    Chọn 1 hoặc nhiều phòng đích ở bảng trên
                  </p>
                  <p className="text-xs text-mu max-w-md mx-auto">
                    {selectedWorkers.length} công nhân đang chọn sẽ được xếp lần lượt đúng vào các phòng bạn chỉ định.
                  </p>
                </div>
              ) : previewMode === 'rooms' ? (
                <div className="space-y-4">
                  {unassignedItems.length > 0 && (
                    <div className="rounded-xl border border-dgr/40 tint-dgr px-3.5 py-2.5 text-xs flex items-start gap-2.5">
                      <AlertTriangle size={16} className="text-dgr shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-bold text-dgr">
                          Có {unassignedItems.length} công nhân chưa đủ chỗ trong phạm vi đang chọn
                        </p>
                        <p className="text-mu">
                          {unassignedItems
                            .slice(0, 5)
                            .map(u => `${u.workerName} (${u.gioiTinh || 'Chưa rõ GT'})`)
                            .join(', ')}
                          {unassignedItems.length > 5 ? ` và ${unassignedItems.length - 5} người khác` : ''}.
                          {targetMode === 'direct_rooms'
                            ? ' Hãy chọn thêm phòng đích phía trên.'
                            : ' Hãy bỏ lọc dãy hoặc kiểm tra phòng đang khóa.'}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {roomGroups.map(grp => {
                      const totalAfter = grp.existingCount + grp.items.length;
                      const pct = Math.min(100, Math.round((totalAfter / Math.max(1, grp.capacity)) * 100));
                      const inferredGender =
                        grp.gender !== 'empty'
                          ? grp.gender
                          : toRoomGenderBucket(grp.items[0]?.gioiTinh);
                      return (
                        <div
                          key={grp.key}
                          className="rounded-xl border border-bdr bg-page/45 overflow-hidden flex flex-col"
                        >
                          <div className="px-3.5 py-2.5 border-b border-bdr bg-side/70 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-tx truncate">
                                {grp.day} · {formatRoomDisplay(grp.room)}
                              </div>
                              <div className="text-[11px] text-mu flex items-center gap-1.5 mt-0.5">
                                <span>{grp.ktx}</span>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    inferredGender === 'female'
                                      ? 'text-pink-tone font-semibold'
                                      : inferredGender === 'male'
                                        ? 'text-lnk font-semibold'
                                        : ''
                                  }
                                >
                                  {inferredGender === 'female'
                                    ? 'Phòng Nữ'
                                    : inferredGender === 'male'
                                      ? 'Phòng Nam'
                                      : 'Phòng mới'}
                                </span>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-xs font-mono font-bold tabular-nums text-tx">
                                {totalAfter}/{grp.capacity}
                              </div>
                              <div className="text-[10px] text-ok font-semibold tabular-nums">
                                {grp.items.every(i => i.assigned?.keptExistingRoom)
                                  ? `Xếp ${grp.items.length} giường`
                                  : `+${grp.items.length} mới`}
                              </div>
                            </div>
                          </div>

                          <div className="h-1 bg-act w-full">
                            <div className="h-full bg-pri2 transition-all" style={{ width: `${pct}%` }} />
                          </div>

                          <div className="divide-y divide-bdr px-3 py-1">
                            {grp.items.map(w => (
                              <div
                                key={w.workerId}
                                className="py-1.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-tx truncate">{w.workerName}</div>
                                  <div className="text-[11px] text-mu truncate">
                                    {w.donVi || 'Chưa rõ ĐV'}
                                    {w.assigned?.keptExistingRoom ? (
                                      <span className="text-ok font-medium"> · Giữ phòng</span>
                                    ) : w.assigned?.isManualOverride ? (
                                      ' · Chỉ định'
                                    ) : w.currentLocation && w.currentLocation !== 'Chưa xếp giường' ? (
                                      <span className="text-wn font-medium"> · Từ {w.currentLocation}</span>
                                    ) : (
                                      ''
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono font-bold tabular-nums text-lnk">
                                    G.{w.assigned?.bed}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleWorkerSelection(w.workerId)}
                                    title="Bỏ khỏi đợt xếp này"
                                    className="p-1 rounded text-mu hover:text-dgr hover:bg-act cursor-pointer"
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-b border-bdr text-mu">
                      <tr>
                        <th className="py-2 pr-2 text-left font-semibold">Công nhân</th>
                        <th className="py-2 pr-2 text-left font-semibold">GT / Đơn vị</th>
                        <th className="py-2 pr-2 text-left font-semibold">Phòng &amp; Giường</th>
                        <th className="py-2 text-right font-semibold">Đổi phòng đích</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-bdr">
                      {plan.map(item => {
                        const override = manualOverrides[item.workerId];
                        const options = getOverrideRoomOptions(item.gioiTinh);
                        const currentVal = override
                          ? `${override.ktx}||${override.day}||${override.room}`
                          : '';
                        return (
                          <tr key={item.workerId} className="hover:bg-act/40">
                            <td className="py-2.5 pr-2">
                              <div className="font-semibold text-tx">{item.workerName}</div>
                              <div className="text-[11px] text-mu font-mono tabular-nums">
                                {item.currentLocation}
                              </div>
                            </td>
                            <td className="py-2.5 pr-2 text-mu">
                              <div>{item.gioiTinh || '—'}</div>
                              <div className="truncate max-w-[150px]">{item.donVi || 'Chưa rõ ĐV'}</div>
                            </td>
                            <td className="py-2.5 pr-2">
                              {item.assigned ? (
                                <div>
                                  <div className="font-mono font-bold tabular-nums text-lnk">
                                    {item.assigned.day} · {formatRoomDisplay(item.assigned.room)} · G.{item.assigned.bed}
                                  </div>
                                  <div className="text-[10px] text-mu truncate max-w-[200px]">
                                    {item.assigned.reasons.slice(0, 2).join(' · ')}
                                  </div>
                                </div>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-dgr font-semibold">
                                  <AlertTriangle size={12} /> Chưa đủ chỗ
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-1">
                                <select
                                  value={currentVal}
                                  onChange={e => {
                                    const val = e.target.value;
                                    if (!val) {
                                      setManualOverrides(prev => {
                                        const next = { ...prev };
                                        delete next[item.workerId];
                                        return next;
                                      });
                                    } else {
                                      const [ktx, day, room] = val.split('||');
                                      setManualOverrides(prev => ({
                                        ...prev,
                                        [item.workerId]: { ktx, day, room },
                                      }));
                                    }
                                  }}
                                  className="rounded-lg border border-bdr bg-page px-2 py-1 text-[11px] text-tx max-w-[160px] focus:outline-none focus:border-pri2"
                                >
                                  <option value="">Theo phương án</option>
                                  {options.map(opt => (
                                    <option
                                      key={`${opt.ktx}||${opt.day}||${opt.room}`}
                                      value={`${opt.ktx}||${opt.day}||${opt.room}`}
                                    >
                                      {opt.day} · {formatRoomDisplay(opt.room)} ({opt.existingCount}/{opt.capacity})
                                    </option>
                                  ))}
                                </select>
                                {override && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setManualOverrides(prev => {
                                        const next = { ...prev };
                                        delete next[item.workerId];
                                        return next;
                                      })
                                    }
                                    title="Đặt lại"
                                    className="p-1 rounded text-mu hover:text-tx cursor-pointer"
                                  >
                                    <RotateCcw size={12} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Always-Visible Sticky Bottom Action Bar */}
      <div className="sticky bottom-3 z-20 rounded-xl border border-bdr2 bg-surf shadow-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-tx min-w-0">
          <ShieldCheck size={16} className="text-ok shrink-0" />
          <span className="truncate">
            {commitProgress
              ? commitProgress
              : assignedItems.length > 0
                ? allKeptExistingRoom
                  ? `Sẵn sàng xếp giường cho ${assignedItems.length} công nhân tại ${roomGroups.length} phòng hiện có (giữ nguyên phòng)`
                  : `Sẵn sàng xếp ${assignedItems.length} công nhân vào ${roomGroups.length} phòng (tự đồng bộ Giường & 3D)`
                : 'Chọn công nhân để xem phương án và xác nhận xếp phòng'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            disabled={assignedItems.length === 0}
            onClick={() => void handleCopyZalo()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            {copiedZalo ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
            <span>{copiedZalo ? 'Đã copy Zalo' : 'Copy Zalo'}</span>
          </button>
          <button
            type="button"
            disabled={assignedItems.length === 0}
            onClick={handleExportPlanExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            <Download size={14} />
            <span>Xuất Excel</span>
          </button>
          <button
            type="button"
            disabled={committing || assignedItems.length === 0}
            onClick={() => void handleCommitBatch()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            {committing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
            <span>
              {committing
                ? 'Đang áp dụng...'
                : allKeptExistingRoom
                  ? `Xác nhận xếp giường (${assignedItems.length})`
                  : `Xác nhận xếp phòng (${assignedItems.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
