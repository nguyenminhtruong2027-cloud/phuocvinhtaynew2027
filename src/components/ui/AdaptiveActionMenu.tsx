'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface AdaptiveActionMenuProps {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  title?: string;
  width?: number;
  align?: 'left' | 'right';
  children: React.ReactNode;
}

const MOBILE_BREAKPOINT = 640;
const VIEWPORT_MARGIN = 12;

export function AdaptiveActionMenu({
  open,
  onClose,
  anchorRef,
  title = 'Công cụ & Thao tác',
  width = 240,
  align = 'right',
  children,
}: AdaptiveActionMenuProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number; ready: boolean }>({
    top: 0,
    left: VIEWPORT_MARGIN,
    maxHeight: 420,
    ready: false,
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const computePosition = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const mobile = vw < MOBILE_BREAKPOINT;
      setIsMobile(mobile);

      if (mobile) {
        setPos({ top: 0, left: 0, maxHeight: Math.floor(vh * 0.75), ready: true });
        return;
      }

      const anchor = anchorRef.current;
      if (!anchor) return;

      const rect = anchor.getBoundingClientRect();
      const panelEl = panelRef.current;
      const panelWidth = Math.min(width, vw - VIEWPORT_MARGIN * 2);
      const measuredHeight = panelEl ? panelEl.offsetHeight : 280;

      // Preferred horizontal alignment, then strictly clamped inside viewport
      const rawLeft = align === 'right' ? rect.right - panelWidth : rect.left;
      const clampedLeft = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rawLeft, vw - panelWidth - VIEWPORT_MARGIN)
      );

      // Flip upward if insufficient space below and more space above
      const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN;
      const spaceAbove = rect.top - VIEWPORT_MARGIN;
      const openAbove = spaceBelow < measuredHeight + 8 && spaceAbove > spaceBelow;

      const top = openAbove
        ? Math.max(VIEWPORT_MARGIN, rect.top - Math.min(measuredHeight, spaceAbove) - 6)
        : Math.min(vh - VIEWPORT_MARGIN - 80, rect.bottom + 6);

      const maxHeight = Math.max(
        180,
        Math.min(480, openAbove ? spaceAbove - 8 : spaceBelow - 8)
      );

      setPos({ top, left: clampedLeft, maxHeight, ready: true });
    };

    computePosition();
    const rafId = window.requestAnimationFrame(computePosition);

    const onResize = () => computePosition();
    const onScroll = () => computePosition();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, anchorRef, width, align]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [open, onClose, anchorRef]);

  if (!open || !mounted || typeof document === 'undefined') return null;

  if (isMobile) {
    return createPortal(
      <div
        className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 backdrop-blur-[2px] fade-in"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={e => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={panelRef}
          className="w-full max-w-lg bg-surf border-t border-bdr2 rounded-t-3xl shadow-2xl overflow-hidden sheet-enter-bottom flex flex-col"
          style={{ maxHeight: `${pos.maxHeight}px` }}
        >
          <div className="flex justify-center pt-2.5 pb-1 shrink-0">
            <div className="w-10 h-1 rounded-full bg-bdr2" />
          </div>
          <div className="flex items-center justify-between px-4 pb-2.5 pt-0.5 border-b border-bdr shrink-0">
            <span className="text-sm font-bold text-tx">{title}</span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng menu"
              className="p-1.5 rounded-xl text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
          <div className="p-2 pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto space-y-1 [&_button]:min-h-[42px] [&_a]:min-h-[42px]">
            {children}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      ref={panelRef}
      role="menu"
      className="fixed z-[80] rounded-xl dropdown-menu-panel p-1.5 space-y-0.5 overflow-y-auto fade-in"
      style={{
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        width: `${width}px`,
        maxHeight: `${pos.maxHeight}px`,
        visibility: pos.ready ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>,
    document.body
  );
}
