'use client';

import {useHubFilter} from '@/lib/useHubView';
import React, { createContext, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { subscribeTablesChanges } from '@/lib/realtimeHub';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import {
  fetchMaintenanceTickets,
  getTicketCategoryShortLabel,
  playUrgentAlertChime,
  type MaintenanceTicket,
} from '@/lib/maintenanceTickets';
import {
  buildRoomCapacityMapFromFacilities,
  fetchFacilitiesList,
  formatRoomDisplay,
  type FacilityItem,
  type RoomCapacityMap,
} from '@/lib/facilityCapacity';

import { fetchPendingHandovers, type ShiftHandoverLog } from '@/lib/shiftHandover';
import {

  DEPARTED_WORKERS_UPDATED_EVENT,
  fetchAllDepartedWorkers, syncV3,
  type DepartedWorkerLite,
} from '@/lib/departedWorkers';
import {
  fetchDisciplinesLite,
  getDefenseDeadlineInfo,
  type DisciplineRecord,
} from '@/lib/disciplineService';
import {
  DEFAULT_OPERATIONAL_POLICY,
  fetchOperationalPolicy,
  loadOperationalPolicy,
  OPERATIONAL_POLICY_UPDATED_EVENT,
  type OperationalPolicy,
} from '@/lib/operationalConfig';
import {
  computeScopedOperationalTruth,
  matchesKtxScope,
  type ScopedOperationalTruth,
} from '@/lib/operationalTruth';
import { readPages } from '@/lib/verifiedPages';
import { getAccessibleKtxNames, normKtxText } from '@/lib/blockScope';

const PUBLIC_PATHS = ['/login', '/register', '/checkout', '/attendance', '/report-issue', '/portal'];
const SOUND_PREF_KEY = 'ktx_urgent_sound_enabled';
const GLOBAL_KTX_SCOPE_KEY = 'ktx_global_scope_v1';
export const OPERATIONS_REFRESH_EVENT = 'ktx_operations_refresh';

interface PendingQrRow {
  id: string;
  ktx: string | null;
  day: string | null;
  ghi_chu: string | null;
}

const EMPTY_SCOPED_TRUTH: ScopedOperationalTruth = {
  activeWorkers: [],
  unbeddedWorkers: [],
  overdueTamTruWorkers: [],
  missingIdentityWorkers: [],
  address2025PendingWorkers: [],
  address2025AutoFixable: [],
  departedHoldingBedWorkers: [],
  duplicateCccdGroups: [],
  duplicateMaNvGroups: [],
  overloadedRooms: [],
  mixedGenderRooms: [],
  integrityIssueCount: 0,
};

interface OperationsContextValue {
  loading: boolean;
  syncWarning: string;
  verifiedAt: string;
  policy: OperationalPolicy;
  selectedKtxScope: string;
  setViewScope:(name:string)=>void;
  setSelectedKtxScope: (ktx: string) => void;
  /** Shared physical facilities catalog (deduplicated & realtime-synced) */
  facilitiesList: FacilityItem[];
  /** Authoritative room capacities derived from facilitiesList */
  roomCapacities: RoomCapacityMap;
  /** Shared all discipline records (accessible to current user) */
  allDisciplines: DisciplineRecord[];
  /** Active maintenance tickets scoped to selectedKtxScope */
  activeTickets: MaintenanceTicket[];
  /** Unfiltered active maintenance tickets across all accessible KTXs */
  allActiveTickets: MaintenanceTicket[];
  /** Unfiltered pending QR counts across all accessible KTXs */
  allPendingRegCount: number;
  allPendingCheckoutCount: number;
  /** Scoped operational counts (always synchronized 100% with selectedKtxScope) */
  pendingRegCount: number;
  pendingCheckoutCount: number;
  pendingQrCount: number;
  pendingMaintenanceCount: number;
  pendingHandoverCount: number;
  departedCount: number;
  reviewDepartureCount: number;
  inDepartureScope: (r: DepartedWorkerLite) => boolean;
  refreshDepartures: () => Promise<void>;
  overdueDefenseCount: number;
  scopedWorkerCount: number;
  scopedUnbeddedCount: number;
  scopedOverdueTamTruCount: number;
  scopedIntegrityAlertCount: number;
  scopedTruth: ScopedOperationalTruth;
  /** Scoped operational queues for Unified Action Inbox */
  pendingHandovers: ShiftHandoverLog[];
  overdueDisciplines: DisciplineRecord[];
  /** Global 1-click System Integrity Center modal state */
  integrityModalOpen: boolean;
  openIntegrityCenter: () => void;
  closeIntegrityCenter: () => void;
  /** Global Unified Action Inbox drawer state */
  actionInboxOpen: boolean;
  openActionInbox: () => void;
  closeActionInbox: () => void;
  totalActionInboxCount: number;
  soundEnabled: boolean;
  toggleSound: () => void;
  refreshOperations: () => Promise<void>;
}

const OperationsContext = createContext<OperationsContextValue | null>(null);

/**
 * OperationsProvider — Trung tâm điều phối realtime & Lớp Sự thật Duy nhất toàn hệ thống.
 * Toàn bộ chỉ số (công nhân, chưa giường, QR, sự cố, giao ca, rời đi, kỷ luật, tạm trú, lệch dữ liệu)
 * đều tự động đồng bộ 100% theo phạm vi KTX đang chọn (selectedKtxScope) và sức chứa phòng thực tế.
 */
export function OperationsProvider({ children }: { children: React.ReactNode }) {
  const {
    currentUser,
    isAdmin,
    isTechnician,
    canWriteBlock,
    canAccessMaintenanceBlock,
    loading: authLoading,
    preferences,
    updatePreferences,
  } = useAuth();

  const { workers, loading: workersLoading } = useWorkers();
  const deferredWorkers = useDeferredValue(workers);
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const isPublicPath = PUBLIC_PATHS.some(p => pathname?.startsWith(p));
  const shouldRun = !authLoading && Boolean(currentUser) && currentUser?.role!=='medical' && !isPublicPath;

  const hubView = useHubFilter(currentUser?.id, currentUser?.role === 'super_admin', shouldRun);
  const { visible } = hubView;
  const liveWorkers = useMemo(() => deferredWorkers.filter(w => visible(w.ktx)), [deferredWorkers, visible]);
  const [syncIssues, setSyncIssues] = useState<Record<string, boolean>>({});
  const reportSync = useCallback((source: string, failed: boolean) => {
    setSyncIssues(prev => prev[source] === failed ? prev : { ...prev, [source]: failed });
  }, []);
  const failedSources = Object.keys(syncIssues).filter(key => syncIssues[key]);
  const syncWarning = failedSources.length
    ? 'Chưa xác minh được ' + failedSources.join(', ') + '. Số liệu có thể thiếu hoặc đã cũ.'
    : '';
  const [verifiedAt,setVerifiedAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [policy, setPolicy] = useState<OperationalPolicy>(() => loadOperationalPolicy());
  const [selectedKtxScope, setSelectedKtxScopeState] = useState<string>('all');
  const [facilitiesList, setFacilitiesList] = useState<FacilityItem[]>([]);
  const [rawActiveTickets, setRawActiveTickets] = useState<MaintenanceTicket[]>([]);
  const [rawPendingQrs, setRawPendingQrs] = useState<PendingQrRow[]>([]);
  const [rawPendingHandovers, setRawPendingHandovers] = useState<ShiftHandoverLog[]>([]);
  const [rawActiveDeparted, setRawActiveDeparted] = useState<(DepartedWorkerLite & {needsReview:boolean})[]>([]);
  const [rawAllDisciplines, setRawAllDisciplines] = useState<DisciplineRecord[]>([]);
  const [rawOverdueDisciplines, setRawOverdueDisciplines] = useState<DisciplineRecord[]>([]);
  const [integrityModalOpen, setIntegrityModalOpen] = useState(false);
  const [actionInboxOpen, setActionInboxOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const initialTicketsLoadedRef = useRef(false);
  const alertedUrgentIdsRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(true);
  const hydratedScopeUserRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SOUND_PREF_KEY);
      if (saved === '0') {
        setSoundEnabled(false);
        soundEnabledRef.current = false;
      }
      const savedScope = localStorage.getItem(GLOBAL_KTX_SCOPE_KEY);
      if (savedScope && savedScope.trim()) {
        setSelectedKtxScopeState(savedScope.trim());
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!currentUser?.id) {
      hydratedScopeUserRef.current = null;
      return;
    }
    if (hydratedScopeUserRef.current === currentUser.id) return;
    if (preferences.defaultKtxScope && preferences.defaultKtxScope.trim()) {
      hydratedScopeUserRef.current = currentUser.id;
      const scope = preferences.defaultKtxScope.trim();
      setSelectedKtxScopeState(scope);
      try {
        localStorage.setItem(GLOBAL_KTX_SCOPE_KEY, scope);
      } catch {}
    }
  }, [currentUser?.id, preferences.defaultKtxScope]);

  const setSelectedKtxScope = useCallback(
    (ktx: string) => {
      const clean = (ktx || 'all').trim() || 'all';
      setSelectedKtxScopeState(prev => (prev === clean ? prev : clean));
      if(hubView.preview.length)return;
      if(hubView.prefs.remember)hubView.save({last:clean});
      if(hubView.prefs.primary||hubView.prefs.hidden.length||hubView.prefs.remember)return;
      try {
        localStorage.setItem(GLOBAL_KTX_SCOPE_KEY, clean);
      } catch {}
      if ((preferences.defaultKtxScope || '').trim() !== clean) {
        void updatePreferences({ defaultKtxScope: clean });
      }
    },
    [preferences.defaultKtxScope, updatePreferences,hubView]
  );

  const openIntegrityCenter = useCallback(() => setIntegrityModalOpen(true), []);
  const closeIntegrityCenter = useCallback(() => setIntegrityModalOpen(false), []);
  const openActionInbox = useCallback(() => setActionInboxOpen(true), []);
  const closeActionInbox = useCallback(() => setActionInboxOpen(false), []);

  const toggleSound = useCallback(() => {
    setSoundEnabled(prev => {
      const next = !prev;
      soundEnabledRef.current = next;
      try {
        localStorage.setItem(SOUND_PREF_KEY, next ? '1' : '0');
      } catch {}
      if (next) playUrgentAlertChime();
      return next;
    });
  }, []);

  // Sync unified operational policy
  useEffect(() => {
    if (!shouldRun) return;
    let active = true;
    fetchOperationalPolicy(false)
      .then(p => {
        if (active) setPolicy(p);
      })
      .catch(() => {});

    const onPolicyUpdated = () => setPolicy(loadOperationalPolicy());
    window.addEventListener(OPERATIONAL_POLICY_UPDATED_EVENT, onPolicyUpdated);
    return () => {
      active = false;
      window.removeEventListener(OPERATIONAL_POLICY_UPDATED_EVENT, onPolicyUpdated);
    };
  }, [shouldRun]);

  const primarySequence = useRef({ tickets: 0, qr: 0, loading: 0 });
  const loadTicketsAndQr = useCallback(async (scope: 'both' | 'tickets' | 'qr' = 'both') => {
    if (!shouldRun) return;
    const sequence = primarySequence.current;
    const ticketId = scope !== 'qr' ? ++sequence.tickets : 0;
    const qrId = scope !== 'tickets' ? ++sequence.qr : 0;
    sequence.loading++;
    setLoading(true);
    try {
      const ticketPromise = !ticketId ? null : fetchMaintenanceTickets({ activeOnly: true }).catch(() => ({
        tickets: [] as MaintenanceTicket[],
        tableMissing: true,
      }));

      const qrPromise: Promise<{ data: PendingQrRow[] | null; error: { message?: string } | null }> = isTechnician || !qrId
        ? Promise.resolve({
            data: null,
            error: null,
          })
        : readPages<PendingQrRow>((from, to) => supabase
            .from('worker_registrations')
            .select('id, ktx, day, ghi_chu', { count: 'exact' })
            .eq('status', 'pending').order('id').range(from, to),
            100000, row => row.id)
            .then(data => ({ data, error: null }))
            .catch(() => ({ data: null, error: {message:"Lỗi tải phiếu QR"} }));

      const [ticketRes, qrRes] = await Promise.all([ticketPromise, qrPromise]);
      const currentQr = qrId !== 0 && sequence.qr === qrId;
      if (currentQr) reportSync('phiếu QR', !!qrRes.error);
      if (ticketRes && ticketId === sequence.tickets) {
        reportSync('bảo trì', !!ticketRes.tableMissing);
        if (currentQr && !ticketRes.tableMissing && !qrRes.error) {
          setVerifiedAt(new Date().toLocaleTimeString('vi-VN'));
        }
        // Enforce block scope for non-admin staff & technicians
        const accessibleTickets = ticketRes.tickets.filter(t => {
          if (isAdmin) return true;
          if (isTechnician) return canAccessMaintenanceBlock(t.day, t.ktx);
          return canWriteBlock(t.day, t.ktx);
        });
        if(!ticketRes.tableMissing) setRawActiveTickets(accessibleTickets);

        // Fire urgent maintenance chime & toast ONCE globally
        const urgentOpen = accessibleTickets.filter(t => t.priority === 'urgent' && t.status === 'open');
        if (initialTicketsLoadedRef.current) {
          const newlyArrived = urgentOpen.filter(t => !alertedUrgentIdsRef.current.has(t.id));
          if (newlyArrived.length > 0) {
            newlyArrived.forEach(t => alertedUrgentIdsRef.current.add(t.id));
            const latest = newlyArrived[0];
            if (soundEnabledRef.current) playUrgentAlertChime();
            toast.error(
              `Phiếu KHẨN CẤP mới: ${latest.day} · ${formatRoomDisplay(latest.phong_so)} (${getTicketCategoryShortLabel(latest.category)})`,
              {
                description: latest.description,
                duration: 7000,
                action: {
                  label: 'Xem ngay',
                  onClick: () => router.push('/facilities?tab=maintenance&ticket=' + encodeURIComponent(latest.ticket_code)),
                },
              }
            );
          }
        } else {
          urgentOpen.forEach(t => alertedUrgentIdsRef.current.add(t.id));
        }
        initialTicketsLoadedRef.current = true;
      }
      if (!currentQr) return;
      if (!isTechnician && !qrRes.error && qrRes.data) {
        const accessibleQrs = (qrRes.data as PendingQrRow[]).filter(r => {
          if (isAdmin) return true;
          return canWriteBlock(r.day || '', r.ktx || '');
        });
        setRawPendingQrs(accessibleQrs);
      } else if (isTechnician) {
        setRawPendingQrs([]);
      }
    } finally {
      if (--sequence.loading === 0) setLoading(false);
    }
  }, [shouldRun, isAdmin, isTechnician, canWriteBlock, canAccessMaintenanceBlock, supabase, router, reportSync]);

  const loadHandovers = useCallback(async () => {
    if (!shouldRun) return;
    try {
      const pending = await fetchPendingHandovers();
      reportSync('giao ca', false);
      if (isAdmin) {
        setRawPendingHandovers(pending);
      } else {
        const accessibleKtxNames = getAccessibleKtxNames(currentUser?.assignedBlocks, isAdmin);
        const assignedKtxs = accessibleKtxNames
          ? new Set(accessibleKtxNames.map(k => normKtxText(k)).filter(Boolean))
          : null;
        const scoped = pending.filter(h => {
          const scope = normKtxText(h.ktx_scope);
          if (!scope || scope === 'all') return true;
          if (!assignedKtxs || assignedKtxs.size === 0) return true;
          return assignedKtxs.has(scope);
        });
        setRawPendingHandovers(scoped);
      }
    } catch {
      reportSync('giao ca', true);
    }
  }, [shouldRun, isAdmin, currentUser?.assignedBlocks, reportSync]);

  const loadFacilities = useCallback(async (force = false) => {
    if (!shouldRun) return;
    try {
      const facs = await fetchFacilitiesList(force, true);
      reportSync('phòng', false);
      setFacilitiesList(facs);
    } catch {
      reportSync('phòng', true);
    }
  }, [shouldRun, reportSync]);

  const departureRequest = useRef(0);
  const loadDeparted = useCallback(async () => {
    const request = ++departureRequest.current;
    if (workersLoading) return;
    if (!shouldRun || isTechnician) {
      setRawActiveDeparted([]);
      return;
    }
    try {
      const rows = await fetchAllDepartedWorkers(workers, 'count');
      if (request !== departureRequest.current) return;
      setRawActiveDeparted(rows.map(({id,ktx,day,departedAt,departedDate,source,reviewed}) =>
        ({id,ktx,day,departedAt,departedDate,needsReview:source === 'stay_history' && !reviewed})));
      reportSync('điều chuyển', false);
    } catch {
      if (request === departureRequest.current) reportSync('điều chuyển', true);
    }
  }, [shouldRun, isTechnician, workers, workersLoading, reportSync]);

  const loadDisciplines = useCallback(async () => {
    if (!shouldRun || isTechnician) {
      setRawAllDisciplines([]);
      setRawOverdueDisciplines([]);
      return;
    }
    try {
      const discRes = await fetchDisciplinesLite().catch(() => ({
        data: [] as DisciplineRecord[],
        tableMissing: true,
      }));
      reportSync('kỷ luật', discRes.tableMissing);
      if (!discRes.tableMissing) {
        const accessibleDisc = discRes.data.filter(rec => {
          if (!isAdmin && rec.day && !canWriteBlock(rec.day, rec.ktx || '')) {
            return false;
          }
          return true;
        });
        setRawAllDisciplines(accessibleDisc);
        const overdue = accessibleDisc.filter(rec => {
          const info = getDefenseDeadlineInfo(rec, policy.defenseDeadlineDays);
          return Boolean(info?.isOverdue);
        });
        setRawOverdueDisciplines(overdue);
      }
    } catch {
      reportSync('kỷ luật', true);
    }
  }, [shouldRun, isTechnician, isAdmin, canWriteBlock, policy.defenseDeadlineDays, reportSync]);

  const refreshInflightRef = useRef<Promise<void> | null>(null);
  const lastRefreshAtRef = useRef<number>(0);

  const refreshOperations = useCallback(async () => {
    if (refreshInflightRef.current) return refreshInflightRef.current;
    const now = Date.now();
    if (now - lastRefreshAtRef.current < 2_500) return;
    lastRefreshAtRef.current = now;
    const task = Promise.all([
      loadTicketsAndQr(),
      loadHandovers(),
      loadDeparted(),
      loadDisciplines(),
      loadFacilities(false),
    ]).then(() => undefined);
    refreshInflightRef.current = task;
    try {
      await task;
    } finally {
      if (refreshInflightRef.current === task) refreshInflightRef.current = null;
    }
  }, [loadTicketsAndQr, loadHandovers, loadDeparted, loadDisciplines, loadFacilities]);

  // Keep latest loaders in refs so realtime subscriptions never tear down on profile/callback churn
  const loadersRef = useRef({
    refreshOperations,
    loadTicketsAndQr,
    loadHandovers,
    loadDeparted,
    loadDisciplines,
    loadFacilities,
  });
  loadersRef.current = {
    refreshOperations,
    loadTicketsAndQr,
    loadHandovers,
    loadDeparted,
    loadDisciplines,
    loadFacilities,
  };

  const lastWorkers = useRef(workersLoading ? null : workers);
  useEffect(() => {
    if (workersLoading) { lastWorkers.current = null; return; }
    if (lastWorkers.current === workers) return;
    lastWorkers.current = workers;
    const timer = setTimeout(() => void loadersRef.current.loadDeparted(), 400);
    return () => clearTimeout(timer);
  }, [workers, workersLoading]);

  // Reset on logout/public + visibility-aware realtime subscriptions
  useEffect(() => {
    if (!shouldRun) {
      departureRequest.current++;
      setFacilitiesList([]);
      setVerifiedAt('');
      setSyncIssues({});
      setRawActiveTickets([]);
      setRawPendingQrs([]);
      setRawPendingHandovers([]);
      setRawActiveDeparted([]);
      setRawAllDisciplines([]);
      setRawOverdueDisciplines([]);
      setIntegrityModalOpen(false);
      initialTicketsLoadedRef.current = false;
      alertedUrgentIdsRef.current.clear();
      lastRefreshAtRef.current = 0;
      return;
    }

    const sequence = primarySequence.current;
    refreshInflightRef.current = null;
    lastRefreshAtRef.current = 0;
    void loadersRef.current.refreshOperations();

    let ticketQrTimer: ReturnType<typeof setTimeout> | null = null;
    let handoverTimer: ReturnType<typeof setTimeout> | null = null;
    let departedTimer: ReturnType<typeof setTimeout> | null = null;
    let discTimer: ReturnType<typeof setTimeout> | null = null;
    let facilitiesTimer: ReturnType<typeof setTimeout> | null = null;
    const dirtyWhileHidden = {
      ticketsQr: false,
      handovers: false,
      departed: false,
      disc: false,
      facilities: false,
    };

    const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const changed = new Set<string>();
    const flushPrimary = () => {
      ticketQrTimer = null;
      if (!changed.size) return;
      if (isHidden()) {
        dirtyWhileHidden.ticketsQr = true;
        return;
      }
      const scope = changed.size > 1 ? 'both' : changed.has('maintenance_tickets') ? 'tickets' : 'qr';
      changed.clear();
      void loadersRef.current.loadTicketsAndQr(scope);
    };
    const scheduleTicketsQr = (table: string) => {
      changed.add(table);
      if (isHidden()) {
        dirtyWhileHidden.ticketsQr = true;
        return;
      }
      if (ticketQrTimer) clearTimeout(ticketQrTimer);
      ticketQrTimer = setTimeout(flushPrimary, 800);
    };
    const scheduleHandovers = () => {
      if (isHidden()) {
        dirtyWhileHidden.handovers = true;
        return;
      }
      if (handoverTimer) clearTimeout(handoverTimer);
      handoverTimer = setTimeout(() => void loadersRef.current.loadHandovers(), 900);
    };
    const scheduleDeparted = () => {
      if (isHidden()) {
        dirtyWhileHidden.departed = true;
        return;
      }
      if (departedTimer) clearTimeout(departedTimer);
      departedTimer = setTimeout(() => void loadersRef.current.loadDeparted(), 900);
    };
    const scheduleDisc = () => {
      if (isHidden()) {
        dirtyWhileHidden.disc = true;
        return;
      }
      if (discTimer) clearTimeout(discTimer);
      discTimer = setTimeout(() => void loadersRef.current.loadDisciplines(), 900);
    };
    const scheduleFacilities = () => {
      if (isHidden()) {
        dirtyWhileHidden.facilities = true;
        return;
      }
      if (facilitiesTimer) clearTimeout(facilitiesTimer);
      facilitiesTimer = setTimeout(() => void loadersRef.current.loadFacilities(true), 700);
    };

    let hiddenAt = 0;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 60_000 && !isTechnician) {
        dirtyWhileHidden.departed = false;
        window.dispatchEvent(new CustomEvent(DEPARTED_WORKERS_UPDATED_EVENT));
      }
      hiddenAt = 0;
      if (dirtyWhileHidden.ticketsQr) {
        dirtyWhileHidden.ticketsQr = false;
        if (ticketQrTimer) clearTimeout(ticketQrTimer);
        flushPrimary();
      }
      if (dirtyWhileHidden.handovers) {
        dirtyWhileHidden.handovers = false;
        void loadersRef.current.loadHandovers();
      }
      if (dirtyWhileHidden.departed) {
        dirtyWhileHidden.departed = false;
        void loadersRef.current.loadDeparted();
      }
      if (dirtyWhileHidden.disc) {
        dirtyWhileHidden.disc = false;
        void loadersRef.current.loadDisciplines();
      }
      if (dirtyWhileHidden.facilities) {
        dirtyWhileHidden.facilities = false;
        void loadersRef.current.loadFacilities(true);
      }
    };

    const watchedPrimary = isTechnician
      ? ['maintenance_tickets']
      : ['maintenance_tickets', 'worker_registrations'];
    const unsubPrimary = subscribeTablesChanges(watchedPrimary, scheduleTicketsQr);
    const unsubHandover = subscribeTablesChanges(['shift_handover_logs'], scheduleHandovers);
    const unsubFacilities = subscribeTablesChanges(['facilities'], scheduleFacilities);
    const unsubDisc = isTechnician
      ? () => {}
      : subscribeTablesChanges(['worker_disciplines'], scheduleDisc);
    const unsubDeparted = isTechnician
      ? () => {}
      : subscribeTablesChanges(syncV3 ? ['departed_workers','ktx_sync_revision'] : ['departed_workers'], scheduleDeparted);

    const onHandoverLocal = () => scheduleHandovers();
    const onDepartedLocal = () => scheduleDeparted();
    const onFacilitiesLocal = () => scheduleFacilities();
    const onGlobalOpsRefresh = () => {
      lastRefreshAtRef.current = 0;
      void loadersRef.current.refreshOperations();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('ktx_shift_handover_updated', onHandoverLocal);
    window.addEventListener(DEPARTED_WORKERS_UPDATED_EVENT, onDepartedLocal);
    window.addEventListener('ktx_facilities_updated', onFacilitiesLocal);
    window.addEventListener(OPERATIONS_REFRESH_EVENT, onGlobalOpsRefresh);

    return () => {
      sequence.tickets++;
      sequence.qr++;
      if (ticketQrTimer) clearTimeout(ticketQrTimer);
      if (handoverTimer) clearTimeout(handoverTimer);
      if (departedTimer) clearTimeout(departedTimer);
      if (discTimer) clearTimeout(discTimer);
      if (facilitiesTimer) clearTimeout(facilitiesTimer);
      unsubPrimary();
      unsubHandover();
      unsubFacilities();
      unsubDisc();
      unsubDeparted();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('ktx_shift_handover_updated', onHandoverLocal);
      window.removeEventListener(DEPARTED_WORKERS_UPDATED_EVENT, onDepartedLocal);
      window.removeEventListener('ktx_facilities_updated', onFacilitiesLocal);
      window.removeEventListener(OPERATIONS_REFRESH_EVENT, onGlobalOpsRefresh);
    };
  }, [shouldRun, isTechnician, currentUser?.id]);

  // ── Reactive KTX-scoped derivations (instant 0ms switch, 100% consistent) ──
  const roomCapacities = useMemo<RoomCapacityMap>(
    () => buildRoomCapacityMapFromFacilities(facilitiesList),
    [facilitiesList]
  );

  const liveTickets = useMemo(() => rawActiveTickets.filter(t => visible(t.ktx)), [rawActiveTickets, visible]);
  const activeTickets = useMemo(
    () =>
      liveTickets.filter(t =>
        matchesKtxScope(t.ktx, selectedKtxScope, { treatEmptyAsGlobal: true })
      ),
    [liveTickets, selectedKtxScope]
  );

  const { pendingRegCount, pendingCheckoutCount, allPendingRegCount, allPendingCheckoutCount } = useMemo(() => {
    let reg = 0;
    let chk = 0;
    let allReg = 0;
    let allChk = 0;
    for (const r of rawPendingQrs) {
      if (!visible(r.ktx)) continue;
      const isChk = Boolean(r.ghi_chu?.startsWith('[CHECKOUT]'));
      if (isChk) allChk += 1;
      else allReg += 1;
      if (!matchesKtxScope(r.ktx, selectedKtxScope, { treatEmptyAsGlobal: true })) continue;
      if (isChk) chk += 1;
      else reg += 1;
    }
    return {
      pendingRegCount: reg,
      pendingCheckoutCount: chk,
      allPendingRegCount: allReg,
      allPendingCheckoutCount: allChk,
    };
  }, [rawPendingQrs, selectedKtxScope, visible]);

  const pendingHandovers = useMemo(
    () =>
      rawPendingHandovers.filter(h =>
        visible(h.ktx_scope) && matchesKtxScope(h.ktx_scope, selectedKtxScope, { treatEmptyAsGlobal: true })
      ),
    [rawPendingHandovers, selectedKtxScope, visible]
  );
  const pendingHandoverCount = pendingHandovers.length;

  const inDepartureScope = useCallback((r: DepartedWorkerLite) =>
    visible(r.ktx) && matchesKtxScope(r.ktx, selectedKtxScope) &&
    (isAdmin || !r.day || canWriteBlock(r.day, r.ktx)),
    [visible, selectedKtxScope, isAdmin, canWriteBlock]);
  const reviewDepartureCount = useMemo(() => rawActiveDeparted.filter(r => r.needsReview && inDepartureScope(r)).length, [rawActiveDeparted, inDepartureScope]);
  const departedCount = useMemo(
    () => rawActiveDeparted.filter(inDepartureScope).length,
    [rawActiveDeparted, inDepartureScope]
  );

  const overdueDisciplines = useMemo(
    () =>
      rawOverdueDisciplines.filter(rec =>
        visible(rec.ktx) && matchesKtxScope(rec.ktx, selectedKtxScope, { treatEmptyAsGlobal: true })
      ),
    [rawOverdueDisciplines, selectedKtxScope, visible]
  );
  const overdueDefenseCount = overdueDisciplines.length;

  const scopedTruth = useMemo<ScopedOperationalTruth>(() => {
    if (!shouldRun || isTechnician) return EMPTY_SCOPED_TRUTH;
    return computeScopedOperationalTruth({
      workers: liveWorkers,
      selectedKtx: selectedKtxScope,
      policy,
      capacities: roomCapacities,
      isAdmin,
      canWriteBlock,
    });
  }, [shouldRun, isTechnician, liveWorkers, selectedKtxScope, policy, roomCapacities, isAdmin, canWriteBlock]);

  const urgentTicketsCount = useMemo(
    () => activeTickets.filter(t => t.priority === 'urgent' && t.status === 'open').length,
    [activeTickets]
  );

  const totalActionInboxCount =
    pendingRegCount +
    pendingCheckoutCount +
    urgentTicketsCount +
    pendingHandoverCount +
    overdueDefenseCount;

  const value = useMemo<OperationsContextValue>(
    () => ({
      loading, syncWarning, verifiedAt,
      policy,
      selectedKtxScope,
      setSelectedKtxScope,
      setViewScope:setSelectedKtxScopeState,
      facilitiesList,
      roomCapacities,
      allDisciplines: rawAllDisciplines,
      activeTickets,
      allActiveTickets: liveTickets,
      allPendingRegCount,
      allPendingCheckoutCount,
      pendingRegCount,
      pendingCheckoutCount,
      pendingQrCount: pendingRegCount + pendingCheckoutCount,
      pendingMaintenanceCount: activeTickets.length,
      pendingHandoverCount,
      inDepartureScope, refreshDepartures: loadDeparted,
      departedCount, reviewDepartureCount,
      overdueDefenseCount,
      scopedWorkerCount: scopedTruth.activeWorkers.length,
      scopedUnbeddedCount: scopedTruth.unbeddedWorkers.length,
      scopedOverdueTamTruCount: scopedTruth.overdueTamTruWorkers.length,
      scopedIntegrityAlertCount: scopedTruth.integrityIssueCount,
      scopedTruth,
      pendingHandovers,
      overdueDisciplines,
      integrityModalOpen,
      openIntegrityCenter,
      closeIntegrityCenter,
      actionInboxOpen,
      openActionInbox,
      closeActionInbox,
      totalActionInboxCount,
      soundEnabled,
      toggleSound,
      refreshOperations,
    }),
    [
      loading, syncWarning, verifiedAt,
      policy,
      selectedKtxScope,
      setSelectedKtxScope,
      facilitiesList,
      roomCapacities,
      rawAllDisciplines,
      activeTickets,
      liveTickets,
      allPendingRegCount,
      allPendingCheckoutCount,
      pendingRegCount,
      pendingCheckoutCount,
      pendingHandoverCount,
      inDepartureScope, loadDeparted,
      departedCount, reviewDepartureCount,
      overdueDefenseCount,
      scopedTruth,
      pendingHandovers,
      overdueDisciplines,
      integrityModalOpen,
      openIntegrityCenter,
      closeIntegrityCenter,
      actionInboxOpen,
      openActionInbox,
      closeActionInbox,
      totalActionInboxCount,
      soundEnabled,
      toggleSound,
      refreshOperations,
    ]
  );

  return <OperationsContext.Provider value={value}>{children}</OperationsContext.Provider>;
}

