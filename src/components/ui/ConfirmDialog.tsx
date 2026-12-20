'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  tone = 'primary',
  loading = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onClose]);

  if (!open) return null;

  const iconWrap =
    tone === 'danger'
      ? 'tint-dgr border-dgr/40 text-dgr'
      : tone === 'warning'
        ? 'tint-wn border-wn/40 text-wn'
        : 'bg-pri/10 border-pri2/30 text-lnk';

  const confirmBtn =
    tone === 'danger'
      ? 'bg-dgr hover:opacity-90 text-white'
      : tone === 'warning'
        ? 'bg-wn hover:opacity-90 text-white'
        : 'bg-pri hover:opacity-90 text-white';

  const Icon = tone === 'danger' ? AlertTriangle : tone === 'warning' ? AlertTriangle : Info;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={() => {
        if (!loading) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-bdr2 bg-surf shadow-2xl p-5 space-y-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconWrap}`}>
              <Icon size={18} />
            </div>
            <div className="min-w-0 space-y-1">
              <h3 id="confirm-dialog-title" className="text-sm sm:text-base font-bold text-tx leading-snug">
                {title}
              </h3>
              {description && (
                <p className="text-xs text-mu leading-relaxed">{description}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            aria-label="Đóng hộp thoại xác nhận"
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx transition-colors cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              if (!loading) void onConfirm();
            }}
            className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-opacity cursor-pointer disabled:opacity-60 ${confirmBtn}`}
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
