'use client';

import React, { useMemo, useState } from 'react';
import {
  X,
  AlertTriangle,
  Copy,
  FileWarning,
  Clock,
  BedDouble,
  Edit2,
  CheckCircle2,
  ShieldCheck,
  Loader2,
  Sparkles,
  Wand2,
  VenusAndMars,
  GitMerge,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Worker } from '@/data/workers';
import { residenceDaysVN } from '@/lib/vnDate';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { analyzeWorkerHygiene, normDigits, type VariantMergeGroup } from './workerHygiene';
export * from './workerHygiene';
import { createClient } from '@/lib/supabase/client';
import { useOperations } from '@/context/OperationsContext';

type HygieneTab =
  | 'dup_cccd'
  | 'overdue_tamtru'
  | 'missing_info'
  | 'dup_phone'
  | 'no_bed'
  | 'gender_mismatch'
  | 'auto_fix';

interface Props {
  workers: Worker[];
  onClose: () => void;
  onEditWorker: (w: Worker) => void;
  onBulkMarkTamTru: (ids: string[]) => Promise<void>;
  onAutoFixed?: (summaryDetail: string) => Promise<void> | void;
  canWriteBlock: (day: string, ktx?: string) => boolean;
  isAdmin: boolean;
}

export default function DataHygieneModal({
  workers,
  onClose,
  onEditWorker,
  onBulkMarkTamTru,
  onAutoFixed,
  canWriteBlock,
  isAdmin,
}: Props) {
  const { policy } = useOperations();
  const overdueDays = policy.tamTruOverdueDays;
  const summary = useMemo(() => analyzeWorkerHygiene(workers, overdueDays), [workers, overdueDays]);
  const [tab, setTab] = useState<HygieneTab>(() => {
    if (summary.dupCccd.length > 0) return 'dup_cccd';
    if (summary.genderMismatches.length > 0) return 'gender_mismatch';
    if (summary.overdueTamTru.length > 0) return 'overdue_tamtru';
    if (summary.autoFixProposals.length > 0 || summary.mergeGroups.length > 0) return 'auto_fix';
    if (summary.missingInfo.length > 0) return 'missing_info';
    if (summary.dupPhone.length > 0) return 'dup_phone';
    return 'no_bed';
  });

  const [markingTamTru, setMarkingTamTru] = useState(false);
  const [applyingAutoFix, setApplyingAutoFix] = useState(false);
  const [mergingKey, setMergingKey] = useState<string | null>(null);
  const [excludedFixIds, setExcludedFixIds] = useState<Set<string>>(new Set());

  const authorizedAutoFix = useMemo(
    () => summary.autoFixProposals.filter(p => isAdmin || canWriteBlock(p.worker.day, p.worker.ktx)),
    [summary.autoFixProposals, isAdmin, canWriteBlock]
  );

  const selectedAutoFix = useMemo(
    () => authorizedAutoFix.filter(p => !excludedFixIds.has(p.worker.id)),
    [authorizedAutoFix, excludedFixIds]
  );

  const tabs: {
    id: HygieneTab;
    label: string;
    count: number;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    tone: string;
  }[] = [
    { id: 'dup_cccd', label: 'Trùng CCCD', count: summary.dupCccd.length, icon: Copy, tone: 'text-dgr' },
    {
      id: 'gender_mismatch',
      label: 'Lệch giới tính',
      count: summary.genderMismatches.length,
      icon: VenusAndMars,
      tone: 'text-dgr',
    },
    { id: 'overdue_tamtru', label: 'Quá hạn tạm trú', count: summary.overdueTamTru.length, icon: Clock, tone: 'text-wn' },
    {
      id: 'auto_fix',
      label: 'Chuẩn hóa & Gộp tên',
      count: authorizedAutoFix.length + summary.mergeGroups.length,
      icon: Wand2,
      tone: 'text-lnk',
    },
    { id: 'missing_info', label: 'Thiếu CCCD/SĐT', count: summary.missingInfo.length, icon: FileWarning, tone: 'text-wn' },
    { id: 'dup_phone', label: 'Trùng SĐT', count: summary.dupPhone.length, icon: AlertTriangle, tone: 'text-wn' },
    { id: 'no_bed', label: 'Chưa gắn giường', count: summary.noBed.length, icon: BedDouble, tone: 'text-lnk' },
  ];

  const activeList = useMemo(() => {
    switch (tab) {
      case 'dup_cccd':
        return summary.dupCccd;
      case 'dup_phone':
        return summary.dupPhone;
      case 'missing_info':
        return summary.missingInfo;
      case 'overdue_tamtru':
        return summary.overdueTamTru;
      case 'no_bed':
        return summary.noBed;
      default:
        return [];
    }
  }, [tab, summary]);

  const authorizedOverdueIds = useMemo(
    () => summary.overdueTamTru.filter(w => isAdmin || canWriteBlock(w.day, w.ktx)).map(w => w.id),
    [summary.overdueTamTru, isAdmin, canWriteBlock]
  );

  const handleMarkAllOverdue = async () => {
    if (authorizedOverdueIds.length === 0) return;
    setMarkingTamTru(true);
    try {
      await onBulkMarkTamTru(authorizedOverdueIds);
    } finally {
      setMarkingTamTru(false);
    }
  };

  const handleApplyAutoFix = async () => {
    if (selectedAutoFix.length === 0) return;
    setApplyingAutoFix(true);
    const supabase = createClient();
    let okCount = 0;
    try {
      for (const prop of selectedAutoFix) {
        const { error } = await supabase
          .from('workers')
          .update(prop.dbPatch)
          .eq('id', prop.worker.id);
        if (!error) okCount++;
      }
      if (okCount > 0) {
        toast.success(`Đã tự động chuẩn hóa định dạng cho ${okCount} hồ sơ công nhân!`);
        await onAutoFixed?.(`Tự động chuẩn hóa định dạng Họ tên/SĐT/CCCD cho ${okCount} công nhân`);
      } else {
        toast.error('Không thể cập nhật chuẩn hóa dữ liệu.');
      }
    } finally {
      setApplyingAutoFix(false);
    }
  };

  const handleMergeVariantGroup = async (group: VariantMergeGroup) => {
    const allowedIds = group.affectedWorkerIds.filter(id => {
      const w = workers.find(x => x.id === id);
      return w ? isAdmin || canWriteBlock(w.day, w.ktx) : false;
    });
    if (allowedIds.length === 0) {
      toast.warning('Bạn không có quyền chỉnh sửa các hồ sơ thuộc nhóm này.');
      return;
    }
    const key = `${group.field}:${group.canonical}`;
    setMergingKey(key);
    const supabase = createClient();
    try {
      const { error } = await supabase
        .from('workers')
        .update({ [group.field]: group.canonical })
        .in('id', allowedIds);
      if (error) {
        toast.error(`Lỗi gộp tên: ${error.message}`);
        return;
      }
      toast.success(`Đã gộp ${allowedIds.length} hồ sơ về đúng tên chuẩn "${group.canonical}"!`);
      await onAutoFixed?.(
        `Gộp chuẩn hóa ${group.fieldLabel} thành "${group.canonical}" cho ${allowedIds.length} công nhân`
      );
    } finally {
      setMergingKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-4xl max-h-[92vh] sm:max-h-[88vh] flex flex-col overflow-hidden sheet-enter-bottom"
        onClick={e => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-bdr2" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 sm:py-4 border-b border-bdr flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-bdg border border-bdr2 flex items-center justify-center text-lnk shrink-0">
              <Sparkles size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-tx truncate">Trung tâm Rà soát &amp; Chuẩn hóa Dữ liệu</h2>
              <p className="text-xs text-mu">
                Phát hiện trùng CCCD/SĐT, lệch giới tính phòng, quá hạn tạm trú &amp; tự động chuẩn hóa hàng loạt
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Category Tabs */}
        <div className="px-4 py-2.5 border-b border-bdr bg-act/40 flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0">
          {tabs.map(t => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer border ${
                  active
                    ? 'bg-surf border-pri2 text-tx shadow-sm'
                    : 'bg-transparent border-transparent text-mu hover:bg-act hover:text-tx'
                }`}
              >
                <Icon size={13} className={t.count > 0 ? t.tone : 'text-mu'} />
                <span>{t.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[11px] font-tabular font-bold ${
                    t.count > 0
                      ? active
                        ? 'bg-pri2/15 text-lnk'
                        : 'bg-act text-tx'
                      : 'bg-act/60 text-mu'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Batch Action Strip for Overdue Tam Tru */}
        {tab === 'overdue_tamtru' && authorizedOverdueIds.length > 0 && (
          <div className="px-5 py-2.5 bg-okbg/25 border-b border-bdr flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span className="text-xs text-tx font-medium">
              Có <strong className="font-tabular text-wn">{authorizedOverdueIds.length}</strong> công nhân quá {overdueDays} ngày chưa đánh dấu Đã ĐK tạm trú trong phạm vi quyền của bạn.
            </span>
            <button
              type="button"
              onClick={handleMarkAllOverdue}
              disabled={markingTamTru}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-ok2 hover:opacity-90 text-ok2-fg text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {markingTamTru ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
              <span>Đánh dấu Đã ĐK tất cả ({authorizedOverdueIds.length})</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-bdr">
          {tab === 'auto_fix' ? (
            <div className="p-4 sm:p-5 space-y-5 divide-y-0">
              {/* Section 1: Merge Typo / Casing Variants */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-mu flex items-center gap-1.5">
                    <GitMerge size={13} className="text-lnk" />
                    Gộp tên Đơn vị / Tổ trưởng bị gõ lệch ({summary.mergeGroups.length})
                  </h3>
                </div>
                {summary.mergeGroups.length === 0 ? (
                  <div className="rounded-xl border border-bdr bg-surf p-3.5 text-xs text-mu flex items-center gap-2">
                    <CheckCircle2 size={14} className="text-ok shrink-0" />
                    <span>Không phát hiện tên Đơn vị hoặc Tổ trưởng bị trùng lặp sai chính tả/chữ hoa.</span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {summary.mergeGroups.map(g => {
                      const key = `${g.field}:${g.canonical}`;
                      const busy = mergingKey === key;
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-bdr2 bg-surf p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="text-xs font-bold text-tx">
                              {g.fieldLabel}: gộp về chuẩn{' '}
                              <span className="text-ok">&ldquo;{g.canonical}&rdquo;</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {g.variants.map(v => (
                                <span
                                  key={v.value}
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                                    v.value === g.canonical
                                      ? 'bg-okbg/30 text-ok border-ok2/40'
                                      : 'tint-wn text-wn border-wn/30'
                                  }`}
                                >
                                  &ldquo;{v.value}&rdquo; ({v.count})
                                </span>
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleMergeVariantGroup(g)}
                            className="px-3 py-1.5 rounded-xl btn-glow-primary text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {busy ? <Loader2 size={12} className="animate-spin" /> : <GitMerge size={12} />}
                            <span>Gộp {g.affectedWorkerIds.length} hồ sơ</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 2: Auto-format Names, Phone, CCCD */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-mu flex items-center gap-1.5">
                    <Wand2 size={13} className="text-lnk" />
                    Chuẩn hóa Viết hoa Họ tên &amp; Định dạng SĐT/CCCD ({selectedAutoFix.length}/{authorizedAutoFix.length})
                  </h3>
                  {authorizedAutoFix.length > 0 && (
                    <button
                      type="button"
                      disabled={applyingAutoFix || selectedAutoFix.length === 0}
                      onClick={handleApplyAutoFix}
                      className="btn-glow-primary px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {applyingAutoFix ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
                      <span>Áp dụng chuẩn hóa ({selectedAutoFix.length})</span>
                    </button>
                  )}
                </div>

                {authorizedAutoFix.length === 0 ? (
                  <div className="rounded-xl border border-bdr bg-surf p-4 text-xs text-mu flex items-center gap-2">
                    <ShieldCheck size={16} className="text-ok shrink-0" />
                    <span>Toàn bộ Họ tên, SĐT và CCCD đều đã đúng chuẩn định dạng!</span>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-bdr overflow-hidden divide-y divide-bdr">
                    {authorizedAutoFix.slice(0, 100).map(prop => {
                      const checked = !excludedFixIds.has(prop.worker.id);
                      return (
                        <label
                          key={prop.worker.id}
                          className="px-3.5 py-2.5 bg-surf hover:bg-act/40 flex items-start gap-2.5 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setExcludedFixIds(prev => {
                                const next = new Set(prev);
                                if (next.has(prop.worker.id)) next.delete(prop.worker.id);
                                else next.add(prop.worker.id);
                                return next;
                              });
                            }}
                            className="mt-0.5 rounded accent-pri2 shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="font-bold text-tx">{prop.worker.hoVaTen}</div>
                            {prop.changes.map(c => (
                              <div key={c.field} className="text-[11px] flex items-center gap-1.5 flex-wrap">
                                <span className="text-mu font-semibold">{c.label}:</span>
                                <span className="line-through text-dgr/85 font-mono">{c.before}</span>
                                <span className="text-mu">→</span>
                                <span className="text-ok font-bold font-mono">{c.after}</span>
                              </div>
                            ))}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : tab === 'gender_mismatch' ? (
            summary.genderMismatches.length === 0 ? (
              <div className="py-14 px-6 text-center space-y-2">
                <ShieldCheck size={36} className="mx-auto text-ok opacity-85" />
                <p className="text-sm font-bold text-tx">Không có công nhân nào ở nhầm phòng khác giới tính!</p>
                <p className="text-xs text-mu">Tất cả các phòng Nam/Nữ đều đồng nhất.</p>
              </div>
            ) : (
              summary.genderMismatches.map(({ worker: w, reason }) => {
                const canEdit = isAdmin || canWriteBlock(w.day, w.ktx);
                return (
                  <div
                    key={`gm-${w.id}`}
                    className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-act/40 transition-colors"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-tx">{w.hoVaTen}</span>
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-act text-tx">
                          {w.gioiTinh || '—'}
                        </span>
                      </div>
                      <div className="text-xs text-mu font-tabular">
                        {[w.ktx, w.day, w.phongSo ? formatRoomDisplay(w.phongSo) : '', w.giuong ? `G.${w.giuong}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      <div className="text-[11px] font-semibold text-dgr">{reason}</div>
                    </div>
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => onEditWorker(w)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-lnk cursor-pointer shrink-0"
                      >
                        <Edit2 size={12} />
                        <span>Điều chuyển</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-mu shrink-0">Ngoài phạm vi</span>
                    )}
                  </div>
                );
              })
            )
          ) : activeList.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2">
              <ShieldCheck size={36} className="mx-auto text-ok opacity-85" />
              <p className="text-sm font-bold text-tx">Dữ liệu mục này hoàn toàn sạch!</p>
              <p className="text-xs text-mu">Không phát hiện hồ sơ bất thường nào trong nhóm đang xem.</p>
            </div>
          ) : (
            activeList.slice(0, 150).map(w => {
              const canEdit = isAdmin || canWriteBlock(w.day, w.ktx);
              const stayDays = residenceDaysVN(w.ngayVaoKTX);
              const missingTags: string[] = [];
              if (normDigits(w.cccd).length < 9) missingTags.push('Thiếu CCCD');
              if (normDigits(w.soDienThoai).length < 9) missingTags.push('Thiếu SĐT');
              if (!(w.ngaySinh || '').trim()) missingTags.push('Thiếu ngày sinh');

              return (
                <div
                  key={`${tab}-${w.id}`}
                  className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-act/40 transition-colors"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-tx truncate">{w.hoVaTen}</span>
                      {w.maNV && (
                        <span className="text-[11px] font-mono text-mu bg-act px-1.5 py-0.5 rounded">
                          {w.maNV}
                        </span>
                      )}
                      {tab === 'overdue_tamtru' && stayDays !== null && (
                        <span className="text-[11px] font-bold text-wn font-tabular">
                          · Ở {stayDays} ngày chưa ĐK
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-mu flex items-center gap-1.5 flex-wrap font-tabular">
                      <span>
                        {[w.ktx, w.day, w.phongSo ? formatRoomDisplay(w.phongSo) : '', w.giuong ? `G.${w.giuong}` : '']
                          .filter(Boolean)
                          .join(' · ') || 'Chưa xếp phòng'}
                      </span>
                      {w.cccd && (
                        <>
                          <span>·</span>
                          <span className={tab === 'dup_cccd' ? 'text-dgr font-mono font-bold' : 'font-mono'}>
                            CCCD: {w.cccd}
                          </span>
                        </>
                      )}
                      {w.soDienThoai && (
                        <>
                          <span>·</span>
                          <span className={tab === 'dup_phone' ? 'text-wn font-bold' : ''}>
                            SĐT: {w.soDienThoai}
                          </span>
                        </>
                      )}
                    </div>
                    {tab === 'missing_info' && missingTags.length > 0 && (
                      <div className="text-[11px] text-wn font-medium">{missingTags.join(' · ')}</div>
                    )}
                  </div>

                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => onEditWorker(w)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-lnk cursor-pointer shrink-0"
                    >
                      <Edit2 size={12} />
                      <span>Sửa ngay</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-mu shrink-0">Ngoài phạm vi</span>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-bdr bg-surf flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs text-mu font-tabular">
            Tổng hồ sơ cần lưu ý: <strong className="text-tx">{summary.totalIssues}</strong>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
