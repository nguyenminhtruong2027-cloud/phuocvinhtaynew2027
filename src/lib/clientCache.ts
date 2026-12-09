'use client';

import {
  clearAllIdbSnapshots,
  deleteIdbByPrefix,
  getIdbSnapshot,
  setIdbSnapshot,
} from '@/lib/indexedDbCache';

interface CacheEntry<T> {
  data: T;
  updatedAt: number;
}

export interface CacheOptions {
  /** Also mirror into user-scoped sessionStorage + IndexedDB so F5/reloads hydrate instantly even at 6,000+ rows. */
  persist?: boolean;
}

export type CacheDomain = 'workers' | 'beds' | 'facilities' | 'profiles' | 'settings' | 'all';

const store = new Map<string, CacheEntry<unknown>>();
const STORAGE_PREFIX = 'ktx_swr_v2:';
const MAX_PERSIST_CHARS = 2_400_000; // Guard sessionStorage (~2.4 MB max per key; larger payloads live in IndexedDB L3)
const CACHE_SYNC_CHANNEL = 'ktx_cache_sync_v1';

let _userScope = 'anon';
let _syncChannel: BroadcastChannel | null = null;
let _syncBound = false;

function getScopedStorageKey(key: string): string {
  return `${STORAGE_PREFIX}${_userScope}:${key}`;
}

function ensureCrossTabSync(): void {
  if (_syncBound || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  _syncBound = true;
  try {
    _syncChannel = new BroadcastChannel(CACHE_SYNC_CHANNEL);
    _syncChannel.onmessage = (event: MessageEvent<{ type?: string; domain?: CacheDomain; prefix?: string }>) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'invalidate_domain' && msg.domain) {
        invalidateDomainCachesInternal(msg.domain, false);
      } else if (msg.type === 'invalidate_key') {
        invalidateCachedData(msg.prefix);
      }
    };
  } catch {
    _syncChannel = null;
  }
}

/**
 * Scope persistent browser caches to the currently authenticated user ID.
 * Automatically clears previous user's RAM, sessionStorage, and IndexedDB snapshots on switch/sign-out.
 */
export function setCacheUserScope(userId?: string | null): void {
  const nextScope = (userId || 'anon').trim() || 'anon';
  if (nextScope === _userScope) return;
  const prevScope = _userScope;
  store.clear();
  if (typeof window !== 'undefined') {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(k => window.sessionStorage.removeItem(k));
    } catch {
      // ignore storage errors
    }
    void deleteIdbByPrefix(prevScope);
  }
  _userScope = nextScope;
}

/**
 * Đọc dữ liệu từ bộ nhớ đệm 2 tầng đồng bộ (L1 RAM -> L2 sessionStorage theo tài khoản).
 * Trả về undefined nếu chưa có hoặc quá hạn maxAgeMs (mặc định 15 phút).
 */
