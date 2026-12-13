'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  XCircle,
  LockOpen,
  BedDouble,
  Search,
  Send,
  Loader2,
  RefreshCw,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import type { Worker } from '@/data/workers';
import { fetchFacilitiesList, formatRoomDisplay, normalizeRoomLabel, type FacilityItem } from '@/lib/facilityCapacity';
import {
  approveWorkflowProposal,
  createWorkflowProposal,
  fetchWorkflowProposals,
  rejectWorkflowProposal,
  type WorkflowProposalRecord,
  type WorkflowProposalType,
} from '@/lib/workflowProposals';

function formatDt(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
  } catch {
    return iso;
  }
}

export default function WorkflowProposalsTab() {
  const { currentUser, isAdmin, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { workers, refreshWorkers } = useWorkers();
  const { selectedKtxScope } = useOperations();

  const [proposals, setProposals] = useState<WorkflowProposalRecord[]>([]);
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Proposal creation form
  const [proposalType, setProposalType] = useState<WorkflowProposalType>('cross_block_transfer');
  const [workerSearch, setWorkerSearch] = useState('');
  const [selectedWorker, setSelectedWorker] = useState<Worker | null>(null);
  const [targetKtx, setTargetKtx] = useState('');
  const [targetDay, setTargetDay] = useState('');
  const [targetRoom, setTargetRoom] = useState('');
  const [targetBed, setTargetBed] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const actorName = currentUser?.name || currentUser?.email || 'Chuyên viên KTX';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, facs] = await Promise.all([
        fetchWorkflowProposals(),
        fetchFacilitiesList(false).catch(() => []),
      ]);
      setProposals(list);
      setFacilities(facs.filter(f => (f.room_type || 'accommodation') === 'accommodation' && f.is_visible !== false));
    } catch {
      toast.error('Không thể tải danh sách đề xuất liên dãy.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const ktxOptions = useMemo(() => {
    return Array.from(new Set(facilities.map(f => f.ktx.trim()).filter(Boolean)));
  }, [facilities]);

  useEffect(() => {
    if (!targetKtx && ktxOptions.length > 0) {
      setTargetKtx(selectedKtxScope !== 'all' ? selectedKtxScope : ktxOptions[0]);
    }
  }, [targetKtx, ktxOptions, selectedKtxScope]);

  const dayOptions = useMemo(() => {
    return Array.from(
      new Set(
        facilities
          .filter(f => !targetKtx || f.ktx.trim() === targetKtx)
          .map(f => f.day.trim())
          .filter(Boolean)
      )
    );
  }, [facilities, targetKtx]);

  const roomOptions = useMemo(() => {
    return Array.from(
      new Set(
        facilities
          .filter(
            f =>
              (!targetKtx || f.ktx.trim() === targetKtx) &&
              (!targetDay || f.day.trim() === targetDay)
          )
          .map(f => normalizeRoomLabel(f.phong_khu_vuc))
          .filter(Boolean)
      )
    );
  }, [facilities, targetKtx, targetDay]);

  const searchableWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    return workers
      .filter(w => {
        if ((w.ngayRaKTX || '').trim()) return false;
        if (!isAdmin && w.day && !canWriteBlock(w.day, w.ktx)) return false;
        return (
          w.hoVaTen.toLowerCase().includes(q) ||
          (w.maNV || '').toLowerCase().includes(q) ||
          (w.cccd || '').toLowerCase().includes(q) ||
          (w.phongSo || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [workerSearch, workers, isAdmin, canWriteBlock]);

  const canApproveProposal = useCallback(
    (p: WorkflowProposalRecord): boolean => {
      if (isAdmin) return true;
      if (p.proposal_type === 'cross_block_transfer' && p.target_day) {
        return canWriteBlock(p.target_day, p.target_ktx);
      }
      return false;
    },
    [isAdmin, canWriteBlock]
  );

  const visibleProposals = useMemo(() => {
    return proposals.filter(p => {
      if (statusFilter === 'pending' && p.status !== 'pending') return false;
      if (
        selectedKtxScope !== 'all' &&
        p.target_ktx &&
        p.target_ktx !== selectedKtxScope &&
        p.source_ktx !== selectedKtxScope
      ) {
        return false;
      }
      return true;
    });
  }, [proposals, statusFilter, selectedKtxScope]);

  const pendingCount = useMemo(
    () => proposals.filter(p => p.status === 'pending').length,
    [proposals]
  );

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((proposalType === 'cross_block_transfer' || proposalType === 'bed_reclaim') && !selectedWorker) {
      toast.warning('Vui lòng chọn công nhân liên quan đến đề xuất.');
      return;
    }
    if ((proposalType === 'cross_block_transfer' || proposalType === 'room_unlock') && (!targetDay || !targetRoom)) {
      toast.warning('Vui lòng chọn Dãy và Phòng đích.');
      return;
    }
    if (!reason.trim()) {
      toast.warning('Vui lòng ghi rõ lý do đề xuất.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createWorkflowProposal({
        proposal_type: proposalType,
        worker_id: selectedWorker?.id || null,
        worker_name: selectedWorker?.hoVaTen || '',
        worker_ma_nv: selectedWorker?.maNV || '',
        worker_gender: selectedWorker?.gioiTinh || '',
        source_ktx: selectedWorker?.ktx || targetKtx,
        source_day: selectedWorker?.day || targetDay,
        source_room: selectedWorker?.phongSo || targetRoom,
        source_bed: selectedWorker?.giuong || '',
        target_ktx: proposalType === 'bed_reclaim' ? selectedWorker?.ktx || '' : targetKtx,
        target_day: proposalType === 'bed_reclaim' ? selectedWorker?.day || '' : targetDay,
        target_room: proposalType === 'bed_reclaim' ? selectedWorker?.phongSo || '' : targetRoom,
        target_bed: proposalType === 'cross_block_transfer' ? targetBed.trim() : '',
        reason: reason.trim(),
        requested_by_id: currentUser?.id || 'unknown',
        requested_by_name: actorName,
      });
      setProposals(prev => [created, ...prev]);
      addLog(
        actorName,
        'WORKFLOW_PROPOSAL_CREATE',
        `Gửi đề xuất ${proposalType}: ${selectedWorker?.hoVaTen || `${targetDay} · ${formatRoomDisplay(targetRoom)}`} — ${reason.trim()}`
      );
      toast.success('Đã gửi đề xuất lên hàng đợi phê duyệt.');
      setSelectedWorker(null);
      setWorkerSearch('');
      setTargetBed('');
      setReason('');
    } catch (err: any) {
      toast.error(err?.message || 'Không thể gửi đề xuất.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (p: WorkflowProposalRecord) => {
    setBusyId(p.id);
    try {
      const res = await approveWorkflowProposal(p, actorName, workers);
      if (!res.ok) {
        toast.error(res.error || 'Không thể phê duyệt đề xuất.');
        return;
      }
      if (res.updated) {
        setProposals(prev => prev.map(x => (x.id === p.id ? res.updated! : x)));
      }
      addLog(actorName, 'WORKFLOW_PROPOSAL_APPROVE', res.auditSummary);
      toast.success('Đã phê duyệt và thực thi thành công!');
      void refreshWorkers();
    } catch (err: any) {
      toast.error(err?.message || 'Lỗi khi phê duyệt đề xuất.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (p: WorkflowProposalRecord) => {
    setBusyId(p.id);
    try {
      const updated = await rejectWorkflowProposal(p.id, actorName, 'Từ chối yêu cầu');
      if (updated) {
        setProposals(prev => prev.map(x => (x.id === p.id ? updated : x)));
      }
      addLog(
        actorName,
        'WORKFLOW_PROPOSAL_REJECT',
        `Từ chối đề xuất ${p.proposal_type} của ${p.requested_by_name} (${p.worker_name || p.target_room})`
      );
      toast.info('Đã từ chối đề xuất.');
    } finally {
      setBusyId(null);
    }
  };

  const typeMeta = (type: WorkflowProposalType) => {
    if (type === 'cross_block_transfer') {
      return { label: 'Chuyển phòng liên dãy', icon: ArrowRightLeft, cls: 'bg-bdg text-lnk border-bdr2' };
    }
    if (type === 'room_unlock') {
      return { label: 'Xin mở khóa phòng', icon: LockOpen, cls: 'tint-wn text-wn border-wn/35' };
    }
    return { label: 'Thu hồi giường trống', icon: BedDouble, cls: 'bg-dgrbg text-dgr border-dgr/35' };
  };

  return (
    <div className="max-w-screen-2xl mx-auto p-3 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-tx">
            Đề Xuất &amp; Phê Duyệt Liên Dãy (Phối Hợp Đa Tài Khoản)
          </h1>
          <p className="text-xs text-mu mt-0.5">
            Chuyên viên phụ trách dãy gửi đề xuất chuyển phòng sang dãy khác, mở khóa phòng hoặc thu hồi giường — Admin hoặc chuyên viên dãy đích duyệt &amp; thực thi 1 chạm.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer self-start sm:self-center"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span>Làm mới</span>
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Create Proposal */}
        <form
          onSubmit={handleSubmitProposal}
          className="xl:col-span-5 rounded-2xl border border-bdr bg-surf p-4 space-y-3.5 h-fit"
        >
          <h3 className="text-sm font-extrabold text-tx">Tạo đề xuất phối hợp mới</h3>

          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-page border border-bdr">
            {(
              [
                { id: 'cross_block_transfer', label: 'Chuyển liên dãy' },
                { id: 'room_unlock', label: 'Mở khóa phòng' },
                { id: 'bed_reclaim', label: 'Thu hồi giường' },
              ] as const
            ).map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setProposalType(t.id)}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                  proposalType === t.id ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {proposalType !== 'room_unlock' && (
            <div>
              <label className="block text-xs font-bold text-tx mb-1">
                Chọn công nhân ({isAdmin ? 'Toàn KTX' : 'Trong dãy bạn phụ trách'}) *
              </label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu" />
                <input
                  value={workerSearch}
                  onChange={e => {
                    setWorkerSearch(e.target.value);
                    if (selectedWorker) setSelectedWorker(null);
                  }}
                  placeholder="Tìm tên, mã NV, CCCD hoặc số phòng..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                />
              </div>
              {searchableWorkers.length > 0 && !selectedWorker && (
                <div className="mt-1.5 rounded-xl border border-bdr2 bg-page divide-y divide-bdr max-h-48 overflow-y-auto">
                  {searchableWorkers.map(w => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        setSelectedWorker(w);
                        setWorkerSearch(w.hoVaTen);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-act/60 cursor-pointer"
                    >
                      <div className="text-xs font-bold text-tx">
                        {w.hoVaTen} ({w.gioiTinh || '—'})
                      </div>
                      <div className="text-[11px] text-mu">
                        {w.ktx} · {w.day} · {formatRoomDisplay(w.phongSo)} {w.giuong ? `· G${w.giuong}` : ''}
                      </div>
                    </button>
                  ))}
                </div>
              )}
              {selectedWorker && (
                <div className="mt-1.5 rounded-xl bg-page/70 border border-bdr2 px-3 py-2 text-[11px] text-mu">
                  Đang ở: <strong className="text-tx">{selectedWorker.day} · {formatRoomDisplay(selectedWorker.phongSo)} {selectedWorker.giuong ? `· G${selectedWorker.giuong}` : ''}</strong> ({selectedWorker.gioiTinh})
                </div>
              )}
            </div>
          )}

          {proposalType !== 'bed_reclaim' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="col-span-2">
                <label className="block text-[11px] font-bold text-mu mb-1">Khu KTX đích</label>
                <select
                  value={targetKtx}
                  onChange={e => {
                    setTargetKtx(e.target.value);
                    setTargetDay('');
                    setTargetRoom('');
                  }}
                  className="w-full px-2.5 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
                >
                  {ktxOptions.map(k => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-mu mb-1">Dãy đích *</label>
                <select
                  value={targetDay}
                  onChange={e => {
                    setTargetDay(e.target.value);
                    setTargetRoom('');
                  }}
                  className="w-full px-2.5 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
                >
                  <option value="">Chọn dãy</option>
                  {dayOptions.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-mu mb-1">Phòng đích *</label>
                <select
                  value={targetRoom}
                  onChange={e => setTargetRoom(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
                >
                  <option value="">Chọn phòng</option>
                  {roomOptions.map(r => (
                    <option key={r} value={r}>{formatRoomDisplay(r)}</option>
                  ))}
                </select>
              </div>
              {proposalType === 'cross_block_transfer' && (
                <div className="col-span-2 sm:col-span-4">
                  <label className="block text-[11px] font-bold text-mu mb-1">Số giường dự kiến (để trống nếu chưa chỉ định)</label>
                  <input
                    value={targetBed}
                    onChange={e => setTargetBed(e.target.value)}
                    placeholder="VD: 12"
                    className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs font-mono text-tx"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-tx mb-1">Lý do / Đề nghị cụ thể *</label>
            <textarea
              required
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="VD: Ghép công nhân về cùng đội thi công tại Dãy 2, hoặc vắng 3 đêm liên tiếp cần thu hồi giường..."
              className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            <span>Gửi đề xuất phê duyệt</span>
          </button>
        </form>

        {/* Right: Approval Queue */}
        <div className="xl:col-span-7 rounded-2xl border border-bdr bg-surf overflow-hidden">
          <div className="px-4 py-3 border-b border-bdr bg-side/40 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-tx">
              Hàng đợi Phê duyệt ({pendingCount} chờ duyệt)
            </h3>
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-page border border-bdr">
              <button
                type="button"
                onClick={() => setStatusFilter('pending')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  statusFilter === 'pending' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
                }`}
              >
                Chờ duyệt ({pendingCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  statusFilter === 'all' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
                }`}
              >
                Tất cả ({proposals.length})
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-mu">
              <Loader2 size={16} className="animate-spin" />
              <span>Đang tải hàng đợi đề xuất...</span>
            </div>
          ) : visibleProposals.length === 0 ? (
            <div className="py-12 text-center text-xs text-mu space-y-1">
              <CheckCircle2 size={24} className="mx-auto text-ok" />
              <p className="font-semibold text-tx">Không có đề xuất nào đang chờ xử lý</p>
              <p>Mọi yêu cầu chuyển liên dãy, mở khóa phòng hoặc thu hồi giường sẽ hiển thị tại đây.</p>
            </div>
          ) : (
            <div className="divide-y divide-bdr max-h-[600px] overflow-y-auto">
              {visibleProposals.map(p => {
                const meta = typeMeta(p.proposal_type);
                const Icon = meta.icon;
                const canApprove = p.status === 'pending' && canApproveProposal(p);

                return (
                  <div key={p.id} className="p-4 space-y-2.5 hover:bg-act/25 transition-colors">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 ${meta.cls}`}>
                          <Icon size={11} />
                          {meta.label}
                        </span>
                        {p.status === 'pending' ? (
                          <span className="px-2 py-0.5 rounded-md tint-wn text-wn text-[10px] font-bold inline-flex items-center gap-1">
                            <Clock size={10} /> Chờ duyệt
                          </span>
                        ) : p.status === 'approved' ? (
                          <span className="px-2 py-0.5 rounded-md bg-okbg/60 text-ok text-[10px] font-bold">
                            Đã duyệt &amp; Thực thi
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-act text-mu text-[10px] font-bold">
                            Đã từ chối
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-mu">{formatDt(p.requested_at)}</span>
                    </div>

                    <div className="text-xs text-tx space-y-0.5">
                      {p.worker_name && (
                        <div className="font-extrabold">
                          {p.worker_name} {p.worker_ma_nv ? <span className="font-mono font-normal text-mu">({p.worker_ma_nv})</span> : null}
                        </div>
                      )}
                      {p.proposal_type === 'cross_block_transfer' && (
                        <div className="text-mu">
                          Từ <strong className="text-tx">{p.source_day} · {formatRoomDisplay(p.source_room)}{p.source_bed ? ` (G${p.source_bed})` : ''}</strong>
                          {' → '}
                          <strong className="text-lnk">{p.target_day} · {formatRoomDisplay(p.target_room)}{p.target_bed ? ` (G${p.target_bed})` : ''}</strong>
                        </div>
                      )}
                      {p.proposal_type === 'room_unlock' && (
                        <div className="text-mu">
                          Phòng đề nghị mở khóa: <strong className="text-tx">{p.target_ktx} · {p.target_day} · {formatRoomDisplay(p.target_room)}</strong>
                        </div>
                      )}
                      {p.proposal_type === 'bed_reclaim' && (
                        <div className="text-mu">
                          Thu hồi giường tại: <strong className="text-tx">{p.source_day} · {formatRoomDisplay(p.source_room)} · G{p.source_bed || '—'}</strong>
                        </div>
                      )}
                      <p className="text-tx/85 pt-0.5">Lý do: {p.reason}</p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-mu">
                      <div>
                        Đề xuất: <strong className="text-tx">{p.requested_by_name}</strong>
                        {p.reviewed_by_name && (
                          <span> · Xử lý bởi: <strong className="text-tx">{p.reviewed_by_name}</strong> ({formatDt(p.reviewed_at)})</span>
                        )}
                      </div>

                      {canApprove && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleReject(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr2 bg-page hover:bg-act text-mu hover:text-dgr text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <XCircle size={12} />
                            <span>Từ chối</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleApprove(p)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-ok2 hover:opacity-95 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            {busyId === p.id ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                            <span>Duyệt &amp; Thực thi 1 chạm</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
