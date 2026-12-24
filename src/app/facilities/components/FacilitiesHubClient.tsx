'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Box, Building2, CalendarCheck2, ExternalLink, Loader2, MapPin, Wrench } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import FacilitiesClient from './FacilitiesClient';

const MaintenanceCenterClient = dynamic(
  () => import('@/app/maintenance/components/MaintenanceCenterClient'),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
        <Loader2 size={18} className="animate-spin text-pri2" />
        <span>Đang tải Kỹ thuật & Bảo trì...</span>
      </div>
    ),
  }
);

const PreventiveMaintenanceTab = dynamic(() => import('./PreventiveMaintenanceTab'), {
  ssr: false,
  loading: () => (
    <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
      <Loader2 size={18} className="animate-spin text-pri2" />
      <span>Đang tải Lịch Bảo dưỡng Định kỳ...</span>
    </div>
  ),
});

const Ktx3DTestClient = dynamic(
  () => import('@/app/ktx-3d-test/components/Ktx3DTestClient'),
  {
    ssr: false,
    loading: () => (
      <div className="h-[calc(100vh-11rem)] rounded-2xl bg-[#0b1220] flex flex-col items-center justify-center gap-2.5 text-slate-300">
        <Loader2 size={24} className="animate-spin text-blue-400" />
        <p className="text-xs font-semibold">Đang khởi tạo Bản đồ 3D Ký túc xá...</p>
      </div>
    ),
  }
);

const KtxZonesManagerTab = dynamic(() => import('./KtxZonesManagerTab'), {
  ssr: false,
  loading: () => (
    <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
      <Loader2 size={18} className="animate-spin text-pri2" />
      <span>Đang tải Trung tâm Đa Khu KTX...</span>
    </div>
  ),
});

type FacilitiesHubTab = 'maintenance' | 'preventive' | 'facilities' | 'zones' | '3d';

function isValidFacTab(v: string | null | undefined): v is FacilitiesHubTab {
  return (
    v === 'maintenance' ||
    v === 'preventive' ||
    v === 'facilities' ||
    v === 'zones' ||
    v === '3d'
  );
}

export default function FacilitiesHubClient() {
  const searchParams = useSearchParams();
  const { isTechnician } = useAuth();

  const [activeTab, setActiveTab] = useState<FacilitiesHubTab>(() => {
    const t = searchParams?.get('tab');
    if (isValidFacTab(t)) return t;
    return 'maintenance';
  });

  useEffect(() => {
    const t = searchParams?.get('tab');
    if (isValidFacTab(t)) {
      setActiveTab(t);
    } else if (!t) {
      setActiveTab(isTechnician ? 'maintenance' : 'facilities');
    }
  }, [searchParams, isTechnician]);

  const switchTab = (next: FacilitiesHubTab) => {
    setActiveTab(next);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', next);
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  };

  return (
    <div className="w-full">
      {/* Unified Top Hub Navigation Bar (né thanh đầu trang di động tự động) */}
      <div className="mobile-sticky-below-header z-20 bg-side/95 backdrop-blur border-b border-bdr px-3 sm:px-6 py-2 sm:py-2.5">
        <div className="max-w-screen-2xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr overflow-x-auto max-w-full scrollbar-thin">
            {[
              { id: 'maintenance' as FacilitiesHubTab, label: 'Kỹ thuật & Bảo trì', icon: Wrench },
              { id: 'preventive' as FacilitiesHubTab, label: 'Bảo dưỡng định kỳ', icon: CalendarCheck2 },
              { id: 'facilities' as FacilitiesHubTab, label: 'CSVC & Phòng', icon: Building2 },
              ...(!isTechnician
                ? [{ id: 'zones' as FacilitiesHubTab, label: 'Khu KTX (Multi-Hub)', icon: MapPin }]
                : []),
              { id: '3d' as FacilitiesHubTab, label: 'Bản đồ 3D', icon: Box },
            ].map(tab => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-0 px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'bg-pri text-white shadow-sm' : 'text-mu hover:text-tx hover:bg-act/60'
                  }`}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === '3d' && (
            <Link
              href="/ktx-3d"
              className="inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-0 px-3 py-1.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-lnk transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink size={13} />
              <span>Mở 3D toàn màn hình</span>
            </Link>
          )}
        </div>
      </div>

      {activeTab === 'maintenance' && <MaintenanceCenterClient />}
      {activeTab === 'preventive' && <PreventiveMaintenanceTab />}
      {activeTab === 'facilities' && <FacilitiesClient />}
      {activeTab === 'zones' && !isTechnician && <KtxZonesManagerTab />}
      {activeTab === '3d' && (
        <div className="p-2.5 sm:p-4">
          <div className="rounded-2xl overflow-hidden border border-bdr2 h-[calc(100dvh-13.5rem)] lg:h-[calc(100vh-10rem)]">
            <Ktx3DTestClient />
          </div>
        </div>
      )}
    </div>
  );
}
