'use client';
import React, { useState } from 'react';
import { Worker } from '@/data/workers';
import { AlertTriangle, ArrowRightLeft, Briefcase, Home, Trash2, X } from 'lucide-react';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { departureIssue, DEPARTURE_RETENTION_DAYS, type DepartureReason } from '@/lib/departedWorkers';
import { getVNDateString } from '@/lib/vnDate';

export interface DepartureConfirmPayload {
  reason: DepartureReason;
  note: string;
  departedDate: string;
  archiveForRestore: boolean;
}

interface Props {
  target: Worker | Worker[];
  onConfirm: (payload: DepartureConfirmPayload) => void | Promise<void>;
  onClose: () => void;
}

const REASON_OPTIONS: Array<{
  id: DepartureReason;
  label: string;
  desc: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'nghi_viec', label: 'Nghỉ việc', desc: 'Chấm dứt làm việc, trả giường KTX', icon: Briefcase },
  { id: 'dieu_chuyen', label: 'Điều chuyển', desc: 'Chuyển công trường / đơn vị / KTX khác', icon: ArrowRightLeft },
  { id: 'ra_ngoai_o', label: 'Chuyển ra ngoài ở', desc: 'Còn làm việc nhưng tự thuê trọ ngoài', icon: Home },
];

export default function DeleteConfirmModal({ target, onConfirm, onClose }: Props) {
  const isBulk = Array.isArray(target);
  const count = isBulk ? target.length : 1;
  const name = !isBulk ? (target as Worker).hoVaTen : '';

  const [reason, setReason] = useState<DepartureReason | null>(null);
  const [departedDate, setDepartedDate] = useState<string>(() => getVNDateString());
  const [note, setNote] = useState('');
  const [archiveForRestore, setArchiveForRestore] = useState(true);
  const [saving, setSaving] = useState(false);
  const issue = departureIssue(archiveForRestore,reason,departedDate,note,getVNDateString());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-scrim fade-in" onClick={onClose}>
      <div
        onClick={e => e.stopPropagation()}
        className="surface-elevated rounded-2xl shadow-2xl w-full max-w-lg border border-bdr2 overflow-hidden modal-enter"
      >
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <CraftIconBadge
                icon={archiveForRestore ? ArrowRightLeft : AlertTriangle}
                tone={archiveForRestore ? 'amber' : 'rose'}
                size="md"
                interactive={false}
              />
              <div>
                <h3 className="text-base font-extrabold text-tx">
                  {isBulk ? `Chuyển ra / Xóa ${count} công nhân` : `Chuyển ra khỏi danh sách chính`}
                </h3>
                <p className="text-xs text-mu mt-0.5 leading-relaxed">
                  {isBulk
                    ? `Áp dụng cho ${count} công nhân đã chọn. Giường đang ở sẽ tự động được giải phóng.`
                    : `Công nhân "${name}" sẽ trả giường và chuyển sang mục Điều chuyển · Nghỉ việc.`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors shrink-0 cursor-pointer"
              aria-label="Đóng"
            >
              <X size={16} />
            </button>
          </div>

          {archiveForRestore && <div className="space-y-2">
            <p className="text-xs font-bold text-tx">Chọn lý do chuyển ra</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {REASON_OPTIONS.map(opt => {
                const Icon = opt.icon;
                const active = reason === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReason(opt.id)}
                    className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'border-pri bg-pri/10 text-tx'
                        : 'border-bdr bg-surf hover:bg-act/60 text-mu hover:text-tx'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Icon size={14} className={active ? 'text-pri2' : 'text-ic'} />
                      <span className="text-xs font-bold truncate">{opt.label}</span>
                    </div>
                    <p className="text-[11px] text-mu mt-1 leading-snug">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-mu mb-1">Ngày chuyển ra</label>
              <input
                type="date"
                disabled={!archiveForRestore}
                max={getVNDateString()}
                value={departedDate}
                onChange={e => setDepartedDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surf border border-bdr2 text-xs text-tx font-tabular focus:outline-none focus:border-pri"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-mu mb-1">{archiveForRestore ? 'Ghi chú (tùy chọn)' : 'Lý do xóa (bắt buộc)'}</label>
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="VD: Chuyển sang công trình mới..."
                className="w-full px-3 py-2 rounded-xl bg-surf border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri"
              />
            </div>
          </div>

          {/* 60-day soft archive toggle */}
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-act/60 border border-bdr cursor-pointer">
            <input
              type="checkbox"
              checked={archiveForRestore}
              onChange={e => setArchiveForRestore(e.target.checked)}
              className="mt-0.5 rounded border-bdr2 text-pri focus:ring-pri"
            />
            <div className="text-xs leading-relaxed">
              <span className="font-bold text-tx">
                Lưu hồ sơ {DEPARTURE_RETENTION_DAYS} ngày tại mục &ldquo;Điều chuyển · Nghỉ việc&rdquo;
              </span>
              <p className="text-[11px] text-mu mt-0.5">
                Khuyên dùng: Có thể khôi phục 1 chạm nếu công nhân quay lại làm hoặc thao tác nhầm.
              </p>
            </div>
          </label>

          {issue && <p role="status" className="text-xs text-wn">{issue}</p>}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-bdr">
            <button type="button" onClick={onClose} className="btn-secondary text-xs sm:text-sm cursor-pointer">
              Hủy
            </button>
            <button
              type="button"
              disabled={!!issue || saving}
              onClick={async () => {
                if (saving || issue) return;
                setSaving(true);
                try {
                  await onConfirm({reason:archiveForRestore && reason ? reason : 'khac',note:note.trim(),departedDate,archiveForRestore});
                } finally { setSaving(false); }
              }}
              className={`text-xs sm:text-sm shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                archiveForRestore ? 'btn-primary' : 'btn-danger'
              }`}
            >
              {archiveForRestore ? <ArrowRightLeft size={14} /> : <Trash2 size={14} />}
              <span>
                {archiveForRestore
                  ? isBulk
                    ? `Chuyển ra ${count} người`
                    : 'Xác nhận chuyển ra'
                  : isBulk
                  ? `Xóa hẳn ${count} hồ sơ`
                  : 'Xóa hẳn hồ sơ'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}