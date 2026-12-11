'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { subscribeTablesChanges } from '@/lib/realtimeHub';
import { useAuth } from '@/context/AuthContext';
import {
  fetchMaintenanceTickets,
  getTicketCategoryShortLabel,
  playUrgentAlertChime,
  type MaintenanceTicket,
} from '@/lib/maintenanceTickets';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { fetchShiftHandovers } from '@/lib/shiftHandover';
import {
  calcRemainingRetentionDays,
  DEPARTED_WORKERS_UPDATED_EVENT,
  loadDepartedStore,
} from '@/lib/departedWorkers';
import {
  fetchDisciplines,
  getDefenseDeadlineInfo,
} from '@/lib/disciplineService';
import {
  DEFAULT_OPERATIONAL_POLICY,
  fetchOperationalPolicy,
  loadOperationalPolicy,
  OPERATIONAL_POLICY_UPDATED_EVENT,
  type OperationalPolicy,
} from '@/lib/operationalConfig';

const PUBLIC_PATHS = ['/sign-up-login', '/login', '/register', '/checkout', '/attendance', '/report-issue', '/portal'];
const SOUND_PREF_KEY = 'ktx_urgent_sound_enabled';
const GLOBAL_KTX_SCOPE_KEY = 'ktx_global_scope_v1';

interface OperationsContextValue {
  loading: boolean;
  policy: OperationalPolicy;
  selectedKtxScope: string;
  setSelectedKtxScope: (ktx: string) => void;
  activeTickets: MaintenanceTicket[];
  pendingRegCount: number;
  pendingCheckoutCount: number;
  pendingQrCount: number;
  pendingMaintenanceCount: number;
  pendingHandoverCount: number;
  departedCount: number;
  overdueDefenseCount: number;
  soundEnabled: boolean;
  toggleSound: () => void;
  refreshOperations: () => Promise<void>;
}

const OperationsContext = createContext<OperationsContextValue | null>(null);

/**
 * OperationsProvider — Trung tâm điều phối realtime & bộ đếm vận hành dùng chung toàn hệ thống.
 * Thay thế 5+ luồng truy vấn trùng lặp trước đây ở Sidebar, NotificationCenter (Desktop+Mobile) và các Hub.
 */
