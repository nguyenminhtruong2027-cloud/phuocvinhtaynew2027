'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BedDouble,
  Box,
  CalendarClock,
  CheckSquare,
  ChevronRight,
  History,
  Lock,
  Printer,
  Square,
  Unlock,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import {
  ROOM_LOCK_REASON_PRESETS,
  RoomLockMap,
  RoomLockMode,
  getRoomLockEntry,
  getRoomLockModeLabel,
  isMaintenanceLockReason,
  isRoomLockOverdue,
  normalizeRoomLockMode,
  normalizeUnlockDate,
} from '@/lib/roomLocks';
import { getVNDateString, getVNDateTimeDisplay } from '@/lib/vnDate';
import { BedReservation } from '@/lib/bedReservations';
import { UnassignedWorkerItem } from './UnassignedWorkersDock';

export interface OverviewBedRow {
  id: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  status: 'empty' | 'occupied' | 'maintenance';
  ma_nv: string | null;
  ho_va_ten: string | null;
  worker_id: string | null;
}

export interface OverviewRoomGroup {
  ktx: string;
  day: string;
  room: string;
  beds: OverviewBedRow[];
  cap: number;
  occupied: number;
  maleCount: number;
  femaleCount: number;
  maintenance: number;
  empty: number;
  overloaded: boolean;
}

type RoomQuickFilter = 'all' | 'has_space' | 'empty_100' | 'full' | 'issues_locked';

interface RoomOverviewBoardProps {
  roomGroups: OverviewRoomGroup[];
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>;
  roomLocks: RoomLockMap;
  getWorkerForBed: (bed?: OverviewBedRow | null) => UnassignedWorkerItem | null;
  getReservationForBed: (bed?: OverviewBedRow | null) => BedReservation | null;
  pickedWorker: UnassignedWorkerItem | null;
  canWriteRoom: (ktx: string, day: string) => boolean;
  onQuickAssignWorkerToRoom: (worker: UnassignedWorkerItem, room: OverviewRoomGroup) => Promise<void>;
  onQuickAssignWorkerToBed: (worker: UnassignedWorkerItem, bed: OverviewBedRow) => Promise<void>;
  onDropWorkerIdOnRoom: (workerId: string, room: OverviewRoomGroup) => void;
  onDropWorkerIdOnBed: (workerId: string, bed: OverviewBedRow) => void;
  onOpenEmptyBedAssign: (bed: OverviewBedRow) => void;
  onOpenBedDrawer: (bed: OverviewBedRow) => void;
  onSetRoomGender: (ktx: string, day: string, room: string, gender: 'male' | 'female' | 'auto') => Promise<void>;
  onToggleRoomLock: (
    ktx: string,
    day: string,
    room: string,
    locked: boolean,
    reason?: string,
    extra?: { lockMode?: RoomLockMode; unlockAt?: string | null }
  ) => Promise<void>;
  onBulkToggleRoomLock?: (
    rooms: OverviewRoomGroup[],
    locked: boolean,
    options?: { reason?: string; lockMode?: RoomLockMode; unlockAt?: string | null }
  ) => Promise<void>;
  onPrintRoomRoster: (room: OverviewRoomGroup) => Promise<void>;
  onPrintDayRosters: (dayLabel: string, rooms: OverviewRoomGroup[]) => Promise<void>;
  roomTicketCounts?: Record<string, number>;
  busy?: boolean;
}

function formatDateYmdVN(ymd?: string | null, short = false): string {
  const clean = normalizeUnlockDate(ymd);
  if (!clean) return '';
  const [y, m, d] = clean.split('-');
  return short ? `${d}/${m}` : `${d}/${m}/${y}`;
}

function getRoomGenderDisplay(
  room: OverviewRoomGroup,
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>
): { code: 'male' | 'female' | 'mixed' | 'empty'; label: string; manual: 'male' | 'female' | 'auto' } {
  const key = `${room.ktx}||${room.day}||${room.room}`;
  const manual = roomGenderMap[key] || roomGenderMap[`${room.ktx}||${room.day}||Phòng ${room.room}`] || 'auto';
  if (manual === 'male') return { code: 'male', label: 'Phòng Nam', manual };
  if (manual === 'female') return { code: 'female', label: 'Phòng Nữ', manual };
  if (room.occupied === 0) return { code: 'empty', label: 'Trống', manual: 'auto' };
  if (room.maleCount > 0 && room.femaleCount > 0) return { code: 'mixed', label: 'Hỗn hợp', manual: 'auto' };
  if (room.femaleCount > 0) return { code: 'female', label: 'Phòng Nữ', manual: 'auto' };
  return { code: 'male', label: 'Phòng Nam', manual: 'auto' };
}

function isWorkerCompatibleWithRoom(
  worker: UnassignedWorkerItem,
  room: OverviewRoomGroup,
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>,
  isLocked: boolean
): { ok: boolean; reason?: string } {
  if (isLocked) return { ok: false, reason: 'Phòng đang khóa' };
  const freeBed = room.beds.find(b => b.status === 'empty');
  if (!freeBed) return { ok: false, reason: 'Hết giường trống' };
  const gInfo = getRoomGenderDisplay(room, roomGenderMap);
  const wg = (worker.gioiTinh || '').toLowerCase();
  const isNu = wg === 'nữ' || wg === 'nu' || wg === 'female' || wg.includes('nữ');
  if (isNu && gInfo.code === 'male') return { ok: false, reason: 'Phòng Nam' };
  if (!isNu && gInfo.code === 'female') return { ok: false, reason: 'Phòng Nữ' };
  return { ok: true };
}

