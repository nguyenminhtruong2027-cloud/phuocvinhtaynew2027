'use client';

import {getAccessibleKtxNames,normKtxText} from '@/lib/blockScope';
import HubControls, { type HubViewMode } from './HubControls';
import {inventory} from '@/lib/inventory';
import {useHubView} from '@/lib/useHubView';
import {buildZoneBalanceSuggestions, validateKtxZoneInput} from '@/lib/hubPolicy';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightLeft,
  BarChart3,
  Box,
  Building2,
  Check,
  CheckCircle2,
  GitMerge,
  Loader2,
  MapPin,
  Eye, EyeOff, MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  PlusSquare,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
  UserRound,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useAudit } from '@/context/AuditContext';
import { compareKtxNames, isActiveResident } from '@/data/workers';
import { fetchFacilitiesList, type FacilityItem } from '@/lib/facilityCapacity';
import {
  deleteKtxZoneSafeAtomic,
  getKtxAccentToken,
  inferFloorNumberFromRoom,
  isVinconsZone,
  KTX_ACCENT_KEYS,
  KTX_ACCENT_PALETTE,
  mergeKtxZonesAtomic,
  previewKtxDeleteImpact,
  setZoneProtection,
  previewKtxRenameImpact,
  renameKtxZoneAtomic,
  resolveKtxZoneMeta,
  upsertKtxZone,
  useKtxZones,
  type KtxAccentColor,
  type KtxDeleteImpactPreview,
  type KtxLayoutStyle,
  type KtxRenameImpactPreview,
  type KtxRenderProfile,
  type KtxZoneRecord,
  type KtxZoneStatus,
} from '@/lib/ktxZones';
import KtxOnboardingWizardModal from './KtxOnboardingWizardModal';
import KtxExpandRoomsModal from './KtxExpandRoomsModal';

type EditModalTab = 'info' | 'rename' | 'merge' | 'delete';

