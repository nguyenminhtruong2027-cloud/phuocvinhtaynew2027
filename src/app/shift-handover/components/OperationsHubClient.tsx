'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { ClipboardCheck, DoorOpen, GitPullRequestArrow, Loader2, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import {
  fetchWorkflowProposals,
  WORKFLOW_PROPOSALS_UPDATED_EVENT,
} from '@/lib/workflowProposals';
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

const GateControlTab = dynamic(() => import('./GateControlTab'), {
  ssr: false,
  loading: () => (
    <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
      <Loader2 size={18} className="animate-spin text-pri2" />
      <span>Đang tải Sổ Cổng & Giới Nghiêm...</span>
    </div>
  ),
});

const WorkflowProposalsTab = dynamic(() => import('./WorkflowProposalsTab'), {
  ssr: false,
  loading: () => (
    <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
      <Loader2 size={18} className="animate-spin text-pri2" />
      <span>Đang tải Đề xuất & Duyệt liên dãy...</span>
    </div>
  ),
});

type OpsTab = 'handover' | 'gate' | 'proposals' | 'security';

function parseOpsTab(raw: string | null | undefined, isTechnician: boolean): OpsTab {
  if (isTechnician) return 'handover';
  if (raw === 'gate' || raw === 'proposals' || raw === 'security' || raw === 'handover') {
    return raw;
  }
  return 'handover';
}

export default function OperationsHubClient() {
  const searchParams = useSearchParams();
  const { isTechnician } = useAuth();

  const [activeTab, setActiveTab] = useState<OpsTab>(() =>
    parseOpsTab(searchParams?.get('tab'), isTechnician)
  );
  const [pendingProposalsCount, setPendingProposalsCount] = useState(0);

  const loadPendingProposalsCount = useCallback(async () => {
    if (isTechnician) {
      setPendingProposalsCount(0);
      return;
    }
    try {
      const list = await fetchWorkflowProposals();
      setPendingProposalsCount(list.filter(p => p.status === 'pending').length);
    } catch {
      // non-blocking
    }
  }, [isTechnician]);

  useEffect(() => {
    void loadPendingProposalsCount();
    if (typeof window === 'undefined' || isTechnician) return;
    const onUpdated = () => void loadPendingProposalsCount();
    window.addEventListener(WORKFLOW_PROPOSALS_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(WORKFLOW_PROPOSALS_UPDATED_EVENT, onUpdated);
  }, [loadPendingProposalsCount, isTechnician]);

  useEffect(() => {
    const t = searchParams?.get('tab');
    if (isTechnician) {
      setActiveTab('handover');
    } else if (t) {
      setActiveTab(parseOpsTab(t, false));
    }
  }, [searchParams, isTechnician]);

  const switchTab = (next: OpsTab) => {
    if (isTechnician && next !== 'handover') return;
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
                { id: 'handover' as OpsTab, label: 'Sổ Giao Ca 24/7', icon: ClipboardCheck, badge: 0 },
                { id: 'gate' as OpsTab, label: 'Sổ Cổng & Giới Nghiêm', icon: DoorOpen, badge: 0 },
                {
                  id: 'proposals' as OpsTab,
                  label: 'Đề xuất & Duyệt liên dãy',
                  icon: GitPullRequestArrow,
                  badge: pendingProposalsCount,
                },
                { id: 'security' as OpsTab, label: 'An Ninh & Kỷ Luật', icon: ShieldAlert, badge: 0 },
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
                    {tab.badge > 0 && (
                      <span
                        className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-extrabold font-tabular ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-dgrbg text-dgr border border-dgr/35'
                        }`}
                      >
                        {tab.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {(activeTab === 'handover' || isTechnician) && <ShiftHandoverClient />}
      {!isTechnician && activeTab === 'gate' && <GateControlTab />}
      {!isTechnician && activeTab === 'proposals' && <WorkflowProposalsTab />}
      {!isTechnician && activeTab === 'security' && <SecurityDisciplineClient />}
    </div>
  );
}