export default function RoomOverviewBoard({
  roomGroups,
  roomGenderMap,
  roomLocks,
  getWorkerForBed,
  getReservationForBed,
  pickedWorker,
  canWriteRoom,
  onQuickAssignWorkerToRoom,
  onQuickAssignWorkerToBed,
  onDropWorkerIdOnRoom,
  onDropWorkerIdOnBed,
  onOpenEmptyBedAssign,
  onOpenBedDrawer,
  onSetRoomGender,
  onToggleRoomLock,
  onBulkToggleRoomLock,
  onPrintRoomRoster,
  onPrintDayRosters,
  roomTicketCounts,
  busy = false,
}: RoomOverviewBoardProps) {
  const [selectedDay, setSelectedDay] = useState<string>('ALL');
  const [quickFilter, setQuickFilter] = useState<RoomQuickFilter>('all');
  const [activeRoomKey, setActiveRoomKey] = useState<string | null>(null);
  const [dragOverRoomKey, setDragOverRoomKey] = useState<string | null>(null);
  const [dragOverBedId, setDragOverBedId] = useState<string | null>(null);
  const [printingRoomKey, setPrintingRoomKey] = useState<string | null>(null);
  const [lockReasonDraft, setLockReasonDraft] = useState<string>('');
  const [lockModeDraft, setLockModeDraft] = useState<RoomLockMode>('intake_only');
  const [lockUnlockAtDraft, setLockUnlockAtDraft] = useState<string>('');
  const [showLockReasonBox, setShowLockReasonBox] = useState<boolean>(false);
  const [isLockSubmitting, setIsLockSubmitting] = useState<boolean>(false);
  const [lockSubmitError, setLockSubmitError] = useState<string>('');

  const [bulkMode, setBulkMode] = useState<boolean>(false);
  const [selectedBulkKeys, setSelectedBulkKeys] = useState<string[]>([]);
  const [bulkLockReason, setBulkLockReason] = useState<string>(ROOM_LOCK_REASON_PRESETS[0]);
  const [bulkLockMode, setBulkLockMode] = useState<RoomLockMode>('intake_only');
  const [bulkUnlockAt, setBulkUnlockAt] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);
  const todayVN = useMemo(() => getVNDateString(), []);

  const dayTabs = useMemo(() => {
    const map = new Map<string, { day: string; rooms: number; emptyBeds: number; occupied: number; cap: number }>();
    roomGroups.forEach(r => {
      const cur = map.get(r.day) || { day: r.day, rooms: 0, emptyBeds: 0, occupied: 0, cap: 0 };
      cur.rooms += 1;
      cur.emptyBeds += r.empty;
      cur.occupied += r.occupied;
      cur.cap += r.beds.length;
      map.set(r.day, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day, 'vi', { numeric: true }));
  }, [roomGroups]);

  const effectiveDay = useMemo(() => {
    if (selectedDay === 'ALL') return 'ALL';
    return dayTabs.some(d => d.day === selectedDay) ? selectedDay : 'ALL';
  }, [selectedDay, dayTabs]);

  const dayScopedRooms = useMemo(() => {
    return effectiveDay === 'ALL' ? roomGroups : roomGroups.filter(r => r.day === effectiveDay);
  }, [roomGroups, effectiveDay]);

  const issueLockStats = useMemo(() => {
    let issuesLocked = 0;
    let overdueLocks = 0;
    for (const r of dayScopedRooms) {
      const lockEntry = getRoomLockEntry(roomLocks, r.ktx, r.day, r.room);
      const locked = Boolean(lockEntry);
      const roomKey = `${r.ktx}||${r.day}||${r.room}`;
      const openTickets = roomTicketCounts?.[roomKey] || 0;
      if (locked || r.maintenance > 0 || openTickets > 0 || r.overloaded) {
        issuesLocked += 1;
      }
      if (isRoomLockOverdue(lockEntry, todayVN)) {
        overdueLocks += 1;
      }
    }
    return { issuesLocked, overdueLocks };
  }, [dayScopedRooms, roomLocks, roomTicketCounts, todayVN]);

  const filteredRooms = useMemo(() => {
    return dayScopedRooms.filter(r => {
      const locked = Boolean(getRoomLockEntry(roomLocks, r.ktx, r.day, r.room));
      const reservedInRoom = r.beds.filter(b => Boolean(getReservationForBed(b))).length;
      const availableEmpty = Math.max(0, r.empty - reservedInRoom);

      if (quickFilter === 'has_space') return !locked && availableEmpty > 0;
      if (quickFilter === 'empty_100') return !locked && r.occupied === 0 && r.beds.length > 0;
      if (quickFilter === 'full') return r.beds.length > 0 && availableEmpty === 0;
      const roomKey = `${r.ktx}||${r.day}||${r.room}`;
      const openTickets = roomTicketCounts?.[roomKey] || 0;
      if (quickFilter === 'issues_locked') return locked || r.maintenance > 0 || openTickets > 0 || r.overloaded;
      return true;
    });
  }, [dayScopedRooms, quickFilter, roomLocks, getReservationForBed, roomTicketCounts]);

  const writableFilteredRooms = useMemo(
    () => filteredRooms.filter(r => canWriteRoom(r.ktx, r.day)),
    [filteredRooms, canWriteRoom]
  );

  const selectedBulkKeySet = useMemo(() => new Set(selectedBulkKeys), [selectedBulkKeys]);

  const selectedBulkRooms = useMemo(
    () => writableFilteredRooms.filter(r => selectedBulkKeySet.has(`${r.ktx}||${r.day}||${r.room}`)),
    [writableFilteredRooms, selectedBulkKeySet]
  );

  const toggleBulkKey = (roomKey: string) => {
    setSelectedBulkKeys(prev =>
      prev.includes(roomKey) ? prev.filter(k => k !== roomKey) : [...prev, roomKey]
    );
  };

  const handleBulkAction = async (locked: boolean) => {
    if (!onBulkToggleRoomLock || selectedBulkRooms.length === 0) return;
    setBulkBusy(true);
    try {
      await onBulkToggleRoomLock(selectedBulkRooms, locked, {
        reason: bulkLockReason.trim() || ROOM_LOCK_REASON_PRESETS[0],
        lockMode: bulkLockMode,
        unlockAt: normalizeUnlockDate(bulkUnlockAt),
      });
      setSelectedBulkKeys([]);
      setBulkMode(false);
    } finally {
      setBulkBusy(false);
    }
  };

  const groupedByDay = useMemo(() => {
    const map = new Map<string, { ktx: string; day: string; rooms: OverviewRoomGroup[] }>();
    filteredRooms.forEach(r => {
      const key = `${r.ktx}||${r.day}`;
      if (!map.has(key)) map.set(key, { ktx: r.ktx, day: r.day, rooms: [] });
      map.get(key)!.rooms.push(r);
    });
    return Array.from(map.values());
  }, [filteredRooms]);

  const activeRoom = useMemo(() => {
    if (!activeRoomKey) return null;
    return roomGroups.find(r => `${r.ktx}||${r.day}||${r.room}` === activeRoomKey) || null;
  }, [roomGroups, activeRoomKey]);

  const activeRoomBunks = useMemo(() => {
    if (!activeRoom) return [];
    const sorted = [...activeRoom.beds].sort((a, b) => {
      const na = parseInt(String(a.giuong || '999').replace(/\D/g, ''), 10) || 999;
      const nb = parseInt(String(b.giuong || '999').replace(/\D/g, ''), 10) || 999;
      return na - nb;
    });
    const pairs: Array<{ setIndex: number; lower: OverviewBedRow | null; upper: OverviewBedRow | null }> = [];
    for (let i = 0; i < sorted.length; i += 2) {
      pairs.push({
        setIndex: Math.floor(i / 2) + 1,
        lower: sorted[i] || null,
        upper: sorted[i + 1] || null,
      });
    }
    return pairs;
  }, [activeRoom]);

  const getPrimaryUnitForRoom = (room: OverviewRoomGroup): string => {
    const counts = new Map<string, number>();
    room.beds.forEach(b => {
      if (b.status !== 'occupied') return;
      const w = getWorkerForBed(b);
      const unit = (w?.donVi || '').trim();
      if (unit) counts.set(unit, (counts.get(unit) || 0) + 1);
    });
    if (counts.size === 0) return '';
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    return sorted.length === 1 ? sorted[0][0] : `${sorted[0][0]} +${sorted.length - 1}`;
  };

  const handlePrintRoom = async (room: OverviewRoomGroup) => {
    const key = `${room.ktx}||${room.day}||${room.room}`;
    setPrintingRoomKey(key);
    try {
      await onPrintRoomRoster(room);
    } finally {
      setPrintingRoomKey(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Quick Day Switcher & Room State Filter */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
        {/* Day switcher */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr overflow-x-auto">
          <button
            type="button"
            onClick={() => setSelectedDay('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              effectiveDay === 'ALL'
                ? 'bg-pri text-white'
                : 'text-mu hover:text-tx hover:bg-act/60'
            }`}
          >
            Tất cả dãy ({roomGroups.length}P)
          </button>
          {dayTabs.map(d => (
            <button
              key={d.day}
              type="button"
              onClick={() => setSelectedDay(d.day)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                effectiveDay === d.day
                  ? 'bg-pri text-white'
                  : 'text-mu hover:text-tx hover:bg-act/60'
              }`}
            >
              {d.day} <span className="opacity-75 font-mono font-tabular">({d.rooms}P)</span>
            </button>
          ))}
        </div>

        {/* Room occupancy filter + Bulk Lock toggle */}
        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'has_space', label: 'Còn chỗ' },
                { id: 'empty_100', label: 'Trống 100%' },
                { id: 'full', label: 'Đã đầy' },
                {
                  id: 'issues_locked',
                  label:
                    issueLockStats.issuesLocked > 0
                      ? `Khóa / Bảo trì (${issueLockStats.issuesLocked})`
                      : 'Khóa / Bảo trì',
                },
              ] as Array<{ id: RoomQuickFilter; label: string }>
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQuickFilter(tab.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  quickFilter === tab.id
                    ? 'bg-act text-tx font-semibold border border-bdr2'
                    : 'text-mu hover:text-tx'
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === 'issues_locked' && issueLockStats.overdueLocks > 0 && (
                  <span
                    className="inline-flex items-center px-1 py-0.2 rounded bg-dgr/15 text-dgr text-[10px] font-bold font-tabular"
                    title={`${issueLockStats.overdueLocks} phòng quá hạn mở khóa`}
                  >
                    {issueLockStats.overdueLocks}!
                  </span>
                )}
              </button>
            ))}
          </div>

          {onBulkToggleRoomLock && writableFilteredRooms.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setBulkMode(prev => {
                  if (prev) setSelectedBulkKeys([]);
                  return !prev;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                bulkMode
                  ? 'border-wn bg-wn/15 text-wn'
                  : 'border-bdr bg-surf text-tx hover:bg-act'
              }`}
              title="Chọn nhiều phòng để khóa hoặc mở khóa cùng lúc"
            >
              <CheckSquare size={13} />
              <span>{bulkMode ? 'Hủy chọn' : 'Chọn nhiều phòng'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Bulk Lock / Unlock Action Bar */}
      {bulkMode && onBulkToggleRoomLock && (
        <div className="rounded-xl border border-wn/50 bg-surf p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-tx">
              <Lock size={14} className="text-wn" />
              <span>
                Đang chọn <strong className="text-wn font-tabular">{selectedBulkRooms.length}</strong> / {writableFilteredRooms.length} phòng có quyền sửa
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedBulkKeys(writableFilteredRooms.map(r => `${r.ktx}||${r.day}||${r.room}`))
                }
                className="px-2 py-1 rounded-md border border-bdr bg-page text-[11px] font-medium text-tx hover:bg-act cursor-pointer"
              >
                Chọn tất cả đang lọc
              </button>
              <button
                type="button"
                onClick={() => setSelectedBulkKeys([])}
                className="px-2 py-1 rounded-md border border-bdr bg-page text-[11px] font-medium text-mu hover:text-tx cursor-pointer"
              >
                Bỏ chọn
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-page border border-bdr text-[11px]">
              {(
                [
                  { id: 'intake_only', label: 'Chỉ khóa nhận thêm' },
                  { id: 'full_block', label: 'Khóa toàn bộ' },
                ] as const
              ).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBulkLockMode(opt.id)}
                  className={`px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                    bulkLockMode === opt.id
                      ? 'bg-wn text-white'
                      : 'text-mu hover:text-tx'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <input
              value={bulkLockReason}
              onChange={e => setBulkLockReason(e.target.value)}
              placeholder="Lý do khóa hàng loạt..."
              className="flex-1 min-w-[180px] bg-page border border-bdr2 rounded-lg px-2.5 py-1.5 text-xs text-tx focus:outline-none"
            />

            <label className="inline-flex items-center gap-1.5 text-[11px] text-mu whitespace-nowrap">
              <CalendarClock size={12} />
              <span>Mở lại:</span>
              <input
                type="date"
                value={bulkUnlockAt}
                min={todayVN}
                onChange={e => setBulkUnlockAt(e.target.value)}
                className="bg-page border border-bdr2 rounded-lg px-2 py-1 text-xs text-tx focus:outline-none"
              />
            </label>

            <button
              type="button"
              disabled={bulkBusy || busy || selectedBulkRooms.length === 0}
              onClick={() => void handleBulkAction(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-wn text-white text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <Lock size={12} />
              <span>{bulkBusy ? 'Đang xử lý...' : `Khóa (${selectedBulkRooms.length})`}</span>
            </button>

            <button
              type="button"
              disabled={bulkBusy || busy || selectedBulkRooms.length === 0}
              onClick={() => void handleBulkAction(false)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-bdr2 bg-page text-tx hover:bg-act text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <Unlock size={12} />
              <span>Mở khóa ({selectedBulkRooms.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {ROOM_LOCK_REASON_PRESETS.map(preset => (
              <button
                key={preset}
                type="button"
                onClick={() => setBulkLockReason(preset)}
                className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium cursor-pointer transition-colors ${
                  bulkLockReason === preset
                    ? 'border-wn bg-wn/15 text-wn'
                    : 'border-bdr bg-page text-mu hover:text-tx'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Content: Room Cards Grid + Optional Side-by-Side Room Detail Drawer */}
      <div className={`grid gap-4 items-start ${activeRoom ? 'grid-cols-1 xl:grid-cols-12' : 'grid-cols-1'}`}>
        {/* Room Grid */}
        <div className={activeRoom ? 'xl:col-span-7 space-y-5' : 'space-y-5'}>
          {groupedByDay.length === 0 ? (
            <div className="rounded-xl border border-bdr bg-surf p-10 text-center space-y-1.5">
              <BedDouble size={28} className="mx-auto text-ic" />
              <p className="text-sm font-semibold text-tx">Không có phòng nào khớp bộ lọc</p>
              <p className="text-xs text-mu">Thử chuyển sang &ldquo;Tất cả&rdquo; hoặc chọn dãy nhà khác.</p>
            </div>
          ) : (
            groupedByDay.map(section => {
              const secOccupied = section.rooms.reduce((s, r) => s + r.occupied, 0);
              const secTotal = section.rooms.reduce((s, r) => s + r.beds.length, 0);
              return (
                <section key={`${section.ktx}||${section.day}`} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3 px-0.5">
                    <div className="flex items-center gap-2 text-sm font-bold text-tx min-w-0">
                      <span className="truncate">{section.day}</span>
                      <span className="text-xs font-normal text-mu font-tabular whitespace-nowrap">
                        {section.rooms.length} phòng · {secOccupied}/{secTotal} người
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onPrintDayRosters(section.day, section.rooms)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-bdr bg-surf hover:bg-act text-xs font-medium text-tx transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      title={`In bảng danh sách dán cửa khổ A4 cho tất cả ${section.rooms.length} phòng của ${section.day}`}
                    >
                      <Printer size={13} className="text-mu" />
                      <span>In dán cửa {section.day}</span>
                    </button>
                  </div>

                  <div
                    className={`grid gap-2.5 ${
                      activeRoom
                        ? 'grid-cols-2 sm:grid-cols-3'
                        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5'
                    }`}
                  >
                    {section.rooms.map(room => {
                      const roomKey = `${room.ktx}||${room.day}||${room.room}`;
                      const isSelected = activeRoomKey === roomKey;
                      const isBulkSelected = selectedBulkKeySet.has(roomKey);
                      const canEditCard = canWriteRoom(room.ktx, room.day);
                      const lockEntry = getRoomLockEntry(roomLocks, room.ktx, room.day, room.room);
                      const isLocked = Boolean(lockEntry);
                      const lockMode = normalizeRoomLockMode(lockEntry?.lockMode);
                      const lockOverdue = isRoomLockOverdue(lockEntry, todayVN);
                      const gInfo = getRoomGenderDisplay(room, roomGenderMap);
                      const totalBeds = room.beds.length;
                      const reservedInRoom = room.beds.filter(b => Boolean(getReservationForBed(b))).length;
                      const freeCount = Math.max(0, room.empty - reservedInRoom);
                      const pct = totalBeds > 0 ? Math.min(100, Math.round((room.occupied / totalBeds) * 100)) : 0;
                      const primaryUnit = getPrimaryUnitForRoom(room);
                      const isDragOver = dragOverRoomKey === roomKey;

                      const compat = pickedWorker
                        ? isWorkerCompatibleWithRoom(pickedWorker, room, roomGenderMap, isLocked)
                        : null;

                      const genderColor =
                        gInfo.code === 'female'
                          ? 'text-pink-tone'
                          : gInfo.code === 'male'
                            ? 'text-lnk'
                            : gInfo.code === 'mixed'
                              ? 'text-dgr'
                              : 'text-ok';

                      const barColor = room.overloaded
                        ? 'bg-dgr'
                        : isLocked
                          ? 'bg-wn'
                          : gInfo.code === 'female'
                            ? 'bg-[var(--pink-fg)]'
                            : room.occupied > 0
                              ? 'bg-pri2'
                              : 'bg-bdr2';

                      return (
                        <div
                          key={roomKey}
                          onDragOver={e => {
                            if (isLocked || freeCount === 0) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverRoomKey !== roomKey) setDragOverRoomKey(roomKey);
                          }}
                          onDragLeave={() => {
                            if (dragOverRoomKey === roomKey) setDragOverRoomKey(null);
                          }}
                          onDrop={e => {
                            e.preventDefault();
                            setDragOverRoomKey(null);
                            if (isLocked || freeCount === 0) return;
                            try {
                              const raw = e.dataTransfer.getData('application/json');
                              if (!raw) return;
                              const parsed = JSON.parse(raw) as { workerId?: string };
                              if (parsed.workerId) {
                                onDropWorkerIdOnRoom(parsed.workerId, room);
                              }
                            } catch {
                              // ignore invalid drop payload
                            }
                          }}
                          onClick={() => {
                            if (bulkMode) {
                              if (!canEditCard) {
                                toast.warning(`Bạn không có quyền khóa/mở ${formatRoomDisplay(room.room)}`);
                                return;
                              }
                              toggleBulkKey(roomKey);
                              return;
                            }
                            if (pickedWorker && compat?.ok) {
                              void onQuickAssignWorkerToRoom(pickedWorker, room);
                              setActiveRoomKey(roomKey);
                            } else {
                              setActiveRoomKey(isSelected ? null : roomKey);
                              setShowLockReasonBox(false);
                              setLockSubmitError('');
                            }
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              if (bulkMode) {
                                if (canEditCard) toggleBulkKey(roomKey);
                                return;
                              }
                              setActiveRoomKey(isSelected ? null : roomKey);
                              setShowLockReasonBox(false);
                              setLockSubmitError('');
                            }
                          }}
                          className={`group rounded-xl border p-3 text-left transition-all cursor-pointer select-none ${
                            bulkMode && isBulkSelected
                              ? 'border-wn bg-wn/10 ring-1 ring-wn/50'
                              : bulkMode && !canEditCard
                                ? 'border-bdr bg-surf opacity-45 cursor-not-allowed'
                                : isDragOver
                                  ? 'border-pri2 bg-bdg/60 ring-2 ring-pri2/35'
                                  : isSelected
                                    ? 'border-pri2 bg-bdg/30 ring-1 ring-pri2/40'
                                    : isLocked
                                      ? lockOverdue
                                        ? 'border-dgr/70 bg-surf opacity-90 hover:opacity-100'
                                        : 'border-wn/60 bg-surf opacity-85 hover:opacity-100'
                                      : pickedWorker && compat && !compat.ok
                                        ? 'border-bdr bg-surf opacity-45'
                                        : pickedWorker && compat?.ok
                                          ? 'border-ok2/60 bg-surf hover:border-ok2 hover:bg-okbg/25'
                                          : 'border-bdr bg-surf hover:border-bdr2 hover:bg-act/40'
                          }`}
                        >
                          {/* Top Row: Room Name + Gender/Lock text */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {bulkMode && (
                                isBulkSelected ? (
                                  <CheckSquare size={14} className="text-wn shrink-0" />
                                ) : (
                                  <Square size={14} className="text-ic shrink-0" />
                                )
                              )}
                              <span className="text-sm font-bold text-tx truncate">
                                {formatRoomDisplay(room.room)}
                              </span>
                              {isLocked && (
                                <Lock
                                  size={12}
                                  className={lockOverdue ? 'text-dgr shrink-0' : 'text-wn shrink-0'}
                                />
                              )}
                            </div>
                            <span
                              className={`text-[11px] font-semibold whitespace-nowrap ${
                                isLocked
                                  ? lockOverdue
                                    ? 'text-dgr'
                                    : 'text-wn'
                                  : genderColor
                              }`}
                            >
                              {isLocked
                                ? lockMode === 'full_block'
                                  ? 'Khóa kín'
                                  : 'Khóa nhận'
                                : gInfo.label}
                            </span>
                          </div>

                          {/* Occupancy Numeric Ratio */}
                          <div className="mt-2.5 flex items-baseline justify-between gap-2">
                            <div className="font-mono font-tabular">
                              <span className="text-base font-bold text-tx">{room.occupied}</span>
                              <span className="text-xs text-mu">/{totalBeds}</span>
                            </div>
                            <span className={`text-xs font-medium font-tabular ${freeCount > 0 ? 'text-ok' : 'text-mu'}`}>
                              {freeCount > 0 ? `${freeCount} trống` : 'Đầy'}
                            </span>
                          </div>

                          {/* Progress bar */}
                          <div className="mt-1.5 h-1.5 w-full rounded-full bg-act overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${barColor}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          {/* Quiet Metadata Line */}
                          <div className="mt-2 flex items-center justify-between gap-1.5 text-[11px] text-mu">
                            <span className="truncate">
                              {pickedWorker && compat?.ok
                                ? `Bấm xếp ${pickedWorker.hoVaTen.split(' ').slice(-1)[0]}`
                                : primaryUnit || (isLocked ? lockEntry?.reason || 'Tạm khóa' : 'Sẵn sàng đón người')}
                            </span>
                            <ChevronRight
                              size={13}
                              className={`shrink-0 transition-transform ${
                                isSelected ? 'text-pri2 translate-x-0.5' : 'text-ic group-hover:text-tx'
                              }`}
                            />
                          </div>

                          {(() => {
                            const openTickets = roomTicketCounts?.[roomKey] || 0;
                            const hasUnlockDate = Boolean(isLocked && normalizeUnlockDate(lockEntry?.unlockAt));
                            if (
                              room.maintenance <= 0 &&
                              reservedInRoom <= 0 &&
                              !room.overloaded &&
                              openTickets <= 0 &&
                              !lockOverdue &&
                              !hasUnlockDate
                            ) {
                              return null;
                            }
                            return (
                              <div className="mt-1.5 pt-1.5 border-t border-bdr flex items-center flex-wrap gap-2 text-[10.5px] font-medium">
                                {lockOverdue ? (
                                  <span className="inline-flex items-center gap-0.5 text-dgr font-semibold">
                                    <AlertTriangle size={10} /> Quá hạn mở ({formatDateYmdVN(lockEntry?.unlockAt, true)})
                                  </span>
                                ) : hasUnlockDate ? (
                                  <span className="inline-flex items-center gap-0.5 text-wn">
                                    <CalendarClock size={10} /> Mở {formatDateYmdVN(lockEntry?.unlockAt, true)}
                                  </span>
                                ) : null}
                                {openTickets > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-dgr font-semibold">
                                    <Wrench size={10} /> {openTickets} phiếu hỏng
                                  </span>
                                )}
                                {room.maintenance > 0 && (
                                  <span className="text-wn">{room.maintenance} giường BT</span>
                                )}
                                {reservedInRoom > 0 && (
                                  <span className="text-purple-400">{reservedInRoom} giữ chỗ</span>
                                )}
                                {room.overloaded && <span className="text-dgr">Quá tải</span>}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>

        {/* Room Detail Drawer: 10 Bunk Pairs (Tầng Dưới / Tầng Trên) + Gender/Lock + A4 Print */}
        {activeRoom && (
          <div className="xl:col-span-5 rounded-xl border border-bdr2 bg-surf sticky top-4 flex flex-col max-h-[calc(100vh-140px)]">
            {(() => {
              const roomKey = `${activeRoom.ktx}||${activeRoom.day}||${activeRoom.room}`;
              const lockEntry = getRoomLockEntry(roomLocks, activeRoom.ktx, activeRoom.day, activeRoom.room);
              const isLocked = Boolean(lockEntry);
              const gInfo = getRoomGenderDisplay(activeRoom, roomGenderMap);
              const canEdit = canWriteRoom(activeRoom.ktx, activeRoom.day);
              const reservedInRoom = activeRoom.beds.filter(b => Boolean(getReservationForBed(b))).length;
              const freeCount = Math.max(0, activeRoom.empty - reservedInRoom);

              return (
                <>
                  {/* Drawer Header */}
                  <div className="px-4 py-3.5 border-b border-bdr space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-mu truncate">
                          {activeRoom.ktx} · {activeRoom.day}
                        </div>
                        <h3 className="text-base font-bold text-tx flex items-center gap-2 mt-0.5">
                          <span>{formatRoomDisplay(activeRoom.room)}</span>
                          <span className="text-xs font-mono font-tabular font-semibold text-mu">
                            {activeRoom.occupied}/{activeRoom.beds.length} người · {freeCount} trống
                          </span>
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveRoomKey(null)}
                        className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer shrink-0"
                        aria-label="Đóng chi tiết phòng"
                      >
                        <X size={16} />
                      </button>
                    </div>

                    {/* Quick Room Controls: Gender Segmented + Lock + A4 Door Roster + 3D */}
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Gender Switcher */}
                      <div className="inline-flex items-center p-0.5 rounded-lg bg-page border border-bdr text-xs">
                        {(
                          [
                            { id: 'auto', label: 'Tự động' },
                            { id: 'male', label: 'Nam' },
                            { id: 'female', label: 'Nữ' },
                          ] as const
                        ).map(opt => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!canEdit || busy}
                            onClick={() => void onSetRoomGender(activeRoom.ktx, activeRoom.day, activeRoom.room, opt.id)}
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                              gInfo.manual === opt.id
                                ? opt.id === 'female'
                                  ? 'bg-[var(--pink-fg)] text-white'
                                  : opt.id === 'male'
                                    ? 'bg-pri text-white'
                                    : 'bg-surf text-tx border border-bdr2'
                                : 'text-mu hover:text-tx'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {/* Room Lock Toggle */}
                      {canEdit && (
                        <button
                          type="button"
                          disabled={busy || isLockSubmitting}
                          onClick={async () => {
                            if (isLocked) {
                              setIsLockSubmitting(true);
                              setLockSubmitError('');
                              try {
                                await onToggleRoomLock(activeRoom.ktx, activeRoom.day, activeRoom.room, false);
                                setShowLockReasonBox(false);
                              } catch (err) {
                                setLockSubmitError(err instanceof Error ? err.message : 'Không thể mở khóa phòng.');
                              } finally {
                                setIsLockSubmitting(false);
                              }
                            } else {
                              setLockSubmitError('');
                              setLockModeDraft('intake_only');
                              setLockUnlockAtDraft('');
                              setLockReasonDraft(prev => prev || ROOM_LOCK_REASON_PRESETS[0]);
                              setShowLockReasonBox(prev => !prev);
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                            isLocked
                              ? 'border-wn bg-wn/15 text-wn hover:bg-wn/25'
                              : 'border-bdr2 bg-page text-tx hover:bg-act'
                          }`}
                        >
                          {isLocked ? <Unlock size={12} /> : <Lock size={12} />}
                          <span>{isLocked ? (isLockSubmitting ? 'Đang mở...' : 'Mở khóa') : 'Khóa phòng'}</span>
                        </button>
                      )}

                      {/* Print A4 Door Roster */}
                      <button
                        type="button"
                        disabled={printingRoomKey === roomKey}
                        onClick={() => void handlePrintRoom(activeRoom)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr2 bg-page text-tx hover:bg-act text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        title="In bảng danh sách phòng khổ A4 dán trước cửa (kèm QR)"
                      >
                        <Printer size={12} className="text-mu" />
                        <span>{printingRoomKey === roomKey ? 'Đang tạo...' : 'In dán cửa A4'}</span>
                      </button>

                      {/* 3D Link */}
                      <Link
                        href={`/ktx-3d?ktx=${encodeURIComponent(activeRoom.ktx)}&day=${encodeURIComponent(activeRoom.day)}&room=${encodeURIComponent(activeRoom.room)}`}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-bdr bg-page text-lnk hover:bg-act text-xs font-semibold whitespace-nowrap"
                      >
                        <Box size={12} />
                        <span>3D</span>
                      </Link>
                    </div>

                    {/* Enhanced Inline Lock Box */}
                    {showLockReasonBox && !isLocked && (
                      <div className="p-3 rounded-lg bg-page border border-wn/50 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-wn">
                            Khóa tạm thời {formatRoomDisplay(activeRoom.room)}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setShowLockReasonBox(false);
                              setLockSubmitError('');
                            }}
                            className="text-mu hover:text-tx cursor-pointer"
                            aria-label="Đóng khung khóa phòng"
                          >
                            <X size={13} />
                          </button>
                        </div>

                        {/* Lock Mode Selector */}
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setLockModeDraft('intake_only')}
                            className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              lockModeDraft === 'intake_only'
                                ? 'border-wn bg-wn/15 text-tx'
                                : 'border-bdr bg-surf text-mu hover:text-tx'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">Chỉ khóa nhận thêm</div>
                            <div className="text-[10px] text-mu leading-tight mt-0.5">
                              Chặn xếp thêm người, người cũ ở bình thường
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setLockModeDraft('full_block')}
                            className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              lockModeDraft === 'full_block'
                                ? 'border-dgr bg-dgr/10 text-tx'
                                : 'border-bdr bg-surf text-mu hover:text-tx'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">Khóa toàn bộ</div>
                            <div className="text-[10px] text-mu leading-tight mt-0.5">
                              Tạm ngưng vận hành / niêm phong phòng
                            </div>
                          </button>
                        </div>

                        {/* Context Warnings */}
                        {(activeRoom.occupied > 0 || reservedInRoom > 0) && (
                          <div
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] space-y-0.5 ${
                              lockModeDraft === 'full_block' && activeRoom.occupied > 0
                                ? 'tint-dgr border-dgr/40 text-dgr'
                                : 'tint-wn border-wn/35 text-wn'
                            }`}
                          >
                            {activeRoom.occupied > 0 && (
                              <div className="flex items-start gap-1.5">
                                <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                                <span>
                                  Phòng đang có <strong>{activeRoom.occupied} người ở</strong>
                                  {lockModeDraft === 'full_block'
                                    ? ' — hãy cân nhắc chuyển người ra hoặc chọn “Chỉ khóa nhận thêm”.'
                                    : ' — hệ thống chỉ chặn nhận thêm & xếp tự động.'}
                                </span>
                              </div>
                            )}
                            {reservedInRoom > 0 && (
                              <div className="flex items-start gap-1.5">
                                <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                                <span>
                                  Có <strong>{reservedInRoom} giường đang giữ chỗ</strong> trong phòng này.
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Quick Reason Presets */}
                        <div className="flex flex-wrap gap-1">
                          {ROOM_LOCK_REASON_PRESETS.map(preset => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setLockReasonDraft(preset)}
                              className={`px-2 py-0.5 rounded-md border text-[10.5px] font-medium cursor-pointer transition-colors ${
                                lockReasonDraft === preset
                                  ? 'border-wn bg-wn/15 text-wn'
                                  : 'border-bdr bg-surf text-mu hover:text-tx'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>

                        <div className="space-y-2">
                          <input
                            value={lockReasonDraft}
                            onChange={e => setLockReasonDraft(e.target.value)}
                            placeholder="Nhập lý do khóa phòng..."
                            className="w-full bg-surf border border-bdr2 rounded-lg px-2.5 py-1.5 text-xs text-tx focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-mu">
                              <CalendarClock size={12} />
                              <span>Dự kiến mở lại:</span>
                              <input
                                type="date"
                                value={lockUnlockAtDraft}
                                min={todayVN}
                                onChange={e => setLockUnlockAtDraft(e.target.value)}
                                className="bg-surf border border-bdr2 rounded-lg px-2 py-1 text-xs text-tx focus:outline-none"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={isLockSubmitting || busy}
                              onClick={async () => {
                                setIsLockSubmitting(true);
                                setLockSubmitError('');
                                try {
                                  await onToggleRoomLock(
                                    activeRoom.ktx,
                                    activeRoom.day,
                                    activeRoom.room,
                                    true,
                                    lockReasonDraft.trim() || ROOM_LOCK_REASON_PRESETS[0],
                                    {
                                      lockMode: lockModeDraft,
                                      unlockAt: normalizeUnlockDate(lockUnlockAtDraft),
                                    }
                                  );
                                  setShowLockReasonBox(false);
                                } catch (err) {
                                  setLockSubmitError(
                                    err instanceof Error ? err.message : 'Không thể lưu trạng thái khóa phòng.'
                                  );
                                } finally {
                                  setIsLockSubmitting(false);
                                }
                              }}
                              className="px-3 py-1.5 rounded-lg bg-wn text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              {isLockSubmitting ? 'Đang lưu...' : 'Xác nhận khóa'}
                            </button>
                          </div>
                        </div>

                        {lockSubmitError && (
                          <p className="text-[11px] font-medium text-dgr">{lockSubmitError}</p>
                        )}
                      </div>
                    )}

                    {/* Rich Locked Banner with Mode, Metadata, Overdue Alert, Maintenance Hint & Links */}
                    {isLocked && (() => {
                      const lockMode = normalizeRoomLockMode(lockEntry?.lockMode);
                      const lockOverdue = isRoomLockOverdue(lockEntry, todayVN);
                      const openTickets = roomTicketCounts?.[roomKey] || 0;
                      const maintReason = isMaintenanceLockReason(lockEntry?.reason);
                      const updatedAtDisplay = lockEntry?.updatedAt
                        ? getVNDateTimeDisplay(lockEntry.updatedAt)
                        : '';
                      const unlockAtDisplay = formatDateYmdVN(lockEntry?.unlockAt);
                      const historyUrl = `/user-management?tab=audit&search=${encodeURIComponent(
                        formatRoomDisplay(activeRoom.room)
                      )}`;

                      return (
                        <div
                          className={`px-3 py-2.5 rounded-lg border text-xs space-y-1.5 ${
                            lockOverdue
                              ? 'tint-dgr border-dgr/45 text-dgr'
                              : 'tint-wn border-wn/40 text-wn'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-semibold flex items-center gap-1.5">
                              {lockOverdue ? <AlertTriangle size={13} /> : <Lock size={13} />}
                              <span>{getRoomLockModeLabel(lockMode)}:</span>
                              <strong className="text-tx">
                                {lockEntry?.reason || 'Đang vệ sinh / bảo trì'}
                              </strong>
                            </div>
                            {lockOverdue && (
                              <span className="text-[10.5px] font-bold uppercase tracking-wide">
                                Quá hạn mở
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-mu">
                            {lockEntry?.updatedBy && (
                              <span>
                                Người khóa: <strong className="text-tx">{lockEntry.updatedBy}</strong>
                              </span>
                            )}
                            {updatedAtDisplay && <span>Lúc {updatedAtDisplay}</span>}
                            {unlockAtDisplay && (
                              <span className={lockOverdue ? 'text-dgr font-semibold' : 'text-tx'}>
                                Dự kiến mở: {unlockAtDisplay}
                              </span>
                            )}
                          </div>

                          {maintReason && openTickets === 0 && canEdit && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-current/15 text-[11px]">
                              <span>Không còn phiếu bảo trì mở — có thể mở khóa phòng?</span>
                              <button
                                type="button"
                                disabled={isLockSubmitting || busy}
                                onClick={async () => {
                                  setIsLockSubmitting(true);
                                  setLockSubmitError('');
                                  try {
                                    await onToggleRoomLock(activeRoom.ktx, activeRoom.day, activeRoom.room, false);
                                  } catch (err) {
                                    setLockSubmitError(
                                      err instanceof Error ? err.message : 'Không thể mở khóa phòng.'
                                    );
                                  } finally {
                                    setIsLockSubmitting(false);
                                  }
                                }}
                                className="font-bold underline cursor-pointer hover:opacity-80"
                              >
                                Mở khóa ngay
                              </button>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                            <Link
                              href={historyUrl}
                              className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
                            >
                              <History size={11} />
                              <span>Lịch sử khóa</span>
                            </Link>
                            {maintReason && (
                              <Link
                                href="/facilities?tab=maintenance"
                                className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80"
                              >
                                <Wrench size={11} />
                                <span>Bảo trì CSVC</span>
                              </Link>
                            )}
                          </div>

                          {lockSubmitError && (
                            <p className="text-[11px] font-medium text-dgr">{lockSubmitError}</p>
                          )}
                        </div>
                      );
                    })()}

                    {(roomTicketCounts?.[roomKey] || 0) > 0 && (
                      <div className="px-3 py-2 rounded-lg tint-dgr border border-dgr/40 text-xs text-dgr flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Wrench size={13} />
                          Phòng đang có {roomTicketCounts?.[roomKey]} phiếu báo hỏng CSVC chưa sửa xong
                        </span>
                        <Link
                          href="/facilities?tab=maintenance"
                          className="font-bold underline whitespace-nowrap hover:opacity-80"
                        >
                          Xem bảo trì →
                        </Link>
                      </div>
                    )}
                  </div>

                  {/* Bunk-Bed Pairs Grid (Tầng dưới / Tầng trên) */}
                  <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between text-[11px] text-mu px-0.5">
                      <span>Sơ đồ {activeRoomBunks.length} bộ giường tầng (Tầng dưới / Tầng trên)</span>
                      <span>Bấm giường để gán hoặc thao tác</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {activeRoomBunks.map(bunk => (
                        <div
                          key={bunk.setIndex}
                          className="rounded-lg border border-bdr bg-page/55 overflow-hidden"
                        >
                          <div className="px-2.5 py-1 bg-act/60 border-b border-bdr flex items-center justify-between text-[11px] font-semibold text-mu">
                            <span>Bộ giường {bunk.setIndex}</span>
                            <span className="font-mono font-tabular">
                              G{bunk.lower?.giuong || '—'}
                              {bunk.upper ? ` · G${bunk.upper.giuong}` : ''}
                            </span>
                          </div>

                          <div className="divide-y divide-bdr">
                            {[
                              { tier: 'Tầng dưới' as const, bed: bunk.lower },
                              { tier: 'Tầng trên' as const, bed: bunk.upper },
                            ].map(({ tier, bed }) => {
                              if (!bed) return null;
                              const occupant = bed.status === 'occupied' ? getWorkerForBed(bed) : null;
                              const resv = getReservationForBed(bed);
                              const isMaint = bed.status === 'maintenance';
                              const isOccupied = bed.status === 'occupied';
                              const isNu =
                                occupant &&
                                ((occupant.gioiTinh || '').toLowerCase().includes('nữ') ||
                                  (occupant.gioiTinh || '').toLowerCase() === 'nu');
                              const isBedDragOver = dragOverBedId === bed.id;

                              return (
                                <button
                                  key={bed.id}
                                  type="button"
                                  onDragOver={e => {
                                    if (isOccupied || isMaint || isLocked) return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverBedId !== bed.id) setDragOverBedId(bed.id);
                                  }}
                                  onDragLeave={() => {
                                    if (dragOverBedId === bed.id) setDragOverBedId(null);
                                  }}
                                  onDrop={e => {
                                    e.preventDefault();
                                    setDragOverBedId(null);
                                    if (isOccupied || isMaint || isLocked) return;
                                    try {
                                      const raw = e.dataTransfer.getData('application/json');
                                      if (!raw) return;
                                      const parsed = JSON.parse(raw) as { workerId?: string };
                                      if (parsed.workerId) onDropWorkerIdOnBed(parsed.workerId, bed);
                                    } catch {
                                      // ignore
                                    }
                                  }}
                                  onClick={() => {
                                    if (isOccupied || isMaint) {
                                      onOpenBedDrawer(bed);
                                      return;
                                    }
                                    if (isLocked) {
                                      toast.warning(
                                        `Phòng ${formatRoomDisplay(activeRoom.room)} đang khóa (${getRoomLockModeLabel(
                                          lockEntry?.lockMode
                                        )}) — vui lòng mở khóa trước khi gán giường.`
                                      );
                                      return;
                                    }
                                    if (pickedWorker) {
                                      void onQuickAssignWorkerToBed(pickedWorker, bed);
                                      return;
                                    }
                                    onOpenEmptyBedAssign(bed);
                                  }}
                                  className={`w-full px-2.5 py-2 text-left transition-colors flex items-center justify-between gap-2 ${
                                    isBedDragOver
                                      ? 'bg-bdg/70 cursor-pointer'
                                      : isOccupied
                                        ? 'hover:bg-act/60 cursor-pointer'
                                        : isMaint
                                          ? 'tint-wn hover:opacity-90 cursor-pointer'
                                          : isLocked
                                            ? 'bg-page/40 opacity-65 cursor-not-allowed'
                                            : pickedWorker
                                              ? 'hover:bg-okbg/45 cursor-pointer'
                                              : 'hover:bg-act/50 cursor-pointer'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 text-[11px]">
                                      <span className="font-mono font-bold text-tx">G{bed.giuong}</span>
                                      <span className="text-mu">· {tier}</span>
                                    </div>
                                    {isOccupied ? (
                                      <div className="mt-0.5">
                                        <div className="text-xs font-semibold text-tx truncate">
                                          {bed.ho_va_ten || occupant?.hoVaTen || 'Đã có người'}
                                        </div>
                                        <div className="text-[10.5px] text-mu truncate">
                                          <span className={isNu ? 'text-pink-tone' : 'text-lnk'}>
                                            {isNu ? 'Nữ' : 'Nam'}
                                          </span>
                                          {occupant?.donVi ? ` · ${occupant.donVi}` : ''}
                                          {bed.ma_nv ? ` · ${bed.ma_nv}` : ''}
                                        </div>
                                      </div>
                                    ) : isMaint ? (
                                      <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-wn">
                                        <Wrench size={11} />
                                        <span>Đang bảo trì</span>
                                      </div>
                                    ) : resv ? (
                                      <div className="mt-0.5 text-[11px] font-semibold text-purple-400 truncate">
                                        Giữ chỗ: {resv.group_name}
                                      </div>
                                    ) : isLocked ? (
                                      <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-wn font-medium truncate">
                                        <span>Đang khóa phòng — không thể gán</span>
                                      </div>
                                    ) : (
                                      <div className="mt-0.5 text-[11px] text-ok font-medium truncate">
                                        {pickedWorker
                                          ? `Bấm xếp ${pickedWorker.hoVaTen}`
                                          : 'Còn trống — bấm để gán'}
                                      </div>
                                    )}
                                  </div>

                                  {!isOccupied && !isMaint && !resv && (
                                    isLocked ? (
                                      <Lock size={12} className="text-wn shrink-0" />
                                    ) : (
                                      <UserPlus size={13} className="text-ok shrink-0" />
                                    )
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
