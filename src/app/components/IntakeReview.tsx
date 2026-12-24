'use client';

import React, { useMemo, useState } from 'react';
import { RefreshCw, Users } from 'lucide-react';
import { isActiveResident, type Worker } from '@/data/workers';
import { normalizeRoomLabel, type FacilityItem } from '@/lib/facilityCapacity';
import { normalizeBedLabel } from '@/lib/bedSync';
import { normalizeGender } from '@/lib/roomGender';
import { readPages } from '@/lib/verifiedPages';
import { assessRoom, simulate, type RoomInput } from '@/lib/intakeReview';
import { fetchRoomAllocationConstraints } from '@/lib/smartRoomAssign';
import { createClient } from '@/lib/supabase/client';
import { CraftIconBadge } from '@/components/ui/CraftIcon';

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
  demo?: RoomInput[];
};

const makeRoomKey = (k: string, d: string, r: string) =>
  [(k || '').trim(), (d || '').trim(), normalizeRoomLabel(r)].join('||');

const fmt = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

function CountField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block min-w-0 text-xs font-semibold text-mu">
      {label}
      <input
        type="number"
        min={0}
        step={1}
        value={value || ''}
        placeholder="0"
        onChange={e => onChange(Math.min(1000000000, Math.max(0, Math.floor(Number(e.target.value) || 0))))}
        className="mt-1 block w-full rounded-lg border border-bdr bg-page px-3 py-2 text-sm font-mono font-tabular text-tx focus:outline-none focus:border-pri2"
      />
    </label>
  );
}

