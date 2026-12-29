'use client';
import { useState,useMemo,useEffect } from 'react';
import { toast } from 'sonner';
import { Worker,DEFAULT_ROOM_CAPACITY } from '@/data/workers';
import { X,AlertCircle,AlertTriangle,FileCheck,ChevronLeft,ChevronRight,Trash2,CheckSquare,ArrowRightLeft,CheckCircle2 } from 'lucide-react';
import { exportToExcel,exportFormattedSheetToExcel } from '@/lib/lazyExcel';
import {
buildFullTamTruExportRows,buildTamTruDocumentTitle,
buildTamTruExcelDocOptions,
DEFAULT_TAM_TRU_SIGNATURES,
inferDefaultTamTruDocMeta
} from '@/lib/tamTruExport';
import { useOperations } from '@/context/OperationsContext';
import { resolveRoomCapacity,RoomCapacityMap } from '@/lib/facilityCapacity';
import { residenceDaysVN } from '@/lib/vnDate';
import { normalizeToDDMMYYYY } from '@/lib/cccdHelpers';
import { nowVN,formatDateVN,normalizePhong,useLiveStructure } from './workerToolHelpers';
export function BulkAssignKtxModal({
  workers,
  onClose,
  onAssign,
}: {
  workers: Worker[];
  onClose: () => void;
  onAssign: (ids: string[], ktx: string) => Promise<void>;
}) {
  const { ktxNames } = useLiveStructure();
  const noKtxWorkers = useMemo(
    () =>
      workers.filter(
        w =>
          (!w.ktx || w.ktx.trim() === '') &&
          !w.ngayRaKTX &&
          !w.ghiChu?.includes('[Đã Check-out') &&
          !w.ghiChu?.includes('[CHECKOUT]')
      ),
    [workers]
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(noKtxWorkers.map(w => w.id)));
  const [targetKtx, setTargetKtx] = useState<string>(() => ktxNames[0] || '');
  const [assigning, setAssigning] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 50;

  useEffect(() => {
    if (ktxNames.length > 0 && (!targetKtx || !ktxNames.includes(targetKtx))) {
      setTargetKtx(ktxNames[0]);
    }
  }, [ktxNames, targetKtx]);

  const totalPages = Math.ceil(noKtxWorkers.length / PAGE_SIZE);
  const pageRows = noKtxWorkers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const toggleAll = () => {
    if (selectedIds.size === noKtxWorkers.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(noKtxWorkers.map(w => w.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAssign = async () => {
    if (selectedIds.size === 0) {
      toast.error('Chưa chọn công nhân nào.');
      return;
    }
    setAssigning(true);
    try {
      await onAssign(Array.from(selectedIds), targetKtx);
      toast.success(`Đã gán ${selectedIds.size} công nhân về ${targetKtx}`);
      onClose();
    } catch (err) {
      toast.error(`Lỗi: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    } finally {
      setAssigning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl border border-bdr3 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border flex-shrink-0">
          <div>
            <h2 className="text-base font-bold text-foreground flex items-center gap-2">
              <CheckSquare size={18} className="text-primary" />
              Gán nhanh KTX cho công nhân chưa có KTX
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">{noKtxWorkers.length} công nhân chưa được gán KTX</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors"><X size={16} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="p-4 rounded-xl border-2 border-primary/30 bg-primary/5">
            <p className="text-sm font-bold text-foreground mb-3">Gán về KTX:</p>
            <div className="flex gap-3 flex-wrap">
              {ktxNames.map(ktx => (
                <label key={ktx} className={`flex items-center gap-2 px-5 py-2.5 rounded-lg border-2 cursor-pointer transition-all font-bold text-sm ${targetKtx === ktx ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:border-primary/50'}`}>
                  <input type="radio" name="bulk-ktx" value={ktx} checked={targetKtx === ktx} onChange={() => setTargetKtx(ktx)} className="hidden" />
                  {ktx}
                </label>
              ))}
            </div>
          </div>

          {noKtxWorkers.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground">
              <CheckSquare size={40} className="mx-auto mb-3 opacity-30" />
              <p className="text-sm font-semibold">Tất cả công nhân đã có KTX!</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={selectedIds.size === noKtxWorkers.length && noKtxWorkers.length > 0}
                    onChange={toggleAll}
                    className="w-4 h-4 accent-primary rounded"
                  />
                  <span className="text-sm font-semibold text-foreground">Chọn tất cả ({noKtxWorkers.length} công nhân)</span>
                </label>
                <span className="text-xs text-muted-foreground">Đã chọn: {selectedIds.size}</span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="px-3 py-2 w-8"></th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">#</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Họ và Tên</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Mã NV</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Dãy</th>
                      <th className="px-3 py-2 text-left font-semibold text-muted-foreground">Phòng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((w, i) => (
                      <tr key={w.id} className={`border-t border-border hover:bg-muted/20 ${selectedIds.has(w.id) ? 'bg-primary/5' : ''}`}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(w.id)}
                            onChange={() => toggleOne(w.id)}
                            className="w-4 h-4 accent-primary rounded"
                          />
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{(page - 1) * PAGE_SIZE + i + 1}</td>
                        <td className="px-3 py-2 font-medium text-foreground max-w-[180px] truncate">{w.hoVaTen}</td>
                        <td className="px-3 py-2 text-foreground">{w.maNV || '—'}</td>
                        <td className="px-3 py-2 text-foreground">{w.day || '—'}</td>
                        <td className="px-3 py-2 text-foreground">{w.phongSo || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-center gap-2">
                  <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="p-1 rounded hover:bg-muted disabled:opacity-40"><ChevronLeft size={14} /></button>
                  <span className="text-xs text-muted-foreground">{page} / {totalPages}</span>
                  <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="p-1 rounded hover:bg-muted disabled:opacity-40"><ChevronRight size={14} /></button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center justify-between flex-shrink-0">
          <p className="text-xs text-muted-foreground">
            {selectedIds.size > 0 ? (
              <span className="text-primary font-semibold">Sẽ gán {selectedIds.size} công nhân → {targetKtx}</span>
            ) : 'Chưa chọn công nhân nào'}
          </p>
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-secondary text-xs" disabled={assigning}>Hủy</button>
            <button
              onClick={handleAssign}
              disabled={selectedIds.size === 0 || assigning || noKtxWorkers.length === 0}
              className="btn-primary text-xs disabled:opacity-50"
            >
              <CheckSquare size={14} />
              {assigning ? 'Đang gán...' : `Gán ${selectedIds.size} công nhân về ${targetKtx}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// TamTru Export Modal (with 1-Click Batch Mark Registered after export)
export function TamTruExportModal({
  workers,
  onClose,
  onOpenBatchUpdate,
  canWriteBlock,
  isAdmin,
}: {
  workers: Worker[];
  onClose: () => void;
  onOpenBatchUpdate: (ids: string[]) => void;
  canWriteBlock: (day: string, ktx?: string) => boolean;
  isAdmin: boolean;
}) {
  const { policy } = useOperations();
  const overdueDays = policy.tamTruOverdueDays;
  const [filter, setFilter] = useState<'unregistered' | 'overdue' | 'all'>('unregistered');
  const [template, setTemplate] = useState<'ct01_asm' | 'compact'>('ct01_asm');
  const [exportedUnregisteredIds, setExportedUnregisteredIds] = useState<string[]>([]);

  const unregisteredList = useMemo(
    () => workers.filter(w => w.tamTruStatus !== 'registered' && !w.ngayRaKTX),
    [workers]
  );
  const overdueList = useMemo(
    () =>
      unregisteredList.filter(w => {
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > overdueDays;
      }),
    [unregisteredList, overdueDays]
  );

  const targetList = filter === 'all' ? workers : filter === 'overdue' ? overdueList : unregisteredList;

  const defaultDocMeta = useMemo(() => inferDefaultTamTruDocMeta(targetList), [targetList]);
  const [includeFormalHeader, setIncludeFormalHeader] = useState(true);
  const [fromDate, setFromDate] = useState(() => inferDefaultTamTruDocMeta(workers).fromDate);
  const [toDate, setToDate] = useState(() => inferDefaultTamTruDocMeta(workers).toDate);
  const [stayLocation, setStayLocation] = useState(() => inferDefaultTamTruDocMeta(workers).location);
  const [customTitle, setCustomTitle] = useState('');
  const [userEditedMeta, setUserEditedMeta] = useState(false);

  useEffect(() => {
    if (!userEditedMeta) {
      setFromDate(defaultDocMeta.fromDate);
      setToDate(defaultDocMeta.toDate);
      setStayLocation(defaultDocMeta.location);
    }
  }, [defaultDocMeta, userEditedMeta]);

  const previewTitle = useMemo(
    () =>
      buildTamTruDocumentTitle({
        fromDate,
        toDate,
        location: stayLocation,
        customTitle,
      }),
    [fromDate, toDate, stayLocation, customTitle]
  );

  const missingLegalMetaCount = useMemo(
    () => targetList.filter(w => !w.cccd?.trim() || !w.hoKhauTinh?.trim() || !w.cccdNgayCap?.trim()).length,
    [targetList]
  );

  const handleExport = async () => {
    const data: Record<string, unknown>[] =
      template === 'ct01_asm'
        ? buildFullTamTruExportRows(targetList)
        : targetList.map((w, idx) => ({
            'STT': idx + 1,
            'Họ và tên': w.hoVaTen || '',
            'Mã NV': w.maNV || '',
            'Ngày sinh': normalizeToDDMMYYYY(w.ngaySinh),
            'Giới tính': w.gioiTinh || '',
            'Dân tộc': (w.danToc || '').trim() || 'Kinh',
            'Quốc tịch': (w.quocTich || '').trim() || 'Việt Nam',
            'Số CCCD / ĐDCN': w.cccd || w.soCCCD || '',
            'Số CMND cũ': w.cmndCu || '',
            'Ngày cấp CCCD': normalizeToDDMMYYYY(w.cccdNgayCap),
            'Có giá trị đến': normalizeToDDMMYYYY(w.cccdNgayHetHan),
            'Nơi cấp CCCD': w.cccdNoiCap || '',
            'Quê quán': w.queQuan || '',
            'Nơi thường trú (Hộ khẩu)': w.hoKhauTinh || '',
            'SĐT': w.soDienThoai || '',
            'KTX': w.ktx || '',
            'Dãy nhà': w.day || '',
            'Phòng': w.phongSo || '',
            'Giường': w.giuong || '',
            'Ngày vào KTX': normalizeToDDMMYYYY(w.ngayVaoKTX),
            'Trạng thái tạm trú': w.tamTruStatus === 'registered' ? 'Đã đăng ký' : 'Chưa đăng ký',
            'Ngày ĐK tạm trú': normalizeToDDMMYYYY(w.tamTruNgayDK),
            'Hạn tạm trú': normalizeToDDMMYYYY(w.tamTruHetHan),
          }));

    const vnDate = formatDateVN(nowVN()).replace(/\//g, '-');
    const suffix = filter === 'all' ? 'TatCa' : filter === 'overdue' ? `QuaHan${overdueDays}Ngay` : 'ChuaDangKy';
    const tplTag = template === 'ct01_asm' ? 'CT01_ASM' : 'RutGon';
    const fileName = `KTX_TamTru_${tplTag}_${suffix}_${vnDate}.xlsx`;

    if (includeFormalHeader) {
      const docOptions = buildTamTruExcelDocOptions(targetList, {
        includeFormalHeader: true,
        fromDate,
        toDate,
        location: stayLocation,
        customTitle,
      });
      if (!(await exportFormattedSheetToExcel(data, fileName, 'Tạm trú', docOptions))) return;
    } else {
      if (!(await exportToExcel(data, fileName, 'Tạm trú'))) return;
    }
    toast.success(`Đã xuất ${data.length} bản ghi tạm trú (${template === 'ct01_asm' ? 'Mẫu CT01/ASM' : 'Mẫu rút gọn'})`);

    const eligibleIds = targetList
      .filter(w => w.tamTruStatus !== 'registered' && (isAdmin || canWriteBlock(w.day, w.ktx)))
      .map(w => w.id);

    if (eligibleIds.length > 0) {
      setExportedUnregisteredIds(eligibleIds);
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm" onClick={onClose}>
      <div
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden sheet-enter-bottom"
        onClick={e => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-bdr2" />
        </div>
        <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-border shrink-0">
          <h2 className="text-base font-bold text-foreground">Xuất file Tạm Trú (Công An / DVC)</h2>
          <button onClick={onClose} className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors"><X size={16} /></button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
          {exportedUnregisteredIds.length > 0 ? (
            <div className="rounded-xl bg-okbg/30 border border-ok2/50 p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 size={18} className="text-ok shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <p className="text-sm font-bold text-tx">Đã tải xong file Excel khai báo!</p>
                  <p className="text-xs text-mu leading-relaxed">
                    Nếu bạn <strong className="text-tx">chưa nộp Công an ngay</strong>, hãy bấm <strong>Để sau</strong>. Khi nào Công an duyệt xong, chỉ cần bấm nút <strong className="text-lnk">&quot;Cập nhật Tạm Trú&quot;</strong> trên thanh công cụ và tải ngược lại đúng file Excel này là hệ thống tự đối chiếu đánh dấu Đã ĐK cho cả đợt.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg border border-bdr2 bg-surf text-xs font-semibold text-mu hover:text-tx cursor-pointer"
                >
                  Để sau (đợi duyệt)
                </button>
                <button
                  type="button"
                  onClick={() => onOpenBatchUpdate(exportedUnregisteredIds)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-ok2 hover:opacity-90 text-ok2-fg text-xs font-bold cursor-pointer"
                >
                  <CheckCircle2 size={13} />
                  <span>Cập nhật Đã ĐK ngay ({exportedUnregisteredIds.length})</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Template Selector */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">Mẫu file Excel:</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTemplate('ct01_asm')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      template === 'ct01_asm'
                        ? 'border-pri2 bg-bdg/60 text-tx'
                        : 'border-border hover:bg-muted/30 text-mu'
                    }`}
                  >
                    <p className="text-xs font-bold text-tx">Chuẩn CT01 / ASM (Đầy đủ)</p>
                    <p className="text-[10px] text-mu mt-0.5">Toàn bộ 33 cột CCCD, KTX &amp; tạm trú</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTemplate('compact')}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      template === 'compact'
                        ? 'border-pri2 bg-bdg/60 text-tx'
                        : 'border-border hover:bg-muted/30 text-mu'
                    }`}
                  >
                    <p className="text-xs font-bold text-tx">Mẫu đối chiếu gọn</p>
                    <p className="text-[10px] text-mu mt-0.5">23 cột (đủ toàn bộ CCCD &amp; lưu trú)</p>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground">Chọn danh sách cần xuất (theo bộ lọc hiện tại):</p>
                <label className="flex items-center gap-3 p-2.5 rounded-xl border border-border cursor-pointer hover:bg-muted/30">
                  <input type="radio" name="tamtru-filter" value="unregistered" checked={filter === 'unregistered'} onChange={() => setFilter('unregistered')} className="accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">Chưa đăng ký tạm trú</p>
                    <p className="text-xs text-muted-foreground font-tabular">{unregisteredList.length} công nhân</p>
                  </div>
                </label>
                <label className="flex items-center gap-3 p-2.5 rounded-xl border border-border cursor-pointer hover:bg-muted/30">
                  <input type="radio" name="tamtru-filter" value="overdue" checked={filter === 'overdue'} onChange={() => setFilter('overdue')} className="accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-wn">Quá hạn &gt; {overdueDays} ngày chưa đăng ký</p>
                    <p className="text-xs text-muted-foreground font-tabular">{overdueList.length} công nhân ưu tiên nộp gấp</p>
                  </div>
                </label>
                <label className="flex items-center gap-3 p-2.5 rounded-xl border border-border cursor-pointer hover:bg-muted/30">
                  <input type="radio" name="tamtru-filter" value="all" checked={filter === 'all'} onChange={() => setFilter('all')} className="accent-primary" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">Tất cả (theo bộ lọc)</p>
                    <p className="text-xs text-muted-foreground font-tabular">{workers.length} bản ghi</p>
                  </div>
                </label>
              </div>

              {/* Formal Header Title & 3-Party Signatures */}
              <div className="rounded-xl border border-bdr2 bg-act/30 p-3 space-y-2.5">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs font-bold text-tx">
                    Tiêu đề biểu mẫu &amp; Khung chữ ký trình ký
                  </span>
                  <input
                    type="checkbox"
                    checked={includeFormalHeader}
                    onChange={e => setIncludeFormalHeader(e.target.checked)}
                    className="accent-primary w-4 h-4 cursor-pointer"
                  />
                </label>

                {includeFormalHeader && (
                  <div className="space-y-2 pt-0.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-mu mb-0.5">Từ ngày</label>
                        <input
                          type="text"
                          value={fromDate}
                          onChange={e => { setFromDate(e.target.value); setUserEditedMeta(true); }}
                          placeholder="DD/MM/YYYY"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-mu mb-0.5">Đến ngày (để trống nếu không cần)</label>
                        <input
                          type="text"
                          value={toDate}
                          onChange={e => { setToDate(e.target.value); setUserEditedMeta(true); }}
                          placeholder="DD/MM/YYYY"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-mu mb-0.5">Địa điểm lưu trú (ở ...)</label>
                      <input
                        type="text"
                        value={stayLocation}
                        onChange={e => { setStayLocation(e.target.value); setUserEditedMeta(true); }}
                        placeholder="VD: KTX Phước Vĩnh Tây"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-mu mb-0.5">Tiêu đề tùy chỉnh (để trống để tự ghép)</label>
                      <input
                        type="text"
                        value={customTitle}
                        onChange={e => setCustomTitle(e.target.value)}
                        placeholder={previewTitle}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                      />
                    </div>

                    <div className="rounded-lg bg-surf border border-bdr px-3 py-2 space-y-1.5">
                      <p className="text-[10px] font-bold text-tx text-center leading-snug">
                        {previewTitle}
                      </p>
                      <div className="grid grid-cols-3 gap-1 pt-1 border-t border-bdr text-center">
                        {DEFAULT_TAM_TRU_SIGNATURES.map(sig => (
                          <div key={sig.title} className="text-[9px] font-bold text-mu leading-tight">
                            {sig.title}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {missingLegalMetaCount > 0 && targetList.length > 0 && (
                <div className="flex items-start gap-2 p-2.5 rounded-xl tint-wn border border-wn/35 text-[11px] text-wn">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>
                    Có <strong>{missingLegalMetaCount}/{targetList.length}</strong> người còn thiếu Ngày cấp CCCD hoặc Địa chỉ thường trú (vẫn xuất bình thường, nên bổ sung trước khi nộp DVC).
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {exportedUnregisteredIds.length === 0 && (
          <div className="px-5 py-3 border-t border-border flex justify-end gap-2 shrink-0">
            <button onClick={onClose} className="btn-secondary text-xs">Hủy</button>
            <button onClick={handleExport} disabled={targetList.length === 0} className="btn-primary text-xs disabled:opacity-50">
              <FileCheck size={14} />Xuất Excel ({targetList.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// Delete All Confirm Modal
export function DeleteAllConfirmModal({ onConfirm, onClose, loading }: { onConfirm: () => void; onClose: () => void; loading?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl w-full max-w-md border border-dgr/40 overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-dgr/25 tint-dgr">
          <div className="flex-shrink-0 w-10 h-10 rounded-xl craft-icon-rose flex items-center justify-center">
            <AlertCircle size={20} />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-dgr">CẢNH BÁO: Xóa toàn bộ dữ liệu</h2>
            <p className="text-xs text-mu">Hành động này không thể hoàn tác</p>
          </div>
        </div>
        <div className="p-5 space-y-3">
          <p className="text-sm text-tx font-medium">
            Bạn có chắc chắn muốn xóa <span className="text-dgr font-bold">TOÀN BỘ</span> danh sách công nhân hiện tại không?
          </p>
          <div className="tint-dgr border border-dgr/35 rounded-xl p-3">
            <p className="text-xs text-dgr font-bold">Hành động này không thể hoàn tác!</p>
            <ul className="mt-1 text-xs text-mu space-y-0.5 list-disc list-inside">
              <li>Toàn bộ dữ liệu công nhân sẽ bị xóa vĩnh viễn</li>
              <li>Dữ liệu trên Supabase sẽ bị xóa hoàn toàn</li>
              <li>Bạn sẽ cần Import lại từ file Excel mới</li>
            </ul>
          </div>
        </div>
        <div className="px-5 py-3 border-t border-bdr flex justify-end gap-2">
          <button onClick={onClose} disabled={loading} className="btn-secondary text-sm">Hủy bỏ</button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white text-sm font-semibold transition-opacity disabled:opacity-60 cursor-pointer"
          >
            <Trash2 size={14} />
            {loading ? 'Đang xóa...' : 'Đồng ý xóa'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Bulk Delete by Filter Modal ───────────────────────────────────────────
export function BulkDeleteByFilterModal({
  workers,
  onClose,
  onDelete,
}: {
  workers: Worker[];
  onClose: () => void;
  onDelete: (ids: string[]) => Promise<void>;
}) {
  const [filterType, setFilterType] = useState<'ktx' | 'day' | 'phong'>('ktx');
  const [selKtx, setSelKtx] = useState('');
  const [selDay, setSelDay] = useState('');
  const [selPhong, setSelPhong] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const ktxList = [...new Set(workers.map(w => w.ktx).filter(Boolean))].sort();
  const dayList = useMemo(() => {
    let base = selKtx ? workers.filter(w => w.ktx === selKtx) : workers;
    return [...new Set(base.map(w => w.day).filter(Boolean))].sort();
  }, [workers, selKtx]);
  const phongList = useMemo(() => {
    let base = workers;
    if (selKtx) base = base.filter(w => w.ktx === selKtx);
    if (selDay) base = base.filter(w => w.day === selDay);
    return [...new Set(base.map(w => w.phongSo).filter(Boolean))].sort((a, b) => Number(a) - Number(b));
  }, [workers, selKtx, selDay]);

  const targetWorkers = useMemo(() => {
    let list = workers;
    if (filterType === 'ktx') {
      if (!selKtx) return [];
      list = list.filter(w => w.ktx === selKtx);
    } else if (filterType === 'day') {
      if (!selKtx || !selDay) return [];
      list = list.filter(w => w.ktx === selKtx && w.day === selDay);
    } else {
      if (!selKtx || !selDay || !selPhong) return [];
      list = list.filter(w => w.ktx === selKtx && w.day === selDay && w.phongSo === selPhong);
    }
    return list;
  }, [workers, filterType, selKtx, selDay, selPhong]);

  const handleDelete = async () => {
    if (targetWorkers.length === 0) return;
    setDeleting(true);
    try {
      await onDelete(targetWorkers.map(w => w.id));
      toast.success(`Đã xóa ${targetWorkers.length} công nhân`);
      onClose();
    } catch (err) {
      toast.error(`Lỗi xóa: ${err instanceof Error ? err.message : 'Không thể xóa'}`);
    } finally {
      setDeleting(false);
    }
  };

  const filterLabel = filterType === 'ktx' ? (selKtx ||'—')
    : filterType === 'day'
    ? `${selKtx || '—'} · ${selDay || '—'}`
    : `${selKtx || '—'} · ${selDay || '—'} · P.${selPhong || '—'}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65">
      <div className="surface-elevated rounded-2xl shadow-2xl w-full max-w-lg border border-dgr/40 overflow-hidden">
        <div className="flex items-center gap-3 px-5 py-4 border-b border-dgr/25 tint-dgr">
          <div className="flex-shrink-0 w-10 h-10 rounded-xl craft-icon-rose flex items-center justify-center">
            <Trash2 size={20} />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-dgr">Xóa hàng loạt theo bộ lọc</h2>
            <p className="text-xs text-mu">Chỉ Admin mới có quyền thực hiện</p>
          </div>
          <button onClick={onClose} className="ml-auto p-2 rounded-lg text-mu hover:text-tx hover:bg-act"><X size={16} /></button>
        </div>

        <div className="p-5 space-y-4">
          {/* Filter type */}
          <div>
            <p className="text-sm font-semibold text-foreground mb-2">Xóa theo:</p>
            <div className="flex gap-2">
              {(['ktx', 'day', 'phong'] as const).map(t => (
                <button
                  key={t}
                  onClick={() => { setFilterType(t); setConfirmed(false); }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${filterType === t ? 'bg-dgr text-white border-dgr' : 'bg-surf text-tx border-bdr hover:border-dgr/40'}`}
                >
                  {t === 'ktx' ? 'Theo KTX' : t === 'day' ? 'Theo Dãy' : 'Theo Phòng'}
                </button>
              ))}
            </div>
          </div>

          {/* Selectors */}
          <div className="flex flex-wrap gap-3">
            <div className="form-group min-w-[130px]">
              <label className="label-field">KTX <span className="text-dgr">*</span></label>
              <select value={selKtx} onChange={e => { setSelKtx(e.target.value); setSelDay(''); setSelPhong(''); setConfirmed(false); }} className="input-field">
                <option value="">Chọn KTX</option>
                {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            {(filterType === 'day' || filterType === 'phong') && (
              <div className="form-group min-w-[130px]">
                <label className="label-field">Dãy <span className="text-dgr">*</span></label>
                <select value={selDay} onChange={e => { setSelDay(e.target.value); setSelPhong(''); setConfirmed(false); }} className="input-field" disabled={!selKtx}>
                  <option value="">Chọn Dãy</option>
                  {dayList.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
            )}
            {filterType === 'phong' && (
              <div className="form-group min-w-[110px]">
                <label className="label-field">Phòng <span className="text-dgr">*</span></label>
                <select value={selPhong} onChange={e => { setSelPhong(e.target.value); setConfirmed(false); }} className="input-field" disabled={!selDay}>
                  <option value="">Chọn Phòng</option>
                  {phongList.map(p => <option key={p} value={p}>P.{p}</option>)}
                </select>
              </div>
            )}
          </div>

          {/* Preview count */}
          {targetWorkers.length > 0 && (
            <div className="p-3 rounded-xl tint-dgr border border-dgr/35">
              <p className="text-sm font-semibold text-dgr">
                Sẽ xóa <span className="text-xl font-bold font-tabular">{targetWorkers.length}</span> công nhân thuộc {filterLabel}
              </p>
              <p className="text-xs text-mu mt-1">⚠ Hành động này không thể hoàn tác!</p>
            </div>
          )}
          {targetWorkers.length === 0 && selKtx && (
            <p className="text-xs text-muted-foreground">Không có công nhân nào phù hợp với bộ lọc đã chọn.</p>
          )}

          {/* Confirm checkbox */}
          {targetWorkers.length > 0 && (
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={e => setConfirmed(e.target.checked)}
                className="w-4 h-4 accent-red-600 rounded"
              />
              <span className="text-sm text-foreground">
                Tôi xác nhận muốn xóa <strong>{targetWorkers.length}</strong> công nhân thuộc <strong>{filterLabel}</strong>
              </span>
            </label>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex justify-end gap-2">
          <button onClick={onClose} disabled={deleting} className="btn-secondary text-sm">Hủy</button>
          <button
            onClick={handleDelete}
            disabled={!confirmed || targetWorkers.length === 0 || deleting}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white text-sm font-semibold transition-opacity disabled:opacity-50 cursor-pointer"
          >
            <Trash2 size={14} />
            {deleting ? 'Đang xóa...' : `Xóa ${targetWorkers.length} công nhân`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Bulk Transfer Workers Modal (Room / Building / Battalion) ───────────────
export function BulkTransferWorkersModal({
  selectedWorkers,
  allWorkers,
  roomCapacities,
  onClose,
  onTransfer,
  isAdmin,
  canWriteBlock,
}: {
  selectedWorkers: Worker[];
  allWorkers: Worker[];
  roomCapacities: RoomCapacityMap;
  onClose: () => void;
  onTransfer: (target: {
    ktx: string;
    day: string;
    phongSo: string;
    tieuDoanMode: 'keep' | 'clear' | 'set';
    tieuDoan: string;
  }) => Promise<void>;
  isAdmin: boolean;
  canWriteBlock: (day: string, ktx?: string) => boolean;
}) {
  const { ktxGroups, ktxNames, visible } = useLiveStructure();

  const ktxOptions = useMemo(() => {
    const set = new Set<string>(ktxNames);
    allWorkers.forEach(w => { if (w.ktx?.trim()) set.add(w.ktx.trim()); });
    return [...set].filter(visible).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [ktxNames, allWorkers, visible]);

  const authorizedSelected = useMemo(
    () => selectedWorkers.filter(w => isAdmin || canWriteBlock(w.day, w.ktx)),
    [selectedWorkers, isAdmin, canWriteBlock]
  );
  const skippedCount = selectedWorkers.length - authorizedSelected.length;

  const [targetKtx, setTargetKtx] = useState<string>(() => ktxOptions[0] || 'KTX Phước Vĩnh Tây');
  const [targetDay, setTargetDay] = useState<string>('');
  const [targetRoom, setTargetRoom] = useState<string>('');
  const [tieuDoanMode, setTieuDoanMode] = useState<'keep' | 'clear' | 'set'>('keep');
  const [targetTieuDoan, setTargetTieuDoan] = useState<string>('8');
  const [submitting, setSubmitting] = useState(false);

  const dayOptions = useMemo(() => {
    const set = new Set<string>();
    const group = ktxGroups.find(g => g.ktx === targetKtx);
    if (group) {
      group.blocks.forEach(b => {
        const d = b.includes(' - ') ? b.split(' - ').slice(1).join(' - ').trim() : b;
        if (d) set.add(d);
      });
    }
    allWorkers.forEach(w => {
      if (w.ktx === targetKtx && w.day?.trim()) set.add(w.day.trim());
    });
    return [...set]
      .filter(d => isAdmin || canWriteBlock(d, targetKtx))
      .sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [ktxGroups, allWorkers, targetKtx, isAdmin, canWriteBlock]);

  useEffect(() => {
    if (dayOptions.length > 0 && (!targetDay || !dayOptions.includes(targetDay))) {
      setTargetDay(dayOptions[0]);
    }
  }, [dayOptions, targetDay]);

  const roomOptions = useMemo(() => {
    const set = new Set<string>();
    allWorkers.forEach(w => {
      if (w.ktx === targetKtx && w.day === targetDay && w.phongSo?.trim()) {
        set.add(w.phongSo.trim());
      }
    });
    return [...set].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [allWorkers, targetKtx, targetDay]);

  const currentTargetCount = useMemo(() => {
    if (!targetKtx || !targetDay || !targetRoom.trim()) return 0;
    const normR = normalizePhong(targetRoom.trim());
    const authIds = new Set(authorizedSelected.map(w => w.id));
    return allWorkers.filter(
      w =>
        !authIds.has(w.id) &&
        w.ktx === targetKtx &&
        w.day === targetDay &&
        normalizePhong(w.phongSo) === normR
    ).length;
  }, [allWorkers, authorizedSelected, targetKtx, targetDay, targetRoom]);

  const targetCapacity = useMemo(() => {
    if (!targetKtx || !targetDay || !targetRoom.trim()) return DEFAULT_ROOM_CAPACITY;
    return resolveRoomCapacity(roomCapacities, targetKtx, targetDay, targetRoom.trim(), DEFAULT_ROOM_CAPACITY);
  }, [roomCapacities, targetKtx, targetDay, targetRoom]);

  const projectedCount = currentTargetCount + authorizedSelected.length;
  const targetAuthorized = isAdmin || (targetDay.trim() ? canWriteBlock(targetDay.trim(), targetKtx.trim()) : false);
  const canSubmit =
    authorizedSelected.length > 0 &&
    Boolean(targetKtx.trim() && targetDay.trim() && targetRoom.trim()) &&
    targetAuthorized &&
    !submitting;

  const handleConfirm = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onTransfer({
        ktx: targetKtx.trim(),
        day: targetDay.trim(),
        phongSo: targetRoom.trim(),
        tieuDoanMode,
        tieuDoan: targetTieuDoan.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 fade-in">
      <div className="modal-enter bg-card border border-border rounded-2xl shadow-modal w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-muted/30">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-bdg border border-bdr2 flex items-center justify-center text-lnk">
              <ArrowRightLeft size={17} />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground">Chuyển phòng / Dãy / Tiểu đoàn hàng loạt</h2>
              <p className="text-xs text-muted-foreground">Áp dụng cho {selectedWorkers.length} công nhân đã chọn</p>
            </div>
          </div>
          <button onClick={onClose} disabled={submitting} className="p-2 rounded-lg hover:bg-muted text-muted-foreground">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {skippedCount > 0 && (
            <div className="p-3 rounded-xl tint-wn border border-wn text-xs text-wn">
              Có <strong>{skippedCount}</strong> công nhân thuộc khu vực ngoài phạm vi phụ trách sẽ được bỏ qua. Chỉ chuyển <strong>{authorizedSelected.length}</strong> công nhân hợp lệ.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">KTX đích *</label>
              <select
                value={targetKtx}
                onChange={e => { setTargetKtx(e.target.value); setTargetDay(''); }}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
              >
                {ktxOptions.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-muted-foreground mb-1">Dãy đích *</label>
              {dayOptions.length > 0 ? (
                <select
                  value={targetDay}
                  onChange={e => setTargetDay(e.target.value)}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
                >
                  {dayOptions.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              ) : (
                <input
                  value={targetDay}
                  onChange={e => setTargetDay(e.target.value)}
                  placeholder="VD: Dãy 1"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
                />
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1">Phòng đích * (chọn nhanh hoặc nhập tên phòng)</label>
            <input
              list="bulk-transfer-room-list"
              value={targetRoom}
              onChange={e => setTargetRoom(e.target.value)}
              placeholder="VD: Phòng 1 hoặc 1"
              className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
            />
            <datalist id="bulk-transfer-room-list">
              {roomOptions.map(r => <option key={r} value={r} />)}
            </datalist>
          </div>

          <div>
            <label className="block text-xs font-semibold text-muted-foreground mb-1">Tiểu đoàn</label>
            <div className="grid grid-cols-3 gap-2">
              {([
                { value: 'keep', label: 'Giữ nguyên' },
                { value: 'set', label: 'Gán TĐ mới' },
                { value: 'clear', label: 'Xóa TĐ' },
              ] as const).map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTieuDoanMode(opt.value)}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors ${
                    tieuDoanMode === opt.value
                      ? 'bg-bdg text-lnk border-bdr2'
                      : 'bg-background text-muted-foreground border-border hover:bg-muted/40'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {tieuDoanMode === 'set' && (
              <input
                value={targetTieuDoan}
                onChange={e => setTargetTieuDoan(e.target.value)}
                placeholder="VD: 8, 111, 113..."
                className="mt-2 w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground"
              />
            )}
          </div>

          {targetRoom.trim() && targetDay.trim() && (
            <div className={`p-3 rounded-xl border text-xs space-y-1 ${
              projectedCount > targetCapacity
                ? 'tint-wn border-wn text-wn'
                : 'bg-muted/40 border-border text-muted-foreground'
            }`}>
              <p>
                Phòng đích <strong className="text-foreground">{targetKtx} · {targetDay} · {targetRoom}</strong> hiện có{' '}
                <strong className="text-foreground font-tabular">{currentTargetCount}</strong> người → sau khi chuyển:{' '}
                <strong className="font-tabular">{projectedCount}/{targetCapacity}</strong> người.
              </p>
              {projectedCount > targetCapacity && (
                <p className="font-semibold">⚠ Sẽ vượt định mức giường của phòng ({targetCapacity} người) — hệ thống vẫn cho phép lưu.</p>
              )}
              <p className="opacity-80">Giường cũ của các công nhân được chuyển sẽ tự động được giải phóng.</p>
            </div>
          )}

          {!targetAuthorized && targetDay.trim() && (
            <p className="text-xs text-dgr font-medium">Bạn không có quyền ghi vào {targetKtx} - {targetDay}.</p>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex justify-end gap-2 bg-muted/20">
          <button type="button" onClick={onClose} disabled={submitting} className="btn-secondary text-xs">Hủy</button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canSubmit}
            className="btn-primary text-xs disabled:opacity-50"
          >
            <ArrowRightLeft size={13} />
            {submitting ? 'Đang chuyển...' : `Chuyển ${authorizedSelected.length} công nhân`}
          </button>
        </div>
      </div>
    </div>
  );
}

