import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import FacilitiesHubClient from './components/FacilitiesHubClient';

export const metadata = {
  title: 'Cơ Sở & Bảo Trì | KTX Phước Vĩnh Tây',
};

export default function FacilitiesPage() {
  return (
    <AppLayout>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-16">
            <div className="w-8 h-8 border-2 border-pri border-t-transparent rounded-full animate-spin" />
          </div>
        }
      >
        <FacilitiesHubClient />
      </Suspense>
    </AppLayout>
  );
}
