'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { compareKtxNames } from '@/data/workers';
import {
  invalidateFacilitiesCache,
  normalizeRoomLabel,
} from '@/lib/facilityCapacity';
import { syncBedsForFacilityRoom } from '@/lib/bedSync';
import { invalidateKtxStructureCache, normalizeKtxLabel } from '@/lib/ktxStructure';
import { subscribeTableChanges } from '@/lib/realtimeHub';
import {
  fetchAllSystemSettings,
  invalidateSystemSettingsCache,
  saveSystemSetting,
} from '@/lib/systemSettings';
import { invalidateRoomOrderCache } from '@/lib/roomOrder';
import { rewriteRoomKeyForKtx, validateKtxZoneInput } from '@/lib/hubPolicy';

export type KtxZoneStatus = 'active' | 'onboarding' | 'hidden' | 'archived';
export type KtxLayoutStyle = 'rows' | 'multistory' | 'mixed';
export type KtxRenderProfile = 'vincons_bespoke' | 'parametric_auto';
export type KtxAccentColor = 'emerald' | 'cobalt' | 'amber' | 'indigo' | 'cyan' | 'rose';

export interface KtxAccentToken {
  key: KtxAccentColor;
  label: string;
  dotHex: string;
  dotClass: string;
  textClass: string;
  borderClass: string;
  softBgClass: string;
}

export const KTX_ACCENT_PALETTE: Record<KtxAccentColor, KtxAccentToken> = {
  emerald: {
    key: 'emerald',
    label: 'Ngọc lục bảo',
    dotHex: '#10b981',
    dotClass: 'bg-emerald-500',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    borderClass: 'border-emerald-500/40',
    softBgClass: 'bg-emerald-500/10',
  },
  cobalt: {
    key: 'cobalt',
    label: 'Xanh dương',
    dotHex: '#3b82f6',
    dotClass: 'bg-blue-500',
    textClass: 'text-blue-600 dark:text-blue-400',
    borderClass: 'border-blue-500/40',
    softBgClass: 'bg-blue-500/10',
  },
  amber: {
    key: 'amber',
    label: 'Hổ phách',
    dotHex: '#f59e0b',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-600 dark:text-amber-400',
    borderClass: 'border-amber-500/40',
    softBgClass: 'bg-amber-500/10',
  },
  indigo: {
    key: 'indigo',
    label: 'Tím chàm',
    dotHex: '#6366f1',
    dotClass: 'bg-indigo-500',
    textClass: 'text-indigo-600 dark:text-indigo-400',
    borderClass: 'border-indigo-500/40',
    softBgClass: 'bg-indigo-500/10',
  },
  cyan: {
    key: 'cyan',
    label: 'Lam băng',
    dotHex: '#06b6d4',
    dotClass: 'bg-cyan-500',
    textClass: 'text-cyan-600 dark:text-cyan-400',
    borderClass: 'border-cyan-500/40',
    softBgClass: 'bg-cyan-500/10',
  },
  rose: {
    key: 'rose',
    label: 'San hô',
    dotHex: '#f43f5e',
    dotClass: 'bg-rose-500',
    textClass: 'text-rose-600 dark:text-rose-400',
    borderClass: 'border-rose-500/40',
    softBgClass: 'bg-rose-500/10',
  },
};

export const KTX_ACCENT_KEYS: KtxAccentColor[] = [
  'emerald',
  'cobalt',
  'amber',
  'indigo',
  'cyan',
  'rose',
];

export interface KtxZoneRecord {
  hub_default?: boolean;
  id: string;
  name: string;
  code: string;
  address: string;
  status: KtxZoneStatus;
  layout_style: KtxLayoutStyle;
  render_profile: KtxRenderProfile;
  accent_color: KtxAccentColor;
  aliases: string[];
  manager_note: string;
  hotline?: string;
  manager_name?: string;
  curfew_hour?: number | null;
  tam_tru_limit_days?: number | null;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface KtxRenameImpactPreview {
  workers: number;
  facilities: number;
  beds: number;
  tickets: number;
  registrations: number;
  profiles: number;
  totalEstimated: number;
}

export interface KtxRenameResult {
  oldName: string;
  newName: string;
  usedRpc: boolean;
  totalUpdated: number;
  counts: Record<string, number>;
  settingsUpdated: string[];
}

export interface KtxDeleteImpactPreview {
  activeWorkers: number;
  totalWorkersHistory: number;
  facilities: number;
  daysCount: number;
  beds: number;
  occupiedBeds: number;
  tickets: number;
  registrations: number;
  pendingRegistrations: number;
  pendingCheckouts: number;
  activeReservations: number;
  profiles: number;
  settingsKeysCount: number;
  isHubDefault: boolean;
  isLastActiveZone: boolean;
  blockReasons: string[];
  canDelete: boolean;
}

export interface KtxDeleteResult {
  deletedName: string;
  usedRpc: boolean;
  totalDeleted: number;
  counts: Record<string, number>;
  settingsCleaned: string[];
}

export type RoomNumberingStyle = 'floor' | 'sequential' | 'even' | 'odd';

export interface OnboardingBlockDraft {
  id: string;
  name: string;
  kind: 'accommodation' | 'functional';
  floors: number;
  roomsPerFloor: number;
  numberingStyle: RoomNumberingStyle;
  roomPrefix?: string;
  startNumber?: number;
  startFloor?: number;
  capacityPerRoom: number;
  bunkBedsPerRoom: number;
  acPerRoom: number;
  fansPerRoom: number;
  socketsPerRoom: number;
  lightsPerRoom: number;
  lockersPerRoom: number;
  functionalNames?: string;
}

export interface ProvisionPreviewRoom {
  ktx: string;
  day: string;
  phong_khu_vuc: string;
  floor_number: number;
  room_type: 'accommodation' | 'functional';
  suc_chua: number;
  so_bo_giuong: number;
  dieu_hoa: number;
  quat: number;
  o_cam: number;
  bong_tuyp: number;
  tu: number;
  remote: number;
  ban_an: number;
  ghe_an: number;
  is_visible: boolean;
}

export interface ProvisionProgress {
  phase: 'zone' | 'facilities' | 'beds' | 'done';
  message: string;
  current: number;
  total: number;
}

export interface ProvisionKtxResult {
  zone: KtxZoneRecord;
  roomsCreated: number;
  roomsSkipped?: number;
  bedsCreated: number;
  totalCapacity: number;
  warning?: string;
}

export interface ExpandKtxResult {
  ktxName: string;
  roomsCreated: number;
  roomsSkipped: number;
  bedsCreated: number;
  totalCapacity: number;
  skippedLabels: string[];
}

export const DEFAULT_PRIMARY_ZONE: KtxZoneRecord = {
  id: 'default-pvt-zone',
  name: 'KTX Phước Vĩnh Tây',
  code: 'PVT',
  address: 'Khu dự án Phước Vĩnh Tây, Cần Giuộc, Tây Ninh (Long An cũ)',
  status: 'active',
  layout_style: 'rows',
  render_profile: 'vincons_bespoke',
  accent_color: 'emerald',
  aliases: [],
  manager_note: 'Khu KTX trung tâm chuẩn bản vẽ Vincons 6 dãy.',
  sort_order: 1,
};

const SETTINGS_FALLBACK_KEY = 'ktx_zones_registry_v1';
const LOCAL_STORAGE_KEY = 'ktx_zones_registry_cache_v1';
const ZONES_CACHE_TTL_MS = 10 * 60_000;

let _cachedZones: KtxZoneRecord[] | null = null;
let _cachedZonesAt = 0;
let _catalogLoaded = false;
let _inflightZones: Promise<KtxZoneRecord[]> | null = null;
const _zoneListeners = new Set<(zones: KtxZoneRecord[]) => void>();
let _realtimeUnsub: (() => void) | null = null;

async function fetchAllPaginated<T>(
  queryBuilder: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
  pageSize = 500
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const { data, error } = await queryBuilder(offset, offset + pageSize - 1);
    if (error || !Array.isArray(data) || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

function isTableMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

function isColumnMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache')))
  );
}

function isRpcMissingError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    (msg.includes('function') && msg.includes('does not exist'))
  );
}

