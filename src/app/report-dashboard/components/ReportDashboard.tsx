'use client';
import { matchesKtxScope } from '@/lib/operationalTruth';

import {movementScope, liveHubOrAll} from '@/lib/hubPolicy';
import {useHubFilter} from '@/lib/useHubView';
import { inventory } from '@/lib/inventory';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Users, LayoutGrid, Percent, AlertCircle, VenusAndMars, HardHat,
  Building2, TrendingUp, TrendingDown, UserPlus, UserMinus, ArrowRightLeft,
  Calendar, Clock, RefreshCw, Filter, X, Building, BarChart2, CheckCircle2,
  ChevronDown, ChevronRight, Download, ShieldCheck, Radio, FileText, FileSpreadsheet, Flag,
} from 'lucide-react';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { SlidingTabs } from '@/components/ui/MotionPrimitives';
import { toast } from 'sonner';
import { exportMultiSheetExcel } from '@/lib/lazyExcel';
import { useWorkers } from '@/context/WorkerContext';
import { useAuth } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';
import { Worker, DEFAULT_ROOM_CAPACITY, getUniqueBuildings, getUniqueRooms, isActiveResident } from '@/data/workers';
import {
  computeSystemMetrics,
  getActiveKtxList,
  loadCapacityMode,
  saveCapacityMode,
  resolveDesignRoomCapacity,
  CAPACITY_MODE_EVENT,
  type CapacityMode,
} from '@/lib/systemMetrics';
import {
  buildRoomCapacityMapFromFacilities,
  fetchFacilitiesList,
  resolveRoomCapacity,
  normalizeRoomLabel,
  FacilityItem,
  RoomCapacityMap,
} from '@/lib/facilityCapacity';
import { createClient } from '@/lib/supabase/client';
import { subscribeTableChangesDebounced, subscribeTablesChanges } from '@/lib/realtimeHub';
import {
  DailyFluctuation,
  FluctuationSummary,
  FluctuationCutoffMode,
  FluctuationBaselineConfig,
  fetchFluctuationBaselineConfig,
  fetchWorkerFluctuationReport,
  getDefaultVNDateRange,
  getVNDateString,
  loadLocalFluctuationBaseline,
} from '@/lib/workerFluctuation';
import { residenceDaysVN, formatDateVNDisplay as formatDateVN } from '@/lib/vnDate';
import dynamic from 'next/dynamic';
import { History } from 'lucide-react';
const DailyArchive=dynamic(()=>import('./DailyArchive'));
const MovementChart=dynamic(()=>import('./MovementChart'),{ssr:false,loading:()=> <div className="h-[230px] grid place-items-center">Đang tải biểu đồ…</div>});
const DailyBriefingModal=dynamic(()=>import('@/app/components/DailyBriefingModal'));
const TamTruExportModal=dynamic(()=>import('@/app/components/TamTruExportModal'));
const FluctuationBaselineModal=dynamic(()=>import('./FluctuationBaselineModal'));
const MultiZoneAnalyticsTab=dynamic(()=>import('./MultiZoneAnalyticsTab'));
import { DailyBriefingInput } from '@/lib/dailyBriefing';
import { hasFacilityIssueNote } from '@/lib/smartRoomAssign';

// ─── Types ────────────────────────────────────────────────────────────────────
type GenderFilter = 'all' | 'male' | 'female';
type UnitFilter = 'all' | 'xd' | 'me' | 'vincons' | 'other';
type TamTruFilter = 'all' | 'registered' | 'unregistered' | 'overdue';
type KtxFilter = string;
type ActiveTab = 'toan-khu' | 'tong-quan' | 'bien-dong' | 'archive';
type FluctuationType = 'all' | 'tang' | 'giam' | 'rong';
type CutoffMode = FluctuationCutoffMode;

interface FilterState {
  gender: GenderFilter;
  unit: UnitFilter;
  tamTru: TamTruFilter;
  ktx: KtxFilter;
  building: string;
  room: string;
}

interface FluctuationFilter {
  dateFrom: string;
  dateTo: string;
  ktx: string;
  day: string;
  type: FluctuationType;
  cutoffMode: CutoffMode;
}

