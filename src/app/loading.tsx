import React from 'react';

export default function Loading() {
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4 animate-pulse" aria-busy="true" aria-label="Đang tải trang">
      <div className="h-8 w-56 rounded-xl bg-surf border border-bdr" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="h-24 rounded-2xl bg-surf border border-bdr" />
        <div className="h-24 rounded-2xl bg-surf border border-bdr" />
        <div className="h-24 rounded-2xl bg-surf border border-bdr" />
        <div className="h-24 rounded-2xl bg-surf border border-bdr" />
      </div>
      <div className="h-64 rounded-2xl bg-surf border border-bdr" />
    </div>
  );
}
