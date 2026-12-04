import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import ShiftHandoverClient from './components/ShiftHandoverClient';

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
        <ShiftHandoverClient />
      </Suspense>
    </AppLayout>
  );
}
