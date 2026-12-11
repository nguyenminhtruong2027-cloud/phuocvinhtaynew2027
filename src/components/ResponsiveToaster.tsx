'use client';

import React, { useEffect, useState } from 'react';
import { Toaster } from 'sonner';

/**
 * ResponsiveToaster — Trên di động (< 1024px) hiển thị ở đỉnh trên ngay dưới thanh đầu trang
 * để không bao giờ đè lên thanh điều hướng đáy (MobileBottomNav) hay nút hành động cuối trang.
 * Trên máy tính (≥ 1024px) giữ nguyên góc dưới phải.
 */
export default function ResponsiveToaster() {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    if (mq.addEventListener) {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
  }, []);

  return (
    <Toaster
      position={isMobile ? 'top-center' : 'bottom-right'}
      offset={isMobile ? 'calc(58px + env(safe-area-inset-top, 0px))' : 16}
      richColors
      closeButton
    />
  );
}