export function stripVnAccents(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normMatchKey(input: string): string {
  return stripVnAccents(String(input || ''))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function generateZoneCode(ktxName: string): string {
  const cleaned = stripVnAccents(ktxName)
    .replace(/\b(ktx|ky\s*tuc\s*xa|khu)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'KTX';
  if (words.length === 1) {
    return words[0].slice(0, 4).toUpperCase();
  }
  const initials = words
    .map(w => (/^\d+$/.test(w) ? w.slice(0, 2) : w[0]))
    .join('')
    .toUpperCase();
  return initials.slice(0, 5) || 'KTX';
}

export function pickDefaultAccentForIndex(idx: number): KtxAccentColor {
  return KTX_ACCENT_KEYS[Math.abs(idx) % KTX_ACCENT_KEYS.length] || 'emerald';
}

export function getKtxAccentToken(accent?: string | null): KtxAccentToken {
  const key = String(accent || '').toLowerCase() as KtxAccentColor;
  return KTX_ACCENT_PALETTE[key] || KTX_ACCENT_PALETTE.emerald;
}

export function isOfficialVinconsCampus(ktxName: string): boolean {
  const norm = normMatchKey(ktxName);
  return (
    norm === 'ktx phuoc vinh tay' ||
    norm === 'phuoc vinh tay' ||
    norm.includes('phuoc vinh tay')
  );
}

/**
 * Determines whether a campus should render with the bespoke Vincons 6-row 3D site renderer.
 * Uses the immutable `render_profile` field from `ktx_zones` first so renaming "KTX Phước Vĩnh Tây"
 * never breaks its 3D architectural model.
 */
export function isVinconsZone(ktxName: string, zones?: KtxZoneRecord[]): boolean {
  const clean = normalizeKtxLabel(ktxName);
  if (!clean) return false;
  const list = zones && zones.length > 0 ? zones : _cachedZones || [];
  const normTarget = normMatchKey(clean);
  const found = list.find(
    z =>
      normMatchKey(z.name) === normTarget ||
      (z.aliases || []).some(a => normMatchKey(a) === normTarget)
  );
  if (found) {
    return found.render_profile === 'vincons_bespoke';
  }
  return isOfficialVinconsCampus(clean);
}

/**
 * Resolves any KTX string (including legacy/renamed aliases on printed QR stickers or
 * slightly misspelled Excel cells) to the canonical active zone name in `ktx_zones`.
 */
export function resolveCanonicalKtxName(rawName: string, zones?: KtxZoneRecord[]): string {
  const normalized = normalizeKtxLabel(rawName);
  if (!normalized) return '';
  const list = zones && zones.length > 0 ? zones : _cachedZones || [];
  if (list.length === 0) return normalized;

  const targetNorm = normMatchKey(normalized);

  // 1. Exact canonical match (accent- & case-insensitive)
  const exact = list.find(z => normMatchKey(z.name) === targetNorm);
  if (exact) return exact.name;

  // 2. Alias match (preserves old printed QR stickers after a zone rename or merge)
  const byAlias = list.find(z =>
    (z.aliases || []).some(a => normMatchKey(a) === targetNorm)
  );
  if (byAlias) return byAlias.name;

  // 3. Exact zone code match (e.g. "PVT", "HM1")
  const rawUpper = normalized.toUpperCase();
  const byCode = list.find(z => z.code && z.code.toUpperCase() === rawUpper);
  if (byCode) return byCode.name;

  return normalized;
}

export function inferFloorNumberFromRoom(roomLabel: string, explicitFloor?: number | null): number {
  if (typeof explicitFloor === 'number' && Number.isFinite(explicitFloor) && explicitFloor >= 1 && explicitFloor <= 30) {
    return Math.floor(explicitFloor);
  }
  const raw = (roomLabel || '').trim();
  if (!raw) return 1;

  // Explicit "Tầng 2", "T2", "Lầu 3", "F4"
  const explicitMatch = raw.match(/(?:tầng|tang|lầu|lau|floor|t|f)\s*(\d{1,2})\b/i);
  if (explicitMatch) {
    const fl = parseInt(explicitMatch[1], 10);
    if (Number.isFinite(fl) && fl >= 1 && fl <= 30) return fl;
  }

  // Standard 3-4 digit hotel/dorm numbering: 101..199 -> T1, 201..299 -> T2, 1205 -> T12
  const cleaned = normalizeRoomLabel(raw);
  const digits = cleaned.match(/^(\d{3,4})$/);
  if (digits) {
    const num = parseInt(digits[1], 10);
    if (num >= 100 && num < 1000) {
      const floor = Math.floor(num / 100);
      const unit = num % 100;
      if (floor >= 1 && floor <= 9 && unit >= 1 && unit <= 60) return floor;
    } else if (num >= 1000 && num <= 3099) {
      const floor = Math.floor(num / 100);
      const unit = num % 100;
      if (floor >= 10 && floor <= 30 && unit >= 1 && unit <= 60) return floor;
    }
  }
  return 1;
}

function sanitizeAliases(raw: unknown, canonicalName: string): string[] {
  if (!Array.isArray(raw)) return [];
  const canonNorm = normMatchKey(canonicalName);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = normalizeKtxLabel(String(item || ''));
    const norm = normMatchKey(clean);
    if (!clean || !norm || norm === canonNorm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(clean);
  }
  return out;
}

function sanitizeZoneRecord(raw: Partial<KtxZoneRecord>, idx = 0): KtxZoneRecord | null {
  const name = normalizeKtxLabel(String(raw.name || ''));
  if (!name) return null;
  const code = String(raw.code || '').trim().toUpperCase() || generateZoneCode(name);
  const status: KtxZoneStatus =
    raw.status === 'onboarding' || raw.status === 'hidden' || raw.status === 'archived' ? raw.status : 'active';
  const layout_style: KtxLayoutStyle =
    raw.layout_style === 'multistory' || raw.layout_style === 'mixed' ? raw.layout_style : 'rows';
  const render_profile: KtxRenderProfile =
    raw.render_profile === 'vincons_bespoke' || raw.render_profile === 'parametric_auto'
      ? raw.render_profile
      : isOfficialVinconsCampus(name)
        ? 'vincons_bespoke'
        : 'parametric_auto';
  const rawAccent = String(raw.accent_color || '').toLowerCase() as KtxAccentColor;
  const accent_color: KtxAccentColor = KTX_ACCENT_PALETTE[rawAccent]
    ? rawAccent
    : isOfficialVinconsCampus(name)
      ? 'emerald'
      : pickDefaultAccentForIndex(idx);

  return {
    id: String(raw.id || `zone-${code.toLowerCase()}-${idx}`),
    name,
    code,
    hub_default: raw.hub_default === true,
    address: String(raw.address || '').trim(),
    status,
    layout_style,
    render_profile,
    accent_color,
    aliases: sanitizeAliases(raw.aliases, name),
    manager_note: String(raw.manager_note || '').trim(),
    hotline: typeof raw.hotline === 'string' ? raw.hotline.trim() : '',
    manager_name: typeof raw.manager_name === 'string' ? raw.manager_name.trim() : '',
    curfew_hour:
      typeof raw.curfew_hour === 'number' && Number.isFinite(raw.curfew_hour) && raw.curfew_hour >= 0 && raw.curfew_hour <= 23
        ? Math.floor(raw.curfew_hour)
        : null,
    tam_tru_limit_days:
      typeof raw.tam_tru_limit_days === 'number' && Number.isFinite(raw.tam_tru_limit_days) && raw.tam_tru_limit_days >= 1 && raw.tam_tru_limit_days <= 365
        ? Math.floor(raw.tam_tru_limit_days)
        : null,
    sort_order: Number.isFinite(Number(raw.sort_order)) ? Number(raw.sort_order) : idx + 1,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

function sortZones(zones: Partial<KtxZoneRecord>[]): KtxZoneRecord[] {
  const byKey = new Map<string, KtxZoneRecord>();
  zones.forEach((z, idx) => {
    const clean = sanitizeZoneRecord(z, idx);
    if (!clean) return;
    const key = clean.name.toLowerCase();
    const prev = byKey.get(key);
    if (
      !prev ||
      (!prev.address && clean.address) ||
      (prev.id.startsWith('default-') && !clean.id.startsWith('default-'))
    ) {
      byKey.set(key, clean);
    }
  });
  if (byKey.size === 0) {
    byKey.set(DEFAULT_PRIMARY_ZONE.name.toLowerCase(), DEFAULT_PRIMARY_ZONE);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return compareKtxNames(a.name, b.name);
  });
}

function readLocalZonesCache(): KtxZoneRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortZones(parsed);
  } catch {
    return [];
  }
}

function writeLocalZonesCache(zones: KtxZoneRecord[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(zones));
  } catch {
    // ignore storage quota errors
  }
}

function notifyZoneListeners(zones: KtxZoneRecord[]) {
  _zoneListeners.forEach(fn => {
    try {
      fn(zones);
    } catch {
      // ignore listener errors
    }
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ktx_zones_updated', { detail: zones }));
  }
}

export function invalidateKtxZonesCache() {
  _cachedZones = null;
  _cachedZonesAt = 0;
}

export function resolveKtxZoneMeta(ktxName: string, zones: KtxZoneRecord[]): KtxZoneRecord {
  const cleanName = normalizeKtxLabel(ktxName) || DEFAULT_PRIMARY_ZONE.name;
  const targetNorm = normMatchKey(cleanName);
  const found = zones.find(
    z =>
      normMatchKey(z.name) === targetNorm ||
      (z.aliases || []).some(a => normMatchKey(a) === targetNorm)
  );
  if (found) return found;
  if (isOfficialVinconsCampus(cleanName)) {
    return { ...DEFAULT_PRIMARY_ZONE, name: cleanName };
  }
  const hashIdx = cleanName.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return {
    id: `virtual-${generateZoneCode(cleanName).toLowerCase()}`,
    name: cleanName,
    code: generateZoneCode(cleanName),
    address: '',
    status: 'active',
    layout_style: 'rows',
    render_profile: 'parametric_auto',
    accent_color: pickDefaultAccentForIndex(hashIdx),
    aliases: [],
    manager_note: '',
    sort_order: 99,
  };
}

export async function fetchKtxZones(forceRefresh = false): Promise<KtxZoneRecord[]> {
  const now = Date.now();
  if (!forceRefresh && _cachedZones && now - _cachedZonesAt < ZONES_CACHE_TTL_MS) {
    return _cachedZones;
  }
  if (!forceRefresh && _inflightZones) {
    return _inflightZones;
  }

  _inflightZones = (async () => {
    const supabase = createClient();
    try {
      // 1. Primary table: public.ktx_zones (extended per-zone config + Phase 2 + anon-safe fallback)
      let res = await supabase
        .from('ktx_zones')
        .select('id, name, code, address, status, layout_style, render_profile, accent_color, aliases, manager_note, hotline, manager_name, curfew_hour, tam_tru_limit_days, sort_order, created_at, updated_at, hub_default')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

      if (res.error && (res.error.code === '42501' || String(res.error.message || '').toLowerCase().includes('permission denied'))) {
        // Anon users cannot read manager_note once column-level grant is active
        res = (await supabase
          .from('ktx_zones')
          .select('id, name, code, address, status, layout_style, render_profile, accent_color, aliases, hotline, manager_name, curfew_hour, tam_tru_limit_days, sort_order, created_at, updated_at, hub_default')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true })) as typeof res;
      }

      if (res.error && isColumnMissingError(res.error)) {
        res = (await supabase
          .from('ktx_zones')
          .select('id, name, code, address, status, layout_style, render_profile, accent_color, aliases, manager_note, sort_order, created_at, updated_at, hub_default')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true })) as typeof res;
      }

      if (res.error && isColumnMissingError(res.error)) {
        res = (await supabase
          .from('ktx_zones')
          .select('id, name, code, address, status, layout_style, render_profile, accent_color, aliases, manager_note, sort_order, created_at, updated_at')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true })) as typeof res;
      }

      if (res.error && isColumnMissingError(res.error)) {
        res = (await supabase
          .from('ktx_zones')
          .select('id, name, code, address, status, layout_style, manager_note, sort_order, created_at, updated_at')
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true })) as typeof res;
      }

      if (!res.error && Array.isArray(res.data)) {
        const localFallback = readLocalZonesCache();
        const localById = new Map(localFallback.map(z => [z.name.toLowerCase(), z]));
        const hydrated = (res.data as Partial<KtxZoneRecord>[]).map(row => {
          const prev = localById.get(String(row.name || '').trim().toLowerCase());
          return {
            ...row,
            render_profile: row.render_profile ?? prev?.render_profile,
            accent_color: row.accent_color ?? prev?.accent_color,
            aliases: row.aliases ?? prev?.aliases ?? [],
            hotline: row.hotline ?? prev?.hotline,
            manager_name: row.manager_name ?? prev?.manager_name,
            curfew_hour: row.curfew_hour !== undefined ? row.curfew_hour : prev?.curfew_hour,
            tam_tru_limit_days: row.tam_tru_limit_days !== undefined ? row.tam_tru_limit_days : prev?.tam_tru_limit_days,
          };
        });
        const merged = sortZones(hydrated.length > 0 ? hydrated : [DEFAULT_PRIMARY_ZONE]);
        _cachedZones = merged;
        _cachedZonesAt = Date.now();
        _catalogLoaded = true;
        writeLocalZonesCache(merged);
        notifyZoneListeners(merged);
        return merged;
      }

      if (res.error && !isTableMissingError(res.error)) {
        console.warn('[ktxZones] ktx_zones query warning:', res.error.message);
      }

      // 2. Fallback: system_settings JSON key (zero-downtime before SQL migration)
      const { data: settingsRow } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', SETTINGS_FALLBACK_KEY)
        .maybeSingle();

      if (settingsRow?.value) {
        const parsed =
          typeof settingsRow.value === 'string'
            ? JSON.parse(settingsRow.value)
            : settingsRow.value;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const merged = sortZones(parsed);
          _cachedZones = merged;
          _cachedZonesAt = Date.now();
          _catalogLoaded = true;
          writeLocalZonesCache(merged);
          notifyZoneListeners(merged);
          return merged;
        }
      }
    } catch (err) {
      console.warn('[ktxZones] fallback to local cache:', err);
    }

    const local = readLocalZonesCache();
    const fallback = local.length > 0 ? local : [DEFAULT_PRIMARY_ZONE];
    _cachedZones = fallback;
    _cachedZonesAt = Date.now();
    _catalogLoaded = true;
    return fallback;
  })();

  try {
    return await _inflightZones;
  } finally {
    _inflightZones = null;
  }
}

