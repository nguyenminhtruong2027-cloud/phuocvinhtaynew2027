'use client';

import React from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Global runtime Error Boundary protecting 24/7 operational workstations
 * from turning into a blank screen when an isolated widget crashes.
 */
export default class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Đã xảy ra sự cố hiển thị không mong muốn.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[AppErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    this.setState({ hasError: false, message: '' });
    if (typeof window !== 'undefined') window.location.reload();
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, message: '' });
    if (typeof window !== 'undefined') window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="min-h-screen w-full flex items-center justify-center p-6 bg-canvas text-tx">
        <div className="w-full max-w-md rounded-2xl border border-bdr2 bg-surf p-6 shadow-xl">
          <div className="flex items-center gap-3 mb-3">
            <span className="w-10 h-10 rounded-xl tint-dgr border border-dgr/35 flex items-center justify-center text-dgr shrink-0">
              <AlertTriangle size={20} />
            </span>
            <div>
              <h1 className="text-base font-bold text-tx">Màn hình gặp sự cố hiển thị</h1>
              <p className="text-xs text-mu">Dữ liệu trên máy chủ vẫn an toàn.</p>
            </div>
          </div>

          <p className="text-xs text-mu bg-canvas border border-bdr rounded-xl p-3 mb-4 break-words font-mono">
            {this.state.message}
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-pri text-primary-foreground text-xs font-bold hover:opacity-95 transition-opacity cursor-pointer"
            >
              <RefreshCw size={14} />
              Tải lại trang
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-act border border-bdr2 text-tx text-xs font-semibold hover:bg-canvas transition-colors cursor-pointer"
            >
              <Home size={14} />
              Về Tổng quan
            </button>
          </div>
        </div>
      </div>
    );
  }
}
