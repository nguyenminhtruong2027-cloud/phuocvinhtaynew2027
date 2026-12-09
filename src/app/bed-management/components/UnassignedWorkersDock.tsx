'use client';

import React, { useMemo, useState } from 'react';
import { GripVertical, Search, UserPlus, Wand2, X } from 'lucide-react';
import { removeAccents } from '@/data/workers';

export interface UnassignedWorkerItem {
  id: string;
  hoVaTen: string;
  maNV: string;
  cccd: string;
  donVi: string;
  gioiTinh: string;
  soDienThoai: string;
  ngayVaoKTX: string;
  ktx: string;
  day: string;
  phongSo: string;
  giuong: string;
}

interface UnassignedWorkersDockProps {
  workers: UnassignedWorkerItem[];
  pickedWorkerId: string | null;
  onPickWorker: (worker: UnassignedWorkerItem | null) => void;
  onOpenBatchTab: () => void;
  onClose?: () => void;
}

export default function UnassignedWorkersDock({
  workers,
  pickedWorkerId,
  onPickWorker,
  onOpenBatchTab,
  onClose,
}: UnassignedWorkersDockProps) {
  const [search, setSearch] = useState('');
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | 'nam' | 'nu'>('all');

  const unitOptions = useMemo(() => {
    const counts = new Map<string, number>();
    workers.forEach(w => {
      const u = (w.donVi || 'Chưa rõ').trim();
      counts.set(u, (counts.get(u) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [workers]);

  const filtered = useMemo(() => {
    const q = removeAccents(search.trim()).toLowerCase();
    return workers.filter(w => {
      if (unitFilter !== 'all' && (w.donVi || 'Chưa rõ').trim() !== unitFilter) return false;
      if (genderFilter !== 'all') {
        const g = (w.gioiTinh || '').toLowerCase();
        const isNu = g === 'nữ' || g === 'nu' || g === 'female' || g.includes('nữ');
        if (genderFilter === 'nu' && !isNu) return false;
        if (genderFilter === 'nam' && isNu) return false;
      }
      if (!q) return true;
      const hay = removeAccents(`${w.hoVaTen} ${w.maNV} ${w.donVi} ${w.soDienThoai}`).toLowerCase();
      return hay.includes(q);
    });
  }, [workers, search, unitFilter, genderFilter]);

  const pickedWorker = useMemo(
    () => (pickedWorkerId ? workers.find(w => w.id === pickedWorkerId) || null : null),
    [workers, pickedWorkerId]
  );

  return (
    <aside className="rounded-xl border border-bdr bg-surf flex flex-col max-h-[calc(100vh-210px)] sticky top-4">
      <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-tx truncate">
            Chờ xếp giường <span className="font-mono font-tabular text-wn">({workers.length})</span>
          </h2>
          <p className="text-xs text-mu mt-0.5 truncate">
            Chọn người rồi bấm vào Phòng/Giường, hoặc kéo thả trực tiếp
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer shrink-0"
            aria-label="Đóng danh sách chờ xếp giường"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {pickedWorker && (
        <div className="px-4 py-2.5 bg-bdg/60 border-b border-bdr flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-lnk truncate">
              Đang chọn: {pickedWorker.hoVaTen}
            </p>
            <p className="text-[11px] text-mu truncate">
              Bấm vào thẻ phòng hoặc giường trống để xếp ngay
            </p>
          </div>
          <button
            type="button"
            onClick={() => onPickWorker(null)}
            className="px-2 py-1 rounded-md text-xs font-medium text-tx bg-surf border border-bdr hover:bg-act cursor-pointer shrink-0 whitespace-nowrap"
          >
            Hủy chọn
          </button>
        </div>
      )}

      <div className="px-3.5 py-2.5 border-b border-bdr space-y-2">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ic" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Tìm tên, mã NV, đơn vị..."
            className="w-full bg-page border border-bdr2 text-tx placeholder-mu rounded-lg pl-8 pr-7 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-pri2/40"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ic hover:text-tx"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={unitFilter}
            onChange={e => setUnitFilter(e.target.value)}
            className="flex-1 min-w-0 bg-page border border-bdr2 text-tx rounded-lg px-2 py-1 text-xs focus:outline-none cursor-pointer"
          >
            <option value="all">Tất cả đơn vị ({unitOptions.length})</option>
            {unitOptions.map(u => (
              <option key={u.name} value={u.name}>
                {u.name} ({u.count})
              </option>
            ))}
          </select>
          <select
            value={genderFilter}
            onChange={e => setGenderFilter(e.target.value as 'all' | 'nam' | 'nu')}
            className="bg-page border border-bdr2 text-tx rounded-lg px-2 py-1 text-xs focus:outline-none cursor-pointer"
          >
            <option value="all">GT</option>
            <option value="nam">Nam</option>
            <option value="nu">Nữ</option>
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-bdr">
        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-mu">
            {workers.length === 0
              ? 'Tất cả công nhân đang ở đều đã có giường.'
              : 'Không tìm thấy công nhân khớp bộ lọc.'}
          </div>
        ) : (
          filtered.map(w => {
            const isPicked = pickedWorkerId === w.id;
            const isNu = (w.gioiTinh || '').toLowerCase().includes('nữ') || (w.gioiTinh || '').toLowerCase() === 'nu';
            return (
              <button
                key={w.id}
                type="button"
                draggable
                onDragStart={e => {
                  e.dataTransfer.setData(
                    'application/json',
                    JSON.stringify({ type: 'unassigned', workerId: w.id })
                  );
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => onPickWorker(isPicked ? null : w)}
                className={`w-full text-left px-3.5 py-2.5 flex items-center gap-2.5 transition-colors cursor-pointer ${
                  isPicked ? 'bg-bdg/70' : 'hover:bg-act/60'
                }`}
              >
                <GripVertical size={13} className="text-ic shrink-0 cursor-grab" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-tx truncate">{w.hoVaTen}</div>
                  <div className="text-[11px] text-mu flex items-center gap-1.5 mt-0.5 truncate">
                    <span className={isNu ? 'text-pink-tone font-medium' : 'text-lnk font-medium'}>
                      {isNu ? 'Nữ' : 'Nam'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{w.donVi || 'Chưa rõ ĐV'}</span>
                    {w.maNV && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-tabular">{w.maNV}</span>
                      </>
                    )}
                  </div>
                </div>
                <UserPlus
                  size={14}
                  className={`shrink-0 ${isPicked ? 'text-pri2' : 'text-ic'}`}
                />
              </button>
            );
          })
        )}
      </div>

      {workers.length > 0 && (
        <div className="p-3 border-t border-bdr bg-page/50">
          <button
            type="button"
            onClick={onOpenBatchTab}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-pri text-white text-xs font-semibold hover:opacity-95 transition-opacity cursor-pointer whitespace-nowrap"
          >
            <Wand2 size={14} />
            <span>Xếp hàng loạt ({workers.length} người)</span>
          </button>
        </div>
      )}
    </aside>
  );
}
