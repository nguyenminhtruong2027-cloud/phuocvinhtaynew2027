'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';

import {
  X,
  CheckCircle2,
  Upload,
  FileSpreadsheet,
  ClipboardList,
  AlertTriangle,
  CalendarClock,
  Loader2,
  Users,
  ShieldCheck,
  History,
} from 'lucide-react';
import { Worker } from '@/data/workers';
import {
  TAM_TRU_TYPES,
  getTodayDDMMYYYY,
  addMonthsToDateDDMMYYYY,
  getTamTruLoaiLabel,
  type TamTruLoai,
} from '@/lib/cccdHelpers';
import { fetchTamTruBatches, type TamTruBatchRow } from '@/lib/databaseUpgrade';

export interface TamTruBatchUpdatePayload {
  ids: string[];
  tamTruStatus: 'registered' | 'unregistered';
  tamTruLoai?: TamTruLoai;
  tamTruNgayDK?: string;
  tamTruHetHan?: string;
  tamTruMaHoSo?: string;
  sourceLabel: string;
}

interface Props {
  allWorkers: Worker[];
  /** Optional pre-selected workers (from table checkboxes or right after TamTruExportModal) */
  initialTargetIds?: string[];
  initialTab?: 'selected' | 'reconcile';
  canWriteBlock: (day: string, ktx?: string) => boolean;
  isAdmin: boolean;
  onConfirm: (payload: TamTruBatchUpdatePayload) => Promise<void>;
  onClose: () => void;
}

