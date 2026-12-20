'use client';

import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, HardDrive, Trash2 } from 'lucide-react';
import type { DatabaseStorageTelemetry } from '@/lib/databaseUpgrade';

const MONITORED_LOG_TABLES: Array<{ table: string; label: string }> = [
  { table: 'audit_logs', label: 'Nhật ký thao tác' },
  { table: 'worker_entry_log', label: 'Nhật ký vào/ra' },
  { table: 'gate_activity_logs', label: 'Nhật ký cổng' },
  { table: 'shift_handover_logs', label: 'Sổ giao ca' },
  { table: 'maintenance_tickets', label: 'Phiếu bảo trì' },
];

const FREE_TIER_BYTES = 500 * 1024 * 1024;
const ROW_WARN_THRESHOLD = 10_000;
const ROW_DANGER_THRESHOLD = 25_000;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface LogQuotaAlertCardProps {
  telemetry: DatabaseStorageTelemetry | null;
  onOpenRetention: () => void;
  busy?: boolean;
}

export default function LogQuotaAlertCard({
  telemetry,
  onOpenRetention,
  busy = false,
}: LogQuotaAlertCardProps) {
  const summary = useMemo(() => {
    if (!telemetry) return null;
    const totalPct = Math.min(100, (telemetry.total_bytes / FREE_TIER_BYTES) * 100);
    const items = MONITORED_LOG_TABLES.map(({ table, label }) => {
      const stat = telemetry.tables.find((t) => t.table_name === table);
      const rows = stat?.row_estimate ?? 0;
      const bytes = stat?.total_bytes ?? 0;
      const level: 'ok' | 'warn' | 'danger' =
        rows >= ROW_DANGER_THRESHOLD ? 'danger' : rows >= ROW_WARN_THRESHOLD ? 'warn' : 'ok';
      return { table, label, rows, bytes, level };
    });
    const maxLogLevel = items.some((i) => i.level === 'danger')
      ? 'danger'
      : items.some((i) => i.level === 'warn')
        ? 'warn'
        : 'ok';
    const overallLevel: 'ok' | 'warn' | 'danger' =
      totalPct >= 75 || maxLogLevel === 'danger'
        ? 'danger'
        : totalPct >= 50 || maxLogLevel === 'warn'
          ? 'warn'
          : 'ok';
    return { totalPct, items, overallLevel };
  }, [telemetry]);

  if (!summary) return null;

  const toneBorder =
    summary.overallLevel === 'danger'
      ? 'border-dgr/50 tint-dgr'
      : summary.overallLevel === 'warn'
        ? 'border-wn/50 tint-wn'
        : 'border-bdr bg-surf';

  const toneText =
    summary.overallLevel === 'danger'
      ? 'text-dgr'
      : summary.overallLevel === 'warn'
        ? 'text-wn'
        : 'text-ok';

  return (
    <section className={`rounded-2xl border p-4 space-y-3 ${toneBorder}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          {summary.overallLevel === 'ok' ? (
            <CheckCircle2 size={18} className="text-ok shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle size={18} className={`${toneText} shrink-0 mt-0.5`} />
          )}
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-tx flex items-center gap-2 flex-wrap">
              <span>Giám sát dung lượng nhật ký &amp; hạn mức Free 500 MB</span>
              <span className={`font-mono text-xs tabular-nums ${toneText}`}>
                {summary.totalPct.toFixed(1)}%
              </span>
            </h3>
            <p className="text-[11px] text-mu mt-0.5">
              {summary.overallLevel === 'danger'
                ? 'Dung lượng hoặc số dòng nhật ký đã chạm ngưỡng cao. Nên dọn gọn log cũ ngay để tránh vượt gói miễn phí.'
                : summary.overallLevel === 'warn'
                  ? 'Một số bảng nhật ký đã vượt 10.000 dòng hoặc tổng DB vượt 50%. Nên rà soát và cắt tỉa log định kỳ.'
                  : 'Các bảng nhật ký đang ở ngưỡng an toàn trong hạn mức Supabase Free.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onOpenRetention}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-bold text-tx transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <Trash2 size={13} className={summary.overallLevel === 'ok' ? 'text-lnk' : toneText} />
          <span>Dọn gọn log cũ</span>
        </button>
      </div>

      {/* Progress bar */}
      <div className="w-full h-2 rounded-full bg-bdr/70 overflow-hidden" aria-hidden="true">
        <div
          className={`h-full transition-all ${
            summary.overallLevel === 'danger'
              ? 'bg-dgr'
              : summary.overallLevel === 'warn'
                ? 'bg-wn'
                : 'bg-ok2'
          }`}
          style={{ width: `${Math.max(summary.totalPct, 1)}%` }}
        />
      </div>

      {/* Per-table row breakdown */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        {summary.items.map((item) => (
          <div
            key={item.table}
            className="rounded-xl border border-bdr bg-surf/85 px-3 py-2 flex flex-col gap-0.5 min-w-0"
          >
            <div className="flex items-center justify-between gap-1 text-[11px] text-mu">
              <span className="truncate">{item.label}</span>
              <HardDrive size={11} className="shrink-0 opacity-70" />
            </div>
            <div
              className={`text-sm font-bold font-mono tabular-nums ${
                item.level === 'danger'
                  ? 'text-dgr'
                  : item.level === 'warn'
                    ? 'text-wn'
                    : 'text-tx'
              }`}
            >
              {item.rows.toLocaleString('vi-VN')} dòng
            </div>
            <div className="text-[10px] text-mu font-mono tabular-nums">
              {formatBytes(item.bytes)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