export function getCachedData<T>(
  key: string,
  maxAgeMs = 15 * 60 * 1000,
  options?: CacheOptions
): T | undefined {
  if (typeof window === 'undefined') return undefined;
  ensureCrossTabSync();

  const entry = store.get(key);
  if (entry) {
    if (maxAgeMs > 0 && Date.now() - entry.updatedAt > maxAgeMs) {
      store.delete(key);
    } else {
      return entry.data as T;
    }
  }

  if (options?.persist) {
    try {
      const raw = window.sessionStorage.getItem(getScopedStorageKey(key));
      if (!raw) return undefined;
      const parsed = JSON.parse(raw) as CacheEntry<T>;
      if (!parsed || typeof parsed.updatedAt !== 'number') return undefined;
      if (maxAgeMs > 0 && Date.now() - parsed.updatedAt > maxAgeMs) {
        window.sessionStorage.removeItem(getScopedStorageKey(key));
        return undefined;
      }
      store.set(key, parsed);
      return parsed.data;
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/**
 * Đọc dữ liệu từ bộ nhớ đệm 3 tầng (L1 RAM -> L2 sessionStorage -> L3 IndexedDB).
 * Phù hợp cho tập dữ liệu lớn (6.000+ công nhân / 6.000+ giường) vượt ngưỡng 2.4MB của sessionStorage.
 */
export async function getCachedDataAsync<T>(
  key: string,
  maxAgeMs = 30 * 60 * 1000
): Promise<T | undefined> {
  const syncHit = getCachedData<T>(key, maxAgeMs, { persist: true });
  if (syncHit !== undefined) return syncHit;

  const idbHit = await getIdbSnapshot<T>(_userScope, key, maxAgeMs);
  if (!idbHit) return undefined;

  store.set(key, { data: idbHit.data, updatedAt: idbHit.updatedAt });
  return idbHit.data;
}

/** Lưu dữ liệu vào bộ nhớ đệm 3 tầng (RAM + sessionStorage nếu <2.4MB + IndexedDB cho tải lớn) */
export function setCachedData<T>(key: string, data: T, options?: CacheOptions): void {
  if (typeof window === 'undefined') return;
  ensureCrossTabSync();

  const updatedAt = Date.now();
  const entry: CacheEntry<T> = { data, updatedAt };
  store.set(key, entry);

  if (options?.persist) {
    // Always mirror persistent snapshots to IndexedDB (handles 6,000+ rows cleanly)
    void setIdbSnapshot(_userScope, key, data, updatedAt);

    try {
      const serialized = JSON.stringify(entry);
      if (serialized.length <= MAX_PERSIST_CHARS) {
        window.sessionStorage.setItem(getScopedStorageKey(key), serialized);
      } else {
        // Remove stale smaller snapshot in sessionStorage when payload grows beyond 2.4MB
        window.sessionStorage.removeItem(getScopedStorageKey(key));
      }
    } catch {
      // Quota exceeded or private browsing — L1 RAM & L3 IndexedDB remain intact
    }
  }
}

/** Xóa 1 khóa hoặc toàn bộ khóa có tiền tố nhất định ở cả RAM, sessionStorage và IndexedDB */
export function invalidateCachedData(keyOrPrefix?: string): void {
  if (!keyOrPrefix) {
    store.clear();
    if (typeof window !== 'undefined') {
      try {
        const toRemove: string[] = [];
        for (let i = 0; i < window.sessionStorage.length; i++) {
          const k = window.sessionStorage.key(i);
          if (k && k.startsWith(STORAGE_PREFIX)) toRemove.push(k);
        }
        toRemove.forEach(k => window.sessionStorage.removeItem(k));
      } catch {
        // ignore
      }
      void clearAllIdbSnapshots();
    }
    return;
  }

  if (store.has(keyOrPrefix)) {
    store.delete(keyOrPrefix);
  }
  for (const k of Array.from(store.keys())) {
    if (k.startsWith(keyOrPrefix)) {
      store.delete(k);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const scopedPrefix = getScopedStorageKey(keyOrPrefix);
      const toRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(scopedPrefix)) toRemove.push(k);
      }
      toRemove.forEach(k => window.sessionStorage.removeItem(k));
    } catch {
      // ignore
    }
    void deleteIdbByPrefix(_userScope, keyOrPrefix);
  }
}

function invalidateDomainCachesInternal(domain: CacheDomain, broadcast: boolean): void {
  if (domain === 'all') {
    invalidateCachedData();
  } else if (domain === 'workers') {
    invalidateCachedData(CACHE_KEYS.WORKERS_LIST);
    invalidateCachedData(CACHE_KEYS.BEDS_LIST);
    invalidateCachedData(CACHE_KEYS.DASHBOARD_TODAY_STATS);
    invalidateCachedData(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
    invalidateCachedData(CACHE_KEYS.KTX_STRUCTURE);
  } else if (domain === 'beds') {
    invalidateCachedData(CACHE_KEYS.BEDS_LIST);
    invalidateCachedData(CACHE_KEYS.BEDS_RESERVATIONS);
    invalidateCachedData(CACHE_KEYS.DASHBOARD_SUPPORT);
    invalidateCachedData(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
  } else if (domain === 'facilities') {
    invalidateCachedData(CACHE_KEYS.DASHBOARD_FACILITIES);
    invalidateCachedData(CACHE_KEYS.BEDS_FACILITIES);
    invalidateCachedData(CACHE_KEYS.BEDS_CAPACITIES);
    invalidateCachedData(CACHE_KEYS.KTX_STRUCTURE);
  } else if (domain === 'profiles') {
    invalidateCachedData(CACHE_KEYS.PROFILES_LIST);
    invalidateCachedData(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
    invalidateCachedData(CACHE_KEYS.KTX_STRUCTURE);
  } else if (domain === 'settings') {
    invalidateCachedData(CACHE_KEYS.SYSTEM_SETTINGS_ALL);
    invalidateCachedData(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
  }

  if (broadcast && _syncChannel) {
    try {
      _syncChannel.postMessage({ type: 'invalidate_domain', domain });
    } catch {
      // non-blocking
    }
  }
}

/**
 * Xóa cache liên đới theo nghiệp vụ & đồng bộ sang các tab khác đang mở.
 * Ví dụ: sửa/xóa công nhân -> tự làm mới cache giường, tổng quan và biến động.
 */
export function invalidateDomainCaches(domain: CacheDomain): void {
  ensureCrossTabSync();
  invalidateDomainCachesInternal(domain, true);
}

export const CACHE_KEYS = {
  WORKERS_LIST: 'ktx_workers_list_v2',
  BEDS_LIST: 'ktx_beds_list_v1',
  BEDS_RESERVATIONS: 'ktx_beds_reservations_v1',
  BEDS_CAPACITIES: 'ktx_beds_capacities_v1',
  BEDS_FACILITIES: 'ktx_beds_facilities_v1',
  DASHBOARD_FACILITIES: 'ktx_dashboard_facilities_v1',
  DASHBOARD_SUPPORT: 'ktx_dashboard_support_v1',
  DASHBOARD_TODAY_STATS: 'ktx_dashboard_today_stats_v1',
  DASHBOARD_BOOTSTRAP: 'ktx_dashboard_bootstrap_v1',
  MAINTENANCE_BUNDLE: 'ktx_maintenance_bundle_v1',
  SECURITY_BUNDLE: 'ktx_security_bundle_v1',
  TEAMS_ABSENT_IDS: 'ktx_teams_absent_ids_v1',
  SYSTEM_SETTINGS_ALL: 'ktx_system_settings_all_v1',
  PROFILES_LIST: 'ktx_profiles_list_v1',
  KTX_STRUCTURE: 'ktx_structure_v1',
} as const;
