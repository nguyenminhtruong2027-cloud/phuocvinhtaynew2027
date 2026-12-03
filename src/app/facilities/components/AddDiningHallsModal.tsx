'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Loader2,
  Plus,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  invalidateFacilitiesCache,
  isMissingBunkColumnError,
} from '@/lib/facilityCapacity';
import { toast } from 'sonner';

export const OFFICIAL_DINING_DAY = 'Khu Nhà ăn';

export interface DiningHallBlueprint {
  slot: 1 | 2;
  landmarkId: 'dining-1' | 'dining-2';
  day: string;
  phong_khu_vuc: string;
  zoneLabel: string;
}

export const OFFICIAL_DINING_HALLS: DiningHallBlueprint[] = [
  {
    slot: 1,
    landmarkId: 'dining-1',
    day: OFFICIAL_DINING_DAY,
    phong_khu_vuc: 'Nhà ăn 1 (SHCĐ)',
    zoneLabel: 'Trục trung tâm · Phía Bắc (giữa Dãy 3 và Nhà ăn 2)',
  },
  {
    slot: 2,
    landmarkId: 'dining-2',
    day: OFFICIAL_DINING_DAY,
    phong_khu_vuc: 'Nhà ăn 2 (SHCĐ)',
    zoneLabel: 'Trục trung tâm · Phía Nam (giữa Nhà ăn 1 và Dãy 4)',
  },
];

export interface DiningMatchInput {
  id?: string;
  ktx?: string;
  day?: string;
  phong_khu_vuc?: string;
  room_type?: string;
}

/**
 * Detect whether a facility row represents a Dining Hall (Nhà ăn) and which 3D slot (1 or 2) it maps to.
 */
export function detectDiningHallSlot(row: DiningMatchInput): 1 | 2 | null {
  const name = `${row.phong_khu_vuc || ''}`.trim();
  const day = `${row.day || ''}`.trim();
  const isDiningName = /nha\s*an|nhà\s*ăn|bep|bếp/i.test(name);
  const isDiningDay = /nha\s*an|nhà\s*ăn/i.test(day);
  if (!isDiningName && !(row.room_type === 'functional' && isDiningDay)) {
    return null;
  }
  if (/(?:nhà\s*ăn|nha\s*an|bếp|bep)[^0-9]*2\b|\b2\b|phía\s*nam|phia\s*nam/i.test(name)) {
    return 2;
  }
  if (/(?:nhà\s*ăn|nha\s*an|bếp|bep)[^0-9]*1\b|\b1\b|phía\s*bắc|phia\s*bac/i.test(name)) {
    return 1;
  }
  return 1;
}

/**
 * Returns which of the 2 official 3D dining halls are missing for the given KTX rows.
 */
export function getMissingDiningHalls(ktxRows: DiningMatchInput[]): DiningHallBlueprint[] {
  const existingSlots = new Set<1 | 2>();
  const unmatchedDiningCount = ktxRows.filter(r => {
    const name = `${r.phong_khu_vuc || ''}`.trim();
    const isDining = /nha\s*an|nhà\s*ăn|bep|bếp/i.test(name);
    if (!isDining) return false;
    if (/(?:nhà\s*ăn|nha\s*an|bếp|bep)[^0-9]*1\b|\b1\b|phía\s*bắc|phia\s*bac/i.test(name)) {
      existingSlots.add(1);
      return false;
    }
    if (/(?:nhà\s*ăn|nha\s*an|bếp|bep)[^0-9]*2\b|\b2\b|phía\s*nam|phia\s*nam/i.test(name)) {
      existingSlots.add(2);
      return false;
    }
    return true;
  }).length;

  let remainingUnmatched = unmatchedDiningCount;
  for (const slot of [1, 2] as const) {
    if (!existingSlots.has(slot) && remainingUnmatched > 0) {
      existingSlots.add(slot);
      remainingUnmatched--;
    }
  }

  return OFFICIAL_DINING_HALLS.filter(h => !existingSlots.has(h.slot));
}

interface DiningFormDraft {
  ban_an: number;
  ghe_an: number;
  quat: number;
  bong_tuyp: number;
  o_cam_dien: number;
  dieu_hoa: number;
  ghi_chu: string;
}

const EMPTY_DINING_DRAFT: DiningFormDraft = {
  ban_an: 0,
  ghe_an: 0,
  quat: 0,
  bong_tuyp: 0,
  o_cam_dien: 0,
  dieu_hoa: 0,
  ghi_chu: '',
};