export function OperationsProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, isAdmin, isTechnician, canWriteBlock, canAccessMaintenanceBlock, loading: authLoading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const isPublicPath = PUBLIC_PATHS.some(p => pathname?.startsWith(p));
  const shouldRun = !authLoading && Boolean(currentUser) && !isPublicPath;

  const [loading, setLoading] = useState(false);
  const [policy, setPolicy] = useState<OperationalPolicy>(() => loadOperationalPolicy());
  const [selectedKtxScope, setSelectedKtxScopeState] = useState<string>('all');
  const [activeTickets, setActiveTickets] = useState<MaintenanceTicket[]>([]);
  const [pendingRegCount, setPendingRegCount] = useState(0);
  const [pendingCheckoutCount, setPendingCheckoutCount] = useState(0);
  const [pendingHandoverCount, setPendingHandoverCount] = useState(0);
  const [departedCount, setDepartedCount] = useState(0);
  const [overdueDefenseCount, setOverdueDefenseCount] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const initialTicketsLoadedRef = useRef(false);
  const alertedUrgentIdsRef = useRef<Set<string>>(new Set());
  const soundEnabledRef = useRef(true);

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

  const setSelectedKtxScope = useCallback((ktx: string) => {
    const clean = (ktx || 'all').trim() || 'all';
    setSelectedKtxScopeState(clean);
    try {
      localStorage.setItem(GLOBAL_KTX_SCOPE_KEY, clean);
    } catch {}
  }, []);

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

  const loadTicketsAndQr = useCallback(async () => {
    if (!shouldRun) return;
    setLoading(true);
    try {
      const ticketPromise = fetchMaintenanceTickets({ activeOnly: true }).catch(() => ({
        tickets: [] as MaintenanceTicket[],
        tableMissing: true,
      }));

      const qrPromise = isTechnician
        ? Promise.resolve({
            data: null as null | Array<{ id: string; ktx: string; day: string; ghi_chu: string | null }>,
            error: null,
          })
        : supabase
            .from('worker_registrations')
            .select('id, ktx, day, ghi_chu')
            .eq('status', 'pending');

      const [ticketRes, qrRes] = await Promise.all([ticketPromise, qrPromise]);

      // Fix scope bug: strictly enforce block scope for non-admin staff & technicians
      const scopedTickets = ticketRes.tickets.filter(t => {
        if (isAdmin) return true;
        if (isTechnician) return canAccessMaintenanceBlock(t.day, t.ktx);
        return canWriteBlock(t.day, t.ktx);
      });
      setActiveTickets(scopedTickets);

      // Fire urgent maintenance chime & toast ONCE globally (never duplicated across desktop/mobile)
      const urgentOpen = scopedTickets.filter(t => t.priority === 'urgent' && t.status === 'open');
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
                onClick: () => router.push('/facilities?tab=maintenance'),
              },
            }
          );
        }
      } else {
        urgentOpen.forEach(t => alertedUrgentIdsRef.current.add(t.id));
      }
      initialTicketsLoadedRef.current = true;

      if (!isTechnician && !qrRes.error && qrRes.data) {
        let reg = 0;
        let chk = 0;
        for (const r of qrRes.data) {
          if (!isAdmin && !canWriteBlock(r.day, r.ktx)) continue;
          if (r.ghi_chu?.startsWith('[CHECKOUT]')) chk += 1;
          else reg += 1;
        }
        setPendingRegCount(reg);
        setPendingCheckoutCount(chk);
      } else {
        setPendingRegCount(0);
        setPendingCheckoutCount(0);
      }
    } finally {
      setLoading(false);
    }
  }, [shouldRun, isAdmin, isTechnician, canWriteBlock, canAccessMaintenanceBlock, supabase, router]);

  const loadHandovers = useCallback(async () => {
    if (!shouldRun) return;
    try {
      const res = await fetchShiftHandovers(30);
      setPendingHandoverCount(res.data.filter(l => l.status === 'pending_ack').length);
    } catch {
      // non-blocking
    }
  }, [shouldRun]);

  const loadDepartedAndDisciplines = useCallback(async () => {
    if (!shouldRun || isTechnician) {
      setDepartedCount(0);
      setOverdueDefenseCount(0);
      return;
    }
    try {
      const [departedList, discRes] = await Promise.all([
        loadDepartedStore().catch(() => []),
        fetchDisciplines().catch(() => ({ data: [], tableMissing: true })),
      ]);

      const activeDeparted = departedList.filter(
        r => !r.restoredAt && calcRemainingRetentionDays(r.departedAt || r.departedDate) > 0
      ).length;
      setDepartedCount(activeDeparted);

      if (!discRes.tableMissing) {
        const overdue = discRes.data.filter(rec => {
          const info = getDefenseDeadlineInfo(rec);
          return Boolean(info?.isOverdue);
        }).length;
        setOverdueDefenseCount(overdue);
      }
    } catch {
      // non-blocking
    }
  }, [shouldRun, isTechnician]);

  const refreshOperations = useCallback(async () => {
    await Promise.all([loadTicketsAndQr(), loadHandovers(), loadDepartedAndDisciplines()]);
  }, [loadTicketsAndQr, loadHandovers, loadDepartedAndDisciplines]);

  // Reset on logout/public
  useEffect(() => {
    if (!shouldRun) {
      setActiveTickets([]);
      setPendingRegCount(0);
      setPendingCheckoutCount(0);
      setPendingHandoverCount(0);
      setDepartedCount(0);
      setOverdueDefenseCount(0);
      initialTicketsLoadedRef.current = false;
      alertedUrgentIdsRef.current.clear();
      return;
    }

    void refreshOperations();

    let ticketQrTimer: ReturnType<typeof setTimeout> | null = null;
    let handoverTimer: ReturnType<typeof setTimeout> | null = null;
    let discTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleTicketsQr = () => {
      if (ticketQrTimer) clearTimeout(ticketQrTimer);
      ticketQrTimer = setTimeout(() => void loadTicketsAndQr(), 450);
    };
    const scheduleHandovers = () => {
      if (handoverTimer) clearTimeout(handoverTimer);
      handoverTimer = setTimeout(() => void loadHandovers(), 450);
    };
    const scheduleDisc = () => {
      if (discTimer) clearTimeout(discTimer);
      discTimer = setTimeout(() => void loadDepartedAndDisciplines(), 500);
    };

    const watchedPrimary = isTechnician
      ? ['maintenance_tickets']
      : ['maintenance_tickets', 'worker_registrations'];
    const unsubPrimary = subscribeTablesChanges(watchedPrimary, scheduleTicketsQr);
    const unsubHandover = subscribeTablesChanges(['shift_handover_logs'], scheduleHandovers);
    const unsubDisc = isTechnician
      ? () => {}
      : subscribeTablesChanges(['worker_disciplines'], scheduleDisc);

    const onHandoverLocal = () => scheduleHandovers();
    const onDepartedLocal = () => scheduleDisc();
    window.addEventListener('ktx_shift_handover_updated', onHandoverLocal);
    window.addEventListener(DEPARTED_WORKERS_UPDATED_EVENT, onDepartedLocal);

    return () => {
      if (ticketQrTimer) clearTimeout(ticketQrTimer);
      if (handoverTimer) clearTimeout(handoverTimer);
      if (discTimer) clearTimeout(discTimer);
      unsubPrimary();
      unsubHandover();
      unsubDisc();
      window.removeEventListener('ktx_shift_handover_updated', onHandoverLocal);
      window.removeEventListener(DEPARTED_WORKERS_UPDATED_EVENT, onDepartedLocal);
    };
  }, [shouldRun, isTechnician, refreshOperations, loadTicketsAndQr, loadHandovers, loadDepartedAndDisciplines]);

  const value = useMemo<OperationsContextValue>(
    () => ({
      loading,
      policy,
      selectedKtxScope,
      setSelectedKtxScope,
      activeTickets,
      pendingRegCount,
      pendingCheckoutCount,
      pendingQrCount: pendingRegCount + pendingCheckoutCount,
      pendingMaintenanceCount: activeTickets.length,
      pendingHandoverCount,
      departedCount,
      overdueDefenseCount,
      soundEnabled,
      toggleSound,
      refreshOperations,
    }),
    [
      loading,
      policy,
      selectedKtxScope,
      setSelectedKtxScope,
      activeTickets,
      pendingRegCount,
      pendingCheckoutCount,
      pendingHandoverCount,
      departedCount,
      overdueDefenseCount,
      soundEnabled,
      toggleSound,
      refreshOperations,
    ]
  );

  return <OperationsContext.Provider value={value}>{children}</OperationsContext.Provider>;
}

const FALLBACK_OPS: OperationsContextValue = {
  loading: false,
  policy: DEFAULT_OPERATIONAL_POLICY,
  selectedKtxScope: 'all',
  setSelectedKtxScope: () => {},
  activeTickets: [],
  pendingRegCount: 0,
  pendingCheckoutCount: 0,
  pendingQrCount: 0,
  pendingMaintenanceCount: 0,
  pendingHandoverCount: 0,
  departedCount: 0,
  overdueDefenseCount: 0,
  soundEnabled: true,
  toggleSound: () => {},
  refreshOperations: async () => {},
};

export function useOperations(): OperationsContextValue {
  const ctx = useContext(OperationsContext);
  return ctx ?? FALLBACK_OPS;
}
