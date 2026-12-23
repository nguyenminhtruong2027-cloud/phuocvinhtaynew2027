'use client';

import {useHubView} from '@/lib/useHubView';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Briefcase,
  Building2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  DoorOpen,
  FileWarning,
  Inbox,
  Keyboard,
  Pin,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  User,
  UserMinus,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth, getRoleDisplayLabel } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { usePresence } from '@/context/PresenceContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { getUniqueKTX, compareKtxNames } from '@/data/workers';
import { getAccessibleKtxNames, normKtxText } from '@/lib/blockScope';
import { useKtxStructure } from '@/lib/ktxStructure';
import { getKtxAccentToken, resolveKtxZoneMeta, useKtxZones } from '@/lib/ktxZones';
import { openCommandPalette } from '@/components/ui/CommandPalette';
import NotificationCenter from '@/components/NotificationCenter';
import ZaloSummaryMenuItem from '@/components/ZaloSummaryButton';
import QuickShortcutsModal from '@/components/QuickShortcutsModal';

const ROUTE_TITLES: Array<{ match: string; title: string; group: string }> = [
  { match: '/worker-management', title: 'Quản Lý Công Nhân', group: 'Nhân sự & Lưu trú' },
  { match: '/departures', title: 'Điều Chuyển · Nghỉ Việc', group: 'Nhân sự & Lưu trú' },
  { match: '/bed-management', title: 'Phòng & Giường', group: 'Nhân sự & Lưu trú' },
  { match: '/batch-assign', title: 'Xếp Phòng Hàng Loạt', group: 'Nhân sự & Lưu trú' },
  { match: '/teams', title: 'Tổ Đội & Đơn Vị', group: 'Nhân sự & Lưu trú' },
  { match: '/qr-portal', title: 'QR Vào / Ra', group: 'Nhân sự & Lưu trú' },
  { match: '/facilities', title: 'Cơ Sở & Bảo Trì', group: 'Cơ sở & Vận hành' },
  { match: '/maintenance', title: 'Kỹ Thuật & Bảo Trì', group: 'Cơ sở & Vận hành' },
  { match: '/ktx-3d', title: 'Bản Đồ 3D KTX', group: 'Cơ sở & Vận hành' },
  { match: '/shift-handover', title: 'Trực Ca & An Ninh', group: 'Cơ sở & Vận hành' },
  { match: '/security', title: 'An Ninh & Kỷ Luật', group: 'Cơ sở & Vận hành' },
  { match: '/report-dashboard', title: 'Báo Cáo Biến Động', group: 'Điều hành' },
  { match: '/user-management', title: 'Quản Trị Hệ Thống', group: 'Quản trị hệ thống' },
  { match: '/audit-log', title: 'Nhật Ký Hệ Thống', group: 'Quản trị hệ thống' },
  { match: '/db-health', title: 'Sức Khỏe CSDL', group: 'Quản trị hệ thống' },
  { match: '/profile', title: 'Hồ Sơ Cá Nhân', group: 'Tài khoản' },
];

