'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Moon, PanelLeft, Sun } from 'lucide-react';
import {
  applyTheme,
  getCurrentTheme,
  getThemeMeta,
  subscribeThemeChange,
  THEME_OPTIONS,
  type ThemeMode,
  type ThemeOption,
} from '@/lib/themeConfig';

interface ThemeSwitcherProps {
  compact?: boolean;
  variant?: 'popover' | 'segmented';
  placement?: 'up' | 'down';
  align?: 'left' | 'right';
  showLabel?: boolean;
}

function ThemeIcon({ mode, size }: { mode: ThemeMode; size: number }) {
  if (mode === 'light') {
    return <Sun size={size} className="text-wn shrink-0" strokeWidth={2.1} />;
  }
  if (mode === 'executive') {
    return <PanelLeft size={size} className="text-pri2 shrink-0" strokeWidth={2.1} />;
  }
  return <Moon size={size} className="text-lnk shrink-0" strokeWidth={2.1} />;
}

function ThemeSwatchDot({ option, size = 16 }: { option: ThemeOption; size?: number }) {
  const bgStyle = option.splitHex
    ? `linear-gradient(90deg, ${option.splitHex} 0%, ${option.splitHex} 50%, ${option.canvasHex} 50%, ${option.canvasHex} 100%)`
    : option.canvasHex;

  return (
    <span
      aria-hidden="true"
      className="relative inline-flex items-center justify-center rounded-full shrink-0 border border-black/20"
      style={{
        width: size,
        height: size,
        background: bgStyle,
        boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.28)',
      }}
    >
      <span
        className="rounded-full ring-1 ring-white/50"
        style={{
          width: Math.max(6, Math.round(size * 0.42)),
          height: Math.max(6, Math.round(size * 0.42)),
          backgroundColor: option.accentHex,
        }}
      />
    </span>
  );
}

/**
 * ThemeSwitcher — Bộ chọn 3 giao diện (Tối Midnight / Sáng Light / Hai Tông Executive)
 * kèm chấm màu xem trước (chấm chia đôi 50/50 cho Hai Tông), đồng bộ toàn hệ thống qua themeConfig.
 */
export default function ThemeSwitcher({
  compact = false,
  variant = 'popover',
  placement = 'down',
  align = 'right',
  showLabel = true,
}: ThemeSwitcherProps) {
  const [theme, setTheme] = useState<ThemeMode>('midnight');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTheme(getCurrentTheme());
    return subscribeThemeChange(setTheme);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleSelect = (next: ThemeMode) => {
    applyTheme(next);
    setTheme(next);
    setOpen(false);
  };

  const activeMeta = getThemeMeta(theme);

  // ── Variant 1: Inline 3-way segmented selector (Mobile Drawer & full-width settings) ──
  if (variant === 'segmented') {
    return (
      <div
        role="radiogroup"
        aria-label="Chọn giao diện hiển thị"
        className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-page/70 border border-bdr"
      >
        {THEME_OPTIONS.map((opt) => {
          const active = opt.id === theme;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => handleSelect(opt.id)}
              className={`min-h-[44px] px-2 py-1.5 rounded-lg flex flex-col items-center justify-center gap-1 transition-all duration-150 cursor-pointer ${
                active
                  ? 'bg-surf text-tx border border-pri2/60 shadow-sm font-bold'
                  : 'text-mu hover:text-tx hover:bg-act/60 border border-transparent font-medium'
              }`}
            >
              <ThemeSwatchDot option={opt} size={17} />
              <span className="text-[11px] leading-none whitespace-nowrap">{opt.shortLabel}</span>
            </button>
          );
        })}
      </div>
    );
  }

  // ── Variant 2: Popover trigger with preview swatch dot (Desktop Sidebar / Topbar / Login / Portal) ──
  const popoverPosition = [
    placement === 'up' ? 'bottom-full mb-2' : 'top-full mt-2',
    align === 'left' ? 'left-0' : 'right-0',
  ].join(' ');

  return (
    <div ref={rootRef} className="relative inline-flex">
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="menu"
          aria-expanded={open}
          title={`Giao diện: ${activeMeta.label}`}
          aria-label={`Chọn giao diện hiển thị (đang bật: ${activeMeta.label})`}
          className={`group min-h-[36px] px-2 py-1.5 rounded-xl flex items-center gap-1.5 text-nav hover:text-tx hover:bg-act border transition-all duration-150 cursor-pointer ${
            open ? 'bg-act text-tx border-bdr2' : 'border-transparent hover:border-bdr2'
          }`}
        >
          <ThemeIcon mode={theme} size={15} />
          <ThemeSwatchDot option={activeMeta} size={13} />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Chọn giao diện hiển thị (đang bật: ${activeMeta.label})`}
          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-nav hover:text-tx hover:bg-act/80 border transition-all duration-150 cursor-pointer ${
            open ? 'bg-act text-tx border-bdr2' : 'border-transparent hover:border-bdr2'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <ThemeSwatchDot option={activeMeta} size={15} />
            {showLabel && <span className="truncate">{activeMeta.label}</span>}
          </span>
          {showLabel && (
            <ChevronDown
              size={14}
              className={`text-mu shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            />
          )}
        </button>
      )}

      {open && (
        <div
          role="menu"
          aria-label="Danh sách giao diện hiển thị"
          className={`absolute ${popoverPosition} w-64 rounded-xl p-1.5 z-50 dropdown-menu-panel modal-enter`}
        >
          <div className="px-2.5 py-1.5 text-[11px] font-semibold text-mu border-b border-bdr/80 mb-1">
            Giao diện hiển thị
          </div>
          <div className="space-y-0.5">
            {THEME_OPTIONS.map((opt) => {
              const active = opt.id === theme;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => handleSelect(opt.id)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-act text-tx'
                      : 'text-nav hover:bg-act/60 hover:text-tx'
                  }`}
                >
                  <ThemeSwatchDot option={opt} size={19} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-tx truncate">{opt.label}</p>
                    <p className="text-[11px] text-mu truncate">{opt.description}</p>
                  </div>
                  {active && <Check size={14} className="text-pri2 shrink-0" strokeWidth={2.5} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
