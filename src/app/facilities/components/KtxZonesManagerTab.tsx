'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Box,
  Building2,
  CheckCircle2,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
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
  deleteKtxZone,
  inferFloorNumberFromRoom,
  isOfficialVinconsCampus,
  resolveKtxZoneMeta,
  upsertKtxZone,
  useKtxZones,
  type KtxLayoutStyle,
  type KtxZoneRecord,
  type KtxZoneStatus,
} from '@/lib/ktxZones';
import KtxOnboardingWizardModal from './KtxOnboardingWizardModal';

export default function KtxZonesManagerTab() {
  const router = useRouter();
  const { currentUser, isAdmin } = useAuth();
  const { workers } = useWorkers();
  const { setSelectedKtxScope } = useOperations();
  const { addLog } = useAudit();
  const { zones, loading: zonesLoading, refresh: refreshZones } = useKtxZones();

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [facLoading, setFacLoading] = useState(true);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<KtxZoneRecord | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingName, setDeletingName] = useState<string | null>(null);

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
      { days: Set<string>; accRooms: number; funcRooms: number; capacity: number; maxFloor: number }
    >();
    facilities.forEach(f => {
      if (f.is_visible === false) return;
      const k = (f.ktx || '').trim();
      if (!k) return;
      const entry = facByKtx.get(k) || {
        days: new Set<string>(),
        accRooms: 0,
        funcRooms: 0,
        capacity: 0,
        maxFloor: 1,
      };
      if (f.day) entry.days.add(f.day.trim());
      if ((f.room_type || 'accommodation') === 'functional') {
        entry.funcRooms++;
      } else {
        entry.accRooms++;
        entry.capacity += Number(f.suc_chua || 0);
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
        };
        const activeWorkers = workersByKtx.get(name) || 0;
        const vacant = Math.max(0, fStats.capacity - activeWorkers);
        const fillPct = fStats.capacity > 0 ? Math.min(100, Math.round((activeWorkers / fStats.capacity) * 100)) : 0;
        return {
          meta,
          dayCount: fStats.days.size,
          accRooms: fStats.accRooms,
          funcRooms: fStats.funcRooms,
          capacity: fStats.capacity,
          activeWorkers,
          vacant,
          fillPct,
          maxFloor: fStats.maxFloor,
          isVincons: isOfficialVinconsCampus(name),
        };
      });
  }, [zones, facilities, workers]);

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

  const handleDeleteEmptyZone = async (card: (typeof campusCards)[number]) => {
    if (card.activeWorkers > 0 || card.accRooms > 0) {
      toast.error('Chỉ có thể xóa khu KTX đã trống hoàn toàn (0 công nhân và 0 phòng CSVC).');
      return;
    }
    setDeletingName(card.meta.name);
    try {
      await deleteKtxZone(card.meta.name);
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Xóa khu KTX trống "${card.meta.name}" khỏi danh mục đa khu`
      );
      toast.success(`Đã xóa ${card.meta.name} khỏi danh mục.`);
      await refreshZones(true);
    } catch {
      toast.error('Không thể xóa khu KTX.');
    } finally {
      setDeletingName(null);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-screen-2xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-bdr">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-pri/15 border border-pri2/35 text-pri2 flex items-center justify-center shrink-0">
            <Building2 size={22} />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-tx tracking-tight">
              Trung Tâm Đa Khu KTX (Multi-KTX Hub)
            </h1>
            <p className="text-xs sm:text-sm text-mu mt-0.5">
              Tiếp quản khu KTX mới trong 1 phút, theo dõi tải sức chứa từng khu và đồng bộ Bản đồ 3D + Bộ mã QR riêng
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
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-extrabold shadow-sm cursor-pointer"
            >
              <Plus size={15} />
              <span>Tiếp quản KTX mới</span>
            </button>
          )}
        </div>
      </div>

      {/* Campus Cards Grid */}
      {zonesLoading && facLoading && campusCards.length === 0 ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
          <Loader2 size={18} className="animate-spin text-pri2" />
          <span>Đang tải danh mục khu KTX...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {campusCards.map(card => {
            const { meta } = card;
            const barColor =
              card.fillPct >= 95 ? 'bg-dgr' : card.fillPct >= 80 ? 'bg-wn' : 'bg-ok';

            return (
              <div
                key={meta.name}
                className="rounded-2xl bg-surf border border-bdr2 p-5 flex flex-col justify-between gap-4 hover:border-pri2/50 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-bdg/80 border border-bdr2 text-[11px] font-mono font-extrabold text-lnk">
                          {meta.code}
                        </span>
                        <h3 className="text-base font-extrabold text-tx truncate">{meta.name}</h3>
                      </div>
                      {meta.address ? (
                        <p className="text-xs text-mu mt-1 flex items-start gap-1">
                          <MapPin size={12} className="shrink-0 mt-0.5 text-ic" />
                          <span className="line-clamp-2">{meta.address}</span>
                        </p>
                      ) : (
                        <p className="text-xs text-mu/70 italic mt-1">Chưa cập nhật địa chỉ khu</p>
                      )}
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingZone(meta)}
                          className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer"
                          title="Chỉnh sửa thông tin khu"
                        >
                          <Pencil size={14} />
                        </button>
                        {card.activeWorkers === 0 && card.accRooms === 0 && !card.isVincons && (
                          <button
                            type="button"
                            disabled={deletingName === meta.name}
                            onClick={() => void handleDeleteEmptyZone(card)}
                            className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-dgrbg/40 cursor-pointer disabled:opacity-40"
                            title="Xóa khu trống"
                          >
                            {deletingName === meta.name ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Trash2 size={14} />
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Badges */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-okbg text-ok border border-ok/30 font-bold">
                      <CheckCircle2 size={11} />
                      <span>{meta.status === 'onboarding' ? 'Đang thiết lập' : 'Đang vận hành'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-page border border-bdr text-mu font-semibold">
                      <Layers size={11} className="text-lnk" />
                      <span>
                        {card.isVincons
                          ? '3D Chuẩn Vincons'
                          : card.maxFloor > 1
                            ? `3D Tự động (${card.maxFloor} tầng)`
                            : '3D Tự động đa khu'}
                      </span>
                    </span>
                  </div>

                  {/* Metrics Grid */}
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="rounded-xl bg-page border border-bdr p-2.5">
                      <p className="text-[10.5px] text-mu font-medium">Dãy / Phòng</p>
                      <p className="text-sm font-extrabold text-tx font-tabular mt-0.5">
                        {card.dayCount} · {card.accRooms}P
                      </p>
                    </div>
                    <div className="rounded-xl bg-page border border-bdr p-2.5">
                      <p className="text-[10.5px] text-mu font-medium">Đang ở</p>
                      <p className="text-sm font-extrabold text-lnk font-tabular mt-0.5">
                        {card.activeWorkers.toLocaleString('vi-VN')}
                      </p>
                    </div>
                    <div className="rounded-xl bg-page border border-bdr p-2.5">
                      <p className="text-[10.5px] text-mu font-medium">Chỗ trống</p>
                      <p className="text-sm font-extrabold text-ok font-tabular mt-0.5">
                        {card.vacant.toLocaleString('vi-VN')}
                      </p>
                    </div>
                  </div>

                  {/* Occupancy Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-mu font-semibold">Tỷ lệ lấp đầy</span>
                      <span className="font-mono font-bold text-tx">
                        {card.activeWorkers.toLocaleString('vi-VN')}/{card.capacity.toLocaleString('vi-VN')} ({card.fillPct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-page overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${card.fillPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Quick Actions */}
                <div className="pt-3 border-t border-bdr grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push('/facilities?tab=facilities');
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-page hover:bg-act border border-bdr text-[11px] font-bold text-tx cursor-pointer"
                  >
                    <Users size={13} className="text-lnk" />
                    <span>Vào khu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push(`/ktx-3d?ktx=${encodeURIComponent(meta.name)}`);
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-page hover:bg-act border border-bdr text-[11px] font-bold text-tx cursor-pointer"
                  >
                    <Box size={13} className="text-ok" />
                    <span>Bản đồ 3D</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(meta.name);
                      router.push(`/qr-portal?ktx=${encodeURIComponent(meta.name)}`);
                    }}
                    className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-page hover:bg-act border border-bdr text-[11px] font-bold text-tx cursor-pointer"
                  >
                    <QrCode size={13} className="text-wn" />
                    <span>Bộ mã QR</span>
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
              Sau khi tiếp quản khu mới, vào <strong>Quản Trị Hệ Thống</strong> và bật nút <strong>Quản lý toàn khu</strong> cho cán bộ phụ trách — hệ thống sẽ tự khóa phạm vi và ẩn dữ liệu các khu khác.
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
          onClose={() => setWizardOpen(false)}
          onSuccess={() => {
            void refreshZones(true);
            void loadFacilities(true);
          }}
        />
      )}

      {/* Edit Zone Metadata Modal */}
      {editingZone && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-scrim fade-in"
          onClick={() => !savingEdit && setEditingZone(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-surf border border-bdr2 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-side border-b border-bdr flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-tx">Chỉnh sửa thông tin {editingZone.name}</h3>
              <button
                type="button"
                onClick={() => setEditingZone(null)}
                className="p-1 rounded-lg text-mu hover:text-tx cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-tx mb-1">Mã viết tắt</label>
                  <input
                    type="text"
                    value={editingZone.code}
                    onChange={e =>
                      setEditingZone({ ...editingZone, code: e.target.value.toUpperCase().slice(0, 8) })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-mono font-bold text-tx"
                  />
                </div>
                <div>
                  <label className="block font-bold text-tx mb-1">Trạng thái</label>
                  <select
                    value={editingZone.status}
                    onChange={e =>
                      setEditingZone({ ...editingZone, status: e.target.value as KtxZoneStatus })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-semibold text-tx"
                  >
                    <option value="active">Đang vận hành</option>
                    <option value="onboarding">Đang thiết lập</option>
                    <option value="archived">Ngừng vận hành</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-bold text-tx mb-1">Kiểu kiến trúc 3D</label>
                <select
                  value={editingZone.layout_style}
                  onChange={e =>
                    setEditingZone({ ...editingZone, layout_style: e.target.value as KtxLayoutStyle })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 font-semibold text-tx"
                >
                  <option value="rows">Dãy trệt công trường</option>
                  <option value="multistory">Tòa nhà nhiều tầng</option>
                  <option value="mixed">Hỗn hợp (Tòa + Dãy)</option>
                </select>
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
                  onChange={e => setEditingZone({ ...editingZone, manager_note: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-page border border-bdr2 text-tx"
                />
              </div>
            </div>
            <div className="px-5 py-3 bg-side border-t border-bdr flex justify-end gap-2">
              <button
                type="button"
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
        </div>
      )}
    </div>
  );
}
