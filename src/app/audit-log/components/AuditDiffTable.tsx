'use client';

import React, { useMemo } from 'react';
import { ArrowLeftRight, ArrowRight } from 'lucide-react';
import type { ParsedAuditDetail } from '@/lib/auditParser';

interface AuditDiffTableProps {
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  entityType?: string | null;
  entityId?: string | null;
  legacyDiff?: ParsedAuditDetail['beforeAfter'];
}

const FIELD_LABELS: Record<string, string> = {
  ho_va_ten: 'Họ và tên',
  ma_nv: 'Mã nhân viên',
  cccd: 'Số CCCD',
  ktx: 'Khu KTX',
  day: 'Dãy',
  day_nha: 'Dãy nhà',
  phong_so: 'Số phòng',
  giuong: 'Giường',
  don_vi: 'Đơn vị',
  so_dien_thoai: 'Số điện thoại',
  trang_thai: 'Trạng thái',
  status: 'Trạng thái',
  role: 'Vai trò',
  allowed_blocks: 'Phạm vi phụ trách',
  assigned_to: 'Người phụ trách',
  priority: 'Mức ưu tiên',
  key: 'Khóa cấu hình',
  value: 'Giá trị',
  version: 'Phiên bản',
  note: 'Ghi chú',
  ghi_chu: 'Ghi chú',
  reason: 'Lý do',
  ly_do: 'Lý do',
  so_cho: 'Sức chứa',
  so_bo_giuong: 'Số bộ giường',
  room_label: 'Nhãn phòng',
  tam_tru: 'Tạm trú',
};

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  try {
    const raw = JSON.stringify(value);
    return raw.length > 140 ? `${raw.slice(0, 140)}…` : raw;
  } catch {
    return String(value);
  }
}

export default function AuditDiffTable({
  beforeData,
  afterData,
  entityType,
  entityId,
  legacyDiff,
}: AuditDiffTableProps) {
  const rows = useMemo(() => {
    const hasBefore = Boolean(beforeData && typeof beforeData === 'object');
    const hasAfter = Boolean(afterData && typeof afterData === 'object');
    if (!hasBefore && !hasAfter) return [];

    const keys = Array.from(
      new Set([
        ...Object.keys(beforeData || {}),
        ...Object.keys(afterData || {}),
      ])
    ).filter((k) => k !== 'updated_at');

    return keys
      .map((key) => {
        const beforeVal = formatValue(beforeData?.[key]);
        const afterVal = formatValue(afterData?.[key]);
        return {
          key,
          label: FIELD_LABELS[key] || key,
          beforeVal,
          afterVal,
          changed: beforeVal !== afterVal,
        };
      })
      .filter((row) => row.changed || keys.length <= 6);
  }, [beforeData, afterData]);

  if (rows.length > 0) {
    return (
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-xs font-semibold text-mu">
            Thay đổi dữ liệu ({rows.filter((r) => r.changed).length || rows.length} trường)
          </h3>
          {(entityType || entityId) && (
            <span className="text-[11px] font-mono text-mu truncate max-w-[60%]">
              {[entityType, entityId].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        <div className="rounded-xl border border-bdr overflow-hidden bg-surf">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-act/60 border-b border-bdr text-mu">
                <th className="text-left font-semibold px-3 py-2 w-[30%]">Trường</th>
                <th className="text-left font-semibold px-3 py-2 w-[35%]">Trước</th>
                <th className="text-left font-semibold px-3 py-2 w-[35%]">Sau</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bdr">
              {rows.map((row) => (
                <tr key={row.key} className={row.changed ? 'bg-surf' : 'bg-act/20 opacity-75'}>
                  <td className="px-3 py-2 font-medium text-tx align-top break-words">{row.label}</td>
                  <td className="px-3 py-2 text-mu align-top break-words">
                    <span className={row.changed && row.beforeVal !== '—' ? 'line-through decoration-dgr/60' : ''}>
                      {row.beforeVal}
                    </span>
                  </td>
                  <td className="px-3 py-2 align-top break-words">
                    <span className={row.changed ? 'font-semibold text-ok' : 'text-tx'}>
                      {row.afterVal}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  if (!legacyDiff) return null;

  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold text-mu">
        {legacyDiff.isSwap ? 'Hoán đổi vị trí' : 'Thay đổi (Trước → Sau)'}
      </h3>
      <div className="rounded-xl border border-bdr bg-act/30 p-3.5 grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-2.5">
        <div className="rounded-lg bg-surf border border-bdr p-2.5">
          <p className="text-[11px] font-medium text-mu mb-0.5">
            {legacyDiff.isSwap ? 'Vị trí A' : 'Trước'}
          </p>
          <p className="text-xs font-semibold text-tx break-words">{legacyDiff.before}</p>
        </div>
        <div className="flex justify-center text-lnk">
          {legacyDiff.isSwap ? <ArrowLeftRight size={16} /> : <ArrowRight size={16} />}
        </div>
        <div className="rounded-lg bg-surf border border-bdr2 p-2.5">
          <p className="text-[11px] font-medium text-lnk mb-0.5">
            {legacyDiff.isSwap ? 'Vị trí B' : 'Sau'}
          </p>
          <p className="text-xs font-semibold text-tx break-words">{legacyDiff.after}</p>
        </div>
      </div>
    </section>
  );
}
