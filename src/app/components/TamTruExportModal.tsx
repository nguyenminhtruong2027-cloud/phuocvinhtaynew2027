'use client';

import React, { useMemo, useState } from 'react';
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
  exportTamTruDeclaration,
  filterWorkersForTamTru,
  summarizeTamTruValidation,
} from '@/lib/tamTruExport';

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

const SCOPES: Array<{
  id: TamTruExportScope;
  label: string;
  desc: string;
  tone: 'warning' | 'danger' | 'info' | 'neutral';
}> = [
  {
    id: 'unregistered',
    label: 'Chưa đăng ký tạm trú',
    desc: 'Tất cả công nhân đang lưu trú nhưng chưa hoàn tất khai báo tạm trú',
    tone: 'warning',
  },
  {
    id: 'overdue',
    label: 'Quá hạn tạm trú (> 7 ngày)',
    desc: 'Ưu tiên nộp gấp cho Công an xã các trường hợp vào KTX quá 7 ngày chưa ĐK',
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

export default function TamTruExportModal({ workers, ktxFilter, onClose }: Props) {
  const [template, setTemplate] = useState<TamTruExportTemplate>('ct01');
  const [scope, setScope] = useState<TamTruExportScope>('unregistered');

  const scopedLists = useMemo(() => {
    return {
      unregistered: filterWorkersForTamTru(workers, 'unregistered', ktxFilter),
      overdue: filterWorkersForTamTru(workers, 'overdue', ktxFilter),
      expiring: filterWorkersForTamTru(workers, 'expiring', ktxFilter),
      today: filterWorkersForTamTru(workers, 'today', ktxFilter),
      all: filterWorkersForTamTru(workers, 'all', ktxFilter),
    };
  }, [workers, ktxFilter]);

  const selectedList = scopedLists[scope];
  const selectedCount = selectedList.length;

  const validation = useMemo(
    () => summarizeTamTruValidation(selectedList, template),
    [selectedList, template]
  );

  const handleExport = () => {
    const res = exportTamTruDeclaration(workers, scope, ktxFilter, template);
    if (!res.ok) {
      toast.warning('Không có công nhân nào phù hợp trong nhóm đã chọn để xuất file.');
      return;
    }
    toast.success(
      `Đã xuất ${template === 'asm' ? 'Mẫu ASM/DVC' : 'Mẫu CT01 đầy đủ'} (${res.count} công nhân).`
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
                    onClick={() => setTemplate(t.id)}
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
              {SCOPES.map(item => {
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
