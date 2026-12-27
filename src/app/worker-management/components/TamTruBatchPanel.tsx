'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCheck,
  History,
  Loader2,
  MapPin,
  Send,
} from 'lucide-react';
import { toast } from 'sonner';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import type { Worker } from '@/data/workers';
import {
  bulkUpdateTamTruAtomic,
  fetchTamTruBatches,
  type TamTruBatchRow,
} from '@/lib/databaseUpgrade';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { exportFormattedSheetToExcel } from '@/lib/lazyExcel';
import { buildFullTamTruExportRows, buildTamTruExcelDocOptions } from '@/lib/tamTruExport';
import { getVNDateString } from '@/lib/vnDate';

const FALLBACK_BATCHES_KEY = 'tam_tru_batches_fallback_v1';

export type TamTruCardFilterType = 'all' | 'overdue3' | 'unregistered' | 'registered' | 'expiring' | 'expired';

interface TamTruBatchPanelProps {
  activeResidents: Worker[];
  selectedIds: Set<string>;
  counts: {
    overdue3: number;
    unregistered: number;
    registered: number;
    expiring: number;
    expired: number;
  };
  activeFilter: TamTruCardFilterType;
  onSelectCardFilter: (id: TamTruCardFilterType) => void;
  onOpenBatchUpdate: () => void;
  onOpenTamTruExport: () => void;
  onOpenAddressStandardize?: () => void;
  addressNeedsReviewCount?: number;
  onBulkUpdateFallback: (
    ids: string[],
    patch: {
      tamTruStatus: 'registered';
      tamTruLoai: 'tam_tru';
      tamTruNgayDK: string;
      tamTruMaHoSo: string;
    }
  ) => Promise<void>;
  onRefreshWorkers: () => Promise<void>;
  actorName: string;
  onAuditLog: (detail: string) => void;
}