const FALLBACK_OPS: OperationsContextValue = {
  loading: false, syncWarning:'', verifiedAt:'',
  policy: DEFAULT_OPERATIONAL_POLICY,
  selectedKtxScope: 'all',
  setViewScope:()=>{},
  setSelectedKtxScope: () => {},
  facilitiesList: [],
  roomCapacities: {},
  allDisciplines: [],
  activeTickets: [],
  allActiveTickets: [],
  allPendingRegCount: 0,
  allPendingCheckoutCount: 0,
  pendingRegCount: 0,
  pendingCheckoutCount: 0,
  pendingQrCount: 0,
  pendingMaintenanceCount: 0,
  pendingHandoverCount: 0,
  departedCount: 0, reviewDepartureCount: 0, inDepartureScope: () => false, refreshDepartures: async () => {},
  overdueDefenseCount: 0,
  scopedWorkerCount: 0,
  scopedUnbeddedCount: 0,
  scopedOverdueTamTruCount: 0,
  scopedIntegrityAlertCount: 0,
  scopedTruth: EMPTY_SCOPED_TRUTH,
  pendingHandovers: [],
  overdueDisciplines: [],
  integrityModalOpen: false,
  openIntegrityCenter: () => {},
  closeIntegrityCenter: () => {},
  actionInboxOpen: false,
  openActionInbox: () => {},
  closeActionInbox: () => {},
  totalActionInboxCount: 0,
  soundEnabled: true,
  toggleSound: () => {},
  refreshOperations: async () => {},
};

export function useOperations(): OperationsContextValue {
  const ctx = useContext(OperationsContext);
  return ctx ?? FALLBACK_OPS;
}
