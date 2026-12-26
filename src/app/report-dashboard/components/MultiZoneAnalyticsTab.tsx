'use client';

import {useHubFilter} from '@/lib/useHubView';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowUpDown,
  Building2,
  Check,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Lock,
  Search,
  ShieldAlert,
  Users,
  Wrench,
  BedDouble,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { toast } from 'sonner';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useAuth } from '@/context/AuthContext';
import { getAccessibleKtxNames, normKtxText } from '@/lib/blockScope';
import { getKtxAccentToken, useKtxZones } from '@/lib/ktxZones';
import { fetchRoomLocks, loadLocalRoomLocks, type RoomLockMap } from '@/lib/roomLocks';
import {
  buildMultiZoneAnalytics, occupancyPrintCells,
  exportMultiZoneAnalyticsExcel,
  formatDailyPulseForZalo,
  type ZoneSummaryRow,
} from '@/lib/zoneAnalytics';

type SortKey = 'activeWorkers' | 'totalCapacity' | 'vacantBeds' | 'occupancyPct' | 'tamTruPct' | 'openTickets';
type RoomFilter = 'all' | 'vacant' | 'full' | 'locked' | 'single';

export default function MultiZoneAnalyticsTab({ initialZoneParam }: { initialZoneParam?: string | null }) {
  const { workers } = useWorkers();
  const { isAdmin, currentUser } = useAuth();
  const { zones } = useKtxZones();
  const {visible}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  const {
    facilitiesList,
    allActiveTickets,
    pendingHandovers,
    allDisciplines,
    scopedTruth,
  } = useOperations();

  const [roomLocks, setRoomLocks] = useState<RoomLockMap>(() => loadLocalRoomLocks());
  const [focusedKtxKey, setFocusedKtxKey] = useState<string | null>(() => {
    const clean = (initialZoneParam || '').trim();
    return clean ? normKtxText(clean) : null;
  });
  const [sortKey, setSortKey] = useState<SortKey>('activeWorkers');
  const [sortAsc, setSortAsc] = useState(false);
  const [roomFilter, setRoomFilter] = useState<RoomFilter>('all');
  const [roomSearch, setRoomSearch] = useState('');
  const [copiedZalo, setCopiedZalo] = useState(false);

  useEffect(() => {
    let mounted = true;
    fetchRoomLocks(false)
      .then(map => {
        if (mounted) setRoomLocks(map);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (initialZoneParam && initialZoneParam.trim()) {
      setFocusedKtxKey(normKtxText(initialZoneParam));
    }
  }, [initialZoneParam]);

  const allowedKtxKeys = useMemo(() => {
    const list = getAccessibleKtxNames(currentUser?.assignedBlocks, isAdmin);
    if (!list || list.length === 0) return null;
    return new Set(list.map(normKtxText));
  }, [currentUser?.assignedBlocks, isAdmin]);

  const overdueWorkerIds = useMemo(
    () => new Set(scopedTruth.overdueTamTruWorkers.map(w => w.id)),
    [scopedTruth.overdueTamTruWorkers]
  );

  const { zoneRows, totals, detailsByKey } = useMemo(
    () =>
      buildMultiZoneAnalytics({visible,
        workers,
        facilities: facilitiesList,
        tickets: allActiveTickets,
        pendingHandovers,
        disciplines: allDisciplines,
        roomLocks,
        zones,
        overdueWorkerIds,
        allowedKtxKeys,
      }),
    [workers, facilitiesList, allActiveTickets, pendingHandovers, allDisciplines, roomLocks, zones, overdueWorkerIds, allowedKtxKeys,visible]
  );

  const sortedZones = useMemo(() => {
    const copy = [...zoneRows];
    copy.sort((a, b) => {
      const diff = Number(a[sortKey]) - Number(b[sortKey]);
      return sortAsc ? diff : -diff;
    });
    return copy;
  }, [zoneRows, sortKey, sortAsc]);

  const focusedDetail = zoneRows.length===1?detailsByKey.get(zoneRows[0].ktxKey)||null:focusedKtxKey ? detailsByKey.get(focusedKtxKey) || null : null;

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc(v => !v);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const chartData = useMemo(
    () =>
      zoneRows.map(z => ({
        name: z.code || z.ktxName.slice(0, 12),
        fullName: z.ktxName,
        'Đang ở': z.activeWorkers,
        'Giường trống': z.vacantBeds,
      })),
    [zoneRows]
  );

  const filteredRooms = useMemo(() => {
    if (!focusedDetail) return [];
    const q = roomSearch.trim().toLowerCase();
    return focusedDetail.rooms.filter(r => {
      if (roomFilter === 'vacant' && r.vacantBeds <= 0) return false;
      if (roomFilter === 'full' && (r.capacity === 0 || r.activeWorkers < r.capacity)) return false;
      if (roomFilter === 'locked' && !r.locked) return false;
      if (roomFilter === 'single' && !(r.activeWorkers === 1 && r.capacity >= 4)) return false;
      if (q && !`${r.day} ${r.room}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [focusedDetail, roomFilter, roomSearch]);

  const handleCopyZalo = async () => {
    const text = formatDailyPulseForZalo(totals, zoneRows, focusedDetail?.summary || null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedZalo(true);
      toast.success(
        focusedDetail
          ? `Đã sao chép tóm tắt khu ${focusedDetail.summary.ktxName} để gửi Zalo.`
          : 'Đã sao chép tóm tắt Toàn hệ thống để gửi Zalo.'
      );
      setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      toast.error('Không thể truy cập khay nhớ tạm trên trình duyệt này.');
    }
  };

  const exportRows = focusedDetail ? [focusedDetail.summary] : zoneRows;
  const exportTotals = focusedDetail ? {...focusedDetail.summary,zoneCount:1} : totals;
  const printSummary = () => {
    const view = window.open('', '_blank');
    if(!view) { toast.error('Cho phép mở cửa sổ in để tiếp tục.'); return; }
    view.opener = null;
    const doc=view.document;
    doc.title='Báo cáo lưu trú KTX';
    const style=doc.createElement('style');
    style.textContent='@page{size:A4 landscape;margin:15mm}body{font:14px Arial;color:#11332f}table{width:100%;border-collapse:collapse}td,th{border:1px solid #b8cfcb;padding:9px;text-align:right}td:first-child,th:first-child{text-align:left}th,tfoot{background:#eef6f4;font-weight:bold}tr{break-inside:avoid}';
    doc.head.append(style);
    const title=doc.createElement('h1');
    title.textContent=focusedDetail ? focusedDetail.summary.ktxName : 'Tổng hợp các khu được phép xem';
    const stamp=doc.createElement('p');
    stamp.textContent='Báo cáo lưu trú · '+new Date().toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
    const table=doc.createElement('table');
    const header=table.createTHead().insertRow();
    for(const name of ['Khu','Phòng ở','Sức chứa','Đang ở','Trống','Lấp đầy','Đã tạm trú','Quá hạn']){
      const th=doc.createElement('th'); th.textContent=name; header.append(th);
    }
    const body=table.createTBody();
    const add=(line:HTMLTableRowElement,name:string,r:typeof totals | typeof zoneRows[number])=>{
      for(const value of occupancyPrintCells(name,r))
        line.insertCell().textContent=String(value);
    };
    exportRows.forEach(r=>add(body.insertRow(),r.ktxName,r));
    if(exportRows.length>1) add(table.createTFoot().insertRow(),'Tổng',exportTotals);
    doc.body.append(title,stamp,table);
    view.focus();view.print();
  };
  const handleExportExcel = () => {
    const ok = exportMultiZoneAnalyticsExcel(exportTotals, exportRows, detailsByKey);
    if (ok) toast.success('Đã xuất Excel theo phạm vi đang xem.');
    else toast.error('Không thể xuất file Excel. Vui lòng thử lại.');
  };

  const occupancyTone = (pct: number) =>
    pct >= 90 ? 'bg-dgr' : pct >= 70 ? 'bg-wn' : 'bg-ok';

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surf rounded-2xl border border-bdr p-4">
        <div className="flex items-center gap-3 min-w-0">
          {focusedDetail && zoneRows.length>1 ? (
            <button
              type="button"
              onClick={() => {
                setFocusedKtxKey(null);
                setRoomFilter('all');
                setRoomSearch('');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-act border border-bdr2 text-xs font-semibold text-tx hover:bg-canvas transition-colors cursor-pointer"
            >
              <ArrowLeft size={14} />
              Toàn hệ thống
            </button>
          ) : (
            <span className="w-9 h-9 rounded-xl craft-icon-blue flex items-center justify-center shrink-0">
              <Building2 size={18} />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-tx truncate">
              {focusedDetail
                ? `Thống kê chi tiết: [${focusedDetail.summary.code}] ${focusedDetail.summary.ktxName}`
                : `Tổng hợp & So sánh Toàn hệ thống (${totals.zoneCount} khu KTX)`}
            </h2>
            <p className="text-xs text-mu truncate">
              {focusedDetail
                ? `${focusedDetail.summary.blockCount} dãy · ${focusedDetail.summary.accommodationRooms} phòng ở · Cập nhật trực tiếp từ dữ liệu đang đồng bộ`
                : 'Phạm vi tất cả khu được xem · Tính theo chỗ vận hành, chưa trừ giữ chỗ và khóa phòng. Chọn từng khu để xem chi tiết.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!exportRows.length} className="rounded-xl bg-act border border-bdr2 text-xs font-semibold px-3 py-2" onClick={printSummary}>In A4</button>
          <button
            type="button"
            disabled={!exportRows.length}
            onClick={handleCopyZalo}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-act border border-bdr2 text-xs font-semibold text-tx hover:bg-canvas transition-colors cursor-pointer"
          >
            {copiedZalo ? <Check size={14} className="text-ok" /> : <Copy size={14} className="text-lnk" />}
            <span>{copiedZalo ? 'Đã sao chép' : 'Tóm tắt Zalo'}</span>
          </button>
          <button
            type="button"
            disabled={!exportRows.length} onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-pri text-primary-foreground text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer"
          >
            <FileSpreadsheet size={14} />
            <span>{focusedDetail ? 'Excel khu này' : 'Xuất Excel đa khu'}</span>
          </button>
        </div>
      </div>

      {/* KPI Strip (adapts seamlessly between System-Wide and Single-Zone) */}
      {(() => {
        const s = focusedDetail ? focusedDetail.summary : totals;
        const cards = [
          {
            label: focusedDetail ? 'Đang ở / Sức chứa' : 'Toàn hệ đang ở / Sức chứa',
            value: `${s.activeWorkers.toLocaleString('vi-VN')} / ${s.totalCapacity.toLocaleString('vi-VN')}`,
            sub: `Lấp đầy ${s.occupancyPct}% · Trống ${s.vacantBeds.toLocaleString('vi-VN')} giường`,
            icon: BedDouble,
            tone: 'text-lnk',
          },
          {
            label: 'Cơ cấu lưu trú',
            value: `Nam ${s.maleCount.toLocaleString('vi-VN')} · Nữ ${s.femaleCount.toLocaleString('vi-VN')}`,
            sub: `${s.blockCount} dãy · ${s.accommodationRooms} phòng ở · ${s.unbeddedCount} chưa giường`,
            icon: Users,
            tone: 'text-ok',
          },
          {
            label: 'Tuân thủ tạm trú',
            value: `${s.tamTruPct}%`,
            sub: `${s.tamTruRegistered}/${s.activeWorkers} đã ĐK · ${s.tamTruOverdue} quá hạn`,
            icon: ShieldAlert,
            tone: s.tamTruOverdue > 0 ? 'text-wn' : 'text-ok',
          },
          {
            label: 'Bảo trì & Phòng khóa',
            value: `${s.openTickets} sự cố`,
            sub: `${s.urgentTickets} khẩn · ${s.lockedRooms} phòng khóa · ${s.singleOccupantRooms} phòng 1 người`,
            icon: Wrench,
            tone: s.urgentTickets > 0 ? 'text-dgr' : 'text-lnk',
          },
        ];
        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {cards.map(c => {
              const Icon = c.icon;
              return (
                <div key={c.label} className="bg-surf rounded-2xl border border-bdr p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-mu">{c.label}</span>
                    <Icon size={16} className={c.tone} />
                  </div>
                  <div className="text-lg font-extrabold text-tx font-tabular">{c.value}</div>
                  <div className="text-xs text-mu mt-1">{c.sub}</div>
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* ── VIEW A: SYSTEM-WIDE COMPARISON MATRIX ── */}
      {!focusedDetail && (
        <>
          <div className="bg-surf rounded-2xl border border-bdr overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-tx">Bảng so sánh ngang giữa các khu KTX</h3>
              <span className="text-[11px] text-mu">Bấm tiêu đề cột để sắp xếp · Bấm dòng khu để xem chi tiết</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="bg-canvas/70 border-b border-bdr text-[11px] font-bold uppercase tracking-wider text-mu">
                    <th className="px-4 py-3">Khu KTX</th>
                    <th className="px-3 py-3 text-center">Dãy / Phòng</th>
                    <th className="px-3 py-3 text-right">
                      <button type="button" onClick={() => toggleSort('activeWorkers')} className="inline-flex items-center gap-1 hover:text-tx cursor-pointer">
                        Đang ở <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-right">
                      <button type="button" onClick={() => toggleSort('totalCapacity')} className="inline-flex items-center gap-1 hover:text-tx cursor-pointer">
                        Sức chứa <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-right">
                      <button type="button" onClick={() => toggleSort('vacantBeds')} className="inline-flex items-center gap-1 hover:text-tx cursor-pointer">
                        Trống <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-3 py-3 w-[160px]">
                      <button type="button" onClick={() => toggleSort('occupancyPct')} className="inline-flex items-center gap-1 hover:text-tx cursor-pointer">
                        Lấp đầy <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-center">
                      <button type="button" onClick={() => toggleSort('tamTruPct')} className="inline-flex items-center gap-1 hover:text-tx cursor-pointer">
                        Tạm trú <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-center">
                      <button type="button" onClick={() => toggleSort('openTickets')} className="inline-flex items-center gap-1 hover:text-tx cursor-pointer">
                        Sự cố <ArrowUpDown size={11} />
                      </button>
                    </th>
                    <th className="px-3 py-3 text-center">Khóa</th>
                    <th className="px-3 py-3 text-right">Chi tiết</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr/70 text-xs">
                  {sortedZones.map((z: ZoneSummaryRow) => {
                    const accent = getKtxAccentToken(z.accentColor);
                    return (
                      <tr
                        key={z.ktxKey}
                        onClick={() => setFocusedKtxKey(z.ktxKey)}
                        className="hover:bg-act/55 transition-colors cursor-pointer"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${accent.dotClass}`} />
                            <span className="font-mono text-[11px] font-bold text-mu">{z.code}</span>
                            <span className="font-bold text-tx truncate">{z.ktxName}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-center font-tabular text-tx">
                          {z.blockCount} / {z.accommodationRooms}
                        </td>
                        <td className="px-3 py-3 text-right font-bold font-tabular text-tx">
                          {z.activeWorkers.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-3 py-3 text-right font-tabular text-mu">
                          {z.totalCapacity.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-3 py-3 text-right font-bold font-tabular text-ok">
                          {z.vacantBeds.toLocaleString('vi-VN')}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 rounded-full bg-canvas overflow-hidden">
                              <div
                                className={`h-full rounded-full ${occupancyTone(z.occupancyPct)}`}
                                style={{ width: `${Math.min(100, z.occupancyPct)}%` }}
                              />
                            </div>
                            <span className="font-mono font-bold text-[11px] w-9 text-right text-tx">
                              {z.occupancyPct}%
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-center font-tabular">
                          {z.activeWorkers > 0 ? (
                            <span className={`font-bold ${z.tamTruPct < 80 ? 'text-wn' : 'text-ok'}`}>
                              {z.tamTruPct}%
                            </span>
                          ) : (
                            <span className="text-mu">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-center font-tabular">
                          {z.openTickets > 0 ? (
                            <span className={`font-bold ${z.urgentTickets > 0 ? 'text-dgr' : 'text-wn'}`}>
                              {z.openTickets}
                              {z.urgentTickets > 0 ? ` (${z.urgentTickets}!)` : ''}
                            </span>
                          ) : (
                            <span className="text-mu">0</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-center font-tabular text-mu">{z.lockedRooms}</td>
                        <td className="px-3 py-3 text-right">
                          <span className="inline-flex items-center gap-1 text-lnk font-semibold">
                            Xem sâu <ChevronRight size={14} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {sortedZones.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-8 text-center text-mu">
                        Chưa có khu KTX nào trong phạm vi hiển thị.
                      </td>
                    </tr>
                  )}
                </tbody>
                {sortedZones.length > 0 && (
                  <tfoot>
                    <tr className="bg-act/80 border-t-2 border-bdr2 text-xs font-extrabold text-tx">
                      <td className="px-4 py-3">TỔNG CỘNG TOÀN HỆ THỐNG ({totals.zoneCount} khu)</td>
                      <td className="px-3 py-3 text-center font-tabular">
                        {totals.blockCount} / {totals.accommodationRooms}
                      </td>
                      <td className="px-3 py-3 text-right font-tabular">{totals.activeWorkers.toLocaleString('vi-VN')}</td>
                      <td className="px-3 py-3 text-right font-tabular">{totals.totalCapacity.toLocaleString('vi-VN')}</td>
                      <td className="px-3 py-3 text-right font-tabular text-ok">{totals.vacantBeds.toLocaleString('vi-VN')}</td>
                      <td className="px-3 py-3 font-mono text-right">{totals.occupancyPct}%</td>
                      <td className="px-3 py-3 text-center font-tabular">{totals.tamTruPct}%</td>
                      <td className="px-3 py-3 text-center font-tabular">{totals.openTickets}</td>
                      <td className="px-3 py-3 text-center font-tabular">{totals.lockedRooms}</td>
                      <td className="px-3 py-3" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          {chartData.length > 0 && (
            <div className="bg-surf rounded-2xl border border-bdr p-4">
              <h3 className="text-sm font-bold text-tx mb-3">Biểu đồ so sánh Đang ở vs Giường trống giữa các khu</h3>
              <div className="w-full h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--bdr)" />
                    <XAxis dataKey="name" tick={{ fill: 'var(--mu)', fontSize: 12 }} />
                    <YAxis tick={{ fill: 'var(--mu)', fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surf)',
                        borderColor: 'var(--bdr2)',
                        borderRadius: '12px',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="Đang ở" stackId="a" fill="#2563eb" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="Giường trống" stackId="a" fill="#10b981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── VIEW B: PER-ZONE DRILLDOWN ── */}
      {focusedDetail && (
        <div className="space-y-5">
          {/* Block Summary Cards */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-tx">Phân rã theo từng dãy</h3>
              <div className="flex items-center gap-2 text-xs">
                <Link
                  href={`/worker-management?ktx=${encodeURIComponent(focusedDetail.summary.ktxName)}`}
                  className="text-lnk font-semibold hover:underline"
                >
                  Danh sách công nhân →
                </Link>
                <span className="text-bdr2">·</span>
                <Link
                  href={`/bed-management`}
                  className="text-lnk font-semibold hover:underline"
                >
                  Sơ đồ phòng & giường →
                </Link>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {focusedDetail.blocks.map(b => (
                <div key={b.day} className="bg-surf rounded-2xl border border-bdr p-3.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-sm font-bold text-tx">{b.day}</span>
                    <span className="text-[11px] font-mono font-bold text-mu">{b.roomCount}P</span>
                  </div>
                  <div className="text-xs text-mu mb-2">
                    <span className="font-bold text-tx">{b.activeWorkers}</span>/{b.capacity} giường · Trống{' '}
                    <span className="font-bold text-ok">{b.vacantBeds}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-canvas overflow-hidden mb-2">
                    <div
                      className={`h-full rounded-full ${occupancyTone(b.occupancyPct)}`}
                      style={{ width: `${Math.min(100, b.occupancyPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-mu">
                    <span>{b.occupancyPct}% lấp đầy</span>
                    <span>
                      {b.openTickets > 0 ? `${b.openTickets} sự cố` : 'Ổn định'}
                      {b.lockedRooms > 0 ? ` · ${b.lockedRooms} khóa` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Side-by-side: Top Units & Ticket Categories */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-surf rounded-2xl border border-bdr p-4">
              <h3 className="text-sm font-bold text-tx mb-3">Đơn vị / Nhà thầu cư trú nhiều nhất</h3>
              {focusedDetail.topUnits.length === 0 ? (
                <p className="text-xs text-mu py-4">Chưa có công nhân cư trú tại khu này.</p>
              ) : (
                <div className="space-y-2.5">
                  {focusedDetail.topUnits.map(u => (
                    <div key={u.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-tx truncate pr-2">{u.name}</span>
                        <span className="font-mono font-bold text-tx shrink-0">
                          {u.count} ({u.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-canvas overflow-hidden">
                        <div className="h-full rounded-full bg-pri2" style={{ width: `${Math.max(3, u.pct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-surf rounded-2xl border border-bdr p-4">
              <h3 className="text-sm font-bold text-tx mb-3">Phiếu bảo trì đang mở theo hạng mục</h3>
              {focusedDetail.ticketsByCategory.length === 0 ? (
                <p className="text-xs text-mu py-4">Không có sự cố bảo trì nào đang mở tại khu này.</p>
              ) : (
                <div className="space-y-2">
                  {focusedDetail.ticketsByCategory.map(tc => (
                    <div
                      key={tc.category}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-canvas border border-bdr text-xs"
                    >
                      <span className="font-semibold text-tx">{tc.label}</span>
                      <span className="font-mono font-bold text-wn">{tc.count} phiếu</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Room-level Drilldown Table */}
          <div className="bg-surf rounded-2xl border border-bdr overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-tx">Chi tiết từng phòng ({filteredRooms.length}/{focusedDetail.rooms.length})</h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="text-mu absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={roomSearch}
                    onChange={e => setRoomSearch(e.target.value)}
                    placeholder="Tìm dãy, phòng..."
                    className="pl-7 pr-3 py-1.5 rounded-xl bg-canvas border border-bdr text-xs text-tx focus:outline-none focus:border-pri2 w-40"
                  />
                </div>
                <select
                  value={roomFilter}
                  onChange={e => setRoomFilter(e.target.value as RoomFilter)}
                  className="px-2.5 py-1.5 rounded-xl bg-canvas border border-bdr text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                >
                  <option value="all">Tất cả phòng</option>
                  <option value="vacant">Còn giường trống</option>
                  <option value="full">Đã đầy</option>
                  <option value="locked">Đang khóa</option>
                  <option value="single">Ở đơn lẻ (1 người)</option>
                </select>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-left border-collapse min-w-[640px]">
                <thead className="sticky top-0 bg-canvas border-b border-bdr text-[11px] font-bold uppercase tracking-wider text-mu z-10">
                  <tr>
                    <th className="px-4 py-2.5">Dãy</th>
                    <th className="px-3 py-2.5">Phòng</th>
                    <th className="px-3 py-2.5 text-right">Đang ở / Sức chứa</th>
                    <th className="px-3 py-2.5 text-right">Trống</th>
                    <th className="px-3 py-2.5 text-center">Nam / Nữ</th>
                    <th className="px-3 py-2.5 text-center">Trạng thái</th>
                    <th className="px-3 py-2.5 text-center">Sự cố</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr/70 text-xs">
                  {filteredRooms.map(r => (
                    <tr key={`${r.day}-${r.room}`} className="hover:bg-act/45">
                      <td className="px-4 py-2.5 font-semibold text-tx">{r.day}</td>
                      <td className="px-3 py-2.5 font-bold text-tx">{r.room}</td>
                      <td className="px-3 py-2.5 text-right font-tabular">
                        <span className="font-bold text-tx">{r.activeWorkers}</span>
                        <span className="text-mu"> / {r.capacity}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold font-tabular text-ok">{r.vacantBeds}</td>
                      <td className="px-3 py-2.5 text-center font-tabular text-mu">
                        {r.maleCount} / {r.femaleCount}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {r.locked ? (
                          <span className="inline-flex items-center gap-1 text-wn font-bold">
                            <Lock size={11} /> Khóa
                          </span>
                        ) : r.activeWorkers === 1 && r.capacity >= 4 ? (
                          <span className="text-wn font-semibold">1 người</span>
                        ) : r.vacantBeds === 0 && r.capacity > 0 ? (
                          <span className="text-dgr font-semibold">Đầy</span>
                        ) : (
                          <span className="text-ok font-semibold">Mở</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center font-tabular">
                        {r.openTickets > 0 ? (
                          <span className="font-bold text-dgr">{r.openTickets}</span>
                        ) : (
                          <span className="text-mu">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredRooms.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-mu">
                        Không có phòng nào khớp bộ lọc hiện tại.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
