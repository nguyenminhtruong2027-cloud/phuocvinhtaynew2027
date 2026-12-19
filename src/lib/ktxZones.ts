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

export type KtxZoneStatus = 'active' | 'onboarding' | 'archived';
export type KtxLayoutStyle = 'rows' | 'multistory' | 'mixed';

export interface KtxZoneRecord {
  id: string;
  name: string;
  code: string;
  address: string;
  status: KtxZoneStatus;
  layout_style: KtxLayoutStyle;
  manager_note: string;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

export interface OnboardingBlockDraft {
  id: string;
  name: string;
  kind: 'accommodation' | 'functional';
  floors: number;
  roomsPerFloor: number;
  numberingStyle: 'floor' | 'sequential';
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
  bedsCreated: number;
  totalCapacity: number;
  warning?: string;
}

export const DEFAULT_PRIMARY_ZONE: KtxZoneRecord = {
  id: 'default-pvt-zone',
  name: 'KTX Phước Vĩnh Tây',
  code: 'PVT',
  address: 'Khu dự án Phước Vĩnh Tây, Cần Giuộc, Tây Ninh (Long An cũ)',
  status: 'active',
  layout_style: 'rows',
  manager_note: 'Khu KTX trung tâm chuẩn bản vẽ Vincons 6 dãy.',
  sort_order: 1,
};

const SETTINGS_FALLBACK_KEY = 'ktx_zones_registry_v1';
const LOCAL_STORAGE_KEY = 'ktx_zones_registry_cache_v1';
const ZONES_CACHE_TTL_MS = 45_000;

let _cachedZones: KtxZoneRecord[] | null = null;
let _cachedZonesAt = 0;
let _inflightZones: Promise<KtxZoneRecord[]> | null = null;
const _zoneListeners = new Set<(zones: KtxZoneRecord[]) => void>();
let _realtimeUnsub: (() => void) | null = null;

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

export function stripVnAccents(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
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

export function isOfficialVinconsCampus(ktxName: string): boolean {
  const norm = stripVnAccents(ktxName).toLowerCase().replace(/\s+/g, ' ').trim();
  return (
    norm === 'ktx phuoc vinh tay' ||
    norm === 'phuoc vinh tay' ||
    norm.includes('phuoc vinh tay')
  );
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

function sanitizeZoneRecord(raw: Partial<KtxZoneRecord>, idx = 0): KtxZoneRecord | null {
  const name = normalizeKtxLabel(String(raw.name || ''));
  if (!name) return null;
  const code = String(raw.code || '').trim().toUpperCase() || generateZoneCode(name);
  const status: KtxZoneStatus =
    raw.status === 'onboarding' || raw.status === 'archived' ? raw.status : 'active';
  const layout_style: KtxLayoutStyle =
    raw.layout_style === 'multistory' || raw.layout_style === 'mixed' ? raw.layout_style : 'rows';
  return {
    id: String(raw.id || `zone-${code.toLowerCase()}-${idx}`),
    name,
    code,
    address: String(raw.address || '').trim(),
    status,
    layout_style,
    manager_note: String(raw.manager_note || '').trim(),
    sort_order: Number.isFinite(Number(raw.sort_order)) ? Number(raw.sort_order) : idx + 1,
    created_at: raw.created_at,
    updated_at: raw.updated_at,
  };
}

function sortZones(zones: KtxZoneRecord[]): KtxZoneRecord[] {
  const byKey = new Map<string, KtxZoneRecord>();
  zones.forEach((z, idx) => {
    const clean = sanitizeZoneRecord(z, idx);
    if (!clean) return;
    const key = clean.name.toLowerCase();
    const prev = byKey.get(key);
    if (!prev || (!prev.address && clean.address) || (prev.id.startsWith('default-') && !clean.id.startsWith('default-'))) {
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
  const found = zones.find(z => z.name.toLowerCase() === cleanName.toLowerCase());
  if (found) return found;
  if (isOfficialVinconsCampus(cleanName)) {
    return { ...DEFAULT_PRIMARY_ZONE, name: cleanName };
  }
  return {
    id: `virtual-${generateZoneCode(cleanName).toLowerCase()}`,
    name: cleanName,
    code: generateZoneCode(cleanName),
    address: '',
    status: 'active',
    layout_style: 'rows',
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
      // 1. Primary table: public.ktx_zones
      const { data, error } = await supabase
        .from('ktx_zones')
        .select('id, name, code, address, status, layout_style, manager_note, sort_order, created_at, updated_at')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

      if (!error && Array.isArray(data)) {
        const merged = sortZones(data.length > 0 ? data : [DEFAULT_PRIMARY_ZONE]);
        _cachedZones = merged;
        _cachedZonesAt = Date.now();
        writeLocalZonesCache(merged);
        notifyZoneListeners(merged);
        return merged;
      }

      if (error && !isTableMissingError(error)) {
        console.warn('[ktxZones] ktx_zones query warning:', error.message);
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
  manager_note?: string;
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

  const nextZone: KtxZoneRecord = {
    id: existing?.id && !existing.id.startsWith('default-') && !existing.id.startsWith('virtual-')
      ? existing.id
      : input.id && !input.id.startsWith('default-') && !input.id.startsWith('virtual-')
        ? input.id
        : (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `zone-${Date.now()}`),
    name: cleanName,
    code: (input.code || existing?.code || generateZoneCode(cleanName)).trim().toUpperCase().slice(0, 8),
    address: (input.address ?? existing?.address ?? '').trim(),
    status: input.status || existing?.status || 'active',
    layout_style: input.layout_style || existing?.layout_style || 'rows',
    manager_note: (input.manager_note ?? existing?.manager_note ?? '').trim(),
    sort_order:
      typeof input.sort_order === 'number' && Number.isFinite(input.sort_order)
        ? input.sort_order
        : existing?.sort_order ?? currentZones.length + 1,
    updated_at: new Date().toISOString(),
  };

  const supabase = createClient();
  let savedToTable = false;

  try {
    const dbRow = {
      name: nextZone.name,
      code: nextZone.code,
      address: nextZone.address,
      status: nextZone.status,
      layout_style: nextZone.layout_style,
      manager_note: nextZone.manager_note,
      sort_order: nextZone.sort_order,
      updated_at: nextZone.updated_at,
    };

    const { data, error } = await supabase
      .from('ktx_zones')
      .upsert(dbRow, { onConflict: 'name' })
      .select('id, name, code, address, status, layout_style, manager_note, sort_order, created_at, updated_at')
      .maybeSingle();

    if (!error && data) {
      nextZone.id = data.id || nextZone.id;
      nextZone.created_at = data.created_at;
      savedToTable = true;
    } else if (error && !isTableMissingError(error)) {
      console.warn('[ktxZones] ktx_zones upsert error:', error.message);
    }
  } catch (err) {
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

export function buildWizardRoomsPreview(
  ktxName: string,
  blocks: OnboardingBlockDraft[]
): ProvisionPreviewRoom[] {
  const cleanKtx = normalizeKtxLabel(ktxName) || 'KTX Mới';
  const rooms: ProvisionPreviewRoom[] = [];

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
        rooms.push({
          ktx: cleanKtx,
          day: dayName,
          phong_khu_vuc: label || `Khu chức năng ${idx + 1}`,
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
          ban_an: /ăn|căn\s*tin|bếp/i.test(label) ? 10 : 0,
          ghe_an: /ăn|căn\s*tin|bếp/i.test(label) ? 60 : 0,
          is_visible: true,
        });
      });
      continue;
    }

    const floors = Math.max(1, Math.min(20, Math.floor(block.floors || 1)));
    const roomsPerFloor = Math.max(1, Math.min(80, Math.floor(block.roomsPerFloor || 1)));
    const capacity = Math.max(1, Math.min(60, Math.floor(block.capacityPerRoom || 8)));
    const bunks = Math.max(0, Math.min(40, Math.floor(block.bunkBedsPerRoom ?? Math.ceil(capacity / 2))));
    const useFloorCode = block.numberingStyle === 'floor' || floors > 1;

    let seq = 1;
    for (let fl = 1; fl <= floors; fl++) {
      for (let idx = 1; idx <= roomsPerFloor; idx++) {
        const roomLabel = useFloorCode
          ? `Phòng ${fl}${String(idx).padStart(2, '0')}`
          : `Phòng ${seq}`;
        seq++;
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

export async function provisionNewKtxZone(params: {
  name: string;
  code?: string;
  address?: string;
  layout_style: KtxLayoutStyle;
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
    manager_note: params.manager_note,
    status: 'active',
  });

  // Step 2: Insert facilities in safe batches (with floor_number fallback if SQL migration not yet run)
  const supabase = createClient();
  const BATCH_SIZE = 40;
  let roomsCreated = 0;
  let includeFloorColumn = true;

  for (let i = 0; i < previewRooms.length; i += BATCH_SIZE) {
    const chunk = previewRooms.slice(i, i + BATCH_SIZE);
    params.onProgress?.({
      phase: 'facilities',
      message: `Đang khởi tạo cơ sở vật chất phòng (${Math.min(i + chunk.length, previewRooms.length)}/${previewRooms.length})...`,
      current: Math.min(i + chunk.length, previewRooms.length),
      total: previewRooms.length,
    });

    const mapRow = (r: ProvisionPreviewRoom, withFloor: boolean) => {
      const base: Record<string, unknown> = {
        ktx: r.ktx,
        day: r.day,
        phong_khu_vuc: r.phong_khu_vuc,
        room_type: r.room_type,
        suc_chua: r.suc_chua,
        so_bo_giuong: r.so_bo_giuong,
        dieu_hoa: r.dieu_hoa,
        quat: r.quat,
        o_cam: r.o_cam,
        bong_tuyp: r.bong_tuyp,
        tu: r.tu,
        remote: r.remote,
        ban_an: r.ban_an,
        ghe_an: r.ghe_an,
        is_visible: true,
        ghi_chu: '',
      };
      if (withFloor) {
        base.floor_number = r.floor_number;
      }
      return base;
    };

    let res = await supabase.from('facilities').insert(chunk.map(r => mapRow(r, includeFloorColumn)));
    if (res.error && includeFloorColumn && isColumnMissingError(res.error)) {
      includeFloorColumn = false;
      res = await supabase.from('facilities').insert(chunk.map(r => mapRow(r, false)));
    }
    if (res.error) {
      // Fallback: strip optional columns if older schema lacks so_bo_giuong or room_type
      if (isColumnMissingError(res.error)) {
        const minimal = chunk.map(r => ({
          ktx: r.ktx,
          day: r.day,
          phong_khu_vuc: r.phong_khu_vuc,
          suc_chua: r.suc_chua,
          dieu_hoa: r.dieu_hoa,
          quat: r.quat,
          o_cam: r.o_cam,
          bong_tuyp: r.bong_tuyp,
          tu: r.tu,
          remote: r.remote,
          ban_an: r.ban_an,
          ghe_an: r.ghe_an,
          ghi_chu: '',
        }));
        const retry = await supabase.from('facilities').insert(minimal);
        if (retry.error) throw new Error(retry.error.message || 'Lỗi tạo danh sách phòng CSVC.');
      } else {
        throw new Error(res.error.message || 'Lỗi tạo danh sách phòng CSVC.');
      }
    }
    roomsCreated += chunk.length;
  }

  // Step 3: Auto-generate beds for every accommodation room (concurrent micro-batches)
  const accommodationRooms = previewRooms.filter(r => r.room_type === 'accommodation' && r.suc_chua > 0);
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
  invalidateKtxZonesCache();
  await fetchKtxZones(true);

  params.onProgress?.({
    phase: 'done',
    message: `Hoàn tất khởi tạo ${cleanName}!`,
    current: accommodationRooms.length,
    total: accommodationRooms.length,
  });

  return {
    zone,
    roomsCreated,
    bedsCreated,
    totalCapacity,
    warning: !savedToTable
      ? 'Đã lưu cấu hình khu vào bộ nhớ hệ thống dự phòng (chạy file SQL Multi-KTX Hub để đồng bộ bảng ktx_zones chuẩn).'
      : undefined,
  };
}

export function useKtxZones() {
  const [zones, setZones] = useState<KtxZoneRecord[]>(() => _cachedZones || [DEFAULT_PRIMARY_ZONE]);
  const [loading, setLoading] = useState<boolean>(!_cachedZones);

  const refresh = useCallback(async (force = true) => {
    setLoading(true);
    try {
      const next = await fetchKtxZones(force);
      setZones(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const onUpdate = (next: KtxZoneRecord[]) => {
      if (mounted) setZones(next);
    };
    _zoneListeners.add(onUpdate);

    fetchKtxZones(false)
      .then(list => {
        if (mounted) {
          setZones(list);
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
  }, []);

  return { zones, loading, refresh };
}
