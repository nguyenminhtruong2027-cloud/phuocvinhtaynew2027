import React from 'react';
import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import ResponsiveToaster from '@/components/ResponsiveToaster';
import '../styles/tailwind.css';
import '@/styles/index.css';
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

export const dynamic = 'force-dynamic';

// Áp data-theme trước khi render để không bị nháy sai màu (no-flash).
const THEME_NO_FLASH_SCRIPT = `(function(){try{var raw=localStorage.getItem('ktx-theme');if(raw==='paper')raw='executive';var t=(raw==='light'||raw==='midnight'||raw==='executive')?raw:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'midnight');if(raw&&raw!==t||localStorage.getItem('ktx-theme')==='paper'){localStorage.setItem('ktx-theme',t);}document.documentElement.setAttribute('data-theme',t);var mc={midnight:'#090E1B',light:'#F5F7FB',executive:'#0E1F1C'}[t]||'#090E1B';var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',mc);}catch(e){document.documentElement.setAttribute('data-theme','midnight');}})();`;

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