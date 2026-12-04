'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import QRPortalClient from './QRPortalClient';
import AttendancePortalClient from './AttendancePortalClient';
import CheckoutPortalClient from './CheckoutPortalClient';
import CheckoutApprovalPanel from './CheckoutApprovalPanel';
import BedInspectClient from './BedInspectClient';
import RoomIssueQrPortalTab from './RoomIssueQrPortalTab';
import WorkerPortalQrTab from './WorkerPortalQrTab';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/context/AuthContext';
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

type PortalTab =
  | 'worker_portal'
  | 'attendance'
  | 'registration'
  | 'checkout_approval'
  | 'bed_inspect'
  | 'issue_qr';

const ALL_TABS: readonly PortalTab[] = [
  'worker_portal',
  'attendance',
  'registration',
  'checkout_approval',
  'bed_inspect',
  'issue_qr',
];

const TECHNICIAN_TABS: readonly PortalTab[] = ['issue_qr', 'bed_inspect'];

export default function QRPortalTabsWrapper() {
  const { isAdmin, isTechnician, canWriteBlock } = useAuth();
  const [isMounted, setIsMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<PortalTab>('attendance');
  const [visitedTabs, setVisitedTabs] = useState<Set<PortalTab>>(() => new Set(['attendance']));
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

  // Respect ?tab=... deep links (including legacy ?tab=checkout -> unified checkout_approval with QR box open)
  useEffect(() => {
    setIsMounted(true);
    try {
      const rawTab = new URLSearchParams(window.location.search).get('tab');
      if (rawTab === 'checkout') {
        hasExplicitTabParamRef.current = true;
        setActiveTab('checkout_approval');
        setShowCheckoutQrBox(true);
        setVisitedTabs(prev => {
          const next = new Set(prev);
          next.add('checkout_approval');
          return next;
        });
      } else if (rawTab && (ALL_TABS as readonly string[]).includes(rawTab)) {
        const typed = rawTab as PortalTab;
        hasExplicitTabParamRef.current = true;
        setActiveTab(typed);
        setVisitedTabs(prev => {
          const next = new Set(prev);
          next.add(typed);
          return next;
        });
      }
    } catch {}
  }, []);

  // Ensure Technician lands on an allowed tab ('issue_qr' by default)
  useEffect(() => {
    if (!isMounted) return;
    if (!allowedTabs.includes(activeTab)) {
      const fallback = allowedTabs[0];
      setActiveTab(fallback);
      setVisitedTabs(prev => {
        const next = new Set(prev);
        next.add(fallback);
        return next;
      });
    }
  }, [isMounted, allowedTabs, activeTab]);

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

  const fetchPendingCounts = useCallback(async () => {
    if (isTechnician) {
      setPendingRegistrationCount(0);
      setPendingCheckoutCount(0);
      return;
    }
    try {
      const { data } = await supabase
        .from('worker_registrations')
        .select('id, status, ghi_chu, day, ktx')
        .eq('status', 'pending');

      if (data) {
        let regCount = 0;
        let checkoutCount = 0;
        for (const r of data) {
          if (!(isAdmin || canWriteBlock(r.day, r.ktx))) continue;
          if (r.ghi_chu?.startsWith('[CHECKOUT]')) {
            checkoutCount++;
          } else {
            regCount++;
          }
        }
        setPendingRegistrationCount(regCount);
        setPendingCheckoutCount(checkoutCount);

        // Auto-prioritize a pending approval tab once on initial load if no ?tab= was specified
        if (
          !autoFocusedPendingRef.current &&
          !hasExplicitTabParamRef.current &&
          !userSwitchedTabRef.current
        ) {
          autoFocusedPendingRef.current = true;
          if (regCount > 0) {
            setActiveTab('registration');
            setVisitedTabs(prev => new Set(prev).add('registration'));
          } else if (checkoutCount > 0) {
            setActiveTab('checkout_approval');
            setVisitedTabs(prev => new Set(prev).add('checkout_approval'));
          }
        }
      }
    } catch {
      // non-blocking
    }
  }, [supabase, isAdmin, isTechnician, canWriteBlock]);

  useEffect(() => {
    fetchPendingCounts();
    if (isTechnician) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleFetch = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        fetchPendingCounts();
      }, 450);
    };
    const channel = supabase
      .channel('qr_portal_pending_counts_badge')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'worker_registrations' }, () => {
        scheduleFetch();
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [fetchPendingCounts, isTechnician, supabase]);

  const tabItems = useMemo(() => {
    const full = [
      { id: 'worker_portal' as PortalTab, label: 'Cổng Công Nhân', icon: Smartphone },
      { id: 'attendance' as PortalTab, label: 'QR Điểm Danh', icon: ClipboardList },
      {
        id: 'registration' as PortalTab,
        label: 'Đăng ký cư trú',
        icon: QrCode,
        count: pendingRegistrationCount > 0 ? pendingRegistrationCount : undefined,
        tone: (pendingRegistrationCount > 0 ? 'warning' : 'default') as 'warning' | 'default',
      },
      {
        id: 'checkout_approval' as PortalTab,
        label: 'Check-out',
        icon: UserCheck,
        count: pendingCheckoutCount > 0 ? pendingCheckoutCount : undefined,
        tone: (pendingCheckoutCount > 0 ? 'danger' : 'default') as 'danger' | 'default',
      },
      { id: 'bed_inspect' as PortalTab, label: 'Kiểm Tra Giường', icon: ScanLine },
      { id: 'issue_qr' as PortalTab, label: 'QR Báo Hỏng', icon: Wrench },
    ];
    return isTechnician ? full.filter(t => TECHNICIAN_TABS.includes(t.id)) : full;
  }, [isTechnician, pendingRegistrationCount, pendingCheckoutCount]);

  // Prevent React Hydration Mismatch by rendering matching skeleton until client mount
  if (!isMounted) {
    return (
      <div className="min-h-screen bg-page" suppressHydrationWarning>
        <div className="bg-side border-b border-bdr px-4 md:px-6 py-2.5">
          <div className="flex gap-2 animate-pulse">
            <div className="w-32 h-8 bg-surf/10 rounded" />
            <div className="w-32 h-8 bg-surf/10 rounded" />
            <div className="w-36 h-8 bg-surf/10 rounded" />
            <div className="w-36 h-8 bg-surf/10 rounded" />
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
      {/* Main Nav Header */}
      <header className="bg-side border-b border-bdr sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-2 flex items-center justify-between gap-4 overflow-x-auto">
          <SlidingTabs<PortalTab>
            layoutId="qr-portal-tabs"
            compact
            value={activeTab}
            onChange={handleTabChange}
            tabs={tabItems}
          />
        </div>
      </header>

      {/* Main Tab Content — lazy-mounted on first visit and kept alive for instant switching */}
      <main className="max-w-7xl mx-auto">
        {!isTechnician && visitedTabs.has('worker_portal') && (
          <div className={activeTab === 'worker_portal' ? 'block' : 'hidden'}>
            <WorkerPortalQrTab />
          </div>
        )}
        {!isTechnician && visitedTabs.has('attendance') && (
          <div className={activeTab === 'attendance' ? 'block' : 'hidden'}>
            <AttendancePortalClient />
          </div>
        )}
        {!isTechnician && visitedTabs.has('registration') && (
          <div className={activeTab === 'registration' ? 'block' : 'hidden'}>
            <QRPortalClient onPendingCountChange={setPendingRegistrationCount} />
          </div>
        )}
        {!isTechnician && visitedTabs.has('checkout_approval') && (
          <div className={activeTab === 'checkout_approval' ? 'block' : 'hidden'}>
            {/* Collapsible QR Check-out & Poster Generator (unified with Approval Panel) */}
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
            <CheckoutApprovalPanel onCountChange={setPendingCheckoutCount} />
          </div>
        )}
        {visitedTabs.has('bed_inspect') && (
          <div className={activeTab === 'bed_inspect' ? 'block' : 'hidden'}>
            <BedInspectClient />
          </div>
        )}
        {visitedTabs.has('issue_qr') && (
          <div className={activeTab === 'issue_qr' ? 'block' : 'hidden'}>
            <RoomIssueQrPortalTab />
          </div>
        )}
      </main>
    </div>
  );
}