async function saveZonesToSettingsFallback(zones: KtxZoneRecord[]): Promise<void> {
  const supabase = createClient();
  const payload = JSON.stringify(zones);
  const { error } = await supabase.from('system_settings').upsert(
    {
      key: SETTINGS_FALLBACK_KEY,
      value: payload,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  if (error) {
    console.warn('[ktxZones] system_settings fallback save warning:', error.message);
  }
}

export async function upsertKtxZone(input: {
  id?: string;
  name: string;
  code?: string;
  address?: string;
  status?: KtxZoneStatus;
  layout_style?: KtxLayoutStyle;
  render_profile?: KtxRenderProfile;
  accent_color?: KtxAccentColor;
  aliases?: string[];
  manager_note?: string;
  hotline?: string;
  manager_name?: string;
  curfew_hour?: number | null;
  tam_tru_limit_days?: number | null;
  hub_default?: boolean;
  sort_order?: number;
}): Promise<{ zone: KtxZoneRecord; savedToTable: boolean }> {
  const cleanName = normalizeKtxLabel(input.name);
  if (!cleanName) {
    throw new Error('Tên khu KTX không được để trống.');
  }

  const currentZones = await fetchKtxZones(false);
  const existing = currentZones.find(
    z => (input.id && z.id === input.id) || z.name.toLowerCase() === cleanName.toLowerCase()
  );

  const nextCode = (input.code || existing?.code || generateZoneCode(cleanName)).trim().toUpperCase().slice(0, 8);
  const nextAliases = sanitizeAliases(input.aliases ?? existing?.aliases ?? [], cleanName);

  const validationErrors = validateKtxZoneInput(
    { id: existing?.id || input.id, name: cleanName, code: nextCode, aliases: nextAliases },
    currentZones
  );
  if (validationErrors.length > 0) {
    throw new Error(validationErrors[0]);
  }

  const nextZone: KtxZoneRecord = {
    id:
      existing?.id && !existing.id.startsWith('default-') && !existing.id.startsWith('virtual-')
        ? existing.id
        : input.id && !input.id.startsWith('default-') && !input.id.startsWith('virtual-')
          ? input.id
          : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `zone-${Date.now()}`,
    name: cleanName,
    code: nextCode,
    hub_default: existing?.hub_default === true || input.hub_default === true,
    address: (input.address ?? existing?.address ?? '').trim(),
    status: input.status || existing?.status || 'active',
    layout_style: input.layout_style || existing?.layout_style || 'rows',
    render_profile:
      input.render_profile ||
      existing?.render_profile ||
      (isOfficialVinconsCampus(cleanName) ? 'vincons_bespoke' : 'parametric_auto'),
    accent_color:
      input.accent_color ||
      existing?.accent_color ||
      pickDefaultAccentForIndex(currentZones.length),
    aliases: nextAliases,
    manager_note: (input.manager_note ?? existing?.manager_note ?? '').trim(),
    hotline: (input.hotline ?? existing?.hotline ?? '').trim(),
    manager_name: (input.manager_name ?? existing?.manager_name ?? '').trim(),
    curfew_hour:
      input.curfew_hour === null
        ? null
        : typeof input.curfew_hour === 'number' && Number.isFinite(input.curfew_hour) && input.curfew_hour >= 0 && input.curfew_hour <= 23
          ? Math.floor(input.curfew_hour)
          : existing?.curfew_hour ?? null,
    tam_tru_limit_days:
      input.tam_tru_limit_days === null
        ? null
        : typeof input.tam_tru_limit_days === 'number' && Number.isFinite(input.tam_tru_limit_days) && input.tam_tru_limit_days >= 1 && input.tam_tru_limit_days <= 365
          ? Math.floor(input.tam_tru_limit_days)
          : existing?.tam_tru_limit_days ?? null,
    sort_order:
      typeof input.sort_order === 'number' && Number.isFinite(input.sort_order)
        ? input.sort_order
        : existing?.sort_order ?? currentZones.length + 1,
    updated_at: new Date().toISOString(),
  };

  const supabase = createClient();
  let savedToTable = false;

  try {
    const fullDbRow = {
      name: nextZone.name,
      code: nextZone.code,
      address: nextZone.address,
      status: nextZone.status,
      layout_style: nextZone.layout_style,
      render_profile: nextZone.render_profile,
      accent_color: nextZone.accent_color,
      aliases: nextZone.aliases,
      manager_note: nextZone.manager_note,
      hotline: nextZone.hotline,
      manager_name: nextZone.manager_name,
      curfew_hour: nextZone.curfew_hour,
      tam_tru_limit_days: nextZone.tam_tru_limit_days,
      sort_order: nextZone.sort_order,
      updated_at: nextZone.updated_at,
    };

    let res = await supabase
      .from('ktx_zones')
      .upsert(fullDbRow, { onConflict: 'name' })
      .select('id, name, code, address, status, layout_style, render_profile, accent_color, aliases, manager_note, hotline, manager_name, curfew_hour, tam_tru_limit_days, sort_order, created_at, updated_at, hub_default')
      .maybeSingle();

    if (res.error && isColumnMissingError(res.error)) {
      const extendedDbRow = {
        name: nextZone.name,
        code: nextZone.code,
        address: nextZone.address,
        status: nextZone.status,
        layout_style: nextZone.layout_style,
        render_profile: nextZone.render_profile,
        accent_color: nextZone.accent_color,
        aliases: nextZone.aliases,
        manager_note: nextZone.manager_note,
        sort_order: nextZone.sort_order,
        updated_at: nextZone.updated_at,
      };
      res = (await supabase
        .from('ktx_zones')
        .upsert(extendedDbRow, { onConflict: 'name' })
        .select('id, name, code, address, status, layout_style, render_profile, accent_color, aliases, manager_note, sort_order, created_at, updated_at')
        .maybeSingle()) as typeof res;
    }

    if (res.error && isColumnMissingError(res.error)) {
      const legacyDbRow = {
        name: nextZone.name,
        code: nextZone.code,
        address: nextZone.address,
        status: nextZone.status,
        layout_style: nextZone.layout_style,
        manager_note: nextZone.manager_note,
        sort_order: nextZone.sort_order,
        updated_at: nextZone.updated_at,
      };
      res = (await supabase
        .from('ktx_zones')
        .upsert(legacyDbRow, { onConflict: 'name' })
        .select('id, name, code, address, status, layout_style, manager_note, sort_order, created_at, updated_at')
        .maybeSingle()) as typeof res;
    }

    if (!res.error && res.data) {
      nextZone.id = res.data.id || nextZone.id;
      nextZone.created_at = res.data.created_at;
      if ('hub_default' in res.data) {
        nextZone.hub_default = (res.data as { hub_default?: boolean }).hub_default === true;
      }
      savedToTable = true;
    } else if (res.error && !isTableMissingError(res.error)) {
      throw new Error(res.error.message || 'Không thể lưu cấu hình khu KTX.');
    }
  } catch (err) {
    if (err instanceof Error && !err.message.includes('fetch')) {
      throw err;
    }
    console.warn('[ktxZones] upsert exception:', err);
  }

  const nextList = sortZones([
    ...currentZones.filter(z => z.name.toLowerCase() !== nextZone.name.toLowerCase() && z.id !== nextZone.id),
    nextZone,
  ]);

  if (!savedToTable) {
    await saveZonesToSettingsFallback(nextList);
  }

  _cachedZones = nextList;
  _cachedZonesAt = Date.now();
  writeLocalZonesCache(nextList);
  notifyZoneListeners(nextList);
  invalidateKtxStructureCache();

  return { zone: nextZone, savedToTable };
}

export async function deleteKtxZone(ktxName: string): Promise<void> {
  const cleanName = normalizeKtxLabel(ktxName);
  if (!cleanName) return;

  const supabase = createClient();
  let deletedFromTable = false;
  try {
    const { error } = await supabase.from('ktx_zones').delete().eq('name', cleanName);
    if (!error) {
      deletedFromTable = true;
    } else if (!isTableMissingError(error)) {
      throw error;
    }
  } catch (err) {
    console.warn('[ktxZones] deleteKtxZone warning:', err);
  }

  const currentZones = await fetchKtxZones(false);
  const nextList = sortZones(currentZones.filter(z => z.name.toLowerCase() !== cleanName.toLowerCase()));
  if (!deletedFromTable) {
    await saveZonesToSettingsFallback(nextList);
  }
  _cachedZones = nextList;
  _cachedZonesAt = Date.now();
  writeLocalZonesCache(nextList);
  notifyZoneListeners(nextList);
  invalidateKtxStructureCache();
}

/**
 * Counts how many live records across core tables will be updated by a KTX zone rename or merge.
 */
export async function previewKtxRenameImpact(ktxName: string): Promise<KtxRenameImpactPreview> {
  const clean = normalizeKtxLabel(ktxName);
  if (!clean) {
    return {
      workers: 0,
      facilities: 0,
      beds: 0,
      tickets: 0,
      registrations: 0,
      profiles: 0,
      totalEstimated: 0,
    };
  }
  const supabase = createClient();
  const safeCount = async (table: string): Promise<number> => {
    try {
      const { count, error } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .ilike('ktx', clean);
      if (error) return 0;
      return count || 0;
    } catch {
      return 0;
    }
  };

  const countProfiles = async (): Promise<number> => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, assigned_blocks');
      if (error || !Array.isArray(data)) return 0;
      const lower = clean.toLowerCase();
      return data.filter((p: { assigned_blocks?: string[] | null }) =>
        Array.isArray(p.assigned_blocks) &&
        p.assigned_blocks.some(b => {
          const str = String(b || '');
          const pipeIdx = str.indexOf('||');
          const idx = pipeIdx > 0 ? pipeIdx : str.indexOf(' - ');
          return idx > 0 && str.slice(0, idx).trim().toLowerCase() === lower;
        })
      ).length;
    } catch {
      return 0;
    }
  };

  const [workers, facilities, beds, tickets, registrations, profiles] = await Promise.all([
    safeCount('workers'),
    safeCount('facilities'),
    safeCount('beds'),
    safeCount('maintenance_tickets'),
    safeCount('worker_registrations'),
    countProfiles(),
  ]);

  return {
    workers,
    facilities,
    beds,
    tickets,
    registrations,
    profiles,
    totalEstimated: workers + facilities + beds + tickets + registrations + profiles,
  };
}

/**
 * Rewrites `${oldName}||...` or `[oldName]` keys inside all JSON configuration documents
 * stored in `public.system_settings` and localStorage so 3D layouts, custom room/day order,
 * room locks, leaders, and bunk overrides survive a KTX rename or merge intact.
 */
