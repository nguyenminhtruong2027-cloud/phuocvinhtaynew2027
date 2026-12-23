'use client';

import {employeeKey,uniqueCodes} from '@/lib/verifiedPages';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { isActiveResident, compareKtxNames, naturalSortCompare, Worker } from '@/data/workers';
import { formatRoomDisplay, normalizeRoomLabel } from '@/lib/facilityCapacity';
import { getVNDateString } from '@/lib/vnDate';
import {
  buildAttendanceRoomKey,
  buildAttendanceSlotKey,
  computeThreeNightAbsenceAlerts,
  fetchQrCheckedInWorkerKeysForDate,
  fetchRoomAttendanceLogs,
  fetchRoomLeaders,
  loadLocalRoomLeaders,
  QrCheckedInSummary,
  RoomAttendanceRecord,
  RoomLeaderMap,
  saveRoomLeader,
  upsertRoomAttendanceLog,
} from '@/lib/roomAttendance';

interface RoomBucket {
  key: string;
  ktx: string;
  day: string;
  room: string;
  residents: Worker[];
}

type AttendanceFilter = 'all' | 'pending' | 'complete' | 'has_absent';
type WorkerNightState = 'present' | 'excused' | 'unexcused';

export default function RoomAttendanceTab({ initialAlertOnly = false }: { initialAlertOnly?: boolean }) {
  const { workers } = useWorkers();
  const { currentUser, isAdmin, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { policy } = useOperations();

  const [selectedDate, setSelectedDate] = useState<string>(() => getVNDateString());
  const [selectedKtx, setSelectedKtx] = useState<string>('ALL');
  const [selectedDay, setSelectedDay] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<AttendanceFilter>('all');
  const [search, setSearch] = useState<string>('');
  const [showAlertsOnly, setShowAlertsOnly] = useState<boolean>(initialAlertOnly);

  const [leadersMap, setLeadersMap] = useState<RoomLeaderMap>(() => loadLocalRoomLeaders());
  const [logs, setLogs] = useState<RoomAttendanceRecord[]>([]);
  const [logError,setLogError]=useState(false);
  const [qrSummary, setQrSummary] = useState<QrCheckedInSummary>({
    maNvSet: new Set(),
    unresolved: 0,
    totalRecords: 0,
    sessionCount: 0,
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [savingRoomKey, setSavingRoomKey] = useState<string | null>(null);

  const [expandedRoomKey, setExpandedRoomKey] = useState<string | null>(null);
  const [draftStates, setDraftStates] = useState<Record<string, WorkerNightState>>({});
  const [draftNotes, setDraftNotes] = useState<string>('');
  const [leaderEditRoomKey, setLeaderEditRoomKey] = useState<string | null>(null);

  const activeWorkers = useMemo(
    () => workers.filter(isActiveResident),
    [workers]
  );

  const validCodes = useMemo(() => uniqueCodes(activeWorkers), [activeWorkers]);
  const isWorkerQrCheckedIn = useCallback((w: Worker) => {
    const code = employeeKey(w.maNV);
    return validCodes.has(code) && qrSummary.maNvSet.has(code);
  }, [validCodes,qrSummary]);
  const request = React.useRef(0);
  const loadData = useCallback(async () => {
    const seq = ++request.current;
    setLoading(true);
    setLogError(false);
    setLogs([]);
    setQrSummary({maNvSet:new Set(),totalRecords:0,sessionCount:0,unresolved:0});
    try {
      const [leaders, recentLogs, qrRes] = await Promise.all([
        fetchRoomLeaders(),
        fetchRoomAttendanceLogs(Math.max(7, policy.absenceAlertNights + 2), selectedDate),
        fetchQrCheckedInWorkerKeysForDate(selectedDate).catch(() => ({maNvSet:new Set<string>(),totalRecords:0,sessionCount:0,unresolved:0,unavailable:true})),
      ]);
      if (seq !== request.current) return;
      setLeadersMap(leaders);
      setLogs(recentLogs);
      setQrSummary(qrRes);
    } catch (err: any) {
      if(seq!==request.current)return;
      setLogError(true);
      toast.error(err?.message || 'Không thể tải dữ liệu điểm danh phòng.');
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, [selectedDate, policy.absenceAlertNights]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Group active residents into rooms
  const roomBuckets = useMemo<RoomBucket[]>(() => {
    const map = new Map<string, RoomBucket>();
    for (const w of activeWorkers) {
      const ktx = (w.ktx || '').trim();
      const day = (w.day || '').trim();
      const room = normalizeRoomLabel(w.phongSo || '') || (w.phongSo || '').trim();
      if (!ktx || !day || !room) continue;
      if (!isAdmin && !canWriteBlock(day, ktx)) continue;
      const key = buildAttendanceRoomKey(ktx, day, room);
      const bucket = map.get(key) || { key, ktx, day, room, residents: [] };
      bucket.residents.push(w);
      map.set(key, bucket);
    }
    const list = Array.from(map.values());
    list.forEach(b => {
      b.residents.sort((a, b2) => {
        const na = parseInt(String(a.giuong || '999').replace(/\D/g, ''), 10) || 999;
        const nb = parseInt(String(b2.giuong || '999').replace(/\D/g, ''), 10) || 999;
        return na - nb || a.hoVaTen.localeCompare(b2.hoVaTen, 'vi');
      });
    });
    list.sort(
      (a, b) =>
        compareKtxNames(a.ktx, b.ktx) ||
        naturalSortCompare(a.day, b.day) ||
        naturalSortCompare(a.room, b.room)
    );
    return list;
  }, [activeWorkers, isAdmin, canWriteBlock]);

  const logByRoomKeyForDate = useMemo(() => {
    const map = new Map<string, RoomAttendanceRecord>();
    for (const rec of logs) {
      if (rec.attendance_date !== selectedDate) continue;
      map.set(buildAttendanceRoomKey(rec.ktx, rec.day, rec.phong_so), rec);
    }
    return map;
  }, [logs, selectedDate]);

  const threeNightAlerts = useMemo(
    () => computeThreeNightAbsenceAlerts(logs, activeWorkers, selectedDate, policy.absenceAlertNights),
    [logs, activeWorkers, selectedDate, policy.absenceAlertNights]
  );

  const qrMatchedCountInScope = useMemo(() => {
    if (qrSummary.totalRecords === 0) return 0;
    let count = 0;
    for (const r of roomBuckets) {
      for (const w of r.residents) {
        if (isWorkerQrCheckedIn(w)) count++;
      }
    }
    return count;
  }, [roomBuckets, qrSummary.totalRecords, isWorkerQrCheckedIn]);

  const ktxOptions = useMemo(() => {
    const set = new Set<string>();
    roomBuckets.forEach(r => set.add(r.ktx));
    return Array.from(set).sort(compareKtxNames);
  }, [roomBuckets]);

  const dayOptions = useMemo(() => {
    const set = new Set<string>();
    roomBuckets.forEach(r => {
      if (selectedKtx !== 'ALL' && r.ktx !== selectedKtx) return;
      set.add(r.day);
    });
    return Array.from(set).sort(naturalSortCompare);
  }, [roomBuckets, selectedKtx]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roomBuckets.filter(r => {
      if (selectedKtx !== 'ALL' && r.ktx !== selectedKtx) return false;
      if (selectedDay !== 'ALL' && r.day !== selectedDay) return false;
      const rec = logByRoomKeyForDate.get(r.key);
      if (statusFilter === 'pending' && rec) return false;
      if (statusFilter === 'complete') {
        if (!rec || rec.absent_unexcused_ids.length > 0 || rec.absent_excused_ids.length > 0) return false;
      }
      if (statusFilter === 'has_absent') {
        if (!rec || (rec.absent_unexcused_ids.length === 0 && rec.absent_excused_ids.length === 0)) return false;
      }
      if (q) {
        const leader = leadersMap[r.key]?.name || '';
        const roomMatch =
          r.room.toLowerCase().includes(q) ||
          formatRoomDisplay(r.room).toLowerCase().includes(q) ||
          r.day.toLowerCase().includes(q) ||
          leader.toLowerCase().includes(q);
        const residentMatch = r.residents.some(
          w =>
            w.hoVaTen.toLowerCase().includes(q) ||
            (w.maNV || '').toLowerCase().includes(q) ||
            (w.cccd || '').toLowerCase().includes(q)
        );
        if (!roomMatch && !residentMatch) return false;
      }
      return true;
    });
  }, [roomBuckets, selectedKtx, selectedDay, statusFilter, search, logByRoomKeyForDate, leadersMap]);

  // KPIs
  const summary = useMemo(() => {
    let checkedRooms = 0;
    let presentTotal = 0;
    let unexcusedTotal = 0;
    let excusedTotal = 0;
    for (const r of roomBuckets) {
      const rec = logByRoomKeyForDate.get(r.key);
      if (rec) {
        checkedRooms += 1;
        presentTotal += rec.present_count;
        unexcusedTotal += rec.absent_unexcused_ids.length;
        excusedTotal += rec.absent_excused_ids.length;
      }
    }
    return {
      totalRooms: roomBuckets.length,
      checkedRooms,
      pendingRooms: Math.max(0, roomBuckets.length - checkedRooms),
      presentTotal,
      unexcusedTotal,
      excusedTotal,
    };
  }, [roomBuckets, logByRoomKeyForDate]);

  const openRoomDetail = (room: RoomBucket) => {
    if (expandedRoomKey === room.key) {
      setExpandedRoomKey(null);
      return;
    }
    const existing = logByRoomKeyForDate.get(room.key);
    const unexcusedSet = new Set(existing?.absent_unexcused_ids || []);
    const excusedSet = new Set(existing?.absent_excused_ids || []);
    const nextStates: Record<string, WorkerNightState> = {};
    room.residents.forEach(w => {
      if (existing) {
        if (unexcusedSet.has(w.id)) nextStates[w.id] = 'unexcused';
        else if (excusedSet.has(w.id)) nextStates[w.id] = 'excused';
        else nextStates[w.id] = 'present';
      } else {
        // Default present (including QR-checked-in workers)
        nextStates[w.id] = 'present';
      }
    });
    setDraftStates(nextStates);
    setDraftNotes(existing?.notes || '');
    setExpandedRoomKey(room.key);
  };

  const handleMarkRoomFull = async (room: RoomBucket) => {
    if(logError||loading){toast.error('Chưa tải được lịch sử, không ghi đè điểm danh.');return;}
    setSavingRoomKey(room.key);
    try {
      const leader = leadersMap[room.key];
      const saved = await upsertRoomAttendanceLog({
        attendance_date: selectedDate,
        ktx: room.ktx,
        day: room.day,
        phong_so: room.room,
        room_leader_id: leader?.workerId || null,
        room_leader_name: leader?.name || '',
        total_residents: room.residents.length,
        present_count: room.residents.length,
        absent_unexcused_ids: [],
        absent_excused_ids: [],
        notes: '',
        recorded_by: currentUser?.name || currentUser?.email || 'Quản lý',
        recorded_at: new Date().toISOString(),
      });
      setLogs(prev => {
        const slot = buildAttendanceSlotKey(saved.attendance_date, saved.ktx, saved.day, saved.phong_so);
        return [saved, ...prev.filter(x => buildAttendanceSlotKey(x.attendance_date, x.ktx, x.day, x.phong_so) !== slot)];
      });
      toast.success(`Đã chốt đủ ${room.residents.length}/${room.residents.length} người tại ${room.day} · ${formatRoomDisplay(room.room)}`);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể lưu điểm danh phòng.');
    } finally {
      setSavingRoomKey(null);
    }
  };

  const handleSaveRoomDetail = async (room: RoomBucket) => {
    if(logError||loading){toast.error('Chưa tải được lịch sử, không ghi đè điểm danh.');return;}
    setSavingRoomKey(room.key);
    try {
      const unexcused: string[] = [];
      const excused: string[] = [];
      for (const w of room.residents) {
        const st = draftStates[w.id] || 'present';
        if (st === 'unexcused') unexcused.push(w.id);
        else if (st === 'excused') excused.push(w.id);
      }
      const presentCount = Math.max(0, room.residents.length - unexcused.length - excused.length);
      const leader = leadersMap[room.key];
      const saved = await upsertRoomAttendanceLog({
        attendance_date: selectedDate,
        ktx: room.ktx,
        day: room.day,
        phong_so: room.room,
        room_leader_id: leader?.workerId || null,
        room_leader_name: leader?.name || '',
        total_residents: room.residents.length,
        present_count: presentCount,
        absent_unexcused_ids: unexcused,
        absent_excused_ids: excused,
        notes: draftNotes.trim(),
        recorded_by: currentUser?.name || currentUser?.email || 'Quản lý',
        recorded_at: new Date().toISOString(),
      });
      setLogs(prev => {
        const slot = buildAttendanceSlotKey(saved.attendance_date, saved.ktx, saved.day, saved.phong_so);
        return [saved, ...prev.filter(x => buildAttendanceSlotKey(x.attendance_date, x.ktx, x.day, x.phong_so) !== slot)];
      });
      try {
        addLog(
          currentUser?.email || 'system',
          'ATTENDANCE_UPDATE',
          `Điểm danh ${room.day} · ${formatRoomDisplay(room.room)} (${selectedDate}): Có mặt ${presentCount}/${room.residents.length}, Vắng KP ${unexcused.length}, Vắng CP ${excused.length}`
        );
      } catch {}
      toast.success(`Đã lưu điểm danh ${room.day} · ${formatRoomDisplay(room.room)}`);
      setExpandedRoomKey(null);
    } catch (err: any) {
      toast.error(err?.message || 'Không thể lưu điểm danh.');
    } finally {
      setSavingRoomKey(null);
    }
  };

  const handleAssignLeader = async (room: RoomBucket, workerId: string) => {
    try {
      const w = room.residents.find(x => x.id === workerId);
      const next = await saveRoomLeader(
        room.ktx,
        room.day,
        room.room,
        w
          ? {
              workerId: w.id,
              name: w.hoVaTen,
              phone: w.soDienThoai || '',
              updatedAt: new Date().toISOString(),
            }
          : null
      );
      setLeadersMap(next);
      setLeaderEditRoomKey(null);
      toast.success(
        w
          ? `Đã chỉ định ${w.hoVaTen} làm Phòng trưởng ${formatRoomDisplay(room.room)}`
          : `Đã bỏ chỉ định Phòng trưởng ${formatRoomDisplay(room.room)}`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Không thể lưu Phòng trưởng.');
    }
  };

  return (
    <div className="space-y-4">
      {/* 3-Consecutive-Night Unexcused Absence Alert Panel */}
      {threeNightAlerts.length > 0 && (
        <div className="rounded-xl border border-dgr/50 tint-dgr p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={18} className="text-dgr shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-extrabold text-dgr">
                  Cảnh báo vắng không phép {policy.absenceAlertNights} đêm liên tiếp ({threeNightAlerts.length} người)
                </h3>
                <p className="text-xs text-tx/80 mt-0.5">
                  Nghi vấn bỏ ngang không báo — liên hệ Tổ trưởng xác minh để thu hồi giường trống kịp thời.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowAlertsOnly(v => !v)}
              className="px-3 py-1.5 rounded-lg border border-dgr/40 bg-surf text-dgr text-xs font-bold hover:bg-act cursor-pointer whitespace-nowrap self-start sm:self-center"
            >
              {showAlertsOnly ? 'Xem lại tất cả phòng' : 'Thu gọn / Mở danh sách'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {threeNightAlerts.map(item => (
              <div
                key={item.worker.id}
                className="rounded-lg border border-bdr bg-surf p-3 flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx truncate">{item.worker.hoVaTen}</p>
                  <p className="text-[11px] text-mu mt-0.5 truncate">
                    {item.worker.day} · {formatRoomDisplay(item.worker.phongSo)}
                    {item.worker.giuong ? ` · G${item.worker.giuong}` : ''} · {item.worker.donVi || '—'}
                  </p>
                  <p className="text-[11px] text-mu mt-0.5 truncate">
                    Tổ trưởng: <span className="text-tx font-medium">{item.worker.toTruong || 'Chưa rõ'}</span>
                    {item.worker.sdtToTruong ? ` · ${item.worker.sdtToTruong}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Link
                    href={`/worker-management?search=${encodeURIComponent(item.worker.cccd || item.worker.maNV || item.worker.hoVaTen)}`}
                    className="text-[11px] font-semibold text-lnk hover:underline whitespace-nowrap"
                  >
                    Hồ sơ →
                  </Link>
                  {item.worker.sdtToTruong && (
                    <a
                      href={`tel:${item.worker.sdtToTruong}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-ok hover:underline whitespace-nowrap"
                    >
                      <Phone size={10} /> Gọi TT
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Header & KPI Strip */}
      <div className="rounded-xl border border-bdr bg-surf p-4 space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-tx">
              Điểm danh nhanh theo Phòng trưởng
            </h2>
            <p className="text-xs text-mu mt-0.5">
              Bấm 1 chạm &ldquo;Đủ quân số&rdquo; cho phòng đầy đủ, hoặc mở phòng chỉ tick 1–2 người vắng. Hệ thống tự nhận diện công nhân đã quét QR và cảnh báo vắng {policy.absenceAlertNights} đêm liên tiếp.
            </p>
            {logError && <p role="alert">Chưa tải được lịch sử. <button type="button" onClick={()=>void loadData()}>Thử lại</button></p>}
            {qrSummary.unavailable && <p role="alert">Chưa xác minh được QR. Không dùng kết quả này để kết luận vắng mặt.</p>}
            {!loading && (qrSummary.unresolved > 0 || activeWorkers.some(w=>!validCodes.has(employeeKey(w.maNV)))) && <p role="status">Có mã nhân viên thiếu hoặc trùng. Vui lòng đối chiếu thủ công.</p>}
            {qrMatchedCountInScope > 0 && (
              <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-okbg/50 border border-ok2/40 text-[11px] font-semibold text-ok">
                <CheckCircle2 size={12} />
                <span>
                  Đã liên thông điểm danh QR ngày {selectedDate}: {qrMatchedCountInScope} cư dân khớp mã có mặt
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bdr2 bg-page text-xs font-semibold text-tx">
              <Calendar size={14} className="text-mu" />
              <input
                type="date"
                value={selectedDate}
                onChange={e => setSelectedDate(e.target.value || getVNDateString())}
                className="bg-transparent text-xs font-mono font-tabular text-tx focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Làm mới</span>
            </button>
          </div>
        </div>

        {/* 4 Compact Tabular KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="rounded-lg border border-bdr bg-page/60 px-3 py-2.5">
            <div className="text-[11px] font-medium text-mu">Tiến độ điểm danh phòng</div>
            <div className="mt-0.5 text-lg font-extrabold font-mono font-tabular text-tx">
              {summary.checkedRooms}/{summary.totalRooms}
              <span className="ml-1.5 text-xs font-normal text-mu">
                ({summary.pendingRooms} chưa chốt)
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-bdr bg-page/60 px-3 py-2.5">
            <div className="text-[11px] font-medium text-mu">Có mặt đã xác nhận</div>
            <div className="mt-0.5 text-lg font-extrabold font-mono font-tabular text-ok">
              {summary.presentTotal.toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="rounded-lg border border-bdr bg-page/60 px-3 py-2.5">
            <div className="text-[11px] font-medium text-mu">Vắng có phép (Về quê / Tăng ca)</div>
            <div className="mt-0.5 text-lg font-extrabold font-mono font-tabular text-wn">
              {summary.excusedTotal.toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="rounded-lg border border-bdr bg-page/60 px-3 py-2.5">
            <div className="text-[11px] font-medium text-mu">Vắng không phép hôm nay</div>
            <div className="mt-0.5 text-lg font-extrabold font-mono font-tabular text-dgr">
              {summary.unexcusedTotal.toLocaleString('vi-VN')}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Tìm số phòng, tên phòng trưởng hoặc công nhân..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
            />
          </div>

          {ktxOptions.length > 1 && (
            <select
              value={selectedKtx}
              onChange={e => {
                setSelectedKtx(e.target.value);
                setSelectedDay('ALL');
              }}
              className="px-3 py-1.5 rounded-lg border border-bdr2 bg-page text-xs font-semibold text-tx focus:outline-none"
            >
              <option value="ALL">Tất cả KTX</option>
              {ktxOptions.map(k => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          )}

          <select
            value={selectedDay}
            onChange={e => setSelectedDay(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-bdr2 bg-page text-xs font-semibold text-tx focus:outline-none"
          >
            <option value="ALL">Tất cả Dãy ({dayOptions.length})</option>
            {dayOptions.map(d => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-page border border-bdr overflow-x-auto">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'pending', label: 'Chưa chốt' },
                { id: 'complete', label: 'Đã đủ' },
                { id: 'has_absent', label: 'Có vắng' },
              ] as const
            ).map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  statusFilter === f.id ? 'bg-surf text-tx border border-bdr2' : 'text-mu hover:text-tx'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Room Checklist */}
      {!showAlertsOnly && (
        loading ? (
          <div className="rounded-xl border border-bdr bg-surf p-10 text-center text-xs text-mu flex items-center justify-center gap-2">
            <Loader2 size={16} className="animate-spin" />
            <span>Đang tải danh sách điểm danh phòng...</span>
          </div>
        ) : filteredRooms.length === 0 ? (
          <div className="rounded-xl border border-bdr bg-surf p-10 text-center space-y-1">
            <Users size={26} className="mx-auto text-ic" />
            <p className="text-sm font-semibold text-tx">Không có phòng nào khớp bộ lọc</p>
            <p className="text-xs text-mu">Chỉ hiển thị các phòng đang có công nhân lưu trú.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredRooms.map(room => {
              const rec = logByRoomKeyForDate.get(room.key);
              const leader = leadersMap[room.key];
              const isExpanded = expandedRoomKey === room.key;
              const isSaving = savingRoomKey === room.key;
              const unexcusedCount = rec?.absent_unexcused_ids.length || 0;
              const excusedCount = rec?.absent_excused_ids.length || 0;

              return (
                <div
                  key={room.key}
                  className={`rounded-xl border bg-surf transition-colors ${
                    unexcusedCount > 0
                      ? 'border-dgr/50'
                      : rec
                        ? 'border-ok2/45'
                        : 'border-bdr'
                  }`}
                >
                  <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    {/* Left: Room identity & leader */}
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-tx">
                          {room.day} · {formatRoomDisplay(room.room)}
                        </span>
                        <span className="text-xs font-mono font-tabular text-mu">
                          {room.residents.length} người
                        </span>
                        {qrSummary.totalRecords > 0 && (() => {
                          const qrInRoom = room.residents.filter(isWorkerQrCheckedIn).length;
                          if (qrInRoom === 0) return null;
                          return (
                            <span className="px-1.5 py-0.5 rounded bg-okbg/60 border border-ok2/35 text-[10px] font-bold text-ok font-mono">
                              QR {qrInRoom}/{room.residents.length}
                            </span>
                          );
                        })()}
                        <span className="text-ic">·</span>
                        {rec ? (
                          unexcusedCount > 0 ? (
                            <span className="text-xs font-bold text-dgr">
                              Vắng KP {unexcusedCount}
                              {excusedCount > 0 ? ` · Có phép ${excusedCount}` : ''}
                            </span>
                          ) : excusedCount > 0 ? (
                            <span className="text-xs font-semibold text-wn">
                              Có mặt {rec.present_count}/{room.residents.length} · Vắng có phép {excusedCount}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-ok">
                              <CheckCircle2 size={13} /> Đủ {rec.present_count}/{room.residents.length}
                            </span>
                          )
                        ) : (
                          <span className="text-xs text-mu">Chưa điểm danh</span>
                        )}
                      </div>

                      {/* Room leader line */}
                      <div className="flex items-center gap-2 text-xs text-mu flex-wrap">
                        <Crown size={12} className={leader ? 'text-wn' : 'text-ic'} />
                        {leaderEditRoomKey === room.key ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              defaultValue={leader?.workerId || ''}
                              onChange={e => void handleAssignLeader(room, e.target.value)}
                              className="px-2 py-0.5 rounded-md border border-bdr2 bg-page text-xs text-tx"
                            >
                              <option value="">-- Bỏ Phòng trưởng --</option>
                              {room.residents.map(w => (
                                <option key={w.id} value={w.id}>
                                  {w.hoVaTen} {w.giuong ? `(G${w.giuong})` : ''}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setLeaderEditRoomKey(null)}
                              className="text-xs text-mu hover:text-tx cursor-pointer"
                            >
                              Đóng
                            </button>
                          </div>
                        ) : (
                          <>
                            <span>
                              Phòng trưởng:{' '}
                              <strong className="text-tx font-semibold">
                                {leader?.name || 'Chưa chọn'}
                              </strong>
                              {leader?.phone ? ` (${leader.phone})` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => setLeaderEditRoomKey(room.key)}
                              className="text-lnk hover:underline font-medium cursor-pointer"
                            >
                              {leader ? 'Đổi' : 'Chỉ định'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Right: 1-Click Full or Expand for Absences */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handleMarkRoomFull(room)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ok2 hover:opacity-95 text-white text-xs font-bold transition-opacity cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {isSaving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                        <span>Đủ {room.residents.length}/{room.residents.length}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openRoomDetail(room)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                      >
                        <UserMinus size={13} className="text-mu" />
                        <span>{isExpanded ? 'Thu gọn' : 'Ghi vắng'}</span>
                        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                    </div>
                  </div>

                  {/* Expanded Per-Worker Roll Call */}
                  {isExpanded && (
                    <div className="border-t border-bdr px-4 py-3 bg-page/45 space-y-3">
                      <div className="divide-y divide-bdr rounded-lg border border-bdr bg-surf">
                        {room.residents.map(w => {
                          const st = draftStates[w.id] || 'present';
                          return (
                            <div
                              key={w.id}
                              className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-tx truncate">
                                  {w.giuong ? <span className="font-mono text-mu mr-1.5">G{w.giuong}</span> : null}
                                  {w.hoVaTen}
                                  {isWorkerQrCheckedIn(w) && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-okbg/60 border border-ok2/35 text-[10px] font-bold text-ok">
                                      Đã quét QR
                                    </span>
                                  )}
                                  {leader?.workerId === w.id && (
                                    <span className="ml-1.5 text-[11px] font-semibold text-wn">· Phòng trưởng</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-mu truncate">
                                  {w.donVi || '—'} · {w.maNV || w.cccd || '—'}
                                  {w.toTruong ? ` · TT: ${w.toTruong}` : ''}
                                </div>
                              </div>

                              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-page border border-bdr shrink-0 self-start sm:self-center">
                                {(
                                  [
                                    { id: 'present', label: 'Có mặt', activeCls: 'bg-ok2 text-white' },
                                    { id: 'excused', label: 'Có phép', activeCls: 'bg-wn text-white' },
                                    { id: 'unexcused', label: 'Vắng KP', activeCls: 'bg-dgr text-white' },
                                  ] as const
                                ).map(opt => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setDraftStates(prev => ({ ...prev, [w.id]: opt.id }))}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                      st === opt.id ? opt.activeCls : 'text-mu hover:text-tx'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          value={draftNotes}
                          onChange={e => setDraftNotes(e.target.value)}
                          placeholder="Ghi chú phòng (VD: 2 người tăng ca đêm xưởng 3)..."
                          className="flex-1 px-3 py-1.5 rounded-lg border border-bdr2 bg-surf text-xs text-tx focus:outline-none focus:border-pri"
                        />
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleSaveRoomDetail(room)}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          {isSaving ? <Loader2 size={13} className="animate-spin" /> : <UserCheck size={13} />}
                          <span>Lưu điểm danh phòng</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
}
