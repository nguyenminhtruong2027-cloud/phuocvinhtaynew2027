'use client';

import { createClient } from '@/lib/supabase/client';
import { CACHE_KEYS, getCachedData, invalidateDomainCaches, setCachedData } from '@/lib/clientCache';
import { subscribeTableChanges } from '@/lib/realtimeHub';

export interface CachedProfileRow {
  id: string;
  full_name: string;
  email: string;
  role: 'super_admin' | 'admin' | 'staff' | 'technician';
  assigned_blocks: string[];
}

const PROFILES_TTL_MS = 60_000;
let _profilesCache: CachedProfileRow[] | null = null;
let _profilesLoadedAt = 0;
let _inflightProfiles: Promise<CachedProfileRow[]> | null = null;
let _realtimeBound = false;

function normalizeRole(raw: unknown): CachedProfileRow['role'] {
  const r = String(raw || '').toLowerCase().trim();
  if (r === 'super_admin') return 'super_admin';
  if (r === 'admin') return 'admin';
  if (r === 'technician') return 'technician';
  return 'staff';
}

function normalizeProfiles(rows: unknown[]): CachedProfileRow[] {
  return rows
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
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
  setCachedData(CACHE_KEYS.PROFILES_LIST, normalized, { persist: true });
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
  subscribeTableChanges('profiles', () => {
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

  if (!forceRefresh && _profilesCache && now - _profilesLoadedAt < PROFILES_TTL_MS) {
    return _profilesCache;
  }

  if (!forceRefresh && !_profilesCache) {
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
      return _profilesCache || [];
    } catch {
      return _profilesCache || [];
    } finally {
      _inflightProfiles = null;
    }
  })();

  return _inflightProfiles;
}
