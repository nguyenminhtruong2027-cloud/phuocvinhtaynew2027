'use client';
import {useHubView} from '@/lib/useHubView';
import React, { useEffect, useMemo } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { Building2, Layers, ShieldCheck } from 'lucide-react';
import dynamic from 'next/dynamic';
import Sidebar from './Sidebar';
import GlobalTopBar from './GlobalTopBar';
import MobileBottomNav from './MobileBottomNav';
import { useAuth } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';
import { getKtxAccentToken, resolveKtxZoneMeta, useKtxZones } from '@/lib/ktxZones';
import { isAllKtxScope } from '@/lib/operationalTruth';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { PageReveal } from '@/components/ui/MotionPrimitives';
import CommandPalette from '@/components/ui/CommandPalette';
import GlobalInspectorDrawer from '@/components/GlobalInspectorDrawer';
import UnifiedActionInboxDrawer from '@/components/UnifiedActionInboxDrawer';
import SystemIntegrityModal from '@/components/SystemIntegrityModal';
import OfflineIndicator from '@/components/OfflineIndicator';

const MedicalWorkspace=dynamic(()=>import('./MedicalWorkspace'),{ssr:false});
const PUBLIC_PATHS = ['/sign-up-login', '/login', '/register', '/checkout', '/attendance', '/report-issue', '/portal'];
const TECHNICIAN_ALLOWED_PATHS = ['/maintenance', '/ktx-3d', '/facilities', '/shift-handover', '/profile'];

/**
 * AppShell — Khung điều hướng bền vững (mounted 1 lần ở RootLayout),
 * không hủy Sidebar / GlobalTopBar / MobileBottomNav / CommandPalette khi chuyển trang.
 */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const { currentUser, isTechnician, loading } = useAuth();
  const { selectedKtxScope, setSelectedKtxScope } = useOperations();
  const { zones: ktxZones } = useKtxZones();
  const router = useRouter();
  const pathname = usePathname();

  const isPublicPath = PUBLIC_PATHS.some(p => pathname?.startsWith(p));
  const isTechnicianRestricted =
    Boolean(currentUser) &&
    isTechnician &&
    !isPublicPath &&
    !TECHNICIAN_ALLOWED_PATHS.some(p => pathname?.startsWith(p));

  const hub=useHubView(currentUser?.id,currentUser?.role==='super_admin');
  const activeZones = useMemo(
    ()=>{const list=hub.options(ktxZones.map(z=>z.name),ktxZones).shown;return ktxZones.filter(z=>list.includes(z.name))},[hub,ktxZones]
  );

  const showConsolidatedStrip =
    !isTechnician &&
    !isPublicPath &&
    isAllKtxScope(selectedKtxScope) &&
    activeZones.length > 1;

  useEffect(() => {
    if (!loading && !currentUser && !isPublicPath) {
      router.replace('/sign-up-login');
    } else if (!loading && isTechnicianRestricted) {
      router.replace('/maintenance');
    }
  }, [loading, currentUser, isPublicPath, isTechnicianRestricted, router]);

  if(!loading && currentUser?.role==='medical'&&!isPublicPath)return <MedicalWorkspace key={currentUser.id}/>;
  if (isPublicPath) {
    return (
      <div className="bg-architectural min-h-screen" suppressHydrationWarning>
        {children}
        <OfflineIndicator />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-architectural" suppressHydrationWarning>
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <CraftIconBadge icon={Building2} badgeIcon={ShieldCheck} tone="blue" size="xl" interactive={false} />
            <span className="absolute -inset-2 rounded-3xl border border-pri2/30 animate-ping opacity-30 pointer-events-none" />
          </div>
          <div className="text-center space-y-1">
            <p className="text-sm font-bold text-tx tracking-tight">Hệ Thống Quản Lý Ký Túc Xá</p>
            <p className="text-xs text-mu">Đang xác thực phiên làm việc...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!currentUser || isTechnicianRestricted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-architectural" suppressHydrationWarning>
        <div className="flex flex-col items-center gap-4">
          <CraftIconBadge icon={Building2} tone="blue" size="lg" interactive={false} />
          <p className="text-xs font-medium text-mu">
            {isTechnicianRestricted ? 'Đang chuyển đến Trung tâm Kỹ thuật & Bảo trì...' : 'Đang chuyển hướng...'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="pvt-workspace flex min-h-screen lg:h-screen lg:overflow-hidden bg-architectural" suppressHydrationWarning>
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col lg:h-screen lg:overflow-hidden">
        <GlobalTopBar />
        {hub.preview.length>0&&<aside className="px-4 py-2 text-sm bg-amber-100 text-amber-950 flex flex-wrap gap-3 justify-between items-center"><span>Xem thử ẩn {hub.preview.join(', ')} · Dữ liệu thật vẫn có thể ghi</span><button type="button" className="underline font-semibold" onClick={()=>hub.simulate([])}>Kết thúc xem thử</button></aside>}
        {showConsolidatedStrip && (
          <div
            aria-label="Chỉ báo chế độ hợp nhất đa khu KTX"
            className="hidden lg:flex items-center justify-between gap-3 px-5 h-7 shrink-0 bg-surf/85 border-b border-bdr text-[11px] text-mu"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Layers size={12} className="text-lnk shrink-0" />
              <span className="font-semibold text-tx">Chế độ hợp nhất</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{activeZones.length} khu đang vận hành</span>
            </div>
            <div className="flex items-center gap-3 overflow-x-auto scrollbar-none">
              <span className="text-[10.5px] text-ic shrink-0">Mở độc lập:</span>
              {activeZones.slice(0, 6).map(z => {
                const meta = resolveKtxZoneMeta(z.name, ktxZones);
                const accent = getKtxAccentToken(meta.accent_color);
                return (
                  <button
                    key={z.name}
                    type="button"
                    onClick={() => setSelectedKtxScope(z.name)}
                    title={`Chuyển sang chế độ độc lập: ${z.name}`}
                    className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-tx/80 hover:text-lnk transition-colors cursor-pointer shrink-0"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${accent.dotClass}`} />
                    <span>{meta.code}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <main
          className="flex-1 min-w-0 overflow-x-clip lg:overflow-y-auto pt-[calc(52px+env(safe-area-inset-top,0px))] pb-[calc(76px+env(safe-area-inset-bottom,0px))] lg:pt-0 lg:pb-0"
          suppressHydrationWarning
        >
          <PageReveal routeKey={pathname || '/'}>{children}</PageReveal>
        </main>
      </div>
      <MobileBottomNav />
      <GlobalInspectorDrawer />
      <UnifiedActionInboxDrawer />
      <SystemIntegrityModal />
      <CommandPalette />
      <OfflineIndicator />
    </div>
  );
}
