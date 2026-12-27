'use client';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import { subscribeTableChanges, subscribeTableChangesDebounced } from '@/lib/realtimeHub';
import { QrCode, Calendar, Play, Square, Users, UserCheck, UserX, Download, RefreshCw, Loader2, CheckCircle2, Clock, Edit3, Save, X, AlertCircle, Search, Trash2, Filter, MapPin, Bell, BellRing, UserPlus, Copy, Check, Printer, History, ArrowUpRight } from 'lucide-react';

import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { getVNDateString } from '@/lib/vnDate';
import { QrCodeImage, downloadQrPng } from '@/components/QrCodeImage';
import { fetchFacilitiesList, FacilityItem, extractRoomNumber } from '@/lib/facilityCapacity';
import { isDiningZoneLabel } from '@/lib/dayOrder';
import { printQrBulletinPoster } from '@/lib/qrPosterPrint';
import { normalizeDayKey, normalizeKtxCompact } from '@/lib/bedSync';

interface AttendanceSession {
  id: string;
  session_date: string;
  opened_by: string | null;
  created_at: string;
  is_active: boolean;
  zone_ktx: string;
  zone_day: string;
  zone_phong: string;
}

interface AttendanceRecord {
  id: string;
  session_id: string;
  session_date: string;
  ma_nv: string;
  ho_va_ten: string;
  ktx: string;
  day: string;
  phong_so: string;
  checked_in_at: string;
  status: string;
  ghi_chu: string;
}

interface WorkerInfo {
  id: string;
  ho_va_ten: string;
  ma_nv: string;
  ktx: string;
  day: string;
  phong_so: string;
  ngay_sinh?: string;
  don_vi?: string;
  ho_khau_tinh?: string;
  cccd?: string;
  to_truong?: string;
  sdt_to_truong?: string;
}

interface AbsenceAlert {
  ma_nv: string;
  ho_va_ten: string;
  ktx: string;
  day: string;
  phong_so: string;
  absent_days: number;
  last_seen_date: string | null;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  present:  { label: 'Có mặt',        color: 'bg-okbg text-ok border-[#1f7a45]/30' },
  absent:   { label: 'Vắng không phép', color: 'bg-dgrbg text-dgr border-dgr/30' },
  excused:  { label: 'Có phép',        color: 'bg-bdg text-lnk border-bdr2' },
};

function formatDayOptionLabel(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';
  return /^(?:dãy|day|khu)\b/i.test(cleaned) ? cleaned : `Dãy ${cleaned}`;
}

function formatRoomOptionLabel(raw: string): string {
  const num = extractRoomNumber(raw) || raw.trim();
  if (!num) return '';
  return `Phòng ${num}`;
}

function getZoneLabel(s: AttendanceSession): string {
  if (!s.zone_ktx && !s.zone_day && !s.zone_phong) return 'Toàn KTX';
  const parts: string[] = [];
  if (s.zone_ktx) parts.push(s.zone_ktx);
  if (s.zone_day) parts.push(formatDayOptionLabel(s.zone_day));
  if (s.zone_phong) parts.push(formatRoomOptionLabel(s.zone_phong));
  return parts.join(' — ');
}

