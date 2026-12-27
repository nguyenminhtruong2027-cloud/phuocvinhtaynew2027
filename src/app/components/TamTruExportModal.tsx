'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Clock,
  FileBadge2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Worker } from '@/data/workers';
import {
  TamTruExportScope,
  TamTruExportTemplate,
  DEFAULT_TAM_TRU_SIGNATURES,
  buildTamTruDocumentTitle,
  exportTamTruDeclaration,
  filterWorkersForTamTru,
  inferDefaultTamTruDocMeta,
  summarizeTamTruValidation,
} from '@/lib/tamTruExport';
import { useOperations } from '@/context/OperationsContext';

interface Props {
  workers: Worker[];
  ktxFilter?: string;
  onClose: () => void;
}

const TEMPLATES: Array<{
  id: TamTruExportTemplate;
  title: string;
  subtitle: string;
  columnsHint: string;
}> = [
  {
    id: 'ct01',
    title: 'Mẫu nộp Công an xã / Mẫu CT01 (Đầy đủ)',
    subtitle: 'Đủ 31 cột pháp lý: Ngày cấp, Hạn CCCD, Nơi cấp, Dân tộc, Quốc tịch, Quê quán, Thường trú, Mã hồ sơ DVC',
    columnsHint: 'Phù hợp in trình ký, lưu sổ quản lý và khai tờ khai CT01',
  },
  {
    id: 'asm',
    title: 'Mẫu Import Phần mềm Lưu trú (ASM / Cổng DVC)',
    subtitle: 'Đúng 14 cột chuẩn import thẳng: Họ tên, Ngày sinh, GT, CCCD, Ngày cấp, Dân tộc, Quốc tịch, SĐT, Thường trú, Từ-Đến ngày, Lý do, Phòng',
    columnsHint: 'Phù hợp tải lên nhanh Cổng Dịch vụ công Cư trú / phần mềm ASM',
  },
];

function buildScopes(overdueDays: number): Array<{
  id: TamTruExportScope;
  label: string;
  desc: string;
  tone: 'warning' | 'danger' | 'info' | 'neutral';
}> {
  return [
    {
      id: 'unregistered',
      label: 'Chưa đăng ký tạm trú',
      desc: 'Tất cả công nhân đang lưu trú nhưng chưa hoàn tất khai báo tạm trú',
      tone: 'warning',
    },
    {
      id: 'overdue',
      label: `Quá hạn tạm trú (> ${overdueDays} ngày)`,
      desc: `Ưu tiên nộp gấp cho Công an xã các trường hợp vào KTX quá ${overdueDays} ngày chưa ĐK`,
      tone: 'danger',
    },
    {
      id: 'expiring',
      label: 'Hết hạn / Sắp hết hạn tạm trú (≤ 15 ngày)',
      desc: 'Danh sách công nhân đã ĐK nhưng sắp đến hạn gia hạn tạm trú',
      tone: 'danger',
    },
    {
      id: 'today',
      label: 'Công nhân vào mới hôm nay',
      desc: 'Danh sách tiếp nhận trong ngày để khai báo lưu trú / tạm trú định kỳ hàng ngày',
      tone: 'info',
    },
    {
      id: 'all',
      label: 'Toàn bộ công nhân đang lưu trú',
      desc: 'Xuất đầy đủ danh sách nhân khẩu lưu trú hiện tại để đối chiếu định kỳ',
      tone: 'neutral',
    },
  ];
}

