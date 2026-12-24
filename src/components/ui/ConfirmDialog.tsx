'use client';

import React, { useEffect, useState, useRef } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';

export interface ConfirmDialogOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'default';
}

type QueueItem = {
  id: number;
  options: ConfirmDialogOptions;
  resolve: (value: boolean) => void;
};

let nextId = 1;
const queue: QueueItem[] = [];
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

/**
 * Hiển thị hộp thoại xác nhận nội bộ (an toàn trong iframe / mobile / webview).
 * Thay thế hoàn toàn hộp thoại xác nhận mặc định của trình duyệt và trả về Promise<boolean>.
 */
export function confirmDialog(input: string | ConfirmDialogOptions): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const options: ConfirmDialogOptions =
    typeof input === 'string'
      ? {
          message: input,
          tone: /xóa|xoá|hủy|huỷ|gỡ|thu hồi|không thể hoàn tác|rời khỏi/i.test(input)
            ? 'danger'
            : /cảnh báo|khóa|lưu ý|ghi đè|trùng|chưa/i.test(input)
            ? 'warning'
            : 'default',
        }
      : input;

  return new Promise<boolean>((resolve) => {
    queue.push({ id: nextId++, options, resolve });
    notify();
  });
}

function settleCurrent(result: boolean) {
  const item = queue.shift();
  if (item) item.resolve(result);
  notify();
}

export function ConfirmDialogHost() {
  const [current, setCurrent] = useState<QueueItem | null>(() => queue[0] ?? null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const sync = () => setCurrent(queue[0] ?? null);
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  useEffect(() => {
    if (!current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        settleCurrent(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const raf = window.requestAnimationFrame(() => confirmBtnRef.current?.focus());
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.cancelAnimationFrame(raf);
    };
  }, [current]);

  if (!current) return null;

  const { title, message, confirmLabel, cancelLabel, tone = 'default' } = current.options;
  const resolvedTitle =
    title ||
    (tone === 'danger'
      ? 'Xác nhận thao tác'
      : tone === 'warning'
      ? 'Lưu ý trước khi thực hiện'
      : 'Xác nhận');
  const resolvedConfirm = confirmLabel || (tone === 'danger' ? 'Đồng ý thực hiện' : 'Xác nhận');
  const resolvedCancel = cancelLabel || 'Hủy bỏ';

  const confirmBtnClass =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white focus-visible:ring-rose-500'
      : tone === 'warning'
      ? 'bg-amber-600 hover:bg-amber-700 text-white focus-visible:ring-amber-500'
      : 'bg-pri hover:bg-pri/90 text-white focus-visible:ring-pri';

  const iconBoxClass =
    tone === 'danger'
      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/25'
      : tone === 'warning'
      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/25'
      : 'bg-pri/15 text-lnk border-pri/25';

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`confirm-title-${current.id}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) settleCurrent(false);
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-bdr bg-surf text-tx shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start gap-3 p-5 pb-4">
          <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconBoxClass}`}>
            {tone === 'default' ? <HelpCircle className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
          </div>
          <div className="flex-1 min-w-0">
            <h3 id={`confirm-title-${current.id}`} className="text-base font-bold leading-snug text-tx">
              {resolvedTitle}
            </h3>
            <p className="mt-2 text-sm text-mu whitespace-pre-line leading-relaxed break-words">
              {message}
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng hộp thoại"
            onClick={() => settleCurrent(false)}
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-act/40 border-t border-bdr">
          <button
            type="button"
            onClick={() => settleCurrent(false)}
            className="px-4 py-2 rounded-xl border border-bdr bg-surf text-sm font-semibold text-tx hover:bg-act transition-colors cursor-pointer"
          >
            {resolvedCancel}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => settleCurrent(true)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 cursor-pointer ${confirmBtnClass}`}
          >
            {resolvedConfirm}
          </button>
        </div>
      </div>
    </div>
  );
}
