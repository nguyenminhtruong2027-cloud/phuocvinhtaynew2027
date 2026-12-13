'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, FileSpreadsheet, Loader2, Calculator, Building2, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { Worker } from '@/data/workers';
import { loadDepartedStore, type DepartedWorkerRecord } from '@/lib/departedWorkers';
import { getVNDateString } from '@/lib/vnDate';
import {
  computeContractorReconciliation,
  exportContractorReconciliationExcel,
  type ReconciliationGroupBy,
} from '@/lib/contractorReconciliation';

function getMonthRange(offsetMonths = 0): { from: string; to: string } {
  const todayStr = getVNDateString();
  const [y, m] = todayStr.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1 + offsetMonths, 1));
  const end =
    offsetMonths === 0
      ? new Date(`${todayStr}T00:00:00Z`)
      : new Date(Date.UTC(y, m + offsetMonths, 0));
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
  return { from: fmt(start), to: fmt(end) };
}

function getLastNDaysRange(days: number): { from: string; to: string } {
  const todayStr = getVNDateString();
  const [y, m, d] = todayStr.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, d - (days - 1)));
  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
      dt.getUTCDate()
    ).padStart(2, '0')}`;
  return { from: fmt(start), to: todayStr };
}

interface Props {
  workers: Worker[];
  ktxFilter: string;
  dayFilter: string;
  isAdmin: boolean;
  canWriteBlock: (day: string, ktx?: string) => boolean;
}

export default function ContractorReconciliationPanel({
  workers,
  ktxFilter,
  dayFilter,
  isAdmin,
  canWriteBlock,
}: Props) {
  const initialRange = useMemo(() => getMonthRange(0), []);
  const [fromDate, setFromDate] = useState<string>(initialRange.from);
  const [toDate, setToDate] = useState<string>(initialRange.to);
  const [groupBy, setGroupBy] = useState<ReconciliationGroupBy>('donVi');
  const [departed, setDeparted] = useState<DepartedWorkerRecord[]>([]);
  const [loadingDeparted, setLoadingDeparted] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    setLoadingDeparted(true);
    loadDepartedStore()
      .then(list => {
        if (active) setDeparted(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDeparted(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const report = useMemo(() => {
    return computeContractorReconciliation({
      activeWorkers: workers,
      departedRecords: departed,
      fromDateYmd: fromDate,
      toDateYmd: toDate,
      groupBy,
      ktxFilter,
      dayFilter,
      allowBlockFn: isAdmin ? undefined : (day, ktx) => canWriteBlock(day, ktx),
    });
  }, [workers, departed, fromDate, toDate, groupBy, ktxFilter, dayFilter, isAdmin, canWriteBlock]);

  const handleExport = () => {
    if (report.rows.length === 0) {
      toast.info('Không có dữ liệu lưu trú trong khoảng thời gian đã chọn.');
      return;
    }
    const label = [
      ktxFilter === 'all' ? 'Tất cả KTX' : ktxFilter,
      dayFilter === 'all' ? '' : dayFilter,
    ]
      .filter(Boolean)
      .join(' · ');
    const ok = exportContractorReconciliationExcel(report, groupBy, label);
    if (ok) {
      toast.success(`Đã xuất bảng đối soát ${report.rows.length} đơn vị (${report.periodDays} ngày)`);
    } else {
      toast.error('Không thể xuất file Excel.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Period & Grouping Controls */}
      <div className="rounded-2xl border border-bdr bg-surf p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-tx flex items-center gap-2">
              <Calculator size={16} className="text-lnk" />
              <span>Đối soát Quân số &amp; Ngày công Lưu trú theo Kỳ</span>
            </h3>
            <p className="text-xs text-mu mt-0.5">
              Tự động cộng gộp cả công nhân đang lưu trú và lịch sử công nhân đã rời KTX để chốt ngày-người chính xác cho Nhà thầu / Ban Chỉ Huy.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExport}
            disabled={report.rows.length === 0}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-ok2 hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
          >
            <FileSpreadsheet size={14} />
            <span>Xuất Excel đối soát (3 chữ ký)</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-page border border-bdr">
            <button
              type="button"
              onClick={() => {
                const r = getMonthRange(0);
                setFromDate(r.from);
                setToDate(r.to);
              }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold text-tx hover:bg-surf cursor-pointer"
            >
              Tháng này
            </button>
            <button
              type="button"
              onClick={() => {
                const r = getMonthRange(-1);
                setFromDate(r.from);
                setToDate(r.to);
              }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold text-tx hover:bg-surf cursor-pointer"
            >
              Tháng trước
            </button>
            <button
              type="button"
              onClick={() => {
                const r = getLastNDaysRange(30);
                setFromDate(r.from);
                setToDate(r.to);
              }}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold text-tx hover:bg-surf cursor-pointer"
            >
              30 ngày qua
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-page text-xs text-tx">
            <Calendar size={13} className="text-mu" />
            <span className="text-mu font-medium">Từ:</span>
            <input
              type="date"
              value={fromDate}
              onChange={e => setFromDate(e.target.value || fromDate)}
              className="bg-transparent font-mono font-semibold text-tx focus:outline-none"
            />
          </label>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-page text-xs text-tx">
            <span className="text-mu font-medium">Đến:</span>
            <input
              type="date"
              value={toDate}
              onChange={e => setToDate(e.target.value || toDate)}
              className="bg-transparent font-mono font-semibold text-tx focus:outline-none"
            />
          </label>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-page border border-bdr ml-auto">
            <button
              type="button"
              onClick={() => setGroupBy('donVi')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                groupBy === 'donVi' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
              }`}
            >
              <Building2 size={12} /> Đơn vị / Nhà thầu
            </button>
            <button
              type="button"
              onClick={() => setGroupBy('tieuDoan')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                groupBy === 'tieuDoan' ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
              }`}
            >
              <Users size={12} /> Tiểu đoàn / Đội
            </button>
          </div>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-mu">Chu kỳ đối soát</div>
          <div className="text-xl font-extrabold font-mono font-tabular text-tx mt-1">
            {report.periodDays} ngày
          </div>
          <p className="text-[11px] text-mu mt-0.5">{report.rows.length} nhóm phát sinh lưu trú</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-mu">Biến động trong kỳ</div>
          <div className="text-xl font-extrabold font-mono font-tabular mt-1 flex items-center gap-2">
            <span className="text-ok">+{report.totals.checkInCount}</span>
            <span className="text-mu text-sm">/</span>
            <span className="text-dgr">-{report.totals.checkOutCount}</span>
          </div>
          <p className="text-[11px] text-mu mt-0.5">
            Đầu kỳ {report.totals.openingCount} → Cuối kỳ {report.totals.closingCount}
          </p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-lnk">Tổng ngày-người</div>
          <div className="text-xl font-extrabold font-mono font-tabular text-lnk mt-1">
            {report.totals.residentDays.toLocaleString('vi-VN')}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Tổng công lưu trú quy đổi</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-mu">Bình quân / ngày</div>
          <div className="text-xl font-extrabold font-mono font-tabular text-tx mt-1">
            {report.totals.avgDailyHeadcount.toLocaleString('vi-VN')}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Người lưu trú trung bình mỗi ngày</p>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-bdr bg-surf overflow-hidden">
        {loadingDeparted && (
          <div className="px-4 py-2 bg-page/60 border-b border-bdr flex items-center gap-2 text-xs text-mu">
            <Loader2 size={13} className="animate-spin text-lnk" />
            <span>Đang nạp thêm lịch sử công nhân đã rời KTX để tính chính xác ngày công...</span>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-bdr bg-page/70 text-[11px] font-bold uppercase tracking-wider text-mu">
                <th className="py-2.5 px-3.5 w-10 text-center">STT</th>
                <th className="py-2.5 px-3.5">
                  {groupBy === 'tieuDoan' ? 'Tiểu đoàn / Đội' : 'Đơn vị / Nhà thầu'}
                </th>
                <th className="py-2.5 px-3 text-right">Đầu kỳ</th>
                <th className="py-2.5 px-3 text-right text-ok">Vào mới</th>
                <th className="py-2.5 px-3 text-right text-dgr">Rời KTX</th>
                <th className="py-2.5 px-3 text-right">Cuối kỳ</th>
                <th className="py-2.5 px-3.5 text-right text-lnk">Ngày-người</th>
                <th className="py-2.5 px-3.5 text-right">BQ/ngày</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bdr text-xs">
              {report.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-mu">
                    Không có phát sinh lưu trú trong khoảng thời gian đã chọn.
                  </td>
                </tr>
              ) : (
                <>
                  {report.rows.map((r, idx) => (
                    <tr key={r.groupKey} className="hover:bg-act/35 transition-colors">
                      <td className="py-2.5 px-3.5 text-center font-mono text-mu">{idx + 1}</td>
                      <td className="py-2.5 px-3.5 font-bold text-tx">{r.groupName}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-tabular text-tx">
                        {r.openingCount.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-tabular text-ok font-semibold">
                        +{r.checkInCount.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-tabular text-dgr font-semibold">
                        -{r.checkOutCount.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-tabular font-bold text-tx">
                        {r.closingCount.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-tabular font-extrabold text-lnk">
                        {r.residentDays.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-tabular text-mu">
                        {r.avgDailyHeadcount.toLocaleString('vi-VN')}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-page/80 font-extrabold border-t-2 border-bdr2 text-tx">
                    <td className="py-2.5 px-3.5 text-center">—</td>
                    <td className="py-2.5 px-3.5 uppercase">TỔNG CỘNG</td>
                    <td className="py-2.5 px-3 text-right font-mono font-tabular">
                      {report.totals.openingCount.toLocaleString('vi-VN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-tabular text-ok">
                      +{report.totals.checkInCount.toLocaleString('vi-VN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-tabular text-dgr">
                      -{report.totals.checkOutCount.toLocaleString('vi-VN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-tabular">
                      {report.totals.closingCount.toLocaleString('vi-VN')}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono font-tabular text-lnk">
                      {report.totals.residentDays.toLocaleString('vi-VN')}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono font-tabular">
                      {report.totals.avgDailyHeadcount.toLocaleString('vi-VN')}
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