export async function cascadeRenameSystemSettingsKeys(
  oldName: string,
  newName: string
): Promise<string[]> {
  const cleanOld = normalizeKtxLabel(oldName);
  const cleanNew = normalizeKtxLabel(newName);
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return [];

  const oldLower = cleanOld.toLowerCase();
  const updatedKeys: string[] = [];

  const rewritePrefixKey = (key: string): { changed: boolean; nextKey: string } => {
    const trimmed = key.trim();
    if (trimmed.toLowerCase() === oldLower) {
      return { changed: true, nextKey: cleanNew };
    }
    const sepIdx = trimmed.indexOf('||');
    if (sepIdx > 0 && trimmed.slice(0, sepIdx).trim().toLowerCase() === oldLower) {
      return { changed: true, nextKey: `${cleanNew}||${trimmed.slice(sepIdx + 2)}` };
    }
    const pipeIdx = trimmed.indexOf('|');
    if (pipeIdx > 0 && trimmed.slice(0, pipeIdx).trim().toLowerCase() === oldLower) {
      return { changed: true, nextKey: `${cleanNew}|${trimmed.slice(pipeIdx + 1)}` };
    }
    return { changed: false, nextKey: key };
  };

  const rewriteRecordKeys = <T,>(obj: Record<string, T>): { changed: boolean; next: Record<string, T> } => {
    let changed = false;
    const next: Record<string, T> = {};
    Object.entries(obj).forEach(([k, v]) => {
      const r = rewritePrefixKey(k);
      if (r.changed) changed = true;
      next[r.nextKey] = v;
    });
    return { changed, next };
  };

  try {
    const allSettings = (await fetchAllSystemSettings(true)) || {};

    // 1. day_order_v1: Record<ktx, string[]>
    if (allSettings.day_order_v1 && typeof allSettings.day_order_v1 === 'object') {
      const r = rewriteRecordKeys(allSettings.day_order_v1 as Record<string, string[]>);
      if (r.changed) {
        await saveSystemSetting('day_order_v1', r.next);
        updatedKeys.push('day_order_v1');
      }
    }

    // 2. room_order_v1: Record<`${ktx}||${day}`, string[]>
    if (allSettings.room_order_v1 && typeof allSettings.room_order_v1 === 'object') {
      const r = rewriteRecordKeys(allSettings.room_order_v1 as Record<string, string[]>);
      if (r.changed) {
        await saveSystemSetting('room_order_v1', r.next);
        updatedKeys.push('room_order_v1');
      }
    }

    // 3. ktx3d_labels_v1: { buildings: Record<ktx||day, string>, rooms: Record<ktx||day||room, string> }
    if (allSettings.ktx3d_labels_v1 && typeof allSettings.ktx3d_labels_v1 === 'object') {
      const lbl = allSettings.ktx3d_labels_v1 as {
        buildings?: Record<string, string>;
        rooms?: Record<string, string>;
      };
      const bRes = lbl.buildings ? rewriteRecordKeys(lbl.buildings) : { changed: false, next: {} };
      const rRes = lbl.rooms ? rewriteRecordKeys(lbl.rooms) : { changed: false, next: {} };
      if (bRes.changed || rRes.changed) {
        await saveSystemSetting('ktx3d_labels_v1', {
          buildings: bRes.next,
          rooms: rRes.next,
        });
        updatedKeys.push('ktx3d_labels_v1');
      }
    }

    // 4. campus_layout_v1 (supports both single legacy blueprint & Phase 2 blueprintsByZone map)
    if (allSettings.campus_layout_v1 && typeof allSettings.campus_layout_v1 === 'object') {
      const rawCfg = allSettings.campus_layout_v1 as Record<string, unknown>;
      let cfgChanged = false;
      const rewriteBlueprintNode = (node: Record<string, unknown>): Record<string, unknown> => {
        const cloned: Record<string, unknown> = { ...node };
        if (Array.isArray(cloned.ktxZones)) {
          cloned.ktxZones = cloned.ktxZones.map((z: Record<string, unknown>) => {
            if (typeof z?.ktx === 'string' && z.ktx.trim().toLowerCase() === oldLower) {
              cfgChanged = true;
              return { ...z, ktx: cleanNew };
            }
            return z;
          });
        }
        if (Array.isArray(cloned.buildings)) {
          cloned.buildings = cloned.buildings.map((b: Record<string, unknown>) => {
            if (typeof b?.ktx === 'string' && b.ktx.trim().toLowerCase() === oldLower) {
              cfgChanged = true;
              return { ...b, ktx: cleanNew };
            }
            return b;
          });
        }
        return cloned;
      };

      const nextCfg = rewriteBlueprintNode(rawCfg);
      if (nextCfg.blueprintsByZone && typeof nextCfg.blueprintsByZone === 'object') {
        const byZone = nextCfg.blueprintsByZone as Record<string, Record<string, unknown>>;
        const nextByZone: Record<string, Record<string, unknown>> = {};
        Object.entries(byZone).forEach(([zKey, zVal]) => {
          const targetKey = zKey.trim().toLowerCase() === oldLower ? cleanNew : zKey;
          if (targetKey !== zKey) cfgChanged = true;
          nextByZone[targetKey] = zVal && typeof zVal === 'object' ? rewriteBlueprintNode(zVal) : zVal;
        });
        nextCfg.blueprintsByZone = nextByZone;
      }

      if (cfgChanged) {
        await saveSystemSetting('campus_layout_v1', nextCfg);
        updatedKeys.push('campus_layout_v1');
      }
    }

    // 5. Generic Record maps with ktx prefix keys
    const prefixMapKeys = [
      'facility_bunk_sets_v1',
      'room_locks_v1',
      'room_leaders_map_v1',
    ];
    for (const key of prefixMapKeys) {
      const val = allSettings[key];
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        const r = rewriteRecordKeys(val as Record<string, unknown>);
        if (r.changed) {
          await saveSystemSetting(key, r.next);
          updatedKeys.push(key);
        }
      }
    }

    // 6. Array-based fallback lists with `.ktx` property
    const arraySettingKeys = [
      'preventive_maintenance_v1',
      'gate_activity_logs_v1',
      'workflow_proposals_v1',
      'room_attendance_logs_fallback_v1',
    ];
    for (const key of arraySettingKeys) {
      const val = allSettings[key];
      if (Array.isArray(val)) {
        let changed = false;
        const nextArr = val.map((item: unknown) => {
          if (item && typeof item === 'object' && 'ktx' in item) {
            const k = String((item as { ktx?: string }).ktx || '').trim();
            if (k.toLowerCase() === oldLower) {
              changed = true;
              return { ...(item as Record<string, unknown>), ktx: cleanNew };
            }
          }
          return item;
        });
        if (changed) {
          await saveSystemSetting(key, nextArr);
          updatedKeys.push(key);
        }
      }
    }
  } catch (err) {
    console.warn('[ktxZones] cascadeRenameSystemSettingsKeys warning:', err);
  }

  // Clear local caches so UI re-reads the renamed keys immediately
  invalidateSystemSettingsCache();
  invalidateRoomOrderCache();
  if (typeof window !== 'undefined') {
    ['ktx_day_order_v1', 'ktx_room_order_v1', 'ktx_3d_custom_labels_v1', 'ktx_3d_blueprint_config_v2'].forEach(lsKey => {
      try {
        window.localStorage.removeItem(lsKey);
      } catch {
        // ignore
      }
    });
  }

  return updatedKeys;
}

/**
 * Atomically renames a KTX campus across all tables, rebuilds `workers.khoa_tra_cuu`,
 * updates `profiles.assigned_blocks`, preserves old name in `aliases[]` (keeping printed QR stickers alive),
 * and rewrites all JSON `system_settings` key maps.
 */
export async function renameKtxZoneAtomic(params: {
  oldName: string;
  newName: string;
  keepAlias?: boolean;
}): Promise<KtxRenameResult> {
  const cleanOld = normalizeKtxLabel(params.oldName);
  const cleanNew = normalizeKtxLabel(params.newName);
  const keepAlias = params.keepAlias !== false;

  if (!cleanOld || !cleanNew) {
    throw new Error('Vui lòng nhập đầy đủ tên khu cũ và tên khu mới.');
  }
  if (cleanOld === cleanNew) {
    throw new Error('Tên khu mới phải khác tên hiện tại.');
  }

  const supabase = createClient();
  let usedRpc = false;
  let counts: Record<string, number> = {};
  let totalUpdated = 0;

  // 1. Primary path: PostgreSQL SECURITY DEFINER transactional RPC
  const rpcRes = await supabase.rpc('rename_ktx_zone_atomic', {
    p_old_name: cleanOld,
    p_new_name: cleanNew,
    p_keep_alias: keepAlias,
  });

  if (!rpcRes.error && rpcRes.data) {
    usedRpc = true;
    const payload = rpcRes.data as {
      counts?: Record<string, number>;
      total_updated?: number;
    };
    counts = payload.counts || {};
    totalUpdated = Number(payload.total_updated || 0);
  } else if (rpcRes.error && !isRpcMissingError(rpcRes.error)) {
    throw new Error(rpcRes.error.message || 'Không thể đổi tên khu KTX.');
  } else {
    // 2. Zero-downtime client fallback if Phase 2 SQL RPC is not yet executed
    const currentZones = await fetchKtxZones(true);
    const collision = currentZones.find(
      z => z.name.toLowerCase() === cleanNew.toLowerCase() && z.name.toLowerCase() !== cleanOld.toLowerCase()
    );
    if (collision) {
      throw new Error(`Tên khu "${cleanNew}" đã tồn tại. Vui lòng dùng tính năng Gộp khu chuẩn hóa.`);
    }

    const oldMeta = currentZones.find(z => z.name.toLowerCase() === cleanOld.toLowerCase());
    const nextAliases = keepAlias
      ? sanitizeAliases([...(oldMeta?.aliases || []), cleanOld], cleanNew)
      : sanitizeAliases(oldMeta?.aliases || [], cleanNew);

    // Update workers (ktx + khoa_tra_cuu) using paginated reads (>5,000 safe)
    const workerRows = await fetchAllPaginated<{ id: string; day?: string | null; phong_so?: string | null }>(
      (from, to) =>
        supabase
          .from('workers')
          .select('id, day, phong_so')
          .ilike('ktx', cleanOld)
          .range(from, to)
    );
    if (workerRows.length > 0) {
      for (let i = 0; i < workerRows.length; i += 40) {
        const slice = workerRows.slice(i, i + 40);
        await Promise.all(
          slice.map(w =>
            supabase
              .from('workers')
              .update({
                ktx: cleanNew,
                khoa_tra_cuu: `${cleanNew}|${w.day || ''}|${w.phong_so || ''}`,
              })
              .eq('id', w.id)
          )
        );
      }
      counts.workers = workerRows.length;
      totalUpdated += workerRows.length;
    }

    // Rewrite room_key + ktx for room_locks & room_leaders
    for (const keyTable of ['room_locks', 'room_leaders']) {
      try {
        const rows = await fetchAllPaginated<{ room_key: string; ktx?: string | null }>(
          (from, to) =>
            supabase.from(keyTable).select('*').ilike('ktx', cleanOld).range(from, to)
        );
        let rewritten = 0;
        for (const r of rows) {
          const nextKey = rewriteRoomKeyForKtx(r.room_key, cleanOld, cleanNew);
          if (nextKey === r.room_key) {
            await supabase.from(keyTable).update({ ktx: cleanNew }).eq('room_key', r.room_key);
          } else {
            const { data: conflict } = await supabase
              .from(keyTable)
              .select('room_key')
              .eq('room_key', nextKey)
              .maybeSingle();
            if (!conflict) {
              await supabase.from(keyTable).insert({ ...r, room_key: nextKey, ktx: cleanNew });
            }
            await supabase.from(keyTable).delete().eq('room_key', r.room_key);
          }
          rewritten++;
        }
        if (rewritten > 0) {
          counts[keyTable] = rewritten;
          totalUpdated += rewritten;
        }
      } catch {
        // non-blocking for optional tables
      }
    }

    // Update core & history tables with `ktx` column
    const coreTables = [
      'facilities',
      'beds',
      'worker_registrations',
      'bed_reservations',
      'maintenance_tickets',
      'preventive_maintenance_schedules',
      'room_units',
      'attendance_records',
      'checkout_requests',
      'room_attendance_logs',
      'worker_disciplines',
      'departed_workers',
      'shift_handover_logs',
      'gate_activity_logs',
      'workflow_proposals',
      'daily_occupancy_snapshots',
      'worker_stay_history',
      'worker_entry_log',
      'worker_deletion_log',
    ];
    for (const tbl of coreTables) {
      try {
        const query = supabase
          .from(tbl)
          .update({ ktx: cleanNew }, { count: 'exact' })
          .ilike('ktx', cleanOld);
        const { error, count } = tbl === 'room_units' ? await query.neq('ktx', '__SYSTEM__') : await query;
        if (!error && count && count > 0) {
          counts[tbl] = count;
          totalUpdated += count;
        }
      } catch {
        // non-blocking for optional tables
      }
    }

    // Update attendance_sessions.zone_ktx & duty_assignments.duty_ktx
    try {
      await supabase
        .from('attendance_sessions')
        .update({ zone_ktx: cleanNew })
        .ilike('zone_ktx', cleanOld);
    } catch {
      // ignore
    }
    try {
      await supabase
        .from('duty_assignments')
        .update({ duty_ktx: cleanNew })
        .ilike('duty_ktx', cleanOld);
    } catch {
      // ignore
    }

    // Update profiles.assigned_blocks
    try {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, assigned_blocks');
      let pCount = 0;
      const lowerOld = cleanOld.toLowerCase();
      for (const prof of profiles || []) {
        if (!Array.isArray(prof.assigned_blocks) || prof.assigned_blocks.length === 0) continue;
        let changed = false;
        const nextBlocks = prof.assigned_blocks.map((b: string) => {
          const str = String(b || '');
          const pipeIdx = str.indexOf('||');
          const dashIdx = pipeIdx < 0 ? str.indexOf(' - ') : -1;
          const idx = pipeIdx > 0 ? pipeIdx : dashIdx;
          const len = pipeIdx > 0 ? 2 : 3;
          if (idx > 0 && str.slice(0, idx).trim().toLowerCase() === lowerOld) {
            changed = true;
            return `${cleanNew}${str.slice(idx, idx + len)}${str.slice(idx + len)}`;
          }
          return str;
        });
        if (changed) {
          await supabase
            .from('profiles')
            .update({ assigned_blocks: Array.from(new Set(nextBlocks)) })
            .eq('id', prof.id);
          pCount++;
        }
      }
      if (pCount > 0) {
        counts.profiles = pCount;
        totalUpdated += pCount;
      }
    } catch {
      // ignore
    }

    // Update ktx_zones registry entry
    if (oldMeta) {
      try {
        await supabase
          .from('ktx_zones')
          .update({ name: cleanNew, updated_at: new Date().toISOString() })
          .eq('name', cleanOld);
      } catch {
        // ignore if table not deployed
      }
      await upsertKtxZone({
        ...oldMeta,
        name: cleanNew,
        aliases: nextAliases,
      });
    }
  }

  // 3. Always cascade JSON settings maps & clear caches
  const settingsUpdated = await cascadeRenameSystemSettingsKeys(cleanOld, cleanNew);
  invalidateFacilitiesCache();
  invalidateKtxStructureCache();
  invalidateKtxZonesCache();
  await fetchKtxZones(true);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('ktx_zone_renamed', {
        detail: { oldName: cleanOld, newName: cleanNew },
      })
    );
  }

  return {
    oldName: cleanOld,
    newName: cleanNew,
    usedRpc,
    totalUpdated,
    counts,
    settingsUpdated,
  };
}

