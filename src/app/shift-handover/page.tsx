import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import OperationsHubClient from './components/OperationsHubClient';

export const metadata = {
  title: 'Trực Ca & An Ninh | KTX Phước Vĩnh Tây',
};

export default function ShiftHandoverPage() {
  return (
    <AppLayout>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 border-2 border-pri border-t-transparent rounded-full animate-spin" />
          </div>
        }
      >
        <OperationsHubClient />
      </Suspense>
    </AppLayout>
  );
}
