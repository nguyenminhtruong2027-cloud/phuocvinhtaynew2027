'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Monitor, Palette, X } from 'lucide-react';
import { applyTheme, deviceTheme, getCurrentTheme, subscribeThemeChange, THEME_OPTIONS, type ThemeMode } from '@/lib/themeConfig';

interface ThemeSwitcherProps {
  compact?: boolean;
  placement?: 'up' | 'down';
  align?: 'left' | 'right';
}

const controls = [
  { key: 'scale', title: 'Cỡ chữ', choices: [['small','Nhỏ'],['standard','Vừa'],['large','Lớn']] },
  { key: 'density', title: 'Khoảng cách', choices: [['compact','Gọn'],['standard','Chuẩn'],['airy','Rộng']] },
  { key: 'layout', title: 'Bố cục', choices: [['standard','Hiện đại'],['classic','Cổ điển']] },
] as const;

function Preferences({onDismiss}: {onDismiss: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [theme, setTheme] = useState<ThemeMode>(getCurrentTheme);
  const [auto, setAuto] = useState(document.documentElement.dataset.follow === 'true');
  const [settings, setSettings] = useState(() => ({ ...document.documentElement.dataset }));
  useEffect(() => subscribeThemeChange(next => {
    setTheme(next);
    setAuto(document.documentElement.dataset.follow === 'true');
  }), []);
  useEffect(() => { dialog.current?.showModal(); }, []);

  function choose(key: string, value: string) {
    document.documentElement.dataset[key] = value;
    setSettings(prev => ({ ...prev, [key]: value }));
    try { localStorage.setItem('ktx-ui-' + key, value); } catch {}
  }

  return (
    <dialog onClose={onDismiss} ref={dialog} className="pvt-settings" aria-label="Giao diện"
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Giao diện</h2>
            <p className="text-xs text-mu mt-1">Áp dụng ngay trên trình duyệt này</p>
          </div>
          <button type="button" aria-label="Đóng" className="rounded-full bg-act p-2.5" onClick={() => dialog.current?.close()}><X size={17}/></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(['executive','light','midnight','minimal'] as const).map(id => {
            const option = THEME_OPTIONS.find(o => o.id === id)!;
            const selected = theme === id;
            return <button type="button" key={id} className="pvt-sample" aria-pressed={selected}
              onClick={() => applyTheme(id)}>
              <span aria-hidden="true" className="pvt-mini" style={{background:option.canvasHex}}>
                <span style={{background:option.splitHex || option.surfaceHex}}><i style={{background:option.accentHex}}/></span>
                <span style={{background:option.surfaceHex}}><i style={{background:option.accentHex}}/></span>
                <span style={{background:option.surfaceHex}}/><span style={{background:option.surfaceHex}}/>
              </span>
              <span className="flex items-center justify-between gap-1 text-xs font-bold">{option.label}{selected && <Check size={15} className="text-lnk"/>}</span>
            </button>;
          })}
        </div>
        <button type="button" className="flex items-center gap-2 w-full text-left" role="switch" aria-checked={auto}
          onClick={() => applyTheme(auto ? theme : deviceTheme(), !auto)}>
          <Monitor size={17} className="text-mu"/>
          <span className="flex-1 text-sm font-semibold">Theo thiết bị<span className="block text-xs font-normal text-mu">Sáng dùng Emerald Pro, tối dùng Midnight</span></span>
          <span className={'p-1 rounded-full w-10 flex ' + (auto ? 'bg-pri justify-end' : 'bg-ic')}><span className="bg-white rounded-full w-4 h-4"/></span>
        </button>
        <div className="border-t border-bdr pt-3 space-y-3">
          {controls.map(({key,title,choices}) => <div className="pvt-setting-row" role="group" aria-label={title} key={key}>
            <span className="text-sm font-semibold">{title}</span>
            <div className="flex rounded-xl p-1 bg-act">
              {choices.map(([value,label]) => <button type="button" key={value}
                aria-pressed={(settings[key] || 'standard') === value}
                onClick={() => choose(key,value)}>{label}</button>)}
            </div>
          </div>)}
        </div>
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-bdr text-sm font-semibold">
          <button type="button" className="text-mu py-2" onClick={() => {
            applyTheme('executive');
            controls.forEach(({key}) => choose(key,'standard'));
          }}>Về mặc định</button>
          <button type="button" className="bg-pri text-white rounded-xl px-6 py-2.5" onClick={() => dialog.current?.close()}>Xong</button>
        </div>
      </div>
    </dialog>
  );
}

export default function ThemeSwitcher({compact}: ThemeSwitcherProps) {
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" aria-label="Tùy chỉnh giao diện" title="Tùy chỉnh giao diện" aria-haspopup="dialog"
      className="inline-flex items-center justify-center gap-2 text-nav bg-surf border border-bdr hover:bg-act rounded-xl p-2 text-xs font-semibold"
      onClick={() => setOpen(true)}>
      <Palette size={16}/>{!compact && 'Giao diện'}
    </button>
    {open && createPortal(<Preferences onDismiss={() => setOpen(false)} />, document.body)}
  </>;
}