export default function TamTruBatchPanel({
  activeResidents,
  selectedIds,
  counts,
  activeFilter,
  onSelectCardFilter,
  onOpenBatchUpdate,
  onOpenTamTruExport,
  onOpenAddressStandardize,
  addressNeedsReviewCount = 0,
  onBulkUpdateFallback,
  onRefreshWorkers,
  actorName,
  onAuditLog,
}: TamTruBatchPanelProps) {
  const [batches, setBatches] = useState<TamTruBatchRow[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [submittingBatch, setSubmittingBatch] = useState(false);

  const loadBatches = useCallback(async () => {
    setLoadingBatches(true);
    try {
      const res = await fetchTamTruBatches(30);
      if (!res.tableMissing && res.data.length > 0) {
        setBatches(res.data);
      } else {
        const fb = await fetchSystemSetting<TamTruBatchRow[]>(FALLBACK_BATCHES_KEY);
        if (fb.found && Array.isArray(fb.value)) {
          setBatches(fb.value);
        } else {
          setBatches(res.data);
        }
      }
    } catch {
      // non-blocking
    } finally {
      setLoadingBatches(false);
    }
  }, []);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  const handleCreateAndSubmitBatch = async () => {
    const unregisteredActive = activeResidents.filter(w => (w.tamTruStatus || 'unregistered') !== 'registered');
    const selectedUnregistered = unregisteredActive.filter(w => selectedIds.has(w.id));
    const targets = selectedIds.size > 0 ? selectedUnregistered : unregisteredActive;
    if(selectedIds.size && targets.length===0){
      toast.warning('Không có hồ sơ chưa đăng ký trong nhóm đã chọn. Không thay đổi hồ sơ khác.');
      return;
    }

    if (targets.length === 0) {
      toast.info('Tất cả công nhân đang ở đã hoàn tất khai báo tạm trú!');
      return;
    }

    if(!(await confirmDialog({title:'Xác nhận hoàn tất tạm trú',message:'Bạn đã nhận kết quả xác nhận hoàn tất tạm trú cho '+targets.length+' người '+(selectedIds.size?'đã chọn':'trong toàn bộ danh sách chưa đăng ký')+'? Thao tác này cập nhật trạng thái thật. Nếu chỉ cần lập hồ sơ hãy bấm Hủy và chọn Xuất mẫu.',confirmLabel:'Xác nhận cập nhật',tone:'warning'})))return;
    setSubmittingBatch(true);
    try {
      const today = getVNDateString();
      const batchIndex = batches.filter(b => b.ngay_dk === today).length + 1;
      const batchCode = `TT-${today.replace(/-/g, '')}-${String(batchIndex).padStart(2, '0')}`;

      // 1. Export full formatted CT01/ASM Excel file with all CCCD & residence columns ready for Công an xã
      const exportRows = buildFullTamTruExportRows(targets);
      const docOptions = buildTamTruExcelDocOptions(targets, { includeFormalHeader: true });
      const exported=await exportFormattedSheetToExcel(exportRows, `Dot_Tam_Tru_${batchCode}.xlsx`, 'KhaiBaoTamTru_CT01', docOptions);

      if(!exported) throw new Error('Không xuất được tệp, chưa đổi trạng thái tạm trú.');
      // 2. Mark all workers in batch as registered with batchCode & today's date
      const targetIds = targets.map(w => w.id);
      const atomicRes = await bulkUpdateTamTruAtomic({
        workerIds: targetIds,
        status: 'registered',
        loai: 'tam_tru',
        ngayDK: today,
        maHoSo: batchCode,
        sourceLabel: `Đợt nộp ${batchCode}`,
        notes: `Xuất & chốt nộp Công an xã ngày ${today}`,
      });

      if (atomicRes.rpcMissing) {
        await onBulkUpdateFallback(targetIds, {
          tamTruStatus: 'registered',
          tamTruLoai: 'tam_tru',
          tamTruNgayDK: today,
          tamTruMaHoSo: batchCode,
        });
        const newBatch: TamTruBatchRow = {
          id: `local-${Date.now()}`,
          batch_code: batchCode,
          tam_tru_status: 'registered',
          tam_tru_loai: 'tam_tru',
          ngay_dk: today,
          het_han: '',
          worker_count: targets.length,
          ktx_scope: Array.from(new Set(targets.map(w => w.ktx).filter(Boolean))).join(', ') || 'Tất cả KTX',
          source_label: `Đợt nộp ${batchCode}`,
          notes: `Xuất & chốt nộp Công an xã (${targets.length} người)`,
          submitted_by: actorName,
          created_at: new Date().toISOString(),
        };
        const updatedFallback = [newBatch, ...batches].slice(0, 50);
        setBatches(updatedFallback);
        await saveSystemSetting(FALLBACK_BATCHES_KEY, updatedFallback);
      } else if (!atomicRes.ok) {
        throw new Error(atomicRes.error || 'Không thể chốt đợt khai báo tạm trú.');
      } else {
        await onRefreshWorkers();
        await loadBatches();
      }

      onAuditLog(`Chốt đợt khai báo tạm trú ${batchCode}: ${targets.length} công nhân`);
      toast.success(`Đã xuất file & chốt đợt ${batchCode} cho ${targets.length} công nhân!`);
      setShowHistory(true);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể tạo đợt nộp tạm trú.');
    } finally {
      setSubmittingBatch(false);
    }
  };

  const selectedUnregCount = activeResidents.filter(
    w => selectedIds.has(w.id) && (w.tamTruStatus || 'unregistered') !== 'registered'
  ).length;

  return (
    <div className="rounded-2xl bg-surf border border-bdr p-4 space-y-3.5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div>
          <h2 className="text-sm font-extrabold text-tx">
            Quản lý khai báo Tạm trú theo Đợt nộp Công an xã
          </h2>
          <p className="text-xs text-mu mt-0.5">
            Tự động lọc hồ sơ quá hạn &gt;3 ngày chưa khai báo, chốt theo từng đợt nộp và lưu lịch sử tránh nộp trùng/sót.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenBatchUpdate}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-bg hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors whitespace-nowrap cursor-pointer"
          >
            <CheckCircle2 size={14} className="text-ok" />
            <span>Cập nhật hàng loạt</span>
          </button>
          {onOpenAddressStandardize && (
            <button
              type="button"
              onClick={onOpenAddressStandardize}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-bg hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors whitespace-nowrap cursor-pointer"
              title="Rà soát địa chỉ CCCD cũ & chuẩn hóa sang địa chỉ sau sáp nhập 2025 (63→34 tỉnh + AI xã/phường)"
            >
              <MapPin size={14} className="text-wn" />
              <span>Chuẩn hóa địa chỉ 2025</span>
              {addressNeedsReviewCount > 0 && (
                <span className="text-[11px] font-mono tabular-nums font-bold text-wn">
                  ({addressNeedsReviewCount})
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenTamTruExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-bg hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileCheck size={14} className="text-lnk" />
            <span>Xuất mẫu · Không đổi trạng thái</span>
          </button>
          <button
            type="button"
            disabled={submittingBatch || counts.unregistered === 0 || (selectedIds.size>0 && !selectedUnregCount)}
            onClick={() => void handleCreateAndSubmitBatch()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {submittingBatch ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            <span>
              {submittingBatch
                ? 'Đang chốt đợt...'
                : selectedIds.size > 0
                  ? `Xác nhận đã hoàn tất (${selectedUnregCount} đã chọn)`
                  : `Xác nhận đã hoàn tất (${counts.unregistered} chưa ĐK)`}
            </span>
          </button>
        </div>
      </div>

      {/* 5 Focused KPI Cards including >3-day Overdue */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {[
          { id: 'overdue3' as const, label: 'Quá hạn >3 ngày chưa ĐK', count: counts.overdue3, tone: 'text-dgr', urgent: counts.overdue3 > 0 },
          { id: 'unregistered' as const, label: 'Chưa đăng ký (Tổng)', count: counts.unregistered, tone: 'text-wn', urgent: false },
          { id: 'registered' as const, label: 'Đã đăng ký', count: counts.registered, tone: 'text-ok', urgent: false },
          { id: 'expiring' as const, label: 'Sắp hết hạn (≤15 ngày)', count: counts.expiring, tone: 'text-wn', urgent: false },
          { id: 'expired' as const, label: 'Đã hết hạn tạm trú', count: counts.expired, tone: 'text-dgr', urgent: counts.expired > 0 },
        ].map(c => {
          const active = activeFilter === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onSelectCardFilter(active ? 'all' : c.id)}
              className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                active
                  ? 'bg-act border-pri/60'
                  : c.urgent
                    ? 'tint-dgr border-dgr/40 hover:border-dgr/70'
                    : 'bg-bg/60 border-bdr hover:border-bdr2'
              }`}
            >
              <p className="text-[11px] font-semibold text-mu flex items-center gap-1">
                {c.id === 'overdue3' && <Clock size={11} className="text-dgr shrink-0" />}
                <span className="truncate">{c.label}</span>
              </p>
              <p className={`text-xl font-extrabold font-mono font-tabular mt-0.5 ${c.tone}`}>
                {c.count.toLocaleString('vi-VN')}
              </p>
            </button>
          );
        })}
      </div>

      {/* Batch History Drawer */}
      <div className="border-t border-bdr pt-2.5">
        <button
          type="button"
          onClick={() => setShowHistory(v => !v)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-mu hover:text-tx cursor-pointer"
        >
          <History size={13} />
          <span>Lịch sử các đợt đã nộp Công an xã ({batches.length} đợt)</span>
          {showHistory ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>

        {showHistory && (
          <div className="mt-2.5 rounded-xl border border-bdr bg-bg/50 overflow-hidden">
            {loadingBatches ? (
              <div className="p-4 text-xs text-mu text-center">Đang tải lịch sử đợt nộp...</div>
            ) : batches.length === 0 ? (
              <div className="p-4 text-xs text-mu text-center">
                Chưa có đợt nộp nào được ghi nhận. Bấm &ldquo;Xác nhận đã hoàn tất&rdquo; để tạo đợt nộp đầu tiên.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-bdr bg-surf text-[11px] text-mu">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Mã đợt</th>
                      <th className="px-3 py-2 font-semibold">Ngày nộp</th>
                      <th className="px-3 py-2 font-semibold text-right">Số lượng</th>
                      <th className="px-3 py-2 font-semibold">Phạm vi</th>
                      <th className="px-3 py-2 font-semibold">Người chốt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bdr">
                    {batches.slice(0, 15).map(b => (
                      <tr key={b.id} className="hover:bg-act/40">
                        <td className="px-3 py-2 font-mono font-bold text-tx">{b.batch_code || b.source_label || '—'}</td>
                        <td className="px-3 py-2 font-mono font-tabular text-mu">{b.ngay_dk || b.created_at?.slice(0, 10)}</td>
                        <td className="px-3 py-2 font-mono font-tabular font-bold text-ok text-right">
                          {Number(b.worker_count || 0).toLocaleString('vi-VN')}
                        </td>
                        <td className="px-3 py-2 text-mu">{b.ktx_scope || '—'}</td>
                        <td className="px-3 py-2 text-tx">{b.submitted_by || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
