'use client';
import React, { useMemo, useState } from 'react';
import { isActiveResident, type Worker } from '@/data/workers';
import { normalizeRoomLabel, type FacilityItem } from '@/lib/facilityCapacity';
import { normalizeBedLabel } from '@/lib/bedSync';
import { normalizeGender } from '@/lib/roomGender';
import { readPages, employeeKey } from '@/lib/verifiedPages';
import { assessRoom, simulate, consumption, type RoomInput } from '@/lib/intakeReview';
import { fetchRoomAllocationConstraints } from '@/lib/smartRoomAssign';
import { createClient } from '@/lib/supabase/client';
import type { MaintenanceTicket } from '@/lib/maintenanceTickets';

type Bed = {
  id: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  status: string;
  worker_id: string | null;
};
type Props = {
  workers: Worker[];
  facilities: FacilityItem[];
  scope: string;
  labels: Record<string, string>;
  tickets: MaintenanceTicket[];
  warning: string;
  demo?: RoomInput[];
};
const key = (k: string, d: string, r: string) =>
  [(k || '').trim(), (d || '').trim(), normalizeRoomLabel(r)].join('||');
const fmt = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const panel = 'rounded-xl border border-bdr p-3 space-y-2';
const action = 'rounded-lg bg-pri px-3 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50';
function Field({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <label className="block min-w-0 text-xs font-medium">
      {label}
      <input
        type="number"
        min="0"
        step="1"
        value={value || ''}
        placeholder="0"
        onChange={(e) => onChange(Math.min(1000000000, Math.max(0, Math.floor(Number(e.target.value) || 0))))}
        className="mt-1 block w-full rounded-lg border border-bdr bg-page px-3 py-2 text-sm text-tx"
      />
    </label>
  );
}
function Meter() {
  const [start, s] = useState(0),
    [end, e] = useState(0),
    [price, p] = useState(0),
    [days, d] = useState(30);
  const result = consumption(start, end, price, days);
  return (
    <details className={panel}>
      <summary className="cursor-pointer font-bold">Ước tính điện hoặc nước</summary>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Field label="Chỉ số đầu" value={start} onChange={s} />
        <Field label="Chỉ số cuối" value={end} onChange={e} />
        <Field label="Đơn giá (đ)" value={price} onChange={p} />
        <Field label="Số ngày" value={days} onChange={d} />
      </div>
      <p aria-live="polite">
        {result
          ? fmt(result.used) + ' đơn vị · ' + fmt(result.daily) + '/ngày · ' + fmt(result.cost) + ' đ'
          : 'Kiểm tra số ngày và chỉ số cuối kỳ.'}
      </p>
      <p className="text-mu">Ước tính theo một đơn giá, không lưu hay lập hóa đơn.</p>
    </details>
  );
}
export default function IntakeReview({ workers, facilities, scope, labels, tickets, warning, demo }: Props) {
  const [snapshot, setSnapshot] = useState<{
    beds: Bed[];
    rules: Awaited<ReturnType<typeof fetchRoomAllocationConstraints>>;
    at: string;
  } | null>(null);
  const [state, setState] = useState(''),
    [male, setMale] = useState(0),
    [female, setFemale] = useState(0),
    [empty, setEmpty] = useState(false);
  async function refresh() {
    setState('Đang kiểm tra…');
    setSnapshot(null);
    try {
      const db = createClient();
      const [rules, beds] = await Promise.all([
        fetchRoomAllocationConstraints(),
        readPages<Bed>(
          (a, b) => {
            let q = db.from('beds').select('id,ktx,day,phong_so,giuong,status,worker_id', { count: 'exact' });
            if (scope !== 'all') q = q.eq('ktx', scope);
            return q.order('id').range(a, b);
          },
          100000,
          (b) => b.id,
        ),
      ]);
      setSnapshot({ rules, beds, at: new Date().toLocaleTimeString('vi-VN') });
      setState('');
    } catch {
      setState('Chưa xác minh được giường, phòng khóa và giữ chỗ. Hãy thử lại.');
    }
  }
  const stats = useMemo(() => {
    const rooms = new Map<string, RoomInput>();
    const issues = new Set<string>(),
      codes = new Set<string>(),
      docs = new Set<string>(),
      holders = new Map<string, string>();
    let dup = 0,
      missing = 0,
      noRoom = 0,
      temporary = 0,
      unmatched = 0,
      leaving = 0;
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
    for (const f of facilities) {
      if (scope !== 'all' && scope !== f.ktx) continue;
      const k = key(f.ktx, f.day, f.phong_khu_vuc);
      const label = labels[k] || labels[[f.ktx, f.day, f.phong_khu_vuc].join('||')];
      if (rooms.has(k)) issues.add(k);
      rooms.set(k, {
        key: k,
        capacity: Math.max(0, Math.floor(Number(f.giuong) || 0)),
        gender: label === 'male' || label === 'female' ? label : 'open',
        locked: !!snapshot?.rules.lockedRoomKeys.has(k),
        blocked: Array.from(snapshot?.rules.blockedBedsByRoom.get(k) || []),
        empty: [],
        occupants: [],
      });
    }
    for (const w of workers.filter(isActiveResident)) {
      const code = employeeKey(w.maNV),
        doc = (w.cccd || w.soCCCD || '').replace(/\s/g, '');
      if ((code && codes.has(code)) || (doc && docs.has(doc))) dup++;
      if (code) codes.add(code);
      if (doc) docs.add(doc);
      if (!doc || !code || !w.soDienThoai?.trim()) missing++;
      if (w.tamTruStatus !== 'registered') temporary++;
      if (w.ngayDuKienRa === today) leaving++;
      const k = key(w.ktx, w.day, w.phongSo),
        r = rooms.get(k),
        bed = normalizeBedLabel(w.giuong);
      if (!r || !bed) noRoom++;
      if (!r) continue;
      r.occupants.push(bed);
      holders.set(k + '||' + bed, w.id);
      const sex = normalizeGender(w.gioiTinh),
        g = sex === 'nam' ? 'male' : sex === 'nu' ? 'female' : 'unknown';
      r.gender = r.gender === 'open' || r.gender === g ? g : 'unknown';
    }
    const seen = new Set<string>(),
      confirmed = new Set<string>();
    for (const b of snapshot?.beds || []) {
      const k = key(b.ktx, b.day, b.phong_so),
        r = rooms.get(k),
        bed = normalizeBedLabel(b.giuong);
      if (!r) {
        unmatched++;
        continue;
      }
      const id = k + '||' + bed;
      if (!bed || seen.has(id)) issues.add(k);
      seen.add(id);
      if (b.status === 'empty' && !b.worker_id) r.empty.push(bed);
      else if (b.status === 'occupied' && b.worker_id && holders.get(id) === b.worker_id) confirmed.add(id);
      else if (b.status !== 'maintenance' || b.worker_id) issues.add(k);
    }
    const rows = demo ?? Array.from(rooms.values());
    if (!demo)
      for (const r of rows)
        if (issues.has(r.key) || r.occupants.some((b) => !confirmed.has(r.key + '||' + b)))
          r.gender = 'unknown';
    return { rooms: rows.map(assessRoom), dup, missing, noRoom, temporary, unmatched, leaving };
  }, [workers, facilities, labels, snapshot, scope, demo]);
  const result = useMemo(() => simulate(stats.rooms, male, female, empty), [stats, male, female, empty]);
  const available = stats.rooms.reduce((s, r) => s + r.free, 0);
  const cards: [string, number][] = [
    ['Thiếu mã, CCCD hoặc điện thoại', stats.missing],
    ['Hồ sơ trùng mã hoặc CCCD sau bản đầu', stats.dup],
    ['Thiếu vị trí hoặc phòng chưa đối chiếu', stats.noRoom],
    ['Chưa xác nhận tạm trú', stats.temporary],
    ['Dự kiến rời hôm nay', stats.leaving],
  ];
  if (!warning)
    cards.push([
      'Phiếu mở chưa giao người xử lý',
      tickets.filter((t) => !t.assigned_to_id && !t.assigned_to_name).length,
    ]);
  return (
    <section className="space-y-3 text-sm text-tx" aria-label="Đối soát và mô phỏng">
      <p className="text-xs text-mu">
        {scope === 'all' ? 'Tất cả KTX' : scope} · Chỉ tính trong phạm vi dữ liệu đã tải. Không thay đổi hồ
        sơ.
      </p>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
        {cards.map(([title, n]) => (
          <div key={title} className={panel}>
            <b className="block text-xl">{fmt(n)}</b>
            <span className="text-xs">{title}</span>
          </div>
        ))}
      </div>
      <div className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Mô phỏng tiếp nhận đoàn</h3>
          {!demo && (
            <button type="button" className={action} disabled={state === 'Đang kiểm tra…'} onClick={refresh}>
              Đối soát giường
            </button>
          )}
        </div>
        <p role="status">{state}</p>
        {(snapshot || demo) && (
          <>
            <p>
              <b>{fmt(available)} chỗ có thể đề xuất</b> · {stats.rooms.filter((r) => r.uncertain).length}{' '}
              phòng cần xác minh · {stats.unmatched} giường ngoài danh mục phòng ·{' '}
              {snapshot?.at || 'Dữ liệu minh họa'}
            </p>
            <p className="text-xs text-mu">
              Chỉ xét giường trống đã ghi nhận. Loại phòng khóa, giường bảo trì, giữ chỗ và phòng có mâu
              thuẫn. Cần kiểm tra lại trước khi xếp người.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Số nam" value={male} onChange={setMale} />
              <Field label="Số nữ" value={female} onChange={setFemale} />
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.target.checked)} />
              Ưu tiên phòng trống trước
            </label>
            <details><summary className="cursor-pointer">Phòng cần xác minh trước khi xếp</summary><ul className="max-h-40 overflow-auto">{stats.rooms.filter(r=>r.uncertain).map(r=><li key={r.key}>{r.key.split('||').join(' / ')} · {r.used} người</li>)}</ul></details>
            <p aria-live="polite" className="font-semibold">
              Đề xuất {fmt(male + female - result.need.male - result.need.female)} người trong{' '}
              {result.plan.length} phòng · Chưa xếp {result.need.male} nam, {result.need.female} nữ
            </p>
            <ol className="max-h-56 overflow-auto divide-y divide-bdr">
              {result.plan.map((r) => (
                <li className="py-2" key={r.key}>
                  {r.key.split('||').join(' / ')} · {r.count} {r.gender === 'male' ? 'nam' : 'nữ'}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
      <Meter />
    </section>
  );
}