function QRCodeDisplay({ url, sessionDate, zoneLabel }: { url: string; sessionDate: string; zoneLabel: string }) {
  const [copied, setCopied] = useState(false);

  const handleDownload = async () => {
    const ok = await downloadQrPng(url, `qr-diemdanh-${sessionDate}-${zoneLabel.replace(/\s+/g, '_')}.png`, 640);
    if (!ok) toast.error('Không thể tạo file ảnh QR.');
    else toast.success('Đã tải ảnh QR điểm danh.');
  };

  const handleCopy = () => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success('Đã sao chép đường dẫn điểm danh.');
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handlePrintPoster = async () => {
    const firstZoneSegment = (zoneLabel || '').split('—')[0]?.trim();
    const orgHeader =
      firstZoneSegment && !/^toàn\s+(hệ\s+thống|khu|bộ)/i.test(firstZoneSegment)
        ? firstZoneSegment
        : undefined;
    const ok = await printQrBulletinPoster({
      url,
      paperSize: 'A4',
      orgName: orgHeader,
      badgeText: 'Điểm danh quân số hàng ngày',
      title: 'QR Điểm Danh Công Nhân KTX',
      subtitle: 'Công nhân quét mã QR bằng Camera điện thoại hoặc Zalo để xác nhận có mặt trong ngày.',
      metaLine: `Ngày ${sessionDate} · Khu vực: ${zoneLabel}`,
      accentHex: '#047857',
      steps: [
        { title: 'Mở Camera / Zalo', detail: 'Quét mã QR niêm yết tại cổng hoặc bảng tin dãy nhà.' },
        { title: 'Nhập Mã NV / Họ tên', detail: 'Kiểm tra lại thông tin phòng ở đang cư trú.' },
        { title: 'Xác nhận điểm danh', detail: 'Hệ thống ghi nhận tức thì vào bảng kiểm soát quân số.' },
      ],
      footerNote: `${orgHeader || 'Hệ Thống Ký Túc Xá'} · Phiên điểm danh ngày ${sessionDate} · ${zoneLabel}`,
    });
    if (!ok) toast.error('Không thể tạo mẫu in Poster QR.');
  };

  return (
    <div className="bg-act border border-bdr rounded-lg p-4">
      <div className="flex flex-col sm:flex-row items-center gap-5">
        <div className="shrink-0 flex flex-col items-center gap-2 w-40">
          <div className="p-2 border border-bdr bg-white rounded-lg">
            <QrCodeImage value={url} size={144} alt={`QR điểm danh ngày ${sessionDate} - ${zoneLabel}`} className="w-36 h-36 object-contain" />
          </div>
          <div className="flex gap-1.5 w-full">
            <button
              type="button"
              onClick={e => { e.stopPropagation(); handleDownload(); }}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-side border border-bdr text-tx rounded-lg text-[11px] font-semibold hover:bg-surf transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download size={12} /> Tải mã
            </button>
            <button
              type="button"
              onClick={e => { e.stopPropagation(); handlePrintPoster(); }}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 bg-pri text-white rounded-lg text-[11px] font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
            >
              <Printer size={12} /> In A4
            </button>
          </div>
        </div>
        <div className="flex-1 text-center sm:text-left space-y-2.5 w-full">
          <div>
            <p className="text-xs font-semibold text-ok">Phiên đang mở · Hợp lệ cả ngày</p>
            <h3 className="font-bold text-tx text-base mt-0.5">QR Điểm Danh Công Nhân</h3>
            <p className="text-xs text-mu mt-0.5 font-tabular">
              Ngày: <strong className="text-tx">{sessionDate}</strong> · Khu vực: <strong className="text-wn">{zoneLabel}</strong>
            </p>
          </div>
          <div className="bg-surf rounded-lg border border-bdr p-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] text-ic font-semibold">Đường dẫn quét</span>
              <button
                type="button"
                onClick={e => { e.stopPropagation(); handleCopy(); }}
                className="inline-flex items-center gap-1 text-lnk hover:underline font-semibold text-[11px] cursor-pointer whitespace-nowrap"
              >
                {copied ? <><Check size={12} className="text-ok" /><span className="text-ok">Đã sao chép</span></> : <><Copy size={12} /><span>Sao chép link</span></>}
              </button>
            </div>
            <code className="text-xs bg-act px-2 py-1 rounded font-mono text-tx break-all block border border-bdr">{url}</code>
          </div>
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2.5 gap-y-1 text-xs text-mu">
            <span className="text-ok font-medium">Không hết hạn trong ngày</span>
            <span aria-hidden="true">·</span>
            <span>Xác nhận tức thì</span>
            <span aria-hidden="true">·</span>
            <span>Hiển thị phòng/dãy</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AttendancePortalClient() {
  const [activeTab, setActiveTab] = useState<'session' | 'records' | 'alerts'>('session');

  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [activeSession, setActiveSession] = useState<AttendanceSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState(() => getVNDateString());
  const [openingSession, setOpeningSession] = useState(false);
  const [closingSession, setClosingSession] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const { selectedKtxScope } = useOperations();

  // Free-text zone fields (feature 2)
  const [zoneKtx, setZoneKtx] = useState(() =>
    selectedKtxScope && selectedKtxScope !== 'all' ? selectedKtxScope : ''
  );
  const [zoneDay, setZoneDay] = useState('');
  const [zonePhong, setZonePhong] = useState('');

  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Realtime
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [newCheckInFlash, setNewCheckInFlash] = useState(false);

  // Absence alerts
  const [absenceAlerts, setAbsenceAlerts] = useState<AbsenceAlert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [absenceThreshold, setAbsenceThreshold] = useState(3);
  const [alertKtxFilter, setAlertKtxFilter] = useState(() =>
    selectedKtxScope && selectedKtxScope !== 'all' ? selectedKtxScope : ''
  );

  const [filterStatus, setFilterStatus] = useState<'all' | 'present' | 'absent' | 'excused'>('all');
  const [filterKtx, setFilterKtx] = useState<string>(() =>
    selectedKtxScope && selectedKtxScope !== 'all' ? selectedKtxScope : 'all'
  );
  const [filterDay, setFilterDay] = useState<string>('all');
  const [filterPhong, setFilterPhong] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Sync QR attendance portal filters & zone selector with GlobalTopBar KTX scope
  useEffect(() => {
    const isSingle = Boolean(selectedKtxScope && selectedKtxScope !== 'all');
    setZoneKtx(isSingle ? selectedKtxScope : '');
    setZoneDay('');
    setZonePhong('');
    setFilterKtx(isSingle ? selectedKtxScope : 'all');
    setFilterDay('all');
    setFilterPhong('all');
    setAlertKtxFilter(isSingle ? selectedKtxScope : '');
  }, [selectedKtxScope]);

  // Edit record status/note
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Inline location edit for checked-in records (feature 1 & 4)
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [editLocKtx, setEditLocKtx] = useState('');
  const [editLocDay, setEditLocDay] = useState('');
  const [editLocPhong, setEditLocPhong] = useState('');
  const [savingLocation, setSavingLocation] = useState(false);

  // Manual input mode flags for inline location edit (checked-in)
  const [isManualLocKtx, setIsManualLocKtx] = useState(false);
  const [isManualLocDay, setIsManualLocDay] = useState(false);
  const [isManualLocPhong, setIsManualLocPhong] = useState(false);

  // Inline location edit for absent workers (feature 4)
  const [editingAbsentId, setEditingAbsentId] = useState<string | null>(null);
  const [editAbsentKtx, setEditAbsentKtx] = useState('');
  const [editAbsentDay, setEditAbsentDay] = useState('');
  const [editAbsentPhong, setEditAbsentPhong] = useState('');
  const [savingAbsent, setSavingAbsent] = useState(false);

  // Manual input mode flags for inline location edit (absent)
  const [isManualAbsKtx, setIsManualAbsKtx] = useState(false);
  const [isManualAbsDay, setIsManualAbsDay] = useState(false);
  const [isManualAbsPhong, setIsManualAbsPhong] = useState(false);

  // Proxy check-in (feature 4)
  const [proxyCheckingIn, setProxyCheckingIn] = useState<string | null>(null);

  // Delete record (feature 4)
  const [deletingRecordId, setDeletingRecordId] = useState<string | null>(null);
  const [deleteRecordTarget, setDeleteRecordTarget] = useState<AttendanceRecord | null>(null);

  const [attendanceUrl, setAttendanceUrl] = useState('');
  const { currentUser } = useAuth();
  const { addLog } = useAudit();
  const { workers: contextWorkers, setWorkers: setContextWorkers } = useWorkers();
  const supabaseRef = useRef(createClient());
  const supabase = supabaseRef.current;

  // Cascading lists derived from facilities + workers
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [recentSessions, setRecentSessions] = useState<Array<AttendanceSession & { checkedInCount: number }>>([]);
  const [recentSessionsLoading, setRecentSessionsLoading] = useState(false);

  // Manual input mode flags for session zone fields
  const [isManualKtx, setIsManualKtx] = useState(false);
  const [isManualDay, setIsManualDay] = useState(false);
  const [isManualPhong, setIsManualPhong] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setAttendanceUrl(`${window.location.origin}/attendance`);
    }
    let active = true;
    fetchFacilitiesList()
      .then(rows => {
        if (active) setFacilities(rows);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const allWorkers = useMemo<WorkerInfo[]>(
    () =>
      contextWorkers.map(w => ({
        id: w.id,
        ho_va_ten: w.hoVaTen || '',
        ma_nv: w.maNV || '',
        ktx: w.ktx || '',
        day: w.day || '',
        phong_so: w.phongSo || '',
        ngay_sinh: w.ngaySinh || '',
        don_vi: w.donVi || '',
        ho_khau_tinh: w.hoKhauTinh || '',
        cccd: w.cccd || '',
        to_truong: w.toTruong || '',
        sdt_to_truong: w.sdtToTruong || '',
      })),
    [contextWorkers]
  );

  const ktxList = useMemo(() => {
    const byNorm = new Map<string, string>();
    const add = (raw?: string | null) => {
      const clean = (raw || '').trim();
      const norm = normalizeKtxCompact(clean);
      if (clean && norm && !byNorm.has(norm)) byNorm.set(norm, clean);
    };
    facilities.forEach(f => add(f.ktx));
    allWorkers.forEach(w => add(w.ktx));
    return Array.from(byNorm.values()).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [facilities, allWorkers]);

  const dayList = useMemo(() => {
    if (isManualKtx) return [];
    const targetKtx = normalizeKtxCompact(zoneKtx);
    const byNorm = new Map<string, string>();
    const add = (raw?: string | null) => {
      const clean = (raw || '').trim();
      const norm = normalizeDayKey(clean);
      if (clean && norm && !byNorm.has(norm)) byNorm.set(norm, clean);
    };
    facilities
      .filter(
        f =>
          (!targetKtx || normalizeKtxCompact(f.ktx) === targetKtx) &&
          f.day &&
          !isDiningZoneLabel(f.day) &&
          f.room_type !== 'functional'
      )
      .forEach(f => add(f.day));
    allWorkers
      .filter(w => (!targetKtx || normalizeKtxCompact(w.ktx) === targetKtx) && w.day && !isDiningZoneLabel(w.day))
      .forEach(w => add(w.day));
    return Array.from(byNorm.values()).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [zoneKtx, isManualKtx, facilities, allWorkers]);

  const phongList = useMemo(() => {
    if (isManualDay) return [];
    const targetKtx = normalizeKtxCompact(zoneKtx);
    const targetDay = normalizeDayKey(zoneDay);
    const set = new Set<string>();
    facilities
      .filter(
        f =>
          (!targetKtx || normalizeKtxCompact(f.ktx) === targetKtx) &&
          (!targetDay || normalizeDayKey(f.day) === targetDay) &&
          f.phong &&
          f.room_type !== 'functional'
      )
      .forEach(f => set.add(extractRoomNumber(f.phong) || f.phong));
    allWorkers
      .filter(
        w =>
          (!targetKtx || normalizeKtxCompact(w.ktx) === targetKtx) &&
          (!targetDay || normalizeDayKey(w.day) === targetDay) &&
          w.phong_so
      )
      .forEach(w => set.add(extractRoomNumber(w.phong_so) || w.phong_so));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [zoneKtx, zoneDay, isManualDay, facilities, allWorkers]);

  // Reset downstream selection if current value is no longer in list
  useEffect(() => {
    if (!isManualDay && zoneDay && dayList.length > 0 && !dayList.includes(zoneDay)) {
      setZoneDay('');
    }
  }, [dayList, isManualDay, zoneDay]);

  useEffect(() => {
    if (!isManualPhong && zonePhong && phongList.length > 0 && !phongList.includes(zonePhong)) {
      setZonePhong('');
    }
  }, [phongList, isManualPhong, zonePhong]);

  // ─── Load recent 5 sessions across all dates ──────────────────────────────
  const fetchRecentSessions = useCallback(async () => {
    setRecentSessionsLoading(true);
    try {
      const { data: sessRows, error } = await supabase
        .from('attendance_sessions')
        .select('id, session_date, opened_by, created_at, is_active, zone_ktx, zone_day, zone_phong')
        .order('session_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(5);
      if (error || !sessRows) return;
      const ids = sessRows.map((s: any) => s.id).filter(Boolean);
      const countMap = new Map<string, number>();
      if (ids.length > 0) {
        const rpcRes = await supabase.rpc('count_attendance_by_sessions', {
          p_session_ids: ids,
        });
        if (!rpcRes.error && Array.isArray(rpcRes.data)) {
          rpcRes.data.forEach((row: { session_id?: string; present_count?: number | string }) => {
            const sid = String(row.session_id || '');
            if (sid) countMap.set(sid, Number(row.present_count) || 0);
          });
        } else {
          // Graceful fallback if count_attendance_by_sessions RPC migration hasn't run yet:
          // use head-only counts so zero attendance rows are downloaded.
          const countResults = await Promise.all(
            ids.map((sid: string) =>
              supabase
                .from('attendance_records')
                .select('id', { count: 'exact', head: true })
                .eq('session_id', sid)
                .in('status', ['present', 'excused'])
                .then(res => ({ sid, count: res.count ?? 0 }))
            )
          );
          countResults.forEach(({ sid, count }) => {
            countMap.set(sid, count);
          });
        }
      }
      setRecentSessions(
        (sessRows as AttendanceSession[]).map(s => ({
          ...s,
          checkedInCount: countMap.get(s.id) || 0,
        }))
      );
    } catch {
      // non-blocking
    } finally {
      setRecentSessionsLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    fetchRecentSessions();
  }, [fetchRecentSessions]);

  // ─── Load sessions ────────────────────────────────────────────────────────
  const fetchSessions = useCallback(async (date: string, silent = false) => {
    if (!silent) setSessionLoading(true);
    try {
      const { data, error } = await supabase
        .from('attendance_sessions')
        .select('id, session_date, opened_by, created_at, is_active, zone_ktx, zone_day, zone_phong')
        .eq('session_date', date)
        .order('created_at', { ascending: true });
      if (!error) {
        const deduped = Array.from(
          new Map(((data || []) as AttendanceSession[]).map(s => [s.id, s])).values()
        );
        setSessions(deduped);
        setActiveSession(prev => {
          if (!prev) return deduped.find(s => s.is_active) || deduped[0] || null;
          const updated = deduped.find(s => s.id === prev.id);
          return updated || deduped.find(s => s.is_active) || deduped[0] || null;
        });
      }
    } catch (e: any) {
      console.error('fetchSessions error:', e.message);
    } finally {
      setSessionLoading(false);
    }
  }, [supabase]);

  useEffect(() => { fetchSessions(selectedDate); }, [selectedDate, fetchSessions]);

  useEffect(() => {
    return subscribeTableChangesDebounced('attendance_sessions', () => {
      fetchSessions(selectedDate, true);
      fetchRecentSessions();
    }, 300);
  }, [fetchSessions, fetchRecentSessions, selectedDate]);

  // ─── Load records ─────────────────────────────────────────────────────────
  const activeSessionId = activeSession?.id ?? null;

  const fetchRecords = useCallback(async (silent = false) => {
    if (!activeSessionId) return;
    if (!silent) setRecordsLoading(true);
    else setRefreshing(true);
    try {
      const RECORD_COLS = 'id, session_id, session_date, ma_nv, ho_va_ten, ktx, day, phong_so, checked_in_at, status, ghi_chu';
      const PAGE_SIZE = 1000;
      const MAX_RECORDS = 10000;
      const collected: AttendanceRecord[] = [];
      let fetchError: { message?: string } | null = null;
      for (let from = 0; from < MAX_RECORDS; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from('attendance_records')
          .select(RECORD_COLS)
          .eq('session_id', activeSessionId)
          .order('checked_in_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error) {
          fetchError = error;
          break;
        }
        const batch = (data || []) as AttendanceRecord[];
        collected.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }
      if (!fetchError) {
        const deduped = Array.from(
          new Map(collected.map(r => [r.id, r])).values()
        );
        setRecords(deduped);
      }
    } catch (e: any) {
      console.error('fetchRecords error:', e.message);
    } finally {
      setRecordsLoading(false);
      setRefreshing(false);
    }
  }, [activeSessionId, supabase]);

  useEffect(() => {
    if (activeSessionId) fetchRecords();
  }, [activeSessionId, fetchRecords]);

  // ─── Realtime subscription (shared via realtimeHub) ───────────────────────
  useEffect(() => {
    if (!activeSessionId) {
      setRealtimeConnected(false);
      return;
    }
    const unsub = subscribeTableChanges(
      'attendance_records',
      payload => {
        if (payload.eventType === 'INSERT') {
          const newRec = payload.new as unknown as AttendanceRecord | undefined;
          if (!newRec?.id || newRec.session_id !== activeSessionId) return;
          setRecords(prev => {
            const exists = prev.some(r => r.id === newRec.id);
            if (exists) return prev;
            setNewCheckInFlash(true);
            setTimeout(() => setNewCheckInFlash(false), 3000);
            return [newRec, ...prev];
          });
        } else if (payload.eventType === 'UPDATE') {
          const updated = payload.new as unknown as AttendanceRecord | undefined;
          if (!updated?.id || updated.session_id !== activeSessionId) return;
          setRecords(prev => prev.map(r => r.id === updated.id ? updated : r));
        } else if (payload.eventType === 'DELETE') {
          const deleted = payload.old as { id?: string; session_id?: string } | undefined;
          if (!deleted?.id) return;
          if (deleted.session_id && deleted.session_id !== activeSessionId) return;
          setRecords(prev => prev.filter(r => r.id !== deleted.id));
        }
      },
      { onStatus: setRealtimeConnected }
    );
    return () => {
      unsub();
      setRealtimeConnected(false);
    };
  }, [activeSessionId]);

  // ─── Compute consecutive absence alerts ──────────────────────────────────
  const computeAbsenceAlerts = useCallback(async () => {
    if (allWorkers.length === 0) return;
    setAlertsLoading(true);
    try {
      const today = new Date();
      const dates: string[] = [];
      for (let i = 0; i < 14; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        dates.push(getVNDateString(d));
      }
      const { data: sessionsData } = await supabase
        .from('attendance_sessions')
        .select('id, session_date, zone_ktx')
        .in('session_date', dates)
        .order('session_date', { ascending: false });
      if (!sessionsData || sessionsData.length === 0) { setAbsenceAlerts([]); setAlertsLoading(false); return; }
      const sessionIds = sessionsData.map((s: any) => s.id);
      const { data: recordsData } = await supabase
        .from('attendance_records')
        .select('ma_nv, session_id, status')
        .in('session_id', sessionIds)
        .eq('status', 'present');
      const presentSet = new Set<string>((recordsData || []).map((r: any) => `${r.ma_nv}__${r.session_id}`));
      const sessionDateMap: Record<string, string> = {};
      sessionsData.forEach((s: any) => { sessionDateMap[s.id] = s.session_date; });
      const alerts: AbsenceAlert[] = [];
      const targetWorkers = alertKtxFilter ? allWorkers.filter(w => w.ktx === alertKtxFilter) : allWorkers;
      for (const worker of targetWorkers) {
        if (!worker.ma_nv) continue;
        const relevantSessions = sessionsData.filter((s: any) => !s.zone_ktx || s.zone_ktx === worker.ktx);
        if (relevantSessions.length === 0) continue;
        let consecutiveAbsent = 0;
        let lastSeenDate: string | null = null;
        for (const sess of relevantSessions) {
          const key = `${worker.ma_nv}__${sess.id}`;
          if (presentSet.has(key)) { lastSeenDate = sessionDateMap[sess.id]; break; }
          consecutiveAbsent++;
        }
        if (consecutiveAbsent >= absenceThreshold) {
          alerts.push({ ma_nv: worker.ma_nv, ho_va_ten: worker.ho_va_ten, ktx: worker.ktx || '', day: worker.day || '', phong_so: worker.phong_so || '', absent_days: consecutiveAbsent, last_seen_date: lastSeenDate });
        }
      }
      alerts.sort((a, b) => b.absent_days - a.absent_days);
      setAbsenceAlerts(alerts);
    } catch (e: any) {
      console.error('computeAbsenceAlerts error:', e.message);
    } finally {
      setAlertsLoading(false);
    }
  }, [allWorkers, absenceThreshold, alertKtxFilter, supabase]);

  useEffect(() => {
    if (activeTab === 'alerts' && allWorkers.length > 0) computeAbsenceAlerts();
  }, [activeTab, allWorkers.length, computeAbsenceAlerts]);

  // ─── Derive filter options ────────────────────────────────────────────────
  const filterKtxOptions = Array.from(new Set([
    ...records.map(r => r.ktx).filter(Boolean),
    ...allWorkers.map(w => w.ktx).filter(Boolean),
  ])).sort();

  const filterDayOptions = Array.from(new Set([
    ...records.filter(r => filterKtx === 'all' || r.ktx === filterKtx).map(r => r.day).filter(Boolean),
    ...allWorkers.filter(w => filterKtx === 'all' || w.ktx === filterKtx).map(w => w.day).filter(Boolean),
  ])).sort();

  const filterPhongOptions = Array.from(new Set([
    ...records.filter(r => (filterKtx === 'all' || r.ktx === filterKtx) && (filterDay === 'all' || r.day === filterDay)).map(r => r.phong_so).filter(Boolean),
    ...allWorkers.filter(w => (filterKtx === 'all' || w.ktx === filterKtx) && (filterDay === 'all' || w.day === filterDay)).map(w => w.phong_so).filter(Boolean),
  ])).sort();

  useEffect(() => { setFilterDay('all'); setFilterPhong('all'); }, [filterKtx]);
  useEffect(() => { setFilterPhong('all'); }, [filterDay]);

  // ─── Open session ─────────────────────────────────────────────────────────
  const handleOpenSession = async () => {
    setOpeningSession(true);
    try {
      const { data, error } = await supabase
        .from('attendance_sessions')
        .upsert(
          { session_date: selectedDate, opened_by: currentUser?.id ?? null, is_active: true, created_at: new Date().toISOString(), zone_ktx: zoneKtx, zone_day: zoneDay, zone_phong: zonePhong },
          { onConflict: 'session_date,zone_ktx,zone_day,zone_phong' }
        )
        .select()
        .single();
      if (error) throw error;
      if (data) {
        const opened = data as AttendanceSession;
        try {
          addLog(
            currentUser?.email || 'system',
            'ATTENDANCE_SESSION',
            `Mở phiên điểm danh ngày ${selectedDate} — Khu vực: ${getZoneLabel(opened)}`
          );
        } catch {}
        await Promise.all([fetchSessions(selectedDate), fetchRecentSessions()]);
        setActiveSession(opened);
        setActiveTab('records');
      }
    } catch (e: any) {
      toast.error(e.code === '42P10' ? 'Cần cập nhật ràng buộc phiên điểm danh trên Supabase.' : 'Không mở được phiên điểm danh. Hãy tải lại và kiểm tra.');
    } finally {
      setOpeningSession(false);
    }
  };

  // ─── Close session ────────────────────────────────────────────────────────
  const handleCloseSession = async () => {
    if (!activeSession) return;
    setClosingSession(true);
    try {
      const { error } = await supabase.from('attendance_sessions').update({ is_active: false }).eq('id', activeSession.id);
      if (!error) {
        try {
          addLog(
            currentUser?.email || 'system',
            'ATTENDANCE_SESSION',
            `Đóng phiên điểm danh ngày ${activeSession.session_date} — Khu vực: ${getZoneLabel(activeSession)}`
          );
        } catch {}
        setActiveSession(prev => prev ? { ...prev, is_active: false } : prev);
        await Promise.all([fetchSessions(selectedDate, true), fetchRecentSessions()]);
      }
    } catch (e: any) {
      console.error('closeSession error:', e.message);
    } finally {
      setClosingSession(false);
    }
  };

  // ─── Delete session ───────────────────────────────────────────────────────
  const handleDeleteSession = async () => {
    if (!activeSession) return;
    setDeletingSession(true);
    try {
      await supabase.from('attendance_records').delete().eq('session_id', activeSession.id);
      const { error } = await supabase.from('attendance_sessions').delete().eq('id', activeSession.id);
      if (!error) {
        try {
          addLog(
            currentUser?.email || 'system',
            'ATTENDANCE_SESSION',
            `Xóa phiên điểm danh ngày ${activeSession.session_date} — Khu vực: ${getZoneLabel(activeSession)}`
          );
        } catch {}
        setRecords([]);
        setShowDeleteConfirm(false);
        await Promise.all([fetchSessions(selectedDate), fetchRecentSessions()]);
        setActiveTab('session');
      }
    } catch (e: any) {
      console.error('deleteSession error:', e.message);
    } finally {
      setDeletingSession(false);
    }
  };

  // ─── Edit record status/note ──────────────────────────────────────────────
  const startEdit = (rec: AttendanceRecord) => {
    setEditingId(rec.id);
    setEditStatus(rec.status);
    setEditNote(rec.ghi_chu || '');
    setEditingLocationId(null);
  };

  const saveEdit = async (recId: string) => {
    setSavingEdit(true);
    try {
      const { error } = await supabase.from('attendance_records').update({ status: editStatus, ghi_chu: editNote }).eq('id', recId);
      if (!error) {
        const rec = records.find(r => r.id === recId);
        try {
          addLog(
            currentUser?.email || 'system',
            'ATTENDANCE_UPDATE',
            `Cập nhật điểm danh ${rec ? `${rec.ho_va_ten} (${rec.ma_nv})` : recId}: ${STATUS_LABELS[editStatus]?.label || editStatus}${editNote ? ` — Ghi chú: ${editNote}` : ''}`
          );
        } catch {}
        setRecords(prev => prev.map(r => r.id === recId ? { ...r, status: editStatus, ghi_chu: editNote } : r));
        setEditingId(null);
      }
    } catch (e: any) {
      console.error('saveEdit error:', e.message);
    } finally {
      setSavingEdit(false);
    }
  };

  // ─── Inline location edit for checked-in record (feature 1 & 4) ──────────
  const startEditLocation = (rec: AttendanceRecord, workerKtx: string, workerDay: string, workerPhong: string) => {
    setEditingLocationId(rec.id);
    setEditLocKtx(rec.ktx || workerKtx || '');
    setEditLocDay(rec.day || workerDay || '');
    setEditLocPhong(rec.phong_so || workerPhong || '');
    setIsManualLocKtx(false);
    setIsManualLocDay(false);
    setIsManualLocPhong(false);
    setEditingId(null);
  };

  const saveLocation = async (recId: string) => {
    setSavingLocation(true);
    try {
      const { error } = await supabase.from('attendance_records').update({ ktx: editLocKtx, day: editLocDay, phong_so: editLocPhong }).eq('id', recId);
      if (!error) {
        setRecords(prev => prev.map(r => r.id === recId ? { ...r, ktx: editLocKtx, day: editLocDay, phong_so: editLocPhong } : r));
        // Also update worker record in DB
        const rec = records.find(r => r.id === recId);
        if (rec?.ma_nv) {
          await supabase.from('workers').update({ ktx: editLocKtx, day: editLocDay, phong_so: editLocPhong }).eq('ma_nv', rec.ma_nv);
          setContextWorkers(prev => prev.map(w => w.maNV === rec.ma_nv ? { ...w, ktx: editLocKtx, day: editLocDay, phongSo: editLocPhong } : w));
        }
        setEditingLocationId(null);
      }
    } catch (e: any) {
      console.error('saveLocation error:', e.message);
    } finally {
      setSavingLocation(false);
    }
  };

  // ─── Inline location edit for absent worker (feature 4) ──────────────────
  const startEditAbsent = (w: WorkerInfo) => {
    setEditingAbsentId(w.id);
    setEditAbsentKtx(w.ktx || '');
    setEditAbsentDay(w.day || '');
    setEditAbsentPhong(w.phong_so || '');
    setIsManualAbsKtx(false);
    setIsManualAbsDay(false);
    setIsManualAbsPhong(false);
  };

  const saveAbsentLocation = async (workerId: string) => {
    setSavingAbsent(true);
    try {
      const { error } = await supabase.from('workers').update({ ktx: editAbsentKtx, day: editAbsentDay, phong_so: editAbsentPhong }).eq('id', workerId);
      if (!error) {
        setContextWorkers(prev => prev.map(w => w.id === workerId ? { ...w, ktx: editAbsentKtx, day: editAbsentDay, phongSo: editAbsentPhong } : w));
        setEditingAbsentId(null);
      }
    } catch (e: any) {
      console.error('saveAbsentLocation error:', e.message);
    } finally {
      setSavingAbsent(false);
    }
  };

  // ─── Proxy check-in (feature 4) ───────────────────────────────────────────
  const handleProxyCheckIn = async (w: WorkerInfo) => {
    if (!activeSession) return;
    // Feature 5: block duplicate check-in
    const alreadyCheckedIn = records.some(r => r.ma_nv === w.ma_nv && (r.status === 'present' || r.status === 'excused'));
    if (alreadyCheckedIn) {
      toast.warning(`${w.ho_va_ten} đã được điểm danh trong phiên này rồi.`);
      return;
    }
    setProxyCheckingIn(w.id);
    try {
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from('attendance_records')
        .upsert(
          { session_id: activeSession.id, session_date: activeSession.session_date, ma_nv: w.ma_nv, ho_va_ten: w.ho_va_ten, ktx: w.ktx || '', day: w.day || '', phong_so: w.phong_so || '', status: 'present', checked_in_at: now, ghi_chu: 'Điểm danh hộ bởi quản lý' },
          { onConflict: 'session_id,ma_nv' }
        )
        .select()
        .single();
      if (!error && data) {
        try {
          addLog(
            currentUser?.email || 'system',
            'ATTENDANCE_UPDATE',
            `Điểm danh hộ: ${w.ho_va_ten} (${w.ma_nv}) — ngày ${activeSession.session_date} (${[w.ktx, w.day, w.phong_so ? `P.${w.phong_so}` : ''].filter(Boolean).join(' · ')})`
          );
        } catch {}
        setRecords(prev => {
          const exists = prev.some(r => r.id === (data as AttendanceRecord).id);
          if (exists) return prev.map(r => r.id === (data as AttendanceRecord).id ? data as AttendanceRecord : r);
          return [data as AttendanceRecord, ...prev];
        });
      }
    } catch (e: any) {
      console.error('proxyCheckIn error:', e.message);
    } finally {
      setProxyCheckingIn(null);
    }
  };

  // ─── Delete record (feature 4) ────────────────────────────────────────────
  const handleDeleteRecord = async (recId: string) => {
    setDeletingRecordId(recId);
    const targetRec = records.find(r => r.id === recId);
    try {
      const { error } = await supabase.from('attendance_records').delete().eq('id', recId);
      if (!error) {
        try {
          addLog(
            currentUser?.email || 'system',
            'ATTENDANCE_UPDATE',
            `Xóa bản ghi điểm danh: ${targetRec ? `${targetRec.ho_va_ten} (${targetRec.ma_nv})` : recId} — ngày ${targetRec?.session_date || selectedDate}`
          );
        } catch {}
        setRecords(prev => prev.filter(r => r.id !== recId));
      }
    } catch (e: any) {
      console.error('deleteRecord error:', e.message);
    } finally {
      setDeletingRecordId(null);
    }
  };

  // ─── Derived data ─────────────────────────────────────────────────────────
  const checkedInMaNvSet = new Set(
    records.filter(r => r.status === 'present' || r.status === 'excused').map(r => r.ma_nv)
  );
  const zoneWorkers: WorkerInfo[] = activeSession
    ? allWorkers.filter(w => {
        if (activeSession.zone_ktx && w.ktx !== activeSession.zone_ktx) return false;
        if (activeSession.zone_day && w.day !== activeSession.zone_day) return false;
        if (activeSession.zone_phong && w.phong_so !== activeSession.zone_phong) return false;
        return true;
      })
    : allWorkers;

  const absentWorkers: WorkerInfo[] = zoneWorkers.filter(w => w.ma_nv && !checkedInMaNvSet.has(w.ma_nv));

  const filteredRecords = records.filter(r => {
    if (filterStatus !== 'all' && r.status !== filterStatus) return false;
    if (filterKtx !== 'all' && r.ktx !== filterKtx) return false;
    if (filterDay !== 'all' && r.day !== filterDay) return false;
    if (filterPhong !== 'all' && r.phong_so !== filterPhong) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return r.ho_va_ten.toLowerCase().includes(q) || r.ma_nv.toLowerCase().includes(q);
    }
    return true;
  });

  const filteredAbsent = absentWorkers.filter(w => {
    if (filterKtx !== 'all' && w.ktx !== filterKtx) return false;
    if (filterDay !== 'all' && w.day !== filterDay) return false;
    if (filterPhong !== 'all' && w.phong_so !== filterPhong) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return w.ho_va_ten.toLowerCase().includes(q) || (w.ma_nv || '').toLowerCase().includes(q);
    }
    return true;
  });

  // ─── Excel export helpers ─────────────────────────────────────────────────
  const handleExportCheckedIn = async () => {
    const data = filteredRecords.map((rec, i) => {
      const workerInfo = allWorkers.find(w => w.ma_nv === rec.ma_nv);
      const displayKtx = rec.ktx || workerInfo?.ktx || '';
      const displayDay = rec.day || workerInfo?.day || '';
      const displayPhong = rec.phong_so || workerInfo?.phong_so || '';
      return {
        'STT': i + 1,
        'Họ và tên': rec.ho_va_ten,
        'Mã NV': rec.ma_nv || '',
        'Ngày sinh': workerInfo?.ngay_sinh || '',
        'Đơn vị': workerInfo?.don_vi || '',
        'KTX': displayKtx,
        'Dãy': displayDay,
        'Phòng': displayPhong,
        'Hộ khẩu thường trú': workerInfo?.ho_khau_tinh || '',
        'Số CCCD': workerInfo?.cccd || '',
        'Tổ trưởng': workerInfo?.to_truong || '',
        'SĐT tổ trưởng': workerInfo?.sdt_to_truong || '',
        'Trạng thái': STATUS_LABELS[rec.status]?.label || rec.status,
        'Thời gian điểm danh': new Date(rec.checked_in_at).toLocaleString('vi-VN'),
      };
    });
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Đã điểm danh');
    XLSX.writeFile(wb, `DaDiemDanh_${selectedDate}.xlsx`);
  };

  const handleExportAbsent = async () => {
    const data = filteredAbsent.map((w, i) => ({
      'STT': i + 1,
      'Họ và tên': w.ho_va_ten,
      'Mã NV': w.ma_nv || '',
      'Ngày sinh': w.ngay_sinh || '',
      'Đơn vị': w.don_vi || '',
      'KTX': w.ktx || '',
      'Dãy': w.day || '',
      'Phòng': w.phong_so || '',
      'Hộ khẩu thường trú': w.ho_khau_tinh || '',
      'Số CCCD': w.cccd || '',
      'Tổ trưởng': w.to_truong || '',
      'SĐT tổ trưởng': w.sdt_to_truong || '',
      'Trạng thái': 'Vắng mặt',
      'Thời gian điểm danh': '',
    }));
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Vắng mặt');
    XLSX.writeFile(wb, `VangMat_${selectedDate}.xlsx`);
  };

  const handleExportAlerts = async () => {
    const data = absenceAlerts.map((a, i) => ({
      'STT': i + 1,
      'Họ và tên': a.ho_va_ten,
      'Mã NV': a.ma_nv,
      'KTX': a.ktx,
      'Dãy': a.day,
      'Phòng': a.phong_so,
      'Số ngày vắng liên tiếp': a.absent_days,
      'Lần cuối có mặt': a.last_seen_date || 'Không rõ',
    }));
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cảnh báo vắng');
    XLSX.writeFile(wb, `CanhBaoVang_${getVNDateString()}.xlsx`);
  };

  // Scope summary stats to the active KTX filter (Records tab) when set
  const scopedRecords = filterKtx !== 'all'
    ? records.filter(r => r.ktx === filterKtx || (allWorkers.find(w => w.ma_nv === r.ma_nv)?.ktx === filterKtx))
    : records;
  const scopedZoneWorkers = filterKtx !== 'all'
    ? zoneWorkers.filter(w => w.ktx === filterKtx)
    : zoneWorkers;

  const presentCount = scopedRecords.filter(r => r.status === 'present').length;
  const excusedCount = scopedRecords.filter(r => r.status === 'excused').length;
  const checkedInPresentSet = new Set(
    scopedRecords.filter(r => r.status === 'present' || r.status === 'excused').map(r => r.ma_nv)
  );
  const absentCount = scopedZoneWorkers.filter(w => w.ma_nv && !checkedInPresentSet.has(w.ma_nv)).length;
  const totalZoneWorkers = scopedZoneWorkers.length;
  const activeSessionZoneLabel = activeSession ? getZoneLabel(activeSession) : '';

  const buildQrUrl = (s: AttendanceSession) => {
    if (!attendanceUrl) return '';
    const params = new URLSearchParams({ date: s.session_date });
    if (s.zone_ktx) params.set('ktx', s.zone_ktx);
    if (s.zone_day) params.set('day', s.zone_day);
    if (s.zone_phong) params.set('phong', s.zone_phong);
    return `${attendanceUrl}?${params.toString()}`;
  };

  return (
    <div className="p-4 md:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground">QR Điểm Danh & Kiểm Soát Quân Số</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Quản lý điểm danh hàng ngày qua mã QR — tổng {allWorkers.length.toLocaleString('vi-VN')} công nhân</p>
        </div>
        <div className="flex items-center gap-2">
          {activeSession && (
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${realtimeConnected ? 'bg-okbg text-ok border-bdr2' : 'bg-act text-ic border-bdr'}`}>
              <div className={`w-2 h-2 rounded-full ${realtimeConnected ? 'bg-ok2 animate-pulse' : 'bg-gray-400'}`} />
              {realtimeConnected ? 'Realtime' : 'Đang kết nối...'}
            </div>
          )}
          {activeSession && (
            <button onClick={() => { fetchSessions(selectedDate, true); fetchRecords(true); }} disabled={refreshing}
              className="flex items-center gap-2 px-3 py-2 border border-border rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors disabled:opacity-60">
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              Làm mới
            </button>
          )}
        </div>
      </div>

      {/* New check-in flash notification */}
      {newCheckInFlash && (
        <div className="flex items-center gap-3 px-4 py-3 bg-ok2 text-ok2-fg rounded-xl shadow-lg animate-pulse">
          <BellRing size={18} className="flex-shrink-0" />
          <span className="text-sm font-semibold">✓ Có công nhân vừa điểm danh thành công!</span>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 bg-muted rounded-lg p-1 w-fit flex-wrap">
        {[
          { key: 'session', label: 'Mở phiên điểm danh', icon: <QrCode size={14} /> },
          { key: 'records', label: 'Bảng điểm danh', icon: <Users size={14} /> },
          { key: 'alerts', label: `Cảnh báo vắng${absenceAlerts.length > 0 ? ` (${absenceAlerts.length})` : ''}`, icon: <Bell size={14} /> },
        ].map(t => (
          <button key={t.key} onClick={() => setActiveTab(t.key as any)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-md text-sm font-semibold transition-all ${activeTab === t.key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'} ${t.key === 'alerts' && absenceAlerts.length > 0 ? 'text-wn' : ''}`}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* ─── TAB: Session Management ─── */}
      {activeTab === 'session' && (
        <div className="space-y-5">
          <div className="bg-card border border-border rounded-2xl p-5 space-y-4">
            <h2 className="font-semibold text-foreground flex items-center gap-2"><Calendar size={18} className="text-primary" /> Chọn ngày & khu vực điểm danh</h2>
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-end flex-wrap">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">Ngày điểm danh</label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={e => setSelectedDate(e.target.value)}
                  className="px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </div>
            {/* Feature 2: Free-text KTX/Dãy/Phòng fields */}
            <div className="bg-muted/50 border border-border rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <MapPin size={15} className="text-primary" /> Khu vực QR (để trống = Toàn KTX)
              </div>
              <div className="flex flex-wrap gap-3">
                {/* KTX field */}
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Khu KTX</label>
                  {!isManualKtx && ktxList.length > 0 ? (
                    <select
                      value={zoneKtx}
                      onChange={e => {
                        if (e.target.value === '__manual__') { setIsManualKtx(true); setZoneKtx(''); }
                        else { setZoneKtx(e.target.value); setZoneDay(''); setZonePhong(''); setIsManualDay(false); setIsManualPhong(false); }
                      }}
                      className="px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-w-[140px]"
                    >
                      <option value="">-- Toàn KTX --</option>
                      {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
                      <option value="__manual__">✏ Khác / Nhập tay</option>
                    </select>
                  ) : (
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={zoneKtx}
                        onChange={e => setZoneKtx(e.target.value)}
                        placeholder="Nhập tên KTX..."
                        autoFocus
                        className="px-3 py-2 text-sm border border-primary rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-w-[130px]"
                      />
                      {ktxList.length > 0 && (
                        <button onClick={() => { setIsManualKtx(false); setZoneKtx(''); }} title="Quay lại chọn" className="px-2 py-1 border border-border rounded-lg text-xs text-muted-foreground hover:bg-muted">↩</button>
                      )}
                    </div>
                  )}
                </div>
                {/* Dãy field */}
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Dãy nhà</label>
                  {!isManualDay && dayList.length > 0 ? (
                    <select
                      value={zoneDay}
                      onChange={e => {
                        if (e.target.value === '__manual__') { setIsManualDay(true); setZoneDay(''); }
                        else { setZoneDay(e.target.value); setZonePhong(''); setIsManualPhong(false); }
                      }}
                      className="px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-w-[140px]"
                    >
                      <option value="">-- Tất cả Dãy --</option>
                      {dayList.map(d => <option key={d} value={d}>{formatDayOptionLabel(d)}</option>)}
                      <option value="__manual__">Khác / Nhập tay...</option>
                    </select>
                  ) : (
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={zoneDay}
                        onChange={e => setZoneDay(e.target.value)}
                        placeholder="VD: Dãy 1, Dãy A..."
                        autoFocus={isManualDay}
                        className="px-3 py-2 text-sm border border-primary rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-w-[130px]"
                      />
                      {dayList.length > 0 && (
                        <button type="button" onClick={() => { setIsManualDay(false); setZoneDay(''); }} title="Quay lại danh sách" className="px-2 py-1 border border-border rounded-lg text-xs text-muted-foreground hover:bg-muted cursor-pointer">↩</button>
                      )}
                    </div>
                  )}
                </div>
                {/* Phòng field */}
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Phòng cụ thể</label>
                  {!isManualPhong && phongList.length > 0 ? (
                    <select
                      value={zonePhong}
                      onChange={e => {
                        if (e.target.value === '__manual__') { setIsManualPhong(true); setZonePhong(''); }
                        else setZonePhong(e.target.value);
                      }}
                      className="px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-w-[140px]"
                    >
                      <option value="">-- Tất cả Phòng --</option>
                      {phongList.map(p => <option key={p} value={p}>{formatRoomOptionLabel(p)}</option>)}
                      <option value="__manual__">Khác / Nhập tay...</option>
                    </select>
                  ) : (
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={zonePhong}
                        onChange={e => setZonePhong(e.target.value)}
                        placeholder="VD: 1, 101..."
                        autoFocus={isManualPhong}
                        className="px-3 py-2 text-sm border border-primary rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 min-w-[130px]"
                      />
                      {phongList.length > 0 && (
                        <button type="button" onClick={() => { setIsManualPhong(false); setZonePhong(''); }} title="Quay lại danh sách" className="px-2 py-1 border border-border rounded-lg text-xs text-muted-foreground hover:bg-muted cursor-pointer">↩</button>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="text-xs text-muted-foreground">
                Phạm vi QR: <strong className="text-foreground">
                  {[zoneKtx || 'Toàn KTX', zoneDay ? formatDayOptionLabel(zoneDay) : '', zonePhong ? formatRoomOptionLabel(zonePhong) : ''].filter(Boolean).join(' — ')}
                </strong>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 items-center">
              {sessionLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 size={16} className="animate-spin" /> Đang kiểm tra...
                </div>
              ) : (
                <button onClick={handleOpenSession} disabled={openingSession || !selectedDate}
                  className="flex items-center gap-2 px-4 py-2 bg-ok2 text-ok2-fg rounded-lg text-sm font-semibold hover:opacity-90 disabled:opacity-60 transition-colors">
                  {openingSession ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                  Mở phiên điểm danh
                </button>
              )}
            </div>
          </div>

          {!sessionLoading && sessions.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <QrCode size={15} className="text-primary" />
                Phiên điểm danh ngày {selectedDate} ({sessions.length} phiên)
              </h3>
              {sessions.map(s => (
                <div key={s.id} className={`bg-card border rounded-2xl p-4 space-y-3 cursor-pointer transition-all ${activeSession?.id === s.id ? 'border-primary ring-2 ring-primary/20' : 'border-border hover:border-primary/50'}`}
                  onClick={() => setActiveSession(s)}>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <MapPin size={15} className="text-primary flex-shrink-0" />
                      <span className="font-semibold text-foreground text-sm">{getZoneLabel(s)}</span>
                      {activeSession?.id === s.id && <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full font-medium">Đang xem</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${s.is_active ? 'bg-okbg text-ok' : 'bg-muted text-muted-foreground'}`}>
                        <div className={`w-1.5 h-1.5 rounded-full ${s.is_active ? 'bg-ok2 animate-pulse' : 'bg-gray-400'}`} />
                        {s.is_active ? 'Đang mở' : 'Đã đóng'}
                      </span>
                      {s.is_active ? (
                        <button onClick={e => { e.stopPropagation(); setActiveSession(s); handleCloseSession(); }} disabled={closingSession}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-dgr text-white rounded-lg text-xs font-medium hover:opacity-90 disabled:opacity-60 transition-colors">
                          {closingSession && activeSession?.id === s.id ? <Loader2 size={12} className="animate-spin" /> : <Square size={12} />}
                          Đóng phiên
                        </button>
                      ) : null}
                      <button onClick={e => { e.stopPropagation(); setActiveSession(s); setShowDeleteConfirm(true); }}
                        className="flex items-center gap-1.5 px-3 py-1.5 border border-dgr text-dgr rounded-lg text-xs font-medium hover:bg-dgrbg transition-colors">
                        <Trash2 size={12} /> Xóa
                      </button>
                    </div>
                  </div>
                  {s.is_active && attendanceUrl && (
                    <QRCodeDisplay url={buildQrUrl(s)} sessionDate={s.session_date} zoneLabel={getZoneLabel(s)} />
                  )}
                </div>
              ))}
            </div>
          )}

          {!sessionLoading && sessions.length === 0 && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg text-xs border bg-surf border-bdr text-mu">
              <AlertCircle size={14} className="text-wn shrink-0" />
              <span>Chưa có phiên điểm danh cho ngày <strong className="text-tx font-tabular">{selectedDate}</strong>. Chọn khu vực ở trên và bấm &ldquo;Mở phiên điểm danh&rdquo; để bắt đầu.</span>
            </div>
          )}

          {activeSession && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: `Tổng (${activeSessionZoneLabel})`, value: totalZoneWorkers.toLocaleString('vi-VN'), color: 'text-foreground bg-card border-border', icon: <Users size={18} /> },
                { label: 'Đã điểm danh', value: presentCount + excusedCount, color: 'text-ok bg-okbg border-bdr2', icon: <UserCheck size={18} /> },
                { label: 'Vắng mặt', value: absentCount, color: 'text-dgr bg-dgrbg border-dgr', icon: <UserX size={18} /> },
                { label: 'Tỷ lệ có mặt', value: totalZoneWorkers > 0 ? `${Math.round(((presentCount + excusedCount) / totalZoneWorkers) * 100)}%` : '—', color: 'text-lnk bg-bdg border-bdr2', icon: <CheckCircle2 size={18} /> },
              ].map(s => (
                <div key={s.label} className={`p-4 rounded-xl border flex items-center gap-3 ${s.color}`}>
                  <div className="opacity-70">{s.icon}</div>
                  <div>
                    <p className="text-2xl font-bold font-tabular">{s.value}</p>
                    <p className="text-xs mt-0.5 font-medium opacity-80">{s.label}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 5 phiên điểm danh gần nhất */}
          <div className="bg-surf border border-bdr rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History size={15} className="text-pri2" />
                <h3 className="text-sm font-bold text-tx">5 phiên điểm danh gần nhất</h3>
              </div>
              <span className="text-xs text-mu font-tabular">
                {recentSessions.length} phiên
              </span>
            </div>
            {recentSessionsLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-mu">
                <Loader2 size={15} className="animate-spin text-pri2" />
                <span>Đang tải lịch sử phiên...</span>
              </div>
            ) : recentSessions.length === 0 ? (
              <div className="py-8 text-center text-xs text-mu">
                Chưa có lịch sử phiên điểm danh nào được tạo.
              </div>
            ) : (
              <div className="divide-y divide-bdr">
                {recentSessions.map(rs => {
                  const isCurrentSelected = activeSession?.id === rs.id;
                  return (
                    <div
                      key={rs.id}
                      className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
                        isCurrentSelected ? 'bg-act/60' : 'hover:bg-act/40'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono font-bold text-tx font-tabular">
                            {rs.session_date}
                          </span>
                          <span className="text-xs text-mu" aria-hidden="true">·</span>
                          <span className="text-xs font-semibold text-tx truncate">
                            {getZoneLabel(rs)}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                              rs.is_active
                                ? 'bg-okbg text-ok border-bdr2'
                                : 'bg-page text-mu border-bdr'
                            }`}
                          >
                            {rs.is_active ? 'Đang mở' : 'Đã đóng'}
                          </span>
                        </div>
                        <p className="text-[11px] text-mu font-tabular">
                          Tạo lúc {new Date(rs.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                          {' · '}
                          <strong className="text-ok">{rs.checkedInCount.toLocaleString('vi-VN')}</strong> công nhân đã điểm danh
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(rs.session_date);
                          setActiveSession(rs);
                          setActiveTab('records');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-bdr bg-page hover:bg-act text-tx rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap w-fit"
                      >
                        <span>Xem bảng điểm danh</span>
                        <ArrowUpRight size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── TAB: Records ─── */}
      {activeTab === 'records' && (
        <div className="space-y-4">
          {sessions.length > 1 && (
            <div className="bg-card border border-border rounded-xl p-3 flex flex-wrap gap-2 items-center">
              <span className="text-xs text-muted-foreground font-medium">Xem phiên:</span>
              {sessions.map(s => (
                <button key={s.id} onClick={() => setActiveSession(s)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all border ${activeSession?.id === s.id ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted'}`}>
                  <MapPin size={11} /> {getZoneLabel(s)}
                  {s.is_active && <div className="w-1.5 h-1.5 bg-ok2 rounded-full animate-pulse" />}
                </button>
              ))}
            </div>
          )}

          {!activeSession ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
              <QrCode size={40} className="mb-3 opacity-30" />
              <p className="text-sm">Chưa có phiên điểm danh. Chuyển sang tab &quot;Mở phiên điểm danh&quot; để bắt đầu.</p>
            </div>
          ) : (
            <>
              {/* Stats row — 4 on desktop, 2 on tablet, 1 on mobile */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: `Tổng (${activeSessionZoneLabel})`, value: totalZoneWorkers.toLocaleString('vi-VN'), color: 'text-foreground bg-card border-border' },
                  { label: 'Đã điểm danh', value: presentCount + excusedCount, color: 'text-ok bg-okbg border-bdr2' },
                  { label: 'Vắng mặt', value: absentCount, color: 'text-dgr bg-dgrbg border-dgr' },
                  { label: 'Có phép', value: excusedCount, color: 'text-lnk bg-bdg border-bdr2' },
                ].map(s => (
                  <div key={s.label} className={`p-3 rounded-xl border text-center ${s.color}`}>
                    <p className="text-2xl font-bold">{s.value}</p>
                    <p className="text-xs mt-0.5 font-medium opacity-80">{s.label}</p>
                  </div>
                ))}
              </div>

              {/* Filters */}
              <div className="bg-card border border-border rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Filter size={15} className="text-primary" /> Bộ lọc
                </div>
                <div className="flex flex-wrap gap-3 items-center">
                  <div className="flex gap-1 bg-muted rounded-lg p-1">
                    {[
                      { key: 'all', label: `Tất cả (${records.length})` },
                      { key: 'present', label: `Có mặt (${presentCount})` },
                      { key: 'excused', label: `Có phép (${excusedCount})` },
                      { key: 'absent', label: `Vắng (${absentCount})` },
                    ].map(t => (
                      <button key={t.key} onClick={() => setFilterStatus(t.key as any)}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${filterStatus === t.key ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                  {filterKtxOptions.length > 0 && (
                    <select value={filterKtx} onChange={e => setFilterKtx(e.target.value)}
                      className="px-3 py-1.5 text-xs border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30">
                      <option value="all">Tất cả KTX</option>
                      {filterKtxOptions.map(k => <option key={k} value={k}>{k}</option>)}
                    </select>
                  )}
                  {filterDayOptions.length > 0 && (
                    <select value={filterDay} onChange={e => setFilterDay(e.target.value)}
                      className="px-3 py-1.5 text-xs border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30">
                      <option value="all">Tất cả Dãy</option>
                      {filterDayOptions.map(d => <option key={d} value={d}>Dãy {d}</option>)}
                    </select>
                  )}
                  {filterPhongOptions.length > 0 && (
                    <select value={filterPhong} onChange={e => setFilterPhong(e.target.value)}
                      className="px-3 py-1.5 text-xs border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30">
                      <option value="all">Tất cả Phòng</option>
                      {filterPhongOptions.map(p => <option key={p} value={p}>Phòng {p}</option>)}
                    </select>
                  )}
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input type="text" placeholder="Tìm tên / mã NV..." value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="pl-8 pr-3 py-1.5 text-sm border border-border rounded-lg bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 w-44" />
                  </div>
                  {/* Feature 3: Export checked-in button */}
                  <button onClick={handleExportCheckedIn} disabled={filteredRecords.length === 0}
                    className="flex items-center gap-2 px-3 py-1.5 bg-ok2 text-ok2-fg rounded-lg text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-colors">
                    <Download size={13} /> Xuất đã ĐD ({filteredRecords.length})
                  </button>
                  <button onClick={handleExportAbsent} disabled={filteredAbsent.length === 0}
                    className="flex items-center gap-2 px-3 py-1.5 bg-wn text-wn-fg rounded-lg text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-colors">
                    <Download size={13} /> Xuất vắng ({filteredAbsent.length})
                  </button>
                </div>
              </div>

              {/* Checked-in records */}
              {(filterStatus === 'all' || filterStatus === 'present' || filterStatus === 'excused') && (
                <div className="bg-card border border-border rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                    <UserCheck size={16} className="text-ok" />
                    <span className="text-sm font-semibold text-foreground">Đã điểm danh ({filteredRecords.length})</span>
                    {realtimeConnected && activeSession?.is_active && (
                      <span className="ml-auto flex items-center gap-1 text-xs text-ok font-medium">
                        <div className="w-1.5 h-1.5 bg-ok2 rounded-full animate-pulse" />
                        Tự động cập nhật
                      </span>
                    )}
                  </div>
                  {recordsLoading ? (
                    <div className="flex items-center justify-center py-10"><Loader2 size={22} className="animate-spin text-primary" /></div>
                  ) : filteredRecords.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                      <Clock size={32} className="mb-2 opacity-30" />
                      <p className="text-sm">Chưa có ai điểm danh</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-border">
                      {filteredRecords.map((rec, idx) => {
                        const cfg = STATUS_LABELS[rec.status] || STATUS_LABELS['present'];
                        const isEditing = editingId === rec.id;
                        const isEditingLoc = editingLocationId === rec.id;
                        const workerInfo = allWorkers.find(w => w.ma_nv === rec.ma_nv);
                        const displayKtx = rec.ktx || workerInfo?.ktx || '';
                        const displayDay = rec.day || workerInfo?.day || '';
                        const displayPhong = rec.phong_so || workerInfo?.phong_so || '';
                        const hasLocation = displayKtx || displayDay || displayPhong;
                        const locationLabel = hasLocation
                          ? [displayKtx, displayDay ? `Dãy ${displayDay}` : null, displayPhong ? `Phòng ${displayPhong}` : null].filter(Boolean).join(' - ')
                          : null;
                        return (
                          <div key={rec.id} className="px-4 py-3 hover:bg-muted/30 transition-colors">
                            <div className="flex items-start gap-3">
                              <div className="w-8 h-8 rounded-full bg-okbg flex items-center justify-center flex-shrink-0 text-ok font-bold text-sm">
                                {idx + 1}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-foreground text-sm">{rec.ho_va_ten}</span>
                                  {rec.ma_nv && <span className="text-xs text-muted-foreground font-mono bg-muted px-1.5 py-0.5 rounded">{rec.ma_nv}</span>}
                                  {!isEditing && (
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${cfg.color}`}>{cfg.label}</span>
                                  )}
                                </div>
                                <div className="mt-1 flex flex-col gap-0.5">
                                  {/* Feature 1: Clickable location line */}
                                  {!isEditingLoc ? (
                                    <button
                                      onClick={() => startEditLocation(rec, workerInfo?.ktx || '', workerInfo?.day || '', workerInfo?.phong_so || '')}
                                      className={`text-xs font-medium text-left w-fit rounded px-1 -ml-1 py-0.5 transition-colors ${hasLocation ? 'text-ok hover:bg-okbg' : 'text-wn hover:bg-okbg border border-dashed border-wn'}`}
                                      title="Bấm để chỉnh sửa vị trí phòng"
                                    >
                                      {locationLabel || '⚠ Chưa có thông tin phòng — Bấm để nhập'}
                                    </button>
                                  ) : (
                                    <div className="flex flex-wrap gap-1.5 items-center mt-1">
                                      {/* KTX */}
                                      {!isManualLocKtx && ktxList.length > 0 ? (
                                        <select value={editLocKtx} onChange={e => { if (e.target.value === '__manual__') { setIsManualLocKtx(true); setEditLocKtx(''); } else { setEditLocKtx(e.target.value); setEditLocDay(''); setEditLocPhong(''); setIsManualLocDay(false); setIsManualLocPhong(false); } }}
                                          className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-28">
                                          <option value="">-- KTX --</option>
                                          {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
                                          <option value="__manual__">✏ Nhập tay</option>
                                        </select>
                                      ) : (
                                        <div className="flex gap-0.5">
                                          <input type="text" value={editLocKtx} onChange={e => setEditLocKtx(e.target.value)} placeholder="KTX"
                                            className="px-2 py-1 text-xs border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-24" autoFocus={isManualLocKtx} />
                                          {ktxList.length > 0 && <button onClick={() => { setIsManualLocKtx(false); setEditLocKtx(''); }} className="px-1 text-xs border border-border rounded text-muted-foreground hover:bg-muted">↩</button>}
                                        </div>
                                      )}
                                      {/* Dãy */}
                                      {(() => {
                                        const locDayList = editLocKtx && !isManualLocKtx ? Array.from(new Set(allWorkers.filter(w => w.ktx === editLocKtx && w.day).map(w => w.day))).sort() : [];
                                        return !isManualLocDay && locDayList.length > 0 ? (
                                          <select value={editLocDay} onChange={e => { if (e.target.value === '__manual__') { setIsManualLocDay(true); setEditLocDay(''); } else { setEditLocDay(e.target.value); setEditLocPhong(''); setIsManualLocPhong(false); } }}
                                            className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-24">
                                            <option value="">-- Dãy --</option>
                                            {locDayList.map(d => <option key={d} value={d}>Dãy {d}</option>)}
                                            <option value="__manual__">✏ Nhập tay</option>
                                          </select>
                                        ) : (
                                          <div className="flex gap-0.5">
                                            <input type="text" value={editLocDay} onChange={e => setEditLocDay(e.target.value)} placeholder="Dãy"
                                              className="px-2 py-1 text-xs border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-20" autoFocus={isManualLocDay} />
                                            {locDayList.length > 0 && <button onClick={() => { setIsManualLocDay(false); setEditLocDay(''); }} className="px-1 text-xs border border-border rounded text-muted-foreground hover:bg-muted">↩</button>}
                                          </div>
                                        );
                                      })()}
                                      {/* Phòng */}
                                      {(() => {
                                        const locPhongList = editLocKtx && editLocDay && !isManualLocDay ? Array.from(new Set(allWorkers.filter(w => w.ktx === editLocKtx && w.day === editLocDay && w.phong_so).map(w => w.phong_so))).sort() : [];
                                        return !isManualLocPhong && locPhongList.length > 0 ? (
                                          <select value={editLocPhong} onChange={e => { if (e.target.value === '__manual__') { setIsManualLocPhong(true); setEditLocPhong(''); } else setEditLocPhong(e.target.value); }}
                                            className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-24">
                                            <option value="">-- Phòng --</option>
                                            {locPhongList.map(p => <option key={p} value={p}>Phòng {p}</option>)}
                                            <option value="__manual__">✏ Nhập tay</option>
                                          </select>
                                        ) : (
                                          <div className="flex gap-0.5">
                                            <input type="text" value={editLocPhong} onChange={e => setEditLocPhong(e.target.value)} placeholder="Phòng"
                                              className="px-2 py-1 text-xs border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-20" autoFocus={isManualLocPhong} />
                                            {locPhongList.length > 0 && <button onClick={() => { setIsManualLocPhong(false); setEditLocPhong(''); }} className="px-1 text-xs border border-border rounded text-muted-foreground hover:bg-muted">↩</button>}
                                          </div>
                                        );
                                      })()}
                                      <button onClick={() => saveLocation(rec.id)} disabled={savingLocation}
                                        className="flex items-center gap-1 px-2 py-1 bg-ok2 text-ok2-fg rounded text-xs font-semibold hover:opacity-90 disabled:opacity-50">
                                        {savingLocation ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />} Lưu
                                      </button>
                                      <button onClick={() => setEditingLocationId(null)}
                                        className="flex items-center gap-1 px-2 py-1 border border-border rounded text-xs text-muted-foreground hover:bg-muted">
                                        <X size={10} /> Hủy
                                      </button>
                                    </div>
                                  )}
                                  <p className="text-xs text-muted-foreground">
                                    Điểm danh lúc: <span className="font-medium text-foreground">{new Date(rec.checked_in_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                                  </p>
                                </div>
                                {isEditing && (
                                  <div className="mt-2 flex flex-wrap gap-2 items-center">
                                    <select value={editStatus} onChange={e => setEditStatus(e.target.value)}
                                      className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary">
                                      <option value="present">Có mặt</option>
                                      <option value="excused">Có phép</option>
                                      <option value="absent">Vắng không phép</option>
                                    </select>
                                    <input type="text" placeholder="Ghi chú..." value={editNote}
                                      onChange={e => setEditNote(e.target.value)}
                                      className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-40" />
                                    <button onClick={() => saveEdit(rec.id)} disabled={savingEdit}
                                      className="flex items-center gap-1 px-2 py-1 bg-primary text-primary-foreground rounded text-xs font-medium hover:opacity-90 disabled:opacity-50">
                                      {savingEdit ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />} Lưu
                                    </button>
                                    <button onClick={() => setEditingId(null)}
                                      className="flex items-center gap-1 px-2 py-1 border border-border rounded text-xs text-muted-foreground hover:bg-muted">
                                      <X size={11} /> Hủy
                                    </button>
                                  </div>
                                )}
                                {rec.ghi_chu && !isEditing && <p className="text-xs text-muted-foreground mt-0.5 italic">{rec.ghi_chu}</p>}
                              </div>
                              {/* Feature 4: Action buttons for checked-in row */}
                              {!isEditing && !isEditingLoc && (
                                <div className="flex items-center gap-1 flex-shrink-0">
                                  <button onClick={() => startEdit(rec)} title="Sửa trạng thái"
                                    className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                                    <Edit3 size={13} />
                                  </button>
                                  <button onClick={() => setDeleteRecordTarget(rec)} disabled={deletingRecordId === rec.id} title="Xóa bản ghi"
                                    className="p-1.5 rounded-lg text-muted-foreground hover:bg-dgrbg hover:text-dgr transition-colors disabled:opacity-50">
                                    {deletingRecordId === rec.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Absent workers */}
              {(filterStatus === 'all' || filterStatus === 'absent') && (
                <div className="bg-card border border-dgr rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-dgr bg-dgrbg flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <UserX size={16} className="text-dgr" />
                      <span className="text-sm font-semibold text-dgr">Chưa điểm danh / Vắng mặt ({filteredAbsent.length})</span>
                    </div>
                  </div>
                  {recordsLoading ? (
                    <div className="flex items-center justify-center py-10"><Loader2 size={22} className="animate-spin text-primary" /></div>
                  ) : filteredAbsent.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                      <CheckCircle2 size={32} className="mb-2 opacity-30 text-ok" />
                      <p className="text-sm">Tất cả đã điểm danh!</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-border">
                      {filteredAbsent.map((w, idx) => {
                        const isEditingAbsent = editingAbsentId === w.id;
                        return (
                          <div key={w.id} className="px-4 py-3 hover:bg-dgrbg/50 transition-colors">
                            <div className="flex items-start gap-3">
                              <div className="w-8 h-8 rounded-full bg-dgrbg flex items-center justify-center flex-shrink-0 text-dgr font-bold text-sm">
                                {idx + 1}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-foreground text-sm">{w.ho_va_ten}</span>
                                  {w.ma_nv && <span className="text-xs text-muted-foreground font-mono bg-muted px-1.5 py-0.5 rounded">{w.ma_nv}</span>}
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border bg-dgrbg text-dgr border-dgr">Chưa điểm danh</span>
                                </div>
                                {!isEditingAbsent ? (
                                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-muted-foreground">
                                    {w.ktx && <span>{w.ktx}</span>}
                                    {w.day && <span>Dãy {w.day}</span>}
                                    {w.phong_so && <span>Phòng {w.phong_so}</span>}
                                    {!w.ktx && !w.day && !w.phong_so && (
                                      <span className="text-wn italic">Chưa có thông tin phòng</span>
                                    )}
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap gap-1.5 items-center mt-1.5">
                                    {/* KTX */}
                                    {!isManualAbsKtx && ktxList.length > 0 ? (
                                      <select value={editAbsentKtx} onChange={e => { if (e.target.value === '__manual__') { setIsManualAbsKtx(true); setEditAbsentKtx(''); } else { setEditAbsentKtx(e.target.value); setEditAbsentDay(''); setEditAbsentPhong(''); setIsManualAbsDay(false); setIsManualAbsPhong(false); } }}
                                        className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-28">
                                        <option value="">-- KTX --</option>
                                        {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
                                        <option value="__manual__">✏ Nhập tay</option>
                                      </select>
                                    ) : (
                                      <div className="flex gap-0.5">
                                        <input type="text" value={editAbsentKtx} onChange={e => setEditAbsentKtx(e.target.value)} placeholder="KTX"
                                          className="px-2 py-1 text-xs border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-24" autoFocus={isManualAbsKtx} />
                                        {ktxList.length > 0 && <button onClick={() => { setIsManualAbsKtx(false); setEditAbsentKtx(''); }} className="px-1 text-xs border border-border rounded text-muted-foreground hover:bg-muted">↩</button>}
                                      </div>
                                    )}
                                    {/* Dãy */}
                                    {(() => {
                                      const absDayList = editAbsentKtx && !isManualAbsKtx ? Array.from(new Set(allWorkers.filter(w => w.ktx === editAbsentKtx && w.day).map(w => w.day))).sort() : [];
                                      return !isManualAbsDay && absDayList.length > 0 ? (
                                        <select value={editAbsentDay} onChange={e => { if (e.target.value === '__manual__') { setIsManualAbsDay(true); setEditAbsentDay(''); } else { setEditAbsentDay(e.target.value); setEditAbsentPhong(''); setIsManualAbsPhong(false); } }}
                                          className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-24">
                                          <option value="">-- Dãy --</option>
                                          {absDayList.map(d => <option key={d} value={d}>Dãy {d}</option>)}
                                          <option value="__manual__">✏ Nhập tay</option>
                                        </select>
                                      ) : (
                                        <div className="flex gap-0.5">
                                          <input type="text" value={editAbsentDay} onChange={e => setEditAbsentDay(e.target.value)} placeholder="Dãy"
                                            className="px-2 py-1 text-xs border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-20" autoFocus={isManualAbsDay} />
                                          {absDayList.length > 0 && <button onClick={() => { setIsManualAbsDay(false); setEditAbsentDay(''); }} className="px-1 text-xs border border-border rounded text-muted-foreground hover:bg-muted">↩</button>}
                                        </div>
                                      );
                                    })()}
                                    {/* Phòng */}
                                    {(() => {
                                      const absPhongList = editAbsentKtx && editAbsentDay && !isManualAbsDay ? Array.from(new Set(allWorkers.filter(w => w.ktx === editAbsentKtx && w.day === editAbsentDay && w.phong_so).map(w => w.phong_so))).sort() : [];
                                      return !isManualAbsPhong && absPhongList.length > 0 ? (
                                        <select value={editAbsentPhong} onChange={e => { if (e.target.value === '__manual__') { setIsManualAbsPhong(true); setEditAbsentPhong(''); } else setEditAbsentPhong(e.target.value); }}
                                          className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-24">
                                          <option value="">-- Phòng --</option>
                                          {absPhongList.map(p => <option key={p} value={p}>Phòng {p}</option>)}
                                          <option value="__manual__">✏ Nhập tay</option>
                                        </select>
                                      ) : (
                                        <div className="flex gap-0.5">
                                          <input type="text" value={editAbsentPhong} onChange={e => setEditAbsentPhong(e.target.value)} placeholder="Phòng"
                                            className="px-2 py-1 text-xs border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary w-20" autoFocus={isManualAbsPhong} />
                                          {absPhongList.length > 0 && <button onClick={() => { setIsManualAbsPhong(false); setEditAbsentPhong(''); }} className="px-1 text-xs border border-border rounded text-muted-foreground hover:bg-muted">↩</button>}
                                        </div>
                                      );
                                    })()}
                                    <button onClick={() => saveAbsentLocation(w.id)} disabled={savingAbsent}
                                      className="flex items-center gap-1 px-2 py-1 bg-primary text-primary-foreground rounded text-xs font-medium hover:opacity-90 disabled:opacity-50">
                                      {savingAbsent ? <Loader2 size={10} className="animate-spin" /> : <Save size={10} />} Lưu
                                    </button>
                                    <button onClick={() => setEditingAbsentId(null)}
                                      className="flex items-center gap-1 px-2 py-1 border border-border rounded text-xs text-muted-foreground hover:bg-muted">
                                      <X size={10} /> Hủy
                                    </button>
                                  </div>
                                )}
                              </div>
                              {/* Feature 4: Action buttons for absent row */}
                              {!isEditingAbsent && (
                                <div className="flex items-center gap-1 flex-shrink-0">
                                  {/* Proxy check-in button */}
                                  <button
                                    onClick={() => handleProxyCheckIn(w)}
                                    disabled={proxyCheckingIn === w.id}
                                    title="Điểm danh hộ"
                                    className="flex items-center gap-1 px-2 py-1.5 bg-ok2 text-ok2-fg rounded-lg text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition-colors">
                                    {proxyCheckingIn === w.id ? <Loader2 size={11} className="animate-spin" /> : <UserPlus size={11} />}
                                    Điểm danh hộ
                                  </button>
                                  {/* Edit location button */}
                                  <button onClick={() => startEditAbsent(w)} title="Sửa vị trí phòng"
                                    className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                                    <Edit3 size={13} />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ─── TAB: Absence Alerts ─── */}
      {activeTab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 px-4 py-3 bg-okbg border border-wn rounded-xl text-sm text-wn">
            <BellRing size={18} className="flex-shrink-0 mt-0.5 text-wn" />
            <div>
              <p className="font-semibold">Cảnh báo vắng mặt liên tiếp</p>
              <p className="text-xs mt-0.5 text-wn">Hệ thống tự động quét dữ liệu điểm danh 14 ngày gần nhất và cảnh báo những công nhân vắng liên tiếp từ {absenceThreshold} ngày trở lên. Dữ liệu được liên kết trực tiếp từ module Điểm danh QR.</p>
            </div>
          </div>

          <div className="bg-card border border-border rounded-xl p-4 flex flex-wrap gap-3 items-end">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Ngưỡng cảnh báo (số ngày vắng liên tiếp)</label>
              <select value={absenceThreshold} onChange={e => setAbsenceThreshold(Number(e.target.value))}
                className="px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30">
                {[2, 3, 4, 5, 7, 10].map(n => <option key={n} value={n}>≥ {n} ngày</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Lọc theo KTX</label>
              <select value={alertKtxFilter} onChange={e => setAlertKtxFilter(e.target.value)}
                className="px-3 py-2 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30">
                <option value="">Tất cả KTX</option>
                {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <button onClick={computeAbsenceAlerts} disabled={alertsLoading}
              className="flex items-center gap-2 px-4 py-2 bg-wn text-wn-fg rounded-lg text-sm font-semibold hover:opacity-90 disabled:opacity-60 transition-colors">
              {alertsLoading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              Quét lại
            </button>
            {absenceAlerts.length > 0 && (
              <button onClick={handleExportAlerts}
                className="flex items-center gap-2 px-4 py-2 bg-act border border-bdr text-tx rounded-lg text-sm font-medium hover:bg-surf transition-colors ml-auto">
                <Download size={15} /> Xuất Excel ({absenceAlerts.length})
              </button>
            )}
          </div>

          {alertsLoading ? (
            <div className="flex items-center justify-center py-16">
              <div className="flex flex-col items-center gap-3">
                <Loader2 size={28} className="animate-spin text-wn" />
                <p className="text-sm text-muted-foreground">Đang phân tích dữ liệu điểm danh...</p>
              </div>
            </div>
          ) : absenceAlerts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
              <CheckCircle2 size={40} className="mb-3 opacity-30 text-ok" />
              <p className="text-base font-medium">Không có cảnh báo vắng mặt</p>
              <p className="text-sm mt-1">Không có công nhân nào vắng liên tiếp ≥ {absenceThreshold} ngày trong 14 ngày qua.</p>
            </div>
          ) : (
            <div className="bg-card border border-wn rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-wn bg-okbg flex items-center gap-2">
                <AlertCircle size={16} className="text-wn" />
                <span className="text-sm font-semibold text-wn">
                  {absenceAlerts.length} công nhân vắng liên tiếp ≥ {absenceThreshold} ngày
                </span>
              </div>
              <div className="divide-y divide-border">
                {absenceAlerts.map((alert, idx) => (
                  <div key={alert.ma_nv} className={`px-4 py-3 hover:bg-okbg/30 transition-colors ${alert.absent_days >= 7 ? 'bg-dgrbg/30' : ''}`}>
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 font-bold text-sm ${alert.absent_days >= 7 ? 'bg-dgrbg text-dgr' : 'bg-okbg text-ok'}`}>
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-foreground text-sm">{alert.ho_va_ten}</span>
                          {alert.ma_nv && <span className="text-xs text-muted-foreground font-mono bg-muted px-1.5 py-0.5 rounded">{alert.ma_nv}</span>}
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${alert.absent_days >= 7 ? 'bg-dgrbg text-dgr border-dgr' : 'bg-okbg text-ok border-wn'}`}>
                            <AlertCircle size={10} />
                            Vắng {alert.absent_days} ngày liên tiếp
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-xs text-muted-foreground">
                          {alert.ktx && <span>{alert.ktx}</span>}
                          {alert.day && <span>Dãy {alert.day}</span>}
                          {alert.phong_so && <span>Phòng {alert.phong_so}</span>}
                          {alert.last_seen_date && (
                            <span className="text-ok">Lần cuối có mặt: {alert.last_seen_date}</span>
                          )}
                          {!alert.last_seen_date && (
                            <span className="text-dgr">Chưa từng điểm danh trong 14 ngày qua</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── Delete Confirm Modal ─── */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card border border-border rounded-2xl shadow-2xl p-6 max-w-sm w-full space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-dgrbg rounded-full flex items-center justify-center flex-shrink-0">
                <Trash2 size={20} className="text-dgr" />
              </div>
              <div>
                <h3 className="font-bold text-foreground">Xóa / Reset phiên điểm danh?</h3>
                <p className="text-xs text-muted-foreground mt-0.5">Ngày {selectedDate} — {activeSession ? getZoneLabel(activeSession) : ''}</p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">Toàn bộ dữ liệu điểm danh của phiên này sẽ bị xóa vĩnh viễn. Hành động này không thể hoàn tác.</p>
            <div className="flex gap-3">
              <button onClick={() => setShowDeleteConfirm(false)} disabled={deletingSession}
                className="flex-1 py-2.5 border border-border rounded-xl text-sm font-medium text-muted-foreground hover:bg-muted transition-colors">
                Hủy
              </button>
              <button onClick={handleDeleteSession} disabled={deletingSession}
                className="flex-1 py-2.5 bg-dgr text-white rounded-xl text-sm font-medium hover:opacity-90 disabled:opacity-60 transition-colors flex items-center justify-center gap-2">
                {deletingSession ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                Xóa toàn bộ
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ─── Delete Attendance Record Confirm Modal ─── */}
      {deleteRecordTarget && (
        <div className="fixed inset-0 bg-black/65 flex items-center justify-center z-50 p-4">
          <div className="surface-elevated border border-dgr/40 rounded-2xl shadow-2xl p-6 max-w-sm w-full space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 craft-icon-rose rounded-xl flex items-center justify-center flex-shrink-0">
                <Trash2 size={19} />
              </div>
              <div>
                <h3 className="font-bold text-tx text-sm">Xóa bản ghi điểm danh?</h3>
                <p className="text-xs text-mu mt-0.5">
                  {deleteRecordTarget.ho_va_ten} · {deleteRecordTarget.ma_nv || 'Chưa có mã NV'}
                </p>
              </div>
            </div>
            <p className="text-xs text-mu leading-relaxed">
              Công nhân này sẽ chuyển về trạng thái chưa điểm danh trong phiên ngày <strong className="text-tx">{selectedDate}</strong>.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteRecordTarget(null)}
                disabled={deletingRecordId === deleteRecordTarget.id}
                className="flex-1 py-2 border border-bdr2 rounded-xl text-xs font-semibold text-mu hover:bg-act hover:text-tx transition-colors"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = deleteRecordTarget.id;
                  await handleDeleteRecord(id);
                  setDeleteRecordTarget(null);
                }}
                disabled={deletingRecordId === deleteRecordTarget.id}
                className="flex-1 py-2 bg-dgr text-white rounded-xl text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition-opacity flex items-center justify-center gap-1.5"
              >
                {deletingRecordId === deleteRecordTarget.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