/**
 * Merges an orphan/misspelled KTX zone into a canonical target KTX zone,
 * preserving the source name as an alias on the target zone.
 */
export async function mergeKtxZonesAtomic(params: {
  sourceName: string;
  targetName: string;
}): Promise<KtxRenameResult> {
  const cleanSrc = normalizeKtxLabel(params.sourceName);
  const cleanTgt = normalizeKtxLabel(params.targetName);
  if (!cleanSrc || !cleanTgt) {
    throw new Error('Vui lòng chọn đầy đủ khu nguồn và khu đích để gộp.');
  }
  if (cleanSrc.toLowerCase() === cleanTgt.toLowerCase()) {
    throw new Error('Khu nguồn và khu đích không được trùng nhau.');
  }

  const supabase = createClient();
  let usedRpc = false;
  let counts: Record<string, number> = {};
  let totalUpdated = 0;

  const rpcRes = await supabase.rpc('merge_ktx_zones_atomic', {
    p_source_name: cleanSrc,
    p_target_name: cleanTgt,
  });

  if (!rpcRes.error && rpcRes.data) {
    usedRpc = true;
    const payload = rpcRes.data as {
      counts?: Record<string, number>;
      total_updated?: number;
    };
    counts = payload.counts || {};
    totalUpdated = Number(payload.total_updated || 0);
  } else if (rpcRes.error && !isRpcMissingError(rpcRes.error)) {
    throw new Error(rpcRes.error.message || 'Không thể gộp khu KTX.');
  } else {
    // Fallback client merge (paginated + room_key safe + full table coverage)
    const workerRows = await fetchAllPaginated<{ id: string; day?: string | null; phong_so?: string | null }>(
      (from, to) =>
        supabase
          .from('workers')
          .select('id, day, phong_so')
          .ilike('ktx', cleanSrc)
          .range(from, to)
    );
    if (workerRows.length > 0) {
      for (let i = 0; i < workerRows.length; i += 40) {
        const slice = workerRows.slice(i, i + 40);
        await Promise.all(
          slice.map(w =>
            supabase
              .from('workers')
              .update({
                ktx: cleanTgt,
                khoa_tra_cuu: `${cleanTgt}|${w.day || ''}|${w.phong_so || ''}`,
              })
              .eq('id', w.id)
          )
        );
      }
      counts.workers = workerRows.length;
      totalUpdated += workerRows.length;
    }

    for (const keyTable of ['room_locks', 'room_leaders']) {
      try {
        const rows = await fetchAllPaginated<{ room_key: string; ktx?: string | null }>(
          (from, to) =>
            supabase.from(keyTable).select('*').ilike('ktx', cleanSrc).range(from, to)
        );
        for (const r of rows) {
          const nextKey = rewriteRoomKeyForKtx(r.room_key, cleanSrc, cleanTgt);
          if (nextKey !== r.room_key) {
            const { data: conflict } = await supabase
              .from(keyTable)
              .select('room_key')
              .eq('room_key', nextKey)
              .maybeSingle();
            if (!conflict) {
              await supabase.from(keyTable).insert({ ...r, room_key: nextKey, ktx: cleanTgt });
            }
            await supabase.from(keyTable).delete().eq('room_key', r.room_key);
          } else {
            await supabase.from(keyTable).update({ ktx: cleanTgt }).eq('room_key', r.room_key);
          }
        }
      } catch {
        // non-blocking
      }
    }

    const coreTables = [
      'facilities',
      'beds',
      'worker_registrations',
      'bed_reservations',
      'maintenance_tickets',
      'preventive_maintenance_schedules',
      'attendance_records',
      'checkout_requests',
      'room_attendance_logs',
      'worker_disciplines',
      'departed_workers',
      'shift_handover_logs',
      'gate_activity_logs',
      'workflow_proposals',
      'daily_occupancy_snapshots',
      'worker_stay_history',
      'worker_entry_log',
      'worker_deletion_log',
      'room_units',
    ];
    for (const tbl of coreTables) {
      try {
        const q = supabase.from(tbl).update({ ktx: cleanTgt }).ilike('ktx', cleanSrc);
        await (tbl === 'room_units' ? q.neq('ktx', '__SYSTEM__') : q);
      } catch {
        // ignore optional table error
      }
    }
    try {
      await supabase.from('attendance_sessions').update({ zone_ktx: cleanTgt }).ilike('zone_ktx', cleanSrc);
    } catch {
      // ignore
    }
    try {
      await supabase.from('duty_assignments').update({ duty_ktx: cleanTgt }).ilike('duty_ktx', cleanSrc);
    } catch {
      // ignore
    }
    try {
      const { data: profiles } = await supabase.from('profiles').select('id, assigned_blocks');
      const lowerSrc = cleanSrc.toLowerCase();
      for (const prof of profiles || []) {
        if (!Array.isArray(prof.assigned_blocks) || prof.assigned_blocks.length === 0) continue;
        let changed = false;
        const nextBlocks = prof.assigned_blocks.map((b: string) => {
          const str = String(b || '');
          const pipeIdx = str.indexOf('||');
          const dashIdx = pipeIdx < 0 ? str.indexOf(' - ') : -1;
          const idx = pipeIdx > 0 ? pipeIdx : dashIdx;
          const len = pipeIdx > 0 ? 2 : 3;
          if (idx > 0 && str.slice(0, idx).trim().toLowerCase() === lowerSrc) {
            changed = true;
            return `${cleanTgt}${str.slice(idx, idx + len)}${str.slice(idx + len)}`;
          }
          return str;
        });
        if (changed) {
          await supabase
            .from('profiles')
            .update({ assigned_blocks: Array.from(new Set(nextBlocks)) })
            .eq('id', prof.id);
        }
      }
    } catch {
      // ignore
    }

    const currentZones = await fetchKtxZones(true);
    const tgtZone = currentZones.find(z => z.name.toLowerCase() === cleanTgt.toLowerCase());
    if (tgtZone) {
      await upsertKtxZone({
        ...tgtZone,
        aliases: sanitizeAliases([...(tgtZone.aliases || []), cleanSrc], cleanTgt),
      });
    }
    await deleteKtxZone(cleanSrc);
  }

  const settingsUpdated = await cascadeRenameSystemSettingsKeys(cleanSrc, cleanTgt);
  invalidateFacilitiesCache();
  invalidateKtxStructureCache();
  invalidateKtxZonesCache();
  await fetchKtxZones(true);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('ktx_zone_renamed', {
        detail: { oldName: cleanSrc, newName: cleanTgt },
      })
    );
  }

  return {
    oldName: cleanSrc,
    newName: cleanTgt,
    usedRpc,
    totalUpdated,
    counts,
    settingsUpdated,
  };
}

export function normalizeRoomMatchKey(day: string, room: string): string {
  const cleanDay = (day || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const cleanRoom = normalizeRoomLabel(room || '').trim().replace(/\s+/g, ' ').toLowerCase();
  return `${cleanDay}||${cleanRoom}`;
}

/**
 * Removes all entries belonging to `ktxName` inside JSON configuration documents
 * stored in `public.system_settings` and localStorage so deleted zones leave zero stale keys.
 */
export async function cascadeRemoveSystemSettingsKeys(ktxName: string): Promise<string[]> {
  const cleanName = normalizeKtxLabel(ktxName);
  if (!cleanName) return [];

  const targetLower = cleanName.toLowerCase();
  const cleanedKeys: string[] = [];

  const keyBelongsToZone = (key: string): boolean => {
    const trimmed = key.trim();
    if (trimmed.toLowerCase() === targetLower) return true;
    const sepIdx = trimmed.indexOf('||');
    if (sepIdx > 0 && trimmed.slice(0, sepIdx).trim().toLowerCase() === targetLower) return true;
    const pipeIdx = trimmed.indexOf('|');
    if (pipeIdx > 0 && trimmed.slice(0, pipeIdx).trim().toLowerCase() === targetLower) return true;
    return false;
  };

  const pruneRecord = <T,>(obj: Record<string, T>): { changed: boolean; next: Record<string, T> } => {
    let changed = false;
    const next: Record<string, T> = {};
    Object.entries(obj).forEach(([k, v]) => {
      if (keyBelongsToZone(k)) {
        changed = true;
      } else {
        next[k] = v;
      }
    });
    return { changed, next };
  };

  try {
    const allSettings = (await fetchAllSystemSettings(true)) || {};

    for (const key of [
      'day_order_v1',
      'room_order_v1',
      'facility_bunk_sets_v1',
      'room_locks_v1',
      'room_leaders_map_v1',
    ]) {
      const val = allSettings[key];
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        const res = pruneRecord(val as Record<string, unknown>);
        if (res.changed) {
          await saveSystemSetting(key, res.next);
          cleanedKeys.push(key);
        }
      }
    }

    if (allSettings.ktx3d_labels_v1 && typeof allSettings.ktx3d_labels_v1 === 'object') {
      const lbl = allSettings.ktx3d_labels_v1 as {
        buildings?: Record<string, string>;
        rooms?: Record<string, string>;
      };
      const bRes = lbl.buildings ? pruneRecord(lbl.buildings) : { changed: false, next: {} };
      const rRes = lbl.rooms ? pruneRecord(lbl.rooms) : { changed: false, next: {} };
      if (bRes.changed || rRes.changed) {
        await saveSystemSetting('ktx3d_labels_v1', {
          buildings: bRes.next,
          rooms: rRes.next,
        });
        cleanedKeys.push('ktx3d_labels_v1');
      }
    }

    if (allSettings.campus_layout_v1 && typeof allSettings.campus_layout_v1 === 'object') {
      const rawCfg = allSettings.campus_layout_v1 as Record<string, unknown>;
      let changed = false;
      const nextCfg: Record<string, unknown> = { ...rawCfg };

      if (Array.isArray(nextCfg.ktxZones)) {
        const before = nextCfg.ktxZones.length;
        nextCfg.ktxZones = nextCfg.ktxZones.filter((z: Record<string, unknown>) => {
          const k = typeof z?.ktx === 'string' ? z.ktx.trim().toLowerCase() : '';
          return k !== targetLower;
        });
        if ((nextCfg.ktxZones as unknown[]).length !== before) changed = true;
      }

      if (Array.isArray(nextCfg.buildings)) {
        const before = nextCfg.buildings.length;
        nextCfg.buildings = nextCfg.buildings.filter((b: Record<string, unknown>) => {
          const k = typeof b?.ktx === 'string' ? b.ktx.trim().toLowerCase() : '';
          return k !== targetLower;
        });
        if ((nextCfg.buildings as unknown[]).length !== before) changed = true;
      }

      if (nextCfg.blueprintsByZone && typeof nextCfg.blueprintsByZone === 'object') {
        const byZone = nextCfg.blueprintsByZone as Record<string, unknown>;
        const nextByZone: Record<string, unknown> = {};
        Object.entries(byZone).forEach(([zKey, zVal]) => {
          if (zKey.trim().toLowerCase() === targetLower) {
            changed = true;
          } else {
            nextByZone[zKey] = zVal;
          }
        });
        nextCfg.blueprintsByZone = nextByZone;
      }

      if (changed) {
        await saveSystemSetting('campus_layout_v1', nextCfg);
        cleanedKeys.push('campus_layout_v1');
      }
    }
  } catch (err) {
    console.warn('[ktxZones] cascadeRemoveSystemSettingsKeys warning:', err);
  }

  invalidateSystemSettingsCache();
  invalidateRoomOrderCache();
  if (typeof window !== 'undefined') {
    ['ktx_day_order_v1', 'ktx_room_order_v1', 'ktx_3d_custom_labels_v1', 'ktx_3d_blueprint_config_v2'].forEach(lsKey => {
      try {
        window.localStorage.removeItem(lsKey);
      } catch {
        // ignore
      }
    });
  }

  return cleanedKeys;
}

