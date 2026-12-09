import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import AdminHubClient from './components/AdminHubClient';

export const metadata = {
  title: 'Quản Trị Hệ Thống | KTX Phước Vĩnh Tây',
};

export default function UserManagementPage() {
  return (
    <AppLayout>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 border-2 border-pri border-t-transparent rounded-full animate-spin" />
          </div>
        }
      >
        <AdminHubClient />
      </Suspense>
    </AppLayout>
  );
}
