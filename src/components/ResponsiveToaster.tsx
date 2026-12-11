'use client';

import React, { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import {
  getCurrentTheme,
  isLightSurfaceTheme,
  subscribeThemeChange,
  type ThemeMode,
} from '@/lib/themeConfig';

/**
 * ResponsiveToaster — Trên di động (< 1024px) hiển thị ở đỉnh trên ngay dưới thanh đầu trang
 * để không bao giờ đè lên thanh điều hướng đáy (MobileBottomNav) hay nút hành động cuối trang.
 * Trên máy tính (≥ 1024px) giữ nguyên góc dưới phải và tự đồng bộ theo 3 giao diện (midnight/light/paper).
 */
export default function ResponsiveToaster() {
  const [isMobile, setIsMobile] = useState(false);
  const [appTheme, setAppTheme] = useState<ThemeMode>('midnight');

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

  useEffect(() => {
    setAppTheme(getCurrentTheme());
    return subscribeThemeChange(setAppTheme);
  }, []);

  return (
    <Toaster
      theme={isLightSurfaceTheme(appTheme) ? 'light' : 'dark'}
      position={isMobile ? 'top-center' : 'bottom-right'}
      offset={isMobile ? 'calc(58px + env(safe-area-inset-top, 0px))' : 16}
      richColors
      closeButton
    />
  );
}