/**
 * Previews exact records that will be cleaned up when safely deleting a KTX zone.
 * Deletion is strictly blocked whenever `activeWorkers > 0`.
 */
export async function previewKtxDeleteImpact(ktxName: string): Promise<KtxDeleteImpactPreview> {
  const clean = normalizeKtxLabel(ktxName);
  if (!clean) {
    return {
      activeWorkers: 0,
      totalWorkersHistory: 0,
      facilities: 0,
      daysCount: 0,
      beds: 0,
      occupiedBeds: 0,
      tickets: 0,
      registrations: 0,
      pendingRegistrations: 0,
      pendingCheckouts: 0,
      activeReservations: 0,
      profiles: 0,
      settingsKeysCount: 0,
      isHubDefault: false,
      isLastActiveZone: false,
      blockReasons: ['Không xác định được khu KTX.'],
      canDelete: false,
    };
  }

  const supabase = createClient();
  const targetLower = clean.toLowerCase();

  const fetchWorkerStats = async (): Promise<{ active: number; total: number }> => {
    try {
      const data = await fetchAllPaginated<{ id: string; ngay_ra_ktx?: string | null }>((from, to) =>
        supabase
          .from('workers')
          .select('id, ngay_ra_ktx')
          .ilike('ktx', clean)
          .range(from, to)
      );
      const active = data.filter(
        w => !w.ngay_ra_ktx || String(w.ngay_ra_ktx).trim() === ''
      ).length;
      return { active, total: data.length };
    } catch {
      return { active: 0, total: 0 };
    }
  };

  const fetchFacilityStats = async (): Promise<{ facilities: number; daysCount: number }> => {
    try {
      const data = await fetchAllPaginated<{ id: string; day?: string | null }>((from, to) =>
        supabase
          .from('facilities')
          .select('id, day')
          .ilike('ktx', clean)
          .range(from, to)
      );
      const days = new Set<string>();
      data.forEach(f => {
        if (f.day && String(f.day).trim()) days.add(String(f.day).trim());
      });
      return { facilities: data.length, daysCount: days.size };
    } catch {
      return { facilities: 0, daysCount: 0 };
    }
  };

  const safeCount = async (table: string, status?: string): Promise<number> => {
    try {
      let query = supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .ilike('ktx', clean);
      if (status) query = query.eq('status', status);
      const { count, error } = await query;
      if (error) return 0;
      return count || 0;
    } catch {
      return 0;
    }
  };

  const countOccupiedBeds = async (): Promise<number> => {
    try {
      const { count, error } = await supabase
        .from('beds')
        .select('id', { count: 'exact', head: true })
        .ilike('ktx', clean)
        .or('status.eq.occupied,worker_id.not.is.null');
      if (error) return await safeCount('beds', 'occupied');
      return count || 0;
    } catch {
      return 0;
    }
  };

  const countProfiles = async (): Promise<number> => {
    try {
      const { data, error } = await supabase.from('profiles').select('id, assigned_blocks');
      if (error || !Array.isArray(data)) return 0;
      return data.filter(
        (p: { assigned_blocks?: string[] | null }) =>
          Array.isArray(p.assigned_blocks) &&
          p.assigned_blocks.some(b => {
            const s = String(b || '');
            const pipeIdx = s.indexOf('||');
            const idx = pipeIdx > 0 ? pipeIdx : s.indexOf(' - ');
            return idx > 0 && s.slice(0, idx).trim().toLowerCase() === targetLower;
          })
      ).length;
    } catch {
      return 0;
    }
  };

  const countSettingsKeys = async (): Promise<number> => {
    try {
      const allSettings = (await fetchAllSystemSettings(false)) || {};
      let hits = 0;
      const checkObj = (obj: unknown) => {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
        return Object.keys(obj as Record<string, unknown>).some(k => {
          const t = k.trim().toLowerCase();
          return (
            t === targetLower ||
            t.startsWith(`${targetLower}||`) ||
            t.startsWith(`${targetLower}|`)
          );
        });
      };
      for (const k of [
        'day_order_v1',
        'room_order_v1',
        'facility_bunk_sets_v1',
        'room_locks_v1',
        'room_leaders_map_v1',
      ]) {
        if (checkObj(allSettings[k])) hits++;
      }
      const lbl = allSettings.ktx3d_labels_v1 as
        | { buildings?: Record<string, string>; rooms?: Record<string, string> }
        | undefined;
      if (lbl && (checkObj(lbl.buildings) || checkObj(lbl.rooms))) hits++;
      const layout = allSettings.campus_layout_v1 as
        | { blueprintsByZone?: Record<string, unknown> }
        | undefined;
      if (layout?.blueprintsByZone && checkObj(layout.blueprintsByZone)) hits++;
      return hits;
    } catch {
      return 0;
    }
  };

  const [
    zonesList,
    workerStats,
    facStats,
    beds,
    occupiedBeds,
    tickets,
    registrations,
    pendingRegistrations,
    pendingCheckouts,
    activeReservations,
    profiles,
    settingsKeysCount,
  ] = await Promise.all([
    fetchKtxZones(false),
    fetchWorkerStats(),
    fetchFacilityStats(),
    safeCount('beds'),
    countOccupiedBeds(),
    safeCount('maintenance_tickets'),
    safeCount('worker_registrations'),
    safeCount('worker_registrations', 'pending'),
    safeCount('checkout_requests', 'pending'),
    safeCount('bed_reservations', 'active'),
    countProfiles(),
    countSettingsKeys(),
  ]);

  const targetMeta = zonesList.find(z => z.name.toLowerCase() === targetLower);
  const isHubDefault = targetMeta?.hub_default === true;
  const activeZonesCount = zonesList.filter(z => z.status === 'active').length;
  const isLastActiveZone = targetMeta?.status === 'active' && activeZonesCount <= 1;

  const blockReasons: string[] = [];
  if (isHubDefault) blockReasons.push('Đang là khu mặc định của hệ thống — hãy chọn khu mặc định khác trước');
  if (isLastActiveZone) blockReasons.push('Cần giữ lại ít nhất 1 khu KTX đang hoạt động');
  if (workerStats.active > 0) blockReasons.push(`${workerStats.active} công nhân đang lưu trú`);
  if (occupiedBeds > 0) blockReasons.push(`${occupiedBeds} giường đang có người`);
  if (pendingRegistrations > 0) blockReasons.push(`${pendingRegistrations} đơn QR chờ duyệt`);
  if (pendingCheckouts > 0) blockReasons.push(`${pendingCheckouts} yêu cầu trả phòng chờ duyệt`);
  if (activeReservations > 0) blockReasons.push(`${activeReservations} giường đang giữ chỗ`);

  return {
    activeWorkers: workerStats.active,
    totalWorkersHistory: workerStats.total,
    facilities: facStats.facilities,
    daysCount: facStats.daysCount,
    beds,
    occupiedBeds,
    tickets,
    registrations,
    pendingRegistrations,
    pendingCheckouts,
    activeReservations,
    profiles,
    settingsKeysCount,
    isHubDefault,
    isLastActiveZone,
    blockReasons,
    canDelete: blockReasons.length === 0,
  };
}

/**
 * Safely deletes a KTX zone that has 0 active workers and 0 pending workflows, cleaning up
 * rooms (facilities), beds, room_units, room locks/leaders, profile scope bindings, and system_settings keys.
 * Uses PostgreSQL atomic RPC when deployed, with a safe multi-step client fallback.
 */
export async function deleteKtxZoneSafeAtomic(ktxName: string): Promise<KtxDeleteResult> {
  const cleanName = normalizeKtxLabel(ktxName);
  if (!cleanName) {
    throw new Error('Không xác định được tên khu KTX cần xóa.');
  }

  const currentZones = await fetchKtxZones(false);
  if (isVinconsZone(cleanName, currentZones)) {
    throw new Error(
      'Không thể xóa khu KTX trung tâm chuẩn Vincons. Nếu ngừng vận hành, hãy chuyển trạng thái sang Lưu trữ.'
    );
  }

  // Fresh full guard before executing (prevents race condition with another tab)
  const freshImpact = await previewKtxDeleteImpact(cleanName);
  if (!freshImpact.canDelete) {
    throw new Error(
      `Không thể xóa khu "${cleanName}": ${freshImpact.blockReasons.join(' · ')}.`
    );
  }

  const supabase = createClient();
  let usedRpc = false;
  let counts: Record<string, number> = {};
  let totalDeleted = 0;

  const rpcRes = await supabase.rpc('delete_empty_ktx_zone_atomic', {
    p_ktx_name: cleanName,
  });

  if (!rpcRes.error && rpcRes.data) {
    usedRpc = true;
    const payload = rpcRes.data as {
      counts?: Record<string, number>;
      total_deleted?: number;
    };
    counts = payload.counts || {};
    totalDeleted = Number(payload.total_deleted || 0);
  } else if (rpcRes.error && !isRpcMissingError(rpcRes.error)) {
    throw new Error(rpcRes.error.message || 'Không thể xóa khu KTX.');
  } else {
    // Client-side multi-step safe cleanup fallback (when SQL RPC not yet run)
    const cleanupTables = [
      'bed_reservations',
      'beds',
      'room_locks',
      'room_leaders',
      'facilities',
    ];
    for (const tbl of cleanupTables) {
      try {
        const { count } = await supabase
          .from(tbl)
          .delete({ count: 'exact' })
          .ilike('ktx', cleanName);
        if (count && count > 0) {
          counts[tbl] = count;
          totalDeleted += count;
        }
      } catch {
        // ignore optional table error
      }
    }

    // room_units (never touch __SYSTEM__)
    try {
      const { count } = await supabase
        .from('room_units')
        .delete({ count: 'exact' })
        .ilike('ktx', cleanName)
        .neq('ktx', '__SYSTEM__');
      if (count && count > 0) {
        counts.room_units = count;
        totalDeleted += count;
      }
    } catch {
      // ignore if table not deployed
    }

    // Remove zone bindings from profiles.assigned_blocks
    try {
      const { data: profiles } = await supabase.from('profiles').select('id, assigned_blocks');
      if (Array.isArray(profiles)) {
        const lower = cleanName.toLowerCase();
        let profCleaned = 0;
        for (const p of profiles) {
          if (!Array.isArray(p.assigned_blocks) || p.assigned_blocks.length === 0) continue;
          const nextBlocks = p.assigned_blocks.filter((blk: string) => {
            const str = String(blk || '');
            const pipeIdx = str.indexOf('||');
            const idx = pipeIdx > 0 ? pipeIdx : str.indexOf(' - ');
            if (idx > 0) {
              return str.slice(0, idx).trim().toLowerCase() !== lower;
            }
            return str.trim().toLowerCase() !== lower;
          });
          if (nextBlocks.length !== p.assigned_blocks.length) {
            await supabase
              .from('profiles')
              .update({ assigned_blocks: nextBlocks })
              .eq('id', p.id);
            profCleaned++;
          }
        }
        if (profCleaned > 0) {
          counts.profiles_unbound = profCleaned;
        }
      }
    } catch {
      // ignore optional profile cleanup error
    }

    // Delete from ktx_zones table & fallback settings list
    await deleteKtxZone(cleanName);
    counts.ktx_zones = 1;
    totalDeleted += 1;
  }

  // Always clean JSON system_settings keys + caches
  const settingsCleaned = await cascadeRemoveSystemSettingsKeys(cleanName);
  invalidateFacilitiesCache();
  invalidateKtxStructureCache();
  invalidateKtxZonesCache();
  await fetchKtxZones(true);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ktx_facilities_updated'));
    window.dispatchEvent(
      new CustomEvent('ktx_zone_deleted', {
        detail: { deletedName: cleanName },
      })
    );
  }

  return {
    deletedName: cleanName,
    usedRpc,
    totalDeleted,
    counts,
    settingsCleaned,
  };
}

