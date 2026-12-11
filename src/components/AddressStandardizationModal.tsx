'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Worker } from '@/data/workers';
import {
  ADDRESS_2025_MIGRATION_SQL,
  analyzeVietnameseAddress,
  type AddressAnalysisResult,
  type AddressStandardizationStatus,
} from '@/lib/vnAddress2025';
import type { ResolvedAddressItem } from '@/app/api/address/resolve/route';

export interface AddressBatchSaveItem {
  id: string;
  hoKhauMoi: string;
  diaChiStatus?: AddressStandardizationStatus;
}

interface AddressStandardizationModalProps {
  open: boolean;
  onClose: () => void;
  workers: Worker[];
  ktxScope?: string;
  canWriteBlock?: (day: string, ktx?: string) => boolean;
  isAdmin?: boolean;
  onSaveBatch: (updates: AddressBatchSaveItem[]) => Promise<void>;
}

type FilterTab = 'needs_review' | 'province_merged' | 'missing_new' | 'standardized' | 'all';

interface DraftEntry {
  hoKhauMoi: string;
  diaChiStatus: AddressStandardizationStatus;
  confidence?: 'high' | 'medium' | 'low';
  note?: string;
  source: 'rule' | 'ai' | 'manual';
}

interface AnalyzedWorkerRow {
  worker: Worker;
  analysis: AddressAnalysisResult;
  hasSavedNew: boolean;
  editable: boolean;
}

const PAGE_SIZE = 40;
const AI_CHUNK_SIZE = 12;

