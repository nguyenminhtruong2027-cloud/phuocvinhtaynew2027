import React, { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import DbHealthClient from './components/DbHealthClient';

export default function DbHealthPage() {
  return (
    <AppLayout>
      <Suspense fallback={<div className="p-6 text-sm text-mu">Đang tải Trung tâm Sức khỏe CSDL...</div>}>
        <DbHealthClient />
      </Suspense>
    </AppLayout>
  );
}