/**
 * Generates an array of OnboardingBlockDraft items by cloning the real room/block structure
 * of an existing KTX zone from the `facilities` catalog.
 */
export function extractTemplateBlocksFromFacilities(
  sourceKtxName: string,
  allFacilities: Array<{
    ktx?: string | null;
    day?: string | null;
    phong_khu_vuc?: string | null;
    room_type?: string | null;
    giuong?: number | null;
    suc_chua?: number | null;
    so_bo_giuong?: number | null;
    dieu_hoa?: number | null;
    quat?: number | null;
    o_cam_dien?: number | null;
    bong_tuyp?: number | null;
    tu?: number | null;
    is_visible?: boolean | null;
  }>
): OnboardingBlockDraft[] {
  const cleanSource = normalizeKtxLabel(sourceKtxName).toLowerCase();
  const rows = allFacilities.filter(
    f => f.is_visible !== false && normalizeKtxLabel(f.ktx || '').toLowerCase() === cleanSource
  );
  if (rows.length === 0) return [];

  const byDay = new Map<string, typeof rows>();
  rows.forEach(r => {
    const day = (r.day || '').trim() || 'Dãy 1';
    const list = byDay.get(day) || [];
    list.push(r);
    byDay.set(day, list);
  });

  const blocks: OnboardingBlockDraft[] = [];
  let idx = 0;

  byDay.forEach((dayRows, dayName) => {
    idx++;
    const accRows = dayRows.filter(r => (r.room_type || 'accommodation') !== 'functional');
    const funcRows = dayRows.filter(r => r.room_type === 'functional');

    if (accRows.length > 0) {
      let maxFloor = 1;
      const floorsSeen = new Set<number>();
      let sumCap = 0;
      let sumBunks = 0;
      let sumAc = 0;
      let sumFans = 0;
      let sumSockets = 0;
      let sumLights = 0;
      let sumLockers = 0;

      accRows.forEach(r => {
        const fl = inferFloorNumberFromRoom(r.phong_khu_vuc || '');
        floorsSeen.add(fl);
        if (fl > maxFloor) maxFloor = fl;
        const cap = Math.max(1, Number(r.giuong ?? r.suc_chua ?? 8) || 8);
        sumCap += cap;
        sumBunks += Number(r.so_bo_giuong ?? Math.ceil(cap / 2)) || Math.ceil(cap / 2);
        sumAc += Number(r.dieu_hoa ?? 1) || 0;
        sumFans += Number(r.quat ?? 2) || 0;
        sumSockets += Number(r.o_cam_dien ?? 4) || 0;
        sumLights += Number(r.bong_tuyp ?? 2) || 0;
        sumLockers += Number(r.tu ?? 0) || 0;
      });

      const n = accRows.length;
      const floors = Math.max(1, maxFloor);
      const roomsPerFloor = Math.max(1, Math.round(n / floors));
      const avgCap = Math.max(1, Math.round(sumCap / n));
      const avgBunks = Math.max(0, Math.round(sumBunks / n));

      // Detect room prefix from first room label
      const sampleLabel = String(accRows[0]?.phong_khu_vuc || '');
      const prefixMatch = sampleLabel.match(/^([^\d]*)/);
      const detectedPrefix = prefixMatch ? prefixMatch[1] : 'Phòng ';

      blocks.push({
        id: `clone-${Date.now()}-${idx}`,
        name: dayName,
        kind: 'accommodation',
        floors,
        roomsPerFloor,
        numberingStyle: floors > 1 ? 'floor' : 'sequential',
        roomPrefix: detectedPrefix || 'Phòng ',
        startNumber: 1,
        startFloor: 1,
        capacityPerRoom: avgCap,
        bunkBedsPerRoom: avgBunks,
        acPerRoom: Math.max(0, Math.round(sumAc / n)),
        fansPerRoom: Math.max(0, Math.round(sumFans / n)),
        socketsPerRoom: Math.max(0, Math.round(sumSockets / n)),
        lightsPerRoom: Math.max(0, Math.round(sumLights / n)),
        lockersPerRoom: Math.max(0, Math.round(sumLockers / n)),
      });
    }

    if (funcRows.length > 0 && accRows.length === 0) {
      blocks.push({
        id: `clone-func-${Date.now()}-${idx}`,
        name: dayName,
        kind: 'functional',
        floors: 1,
        roomsPerFloor: funcRows.length,
        numberingStyle: 'sequential',
        capacityPerRoom: 0,
        bunkBedsPerRoom: 0,
        acPerRoom: Math.max(0, Number(funcRows[0]?.dieu_hoa ?? 1) || 0),
        fansPerRoom: Math.max(0, Number(funcRows[0]?.quat ?? 2) || 0),
        socketsPerRoom: Math.max(0, Number(funcRows[0]?.o_cam_dien ?? 4) || 0),
        lightsPerRoom: Math.max(0, Number(funcRows[0]?.bong_tuyp ?? 4) || 0),
        lockersPerRoom: 0,
        functionalNames: funcRows
          .map(r => String(r.phong_khu_vuc || '').trim())
          .filter(Boolean)
          .join(', '),
      });
    }
  });

  return blocks;
}

export function buildWizardRoomsPreview(
  ktxName: string,
  blocks: OnboardingBlockDraft[]
): ProvisionPreviewRoom[] {
  const cleanKtx = normalizeKtxLabel(ktxName) || 'KTX Mới';
  const rooms: ProvisionPreviewRoom[] = [];
  const seenKeys = new Set<string>();

  for (const block of blocks) {
    const dayName = (block.name || '').trim();
    if (!dayName) continue;

    if (block.kind === 'functional') {
      const names = (block.functionalNames || '')
        .split(/[\n,;]+/)
        .map(s => s.trim())
        .filter(Boolean);
      const targets = names.length > 0 ? names : [dayName];
      targets.forEach((label, idx) => {
        const roomLabel = label || `Khu chức năng ${idx + 1}`;
        const key = normalizeRoomMatchKey(dayName, roomLabel);
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        rooms.push({
          ktx: cleanKtx,
          day: dayName,
          phong_khu_vuc: roomLabel,
          floor_number: 1,
          room_type: 'functional',
          suc_chua: 0,
          so_bo_giuong: 0,
          dieu_hoa: Math.max(0, block.acPerRoom || 0),
          quat: Math.max(0, block.fansPerRoom || 0),
          o_cam: Math.max(0, block.socketsPerRoom || 0),
          bong_tuyp: Math.max(0, block.lightsPerRoom || 0),
          tu: Math.max(0, block.lockersPerRoom || 0),
          remote: Math.max(0, block.acPerRoom || 0),
          ban_an: /ăn|căn\s*tin|bếp/i.test(roomLabel) ? 10 : 0,
          ghe_an: /ăn|căn\s*tin|bếp/i.test(roomLabel) ? 60 : 0,
          is_visible: true,
        });
      });
      continue;
    }

    const floors = Math.max(1, Math.min(20, Math.floor(block.floors || 1)));
    const roomsPerFloor = Math.max(1, Math.min(80, Math.floor(block.roomsPerFloor || 1)));
    const capacity = Math.max(1, Math.min(60, Math.floor(block.capacityPerRoom || 8)));
    const bunks = Math.max(0, Math.min(40, Math.floor(block.bunkBedsPerRoom ?? Math.ceil(capacity / 2))));
    const prefix = block.roomPrefix !== undefined ? block.roomPrefix : 'Phòng ';
    const startFloor = Math.max(1, Math.min(30, Math.floor(block.startFloor || 1)));
    const rawStartNum = Math.max(1, Math.min(999, Math.floor(block.startNumber || 1)));
    const style: RoomNumberingStyle =
      block.numberingStyle === 'floor' || (floors > 1 && block.numberingStyle !== 'even' && block.numberingStyle !== 'odd' && block.numberingStyle !== 'sequential')
        ? 'floor'
        : block.numberingStyle;

    let seq = rawStartNum;
    if (style === 'even' && seq % 2 !== 0) seq += 1;
    if (style === 'odd' && seq % 2 === 0) seq += 1;

    for (let flOffset = 0; flOffset < floors; flOffset++) {
      const fl = startFloor + flOffset;
      for (let idx = 0; idx < roomsPerFloor; idx++) {
        let roomCode: string;
        if (style === 'floor') {
          const roomNumOnFloor = rawStartNum + idx;
          roomCode = `${fl}${String(roomNumOnFloor).padStart(2, '0')}`;
        } else if (style === 'even' || style === 'odd') {
          roomCode = String(seq);
          seq += 2;
        } else {
          roomCode = String(seq);
          seq += 1;
        }

        const roomLabel = `${prefix}${roomCode}`.trim();
        const key = normalizeRoomMatchKey(dayName, roomLabel);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        rooms.push({
          ktx: cleanKtx,
          day: dayName,
          phong_khu_vuc: roomLabel,
          floor_number: fl,
          room_type: 'accommodation',
          suc_chua: capacity,
          so_bo_giuong: bunks,
          dieu_hoa: Math.max(0, block.acPerRoom || 0),
          quat: Math.max(0, block.fansPerRoom || 0),
          o_cam: Math.max(0, block.socketsPerRoom || 0),
          bong_tuyp: Math.max(0, block.lightsPerRoom || 0),
          tu: Math.max(0, block.lockersPerRoom || 0),
          remote: Math.max(0, block.acPerRoom || 0),
          ban_an: 0,
          ghe_an: 0,
          is_visible: true,
        });
      }
    }
  }

  return rooms;
}

/**
 * Shared batch facilities inserter + bed generator with exact schema columns
 * (`giuong`, `o_cam_dien`, `so_bo_giuong`, optional `floor_number`) and
 * automatic duplicate-room skipping for safe idempotent expansion.
 */