function normAddressKey(addr: string): string {
  return (addr || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export default function AddressStandardizationModal({
  open,
  onClose,
  workers,
  ktxScope = 'all',
  canWriteBlock,
  isAdmin = true,
  onSaveBatch,
}: AddressStandardizationModalProps) {
  const [filterTab, setFilterTab] = useState<FilterTab>('needs_review');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [draftMap, setDraftMap] = useState<Record<string, DraftEntry>>({});
  const [saving, setSaving] = useState(false);

  // Batch AI lookup state
  const [aiRunning, setAiRunning] = useState(false);
  const [aiProgress, setAiProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [aiErrorBanner, setAiErrorBanner] = useState('');
  const [singleAiLoadingId, setSingleAiLoadingId] = useState<string | null>(null);
  const cancelAiRef = useRef(false);

  // Optional SQL helper drawer
  const [showSqlHelp, setShowSqlHelp] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  // Active workers in current KTX scope with a non-empty CCCD address
  const analyzedRows = useMemo<AnalyzedWorkerRow[]>(() => {
    const scopeLower = (ktxScope || 'all').trim().toLowerCase();
    return workers
      .filter(w => {
        if ((w.ngayRaKTX || '').trim()) return false;
        if (scopeLower !== 'all' && scopeLower !== '' && (w.ktx || '').trim().toLowerCase() !== scopeLower) {
          return false;
        }
        return Boolean((w.hoKhauTinh || '').trim());
      })
      .map(worker => {
        const analysis = analyzeVietnameseAddress(worker.hoKhauTinh);
        const hasSavedNew = Boolean((worker.hoKhauMoi || '').trim());
        const editable = isAdmin || !canWriteBlock || canWriteBlock(worker.day, worker.ktx);
        return { worker, analysis, hasSavedNew, editable };
      });
  }, [workers, ktxScope, isAdmin, canWriteBlock]);

  const stats = useMemo(() => {
    let provinceMerged = 0;
    let needsReview = 0;
    let missingNew = 0;
    let standardized = 0;

    for (const row of analyzedRows) {
      const effectiveSaved = Boolean((draftMap[row.worker.id]?.hoKhauMoi ?? row.worker.hoKhauMoi ?? '').trim());
      if (row.analysis.provinceNameChanged) provinceMerged++;
      if (!effectiveSaved && row.analysis.needsReview) needsReview++;
      if (!effectiveSaved) missingNew++;
      if (effectiveSaved) standardized++;
    }

    return {
      total: analyzedRows.length,
      provinceMerged,
      needsReview,
      missingNew,
      standardized,
    };
  }, [analyzedRows, draftMap]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return analyzedRows.filter(row => {
      const hasDraftOrSaved = Boolean((draftMap[row.worker.id]?.hoKhauMoi ?? row.worker.hoKhauMoi ?? '').trim());
      if (filterTab === 'needs_review') {
        if (!row.analysis.needsReview) return false;
        if (row.hasSavedNew && !draftMap[row.worker.id]) return false;
      } else if (filterTab === 'province_merged') {
        if (!row.analysis.provinceNameChanged) return false;
      } else if (filterTab === 'missing_new') {
        if (hasDraftOrSaved && !draftMap[row.worker.id]) return false;
      } else if (filterTab === 'standardized') {
        if (!hasDraftOrSaved) return false;
      }

      if (!q) return true;
      const haystack = [
        row.worker.hoVaTen,
        row.worker.maNV,
        row.worker.cccd,
        row.worker.hoKhauTinh,
        row.worker.hoKhauMoi,
        draftMap[row.worker.id]?.hoKhauMoi,
        row.analysis.oldProvince,
        row.analysis.newProvince,
        row.worker.phongSo ? `p.${row.worker.phongSo}` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [analyzedRows, filterTab, search, draftMap]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visibleRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage]
  );

  const editableFilteredIds = useMemo(
    () => filteredRows.filter(r => r.editable).map(r => r.worker.id),
    [filteredRows]
  );

  const allFilteredSelected =
    editableFilteredIds.length > 0 && editableFilteredIds.every(id => selectedIds.has(id));

  const pendingSaveItems = useMemo<AddressBatchSaveItem[]>(() => {
    const out: AddressBatchSaveItem[] = [];
    const byId = new Map(analyzedRows.map(r => [r.worker.id, r]));
    for (const [id, draft] of Object.entries(draftMap)) {
      const row = byId.get(id);
      if (!row || !row.editable) continue;
      const nextVal = draft.hoKhauMoi.trim();
      const prevVal = (row.worker.hoKhauMoi || '').trim();
      if (nextVal !== prevVal) {
        out.push({
          id,
          hoKhauMoi: nextVal,
          diaChiStatus: draft.diaChiStatus,
        });
      }
    }
    return out;
  }, [draftMap, analyzedRows]);

  if (!open) return null;

  const toggleSelectAllFiltered = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        editableFilteredIds.forEach(id => next.delete(id));
      } else {
        editableFilteredIds.forEach(id => next.add(id));
      }
      return next;
    });
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const getTargetRows = (): AnalyzedWorkerRow[] => {
    const selected = analyzedRows.filter(r => r.editable && selectedIds.has(r.worker.id));
    if (selected.length > 0) return selected;
    return filteredRows.filter(r => r.editable);
  };

  // Action 1: Instant 0ms 63->34 province conversion
  const handleQuickRuleConvert = () => {
    const targets = getTargetRows();
    if (targets.length === 0) {
      toast.info('Không có hồ sơ nào trong bộ lọc hiện tại để quy đổi.');
      return;
    }

    let applied = 0;
    setDraftMap(prev => {
      const next = { ...prev };
      for (const row of targets) {
        if (!row.analysis.deterministicNewAddress) continue;
        // Skip unchanged provinces if already filled, unless user explicitly selected them
        if (!row.analysis.provinceNameChanged && !selectedIds.has(row.worker.id) && row.hasSavedNew) {
          continue;
        }
        next[row.worker.id] = {
          hoKhauMoi: row.analysis.deterministicNewAddress,
          diaChiStatus: row.analysis.provinceNameChanged ? 'da_chuan_hoa_tinh' : 'khong_thay_doi',
          note: row.analysis.summary,
          source: 'rule',
        };
        applied++;
      }
      return next;
    });

    if (applied > 0) {
      toast.success(
        `Đã quy đổi nhanh 63→34 tỉnh cho ${applied} hồ sơ (giữ nguyên địa chỉ CCCD gốc). Hãy rà soát và bấm Lưu áp dụng.`
      );
    } else {
      toast.info('Các hồ sơ được chọn không có tỉnh cần đổi hoặc đã có địa chỉ mới.');
    }
  };

  // Action 2: Deduplicated Batch AI Commune/Ward Lookup
  const handleBatchAiLookup = async () => {
    const targets = getTargetRows();
    if (targets.length === 0) {
      toast.info('Vui lòng chọn ít nhất 1 công nhân hoặc lọc danh sách cần tra cứu.');
      return;
    }

    // Deduplicate identical CCCD addresses to save time & API calls
    const uniqueGroups = new Map<string, { rawAddress: string; workerIds: string[] }>();
    for (const row of targets) {
      const raw = (row.worker.hoKhauTinh || '').trim();
      if (raw.length < 3) continue;
      const key = normAddressKey(raw);
      const existing = uniqueGroups.get(key);
      if (existing) {
        existing.workerIds.push(row.worker.id);
      } else {
        uniqueGroups.set(key, { rawAddress: raw, workerIds: [row.worker.id] });
      }
    }

    const uniqueList = Array.from(uniqueGroups.entries()).map(([key, val], idx) => ({
      id: String(idx),
      key,
      address: val.rawAddress,
      workerIds: val.workerIds,
    }));

    if (uniqueList.length === 0) {
      toast.info('Không có địa chỉ hợp lệ để tra cứu AI.');
      return;
    }

    setAiErrorBanner('');
    setAiRunning(true);
    cancelAiRef.current = false;
    setAiProgress({ done: 0, total: uniqueList.length });

    let successWorkers = 0;
    let failedChunks = 0;

    try {
      for (let start = 0; start < uniqueList.length; start += AI_CHUNK_SIZE) {
        if (cancelAiRef.current) break;
        const chunk = uniqueList.slice(start, start + AI_CHUNK_SIZE);

        const res = await fetch('/api/address/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: chunk.map(c => ({ id: c.id, address: c.address })),
          }),
        });
        const payload = (await res.json().catch(() => null)) as {
          ok?: boolean;
          results?: ResolvedAddressItem[];
          error?: string;
        } | null;

        if (!res.ok || !payload?.ok || !Array.isArray(payload.results)) {
          failedChunks++;
          const msg = payload?.error || 'Không thể kết nối máy chủ tra cứu địa chỉ AI.';
          setAiErrorBanner(msg);
          if (res.status === 503) {
            toast.error(msg);
            break;
          }
          continue;
        }

        const resultById = new Map(payload.results.map(item => [String(item.id), item]));

        setDraftMap(prev => {
          const next = { ...prev };
          for (const item of chunk) {
            const resolved = resultById.get(item.id);
            if (!resolved?.newAddress?.trim()) continue;
            const status: AddressStandardizationStatus =
              resolved.confidence === 'low' ? 'da_chuan_hoa_tinh' : 'da_chuan_hoa_day_du';
            for (const wid of item.workerIds) {
              next[wid] = {
                hoKhauMoi: resolved.newAddress.trim(),
                diaChiStatus: status,
                confidence: resolved.confidence,
                note: resolved.note,
                source: 'ai',
              };
              successWorkers++;
            }
          }
          return next;
        });

        setAiProgress({
          done: Math.min(uniqueList.length, start + chunk.length),
          total: uniqueList.length,
        });
      }

      if (cancelAiRef.current) {
        toast.info(`Đã dừng tra cứu AI. Hiện có ${successWorkers} hồ sơ đã cập nhật bản xem trước.`);
      } else if (successWorkers > 0) {
        toast.success(
          `AI đã tra cứu xong ${uniqueList.length} địa chỉ duy nhất → áp dụng cho ${successWorkers} công nhân.${
            failedChunks > 0 ? ` (${failedChunks} nhóm lỗi, vui lòng kiểm tra lại)` : ''
          }`
        );
      } else if (failedChunks > 0) {
        toast.error('Tra cứu AI chưa thành công. Bạn vẫn có thể dùng nút Quy đổi nhanh 63→34 tỉnh.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi mạng khi gọi AI tra cứu địa chỉ.';
      setAiErrorBanner(msg);
      toast.error(msg);
    } finally {
      setAiRunning(false);
    }
  };

  // Single-row high-precision grounded AI lookup
  const handleSingleAiLookup = async (row: AnalyzedWorkerRow) => {
    const addr = (row.worker.hoKhauTinh || '').trim();
    if (!addr || singleAiLoadingId) return;
    setSingleAiLoadingId(row.worker.id);
    try {
      const res = await fetch('/api/address/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: addr, useSearch: true }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        result?: ResolvedAddressItem;
        error?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.result?.newAddress) {
        toast.error(payload?.error || 'Không thể tra cứu AI cho địa chỉ này.');
        return;
      }
      const r = payload.result;
      setDraftMap(prev => ({
        ...prev,
        [row.worker.id]: {
          hoKhauMoi: r.newAddress.trim(),
          diaChiStatus: r.confidence === 'low' ? 'da_chuan_hoa_tinh' : 'da_chuan_hoa_day_du',
          confidence: r.confidence,
          note: r.note,
          source: 'ai',
        },
      }));
      toast.success(`Đã tra cứu xã/phường mới cho ${row.worker.hoVaTen}`);
    } catch {
      toast.error('Lỗi kết nối khi tra cứu AI.');
    } finally {
      setSingleAiLoadingId(null);
    }
  };

  const handleManualDraftChange = (workerId: string, value: string) => {
    setDraftMap(prev => ({
      ...prev,
      [workerId]: {
        hoKhauMoi: value,
        diaChiStatus: value.trim() ? 'da_chuan_hoa_day_du' : 'chua_ra_soat',
        source: 'manual',
      },
    }));
  };

  const handleRevertDraft = (workerId: string) => {
    setDraftMap(prev => {
      const next = { ...prev };
      delete next[workerId];
      return next;
    });
  };

  const handleSaveAll = async () => {
    if (pendingSaveItems.length === 0 || saving) return;
    setSaving(true);
    try {
      await onSaveBatch(pendingSaveItems);
      toast.success(`Đã lưu địa chỉ sau sáp nhập (2025) cho ${pendingSaveItems.length} công nhân!`);
      setDraftMap({});
      setSelectedIds(new Set());
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi khi lưu danh sách địa chỉ.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(ADDRESS_2025_MIGRATION_SQL);
      setCopiedSql(true);
      toast.success('Đã sao chép câu lệnh SQL bổ sung cột địa chỉ 2025.');
      setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      toast.error('Không thể sao chép tự động.');
    }
  };

  const selectedEditableCount = analyzedRows.filter(r => r.editable && selectedIds.has(r.worker.id)).length;
  const targetCount = selectedEditableCount > 0 ? selectedEditableCount : editableFilteredIds.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 modal-backdrop-scrim fade-in"
      onClick={() => {
        if (!saving && !aiRunning) onClose();
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Rà soát & Chuẩn hóa địa chỉ sau sáp nhập 2025"
        className="sheet-enter-bottom w-full max-w-6xl max-h-[94dvh] sm:max-h-[92vh] bg-surf border-t sm:border border-bdr2 rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 bg-surf shrink-0">
          <span className="w-10 h-1 rounded-full bg-bdr3" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-bdr bg-surf flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <MapPin size={18} className="text-lnk shrink-0" />
              <h2 className="text-sm sm:text-base font-extrabold text-tx leading-tight">
                Rà soát &amp; Chuẩn hóa Địa chỉ sau sáp nhập 2025 (63 → 34 tỉnh)
              </h2>
            </div>
            <p className="text-xs text-mu mt-1">
              Lưu song song <strong>Địa chỉ gốc trên CCCD</strong> (không ghi đè) và <strong>Địa chỉ sau sáp nhập 2 cấp (NQ 202/2025/QH15)</strong> để khai báo tạm trú &amp; xuất Excel 2 cột.
            </p>
          </div>
          <button
            type="button"
            disabled={saving || aiRunning}
            onClick={onClose}
            aria-label="Đóng"
            className="w-10 h-10 sm:w-auto sm:h-auto sm:p-2 inline-flex items-center justify-center rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer disabled:opacity-40 shrink-0"
          >
            <X size={17} />
          </button>
        </div>

        {/* KPI Summary Strip */}
        <div className="px-4 sm:px-6 py-3 border-b border-bdr bg-bg/40 shrink-0 space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => { setFilterTab('all'); setPage(1); }}
              className={`text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                filterTab === 'all' ? 'bg-act border-pri2' : 'bg-surf border-bdr hover:border-bdr2'
              }`}
            >
              <p className="text-[11px] font-semibold text-mu">Tổng hồ sơ có hộ khẩu</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-tx mt-0.5">
                {stats.total.toLocaleString('vi-VN')}
              </p>
            </button>
            <button
              type="button"
              onClick={() => { setFilterTab('province_merged'); setPage(1); }}
              className={`text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                filterTab === 'province_merged' ? 'tint-wn border-wn' : 'bg-surf border-bdr hover:border-bdr2'
              }`}
            >
              <p className="text-[11px] font-semibold text-mu">Tỉnh đổi tên / sáp nhập</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-wn mt-0.5">
                {stats.provinceMerged.toLocaleString('vi-VN')}
              </p>
            </button>
            <button
              type="button"
              onClick={() => { setFilterTab('needs_review'); setPage(1); }}
              className={`text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                filterTab === 'needs_review' ? 'bg-act border-pri2' : 'bg-surf border-bdr hover:border-bdr2'
              }`}
            >
              <p className="text-[11px] font-semibold text-mu">Cần rà soát 2 cấp</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-lnk mt-0.5">
                {stats.needsReview.toLocaleString('vi-VN')}
              </p>
            </button>
            <button
              type="button"
              onClick={() => { setFilterTab('standardized'); setPage(1); }}
              className={`text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer ${
                filterTab === 'standardized' ? 'bg-okbg/50 border-ok2' : 'bg-surf border-bdr hover:border-bdr2'
              }`}
            >
              <p className="text-[11px] font-semibold text-mu">Đã có địa chỉ 2025</p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-ok mt-0.5">
                {stats.standardized.toLocaleString('vi-VN')}
              </p>
            </button>
          </div>

          {/* Filter Tabs + Search + Batch Action Buttons */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="inline-flex items-center rounded-xl border border-bdr bg-surf p-0.5 overflow-x-auto max-w-full">
                {(
                  [
                    { id: 'needs_review', label: 'Cần rà soát' },
                    { id: 'province_merged', label: 'Tỉnh sáp nhập' },
                    { id: 'missing_new', label: 'Chưa có địa chỉ mới' },
                    { id: 'standardized', label: 'Đã chuẩn hóa' },
                    { id: 'all', label: 'Tất cả' },
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => { setFilterTab(tab.id); setPage(1); }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      filterTab === tab.id ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 sm:flex-initial sm:w-56">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={e => { setSearch(e.target.value); setPage(1); }}
                  placeholder="Tìm tên, CCCD, tỉnh..."
                  className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl border border-bdr2 bg-surf text-xs text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={aiRunning || saving || targetCount === 0}
                onClick={handleQuickRuleConvert}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx transition-colors cursor-pointer disabled:opacity-45"
                title="Quy đổi tức thì 63 tỉnh cũ → 34 tỉnh mới theo Nghị quyết 202/2025/QH15 (không tốn thời gian chờ AI)"
              >
                <Wand2 size={14} className="text-wn shrink-0" />
                <span>
                  Đổi nhanh 63→34 tỉnh ({targetCount})
                </span>
              </button>

              {aiRunning ? (
                <button
                  type="button"
                  onClick={() => { cancelAiRef.current = true; }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-dgr text-white text-xs font-bold hover:opacity-95 cursor-pointer"
                >
                  <Loader2 size={14} className="animate-spin" />
                  <span>
                    Dừng AI ({aiProgress.done}/{aiProgress.total})
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving || targetCount === 0}
                  onClick={() => void handleBatchAiLookup()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity cursor-pointer disabled:opacity-45"
                  title="Tự gộp các địa chỉ giống nhau rồi dùng Gemini AI tra cứu xã/phường 2 cấp mới sau sáp nhập"
                >
                  <Sparkles size={14} className="shrink-0" />
                  <span>
                    Tra cứu AI xã/phường mới ({targetCount})
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Live AI Progress Bar */}
          {aiRunning && aiProgress.total > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-lnk font-tabular">
                <span>Đang tra cứu AI địa chỉ 2 cấp (đã tự gộp địa chỉ trùng lặp để tăng tốc)...</span>
                <span>
                  {aiProgress.done}/{aiProgress.total} địa chỉ duy nhất
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-bdr2 overflow-hidden">
                <div
                  className="h-full bg-pri transition-all duration-300"
                  style={{ width: `${Math.round((aiProgress.done / aiProgress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {aiErrorBanner && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-xl tint-wn border border-wn/40 text-xs text-wn">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span className="flex-1">{aiErrorBanner}</span>
              <button type="button" onClick={() => setAiErrorBanner('')} className="p-0.5 hover:opacity-75 cursor-pointer">
                <X size={13} />
              </button>
            </div>
          )}
        </div>

        {/* Main Scrollable Table / Mobile Cards */}
        <div className="flex-1 overflow-y-auto bg-bg/20">
          {visibleRows.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 size={28} className="mx-auto text-ok" />
              <p className="text-sm font-bold text-tx">Không có hồ sơ nào cần xử lý trong bộ lọc này</p>
              <p className="text-xs text-mu">
                Thử chuyển sang tab &ldquo;Tất cả&rdquo; hoặc thay đổi từ khóa tìm kiếm.
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-act border-b border-bdr text-[11px] font-bold uppercase tracking-wider text-mu">
                    <tr>
                      <th className="pl-4 pr-2 py-2.5 w-10">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          aria-label="Chọn tất cả trong bộ lọc"
                          className="w-4 h-4 rounded border-bdr2 accent-blue-600 cursor-pointer"
                        />
                      </th>
                      <th className="px-3 py-2.5 w-[210px]">Công nhân</th>
                      <th className="px-3 py-2.5 w-[29%]">Địa chỉ gốc trên CCCD (giữ nguyên)</th>
                      <th className="px-3 py-2.5">Địa chỉ sau sáp nhập 2025 (2 cấp — có thể sửa trực tiếp)</th>
                      <th className="px-3 py-2.5 w-[108px] text-right pr-4">Tra cứu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bdr bg-surf">
                    {visibleRows.map(row => {
                      const { worker, analysis, editable } = row;
                      const draft = draftMap[worker.id];
                      const currentNewVal = draft ? draft.hoKhauMoi : (worker.hoKhauMoi || '');
                      const isDirty = Boolean(draft && draft.hoKhauMoi.trim() !== (worker.hoKhauMoi || '').trim());
                      const isSelected = selectedIds.has(worker.id);

                      return (
                        <tr
                          key={worker.id}
                          className={`transition-colors ${
                            isDirty ? 'bg-bdg/35' : isSelected ? 'bg-act/50' : 'hover:bg-act/30'
                          }`}
                        >
                          <td className="pl-4 pr-2 py-2.5 align-top pt-3">
                            <input
                              type="checkbox"
                              disabled={!editable}
                              checked={isSelected}
                              onChange={() => toggleSelectOne(worker.id)}
                              aria-label={`Chọn ${worker.hoVaTen}`}
                              className="w-4 h-4 rounded border-bdr2 accent-blue-600 cursor-pointer disabled:opacity-40"
                            />
                          </td>

                          <td className="px-3 py-2.5 align-top">
                            <p className="text-xs font-bold text-tx leading-snug">{worker.hoVaTen}</p>
                            <p className="text-[11px] text-mu font-mono tabular-nums mt-0.5">
                              {[worker.maNV || 'Chờ mã', worker.phongSo ? `P.${worker.phongSo}` : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                            {analysis.provinceNameChanged ? (
                              <p className="text-[10.5px] font-bold text-wn mt-1 inline-flex items-center gap-1">
                                <span>{analysis.oldProvince}</span>
                                <ArrowRight size={10} />
                                <span>{analysis.newProvince}</span>
                              </p>
                            ) : analysis.hasDistrictLevel ? (
                              <p className="text-[10.5px] font-semibold text-lnk mt-1">
                                Còn cấp quận/huyện cũ
                              </p>
                            ) : (
                              <p className="text-[10.5px] text-mu mt-1">{analysis.newProvince || '—'}</p>
                            )}
                          </td>

                          <td className="px-3 py-2.5 align-top">
                            <p className="text-xs text-tx break-words leading-relaxed">
                              {worker.hoKhauTinh}
                            </p>
                          </td>

                          <td className="px-3 py-2.5 align-top space-y-1">
                            <input
                              type="text"
                              disabled={!editable}
                              value={currentNewVal}
                              onChange={e => handleManualDraftChange(worker.id, e.target.value)}
                              placeholder={
                                analysis.deterministicNewAddress
                                  ? `Gợi ý 63→34: ${analysis.deterministicNewAddress}`
                                  : 'Nhập hoặc bấm Tra cứu AI...'
                              }
                              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs text-tx placeholder:text-mu/70 focus:outline-none focus:border-pri2 ${
                                isDirty
                                  ? 'border-pri2 bg-surf font-semibold'
                                  : currentNewVal
                                    ? 'border-ok2/45 bg-okbg/20'
                                    : 'border-bdr2 bg-bg/50'
                              }`}
                            />
                            <div className="flex items-center justify-between gap-2 text-[10.5px]">
                              <span className="text-mu truncate">
                                {draft?.note
                                  ? draft.note
                                  : currentNewVal
                                    ? 'Đã có địa chỉ sau sáp nhập (lưu song song)'
                                    : analysis.summary}
                              </span>
                              {draft?.confidence && (
                                <span
                                  className={`font-bold shrink-0 ${
                                    draft.confidence === 'high'
                                      ? 'text-ok'
                                      : draft.confidence === 'medium'
                                        ? 'text-wn'
                                        : 'text-dgr'
                                  }`}
                                >
                                  {draft.confidence === 'high'
                                    ? 'AI Tin cậy cao'
                                    : draft.confidence === 'medium'
                                      ? 'AI Cần kiểm'
                                      : 'AI Tự kiểm tra'}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 pr-4 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {editable && (
                                <button
                                  type="button"
                                  disabled={singleAiLoadingId !== null || aiRunning}
                                  onClick={() => void handleSingleAiLookup(row)}
                                  title="Tra cứu AI chuyên sâu (kèm tìm kiếm Google) cho riêng công nhân này"
                                  className="p-1.5 rounded-lg border border-bdr2 bg-bg hover:bg-act text-lnk hover:text-pri2 transition-colors cursor-pointer disabled:opacity-40"
                                >
                                  {singleAiLoadingId === worker.id ? (
                                    <Loader2 size={13} className="animate-spin" />
                                  ) : (
                                    <Sparkles size={13} />
                                  )}
                                </button>
                              )}
                              {isDirty && (
                                <button
                                  type="button"
                                  onClick={() => handleRevertDraft(worker.id)}
                                  title="Hoàn tác dòng này"
                                  className="p-1.5 rounded-lg border border-bdr bg-bg hover:bg-act text-mu hover:text-tx transition-colors cursor-pointer"
                                >
                                  <RotateCcw size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="md:hidden p-3 space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-tx cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      className="w-4 h-4 rounded border-bdr2 accent-blue-600"
                    />
                    <span>Chọn tất cả trong bộ lọc ({editableFilteredIds.length})</span>
                  </label>
                </div>

                {visibleRows.map(row => {
                  const { worker, analysis, editable } = row;
                  const draft = draftMap[worker.id];
                  const currentNewVal = draft ? draft.hoKhauMoi : (worker.hoKhauMoi || '');
                  const isDirty = Boolean(draft && draft.hoKhauMoi.trim() !== (worker.hoKhauMoi || '').trim());
                  const isSelected = selectedIds.has(worker.id);

                  return (
                    <div
                      key={worker.id}
                      className={`rounded-xl border p-3 space-y-2 bg-surf ${
                        isDirty ? 'border-pri2' : isSelected ? 'border-bdr3' : 'border-bdr'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!editable}
                            checked={isSelected}
                            onChange={() => toggleSelectOne(worker.id)}
                            className="w-4 h-4 mt-0.5 rounded border-bdr2 accent-blue-600 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-tx truncate">{worker.hoVaTen}</p>
                            <p className="text-[11px] text-mu font-mono tabular-nums">
                              {[worker.maNV || 'Chờ mã', worker.phongSo ? `P.${worker.phongSo}` : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </label>
                        {analysis.provinceNameChanged && (
                          <span className="text-[10.5px] font-bold text-wn shrink-0">
                            {analysis.oldProvince} → {analysis.newProvince}
                          </span>
                        )}
                      </div>

                      <div className="text-xs bg-bg/70 border border-bdr rounded-lg px-2.5 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-mu">
                          Địa chỉ gốc trên CCCD
                        </p>
                        <p className="text-tx mt-0.5 break-words">{worker.hoKhauTinh}</p>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[10.5px] font-bold uppercase tracking-wider text-lnk">
                            Địa chỉ sau sáp nhập (2025)
                          </label>
                          {editable && (
                            <button
                              type="button"
                              disabled={singleAiLoadingId !== null || aiRunning}
                              onClick={() => void handleSingleAiLookup(row)}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-lnk hover:underline cursor-pointer disabled:opacity-40"
                            >
                              {singleAiLoadingId === worker.id ? (
                                <Loader2 size={11} className="animate-spin" />
                              ) : (
                                <Sparkles size={11} />
                              )}
                              <span>Tra cứu AI</span>
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          disabled={!editable}
                          value={currentNewVal}
                          onChange={e => handleManualDraftChange(worker.id, e.target.value)}
                          placeholder={analysis.deterministicNewAddress || 'Nhập địa chỉ 2 cấp mới...'}
                          className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-bdr2 bg-surf text-xs text-tx focus:outline-none focus:border-pri2"
                        />
                        {draft?.note && (
                          <p className="text-[10.5px] text-mu">{draft.note}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Optional SQL Migration Collapsible Strip */}
        <div className="px-4 sm:px-6 py-2 border-t border-bdr bg-bg/50 shrink-0">
          <button
            type="button"
            onClick={() => setShowSqlHelp(v => !v)}
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-mu hover:text-tx cursor-pointer"
          >
            <Database size={12} />
            <span>Tùy chọn Quản trị viên: Mở rộng cột CSDL Supabase (ho_khau_moi)</span>
            {showSqlHelp ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
          {showSqlHelp && (
            <div className="mt-2 p-2.5 rounded-xl bg-surf border border-bdr space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-mu">
                  Hệ thống tự động lưu an toàn ngay cả khi chưa chạy SQL. Nếu muốn tối ưu tìm kiếm theo cột riêng trên Supabase, chạy đoạn SQL sau trong SQL Editor:
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-act hover:bg-bdg border border-bdr2 text-[11px] font-bold text-tx shrink-0 cursor-pointer"
                >
                  {copiedSql ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                  <span>{copiedSql ? 'Đã chép' : 'Chép SQL'}</span>
                </button>
              </div>
              <pre className="text-[10.5px] font-mono bg-bg/80 border border-bdr rounded-lg p-2 overflow-x-auto text-tx/90">
                {ADDRESS_2025_MIGRATION_SQL}
              </pre>
            </div>
          )}
        </div>

        {/* Sticky Footer: Pagination + Save Button */}
        <div className="px-4 sm:px-6 py-3 border-t border-bdr bg-surf flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-mu font-tabular">
            <span>
              Hiển thị <strong className="text-tx">{visibleRows.length}</strong> / {filteredRows.length} hồ sơ
            </span>
            {totalPages > 1 && (
              <div className="inline-flex items-center gap-1 ml-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-2 py-1 rounded-lg border border-bdr bg-bg hover:bg-act text-xs font-semibold text-tx disabled:opacity-40 cursor-pointer"
                >
                  Trước
                </button>
                <span className="px-1.5 font-mono text-[11px]">
                  {safePage}/{totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  className="px-2 py-1 rounded-lg border border-bdr bg-bg hover:bg-act text-xs font-semibold text-tx disabled:opacity-40 cursor-pointer"
                >
                  Sau
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {pendingSaveItems.length > 0 && (
              <button
                type="button"
                disabled={saving || aiRunning}
                onClick={() => setDraftMap({})}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-bdr bg-bg hover:bg-act text-xs font-semibold text-mu hover:text-tx cursor-pointer disabled:opacity-40"
              >
                Hủy nháp
              </button>
            )}
            <button
              type="button"
              disabled={saving || aiRunning || pendingSaveItems.length === 0}
              onClick={() => void handleSaveAll()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity cursor-pointer disabled:opacity-45"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>
                {saving
                  ? 'Đang lưu dữ liệu...'
                  : `Lưu áp dụng (${pendingSaveItems.length} hồ sơ)`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
