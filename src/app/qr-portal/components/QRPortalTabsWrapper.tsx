'use client';

import { fetchAuthoritativeDeletedRegistrationTombstones, isRegistrationTombstoned } from '@/lib/workerDeletionIntegrity';
import { readPages } from '@/lib/verifiedPages';
import { useHubFilter } from '@/lib/useHubView';
import dynamic from 'next/dynamic';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
const QRPortalClient = dynamic(()=>import('./QRPortalClient'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
const AttendancePortalClient = dynamic(()=>import('./AttendancePortalClient'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
const CheckoutPortalClient = dynamic(()=>import('./CheckoutPortalClient'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
const CheckoutApprovalPanel = dynamic(()=>import('./CheckoutApprovalPanel'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
const BedInspectClient = dynamic(()=>import('./BedInspectClient'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
const RoomIssueQrPortalTab = dynamic(()=>import('./RoomIssueQrPortalTab'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
const WorkerPortalQrTab = dynamic(()=>import('./WorkerPortalQrTab'),{loading:()=> <p role="status">Đang tải nội dung…</p>});
import { createClient } from '@/lib/supabase/client';
import { subscribeTableChangesDebounced } from '@/lib/realtimeHub';
import { useAuth } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';
import {
  QrCode,
  ClipboardList,
  UserCheck,
  ScanLine,
  Wrench,
  Smartphone,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { SlidingTabs } from '@/components/ui/MotionPrimitives';

type PortalTab = 'registration' | 'checkout_approval' | 'attendance_inspect' | 'self_service';

const ALL_TABS: readonly PortalTab[] = [
  'registration',
  'checkout_approval',
  'attendance_inspect',
  'self_service',
];

const TECHNICIAN_TABS: readonly PortalTab[] = ['self_service', 'attendance_inspect'];

export default function QRPortalTabsWrapper() {
  const { currentUser, isAdmin, isTechnician, canWriteBlock } = useAuth();
  const { visible } = useHubFilter(currentUser?.id, currentUser?.role === 'super_admin');
  const badgeRevision = useRef(0);
  const { setViewScope } = useOperations();
  const [isMounted, setIsMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<PortalTab>('registration');
  const [attendanceSub, setAttendanceSub] = useState<'attendance' | 'bed_inspect'>('attendance');
  const [selfServiceSub, setSelfServiceSub] = useState<'worker_portal' | 'issue_qr'>('worker_portal');
  const [visitedTabs, setVisitedTabs] = useState<Set<PortalTab>>(() => new Set(['registration']));
  const [pendingRegistrationCount, setPendingRegistrationCount] = useState<number>(0);
  const [pendingCheckoutCount, setPendingCheckoutCount] = useState<number>(0);
  const [showCheckoutQrBox, setShowCheckoutQrBox] = useState<boolean>(false);

  const hasExplicitTabParamRef = useRef(false);
  const userSwitchedTabRef = useRef(false);
  const autoFocusedPendingRef = useRef(false);

  const supabase = useMemo(() => createClient(), []);

  const allowedTabs = useMemo<readonly PortalTab[]>(
    () => (isTechnician ? TECHNICIAN_TABS : ALL_TABS),
    [isTechnician]
  );

  // Respect ?tab=... & ?ktx=... deep links (fully backwards-compatible with all 6 legacy tab keys)
  useEffect(() => {
    setIsMounted(true);
    try {
      const qs = new URLSearchParams(window.location.search);
      const qKtx = qs.get('ktx');
      if (qKtx && qKtx.trim()) {
        setViewScope(qKtx.trim());
      }
      const rawTab = qs.get('tab');
      if (!rawTab) return;

      let mapped: PortalTab | null = null;
      if (rawTab === 'checkout') {
        mapped = 'checkout_approval';
        setShowCheckoutQrBox(true);
      } else if (rawTab === 'checkout_approval' || rawTab === 'registration') {
        mapped = rawTab;
      } else if (rawTab === 'attendance' || rawTab === 'attendance_inspect') {
        mapped = 'attendance_inspect';
        setAttendanceSub('attendance');
      } else if (rawTab === 'bed_inspect') {
        mapped = 'attendance_inspect';
        setAttendanceSub('bed_inspect');
      } else if (rawTab === 'worker_portal' || rawTab === 'self_service') {
        mapped = 'self_service';
        setSelfServiceSub('worker_portal');
      } else if (rawTab === 'issue_qr') {
        mapped = 'self_service';
        setSelfServiceSub('issue_qr');
      }

      if (mapped) {
        hasExplicitTabParamRef.current = true;
        setActiveTab(mapped);
        setVisitedTabs(prev => {
          const next = prev.size === 1 && prev.has("registration") ? new Set<PortalTab>() : new Set(prev);
          next.add(mapped!);
          return next;
        });
      }
    } catch {}
  }, [setViewScope]);

  // Ensure Technician lands on allowed tabs & sub-tabs
  useEffect(() => {
    if (!isMounted) return;
    if (isTechnician) {
      setSelfServiceSub('issue_qr');
      setAttendanceSub('bed_inspect');
    }
    if (!allowedTabs.includes(activeTab)) {
      const fallback = allowedTabs[0];
      setActiveTab(fallback);
      setVisitedTabs(prev => {
        const next = new Set(prev);
        next.add(fallback);
        return next;
      });
    }
  }, [isMounted, isTechnician, allowedTabs, activeTab]);

  const handleTabChange = useCallback((nextTab: PortalTab) => {
    userSwitchedTabRef.current = true;
    setActiveTab(nextTab);
    setVisitedTabs(prev => {
      if (prev.has(nextTab)) return prev;
      const next = new Set(prev);
      next.add(nextTab);
      return next;
    });
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', nextTab);
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  }, []);

  // Mounted panels own their badges. Only read pending keys for unopened panels.
  const hasRegistration = visitedTabs.has('registration');
  const hasCheckout = visitedTabs.has('checkout_approval');
  const [registrationReady, setRegistrationReady] = useState(false);
  const [checkoutReady, setCheckoutReady] = useState(false);
  const updateRegistration = useCallback((count: number) => {
    setPendingRegistrationCount(count);
    setRegistrationReady(true);
  }, []);
  const updateCheckout = useCallback((count: number) => {
    setPendingCheckoutCount(count);
    setCheckoutReady(true);
  }, []);
  useEffect(() => {
    const revisions = [badgeRevision];
    if (!isMounted || isTechnician || (hasRegistration && hasCheckout)) return;
    const refresh = async () => {
      const revision = ++badgeRevision.current;
      try {
        const pending = (checkout: boolean) =>
          readPages<{ id: string; day: string; ktx: string; created_at: string }>((from, to) => {
            const query = supabase.from('worker_registrations')
              .select('id,day,ktx,created_at', { count: 'exact' }).eq('status', 'pending');
            const scoped = checkout ? query.like('ghi_chu', '[CHECKOUT]%')
              : query.or('ghi_chu.is.null,ghi_chu.not.like.[CHECKOUT]%');
            return scoped.order('id').range(from, to);
          }, 100000, row => row.id);
        const [registrations, checkouts, deleted] = await Promise.all([
          hasRegistration ? null : pending(false),
          hasCheckout ? null : pending(true),
          fetchAuthoritativeDeletedRegistrationTombstones(supabase, 48),
        ]);
        if (revision !== badgeRevision.current) return;
        const allowed = (row: { id: string; day: string; ktx: string; created_at: string }) =>
          !isRegistrationTombstoned(row.id, row.created_at, deleted) &&
          (isAdmin || canWriteBlock(row.day, row.ktx));
        if (registrations) updateRegistration(registrations.filter(row => visible(row.ktx) && allowed(row)).length);
        if (checkouts) updateCheckout(checkouts.filter(allowed).length);
      } catch { /* Preserve the last confirmed badge until the next refresh. */ }
    };
    void refresh();
    const unsubscribe = subscribeTableChangesDebounced('worker_registrations', refresh, 450);
    return () => { revisions.forEach(ref => { ref.current++; }); unsubscribe(); };
  }, [isMounted,isTechnician,hasRegistration,hasCheckout,supabase,visible,isAdmin,canWriteBlock,updateCheckout,updateRegistration]);

  useEffect(() => {
    if (!registrationReady || !checkoutReady || isTechnician || hasExplicitTabParamRef.current ||
        userSwitchedTabRef.current || autoFocusedPendingRef.current) return;
    autoFocusedPendingRef.current = true;
    if (!pendingRegistrationCount && pendingCheckoutCount) {
      setActiveTab('checkout_approval');
      setVisitedTabs(prev => new Set(prev).add('checkout_approval'));
    }
  }, [registrationReady,checkoutReady,isTechnician,pendingRegistrationCount,pendingCheckoutCount]);

  const tabItems = useMemo(() => {
    const full = [
      {
        id: 'registration' as PortalTab,
        label: 'Duyệt vào',
        icon: QrCode,
        count: pendingRegistrationCount > 0 ? pendingRegistrationCount : undefined,
        tone: (pendingRegistrationCount > 0 ? 'warning' : 'default') as 'warning' | 'default',
      },
      {
        id: 'checkout_approval' as PortalTab,
        label: 'Duyệt ra',
        icon: UserCheck,
        count: pendingCheckoutCount > 0 ? pendingCheckoutCount : undefined,
        tone: (pendingCheckoutCount > 0 ? 'danger' : 'default') as 'danger' | 'default',
      },
      {
        id: 'attendance_inspect' as PortalTab,
        label: isTechnician ? 'Quét kiểm tra giường' : 'Điểm danh & Giường',
        icon: ClipboardList,
      },
      {
        id: 'self_service' as PortalTab,
        label: isTechnician ? 'QR Báo hỏng phòng' : 'Tự phục vụ & QR',
        icon: Smartphone,
      },
    ];
    return isTechnician ? full.filter(t => TECHNICIAN_TABS.includes(t.id)) : full;
  }, [isTechnician, pendingRegistrationCount, pendingCheckoutCount]);

  if (!isMounted) {
    return (
      <div className="min-h-screen bg-page" suppressHydrationWarning>
        <div className="bg-side border-b border-bdr px-4 md:px-6 py-2.5">
          <div className="flex gap-2 animate-pulse">
            <div className="w-36 h-8 bg-surf/40 rounded" />
            <div className="w-36 h-8 bg-surf/40 rounded" />
            <div className="w-40 h-8 bg-surf/40 rounded" />
            <div className="w-36 h-8 bg-surf/40 rounded" />
          </div>
        </div>
        <div className="p-4 md:p-6 max-w-7xl mx-auto">
          <div className="h-64 bg-surf border border-bdr rounded animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-page text-tx font-sans" suppressHydrationWarning>
      {/* Consolidated 4-Tab Header (né thanh đầu trang di động tự động) */}
      <header className="bg-side/95 backdrop-blur border-b border-bdr mobile-sticky-below-header z-20">
        <div className="max-w-7xl mx-auto px-3 md:px-6 py-2 flex items-center justify-between gap-3 overflow-x-auto scrollbar-thin">
          <SlidingTabs<PortalTab>
            layoutId="qr-portal-tabs"
            compact
            value={activeTab}
            onChange={handleTabChange}
            tabs={tabItems}
          />
        </div>
      </header>

      <main className="max-w-7xl mx-auto">
        {!isTechnician && visitedTabs.has('registration') && (
          <div className={activeTab === 'registration' ? 'block' : 'hidden'}>
            <QRPortalClient onPendingCountChange={updateRegistration} />
          </div>
        )}

        {!isTechnician && visitedTabs.has('checkout_approval') && (
          <div className={activeTab === 'checkout_approval' ? 'block' : 'hidden'}>
            <div className="px-4 md:px-6 pt-4 md:pt-5 max-w-7xl mx-auto">
              <div className="bg-surf border border-bdr rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowCheckoutQrBox(prev => !prev)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-act/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 text-left">
                    <div className="w-8 h-8 rounded-lg tint-wn border border-wn/30 flex items-center justify-center shrink-0">
                      <QrCode size={16} className="text-wn" />
                    </div>
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-tx">
                        Mã QR Check-out &amp; In Poster (theo toàn KTX hoặc từng Dãy)
                      </p>
                      <p className="text-[11px] text-mu">
                        {showCheckoutQrBox
                          ? 'Thu gọn khung mã QR để tập trung duyệt danh sách bên dưới'
                          : 'Bấm để mở mã QR, tải ảnh PNG, sao chép link hoặc in poster dán tại bảng tin'}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-wn shrink-0">
                    <span>{showCheckoutQrBox ? 'Thu gọn' : 'Mở mã QR'}</span>
                    {showCheckoutQrBox ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </span>
                </button>
                {showCheckoutQrBox && (
                  <div className="p-4 pt-1 border-t border-bdr">
                    <CheckoutPortalClient embedded />
                  </div>
                )}
              </div>
            </div>
            <CheckoutApprovalPanel onCountChange={updateCheckout} />
          </div>
        )}

        {visitedTabs.has('attendance_inspect') && (
          <div className={activeTab === 'attendance_inspect' ? 'block' : 'hidden'}>
            {!isTechnician && (
              <div className="px-4 md:px-6 pt-4 flex items-center gap-1.5">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr">
                  <button
                    type="button"
                    onClick={() => setAttendanceSub('attendance')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      attendanceSub === 'attendance' ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    <ClipboardList size={13} />
                    <span>QR Điểm Danh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendanceSub('bed_inspect')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      attendanceSub === 'bed_inspect' ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    <ScanLine size={13} />
                    <span>Quét Kiểm Tra Giường</span>
                  </button>
                </div>
              </div>
            )}
            {attendanceSub === 'attendance' && !isTechnician ? <AttendancePortalClient /> : <BedInspectClient />}
          </div>
        )}

        {visitedTabs.has('self_service') && (
          <div className={activeTab === 'self_service' ? 'block' : 'hidden'}>
            {!isTechnician && (
              <div className="px-4 md:px-6 pt-4 flex items-center gap-1.5">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr">
                  <button
                    type="button"
                    onClick={() => setSelfServiceSub('worker_portal')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      selfServiceSub === 'worker_portal' ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    <Smartphone size={13} />
                    <span>Cổng Tự Phục Vụ CN</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelfServiceSub('issue_qr')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                      selfServiceSub === 'issue_qr' ? 'bg-pri text-white' : 'text-mu hover:text-tx'
                    }`}
                  >
                    <Wrench size={13} />
                    <span>QR Báo Hỏng Phòng</span>
                  </button>
                </div>
              </div>
            )}
            {selfServiceSub === 'worker_portal' && !isTechnician ? <WorkerPortalQrTab /> : <RoomIssueQrPortalTab />}
          </div>
        )}
      </main>
    </div>
  );
}
