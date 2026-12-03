'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  GripVertical,
  Loader2,
  RotateCcw,
  Save,
  UtensilsCrossed,
  Building2,
  X,
} from 'lucide-react';
import { naturalSortCompare } from '@/data/workers';
import { build3DSiteDefaultDayOrder, isDiningZoneLabel } from '@/lib/dayOrder';

export interface DaySummaryItem {
  day: string;
  totalRooms: number;
  functionalCount: number;
  accommodationCount: number;
}

interface DayOrderModalProps {
  ktxName: string;
  initialOrderedDays: DaySummaryItem[];
  saving: boolean;
  onSave: (orderedDays: string[]) => Promise<void>;
  onClose: () => void;
}

export default function DayOrderModal({
  ktxName,
  initialOrderedDays,
  saving,
  onSave,
  onClose,
}: DayOrderModalProps) {
  const [orderedDays, setOrderedDays] = useState<string[]>(() =>
    initialOrderedDays.map(d => d.day)
  );
  const [dragDay, setDragDay] = useState<string | null>(null);
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);

  const summaryByDay = useMemo(() => {
    const map = new Map<string, DaySummaryItem>();
    initialOrderedDays.forEach(item => map.set(item.day, item));
    return map;
  }, [initialOrderedDays]);

  const moveStep = (day: string, delta: -1 | 1) => {
    setOrderedDays(prev => {
      const idx = prev.indexOf(day);
      if (idx === -1) return prev;
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const handleDropOn = (targetDay: string) => {
    if (!dragDay || dragDay === targetDay) {
      setDragDay(null);
      setDragOverDay(null);
      return;
    }
    setOrderedDays(prev => {
      const fromIdx = prev.indexOf(dragDay);
      const toIdx = prev.indexOf(targetDay);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
    setDragDay(null);
    setDragOverDay(null);
  };

  const handleApply3DOrder = () => {
    setOrderedDays(prev => build3DSiteDefaultDayOrder(prev));
  };

  const handleApplyAZOrder = () => {
    setOrderedDays(prev => [...prev].sort(naturalSortCompare));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-bdr bg-surf shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-bdr bg-act/40">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-tx truncate">
              Sắp xếp thứ tự Dãy &amp; Khu vực
            </h2>
            <p className="text-xs text-mu mt-0.5">
              {ktxName} · Kéo thả thẻ hoặc bấm mũi tên để sắp xếp khớp với mặt bằng thực tế (áp dụng cho Bảng CSVC, Bộ lọc &amp; Xuất Excel).
            </p>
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

        {/* Quick Preset Bar */}
        <div className="px-5 pt-3.5 pb-2 flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={saving}
            onClick={handleApply3DOrder}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 text-xs font-bold transition-colors cursor-pointer"
          >
            <Box size={13} />
            <span>Khớp Sơ đồ 3D (Nhà ăn giữa Dãy 3 &amp; 4)</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleApplyAZOrder}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bdr2 bg-act text-mu hover:text-tx text-xs font-semibold transition-colors cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>Mặc định A–Z</span>
          </button>
        </div>

        {/* Draggable List */}
        <div className="px-5 py-2.5 overflow-y-auto space-y-2 flex-1">
          {orderedDays.map((day, idx) => {
            const info = summaryByDay.get(day);
            const isDining = isDiningZoneLabel(day) || (info && info.accommodationCount === 0 && info.functionalCount > 0);
            const isDragging = dragDay === day;
            const isDragOver = dragOverDay === day && dragDay !== day;

            return (
              <div
                key={day}
                draggable={!saving}
                onDragStart={e => {
                  setDragDay(day);
                  e.dataTransfer.effectAllowed = 'move';
                  try {
                    e.dataTransfer.setData('text/plain', day);
                  } catch {}
                }}
                onDragOver={e => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverDay !== day) setDragOverDay(day);
                }}
                onDragLeave={() => {
                  if (dragOverDay === day) setDragOverDay(null);
                }}
                onDrop={e => {
                  e.preventDefault();
                  handleDropOn(day);
                }}
                onDragEnd={() => {
                  setDragDay(null);
                  setDragOverDay(null);
                }}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border select-none transition-all cursor-grab active:cursor-grabbing ${
                  isDragging
                    ? 'opacity-45 border-pri border-dashed bg-pri/10'
                    : isDragOver
                      ? 'border-pri bg-pri/10 ring-2 ring-pri/30 scale-[1.01]'
                      : isDining
                        ? 'border-amber-500/40 bg-amber-500/[0.06] hover:border-amber-500/60'
                        : 'border-bdr bg-act/40 hover:border-bdr2'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <GripVertical size={15} className="text-mu shrink-0" />
                  <span className="w-6 h-6 rounded-md bg-surf border border-bdr text-[11px] font-bold font-tabular text-mu flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      isDining
                        ? 'bg-amber-500/15 text-amber-500 border border-amber-500/30'
                        : 'bg-pri/15 text-pri border border-pri/25'
                    }`}
                  >
                    {isDining ? <UtensilsCrossed size={13} /> : <Building2 size={13} />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-tx truncate">{day}</span>
                      {isDining && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30">
                          Khu chức năng
                        </span>
                      )}
                    </div>
                    {info && (
                      <p className="text-[11px] text-mu font-tabular">
                        {info.totalRooms} mục
                        {info.accommodationCount > 0 && info.functionalCount > 0
                          ? ` (${info.accommodationCount} phòng ở · ${info.functionalCount} chức năng)`
                          : info.functionalCount > 0
                            ? ' · Khu chức năng'
                            : ' · Phòng ở'}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={saving || idx === 0}
                    onClick={() => moveStep(day, -1)}
                    title="Di chuyển lên"
                    className="p-1.5 rounded-lg border border-bdr bg-surf text-tx hover:bg-act disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={saving || idx === orderedDays.length - 1}
                    onClick={() => moveStep(day, 1)}
                    title="Di chuyển xuống"
                    className="p-1.5 rounded-lg border border-bdr bg-surf text-tx hover:bg-act disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-bdr bg-act/30">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act cursor-pointer disabled:opacity-50"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={saving || orderedDays.length === 0}
            onClick={() => onSave(orderedDays)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glow-primary text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>Đang lưu...</span>
              </>
            ) : (
              <>
                <Save size={14} />
                <span>Lưu thứ tự Dãy</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
