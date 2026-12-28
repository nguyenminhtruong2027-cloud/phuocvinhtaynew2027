'use client';

import { createClient } from '@/lib/supabase/client';
import { CACHE_KEYS, getCachedData, invalidateDomainCaches, setCachedData } from '@/lib/clientCache';
import { subscribeTableChanges } from '@/lib/realtimeHub';

export interface CachedProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: 'super_admin' | 'admin' | 'coordinator' | 'staff' | 'technician';
  assigned_blocks: string[];
}

const v5Ready = process.env.NEXT_PUBLIC_KTX_RBAC_V5 === 'enabled';
const PROFILES_TTL_MS = 10 * 60_000;
let _profilesCache: CachedProfileRow[] | null = null;
let _profilesLoadedAt = 0;
let _inflightProfiles: Promise<CachedProfileRow[]> | null = null;
let _realtimeBound = false;

function normalizeRole(raw: unknown): CachedProfileRow['role'] {
  const r = String(raw || '').toLowerCase().trim();
  if (r === 'super_admin') return 'super_admin';
  if (r === 'admin') return 'admin';
  if (r === 'coordinator') return 'coordinator';
  if (r === 'technician') return 'technician';
  return 'staff';
}

function normalizeProfiles(rows: unknown[]): CachedProfileRow[] {
  return rows
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .filter(r => ['super_admin', 'admin', 'coordinator', 'staff', 'technician'].includes(String(r.role ?? '').toLowerCase().trim()))
    .map((r, idx) => ({
      id: String(r.id || `sp-${idx}`),
      full_name: String(r.full_name ?? r.name ?? '').trim(),
      email: String(r.email ?? '').trim(),
      role: normalizeRole(r.role),
      assigned_blocks: Array.isArray(r.assigned_blocks)
        ? r.assigned_blocks.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
        : [],
    }));
}

export function hydrateProfilesCache(rows: unknown[]): CachedProfileRow[] {
  const normalized = normalizeProfiles(rows);
  _profilesCache = normalized;
  _profilesLoadedAt = Date.now();
  if (!v5Ready) setCachedData(CACHE_KEYS.PROFILES_LIST, normalized, { persist: true });
  return normalized;
}

export function invalidateProfilesCache(): void {
  _profilesCache = null;
  _profilesLoadedAt = 0;
  _inflightProfiles = null;
  invalidateDomainCaches('profiles');
}

function ensureProfilesRealtime(): void {
  if (_realtimeBound || typeof window === 'undefined') return;
  _realtimeBound = true;
  subscribeTableChanges('profiles', (payload) => {
    const row = payload.new as Record<string, unknown> | undefined;
    if (payload.eventType === 'UPDATE' && row && _profilesCache) {
      const id = String(row.id ?? '');
      const prev = _profilesCache.find(p => p.id === id);
      if (prev) {
        const nextName = String(row.full_name ?? row.name ?? '').trim();
        const nextEmail = String(row.email ?? '').trim();
        const nextRole = normalizeRole(row.role);
        const nextBlocks = Array.isArray(row.assigned_blocks)
          ? row.assigned_blocks.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
          : [];
        const blocksSame =
          nextBlocks.length === prev.assigned_blocks.length &&
          nextBlocks.every((b, idx) => b === prev.assigned_blocks[idx]);
        if (nextName === prev.full_name && nextEmail === prev.email && nextRole === prev.role && blocksSame) {
          // Only preferences/metadata changed — keep cached profiles fresh
          return;
        }
      }
    }
    _profilesLoadedAt = 0;
  });
  window.addEventListener('ktx_profiles_updated', () => {
    invalidateProfilesCache();
  });
}

/**
 * Shared, cached, deduplicated fetcher for staff profiles across Dashboard,
 * KTX Structure, Executive Specialists, and User Management.
 */
export async function fetchProfilesCached(forceRefresh = false): Promise<CachedProfileRow[]> {
  ensureProfilesRealtime();
  const now = Date.now();

  if (!v5Ready && !forceRefresh && _profilesCache && now - _profilesLoadedAt < PROFILES_TTL_MS) {
    return _profilesCache;
  }

  if (!v5Ready && !forceRefresh && !_profilesCache) {
    const warm = getCachedData<CachedProfileRow[]>(CACHE_KEYS.PROFILES_LIST, PROFILES_TTL_MS, { persist: true });
    if (warm && warm.length > 0) {
      _profilesCache = warm;
      _profilesLoadedAt = now;
      return warm;
    }
  }

  if (!forceRefresh && _inflightProfiles) {
    return _inflightProfiles;
  }

  _inflightProfiles = (async () => {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, email, role, assigned_blocks')
        .order('full_name', { ascending: true });

      if (!error && Array.isArray(data)) {
        return hydrateProfilesCache(data);
      }
      return v5Ready ? [] : _profilesCache || [];
    } catch {
      return v5Ready ? [] : _profilesCache || [];
    } finally {
      _inflightProfiles = null;
    }
  })();

  return _inflightProfiles;
}
