'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ListOrdered,
  RotateCcw,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Users,
  ArrowRight,
  Wand2,
} from 'lucide-react';
import { naturalSortCompare } from '@/data/workers';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import type { RoomRenameOp } from '@/lib/roomRenameSync';

export interface RenumberFacilityRowLite {
  id: string;
  ktx: string;
  day: string;
  phong_khu_vuc: string;
  room_type: 'accommodation' | 'functional';
  is_visible: boolean;
  giuong: number;
}

interface Props {
  allRows: RenumberFacilityRowLite[];
  activeKtx: string;
  initialDay?: string;
  getOccupantCount: (ktx: string, day: string, room: string) => number;
  canWriteDay: (ktx: string, day: string) => boolean;
  applying: boolean;
  onApply: (ops: RoomRenameOp[]) => Promise<void>;
  onClose: () => void;
}

interface DraftRoomEdit {
  newName: string;
  newRoomType: 'accommodation' | 'functional';
}

const PREFIX_OPTIONS = [
  { value: 'Phòng ', label: 'Phòng 1, Phòng 2...' },
  { value: 'P.', label: 'P.1, P.2...' },
  { value: '', label: '1, 2, 3...' },
];

export default function RenumberRoomsModal({
  allRows,
  activeKtx,
  initialDay,
  getOccupantCount,
  canWriteDay,
  applying,
  onApply,
  onClose,
}: Props) {
  const ktxRows = useMemo(
    () =>
      allRows.filter(
        r =>
          (!activeKtx || activeKtx === 'all' || r.ktx.trim() === activeKtx.trim()) &&
          canWriteDay(r.ktx, r.day)
      ),
    [allRows, activeKtx, canWriteDay]
  );

  const dayOptions = useMemo(() => {
    const set = new Set<string>();
    ktxRows.forEach(r => {
      if (r.day) set.add(r.day);
    });
    return Array.from(set).sort(naturalSortCompare);
  }, [ktxRows]);

  const [selectedDay, setSelectedDay] = useState<string>(() => {
    if (initialDay && dayOptions.includes(initialDay)) return initialDay;
    return dayOptions[0] || '';
  });

  useEffect(() => {
    if (selectedDay && !dayOptions.includes(selectedDay)) {
      setSelectedDay(dayOptions[0] || '');
    }
  }, [dayOptions, selectedDay]);

  const dayRows = useMemo(() => {
    return ktxRows
      .filter(r => r.day === selectedDay)
      .sort((a, b) => naturalSortCompare(a.phong_khu_vuc || '', b.phong_khu_vuc || ''));
  }, [ktxRows, selectedDay]);

  const [prefix, setPrefix] = useState<string>('Phòng ');
  const [startNumber, setStartNumber] = useState<number>(1);
  const [skipFunctional, setSkipFunctional] = useState<boolean>(true);
  const [drafts, setDrafts] = useState<Record<string, DraftRoomEdit>>({});

  // Reset drafts cleanly whenever the selected day or its rows change
  useEffect(() => {
    const initial: Record<string, DraftRoomEdit> = {};
    dayRows.forEach(r => {
      initial[r.id] = {
        newName: r.phong_khu_vuc,
        newRoomType: r.room_type || 'accommodation',
      };
    });
    setDrafts(initial);
  }, [dayRows]);

  const handleAutoRenumber = () => {
    const safeStart = Math.max(0, Math.floor(Number(startNumber) || 1));
    let counter = safeStart;
    setDrafts(prev => {
      const next: Record<string, DraftRoomEdit> = {};
      for (const row of dayRows) {
        const cur = prev[row.id] || {
          newName: row.phong_khu_vuc,
          newRoomType: row.room_type || 'accommodation',
        };
        if (skipFunctional && cur.newRoomType === 'functional') {
          next[row.id] = { ...cur };
        } else {
          next[row.id] = {
            ...cur,
            newName: `${prefix}${counter}`,
          };
          counter++;
        }
      }
      return next;
    });
  };

  const handleResetAll = () => {
    const reset: Record<string, DraftRoomEdit> = {};
    dayRows.forEach(r => {
      reset[r.id] = {
        newName: r.phong_khu_vuc,
        newRoomType: r.room_type || 'accommodation',
      };
    });
    setDrafts(reset);
  };

  const handleDraftNameChange = (id: string, val: string) => {
    setDrafts(prev => ({
      ...prev,
      [id]: {
        newName: val,
        newRoomType: prev[id]?.newRoomType || 'accommodation',
      },
    }));
  };

  const handleToggleDraftType = (row: RenumberFacilityRowLite) => {
    const occ = getOccupantCount(row.ktx, row.day, row.phong_khu_vuc);
    setDrafts(prev => {
      const cur = prev[row.id] || {
        newName: row.phong_khu_vuc,
        newRoomType: row.room_type || 'accommodation',
      };
      const nextType: 'accommodation' | 'functional' =
        cur.newRoomType === 'functional' ? 'accommodation' : 'functional';
      if (nextType === 'functional' && occ > 0) {
        return prev; // blocked for occupied rooms
      }
      return {
        ...prev,
        [row.id]: { ...cur, newRoomType: nextType },
      };
    });
  };

  // Compute live validation & change summary
  const validation = useMemo(() => {
    const emptyIds = new Set<string>();
    const duplicateIds = new Set<string>();
    const seenByNorm = new Map<string, string[]>();
    const ops: RoomRenameOp[] = [];
    let affectedWorkers = 0;

    for (const row of dayRows) {
      const d = drafts[row.id] || {
        newName: row.phong_khu_vuc,
        newRoomType: row.room_type || 'accommodation',
      };
      const trimmed = (d.newName || '').trim();
      const norm = normalizeRoomLabel(trimmed);
      if (!trimmed || !norm) {
        emptyIds.add(row.id);
      } else {
        const list = seenByNorm.get(norm) || [];
        list.push(row.id);
        seenByNorm.set(norm, list);
      }

      const nameChanged = trimmed !== (row.phong_khu_vuc || '').trim();
      const typeChanged = d.newRoomType !== (row.room_type || 'accommodation');
      if (nameChanged || typeChanged) {
        ops.push({
          facilityId: row.id,
          ktx: row.ktx,
          day: row.day,
          oldName: row.phong_khu_vuc,
          newName: trimmed,
          oldRoomType: row.room_type || 'accommodation',
          newRoomType: d.newRoomType,
          giuong: row.giuong,
          is_visible: row.is_visible,
        });
        if (nameChanged) {
          affectedWorkers += getOccupantCount(row.ktx, row.day, row.phong_khu_vuc);
        }
      }
    }

    seenByNorm.forEach(ids => {
      if (ids.length > 1) {
        ids.forEach(id => duplicateIds.add(id));
      }
    });

    return {
      emptyIds,
      duplicateIds,
      hasError: emptyIds.size > 0 || duplicateIds.size > 0,
      ops,
      affectedWorkers,
    };
  }, [dayRows, drafts, getOccupantCount]);

  const handleConfirm = async () => {
    if (applying || validation.hasError || validation.ops.length === 0) return;
    await onApply(validation.ops);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim p-3 sm:p-4 fade-in"
      onClick={() => {
        if (!applying) onClose();
      }}
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-surf border border-bdr2 shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-bdr bg-side">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-bdg text-lnk flex items-center justify-center shrink-0">
              <ListOrdered size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-tx truncate">
                Đổi tên &amp; Đánh lại số phòng theo Dãy
              </h3>
              <p className="text-xs text-mu mt-0.5">
                Đặt tên phòng chức năng (BQL, Kho, Y tế...) và tự đánh lại số các Phòng ở từ 1 — tự động đồng bộ công nhân, sơ đồ giường và bản đồ 3D
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer disabled:opacity-40"
          >
            <X size={18} />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="px-5 py-3.5 border-b border-bdr bg-act/30 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-4">
              <label className="text-[11px] font-bold uppercase tracking-wider text-mu block mb-1">
                Chọn Dãy ({activeKtx})
              </label>
              <select
                value={selectedDay}
                disabled={applying || dayOptions.length === 0}
                onChange={e => setSelectedDay(e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-bdr2 bg-surf text-tx focus:outline-none focus:ring-1 focus:ring-pri"
              >
                {dayOptions.length === 0 && <option value="">Không có dãy được cấp quyền</option>}
                {dayOptions.map(d => (
                  <option key={d} value={d}>
                    {d} ({ktxRows.filter(r => r.day === d).length} phòng)
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label className="text-[11px] font-bold uppercase tracking-wider text-mu block mb-1">
                Kiểu tên phòng
              </label>
              <select
                value={prefix}
                disabled={applying}
                onChange={e => setPrefix(e.target.value)}
                className="w-full px-2.5 py-2 text-xs font-semibold rounded-xl border border-bdr2 bg-surf text-tx focus:outline-none focus:ring-1 focus:ring-pri"
              >
                {PREFIX_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-mu block mb-1">
                Bắt đầu từ số
              </label>
              <input
                type="number"
                min={0}
                disabled={applying}
                value={startNumber}
                onFocus={e => e.currentTarget.select()}
                onChange={e => setStartNumber(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                className="w-full px-2.5 py-2 text-xs font-bold font-tabular text-center rounded-xl border border-bdr2 bg-surf text-tx focus:outline-none focus:ring-1 focus:ring-pri"
              />
            </div>

            <div className="sm:col-span-3 flex items-center gap-1.5">
              <button
                type="button"
                disabled={applying || dayRows.length === 0}
                onClick={handleAutoRenumber}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold shadow-sm transition-opacity cursor-pointer disabled:opacity-50"
              >
                <Wand2 size={13} />
                <span>Tự đánh số lại</span>
              </button>
              <button
                type="button"
                disabled={applying || validation.ops.length === 0}
                onClick={handleResetAll}
                title="Khôi phục tên gốc"
                className="p-2 rounded-xl border border-bdr2 bg-surf text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer disabled:opacity-40"
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none text-tx font-medium">
              <input
                type="checkbox"
                checked={skipFunctional}
                disabled={applying}
                onChange={e => setSkipFunctional(e.target.checked)}
                className="w-4 h-4 rounded border-bdr2 text-pri cursor-pointer"
              />
              <span>
                Bỏ qua <strong>Phòng chức năng</strong> khi tự đánh số (VD: giữ nguyên <em>BQL, Kho, Y tế</em>, các Phòng ở đánh lại từ <strong>{prefix}{startNumber}</strong>)
              </span>
            </label>
          </div>
        </div>

        {/* Interactive Preview Table */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {dayRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-mu">
              Không có phòng nào trong dãy đang chọn.
            </div>
          ) : (
            <div className="border border-bdr rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-act/60 border-b border-bdr text-[11px] uppercase tracking-wider text-mu">
                  <tr>
                    <th className="px-3 py-2 w-10 text-center">#</th>
                    <th className="px-3 py-2">Tên hiện tại</th>
                    <th className="px-3 py-2">Loại phòng</th>
                    <th className="px-3 py-2 text-center">Đang ở</th>
                    <th className="px-3 py-2 w-8 text-center"></th>
                    <th className="px-3 py-2">Tên phòng mới (gõ trực tiếp)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr">
                  {dayRows.map((row, idx) => {
                    const draft = drafts[row.id] || {
                      newName: row.phong_khu_vuc,
                      newRoomType: row.room_type || 'accommodation',
                    };
                    const occ = getOccupantCount(row.ktx, row.day, row.phong_khu_vuc);
                    const isEmptyErr = validation.emptyIds.has(row.id);
                    const isDupErr = validation.duplicateIds.has(row.id);
                    const nameChanged = (draft.newName || '').trim() !== (row.phong_khu_vuc || '').trim();
                    const typeChanged = draft.newRoomType !== (row.room_type || 'accommodation');
                    const isModified = nameChanged || typeChanged;

                    return (
                      <tr
                        key={row.id}
                        className={`transition-colors ${
                          isEmptyErr || isDupErr
                            ? 'bg-dgrbg/40'
                            : isModified
                              ? 'bg-okbg/25'
                              : 'hover:bg-act/30'
                        }`}
                      >
                        <td className="px-3 py-2 text-center font-tabular text-mu font-semibold">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 font-semibold text-tx whitespace-nowrap">
                          {row.phong_khu_vuc}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={applying || (draft.newRoomType === 'accommodation' && occ > 0)}
                            onClick={() => handleToggleDraftType(row)}
                            title={
                              draft.newRoomType === 'accommodation' && occ > 0
                                ? `Phòng đang có ${occ} người ở, không thể đổi sang Phòng chức năng`
                                : 'Bấm để đổi nhanh Phòng ở ↔ Chức năng'
                            }
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-opacity disabled:opacity-50 cursor-pointer ${
                              draft.newRoomType === 'functional'
                                ? 'tint-pink text-pink-tone border-pink-tint'
                                : 'bg-bdg text-lnk border-bdr2'
                            }`}
                          >
                            {draft.newRoomType === 'functional' ? 'Chức năng' : 'Phòng ở'}
                          </button>
                        </td>
                        <td className="px-3 py-2 text-center font-tabular whitespace-nowrap">
                          {occ > 0 ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-bdg text-lnk font-semibold text-[11px]">
                              <Users size={11} />
                              {occ}
                            </span>
                          ) : (
                            <span className="text-mu">0</span>
                          )}
                        </td>
                        <td className="px-1 py-2 text-center text-mu">
                          <ArrowRight size={13} className={isModified ? 'text-ok mx-auto' : 'opacity-40 mx-auto'} />
                        </td>
                        <td className="px-3 py-1.5">
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              disabled={applying}
                              value={draft.newName}
                              onChange={e => handleDraftNameChange(row.id, e.target.value)}
                              placeholder="VD: BQL, Phòng 1..."
                              className={`w-full max-w-[200px] px-2.5 py-1 text-xs font-bold rounded-lg border bg-surf text-tx focus:outline-none focus:ring-1 ${
                                isEmptyErr || isDupErr
                                  ? 'border-dgr focus:ring-dgr text-dgr'
                                  : isModified
                                    ? 'border-ok/60 focus:ring-ok text-ok'
                                    : 'border-bdr2 focus:ring-pri'
                              }`}
                            />
                            {isEmptyErr && (
                              <span className="text-[10px] font-semibold text-dgr whitespace-nowrap">
                                Không được trống
                              </span>
                            )}
                            {isDupErr && !isEmptyErr && (
                              <span className="text-[10px] font-semibold text-dgr whitespace-nowrap">
                                Trùng tên phòng!
                              </span>
                            )}
                            {!isEmptyErr && !isDupErr && nameChanged && (
                              <span className="text-[10px] font-semibold text-ok whitespace-nowrap">
                                Sẽ đổi
                              </span>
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

          {/* Quick Tip */}
          <div className="mt-3 flex items-start gap-2 px-3 py-2 rounded-xl bg-bdg/30 border border-bdr text-[11px] text-mu">
            <Sparkles size={13} className="text-lnk shrink-0 mt-0.5" />
            <span>
              <strong className="text-tx">Mẹo nhanh:</strong> Đổi dòng <em>Phòng 1</em> sang <strong>Chức năng</strong> và gõ tên <strong>BQL</strong> (hoặc Kho, Y tế), sau đó bấm <strong>Tự đánh số lại</strong> — các phòng còn lại sẽ tự động đánh lại thành <strong>Phòng 1, Phòng 2, ...</strong> và toàn bộ công nhân/giường bên trong sẽ tự đi theo phòng mới.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-bdr bg-side flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            {validation.hasError ? (
              <span className="inline-flex items-center gap-1.5 text-dgr font-semibold">
                <AlertTriangle size={14} />
                <span>Có tên phòng bị trống hoặc trùng nhau, vui lòng kiểm tra các dòng tô đỏ.</span>
              </span>
            ) : validation.ops.length === 0 ? (
              <span className="text-mu">Chưa có thay đổi nào để áp dụng.</span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-ok font-semibold">
                <CheckCircle2 size={14} />
                <span>
                  Sẽ cập nhật <strong>{validation.ops.length} phòng</strong>
                  {validation.affectedWorkers > 0
                    ? ` (tự đồng bộ ${validation.affectedWorkers} công nhân & sơ đồ giường)`
                    : ' & đồng bộ sơ đồ giường, 3D'}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer disabled:opacity-50"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={applying || validation.hasError || validation.ops.length === 0}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold shadow-sm transition-opacity cursor-pointer disabled:opacity-50"
            >
              {applying ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>
                {applying
                  ? 'Đang đồng bộ dữ liệu...'
                  : `Áp dụng đổi tên (${validation.ops.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
