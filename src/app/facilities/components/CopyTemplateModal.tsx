'use client';

import React, { useMemo, useState } from 'react';
import { Copy, X, Loader2, Layers, AlertCircle } from 'lucide-react';
import type { EquipmentNumericField } from './BulkEquipmentModal';

export interface TemplateFacilityRow {
  id: string;
  ktx: string;
  day: string;
  phong_khu_vuc: string;
  so_bo_giuong: number;
  giuong: number;
  dieu_hoa: number;
  tu: number;
  quat: number;
  o_cam_dien: number;
  remote: number;
  bong_tuyp: number;
  ban_an: number;
  ghe_an: number;
  ghi_chu: string;
  room_type: 'accommodation' | 'functional';
  is_visible: boolean;
}

interface CopyTemplateModalProps {
  sourceRow: TemplateFacilityRow;
  allRows: TemplateFacilityRow[];
  filteredRows: TemplateFacilityRow[];
  selectedIds: Set<string>;
  canWriteRow: (ktx?: string, day?: string) => boolean;
  applying: boolean;
  onApply: (
    targetIds: string[],
    patch: Partial<Record<EquipmentNumericField, number>>,
    noteOverride?: string
  ) => Promise<void>;
  onClose: () => void;
}

type CopyScope = 'selected' | 'same_day' | 'filtered';

