'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { ClipboardCheck, Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import ShiftHandoverClient from './ShiftHandoverClient';

const SecurityDisciplineClient = dynamic(
  () => import('@/app/security/components/SecurityDisciplineClient'),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
        <Loader2 size={18} className="animate-spin text-pri2" />
        <span>Đang tải An ninh, Kỷ luật & Blacklist...</span>
      </div>
    ),
  }
);

type OpsTab = 'handover' | 'security';

export default function OperationsHubClient() {
  const searchParams = useSearchParams();
  const { isTechnician } = useAuth();

  const [activeTab, setActiveTab] = useState<OpsTab>(() => {
    return searchParams?.get('tab') === 'security' ? 'security' : 'handover';
  });

  useEffect(() => {
    const t = searchParams?.get('tab');
    if (t === 'security' && !isTechnician) setActiveTab('security');
    else if (t === 'handover' || isTechnician) setActiveTab('handover');
  }, [searchParams, isTechnician]);

  const switchTab = (next: OpsTab) => {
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
      {!isTechnician && (
        <div className="mobile-sticky-below-header z-20 bg-side/95 backdrop-blur border-b border-bdr px-3 sm:px-6 py-2 sm:py-2.5">
          <div className="max-w-screen-2xl mx-auto flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr overflow-x-auto max-w-full scrollbar-thin">
              {[
                { id: 'handover' as OpsTab, label: 'Sổ Giao Ca 24/7', icon: ClipboardCheck },
                { id: 'security' as OpsTab, label: 'An Ninh & Kỷ Luật', icon: ShieldAlert },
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
          </div>
        </div>
      )}

      {activeTab === 'handover' || isTechnician ? <ShiftHandoverClient /> : <SecurityDisciplineClient />}
    </div>
  );
}
