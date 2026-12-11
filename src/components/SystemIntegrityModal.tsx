'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowUpRight,
  BedDouble,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { reconcileBedsWithWorkers, releaseBedsForWorkers } from '@/lib/bedSync';
import {
  buildRoomCapacityMapFromFacilities,
  fetchFacilitiesList,
  type RoomCapacityMap,
} from '@/lib/facilityCapacity';
import {
  computeScopedOperationalTruth,
  isAllKtxScope,
  scanBedsConsistency,
  type BedConsistencyScanResult,
} from '@/lib/operationalTruth';
import { daysSinceVN } from '@/lib/vnDate';

export default function SystemIntegrityModal() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { currentUser, isAdmin, isTechnician, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { workers, updateWorker, updateTamTruStatus, bulkUpdateAddresses, refreshWorkers } = useWorkers();
  const {
    policy,
    selectedKtxScope,
    integrityModalOpen,
    closeIntegrityCenter,
    refreshOperations,
  } = useOperations();
  const { openWorker360, openRoom360 } = useWorkspace();

  const [capacities, setCapacities] = useState<RoomCapacityMap>({});
  const [bedScan, setBedScan] = useState<BedConsistencyScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [fixingAll, setFixingAll] = useState(false);
  const [fixingBeds, setFixingBeds] = useState(false);
  const [fixingAddresses, setFixingAddresses] = useState(false);
  const [markingTamTruId, setMarkingTamTruId] = useState<string | null>(null);
  const [lastFixSummary, setLastFixSummary] = useState<string | null>(null);

  const scopeLabel = isAllKtxScope(selectedKtxScope) ? 'Tất cả KTX' : selectedKtxScope;

  const truth = useMemo(
    () =>
      computeScopedOperationalTruth({
        workers,
        selectedKtx: selectedKtxScope,
        policy,
        capacities,
        isAdmin,
        canWriteBlock,
      }),
    [workers, selectedKtxScope, policy, capacities, isAdmin, canWriteBlock]
  );

  const runFullScan = useCallback(async () => {
    setScanning(true);
    try {
      const [facs, bedResult] = await Promise.all([
        fetchFacilitiesList(false).catch(() => []),
        scanBedsConsistency(supabase, workers, selectedKtxScope).catch(err => {
          console.warn('[SystemIntegrityModal] scanBedsConsistency warning:', err);
          return null;
        }),
      ]);
      if (Array.isArray(facs) && facs.length > 0) {
        setCapacities(buildRoomCapacityMapFromFacilities(facs));
      }
      setBedScan(bedResult);
    } finally {
      setScanning(false);
    }
  }, [supabase, workers, selectedKtxScope]);

  useEffect(() => {
    if (!integrityModalOpen) return;
    setLastFixSummary(null);
    void runFullScan();
  }, [integrityModalOpen, runFullScan]);

  useEffect(() => {
    if (!integrityModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !fixingAll) closeIntegrityCenter();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [integrityModalOpen, fixingAll, closeIntegrityCenter]);

  if (!integrityModalOpen || !currentUser || isTechnician) return null;

  const bedAnomalies = bedScan?.totalBedAnomalies ?? 0;
  const departedHoldingCount = truth.departedHoldingBedWorkers.length;
  const autoAddrCount = truth.address2025AutoFixable.length;
  const safeAutoFixCount = bedAnomalies + departedHoldingCount + autoAddrCount;

  const duplicateConflictCount =
    truth.duplicateCccdGroups.length + truth.duplicateMaNvGroups.length;
  const roomConflictCount =
    truth.overloadedRooms.length + truth.mixedGenderRooms.length;
  const totalIssues =
    safeAutoFixCount + duplicateConflictCount + roomConflictCount;

  const handleFixBedsOnly = async () => {
    if (fixingBeds || fixingAll) return;
    setFixingBeds(true);
    try {
      const res = await reconcileBedsWithWorkers(supabase, { isAdmin, canWriteBlock });
      const total =
        res.releasedCount + res.assignedCount + res.updatedInfoCount + res.deduplicatedCount;
      addLog(
        currentUser.email || 'system',
        'BED_REASSIGN',
        `Quét & tự sửa giường (${scopeLabel}): giải phóng ${res.releasedCount}, gán ${res.assignedCount}, cập nhật ${res.updatedInfoCount}, gộp trùng ${res.deduplicatedCount}`
      );
      toast.success(
        total > 0
          ? `Đã đồng bộ xong ${total} điểm lệch giường.`
          : 'Sơ đồ giường đã khớp 100% với danh sách công nhân.'
      );
      await refreshOperations();
      await runFullScan();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi đối soát sơ đồ giường.');
    } finally {
      setFixingBeds(false);
    }
  };

  const handleFixAddressesOnly = async () => {
    if (fixingAddresses || fixingAll || autoAddrCount === 0) return;
    setFixingAddresses(true);
    try {
      await bulkUpdateAddresses(
        truth.address2025AutoFixable.map(item => ({
          id: item.worker.id,
          hoKhauMoi: item.newAddress,
          diaChiStatus: 'da_chuan_hoa_tinh',
        }))
      );
      addLog(
        currentUser.email || 'system',
        'UPDATE',
        `Chuẩn hóa nhanh 63→34 tỉnh cho ${autoAddrCount} công nhân (${scopeLabel})`
      );
      toast.success(`Đã quy đổi 63→34 tỉnh cho ${autoAddrCount} hồ sơ công nhân.`);
      await refreshOperations();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật địa chỉ 2025.');
    } finally {
      setFixingAddresses(false);
    }
  };

  const handleOneClickAutoFixAll = async () => {
    if (fixingAll) return;
    setFixingAll(true);
    const summaryParts: string[] = [];

    try {
      // 1. Release beds & clear location for departed markers still holding beds
      if (truth.departedHoldingBedWorkers.length > 0) {
        const ids = truth.departedHoldingBedWorkers.map(w => w.id).filter(Boolean);
        await releaseBedsForWorkers(supabase, ids);
        for (const w of truth.departedHoldingBedWorkers) {
          await updateWorker({
            ...w,
            day: '',
            phongSo: '',
            giuong: '',
          });
        }
        summaryParts.push(`giải phóng ${ids.length} giường của người đã rời`);
      }

      // 2. Full 2-way Beds <-> Workers reconciliation + duplicate bed cleanup
      const bedRes = await reconcileBedsWithWorkers(supabase, { isAdmin, canWriteBlock });
      const bedChanged =
        bedRes.releasedCount +
        bedRes.assignedCount +
        bedRes.updatedInfoCount +
        bedRes.deduplicatedCount;
      if (bedChanged > 0) {
        summaryParts.push(`đồng bộ ${bedChanged} bản ghi giường`);
      }

      // 3. Deterministic 63 -> 34 province standardization for unstandardized addresses
      if (truth.address2025AutoFixable.length > 0) {
        await bulkUpdateAddresses(
          truth.address2025AutoFixable.map(item => ({
            id: item.worker.id,
            hoKhauMoi: item.newAddress,
            diaChiStatus: 'da_chuan_hoa_tinh',
          }))
        );
        summaryParts.push(`chuẩn hóa 63→34 tỉnh cho ${truth.address2025AutoFixable.length} hồ sơ`);
      }

      const finalMsg =
        summaryParts.length > 0
          ? `Đã tự động sửa xong: ${summaryParts.join(', ')}.`
          : 'Không phát hiện thêm sai lệch tự sửa nào.';

      setLastFixSummary(finalMsg);
      addLog(
        currentUser.email || 'system',
        'UPDATE',
        `Trung tâm Quét & Tự sửa 1 chạm (${scopeLabel}): ${finalMsg}`
      );
      toast.success(finalMsg);
      await Promise.all([refreshWorkers(), refreshOperations()]);
      await runFullScan();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Có lỗi khi tự động sửa dữ liệu.');
    } finally {
      setFixingAll(false);
    }
  };

  const handleQuickMarkTamTru = async (workerId: string, workerName: string) => {
    if (markingTamTruId) return;
    setMarkingTamTruId(workerId);
    try {
      await updateTamTruStatus(workerId, 'registered');
      addLog(
        currentUser.email || 'system',
        'Đổi trạng thái tạm trú',
        `Trung tâm Kiểm toán: ${workerName} → Đã đăng ký tạm trú`
      );
      toast.success(`Đã đánh dấu Đã ĐK tạm trú cho ${workerName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật tạm trú');
    } finally {
      setMarkingTamTruId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 modal-backdrop-scrim fade-in"
      onClick={() => {
        if (!fixingAll) closeIntegrityCenter();
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Trung tâm Quét và Tự sửa Lệch dữ liệu 1 chạm"
        className="w-full sm:max-w-3xl max-h-[92dvh] bg-surf border-t sm:border border-bdr2 rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden sheet-enter-bottom"
      >
        {/* Mobile Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-bdr3" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-bdr flex items-start justify-between gap-3 shrink-0 bg-surf">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck
                size={18}
                className={totalIssues === 0 ? 'text-ok shrink-0' : 'text-wn shrink-0'}
              />
              <h2 className="text-sm sm:text-base font-extrabold text-tx truncate">
                Quét &amp; Tự sửa Lệch dữ liệu 1 chạm
              </h2>
            </div>
            <p className="text-xs text-mu mt-0.5 font-tabular">
              Phạm vi: <strong className="text-tx">{scopeLabel}</strong> ·{' '}
              {truth.activeWorkers.length.toLocaleString('vi-VN')} CN đang ở
              {bedScan ? ` · ${bedScan.totalBedsScanned.toLocaleString('vi-VN')} giường đã quét` : ''}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void runFullScan()}
              disabled={scanning || fixingAll}
              className="min-h-[40px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-bg hover:bg-act text-xs font-semibold text-tx disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw size={13} className={scanning ? 'animate-spin text-lnk' : ''} />
              <span className="hidden sm:inline">Quét lại</span>
            </button>
            <button
              type="button"
              onClick={closeIntegrityCenter}
              disabled={fixingAll}
              aria-label="Đóng trung tâm kiểm toán dữ liệu"
              className="w-10 h-10 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-xl border border-bdr bg-bg hover:bg-act text-mu hover:text-tx cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Top Action Strip: 1-Click Safe Auto-Fix */}
        <div className="px-4 sm:px-5 py-3 border-b border-bdr bg-act/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            {scanning ? (
              <p className="text-xs font-semibold text-tx inline-flex items-center gap-2">
                <Loader2 size={14} className="animate-spin text-lnk" />
                <span>Đang đối soát 6 chiều giữa Công nhân, Giường, Phòng &amp; Địa chỉ 2025...</span>
              </p>
            ) : totalIssues === 0 ? (
              <p className="text-xs font-bold text-ok inline-flex items-center gap-1.5">
                <CheckCircle2 size={15} />
                <span>Dữ liệu {scopeLabel} đang đồng bộ 100%, không phát hiện sai lệch cấu trúc.</span>
              </p>
            ) : (
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-tx font-tabular">
                  Phát hiện{' '}
                  <span className="text-dgr font-mono">{totalIssues}</span> điểm lệch dữ liệu ·{' '}
                  <span className="text-lnk font-mono">{safeAutoFixCount}</span> mục tự sửa an toàn 1 chạm
                </p>
                <p className="text-[11px] text-mu">
                  Tự động đối soát giường, giải phóng giường người đã rời và ánh xạ tỉnh 63→34 mà không xóa hồ sơ gốc.
                </p>
              </div>
            )}
            {lastFixSummary && (
              <p className="text-[11px] font-semibold text-ok mt-1">{lastFixSummary}</p>
            )}
          </div>

          <button
            type="button"
            disabled={scanning || fixingAll || safeAutoFixCount === 0}
            onClick={() => void handleOneClickAutoFixAll()}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-pri hover:opacity-95 disabled:opacity-45 text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 transition-opacity cursor-pointer"
          >
            {fixingAll ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Sparkles size={14} />
            )}
            <span>
              {fixingAll
                ? 'Đang tự sửa...'
                : safeAutoFixCount > 0
                ? `Tự sửa an toàn (${safeAutoFixCount})`
                : 'Đã sạch lỗi tự sửa'}
            </span>
          </button>
        </div>

        {/* Scrollable 6-Dimension Audit Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-bg/40">
          {/* 1. Beds <-> Workers Consistency */}
          <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BedDouble
                  size={15}
                  className={bedAnomalies > 0 ? 'text-dgr shrink-0' : 'text-ok shrink-0'}
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">
                    1. Đối soát Sơ đồ Giường ↔ Hồ sơ Công nhân
                  </p>
                  <p className="text-[11px] text-mu font-tabular">
                    {bedScan
                      ? `Giường ma: ${bedScan.staleOccupiedBeds} · CN chưa khóa giường: ${bedScan.unlinkedWorkerBeds} · Trùng dòng giường: ${bedScan.duplicateBedRows} · Lệch tên: ${bedScan.outdatedBedInfo}`
                      : 'Đang kiểm tra bảng giường...'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`text-sm font-extrabold font-mono tabular-nums ${
                    bedAnomalies > 0 ? 'text-dgr' : 'text-ok'
                  }`}
                >
                  {bedAnomalies}
                </span>
                {bedAnomalies > 0 && (
                  <button
                    type="button"
                    disabled={fixingBeds || fixingAll}
                    onClick={() => void handleFixBedsOnly()}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-[11px] font-bold text-tx inline-flex items-center gap-1 cursor-pointer"
                  >
                    {fixingBeds ? <Loader2 size={11} className="animate-spin" /> : <Wrench size={11} />}
                    <span>Sửa giường</span>
                  </button>
                )}
              </div>
            </div>
            {bedScan && bedScan.samples.length > 0 && (
              <div className="divide-y divide-bdr max-h-48 overflow-y-auto">
                {bedScan.samples.map((s, idx) => (
                  <button
                    key={`${s.kind}-${s.room}-${s.bed}-${idx}`}
                    type="button"
                    onClick={() => {
                      closeIntegrityCenter();
                      if (s.workerId) {
                        openWorker360(s.workerId, { label: s.workerName || 'Công nhân' });
                      } else {
                        openRoom360(s.ktx, s.day, s.room);
                      }
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-act/60 flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-tx truncate font-tabular">
                        {[s.ktx, s.day, `P.${s.room}`, s.bed ? `G${s.bed}` : ''].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-[11px] text-mu truncate">{s.detail}</p>
                    </div>
                    <ArrowUpRight size={13} className="text-mu shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* 2. Departed still holding beds */}
          {departedHoldingCount > 0 && (
            <section className="rounded-xl border border-dgr/35 bg-surf overflow-hidden">
              <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle size={15} className="text-dgr shrink-0" />
                  <div>
                    <p className="text-xs font-bold text-tx">
                      2. Hồ sơ đã đánh dấu rời KTX nhưng vẫn giữ phòng/giường
                    </p>
                    <p className="text-[11px] text-mu">
                      Bấm Tự sửa an toàn ở trên để giải phóng ngay các giường bị kẹt.
                    </p>
                  </div>
                </div>
                <span className="text-sm font-extrabold font-mono tabular-nums text-dgr">
                  {departedHoldingCount}
                </span>
              </div>
              <div className="divide-y divide-bdr">
                {truth.departedHoldingBedWorkers.slice(0, 6).map(w => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      closeIntegrityCenter();
                      openWorker360(w.id, { label: w.hoVaTen });
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-act/60 flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="font-semibold text-tx truncate">
                      {w.hoVaTen} · {w.day} P.{w.phongSo} {w.giuong ? `G${w.giuong}` : ''}
                    </span>
                    <ArrowUpRight size={13} className="text-mu shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 3. 2025 Post-Merger Address Standardization */}
          <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin
                  size={15}
                  className={
                    truth.address2025PendingWorkers.length > 0 ? 'text-wn shrink-0' : 'text-ok shrink-0'
                  }
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">
                    3. Chuẩn hóa địa chỉ sau sáp nhập 2025 (63 → 34 tỉnh)
                  </p>
                  <p className="text-[11px] text-mu font-tabular">
                    {truth.address2025PendingWorkers.length > 0
                      ? `${truth.address2025PendingWorkers.length} hồ sơ cần rà soát · ${autoAddrCount} hồ sơ đổi tỉnh tự động được ngay`
                      : 'Tất cả địa chỉ có sẵn đều đã hợp chuẩn hoặc không đổi tỉnh.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {autoAddrCount > 0 && (
                  <button
                    type="button"
                    disabled={fixingAddresses || fixingAll}
                    onClick={() => void handleFixAddressesOnly()}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-[11px] font-bold text-tx inline-flex items-center gap-1 cursor-pointer"
                  >
                    {fixingAddresses ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                    <span>Đổi tỉnh ({autoAddrCount})</span>
                  </button>
                )}
                {truth.address2025PendingWorkers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const first = truth.address2025PendingWorkers[0];
                      closeIntegrityCenter();
                      if (first) {
                        openWorker360(first.id, {
                          label: first.hoVaTen,
                          initialAction: 'address',
                        });
                      } else {
                        router.push('/worker-management');
                      }
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-bdr text-[11px] font-semibold text-lnk hover:bg-act cursor-pointer"
                  >
                    Rà soát chi tiết
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* 4. Overloaded & Mixed-Gender Rooms */}
          <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle
                  size={15}
                  className={roomConflictCount > 0 ? 'text-dgr shrink-0' : 'text-ok shrink-0'}
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">
                    4. Phòng quá tải sức chứa &amp; Phòng ghép lệch giới tính
                  </p>
                  <p className="text-[11px] text-mu font-tabular">
                    Quá tải: {truth.overloadedRooms.length} phòng · Lệch giới tính: {truth.mixedGenderRooms.length} phòng
                  </p>
                </div>
              </div>
              <span
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  roomConflictCount > 0 ? 'text-dgr' : 'text-ok'
                }`}
              >
                {roomConflictCount}
              </span>
            </div>
            {roomConflictCount > 0 && (
              <div className="divide-y divide-bdr max-h-44 overflow-y-auto">
                {truth.overloadedRooms.slice(0, 8).map(r => (
                  <button
                    key={`ov-${r.ktx}-${r.day}-${r.room}`}
                    type="button"
                    onClick={() => {
                      closeIntegrityCenter();
                      openRoom360(r.ktx, r.day, r.room);
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-act/60 flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="font-semibold text-tx truncate">
                      {r.ktx} · {r.day} · P.{r.room}
                    </span>
                    <span className="text-[11px] font-bold text-dgr font-mono tabular-nums shrink-0 inline-flex items-center gap-1">
                      {r.count}/{r.capacity} (vượt +{r.count - r.capacity})
                      <ArrowUpRight size={12} />
                    </span>
                  </button>
                ))}
                {truth.mixedGenderRooms.slice(0, 8).map(r => (
                  <button
                    key={`mx-${r.ktx}-${r.day}-${r.room}`}
                    type="button"
                    onClick={() => {
                      closeIntegrityCenter();
                      openRoom360(r.ktx, r.day, r.room);
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-act/60 flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="font-semibold text-tx truncate">
                      {r.ktx} · {r.day} · P.{r.room}
                    </span>
                    <span className="text-[11px] font-bold text-wn font-tabular shrink-0 inline-flex items-center gap-1">
                      Nam {r.male} · Nữ {r.female}
                      <ArrowUpRight size={12} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* 5. Duplicate CCCD / MaNV & Missing Identity */}
          <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Users
                  size={15}
                  className={
                    duplicateConflictCount > 0
                      ? 'text-dgr shrink-0'
                      : truth.missingIdentityWorkers.length > 0
                      ? 'text-wn shrink-0'
                      : 'text-ok shrink-0'
                  }
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">
                    5. Trùng CCCD / Mã NV &amp; Hồ sơ thiếu định danh
                  </p>
                  <p className="text-[11px] text-mu font-tabular">
                    Trùng CCCD: {truth.duplicateCccdGroups.length} nhóm · Trùng Mã NV:{' '}
                    {truth.duplicateMaNvGroups.length} nhóm · Thiếu CCCD/SĐT:{' '}
                    {truth.missingIdentityWorkers.length} CN
                  </p>
                </div>
              </div>
              <span
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  duplicateConflictCount > 0 ? 'text-dgr' : 'text-tx'
                }`}
              >
                {duplicateConflictCount}
              </span>
            </div>
            {(duplicateConflictCount > 0 || truth.missingIdentityWorkers.length > 0) && (
              <div className="divide-y divide-bdr max-h-48 overflow-y-auto">
                {truth.duplicateCccdGroups.slice(0, 5).map(grp => (
                  <div key={`cccd-${grp.key}`} className="px-4 py-2 space-y-1">
                    <p className="text-[11px] font-bold text-dgr font-mono">
                      Trùng CCCD {grp.key} ({grp.workers.length} hồ sơ)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.workers.map(w => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            closeIntegrityCenter();
                            openWorker360(w.id, { label: w.hoVaTen });
                          }}
                          className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                        >
                          {w.hoVaTen} ({w.phongSo ? `P.${w.phongSo}` : 'Chưa phòng'})
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {truth.duplicateMaNvGroups.slice(0, 5).map(grp => (
                  <div key={`manv-${grp.key}`} className="px-4 py-2 space-y-1">
                    <p className="text-[11px] font-bold text-wn font-mono">
                      Trùng Mã NV #{grp.key} ({grp.workers.length} hồ sơ)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {grp.workers.map(w => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            closeIntegrityCenter();
                            openWorker360(w.id, { label: w.hoVaTen });
                          }}
                          className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                        >
                          {w.hoVaTen} ({w.phongSo ? `P.${w.phongSo}` : 'Chưa phòng'})
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {duplicateConflictCount === 0 &&
                  truth.missingIdentityWorkers.slice(0, 5).map(w => (
                    <button
                      key={`miss-${w.id}`}
                      type="button"
                      onClick={() => {
                        closeIntegrityCenter();
                        openWorker360(w.id, { label: w.hoVaTen });
                      }}
                      className="w-full px-4 py-2 text-left hover:bg-act/60 flex items-center justify-between gap-2 text-xs cursor-pointer"
                    >
                      <span className="font-semibold text-tx truncate">
                        {w.hoVaTen} · {w.phongSo ? `P.${w.phongSo}` : 'Chưa phòng'}
                      </span>
                      <span className="text-[11px] text-wn font-semibold shrink-0">
                        {!w.cccd?.trim() && !w.soDienThoai?.trim()
                          ? 'Thiếu CCCD & SĐT'
                          : !w.cccd?.trim()
                          ? 'Thiếu CCCD'
                          : 'Thiếu SĐT'}
                      </span>
                    </button>
                  ))}
              </div>
            )}
          </section>

          {/* 6. Unbedded & Overdue Tam Tru Quick Processing */}
          <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Clock
                  size={15}
                  className={
                    truth.overdueTamTruWorkers.length > 0 || truth.unbeddedWorkers.length > 0
                      ? 'text-wn shrink-0'
                      : 'text-ok shrink-0'
                  }
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">
                    6. Chưa xếp giường &amp; Quá hạn Tạm trú (&gt;{policy.tamTruOverdueDays} ngày)
                  </p>
                  <p className="text-[11px] text-mu font-tabular">
                    Chưa xếp giường: {truth.unbeddedWorkers.length} CN · Quá hạn tạm trú:{' '}
                    {truth.overdueTamTruWorkers.length} CN
                  </p>
                </div>
              </div>
            </div>
            {(truth.unbeddedWorkers.length > 0 || truth.overdueTamTruWorkers.length > 0) && (
              <div className="divide-y divide-bdr max-h-52 overflow-y-auto">
                {truth.unbeddedWorkers.slice(0, 4).map(w => (
                  <div
                    key={`ub-${w.id}`}
                    className="px-4 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-tx truncate">{w.hoVaTen}</p>
                      <p className="text-[11px] text-mu truncate">
                        {[w.ktx || 'Chưa KTX', w.maNV ? `#${w.maNV}` : '', 'Chưa có giường'].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeIntegrityCenter();
                        openWorker360(w.id, {
                          label: w.hoVaTen,
                          initialAction: 'move',
                        });
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-pri text-white text-[11px] font-bold hover:opacity-95 shrink-0 cursor-pointer"
                    >
                      Xếp giường ngay
                    </button>
                  </div>
                ))}
                {truth.overdueTamTruWorkers.slice(0, 4).map(w => {
                  const days = daysSinceVN(w.ngayVaoKTX || w.createdAt || '');
                  return (
                    <div
                      key={`tt-${w.id}`}
                      className="px-4 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          closeIntegrityCenter();
                          openWorker360(w.id, { label: w.hoVaTen });
                        }}
                        className="min-w-0 text-left flex-1 cursor-pointer"
                      >
                        <p className="font-semibold text-tx truncate hover:text-lnk">{w.hoVaTen}</p>
                        <p className="text-[11px] text-dgr truncate font-tabular">
                          Quá hạn tạm trú {days ?? 0} ngày · {w.day ? `${w.day} P.${w.phongSo}` : w.ktx}
                        </p>
                      </button>
                      <button
                        type="button"
                        disabled={markingTamTruId === w.id}
                        onClick={() => void handleQuickMarkTamTru(w.id, w.hoVaTen)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-ok2/50 bg-okbg/40 hover:bg-okbg/70 text-ok text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        {markingTamTruId === w.id ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : (
                          <CheckCircle2 size={11} />
                        )}
                        <span>Đã ĐK</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 pt-3 pb-[calc(14px+env(safe-area-inset-bottom,0px))] sm:py-3 border-t border-bdr bg-surf flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-mu">
            Mọi sửa đổi đều tự đồng bộ số đếm KTX &amp; ghi Nhật ký hệ thống.
          </span>
          <button
            type="button"
            onClick={closeIntegrityCenter}
            className="min-h-[40px] sm:min-h-[34px] px-4 py-1.5 rounded-xl border border-bdr2 bg-act hover:bg-bdg text-xs font-bold text-tx cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
