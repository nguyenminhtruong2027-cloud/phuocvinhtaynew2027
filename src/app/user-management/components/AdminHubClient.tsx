'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { ClipboardList, Database, Loader2, UserCog } from 'lucide-react';
import UserManagementClient from './UserManagementClient';

const AuditLogClient = dynamic(
  () => import('@/app/audit-log/components/AuditLogClient'),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
        <Loader2 size={18} className="animate-spin text-pri2" />
        <span>Đang tải Nhật ký hệ thống...</span>
      </div>
    ),
  }
);

const DbHealthClient = dynamic(
  () => import('@/app/db-health/components/DbHealthClient'),
  {
    ssr: false,
    loading: () => (
      <div className="py-16 flex items-center justify-center gap-2 text-xs text-mu">
        <Loader2 size={18} className="animate-spin text-pri2" />
        <span>Đang tải Trung tâm Sức khỏe CSDL...</span>
      </div>
    ),
  }
);

import {useAuth} from '@/context/AuthContext';

const ScopedLog=dynamic(()=>import('./ScopedLog'),{ssr:false});

type AdminTab = 'accounts' | 'audit' | 'db-health';

export default function AdminHubClient() {
  const {canManageAccounts:isAdmin,isSuperAdmin}=useAuth();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<AdminTab>(() => {
    const t = searchParams?.get('tab');
    if (t === 'audit' || t === 'db-health' || t === 'accounts') return t;
    return 'accounts';
  });

  useEffect(() => {
    const t = searchParams?.get('tab');
    if (t === 'audit' || t === 'db-health' || t === 'accounts') {
      setActiveTab(t);
    } else {
      setActiveTab('accounts');
    }
  }, [searchParams]);

  const switchTab = (next: AdminTab) => {
    setActiveTab(next);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', next);
        if (next !== 'audit') url.searchParams.delete('search');
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  };

  return (
    <div className="w-full">
      <div className="mobile-sticky-below-header z-20 bg-side/95 backdrop-blur border-b border-bdr px-3 sm:px-6 py-2 sm:py-2.5">
        <div className="max-w-screen-2xl mx-auto flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr overflow-x-auto max-w-full scrollbar-thin">
            {[
              { id: 'accounts' as AdminTab, label: 'Tài khoản & phân quyền', icon: UserCog },
              { id: 'audit' as AdminTab, label: 'Nhật ký', icon: ClipboardList },
              ...(isSuperAdmin?[{ id: 'db-health' as AdminTab, label: 'CSDL & Sao lưu', icon: Database }]:[]),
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

      {activeTab === 'accounts' && (
        <div className="px-3 sm:px-6 py-4 sm:py-5 max-w-6xl mx-auto w-full">
          <UserManagementClient initialTrial={searchParams?.get("tab") === "v5"} />
        </div>
      )}
      {activeTab === 'audit' && isAdmin && (isSuperAdmin?<AuditLogClient />:<ScopedLog />)}
      {activeTab === 'db-health' && isSuperAdmin && <DbHealthClient />}
    </div>
  );
}