export default function KtxZonesManagerTab() {
  const router = useRouter();
  const { currentUser, isAdmin,isSuperAdmin } = useAuth();
  const visibilityRef = React.useRef<(name: string) => void>(null);
  const hub=useHubView(currentUser?.id,isSuperAdmin);
  const [statusTab,setStatusTab]=useState('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewModeState] = useState<HubViewMode>('grid');
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('pvt-hub-view-mode');
      if (saved === 'table' || saved === 'grid') setViewModeState(saved);
    } catch {
      // ignore storage errors
    }
  }, []);
  const setViewMode = useCallback((mode: HubViewMode) => {
    setViewModeState(mode);
    try {
      window.localStorage.setItem('pvt-hub-view-mode', mode);
    } catch {
      // ignore storage errors
    }
  }, []);
  const { workers, refreshWorkers } = useWorkers();
  const { selectedKtxScope, setSelectedKtxScope, allActiveTickets } = useOperations();
  const { addLog } = useAudit();
  const { zones, loading: zonesLoading, refresh: refreshZones } = useKtxZones();

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [facLoading, setFacLoading] = useState(true);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [expandingZone, setExpandingZone] = useState<KtxZoneRecord | null>(null);
  const [openMenuZone, setOpenMenuZone] = useState<string | null>(null);

  // Edit / Rename / Merge / Delete modal state
  const [editingZone, setEditingZone] = useState<KtxZoneRecord | null>(null);
  const [originalZoneName, setOriginalZoneName] = useState('');
  const [editTab, setEditTab] = useState<EditModalTab>('info');
  const [savingEdit, setSavingEdit] = useState(false);

  // 2-step Rename state
  const [renameTargetName, setRenameTargetName] = useState('');
  const [keepOldAsAlias, setKeepOldAsAlias] = useState(true);
  const [renameConfirmed, setRenameConfirmed] = useState(false);
  const [renameRunning, setRenameRunning] = useState(false);
  const [impactPreview, setImpactPreview] = useState<KtxRenameImpactPreview | null>(null);
  const [loadingImpact, setLoadingImpact] = useState(false);

  // Merge state
  const [mergeTargetName, setMergeTargetName] = useState('');
  const [mergeConfirmed, setMergeConfirmed] = useState(false);
  const [mergeRunning, setMergeRunning] = useState(false);

  // Safe Delete state
  const [deleteImpact, setDeleteImpact] = useState<KtxDeleteImpactPreview | null>(null);
  const [loadingDeleteImpact, setLoadingDeleteImpact] = useState(false);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteRunning, setDeleteRunning] = useState(false);

  const loadFacilities = useCallback(async (force = false) => {
    setFacLoading(true);
    try {
      const list = await fetchFacilitiesList(force);
      setFacilities(list);
    } finally {
      setFacLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFacilities(false);
  }, [loadFacilities]);

  useEffect(() => {
    if (!openMenuZone) return;
    const handleClickOutside = () => setOpenMenuZone(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuZone(null);
    };
    window.addEventListener('click', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuZone]);

  const campusCards = useMemo(() => {
    const names = new Set<string>();
    zones.forEach(z => {
      if (z.name) names.add(z.name);
    });
    facilities.forEach(f => {
      if (f.ktx) names.add(f.ktx.trim());
    });
    workers.forEach(w => {
      if (w.ktx && isActiveResident(w)) names.add(w.ktx.trim());
    });

    const facByKtx = new Map<
      string,
      {
        days: Set<string>;
        accRooms: number;
        funcRooms: number;
        capacity: number;
        maxFloor: number;
        lockedRooms: number;
      }
    >();
    const operational=new Set(inventory(facilities).rows);
    facilities.forEach(f => {
      if (f.is_visible === false|| (f.room_type!=='functional'&&!operational.has(f))) return;
      const k = (f.ktx || '').trim();
      if (!k) return;
      const entry = facByKtx.get(k) || {
        days: new Set<string>(),
        accRooms: 0,
        funcRooms: 0,
        capacity: 0,
        maxFloor: 1,
        lockedRooms: 0,
      };
      if (f.day) entry.days.add(f.day.trim());
      if ((f.room_type || 'accommodation') === 'functional') {
        entry.funcRooms++;
      } else {
        entry.accRooms++;
        entry.capacity += Number(f.giuong || f.suc_chua || 0);
      }
      const rawStatus = String(f.trang_thai || f.status || '').toLowerCase();
      if (f.is_locked === true || rawStatus === 'locked' || rawStatus === 'maintenance' || rawStatus === 'khoa') {
        entry.lockedRooms++;
      }
      const fl = inferFloorNumberFromRoom(f.phong_khu_vuc);
      if (fl > entry.maxFloor) entry.maxFloor = fl;
      facByKtx.set(k, entry);
    });

    const workersByKtx = new Map<string, number>();
    workers.forEach(w => {
      if (!isActiveResident(w)) return;
      const k = (w.ktx || '').trim();
      if (!k) return;
      workersByKtx.set(k, (workersByKtx.get(k) || 0) + 1);
    });

    const ticketsByKtx = new Map<string, { open: number; urgent: number }>();
    allActiveTickets.forEach(t => {
      if (t.status === 'resolved') return;
      const k = (t.ktx || '').trim();
      if (!k) return;
      const entry = ticketsByKtx.get(k) || { open: 0, urgent: 0 };
      entry.open++;
      if (t.priority === 'urgent') entry.urgent++;
      ticketsByKtx.set(k, entry);
    });

    return Array.from(names)
      .sort(compareKtxNames)
      .map(name => {
        const meta = resolveKtxZoneMeta(name, zones);
        const fStats = facByKtx.get(name) || {
          days: new Set<string>(),
          accRooms: 0,
          funcRooms: 0,
          capacity: 0,
          maxFloor: 1,
          lockedRooms: 0,
        };
        const activeWorkers = workersByKtx.get(name) || 0;
        const ticketStats = ticketsByKtx.get(name) || { open: 0, urgent: 0 };
        const vacant = Math.max(0, fStats.capacity - activeWorkers);
        const fillPct =
          fStats.capacity > 0 ? Math.min(100, Math.round((activeWorkers / fStats.capacity) * 100)) : 0;
        const isRegistered = zones.some(z => z.name.toLowerCase() === name.toLowerCase());
        return {
          meta,
          isRegistered,
          dayCount: fStats.days.size,
          accRooms: fStats.accRooms,
          funcRooms: fStats.funcRooms,
          capacity: fStats.capacity,
          activeWorkers,
          vacant,
          fillPct,
          maxFloor: fStats.maxFloor,
          lockedRooms: fStats.lockedRooms,
          openTickets: ticketStats.open,
          urgentTickets: ticketStats.urgent,
          isVincons: isVinconsZone(name, zones),
        };
      });
  }, [zones, facilities, workers, allActiveTickets]);

  const openEditModal = useCallback(
    (meta: KtxZoneRecord, initialTab: EditModalTab = 'info') => {
      setEditingZone({ ...meta, aliases: [...(meta.aliases || [])] });
      setOriginalZoneName(meta.name);
      setEditTab(initialTab);
      setRenameTargetName(meta.name);
      setKeepOldAsAlias(true);
      setRenameConfirmed(false);
      setMergeConfirmed(false);
      setDeleteConfirmed(false);
      setDeleteConfirmText('');
      const otherZones = campusCards.filter(
        c => c.meta.name.toLowerCase() !== meta.name.toLowerCase()
      );
      setMergeTargetName(otherZones[0]?.meta.name || '');

      setImpactPreview(null);
      setLoadingImpact(true);
      void previewKtxRenameImpact(meta.name)
        .then(res => setImpactPreview(res))
        .catch(() => setImpactPreview(null))
        .finally(() => setLoadingImpact(false));

      setDeleteImpact(null);
      setLoadingDeleteImpact(false);
    },
    [campusCards]
  );

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingZone) return;
    const errs = validateKtxZoneInput(editingZone, zones);
    if (errs.length > 0) {
      toast.error(errs[0]);
      return;
    }
    setSavingEdit(true);
    try {
      await upsertKtxZone(editingZone);
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Cập nhật cấu hình khu KTX "${editingZone.name}" [${editingZone.code}]`
      );
      toast.success(`Đã lưu cấu hình ${editingZone.name}`);
      setEditingZone(null);
      await refreshZones(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu cấu hình khu KTX.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExecuteAtomicRename = async () => {
    if (!editingZone || !originalZoneName) return;
    const cleanTarget = renameTargetName.trim();
    if (!cleanTarget || cleanTarget === originalZoneName) {
      toast.error('Vui lòng nhập tên khu KTX mới khác tên hiện tại.');
      return;
    }
    const renameErrs = validateKtxZoneInput(
      { id: editingZone.id, name: cleanTarget, code: editingZone.code, aliases: editingZone.aliases },
      zones
    );
    if (renameErrs.length > 0) {
      toast.error(renameErrs[0]);
      return;
    }
    if (!renameConfirmed) {
      toast.error('Vui lòng đánh dấu xác nhận đồng bộ trước khi thực thi.');
      return;
    }

    setRenameRunning(true);
    try {
      const result = await renameKtxZoneAtomic({
        oldName: originalZoneName,
        newName: cleanTarget,
        keepAlias: keepOldAsAlias,
      });

      if (selectedKtxScope.toLowerCase() === originalZoneName.toLowerCase()) {
        setSelectedKtxScope(result.newName);
      }

      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Đổi tên khu KTX nguyên tử: "${result.oldName}" → "${result.newName}" (${result.totalUpdated} bản ghi, ${result.settingsUpdated.length} cấu hình JSON${keepOldAsAlias ? ', giữ Alias QR cũ' : ''})`
      );

      toast.success(
        `Đã đổi tên "${result.oldName}" → "${result.newName}" (${result.totalUpdated.toLocaleString('vi-VN')} bản ghi đã đồng bộ)`
      );
      setEditingZone(null);
      await Promise.all([refreshZones(true), loadFacilities(true), refreshWorkers()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể thực thi đổi tên khu KTX.');
    } finally {
      setRenameRunning(false);
    }
  };

  const handleExecuteMerge = async () => {
    if (!editingZone || !originalZoneName || !mergeTargetName) return;
    if (!mergeConfirmed) {
      toast.error('Vui lòng xác nhận thao tác gộp khu trước khi thực thi.');
      return;
    }

    setMergeRunning(true);
    try {
      const result = await mergeKtxZonesAtomic({
        sourceName: originalZoneName,
        targetName: mergeTargetName,
      });

      if (selectedKtxScope.toLowerCase() === originalZoneName.toLowerCase()) {
        setSelectedKtxScope(result.newName);
      }

      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Gộp khu KTX "${result.oldName}" vào khu chuẩn "${result.newName}" (${result.totalUpdated} bản ghi)`
      );

      toast.success(
        `Đã gộp "${result.oldName}" vào "${result.newName}" (${result.totalUpdated.toLocaleString('vi-VN')} bản ghi)`
      );
      setEditingZone(null);
      await Promise.all([refreshZones(true), loadFacilities(true), refreshWorkers()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gộp khu KTX.');
    } finally {
      setMergeRunning(false);
    }
  };

  const handleExecuteSafeDelete = async () => {
    if (!editingZone || !originalZoneName) return;

    if (!deleteImpact?.canDelete) {
      toast.error(
        deleteImpact?.blockReasons?.length
          ? `Không thể xóa: ${deleteImpact.blockReasons.join(' · ')}.`
          : 'Khu này chưa đủ điều kiện xóa an toàn.'
      );
      return;
    }
    if (!deleteConfirmed) {
      toast.error('Vui lòng tích xác nhận trước khi xóa vĩnh viễn.');
      return;
    }

    const needsTextConfirm = (deleteImpact.facilities || 0) > 0 || (deleteImpact.beds || 0) > 0;
    const typed = deleteConfirmText.trim().toLowerCase();
    const matchesTarget =
      typed === originalZoneName.trim().toLowerCase() ||
      typed === editingZone.code.trim().toLowerCase();
    if (needsTextConfirm && !matchesTarget) {
      toast.error(`Vui lòng nhập chính xác "${originalZoneName}" hoặc mã "${editingZone.code}" để xác nhận.`);
      return;
    }

    setDeleteRunning(true);
    try {
      const res = await deleteKtxZoneSafeAtomic(originalZoneName);

      // Reset global scope safely if the deleted zone was currently active
      if (selectedKtxScope.toLowerCase() === originalZoneName.toLowerCase()) {
        setSelectedKtxScope('all');
      }

      const facRemoved = res.counts.facilities ?? deleteImpact.facilities;
      const bedsRemoved = res.counts.beds ?? deleteImpact.beds;
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Xóa an toàn khu KTX "${res.deletedName}" (0 công nhân đang ở): dọn ${facRemoved} phòng CSVC, ${bedsRemoved} giường, ${res.settingsCleaned.length} cấu hình hệ thống.`
      );
      toast.success(
        `Đã xóa sạch khu "${res.deletedName}" (${facRemoved} phòng, ${bedsRemoved} giường đã được dọn gọn).`
      );
      setEditingZone(null);
      await Promise.all([refreshZones(true), loadFacilities(true), refreshWorkers()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xóa khu KTX.');
    } finally {
      setDeleteRunning(false);
    }
  };

  const handleQuickArchiveZone = async () => {
    if (!editingZone) return;
    setSavingEdit(true);
    try {
      await upsertKtxZone({ ...editingZone, status: 'archived' });
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Chuyển khu KTX "${editingZone.name}" sang trạng thái Lưu trữ (Ngừng vận hành)`
      );
      toast.success(`Đã chuyển ${editingZone.name} sang trạng thái Lưu trữ.`);
      setEditingZone(null);
      await refreshZones(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái khu.');
    } finally {
      setSavingEdit(false);
    }
  };

  const templateCampuses = useMemo(
    () =>
      campusCards
        .filter(c => c.accRooms + c.funcRooms > 0)
        .map(c => ({
          name: c.meta.name,
          code: c.meta.code,
          dayCount: c.dayCount,
          roomCount: c.accRooms + c.funcRooms,
        })),
    [campusCards]
  );

  const otherMergeTargets = useMemo(() => {
    if (!editingZone) return [];
    return campusCards
      .filter(c => c.meta.name.toLowerCase() !== originalZoneName.toLowerCase())
      .map(c => c.meta);
  }, [campusCards, editingZone, originalZoneName]);

  const protection = deleteImpact?.protection;
  const [lockRevision, setLockRevision] = useState(0);
  const reviewName = editingZone && editTab === 'delete' ? originalZoneName : '';
  useEffect(() => {
    if (!reviewName) return;
    let live = true;
    setDeleteImpact(null);
    setDeleteConfirmed(false);
    setDeleteConfirmText('');
    setLoadingDeleteImpact(true);
    void previewKtxDeleteImpact(reviewName)
      .then(result => { if (live) setDeleteImpact(result); })
      .catch(() => { if (live) toast.error('Không xác minh được điều kiện xóa. Vui lòng tải lại.'); })
      .finally(() => { if (live) setLoadingDeleteImpact(false); });
    return () => { live = false; };
  }, [reviewName, lockRevision]);

  async function toggleProtection() {
    if (!isSuperAdmin || !protection?.configurable || !reviewName || busyModal) return;
    const action = protection.enabled ? 'Mở khóa' : 'Bật khóa';
    if (!window.confirm(action + ' bảo vệ “' + reviewName + '” cho toàn hệ thống? Thao tác này không xóa dữ liệu.')) return;
    setSavingEdit(true);
    setDeleteImpact(null);
    try {
      await setZoneProtection(protection.id, reviewName, !protection.enabled);
      toast.success('Đã cập nhật khóa bảo vệ.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể cập nhật khóa.');
    } finally {
      setSavingEdit(false);
      setLockRevision(v => v + 1);
    }
  }

  const permittedCards=useMemo(()=>{
    const allowed=getAccessibleKtxNames(currentUser?.assignedBlocks,isAdmin);
    if(!allowed)return campusCards;
    const ids=new Set(allowed.map(normKtxText));
    return campusCards.filter(c=>ids.has(normKtxText(c.meta.name)));
  },[currentUser?.assignedBlocks,isAdmin,campusCards]);

  const balanceSuggestions = useMemo(
    () =>
      buildZoneBalanceSuggestions(
        permittedCards.map(c => ({
          name: c.meta.name,
          code: c.meta.code,
          status: hub.preview.includes(c.meta.name) ? 'hidden' : c.meta.status,
          capacity: c.capacity,
          activeWorkers: c.activeWorkers,
          vacant: c.vacant,
          fillPct: c.fillPct,
        })),
        85
      ),
    [permittedCards, hub.preview]
  );

  const hubSummary = useMemo(() => {
    const activeCards = permittedCards.filter(
      c => c.meta.status === 'active' && !hub.preview.includes(c.meta.name)
    );
    const onboardingCount = permittedCards.filter(
      c => c.meta.status === 'onboarding' && !hub.preview.includes(c.meta.name)
    ).length;
    const hiddenCount = permittedCards.filter(
      c => c.meta.status === 'hidden' || hub.preview.includes(c.meta.name)
    ).length;
    const totalRooms = activeCards.reduce((n, c) => n + c.accRooms, 0);
    const totalDays = activeCards.reduce((n, c) => n + c.dayCount, 0);
    const totalWorkers = activeCards.reduce((n, c) => n + c.activeWorkers, 0);
    const totalCapacity = activeCards.reduce((n, c) => n + c.capacity, 0);
    const totalVacant = activeCards.reduce((n, c) => n + c.vacant, 0);
    const totalOpenTickets = activeCards.reduce((n, c) => n + c.openTickets, 0);
    const totalUrgentTickets = activeCards.reduce((n, c) => n + c.urgentTickets, 0);
    const totalLockedRooms = activeCards.reduce((n, c) => n + c.lockedRooms, 0);
    const fillPct =
      totalCapacity > 0
        ? Math.min(100, Math.round((totalWorkers / totalCapacity) * 100))
        : 0;
    return {
      activeCount: activeCards.length,
      onboardingCount,
      hiddenCount,
      totalRooms,
      totalDays,
      totalWorkers,
      totalCapacity,
      totalVacant,
      totalOpenTickets,
      totalUrgentTickets,
      totalLockedRooms,
      fillPct,
    };
  }, [permittedCards, hub.preview]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return permittedCards.filter(c => {
      const effectiveStatus = hub.preview.includes(c.meta.name)
        ? 'hidden'
        : c.meta.status;
      if (statusTab !== 'all' && statusTab !== effectiveStatus) return false;
      if (!q) return true;
      const haystack = [
        c.meta.name,
        c.meta.code,
        c.meta.address,
        c.meta.manager_name || '',
        c.meta.hotline || '',
        ...c.meta.aliases,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [permittedCards, hub.preview, statusTab, searchQuery]);

  const busyModal = savingEdit || renameRunning || mergeRunning || deleteRunning;

  return (
    <div className="p-4 sm:p-6 max-w-screen-2xl mx-auto space-y-4">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-surf border border-bdr2 text-pri2 flex items-center justify-center shrink-0">
            <Building2 size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold text-tx tracking-tight truncate">
              Quản lý khu KTX
            </h1>
            <p className="text-xs text-mu truncate">
              Theo dõi lấp đầy liên khu, tiếp quản khu mới, đồng bộ 3D &amp; phân quyền theo khu
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void refreshZones(true);
              void loadFacilities(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 px-3 rounded-xl bg-surf hover:bg-act border border-bdr text-xs font-semibold text-tx whitespace-nowrap cursor-pointer transition-colors"
          >
            <RefreshCw size={13} className={zonesLoading || facLoading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 px-3.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus size={14} />
              <span>Tiếp quản KTX mới</span>
            </button>
          )}
        </div>
      </div>

      {/* Flat 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 lg:divide-x divide-bdr rounded-2xl border border-bdr bg-surf overflow-hidden">
        <div className="px-4 py-3 border-r border-b lg:border-r-0 lg:border-b-0 border-bdr">
          <p className="text-[11px] font-medium text-mu">Khu đang hoạt động</p>
          <p className="mt-1 text-xl font-extrabold text-tx font-mono tabular-nums leading-none">
            {hubSummary.activeCount}
          </p>
          <p className="mt-1 text-[11px] text-mu truncate">
            {hubSummary.onboardingCount > 0 || hubSummary.hiddenCount > 0
              ? `${hubSummary.onboardingCount} thiết lập · ${hubSummary.hiddenCount} tạm ẩn`
              : `${permittedCards.length} khu trong phạm vi`}
          </p>
        </div>

        <div className="px-4 py-3 border-b lg:border-b-0 border-bdr">
          <p className="text-[11px] font-medium text-mu">Tổng phòng ở</p>
          <p className="mt-1 text-xl font-extrabold text-tx font-mono tabular-nums leading-none">
            {hubSummary.totalRooms.toLocaleString('vi-VN')}
          </p>
          <p className="mt-1 text-[11px] text-mu font-mono tabular-nums truncate">
            {hubSummary.totalDays} dãy · {hubSummary.totalLockedRooms > 0 ? `${hubSummary.totalLockedRooms} phòng khóa` : 'Không có phòng khóa'}
          </p>
        </div>

        <div className="px-4 py-3 border-r lg:border-r-0 border-bdr">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-mu">Đang ở / Sức chứa</p>
            <span className="text-[11px] font-bold font-mono tabular-nums text-tx">
              {hubSummary.fillPct}%
            </span>
          </div>
          <p className="mt-1 text-xl font-extrabold text-lnk font-mono tabular-nums leading-none">
            {hubSummary.totalWorkers.toLocaleString('vi-VN')}
            <span className="text-xs font-semibold text-mu ml-1">
              / {hubSummary.totalCapacity.toLocaleString('vi-VN')}
            </span>
          </p>
          <div className="mt-2 h-1.5 w-full rounded-full bg-page overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                hubSummary.fillPct >= 95
                  ? 'bg-dgr'
                  : hubSummary.fillPct >= 80
                    ? 'bg-wn'
                    : 'bg-ok'
              }`}
              style={{ width: `${hubSummary.fillPct}%` }}
            />
          </div>
        </div>

        <div className="px-4 py-3">
          <p className="text-[11px] font-medium text-mu">Chỗ trống sẵn sàng</p>
          <p className="mt-1 text-xl font-extrabold text-ok font-mono tabular-nums leading-none">
            {hubSummary.totalVacant.toLocaleString('vi-VN')}
          </p>
          <p className="mt-1 text-[11px] truncate">
            {hubSummary.totalOpenTickets > 0 ? (
              <span className={hubSummary.totalUrgentTickets > 0 ? 'text-dgr font-semibold' : 'text-wn font-semibold'}>
                {hubSummary.totalOpenTickets} sự cố mở
                {hubSummary.totalUrgentTickets > 0 ? ` (${hubSummary.totalUrgentTickets} khẩn)` : ''}
              </span>
            ) : (
              <span className="text-ok font-medium">Không có sự cố mở</span>
            )}
          </p>
        </div>
      </div>

      {/* Unified Toolbar: Segmented Status Tabs + Search + View Toggle + Personal Modal */}
      <HubControls
        visibilityRef={visibilityRef}
        cards={permittedCards}
        busy={zonesLoading || facLoading}
        tab={statusTab}
        setTab={setStatusTab}
        search={searchQuery}
        setSearch={setSearchQuery}
        viewMode={viewMode}
        setViewMode={setViewMode}
      />

      {/* Load-balancing Suggestion Strip */}
      {balanceSuggestions.length > 0 && (
        <div className="rounded-2xl border border-wn/40 bg-wn/8 overflow-hidden">
          <div className="flex items-center justify-between gap-2 flex-wrap px-4 py-2.5 border-b border-wn/20">
            <div className="flex items-center gap-2 text-xs font-bold text-tx">
              <AlertTriangle size={15} className="text-wn shrink-0" />
              <span>Gợi ý điều phối cân bằng tải (ngưỡng ≥85%)</span>
            </div>
            <button
              type="button"
              onClick={() => router.push('/worker-management')}
              className="text-xs font-bold text-lnk hover:underline whitespace-nowrap cursor-pointer"
            >
              Mở điều chuyển →
            </button>
          </div>
          <div className="divide-y divide-wn/20 text-xs">
            {balanceSuggestions.map(s => (
              <div
                key={s.source.name}
                className="px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
              >
                <span className="text-tx font-medium">
                  <span className="text-dgr font-bold font-mono">{s.source.code}</span>{' '}
                  <strong>{s.source.name}</strong> đang ở{' '}
                  <strong className="font-mono tabular-nums">{s.source.fillPct}%</strong> — nên chuyển{' '}
                  <strong className="font-mono tabular-nums">{s.recommendedTransfer}</strong> người
                </span>
                <span className="text-mu">
                  Gợi ý:{' '}
                  {s.targets.map((t, idx) => (
                    <span key={t.name} className="text-tx font-medium">
                      {idx > 0 ? ', ' : ''}
                      <span className="font-mono">{t.code}</span> (+{t.vacant} trống)
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Zone List: Loading / Empty / Grid View / Table View */}
      {zonesLoading && facLoading && campusCards.length === 0 ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu rounded-2xl border border-bdr bg-surf">
          <Loader2 size={18} className="animate-spin text-pri2" />
          <span>Đang tải danh mục khu KTX...</span>
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="rounded-2xl border border-bdr bg-surf px-5 py-10 text-center space-y-2">
          <p className="text-sm font-bold text-tx">
            {searchQuery.trim()
              ? 'Không tìm thấy khu phù hợp với từ khóa.'
              : 'Chưa có khu KTX nào trong nhóm này.'}
          </p>
          <p className="text-xs text-mu">
            {searchQuery.trim()
              ? `Không có khu nào khớp "${searchQuery.trim()}".`
              : 'Thử chuyển sang mục Tất cả hoặc thêm khu KTX mới.'}
          </p>
          {(searchQuery.trim() || statusTab !== 'all') && (
            <div className="pt-2 flex items-center justify-center gap-2">
              {searchQuery.trim() && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="px-3 py-1.5 rounded-lg border border-bdr bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer"
                >
                  Xóa tìm kiếm
                </button>
              )}
              {statusTab !== 'all' && (
                <button
                  type="button"
                  onClick={() => setStatusTab('all')}
                  className="px-3 py-1.5 rounded-lg border border-bdr bg-page hover:bg-act text-xs font-semibold text-lnk cursor-pointer"
                >
                  Xem tất cả ({permittedCards.length})
                </button>
              )}
            </div>
          )}
        </div>
      ) : viewMode === 'table' ? (
        /* High-Density Comparison Table View */
        <div className="rounded-2xl border border-bdr bg-surf overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-xs text-left">
              <thead className="bg-side border-b border-bdr text-[11px] font-bold text-mu uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Khu KTX</th>
                  <th className="px-3 py-3">Trạng thái</th>
                  <th className="px-3 py-3 text-right">Dãy / Phòng</th>
                  <th className="px-3 py-3 text-right">Đang ở / Chỗ</th>
                  <th className="px-3 py-3 text-right">Trống</th>
                  <th className="px-3 py-3 w-36">Lấp đầy</th>
                  <th className="px-3 py-3">Sự cố / Khóa</th>
                  <th className="px-3 py-3">Phụ trách</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bdr">
                {filteredCards.map(card => {
                  const { meta } = card;
                  const hidden = meta.status === 'hidden' || hub.preview.includes(meta.name);
                  const accent = getKtxAccentToken(meta.accent_color);
                  const barColor =
                    card.fillPct >= 95 ? 'bg-dgr' : card.fillPct >= 80 ? 'bg-wn' : 'bg-ok';
                  const statusText = hidden
                    ? meta.status === 'hidden'
                      ? 'Tạm ẩn'
                      : 'Ẩn thử'
                    : meta.status === 'archived'
                      ? 'Lưu trữ'
                      : meta.status === 'onboarding'
                        ? 'Thiết lập'
                        : 'Hoạt động';
                  const statusColor = hidden
                    ? 'text-wn'
                    : meta.status === 'archived'
                      ? 'text-mu'
                      : meta.status === 'onboarding'
                        ? 'text-wn'
                        : 'text-ok';
                  const eyeLabel = (hidden ? 'Hiện lại ' : 'Kiểm tra trước khi ẩn ') + meta.name;

                  return (
                    <tr
                      key={meta.name}
                      className={`hover:bg-act/45 transition-colors ${
                        meta.status === 'archived' || hidden ? 'opacity-75' : ''
                      }`}
                    >
                      <td className="px-4 py-3 max-w-[260px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`font-mono text-[11px] font-extrabold shrink-0 ${accent.textClass}`}>
                            {meta.code}
                          </span>
                          <span className="font-bold text-tx truncate">{meta.name}</span>
                        </div>
                        <p className="text-[11px] text-mu truncate mt-0.5">
                          {meta.address || 'Chưa cập nhật địa chỉ'}
                        </p>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={`font-bold ${statusColor}`}>{statusText}</span>
                        {!card.isRegistered && (
                          <span className="block text-[10.5px] text-wn font-medium">
                            Chưa đăng ký chuẩn
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-tx whitespace-nowrap">
                        {card.dayCount} · {card.accRooms}P
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="font-bold text-lnk">
                          {card.activeWorkers.toLocaleString('vi-VN')}
                        </span>
                        <span className="text-mu">
                          {' '}/ {card.capacity.toLocaleString('vi-VN')}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-ok whitespace-nowrap">
                        {card.vacant.toLocaleString('vi-VN')}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full bg-page overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{ width: `${card.fillPct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums font-bold text-tx w-9 text-right">
                            {card.fillPct}%
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {card.openTickets > 0 || card.lockedRooms > 0 ? (
                          <span className={card.urgentTickets > 0 ? 'text-dgr font-semibold' : 'text-wn font-semibold'}>
                            {card.openTickets > 0 ? `${card.openTickets} sự cố` : ''}
                            {card.openTickets > 0 && card.lockedRooms > 0 ? ' · ' : ''}
                            {card.lockedRooms > 0 ? `${card.lockedRooms} khóa` : ''}
                          </span>
                        ) : (
                          <span className="text-ok font-medium">Ổn định</span>
                        )}
                      </td>
                      <td className="px-3 py-3 max-w-[160px]">
                        {meta.manager_name || meta.hotline ? (
                          <div className="min-w-0">
                            {meta.manager_name && (
                              <p className="text-tx font-medium truncate">{meta.manager_name}</p>
                            )}
                            {meta.hotline && (
                              <p className="text-[11px] text-mu font-mono tabular-nums truncate">
                                {meta.hotline}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-mu/70">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {!hidden && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedKtxScope(meta.name);
                                  router.push('/facilities?tab=facilities');
                                }}
                                title="Vào quản lý khu"
                                className="inline-flex h-7 items-center gap-1 rounded-lg bg-pri hover:bg-pri2 px-2.5 text-[11px] font-bold text-white cursor-pointer"
                              >
                                <span>Vào</span>
                                <ArrowRight size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedKtxScope(meta.name);
                                  router.push(`/report-dashboard?tab=toan-khu&ktx=${encodeURIComponent(meta.name)}`);
                                }}
                                title="Thống kê khu"
                                aria-label={`Thống kê ${meta.name}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-bdr bg-page hover:bg-act text-lnk cursor-pointer"
                              >
                                <BarChart3 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedKtxScope(meta.name);
                                  router.push(`/ktx-3d?ktx=${encodeURIComponent(meta.name)}`);
                                }}
                                title="Bản đồ 3D"
                                aria-label={`Bản đồ 3D ${meta.name}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-bdr bg-page hover:bg-act text-ok cursor-pointer"
                              >
                                <Box size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedKtxScope(meta.name);
                                  router.push(`/qr-portal?ktx=${encodeURIComponent(meta.name)}`);
                                }}
                                title="Bộ mã QR"
                                aria-label={`Bộ mã QR ${meta.name}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-bdr bg-page hover:bg-act text-wn cursor-pointer"
                              >
                                <QrCode size={13} />
                              </button>
                            </>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => openEditModal(meta, 'info')}
                              title="Cấu hình, đổi tên / gộp khu"
                              aria-label={`Cấu hình ${meta.name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-bdr bg-page hover:bg-act text-mu hover:text-tx cursor-pointer"
                            >
                              <Pencil size={12} />
                            </button>
                          )}
                          {isSuperAdmin && (meta.status === 'active' || meta.status === 'hidden') && (
                            <button
                              type="button"
                              title={eyeLabel}
                              aria-label={eyeLabel}
                              disabled={zonesLoading || facLoading}
                              onClick={() => visibilityRef.current?.(meta.name)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-bdr bg-page hover:bg-act text-mu hover:text-lnk disabled:opacity-40 cursor-pointer"
                            >
                              {hidden ? <EyeOff size={13} className="text-wn" /> : <Eye size={13} />}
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
        </div>
      ) : (
        /* Refined Campus Cards Grid */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCards.map(card => {
            const { meta } = card;
            const hidden = meta.status === 'hidden' || hub.preview.includes(meta.name);
            const label = (hidden ? 'Hiện lại ' : 'Kiểm tra trước khi ẩn ') + meta.name;
            const eye = isSuperAdmin && (meta.status === 'active' || meta.status === 'hidden') && (
              <button
                type="button"
                title={label}
                aria-label={label}
                disabled={zonesLoading || facLoading}
                className="inline-flex items-center justify-center h-7 w-7 rounded-lg text-mu hover:text-lnk hover:bg-act focus-visible:ring-2 focus-visible:ring-pri2/50 disabled:opacity-40 transition-colors cursor-pointer"
                onClick={e => {
                  e.stopPropagation();
                  setOpenMenuZone(null);
                  visibilityRef.current?.(meta.name);
                }}
              >
                {hidden ? <EyeOff size={15} aria-hidden className="text-wn" /> : <Eye size={15} aria-hidden />}
              </button>
            );
            const accent = getKtxAccentToken(meta.accent_color);
            const barColor =
              card.fillPct >= 95 ? 'bg-dgr' : card.fillPct >= 80 ? 'bg-wn' : 'bg-ok';

            if (hidden) {
              return (
                <div
                  key={meta.name}
                  className="rounded-2xl bg-surf border border-bdr p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`font-mono text-xs font-extrabold ${accent.textClass}`}>
                          {meta.code}
                        </span>
                        <h3 className="text-sm font-extrabold text-tx truncate">{meta.name}</h3>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">{eye}</div>
                    </div>
                    <p className="text-xs text-wn font-semibold">
                      {meta.status === 'hidden' ? 'Đang tạm ẩn' : 'Đang tạm ẩn thử'}
                    </p>
                    <p className="text-xs text-mu font-mono tabular-nums">
                      {card.accRooms} phòng · {card.capacity.toLocaleString('vi-VN')} chỗ · {card.openTickets} sự cố mở
                    </p>
                  </div>
                  {isAdmin && (
                    <div className="pt-2.5 border-t border-bdr flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(meta, 'info')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-page hover:bg-act border border-bdr text-xs font-semibold text-tx cursor-pointer"
                      >
                        <Pencil size={12} className="text-lnk" />
                        <span>Cấu hình / Alias</span>
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => openEditModal(meta, 'delete')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-page hover:bg-dgrbg/40 border border-bdr text-xs font-semibold text-dgr cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>Bảo vệ &amp; xóa</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            }

            const statusText =
              meta.status === 'archived'
                ? 'Đã lưu trữ'
                : meta.status === 'onboarding'
                  ? 'Đang thiết lập'
                  : 'Hoạt động';
            const statusColor =
              meta.status === 'archived'
                ? 'text-mu'
                : meta.status === 'onboarding'
                  ? 'text-wn'
                  : 'text-ok';
            const renderLabel = card.isVincons
              ? '3D Vincons'
              : card.maxFloor > 1
                ? `3D ${card.maxFloor} tầng`
                : '3D đa khu';

            const menuOpen = openMenuZone === meta.name;
            const hasHotSignal = card.openTickets > 0 || card.lockedRooms > 0;

            return (
              <div
                key={meta.name}
                className={`rounded-2xl bg-surf border border-bdr hover:border-pri2/50 p-4 flex flex-col justify-between gap-3.5 transition-colors relative ${
                  meta.status === 'archived' ? 'opacity-75' : ''
                }`}
              >
                <div className="space-y-3">
                  {/* Top Title Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className={`font-mono text-xs font-extrabold tracking-tight shrink-0 ${accent.textClass}`}>
                          {meta.code}
                        </span>
                        <h3 className="text-[15px] font-extrabold text-tx truncate">{meta.name}</h3>
                      </div>
                      <p className="text-[11.5px] text-mu mt-0.5 flex items-center gap-1 min-w-0">
                        <MapPin size={11} className="shrink-0 text-ic" />
                        <span className={meta.address ? 'truncate' : 'truncate italic opacity-75'}>
                          {meta.address || 'Chưa cập nhật địa chỉ khu'}
                        </span>
                      </p>
                    </div>

                    <div className="relative shrink-0 flex items-center gap-0.5" onClick={e => e.stopPropagation()}>
                      {eye}
                      <button
                        type="button"
                        onClick={() => setOpenMenuZone(menuOpen ? null : meta.name)}
                        className={`h-7 w-7 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                          menuOpen
                            ? 'bg-act border-pri2 text-tx'
                            : 'border-transparent text-mu hover:text-tx hover:bg-act'
                        }`}
                        title="Tác vụ khác cho khu KTX"
                        aria-label={`Tác vụ khác cho ${meta.name}`}
                        aria-expanded={menuOpen}
                      >
                        <MoreHorizontal size={15} />
                      </button>

                      {menuOpen && (
                        <div className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-surf border border-bdr2 shadow-xl py-1.5 z-30 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuZone(null);
                              setSelectedKtxScope(meta.name);
                              router.push(`/ktx-3d?ktx=${encodeURIComponent(meta.name)}`);
                            }}
                            className="w-full px-3 py-2 flex items-center gap-2 text-left text-tx hover:bg-act cursor-pointer"
                          >
                            <Box size={14} className="text-ok shrink-0" />
                            <span>Bản đồ 3D khu này</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuZone(null);
                              setSelectedKtxScope(meta.name);
                              router.push(`/qr-portal?ktx=${encodeURIComponent(meta.name)}`);
                            }}
                            className="w-full px-3 py-2 flex items-center gap-2 text-left text-tx hover:bg-act cursor-pointer"
                          >
                            <QrCode size={14} className="text-wn shrink-0" />
                            <span>Bộ mã QR khu này</span>
                          </button>

                          {isAdmin && (
                            <>
                              <div className="my-1 border-t border-bdr" />
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuZone(null);
                                  setExpandingZone(meta);
                                }}
                                className="w-full px-3 py-2 flex items-center gap-2 text-left text-tx hover:bg-act cursor-pointer"
                              >
                                <PlusSquare size={14} className="text-pri2 shrink-0" />
                                <span>Mở rộng dãy / phòng</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuZone(null);
                                  openEditModal(meta, 'info');
                                }}
                                className="w-full px-3 py-2 flex items-center gap-2 text-left text-tx hover:bg-act cursor-pointer"
                              >
                                <Pencil size={14} className="text-lnk shrink-0" />
                                <span>Sửa, đổi tên / gộp khu</span>
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuZone(null);
                                    openEditModal(meta, 'delete');
                                  }}
                                  className={`w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-dgrbg/40 cursor-pointer ${
                                    card.activeWorkers === 0 ? 'text-dgr' : 'text-wn'
                                  }`}
                                >
                                  <Trash2 size={14} className="shrink-0" />
                                  <span>
                                    Bảo vệ &amp; xóa
                                  </span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Metadata & Contact Line */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-mu">
                    <span className={`font-bold ${statusColor}`}>{statusText}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-tx/80">{renderLabel}</span>
                    {!card.isRegistered && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-wn font-semibold">Chưa đăng ký chuẩn</span>
                      </>
                    )}
                    {meta.aliases.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className="inline-flex items-center gap-1"
                          title={`Định danh QR cũ: ${meta.aliases.join(', ')}`}
                        >
                          <Tag size={10} className="text-ic" />
                          <span>{meta.aliases.length} alias QR</span>
                        </span>
                      </>
                    )}
                  </div>

                  {/* Flat 3-Column Metrics Row */}
                  <div className="grid grid-cols-3 divide-x divide-bdr rounded-xl border border-bdr bg-page/55 py-2.5">
                    <div className="px-3">
                      <p className="text-[10.5px] text-mu font-medium">Dãy / Phòng</p>
                      <p className="text-sm font-extrabold text-tx font-mono tabular-nums mt-0.5">
                        {card.dayCount} · {card.accRooms}P
                      </p>
                    </div>
                    <div className="px-3">
                      <p className="text-[10.5px] text-mu font-medium">Đang ở</p>
                      <p className="text-sm font-extrabold text-lnk font-mono tabular-nums mt-0.5">
                        {card.activeWorkers.toLocaleString('vi-VN')}
                      </p>
                    </div>
                    <div className="px-3">
                      <p className="text-[10.5px] text-mu font-medium">Chỗ trống</p>
                      <p className="text-sm font-extrabold text-ok font-mono tabular-nums mt-0.5">
                        {card.vacant.toLocaleString('vi-VN')}
                      </p>
                    </div>
                  </div>

                  {/* Occupancy Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-mu font-medium">Lấp đầy</span>
                      <span className="font-mono tabular-nums font-bold text-tx">
                        {card.activeWorkers.toLocaleString('vi-VN')} /{' '}
                        {card.capacity.toLocaleString('vi-VN')} · {card.fillPct}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-page overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${card.fillPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Live Status & Manager Contact */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {hasHotSignal ? (
                      <div className="flex items-center gap-1.5 text-wn font-semibold truncate">
                        <Wrench
                          size={12}
                          className={card.urgentTickets > 0 ? 'text-dgr shrink-0' : 'text-wn shrink-0'}
                        />
                        <span className={card.urgentTickets > 0 ? 'text-dgr truncate' : 'truncate'}>
                          {card.openTickets > 0
                            ? `${card.openTickets} sự cố mở${card.urgentTickets > 0 ? ` (${card.urgentTickets} khẩn)` : ''}`
                            : ''}
                          {card.openTickets > 0 && card.lockedRooms > 0 ? ' · ' : ''}
                          {card.lockedRooms > 0 ? `${card.lockedRooms} phòng khóa` : ''}
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-ok font-medium">
                        <CheckCircle2 size={12} className="shrink-0" />
                        <span>Ổn định</span>
                      </div>
                    )}

                    {(meta.manager_name || meta.hotline) && (
                      <div className="flex items-center gap-2 text-mu min-w-0 truncate">
                        {meta.manager_name && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <UserRound size={11} className="shrink-0 text-ic" />
                            <span className="truncate">{meta.manager_name}</span>
                          </span>
                        )}
                        {meta.hotline && (
                          <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0">
                            <Phone size={10} className="shrink-0 text-ic" />
                            <span>{meta.hotline}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Footer: Primary + Quick Jump Buttons */}
                <div className="pt-3 border-t border-bdr flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push('/facilities?tab=facilities');
                    }}
                    className="flex-1 inline-flex h-8 items-center justify-center gap-1.5 px-3 rounded-lg bg-pri hover:bg-pri2 text-white text-xs font-bold whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <Users size={13} className="shrink-0" />
                    <span>Vào khu</span>
                    <ArrowRight size={12} className="shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push(`/report-dashboard?tab=toan-khu&ktx=${encodeURIComponent(meta.name)}`);
                    }}
                    title="Thống kê khu"
                    className="inline-flex h-8 items-center justify-center gap-1 px-2.5 rounded-lg bg-page hover:bg-act border border-bdr text-xs font-semibold text-tx whitespace-nowrap cursor-pointer transition-colors"
                  >
                    <BarChart3 size={13} className="text-lnk shrink-0" />
                    <span>Thống kê</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push(`/ktx-3d?ktx=${encodeURIComponent(meta.name)}`);
                    }}
                    title="Bản đồ 3D khu này"
                    aria-label={`Bản đồ 3D ${meta.name}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-page hover:bg-act border border-bdr text-ok shrink-0 cursor-pointer transition-colors"
                  >
                    <Box size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push(`/qr-portal?ktx=${encodeURIComponent(meta.name)}`);
                    }}
                    title="Bộ mã QR khu này"
                    aria-label={`Bộ mã QR ${meta.name}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-page hover:bg-act border border-bdr text-wn shrink-0 cursor-pointer transition-colors"
                  >
                    <QrCode size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Compact RBAC Hint Footer */}
      <div className="rounded-2xl bg-side border border-bdr px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <ShieldCheck size={16} className="text-ok shrink-0" />
          <p className="text-xs text-mu leading-snug">
            <strong className="text-tx">Phân quyền theo khu:</strong> Bật{' '}
            <strong>Quản lý toàn khu</strong> hoặc gán phạm vi cụ thể trong{' '}
            <strong>Quản Trị Hệ Thống</strong> để giới hạn dữ liệu từng cán bộ.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => router.push('/user-management')}
            className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr text-xs font-semibold text-lnk whitespace-nowrap cursor-pointer shrink-0"
          >
            Phân quyền tài khoản →
          </button>
        )}
      </div>

      {/* Onboarding Wizard Modal */}
      {wizardOpen && (
        <KtxOnboardingWizardModal
          existingKtxNames={campusCards.map(c => c.meta.name)}
          templateCampuses={templateCampuses}
          allFacilities={facilities}
          onClose={() => setWizardOpen(false)}
          onSuccess={() => {
            void refreshZones(true);
            void loadFacilities(true);
          }}
        />
      )}

      {/* Expand Existing KTX Zone Blocks / Rooms Modal */}
      {expandingZone && (
        <KtxExpandRoomsModal
          zone={expandingZone}
          allFacilities={facilities}
          templateCampuses={templateCampuses}
          onClose={() => setExpandingZone(null)}
          onSuccess={() => {
            void refreshZones(true);
            void loadFacilities(true);
          }}
        />
      )}

      {/* Upgraded Edit / Atomic Rename / Merge Zone Modal */}
      {editingZone && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-scrim fade-in"
          onClick={() => !busyModal && setEditingZone(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg bg-surf border border-bdr2 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            {/* Modal Header */}
            <div className="px-5 py-3.5 bg-side border-b border-bdr flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${getKtxAccentToken(editingZone.accent_color).dotClass}`}
                />
                <h3 className="text-sm font-extrabold text-tx truncate">
                  Quản trị khu: {originalZoneName}
                </h3>
              </div>
              <button
                type="button"
                disabled={busyModal}
                onClick={() => setEditingZone(null)}
                className="p-1 rounded-lg text-mu hover:text-tx cursor-pointer disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Section Tabs */}
            <div className="px-5 pt-2.5 bg-side/50 border-b border-bdr flex items-center gap-4 text-xs overflow-x-auto shrink-0">
              <button
                type="button"
                onClick={() => setEditTab('info')}
                className={`pb-2.5 font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  editTab === 'info'
                    ? 'border-pri text-tx'
                    : 'border-transparent text-mu hover:text-tx'
                }`}
              >
                Thông tin &amp; Nhận diện
              </button>
              <button
                type="button"
                onClick={() => setEditTab('rename')}
                className={`pb-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  editTab === 'rename'
                    ? 'border-pri text-tx'
                    : 'border-transparent text-mu hover:text-tx'
                }`}
              >
                <ArrowRightLeft size={12} />
                <span>Đổi tên</span>
              </button>
              {otherMergeTargets.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditTab('merge')}
                  className={`pb-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    editTab === 'merge'
                      ? 'border-pri text-tx'
                      : 'border-transparent text-mu hover:text-tx'
                  }`}
                >
                  <GitMerge size={12} />
                  <span>Gộp khu</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => { if (editTab !== 'delete') { setDeleteImpact(null); setEditTab('delete'); } }}
                  className={`pb-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    editTab === 'delete'
                      ? 'border-dgr text-dgr'
                      : 'border-transparent text-mu hover:text-dgr'
                  }`}
                >
                  <Trash2 size={12} />
                  <span>Bảo vệ &amp; xóa</span>
                </button>
              )}
            </div>

            {/* Tab 1: Metadata, Color Accent, Render Profile & Aliases */}
            {editTab === 'info' && (
              <form onSubmit={handleSaveEdit} className="flex flex-col flex-1 min-h-0">
                <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-tx mb-1">Mã viết tắt</label>
                      <input
                        type="text"
                        value={editingZone.code}
                        onChange={e =>
                          setEditingZone({
                            ...editingZone,
                            code: e.target.value.toUpperCase().slice(0, 8),
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-mono font-bold text-tx"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-tx mb-1">Trạng thái vận hành</label>
                      <select
                        value={editingZone.status}
                        disabled={editingZone.status === 'hidden'}
                        onChange={e =>
                          setEditingZone({
                            ...editingZone,
                            status: e.target.value as KtxZoneStatus,
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-semibold text-tx disabled:opacity-70"
                      >
                        <option value="active">Đang vận hành</option>
                        <option value="onboarding">Đang thiết lập</option>
                        {editingZone.status === 'hidden' && (
                          <option value="hidden">Tạm ẩn (mở lại bằng nút Mắt)</option>
                        )}
                        <option value="archived">Lưu trữ (Ngừng vận hành)</option>
                      </select>
                    </div>
                  </div>

                  {/* Subtle Zone Accent Color Swatches */}
                  <div>
                    <label className="block font-bold text-tx mb-1.5">
                      Màu nhận diện khu (hiển thị trên thanh phạm vi &amp; bảng hợp nhất)
                    </label>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      {KTX_ACCENT_KEYS.map(key => {
                        const tok = KTX_ACCENT_PALETTE[key];
                        const active = editingZone.accent_color === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() =>
                              setEditingZone({ ...editingZone, accent_color: key as KtxAccentColor })
                            }
                            className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border text-[11px] font-semibold transition-colors cursor-pointer ${
                              active
                                ? 'bg-act border-pri2 text-tx'
                                : 'bg-page border-bdr text-mu hover:text-tx'
                            }`}
                            title={tok.label}
                          >
                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${tok.dotClass}`} />
                            {active && <Check size={11} className="text-tx shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 3D Render Profile + Layout Style */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-tx mb-1">Bộ dựng Bản đồ 3D</label>
                      <select
                        value={editingZone.render_profile}
                        onChange={e =>
                          setEditingZone({
                            ...editingZone,
                            render_profile: e.target.value as KtxRenderProfile,
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-semibold text-tx"
                      >
                        <option value="vincons_bespoke">Chuẩn Vincons 6 dãy (Bản vẽ riêng)</option>
                        <option value="parametric_auto">Tự động đa dãy / nhiều tầng</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-tx mb-1">Kiểu kiến trúc khu</label>
                      <select
                        value={editingZone.layout_style}
                        onChange={e =>
                          setEditingZone({
                            ...editingZone,
                            layout_style: e.target.value as KtxLayoutStyle,
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-semibold text-tx"
                      >
                        <option value="rows">Dãy trệt công trường</option>
                        <option value="multistory">Tòa nhà nhiều tầng</option>
                        <option value="mixed">Hỗn hợp (Tòa + Dãy)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-tx mb-1">Địa chỉ khu KTX</label>
                    <input
                      type="text"
                      value={editingZone.address}
                      onChange={e => setEditingZone({ ...editingZone, address: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx"
                    />
                  </div>

                  {/* Per-zone operational configuration (contact & policy) */}
                  <div className="pt-2 border-t border-bdr space-y-3">
                    <p className="font-bold text-tx">Cấu hình riêng theo khu KTX</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-mu mb-1">Trưởng khu phụ trách</label>
                        <input
                          type="text"
                          value={editingZone.manager_name || ''}
                          onChange={e =>
                            setEditingZone({ ...editingZone, manager_name: e.target.value })
                          }
                          placeholder="VD: Nguyễn Văn A"
                          className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-mu mb-1">Hotline trực khu</label>
                        <input
                          type="text"
                          value={editingZone.hotline || ''}
                          onChange={e =>
                            setEditingZone({ ...editingZone, hotline: e.target.value })
                          }
                          placeholder="VD: 0901 234 567"
                          className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx font-mono"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-mu mb-1">Giờ giới nghiêm riêng (0–23)</label>
                        <input
                          type="number"
                          min="0"
                          max="23"
                          value={editingZone.curfew_hour ?? ''}
                          onChange={e =>
                            setEditingZone({
                              ...editingZone,
                              curfew_hour: e.target.value === '' ? null : Math.min(23, Math.max(0, Number(e.target.value))),
                            })
                          }
                          placeholder="Mặc định hệ thống"
                          className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-mu mb-1">Hạn tạm trú riêng (ngày)</label>
                        <input
                          type="number"
                          min="1"
                          max="365"
                          value={editingZone.tam_tru_limit_days ?? ''}
                          onChange={e =>
                            setEditingZone({
                              ...editingZone,
                              tam_tru_limit_days: e.target.value === '' ? null : Math.min(365, Math.max(1, Number(e.target.value))),
                            })
                          }
                          placeholder="Mặc định hệ thống"
                          className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-tx mb-1">Ghi chú quản lý</label>
                    <textarea
                      rows={2}
                      value={editingZone.manager_note}
                      onChange={e =>
                        setEditingZone({ ...editingZone, manager_note: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx"
                    />
                  </div>

                  {/* Aliases List (Old QR Sticker Preservation) */}
                  {editingZone.aliases.length > 0 && (
                    <div className="pt-2 border-t border-bdr space-y-1.5">
                      <p className="font-bold text-tx">
                        Định danh cũ đang được tự động quy đổi ({editingZone.aliases.length})
                      </p>
                      <p className="text-[11px] text-mu">
                        Các tem QR đã in hoặc file Excel cũ chứa tên bên dưới sẽ tự động chuyển về{' '}
                        <strong className="text-tx">{editingZone.name}</strong>.
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {editingZone.aliases.map(alias => (
                          <span
                            key={alias}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-page border border-bdr text-[11px] font-medium text-tx"
                          >
                            <span>{alias}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingZone({
                                  ...editingZone,
                                  aliases: editingZone.aliases.filter(a => a !== alias),
                                })
                              }
                              className="text-mu hover:text-dgr cursor-pointer"
                              title="Xóa định danh cũ này"
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-5 py-3 bg-side border-t border-bdr flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => setEditingZone(null)}
                    className="px-3.5 py-2 rounded-xl bg-surf border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingEdit && <Loader2 size={13} className="animate-spin" />}
                    <span>Lưu thay đổi</span>
                  </button>
                </div>
              </form>
            )}

            {/* Tab 2: 2-Step Safe Atomic Rename */}
            {editTab === 'rename' && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
                  <div className="rounded-xl bg-page border border-bdr2 p-3.5 space-y-1 text-mu leading-relaxed">
                    <p className="font-bold text-tx">Khi nào nên Đổi tên vs. Tạo khu mới?</p>
                    <p>
                      • <strong>Đổi tên tại đây</strong> khi vẫn là cơ sở vật lý hiện tại, chỉ đổi
                      tên gọi hiển thị — toàn bộ công nhân, phòng, giường, bảo trì, phân quyền và
                      bản vẽ 3D sẽ được đồng bộ trong 1 giao dịch.
                    </p>
                    <p>
                      • Nếu bạn <strong>tiếp quản địa điểm mới hoàn toàn</strong> (VD: KTX Hóc Môn
                      1), hãy dùng nút <em>Tiếp quản KTX mới</em> ở ngoài để giữ nguyên lịch sử khu
                      cũ.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-bold text-tx">
                      Tên khu KTX mới (hiện tại: <span className="text-lnk">{originalZoneName}</span>)
                    </label>
                    <input
                      type="text"
                      value={renameTargetName}
                      onChange={e => {
                        setRenameTargetName(e.target.value);
                        setRenameConfirmed(false);
                      }}
                      placeholder="VD: KTX Hóc Môn 1"
                      className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm font-bold text-tx focus:outline-none focus:border-pri2"
                    />
                    {(renameTargetName.includes(' - ') || renameTargetName.includes('||')) && (
                      <p className="text-[11px] font-semibold text-dgr">
                        Tên khu không được chứa ký tự &quot; - &quot; hoặc &quot;||&quot; để tránh lỗi phân quyền và khóa phòng.
                      </p>
                    )}
                  </div>

                  {/* Step 1: Impact Preview */}
                  <div className="rounded-xl bg-page border border-bdr p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-tx">
                        Bước 1 · Phạm vi dữ liệu sẽ tự động đồng bộ
                      </span>
                      {loadingImpact && <Loader2 size={13} className="animate-spin text-pri2" />}
                    </div>
                    {impactPreview ? (
                      <div className="grid grid-cols-3 gap-2 pt-1 font-mono tabular-nums">
                        <div className="text-mu">
                          Công nhân:{' '}
                          <strong className="text-tx">{impactPreview.workers}</strong>
                        </div>
                        <div className="text-mu">
                          Phòng CSVC:{' '}
                          <strong className="text-tx">{impactPreview.facilities}</strong>
                        </div>
                        <div className="text-mu">
                          Giường:{' '}
                          <strong className="text-tx">{impactPreview.beds}</strong>
                        </div>
                        <div className="text-mu">
                          Phiếu bảo trì:{' '}
                          <strong className="text-tx">{impactPreview.tickets}</strong>
                        </div>
                        <div className="text-mu">
                          Đơn QR:{' '}
                          <strong className="text-tx">{impactPreview.registrations}</strong>
                        </div>
                        <div className="text-mu">
                          Tài khoản CB:{' '}
                          <strong className="text-tx">{impactPreview.profiles}</strong>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-mu">
                        Đang thống kê số bản ghi liên kết với {originalZoneName}...
                      </p>
                    )}
                    <p className="text-[11px] text-mu pt-1 border-t border-bdr">
                      Đồng thời tự động cập nhật <code className="font-mono">khoa_tra_cuu</code>,
                      thứ tự Dãy/Phòng, nhãn 3D, bản vẽ 3D và giữ nguyên chế độ dựng{' '}
                      <strong className="text-tx">
                        {editingZone.render_profile === 'vincons_bespoke'
                          ? '3D Chuẩn Vincons'
                          : '3D Tự động'}
                      </strong>
                      .
                    </p>
                  </div>

                  {/* Keep Alias Checkbox */}
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={keepOldAsAlias}
                      onChange={e => setKeepOldAsAlias(e.target.checked)}
                      className="mt-0.5 rounded border-bdr2 accent-pri"
                    />
                    <span className="text-tx leading-relaxed">
                      <strong>Giữ tên cũ trong danh sách Alias</strong> — mọi tem mã QR đã in dán
                      trên cửa phòng/cổng và file Excel cũ vẫn tự động nhận diện sang tên mới.
                    </span>
                  </label>

                  {/* Step 2: Explicit Confirm */}
                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-wn/10 border border-wn/30 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={renameConfirmed}
                      onChange={e => setRenameConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-wn accent-pri"
                    />
                    <span className="text-tx leading-relaxed">
                      <strong>Bước 2 · Xác nhận:</strong> Tôi hiểu hệ thống sẽ đổi tên đồng bộ từ{' '}
                      <strong className="text-lnk">{originalZoneName}</strong> sang{' '}
                      <strong className="text-ok">
                        {renameTargetName.trim() || '(chưa nhập)'}
                      </strong>{' '}
                      trên toàn bộ dữ liệu liên quan.
                    </span>
                  </label>
                </div>

                <div className="px-5 py-3 bg-side border-t border-bdr flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={renameRunning}
                    onClick={() => setEditingZone(null)}
                    className="px-3.5 py-2 rounded-xl bg-surf border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={
                      renameRunning ||
                      !renameConfirmed ||
                      !renameTargetName.trim() ||
                      renameTargetName.trim() === originalZoneName
                    }
                    onClick={() => void handleExecuteAtomicRename()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer disabled:opacity-45"
                  >
                    {renameRunning ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ArrowRightLeft size={13} />
                    )}
                    <span>
                      {renameRunning ? 'Đang đồng bộ toàn hệ thống...' : 'Thực thi đổi tên ngay'}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Tab 3: Merge Duplicate / Orphan Zone */}
            {editTab === 'merge' && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
                  <div className="rounded-xl bg-dgrbg/50 border border-dgr/30 p-3.5 flex items-start gap-2.5 text-tx leading-relaxed">
                    <AlertTriangle size={16} className="text-dgr shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-dgr">Gộp khu lệch tên / khu trùng về khu chuẩn</p>
                      <p className="text-mu mt-0.5">
                        Toàn bộ công nhân, phòng, giường, phiếu bảo trì và quyền cán bộ thuộc{' '}
                        <strong className="text-tx">{originalZoneName}</strong> sẽ được chuyển sang
                        khu đích bên dưới, và <strong className="text-tx">{originalZoneName}</strong>{' '}
                        sẽ được lưu làm Alias để tem QR cũ không bị lỗi.
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-tx mb-1">Chọn Khu KTX đích (giữ lại)</label>
                    <select
                      value={mergeTargetName}
                      onChange={e => {
                        setMergeTargetName(e.target.value);
                        setMergeConfirmed(false);
                      }}
                      className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm font-bold text-tx"
                    >
                      {otherMergeTargets.map(t => (
                        <option key={t.name} value={t.name}>
                          [{t.code}] {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {impactPreview && (
                    <div className="rounded-xl bg-page border border-bdr p-3 text-[11.5px] text-mu font-mono tabular-nums">
                      Sẽ chuyển: <strong className="text-tx">{impactPreview.workers}</strong> công
                      nhân · <strong className="text-tx">{impactPreview.facilities}</strong> phòng ·{' '}
                      <strong className="text-tx">{impactPreview.beds}</strong> giường ·{' '}
                      <strong className="text-tx">{impactPreview.tickets}</strong> phiếu bảo trì
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 p-3 rounded-xl bg-dgrbg/35 border border-dgr/30 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={mergeConfirmed}
                      onChange={e => setMergeConfirmed(e.target.checked)}
                      className="mt-0.5 rounded border-dgr accent-dgr"
                    />
                    <span className="text-tx leading-relaxed">
                      Tôi xác nhận gộp toàn bộ dữ liệu từ{' '}
                      <strong>{originalZoneName}</strong> vào{' '}
                      <strong>{mergeTargetName}</strong> và xóa mục khu trùng thừa.
                    </span>
                  </label>
                </div>

                <div className="px-5 py-3 bg-side border-t border-bdr flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={mergeRunning}
                    onClick={() => setEditingZone(null)}
                    className="px-3.5 py-2 rounded-xl bg-surf border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={mergeRunning || !mergeConfirmed || !mergeTargetName}
                    onClick={() => void handleExecuteMerge()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white text-xs font-bold cursor-pointer disabled:opacity-45"
                  >
                    {mergeRunning ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <GitMerge size={13} />
                    )}
                    <span>{mergeRunning ? 'Đang gộp khu...' : 'Xác nhận Gộp khu'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Tab 4: Safe Atomic Zone Deletion (Danger Zone with Live Impact Preview) */}
            {editTab === 'delete' && isAdmin && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
                  {protection && (
                    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-bdr p-4">
                      <div className="space-y-1">
                        <strong className={protection.enabled ? 'text-ok' : 'text-tx'}>
                          {protection.enabled ? 'Đang bảo vệ khu' : 'Chưa bật khóa bảo vệ'}
                        </strong>
                        <p className="text-mu">Khóa ngăn xóa khu và gộp khu này vào khu khác.</p>
                        {!protection.configurable && <p className="text-mu">Cần cập nhật Supabase để tùy chỉnh khóa.</p>}
                      </div>
                      {isSuperAdmin && protection.configurable && (
                        <button type="button" disabled={busyModal} onClick={toggleProtection}
                          className="rounded-xl border border-bdr2 px-3 py-2 font-bold hover:bg-act">
                          {protection.enabled ? 'Mở khóa' : 'Bật bảo vệ'}
                        </button>
                      )}
                    </section>
                  )}
                  <div className="rounded-xl bg-page border border-bdr2 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-tx inline-flex items-center gap-1.5">
                        <ShieldAlert size={15} className="text-dgr" />
                        Kiểm tra điều kiện &amp; xem trước dữ liệu bị dọn
                      </span>
                      {loadingDeleteImpact && (
                        <Loader2 size={13} className="animate-spin text-pri2" />
                      )}
                    </div>

                    {deleteImpact ? (
                      <>
                        <div className="grid grid-cols-3 divide-x divide-bdr border-y border-bdr py-2.5 font-mono tabular-nums">
                          <div className="pr-2">
                            <p className="text-[10.5px] font-sans text-mu">Công nhân đang ở</p>
                            <p
                              className={`text-base font-extrabold mt-0.5 ${
                                deleteImpact.activeWorkers === 0 ? 'text-ok' : 'text-dgr'
                              }`}
                            >
                              {deleteImpact.activeWorkers}
                            </p>
                          </div>
                          <div className="px-3">
                            <p className="text-[10.5px] font-sans text-mu">Dãy · Phòng CSVC</p>
                            <p className="text-base font-extrabold text-tx mt-0.5">
                              {deleteImpact.daysCount} · {deleteImpact.facilities}P
                            </p>
                          </div>
                          <div className="pl-3">
                            <p className="text-[10.5px] font-sans text-mu">Giường lưu trú</p>
                            <p className="text-base font-extrabold text-tx mt-0.5">
                              {deleteImpact.beds}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px] text-mu font-mono tabular-nums">
                          <div>
                            Phân quyền CB:{' '}
                            <strong className="text-tx">{deleteImpact.profiles}</strong>
                          </div>
                          <div>
                            Cấu hình 3D/Thứ tự:{' '}
                            <strong className="text-tx">{deleteImpact.settingsKeysCount}</strong>
                          </div>
                          <div>
                            Phiếu BT / QR:{' '}
                            <strong className="text-tx">
                              {deleteImpact.tickets}/{deleteImpact.registrations}
                            </strong>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="text-[11.5px] text-mu">
                        Đang quét dữ liệu liên kết với {originalZoneName}...
                      </p>
                    )}
                  </div>

                  {/* Branch A: Blocked because active workers, pending workflows, hub_default or last active zone */}
                  {deleteImpact && !deleteImpact.canDelete ? (
                    <div className="rounded-xl bg-dgrbg/40 border border-dgr/35 p-4 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle size={16} className="text-dgr shrink-0 mt-0.5" />
                        <div className="space-y-1.5 leading-relaxed">
                          <p className="font-extrabold text-dgr">
                            Khóa xóa: Khu chưa đủ điều kiện an toàn
                          </p>
                          <ul className="list-disc pl-4 text-tx space-y-0.5">
                            {deleteImpact.blockReasons.map(reason => (
                              <li key={reason}>{reason}</li>
                            ))}
                          </ul>
                          <p className="text-mu">
                            Hoặc bạn có thể chuyển khu này sang trạng thái{' '}
                            <strong className="text-tx">Lưu trữ (Ngừng vận hành)</strong> để bảo toàn lịch sử.
                          </p>
                        </div>
                      </div>
                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedKtxScope(originalZoneName);
                            setEditingZone(null);
                            router.push('/worker-management');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-lnk cursor-pointer"
                        >
                          Mở Quản lý Công nhân khu này
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit || deleteImpact.isHubDefault || deleteImpact.isLastActiveZone || deleteImpact.activeWorkers > 0 || deleteImpact.occupiedBeds > 0 || deleteImpact.pendingRegistrations > 0 || deleteImpact.pendingCheckouts > 0 || deleteImpact.activeReservations > 0}
                          onClick={() => void handleQuickArchiveZone()}
                          className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                        >
                          Chuyển sang Lưu trữ ngay
                        </button>
                      </div>
                    </div>
                  ) : deleteImpact?.canDelete ? (
                    /* Branch B: Eligible (0 active workers) -> 2-layer confirmation */
                    <div className="space-y-3">
                      <div className="rounded-xl bg-dgrbg/35 border border-dgr/30 p-3.5 text-tx leading-relaxed">
                        <p className="font-bold text-dgr">
                          Hành động này không thể hoàn tác
                        </p>
                        <p className="text-mu mt-0.5">
                          Hệ thống sẽ xóa vĩnh viễn danh mục khu{' '}
                          <strong className="text-tx">{originalZoneName}</strong> cùng toàn bộ{' '}
                          <strong className="text-tx font-mono tabular-nums">
                            {deleteImpact.facilities} phòng CSVC
                          </strong>
                          ,{' '}
                          <strong className="text-tx font-mono tabular-nums">
                            {deleteImpact.beds} giường
                          </strong>
                          , khóa phòng, phân quyền cán bộ và cấu hình 3D liên quan.
                          {(deleteImpact.tickets > 0 || deleteImpact.totalWorkersHistory > 0) && (
                            <>
                              {' '}
                              Lịch sử đã nghỉ việc ({deleteImpact.totalWorkersHistory}) và phiếu bảo
                              trì cũ ({deleteImpact.tickets}) được giữ nguyên để phục vụ đối soát.
                            </>
                          )}
                        </p>
                      </div>

                      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-page border border-bdr2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={deleteConfirmed}
                          onChange={e => setDeleteConfirmed(e.target.checked)}
                          className="mt-0.5 rounded border-dgr accent-dgr"
                        />
                        <span className="text-tx leading-relaxed">
                          Tôi xác nhận khu <strong>{originalZoneName}</strong> đã có 0 công nhân đang
                          ở và đồng ý xóa sạch toàn bộ phòng, giường, cấu hình thuộc khu này.
                        </span>
                      </label>

                      {(deleteImpact.facilities > 0 || deleteImpact.beds > 0) && (
                        <div className="space-y-1.5">
                          <label className="block font-bold text-tx">
                            Nhập tên khu (<code className="font-mono text-dgr">{originalZoneName}</code>)
                            hoặc mã (<code className="font-mono text-dgr">{editingZone.code}</code>) để
                            mở khóa nút xóa:
                          </label>
                          <input
                            type="text"
                            value={deleteConfirmText}
                            onChange={e => setDeleteConfirmText(e.target.value)}
                            placeholder={`Nhập ${originalZoneName} hoặc ${editingZone.code}`}
                            className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-sm font-bold text-tx focus:outline-none focus:border-dgr"
                          />
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>

                <div className="px-5 py-3 bg-side border-t border-bdr flex justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={deleteRunning}
                    onClick={() => setEditingZone(null)}
                    className="px-3.5 py-2 rounded-xl bg-surf border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                  >
                    Hủy
                  </button>
                  {deleteImpact?.canDelete && (
                    <button
                      type="button"
                      disabled={
                        deleteRunning ||
                        !deleteConfirmed ||
                        (((deleteImpact.facilities || 0) > 0 || (deleteImpact.beds || 0) > 0) &&
                          deleteConfirmText.trim().toLowerCase() !==
                            originalZoneName.trim().toLowerCase() &&
                          deleteConfirmText.trim().toLowerCase() !==
                            editingZone.code.trim().toLowerCase())
                      }
                      onClick={() => void handleExecuteSafeDelete()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white text-xs font-extrabold cursor-pointer disabled:opacity-45"
                    >
                      {deleteRunning ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Trash2 size={13} />
                      )}
                      <span>
                        {deleteRunning ? 'Đang dọn sạch khu KTX...' : 'Xóa vĩnh viễn khu này'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
