'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart2,
  BedDouble,
  Box,
  Building2,
  ClipboardCheck,
  DoorOpen,
  FileWarning,
  LayoutDashboard,
  Plus,
  QrCode,
  UserMinus,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';

interface MobileTabItem {
  id: string;
  label: string;
  href: string;
  matchPrefix: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;
  badge?: number;
  badgeTone?: 'danger' | 'warning';
}

interface QuickActionTile {
  id: string;
  label: string;
  sublabel: string;
  href: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tone: 'blue' | 'ok' | 'wn' | 'dgr';
  badge?: number;
}

export default function MobileBottomNav() {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { currentUser, isTechnician } = useAuth();
  const { pendingQrCount, pendingMaintenanceCount, pendingHandoverCount } = useOperations();
  const [quickOpen, setQuickOpen] = useState(false);

  useEffect(() => {
    setQuickOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!quickOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickOpen]);

  if (!currentUser) return null;

  const leftTabs: MobileTabItem[] = isTechnician
    ? [
        {
          id: 'mb-maint',
          label: 'Bảo trì',
          href: '/facilities?tab=maintenance',
          matchPrefix: '/facilities',
          icon: Wrench,
          badge: pendingMaintenanceCount,
          badgeTone: 'danger',
        },
        {
          id: 'mb-3d',
          label: 'Bản đồ 3D',
          href: '/ktx-3d?mode=maintenance',
          matchPrefix: '/ktx-3d',
          icon: Box,
        },
      ]
    : [
        {
          id: 'mb-home',
          label: 'Tổng quan',
          href: '/',
          matchPrefix: '/',
          icon: LayoutDashboard,
        },
        {
          id: 'mb-workers',
          label: 'Công nhân',
          href: '/worker-management',
          matchPrefix: '/worker-management',
          icon: Users,
        },
      ];

  const rightTabs: MobileTabItem[] = isTechnician
    ? [
        {
          id: 'mb-fac',
          label: 'CSVC',
          href: '/facilities?tab=facilities',
          matchPrefix: '/maintenance',
          icon: Building2,
        },
        {
          id: 'mb-shift',
          label: 'Trực ca',
          href: '/shift-handover',
          matchPrefix: '/shift-handover',
          icon: ClipboardCheck,
          badge: pendingHandoverCount,
          badgeTone: 'warning',
        },
      ]
    : [
        {
          id: 'mb-beds',
          label: 'Phòng',
          href: '/bed-management',
          matchPrefix: '/bed-management',
          icon: BedDouble,
        },
        {
          id: 'mb-shift',
          label: 'Trực ca',
          href: '/shift-handover',
          matchPrefix: '/shift-handover',
          icon: ClipboardCheck,
          badge: pendingHandoverCount,
          badgeTone: 'warning',
        },
      ];

  const quickActions: QuickActionTile[] = isTechnician
    ? [
        {
          id: 'qa-maint',
          label: 'Báo hỏng CSVC',
          sublabel: 'Tạo phiếu bảo trì mới',
          href: '/facilities?tab=maintenance&create=1',
          icon: Wrench,
          tone: 'dgr',
          badge: pendingMaintenanceCount,
        },
        {
          id: 'qa-3d',
          label: 'Mở Bản đồ 3D',
          sublabel: 'Xem trực quan dãy phòng',
          href: '/ktx-3d?mode=maintenance',
          icon: Box,
          tone: 'blue',
        },
        {
          id: 'qa-fac',
          label: 'Tài sản & Phòng',
          sublabel: 'Kiểm kê giường, quạt, ĐH',
          href: '/facilities?tab=facilities',
          icon: Building2,
          tone: 'ok',
        },
        {
          id: 'qa-shift',
          label: 'Ghi Sổ Giao Ca',
          sublabel: 'Bàn giao tình trạng ca trực',
          href: '/shift-handover',
          icon: ClipboardCheck,
          tone: 'wn',
          badge: pendingHandoverCount,
        },
      ]
    : [
        {
          id: 'qa-add-worker',
          label: 'Thêm công nhân',
          sublabel: 'Nhập mới & xếp giường',
          href: '/worker-management?action=add',
          icon: UserPlus,
          tone: 'blue',
        },
        {
          id: 'qa-qr',
          label: 'QR Vào / Ra',
          sublabel: 'Quét & duyệt phiếu chờ',
          href: '/qr-portal',
          icon: QrCode,
          tone: 'wn',
          badge: pendingQrCount,
        },
        {
          id: 'qa-inspect',
          label: 'Kiểm phòng nhanh',
          sublabel: 'Rà soát từng phòng hành lang',
          href: '/?action=inspect',
          icon: DoorOpen,
          tone: 'ok',
        },
        {
          id: 'qa-maint',
          label: 'Báo hỏng CSVC',
          sublabel: 'Gửi phiếu kỹ thuật',
          href: '/facilities?tab=maintenance&create=1',
          icon: Wrench,
          tone: 'dgr',
          badge: pendingMaintenanceCount,
        },
        {
          id: 'qa-nbc',
          label: 'Biên bản NBC',
          sublabel: 'Lập kỷ luật · 274 quy định',
          href: '/shift-handover?tab=security&action=new',
          icon: FileWarning,
          tone: 'wn',
        },
        {
          id: 'qa-checkout',
          label: 'Check-out loạt',
          sublabel: 'Ghi nhận rời KTX',
          href: '/worker-management?action=checkout',
          icon: UserMinus,
          tone: 'dgr',
        },
        {
          id: 'qa-batch-bed',
          label: 'Đón đoàn / Xếp phòng',
          sublabel: 'Phân giường hàng loạt',
          href: '/bed-management?tab=batch',
          icon: BedDouble,
          tone: 'blue',
        },
        {
          id: 'qa-report',
          label: 'Báo cáo Biến động',
          sublabel: 'Thống kê quân số & xuất A4',
          href: '/report-dashboard',
          icon: BarChart2,
          tone: 'ok',
        },
      ];

  const toneIconClass: Record<QuickActionTile['tone'], string> = {
    blue: 'bg-bdg text-lnk border-pri2/35',
    ok: 'bg-okbg text-ok border-ok2/35',
    wn: 'tint-wn text-wn border-wn/35',
    dgr: 'bg-dgrbg text-dgr border-dgr/35',
  };

  const renderTab = (tab: MobileTabItem) => {
    const Icon = tab.icon;
    const isActive =
      tab.matchPrefix === '/'
        ? pathname === '/'
        : pathname.startsWith(tab.matchPrefix);
    const showBadge = typeof tab.badge === 'number' && tab.badge > 0;

    return (
      <Link
        key={tab.id}
        href={tab.href}
        className={`relative flex flex-col items-center justify-center min-h-[48px] gap-0.5 px-1 transition-colors ${
          isActive ? 'text-lnk font-bold' : 'text-mu hover:text-tx font-medium'
        }`}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-b-full bg-pri2"
          />
        )}
        <span className="relative inline-flex items-center justify-center">
          <Icon size={20} strokeWidth={isActive ? 2.3 : 1.85} />
          {showBadge && (
            <span
              className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-mono font-bold tabular-nums text-white flex items-center justify-center ${
                tab.badgeTone === 'danger' ? 'bg-dgr' : 'bg-wn'
              }`}
            >
              {tab.badge! > 99 ? '99+' : tab.badge}
            </span>
          )}
        </span>
        <span className="text-[10.5px] leading-tight tracking-tight truncate max-w-full">
          {tab.label}
        </span>
      </Link>
    );
  };

  return (
    <>
      <nav
        aria-label="Điều hướng nhanh điện thoại"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-side/95 backdrop-blur-md border-t border-bdr shadow-[0_-4px_18px_-6px_var(--sh)] pb-[env(safe-area-inset-bottom,0px)]"
      >
        <div className="grid grid-cols-5 h-[60px] items-center px-1">
          {leftTabs.map(renderTab)}

          {/* Center '+' Quick Action Trigger */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => setQuickOpen(v => !v)}
              aria-label="Mở thao tác nhanh"
              aria-expanded={quickOpen}
              className={`-mt-4 w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer ${
                quickOpen
                  ? 'bg-surf border-2 border-pri2 text-tx rotate-45'
                  : 'btn-glow-primary text-white border-2 border-side'
              }`}
            >
              <Plus size={22} strokeWidth={2.5} />
            </button>
          </div>

          {rightTabs.map(renderTab)}
        </div>
      </nav>

      {/* ── Mobile Quick Action Bottom Sheet ── */}
      {quickOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end modal-backdrop-scrim fade-in"
          onClick={() => setQuickOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Thao tác nhanh"
            className="w-full bg-surf border-t border-bdr2 rounded-t-3xl shadow-2xl sheet-enter-bottom pb-[calc(18px+env(safe-area-inset-bottom,0px))] max-h-[82dvh] flex flex-col overflow-hidden"
          >
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <span className="w-10 h-1 rounded-full bg-bdr3" />
            </div>

            <div className="flex items-center justify-between px-4 py-2.5 border-b border-bdr shrink-0">
              <div>
                <h2 className="text-sm font-extrabold text-tx">Thao tác nhanh hiện trường</h2>
                <p className="text-[11px] text-mu mt-0.5">Chọn tác vụ để xử lý ngay trong 1 chạm</p>
              </div>
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-mu hover:text-tx hover:bg-act cursor-pointer"
                aria-label="Đóng thao tác nhanh"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 grid grid-cols-2 gap-2.5 overflow-y-auto">
              {quickActions.map(action => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      router.push(action.href);
                    }}
                    className="relative min-h-[72px] p-3 rounded-2xl border border-bdr bg-bg/60 hover:bg-act active:scale-[0.98] transition-all text-left flex flex-col justify-between gap-2 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${toneIconClass[action.tone]}`}
                      >
                        <Icon size={17} />
                      </span>
                      {typeof action.badge === 'number' && action.badge > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md bg-dgr text-white text-[10px] font-mono font-bold tabular-nums">
                          {action.badge > 99 ? '99+' : action.badge}
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-tx leading-snug">{action.label}</p>
                      <p className="text-[10.5px] text-mu leading-snug mt-0.5 line-clamp-1">
                        {action.sublabel}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
