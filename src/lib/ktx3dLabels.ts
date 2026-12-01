'use client';

import { createClient } from '@/lib/supabase/client';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';

export interface Ktx3DCustomLabels {
  /** Keyed by `${ktx.trim()}||${day.trim()}` */
  buildings: Record<string, string>;
  /** Keyed by `${ktx.trim()}||${day.trim()}||${roomNorm}` */
  rooms: Record<string, string>;
}

const EMPTY_LABELS: Ktx3DCustomLabels = {
  buildings: {},
  rooms: {},
};

const LOCAL_STORAGE_KEY = 'ktx_3d_custom_labels_v1';
const REMOTE_SENTINEL = {
  ktx: '__SYSTEM__',
  day_nha: '__3D_LABELS__',
  phong_so: 'labels_v1',
};

const MAX_LABEL_LEN = 48;

export function sanitizeCustomLabel(raw: string): string {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_LEN);
}

export function makeBuildingLabelKey(ktx: string, day: string): string {
  return `${ktx.trim()}||${day.trim()}`;
}

export function makeRoomLabelKey(ktx: string, day: string, roomRawOrNorm: string): string {
  return `${ktx.trim()}||${day.trim()}||${normalizeRoomLabel(roomRawOrNorm)}`;
}

export function sanitizeCustomLabelsPayload(raw: unknown): Ktx3DCustomLabels {
  if (!raw || typeof raw !== 'object') {
    return { buildings: {}, rooms: {} };
  }
  const obj = raw as Partial<Ktx3DCustomLabels>;
  const buildings: Record<string, string> = {};
  const rooms: Record<string, string> = {};

  if (obj.buildings && typeof obj.buildings === 'object') {
    Object.entries(obj.buildings).forEach(([k, v]) => {
      if (typeof k !== 'string' || typeof v !== 'string') return;
      const cleanKey = k.trim();
      const cleanVal = sanitizeCustomLabel(v);
      if (cleanKey && cleanVal) {
        buildings[cleanKey] = cleanVal;
      }
    });
  }

  if (obj.rooms && typeof obj.rooms === 'object') {
    Object.entries(obj.rooms).forEach(([k, v]) => {
      if (typeof k !== 'string' || typeof v !== 'string') return;
      const cleanKey = k.trim();
      const cleanVal = sanitizeCustomLabel(v);
      if (cleanKey && cleanVal) {
        rooms[cleanKey] = cleanVal;
      }
    });
  }

  return { buildings, rooms };
}

export function loadLocalCustomLabels(): Ktx3DCustomLabels {
  if (typeof window === 'undefined') return { ...EMPTY_LABELS, buildings: {}, rooms: {} };
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return { buildings: {}, rooms: {} };
    return sanitizeCustomLabelsPayload(JSON.parse(raw));
  } catch {
    return { buildings: {}, rooms: {} };
  }
}

export function saveLocalCustomLabels(labels: Ktx3DCustomLabels): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(labels));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Fetches authoritative custom room & building row names from Supabase `room_units`
 * sentinel row (ignored by roomGender.ts), falling back to localStorage.
 */
export async function fetchKtx3DCustomLabels(): Promise<Ktx3DCustomLabels> {
  const local = loadLocalCustomLabels();
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('room_units')
      .select('room_label')
      .eq('ktx', REMOTE_SENTINEL.ktx)
      .eq('day_nha', REMOTE_SENTINEL.day_nha)
      .eq('phong_so', REMOTE_SENTINEL.phong_so)
      .maybeSingle();

    if (!error && data && typeof data.room_label === 'string' && data.room_label.startsWith('{')) {
      const parsed = sanitizeCustomLabelsPayload(JSON.parse(data.room_label));
      saveLocalCustomLabels(parsed);
      return parsed;
    }
  } catch {
    // fallback to local
  }
  return local;
}

/**
 * Persists custom room & building row names locally and syncs to Supabase `room_units`
 * so all managers see updated names in 3D immediately.
 */
export async function saveKtx3DCustomLabels(
  labels: Ktx3DCustomLabels
): Promise<{ savedRemote: boolean; data: Ktx3DCustomLabels }> {
  const clean = sanitizeCustomLabelsPayload(labels);
  saveLocalCustomLabels(clean);
  try {
    const supabase = createClient();
    const payload = JSON.stringify(clean);

    const { data: updated, error: updErr } = await supabase
      .from('room_units')
      .update({
        room_label: payload,
        updated_at: new Date().toISOString(),
      })
      .eq('ktx', REMOTE_SENTINEL.ktx)
      .eq('day_nha', REMOTE_SENTINEL.day_nha)
      .eq('phong_so', REMOTE_SENTINEL.phong_so)
      .select('ktx');

    if (!updErr && updated && updated.length > 0) {
      return { savedRemote: true, data: clean };
    }

    const { error: upsertErr } = await supabase.from('room_units').upsert(
      {
        ktx: REMOTE_SENTINEL.ktx,
        day_nha: REMOTE_SENTINEL.day_nha,
        phong_so: REMOTE_SENTINEL.phong_so,
        room_label: payload,
      },
      { onConflict: 'ktx,day_nha,phong_so' }
    );

    return { savedRemote: !upsertErr, data: clean };
  } catch {
    return { savedRemote: false, data: clean };
  }
}
