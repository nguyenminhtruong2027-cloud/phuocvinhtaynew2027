'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Clock,
  UserCheck,
  LogOut,
  Search,
  AlertTriangle,
  Plus,
  Trash2,
  ShieldAlert,
  Users,
  RefreshCw,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import type { Worker } from '@/data/workers';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { getVNDateString } from '@/lib/vnDate';
import {
  checkoutVisitorGateLog,
  countMonthlyCurfewViolations,
  createGateLog,
  deleteGateLog,
  fetchGateLogs,
  summarizeTodayGateActivity,
  type GateLogRecord,
} from '@/lib/gateLogService';

function formatTimeShort(iso?: string | null): string {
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

export default function GateControlTab() {
  const { currentUser, isAdmin, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { workers } = useWorkers();
  const { policy, selectedKtxScope } = useOperations();

  const [logs, setLogs] = useState<GateLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'curfew' | 'visitor'>('curfew');
  const [filterType, setFilterType] = useState<'all' | 'curfew_late' | 'visitor_active' | 'visitor_all'>('all');

  // Curfew form state
  const [workerSearch, setWorkerSearch] = useState('');
  const [selectedWorker, setSelectedWorker] = useState<Worker | null>(null);
  const [curfewNote, setCurfewNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Visitor form state
  const [visitorName, setVisitorName] = useState('');
  const [visitorIdNumber, setVisitorIdNumber] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [visitorKtx, setVisitorKtx] = useState('');
  const [visitorDay, setVisitorDay] = useState('');
  const [visitorRoom, setVisitorRoom] = useState('');
  const [visitorHost, setVisitorHost] = useState('');
  const [visitorPurpose, setVisitorPurpose] = useState('Liên hệ công việc / Giao hàng');

  const actorLabel = currentUser?.name || currentUser?.email || 'Bảo vệ / Quản lý';

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchGateLogs(31);
      setLogs(data);
    } catch {
      toast.error('Không thể tải dữ liệu Sổ cổng.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const activeWorkers = useMemo(() => {
    return workers.filter(w => {
      if ((w.ngayRaKTX || '').trim()) return false;
      if (selectedKtxScope !== 'all' && (w.ktx || '').trim() !== selectedKtxScope) return false;
      if (!isAdmin && w.day && !canWriteBlock(w.day, w.ktx)) return false;
      return true;
    });
  }, [workers, selectedKtxScope, isAdmin, canWriteBlock]);

  const ktxOptions = useMemo(() => {
    const s = new Set<string>();
    workers.forEach(w => {
      if (w.ktx?.trim()) s.add(w.ktx.trim());
    });
    return Array.from(s);
  }, [workers]);

  useEffect(() => {
    if (!visitorKtx && ktxOptions.length > 0) {
      setVisitorKtx(selectedKtxScope !== 'all' ? selectedKtxScope : ktxOptions[0]);
    }
  }, [visitorKtx, ktxOptions, selectedKtxScope]);

  const matchedWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    return activeWorkers
      .filter(
        w =>
          w.hoVaTen.toLowerCase().includes(q) ||
          (w.maNV || '').toLowerCase().includes(q) ||
          (w.cccd || '').toLowerCase().includes(q) ||
          (w.phongSo || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [workerSearch, activeWorkers]);

  const scopedLogs = useMemo(() => {
    return logs.filter(l => {
      if (selectedKtxScope !== 'all' && l.ktx && l.ktx !== selectedKtxScope) return false;
      if (!isAdmin && l.day && !canWriteBlock(l.day, l.ktx)) return false;
      return true;
    });
  }, [logs, selectedKtxScope, isAdmin, canWriteBlock]);

  const stats = useMemo(() => summarizeTodayGateActivity(scopedLogs), [scopedLogs]);

  const repeatCurfewWorkersCount = useMemo(() => {
    const seen = new Map<string, number>();
    for (const l of scopedLogs) {
      if (l.log_type !== 'curfew_late') continue;
      const key = l.worker_id || l.cccd || l.ma_nv || l.worker_name || '';
      if (!key) continue;
      seen.set(key, (seen.get(key) || 0) + 1);
    }
    let count = 0;
    seen.forEach(v => {
      if (v >= 3) count++;
    });
    return count;
  }, [scopedLogs]);

  const selectedWorkerPriorLateCount = useMemo(() => {
    if (!selectedWorker) return 0;
    return countMonthlyCurfewViolations(logs, {
      workerId: selectedWorker.id,
      cccd: selectedWorker.cccd,
      maNv: selectedWorker.maNV,
    });
  }, [selectedWorker, logs]);

  const visibleLogs = useMemo(() => {
    return scopedLogs.filter(l => {
      if (filterType === 'curfew_late') return l.log_type === 'curfew_late';
      if (filterType === 'visitor_active') return l.log_type === 'visitor' && !l.check_out_at;
      if (filterType === 'visitor_all') return l.log_type === 'visitor';
      return true;
    });
  }, [scopedLogs, filterType]);

  const handleSubmitCurfew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWorker) {
      toast.warning('Vui lòng chọn công nhân về muộn từ danh sách tìm kiếm.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await createGateLog({
        log_type: 'curfew_late',
        log_date: getVNDateString(),
        ktx: selectedWorker.ktx || '',
        day: selectedWorker.day || '',
        phong_so: selectedWorker.phongSo || '',
        worker_id: selectedWorker.id,
        worker_name: selectedWorker.hoVaTen,
        ma_nv: selectedWorker.maNV || '',
        cccd: selectedWorker.cccd || '',
        don_vi: selectedWorker.donVi || '',
        curfew_hour_applied: policy.curfewHour,
        check_in_at: new Date().toISOString(),
        note: curfewNote.trim() || `Về muộn sau ${policy.curfewHour}:00`,
        recorded_by: actorLabel,
      });
      setLogs(prev => [created, ...prev]);
      addLog(
        actorLabel,
        'GATE_LOG_CREATE',
        `Ghi nhận về muộn sau ${policy.curfewHour}h: ${selectedWorker.hoVaTen} (${selectedWorker.day} · ${formatRoomDisplay(selectedWorker.phongSo)})`
      );
      const totalAfter = selectedWorkerPriorLateCount + 1;
      if (totalAfter >= 3) {
        toast.warning(
          `Đã ghi nhận! Cảnh báo: ${selectedWorker.hoVaTen} đã về muộn ${totalAfter} lần/30 ngày — đề xuất lập biên bản kỷ luật.`
        );
      } else {
        toast.success(`Đã ghi nhận về muộn cho ${selectedWorker.hoVaTen}`);
      }
      setSelectedWorker(null);
      setWorkerSearch('');
      setCurfewNote('');
    } catch (err: any) {
      toast.error(err?.message || 'Không thể lưu ghi nhận về muộn.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitVisitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!visitorName.trim()) {
      toast.warning('Vui lòng nhập họ tên khách / nhà thầu.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await createGateLog({
        log_type: 'visitor',
        log_date: getVNDateString(),
        ktx: visitorKtx.trim(),
        day: visitorDay.trim(),
        phong_so: visitorRoom.trim(),
        visitor_name: visitorName.trim(),
        visitor_id_number: visitorIdNumber.trim(),
        visitor_phone: visitorPhone.trim(),
        host_name: visitorHost.trim(),
        purpose: visitorPurpose.trim(),
        check_in_at: new Date().toISOString(),
        check_out_at: null,
        note: '',
        recorded_by: actorLabel,
      });
      setLogs(prev => [created, ...prev]);
      addLog(
        actorLabel,
        'GATE_LOG_CREATE',
        `Khách vào cổng: ${visitorName.trim()} (${visitorPurpose.trim()}) → ${visitorDay || visitorKtx || 'KTX'}`
      );
      toast.success(`Đã ghi nhận khách ${visitorName.trim()} vào cổng.`);
      setVisitorName('');
      setVisitorIdNumber('');
      setVisitorPhone('');
      setVisitorDay('');
      setVisitorRoom('');
      setVisitorHost('');
    } catch (err: any) {
      toast.error(err?.message || 'Không thể ghi nhận khách vào cổng.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckoutVisitor = async (log: GateLogRecord) => {
    const updated = await checkoutVisitorGateLog(log.id);
    if (updated) {
      setLogs(prev => prev.map(r => (r.id === log.id ? updated : r)));
      toast.success(`Đã xác nhận khách ${log.visitor_name} rời cổng.`);
    }
  };

  const handleDelete = async (log: GateLogRecord) => {
    const ok = await deleteGateLog(log.id);
    if (ok) {
      setLogs(prev => prev.filter(r => r.id !== log.id));
      toast.success('Đã xóa bản ghi Sổ cổng.');
    }
  };

  return (
    <div className="max-w-screen-2xl mx-auto p-3 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-tx">
            Sổ Cổng &amp; Kiểm Soát Giờ Giới Nghiêm ({policy.curfewHour}:00)
          </h1>
          <p className="text-xs text-mu mt-0.5">
            Ghi nhận nhanh công nhân về sau {policy.curfewHour}h đêm, khách / nhà thầu ra vào KTX và cảnh báo tái phạm ≥3 lần/tháng.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLogs()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer self-start sm:self-center"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span>Làm mới</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-wn">Về muộn hôm nay</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-wn mt-1">
            {stats.todayCurfewCount}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Mốc giới nghiêm: {policy.curfewHour}:00</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-lnk">Khách đang trong KTX</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-lnk mt-1">
            {stats.activeVisitorsCount}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Chưa xác nhận ra cổng</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-mu">Lượt khách hôm nay</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-tx mt-1">
            {stats.todayVisitorsTotal}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Tổng lượt đã ghi sổ ngày</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-dgr">Tái phạm ≥3 lần/30n</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-dgr mt-1">
            {repeatCurfewWorkersCount}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Cần nhắc nhở / lập biên bản</p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Quick Entry Form */}
        <div className="xl:col-span-5 rounded-2xl border border-bdr bg-surf overflow-hidden h-fit">
          <div className="p-3 border-b border-bdr bg-side/50 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode('curfew')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                mode === 'curfew' ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act'
              }`}
            >
              <Clock size={14} />
              <span>Về muộn sau {policy.curfewHour}h</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('visitor')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                mode === 'visitor' ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act'
              }`}
            >
              <Users size={14} />
              <span>Khách / Nhà thầu</span>
            </button>
          </div>

          {mode === 'curfew' ? (
            <form onSubmit={handleSubmitCurfew} className="p-4 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-tx mb-1.5">
                  Tìm công nhân (Họ tên, Mã NV, CCCD hoặc số phòng)
                </label>
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu" />
                  <input
                    value={workerSearch}
                    onChange={e => {
                      setWorkerSearch(e.target.value);
                      if (selectedWorker) setSelectedWorker(null);
                    }}
                    placeholder="Nhập tối thiểu 2 ký tự để tra nhanh..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                  />
                </div>
                {matchedWorkers.length > 0 && !selectedWorker && (
                  <div className="mt-1.5 rounded-xl border border-bdr2 bg-page divide-y divide-bdr max-h-56 overflow-y-auto">
                    {matchedWorkers.map(w => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => {
                          setSelectedWorker(w);
                          setWorkerSearch(w.hoVaTen);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-act/60 transition-colors cursor-pointer"
                      >
                        <div className="text-xs font-bold text-tx">
                          {w.hoVaTen} {w.maNV ? <span className="font-mono text-mu">({w.maNV})</span> : null}
                        </div>
                        <div className="text-[11px] text-mu">
                          {w.day} · {formatRoomDisplay(w.phongSo)} {w.giuong ? `· G${w.giuong}` : ''} · {w.donVi || '—'}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {selectedWorker && (
                <div className="rounded-xl border border-bdr2 bg-page/70 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-tx">{selectedWorker.hoVaTen}</span>
                    <span className="text-[11px] font-mono text-mu">
                      {selectedWorker.day} · {formatRoomDisplay(selectedWorker.phongSo)}
                    </span>
                  </div>
                  <div className="text-[11px] text-mu">
                    Đơn vị: <strong className="text-tx">{selectedWorker.donVi || '—'}</strong> · CCCD: {selectedWorker.cccd || '—'}
                  </div>
                  {selectedWorkerPriorLateCount >= 2 && (
                    <div className="mt-1.5 rounded-lg bg-dgrbg border border-dgr/35 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-dgr font-bold">
                      <span className="flex items-center gap-1">
                        <AlertTriangle size={12} />
                        Đã về muộn {selectedWorkerPriorLateCount} lần/30 ngày!
                      </span>
                      <Link href="/shift-handover?tab=security" className="underline whitespace-nowrap">
                        Lập biên bản →
                      </Link>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-tx mb-1.5">
                  Lý do / Ghi chú bảo vệ trực cổng
                </label>
                <input
                  value={curfewNote}
                  onChange={e => setCurfewNote(e.target.value)}
                  placeholder={`VD: Tăng ca công trường về lúc ${policy.curfewHour}:45, có xác nhận tổ trưởng`}
                  className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !selectedWorker}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                <span>Ghi nhận về muộn giờ giới nghiêm</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmitVisitor} className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-tx mb-1">Họ tên khách / Nhà thầu *</label>
                  <input
                    required
                    value={visitorName}
                    onChange={e => setVisitorName(e.target.value)}
                    placeholder="Nguyễn Văn A"
                    className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-tx mb-1">CCCD / Biển số xe</label>
                  <input
                    value={visitorIdNumber}
                    onChange={e => setVisitorIdNumber(e.target.value)}
                    placeholder="079... hoặc 51A-12345"
                    className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-tx mb-1">Số điện thoại</label>
                  <input
                    value={visitorPhone}
                    onChange={e => setVisitorPhone(e.target.value)}
                    placeholder="09xx..."
                    className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-tx mb-1">Người tiếp / Phòng đến</label>
                  <input
                    value={visitorHost}
                    onChange={e => setVisitorHost(e.target.value)}
                    placeholder="VD: Anh Minh — Dãy 2 P.5"
                    className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-mu mb-1">Khu KTX</label>
                  <select
                    value={visitorKtx}
                    onChange={e => setVisitorKtx(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
                  >
                    {ktxOptions.map(k => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-mu mb-1">Dãy</label>
                  <input
                    value={visitorDay}
                    onChange={e => setVisitorDay(e.target.value)}
                    placeholder="Dãy 1"
                    className="w-full px-2.5 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-mu mb-1">Phòng</label>
                  <input
                    value={visitorRoom}
                    onChange={e => setVisitorRoom(e.target.value)}
                    placeholder="Phòng 3"
                    className="w-full px-2.5 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-tx mb-1">Mục đích vào KTX</label>
                <input
                  value={visitorPurpose}
                  onChange={e => setVisitorPurpose(e.target.value)}
                  placeholder="Giao vật tư, sửa chữa, gặp tổ trưởng..."
                  className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !visitorName.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-ok2 hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {submitting ? <Loader2 size={14} className="animate-spin" /> : <UserCheck size={14} />}
                <span>Ghi sổ Khách vào cổng</span>
              </button>
            </form>
          )}
        </div>

        {/* Right: Activity Log */}
        <div className="xl:col-span-7 rounded-2xl border border-bdr bg-surf overflow-hidden">
          <div className="px-4 py-3 border-b border-bdr flex flex-wrap items-center justify-between gap-2 bg-side/40">
            <h3 className="text-sm font-extrabold text-tx">Nhật ký Cổng 30 ngày gần nhất</h3>
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-page border border-bdr">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'curfew_late', label: 'Về muộn' },
                  { id: 'visitor_active', label: `Đang trong KTX (${stats.activeVisitorsCount})` },
                  { id: 'visitor_all', label: 'Khách' },
                ] as const
              ).map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterType(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    filterType === f.id ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-mu">
              <Loader2 size={16} className="animate-spin" />
              <span>Đang tải sổ cổng...</span>
            </div>
          ) : visibleLogs.length === 0 ? (
            <div className="py-12 text-center text-xs text-mu space-y-1">
              <CheckCircle2 size={24} className="mx-auto text-ok" />
              <p className="font-semibold text-tx">Chưa có ghi nhận nào khớp bộ lọc</p>
              <p>Sử dụng biểu mẫu bên trái để ghi nhận công nhân về muộn hoặc khách ra vào.</p>
            </div>
          ) : (
            <div className="divide-y divide-bdr max-h-[580px] overflow-y-auto">
              {visibleLogs.map(log => {
                const isCurfew = log.log_type === 'curfew_late';
                const repeatCount = isCurfew
                  ? countMonthlyCurfewViolations(logs, {
                      workerId: log.worker_id,
                      cccd: log.cccd,
                      maNv: log.ma_nv,
                    })
                  : 0;

                return (
                  <div
                    key={log.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-act/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isCurfew ? (
                          <span className="px-2 py-0.5 rounded-md tint-wn border border-wn/35 text-wn text-[10px] font-bold">
                            Về muộn (&gt;{log.curfew_hour_applied || policy.curfewHour}h)
                          </span>
                        ) : log.check_out_at ? (
                          <span className="px-2 py-0.5 rounded-md bg-act border border-bdr2 text-mu text-[10px] font-bold">
                            Khách đã ra
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-bdg border border-bdr2 text-lnk text-[10px] font-bold">
                            Khách đang trong KTX
                          </span>
                        )}
                        <span className="text-xs font-extrabold text-tx">
                          {isCurfew ? log.worker_name : log.visitor_name}
                        </span>
                        {isCurfew && repeatCount >= 3 && (
                          <span className="px-1.5 py-0.5 rounded bg-dgrbg text-dgr text-[10px] font-bold inline-flex items-center gap-0.5">
                            <ShieldAlert size={10} /> {repeatCount} lần/tháng
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-mu flex flex-wrap gap-x-2">
                        <span>Vào: <strong className="text-tx font-mono">{formatTimeShort(log.check_in_at)}</strong></span>
                        {!isCurfew && log.check_out_at && (
                          <span>· Ra: <strong className="text-ok font-mono">{formatTimeShort(log.check_out_at)}</strong></span>
                        )}
                        {isCurfew ? (
                          <>
                            <span>· {log.day} · {formatRoomDisplay(log.phong_so)}</span>
                            {log.don_vi && <span>· {log.don_vi}</span>}
                          </>
                        ) : (
                          <>
                            {log.visitor_id_number && <span>· CCCD/BSX: {log.visitor_id_number}</span>}
                            {log.host_name && <span>· Gặp: {log.host_name}</span>}
                            {log.purpose && <span>· {log.purpose}</span>}
                          </>
                        )}
                      </div>

                      {log.note && <p className="text-[11px] text-tx/85 italic">{log.note}</p>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isCurfew && !log.check_out_at && (
                        <button
                          type="button"
                          onClick={() => void handleCheckoutVisitor(log)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-ok2 hover:opacity-95 text-white text-[11px] font-bold cursor-pointer"
                        >
                          <LogOut size={12} />
                          <span>Đã ra cổng</span>
                        </button>
                      )}
                      {isCurfew && repeatCount >= 3 && (
                        <Link
                          href="/shift-handover?tab=security"
                          className="px-2.5 py-1.5 rounded-lg bg-dgrbg border border-dgr/35 text-dgr text-[11px] font-bold hover:opacity-90"
                        >
                          Kỷ luật
                        </Link>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(log)}
                          title="Xóa bản ghi"
                          className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-dgrbg/50 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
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