export default function GlobalTopBar() {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { currentUser, isAdmin, isTechnician } = useAuth();
  const { workers } = useWorkers();
  const { zones: ktxZones,loading:hubLoading } = useKtxZones();
  const { ktxNames: structureKtxNames } = useKtxStructure();
  const {
    selectedKtxScope,setViewScope,
    setSelectedKtxScope,
    scopedIntegrityAlertCount,
    openIntegrityCenter,
    openActionInbox,
    totalActionInboxCount,
  } = useOperations();
  const { onlineTeammates } = usePresence();
  const {
    pinnedItems,
    recentItems,
    openItem360,
    unpinByKey,
    clearRecent,
  } = useWorkspace();

  const [quickOpen, setQuickOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState(false);
  const [presenceOpen, setPresenceOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const quickRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const presenceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!quickOpen && !dockOpen && !presenceOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (quickOpen && quickRef.current && !quickRef.current.contains(e.target as Node)) {
        setQuickOpen(false);
      }
      if (dockOpen && dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setDockOpen(false);
      }
      if (presenceOpen && presenceRef.current && !presenceRef.current.contains(e.target as Node)) {
        setPresenceOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuickOpen(false);
        setDockOpen(false);
        setPresenceOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [quickOpen, dockOpen, presenceOpen]);

  useEffect(() => {
    const onShortcutKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setQuickOpen(false);
      setShortcutsOpen(prev => !prev);
    };
    window.addEventListener('keydown', onShortcutKey);
    return () => window.removeEventListener('keydown', onShortcutKey);
  }, []);

  const routeMeta = useMemo(() => {
    if (pathname === '/') return { title: 'Tổng Quan Điều Hành', group: 'Điều hành' };
    const found = ROUTE_TITLES.find(r => pathname.startsWith(r.match));
    return found || { title: 'Ký Túc Xá', group: 'Hệ thống' };
  }, [pathname]);

  const accessibleKtxNames = useMemo(
    () => getAccessibleKtxNames(currentUser?.assignedBlocks, isAdmin),
    [currentUser?.assignedBlocks, isAdmin]
  );

  const hub=useHubView(currentUser?.id,currentUser?.role==='super_admin');
  const catalog = useMemo(() => {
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
    getUniqueKTX(workers).forEach(add);
    if (accessibleKtxNames) {
      accessibleKtxNames.forEach(add);
    }

    let list = Array.from(map.values()).sort(compareKtxNames);
    if (accessibleKtxNames && accessibleKtxNames.length > 0) {
      const allowedKeys = new Set(accessibleKtxNames.map(normKtxText));
      const filtered = list.filter(k => allowedKeys.has(normKtxText(k)));
      list = filtered;
    }
    return hub.options(list,ktxZones);
  }, [hub,ktxZones, structureKtxNames, workers, accessibleKtxNames]);

  const ktxOptions=catalog.shown;
  const isSingleCampusLocked = Boolean(
    (catalog.all.length===1||ktxOptions.length===1&&hub.prefs.hidden.length>0)
  );

  const appliedChoice=useRef('');
  useEffect(()=>{
    if(hubLoading||!currentUser?.id||!ktxOptions.length)return;
    const saved=(hub.prefs.remember&&hub.prefs.last)||hub.prefs.primary||ktxZones.find(z=>z.hub_default)?.name;
    const token=currentUser.id+'|'+(saved||'');
    const invalid=selectedKtxScope!=='all'&&!ktxOptions.includes(selectedKtxScope);
    let next=selectedKtxScope;
    if(isSingleCampusLocked||invalid)next=ktxOptions[0];
    if(appliedChoice.current!==token&&saved&&(ktxOptions.includes(saved)||saved==='all'&&!isSingleCampusLocked))next=saved;
    if(!saved||ktxOptions.includes(saved)||saved==='all')appliedChoice.current=token;

    if(next!==selectedKtxScope)setViewScope(next);
  },[isSingleCampusLocked,ktxOptions,selectedKtxScope,setViewScope,hub,hubLoading,currentUser?.id,ktxZones]);

  // If saved scope doesn't exist in current catalog, keep 'all' safely when options exist
  const effectiveScope =
    isSingleCampusLocked && ktxOptions[0]
      ? ktxOptions[0]
      : selectedKtxScope !== 'all' && ktxOptions.length > 0 && !ktxOptions.includes(selectedKtxScope)
        ? 'all'
        : selectedKtxScope;

  const activeZoneMeta = useMemo(
    () => (effectiveScope !== 'all' ? resolveKtxZoneMeta(effectiveScope, ktxZones) : null),
    [effectiveScope, ktxZones]
  );
  const activeZoneAccent = activeZoneMeta ? getKtxAccentToken(activeZoneMeta.accent_color) : null;

  // Keep browser tab title synchronized with active campus scope & route
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeZoneMeta) {
      document.title = `[${activeZoneMeta.code}] ${activeZoneMeta.name} — ${routeMeta.title}`;
    } else if (ktxOptions.length > 1) {
      document.title = `Hợp nhất (${ktxOptions.length} KTX) — ${routeMeta.title}`;
    } else {
      const primary = ktxOptions[0] || 'Hệ Thống Ký Túc Xá';
      document.title = `${primary} — ${routeMeta.title}`;
    }
  }, [activeZoneMeta, ktxOptions, routeMeta.title]);

  if (!currentUser) return null;

  const inlinePins = pinnedItems.slice(0, 2);

  const combinedWorkBadge = totalActionInboxCount + (isTechnician ? 0 : scopedIntegrityAlertCount);

  return (
    <header
      aria-label="Thanh điều hướng nhanh toàn hệ thống"
      className="pvt-topbar hidden lg:flex relative z-30 h-12 shrink-0 items-center justify-between gap-4 px-5 bg-side border-b border-bdr"
    >
      {/* Zone 1: Single Clean KTX Scope Switcher + Compact Route Context */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        {!isTechnician && ktxOptions.length > 0 ? (
          <div className="relative flex items-center shrink-0">
            {activeZoneAccent ? (
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full absolute left-2.5 pointer-events-none ${activeZoneAccent.dotClass}`}
              />
            ) : (
              <Building2 size={13} className="text-lnk absolute left-2.5 pointer-events-none" />
            )}
            {isSingleCampusLocked ? (
              <span
                title={`Khu hiển thị hiện tại ${ktxOptions[0]}`}
                className={`pl-6 pr-3 py-1.5 rounded-lg bg-surf border text-xs font-semibold text-tx max-w-[220px] truncate ${
                  activeZoneAccent ? activeZoneAccent.borderClass : 'border-bdr2'
                }`}
              >
                [{resolveKtxZoneMeta(ktxOptions[0], ktxZones).code}] {ktxOptions[0]}
              </span>
            ) : (
              <>
                <select
                  value={effectiveScope}
                  onChange={e => setSelectedKtxScope(e.target.value)}
                  aria-label="Phạm vi KTX toàn hệ thống"
                  className={`pl-6 pr-7 py-1.5 rounded-lg bg-surf hover:bg-act border text-xs font-semibold text-tx appearance-none cursor-pointer focus:outline-none focus:border-pri2 transition-colors max-w-[230px] truncate ${
                    activeZoneAccent ? activeZoneAccent.borderClass : 'border-bdr2'
                  }`}
                >
                  {ktxOptions.length > 1 && (
                    <option value="all">Tất cả KTX ({ktxOptions.length} khu)</option>
                  )}
                  {ktxOptions.map(k => {
                    const meta = resolveKtxZoneMeta(k, ktxZones);
                    return (
                      <option key={k} value={k}>
                        [{meta.code}] {k}
                      </option>
                    );
                  })}
                </select>
                <ChevronDown size={13} className="text-mu absolute right-2 pointer-events-none" />
              </>
            )}
          </div>
        ) : (
          <span className="font-bold text-xs text-tx truncate">{routeMeta.title}</span>
        )}
        <span className="hidden 2xl:inline text-xs font-medium text-mu whitespace-nowrap pl-3 border-l border-bdr truncate">
          {routeMeta.title}
        </span>
      </div>

      {/* Zone 2: Wide, Untruncated Global Search Trigger (Ctrl + K) */}
      <button
        type="button"
        onClick={openCommandPalette}
        className="flex-1 max-w-lg flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl bg-page/75 hover:bg-act border border-bdr2 text-xs text-mu hover:text-tx transition-colors cursor-pointer min-w-0"
        title="Tìm kiếm toàn hệ thống (Ctrl + K)"
      >
        <Search size={14} className="text-lnk shrink-0" />
        <span className="flex-1 text-left truncate">
          {isTechnician
            ? 'Tìm phòng KTX, phiếu bảo trì, bản đồ 3D...'
            : 'Tìm công nhân, phòng, đơn vị, quy định...'}
        </span>
        <kbd className="px-1.5 py-0.5 rounded bg-act border border-bdr text-[10px] font-mono font-semibold text-ic shrink-0">
          Ctrl K
        </kbd>
      </button>

      {/* Zone 3 & 4: Unified Work Center + Subtle Presence + Primary Quick-Action */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Live Online Teammates Presence Strip (only when peers online) */}
        {onlineTeammates.length > 0 && (
          <div ref={presenceRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setDockOpen(false);
                setQuickOpen(false);
                setPresenceOpen(v => !v);
              }}
              aria-expanded={presenceOpen}
              title={`${onlineTeammates.length} đồng đội đang trực tuyến`}
              className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="flex -space-x-1.5">
                {onlineTeammates.slice(0, 3).map(peer => {
                  const initials = (peer.name || peer.email || '?')
                    .trim()
                    .split(/\s+/)
                    .slice(-2)
                    .map(s => s[0]?.toUpperCase() || '')
                    .join('')
                    .slice(0, 2);
                  return (
                    <span
                      key={peer.userId}
                      className="w-5 h-5 rounded-full bg-pri text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-surf"
                    >
                      {initials}
                    </span>
                  );
                })}
              </span>
              <span className="font-mono tabular-nums text-[11px] font-bold text-ok">
                {onlineTeammates.length}
              </span>
            </button>

            {presenceOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-80 rounded-xl border border-bdr2 bg-surf shadow-xl z-50 overflow-hidden">
                <div className="px-3 py-2.5 border-b border-bdr flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-mu">
                    <Users size={12} className="text-ok" />
                    Đồng đội đang trực tuyến ({onlineTeammates.length})
                  </span>
                  <span className="text-[10px] text-ok font-semibold">Thời gian thực</span>
                </div>
                <div className="p-2 max-h-64 overflow-y-auto scrollbar-thin space-y-1">
                  {onlineTeammates.map(peer => (
                    <div
                      key={peer.userId}
                      className="px-2.5 py-2 rounded-lg hover:bg-act/60 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-tx truncate">{peer.name}</p>
                        <span className="text-[10px] font-semibold text-mu shrink-0">
                          {getRoleDisplayLabel(peer.role)}
                        </span>
                      </div>
                      <p className="text-[11px] text-mu truncate mt-0.5">
                        {peer.routeLabel}
                        {peer.ktxScope && peer.ktxScope !== 'all' ? ` · ${peer.ktxScope}` : ''}
                      </p>
                      {peer.editingKey && (
                        <p className="text-[10px] font-semibold text-wn truncate mt-0.5">
                          Đang thao tác: {peer.editingLabel || peer.editingKey}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Auto-hidden Pin Dock: Only appears when operator has actively pinned items */}
        {(pinnedItems.length > 0 || dockOpen) && (
          <div ref={dockRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setQuickOpen(false);
                setPresenceOpen(false);
                setDockOpen(v => !v);
              }}
              aria-expanded={dockOpen}
              title="Hồ sơ đang ghim & Vừa xem gần đây"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-pri2/40 bg-surf hover:bg-act text-xs font-semibold text-tx transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Pin size={13} className="text-lnk" />
              <span className="font-mono tabular-nums text-[11px] font-bold text-lnk">
                {pinnedItems.length}
              </span>
            </button>

            {dockOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-80 rounded-xl border border-bdr2 bg-surf shadow-xl z-50 overflow-hidden">
                <div className="p-2.5 border-b border-bdr">
                  <div className="flex items-center justify-between px-1.5 mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-mu">
                      <Pin size={11} className="text-lnk" />
                      Đang ghim ({pinnedItems.length}/6)
                    </span>
                    <span className="text-[10px] text-ic">Bấm để mở 360°</span>
                  </div>
                  {pinnedItems.length === 0 ? (
                    <p className="px-2 py-3 text-xs text-mu text-center">Chưa ghim hồ sơ nào.</p>
                  ) : (
                    <div className="space-y-1 max-h-44 overflow-y-auto scrollbar-thin">
                      {pinnedItems.map(item => (
                        <div key={item.key} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-act transition-colors">
                          <button
                            type="button"
                            onClick={() => {
                              setDockOpen(false);
                              openItem360(item);
                            }}
                            className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border border-bdr ${item.type === 'room' ? 'bg-ok/10 text-ok' : item.type === 'unit' ? 'bg-wn/10 text-wn' : 'bg-pri/10 text-lnk'}`}>
                              {item.type === 'room' ? <DoorOpen size={13} /> : item.type === 'unit' ? <Briefcase size={13} /> : <User size={13} />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-tx truncate">{item.label}</p>
                              {item.sublabel && <p className="text-[11px] text-mu truncate">{item.sublabel}</p>}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => unpinByKey(item.key)}
                            title="Bỏ ghim"
                            className="p-1 rounded-md text-ic hover:text-dgr hover:bg-surf transition-colors cursor-pointer shrink-0"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {recentItems.length > 0 && (
                  <div className="p-2.5 bg-act/30">
                    <div className="flex items-center justify-between px-1.5 mb-1.5">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-mu">
                        <Clock size={11} className="text-ic" />
                        Vừa xem ({recentItems.length})
                      </span>
                      <button type="button" onClick={clearRecent} className="inline-flex items-center gap-1 text-[10px] font-semibold text-mu hover:text-dgr cursor-pointer">
                        <Trash2 size={10} /> Xóa
                      </button>
                    </div>
                    <div className="space-y-0.5 max-h-40 overflow-y-auto scrollbar-thin">
                      {recentItems.map(item => (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setDockOpen(false);
                            openItem360(item);
                          }}
                          className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-surf text-left cursor-pointer"
                        >
                          {item.type === 'room' ? <DoorOpen size={13} className="text-ok shrink-0" /> : item.type === 'unit' ? <Briefcase size={13} className="text-wn shrink-0" /> : <User size={13} className="text-lnk shrink-0" />}
                          <span className="text-xs font-medium text-tx truncate">{item.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Single Unified "Việc cần làm" Center */}
        <button
          type="button"
          onClick={() => {
            setDockOpen(false);
            setQuickOpen(false);
            setPresenceOpen(false);
            openActionInbox();
          }}
          title="Việc cần làm (Đề xuất, QR chờ, Bảo trì khẩn, Giao ca & Cảnh báo dữ liệu)"
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            scopedIntegrityAlertCount > 0 && !isTechnician
              ? 'bg-surf border-wn/50 text-wn hover:bg-act'
              : totalActionInboxCount > 0
                ? 'bg-surf border-pri2/50 text-tx hover:bg-act'
                : 'bg-surf border-bdr2 text-mu hover:text-tx hover:bg-act'
          }`}
        >
          <Inbox size={14} className={scopedIntegrityAlertCount > 0 && !isTechnician ? 'text-wn' : totalActionInboxCount > 0 ? 'text-lnk' : 'text-mu'} />
          <span>Việc cần làm</span>
          {combinedWorkBadge > 0 && (
            <span className={`font-mono tabular-nums text-[11px] font-extrabold px-1.5 rounded-md ${
              scopedIntegrityAlertCount > 0 && !isTechnician ? 'tint-wn text-wn' : 'bg-pri/15 text-lnk'
            }`}>
              {combinedWorkBadge}
            </span>
          )}
        </button>

        <NotificationCenter compact />

        {/* Clean Primary Quick-Action Menu */}
        <div ref={quickRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setDockOpen(false);
              setPresenceOpen(false);
              setQuickOpen(v => !v);
            }}
            aria-expanded={quickOpen}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus size={14} strokeWidth={2.5} />
            <span>Tạo nhanh</span>
            <ChevronDown size={13} className={`transition-transform ${quickOpen ? 'rotate-180' : ''}`} />
          </button>

          {quickOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl border border-bdr2 bg-surf shadow-xl py-1.5 z-50">
              {!isTechnician && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      router.push('/worker-management?action=add');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <UserPlus size={14} className="text-lnk shrink-0" />
                    <span>Thêm công nhân mới</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      router.push('/shift-handover?tab=security&action=new');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <FileWarning size={14} className="text-dgr shrink-0" />
                    <span>Lập biên bản vi phạm (NBC)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      router.push('/worker-management?action=batch-checkout');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <UserMinus size={14} className="text-wn shrink-0" />
                    <span>Check-out hàng loạt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      router.push('/bed-management?action=inspect');
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <ClipboardCheck size={14} className="text-ok shrink-0" />
                    <span>Đi kiểm phòng hành lang</span>
                  </button>
                  <div className="my-1 border-t border-bdr" />
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      openIntegrityCenter();
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <ShieldCheck size={14} className={scopedIntegrityAlertCount > 0 ? 'text-wn' : 'text-ok'} />
                      <span>Kiểm tra &amp; Sửa lệch dữ liệu</span>
                    </span>
                    {scopedIntegrityAlertCount > 0 && (
                      <span className="font-mono text-[11px] font-bold text-wn">{scopedIntegrityAlertCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickOpen(false);
                      setDockOpen(true);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Pin size={14} className="text-lnk" />
                      <span>Khay ghim &amp; Vừa xem</span>
                    </span>
                    <span className="font-mono text-[11px] text-mu">{pinnedItems.length}</span>
                  </button>
                  <div className="my-1 border-t border-bdr" />
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  router.push('/facilities?tab=maintenance');
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
              >
                <Wrench size={14} className="text-wn shrink-0" />
                <span>Tạo / Xử lý phiếu bảo trì</span>
              </button>
              <div className="my-1 border-t border-bdr" />
              <ZaloSummaryMenuItem onDone={() => setQuickOpen(false)} />
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  setShortcutsOpen(true);
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Keyboard size={14} className="text-mu shrink-0" />
                  <span>Phím tắt &amp; mẹo nhanh</span>
                </span>
                <kbd className="px-1.5 py-0.5 rounded border border-bdr2 bg-bg font-mono text-[10px] text-mu">?</kbd>
              </button>
            </div>
          )}
        </div>
      </div>
      <QuickShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </header>
  );
}
