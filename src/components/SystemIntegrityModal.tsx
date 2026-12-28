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
import { residenceDaysVN } from '@/lib/vnDate';
import {
  generateZoneCode,
  mergeKtxZonesAtomic,
  pickDefaultAccentForIndex,
  upsertKtxZone,
  useKtxZones,
} from '@/lib/ktxZones';
import type { FacilityItem } from '@/lib/facilityCapacity';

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

  const { zones: ktxZones, refresh: refreshKtxZones } = useKtxZones();

  const [capacities, setCapacities] = useState<RoomCapacityMap>({});
  const [allFacilities, setAllFacilities] = useState<FacilityItem[]>([]);
  const [bedScan, setBedScan] = useState<BedConsistencyScanResult | null>(null);
  const [staleProfileBlocks, setStaleProfileBlocks] = useState<
    Array<{ id: string; name: string; email: string; invalidKtxNames: string[] }>
  >([]);
  const [scanning, setScanning] = useState(false);
  const [fixingAll, setFixingAll] = useState(false);
  const [fixingBeds, setFixingBeds] = useState(false);
  const [fixingAddresses, setFixingAddresses] = useState(false);
  const [fixingLookupKeys, setFixingLookupKeys] = useState(false);
  const [actingOrphanKtx, setActingOrphanKtx] = useState<string | null>(null);
  const [mergeTargetByOrphan, setMergeTargetByOrphan] = useState<Record<string, string>>({});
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

  // ── Multi-KTX Integrity Analysis (always evaluates cross-campus consistency) ──
  const multiKtxAudit = useMemo(() => {
    const activeAll = workers.filter(w => {
      if (w.ngayRaKTX && w.ngayRaKTX.trim() !== '') return false;
      if (w.ghiChu?.includes('[Đã Check-out') || w.ghiChu?.includes('[CHECKOUT]')) return false;
      return true;
    });

    // 1. Active workers with same CCCD or MaNV across 2+ distinct KTX campuses
    const byCccd = new Map<string, typeof activeAll>();
    const byMaNv = new Map<string, typeof activeAll>();
    for (const w of activeAll) {
      const cccd = (w.cccd || '').replace(/\D+/g, '');
      if (cccd.length >= 9) {
        const list = byCccd.get(cccd) || [];
        list.push(w);
        byCccd.set(cccd, list);
      }
      const ma = (w.maNV || '').trim().toUpperCase();
      if (ma && !ma.startsWith('CHỜ')) {
        const list = byMaNv.get(ma) || [];
        list.push(w);
        byMaNv.set(ma, list);
      }
    }
    const crossCampusDupes: Array<{
      id: string;
      kind: 'CCCD' | 'Mã NV';
      key: string;
      campuses: string[];
      workers: typeof activeAll;
    }> = [];
    const seenCrossIds = new Set<string>();
    byCccd.forEach((list, key) => {
      const campuses = Array.from(new Set(list.map(w => (w.ktx || '').trim()).filter(Boolean)));
      if (campuses.length >= 2) {
        const sig = list.map(w => w.id).sort().join('|');
        seenCrossIds.add(sig);
        crossCampusDupes.push({ id: `cccd:${key}`, kind: 'CCCD', key, campuses, workers: list });
      }
    });
    byMaNv.forEach((list, key) => {
      const campuses = Array.from(new Set(list.map(w => (w.ktx || '').trim()).filter(Boolean)));
      if (campuses.length >= 2) {
        const sig = list.map(w => w.id).sort().join('|');
        if (!seenCrossIds.has(sig)) {
          crossCampusDupes.push({ id: `manv:${key}`, kind: 'Mã NV', key, campuses, workers: list });
        }
      }
    });

    // 2. Unregistered / Orphan KTX names in workers or facilities (not present in ktx_zones)
    const knownZoneLower = new Set<string>();
    ktxZones.forEach(z => {
      if (z.name?.trim()) knownZoneLower.add(z.name.trim().toLowerCase());
    });
    const orphanMap = new Map<string, { name: string; workers: number; rooms: number }>();
    for (const w of activeAll) {
      const k = (w.ktx || '').trim();
      if (!k || knownZoneLower.has(k.toLowerCase())) continue;
      const existing = orphanMap.get(k.toLowerCase()) || { name: k, workers: 0, rooms: 0 };
      existing.workers += 1;
      orphanMap.set(k.toLowerCase(), existing);
    }
    for (const f of allFacilities) {
      const k = (f.ktx || '').trim();
      if (!k || k.toLowerCase().includes('tổng') || knownZoneLower.has(k.toLowerCase())) continue;
      const existing = orphanMap.get(k.toLowerCase()) || { name: k, workers: 0, rooms: 0 };
      existing.rooms += 1;
      orphanMap.set(k.toLowerCase(), existing);
    }
    const unregisteredKtxList = Array.from(orphanMap.values()).sort(
      (a, b) => b.workers + b.rooms - (a.workers + a.rooms)
    );

    // 3. Workers whose khoa_tra_cuu drifted from `${ktx}|${day}|${phongSo}`
    const driftedLookupWorkers = activeAll.filter(w => {
      const k = (w.ktx || '').trim();
      const d = (w.day || '').trim();
      const p = (w.phongSo || '').trim();
      if (!k || !d || !p) return false;
      const expected = `${k}|${d}|${p}`;
      return (w.khoaTraCuu || '').trim() !== expected;
    });

    return {
      crossCampusDupes,
      unregisteredKtxList,
      driftedLookupWorkers,
    };
  }, [workers, ktxZones, allFacilities]);

  const scanId = React.useRef(0);
  const [incomplete, setIncomplete] = useState(true);
  const runFullScan = useCallback(async () => {
    const id = ++scanId.current;
    setIncomplete(true);
    setScanning(true);
    setBedScan(null);
    setAllFacilities([]);
    setStaleProfileBlocks([]);
    setCapacities({});
    try {
      const [facs, bedResult, profilesRes] = await Promise.all([
        fetchFacilitiesList(false),
        scanBedsConsistency(supabase, workers, selectedKtxScope).catch(err => {
          console.warn('[SystemIntegrityModal] scanBedsConsistency warning:', err);
          return null;
        }),
        isAdmin
          ? (async () => {
              try {
                const r = await supabase.rpc('get_all_profiles');
                return r.error || !Array.isArray(r.data) ? null : r.data;
              } catch {
                return null;
              }
            })()
          : Promise.resolve([] as any[]),
      ]);
      if (scanId.current !== id || !bedResult || !Array.isArray(facs) || !profilesRes) return;
      if (Array.isArray(facs)) {
        setAllFacilities(facs);
        if (facs.length > 0) {
          setCapacities(buildRoomCapacityMapFromFacilities(facs));
        }
      }
      setBedScan(bedResult);

      // 4. Stale profiles.assigned_blocks referencing unknown KTX names
      const validKtxLower = new Set<string>();
      ktxZones.forEach(z => {
        if (z.name?.trim()) validKtxLower.add(z.name.trim().toLowerCase());
      });
      workers.forEach(w => {
        if (w.ktx?.trim()) validKtxLower.add(w.ktx.trim().toLowerCase());
      });
      (facs || []).forEach((f: FacilityItem) => {
        if (f.ktx?.trim()) validKtxLower.add(f.ktx.trim().toLowerCase());
      });
      const staleList: Array<{ id: string; name: string; email: string; invalidKtxNames: string[] }> = [];
      for (const prof of profilesRes || []) {
        const blocks: string[] = Array.isArray(prof?.assigned_blocks) ? prof.assigned_blocks : [];
        const invalid = new Set<string>();
        for (const entry of blocks) {
          if (typeof entry !== 'string' || !entry.includes('::')) continue;
          const prefix = entry.split('::')[0].trim();
          if (prefix && !validKtxLower.has(prefix.toLowerCase())) {
            invalid.add(prefix);
          }
        }
        if (invalid.size > 0) {
          staleList.push({
            id: String(prof.id || ''),
            name: String(prof.full_name || prof.email || 'Tài khoản'),
            email: String(prof.email || ''),
            invalidKtxNames: Array.from(invalid),
          });
        }
      }
      setStaleProfileBlocks(staleList);
      setIncomplete(false);
    } catch {
      if (id === scanId.current) setIncomplete(true);
    } finally {
      if (id === scanId.current) setScanning(false);
    }
  }, [supabase, workers, selectedKtxScope, isAdmin, ktxZones]);

  useEffect(() => {
    if (!integrityModalOpen) return;
    setLastFixSummary(null);
    void runFullScan();
    const pending = scanId;
    return () => { pending.current++; };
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
  const multiKtxIssueCount =
    multiKtxAudit.crossCampusDupes.length +
    multiKtxAudit.unregisteredKtxList.length +
    multiKtxAudit.driftedLookupWorkers.length +
    staleProfileBlocks.length;
  const unknownDates = truth.activeWorkers.filter(w => residenceDaysVN(w.ngayVaoKTX) === null);
  const totalIssues = unknownDates.length +
    safeAutoFixCount + duplicateConflictCount + roomConflictCount + multiKtxIssueCount;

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

  const handleSyncDriftedLookupKeys = async () => {
    if (fixingLookupKeys || multiKtxAudit.driftedLookupWorkers.length === 0) return;
    setFixingLookupKeys(true);
    try {
      const list = multiKtxAudit.driftedLookupWorkers;
      let updated = 0;
      for (const w of list) {
        const expected = `${(w.ktx || '').trim()}|${(w.day || '').trim()}|${(w.phongSo || '').trim()}`;
        const { error } = await supabase
          .from('workers')
          .update({ khoa_tra_cuu: expected })
          .eq('id', w.id);
        if (!error) updated += 1;
      }
      addLog(
        currentUser.email || 'system',
        'UPDATE',
        `Đồng bộ lại khóa tra cứu (khoa_tra_cuu) cho ${updated}/${list.length} công nhân`
      );
      toast.success(`Đã đồng bộ lại khóa tra cứu cho ${updated} hồ sơ công nhân.`);
      await Promise.all([refreshWorkers(), refreshOperations()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đồng bộ khóa tra cứu.');
    } finally {
      setFixingLookupKeys(false);
    }
  };

  const handleRegisterOrphanKtx = async (orphanName: string) => {
    if (!isAdmin || actingOrphanKtx) return;
    setActingOrphanKtx(orphanName);
    try {
      await upsertKtxZone({
        name: orphanName,
        code: generateZoneCode(orphanName),
        status: 'active',
        render_profile: 'parametric_auto',
        accent_color: pickDefaultAccentForIndex(ktxZones.length),
      });
      addLog(
        currentUser.email || 'system',
        'UPDATE',
        `Đăng ký khu KTX mồ côi "${orphanName}" vào danh mục chuẩn Multi-KTX Hub`
      );
      toast.success(`Đã đăng ký "${orphanName}" vào danh mục Khu KTX.`);
      await refreshKtxZones();
      await runFullScan();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đăng ký khu KTX.');
    } finally {
      setActingOrphanKtx(null);
    }
  };

  const handleMergeOrphanKtx = async (orphanName: string) => {
    if (!isAdmin || actingOrphanKtx) return;
    const targetName = mergeTargetByOrphan[orphanName] || ktxZones[0]?.name || '';
    if (!targetName || targetName.toLowerCase() === orphanName.toLowerCase()) {
      toast.error('Vui lòng chọn khu KTX đích hợp lệ để gộp.');
      return;
    }
    setActingOrphanKtx(orphanName);
    try {
      const res = await mergeKtxZonesAtomic({ sourceName: orphanName, targetName });
      addLog(
        currentUser.email || 'system',
        'UPDATE',
        `Gộp khu KTX "${orphanName}" → "${targetName}" (${res.totalUpdated} bản ghi, qua ${res.usedRpc ? 'RPC' : 'Client'})`
      );
      toast.success(`Đã gộp "${orphanName}" về "${targetName}" (${res.totalUpdated} bản ghi).`);
      await Promise.all([refreshKtxZones(), refreshWorkers(), refreshOperations()]);
      await runFullScan();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể gộp khu KTX.');
    } finally {
      setActingOrphanKtx(null);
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
                className={!incomplete && totalIssues === 0 ? 'text-ok shrink-0' : 'text-wn shrink-0'}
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
            ) : incomplete ? (
              <p role="alert" className="text-xs text-wn">Chưa kiểm tra đủ dữ liệu. Hãy quét lại trước khi sửa.</p>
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
            disabled={incomplete || scanning || fixingAll || safeAutoFixCount === 0}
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
                : incomplete ? 'Chờ đối soát' : safeAutoFixCount > 0
                ? `Tự sửa an toàn (${safeAutoFixCount})`
                : 'Đã sạch lỗi tự sửa'}
            </span>
          </button>
        </div>

        {/* Scrollable 6-Dimension Audit Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-bg/40">
          <section className="rounded-xl border border-bdr p-3 text-xs space-y-2">
            <strong>Đối soát lưu trú · {truth.activeWorkers.length} người đang ở</strong>
            <details>
              <summary className="cursor-pointer">Ngày vào cần xác minh · {unknownDates.length}</summary>
              {unknownDates.map(w => <div key={w.id} className="mt-2">{w.hoVaTen} · {w.ktx} · {w.day} · {w.phongSo}</div>)}
            </details>
            <button type="button" className="text-lnk" onClick={() => { closeIntegrityCenter(); router.push('/departures?reason=review'); }}>Đối chiếu lịch sử rời KTX →</button>
          </section>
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
                  const days = residenceDaysVN(w.ngayVaoKTX);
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
          {/* 7. Multi-KTX Cross-Campus Integrity & Consistency */}
          <section className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin
                  size={15}
                  className={multiKtxIssueCount > 0 ? 'text-wn shrink-0' : 'text-ok shrink-0'}
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">
                    7. Đồng nhất Đa Khu KTX (Multi-KTX Integrity)
                  </p>
                  <p className="text-[11px] text-mu font-tabular">
                    Ở trùng 2 khu: {multiKtxAudit.crossCampusDupes.length} · KTX ngoài danh mục:{' '}
                    {multiKtxAudit.unregisteredKtxList.length} · Lệch khóa tra cứu:{' '}
                    {multiKtxAudit.driftedLookupWorkers.length} · Phân quyền cũ:{' '}
                    {staleProfileBlocks.length}
                  </p>
                </div>
              </div>
              <span
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  multiKtxIssueCount > 0 ? 'text-wn' : 'text-ok'
                }`}
              >
                {multiKtxIssueCount}
              </span>
            </div>

            {multiKtxIssueCount > 0 && (
              <div className="divide-y divide-bdr">
                {/* 7a. Cross-campus active duplicates */}
                {multiKtxAudit.crossCampusDupes.map(dup => (
                  <div key={dup.id} className="px-4 py-2.5 space-y-1">
                    <p className="text-[11px] font-bold text-dgr font-mono">
                      Đang ở đồng thời {dup.campuses.length} KTX ({dup.kind}: {dup.key})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {dup.workers.map(w => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            closeIntegrityCenter();
                            openWorker360(w.id, { label: w.hoVaTen });
                          }}
                          className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                        >
                          {w.hoVaTen} · {w.ktx} {w.phongSo ? `(P.${w.phongSo})` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                {/* 7b. Unregistered / Orphan KTX names */}
                {multiKtxAudit.unregisteredKtxList.map(item => (
                  <div
                    key={`orphan-${item.name}`}
                    className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-tx truncate">
                        Tên KTX chưa chuẩn hóa: <span className="font-mono text-wn">{item.name}</span>
                      </p>
                      <p className="text-[11px] text-mu font-tabular">
                        {item.workers} công nhân · {item.rooms} phòng CSVC chưa có trong danh mục Khu KTX
                      </p>
                    </div>
                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={actingOrphanKtx === item.name}
                          onClick={() => void handleRegisterOrphanKtx(item.name)}
                          className="min-h-[30px] px-2.5 py-1 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-[11px] font-bold text-tx cursor-pointer disabled:opacity-50"
                        >
                          Đăng ký khu
                        </button>
                        {ktxZones.length > 0 && (
                          <>
                            <select
                              value={mergeTargetByOrphan[item.name] || ktxZones[0]?.name || ''}
                              onChange={e =>
                                setMergeTargetByOrphan(prev => ({
                                  ...prev,
                                  [item.name]: e.target.value,
                                }))
                              }
                              aria-label={`Chọn khu đích để gộp ${item.name}`}
                              className="h-[30px] px-2 rounded-lg border border-bdr2 bg-surf text-[11px] text-tx max-w-[150px]"
                            >
                              {ktxZones.map(z => (
                                <option key={z.id} value={z.name}>
                                  {z.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={actingOrphanKtx === item.name}
                              onClick={() => void handleMergeOrphanKtx(item.name)}
                              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-pri text-white text-[11px] font-bold hover:opacity-95 cursor-pointer disabled:opacity-50"
                            >
                              {actingOrphanKtx === item.name ? 'Đang gộp...' : 'Gộp về khu'}
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {/* 7c. Drifted khoa_tra_cuu */}
                {multiKtxAudit.driftedLookupWorkers.length > 0 && (
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-tx">
                        {multiKtxAudit.driftedLookupWorkers.length} hồ sơ công nhân lệch khóa tra cứu
                      </p>
                      <p className="text-[11px] text-mu">
                        Trường <span className="font-mono">khoa_tra_cuu</span> không khớp KTX | Dãy | Phòng hiện tại.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={fixingLookupKeys}
                      onClick={() => void handleSyncDriftedLookupKeys()}
                      className="min-h-[32px] px-3 py-1 rounded-lg bg-pri text-white text-[11px] font-bold hover:opacity-95 inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {fixingLookupKeys && <Loader2 size={12} className="animate-spin" />}
                      <span>Đồng bộ lại khóa</span>
                    </button>
                  </div>
                )}

                {/* 7d. Stale assigned_blocks in profiles */}
                {staleProfileBlocks.map(prof => (
                  <div
                    key={`stale-prof-${prof.id}`}
                    className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-tx truncate">
                        Phân quyền cũ: {prof.name}
                      </p>
                      <p className="text-[11px] text-wn truncate">
                        Đang trỏ tới khu không tồn tại: {prof.invalidKtxNames.join(', ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeIntegrityCenter();
                        router.push('/user-management');
                      }}
                      className="min-h-[30px] px-2.5 py-1 rounded-lg border border-bdr2 bg-act hover:bg-bdg text-[11px] font-bold text-tx shrink-0 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Mở phân quyền</span>
                      <ArrowUpRight size={12} />
                    </button>
                  </div>
                ))}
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
