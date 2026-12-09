import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import DeparturesClient from './components/DeparturesClient';

export const metadata = {
  title: 'Điều chuyển · Nghỉ việc | KTX Phước Vĩnh Tây',
};

export default function DeparturesPage() {
  return (
    <AppLayout>
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 border-2 border-pri border-t-transparent rounded-full animate-spin" />
          </div>
        }
      >
        <DeparturesClient />
      </Suspense>
    </AppLayout>
  );
}