export default function CopyTemplateModal({
  sourceRow,
  allRows,
  filteredRows,
  selectedIds,
  canWriteRow,
  applying,
  onApply,
  onClose,
}: CopyTemplateModalProps) {
  const [includeFunctional, setIncludeFunctional] = useState<boolean>(
    sourceRow.room_type === 'functional'
  );
  const [copyBeds, setCopyBeds] = useState(true);
  const [copyEquipment, setCopyEquipment] = useState(true);
  const [copyNote, setCopyNote] = useState(false);

  const filterTargets = useMemo(() => {
    const eligible = (list: TemplateFacilityRow[]) =>
      list.filter(
        r =>
          r.id !== sourceRow.id &&
          canWriteRow(r.ktx, r.day) &&
          (includeFunctional || (r.room_type || 'accommodation') !== 'functional')
      );

    const selectedTargets = eligible(allRows.filter(r => selectedIds.has(r.id)));
    const sameDayTargets = eligible(
      allRows.filter(r => r.ktx === sourceRow.ktx && r.day === sourceRow.day)
    );
    const filteredTargets = eligible(filteredRows);

    return { selectedTargets, sameDayTargets, filteredTargets };
  }, [allRows, filteredRows, selectedIds, sourceRow, canWriteRow, includeFunctional]);

  const [scope, setScope] = useState<CopyScope>(() =>
    allRows.some(r => r.id !== sourceRow.id && selectedIds.has(r.id) && canWriteRow(r.ktx, r.day))
      ? 'selected'
      : 'same_day'
  );

  const activeTargets = useMemo(() => {
    if (scope === 'selected') return filterTargets.selectedTargets;
    if (scope === 'same_day') return filterTargets.sameDayTargets;
    return filterTargets.filteredTargets;
  }, [scope, filterTargets]);

  const canSubmit = !applying && activeTargets.length > 0 && (copyBeds || copyEquipment || copyNote);

  const handleConfirm = async () => {
    if (!canSubmit) return;
    const patch: Partial<Record<EquipmentNumericField, number>> = {};
    if (copyBeds) {
      patch.so_bo_giuong = Math.max(0, Math.floor(Number(sourceRow.so_bo_giuong) || 0));
      patch.giuong = Math.max(0, Math.floor(Number(sourceRow.giuong) || 0));
    }
    if (copyEquipment) {
      patch.dieu_hoa = Math.max(0, Math.floor(Number(sourceRow.dieu_hoa) || 0));
      patch.tu = Math.max(0, Math.floor(Number(sourceRow.tu) || 0));
      patch.quat = Math.max(0, Math.floor(Number(sourceRow.quat) || 0));
      patch.o_cam_dien = Math.max(0, Math.floor(Number(sourceRow.o_cam_dien) || 0));
      patch.remote = Math.max(0, Math.floor(Number(sourceRow.remote) || 0));
      patch.bong_tuyp = Math.max(0, Math.floor(Number(sourceRow.bong_tuyp) || 0));
      patch.ban_an = Math.max(0, Math.floor(Number(sourceRow.ban_an) || 0));
      patch.ghe_an = Math.max(0, Math.floor(Number(sourceRow.ghe_an) || 0));
    }
    await onApply(
      activeTargets.map(r => r.id),
      patch,
      copyNote ? sourceRow.ghi_chu || '' : undefined
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim p-4">
      <div className="modal-enter bg-card border border-border rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 bg-act/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-pri/15 text-pri flex items-center justify-center shrink-0">
              <Copy size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-foreground truncate">
                Chép cấu hình từ {sourceRow.day} · {sourceRow.phong_khu_vuc}
              </h3>
              <p className="text-xs text-muted-foreground truncate">
                {sourceRow.ktx} — Áp dụng nhanh thông số phòng mẫu cho nhiều phòng cùng lúc
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Source preview */}
          <div className="rounded-xl bg-muted/40 border border-border p-3 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Thông số phòng mẫu ({sourceRow.phong_khu_vuc})
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs font-tabular">
              <span className="px-2 py-0.5 rounded-md bg-bdg text-lnk font-semibold">
                {sourceRow.so_bo_giuong} bộ GT
              </span>
              <span className="px-2 py-0.5 rounded-md bg-okbg text-ok font-bold">
                {sourceRow.giuong} chỗ
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                ĐH: {sourceRow.dieu_hoa}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                Tủ: {sourceRow.tu}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                Quạt: {sourceRow.quat}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                Ổ cắm: {sourceRow.o_cam_dien}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                Remote: {sourceRow.remote}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                Bóng: {sourceRow.bong_tuyp}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surf border border-bdr text-tx">
                Bàn: {sourceRow.ban_an} · Ghế: {sourceRow.ghe_an}
              </span>
            </div>
          </div>

          {/* Target Scope */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">1. Chọn phạm vi phòng cần áp dụng</div>
            <div className="space-y-1.5">
              {filterTargets.selectedTargets.length > 0 && (
                <label
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${
                    scope === 'selected'
                      ? 'border-pri bg-pri/10 text-foreground'
                      : 'border-border bg-background hover:bg-muted/40 text-muted-foreground'
                  }`}
                >
                  <span className="flex items-center gap-2 text-xs font-medium">
                    <input
                      type="radio"
                      name="copyScope"
                      checked={scope === 'selected'}
                      onChange={() => setScope('selected')}
                      className="accent-primary"
                    />
                    <span>Các phòng đang tick chọn</span>
                  </span>
                  <span className="text-xs font-bold font-tabular text-pri">
                    {filterTargets.selectedTargets.length} phòng
                  </span>
                </label>
              )}

              <label
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${
                  scope === 'same_day'
                    ? 'border-pri bg-pri/10 text-foreground'
                    : 'border-border bg-background hover:bg-muted/40 text-muted-foreground'
                }`}
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="radio"
                    name="copyScope"
                    checked={scope === 'same_day'}
                    onChange={() => setScope('same_day')}
                    className="accent-primary"
                  />
                  <span>Tất cả phòng khác trong {sourceRow.day}</span>
                </span>
                <span className="text-xs font-bold font-tabular text-pri">
                  {filterTargets.sameDayTargets.length} phòng
                </span>
              </label>

              <label
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${
                  scope === 'filtered'
                    ? 'border-pri bg-pri/10 text-foreground'
                    : 'border-border bg-background hover:bg-muted/40 text-muted-foreground'
                }`}
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="radio"
                    name="copyScope"
                    checked={scope === 'filtered'}
                    onChange={() => setScope('filtered')}
                    className="accent-primary"
                  />
                  <span>Toàn bộ phòng đang hiển thị theo bộ lọc</span>
                </span>
                <span className="text-xs font-bold font-tabular text-pri">
                  {filterTargets.filteredTargets.length} phòng
                </span>
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-muted-foreground pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={includeFunctional}
                onChange={e => setIncludeFunctional(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-border text-primary"
              />
              <span>Bao gồm cả Phòng chức năng (mặc định bỏ qua để tránh ghi đè BQL / Kho)</span>
            </label>
          </div>

          {/* Fields to copy */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">2. Chọn nhóm thông số muốn sao chép</div>
            <div className="space-y-1.5 text-xs">
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-background cursor-pointer">
                <input
                  type="checkbox"
                  checked={copyBeds}
                  onChange={e => setCopyBeds(e.target.checked)}
                  className="w-4 h-4 rounded border-border text-primary"
                />
                <span className="text-foreground font-medium">
                  Giường tầng ({sourceRow.so_bo_giuong} bộ) &amp; Sức chứa ({sourceRow.giuong} chỗ)
                </span>
              </label>
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-background cursor-pointer">
                <input
                  type="checkbox"
                  checked={copyEquipment}
                  onChange={e => setCopyEquipment(e.target.checked)}
                  className="w-4 h-4 rounded border-border text-primary"
                />
                <span className="text-foreground font-medium">
                  Tất cả trang thiết bị khác (Điều hòa, Tủ, Quạt, Ổ cắm, Remote, Bóng tuýp, Bàn/Ghế)
                </span>
              </label>
              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-background cursor-pointer">
                <input
                  type="checkbox"
                  checked={copyNote}
                  onChange={e => setCopyNote(e.target.checked)}
                  className="w-4 h-4 rounded border-border text-primary"
                />
                <span className="text-muted-foreground">
                  Ghi chú ({sourceRow.ghi_chu ? `"${sourceRow.ghi_chu}"` : 'trống'})
                </span>
              </label>
            </div>
          </div>

          {activeTargets.length === 0 && (
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-wnbg border border-wn/40 text-wn text-xs font-medium">
              <AlertCircle size={14} className="shrink-0" />
              <span>Không có phòng đích nào phù hợp trong phạm vi đã chọn.</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-border bg-act/30 flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {activeTargets.length > 0 ? (
              <>
                Sẽ cập nhật <strong className="text-foreground">{activeTargets.length}</strong> phòng
              </>
            ) : (
              'Chưa chọn phòng đích'
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={applying}
              className="px-3.5 py-1.5 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-bold shadow-sm transition-opacity disabled:opacity-45 cursor-pointer"
            >
              {applying ? <Loader2 size={14} className="animate-spin" /> : <Layers size={14} />}
              <span>Áp dụng ({activeTargets.length} phòng)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
