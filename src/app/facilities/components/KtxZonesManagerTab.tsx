'use client';

import {getAccessibleKtxNames,normKtxText} from '@/lib/blockScope';
import HubControls from './HubControls';
import {inventory} from '@/lib/inventory';
import {useHubView} from '@/lib/useHubView';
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
  Plus,
  PlusSquare,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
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
      setLoadingDeleteImpact(true);
      void previewKtxDeleteImpact(meta.name)
        .then(res => setDeleteImpact(res))
        .catch(() => setDeleteImpact(null))
        .finally(() => setLoadingDeleteImpact(false));
    },
    [campusCards]
  );

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingZone) return;
    setSavingEdit(true);
    try {
      await upsertKtxZone(editingZone);
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Cập nhật thông tin khu KTX "${editingZone.name}" [${editingZone.code}]`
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
    if (isVinconsZone(originalZoneName, zones)) {
      toast.error('Không thể xóa khu KTX trung tâm chuẩn Vincons.');
      return;
    }
    if (!deleteImpact?.canDelete) {
      toast.error('Khu này vẫn còn công nhân đang lưu trú — không thể xóa.');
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

  const editingIsVincons = useMemo(
    () => (originalZoneName ? isVinconsZone(originalZoneName, zones) : false),
    [originalZoneName, zones]
  );

  const permittedCards=useMemo(()=>{
    const allowed=getAccessibleKtxNames(currentUser?.assignedBlocks,isAdmin);
    if(!allowed)return campusCards;
    const ids=new Set(allowed.map(normKtxText));
    return campusCards.filter(c=>ids.has(normKtxText(c.meta.name)));
  },[currentUser?.assignedBlocks,isAdmin,campusCards]);
  const busyModal = savingEdit || renameRunning || mergeRunning || deleteRunning;

  return (
    <div className="p-4 sm:p-6 max-w-screen-2xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-bdr">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-surf border border-bdr2 text-pri2 flex items-center justify-center shrink-0">
            <Building2 size={20} />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-tx tracking-tight">
              Quản lý khu KTX · Multi-Hub
            </h1>
            <p className="text-xs sm:text-sm text-mu mt-0.5">
              Tiếp quản khu mới 1 chạm, đổi tên nguyên tử bảo toàn QR cũ, đồng bộ Bản đồ 3D &amp; phân quyền theo khu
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
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
          >
            <RefreshCw size={14} className={zonesLoading || facLoading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-extrabold cursor-pointer"
            >
              <Plus size={15} />
              <span>Tiếp quản KTX mới</span>
            </button>
          )}
        </div>
      </div>

      <HubControls visibilityRef={visibilityRef} cards={permittedCards} busy={zonesLoading||facLoading} tab={statusTab} setTab={setStatusTab}/>
      {/* Campus Cards Grid */}
      {zonesLoading && facLoading && campusCards.length === 0 ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
          <Loader2 size={18} className="animate-spin text-pri2" />
          <span>Đang tải danh mục khu KTX...</span>
        </div>
      ) : (
        <div className="pvt-zones grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {permittedCards.filter(c=>statusTab==='all'||statusTab===(hub.preview.includes(c.meta.name)?'hidden':c.meta.status)).map(card => {
            const { meta } = card;
            const hidden = meta.status === 'hidden' || hub.preview.includes(meta.name);
            const label = (hidden ? 'Hiện lại ' : 'Kiểm tra trước khi ẩn ') + meta.name;
            const eye = isSuperAdmin && (meta.status === 'active' || meta.status === 'hidden') && (
              <button type="button" title={label} aria-label={label}
                disabled={zonesLoading || facLoading || (meta.status === 'hidden' && (hub.preview.length > 0 || process.env.NEXT_PUBLIC_KTX_HUB_V2 !== 'enabled'))}
                className="inline-flex items-center justify-center h-8 w-8 rounded-lg text-mu hover:text-lnk hover:bg-act focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40 transition-colors"
                onClick={e => {
                  e.stopPropagation();
                  setOpenMenuZone(null);
                  visibilityRef.current?.(meta.name);
                }}>
                {hidden ? <EyeOff size={17} aria-hidden className="text-wn" /> : <Eye size={17} aria-hidden />}
              </button>
            );
            const accent = getKtxAccentToken(meta.accent_color);
            const barColor =
              card.fillPct >= 95 ? 'bg-dgr' : card.fillPct >= 80 ? 'bg-wn' : 'bg-ok';
            if(hidden)return <div key={meta.name} className="rounded-2xl bg-surf border border-bdr p-5 space-y-2"><div className="flex items-center justify-between gap-2"><b>{meta.name} · {meta.status==='hidden'?'Tạm ẩn':'Tạm ẩn thử'}</b>{eye}</div><p>{card.accRooms} phòng · {card.capacity} chỗ · {card.openTickets} việc bảo trì mở</p><p className="text-sm text-mu">Giữ nguyên dữ liệu, phòng, giường và lịch sử.</p></div>;
            const statusText =
              meta.status === 'archived'
                ? 'Đã lưu trữ'
                : meta.status === 'onboarding'
                  ? 'Đang thiết lập'
                  : 'Đang vận hành';
            const statusColor =
              meta.status === 'archived'
                ? 'text-mu'
                : meta.status === 'onboarding'
                  ? 'text-wn'
                  : 'text-ok';
            const renderLabel = card.isVincons
              ? '3D Chuẩn Vincons'
              : card.maxFloor > 1
                ? `3D Tự động (${card.maxFloor} tầng)`
                : '3D Tự động đa khu';

            const menuOpen = openMenuZone === meta.name;
            const hasHotSignal = card.openTickets > 0 || card.lockedRooms > 0;

            return (
              <div
                key={meta.name}
                className={`rounded-2xl bg-surf border border-bdr2 p-5 flex flex-col justify-between gap-4 hover:border-pri2/50 transition-colors relative ${
                  meta.status === 'archived' ? 'opacity-75' : ''
                }`}
              >
                <div className="space-y-3">
                  {/* Top Title + Clean Overflow Menu */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${accent.dotClass}`}
                          aria-hidden="true"
                        />
                        <span className={`font-mono text-xs font-extrabold tracking-tight ${accent.textClass}`}>
                          {meta.code}
                        </span>
                        <h3 className="text-base font-extrabold text-tx truncate">{meta.name}</h3>
                      </div>
                      {meta.address ? (
                        <p className="text-xs text-mu mt-1 flex items-center gap-1 min-w-0">
                          <MapPin size={12} className="shrink-0 text-ic" />
                          <span className="truncate">{meta.address}</span>
                        </p>
                      ) : (
                        <p className="text-xs text-mu/70 italic mt-1">Chưa cập nhật địa chỉ khu</p>
                      )}
                    </div>

                    <div className="relative shrink-0 flex items-center gap-1" onClick={e => e.stopPropagation()}>
                      {eye}
                      <button
                        type="button"
                        onClick={() => setOpenMenuZone(menuOpen ? null : meta.name)}
                        className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                          menuOpen
                            ? 'bg-act border-pri2 text-tx'
                            : 'border-transparent text-mu hover:text-tx hover:bg-act'
                        }`}
                        title="Tác vụ khác cho khu KTX"
                        aria-label={`Tác vụ khác cho ${meta.name}`}
                        aria-expanded={menuOpen}
                      >
                        <MoreHorizontal size={16} />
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
                              {!card.isVincons && (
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
                                    {card.activeWorkers === 0 ? 'Xóa an toàn khu' : 'Điều kiện xóa / Lưu trữ'}
                                  </span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Clean Metadata Line (Zero-Pill Discipline) */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-mu">
                    <span className={`font-bold ${statusColor}`}>{statusText}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-tx/85">{renderLabel}</span>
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
                          className="inline-flex items-center gap-1 text-mu"
                          title={`Định danh QR cũ: ${meta.aliases.join(', ')}`}
                        >
                          <Tag size={10} className="text-ic" />
                          <span>{meta.aliases.length} tên QR cũ</span>
                        </span>
                      </>
                    )}
                  </div>

                  {/* Flat 3-Column Metrics Strip */}
                  <div className="pvt-zone-data grid grid-cols-3 divide-x divide-bdr border-y border-bdr py-2.5">
                    <div className="pr-2">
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
                    <div className="pl-3">
                      <p className="text-[10.5px] text-mu font-medium">Chỗ trống</p>
                      <p className="text-sm font-extrabold text-ok font-mono tabular-nums mt-0.5">
                        {card.vacant.toLocaleString('vi-VN')}
                      </p>
                    </div>
                  </div>

                  {/* Occupancy Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-mu font-semibold">Tỷ lệ lấp đầy</span>
                      <span className="font-mono tabular-nums font-bold text-tx">
                        {card.activeWorkers.toLocaleString('vi-VN')}/
                        {card.capacity.toLocaleString('vi-VN')} ({card.fillPct}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-page overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${card.fillPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Live Hot-Signal Strip */}
                  <div className="flex items-center justify-between gap-2 text-[11.5px] pt-0.5">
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
                        <span>Ổn định · Không có sự cố mở</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Simplified Primary + Analytics Footer */}
                <div className="pt-3 border-t border-bdr flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push(`/report-dashboard?tab=toan-khu&ktx=${encodeURIComponent(meta.name)}`);
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-page hover:bg-act border border-bdr text-xs font-bold text-tx cursor-pointer transition-colors"
                  >
                    <BarChart3 size={13} className="text-lnk shrink-0" />
                    <span>Thống kê</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push('/facilities?tab=facilities');
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer transition-colors"
                  >
                    <Users size={13} className="shrink-0" />
                    <span>Vào khu</span>
                    <ArrowRight size={13} className="shrink-0" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* RBAC Hint Banner */}
      <div className="rounded-2xl bg-side border border-bdr p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldCheck size={18} className="text-ok shrink-0 mt-0.5" />
          <div className="text-xs text-mu leading-relaxed">
            <p className="font-bold text-tx">Phân quyền cán bộ quản lý riêng theo từng khu KTX</p>
            <p className="mt-0.5">
              Sau khi tiếp quản khu mới, vào <strong>Quản Trị Hệ Thống</strong> và bật nút{' '}
              <strong>Quản lý toàn khu</strong> cho cán bộ phụ trách — hệ thống sẽ tự khóa phạm vi và
              ẩn dữ liệu các khu khác.
            </p>
          </div>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => router.push('/user-management')}
            className="px-3.5 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-lnk whitespace-nowrap cursor-pointer shrink-0"
          >
            Mở Phân Quyền Tài Khoản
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
              {!editingIsVincons && (
                <button
                  type="button"
                  onClick={() => setEditTab('delete')}
                  className={`pb-2.5 font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    editTab === 'delete'
                      ? 'border-dgr text-dgr'
                      : 'border-transparent text-mu hover:text-dgr'
                  }`}
                >
                  <Trash2 size={12} />
                  <span>Xóa khu</span>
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
                        onChange={e =>
                          setEditingZone({
                            ...editingZone,
                            status: e.target.value as KtxZoneStatus,
                          })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-semibold text-tx"
                      >
                        <option value="active">Đang vận hành</option>
                        <option value="onboarding">Đang thiết lập</option>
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
            {editTab === 'delete' && !editingIsVincons && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
                  {/* Live Impact Preview Card */}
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

                  {/* Branch A: Blocked because active workers > 0 */}
                  {deleteImpact && !deleteImpact.canDelete ? (
                    <div className="rounded-xl bg-dgrbg/40 border border-dgr/35 p-4 space-y-2.5">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle size={16} className="text-dgr shrink-0 mt-0.5" />
                        <div className="space-y-1 leading-relaxed">
                          <p className="font-extrabold text-dgr">
                            Khóa xóa: Khu vẫn còn {deleteImpact.activeWorkers} công nhân đang cư trú
                          </p>
                          <p className="text-tx">
                            Để bảo vệ dữ liệu lưu trú thực tế, hệ thống chỉ cho phép xóa khi số công
                            nhân đang ở bằng <strong className="font-mono">0</strong>. Bạn có thể
                            chuyển công nhân sang khu khác trước, hoặc chuyển khu này sang trạng thái{' '}
                            <strong>Lưu trữ (Ngừng vận hành)</strong>.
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
                          disabled={savingEdit}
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