async function batchInsertFacilitiesAndSyncBeds(params: {
  ktxName: string;
  previewRooms: ProvisionPreviewRoom[];
  skipExisting: boolean;
  onProgress?: (p: ProvisionProgress) => void;
}): Promise<{
  roomsCreated: number;
  roomsSkipped: number;
  bedsCreated: number;
  totalCapacity: number;
  skippedLabels: string[];
}> {
  const supabase = createClient();
  let roomsToInsert = params.previewRooms;
  const skippedLabels: string[] = [];

  if (params.skipExisting) {
    const { data: existingRows } = await supabase
      .from('facilities')
      .select('day, phong_khu_vuc')
      .ilike('ktx', params.ktxName)
      .range(0, 4999);

    const existingKeys = new Set<string>();
    if (Array.isArray(existingRows)) {
      existingRows.forEach((row: { day?: string | null; phong_khu_vuc?: string | null }) => {
        existingKeys.add(normalizeRoomMatchKey(row.day || '', row.phong_khu_vuc || ''));
      });
    }

    roomsToInsert = params.previewRooms.filter(r => {
      const k = normalizeRoomMatchKey(r.day, r.phong_khu_vuc);
      if (existingKeys.has(k)) {
        skippedLabels.push(`${r.day} · ${r.phong_khu_vuc}`);
        return false;
      }
      return true;
    });
  }

  if (roomsToInsert.length === 0) {
    return {
      roomsCreated: 0,
      roomsSkipped: skippedLabels.length,
      bedsCreated: 0,
      totalCapacity: 0,
      skippedLabels,
    };
  }

  const BATCH_SIZE = 40;
  let roomsCreated = 0;
  let includeFloorColumn = true;
  let includeBunkColumn = true;

  for (let i = 0; i < roomsToInsert.length; i += BATCH_SIZE) {
    const chunk = roomsToInsert.slice(i, i + BATCH_SIZE);
    params.onProgress?.({
      phase: 'facilities',
      message: `Đang khởi tạo cơ sở vật chất phòng (${Math.min(i + chunk.length, roomsToInsert.length)}/${roomsToInsert.length})...`,
      current: Math.min(i + chunk.length, roomsToInsert.length),
      total: roomsToInsert.length,
    });

    const mapRow = (r: ProvisionPreviewRoom, withFloor: boolean, withBunk: boolean) => {
      const base: Record<string, unknown> = {
        ktx: r.ktx,
        day: r.day,
        phong_khu_vuc: r.phong_khu_vuc,
        room_type: r.room_type,
        giuong: r.suc_chua,
        dieu_hoa: r.dieu_hoa,
        quat: r.quat,
        o_cam_dien: r.o_cam,
        bong_tuyp: r.bong_tuyp,
        tu: r.tu,
        remote: r.remote,
        ban_an: r.ban_an,
        ghe_an: r.ghe_an,
        is_visible: true,
        ghi_chu: '',
      };
      if (withBunk) {
        base.so_bo_giuong = r.so_bo_giuong;
      }
      if (withFloor) {
        base.floor_number = r.floor_number;
      }
      return base;
    };

    let res = await supabase
      .from('facilities')
      .insert(chunk.map(r => mapRow(r, includeFloorColumn, includeBunkColumn)));

    if (res.error && isColumnMissingError(res.error)) {
      const errMsg = String(res.error.message || '').toLowerCase();
      if (includeFloorColumn && errMsg.includes('floor_number')) {
        includeFloorColumn = false;
      } else if (includeBunkColumn && errMsg.includes('so_bo_giuong')) {
        includeBunkColumn = false;
      } else {
        includeFloorColumn = false;
        includeBunkColumn = false;
      }
      res = await supabase
        .from('facilities')
        .insert(chunk.map(r => mapRow(r, includeFloorColumn, includeBunkColumn)));
    }

    if (res.error && isColumnMissingError(res.error)) {
      // Minimal guaranteed schema fallback using canonical `giuong` and `o_cam_dien`
      const minimal = chunk.map(r => ({
        ktx: r.ktx,
        day: r.day,
        phong_khu_vuc: r.phong_khu_vuc,
        giuong: r.suc_chua,
        dieu_hoa: r.dieu_hoa,
        quat: r.quat,
        o_cam_dien: r.o_cam,
        bong_tuyp: r.bong_tuyp,
        tu: r.tu,
        remote: r.remote,
        ban_an: r.ban_an,
        ghe_an: r.ghe_an,
        ghi_chu: '',
      }));
      const retry = await supabase.from('facilities').insert(minimal);
      if (retry.error) {
        throw new Error(retry.error.message || 'Lỗi tạo danh sách phòng CSVC.');
      }
    } else if (res.error) {
      throw new Error(res.error.message || 'Lỗi tạo danh sách phòng CSVC.');
    }

    roomsCreated += chunk.length;
  }

  // Auto-generate beds for every newly inserted accommodation room
  const accommodationRooms = roomsToInsert.filter(
    r => r.room_type === 'accommodation' && r.suc_chua > 0
  );
  let bedsCreated = 0;
  let totalCapacity = 0;
  const CONCURRENCY = 6;

  for (let i = 0; i < accommodationRooms.length; i += CONCURRENCY) {
    const slice = accommodationRooms.slice(i, i + CONCURRENCY);
    params.onProgress?.({
      phase: 'beds',
      message: `Đang sinh sơ đồ giường tự động (${Math.min(i + slice.length, accommodationRooms.length)}/${accommodationRooms.length} phòng)...`,
      current: Math.min(i + slice.length, accommodationRooms.length),
      total: accommodationRooms.length,
    });

    await Promise.all(
      slice.map(async r => {
        totalCapacity += r.suc_chua;
        const result = await syncBedsForFacilityRoom(supabase, {
          ktx: r.ktx,
          day: r.day,
          phong_khu_vuc: r.phong_khu_vuc,
          giuong: r.suc_chua,
          room_type: 'accommodation',
          is_visible: true,
        });
        bedsCreated += result.created || r.suc_chua;
      })
    );
  }

  invalidateFacilitiesCache();
  invalidateKtxStructureCache();
  invalidateRoomOrderCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ktx_facilities_updated'));
  }

  return {
    roomsCreated,
    roomsSkipped: skippedLabels.length,
    bedsCreated,
    totalCapacity,
    skippedLabels,
  };
}

export async function provisionNewKtxZone(params: {
  name: string;
  code?: string;
  address?: string;
  layout_style: KtxLayoutStyle;
  accent_color?: KtxAccentColor;
  manager_note?: string;
  blocks: OnboardingBlockDraft[];
  onProgress?: (p: ProvisionProgress) => void;
}): Promise<ProvisionKtxResult> {
  const cleanName = normalizeKtxLabel(params.name);
  if (!cleanName) throw new Error('Vui lòng nhập tên Khu KTX mới.');

  const previewRooms = buildWizardRoomsPreview(cleanName, params.blocks);
  if (previewRooms.length === 0) {
    throw new Error('Cần ít nhất 1 dãy / tòa nhà với 1 phòng trở lên để khởi tạo khu KTX.');
  }
  if (previewRooms.length > 500) {
    throw new Error('Mỗi lần khởi tạo tối đa 500 phòng để đảm bảo tốc độ ổn định. Bạn có thể chia thành nhiều đợt mở rộng.');
  }

  // Step 1: Register KTX Zone
  params.onProgress?.({
    phase: 'zone',
    message: `Đang đăng ký hồ sơ ${cleanName}...`,
    current: 0,
    total: previewRooms.length,
  });

  const { zone, savedToTable } = await upsertKtxZone({
    name: cleanName,
    code: params.code,
    address: params.address,
    layout_style: params.layout_style,
    render_profile: isOfficialVinconsCampus(cleanName) ? 'vincons_bespoke' : 'parametric_auto',
    accent_color: params.accent_color,
    manager_note: params.manager_note,
    status: 'active',
  });

  // Step 2 & 3: Batch insert facilities (using exact giuong/o_cam_dien columns) & auto-sync beds
  const batchRes = await batchInsertFacilitiesAndSyncBeds({
    ktxName: cleanName,
    previewRooms,
    skipExisting: true,
    onProgress: params.onProgress,
  });

  invalidateKtxZonesCache();
  await fetchKtxZones(true);

  params.onProgress?.({
    phase: 'done',
    message: `Hoàn tất khởi tạo ${cleanName}!`,
    current: batchRes.roomsCreated,
    total: batchRes.roomsCreated,
  });

  return {
    zone,
    roomsCreated: batchRes.roomsCreated,
    roomsSkipped: batchRes.roomsSkipped,
    bedsCreated: batchRes.bedsCreated,
    totalCapacity: batchRes.totalCapacity,
    warning: !savedToTable
      ? 'Đã lưu cấu hình khu vào bộ nhớ hệ thống dự phòng (chạy file SQL Multi-KTX Hub để đồng bộ bảng ktx_zones chuẩn).'
      : undefined,
  };
}

/**
 * Expands an existing KTX zone by batch-creating new blocks/rooms while automatically
 * skipping any room that already exists in that zone.
 */
export async function expandKtxZoneRooms(params: {
  ktxName: string;
  blocks: OnboardingBlockDraft[];
  onProgress?: (p: ProvisionProgress) => void;
}): Promise<ExpandKtxResult> {
  const cleanName = normalizeKtxLabel(params.ktxName);
  if (!cleanName) throw new Error('Không xác định được khu KTX cần mở rộng.');

  const previewRooms = buildWizardRoomsPreview(cleanName, params.blocks);
  if (previewRooms.length === 0) {
    throw new Error('Cần cấu hình ít nhất 1 dãy với 1 phòng trở lên.');
  }
  if (previewRooms.length > 500) {
    throw new Error('Mỗi đợt mở rộng tối đa 500 phòng để đảm bảo an toàn và tốc độ.');
  }

  const batchRes = await batchInsertFacilitiesAndSyncBeds({
    ktxName: cleanName,
    previewRooms,
    skipExisting: true,
    onProgress: params.onProgress,
  });

  invalidateKtxZonesCache();
  await fetchKtxZones(true);

  params.onProgress?.({
    phase: 'done',
    message: `Đã mở rộng ${batchRes.roomsCreated} phòng mới cho ${cleanName}!`,
    current: batchRes.roomsCreated,
    total: batchRes.roomsCreated,
  });

  return {
    ktxName: cleanName,
    roomsCreated: batchRes.roomsCreated,
    roomsSkipped: batchRes.roomsSkipped,
    bedsCreated: batchRes.bedsCreated,
    totalCapacity: batchRes.totalCapacity,
    skippedLabels: batchRes.skippedLabels,
  };
}

export function useKtxZones(enabled = true) {
  const [zones, setZones] = useState<KtxZoneRecord[]>(() => _cachedZones || [DEFAULT_PRIMARY_ZONE]);
  const [loading, setLoading] = useState<boolean>(!_cachedZones);
  const [catalogLoaded, setCatalogLoaded] = useState<boolean>(_catalogLoaded);

  const refresh = useCallback(async (force = true) => {
    setLoading(true);
    try {
      const next = await fetchKtxZones(force);
      setZones(next);
      setCatalogLoaded(_catalogLoaded);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    if (!enabled) return;
    const onUpdate = (next: KtxZoneRecord[]) => {
      if (mounted) {
        setZones(next);
        setCatalogLoaded(_catalogLoaded);
      }
    };
    _zoneListeners.add(onUpdate);

    fetchKtxZones(false)
      .then(list => {
        if (mounted) {
          setZones(list);
          setCatalogLoaded(_catalogLoaded);
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    if (!_realtimeUnsub && typeof window !== 'undefined') {
      try {
        _realtimeUnsub = subscribeTableChanges('ktx_zones', () => {
          invalidateKtxZonesCache();
          void fetchKtxZones(true);
        });
      } catch {
        // non-blocking if ktx_zones realtime not yet enabled
      }
    }

    return () => {
      mounted = false;
      _zoneListeners.delete(onUpdate);
    };
  }, [enabled]);

  return { zones, loading, catalogLoaded, refresh };
}
