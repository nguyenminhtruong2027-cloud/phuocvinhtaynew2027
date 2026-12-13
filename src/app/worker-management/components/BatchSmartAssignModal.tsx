'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  X,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Copy,
  Check,
  LayoutGrid,
  Table2,
  ExternalLink,
} from 'lucide-react';
import { toast } from 'sonner';
import { naturalSortCompare, Worker } from '@/data/workers';
import { FacilityItem, formatRoomDisplay } from '@/lib/facilityCapacity';
import {
  BatchAssignmentPlanItem,
  fetchRoomAllocationConstraints,
  formatBatchPlanForZalo,
  planBatchSmartAssignments,
} from '@/lib/smartRoomAssign';

interface Props {
  selectedWorkers: Worker[];
  allWorkers: Worker[];
  facilities: FacilityItem[];
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>;
  applying: boolean;
  onApplyPlan: (plan: BatchAssignmentPlanItem[]) => Promise<void>;
  onClose: () => void;
  isAdmin?: boolean;
  canWriteBlock?: (day: string, ktx?: string) => boolean;
}

export default function BatchSmartAssignModal({
  selectedWorkers,
  allWorkers,
  facilities,
  roomGenderMap,
  applying,
  onApplyPlan,
  onClose,
  isAdmin = true,
  canWriteBlock,
}: Props) {
  const [phaseScope, setPhaseScope] = useState<'phase1_first' | 'phase1_only' | 'all'>(
    isAdmin ? 'phase1_first' : 'all'
  );
  const [preferEmptyRooms, setPreferEmptyRooms] = useState(false);
  const [strictAvoidIssues, setStrictAvoidIssues] = useState(true);
  const [viewMode, setViewMode] = useState<'rooms' | 'table'>('rooms');
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [lockedRoomKeys, setLockedRoomKeys] = useState<Set<string>>(() => new Set());
  const [blockedBedsByRoom, setBlockedBedsByRoom] = useState<Map<string, Set<string>>>(() => new Map());

  useEffect(() => {
    let active = true;
    fetchRoomAllocationConstraints()
      .then(c => {
        if (!active) return;
        setLockedRoomKeys(c.lockedRoomKeys);
        setBlockedBedsByRoom(c.blockedBedsByRoom);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const scopedFacilities = useMemo(() => {
    if (isAdmin || !canWriteBlock) return facilities;
    return facilities.filter(f => canWriteBlock(f.day, f.ktx));
  }, [facilities, isAdmin, canWriteBlock]);

  const plan = useMemo(() => {
    const allowedDays =
      phaseScope === 'phase1_only' ? ['Dãy 1', 'Dãy 2', 'Dãy 3'] : undefined;
    return planBatchSmartAssignments(
      selectedWorkers.map(w => ({
        id: w.id,
        hoVaTen: w.hoVaTen,
        maNV: w.maNV,
        gioiTinh: w.gioiTinh,
        donVi: w.donVi,
        tieuDoan: w.tieuDoan,
        ktx: w.ktx || undefined,
      })),
      allWorkers,
      scopedFacilities,
      roomGenderMap,
      {
        preferPhase1: isAdmin && phaseScope !== 'all',
        allowedDays,
        preferEmptyRooms,
        strictAvoidIssues,
        lockedRoomKeys,
        blockedBedsByRoom,
      }
    );
  }, [
    selectedWorkers,
    allWorkers,
    scopedFacilities,
    roomGenderMap,
    phaseScope,
    preferEmptyRooms,
    strictAvoidIssues,
    isAdmin,
    lockedRoomKeys,
    blockedBedsByRoom,
  ]);

  const assignedItems = useMemo(() => plan.filter(p => p.assigned !== null), [plan]);
  const unassignedCount = plan.length - assignedItems.length;

  const groupedByRoom = useMemo(() => {
    const map = new Map<string, BatchAssignmentPlanItem[]>();
    assignedItems.forEach(item => {
      const a = item.assigned!;
      const k = `${a.day} · ${formatRoomDisplay(a.room)}`;
      const list = map.get(k) || [];
      list.push(item);
      map.set(k, list);
    });
    return Array.from(map.entries()).sort((a, b) => naturalSortCompare(a[0], b[0]));
  }, [assignedItems]);

  const handleCopyZalo = async () => {
    if (assignedItems.length === 0) return;
    try {
      await navigator.clipboard.writeText(formatBatchPlanForZalo(plan));
      setCopiedZalo(true);
      toast.success('Đã sao chép danh sách phân phòng gửi Zalo');
      setTimeout(() => setCopiedZalo(false), 1800);
    } catch {
      toast.error('Không thể sao chép');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim p-4 fade-in"
      onClick={() => {
        if (!applying) onClose();
      }}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-surf border border-bdr2 shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-bdr bg-side">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-bdg text-lnk flex items-center justify-center shrink-0">
              <Sparkles size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-tx truncate">
                Xếp phòng &amp; giường tự động thông minh ({selectedWorkers.length} công nhân)
              </h3>
              <p className="text-xs text-mu mt-0.5">
                Tự gom cùng Đơn vị / Tiểu đoàn · Tách tuyệt đối Nam/Nữ · Liền kề cùng dãy
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              href="/batch-assign"
              onClick={onClose}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr bg-surf hover:bg-act text-[11px] font-semibold text-lnk transition-colors"
            >
              <span>Mở bản đầy đủ</span>
              <ExternalLink size={12} />
            </Link>
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Strategy Selector */}
        <div className="px-5 py-3 border-b border-bdr bg-page/60 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-act border border-bdr">
              <button
                type="button"
                onClick={() => setPhaseScope('phase1_first')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  phaseScope === 'phase1_first' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                }`}
              >
                Ưu tiên GĐ 1
              </button>
              <button
                type="button"
                onClick={() => setPhaseScope('phase1_only')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  phaseScope === 'phase1_only' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                }`}
              >
                Chỉ GĐ 1 (1–3)
              </button>
              <button
                type="button"
                onClick={() => setPhaseScope('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  phaseScope === 'all' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                }`}
              >
                Toàn khu (1–6)
              </button>
            </div>

            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-act border border-bdr text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('rooms')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold cursor-pointer ${
                  viewMode === 'rooms' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                }`}
              >
                <LayoutGrid size={12} />
                <span>Theo Phòng ({groupedByRoom.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold cursor-pointer ${
                  viewMode === 'table' ? 'bg-surf text-tx shadow-sm' : 'text-mu hover:text-tx'
                }`}
              >
                <Table2 size={12} />
                <span>Bảng</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-tx cursor-pointer">
                <input
                  type="checkbox"
                  checked={preferEmptyRooms}
                  onChange={e => setPreferEmptyRooms(e.target.checked)}
                  className="accent-pri cursor-pointer"
                />
                <span>Ưu tiên mở phòng trống nguyên căn</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-tx cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictAvoidIssues}
                  onChange={e => setStrictAvoidIssues(e.target.checked)}
                  className="accent-pri cursor-pointer"
                />
                <span>Tránh phòng đang bảo trì</span>
              </label>
            </div>

            <div className="text-xs text-mu tabular-nums">
              Xếp được <strong className="text-ok">{assignedItems.length}</strong> / {plan.length}
              {unassignedCount > 0 && (
                <span className="text-dgr font-semibold"> · Thiếu chỗ: {unassignedCount}</span>
              )}
            </div>
          </div>
        </div>

        {/* Preview Area */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {viewMode === 'rooms' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {groupedByRoom.map(([roomTitle, items]) => (
                <div
                  key={roomTitle}
                  className="rounded-xl border border-bdr bg-page/45 overflow-hidden"
                >
                  <div className="px-3 py-2 border-b border-bdr bg-side/70 flex items-center justify-between text-xs">
                    <span className="font-bold text-tx">{roomTitle}</span>
                    <span className="font-mono tabular-nums text-ok font-semibold">
                      +{items.length} người
                    </span>
                  </div>
                  <div className="divide-y divide-bdr px-3 py-1">
                    {items.map(item => (
                      <div key={item.workerId} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-tx truncate">{item.workerName}</div>
                          <div className="text-[11px] text-mu truncate">
                            {item.gioiTinh || '—'} · {item.donVi || 'Chưa rõ ĐV'}
                          </div>
                        </div>
                        <span className="font-mono font-bold tabular-nums text-lnk shrink-0">
                          G.{item.assigned?.bed}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surf border-b border-bdr text-mu">
                <tr>
                  <th className="py-2 text-left font-semibold">Họ và tên</th>
                  <th className="py-2 text-left font-semibold">GT / Đơn vị</th>
                  <th className="py-2 text-left font-semibold">Phòng &amp; Giường đề xuất</th>
                  <th className="py-2 text-left font-semibold">Lý do ghép</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bdr">
                {plan.map(item => (
                  <tr key={item.workerId}>
                    <td className="py-2.5 pr-2 font-semibold text-tx">{item.workerName}</td>
                    <td className="py-2.5 pr-2 text-mu">
                      {item.gioiTinh || '—'} · {item.donVi || 'Chưa rõ ĐV'}
                    </td>
                    <td className="py-2.5 pr-2 font-mono tabular-nums">
                      {item.assigned ? (
                        <span className="text-lnk font-bold">
                          {item.assigned.day} · {formatRoomDisplay(item.assigned.room)} · G.{item.assigned.bed}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-dgr font-semibold">
                          <AlertTriangle size={12} /> Hết phòng phù hợp
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-mu">
                      {item.assigned
                        ? item.assigned.reasons.slice(0, 2).join(' · ')
                        : 'Kiểm tra lại công suất / giới tính'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-bdr bg-side flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={assignedItems.length === 0}
            onClick={() => void handleCopyZalo()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surf border border-bdr text-xs font-semibold text-tx hover:bg-act cursor-pointer disabled:opacity-45"
          >
            {copiedZalo ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
            <span>{copiedZalo ? 'Đã copy Zalo' : 'Copy Zalo'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={applying}
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-act border border-bdr text-xs font-semibold text-mu hover:text-tx cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={applying || assignedItems.length === 0}
              onClick={() => onApplyPlan(assignedItems)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {applying ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>
                {applying
                  ? 'Đang xếp phòng...'
                  : `Xác nhận xếp ${assignedItems.length} công nhân`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
