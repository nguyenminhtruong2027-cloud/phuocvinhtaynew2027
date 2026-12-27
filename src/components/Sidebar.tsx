'use client';
import {useHubView} from '@/lib/useHubView';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard, Users, ChevronLeft, ChevronRight, ChevronDown, LogOut, BarChart2,
  ClipboardCheck, UserCog, RefreshCw, Building2, QrCode, Menu, X, BedDouble, ShieldCheck, Search, ArrowRightLeft,
  Pin, Clock, User, Trash2, Check, Inbox,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { getUniqueKTX, compareKtxNames } from '@/data/workers';
import { getAccessibleKtxNames, normKtxText } from '@/lib/blockScope';
import { useKtxStructure } from '@/lib/ktxStructure';
import { getKtxAccentToken, resolveKtxZoneMeta, useKtxZones } from '@/lib/ktxZones';
import { isActiveResident, isAllKtxScope, matchesKtxScope } from '@/lib/operationalTruth';
import ThemeSwitcher from '@/components/ui/ThemeSwitcher';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { openCommandPalette } from '@/components/ui/CommandPalette';
import NotificationCenter from '@/components/NotificationCenter';
import PWAInstallButton from '@/components/PWAInstallButton';

type NavGroupKey = 'executive' | 'residents' | 'operations' | 'admin';

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
  adminOnly?: boolean;
  dynamicBadge?: boolean;
  group: NavGroupKey;
}

const NAV_GROUPS: Array<{ key: NavGroupKey; label: string }> = [
  { key: 'executive', label: 'Điều hành' },
  { key: 'residents', label: 'Nhân sự & Lưu trú' },
  { key: 'operations', label: 'Cơ sở & Vận hành' },
  { key: 'admin', label: 'Quản trị hệ thống' },
];

const NAV_ITEMS: NavItem[] = [
  { id: 'nav-dashboard', label: 'Tổng Quan', href: '/', icon: LayoutDashboard, group: 'executive' },
  { id: 'nav-report', label: 'Báo Cáo Biến Động', href: '/report-dashboard', icon: BarChart2, group: 'executive' },
  { id: 'nav-workers', label: 'Quản Lý Công Nhân', href: '/worker-management', icon: Users, dynamicBadge: true, group: 'residents' },
  { id: 'nav-departures', label: 'Điều Chuyển · Nghỉ Việc', href: '/departures', icon: ArrowRightLeft, group: 'residents' },
  { id: 'nav-beds', label: 'Phòng & Giường', href: '/bed-management', icon: BedDouble, group: 'residents' },
  { id: 'nav-qr', label: 'QR Vào / Ra', href: '/qr-portal', icon: QrCode, group: 'residents' },
  { id: 'nav-facilities', label: 'Cơ Sở & Bảo Trì', href: '/facilities', icon: Building2, group: 'operations' },
  { id: 'nav-shift-handover', label: 'Trực Ca & An Ninh', href: '/shift-handover', icon: ClipboardCheck, group: 'operations' },
  { id: 'nav-user-mgmt', label: 'Quản Trị Hệ Thống', href: '/user-management', icon: UserCog, adminOnly: true, group: 'admin' },
];

const TECHNICIAN_NAV_IDS = new Set(['nav-facilities', 'nav-shift-handover']);

