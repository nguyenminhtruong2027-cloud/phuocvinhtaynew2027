'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarRange, ExternalLink } from 'lucide-react';
import type { Worker } from '@/data/workers';
import { forecast, monthlyPlan } from '@/lib/shiftPlan';
import { CraftIconBadge } from '@/components/ui/CraftIcon';

export default function OperationsDesk({
  scope,
  workers,
  capacity,
  designCapacity,
}: {
  scope: string;
  workers: Worker[];
  capacity: number;
  designCapacity?: number;
}) {
  const [incoming, setIncoming] = useState(0);
  const [leaving, setLeaving] = useState(0);
  const [held, setHeld] = useState(0);
  const [months, setMonths] = useState(() =>
    Array.from({ length: 6 }, () => ({ incoming: 0, outgoing: 0 }))
  );

  const result = forecast(capacity, workers.length, incoming, leaving, held);
  const plan = monthlyPlan(capacity, result?.expected ?? NaN, held, months);
  const origin = new Date().toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  const [year, month] = origin.split('-').map(Number);

  const scopeLabel = scope === 'all' ? 'Toàn hệ thống' : scope;
  const hasDesignGap = typeof designCapacity === 'number' && designCapacity > 0 && designCapacity !== capacity;

  return (
    <section className="rounded-2xl surface-elevated p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <CraftIconBadge icon={CalendarRange} tone="blue" size="md" />
          <div className="min-w-0">
            <h3 className="text-base font-bold text-tx tracking-tight">
              Dự Báo Sức Chứa & Kế Hoạch 6 Tháng
            </h3>
            <p className="text-xs text-mu mt-0.5 font-tabular">
              {scopeLabel} · {workers.length.toLocaleString('vi-VN')} đang ở ·{' '}
              <strong className="text-tx">{capacity.toLocaleString('vi-VN')}</strong> chỗ vận hành
              {hasDesignGap ? ` (thiết kế ${designCapacity!.toLocaleString('vi-VN')})` : ''}
            </p>
          </div>
        </div>
        <Link
          href="/worker-management?hub=tam_tru"
          className="inline-flex items-center gap-1 text-xs font-semibold text-lnk hover:underline whitespace-nowrap shrink-0"
        >
          <span>Quản lý tạm trú</span>
          <ExternalLink size={12} />
        </Link>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {(
          [
            { label: 'Sắp vào', value: incoming, onChange: setIncoming },
            { label: 'Sắp ra', value: leaving, onChange: setLeaving },
            { label: 'Giữ / khóa', value: held, onChange: setHeld },
          ] as const
        ).map(field => (
          <label key={field.label} className="block min-w-0 text-xs font-semibold text-mu">
            {field.label}
            <input
              type="number"
              min={0}
              value={field.value || ''}
              placeholder="0"
              onChange={e => field.onChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              className="mt-1 w-full rounded-lg border border-bdr bg-page px-2.5 py-2 text-sm font-mono font-tabular text-tx focus:outline-none focus:border-pri2"
            />
          </label>
        ))}
      </div>

      <div
        role="status"
        className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold flex flex-wrap items-center justify-between gap-2 ${
          !result
            ? 'tint-wn border-wn/40 text-wn'
            : result.balance < 0
              ? 'tint-dgr border-dgr/40 text-dgr'
              : 'bg-okbg/60 border-ok/30 text-ok'
        }`}
      >
        {result ? (
          <>
            <span>
              Dự kiến <strong className="font-mono font-tabular">{result.expected.toLocaleString('vi-VN')}</strong> người
            </span>
            <span className="font-mono font-tabular">
              {result.balance < 0
                ? `Thiếu ${Math.abs(result.balance).toLocaleString('vi-VN')} chỗ`
                : `Còn trống ${result.balance.toLocaleString('vi-VN')} chỗ`}
            </span>
          </>
        ) : (
          <span>Kiểm tra lại số người ra và số chỗ giữ / khóa.</span>
        )}
      </div>

      <div className="rounded-xl border border-bdr bg-page/55 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-tx">Kịch bản 6 tháng tới</p>
          <span className="text-[11px] text-mu">Giả định tạm tính, không lưu CSDL</span>
        </div>
        <div className="grid grid-cols-4 gap-2 text-[11px] font-bold text-mu px-1">
          <span>Tháng</span>
          <span>Dự kiến vào</span>
          <span>Dự kiến ra</span>
          <span className="text-right">Còn chỗ</span>
        </div>
        <div className="space-y-1.5">
          {months.map((row, i) => {
            const period = new Date(year, month + i, 1).toLocaleDateString('vi-VN', {
              month: '2-digit',
              year: 'numeric',
            });
            const point = plan[i];
            return (
              <div key={period} className="grid grid-cols-4 gap-2 items-center text-xs">
                <span className="font-mono font-tabular text-tx px-1">{period}</span>
                <input
                  type="number"
                  min={0}
                  aria-label={`${period} vào`}
                  value={row.incoming || ''}
                  placeholder="0"
                  onChange={e =>
                    setMonths(prev =>
                      prev.map((m, j) =>
                        j === i ? { ...m, incoming: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : m
                      )
                    )
                  }
                  className="w-full rounded-lg border border-bdr bg-surf px-2 py-1.5 text-xs font-mono font-tabular text-tx focus:outline-none focus:border-pri2"
                />
                <input
                  type="number"
                  min={0}
                  aria-label={`${period} ra`}
                  value={row.outgoing || ''}
                  placeholder="0"
                  onChange={e =>
                    setMonths(prev =>
                      prev.map((m, j) =>
                        j === i ? { ...m, outgoing: Math.max(0, Math.floor(Number(e.target.value) || 0)) } : m
                      )
                    )
                  }
                  className="w-full rounded-lg border border-bdr bg-surf px-2 py-1.5 text-xs font-mono font-tabular text-tx focus:outline-none focus:border-pri2"
                />
                <strong
                  className={`text-right font-mono font-tabular ${
                    !point || point.balance < 0 ? 'text-dgr' : 'text-ok'
                  }`}
                >
                  {point
                    ? point.balance < 0
                      ? `Thiếu ${Math.abs(point.balance)}`
                      : point.balance
                    : '—'}
                </strong>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