const DINING_NUMERIC_FIELDS: Array<{ key: keyof Omit<DiningFormDraft, 'ghi_chu'>; label: string }> = [
  { key: 'ban_an', label: 'Bàn ăn' },
  { key: 'ghe_an', label: 'Ghế ăn' },
  { key: 'quat', label: 'Quạt' },
  { key: 'bong_tuyp', label: 'Bóng tuýp' },
  { key: 'o_cam_dien', label: 'Ổ cắm điện' },
  { key: 'dieu_hoa', label: 'Điều hòa' },
];

interface AddDiningHallsModalProps {
  ktxName: string;
  missingHalls: DiningHallBlueprint[];
  onBeforeWrite?: () => void;
  onAuditLog: (details: string) => void;
  onCompleted: (createdNames: string[]) => Promise<void>;
  onClose: () => void;
}

export default function AddDiningHallsModal({
  ktxName,
  missingHalls,
  onBeforeWrite,
  onAuditLog,
  onCompleted,
  onClose,
}: AddDiningHallsModalProps) {
  const [selectedSlots, setSelectedSlots] = useState<Set<1 | 2>>(
    () => new Set(missingHalls.map(h => h.slot))
  );
  const [drafts, setDrafts] = useState<Record<1 | 2, DiningFormDraft>>({
    1: { ...EMPTY_DINING_DRAFT },
    2: { ...EMPTY_DINING_DRAFT },
  });
  const [saving, setSaving] = useState(false);

  const hallsToCreate = useMemo(
    () => missingHalls.filter(h => selectedSlots.has(h.slot)),
    [missingHalls, selectedSlots]
  );

  const toggleSlot = (slot: 1 | 2) => {
    setSelectedSlots(prev => {
      const next = new Set(prev);
      if (next.has(slot)) next.delete(slot);
      else next.add(slot);
      return next;
    });
  };

  const updateField = (
    slot: 1 | 2,
    field: keyof Omit<DiningFormDraft, 'ghi_chu'>,
    rawVal: string
  ) => {
    const parsed = Math.max(0, Math.floor(Number(rawVal) || 0));
    setDrafts(prev => ({
      ...prev,
      [slot]: { ...prev[slot], [field]: parsed },
    }));
  };

  const handleCopySlot1ToSlot2 = () => {
    setDrafts(prev => ({
      ...prev,
      2: { ...prev[1] },
    }));
    toast.success('Đã sao chép số lượng thiết bị từ Nhà ăn 1 sang Nhà ăn 2');
  };

  const handleCreate = async () => {
    if (hallsToCreate.length === 0) {
      toast.warning('Vui lòng chọn ít nhất 1 Nhà ăn để bổ sung');
      return;
    }

    setSaving(true);
    try {
      onBeforeWrite?.();
      const supabase = createClient();

      const payload = hallsToCreate.map(hall => {
        const d = drafts[hall.slot] || EMPTY_DINING_DRAFT;
        return {
          ktx: ktxName,
          day: hall.day,
          phong_khu_vuc: hall.phong_khu_vuc,
          so_bo_giuong: 0,
          giuong: 0,
          dieu_hoa: d.dieu_hoa,
          tu: 0,
          quat: d.quat,
          o_cam_dien: d.o_cam_dien,
          remote: 0,
          bong_tuyp: d.bong_tuyp,
          ban_an: d.ban_an,
          ghe_an: d.ghe_an,
          ghi_chu: d.ghi_chu.trim(),
          room_type: 'functional' as const,
          is_visible: true,
        };
      });

      let { error } = await supabase.from('facilities').insert(payload);
      if (error && isMissingBunkColumnError(error)) {
        const stripped = payload.map(({ so_bo_giuong: _omit, ...rest }) => rest);
        const retry = await supabase.from('facilities').insert(stripped);
        error = retry.error;
      }

      if (error) {
        throw new Error(error.message);
      }

      invalidateFacilitiesCache();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('ktx_facilities_updated'));
      }

      const createdNames = hallsToCreate.map(h => h.phong_khu_vuc);
      onAuditLog(
        `Bổ sung ${createdNames.length} khu Nhà ăn (SHCĐ) đồng bộ 3D tại ${ktxName} (${OFFICIAL_DINING_DAY}): ${createdNames.join(', ')}`
      );

      await onCompleted(createdNames);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
      toast.error(`Không thể bổ sung Nhà ăn: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-bdr bg-surf shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-bdr bg-act/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-500 shrink-0">
              <UtensilsCrossed size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-tx truncate">
                Bổ sung khu Nhà ăn đồng bộ Bản đồ 3D
              </h2>
              <p className="text-xs text-mu mt-0.5">
                {ktxName} · Thêm vào nhóm <strong>{OFFICIAL_DINING_DAY}</strong> (Loại: Chức năng · 0 giường · Giữ nguyên các phòng ở hiện tại)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-ok/35 bg-okbg p-3 text-xs text-ok">
            <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">An toàn 100% — Không ảnh hưởng 90 phòng ở &amp; sức chứa giường</p>
              <p className="opacity-90">
                Bàn ăn, Ghế ăn, Quạt, Bóng tuýp nhập tại đây sẽ tự cộng vào KPI tổng CSVC, đồng bộ trực tiếp lên 2 Nhà ăn trên Bản đồ 3D và cho phép tạo phiếu bảo trì riêng cho từng Nhà ăn. Bạn có thể để <strong>0</strong> để tạo nhanh rồi sửa sau.
              </p>
            </div>
          </div>

          {missingHalls.length === 2 && selectedSlots.has(1) && selectedSlots.has(2) && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleCopySlot1ToSlot2}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bdr2 bg-act text-tx text-xs font-semibold hover:bg-surf transition-colors cursor-pointer"
              >
                <Copy size={13} className="text-pri" />
                <span>Chép số lượng Nhà ăn 1 → Nhà ăn 2</span>
              </button>
            </div>
          )}

          <div className="space-y-3">
            {missingHalls.map(hall => {
              const checked = selectedSlots.has(hall.slot);
              const draft = drafts[hall.slot] || EMPTY_DINING_DRAFT;
              return (
                <div
                  key={hall.slot}
                  className={`rounded-xl border p-4 transition-colors ${
                    checked
                      ? 'border-amber-500/45 bg-amber-500/[0.04]'
                      : 'border-bdr bg-act/20 opacity-60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={saving}
                        onChange={() => toggleSlot(hall.slot)}
                        className="mt-0.5 rounded accent-amber-500 w-4 h-4"
                      />
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-tx">{hall.phong_khu_vuc}</span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30">
                            Chức năng · 3D {hall.landmarkId === 'dining-1' ? '#1' : '#2'}
                          </span>
                        </div>
                        <p className="text-[11px] text-mu mt-0.5">{hall.zoneLabel}</p>
                      </div>
                    </label>
                  </div>

                  {checked && (
                    <div className="space-y-2.5 pl-6">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {DINING_NUMERIC_FIELDS.map(f => (
                          <div key={f.key}>
                            <label className="block text-[11px] font-semibold text-mu mb-1">
                              {f.label}
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={draft[f.key]}
                              disabled={saving}
                              onFocus={e => e.currentTarget.select()}
                              onChange={e => updateField(hall.slot, f.key, e.target.value)}
                              className="w-full px-2.5 py-1.5 text-sm font-tabular rounded-lg border border-bdr2 bg-surf text-tx focus:outline-none focus:ring-2 focus:ring-amber-500/35"
                            />
                          </div>
                        ))}
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-mu mb-1">
                          Ghi chú (tùy chọn)
                        </label>
                        <input
                          type="text"
                          value={draft.ghi_chu}
                          disabled={saving}
                          onChange={e =>
                            setDrafts(prev => ({
                              ...prev,
                              [hall.slot]: { ...prev[hall.slot], ghi_chu: e.target.value },
                            }))
                          }
                          placeholder="VD: Gồm 2 gian soạn đồ ăn hai đầu Đông - Tây..."
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-bdr2 bg-surf text-tx placeholder:text-mu/60 focus:outline-none focus:ring-2 focus:ring-amber-500/35"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-bdr bg-act/30">
          <span className="text-xs text-mu">
            Sẽ thêm mới <strong className="text-tx">{hallsToCreate.length}</strong> khu Nhà ăn
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={saving || hallsToCreate.length === 0}
              onClick={handleCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-50 shadow-sm"
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Đang khởi tạo...</span>
                </>
              ) : (
                <>
                  <Plus size={14} />
                  <span>Bổ sung {hallsToCreate.length} Nhà ăn ngay</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
