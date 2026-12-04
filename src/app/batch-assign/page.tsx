import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import BatchAssignClient from './components/BatchAssignClient';

export default function BatchAssignPage() {
  return (
    <AppLayout>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 border-2 border-pri border-t-transparent rounded-full animate-spin" />
          </div>
        }
      >
        <BatchAssignClient />
      </Suspense>
    </AppLayout>
  );
}