const SidebarNavLink = React.memo(function SidebarNavLink({
  item,
  pathname,
  collapsed,
  workerCount,
  departedCount = 0,
  unbeddedCount = 0,
  pendingQrCount = 0,
  pendingMaintenanceCount = 0,
  pendingHandoverCount = 0,
  isMobile = false,
  onMobileClose,
}: {
  item: NavItem;
  pathname: string | null;
  collapsed: boolean;
  workerCount: number;
  departedCount?: number;
  unbeddedCount?: number;
  pendingQrCount?: number;
  pendingMaintenanceCount?: number;
  pendingHandoverCount?: number;
  isMobile?: boolean;
  onMobileClose?: () => void;
}) {
  const IconComponent = item.icon;
  const isActive = pathname === item.href;
  const isDeparturesCount = item.id === 'nav-departures' && departedCount > 0;
  const isBedsPending = item.id === 'nav-beds' && unbeddedCount > 0;
  const isQrPending = item.id === 'nav-qr' && pendingQrCount > 0;
  const isMaintPending = item.id === 'nav-facilities' && pendingMaintenanceCount > 0;
  const isHandoverPending = item.id === 'nav-shift-handover' && pendingHandoverCount > 0;
  const badge = item.dynamicBadge
    ? workerCount
    : isDeparturesCount
    ? departedCount
    : isBedsPending
    ? unbeddedCount
    : isQrPending
    ? pendingQrCount
    : isMaintPending
    ? pendingMaintenanceCount
    : isHandoverPending
    ? pendingHandoverCount
    : undefined;

  if (isMobile) {
    return (
      <Link
        href={isDeparturesCount ? '/departures?reason=review' : item.href}
        onClick={onMobileClose}
        className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl transition-colors duration-120 ${
          isActive
            ? 'bg-act text-tx font-bold border border-bdr2'
            : 'text-nav hover:bg-act/60 hover:text-tx border border-transparent'
        }`}
      >
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
          isActive ? 'craft-icon-blue' : 'bg-surf/70 border border-bdr text-ic'
        }`}>
          <IconComponent size={16} strokeWidth={isActive ? 2.2 : 1.9} />
        </span>
        <span className="text-[13.5px] flex-1 truncate">{item.label}</span>
        {badge !== undefined && badge > 0 && (
          <span
            className={`text-[11px] rounded-md px-1.5 py-0.5 font-bold font-mono font-tabular ${
              isBedsPending || isQrPending || isHandoverPending
                ? 'tint-wn text-wn border border-wn/35'
                : isMaintPending
                ? 'tint-dgr text-dgr border border-dgr/35'
                : isActive
                ? 'bg-pri text-primary-foreground'
                : 'bg-surf text-mu border border-bdr'
            }`}
          >
            {badge}
          </span>
        )}
      </Link>
    );
  }

  return (
    <Link
      href={isDeparturesCount ? '/departures?reason=review' : item.href}
      aria-current={isActive ? 'page' : undefined}
      title={collapsed ? item.label : undefined}
      className={`group relative flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors duration-120 ${
        isActive
          ? 'text-tx font-semibold'
          : 'text-nav hover:text-tx'
      }`}
    >
      {isActive ? (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-xl bg-act border border-bdr2"
          style={{ boxShadow: 'inset 0 1px 0 var(--specular)' }}
        />
      ) : (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-xl bg-act/0 group-hover:bg-act/55 transition-colors duration-120"
        />
      )}

      {isActive && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-1/2 -translate-y-1/2 h-4 w-[3px] rounded-r-full z-10 bg-pri2"
        />
      )}

      <span
        className={`relative z-10 w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors duration-120 ${
          isActive ? 'text-lnk bg-bdg/80' : 'text-ic group-hover:text-tx'
        }`}
      >
        <IconComponent size={15} strokeWidth={isActive ? 2.2 : 1.9} />
      </span>

      {!collapsed && (
        <span className="relative z-10 flex-1 min-w-0 leading-snug whitespace-normal">
          {item.label}
        </span>
      )}
      {!collapsed && badge !== undefined && badge > 0 && (
        <span
          className={`relative z-10 text-[10.5px] rounded-md px-1.5 py-0.5 font-mono font-tabular font-bold ${
            isBedsPending || isQrPending || isHandoverPending
              ? 'tint-wn text-wn border border-wn/35'
              : isMaintPending
              ? 'tint-dgr text-dgr border border-dgr/35'
              : 'bg-bdg/90 text-lnk border border-bdr2'
          }`}
          title={
            isBedsPending
              ? `${badge} công nhân chưa được xếp giường`
              : isQrPending
              ? `${badge} hồ sơ QR chờ duyệt`
              : isMaintPending
              ? `${badge} phiếu báo hỏng đang mở`
              : isHandoverPending
              ? `${badge} biên bản giao ca chờ ký nhận`
              : undefined
          }
        >
          {badge}
        </span>
      )}
      {collapsed && badge !== undefined && badge > 0 && (
        <span
          className={`absolute top-1.5 right-1.5 z-10 w-1.5 h-1.5 rounded-full ${
            isBedsPending || isQrPending || isHandoverPending ? 'bg-wn' : isMaintPending ? 'bg-dgr' : 'bg-pri2'
          }`}
        />
      )}
    </Link>
  );
});

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem('ktx-ui-menu') === 'compact'); } catch {}
  }, []);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileKtxOpen, setMobileKtxOpen] = useState(false);
  const [mobileDockOpen, setMobileDockOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { currentUser, isAdmin, isTechnician, signOut } = useAuth();
  const { workers: allWorkers, workerCount, refreshWorkers, refreshing } = useWorkers();
  const {
    reviewDepartureCount: departedCount,
    pendingQrCount,
    pendingMaintenanceCount,
    pendingHandoverCount,
    scopedWorkerCount,
    scopedUnbeddedCount,
    scopedIntegrityAlertCount,
    openIntegrityCenter,
    openActionInbox,
    totalActionInboxCount,
    selectedKtxScope,
    setSelectedKtxScope,
  } = useOperations();
  const {
    pinnedItems,
    recentItems,
    openItem360,
    unpinByKey,
    clearRecent,
  } = useWorkspace();

  const { zones: ktxZones } = useKtxZones();
  const { ktxNames: structureKtxNames } = useKtxStructure();

  const accessibleKtxNames = React.useMemo(
    () => getAccessibleKtxNames(currentUser?.assignedBlocks, isAdmin),
    [currentUser?.assignedBlocks, isAdmin]
  );

  const hub=useHubView(currentUser?.id,currentUser?.role==='super_admin');
  const catalog = React.useMemo(() => {
    const map = new Map<string, string>();
    const add = (name?: string) => {
      const clean = (name || '').trim();
      if (!clean) return;
      const key = normKtxText(clean);
      if (!map.has(key)) map.set(key, clean);
    };
    ktxZones.forEach(z => {
      if (z.status !== 'archived') add(z.name);
    });
    structureKtxNames.forEach(add);
    getUniqueKTX(allWorkers || []).forEach(add);
    if (accessibleKtxNames) accessibleKtxNames.forEach(add);

    let list = Array.from(map.values()).sort(compareKtxNames);
    if (accessibleKtxNames && accessibleKtxNames.length > 0) {
      const allowedKeys = new Set(accessibleKtxNames.map(normKtxText));
      const filtered = list.filter(k => allowedKeys.has(normKtxText(k)));
      list = filtered;
    }
    return hub.options(list,ktxZones);
  }, [hub,ktxZones, structureKtxNames, allWorkers, accessibleKtxNames]);

  const ktxOptions=catalog.shown;
  const isSingleCampusLocked = Boolean(
    (catalog.all.length===1||ktxOptions.length===1&&hub.prefs.hidden.length>0)
  );

  const effectiveKtxScope =
    isSingleCampusLocked && ktxOptions[0]
      ? ktxOptions[0]
      : selectedKtxScope !== 'all' && ktxOptions.length > 0 && !ktxOptions.includes(selectedKtxScope)
        ? 'all'
        : selectedKtxScope;

  const activeZoneMeta = React.useMemo(
    () => (!isAllKtxScope(effectiveKtxScope) ? resolveKtxZoneMeta(effectiveKtxScope, ktxZones) : null),
    [effectiveKtxScope, ktxZones]
  );
  const activeZoneAccent = activeZoneMeta ? getKtxAccentToken(activeZoneMeta.accent_color) : null;

  const brandSubtitle = React.useMemo(() => {
    if (!isAllKtxScope(effectiveKtxScope)) {
      return effectiveKtxScope.replace(/^ktx\s*/i, '').toUpperCase();
    }
    if (ktxOptions.length > 1) {
      return `HỢP NHẤT · ${ktxOptions.length} KHU`;
    }
    return (ktxOptions[0] || 'HỆ THỐNG KTX').replace(/^ktx\s*/i, '').toUpperCase();
  }, [effectiveKtxScope, ktxOptions]);

  // Single Source of Truth: always use KTX-scoped counts on sidebar badges
  const displayWorkerCount = isAllKtxScope(effectiveKtxScope) ? workerCount : scopedWorkerCount;
  const unbeddedCount = scopedUnbeddedCount;

  useEffect(() => {
    setMobileOpen(false);
    setMobileKtxOpen(false);
    setMobileDockOpen(false);
  }, [pathname]);

  const anyMobileOverlay = mobileOpen || mobileKtxOpen || mobileDockOpen;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && anyMobileOverlay) {
        setMobileOpen(false);
        setMobileKtxOpen(false);
        setMobileDockOpen(false);
      }
    };
    if (anyMobileOverlay) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [anyMobileOverlay]);

  const visibleNavItems = NAV_ITEMS.filter(item => {
    if (isTechnician) return TECHNICIAN_NAV_IDS.has(item.id);
    return !item.adminOnly || isAdmin;
  });
  const groupedNavSections = NAV_GROUPS.map(g => ({
    ...g,
    items: visibleNavItems.filter(i => i.group === g.key),
  })).filter(g => g.items.length > 0);

  const handleLogout = async () => {
    try { await signOut(); } catch {}
    router.replace('/sign-up-login');
    setMobileOpen(false);
  };

  if (!currentUser) return null;

  const displayName = currentUser.name || currentUser.email || 'Người dùng';
  const roleLabel =
    currentUser.role === 'super_admin'
      ? 'Quản trị tối cao'
      : currentUser.role === 'admin'
      ? 'Quản trị viên'
      : currentUser.role === 'technician'
      ? 'Kỹ thuật viên'
      : 'Chuyên viên';
  const avatarColor =
    currentUser.role === 'super_admin'
      ? 'bg-gradient-to-tr from-amber-500 via-orange-500 to-rose-600'
      : currentUser.role === 'admin'
      ? 'bg-gradient-to-tr from-rose-600 to-red-500'
      : currentUser.role === 'technician'
      ? 'bg-gradient-to-tr from-amber-500 to-orange-600'
      : 'bg-gradient-to-tr from-blue-600 to-indigo-600';
  const avatarInitial = displayName.charAt(0).toUpperCase();

  return (
    <>
      {/* ── Desktop Sidebar ── */}
      <aside className={`theme-sidebar-surface hidden lg:flex flex-col bg-side border-r border-bdr h-screen sticky top-0 overflow-visible shadow-xl transition-[width] duration-150 ease-out z-30 ${collapsed ? 'w-[70px]' : 'w-64'}`}>
        {/* Brand Header */}
        <div className={`flex items-center border-b border-bdr px-4 py-4 ${collapsed ? 'justify-center' : 'gap-3'}`}>
          <CraftIconBadge
            icon={Building2}
            badgeIcon={ShieldCheck}
            tone="blue"
            size="md"
          />
          {!collapsed && (
            <div className="min-w-0">
              <span className="font-extrabold text-sm text-tx tracking-tight block leading-tight">KÝ TÚC XÁ</span>
              <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider truncate mt-0.5">
                {activeZoneAccent && (
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeZoneAccent.dotClass}`} aria-hidden="true" />
                )}
                <span className={activeZoneAccent ? activeZoneAccent.textClass : 'text-lnk'}>
                  {brandSubtitle}
                </span>
              </span>
            </div>
          )}
        </div>

        {/* Navigation List */}
        <nav className="flex-1 px-2.5 pt-3 pb-4 flex flex-col gap-0.5 overflow-y-auto scrollbar-thin">

          {groupedNavSections.map((section, idx) => (
            <div key={section.key} className={idx > 0 ? 'mt-3' : ''}>
              {!collapsed ? (
                <p className="px-2.5 pb-1 text-[10px] font-bold text-ic tracking-wider uppercase">
                  {section.label}
                </p>
              ) : (
                idx > 0 && <div className="my-2 border-t border-bdr mx-1.5" />
              )}
              <div className="space-y-0.5">
                {section.items.map(item => (
                  <SidebarNavLink
                    key={item.id}
                    item={item}
                    pathname={pathname}
                    collapsed={collapsed}
                    workerCount={displayWorkerCount}
                    departedCount={departedCount}
                    unbeddedCount={unbeddedCount}
                    pendingQrCount={pendingQrCount}
                    pendingMaintenanceCount={pendingMaintenanceCount}
                    pendingHandoverCount={pendingHandoverCount}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* Compact Utility Strip + User Card */}
        <div className="border-t border-bdr px-2.5 py-2.5 bg-surf/50 space-y-2">
          {/* Compact Utility Controls */}
          <div className={`flex items-center ${collapsed ? 'flex-col gap-1' : 'justify-between gap-1 px-0.5'}`}>
            <div className={`flex items-center ${collapsed ? 'flex-col gap-1' : 'gap-0.5'}`}>
              {!isTechnician && (
                <button
                  type="button"
                  onClick={() => { void refreshWorkers(); }}
                  disabled={refreshing}
                  title={refreshing ? 'Đang đồng bộ dữ liệu...' : 'Đồng bộ lại dữ liệu'}
                  className="p-2 rounded-xl text-nav hover:text-tx hover:bg-act border border-transparent hover:border-bdr2 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={15} className={refreshing ? 'animate-spin text-pri2' : ''} />
                </button>
              )}
              <ThemeSwitcher compact={collapsed} />
              <PWAInstallButton compact />
            </div>

            <button
              type="button"
              onClick={() => {
                setCollapsed(!collapsed);
                try { localStorage.setItem('ktx-ui-menu', collapsed ? 'standard' : 'compact'); } catch {}
              }}
              title={collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
              aria-label={collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
              className="p-2 rounded-xl text-mu hover:text-tx hover:bg-act border border-transparent hover:border-bdr2 transition-colors cursor-pointer"
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
          </div>

          {!collapsed ? (
            <div className="w-full p-2 rounded-xl bg-act/80 border border-bdr2 flex items-center gap-2 hover:border-pri2/40 transition-colors" style={{ boxShadow: 'inset 0 1px 0 var(--specular)' }}>
              <Link
                href="/profile"
                title="Mở hồ sơ cá nhân & cài đặt phiên"
                className="flex items-center gap-2.5 flex-1 min-w-0 p-0.5 rounded-lg hover:opacity-90 transition-opacity"
              >
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-white text-xs font-bold flex-shrink-0 shadow-sm ${avatarColor}`}>
                  {avatarInitial}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-tx truncate">{displayName}</p>
                  <p className="text-[11px] text-mu truncate">{roleLabel}</p>
                </div>
              </Link>
              <button
                className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-surf transition-colors shrink-0 cursor-pointer"
                title="Đăng xuất"
                onClick={handleLogout}
              >
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5 pt-0.5">
              <Link
                href="/profile"
                title={`${displayName} — Hồ sơ cá nhân`}
                className={`w-8 h-8 rounded-lg flex items-center justify-center text-white text-xs font-bold shadow-sm hover:scale-105 transition-transform ${avatarColor}`}
              >
                {avatarInitial}
              </Link>
              <button
                onClick={handleLogout}
                className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-surf transition-colors cursor-pointer"
                title="Đăng xuất"
              >
                <LogOut size={14} />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ── Mobile Top Bar (52px + safe-area-inset-top, đúng 5 điểm chạm >=44px thoáng) ── */}
      <header className="theme-sidebar-surface lg:hidden fixed top-0 left-0 right-0 z-40 bg-side/95 backdrop-blur-md border-b border-bdr shadow-sm pt-[env(safe-area-inset-top,0px)] w-full max-w-full">
        <div className="flex items-center justify-between gap-1.5 px-2 h-[52px]">
          {/* Left: Menu + Global KTX Scope Trigger */}
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex items-center justify-center w-11 h-11 rounded-xl text-tx hover:bg-act active:scale-95 transition-all shrink-0 cursor-pointer"
              aria-label="Mở menu điều hướng"
              title="Mở menu"
            >
              <Menu size={21} />
            </button>

            {!isTechnician && ktxOptions.length > 0 ? (
              <button
                type="button"
                onClick={() => setMobileKtxOpen(true)}
                className={`flex items-center gap-1.5 min-h-[40px] max-w-[185px] px-2.5 rounded-xl bg-surf border hover:bg-act active:scale-[0.98] transition-all min-w-0 cursor-pointer ${
                  activeZoneAccent ? activeZoneAccent.borderClass : 'border-bdr2'
                }`}
                aria-label="Chọn phạm vi KTX toàn cục"
              >
                {activeZoneAccent ? (
                  <span className={`w-2 h-2 rounded-full shrink-0 ${activeZoneAccent.dotClass}`} aria-hidden="true" />
                ) : (
                  <Building2 size={15} className="text-lnk shrink-0" />
                )}
                <span className="text-xs font-bold text-tx truncate">
                  {effectiveKtxScope === 'all' ? `Hợp nhất (${ktxOptions.length})` : effectiveKtxScope}
                </span>
                <ChevronDown size={13} className="text-mu shrink-0" />
              </button>
            ) : (
              <div className="flex items-center gap-2 min-w-0 pl-0.5">
                <CraftIconBadge icon={Building2} tone="blue" size="xs" interactive={false} />
                <span className="font-extrabold text-xs text-tx tracking-tight truncate">
                  {activeZoneMeta ? activeZoneMeta.code : 'KTX'}
                </span>
              </div>
            )}
          </div>

          {/* Right: Action Inbox + Pinned 360° Dock + Global Search + Notifications */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={openActionInbox}
              className={`relative inline-flex items-center justify-center min-w-[40px] h-11 px-2 rounded-xl transition-colors active:scale-95 cursor-pointer ${
                totalActionInboxCount > 0
                  ? 'text-lnk bg-bdg/55 border border-pri2/35'
                  : 'text-nav hover:text-tx hover:bg-act'
              }`}
              aria-label="Mở Hộp thư công việc thống nhất"
              title="Hộp thư công việc thống nhất"
            >
              <Inbox size={17} />
              {totalActionInboxCount > 0 && (
                <span className="ml-1 text-[11px] font-mono font-extrabold tabular-nums">
                  {totalActionInboxCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileDockOpen(true)}
              className={`relative inline-flex items-center justify-center min-w-[40px] h-11 px-2 rounded-xl transition-colors active:scale-95 cursor-pointer ${
                pinnedItems.length > 0
                  ? 'text-lnk bg-bdg/55 border border-pri2/35'
                  : 'text-nav hover:text-tx hover:bg-act'
              }`}
              aria-label="Mở Khay Ghim 360 độ"
              title="Khay Ghim & Xem gần đây 360°"
            >
              <Pin size={17} />
              {pinnedItems.length > 0 && (
                <span className="ml-1 text-[11px] font-mono font-extrabold tabular-nums">
                  {pinnedItems.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={openCommandPalette}
              className="inline-flex items-center justify-center w-10 h-11 rounded-xl text-tx hover:bg-act active:scale-95 transition-colors cursor-pointer"
              title="Tìm nhanh toàn hệ thống"
              aria-label="Tìm kiếm nhanh"
            >
              <Search size={18} />
            </button>

            <NotificationCenter compact />
          </div>
        </div>
      </header>

      {/* ── Mobile Bottom Sheet 1: Chọn Phạm vi KTX Toàn Cục ── */}
      {mobileKtxOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end modal-backdrop-scrim fade-in"
          onClick={() => setMobileKtxOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Chọn phạm vi KTX toàn cục"
            className="w-full bg-surf border-t border-bdr2 rounded-t-3xl shadow-2xl sheet-enter-bottom pb-[calc(16px+env(safe-area-inset-bottom,0px))] max-h-[75dvh] flex flex-col overflow-hidden"
          >
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <span className="w-10 h-1 rounded-full bg-bdr3" />
            </div>
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-bdr shrink-0">
              <div>
                <h2 className="text-sm font-extrabold text-tx">Phạm vi KTX toàn hệ thống</h2>
                <p className="text-[11px] text-mu mt-0.5">Đồng bộ tức thì cho cả 8 phân hệ quản lý</p>
              </div>
              <button
                type="button"
                onClick={() => setMobileKtxOpen(false)}
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-mu hover:text-tx hover:bg-act cursor-pointer"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3 space-y-2 overflow-y-auto">
              {!isSingleCampusLocked && ktxOptions.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedKtxScope('all');
                    setMobileKtxOpen(false);
                  }}
                  className={`w-full min-h-[48px] flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-left transition-colors cursor-pointer ${
                    effectiveKtxScope === 'all'
                      ? 'bg-bdg/60 border-pri2/50 text-tx font-bold'
                      : 'bg-bg/50 border-bdr text-nav hover:bg-act'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-surf border border-bdr2 flex items-center justify-center shrink-0">
                      <Building2 size={16} className="text-lnk" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-tx truncate">Tất cả khu KTX</p>
                      <p className="text-[11px] text-mu">{ktxOptions.length} khu · {workerCount.toLocaleString('vi-VN')} công nhân</p>
                    </div>
                  </div>
                  {effectiveKtxScope === 'all' && <Check size={18} className="text-lnk shrink-0" />}
                </button>
              )}

              {ktxOptions.map(ktx => {
                const active = effectiveKtxScope === ktx;
                const zoneMeta = resolveKtxZoneMeta(ktx, ktxZones);
                const countInKtx = (allWorkers || []).filter(
                  w => isActiveResident(w) && matchesKtxScope(w.ktx, ktx)
                ).length;
                return (
                  <button
                    key={ktx}
                    type="button"
                    onClick={() => {
                      setSelectedKtxScope(ktx);
                      setMobileKtxOpen(false);
                    }}
                    className={`w-full min-h-[48px] flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-bdg/60 border-pri2/50 text-tx font-bold'
                        : 'bg-bg/50 border-bdr text-nav hover:bg-act'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-surf border border-bdr2 flex items-center justify-center gap-1 shrink-0 text-[10px] font-extrabold font-mono text-tx">
                        <span className={`w-1.5 h-1.5 rounded-full ${getKtxAccentToken(zoneMeta.accent_color).dotClass}`} />
                        {zoneMeta.code}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-bold text-tx truncate">{ktx}</p>
                          {zoneMeta.status === 'onboarding' && (
                            <span className="text-wn text-[10px] font-bold">· Setup</span>
                          )}
                        </div>
                        <p className="text-[11px] text-mu font-tabular">
                          {countInKtx.toLocaleString('vi-VN')} công nhân đang ở
                          {zoneMeta.address ? ` · ${zoneMeta.address}` : ''}
                        </p>
                      </div>
                    </div>
                    {active && <Check size={18} className="text-lnk shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── Mobile Bottom Sheet 2: Khay Ghim & Xem Gần Đây 360° ── */}
      {mobileDockOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end modal-backdrop-scrim fade-in"
          onClick={() => setMobileDockOpen(false)}
        >
          <div
            onClick={e => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Khay Ghim 360 độ"
            className="w-full bg-surf border-t border-bdr2 rounded-t-3xl shadow-2xl sheet-enter-bottom pb-[calc(16px+env(safe-area-inset-bottom,0px))] max-h-[80dvh] flex flex-col overflow-hidden"
          >
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <span className="w-10 h-1 rounded-full bg-bdr3" />
            </div>
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-bdr shrink-0">
              <div>
                <h2 className="text-sm font-extrabold text-tx">Khay Đa nhiệm 360°</h2>
                <p className="text-[11px] text-mu mt-0.5">Mở lại nhanh Công nhân &amp; Phòng đang theo dõi</p>
              </div>
              <button
                type="button"
                onClick={() => setMobileDockOpen(false)}
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-mu hover:text-tx hover:bg-act cursor-pointer"
                aria-label="Đóng khay ghim"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 space-y-4 overflow-y-auto">
              {/* Đã ghim */}
              <div>
                <div className="flex items-center justify-between mb-2 px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Pin size={12} className="text-lnk" />
                    Đã ghim ({pinnedItems.length})
                  </span>
                </div>
                {pinnedItems.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-bdr2 bg-bg/40 p-4 text-center">
                    <p className="text-xs font-semibold text-tx">Chưa có hồ sơ nào được ghim</p>
                    <p className="text-[11px] text-mu mt-1">
                      Bấm biểu tượng Ghim trong Ngăn kéo 360° để giữ lại Công nhân hoặc Phòng đang xử lý.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {pinnedItems.map(item => (
                      <div
                        key={item.key}
                        className="flex items-center gap-2 p-2 rounded-2xl border border-bdr bg-bg/60"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMobileDockOpen(false);
                            openItem360(item);
                          }}
                          className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 px-2 text-left cursor-pointer"
                        >
                          <span
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              item.type === 'worker' ? 'bg-bdg text-lnk' : 'bg-okbg text-ok'
                            }`}
                          >
                            {item.type === 'worker' ? <User size={16} /> : <Building2 size={16} />}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-tx truncate">{item.label}</p>
                            {item.sublabel && (
                              <p className="text-[11px] text-mu truncate">{item.sublabel}</p>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => unpinByKey(item.key)}
                          className="w-11 h-11 inline-flex items-center justify-center rounded-xl text-mu hover:text-dgr hover:bg-dgrbg/40 shrink-0 cursor-pointer"
                          aria-label={`Bỏ ghim ${item.label}`}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Xem gần đây */}
              <div>
                <div className="flex items-center justify-between mb-2 px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-mu inline-flex items-center gap-1.5">
                    <Clock size={12} />
                    Xem gần đây ({recentItems.length})
                  </span>
                  {recentItems.length > 0 && (
                    <button
                      type="button"
                      onClick={clearRecent}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-mu hover:text-dgr px-2 py-1 rounded-lg cursor-pointer"
                    >
                      <Trash2 size={12} />
                      <span>Xóa</span>
                    </button>
                  )}
                </div>
                {recentItems.length === 0 ? (
                  <p className="text-xs text-mu px-1">Chưa có lịch sử xem gần đây.</p>
                ) : (
                  <div className="space-y-1.5">
                    {recentItems.map(item => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setMobileDockOpen(false);
                          openItem360(item);
                        }}
                        className="w-full min-h-[48px] flex items-center gap-3 px-3 py-2 rounded-2xl border border-bdr bg-bg/40 hover:bg-act text-left cursor-pointer"
                      >
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            item.type === 'worker' ? 'bg-bdg/80 text-lnk' : 'bg-okbg/80 text-ok'
                          }`}
                        >
                          {item.type === 'worker' ? <User size={15} /> : <Building2 size={15} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-tx truncate">{item.label}</p>
                          {item.sublabel && (
                            <p className="text-[11px] text-mu truncate">{item.sublabel}</p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Mobile Slide-Over Drawer (Zero-lag CSS animated) ── */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 overflow-hidden">
          <div
            className="fixed inset-0 modal-backdrop-scrim fade-in"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />

          <div
            className="theme-sidebar-surface fixed inset-y-0 left-0 w-80 max-w-[86vw] bg-side border-r border-bdr shadow-2xl flex flex-col z-50 animate-slide-in-left pt-[env(safe-area-inset-top,0px)]"
          >
              <div className="flex items-center justify-between px-4 py-3.5 border-b border-bdr bg-surf/60 shrink-0">
                <div className="flex items-center gap-2.5">
                  <CraftIconBadge icon={Building2} badgeIcon={ShieldCheck} tone="blue" size="sm" interactive={false} />
                  <div>
                    <span className="font-extrabold text-sm text-tx tracking-tight block leading-tight">KÝ TÚC XÁ</span>
                    <span className="text-[11px] text-lnk font-semibold tracking-wider truncate block">{brandSubtitle}</span>
                  </div>
                </div>
                <ThemeSwitcher compact />
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="w-11 h-11 inline-flex items-center justify-center rounded-xl text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
                  aria-label="Đóng menu"
                  title="Đóng menu"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="flex-1 px-3 py-3.5 space-y-3.5 overflow-y-auto scrollbar-thin">
                {groupedNavSections.map(section => (
                  <div key={`m-${section.key}`} className="space-y-1">
                    <p className="px-3 pb-0.5 text-[10px] font-bold text-ic uppercase tracking-wider">
                      {section.label}
                    </p>
                    {section.items.map(item => (
                      <SidebarNavLink
                        key={`m-${item.id}`}
                        item={item}
                        pathname={pathname}
                        collapsed={false}
                        workerCount={displayWorkerCount}
                        departedCount={departedCount}
                        unbeddedCount={unbeddedCount}
                        pendingQrCount={pendingQrCount}
                        pendingMaintenanceCount={pendingMaintenanceCount}
                        pendingHandoverCount={pendingHandoverCount}
                        isMobile
                        onMobileClose={() => setMobileOpen(false)}
                      />
                    ))}
                  </div>
                ))}

                <div className="pt-3 border-t border-bdr space-y-1.5">
                  {!isTechnician && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        openIntegrityCenter();
                      }}
                      className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-surf border border-bdr2 hover:bg-act text-tx transition-colors text-xs font-bold cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <ShieldCheck
                          size={16}
                          className={scopedIntegrityAlertCount > 0 ? 'text-wn shrink-0' : 'text-ok shrink-0'}
                        />
                        <span className="truncate">Quét &amp; Tự sửa lệch dữ liệu</span>
                      </span>
                      {scopedIntegrityAlertCount > 0 && (
                        <span className="font-mono tabular-nums text-[11px] font-extrabold text-wn shrink-0">
                          {scopedIntegrityAlertCount}
                        </span>
                      )}
                    </button>
                  )}
                  <PWAInstallButton />
                  {!isTechnician && (
                    <button
                      type="button"
                      onClick={() => { refreshWorkers(); setMobileOpen(false); }}
                      disabled={refreshing}
                      className="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-nav hover:bg-act hover:text-tx transition-colors duration-100 disabled:opacity-60 text-sm font-semibold cursor-pointer"
                    >
                      <RefreshCw size={17} className={refreshing ? 'animate-spin text-pri2' : ''} />
                      <span>{refreshing ? 'Đang đồng bộ...' : 'Đồng bộ dữ liệu'}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-bdr bg-surf/60 shrink-0">
                <Link
                  href="/profile"
                  onClick={() => setMobileOpen(false)}
                  className="px-3 py-2.5 min-h-[52px] flex items-center gap-3 bg-act border border-bdr2 hover:border-pri2/40 rounded-xl mb-2 transition-colors"
                >
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-white text-sm font-bold flex-shrink-0 ${avatarColor}`}>
                    {avatarInitial}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-tx truncate">{displayName}</p>
                    <p className="text-xs text-mu truncate">{roleLabel} · Xem hồ sơ</p>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-dgr bg-dgrbg hover:opacity-90 border border-dgr/25 transition-colors duration-100 text-sm font-bold cursor-pointer"
                >
                  <LogOut size={16} />
                  <span>Đăng xuất tài khoản</span>
                </button>
              </div>
            </div>
        </div>
      )}
    </>
  );
}