export default function TamTruExportModal({ workers, ktxFilter, onClose }: Props) {
  const { policy } = useOperations();
  const overdueDays = policy.tamTruOverdueDays;
  const scopes = useMemo(() => buildScopes(overdueDays), [overdueDays]);
  const [template, setTemplate] = useState<TamTruExportTemplate>('ct01');
  const [scope, setScope] = useState<TamTruExportScope>('unregistered');

  const scopedLists = useMemo(() => {
    return {
      unregistered: filterWorkersForTamTru(workers, 'unregistered', ktxFilter, overdueDays),
      overdue: filterWorkersForTamTru(workers, 'overdue', ktxFilter, overdueDays),
      expiring: filterWorkersForTamTru(workers, 'expiring', ktxFilter, overdueDays),
      today: filterWorkersForTamTru(workers, 'today', ktxFilter, overdueDays),
      all: filterWorkersForTamTru(workers, 'all', ktxFilter, overdueDays),
    };
  }, [workers, ktxFilter, overdueDays]);

  const selectedList = scopedLists[scope];
  const selectedCount = selectedList.length;

  const defaultDocMeta = useMemo(
    () => inferDefaultTamTruDocMeta(selectedList, ktxFilter),
    [selectedList, ktxFilter]
  );
  const [includeFormalHeader, setIncludeFormalHeader] = useState(true);
  const [fromDate, setFromDate] = useState(() => inferDefaultTamTruDocMeta(workers, ktxFilter).fromDate);
  const [toDate, setToDate] = useState(() => inferDefaultTamTruDocMeta(workers, ktxFilter).toDate);
  const [stayLocation, setStayLocation] = useState(() => inferDefaultTamTruDocMeta(workers, ktxFilter).location);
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

  const handleSelectTemplate = (next: TamTruExportTemplate) => {
    setTemplate(next);
    // Default ON for CT01 submission sheet, OFF for ASM software import (still toggleable)
    setIncludeFormalHeader(next !== 'asm');
  };

  const validation = useMemo(
    () => summarizeTamTruValidation(selectedList, template),
    [selectedList, template]
  );

  const handleExport = async () => {
    if(fromDate && toDate && fromDate>toDate){toast.error('Ngày kết thúc phải từ ngày bắt đầu trở đi.');return;}
    const res = await exportTamTruDeclaration(workers, scope, ktxFilter, template, {
      includeFormalHeader,
      fromDate,
      toDate,
      location: stayLocation,
      customTitle,
    });
    if (!res.ok) {
      if (res.count === 0) toast.warning('Không có công nhân nào phù hợp trong nhóm đã chọn để xuất file.');
      return;
    }
    toast.success(
      `Đã xuất ${template === 'asm' ? 'Mẫu ASM/DVC' : 'Mẫu CT01 đầy đủ'} (${res.count} công nhân). Chưa xác nhận đã nộp hoặc hoàn tất tạm trú.`
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim p-4 fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92vh] flex flex-col rounded-2xl bg-surf border border-bdr2 shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-bdr bg-side shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-okbg text-ok border border-ok2/30 flex items-center justify-center shrink-0">
              <FileSpreadsheet size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-tx truncate">
                Xuất danh sách Khai báo Tạm trú (CT01 &amp; ASM)
              </h3>
              <p className="text-xs text-mu mt-0.5">
                Chuẩn hóa pháp lý Luật Cư trú · Tự kiểm tra trường thiếu trước khi xuất
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto scrollbar-thin flex-1">
          {/* Step 1: Choose Export Template */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-mu flex items-center gap-1.5">
              <FileBadge2 size={13} className="text-pri2" />
              1. Chọn mẫu biểu Excel
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {TEMPLATES.map(t => {
                const active = template === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectTemplate(t.id)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer space-y-1 ${
                      active
                        ? 'bg-bdg border-pri2'
                        : 'bg-page border-bdr hover:bg-act/60'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-tx">
                      {active && <CheckCircle2 size={14} className="text-lnk shrink-0" />}
                      <span>{t.title}</span>
                    </div>
                    <p className="text-[11px] text-mu leading-snug">{t.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Choose Worker Scope */}
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-mu flex items-center gap-1.5">
              <Clock size={13} className="text-pri2" />
              2. Chọn nhóm công nhân cần xuất
            </p>
            <div className="space-y-2">
              {scopes.map(item => {
                const active = scope === item.id;
                const c = scopedLists[item.id].length;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setScope(item.id)}
                    className={`w-full p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                      active
                        ? 'bg-bdg border-pri2'
                        : 'bg-page border-bdr hover:bg-act/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-tx">
                        {active ? (
                          <CheckCircle2 size={14} className="text-lnk shrink-0" />
                        ) : item.tone === 'danger' && c > 0 ? (
                          <AlertTriangle size={14} className="text-dgr shrink-0" />
                        ) : null}
                        <span>{item.label}</span>
                      </div>
                      <p className="text-[11px] text-mu mt-0.5">{item.desc}</p>
                    </div>
                    <span
                      className={`font-mono tabular-nums text-sm font-extrabold shrink-0 ${
                        item.tone === 'danger' && c > 0
                          ? 'text-dgr'
                          : item.tone === 'warning' && c > 0
                          ? 'text-wn'
                          : 'text-tx'
                      }`}
                    >
                      {c.toLocaleString('vi-VN')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 3: Formal Header Title & 3-Party Signature Block */}
          <div className="rounded-xl border border-bdr2 bg-page p-3 space-y-2.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-xs font-bold text-tx">
                3. Tiêu đề biểu mẫu &amp; Khung chữ ký (Công an xã · Ban chỉ huy · BQL KTX)
              </span>
              <input
                type="checkbox"
                checked={includeFormalHeader}
                onChange={e => setIncludeFormalHeader(e.target.checked)}
                className="accent-primary w-4 h-4 cursor-pointer shrink-0"
              />
            </label>

            {includeFormalHeader ? (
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
                    <label className="block text-[10px] font-semibold text-mu mb-0.5">Đến ngày (tùy chọn)</label>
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
            ) : (
              <p className="text-[11px] text-mu">
                Đang tắt tiêu đề &amp; chữ ký để giữ dòng 1 là tên cột (phù hợp import thẳng vào phần mềm ASM / Cổng DVC).
              </p>
            )}
          </div>

          {/* Pre-export Legal Data Completeness Banner */}
          {selectedCount > 0 && (
            <div
              className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                validation.missingCount === 0 && validation.cccdExpiredCount === 0
                  ? 'bg-okbg/50 border-ok2/30 text-ok'
                  : 'tint-wn border-wn/40 text-wn'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-bold">
                <span className="flex items-center gap-1.5">
                  {validation.missingCount === 0 && validation.cccdExpiredCount === 0 ? (
                    <ShieldCheck size={14} className="shrink-0" />
                  ) : (
                    <AlertTriangle size={14} className="shrink-0" />
                  )}
                  Kiểm tra đủ trường pháp lý ({template === 'asm' ? 'ASM/DVC' : 'CT01'})
                </span>
                <span className="font-mono tabular-nums">
                  Đạt chuẩn: {validation.readyCount}/{validation.total}
                </span>
              </div>

              {validation.missingCount > 0 && (
                <div className="text-[11px] text-tx/90 leading-relaxed">
                  <strong>{validation.missingCount}</strong> hồ sơ còn thiếu trường bắt buộc:{' '}
                  {validation.topMissingFields
                    .slice(0, 4)
                    .map(f => `${f.field} (${f.count})`)
                    .join(' · ')}
                  . File vẫn xuất đầy đủ để bạn bổ sung trực tiếp trên Excel hoặc cập nhật trong hồ sơ công nhân.
                </div>
              )}

              {validation.cccdExpiredCount > 0 && (
                <div className="text-[11px] font-semibold text-dgr">
                  ⚠ Có {validation.cccdExpiredCount} công nhân có CCCD đã hết hạn sử dụng.
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-bdr bg-side flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-mu tabular-nums">
            Số dòng xuất: <strong className="text-tx">{selectedCount}</strong> công nhân
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-act border border-bdr text-xs font-semibold text-mu hover:text-tx cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              <span>Xuất {template === 'asm' ? 'Mẫu ASM' : 'Mẫu CT01'} (.xlsx)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
