'use client';
import React, { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getVNDateString } from '@/lib/vnDate';
type Summary = {
  snapshot_date: string;
  total_workers: number;
  total_capacity: number;
  vacant_beds: number;
  checkins_count: number;
  checkouts_count: number;
  open_tickets: number;
  captured_at: string;
};
export default function DailyArchive({ scope }: { scope: string }) {
  const [date, setDate] = useState(getVNDateString()),
    [period, setPeriod] = useState(7);
  const [rows, setRows] = useState<Summary[]>([]),
    [notice, setNotice] = useState(''),
    [loading, setLoading] = useState(false);
  const area = scope === 'all' ? 'Tất cả KTX' : scope;
  async function load() {
    if (!date || loading) return;
    setLoading(true);
    setRows([]);
    setNotice('');
    try {
      const start = new Date(date + 'T00:00:00Z');
      start.setUTCDate(start.getUTCDate() - period + 1);
      const { data, error } = await createClient()
        .from('daily_occupancy_snapshots')
        .select(
          'snapshot_date,total_workers,total_capacity,vacant_beds,checkins_count,checkouts_count,open_tickets,captured_at',
        )
        .eq('ktx', area)
        .gte('snapshot_date', start.toISOString().slice(0, 10))
        .lte('snapshot_date', date)
        .order('snapshot_date', { ascending: false });
      if (error || !data) throw new Error();
      setRows(data);
      setNotice(
        data.length === period
          ? 'Đủ số ngày trong kỳ.'
          : 'Có ' + data.length + '/' + period + ' ngày đã chốt. Ngày thiếu không được tính là 0.',
      );
    } catch {
      setNotice('Chưa thể tải báo cáo đã chốt. Kiểm tra quyền hoặc kết nối.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <details className="rounded-xl border border-bdr bg-surf p-3 text-sm text-tx">
      <summary className="cursor-pointer font-bold">Tra cứu số liệu đã chốt · {area}</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label>
          Đến ngày{' '}
          <input
            className="rounded-lg border border-bdr bg-page p-2"
            type="date"
            max={getVNDateString()}
            disabled={loading}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setRows([]);
              setNotice('');
            }}
          />
        </label>
        <select
          className="rounded-lg border border-bdr bg-page p-2"
          aria-label="Số ngày báo cáo"
          disabled={loading}
          value={period}
          onChange={(e) => {
            setPeriod(Number(e.target.value));
            setRows([]);
            setNotice('');
          }}
        >
          {[1, 7, 30].map((n) => (
            <option key={n} value={n}>
              {n} ngày
            </option>
          ))}
        </select>
        <button
          className="rounded-lg bg-pri px-4 py-2 font-bold text-primary-foreground"
          type="button"
          onClick={load}
          disabled={loading || !date || date > getVNDateString()}
        >
          {loading ? 'Đang tải…' : 'Xem số liệu'}
        </button>
      </div>
      <p className="my-2 text-xs" role="status">
        {notice}
      </p>
      {rows.length > 0 && (
        <div className="overflow-auto">
          <table className="w-full whitespace-nowrap text-left text-xs">
            <thead>
              <tr>
                {['Ngày', 'Đang ở', 'Sức chứa', 'Trống', 'Vào', 'Ra', 'Sự cố mở', 'Giờ chốt'].map((h) => (
                  <th key={h} className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.snapshot_date} className="border-t border-bdr">
                  {[
                    r.snapshot_date,
                    r.total_workers,
                    r.total_capacity,
                    r.vacant_beds,
                    r.checkins_count,
                    r.checkouts_count,
                    r.open_tickets,
                    new Date(r.captured_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
                  ].map((v, i) => (
                    <td key={i} className="p-2">
                      {v ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
