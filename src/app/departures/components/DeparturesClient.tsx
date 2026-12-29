'use client';
import { createClient } from '@/lib/supabase/client';
import { syncV3 } from '@/lib/departedWorkers';

import {entryIssue} from '@/lib/operationReview';
import { returnIssue,type ReturnMode } from '@/lib/returnPlan';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useWorkers } from '@/context/WorkerContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useOperations } from '@/context/OperationsContext';
import { removeAccents } from '@/data/workers';
import { exportToExcel } from '@/lib/lazyExcel';
import { getVNDateString } from '@/lib/vnDate';
import { fetchBlacklist, matchBlacklistInMemory, type BlacklistRecord } from '@/lib/disciplineService';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import {
  buildRestoredWorker,
  calcRemainingRetentionDays,
  DEPARTED_WORKERS_UPDATED_EVENT,
  DEPARTURE_REASON_META,
  DEPARTURE_RETENTION_DAYS,
  fetchAllDepartedWorkers,
  formatDateDDMMYYYY,
  markDepartedWorkersRestored,
  type DepartedWorkerRecord,
  type DepartureReason,
} from '@/lib/departedWorkers';

type ReasonFilter = 'all' | 'deleted' | 'review' | DepartureReason;
function category(r: DepartedWorkerRecord) {
  if (r.source === 'deletion_log') return 'deleted' as const;
  return r.source === 'stay_history' && !r.reviewed ? 'review' as const : r.reason;
}
function displayReason(r: DepartedWorkerRecord) {
  return r.source !== 'departed_store' && !r.reviewed
    ? { label: r.source === 'deletion_log' ? 'Cần đối chiếu · Đã xóa' : 'Cần đối chiếu · Lịch sử', tone: 'neutral' }
    : DEPARTURE_REASON_META[r.reason];
}

