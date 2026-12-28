import React from 'react';
import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import ResponsiveToaster from '@/components/ResponsiveToaster';
import '../styles/tailwind.css';
import '@/styles/index.css';
import '@/styles/workspace.css';
import '@/styles/v7.css';
import { AuthProvider } from '@/context/AuthContext';
import { AuditProvider } from '@/context/AuditContext';
import { WorkerProvider } from '@/context/WorkerContext';
import { OperationsProvider } from '@/context/OperationsContext';
import { PresenceProvider } from '@/context/PresenceContext';
import { WorkspaceProvider } from '@/context/WorkspaceContext';
import { MotionProvider } from '@/components/ui/MotionPrimitives';
import AppShell from '@/components/AppShell';
import AppErrorBoundary from '@/components/AppErrorBoundary';
import { ConfirmDialogHost } from '@/components/ui/ConfirmDialog';

const jakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['500', '600', '700'],
  variable: '--font-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  themeColor: '#0f172a',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'KTX Phước Vĩnh Tây — Quản Lý Ký Túc Xá Công Nhân',
  description: 'Hệ thống quản lý ký túc xá nội bộ cho công nhân xây dựng — theo dõi phòng, công nhân và tổ trưởng tại KTX Phước Vĩnh Tây.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'KTX PVT',
  },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', type: 'image/x-icon' },
    ],
    apple: '/apple-touch-icon.png',
  },
};

// Only the shell is prerendered. Authenticated data loads in client providers.

// Áp data-theme trước khi render để không bị nháy sai màu (no-flash).
const THEME_NO_FLASH_SCRIPT = `(function(){
  var root=document.documentElement;
  try {
    var raw=localStorage.getItem('ktx-theme');
    var colors={executive:'#0E1F1C',light:'#F5F7FB',midnight:'#090E1B',minimal:'#f8f9fa'};
    var media=window.matchMedia('(prefers-color-scheme: dark)');
    root.dataset.follow=String(raw==='auto');
    function paint(theme){
      root.dataset.theme=theme;
      var meta=document.querySelector('meta[name="theme-color"]');
      if(meta)meta.content=colors[theme];
    }
    function follow(){
      if(root.dataset.follow!=='true')return;
      paint(media.matches?'midnight':'executive');
      window.dispatchEvent(new CustomEvent('ktx:theme-changed',{detail:{theme:root.dataset.theme}}));
    }
    if(raw==='auto')follow();
    else paint(Object.prototype.hasOwnProperty.call(colors,raw)?raw:'executive');
    ['density','scale','layout'].forEach(function(k){
      root.dataset[k]=localStorage.getItem('ktx-ui-'+k)||'standard';
    });
    media.addEventListener('change',follow);
  }catch(e){if(!root.dataset.theme)root.dataset.theme='executive';}
})();`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" className={`${jakartaSans.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body className={jakartaSans.className} suppressHydrationWarning>
        <script dangerouslySetInnerHTML={{ __html: THEME_NO_FLASH_SCRIPT }} />
        <MotionProvider>
          <AppErrorBoundary>
            <AuthProvider>
              <AuditProvider>
                <WorkerProvider>
                  <OperationsProvider>
                    <PresenceProvider>
                      <WorkspaceProvider>
                        <AppShell>{children}</AppShell>
                      </WorkspaceProvider>
                    </PresenceProvider>
                  </OperationsProvider>
                </WorkerProvider>
              </AuditProvider>
            </AuthProvider>
          </AppErrorBoundary>
        </MotionProvider>
        <ConfirmDialogHost />
        <ResponsiveToaster />
      </body>
    </html>
  );
}