function normalizeLookupToken(val: unknown): string {
  return String(val ?? '')
    .trim()
    .replace(/^'+/, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

function normalizeHeaderKey(key: string): string {
  return key
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

const CCCD_HEADER_HINTS = ['cccd', 'socccd', 'soddcn', 'soddcncccd', 'cmnd', 'cmndcccd', 'socmnd', 'dinhdanh'];
const MANV_HEADER_HINTS = ['manv', 'manhanvien', 'msnv'];

export default function TamTruBatchUpdateModal({
  allWorkers,
  initialTargetIds = [],
  initialTab,
  canWriteBlock,
  isAdmin,
  onConfirm,
  onClose,
}: Props) {
  const hasInitialSelection = initialTargetIds.length > 0;
  const [activeTab, setActiveTab] = useState<'selected' | 'reconcile' | 'history'>(
    initialTab ?? (hasInitialSelection ? 'selected' : 'reconcile')
  );
  const [batches, setBatches] = useState<TamTruBatchRow[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [batchesTableMissing, setBatchesTableMissing] = useState(false);

  useEffect(() => {
    if (activeTab !== 'history') return;
    let mounted = true;
    setLoadingBatches(true);
    fetchTamTruBatches(40)
      .then(res => {
        if (!mounted) return;
        setBatches(res.data || []);
        setBatchesTableMissing(res.tableMissing);
      })
      .finally(() => {
        if (mounted) setLoadingBatches(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeTab]);

  // Batch legal details form
  const today = useMemo(() => getTodayDDMMYYYY(), []);
  const [status, setStatus] = useState<'registered' | 'unregistered'>('registered');
  const [loai, setLoai] = useState<TamTruLoai>('tam_tru');
  const [ngayDK, setNgayDK] = useState<string>(today);
  const [hetHan, setHetHan] = useState<string>(() => addMonthsToDateDDMMYYYY(today, 12));
  const [maHoSo, setMaHoSo] = useState<string>('');
  const [includeAlreadyRegistered, setIncludeAlreadyRegistered] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Tab 2 (Reconcile from Excel file or pasted CCCDs)
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [fileError, setFileError] = useState<string>('');
  const [rawTokensText, setRawTokensText] = useState<string>('');

  // Lookup maps for fast matching
  const workerMaps = useMemo(() => {
    const byCccd = new Map<string, Worker>();
    const byMaNv = new Map<string, Worker>();
    const byId = new Map<string, Worker>();
    for (const w of allWorkers) {
      byId.set(w.id, w);
      const normCccd = normalizeLookupToken(w.cccd);
      if (normCccd.length >= 8) {
        // Prefer active (not checked out) worker if duplicates exist
        const prev = byCccd.get(normCccd);
        if (!prev || (prev.ngayRaKTX && !w.ngayRaKTX)) {
          byCccd.set(normCccd, w);
        }
      }
      const normMa = normalizeLookupToken(w.maNV);
      if (normMa.length >= 3) {
        const prev = byMaNv.get(normMa);
        if (!prev || (prev.ngayRaKTX && !w.ngayRaKTX)) {
          byMaNv.set(normMa, w);
        }
      }
    }
    return { byCccd, byMaNv, byId };
  }, [allWorkers]);

  // Tab 1 targets
  const selectedAnalysis = useMemo(() => {
    const authorized: Worker[] = [];
    const unauthorized: Worker[] = [];
    for (const id of initialTargetIds) {
      const w = workerMaps.byId.get(id);
      if (!w) continue;
      if (isAdmin || canWriteBlock(w.day, w.ktx)) {
        authorized.push(w);
      } else {
        unauthorized.push(w);
      }
    }
    return { authorized, unauthorized };
  }, [initialTargetIds, workerMaps.byId, isAdmin, canWriteBlock]);

  // Tab 2 parsed tokens & reconciliation
  const reconcileAnalysis = useMemo(() => {
    const rawItems = rawTokensText
      .split(/[\r\n,;\t]+/)
      .map(s => normalizeLookupToken(s))
      .filter(s => s.length >= 3);
    const uniqueTokens = Array.from(new Set(rawItems));

    const matchedMap = new Map<string, Worker>();
    const notFound: string[] = [];
    const unauthorized: Worker[] = [];

    for (const tok of uniqueTokens) {
      const w = workerMaps.byCccd.get(tok) || workerMaps.byMaNv.get(tok);
      if (!w) {
        notFound.push(tok);
        continue;
      }
      if (!isAdmin && !canWriteBlock(w.day, w.ktx)) {
        if (!unauthorized.some(u => u.id === w.id)) unauthorized.push(w);
        continue;
      }
      matchedMap.set(w.id, w);
    }

    const matchedAll = Array.from(matchedMap.values());
    const newlyRegistering = matchedAll.filter(w => w.tamTruStatus !== 'registered');
    const alreadyRegistered = matchedAll.filter(w => w.tamTruStatus === 'registered');

    const effectiveTargets =
      status === 'registered' && !includeAlreadyRegistered ? newlyRegistering : matchedAll;

    return {
      totalTokens: uniqueTokens.length,
      matchedAll,
      newlyRegistering,
      alreadyRegistered,
      effectiveTargets,
      notFound,
      unauthorized,
    };
  }, [rawTokensText, workerMaps, isAdmin, canWriteBlock, status, includeAlreadyRegistered]);

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFileError('');

    try {
      const [buf, XLSX] = await Promise.all([file.arrayBuffer(), import('xlsx')]);
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheetName = wb.SheetNames[0];
      if (!firstSheetName) {
        setFileError('File Excel không có dữ liệu.');
        return;
      }
      const ws = wb.Sheets[firstSheetName];
      // Parse as 2D array so files with formal title headers (rows 1..6) & bottom signature blocks are handled cleanly
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
      if (matrix.length === 0) {
        setFileError('File Excel rỗng, không tìm thấy dòng dữ liệu nào.');
        return;
      }

      let headerRowIdx = -1;
      let cccdColIdx = -1;
      let maNvColIdx = -1;

      const scanLimit = Math.min(matrix.length, 20);
      for (let rIdx = 0; rIdx < scanLimit; rIdx++) {
        const rowCells = Array.isArray(matrix[rIdx]) ? matrix[rIdx] : [];
        let foundCccd = -1;
        let foundMaNv = -1;
        for (let cIdx = 0; cIdx < rowCells.length; cIdx++) {
          const nk = normalizeHeaderKey(String(rowCells[cIdx] ?? ''));
          if (!nk) continue;
          if (foundCccd === -1 && CCCD_HEADER_HINTS.some(hint => nk === hint || nk.includes(hint))) {
            foundCccd = cIdx;
          }
          if (foundMaNv === -1 && MANV_HEADER_HINTS.some(hint => nk === hint || nk.includes(hint))) {
            foundMaNv = cIdx;
          }
        }
        if (foundCccd !== -1 || foundMaNv !== -1) {
          headerRowIdx = rIdx;
          cccdColIdx = foundCccd;
          maNvColIdx = foundMaNv;
          break;
        }
      }

      const dataRows = headerRowIdx >= 0 ? matrix.slice(headerRowIdx + 1) : matrix;
      const extractedTokens: string[] = [];

      for (const rowCells of dataRows) {
        if (!Array.isArray(rowCells)) continue;
        // Stop cleanly if we reached the bottom 3-party signature block
        const joinedUpper = rowCells.map(c => String(c ?? '').trim().toUpperCase()).join(' ');
        if (
          joinedUpper.includes('CÔNG AN XÃ') ||
          joinedUpper.includes('BAN QUẢN LÝ KÝ TÚC XÁ')
        ) {
          break;
        }

        const cccdVal = cccdColIdx >= 0 ? normalizeLookupToken(rowCells[cccdColIdx]) : '';
        const maVal = maNvColIdx >= 0 ? normalizeLookupToken(rowCells[maNvColIdx]) : '';
        if (cccdVal.length >= 8) {
          extractedTokens.push(cccdVal);
        } else if (maVal.length >= 3) {
          extractedTokens.push(maVal);
        } else if (cccdColIdx === -1 && maNvColIdx === -1) {
          // Fallback: scan any cell containing a 9-12 digit ID
          for (const val of rowCells) {
            const cleaned = normalizeLookupToken(val);
            if (/^\d{9,12}$/.test(cleaned)) {
              extractedTokens.push(cleaned);
              break;
            }
          }
        }
      }

      if (extractedTokens.length === 0) {
        setFileError(
          'Không tìm thấy cột "CCCD" / "Số ĐDCN" hoặc "Mã NV" trong file Excel này. Hãy kiểm tra lại tên cột.'
        );
        return;
      }

      setUploadedFileName(file.name);
      setRawTokensText(Array.from(new Set(extractedTokens)).join('\n'));
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Không thể đọc file Excel này.');
    }
  };

  const applyQuickDuration = (months: number) => {
    const baseDate = ngayDK.trim() || getTodayDDMMYYYY();
    if (!ngayDK.trim()) setNgayDK(baseDate);
    setHetHan(addMonthsToDateDDMMYYYY(baseDate, months));
  };

  const finalTargets =
    activeTab === 'selected' ? selectedAnalysis.authorized : reconcileAnalysis.effectiveTargets;

  const handleSubmit = async () => {
    if (finalTargets.length === 0) return;
    setSubmitting(true);
    try {
      const payload: TamTruBatchUpdatePayload = {
        ids: finalTargets.map(w => w.id),
        tamTruStatus: status,
        ...(status === 'registered'
          ? {
              tamTruLoai: loai,
              tamTruNgayDK: ngayDK.trim() || getTodayDDMMYYYY(),
              tamTruHetHan: hetHan.trim(),
              ...(maHoSo.trim() ? { tamTruMaHoSo: maHoSo.trim() } : {}),
            }
          : {}),
        sourceLabel:
          activeTab === 'selected'
            ? 'Danh sách chọn'
            : uploadedFileName
              ? `Đối chiếu file "${uploadedFileName}"`
              : 'Đối chiếu danh sách CCCD',
      };
      await onConfirm(payload);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden sheet-enter-bottom"
        onClick={e => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-bdr2" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-bdr shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl craft-icon-emerald flex items-center justify-center shrink-0">
              <ShieldCheck size={16} />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-tx">
                Cập Nhật Tạm Trú Hàng Loạt
              </h2>
              <p className="text-[11px] text-mu">
                Ghi nhận kết quả sau khi nộp Công an / Cổng DVC (1 lần cho cả đợt)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-3 pb-2 border-b border-bdr bg-surf2/35 shrink-0">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-act border border-bdr2">
            <button
              type="button"
              onClick={() => setActiveTab('reconcile')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'reconcile'
                  ? 'bg-surf text-lnk shadow-sm border border-bdr2'
                  : 'text-mu hover:text-tx'
              }`}
            >
              <FileSpreadsheet size={13} />
              <span className="truncate">Nạp Excel / CCCD</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('selected')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'selected'
                  ? 'bg-surf text-lnk shadow-sm border border-bdr2'
                  : 'text-mu hover:text-tx'
              }`}
            >
              <Users size={13} />
              <span className="truncate">Đã chọn ({selectedAnalysis.authorized.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-surf text-lnk shadow-sm border border-bdr2'
                  : 'text-mu hover:text-tx'
              }`}
            >
              <History size={13} />
              <span className="truncate">Lịch sử đợt nộp</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 space-y-4 overflow-y-auto scrollbar-thin flex-1">
          {activeTab === 'history' ? (
            <div className="space-y-3">
              {loadingBatches ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-mu">
                  <Loader2 size={15} className="animate-spin text-pri2" />
                  <span>Đang tải nhật ký các đợt nộp tạm trú...</span>
                </div>
              ) : batchesTableMissing ? (
                <div className="rounded-xl border border-dashed border-bdr3 bg-act/30 p-5 text-center space-y-1.5 text-xs text-mu">
                  <History size={22} className="mx-auto opacity-50" />
                  <p className="font-bold text-tx">Chưa kích hoạt bảng nhật ký đợt nộp (tam_tru_batches)</p>
                  <p>Chạy file SQL nâng cấp Giai đoạn 3 trên Supabase để tự động lưu lịch sử từng đợt nộp DVC/ASM.</p>
                </div>
              ) : batches.length === 0 ? (
                <div className="rounded-xl border border-dashed border-bdr3 bg-act/30 p-5 text-center space-y-1.5 text-xs text-mu">
                  <History size={22} className="mx-auto opacity-50" />
                  <p className="font-semibold text-tx">Chưa có đợt cập nhật tạm trú nào được ghi nhận.</p>
                  <p>Mỗi lần bấm Xác nhận cập nhật hàng loạt, hệ thống sẽ tự lưu 1 dòng nhật ký tại đây.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {batches.map(b => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-bdr2 bg-surf p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-extrabold text-lnk">
                            {b.batch_code || 'Đợt cập nhật'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              b.tam_tru_status === 'registered'
                                ? 'bg-okbg/70 text-ok border border-ok2/35'
                                : 'bg-wn/15 text-wn border border-wn/35'
                            }`}
                          >
                            {b.tam_tru_status === 'registered'
                              ? `Đã ĐK · ${getTamTruLoaiLabel(b.tam_tru_loai)}`
                              : 'Chuyển Chưa ĐK'}
                          </span>
                          <span className="text-xs font-bold font-mono text-tx">{b.worker_count} người</span>
                        </div>
                        <p className="text-[11px] text-mu truncate">
                          {[
                            b.ngay_dk ? `Ngày ĐK: ${b.ngay_dk}` : '',
                            b.het_han ? `Hạn: ${b.het_han}` : '',
                            b.ktx_scope ? b.ktx_scope : '',
                            b.source_label ? b.source_label : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="text-left sm:text-right shrink-0 text-[10px] text-mu font-mono">
                        <div>{new Date(b.created_at).toLocaleString('vi-VN')}</div>
                        {b.submitted_by && <div className="font-sans text-tx/80">{b.submitted_by}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'reconcile' ? (
            <div className="space-y-3">
              {/* Upload Excel file */}
              <div className="rounded-xl border border-dashed border-bdr3 bg-act/30 p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-tx">
                      Cách nhanh nhất: Tải lại chính file Excel vừa xuất đi nộp Công an
                    </p>
                    <p className="text-[11px] text-mu mt-0.5">
                      Hỗ trợ .xlsx, .xls, .csv có cột CCCD / Số ĐDCN hoặc Mã NV. Hệ thống tự khớp hồ sơ.
                    </p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-pri hover:opacity-90 text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    <Upload size={13} />
                    <span>Chọn file Excel</span>
                  </button>
                </div>

                {uploadedFileName && (
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-okbg/50 border border-ok2/35 text-xs">
                    <span className="text-ok font-semibold truncate">
                      Đã nạp: {uploadedFileName} ({reconcileAnalysis.totalTokens} mã)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedFileName('');
                        setRawTokensText('');
                      }}
                      className="text-mu hover:text-dgr text-[11px] font-semibold shrink-0 cursor-pointer"
                    >
                      Xóa
                    </button>
                  </div>
                )}

                {fileError && (
                  <p className="text-xs text-dgr font-medium flex items-center gap-1.5">
                    <AlertTriangle size={13} className="shrink-0" />
                    {fileError}
                  </p>
                )}
              </div>

              {/* Or paste CCCD list */}
              <div>
                <label className="text-xs font-semibold text-mu flex items-center gap-1.5 mb-1">
                  <ClipboardList size={12} />
                  Hoặc dán danh sách số CCCD / Mã NV (mỗi dòng 1 số, copy từ Excel/Zalo):
                </label>
                <textarea
                  value={rawTokensText}
                  onChange={e => setRawTokensText(e.target.value)}
                  rows={3}
                  placeholder={'096095004119\n087096005579\n094082013244'}
                  className="input-field font-mono text-xs resize-y"
                />
              </div>

              {/* Reconciliation Result Summary */}
              {reconcileAnalysis.totalTokens > 0 && (
                <div className="rounded-xl border border-bdr2 bg-surf2/50 p-3 space-y-2">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg bg-okbg/50 border border-ok2/30 p-2">
                      <p className="text-[10px] font-semibold text-ok uppercase">Khớp sẵn sàng</p>
                      <p className="text-base font-extrabold font-mono text-ok">
                        {reconcileAnalysis.effectiveTargets.length}
                      </p>
                    </div>
                    <div className="rounded-lg bg-bdg/60 border border-bdr2 p-2">
                      <p className="text-[10px] font-semibold text-lnk uppercase">Đã ĐK trước đó</p>
                      <p className="text-base font-extrabold font-mono text-lnk">
                        {reconcileAnalysis.alreadyRegistered.length}
                      </p>
                    </div>
                    <div className="rounded-lg bg-act border border-bdr2 p-2">
                      <p className="text-[10px] font-semibold text-mu uppercase">Không khớp</p>
                      <p className="text-base font-extrabold font-mono text-tx">
                        {reconcileAnalysis.notFound.length + reconcileAnalysis.unauthorized.length}
                      </p>
                    </div>
                  </div>

                  {status === 'registered' && reconcileAnalysis.alreadyRegistered.length > 0 && (
                    <label className="flex items-center gap-2 text-xs text-tx cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={includeAlreadyRegistered}
                        onChange={e => setIncludeAlreadyRegistered(e.target.checked)}
                        className="accent-primary rounded"
                      />
                      <span>
                        Cập nhật lại Ngày ĐK / Hạn / Mã hồ sơ cho cả{' '}
                        <strong className="font-mono">{reconcileAnalysis.alreadyRegistered.length}</strong> người đã ĐK từ trước
                      </span>
                    </label>
                  )}

                  {reconcileAnalysis.notFound.length > 0 && (
                    <div className="text-[11px] text-wn bg-wn/10 border border-wn/30 rounded-lg px-2.5 py-1.5">
                      <strong>Không tìm thấy trong KTX ({reconcileAnalysis.notFound.length}):</strong>{' '}
                      <span className="font-mono">
                        {reconcileAnalysis.notFound.slice(0, 6).join(', ')}
                        {reconcileAnalysis.notFound.length > 6 ? '...' : ''}
                      </span>
                    </div>
                  )}

                  {reconcileAnalysis.unauthorized.length > 0 && (
                    <div className="text-[11px] text-dgr bg-dgr/10 border border-dgr/30 rounded-lg px-2.5 py-1.5">
                      <strong>Ngoài dãy phụ trách ({reconcileAnalysis.unauthorized.length}):</strong>{' '}
                      {reconcileAnalysis.unauthorized.slice(0, 4).map(w => w.hoVaTen).join(', ')}
                      {reconcileAnalysis.unauthorized.length > 4 ? '...' : ''}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-bdr2 bg-surf2/40 p-3.5 space-y-2">
              {selectedAnalysis.authorized.length > 0 ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-tx">
                      Sẽ áp dụng cho{' '}
                      <span className="text-ok font-mono">{selectedAnalysis.authorized.length}</span> công nhân
                    </span>
                    {selectedAnalysis.unauthorized.length > 0 && (
                      <span className="text-[11px] text-wn font-semibold">
                        (Bỏ qua {selectedAnalysis.unauthorized.length} người ngoài dãy)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto scrollbar-thin">
                    {selectedAnalysis.authorized.slice(0, 12).map(w => (
                      <span
                        key={w.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surf border border-bdr2 text-[11px] text-tx"
                      >
                        <span className="font-semibold">{w.hoVaTen}</span>
                        <span className="text-mu font-mono">P.{w.phongSo}</span>
                      </span>
                    ))}
                    {selectedAnalysis.authorized.length > 12 && (
                      <span className="px-2 py-0.5 rounded-md bg-act text-[11px] font-semibold text-mu">
                        +{selectedAnalysis.authorized.length - 12} người khác
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs text-mu text-center py-2">
                  Chưa có công nhân nào được tích chọn trên bảng. Hãy chuyển sang tab{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('reconcile')}
                    className="text-lnk font-bold underline cursor-pointer"
                  >
                    Nạp file Excel / Dán CCCD
                  </button>{' '}
                  hoặc đóng cửa sổ để tích chọn trên bảng.
                </p>
              )}
            </div>
          )}

          {/* Legal Temporary Residence Details Form (applied to whole batch) */}
          {activeTab !== 'history' && (
          <div className="rounded-xl border border-bdr2 bg-surf p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-tx flex items-center gap-1.5">
                <CalendarClock size={14} className="text-ok" />
                Thông tin pháp lý áp dụng cho cả đợt
              </p>
              <div className="flex items-center gap-1 bg-act p-0.5 rounded-lg border border-bdr2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStatus('registered')}
                  className={`px-2 py-1 rounded-md font-bold cursor-pointer ${
                    status === 'registered' ? 'bg-ok2 text-ok2-fg' : 'text-mu hover:text-tx'
                  }`}
                >
                  Đã ĐK
                </button>
                <button
                  type="button"
                  onClick={() => setStatus('unregistered')}
                  className={`px-2 py-1 rounded-md font-bold cursor-pointer ${
                    status === 'unregistered' ? 'bg-wn text-wn-fg' : 'text-mu hover:text-tx'
                  }`}
                >
                  Chưa ĐK
                </button>
              </div>
            </div>

            {status === 'registered' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">
                      Loại hình khai báo
                    </label>
                    <select
                      value={loai}
                      onChange={e => setLoai(e.target.value as TamTruLoai)}
                      className="input-field text-xs"
                    >
                      {TAM_TRU_TYPES.map(t => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">
                      Mã hồ sơ DVC / Số đợt nộp (tùy chọn)
                    </label>
                    <input
                      type="text"
                      value={maHoSo}
                      onChange={e => setMaHoSo(e.target.value)}
                      placeholder="VD: DVC-05122026-DOT1"
                      className="input-field text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">
                      Ngày đăng ký / duyệt (DD/MM/YYYY)
                    </label>
                    <input
                      type="text"
                      value={ngayDK}
                      onChange={e => setNgayDK(e.target.value)}
                      placeholder="DD/MM/YYYY"
                      className="input-field text-xs font-mono"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-mu">
                        Ngày hết hạn tạm trú
                      </label>
                      <div className="flex items-center gap-1">
                        {[3, 6, 12, 24].map(m => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => applyQuickDuration(m)}
                            className="px-1.5 py-0.5 rounded bg-bdg hover:bg-pri2 hover:text-white text-[10px] font-bold text-lnk transition-colors cursor-pointer"
                          >
                            +{m}T
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="text"
                      value={hetHan}
                      onChange={e => setHetHan(e.target.value)}
                      placeholder="DD/MM/YYYY"
                      className="input-field text-xs font-mono"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-bdr bg-surf flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-mu">
            {activeTab === 'history' ? (
              <>Tổng cộng: <strong className="text-tx font-mono">{batches.length}</strong> đợt gần nhất</>
            ) : (
              <>
                Sẵn sàng cập nhật:{' '}
                <strong className="text-tx font-mono">{finalTargets.length}</strong> công nhân
              </>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="btn-secondary text-xs"
            >
              Đóng
            </button>
            {activeTab !== 'history' && (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting || finalTargets.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-ok2 hover:opacity-90 text-ok2-fg text-xs font-bold transition-opacity disabled:opacity-45 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Đang cập nhật...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} />
                    <span>
                      {status === 'registered'
                        ? `Xác nhận Đã ĐK (${finalTargets.length})`
                        : `Chuyển Chưa ĐK (${finalTargets.length})`}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