export default function DeparturesClient() {
  const { workers: activeWorkers, loading: workersLoading, addWorker, refreshWorkers } = useWorkers();
  const { currentUser, isAdmin } = useAuth();
  const { addLog } = useAudit();
  const { inDepartureScope, refreshDepartures } = useOperations();

  const [records, setRecords] = useState<DepartedWorkerRecord[]>([]);
  const [blacklist, setBlacklist] = useState<BlacklistRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [reasonFilter, setReasonFilter] = useState<ReasonFilter>('all');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('reason') === 'review') setReasonFilter('review');
  }, []);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [restoringIds, setRestoringIds] = useState<Set<string>>(new Set());
  const [bulkRestoring, setBulkRestoring] = useState(false);
  const [review,setReview]=useState<DepartedWorkerRecord[]>([]);
  const [returnMode,setReturnMode]=useState<ReturnMode>('new');
  const [entryDate,setEntryDate]=useState(getVNDateString());
  const startReview=(rows:DepartedWorkerRecord[])=>{setEntryDate(getVNDateString());setReturnMode('new');setReview(rows)};
  const issue=review.length?returnIssue(review,activeWorkers,returnMode,entryDate,getVNDateString()):'';
  const [blacklistConflict, setBlacklistConflict] = useState<{
    targets: DepartedWorkerRecord[];
    matches: Array<{ record: DepartedWorkerRecord; reason: string }>;
  } | null>(null);

  const requestId = useRef({ value: 0 });
  const [loadFailed, setLoadFailed] = useState(false);
  const loadData = useCallback(
    async (silent = false) => {
      const request = ++requestId.current.value;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [depList, blRes] = await Promise.all([
          fetchAllDepartedWorkers(activeWorkers, silent ? 'refresh' : 'full'),
          fetchBlacklist().catch(() => ({ data: [] as BlacklistRecord[] })),
        ]);
        if (request !== requestId.current.value) return;
        setLoadFailed(false);
        setRecords(depList);
        setBlacklist(blRes.data || []);
      } catch (err) {
        if (request !== requestId.current.value) return;
        setLoadFailed(true);
        toast.error(`Không thể tải danh sách chuyển ra: ${err instanceof Error ? err.message : 'Lỗi kết nối'}`);
      } finally {
        if (request === requestId.current.value) { setLoading(false); setRefreshing(false); }
      }
    },
    [activeWorkers]
  );

  useEffect(() => {
    const request = requestId.current;
    if (!workersLoading) void loadData(false);
    return () => { request.value++; };
  }, [loadData, workersLoading]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const onUpdated = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void loadData(true), 300);
    };
    window.addEventListener(DEPARTED_WORKERS_UPDATED_EVENT, onUpdated);
    return () => { clearTimeout(timer); window.removeEventListener(DEPARTED_WORKERS_UPDATED_EVENT, onUpdated); };
  }, [loadData]);

  const [reviewSaving,setReviewSaving] = useState(false);
  const reviewAction = (record: DepartedWorkerRecord) => {
    const stayId=record.stayHistoryIds?.[0];
    if (!syncV3 || !isAdmin || !stayId || category(record)!=='review') return null;
    return <select aria-label="Xác nhận lý do rời KTX" value="" disabled={reviewSaving}
      className="mt-1 block max-w-full bg-surf text-xs rounded border border-bdr p-1"
      onClick={e=>e.stopPropagation()} onChange={async e=>{
        const reason=e.target.value as DepartureReason;
        if (!reason || !window.confirm('Xác nhận '+DEPARTURE_REASON_META[reason].label+' cho '+record.hoVaTen+' ngày '+record.departedDate+'? Thao tác này ghi vào lịch sử.')) return;
        setReviewSaving(true);
        try {
          const {error}=await createClient().from('ktx_departure_review').insert({stay_id:stayId,reason});
          if(error)throw error;
          toast.success('Đã ghi nhận lý do.');
        } catch { toast.error('Không thể ghi nhận. Hãy kiểm tra quyền và tình trạng hồ sơ.'); }
        finally {setReviewSaving(false);void loadData(true);void refreshDepartures();}
      }}>
      <option value="">Xác nhận lý do…</option>
      {Object.entries(DEPARTURE_REASON_META).map(([key,m])=><option key={key} value={key}>{m.label}</option>)}
    </select>;
  };
  const scopedRecords = useMemo(() => records.filter(inDepartureScope), [records, inDepartureScope]);
  const stats = useMemo(() => {
    const counts = { total: 0, deleted: 0, dieu_chuyen: 0, nghi_viec: 0, ra_ngoai_o: 0, khac: 0, review: 0 };
    for (const r of scopedRecords) { counts[category(r)]++; if (category(r) !== 'deleted') counts.total++; }
    return counts;
  }, [scopedRecords]);

  const filteredRecords = useMemo(() => {
    const kw = removeAccents(deferredSearch.trim()).toLowerCase();
    return scopedRecords.filter(r => {
      if (reasonFilter === 'all' ? category(r) === 'deleted' : category(r) !== reasonFilter) return false;
      const d = (r.departedDate || '').slice(0, 10);
      if (dateFrom && d && d < dateFrom) return false;
      if (dateTo && d && d > dateTo) return false;
      if (kw) {
        const hay = removeAccents(
          `${r.hoVaTen} ${r.maNV} ${r.cccd} ${r.ktx} ${r.day} ${r.phongSo} ${r.donVi} ${r.note || ''}`
        ).toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [scopedRecords, reasonFilter, dateFrom, dateTo, deferredSearch]);

  const allVisibleSelected =
    filteredRecords.length > 0 && filteredRecords.every(r => selectedIds.has(r.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        filteredRecords.forEach(r => next.delete(r.id));
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev);
        filteredRecords.forEach(r => next.add(r.id));
        return next;
      });
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const executeRestore = useCallback(
    async (targets: DepartedWorkerRecord[]) => {
      if (targets.length === 0) return;
      if (returnMode === 'new') {
        const dateError = entryIssue(entryDate, getVNDateString());
        if (dateError) { toast.error(dateError); return; }
      }
      const warning=returnIssue(targets,activeWorkers,returnMode,entryDate,getVNDateString());
      if(warning){toast.error(warning);return;}
      const isBulk = targets.length > 1;
      if (isBulk) setBulkRestoring(true);
      setRestoringIds(prev => {
        const next = new Set(prev);
        targets.forEach(t => next.add(t.id));
        return next;
      });

      const actorName = currentUser?.name || currentUser?.email || 'Hệ thống';
      const restoredRecordIds: string[] = [];
      let failed = 0;

      try {
        for (const rec of targets) {
          try {
            const workerPayload = buildRestoredWorker(rec);
            workerPayload.ngayVaoKTX=returnMode==='new'?entryDate:rec.ngayVaoKTX;
            workerPayload.ghiChu=[rec.note,returnMode==='new'?'[Tiếp nhận lại '+entryDate+']':'[Sửa thao tác rời KTX '+getVNDateString()+']'].filter(Boolean).join(' ');
            await addWorker(workerPayload);
            restoredRecordIds.push(rec.id);
            const reasonLabel = displayReason(rec).label || 'Rời KTX';
            addLog(
              `${actorName} (${currentUser?.email || 'system'})`,
              'CREATE',
              `Khôi phục công nhân: ${rec.hoVaTen} (Mã NV: ${rec.maNV || rec.cccd || 'N/A'}) từ danh sách ${reasonLabel}`
            );
          } catch {
            failed++;
          }
        }

        if (restoredRecordIds.length > 0) {
          await markDepartedWorkersRestored(restoredRecordIds);
          setRecords(prev => prev.filter(r => !restoredRecordIds.includes(r.id)));
          setSelectedIds(prev => {
            const next = new Set(prev);
            restoredRecordIds.forEach(id => next.delete(id));
            return next;
          });
          await refreshWorkers();
          toast.success(
            restoredRecordIds.length === 1
              ? `Đã khôi phục hồ sơ "${targets[0].hoVaTen}" về danh sách chính (chờ xếp giường).`
              : `Đã khôi phục ${restoredRecordIds.length} công nhân về danh sách chính.`
          );
        }
        if (failed > 0) {
          toast.error(`Có ${failed} hồ sơ không thể khôi phục.`);
        }
      } finally {
        if (isBulk) setBulkRestoring(false);
        setRestoringIds(prev => {
          const next = new Set(prev);
          targets.forEach(t => next.delete(t.id));
          return next;
        });
      }
    },
    [addWorker, addLog, currentUser, refreshWorkers, activeWorkers,returnMode,entryDate]
  );

  const requestRestore = useCallback(
    (targets: DepartedWorkerRecord[]) => {
      if (targets.length === 0) return;
      const blMatches: Array<{ record: DepartedWorkerRecord; reason: string }> = [];
      for (const rec of targets) {
        const hit = matchBlacklistInMemory(blacklist, rec.cccd, rec.maNV);
        if (hit.isBanned) {
          blMatches.push({ record: rec, reason: hit.reason || 'Thuộc danh sách cấm vào KTX' });
        }
      }
      if (blMatches.length > 0) {
        setBlacklistConflict({ targets, matches: blMatches });
        return;
      }
      void executeRestore(targets);
    },
    [blacklist, executeRestore]
  );

  const handleExportExcel = async () => {
    if (filteredRecords.length === 0) {
      toast.warning('Không có dữ liệu để xuất Excel.');
      return;
    }
    const rows = filteredRecords.map((r, idx) => ({
      STT: idx + 1,
      'Họ và tên': r.hoVaTen,
      'Mã NV': r.maNV || '—',
      KTX: r.ktx || '—',
      Dãy: r.day || '—',
      Phòng: r.phongSo || '—',
      'Đơn vị': r.donVi || '—',
      CCCD: r.cccd || '—',
      'Số điện thoại': r.soDienThoai || '—',
      'Lý do': displayReason(r).label,
      'Ngày chuyển ra': formatDateDDMMYYYY(r.departedDate),
      'Còn lưu': `${calcRemainingRetentionDays(r.departedAt || r.departedDate)} ngày`,
      'Ghi chú': r.note || '',
    }));
    if (!(await exportToExcel(rows, `DieuChuyen_NghiViec_${getVNDateString()}`, 'Điều chuyển - Nghỉ việc'))) return;
    toast.success(`Đã xuất ${rows.length} dòng ra file Excel.`);
  };

  const clearFilters = () => {
    setSearch('');
    setReasonFilter('all');
    setDateFrom('');
    setDateTo('');
  };

  const hasActiveFilters = Boolean(search || reasonFilter !== 'all' || dateFrom || dateTo);

  const selectedTargets = useMemo(
    () => filteredRecords.filter(r => selectedIds.has(r.id)),
    [filteredRecords, selectedIds]
  );

  return (
    <div className="pvt-leavers px-4 sm:px-6 py-5 max-w-[1440px] mx-auto w-full space-y-5">
      {/* Page Header */}
      <div className="pvt-module flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <CraftIconBadge icon={ArrowRightLeft} tone="blue" size="md" interactive={false} />
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-tx tracking-tight">
              Điều chuyển · Nghỉ việc
            </h1>
            <p className="text-xs sm:text-sm text-mu mt-0.5">
              Lịch sử {DEPARTURE_RETENTION_DAYS} ngày · Tính theo lượt rời KTX, không tính nhật ký xóa.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => { void refreshWorkers(); void refreshDepartures(); void loadData(true); }}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw size={14} className={refreshing ? 'animate-spin text-pri2' : 'text-ic'} />
          <span>Làm mới</span>
        </button>
      </div>

      {loadFailed && <p role="alert" className="text-dgr">Chưa xác minh được dữ liệu. Bấm Làm mới để thử lại.</p>}
      <div className="pvt-departures grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {[
          { key: 'all' as ReasonFilter, label: 'Hồ sơ rời KTX', value: stats.total, accent: 'text-tx' },
          { key: 'dieu_chuyen' as ReasonFilter, label: 'Điều chuyển', value: stats.dieu_chuyen, accent: 'text-lnk' },
          { key: 'nghi_viec' as ReasonFilter, label: 'Nghỉ việc', value: stats.nghi_viec, accent: 'text-wn' },
          { key: 'ra_ngoai_o' as ReasonFilter, label: 'Chuyển ra ngoài ở', value: stats.ra_ngoai_o, accent: 'text-mu' },
          { key: 'review' as ReasonFilter, label: 'Cần đối chiếu', value: stats.review, accent: 'text-wn' },
          { key: 'deleted' as ReasonFilter, label: 'Chỉ có nhật ký xóa', value: stats.deleted, accent: 'text-mu' },
          ...(stats.khac ? [{ key: 'khac' as ReasonFilter, label: 'Khác', value: stats.khac, accent: 'text-mu' }] : []),
        ].map(card => {
          const active = reasonFilter === card.key;
          return (
            <button
              key={card.key}
              aria-pressed={active}
              type="button"
              onClick={() => setReasonFilter(card.key)}
              className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                active
                  ? 'bg-act border-pri/60'
                  : 'bg-surf border-bdr hover:border-bdr2'
              }`}
            >
              <p className="text-xs font-semibold text-mu">{card.label}</p>
              <p className={`text-2xl sm:text-3xl font-extrabold mt-1 font-mono font-tabular ${card.accent}`}>
                {loading || loadFailed ? "—" : card.value.toLocaleString("vi-VN")}
              </p>
            </button>
          );
        })}
      </div>

      {/* Main Table Panel */}
      <div className="rounded-2xl bg-surf border border-bdr overflow-hidden">
        {/* Filter & Action Toolbar */}
        <div className="p-4 border-b border-bdr space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ic pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Tìm tên, mã NV, CCCD, ghi chú..."
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-bg border border-bdr2 text-xs sm:text-sm text-tx placeholder:text-mu focus:outline-none focus:border-pri"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mu hover:text-tx cursor-pointer"
                  aria-label="Xóa từ khóa"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                title="Xóa toàn bộ bộ lọc"
                className="p-2 rounded-xl bg-bg hover:bg-act border border-bdr2 text-mu hover:text-tx transition-colors cursor-pointer shrink-0"
              >
                <X size={15} />
              </button>
            )}

            <select
              value={reasonFilter}
              onChange={e => setReasonFilter(e.target.value as ReasonFilter)}
              className="px-3 py-2 rounded-xl bg-bg border border-bdr2 text-xs sm:text-sm text-tx focus:outline-none focus:border-pri"
            >
              <option value="all">Tất cả lý do</option>
              <option value="deleted">Chỉ có nhật ký xóa</option>
              <option value="review">Cần đối chiếu</option>
              <option value="khac">Khác</option>
              <option value="nghi_viec">Nghỉ việc</option>
              <option value="dieu_chuyen">Điều chuyển</option>
              <option value="ra_ngoai_o">Chuyển ra ngoài ở</option>
            </select>

            <div className="flex items-center gap-1.5 text-xs text-mu">
              <span className="whitespace-nowrap">Từ</span>
              <input
                type="date"
                value={dateFrom}
                onChange={e => setDateFrom(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-bg border border-bdr2 text-xs text-tx font-tabular focus:outline-none focus:border-pri"
              />
              <span className="whitespace-nowrap">Đến</span>
              <input
                type="date"
                value={dateTo}
                onChange={e => setDateTo(e.target.value)}
                className="px-2.5 py-2 rounded-xl bg-bg border border-bdr2 text-xs text-tx font-tabular focus:outline-none focus:border-pri"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                style={{display: !selectedTargets.length && !bulkRestoring ? "none" : undefined}}
                disabled={loadFailed || loading || refreshing || selectedTargets.length === 0 || bulkRestoring}
                onClick={() => startReview(selectedTargets)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 disabled:pointer-events-none text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {bulkRestoring ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                <span>
                  Khôi phục đã chọn{selectedTargets.length > 0 ? ` (${selectedTargets.length})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={loadFailed || loading || filteredRecords.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-bg hover:bg-act border border-bdr2 disabled:opacity-45 text-xs font-semibold text-tx transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download size={14} className="text-ic" />
                <span>Xuất Excel</span>
              </button>
            </div>

            <div className="text-xs text-mu font-tabular">
              <span className="font-semibold text-tx">
                {filteredRecords.length.toLocaleString('vi-VN')}
              </span>
              {' / '}
              {(reasonFilter === 'deleted' ? stats.deleted : stats.total).toLocaleString('vi-VN')} hồ sơ
              <span className="mx-1.5" aria-hidden="true">·</span>
              đã chọn{' '}
              <span className="font-semibold text-tx">{selectedTargets.length}</span>
            </div>
          </div>
        </div>

        {/* Data Table */}
        {loadFailed ? null : loading ? (
          <div className="p-12 flex flex-col items-center justify-center gap-2.5 text-mu">
            <Loader2 size={24} className="animate-spin text-pri2" />
            <p className="text-xs font-medium">Đang tải danh sách chuyển ra...</p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <ArrowRightLeft size={28} className="mx-auto text-ic opacity-60" />
            <p className="text-sm font-bold text-tx">
              {hasActiveFilters ? 'Không tìm thấy hồ sơ khớp bộ lọc' : 'Chưa có công nhân nào trong danh sách chuyển ra'}
            </p>
            <p className="text-xs text-mu max-w-md mx-auto">
              {hasActiveFilters
                ? 'Thử xóa bớt bộ lọc ngày hoặc chuyển lý do về Tất cả.'
                : `Khi công nhân nghỉ việc, điều chuyển hoặc chuyển ra ngoài ở, hồ sơ sẽ tự động lưu tại đây trong ${DEPARTURE_RETENTION_DAYS} ngày để có thể khôi phục nhanh.`}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 px-3.5 py-1.5 rounded-xl bg-act hover:bg-bdr text-xs font-semibold text-tx transition-colors cursor-pointer"
              >
                Xóa bộ lọc
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Touch Card View (< md) */}
            <div className="md:hidden divide-y divide-bdr">
              {filteredRecords.map((rec, idx) => {
                const checked = selectedIds.has(rec.id);
                const isRestoring = restoringIds.has(rec.id);
                const remainDays = calcRemainingRetentionDays(rec.departedAt || rec.departedDate);
                const meta = displayReason(rec);
                const reasonColor =
                  meta.tone === 'info'
                    ? 'text-lnk'
                    : meta.tone === 'warning'
                    ? 'text-wn'
                    : 'text-mu';
                const locParts = [rec.ktx, rec.day, rec.phongSo ? `P.${rec.phongSo}` : null].filter(Boolean);

                return (
                  <div
                    key={rec.id}
                    className={`p-3.5 space-y-2.5 transition-colors ${checked ? 'bg-pri/5' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <label className="min-w-[32px] min-h-[36px] flex items-center justify-center -ml-1 pt-0.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectRow(rec.id)}
                            aria-label={`Chọn ${rec.hoVaTen}`}
                            className="w-4 h-4 rounded border-bdr2 text-pri focus:ring-pri cursor-pointer"
                          />
                        </label>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[11px] font-mono text-mu shrink-0">#{idx + 1}</span>
                            <p className="text-sm font-bold text-tx truncate">{rec.hoVaTen}</p>
                          </div>
                          <p className="text-xs text-mu mt-0.5 truncate font-tabular">
                            {[rec.maNV || null, rec.cccd || null].filter(Boolean).join(' · ') || 'Chưa có mã NV / CCCD'}
                          </p>
                        </div>
                      </div>
                      <span className={`text-xs font-bold shrink-0 ${reasonColor}`}>
                        {meta.label}{reviewAction(rec)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs bg-bg/50 border border-bdr rounded-xl px-3 py-2">
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-mu block">Phòng cũ</span>
                        <span className="font-semibold text-tx truncate block mt-0.5">
                          {locParts.length > 0 ? locParts.join(' · ') : '—'}
                        </span>
                      </div>
                      <div className="min-w-0 text-right">
                        <span className="text-[10px] uppercase font-bold text-mu block">Ngày rời · Còn lưu</span>
                        <span className="font-mono font-tabular font-semibold text-tx block mt-0.5">
                          {formatDateDDMMYYYY(rec.departedDate)} ·{' '}
                          <span className={remainDays <= 10 ? 'text-dgr' : 'text-ok'}>{remainDays}n</span>
                        </span>
                      </div>
                    </div>

                    {(rec.donVi || rec.note) && (
                      <p className="text-[11px] text-mu line-clamp-2">
                        {[rec.donVi, rec.note].filter(Boolean).join(' · ')}
                      </p>
                    )}

                    <div className="flex items-center justify-end pt-0.5">
                      <button
                        type="button"
                        disabled={isRestoring || bulkRestoring}
                        onClick={() => startReview([rec])}
                        className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-bg hover:bg-act border border-bdr2 text-xs font-bold text-tx transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isRestoring ? (
                          <Loader2 size={14} className="animate-spin text-pri2" />
                        ) : (
                          <RotateCcw size={14} className="text-pri2" />
                        )}
                        <span>Khôi phục hồ sơ</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View (md+) */}
            <div className="hidden md:block overflow-auto max-h-[65vh]">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-surf">
                  <tr className="border-b border-bdr bg-bg/60 text-[11px] font-bold text-mu">
                    <th className="py-2.5 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        aria-label="Chọn tất cả"
                        className="rounded border-bdr2 text-pri focus:ring-pri cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 px-2.5 w-12 text-center">STT</th>
                    <th className="py-2.5 px-3">Họ và tên</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Mã NV</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">KTX</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Dãy</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Phòng</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">CCCD</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Lý do</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Ngày</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Còn lưu</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr text-xs sm:text-[13px]">
                  {filteredRecords.map((rec, idx) => {
                    const checked = selectedIds.has(rec.id);
                    const isRestoring = restoringIds.has(rec.id);
                    const remainDays = calcRemainingRetentionDays(rec.departedAt || rec.departedDate);
                    const meta = displayReason(rec);
                    const reasonColor =
                      meta.tone === 'info'
                        ? 'text-lnk'
                        : meta.tone === 'warning'
                        ? 'text-wn'
                        : 'text-mu';

                    return (
                      <tr
                        key={rec.id}
                        className={`transition-colors ${
                          checked ? 'bg-pri/5' : 'hover:bg-act/45'
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectRow(rec.id)}
                            aria-label={`Chọn ${rec.hoVaTen}`}
                            className="rounded border-bdr2 text-pri focus:ring-pri cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-2.5 text-center text-mu font-mono font-tabular">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 min-w-[165px]">
                          <p className="font-semibold text-tx leading-snug">{rec.hoVaTen}</p>
                          {(rec.donVi || rec.note) && (
                            <p className="text-[11px] text-mu truncate max-w-[240px]">
                              {[rec.donVi, rec.note].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-tabular text-tx whitespace-nowrap">
                          {rec.maNV || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-tx whitespace-nowrap">
                          {rec.ktx || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-tx whitespace-nowrap">
                          {rec.day || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-tabular text-tx whitespace-nowrap">
                          {rec.phongSo || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-tabular text-mu whitespace-nowrap">
                          {rec.cccd || '—'}
                        </td>
                        <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${reasonColor}`}>
                          {meta.label}{reviewAction(rec)}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-tabular text-tx whitespace-nowrap">
                          {formatDateDDMMYYYY(rec.departedDate)}
                        </td>
                        <td
                          className={`py-2.5 px-3 font-mono font-tabular font-semibold whitespace-nowrap ${
                            remainDays <= 10 ? 'text-dgr' : 'text-ok'
                          }`}
                        >
                          {remainDays} ngày
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isRestoring || bulkRestoring}
                            onClick={() => startReview([rec])}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-bg hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            {isRestoring ? (
                              <Loader2 size={12} className="animate-spin text-pri2" />
                            ) : (
                              <RotateCcw size={12} className="text-pri2" />
                            )}
                            <span>Khôi phục</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {review.length>0&&<div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
 <section role="dialog" aria-modal="true" aria-label="Xem trước tiếp nhận" className="bg-surf rounded-2xl p-5 w-full max-w-xl text-tx space-y-4 max-h-[90vh] overflow-auto">
 <h2 className="text-lg font-bold">Xem trước · {review.length} hồ sơ</h2>
 <div className="flex flex-wrap gap-2">{(['new','correction'] as const).map(m=><button key={m} type="button" aria-pressed={returnMode===m} className={'rounded-lg px-3 py-2 '+(returnMode===m?'bg-pri text-white':'border border-bdr')} onClick={()=>setReturnMode(m)}>{m==='new'?'Tiếp nhận lại':'Sửa thao tác nhầm'}</button>)}</div>
 {returnMode==='new'?<label>Ngày vào đợt mới <input className="bg-act rounded p-2" type="date" max={getVNDateString()} value={entryDate} onChange={e=>setEntryDate(e.target.value)}/></label>:<p>Giữ ngày vào cũ. Hệ thống tạo lại hồ sơ với mã mới và giữ lịch sử đã lưu.</p>}
 <p className="text-sm">Giữ vị trí phòng cũ để kiểm tra. Chưa xếp giường, cần kiểm tra lại tạm trú.</p>
 <ul className="max-h-48 overflow-auto divide-y divide-bdr">{review.map(r=><li key={r.id} className="py-2">{r.hoVaTen} · {r.ktx} / {r.day} / {r.phongSo}<p className="text-sm">Vào {r.ngayVaoKTX||'—'} · Ra {r.departedDate||'—'} · Ngày vào dự kiến {returnMode==='new'?entryDate:r.ngayVaoKTX}</p></li>)}</ul>
 {issue&&<p role="alert" className="text-dgr">{issue}</p>}
 <div className="flex justify-between"><button type="button" autoFocus onClick={()=>setReview([])}>Hủy</button><button type="button" disabled={!!issue||bulkRestoring} className="bg-pri text-white rounded-lg px-3 py-2 disabled:opacity-40" onClick={()=>{setReview([]);requestRestore(review)}}>Xác nhận ghi {review.length} hồ sơ</button></div>
 </section></div>}
 {/* Blacklist Conflict Confirmation Modal */}
      {blacklistConflict && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-scrim fade-in"
          onClick={() => setBlacklistConflict(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="surface-elevated rounded-2xl shadow-2xl w-full max-w-md border border-dgr/40 p-5 space-y-4 modal-enter"
          >
            <div className="flex items-start gap-3">
              <CraftIconBadge icon={ShieldAlert} tone="rose" size="md" interactive={false} />
              <div>
                <h3 className="text-base font-extrabold text-tx">Cảnh báo Danh sách đen (Blacklist)</h3>
                <p className="text-xs text-mu mt-1 leading-relaxed">
                  Phát hiện {blacklistConflict.matches.length} công nhân thuộc danh sách hạn chế lưu trú:
                </p>
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto divide-y divide-bdr rounded-xl border border-bdr bg-bg/50">
              {blacklistConflict.matches.map(m => (
                <div key={m.record.id} className="p-2.5 text-xs">
                  <p className="font-bold text-tx">
                    {m.record.hoVaTen} {m.record.cccd ? `· ${m.record.cccd}` : ''}
                  </p>
                  <p className="text-dgr mt-0.5">{m.reason}</p>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-bdr">
              <button
                type="button"
                onClick={() => setBlacklistConflict(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                Hủy bỏ
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    const targets = blacklistConflict.targets;
                    setBlacklistConflict(null);
                    void executeRestore(targets);
                  }}
                  className="btn-danger text-xs cursor-pointer"
                >
                  Admin vẫn khôi phục
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
