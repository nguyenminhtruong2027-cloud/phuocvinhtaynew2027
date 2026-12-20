import React from 'react';
import Link from 'next/link';
import { Home, SearchX, ArrowLeft } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-[calc(100dvh-4rem)] flex items-center justify-center p-6 bg-page text-tx">
      <div className="w-full max-w-md rounded-2xl border border-bdr bg-surf p-6 sm:p-8 text-center space-y-5 shadow-lg">
        <div className="mx-auto w-12 h-12 rounded-2xl tint-wn border border-wn/30 flex items-center justify-center text-wn">
          <SearchX size={24} />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-mono font-bold uppercase tracking-widest text-mu">Lỗi 404</p>
          <h1 className="text-lg sm:text-xl font-extrabold text-tx">Không tìm thấy trang này</h1>
          <p className="text-xs sm:text-sm text-mu leading-relaxed">
            Đường dẫn có thể đã thay đổi, bị gỡ bỏ hoặc gõ nhầm. Vui lòng quay lại trang chính để tiếp tục làm việc.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
          <Link
            href="/"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-pri text-white text-xs font-bold hover:opacity-90 transition-opacity"
          >
            <Home size={14} />
            <span>Về Tổng quan</span>
          </Link>
          <Link
            href="/bed-management"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-bdr2 bg-page hover:bg-act text-xs font-bold text-tx transition-colors"
          >
            <ArrowLeft size={14} />
            <span>Phòng &amp; Giường</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
