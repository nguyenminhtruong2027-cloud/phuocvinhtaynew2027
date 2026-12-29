'use client';
import { useHubFilter } from '@/lib/useHubView';
import { useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useKtxStructure } from '@/lib/ktxStructure';
/** Get current Vietnam time (UTC+7) as ISO string */
export function nowVN(): string {
  const now = new Date();
  const vnOffset = 7 * 60;
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + vnOffset * 60000).toISOString();
}

/** Format a date string to DD/MM/YYYY in UTC+7 */
export function formatDateVN(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const vnOffset = 7 * 60;
  const utc = d.getTime() + d.getTimezoneOffset() * 60000;
  const vnDate = new Date(utc + vnOffset * 60000);
  return `${vnDate.getDate().toString().padStart(2,'0')}/${(vnDate.getMonth()+1).toString().padStart(2,'0')}/${vnDate.getFullYear()}`;
}

export function normalizePhong(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const clean = trimmed.replace(/^(?:phòng|p[.\s]*)\s*/i, '').trim();
  const num = parseInt(clean, 10);
  if (!isNaN(num) && /^\d+$/.test(clean)) return String(num);
  return clean || trimmed;
}
export function useLiveStructure() {
  const {currentUser} = useAuth();
  const {visible} = useHubFilter(currentUser?.id, currentUser?.role === 'super_admin');
  const {ktxNames, ktxGroups} = useKtxStructure();
  return {visible, ktxGroups, ktxNames: useMemo(() => ktxNames.filter(visible), [ktxNames, visible])};
}