export default function IntakeReview({ workers, facilities, scope, labels, demo }: Props) {
  const [snapshot, setSnapshot] = useState<{
    beds: Bed[];
    rules: Awaited<ReturnType<typeof fetchRoomAllocationConstraints>>;
    at: string;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [loadingCheck, setLoadingCheck] = useState(false);
  const [male, setMale] = useState(0);
  const [female, setFemale] = useState(0);
  const [preferEmpty, setPreferEmpty] = useState(false);

  async function refresh() {
    setLoadingCheck(true);
    setStatusMsg('Đang đối soát giường, phòng khóa và giữ chỗ…');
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
          b => b.id
        ),
      ]);
      setSnapshot({ rules, beds, at: new Date().toLocaleTimeString('vi-VN') });
      setStatusMsg('');
    } catch {
      setStatusMsg('Chưa xác minh được giường, phòng khóa và giữ chỗ. Vui lòng thử lại.');
    } finally {
      setLoadingCheck(false);
    }
  }

  const stats = useMemo(() => {
    const rooms = new Map<string, RoomInput>();
    const issues = new Set<string>();
    const holders = new Map<string, string>();
    let unmatched = 0;

    for (const f of facilities) {
      if (scope !== 'all' && scope !== f.ktx) continue;
      const k = makeRoomKey(f.ktx, f.day, f.phong_khu_vuc);
      const label = labels[k] || labels[[f.ktx, f.day, f.phong_khu_vuc].join('||')];
      if (rooms.has(k)) issues.add(k);
      rooms.set(k, {
        key: k,
        capacity: Math.max(0, Math.floor(Number(f.giuong) || 0)),
        gender: label === 'male' || label === 'female' ? label : 'open',
        locked: Boolean(snapshot?.rules.lockedRoomKeys.has(k)),
        blocked: Array.from(snapshot?.rules.blockedBedsByRoom.get(k) || []),
        empty: [],
        occupants: [],
      });
    }

    for (const w of workers.filter(isActiveResident)) {
      const k = makeRoomKey(w.ktx, w.day, w.phongSo);
      const r = rooms.get(k);
      const bed = normalizeBedLabel(w.giuong);
      if (!r) continue;
      r.occupants.push(bed);
      holders.set(`${k}||${bed}`, w.id);
      const sex = normalizeGender(w.gioiTinh);
      const g = sex === 'nam' ? 'male' : sex === 'nu' ? 'female' : 'unknown';
      r.gender = r.gender === 'open' || r.gender === g ? g : 'unknown';
    }

    const seen = new Set<string>();
    const confirmed = new Set<string>();
    for (const b of snapshot?.beds || []) {
      const k = makeRoomKey(b.ktx, b.day, b.phong_so);
      const r = rooms.get(k);
      const bed = normalizeBedLabel(b.giuong);
      if (!r) {
        unmatched++;
        continue;
      }
      const id = `${k}||${bed}`;
      if (!bed || seen.has(id)) issues.add(k);
      seen.add(id);
      if (b.status === 'empty' && !b.worker_id) r.empty.push(bed);
      else if (b.status === 'occupied' && b.worker_id && holders.get(id) === b.worker_id) confirmed.add(id);
      else if (b.status !== 'maintenance' || b.worker_id) issues.add(k);
    }

    const rows = demo ?? Array.from(rooms.values());
    if (!demo) {
      for (const r of rows) {
        if (issues.has(r.key) || r.occupants.some(b => !confirmed.has(`${r.key}||${b}`))) {
          r.gender = 'unknown';
        }
      }
    }
    return { rooms: rows.map(assessRoom), unmatched };
  }, [workers, facilities, labels, snapshot, scope, demo]);

  const result = useMemo(() => simulate(stats.rooms, male, female, preferEmpty), [stats, male, female, preferEmpty]);
  const available = stats.rooms.reduce((s, r) => s + r.free, 0);
  const uncertainRooms = stats.rooms.filter(r => r.uncertain);

  return (
    <section className="rounded-2xl surface-elevated p-4 sm:p-5 space-y-4" aria-label="Mô phỏng tiếp nhận đoàn">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <CraftIconBadge icon={Users} tone="teal" size="md" />
          <div className="min-w-0">
            <h3 className="text-base font-bold text-tx tracking-tight">
              Mô Phỏng Tiếp Nhận Đoàn
            </h3>
            <p className="text-xs text-mu mt-0.5">
              Đối soát giường thật, phòng khóa & giữ chỗ để đề xuất phòng Nam/Nữ
            </p>
          </div>
        </div>
        {!demo && (
          <button
            type="button"
            disabled={loadingCheck}
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-lg bg-pri px-3 py-1.5 text-xs font-bold text-primary-foreground cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={13} className={loadingCheck ? 'animate-spin' : ''} />
            <span>{snapshot ? 'Đối soát lại' : 'Đối soát giường'}</span>
          </button>
        )}
      </div>

      {statusMsg && (
        <p role="status" className="text-xs font-medium text-mu">
          {statusMsg}
        </p>
      )}

      {!snapshot && !demo ? (
        <div className="rounded-xl border border-dashed border-bdr2 bg-page/55 p-5 text-center space-y-1.5">
          <p className="text-sm font-semibold text-tx">Chưa tải dữ liệu giường thực tế</p>
          <p className="text-xs text-mu">
            Bấm <strong>Đối soát giường</strong> để hệ thống quét chính xác số giường trống, phòng khóa và giữ chỗ trong {scope === 'all' ? 'toàn hệ thống' : scope}.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl border border-bdr bg-page/55 px-3.5 py-2.5 text-xs text-mu space-y-1">
            <p className="text-tx font-semibold font-tabular">
              <strong className="text-ok">{fmt(available)} chỗ khả dụng</strong> · {uncertainRooms.length} phòng cần xác minh · {stats.unmatched} giường ngoài danh mục
              <span className="font-normal text-mu ml-1.5">({snapshot?.at || 'Dữ liệu minh họa'})</span>
            </p>
            <p>
              Tự động loại phòng khóa, giường bảo trì, giữ chỗ và phòng lệch dữ liệu. Không thay đổi hồ sơ thật.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <CountField label="Số lao động Nam" value={male} onChange={setMale} />
            <CountField label="Số lao động Nữ" value={female} onChange={setFemale} />
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-tx cursor-pointer">
            <input
              type="checkbox"
              checked={preferEmpty}
              onChange={e => setPreferEmpty(e.target.checked)}
              className="rounded border-bdr"
            />
            <span>Ưu tiên xếp vào phòng trống 100% trước</span>
          </label>

          <div
            aria-live="polite"
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              result.need.male > 0 || result.need.female > 0
                ? 'tint-wn border-wn/40 text-wn'
                : 'bg-okbg/60 border-ok/30 text-ok'
            }`}
          >
            Đề xuất {fmt(male + female - result.need.male - result.need.female)} người trong{' '}
            {result.plan.length} phòng · Chưa xếp {result.need.male} nam, {result.need.female} nữ
          </div>

          {result.plan.length > 0 && (
            <ol className="max-h-48 overflow-y-auto divide-y divide-bdr rounded-xl border border-bdr bg-page/55 px-3">
              {result.plan.map(r => (
                <li key={r.key} className="py-2 flex items-center justify-between text-xs">
                  <span className="text-tx font-medium">{r.key.split('||').join(' · ')}</span>
                  <span className={`font-semibold font-tabular ${r.gender === 'male' ? 'text-lnk' : 'text-pink-tone'}`}>
                    {r.count} {r.gender === 'male' ? 'nam' : 'nữ'}
                  </span>
                </li>
              ))}
            </ol>
          )}

          {uncertainRooms.length > 0 && (
            <details className="rounded-xl border border-bdr bg-page/40 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-semibold text-wn">
                Xem {uncertainRooms.length} phòng cần xác minh trước khi xếp
              </summary>
              <ul className="max-h-36 overflow-y-auto mt-1.5 space-y-1 text-mu">
                {uncertainRooms.map(r => (
                  <li key={r.key}>
                    {r.key.split('||').join(' / ')} · {r.used} người
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
