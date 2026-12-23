'use client';

import {useAuth as useHubAuth} from '@/context/AuthContext';
import {useHubFilter} from '@/lib/useHubView';
import React, { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowUpRight,
  Box,
  Building2,
  Plus,
  QrCode,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { compareKtxNames, isActiveResident, type Worker } from '@/data/workers';
import type { FacilityItem } from '@/lib/facilityCapacity';
import { resolveKtxZoneMeta, useKtxZones } from '@/lib/ktxZones';

interface MultiKtxComparisonCardProps {
  workers: Worker[];
  facilities: FacilityItem[];
  openMaintenanceByKtx?: Record<string, number>;
  isAdmin?: boolean;
  onSelectCampus: (ktxName: string) => void;
}

export default function MultiKtxComparisonCard({
  workers,
  facilities,
  openMaintenanceByKtx = {},
  isAdmin = false,
  onSelectCampus,
}: MultiKtxComparisonCardProps) {
  const router = useRouter();
  const { zones } = useKtxZones();
  const {currentUser:viewer}=useHubAuth();
  const {visible:hubVisible}=useHubFilter(viewer?.id,viewer?.role==='super_admin');

  const rows = useMemo(() => {
    const ktxSet = new Set<string>();
    zones.forEach(z => {
      if (z.name && z.status !== 'archived') ktxSet.add(z.name);
    });
    facilities.forEach(f => {
      if (f.ktx && f.is_visible !== false) ktxSet.add(f.ktx.trim());
    });
    workers.forEach(w => {
      if (w.ktx && isActiveResident(w)) ktxSet.add(w.ktx.trim());
    });

    const facAgg = new Map<string, { days: Set<string>; rooms: number; capacity: number }>();
    for (const f of facilities) {
      if (f.is_visible === false) continue;
      if ((f.room_type || 'accommodation') !== 'accommodation') continue;
      const k = (f.ktx || '').trim();
      if (!k) continue;
      let rec = facAgg.get(k);
      if (!rec) {
        rec = { days: new Set<string>(), rooms: 0, capacity: 0 };
        facAgg.set(k, rec);
      }
      if (f.day) rec.days.add(f.day.trim());
      rec.rooms++;
      rec.capacity += Number(f.giuong || 0);
    }

    const workerAgg = new Map<string, { active: number; unregisteredTamTru: number }>();
    for (const w of workers) {
      if (!isActiveResident(w)) continue;
      const k = (w.ktx || '').trim();
      if (!k) continue;
      let rec = workerAgg.get(k);
      if (!rec) {
        rec = { active: 0, unregisteredTamTru: 0 };
        workerAgg.set(k, rec);
      }
      rec.active++;
      if (w.tamTruStatus !== 'registered') rec.unregisteredTamTru++;
    }

    return Array.from(ktxSet).filter(hubVisible)
      .sort(compareKtxNames)
      .map(name => {
        const meta = resolveKtxZoneMeta(name, zones);
        const f = facAgg.get(name);
        const w = workerAgg.get(name);
        const capacity = f?.capacity || 0;
        const active = w?.active || 0;
        const vacant = Math.max(0, capacity - active);
        const fillPct = capacity > 0 ? Math.min(100, Math.round((active / capacity) * 100)) : 0;
        const maintOpen = openMaintenanceByKtx[name] || 0;
        return {
          name,
          code: meta.code,
          address: meta.address,
          days: f?.days.size || 0,
          rooms: f?.rooms || 0,
          capacity,
          active,
          vacant,
          fillPct,
          unregisteredTamTru: w?.unregisteredTamTru || 0,
          maintOpen,
        };
      });
  }, [hubVisible,zones, facilities, workers, openMaintenanceByKtx]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => ({
        rooms: acc.rooms + r.rooms,
        capacity: acc.capacity + r.capacity,
        active: acc.active + r.active,
        vacant: acc.vacant + r.vacant,
        unregistered: acc.unregistered + r.unregisteredTamTru,
        maint: acc.maint + r.maintOpen,
      }),
      { rooms: 0, capacity: 0, active: 0, vacant: 0, unregistered: 0, maint: 0 }
    );
  }, [rows]);

  if (rows.length <= 1) return null;

  return (
    <section className="rounded-2xl bg-surf border border-bdr2 overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 bg-side/70 border-b border-bdr flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-pri/15 border border-pri2/35 text-pri2 flex items-center justify-center shrink-0">
            <Building2 size={16} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-tx truncate">
              Tổng Hợp So Sánh Đa Khu KTX ({rows.length} khu đang quản lý)
            </h2>
            <p className="text-[11px] text-mu truncate">
              Theo dõi tải sức chứa, giường trống, tạm trú và bảo trì xuyên suốt tất cả các khu trong 1 màn hình
            </p>
          </div>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => router.push('/facilities?tab=zones')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus size={14} />
            <span>Tiếp quản KTX mới</span>
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-bdr bg-page/50 text-[11px] font-bold text-mu uppercase tracking-wider">
              <th className="py-2.5 px-4">Khu KTX</th>
              <th className="py-2.5 px-3 text-right">Dãy / Phòng</th>
              <th className="py-2.5 px-3 text-right">Đang ở / Sức chứa</th>
              <th className="py-2.5 px-3 min-w-[140px]">Tỷ lệ lấp đầy</th>
              <th className="py-2.5 px-3 text-right">Chỗ trống</th>
              <th className="py-2.5 px-3 text-right">Thiếu tạm trú</th>
              <th className="py-2.5 px-3 text-right">Sự cố mở</th>
              <th className="py-2.5 px-4 text-right">Điều hướng nhanh</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-bdr">
            {rows.map(r => {
              const barColor =
                r.fillPct >= 95 ? 'bg-dgr' : r.fillPct >= 80 ? 'bg-wn' : 'bg-ok';
              return (
                <tr key={r.name} className="hover:bg-act/40 transition-colors">
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2 min-w-[170px]">
                      <span className="px-1.5 py-0.5 rounded bg-bdg/80 border border-bdr2 font-mono text-[10px] font-extrabold text-lnk shrink-0">
                        {r.code}
                      </span>
                      <div className="min-w-0">
                        <p className="font-bold text-tx truncate">{r.name}</p>
                        {r.address && (
                          <p className="text-[10.5px] text-mu truncate max-w-[230px]">{r.address}</p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-tabular text-tx font-semibold whitespace-nowrap">
                    {r.days} dãy · {r.rooms}P
                  </td>
                  <td className="py-3 px-3 text-right font-tabular whitespace-nowrap">
                    <span className="font-extrabold text-tx">{r.active.toLocaleString('vi-VN')}</span>
                    <span className="text-mu"> / {r.capacity.toLocaleString('vi-VN')}</span>
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-2 rounded-full bg-page overflow-hidden">
                        <div
                          className={`h-full rounded-full ${barColor}`}
                          style={{ width: `${r.fillPct}%` }}
                        />
                      </div>
                      <span className="font-mono font-bold text-[11px] text-tx w-9 text-right">
                        {r.fillPct}%
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-tabular font-extrabold text-ok whitespace-nowrap">
                    {r.vacant.toLocaleString('vi-VN')}
                  </td>
                  <td className="py-3 px-3 text-right font-tabular whitespace-nowrap">
                    {r.unregisteredTamTru > 0 ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-wn/15 text-wn font-bold">
                        <ShieldAlert size={11} />
                        {r.unregisteredTamTru.toLocaleString('vi-VN')}
                      </span>
                    ) : (
                      <span className="text-ok font-semibold">0</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-tabular whitespace-nowrap">
                    {r.maintOpen > 0 ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-dgrbg text-dgr font-bold">
                        <Wrench size={11} />
                        {r.maintOpen}
                      </span>
                    ) : (
                      <span className="text-mu">0</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onSelectCampus(r.name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-bdg/80 hover:bg-pri hover:text-white text-lnk text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        <span>Vào khu</span>
                        <ArrowUpRight size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCampus(r.name);
                          router.push(`/ktx-3d?ktx=${encodeURIComponent(r.name)}`);
                        }}
                        title={`Mở bản đồ 3D của ${r.name}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-page hover:bg-act border border-bdr text-[11px] font-bold text-tx cursor-pointer"
                      >
                        <Box size={11} className="text-ok" />
                        <span>3D</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCampus(r.name);
                          router.push(`/qr-portal?ktx=${encodeURIComponent(r.name)}`);
                        }}
                        title={`Mở bộ mã QR của ${r.name}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-page hover:bg-act border border-bdr text-[11px] font-bold text-tx cursor-pointer"
                      >
                        <QrCode size={11} className="text-wn" />
                        <span>QR</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 1 && (
            <tfoot>
              <tr className="bg-side/60 border-t border-bdr2 font-extrabold text-tx">
                <td className="py-2.5 px-4">Tổng toàn hệ thống ({rows.length} khu)</td>
                <td className="py-2.5 px-3 text-right font-tabular">{totals.rooms}P</td>
                <td className="py-2.5 px-3 text-right font-tabular">
                  {totals.active.toLocaleString('vi-VN')} / {totals.capacity.toLocaleString('vi-VN')}
                </td>
                <td className="py-2.5 px-3 font-mono">
                  {totals.capacity > 0 ? Math.round((totals.active / totals.capacity) * 100) : 0}%
                </td>
                <td className="py-2.5 px-3 text-right font-tabular text-ok">
                  {totals.vacant.toLocaleString('vi-VN')}
                </td>
                <td className="py-2.5 px-3 text-right font-tabular text-wn">
                  {totals.unregistered.toLocaleString('vi-VN')}
                </td>
                <td className="py-2.5 px-3 text-right font-tabular text-dgr">{totals.maint}</td>
                <td className="py-2.5 px-4" />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}
