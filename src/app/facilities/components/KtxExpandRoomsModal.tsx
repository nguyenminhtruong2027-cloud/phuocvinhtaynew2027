'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BedDouble,
  CheckCircle2,
  Layers,
  Loader2,
  PlusSquare,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import type { FacilityItem } from '@/lib/facilityCapacity';
import {
  buildWizardRoomsPreview,
  expandKtxZoneRooms,
  getKtxAccentToken,
  normalizeRoomMatchKey,
  type ExpandKtxResult,
  type KtxZoneRecord,
  type OnboardingBlockDraft,
  type ProvisionProgress,
} from '@/lib/ktxZones';
import BatchBlocksBuilder, {
  createSmartBlockDraft,
  type TemplateCampusOption,
} from './BatchBlocksBuilder';

interface KtxExpandRoomsModalProps {
  zone: KtxZoneRecord;
  allFacilities: FacilityItem[];
  templateCampuses: TemplateCampusOption[];
  onClose: () => void;
  onSuccess?: (result: ExpandKtxResult) => void;
}

export default function KtxExpandRoomsModal({
  zone,
  allFacilities,
  templateCampuses,
  onClose,
  onSuccess,
}: KtxExpandRoomsModalProps) {
  const { currentUser } = useAuth();
  const { addLog } = useAudit();

  // Existing rooms in this zone for live collision detection
  const zoneFacilities = useMemo(() => {
    const targetLower = zone.name.trim().toLowerCase();
    return allFacilities.filter(
      f => (f.ktx || '').trim().toLowerCase() === targetLower
    );
  }, [allFacilities, zone.name]);

  const existingRoomKeys = useMemo(() => {
    const set = new Set<string>();
    zoneFacilities.forEach(f => {
      set.add(normalizeRoomMatchKey(f.day || '', f.phong_khu_vuc || ''));
    });
    return set;
  }, [zoneFacilities]);

  const existingDaysCount = useMemo(() => {
    const s = new Set<string>();
    zoneFacilities.forEach(f => {
      if (f.day && f.day.trim()) s.add(f.day.trim());
    });
    return s.size;
  }, [zoneFacilities]);

  // Suggest next block index automatically based on existing days count
  const [blocks, setBlocks] = useState<OnboardingBlockDraft[]>(() => [
    createSmartBlockDraft(existingDaysCount + 1, zone.layout_style),
  ]);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProvisionProgress | null>(null);
  const [result, setResult] = useState<ExpandKtxResult | null>(null);

  const previewAnalysis = useMemo(() => {
    const allPreview = buildWizardRoomsPreview(zone.name, blocks);
    let newRooms = 0;
    let skippedRooms = 0;
    let newCapacity = 0;
    const rows = allPreview.map(r => {
      const key = normalizeRoomMatchKey(r.day, r.phong_khu_vuc);
      const isDuplicate = existingRoomKeys.has(key);
      if (isDuplicate) {
        skippedRooms++;
      } else {
        newRooms++;
        if (r.room_type !== 'functional') newCapacity += r.suc_chua;
      }
      return { ...r, isDuplicate };
    });
    return { rows, total: allPreview.length, newRooms, skippedRooms, newCapacity };
  }, [zone.name, blocks, existingRoomKeys]);

  const overLimit = previewAnalysis.newRooms > 500;
  const accent = getKtxAccentToken(zone.accent_color);

  const handleExecuteExpand = async () => {
    if (previewAnalysis.newRooms === 0) {
      toast.error('Không có phòng mới nào để tạo (tất cả đều đã tồn tại trong khu).');
      return;
    }
    if (overLimit) {
      toast.error('Mỗi đợt mở rộng tối đa 500 phòng để đảm bảo an toàn và tốc độ.');
      return;
    }

    setRunning(true);
    try {
      const res = await expandKtxZoneRooms({
        ktxName: zone.name,
        blocks,
        onProgress: p => setProgress(p),
      });
      setResult(res);
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Mở rộng hàng loạt khu "${zone.name}": thêm ${res.roomsCreated} phòng mới (+${res.totalCapacity} chỗ, ${res.bedsCreated} giường${res.roomsSkipped > 0 ? `, bỏ qua ${res.roomsSkipped} phòng đã tồn tại` : ''})`
      );
      toast.success(
        `Đã thêm ${res.roomsCreated} phòng mới (+${res.totalCapacity} chỗ) vào ${zone.name}!`
      );
      onSuccess?.(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể mở rộng phòng cho khu KTX.');
    } finally {
      setRunning(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 modal-backdrop-scrim fade-in"
      onClick={() => !running && onClose()}
    >
      <div
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Mở rộng dãy và phòng cho ${zone.name}`}
        className="w-full max-w-4xl max-h-[92dvh] bg-surf border border-bdr2 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-side border-b border-bdr flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-surf border border-bdr2 text-pri2 flex items-center justify-center shrink-0">
              <PlusSquare size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${accent.dotClass}`} />
                <span className={`font-mono text-xs font-extrabold ${accent.textClass}`}>
                  {zone.code}
                </span>
                <h2 className="text-base font-extrabold text-tx truncate">
                  Mở rộng Dãy / Phòng hàng loạt — {zone.name}
                </h2>
              </div>
              <p className="text-xs text-mu mt-0.5 truncate">
                Hiện có <strong className="text-tx font-mono tabular-nums">{existingDaysCount}</strong> dãy ·{' '}
                <strong className="text-tx font-mono tabular-nums">{zoneFacilities.length}</strong> phòng CSVC ·
                Các phòng trùng tên sẽ được tự động bỏ qua an toàn
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-mu hover:text-tx hover:bg-act cursor-pointer disabled:opacity-40"
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 scrollbar-thin">
          {result ? (
            <div className="py-6 max-w-lg mx-auto text-center space-y-5">
              <div className="w-14 h-14 rounded-2xl bg-okbg border border-ok/35 text-ok flex items-center justify-center mx-auto">
                <CheckCircle2 size={30} />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-tx">
                  Mở rộng thành công khu {result.ktxName}
                </h3>
                <p className="text-xs text-mu mt-1">
                  Toàn bộ phòng CSVC mới và sơ đồ giường đã được đồng bộ sang CSVC &amp; Phòng, Phòng &amp; Giường và Bản đồ 3D.
                </p>
              </div>
              <div className="grid grid-cols-3 divide-x divide-bdr border border-bdr rounded-xl bg-page py-3 font-mono tabular-nums">
                <div>
                  <p className="text-[11px] font-sans text-mu">Phòng tạo mới</p>
                  <p className="text-lg font-extrabold text-ok mt-0.5">{result.roomsCreated}</p>
                </div>
                <div>
                  <p className="text-[11px] font-sans text-mu">Chỗ ở cộng thêm</p>
                  <p className="text-lg font-extrabold text-tx mt-0.5">
                    +{result.totalCapacity.toLocaleString('vi-VN')}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-sans text-mu">Trùng (bỏ qua)</p>
                  <p className="text-lg font-extrabold text-wn mt-0.5">{result.roomsSkipped}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-extrabold cursor-pointer"
              >
                Đóng &amp; Quay về Trung Tâm Đa Khu
              </button>
            </div>
          ) : (
            <>
              <BatchBlocksBuilder
                ktxName={zone.name}
                layoutStyle={zone.layout_style}
                blocks={blocks}
                onChange={setBlocks}
                templateCampuses={templateCampuses}
                allFacilities={allFacilities}
                existingRoomKeys={existingRoomKeys}
              />

              {/* Live Diff Summary Table */}
              {previewAnalysis.total > 0 && (
                <div className="rounded-xl border border-bdr bg-surf overflow-hidden">
                  <div className="px-4 py-2.5 bg-side border-b border-bdr flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-tx inline-flex items-center gap-1.5">
                      <Layers size={14} className="text-lnk" />
                      Đối chiếu trước khi tạo ({previewAnalysis.total} mục)
                    </span>
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span className="font-bold text-ok">
                        +{previewAnalysis.newRooms} phòng mới
                      </span>
                      {previewAnalysis.skippedRooms > 0 && (
                        <>
                          <span className="text-mu">·</span>
                          <span className="font-bold text-wn">
                            {previewAnalysis.skippedRooms} đã tồn tại (tự bỏ qua)
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="max-h-44 overflow-y-auto divide-y divide-bdr text-xs">
                    {previewAnalysis.rows.slice(0, 25).map((r, i) => (
                      <div
                        key={`${r.day}-${r.phong_khu_vuc}-${i}`}
                        className={`px-4 py-2 flex items-center justify-between gap-2 ${
                          r.isDuplicate ? 'opacity-55 bg-page/50' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-tx">{r.day}</span>
                          <span className="text-mu">·</span>
                          <span className="font-semibold text-lnk truncate">{r.phong_khu_vuc}</span>
                        </div>
                        <span className="font-mono tabular-nums shrink-0 text-[11.5px]">
                          {r.isDuplicate ? (
                            <span className="text-wn font-semibold">Đã tồn tại — bỏ qua</span>
                          ) : r.room_type === 'functional' ? (
                            <span className="text-mu">Khu chức năng</span>
                          ) : (
                            <span className="text-ok font-semibold">
                              Tạo mới · {r.suc_chua} chỗ · {r.dieu_hoa} ĐH
                            </span>
                          )}
                        </span>
                      </div>
                    ))}
                    {previewAnalysis.rows.length > 25 && (
                      <div className="px-4 py-2 text-center text-mu italic">
                        ... và {previewAnalysis.rows.length - 25} mục khác
                      </div>
                    )}
                  </div>
                </div>
              )}

              {overLimit && (
                <div className="rounded-xl bg-dgrbg/40 border border-dgr/35 p-3 flex items-center gap-2 text-xs text-dgr font-semibold">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>
                    Tổng số phòng mới ({previewAnalysis.newRooms}) vượt quá giới hạn 500 phòng/đợt.
                    Vui lòng giảm số lượng hoặc chia thành 2 đợt mở rộng.
                  </span>
                </div>
              )}

              {running && progress && (
                <div className="rounded-xl bg-bdg/40 border border-pri2/35 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-tx">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 size={14} className="animate-spin text-pri2" />
                      {progress.message}
                    </span>
                    <span className="font-mono tabular-nums text-pri2">{pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-page overflow-hidden">
                    <div
                      className="h-full bg-pri transition-all duration-200"
                      style={{ width: `${Math.max(8, pct)}%` }}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!result && (
          <div className="px-5 py-3.5 bg-side border-t border-bdr flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-mu hidden sm:flex items-center gap-2 font-mono tabular-nums">
              <BedDouble size={14} className="text-ok" />
              <span>
                Tạo mới: <strong className="text-ok">{previewAnalysis.newRooms} phòng</strong> ·{' '}
                <strong className="text-tx">
                  +{previewAnalysis.newCapacity.toLocaleString('vi-VN')} chỗ
                </strong>
                {previewAnalysis.skippedRooms > 0 && (
                  <> · Bỏ qua {previewAnalysis.skippedRooms} phòng trùng</>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                disabled={running}
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer disabled:opacity-40"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={running || previewAnalysis.newRooms === 0 || overLimit}
                onClick={() => void handleExecuteExpand()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-extrabold cursor-pointer disabled:opacity-45"
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <PlusSquare size={14} />}
                <span>
                  {running
                    ? 'Đang tạo phòng & sinh giường...'
                    : `Tạo ${previewAnalysis.newRooms} phòng mới`}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