const DEFAULT_FILTERS: FilterState = {
  gender: 'all', unit: 'all', tamTru: 'all', ktx: 'all', building: '', room: '',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
function matchesGender(w: Worker, g: GenderFilter): boolean {
  if (g === 'all') return true;
  const gt = (w.gioiTinh || '').toLowerCase();
  if (g === 'male') return gt.includes('nam');
  if (g === 'female') return gt.includes('nữ') || gt.includes('nu');
  return true;
}

function matchesUnit(w: Worker, u: UnitFilter): boolean {
  if (u === 'all') return true;
  const dv = (w.donVi || '').toLowerCase();
  if (u === 'xd') return dv.includes('xd') || dv.includes('xây') || dv.includes('xay');
  if (u === 'me') return dv.includes('me') || dv.includes('cơ') || dv.includes('co');
  if (u === 'vincons') return dv.includes('vincons');
  if (u === 'other') {
    return !dv.includes('xd') && !dv.includes('xây') && !dv.includes('xay') &&
      !dv.includes('me') && !dv.includes('cơ') && !dv.includes('co') &&
      !dv.includes('vincons');
  }
  return true;
}

function matchesKtx(w: Worker, k: string): boolean {
  if (k === 'all' || !k) return true;
  return (w.ktx ?? '').trim() === k.trim();
}

function matchesTamTru(w: Worker, t: TamTruFilter, overdueDays: number): boolean {
  if (t === 'all') return true;
  if (t === 'registered') return w.tamTruStatus === 'registered';
  if (t === 'unregistered') return w.tamTruStatus !== 'registered';
  if (t === 'overdue') {
    if (w.tamTruStatus === 'registered') return false;
    if (!isActiveResident(w)) return false;
    const days = residenceDaysVN(w.ngayVaoKTX);
    return days !== null && days > overdueDays;
  }
  return true;
}

function getDefaultDateRange(): { from: string; to: string } {
  return getDefaultVNDateRange(30);
}



// ─── Custom Dark Tooltip ──────────────────────────────────────────────────────


// ─── Main Component ───────────────────────────────────────────────────────────
export default function ReportDashboard() {
  const { workers:sourceWorkers, loading: workersLoading, refreshing: workersRefreshing, refreshWorkers } = useWorkers();
  const { isAdmin,currentUser:hubUser } = useAuth();
 const {visible}=useHubFilter(hubUser?.id,hubUser?.role==='super_admin');
 const workers=useMemo(()=>sourceWorkers.filter(w=>visible(w.ktx)),[sourceWorkers,visible]);
  const { selectedKtxScope, policy } = useOperations();
  const overdueDays = policy.tamTruOverdueDays;
  const [activeTab, setActiveTab] = useState<ActiveTab>('tong-quan');
  const [initialZoneParam, setInitialZoneParam] = useState<string | null>(null);

  // ── Tổng quan filters ──
  const [filters, setFilters] = useState<FilterState>(() => ({
    ...DEFAULT_FILTERS,
    ktx: selectedKtxScope !== 'all' ? selectedKtxScope : 'all',
  }));
  const [capacityMode, setCapacityMode] = useState<CapacityMode>(() => loadCapacityMode());
  const set = (key: keyof FilterState, val: string) =>
    setFilters(prev => ({ ...prev, [key]: val }));

  const prevGlobalKtxRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevGlobalKtxRef.current === selectedKtxScope) return;
    prevGlobalKtxRef.current = selectedKtxScope;
    setFilters(prev => ({
      ...prev,
      ktx: selectedKtxScope,
      building: '',
      room: '',
    }));
    setFlFilter(prev => ({
      ...prev,
      ...movementScope(selectedKtxScope),
    }));
  }, [selectedKtxScope]);

  const handleChangeCapacityMode = useCallback((mode: CapacityMode) => {
    setCapacityMode(mode);
    saveCapacityMode(mode);
  }, []);

  useEffect(() => {
    const syncMode = () => setCapacityMode(loadCapacityMode());
    window.addEventListener(CAPACITY_MODE_EVENT, syncMode);
    window.addEventListener('storage', syncMode);
    return () => {
      window.removeEventListener(CAPACITY_MODE_EVENT, syncMode);
      window.removeEventListener('storage', syncMode);
    };
  }, []);

  // ── Go-live baseline config ──
  const [baselineConfig, setBaselineConfig] = useState<FluctuationBaselineConfig>(() =>
    loadLocalFluctuationBaseline()
  );
  const [baselineModalOpen, setBaselineModalOpen] = useState(false);
  const [showPreBaselineData, setShowPreBaselineData] = useState(false);

  // ── Biến động filters ──
  const defaultRange = useMemo(() => getDefaultDateRange(), []);
  const [flFilter, setFlFilter] = useState<FluctuationFilter>(() => {
    const localBase = loadLocalFluctuationBaseline().baselineDate;
    if (localBase) {
      const today = getVNDateString();
      return {
        dateFrom: localBase,
        dateTo: today >= localBase ? today : localBase,
        ktx: '',
        day: '',
        type: 'all',
        cutoffMode: 'realtime',
      };
    }
    return {
      dateFrom: defaultRange.from,
      dateTo: defaultRange.to,
      ktx: '',
      day: '',
      type: 'all',
      cutoffMode: 'realtime',
    };
  });

  // ── Biến động data ──
  const [dailyData, setDailyData] = useState<DailyFluctuation[]>([]);
  const [summary, setSummary] = useState<FluctuationSummary | null>(null);
  const [todayFluctuation, setTodayFluctuation] = useState<DailyFluctuation | null>(null);
  const [flAvailableKtx, setFlAvailableKtx] = useState<string[]>([]);
  const [flAvailableDays, setFlAvailableDays] = useState<string[]>([]);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [flLoading, setFlLoading] = useState(false);
  const [flError, setFlError] = useState<string | null>(null);
  const [lastFetched, setLastFetched] = useState<string>('');
  const reportSequence = useRef(0);

  useEffect(() => {
    let active = true;
    fetchFluctuationBaselineConfig(false).then(cfg => {
      if (!active) return;
      setBaselineConfig(cfg);
      if (cfg.baselineDate) {
        const bDate = cfg.baselineDate;
        const today = getVNDateString();
        setFlFilter(prev => {
          if (prev.dateFrom < bDate) {
            return {
              ...prev,
              dateFrom: bDate,
              dateTo: prev.dateTo >= bDate ? prev.dateTo : (today >= bDate ? today : bDate),
            };
          }
          return prev;
        });
      }
    });

    const onBaselineUpdated = (ev: Event) => {
      const custom = ev as CustomEvent<FluctuationBaselineConfig>;
      const nextCfg = custom?.detail ?? loadLocalFluctuationBaseline();
      setBaselineConfig(nextCfg);
    };
    window.addEventListener('ktx_fluctuation_baseline_updated', onBaselineUpdated);
    return () => {
      active = false;
      window.removeEventListener('ktx_fluctuation_baseline_updated', onBaselineUpdated);
    };
  }, []);

  // ── Physical facilities & capacities (Single Source of Truth) ──
  const [sourceFacilities, setFacilitiesList] = useState<FacilityItem[]>([]);
  const facilitiesList = useMemo(() => sourceFacilities.filter(f => visible(f.ktx)), [sourceFacilities, visible]);
  const capacities = useMemo<RoomCapacityMap>(() => buildRoomCapacityMapFromFacilities(facilitiesList), [facilitiesList]);
  useEffect(() => {
    if (liveHubOrAll(filters.ktx, visible) !== filters.ktx) {
      setFilters(prev => ({ ...prev, ktx: 'all', building: '', room: '' }));
    }
  }, [filters.ktx, visible]);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [tamTruModalOpen, setTamTruModalOpen] = useState(false);
  const [supportRows, setSupportRows] = useState<{ beds: {ktx: string | null}[], qr: {ktx: string | null, ghi_chu: string | null}[] }>({beds: [], qr: []});
  const supportCounts = useMemo(() => {
    const matches = (r: {ktx: string | null}) => visible(r.ktx) && (!r.ktx || matchesKtxScope(r.ktx, filters.ktx));
    const pending = supportRows.qr.filter(matches);
    const pendingCheckouts = pending.filter(r => r.ghi_chu?.startsWith('[CHECKOUT]')).length;
    return { maintenanceBeds: supportRows.beds.filter(matches).length, pendingCheckouts, pendingRegistrations: pending.length - pendingCheckouts };
  }, [supportRows, filters.ktx, visible]);


  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get('tab');
      const ktxParam = sp.get('ktx');
      if (ktxParam) setInitialZoneParam(ktxParam);
      if (tabParam === 'bien-dong' || tabParam === 'tong-quan' || tabParam === 'toan-khu') {
        setActiveTab(tabParam);
      }
    }
  }, []);

  React.useEffect(()=>{if(isAdmin && new URLSearchParams(location.search).get('tab')==='archive') setActiveTab('archive');},[isAdmin]);
  const handleTabChange = useCallback((nextTab: ActiveTab) => {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', nextTab);
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  }, []);

  const loadFacilities = useCallback(async (force = false) => {
    try {
      const facs = await fetchFacilitiesList(force);
      setFacilitiesList(facs);

    } catch (err) {
      console.warn('[ReportDashboard] load facilities error:', err);
    }
  }, []);

  useEffect(() => {
    loadFacilities(false);
    return subscribeTableChangesDebounced('facilities', () => {
      loadFacilities(true);
    }, 250);
  }, [loadFacilities]);

  const loadSupportCounts = useCallback(async () => {
    try {
      const supabase = createClient();
      const [bedsRes, qrRes] = await Promise.all([
        supabase.from('beds').select('ktx').eq('status', 'maintenance'),
        supabase.from('worker_registrations').select('ktx, ghi_chu').eq('status', 'pending'),
      ]);
      setSupportRows(prev => ({
        beds: bedsRes.data ?? prev.beds,
        qr: qrRes.data ?? prev.qr,
      }));
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    void loadSupportCounts();
  }, [loadSupportCounts]);

  // ── Unique buildings from workers & facilities for filter ──
  const activeKtxList = useMemo(
    () => getActiveKtxList(workers, [], facilitiesList),
    [workers, facilitiesList]
  );
  const allBuildings = useMemo(() => {
    const set = new Set<string>(getUniqueBuildings(workers));
    facilitiesList.forEach(f => {
      if ((f.room_type || 'accommodation') === 'accommodation' && f.is_visible !== false && f.day?.trim()) {
        set.add(f.day.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
  }, [workers, facilitiesList]);
  const flKtxOptions = useMemo(() => {
    const merged = new Set([...activeKtxList, ...flAvailableKtx]);
    return Array.from(merged).filter(Boolean);
  }, [activeKtxList, flAvailableKtx]);
  const flBuildings = useMemo(() => {
    const base = !flFilter.ktx
      ? allBuildings
      : getUniqueBuildings(workers.filter(w => matchesKtxScope(w.ktx,flFilter.ktx)));
    const merged = new Set([...base, ...flAvailableDays]);
    return Array.from(merged).filter(Boolean);
  }, [workers, flFilter.ktx, allBuildings, flAvailableDays]);

  // ── Fetch fluctuation data directly & paginated from Supabase ──
  const fetchFluctuation = useCallback(async (opts?: { silent?: boolean }) => {
    const request = ++reportSequence.current;
    const silent = Boolean(opts?.silent);
    if (!silent) setFlLoading(true);
    setFlError(null);

    try {
      const report = await fetchWorkerFluctuationReport({
        dateFrom: flFilter.dateFrom,
        dateTo: flFilter.dateTo,
        ktx: flFilter.ktx,
        day: flFilter.day,
        cutoffMode: flFilter.cutoffMode,
        baselineDate: baselineConfig.baselineDate,
        ignoreBaseline: showPreBaselineData,
      });

      if (request !== reportSequence.current) return;
      setDailyData(report.daily);
      setSummary(report.summary);
      setTodayFluctuation(report.today);
      setFlAvailableKtx(report.availableKtx);
      setFlAvailableDays(report.availableDays);

      const now = new Date();
      setLastFetched(now.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }));
    } catch (err: any) {
      if (request !== reportSequence.current) return;
      setFlError(err?.message || 'Lỗi tải dữ liệu biến động');
    } finally {
      if (request === reportSequence.current) setFlLoading(false);
    }
  }, [flFilter.dateFrom, flFilter.dateTo, flFilter.ktx, flFilter.day, flFilter.cutoffMode, baselineConfig.baselineDate, showPreBaselineData]);

  // One load per scope. The type filter only changes the displayed rows.
  const scheduleReport = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (activeTab !== 'bien-dong') return;
    const sequence = reportSequence;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void fetchFluctuation({ silent: true }), 400);
    };
    scheduleReport.current = schedule;
    setFlLoading(true);
    setDailyData([]);
    setSummary(null);
    setTodayFluctuation(null);
    setLastFetched('');
    const first = setTimeout(() => void fetchFluctuation(), 100);
    const unsub = subscribeTablesChanges(['workers', 'worker_deletion_log'], schedule);
    return () => {
      ++sequence.current;
      clearTimeout(first);
      clearTimeout(timer);
      scheduleReport.current = null;
      unsub();
    };
  }, [activeTab, fetchFluctuation]);

  const previousCount = useRef(workers.length);
  useEffect(() => {
    if (previousCount.current !== workers.length) scheduleReport.current?.();
    previousCount.current = workers.length;
  }, [workers.length]);

  const applyQuickRange = useCallback((days: number) => {
    const r = getDefaultVNDateRange(days);
    const activeBase = !showPreBaselineData ? baselineConfig.baselineDate : null;
    if (activeBase) {
      const clampedFrom = r.from < activeBase ? activeBase : r.from;
      const clampedTo = r.to < clampedFrom ? clampedFrom : r.to;
      setFlFilter(prev => ({ ...prev, dateFrom: clampedFrom, dateTo: clampedTo }));
      return;
    }
    setFlFilter(prev => ({ ...prev, dateFrom: r.from, dateTo: r.to }));
  }, [baselineConfig.baselineDate, showPreBaselineData]);

  const applyFromBaseline = useCallback(() => {
    if (!baselineConfig.baselineDate) return;
    const today = getVNDateString();
    const bDate = baselineConfig.baselineDate;
    setShowPreBaselineData(false);
    setFlFilter(prev => ({
      ...prev,
      dateFrom: bDate,
      dateTo: today >= bDate ? today : bDate,
    }));
  }, [baselineConfig.baselineDate]);

  // ── Filtered chart & table data by type ──
  const filteredDailyAsc = useMemo(() => {
    if (flFilter.type === 'all') return dailyData;
    if (flFilter.type === 'tang') return dailyData.filter(d => d.so_tang > 0);
    if (flFilter.type === 'giam') return dailyData.filter(d => d.so_giam > 0);
    if (flFilter.type === 'rong') return dailyData.filter(d => d.bien_dong_rong !== 0);
    return dailyData;
  }, [dailyData, flFilter.type]);

  const chartData = useMemo(() => {
    return filteredDailyAsc.map(d => ({
      date: formatDateVN(d.ngay),
      rawDate: d.ngay,
      'Tăng thực tế': d.so_tang,
      'Giảm thực tế': d.so_giam,
      'Biến động ròng': d.bien_dong_rong,
    }));
  }, [filteredDailyAsc]);

  // Newest date first in detail table so today's live updates appear at the top
  const filteredDailyData = useMemo(() => {
    return [...filteredDailyAsc].sort((a, b) => b.ngay.localeCompare(a.ngay));
  }, [filteredDailyAsc]);

  const handleExportFluctuation = useCallback(async () => {
    if (filteredDailyData.length === 0) {
      toast.warning('Không có dữ liệu biến động trong khoảng lọc để xuất Excel.');
      return;
    }

    const totalTang = filteredDailyData.reduce((sum, r) => sum + r.so_tang, 0);
    const totalGiam = filteredDailyData.reduce((sum, r) => sum + r.so_giam, 0);
    const totalChuyenVao = filteredDailyData.reduce((sum, r) => sum + (r.chuyen_vao || 0), 0);
    const totalChuyenRa = filteredDailyData.reduce((sum, r) => sum + (r.chuyen_ra || 0), 0);
    const totalRong = totalTang - totalGiam;

    const summaryRows: Record<string, any>[] = filteredDailyData.map((row, idx) => ({
      'STT': idx + 1,
      'Ngày': formatDateVN(row.ngay),
      'Vào ở (+)': row.so_tang,
      'Rời khỏi (-)': row.so_giam,
      'Biến động ròng': row.bien_dong_rong,
      'Chuyển đến nội bộ': row.chuyen_vao || 0,
      'Chuyển đi nội bộ': row.chuyen_ra || 0,
      'Khu vực lọc': flFilter.ktx || 'Tất cả KTX',
      'Dãy lọc': flFilter.day || 'Tất cả dãy',
      'Chế độ chốt': flFilter.cutoffMode === '14h' ? 'Chốt 14:00' : 'Thời gian thực',
    }));

    summaryRows.push({
      'STT': '',
      'Ngày': 'TỔNG CỘNG KỲ',
      'Vào ở (+)': totalTang,
      'Rời khỏi (-)': totalGiam,
      'Biến động ròng': totalRong,
      'Chuyển đến nội bộ': totalChuyenVao,
      'Chuyển đi nội bộ': totalChuyenRa,
      'Khu vực lọc': flFilter.ktx || 'Tất cả KTX',
      'Dãy lọc': flFilter.day || 'Tất cả dãy',
      'Chế độ chốt': flFilter.cutoffMode === '14h' ? 'Chốt 14:00' : 'Thời gian thực',
    });

    const detailRows: Record<string, any>[] = [];
    let detailIdx = 1;
    filteredDailyData.forEach(row => {
      const dateVN = formatDateVN(row.ngay);
      row.entries.forEach(p => {
        detailRows.push({
          'STT': detailIdx++,
          'Ngày': dateVN,
          'Giờ (VN)': p.time_vn || '',
          'Loại biến động': 'Vào ở (+)',
          'Họ và tên': p.ho_va_ten || '—',
          'Mã NV': p.ma_nv || '—',
          'KTX': p.ktx || '—',
          'Dãy': p.day || '—',
        });
      });
      row.exits.forEach(p => {
        detailRows.push({
          'STT': detailIdx++,
          'Ngày': dateVN,
          'Giờ (VN)': p.time_vn || '',
          'Loại biến động': 'Rời khỏi (-)',
          'Họ và tên': p.ho_va_ten || '—',
          'Mã NV': p.ma_nv || '—',
          'KTX': p.ktx || '—',
          'Dãy': p.day || '—',
        });
      });
      (row.transfers_in || []).forEach(t => {
        detailRows.push({
          'STT': detailIdx++,
          'Ngày': dateVN,
          'Giờ (VN)': t.time_vn || '',
          'Loại biến động': flFilter.ktx ? 'Điều chuyển đến (Nội bộ)' : 'Điều chuyển liên KTX (Nội bộ)',
          'Họ và tên': t.ho_va_ten || '—',
          'Mã NV': t.ma_nv || '—',
          'KTX': `${t.from_ktx} → ${t.to_ktx}`,
          'Dãy': '—',
        });
      });
      if (flFilter.ktx) {
        (row.transfers_out || []).forEach(t => {
          detailRows.push({
            'STT': detailIdx++,
            'Ngày': dateVN,
            'Giờ (VN)': t.time_vn || '',
            'Loại biến động': 'Điều chuyển đi (Nội bộ)',
            'Họ và tên': t.ho_va_ten || '—',
            'Mã NV': t.ma_nv || '—',
            'KTX': `${t.from_ktx} → ${t.to_ktx}`,
            'Dãy': '—',
          });
        });
      }
    });

    const fileName = `BienDong_KTX_${flFilter.dateFrom}_den_${flFilter.dateTo}.xlsx`;
    const ok = await exportMultiSheetExcel(
      [
        { name: 'Tổng hợp theo ngày', data: summaryRows },
        {
          name: 'Chi tiết vào - ra',
          data: detailRows,
          emptyHeaders: ['STT', 'Ngày', 'Giờ (VN)', 'Loại biến động', 'Họ và tên', 'Mã NV', 'KTX', 'Dãy'],
        },
      ],
      fileName
    );
    if (ok) {
      toast.success(`Đã xuất báo cáo biến động (${filteredDailyData.length} ngày, ${detailRows.length} lượt biến động).`);
    } else {
      toast.error('Không thể xuất file Excel. Vui lòng thử lại.');
    }
  }, [filteredDailyData, flFilter]);

  // ── Tổng quan computed (synced with facilities capacity & computeSystemMetrics) ──
  const activeFacilities = useMemo(() => inventory(facilitiesList).rows, [facilitiesList]);

  const filtered = useMemo(() => {
    return workers.filter(w => {
      if (!matchesGender(w, filters.gender)) return false;
      if (!matchesUnit(w, filters.unit)) return false;
      if (!matchesTamTru(w, filters.tamTru, overdueDays)) return false;
      if (!matchesKtx(w, filters.ktx)) return false;
      if (filters.building && (w.day ?? '').trim() !== filters.building.trim()) return false;
      if (filters.room && normalizeRoomLabel(w.phongSo) !== normalizeRoomLabel(filters.room)) return false;
      return true;
    });
  }, [workers, filters, overdueDays]);

  const getRoomCap = useCallback(
    (k: string, b: string, r: string) => resolveRoomCapacity(capacities, k, b, r, DEFAULT_ROOM_CAPACITY),
    [capacities]
  );

  const stats = useMemo(() => {
    const total = filtered.length;
    const male = filtered.filter(w => (w.gioiTinh || '').toLowerCase().includes('nam')).length;
    const female = filtered.filter(w => {
      const g = (w.gioiTinh || '').toLowerCase();
      return g.includes('nữ') || g.includes('nu');
    }).length;
    const xd = filtered.filter(w => { const dv = (w.donVi || '').toLowerCase(); return dv.includes('xd') || dv.includes('xây') || dv.includes('xay'); }).length;
    const me = filtered.filter(w => { const dv = (w.donVi || '').toLowerCase(); return dv.includes('me') || dv.includes('cơ') || dv.includes('co'); }).length;
    const vincons = filtered.filter(w => { const dv = (w.donVi || '').toLowerCase(); return dv.includes('vincons'); }).length;
    const otherUnit = Math.max(0, total - xd - me - vincons);

    let tamTruRegistered = 0;
    let tamTruUnregistered = 0;
    let tamTruOverdue = 0;
    const contractorCounts = new Map<string, number>();

    filtered.forEach(w => {
      if (w.tamTruStatus === 'registered') {
        tamTruRegistered++;
      } else {
        tamTruUnregistered++;
        if (isActiveResident(w)) {
          const days = residenceDaysVN(w.ngayVaoKTX);
          if (days !== null && days > overdueDays) {
            tamTruOverdue++;
          }
        }
      }
      const dvName = (w.donVi || '').trim() || 'Chưa phân đơn vị';
      contractorCounts.set(dvName, (contractorCounts.get(dvName) || 0) + 1);
    });

    const topContractors = Array.from(contractorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name, count }));

    const workersWithRoom = filtered.filter(w => w.day && w.phongSo).length;
    const missingData = filtered.filter(w => !w.day || !w.phongSo).length;

    const hiddenOrFunctionalKeys = new Set<string>();
    (facilitiesList || []).forEach(f => {
      if ((f.room_type || 'accommodation') !== 'accommodation' || f.is_visible === false) {
        const fk = (f.ktx ?? '').trim();
        const fb = (f.day ?? '').trim();
        const fr = normalizeRoomLabel(f.phong_khu_vuc ?? '');
        if (fk && fb && fr) hiddenOrFunctionalKeys.add(`${fk}||${fb}||${fr}`);
      }
    });

    const bPairSet = new Set<string>();
    const rKeySet = new Set<string>();
    let readyCapacity = 0;
    let designCapacity = 0;
    let readyRooms = 0;
    let uninstalledRooms = 0;
    let underEquippedRooms = 0;

    activeFacilities.forEach(f => {
      const fk = (f.ktx ?? '').trim();
      const fb = (f.day ?? '').trim();
      const fr = (f.phong_khu_vuc ?? '').trim();
      if (!fk || !fb || !fr) return;
      if (filters.ktx !== 'all' && fk !== filters.ktx.trim()) return;
      if (filters.building && fb !== filters.building.trim()) return;
      if (filters.room && normalizeRoomLabel(fr) !== normalizeRoomLabel(filters.room)) return;
      bPairSet.add(`${fk}||${fb}`);
      const rKey = `${fk}||${fb}||${normalizeRoomLabel(fr)}`;
      if (!rKeySet.has(rKey)) {
        rKeySet.add(rKey);
        const cap = getRoomCap(fk, fb, fr);
        const stdCap = resolveDesignRoomCapacity(cap);
        readyCapacity += cap;
        designCapacity += stdCap;
        if (cap > 0) {
          readyRooms++;
          if (cap < stdCap) underEquippedRooms++;
        } else {
          uninstalledRooms++;
        }
      }
    });

    filtered.forEach(w => {
      const wk = (w.ktx ?? '').trim();
      const wb = (w.day ?? '').trim();
      const wr = (w.phongSo ?? '').trim();
      if (wk && wb) {
        bPairSet.add(`${wk}||${wb}`);
      }
      if (wk && wb && wr) {
        const rKey = `${wk}||${wb}||${normalizeRoomLabel(wr)}`;
        if (!rKeySet.has(rKey) && !hiddenOrFunctionalKeys.has(rKey)) {
          rKeySet.add(rKey);
          const cap = getRoomCap(wk, wb, wr);
          const stdCap = resolveDesignRoomCapacity(cap);
          readyCapacity += cap;
          designCapacity += stdCap;
          if (cap > 0) {
            readyRooms++;
            if (cap < stdCap) underEquippedRooms++;
          } else {
            uninstalledRooms++;
          }
        }
      }
    });

    const buildingCount = bPairSet.size;
    const roomCount = rKeySet.size;
    const capacity = capacityMode === 'design' ? designCapacity : readyCapacity;
    const fillRate = capacity > 0 ? Math.round((workersWithRoom / capacity) * 100) : 0;
    const readyFillRate = readyCapacity > 0 ? Math.round((workersWithRoom / readyCapacity) * 100) : 0;
    const designFillRate = designCapacity > 0 ? Math.round((workersWithRoom / designCapacity) * 100) : 0;

    return {
      total, male, female, xd, me, vincons, otherUnit,
      tamTruRegistered, tamTruUnregistered, tamTruOverdue, topContractors,
      buildingCount, roomCount, readyRooms, uninstalledRooms, underEquippedRooms,
      capacity, readyCapacity, designCapacity,
      fillRate, readyFillRate, designFillRate,
      workersWithRoom, missingData
    };
  }, [filtered, activeFacilities, facilitiesList, filters.ktx, filters.building, filters.room, getRoomCap, capacityMode, overdueDays]);

  const dailyBriefingData = useMemo<DailyBriefingInput>(() => {
    const scopeKtx = filters.ktx !== 'all' ? filters.ktx : (activeKtxList[0] || 'KTX Phước Vĩnh Tây');
    const scopedWorkers = filters.ktx !== 'all'
      ? workers.filter(w => (w.ktx || '').trim() === filters.ktx.trim())
      : workers;
    const scopedFacilities = filters.ktx !== 'all'
      ? activeFacilities.filter(f => (f.ktx || '').trim() === filters.ktx.trim())
      : activeFacilities;

    const occByRoom = new Map<string, number>();
    let maleW = 0;
    let femaleW = 0;
    let unreg = 0;
    let overdue = 0;
    const todayVN = getVNDateString();
    let fallbackTodayEntered = 0;

    for (const w of scopedWorkers) {
      const g = (w.gioiTinh || '').toLowerCase();
      if (g.includes('nữ') || g.includes('nu')) femaleW++;
      else if (g.includes('nam')) maleW++;

      if (w.tamTruStatus !== 'registered') {
        unreg++;
        if (isActiveResident(w)) {
          const days = residenceDaysVN(w.ngayVaoKTX);
          if (days !== null && days > overdueDays) overdue++;
        }
      }

      if (
        w.createdAt &&
        getVNDateString(new Date(w.createdAt)) === todayVN &&
        (!baselineConfig.baselineDate || todayVN >= baselineConfig.baselineDate)
      ) {
        fallbackTodayEntered++;
      }

      if (w.day && w.phongSo) {
        const key = `${(w.ktx || '').trim()}||${w.day.trim()}||${normalizeRoomLabel(w.phongSo)}`;
        occByRoom.set(key, (occByRoom.get(key) || 0) + 1);
      }
    }

    const byDay = new Map<
      string,
      {
        workers: number;
        readyCapacity: number;
        designCapacity: number;
        rooms: number;
        emptyRooms: number;
        readyEmptyRooms: number;
        uninstalledRooms: number;
      }
    >();
    let totalReadyCapacity = 0;
    let totalDesignCapacity = 0;
    let readyRooms = 0;
    let uninstalledRooms = 0;
    let emptyRooms = 0;
    let readyEmptyRooms = 0;
    let overloadedRooms = 0;
    let facilityIssuesCount = 0;

    for (const f of scopedFacilities) {
      const fk = (f.ktx || '').trim();
      const fd = (f.day || '').trim();
      const fr = normalizeRoomLabel(f.phong_khu_vuc || '');
      if (!fk || !fd || !fr) continue;

      if (hasFacilityIssueNote(f.ghi_chu)) facilityIssuesCount++;

      const cap = getRoomCap(fk, fd, fr);
      const dCap = resolveDesignRoomCapacity(cap);
      const occ = occByRoom.get(`${fk}||${fd}||${fr}`) || 0;
      totalReadyCapacity += cap;
      totalDesignCapacity += dCap;
      if (cap > 0) {
        readyRooms++;
        if (occ === 0) readyEmptyRooms++;
      } else {
        uninstalledRooms++;
      }
      if (occ === 0) emptyRooms++;
      if (occ > cap) overloadedRooms++;

      const cur = byDay.get(fd) || {
        workers: 0,
        readyCapacity: 0,
        designCapacity: 0,
        rooms: 0,
        emptyRooms: 0,
        readyEmptyRooms: 0,
        uninstalledRooms: 0,
      };
      cur.workers += occ;
      cur.readyCapacity += cap;
      cur.designCapacity += dCap;
      cur.rooms += 1;
      if (occ === 0) cur.emptyRooms += 1;
      if (cap > 0 && occ === 0) cur.readyEmptyRooms += 1;
      if (cap <= 0) cur.uninstalledRooms += 1;
      byDay.set(fd, cur);
    }

    const buildingStats = Array.from(byDay.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'vi', { numeric: true }))
      .map(([day, st]) => ({
        day,
        workers: st.workers,
        capacity: capacityMode === 'design' ? st.designCapacity : st.readyCapacity,
        readyCapacity: st.readyCapacity,
        designCapacity: st.designCapacity,
        rooms: st.rooms,
        emptyRooms: st.emptyRooms,
        readyEmptyRooms: st.readyEmptyRooms,
        uninstalledRooms: st.uninstalledRooms,
      }));

    return {
      ktxLabel: scopeKtx,
      totalWorkers: scopedWorkers.length,
      totalCapacity: capacityMode === 'design' ? totalDesignCapacity : totalReadyCapacity,
      readyCapacity: totalReadyCapacity,
      designCapacity: totalDesignCapacity,
      capacityMode,
      totalRooms: scopedFacilities.length,
      readyRooms,
      uninstalledRooms,
      emptyRooms,
      readyEmptyRooms,
      overloadedRooms,
      maleWorkers: maleW,
      femaleWorkers: femaleW,
      todayEntered: todayFluctuation ? todayFluctuation.so_tang : fallbackTodayEntered,
      todayLeft: todayFluctuation ? todayFluctuation.so_giam : 0,
      unregisteredTamTru: unreg,
      overdueTamTru: overdue,
      tamTruOverdueDays: overdueDays,
      facilityIssuesCount,
      maintenanceBedsCount: supportCounts.maintenanceBeds,
      pendingRegistrationsCount: supportCounts.pendingRegistrations,
      pendingCheckoutsCount: supportCounts.pendingCheckouts,
      buildingStats,
    };
  }, [filters.ktx, activeKtxList, workers, activeFacilities, getRoomCap, todayFluctuation, supportCounts, baselineConfig.baselineDate, capacityMode, overdueDays]);

  const ktxBreakdownCounts = useMemo(() => {
    const metrics = computeSystemMetrics(filtered, {}, 'all', [], getRoomCap, facilitiesList);
    const map: Record<
      string,
      {
        total: number;
        male: number;
        female: number;
        rooms: number;
        uninstalledRooms: number;
        capacity: number;
        readyCapacity: number;
        designCapacity: number;
        fillRate: number;
      }
    > = {};

    metrics.ktxBreakdown.forEach(item => {
      const activeCap = capacityMode === 'design' ? item.designCapacity : item.readyCapacity;
      const activeRate = capacityMode === 'design' ? item.designFillRate : item.fillRate;
      map[item.ktx] = {
        total: item.totalWorkers,
        male: item.male,
        female: item.female,
        rooms: item.totalRooms,
        uninstalledRooms: item.uninstalledRooms,
        capacity: activeCap,
        readyCapacity: item.readyCapacity,
        designCapacity: item.designCapacity,
        fillRate: activeRate,
      };
    });

    return map;
  }, [filtered, getRoomCap, facilitiesList, capacityMode]);

  const handleExportOverview = useCallback(async () => {
    if (filtered.length === 0 && activeKtxList.length === 0) {
      toast.warning('Không có dữ liệu phù hợp bộ lọc để xuất Excel.');
      return;
    }

    const ktxSummaryRows = activeKtxList.filter(k => filters.ktx === 'all' || k === filters.ktx).map((ktx, idx) => {
      const d = ktxBreakdownCounts[ktx] || {
        total: 0,
        male: 0,
        female: 0,
        rooms: 0,
        uninstalledRooms: 0,
        capacity: 0,
        readyCapacity: 0,
        designCapacity: 0,
        fillRate: 0,
      };
      const registeredCount = filtered.filter(w => (w.ktx ?? '').trim() === ktx && w.tamTruStatus === 'registered').length;
      const unregisteredCount = Math.max(0, d.total - registeredCount);
      return {
        'STT': idx + 1,
        'Khu KTX': ktx,
        'Số phòng': d.rooms,
        'Phòng chưa lắp giường': d.uninstalledRooms,
        'Sức chứa thiết kế (chỗ)': d.designCapacity,
        'Sức chứa khả dụng (chỗ)': d.readyCapacity,
        'Tổng đang ở': d.total,
        'Tỷ lệ lấp đầy (%)': `${d.fillRate}%`,
        'Nam': d.male,
        'Nữ': d.female,
        'Đã ĐK tạm trú': registeredCount,
        'Chưa ĐK tạm trú': unregisteredCount,
      };
    });

    ktxSummaryRows.push({
      'STT': '' as any,
      'Khu KTX': 'TỔNG THEO BỘ LỌC',
      'Số phòng': stats.roomCount,
      'Phòng chưa lắp giường': stats.uninstalledRooms,
      'Sức chứa thiết kế (chỗ)': stats.designCapacity,
      'Sức chứa khả dụng (chỗ)': stats.readyCapacity,
      'Tổng đang ở': stats.total,
      'Tỷ lệ lấp đầy (%)': `${stats.fillRate}%`,
      'Nam': stats.male,
      'Nữ': stats.female,
      'Đã ĐK tạm trú': stats.tamTruRegistered,
      'Chưa ĐK tạm trú': stats.tamTruUnregistered,
    });

    const mapWorkerToRow = (w: Worker, idx: number) => ({
      'STT': idx + 1,
      'Họ và tên': w.hoVaTen || '—',
      'Mã NV': w.maNV || '—',
      'Giới tính': w.gioiTinh || '—',
      'Đơn vị / Nhà thầu': w.donVi || '—',
      'KTX': w.ktx || '—',
      'Dãy': w.day || '—',
      'Phòng': w.phongSo || '—',
      'Giường': w.giuong || '—',
      'SĐT': w.soDienThoai || '—',
      'CCCD': w.cccd || '—',
      'Ngày vào KTX': w.ngayVaoKTX || '—',
      'Tạm trú': w.tamTruStatus === 'registered' ? 'Đã đăng ký' : 'Chưa đăng ký',
    });

    const detailHeaders = [
      'STT',
      'Họ và tên',
      'Mã NV',
      'Giới tính',
      'Đơn vị / Nhà thầu',
      'KTX',
      'Dãy',
      'Phòng',
      'Giường',
      'SĐT',
      'CCCD',
      'Ngày vào KTX',
      'Tạm trú',
    ];
    const detailRows = filtered.map(mapWorkerToRow);

    const today = getVNDateString();
    const isConsolidatedMultiKtx = filters.ktx === 'all' && activeKtxList.length >= 2;
    const scopeTag = filters.ktx !== 'all' ? filters.ktx.replace(/\s+/g, '_') : 'HopNhat_DaKhu';

    const sheets: Array<{ name: string; data: Record<string, any>[]; emptyHeaders?: string[] }> = [
      {
        name: isConsolidatedMultiKtx ? 'Tổng hợp đa khu' : 'Tổng hợp theo KTX',
        data: ktxSummaryRows,
      },
    ];

    if (isConsolidatedMultiKtx) {
      const usedSheetNames = new Set<string>(['tổng hợp đa khu']);
      activeKtxList.forEach((ktxName, idx) => {
        const campusWorkers = filtered.filter(w => (w.ktx ?? '').trim() === ktxName);
        const rawSheet = ktxName.replace(/[\\/?*[\]:]/g, ' ').trim() || `KTX_${idx + 1}`;
        let sheetName = rawSheet.slice(0, 31);
        if (usedSheetNames.has(sheetName.toLowerCase())) {
          sheetName = `${rawSheet.slice(0, 27)}_${idx + 1}`;
        }
        usedSheetNames.add(sheetName.toLowerCase());
        sheets.push({
          name: sheetName,
          data: campusWorkers.map(mapWorkerToRow),
          emptyHeaders: detailHeaders,
        });
      });
    } else {
      sheets.push({
        name: 'Chi tiết công nhân',
        data: detailRows,
        emptyHeaders: detailHeaders,
      });
    }

    const ok = await exportMultiSheetExcel(
      sheets,
      `BaoCao_TongQuan_KTX_${scopeTag}_${today}.xlsx`
    );
    if (ok) {
      toast.success(
        isConsolidatedMultiKtx
          ? `Đã xuất báo cáo đa khu (${activeKtxList.length} sheet riêng từng KTX + 1 sheet Tổng hợp, ${detailRows.length.toLocaleString('vi-VN')} CN).`
          : `Đã xuất báo cáo tổng quan (${detailRows.length.toLocaleString('vi-VN')} công nhân).`
      );
    } else {
      toast.error('Không thể xuất file Excel.');
    }
  }, [filtered, activeKtxList, ktxBreakdownCounts, stats, filters.ktx]);

  const buildingList = useMemo(() => {
    const set = new Set<string>();
    const list = filters.ktx === 'all' ? workers : workers.filter(w => (w.ktx ?? '').trim() === filters.ktx.trim());
    getUniqueBuildings(list).forEach(b => set.add(b));
    activeFacilities.forEach(f => {
      const fk = (f.ktx ?? '').trim();
      const fb = (f.day ?? '').trim();
      if (fb && (filters.ktx === 'all' || fk === filters.ktx.trim())) {
        set.add(fb);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
  }, [workers, filters.ktx, activeFacilities]);

  const roomList = useMemo(() => {
    const set = new Set<string>();
    const list = filters.ktx === 'all' ? workers : workers.filter(w => (w.ktx ?? '').trim() === filters.ktx.trim());
    getUniqueRooms(list, filters.building || undefined).forEach(r => set.add(normalizeRoomLabel(r) || r));
    activeFacilities.forEach(f => {
      const fk = (f.ktx ?? '').trim();
      const fb = (f.day ?? '').trim();
      const fr = normalizeRoomLabel(f.phong_khu_vuc ?? '');
      if (
        fr &&
        (filters.ktx === 'all' || fk === filters.ktx.trim()) &&
        (!filters.building || fb === filters.building.trim())
      ) {
        set.add(fr);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
  }, [workers, filters.ktx, filters.building, activeFacilities]);

  const exportPanel = useRef<HTMLDetailsElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  useEffect(() => {
    if (!exportOpen) return;
    function closeOutside(e: PointerEvent) {
      if (exportPanel.current && !exportPanel.current.contains(e.target as Node)) exportPanel.current.open = false;
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [exportOpen]);
  const filterSummary = [filters.gender === 'male' ? 'Nam' : filters.gender === 'female' ? 'Nữ' : '',
    { all: '', xd: 'XD', me: 'ME', vincons: 'Vincons', other: 'Đơn vị khác' }[filters.unit],
    { all: '', registered: 'Đã đăng ký', unregistered: 'Chưa đăng ký', overdue: 'Quá hạn' }[filters.tamTru],
    filters.building, filters.room].filter(Boolean).join(' · ');
  const hasActiveFilter =
    filters.gender !== 'all' || filters.unit !== 'all' || filters.tamTru !== 'all' ||
    filters.ktx !== 'all' || filters.building !== '' || filters.room !== '';

  const hasFlFilter = flFilter.ktx || flFilter.day || flFilter.type !== 'all';

  if (workersLoading) {
    return (
      <div className="min-h-screen bg-page text-tx">
        <div className="px-3 sm:px-6 lg:px-8 xl:px-10 py-4 sm:py-5 max-w-screen-2xl mx-auto space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-bdr">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl skeleton-pulse" />
              <div className="h-6 w-48 rounded-lg skeleton-pulse" />
            </div>
            <div className="flex gap-2">
              <div className="h-9 w-36 rounded-xl skeleton-pulse" />
              <div className="h-9 w-28 rounded-xl skeleton-pulse" />
            </div>
          </div>
          <div className="pvt-report-kpi grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="h-24 rounded-2xl border border-bdr bg-surf p-4 space-y-2">
                <div className="h-3 w-24 rounded skeleton-pulse" />
                <div className="h-7 w-16 rounded skeleton-pulse" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="h-72 rounded-2xl border border-bdr bg-surf p-4 skeleton-pulse" />
            <div className="h-72 rounded-2xl border border-bdr bg-surf p-4 skeleton-pulse" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-transparent text-tx">
      <div className="px-3 sm:px-6 lg:px-8 xl:px-10 py-4 sm:py-5 max-w-screen-2xl mx-auto space-y-5">


        {/* ── Compact Module Header ── */}
        <div className="pvt-module flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-bdr">
          <div className="flex items-center gap-3">
            <CraftIconBadge icon={BarChart2} badgeIcon={TrendingUp} tone="blue" size="md" />
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg sm:text-xl font-extrabold text-tx tracking-tight">
                Báo Cáo & Biến Động
              </h1>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-ok">
                <Radio size={12} />
                <span>{activeTab==='archive'?'Đã chốt':'Thời gian thực'}</span>
              </span>
            </div>
          </div>

          {/* Quick Refresh & Export Status */}
          <div className={activeTab==='archive'?'hidden':'flex items-center gap-2 flex-wrap'}>
            <details className="pvt-export" ref={exportPanel}
              onToggle={e => setExportOpen(e.currentTarget.open)}
              onKeyDown={e => {
                if(e.key === 'Escape') {
                  e.currentTarget.open = false;
                  e.currentTarget.querySelector('summary')?.focus();
                }
              }}>
              <summary><Download size={15}/>Xuất báo cáo<ChevronDown size={14}/></summary>
              <div onClickCapture={e => {
                if ((e.target as Element).closest('button:not(:disabled)') && exportPanel.current) exportPanel.current.open = false;
              }}>
                <button
                  type="button"
                  onClick={() => {
                    void loadSupportCounts();
                    setBriefingOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surf border border-bdr2 hover:bg-act text-xs font-bold text-tx shadow-sm transition-colors cursor-pointer"
                  title="Mở Bản tin Giao ban cuối ngày (Copy Zalo / In PDF 1 trang)"
                >
                  <FileText size={13} className="text-lnk" />
                  <span>Bản tin Giao ban</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTamTruModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surf border border-bdr2 hover:bg-act text-xs font-bold text-tx shadow-sm transition-colors cursor-pointer"
                  title="Xuất danh sách Khai báo Tạm trú theo nhóm nộp Công an xã"
                >
                  <FileSpreadsheet size={13} className="text-ok" />
                  <span>Xuất Tạm Trú</span>
                </button>
                {activeTab === 'tong-quan' && (
                  <button
                    onClick={handleExportOverview}
                    disabled={filtered.length === 0}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
                    title="Xuất Excel gồm 2 sheet: Tổng hợp theo KTX và Chi tiết công nhân theo bộ lọc"
                  >
                    <Download size={13} />
                    <span>Xuất Excel Tổng Quan</span>
                  </button>
                )}
                {activeTab === 'bien-dong' && (
                  <button
                    onClick={handleExportFluctuation}
                    disabled={flLoading || filteredDailyData.length === 0}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
                    title="Xuất Excel gồm 2 sheet: Tổng hợp theo ngày và Chi tiết từng công nhân vào/ra"
                  >
                    <Download size={13} />
                    <span>Xuất Excel Biến Động</span>
                  </button>
                )}
              </div>
            </details>
            {activeTab !== 'bien-dong' && <button
              onClick={async () => {
                await Promise.all([refreshWorkers(), loadFacilities(), loadSupportCounts()]);
                toast.success('Đã làm mới số liệu tổng quan.');
              }}
              disabled={workersRefreshing}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-surf border border-bdr2 hover:bg-act text-xs font-semibold text-tx shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw size={13} className={workersRefreshing ? 'animate-spin text-pri2' : 'text-mu'} />
              <span>Làm mới</span>
            </button>}
          </div>
        </div>

        {/* ── Sub-Navigation Tabs (Sliding motion indicator) ── */}
        <SlidingTabs
          layoutId="report-dashboard-tabs"
          value={activeTab}
          onChange={handleTabChange}
          tabs={[
            { id: 'toan-khu', label: 'So sánh đa khu', icon: Building2 },
            { id: 'tong-quan', label: 'Theo khu đã chọn', icon: BarChart2 },
            { id: 'bien-dong', label: 'Biến động vào / ra', icon: ArrowRightLeft },
            ...(isAdmin ? [{ id: 'archive' as const, label: 'Lịch sử chốt', icon: History }] : []),
          ]}
        />

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'archive' ? (isAdmin && <DailyArchive key={selectedKtxScope} scope={selectedKtxScope||'all'}/>) : <p className="text-xs text-mu" role="status">
          {activeTab === 'toan-khu' ? 'Excel, A4 và Zalo dùng khu đang xem chi tiết hoặc tất cả khu trong bảng so sánh.' :
            'Phạm vi báo cáo · ' + ((activeTab === 'bien-dong' ? (flFilter.ktx || 'all') : filters.ktx) === 'all' ? 'Tất cả khu được phép xem' : (activeTab === 'bien-dong' ? (flFilter.ktx || 'all') : filters.ktx))}
        </p>}
        {/* TAB 0: TOÀN KHU & TỪNG KHU                                            */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'toan-khu' && (
          <MultiZoneAnalyticsTab initialZoneParam={initialZoneParam} />
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 1: TỔNG QUAN                                                      */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        <div className={activeTab === 'tong-quan' ? 'space-y-6 block' : 'hidden'}>
            {/* Filter Bar */}
            <details className="pvt-report-filter bg-surf rounded-2xl border border-bdr p-4">
              <summary className="flex items-center gap-2 cursor-pointer text-sm font-bold text-tx">
                Bộ lọc
                <span className="flex-1 text-xs font-medium text-mu">
                  {filterSummary && filterSummary + ' · '}{filtered.length.toLocaleString('vi-VN')} công nhân · {capacityMode === 'design' ? 'Định mức 20/P' : 'Giường CSVC'}
                </span>
                <ChevronDown size={16}/>
              </summary>
              <div className="flex flex-wrap gap-3 items-end pt-4">
                <div className="flex flex-col gap-1 min-w-[130px] flex-1 sm:flex-initial">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">Giới tính</label>
                  <select
                    value={filters.gender}
                    onChange={e => set('gender', e.target.value)}
                    className="w-full bg-act border border-bdr rounded-xl px-3 py-2 text-xs font-semibold text-tx focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="all">Tất cả</option>
                    <option value="male">Nam</option>
                    <option value="female">Nữ</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1 min-w-[130px] flex-1 sm:flex-initial">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">Đơn vị / Nhà thầu</label>
                  <select
                    value={filters.unit}
                    onChange={e => set('unit', e.target.value)}
                    className="w-full bg-act border border-bdr rounded-xl px-3 py-2 text-xs font-semibold text-tx focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="all">Tất cả</option>
                    <option value="xd">XD</option>
                    <option value="me">ME</option>
                    <option value="vincons">Vincons</option>
                    <option value="other">Khác</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1 min-w-[140px] flex-1 sm:flex-initial">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">Tạm trú</label>
                  <select
                    value={filters.tamTru}
                    onChange={e => set('tamTru', e.target.value)}
                    className="w-full bg-act border border-bdr rounded-xl px-3 py-2 text-xs font-semibold text-tx focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="all">Tất cả</option>
                    <option value="registered">Đã ĐK tạm trú</option>
                    <option value="unregistered">Chưa ĐK tạm trú</option>
                    <option value="overdue">Quá hạn (&gt; {overdueDays} ngày)</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1 min-w-[130px] flex-1 sm:flex-initial">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">KTX</label>
                  <select
                    value={filters.ktx}
                    onChange={e => { setFilters(prev => ({ ...prev, ktx: e.target.value as KtxFilter, building: '', room: '' })); }}
                    className="w-full bg-act border border-bdr rounded-xl px-3 py-2 text-xs font-semibold text-tx focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="all">Tất cả KTX</option>
                    {activeKtxList.map(k => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1 min-w-[130px] flex-1 sm:flex-initial">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">Dãy nhà</label>
                  <select
                    value={filters.building}
                    onChange={e => { setFilters(prev => ({ ...prev, building: e.target.value, room: '' })); }}
                    className="w-full bg-act border border-bdr rounded-xl px-3 py-2 text-xs font-semibold text-tx focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="">Tất cả dãy</option>
                    {buildingList.map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>

                <div className="flex flex-col gap-1 min-w-[110px] flex-1 sm:flex-initial">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">Phòng</label>
                  <select
                    value={filters.room}
                    onChange={e => set('room', e.target.value)}
                    className="w-full bg-act border border-bdr rounded-xl px-3 py-2 text-xs font-semibold text-tx focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="">Tất cả phòng</option>
                    {roomList.map(r => <option key={r} value={r}>Phòng {r}</option>)}
                  </select>
                </div>

                <div className="flex flex-col gap-1 min-w-[165px]">
                  <label className="text-xs font-bold text-mu uppercase tracking-wider">Công suất tính theo</label>
                  <div className="inline-flex items-center p-0.5 rounded-xl bg-act border border-bdr h-[34px]">
                    <button
                      type="button"
                      onClick={() => handleChangeCapacityMode('design')}
                      className={`flex-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        capacityMode === 'design' ? 'bg-pri text-white shadow-sm' : 'text-mu hover:text-tx'
                      }`}
                    >
                      Định mức 20/P
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeCapacityMode('actual')}
                      className={`flex-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        capacityMode === 'actual' ? 'bg-pri text-white shadow-sm' : 'text-mu hover:text-tx'
                      }`}
                    >
                      Giường CSVC
                    </button>
                  </div>
                </div>

                {hasActiveFilter && (
                  <button
                    onClick={() => setFilters(DEFAULT_FILTERS)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-act text-mu hover:text-tx hover:bg-act text-xs font-semibold border border-bdr transition-all"
                  >
                    <X size={14} /> Xóa bộ lọc
                  </button>
                )}
              </div>
            </details>

            {/* KPI Cards — 4 in a row */}
            <div className="pvt-report-kpi grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-mu uppercase tracking-wider">CÔNG NHÂN</p>
                  <h3 className="text-3xl font-extrabold text-tx font-tabular mt-1">{stats.total.toLocaleString('vi-VN')}</h3>
                  <p className="text-xs text-mu mt-1">{stats.buildingCount} dãy hiện hữu</p>
                </div>
                <div className="w-13 h-13 rounded-2xl bg-bdg border border-pri2/20 text-lnk flex items-center justify-center p-3">
                  <Users className="w-6 h-6" />
                </div>
              </div>

              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-mu uppercase tracking-wider">SỐ DÃY / PHÒNG</p>
                  <h3 className="text-3xl font-extrabold text-tx font-tabular mt-1">{stats.buildingCount} / {stats.roomCount}</h3>
                  <p className="text-xs text-mu mt-1">
                    {stats.uninstalledRooms > 0 || stats.designCapacity !== stats.readyCapacity
                      ? (() => {
                          const notes: string[] = [];
                          if (stats.uninstalledRooms > 0) notes.push(`${stats.uninstalledRooms} phòng chưa lắp giường`);
                          if (stats.underEquippedRooms > 0) notes.push(`${stats.underEquippedRooms} phòng thiếu giường`);
                          const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
                          return capacityMode === 'design'
                            ? `Thiết kế: ${stats.designCapacity.toLocaleString('vi-VN')} · Khả dụng: ${stats.readyCapacity.toLocaleString('vi-VN')}${suffix}`
                            : `Khả dụng: ${stats.readyCapacity.toLocaleString('vi-VN')} · Thiết kế: ${stats.designCapacity.toLocaleString('vi-VN')}${suffix}`;
                        })()
                      : `Sức chứa: ${stats.capacity.toLocaleString('vi-VN')} chỗ`}
                  </p>
                </div>
                <div className="w-13 h-13 rounded-2xl bg-bdg border border-bdr2 text-lnk flex items-center justify-center p-3 shrink-0">
                  <LayoutGrid className="w-6 h-6" />
                </div>
              </div>

              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-mu uppercase tracking-wider">TỶ LỆ LẤP ĐẦY</p>
                  <h3 className="text-3xl font-extrabold text-ok font-tabular mt-1">{stats.fillRate}%</h3>
                  <p className="text-xs text-mu mt-1">
                    {stats.workersWithRoom.toLocaleString('vi-VN')}/{stats.capacity.toLocaleString('vi-VN')} chỗ
                    {stats.uninstalledRooms > 0 || stats.designCapacity !== stats.readyCapacity
                      ? capacityMode === 'design'
                        ? ` · Khả dụng ${stats.readyFillRate}%`
                        : ` · Thiết kế ${stats.designFillRate}%`
                      : ' đã dùng'}
                  </p>
                </div>
                <div className="w-13 h-13 rounded-2xl bg-okbg border border-bdr2 text-ok flex items-center justify-center p-3 shrink-0">
                  <Percent className="w-6 h-6" />
                </div>
              </div>

              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-mu uppercase tracking-wider">CHƯA PHÂN PHÒNG</p>
                  <h3 className={`text-3xl font-extrabold font-tabular mt-1 ${stats.missingData ? "text-dgr" : "text-tx"}`}>{stats.missingData}</h3>
                  <p className="text-xs text-mu mt-1">Chưa phân phòng / dãy</p>
                </div>
                <div className={`w-13 h-13 rounded-2xl border flex items-center justify-center p-3 ${stats.missingData ? "tint-dgr border-dgr text-dgr" : "border-bdr text-mu"}`}>
                  <AlertCircle className="w-6 h-6" />
                </div>
              </div>
            </div>

            {/* Detail Stats: Giới tính, Nhà thầu, Tạm trú & Khu KTX */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl">
                <h4 className="font-bold text-tx mb-4 flex items-center gap-2 text-sm">
                  <VenusAndMars size={18} className="text-lnk" /> Thống kê giới tính
                </h4>
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-blue-950/40 border border-bdr2 p-4 rounded-xl">
                    <span className="text-xs font-bold text-lnk block mb-1">Nam</span>
                    <span className="text-2xl font-extrabold text-lnk font-tabular">{stats.male}</span>
                  </div>
                  <div className="bg-pink-950/40 border border-pink-500/30 p-4 rounded-xl">
                    <span className="text-xs font-bold text-pink-300 block mb-1">Nữ</span>
                    <span className="text-2xl font-extrabold text-pink-400 font-tabular">{stats.female}</span>
                  </div>
                </div>
              </div>

              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl">
                <h4 className="font-bold text-tx mb-4 flex items-center gap-2 text-sm">
                  <ShieldCheck size={18} className="text-ok" /> Tuân thủ Tạm Trú
                </h4>
                <div className="grid grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => set('tamTru', filters.tamTru === 'registered' ? 'all' : 'registered')}
                    className={`text-left p-3 rounded-xl border transition-all ${filters.tamTru === 'registered' ? 'ring-2 ring-emerald-500 bg-okbg border-bdr2' : 'bg-okbg/40 border-bdr2 hover:bg-okbg/70'}`}
                  >
                    <span className="text-[11px] font-bold text-ok block mb-1">Đã ĐK</span>
                    <span className="text-xl font-extrabold text-ok font-tabular">{stats.tamTruRegistered.toLocaleString('vi-VN')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => set('tamTru', filters.tamTru === 'unregistered' ? 'all' : 'unregistered')}
                    className={`text-left p-3 rounded-xl border transition-all ${filters.tamTru === 'unregistered' ? 'ring-2 ring-amber-500 tint-wn border-wn' : 'bg-act/80 border-bdr hover:bg-act'}`}
                  >
                    <span className="text-[11px] font-bold text-wn block mb-1">Chưa ĐK</span>
                    <span className="text-xl font-extrabold text-wn font-tabular">{stats.tamTruUnregistered.toLocaleString('vi-VN')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => set('tamTru', filters.tamTru === 'overdue' ? 'all' : 'overdue')}
                    className={`text-left p-3 rounded-xl border transition-all ${filters.tamTru === 'overdue' ? 'ring-2 ring-rose-500 tint-dgr border-dgr' : 'tint-dgr/60 border-dgr/50 hover:tint-dgr'}`}
                    title={`Chưa đăng ký tạm trú quá ${overdueDays} ngày kể từ ngày vào KTX`}
                  >
                    <span className="text-[11px] font-bold text-dgr block mb-1">Quá {overdueDays} ngày</span>
                    <span className="text-xl font-extrabold text-dgr font-tabular">{stats.tamTruOverdue.toLocaleString('vi-VN')}</span>
                  </button>
                </div>
                <p className="text-[11px] text-mu mt-2.5">
                  Tỷ lệ hoàn tất tạm trú: <strong className="text-tx font-tabular">{stats.total > 0 ? Math.round((stats.tamTruRegistered / stats.total) * 100) : 0}%</strong>
                </p>
              </div>

              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl">
                <h4 className="font-bold text-tx mb-4 flex items-center gap-2 text-sm">
                  <HardHat size={18} className="text-wn" /> Đơn vị / Nhà thầu
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="bg-act/80 border border-bdr px-3 py-2 rounded-xl flex justify-between items-center">
                    <span className="text-xs font-semibold text-mu">XD</span>
                    <span className="text-base font-bold text-wn font-tabular">{stats.xd}</span>
                  </div>
                  <div className="bg-act/80 border border-bdr px-3 py-2 rounded-xl flex justify-between items-center">
                    <span className="text-xs font-semibold text-mu">ME</span>
                    <span className="text-base font-bold text-wn font-tabular">{stats.me}</span>
                  </div>
                  <div className="bg-act/80 border border-bdr px-3 py-2 rounded-xl flex justify-between items-center">
                    <span className="text-xs font-semibold text-mu">Vincons</span>
                    <span className="text-base font-bold text-wn font-tabular">{stats.vincons}</span>
                  </div>
                  <div className="bg-act/80 border border-bdr px-3 py-2 rounded-xl flex justify-between items-center">
                    <span className="text-xs font-semibold text-mu">Khác</span>
                    <span className="text-base font-bold text-wn font-tabular">{stats.otherUnit}</span>
                  </div>
                </div>
                {stats.topContractors.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-bdr/60 flex flex-wrap gap-1.5">
                    {stats.topContractors.map(c => (
                      <span
                        key={c.name}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-act border border-bdr text-[11px] text-mu"
                      >
                        <span className="truncate max-w-[110px]">{c.name}</span>
                        <strong className="text-tx font-tabular">{c.count}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl">
              <div className="flex items-center justify-between mb-4">
                <h4 className="font-bold text-tx flex items-center gap-2 text-sm">
                  <Building2 size={18} className="text-ok" /> Phân bổ theo Khu KTX
                </h4>
                <span className="text-xs text-mu font-medium font-tabular">
                  {activeKtxList.length} khu KTX hoạt động
                </span>
              </div>
              <div className={`grid gap-3 ${activeKtxList.length >= 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
                {activeKtxList.map((ktx, idx) => {
                  const data = ktxBreakdownCounts[ktx] || { total: 0, male: 0, female: 0, rooms: 0, fillRate: 0 };
                  const isSelected = filters.ktx === ktx;
                  const palette = [
                    { bg: 'bg-blue-950/40 border-bdr2', title: 'text-lnk', num: 'text-lnk' },
                    { bg: 'tint-wn border-wn', title: 'text-wn', num: 'text-wn' },
                    { bg: 'bg-okbg border-bdr2', title: 'text-ok', num: 'text-ok' },
                  ];
                  const colorClasses = palette[idx % palette.length];

                  return (
                    <div
                      key={ktx}
                      onClick={() => set('ktx', isSelected ? 'all' : ktx)}
                      className={`p-3.5 rounded-xl border transition-all cursor-pointer hover:scale-[1.01] ${colorClasses.bg} ${
                        isSelected ? 'ring-2 ring-emerald-500 shadow-lg' : ''
                      }`}
                      title={`Bấm để lọc theo ${ktx}`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className={`text-xs font-bold ${colorClasses.title}`}>{ktx}</span>
                        <span className="text-[10px] font-semibold text-mu font-tabular">
                          {data.rooms} phòng · {data.fillRate}%
                        </span>
                      </div>
                      <span className={`text-2xl font-extrabold ${colorClasses.num} font-tabular`}>
                        {data.total.toLocaleString('vi-VN')}
                      </span>
                      <div className="flex items-center justify-between text-[11px] text-mu mt-1.5 pt-1.5 border-t border-bdr/50">
                        <span className="text-lnk font-medium">Nam: <strong className="text-tx font-tabular">{data.male}</strong></span>
                        <span className="text-pink-300 font-medium">Nữ: <strong className="text-tx font-tabular">{data.female}</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 2: BIẾN ĐỘNG VÀO / RA                                             */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'bien-dong' && (
          <div className="space-y-6">

            {/* ── Today Live Real-Time Summary Strip ── */}
            {todayFluctuation && (
              <div className="bg-surf rounded-2xl border border-emerald-500/30 shadow-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-okbg border border-bdr2 flex items-center justify-center text-ok flex-shrink-0">
                    <ArrowRightLeft size={17} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-tx">
                        Biến động hôm nay ({formatDateVN(todayFluctuation.ngay)})
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-okbg text-ok border border-bdr2">
                        <span className="w-1.5 h-1.5 rounded-full bg-ok2" />
                        Cập nhật tức thì
                      </span>
                    </div>
                    <p className="text-xs text-mu mt-0.5">
                      {baselineConfig.baselineDate && !showPreBaselineData && todayFluctuation.ngay < baselineConfig.baselineDate
                        ? `Đang chờ cột mốc bắt đầu vận hành ${formatDateVN(baselineConfig.baselineDate)} — dữ liệu thử nghiệm trước mốc đã được loại trừ.`
                        : 'Ghi nhận tự động mọi công nhân mới vào ở và công nhân rời khỏi KTX trong ngày'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap font-tabular">
                  <div className="px-3.5 py-2 rounded-xl bg-okbg/30 border border-bdr2 text-xs">
                    <span className="text-mu mr-1.5">Vào ở:</span>
                    <strong className="text-ok text-sm">+{todayFluctuation.so_tang.toLocaleString('vi-VN')}</strong>
                  </div>
                  <div className="px-3.5 py-2 rounded-xl tint-wn border border-wn text-xs">
                    <span className="text-mu mr-1.5">Rời khỏi:</span>
                    <strong className="text-wn text-sm">-{todayFluctuation.so_giam.toLocaleString('vi-VN')}</strong>
                  </div>
                  <div className="px-3.5 py-2 rounded-xl bg-act border border-bdr text-xs">
                    <span className="text-mu mr-1.5">Ròng:</span>
                    <strong className={`text-sm ${todayFluctuation.bien_dong_rong >= 0 ? 'text-lnk' : 'text-wn'}`}>
                      {todayFluctuation.bien_dong_rong > 0
                        ? `+${todayFluctuation.bien_dong_rong.toLocaleString('vi-VN')}`
                        : todayFluctuation.bien_dong_rong.toLocaleString('vi-VN')}
                    </strong>
                  </div>
                </div>
              </div>
            )}

            {/* ── Go-Live Operational Baseline Strip ── */}
            <div className={`rounded-2xl border px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
              baselineConfig.baselineDate
                ? 'bg-surf border-pri/30 shadow-md'
                : 'bg-surf border-bdr/70 shadow-sm'
            }`}>
              <div className="flex items-start sm:items-center gap-3">
                <div className={`w-9 h-9 rounded-xl border flex items-center justify-center flex-shrink-0 ${
                  baselineConfig.baselineDate
                    ? 'bg-pri/10 border-pri/30 text-pri'
                    : 'bg-act border-bdr text-mu'
                }`}>
                  <Flag size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-tx">
                      {baselineConfig.baselineDate
                        ? `Cột mốc bắt đầu vận hành: ${formatDateVN(baselineConfig.baselineDate)}`
                        : 'Chưa thiết lập cột mốc bắt đầu vận hành'}
                    </span>
                    {baselineConfig.baselineDate && !showPreBaselineData && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-okbg text-ok border border-bdr2">
                        Đã loại dữ liệu test trước mốc
                      </span>
                    )}
                    {baselineConfig.baselineDate && showPreBaselineData && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md tint-wn text-wn border border-wn">
                        Đang tạm xem cả dữ liệu trước mốc
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-mu mt-0.5">
                    {baselineConfig.baselineDate
                      ? 'Mọi số liệu tăng/giảm trước ngày mốc được loại khỏi KPI, biểu đồ, báo cáo ngày và xuất Excel (danh sách công nhân đang ở vẫn giữ nguyên).'
                      : 'Đặt cột mốc (ví dụ 26/11/2026) để tách riêng dữ liệu vận hành thực tế khỏi dữ liệu thử nghiệm cũ.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
                {baselineConfig.baselineDate && (
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-act border border-bdr text-xs font-medium text-tx cursor-pointer select-none hover:border-bdr2">
                    <input
                      type="checkbox"
                      checked={showPreBaselineData}
                      onChange={e => setShowPreBaselineData(e.target.checked)}
                      className="rounded border-bdr accent-blue-600"
                    />
                    <span>Xem cả trước mốc</span>
                  </label>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setBaselineModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    <Flag size={13} />
                    <span>{baselineConfig.baselineDate ? 'Cột mốc & Dọn dữ liệu test' : 'Chốt cột mốc vận hành'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* ── Compact & Spacious Filter Bar (Green/Orange Highlights) ── */}
            <div className="bg-surf rounded-2xl border border-bdr/60 shadow-xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-bdr/60">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg tint-wn border border-wn flex items-center justify-center text-wn">
                    <Filter size={16} />
                  </div>
                  <span className="text-sm font-bold text-tx">Bộ lọc phân tích biến động quân số</span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {baselineConfig.baselineDate && (
                    <button
                      onClick={applyFromBaseline}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                        !showPreBaselineData && flFilter.dateFrom === baselineConfig.baselineDate
                          ? 'bg-pri text-white border-pri2'
                          : 'bg-act text-mu hover:text-tx border-bdr'
                      }`}
                    >
                      Từ mốc {formatDateVN(baselineConfig.baselineDate).slice(0, 5)}
                    </button>
                  )}
                  <button
                    onClick={() => applyQuickRange(1)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                      flFilter.dateFrom === getVNDateString() && flFilter.dateTo === getVNDateString()
                        ? 'bg-pri text-white border-pri2'
                        : 'bg-act text-mu hover:text-tx border-bdr'
                    }`}
                  >
                    Hôm nay
                  </button>
                  <button
                    onClick={() => applyQuickRange(7)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                      flFilter.dateFrom === getDefaultVNDateRange(7).from && flFilter.dateTo === getDefaultVNDateRange(7).to
                        ? 'bg-pri text-white border-pri2'
                        : 'bg-act text-mu hover:text-tx border-bdr'
                    }`}
                  >
                    7 ngày
                  </button>
                  <button
                    onClick={() => applyQuickRange(30)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                      flFilter.dateFrom === getDefaultVNDateRange(30).from && flFilter.dateTo === getDefaultVNDateRange(30).to
                        ? 'bg-pri text-white border-pri2'
                        : 'bg-act text-mu hover:text-tx border-bdr'
                    }`}
                  >
                    30 ngày
                  </button>
                  {hasFlFilter && (
                    <button
                      onClick={() => setFlFilter(prev => ({ ...prev, ktx: '', day: '', type: 'all' }))}
                      className="flex items-center gap-1 text-xs text-mu hover:text-tx px-2.5 py-1 rounded-lg bg-act border border-bdr transition-colors"
                    >
                      <X size={12} /> Đặt lại lọc
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                {/* Date From */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Từ ngày</label>
                  <input
                    type="date"
                    value={flFilter.dateFrom}
                    onChange={e => setFlFilter(prev => ({ ...prev, dateFrom: e.target.value }))}
                    className="bg-act border border-bdr text-tx rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  />
                </div>

                {/* Date To */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Đến ngày</label>
                  <input
                    type="date"
                    value={flFilter.dateTo}
                    onChange={e => setFlFilter(prev => ({ ...prev, dateTo: e.target.value }))}
                    className="bg-act border border-bdr text-tx rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  />
                </div>

                {/* KTX */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Khu vực / KTX</label>
                  <select
                    value={flFilter.ktx}
                    onChange={e => setFlFilter(prev => ({ ...prev, ktx: e.target.value, day: '' }))}
                    className="bg-act border border-bdr text-tx rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="">Tất cả KTX</option>
                    {flKtxOptions.map(k => (
                      <option key={k} value={k}>{k}{visible(k) ? '' : ' (lịch sử)'}</option>
                    ))}
                  </select>
                </div>

                {/* Dãy nhà */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Dãy nhà</label>
                  <select
                    value={flFilter.day}
                    onChange={e => setFlFilter(prev => ({ ...prev, day: e.target.value }))}
                    className="bg-act border border-bdr text-tx rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="">Tất cả dãy</option>
                    {flBuildings.map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>

                {/* Loại biến động */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Loại biến động</label>
                  <select
                    value={flFilter.type}
                    onChange={e => setFlFilter(prev => ({ ...prev, type: e.target.value as FluctuationType }))}
                    className="bg-act border border-bdr text-tx rounded-xl px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50"
                  >
                    <option value="all">Tất cả loại</option>
                    <option value="tang">Thực tế tăng</option>
                    <option value="giam">Thực tế giảm</option>
                    <option value="rong">Biến động ròng</option>
                  </select>
                </div>

                {/* Apply Button */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold text-transparent select-none uppercase">Áp dụng</label>
                  <button
                    onClick={() => fetchFluctuation()}
                    disabled={flLoading}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-pri hover:bg-pri2 text-white text-xs font-bold rounded-xl transition-all shadow-md disabled:opacity-60"
                  >
                    <RefreshCw size={13} className={flLoading ? 'animate-spin' : ''} />
                    <span>{flLoading ? 'Đang tải...' : 'Cập nhật'}</span>
                  </button>
                </div>
              </div>

              {/* Cutoff Mode Selector Bar */}
              <div className="mt-4 pt-3 border-t border-bdr/60 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-mu font-medium">Chế độ chốt dữ liệu:</span>
                  <div className="inline-flex rounded-xl bg-act p-0.5 border border-bdr">
                    <button
                      onClick={() => setFlFilter(prev => ({ ...prev, cutoffMode: 'realtime' }))}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        flFilter.cutoffMode === 'realtime'
                          ? 'bg-pri text-white shadow-sm'
                          : 'text-mu hover:text-tx'
                      }`}
                    >
                      <RefreshCw size={12} /> Thời gian thực
                    </button>
                    <button
                      onClick={() => setFlFilter(prev => ({ ...prev, cutoffMode: '14h' }))}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        flFilter.cutoffMode === '14h'
                          ? 'bg-wn text-wn-fg shadow-sm'
                          : 'text-mu hover:text-tx'
                      }`}
                    >
                      <Clock size={12} /> Chốt 14:00
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-mu">
                  {flFilter.cutoffMode === '14h' ? (
                    <span className="text-wn flex items-center gap-1">
                      <Clock size={12} /> Chốt số liệu đến 14:00 hàng ngày (giờ VN)
                    </span>
                  ) : (
                    <span className="text-ok flex items-center gap-1">
                      <CheckCircle2 size={12} /> Thời gian thực (cập nhật tức thì mọi thay đổi vào / ra)
                    </span>
                  )}
                  {lastFetched && <span className="text-ic font-tabular">· Lúc {lastFetched}</span>}
                </div>
              </div>
            </div>

            {/* Error Banner */}
            {flError && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl tint-dgr border border-dgr text-sm text-dgr">
                <AlertCircle size={16} className="flex-shrink-0" />
                <span>{flError}</span>
                <button onClick={() => fetchFluctuation()} className="ml-auto text-xs underline hover:no-underline">Thử lại</button>
              </div>
            )}

            {/* ── KPI Summary Cards (Green/Orange/Emerald Accents) ── */}
            <div className="pvt-report-kpi grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              {/* Tăng thực tế (Green) */}
              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl hover:border-ok2 transition-colors">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-ok uppercase tracking-wider">Tổng Tăng Thực Tế</p>
                  <div className="w-10 h-10 rounded-xl bg-okbg border border-bdr2 flex items-center justify-center text-ok">
                    <UserPlus size={18} />
                  </div>
                </div>
                <p className="text-3xl font-extrabold text-ok font-tabular">
                  {flLoading ? '—' : `+${(summary?.tong_tang ?? 0).toLocaleString('vi-VN')}`}
                </p>
                <p className="text-xs text-mu mt-1">công nhân mới xếp vào</p>
              </div>

              {/* Giảm thực tế (Orange) */}
              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl hover:border-wn transition-colors">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-wn uppercase tracking-wider">Tổng Giảm Thực Tế</p>
                  <div className="w-10 h-10 rounded-xl tint-wn border border-wn flex items-center justify-center text-wn">
                    <UserMinus size={18} />
                  </div>
                </div>
                <p className="text-3xl font-extrabold text-wn font-tabular">
                  {flLoading ? '—' : `-${(summary?.tong_giam ?? 0).toLocaleString('vi-VN')}`}
                </p>
                <p className="text-xs text-mu mt-1">công nhân đã rời khỏi KTX</p>
              </div>

              {/* Biến động ròng (Net) */}
              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl hover:border-pri2 transition-colors">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-lnk uppercase tracking-wider">Biến Động Ròng</p>
                  <div className="w-10 h-10 rounded-xl bg-bdg border border-bdr2 flex items-center justify-center text-lnk">
                    {(summary?.bien_dong_rong ?? 0) >= 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />}
                  </div>
                </div>
                <p className={`text-3xl font-extrabold font-tabular ${(summary?.bien_dong_rong ?? 0) >= 0 ? 'text-lnk' : 'text-wn'}`}>
                  {flLoading ? '—' : (
                    (summary?.bien_dong_rong ?? 0) > 0
                      ? `+${(summary?.bien_dong_rong ?? 0).toLocaleString('vi-VN')}`
                      : (summary?.bien_dong_rong ?? 0).toLocaleString('vi-VN')
                  )}
                </p>
                <p className="text-xs text-mu mt-1">chênh lệch tăng trừ giảm</p>
              </div>

              {/* Số ngày có biến động */}
              <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl hover:border-bdr2 transition-colors">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-bold text-mu uppercase tracking-wider">Ngày Có Biến Động</p>
                  <div className="w-10 h-10 rounded-xl bg-act border border-bdr flex items-center justify-center text-mu">
                    <Calendar size={18} />
                  </div>
                </div>
                <p className="text-3xl font-extrabold text-tx font-tabular">
                  {flLoading ? '—' : (summary?.so_ngay_co_bien_dong ?? 0).toLocaleString('vi-VN')}
                </p>
                <p className="text-xs text-mu mt-1">ngày ghi nhận biến động</p>
              </div>
            </div>

            {/* ── Internal Cross-KTX Transfers Strip (separated from real joiners/leavers) ── */}
            {!flLoading && ((summary?.tong_chuyen_noi_bo ?? 0) > 0 || (summary?.tong_chuyen_vao ?? 0) > 0 || (summary?.tong_chuyen_ra ?? 0) > 0) && (
              <div className="rounded-xl border border-bdr bg-surf px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <ArrowRightLeft size={14} className="text-lnk shrink-0" />
                  <span className="font-bold text-tx">Điều chuyển liên KTX nội bộ:</span>
                  {flFilter.ktx ? (
                    <span className="text-mu font-tabular">
                      Chuyển đến{' '}
                      <strong className="text-ok font-mono">+{summary?.tong_chuyen_vao ?? 0}</strong>
                      {' · '}
                      Chuyển đi{' '}
                      <strong className="text-wn font-mono">-{summary?.tong_chuyen_ra ?? 0}</strong>
                    </span>
                  ) : (
                    <span className="text-mu font-tabular">
                      <strong className="text-tx font-mono">{summary?.tong_chuyen_noi_bo ?? 0}</strong> lượt luân chuyển giữa các khu KTX
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-mu">
                  {flFilter.ktx
                    ? 'Tách riêng khỏi Tăng mới / Nghỉ việc thực tế'
                    : 'Biến động ròng toàn hệ thống = 0 (không tính trùng vào Tăng/Giảm thực tế)'}
                </span>
              </div>
            )}

            {/* ── Charts: Green (Tăng) vs Orange (Giảm) ── */}
            {flLoading ? (
              <div className="bg-surf rounded-2xl border border-bdr/60 p-12 text-center text-mu animate-pulse shadow-xl">
                Đang tải dữ liệu biểu đồ từ Supabase...
              </div>
            ) : chartData.length === 0 ? (
              <div className="bg-surf rounded-2xl border border-bdr/60 p-12 text-center shadow-xl">
                <ArrowRightLeft size={40} className="mx-auto mb-3 text-ic" />
                <p className="text-sm font-semibold text-mu">Không có dữ liệu biến động trong khoảng thời gian đã chọn</p>
                <p className="text-xs text-ic mt-1">Thử mở rộng khoảng thời gian hoặc bỏ bộ lọc</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Bar chart: Tăng / Giảm */}
                <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl hover:border-bdr2/80 transition-colors">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-okbg border border-bdr2 flex items-center justify-center text-ok">
                        <UserPlus size={16} />
                      </div>
                      <h4 className="font-bold text-tx text-sm">Tăng (Xanh) vs Giảm (Cam) theo ngày</h4>
                    </div>
                  </div>
                  <MovementChart kind="bar" type={flFilter.type} chartData={chartData}/>
                </div>

                {/* Line chart: Biến động ròng */}
                <div className="bg-surf rounded-2xl border border-bdr/60 p-5 shadow-xl hover:border-bdr2/80 transition-colors">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-bdg border border-pri2/20 flex items-center justify-center text-lnk">
                        <TrendingUp size={16} />
                      </div>
                      <h4 className="font-bold text-tx text-sm">Xu hướng biến động ròng theo ngày</h4>
                    </div>
                  </div>
                  <MovementChart kind="line" type={flFilter.type} chartData={chartData}/>
                </div>
              </div>
            )}

            {/* ── Daily Detail Table (Dark Theme with Row Highlight) ── */}
            {!flLoading && filteredDailyData.length > 0 && (
              <div className="bg-surf rounded-2xl border border-bdr/60 shadow-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-bdr/60 flex items-center justify-between gap-3 flex-wrap bg-act/60">
                  <h4 className="font-bold text-tx flex items-center gap-2 text-sm">
                    <Calendar size={15} className="text-ok" />
                    Chi tiết biến động theo từng ngày
                  </h4>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-mu font-medium font-tabular">{filteredDailyData.length} ngày có dữ liệu</span>
                    <button
                      onClick={handleExportFluctuation}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-act border border-bdr2 text-ok hover:bg-okbg text-xs font-bold transition-colors"
                    >
                      <Download size={12} />
                      <span>Xuất Excel</span>
                    </button>
                  </div>
                </div>
                {/* Mobile Expandable Daily Cards (< md) */}
                <div className="md:hidden divide-y divide-bdr">
                  {filteredDailyData.map(row => {
                    const isToday = row.ngay === getVNDateString();
                    const isExpanded = expandedDate === row.ngay;
                    return (
                      <div key={row.ngay} className={isToday ? 'bg-okbg/10' : 'bg-surf'}>
                        <button
                          type="button"
                          onClick={() => setExpandedDate(prev => (prev === row.ngay ? null : row.ngay))}
                          className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left active:bg-act/60 transition-colors"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {isExpanded ? <ChevronDown size={14} className="text-ok shrink-0" /> : <ChevronRight size={14} className="text-mu shrink-0" />}
                            <span className="text-xs font-bold text-tx font-tabular">{formatDateVN(row.ngay)}</span>
                            {isToday && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-okbg text-ok">
                                Hôm nay
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 text-xs font-tabular shrink-0">
                            <span className="font-bold text-ok">
                              {row.so_tang > 0 ? `+${row.so_tang.toLocaleString('vi-VN')}` : '0'}
                            </span>
                            <span className="font-bold text-wn">
                              {row.so_giam > 0 ? `-${row.so_giam.toLocaleString('vi-VN')}` : '0'}
                            </span>
                            <span className={`px-2 py-0.5 rounded-md font-bold ${
                              row.bien_dong_rong > 0
                                ? 'bg-bdg/30 text-lnk'
                                : row.bien_dong_rong < 0
                                  ? 'tint-wn text-wn'
                                  : 'bg-act text-mu'
                            }`}>
                              {row.bien_dong_rong > 0 ? `+${row.bien_dong_rong.toLocaleString('vi-VN')}` : row.bien_dong_rong.toLocaleString('vi-VN')}
                            </span>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 bg-act/40 border-t border-bdr/60 text-xs">
                            <div className="bg-surf rounded-xl border border-bdr p-2.5">
                              <div className="font-bold text-ok flex items-center gap-1.5 pb-1.5 mb-1.5 border-b border-bdr">
                                <UserPlus size={12} /> Vào ở ({row.entries.length.toLocaleString('vi-VN')})
                              </div>
                              {row.entries.length === 0 ? (
                                <p className="text-mu text-[11px]">Không có công nhân vào</p>
                              ) : (
                                <div className="max-h-44 overflow-y-auto space-y-1.5">
                                  {row.entries.slice(0, 50).map((p, i) => (
                                    <div key={`m-in-${p.id}-${i}`} className="flex items-center justify-between gap-2 py-1 px-2 rounded-lg bg-act/60">
                                      <div className="min-w-0">
                                        <span className="font-semibold text-tx truncate block">{p.ho_va_ten}</span>
                                        <span className="text-[10px] text-mu">
                                          {p.ma_nv}{p.ktx ? ` · ${p.ktx}` : ''}{p.day ? ` · ${p.day}` : ''}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-tabular text-ok shrink-0">{p.time_vn}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="bg-surf rounded-xl border border-bdr p-2.5">
                              <div className="font-bold text-wn flex items-center gap-1.5 pb-1.5 mb-1.5 border-b border-bdr">
                                <UserMinus size={12} /> Rời KTX ({row.exits.length.toLocaleString('vi-VN')})
                              </div>
                              {row.exits.length === 0 ? (
                                <p className="text-mu text-[11px]">Không có công nhân rời khỏi</p>
                              ) : (
                                <div className="max-h-44 overflow-y-auto space-y-1.5">
                                  {row.exits.slice(0, 50).map((p, i) => (
                                    <div key={`m-out-${p.id}-${i}`} className="flex items-center justify-between gap-2 py-1 px-2 rounded-lg bg-act/60">
                                      <div className="min-w-0">
                                        <span className="font-semibold text-tx truncate block">{p.ho_va_ten}</span>
                                        <span className="text-[10px] text-mu">
                                          {p.ma_nv}{p.ktx ? ` · ${p.ktx}` : ''}{p.day ? ` · ${p.day}` : ''}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-tabular text-wn shrink-0">{p.time_vn}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Mobile Summary Footer */}
                  <div className="px-3.5 py-2.5 bg-act/80 flex items-center justify-between text-xs font-tabular">
                    <span className="font-bold text-mu uppercase text-[11px]">Tổng cộng kỳ</span>
                    <div className="flex items-center gap-3 font-extrabold">
                      <span className="text-ok">
                        +{filteredDailyData.reduce((s, r) => s + r.so_tang, 0).toLocaleString('vi-VN')}
                      </span>
                      <span className="text-wn">
                        -{filteredDailyData.reduce((s, r) => s + r.so_giam, 0).toLocaleString('vi-VN')}
                      </span>
                      {(() => {
                        const net = filteredDailyData.reduce((s, r) => s + r.bien_dong_rong, 0);
                        return (
                          <span className={net >= 0 ? 'text-lnk' : 'text-wn'}>
                            {net > 0 ? `+${net.toLocaleString('vi-VN')}` : net.toLocaleString('vi-VN')}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                {/* Desktop Table View (md+) */}
                <div className="hidden md:block overflow-x-auto scrollbar-thin">
                  <table className="w-full text-sm min-w-[550px]">
                    <thead>
                      <tr className="bg-act/90 border-b border-bdr">
                        <th className="text-left px-5 py-3 text-xs font-bold text-mu uppercase tracking-wider">Ngày (nhấp để xem chi tiết)</th>
                        <th className="text-center px-4 py-3 text-xs font-bold text-ok uppercase tracking-wider">Tăng thực tế (Vào)</th>
                        <th className="text-center px-4 py-3 text-xs font-bold text-wn uppercase tracking-wider">Giảm thực tế (Ra)</th>
                        <th className="text-center px-4 py-3 text-xs font-bold text-lnk uppercase tracking-wider">Biến động ròng</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-750">
                      {filteredDailyData.map((row, idx) => {
                        const isToday = row.ngay === getVNDateString();
                        const isExpanded = expandedDate === row.ngay;
                        return (
                          <React.Fragment key={row.ngay}>
                            <tr
                              onClick={() => setExpandedDate(prev => (prev === row.ngay ? null : row.ngay))}
                              className={`cursor-pointer hover:bg-act/70 hover:border-l-2 hover:border-l-emerald-500 transition-colors duration-150 ${
                                isToday ? 'bg-okbg/10' : idx % 2 === 0 ? 'bg-surf' : 'bg-act/40'
                              }`}
                            >
                              <td className="px-5 py-3 font-semibold text-tx font-tabular">
                                <div className="flex items-center gap-2">
                                  {isExpanded ? <ChevronDown size={14} className="text-ok" /> : <ChevronRight size={14} className="text-mu" />}
                                  <span>{formatDateVN(row.ngay)}</span>
                                  {isToday && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-okbg text-ok border border-bdr2">
                                      Hôm nay
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-center">
                                {row.so_tang > 0 ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-okbg/20 text-ok border border-bdr2 font-tabular">
                                    <UserPlus size={11} /> +{row.so_tang.toLocaleString('vi-VN')}
                                  </span>
                                ) : (
                                  <span className="text-ic text-xs">—</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-center">
                                {row.so_giam > 0 ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold tint-wn text-wn border border-orange-500/30 font-tabular">
                                    <UserMinus size={11} /> -{row.so_giam.toLocaleString('vi-VN')}
                                  </span>
                                ) : (
                                  <span className="text-ic text-xs">—</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-center">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold font-tabular ${
                                  row.bien_dong_rong > 0
                                    ? 'bg-bdg/20 text-lnk border border-bdr2'
                                    : row.bien_dong_rong < 0
                                    ? 'tint-wn text-wn border border-wn'
                                    : 'bg-act text-mu border border-bdr'
                                }`}>
                                  {row.bien_dong_rong > 0 ? <TrendingUp size={11} /> : row.bien_dong_rong < 0 ? <TrendingDown size={11} /> : null}
                                  {row.bien_dong_rong > 0 ? `+${row.bien_dong_rong.toLocaleString('vi-VN')}` : row.bien_dong_rong.toLocaleString('vi-VN')}
                                </span>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-act/60">
                                <td colSpan={4} className="px-5 py-4 border-t border-bdr/60">
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                                    {/* Danh sách vào */}
                                    <div className="bg-surf/90 rounded-xl border border-bdr/60 p-3">
                                      <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-bdr/60">
                                        <span className="font-bold text-ok flex items-center gap-1.5">
                                          <UserPlus size={13} /> Công nhân vào ở ({row.entries.length.toLocaleString('vi-VN')})
                                        </span>
                                      </div>
                                      {row.entries.length === 0 ? (
                                        <p className="text-mu py-2">Không có công nhân vào trong ngày này</p>
                                      ) : (
                                        <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1 scrollbar-thin">
                                          {row.entries.slice(0, 100).map((p, i) => (
                                            <div key={`${p.id}-${i}`} className="flex items-center justify-between gap-2 py-1 px-2 rounded-lg bg-act/60">
                                              <div className="min-w-0">
                                                <span className="font-semibold text-tx truncate block">{p.ho_va_ten}</span>
                                                <span className="text-[11px] text-mu">
                                                  Mã: {p.ma_nv}{p.ktx ? ` · ${p.ktx}` : ''}{p.day ? ` · ${p.day}` : ''}
                                                </span>
                                              </div>
                                              <span className="text-[11px] font-tabular text-ok flex-shrink-0">{p.time_vn}</span>
                                            </div>
                                          ))}
                                          {row.entries.length > 100 && (
                                            <p className="text-[11px] text-mu text-center pt-1">
                                              Hiển thị 100/{row.entries.length.toLocaleString('vi-VN')} lượt vào gần nhất
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    {/* Danh sách ra */}
                                    <div className="bg-surf/90 rounded-xl border border-bdr/60 p-3">
                                      <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-bdr/60">
                                        <span className="font-bold text-wn flex items-center gap-1.5">
                                          <UserMinus size={13} /> Công nhân rời khỏi KTX ({row.exits.length.toLocaleString('vi-VN')})
                                        </span>
                                      </div>
                                      {row.exits.length === 0 ? (
                                        <p className="text-mu py-2">Không có công nhân rời khỏi trong ngày này</p>
                                      ) : (
                                        <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1 scrollbar-thin">
                                          {row.exits.slice(0, 100).map((p, i) => (
                                            <div key={`${p.id}-${i}`} className="flex items-center justify-between gap-2 py-1 px-2 rounded-lg bg-act/60">
                                              <div className="min-w-0">
                                                <span className="font-semibold text-tx truncate block">{p.ho_va_ten}</span>
                                                <span className="text-[11px] text-mu">
                                                  Mã: {p.ma_nv}{p.ktx ? ` · ${p.ktx}` : ''}{p.day ? ` · ${p.day}` : ''}
                                                </span>
                                              </div>
                                              <span className="text-[11px] font-tabular text-wn flex-shrink-0">{p.time_vn}</span>
                                            </div>
                                          ))}
                                          {row.exits.length > 100 && (
                                            <p className="text-[11px] text-mu text-center pt-1">
                                              Hiển thị 100/{row.exits.length.toLocaleString('vi-VN')} lượt rời gần nhất
                                            </p>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    {/* Summary row */}
                    <tfoot>
                      <tr className="bg-act/90 border-t-2 border-bdr font-tabular">
                        <td className="px-5 py-3 text-xs font-bold text-mu uppercase">Tổng cộng kỳ</td>
                        <td className="px-4 py-3 text-center">
                          <span className="text-sm font-extrabold text-ok">
                            +{filteredDailyData.reduce((s, r) => s + r.so_tang, 0).toLocaleString('vi-VN')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className="text-sm font-extrabold text-wn">
                            -{filteredDailyData.reduce((s, r) => s + r.so_giam, 0).toLocaleString('vi-VN')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          {(() => {
                            const net = filteredDailyData.reduce((s, r) => s + r.bien_dong_rong, 0);
                            return (
                              <span className={`text-sm font-extrabold ${net >= 0 ? 'text-lnk' : 'text-wn'}`}>
                                {net > 0 ? `+${net.toLocaleString('vi-VN')}` : net.toLocaleString('vi-VN')}
                              </span>
                            );
                          })()}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            {/* Info Note */}
            <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-act/70 border border-bdr/60 text-xs text-mu">
              <TrendingUp size={15} className="text-ok flex-shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-tx">Nguồn dữ liệu thời gian thực (giờ Việt Nam UTC+7):</span> Số liệu vào ở được tổng hợp tức thì từ bảng{' '}
                <code className="bg-act text-ok px-1 py-0.5 rounded font-mono">workers</code> và số liệu rời khỏi KTX được ghi nhận ngay lập tức từ bảng{' '}
                <code className="bg-act text-wn px-1 py-0.5 rounded font-mono">worker_deletion_log</code> theo từng ngày, tự động đồng bộ khi thêm hoặc xóa công nhân.
              </div>
            </div>
          </div>
        )}
      </div>

      {briefingOpen && (
        <DailyBriefingModal
          data={dailyBriefingData}
          onClose={() => setBriefingOpen(false)}
        />
      )}

      {tamTruModalOpen && (
        <TamTruExportModal
          workers={workers}
          ktxFilter={filters.ktx !== 'all' ? filters.ktx : undefined}
          onClose={() => setTamTruModalOpen(false)}
        />
      )}

      {baselineModalOpen && (
        <FluctuationBaselineModal
          currentConfig={baselineConfig}
          onClose={() => setBaselineModalOpen(false)}
          onSaved={nextCfg => {
            setBaselineConfig(nextCfg);
            setShowPreBaselineData(false);
            const today = getVNDateString();
            if (nextCfg.baselineDate) {
              const bDate = nextCfg.baselineDate;
              setFlFilter(prev => ({
                ...prev,
                dateFrom: bDate,
                dateTo: today >= bDate ? today : bDate,
              }));
            } else {
              const def = getDefaultDateRange();
              setFlFilter(prev => ({
                ...prev,
                dateFrom: def.from,
                dateTo: def.to,
              }));
            }
          }}
          onPurged={() => {
            fetchFluctuation();
          }}
        />
      )}
    </div>
  );
}
