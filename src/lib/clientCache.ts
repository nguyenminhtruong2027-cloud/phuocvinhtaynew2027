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
const PERSIST_DEBOUNCE_MS = 450;

interface PendingPersistJob {
  scope: string;
  key: string;
  entry: CacheEntry<unknown>;
  timer: ReturnType<typeof setTimeout> | null;
  idleHandle: number | null;
}

const pendingPersistJobs = new Map<string, PendingPersistJob>();
let _userScope = 'anon';
let _syncChannel: BroadcastChannel | null = null;
let _syncBound = false;
let _lifecycleFlushBound = false;

function getScopedStorageKey(key: string, scope = _userScope): string {
  return `${STORAGE_PREFIX}${scope}:${key}`;
}

function writeSnapshotNow(scope: string, key: string, entry: CacheEntry<unknown>): void {
  if (typeof window === 'undefined') return;
  // Always mirror persistent snapshots to IndexedDB (handles 6,000+ rows cleanly)
  void setIdbSnapshot(scope, key, entry.data, entry.updatedAt);

  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length <= MAX_PERSIST_CHARS) {
      window.sessionStorage.setItem(getScopedStorageKey(key, scope), serialized);
    } else {
      // Remove stale smaller snapshot in sessionStorage when payload grows beyond 2.4MB
      window.sessionStorage.removeItem(getScopedStorageKey(key, scope));
    }
  } catch {
    // Quota exceeded or private browsing — L1 RAM & L3 IndexedDB remain intact
  }
}

function cancelPendingPersist(keyOrPrefix?: string): void {
  if (!keyOrPrefix) {
    pendingPersistJobs.forEach(job => {
      if (job.timer) clearTimeout(job.timer);
      if (job.idleHandle !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
        try {
          (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(job.idleHandle);
        } catch {}
      }
    });
    pendingPersistJobs.clear();
    return;
  }

  for (const [key, job] of Array.from(pendingPersistJobs.entries())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      if (job.timer) clearTimeout(job.timer);
      if (job.idleHandle !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
        try {
          (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(job.idleHandle);
        } catch {}
      }
      pendingPersistJobs.delete(key);
    }
  }
}

function flushAllPendingPersists(): void {
  if (pendingPersistJobs.size === 0) return;
  const jobs = Array.from(pendingPersistJobs.values());
  cancelPendingPersist();
  for (const job of jobs) {
    if (job.scope === _userScope) {
      writeSnapshotNow(job.scope, job.key, job.entry);
    }
  }
}

function ensureLifecycleFlush(): void {
  if (_lifecycleFlushBound || typeof window === 'undefined') return;
  _lifecycleFlushBound = true;
  const onFlush = () => flushAllPendingPersists();
  window.addEventListener('pagehide', onFlush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushAllPendingPersists();
    }
  });
}

function scheduleBackgroundPersist(key: string, entry: CacheEntry<unknown>): void {
  ensureLifecycleFlush();
  cancelPendingPersist(key);
  const scopeAtSchedule = _userScope;

  const runPersist = () => {
    const job = pendingPersistJobs.get(key);
    if (!job || job.scope !== _userScope) return;
    pendingPersistJobs.delete(key);
    writeSnapshotNow(job.scope, job.key, job.entry);
  };

  const job: PendingPersistJob = {
    scope: scopeAtSchedule,
    key,
    entry,
    timer: null,
    idleHandle: null,
  };

  job.timer = setTimeout(() => {
    const latest = pendingPersistJobs.get(key);
    if (!latest) return;
    latest.timer = null;
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      try {
        latest.idleHandle = (
          window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }
        ).requestIdleCallback(runPersist, { timeout: 1500 });
        return;
      } catch {}
    }
    runPersist();
  }, PERSIST_DEBOUNCE_MS);

  pendingPersistJobs.set(key, job);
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
  cancelPendingPersist();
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

/** Lưu dữ liệu vào bộ nhớ đệm 3 tầng (RAM tức thì + sessionStorage/IndexedDB ghi nền lúc rảnh không làm khựng UI) */
export function setCachedData<T>(key: string, data: T, options?: CacheOptions): void {
  if (typeof window === 'undefined') return;
  ensureCrossTabSync();

  const updatedAt = Date.now();
  const entry: CacheEntry<T> = { data, updatedAt };
  store.set(key, entry);

  if (options?.persist) {
    scheduleBackgroundPersist(key, entry);
  }
}

/** Xóa 1 khóa hoặc toàn bộ khóa có tiền tố nhất định ở cả RAM, sessionStorage và IndexedDB */
export function invalidateCachedData(keyOrPrefix?: string): void {
  cancelPendingPersist(keyOrPrefix);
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

export interface InvalidateDomainOptions {
  /** Keys that were just updated in this tab and must NOT be wiped locally (still broadcast to other tabs). */
  preserveKeys?: string[];
}

function invalidateDomainCachesInternal(
  domain: CacheDomain,
  broadcast: boolean,
  preserveKeys?: string[]
): void {
  const preserved = preserveKeys && preserveKeys.length > 0 ? new Set(preserveKeys) : null;
  const drop = (key: string) => {
    if (preserved?.has(key)) return;
    invalidateCachedData(key);
  };

  if (domain === 'all') {
    invalidateCachedData();
  } else if (domain === 'workers') {
    drop(CACHE_KEYS.WORKERS_LIST);
    drop(CACHE_KEYS.BEDS_LIST);
    drop(CACHE_KEYS.DASHBOARD_TODAY_STATS);
    drop(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
    drop(CACHE_KEYS.KTX_STRUCTURE);
  } else if (domain === 'beds') {
    drop(CACHE_KEYS.BEDS_LIST);
    drop(CACHE_KEYS.BEDS_RESERVATIONS);
    drop(CACHE_KEYS.DASHBOARD_SUPPORT);
    drop(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
  } else if (domain === 'facilities') {
    drop(CACHE_KEYS.DASHBOARD_FACILITIES);
    drop(CACHE_KEYS.BEDS_FACILITIES);
    drop(CACHE_KEYS.BEDS_CAPACITIES);
    drop(CACHE_KEYS.KTX_STRUCTURE);
  } else if (domain === 'profiles') {
    drop(CACHE_KEYS.PROFILES_LIST);
    drop(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
    drop(CACHE_KEYS.KTX_STRUCTURE);
  } else if (domain === 'settings') {
    drop(CACHE_KEYS.SYSTEM_SETTINGS_ALL);
    drop(CACHE_KEYS.DASHBOARD_BOOTSTRAP);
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
 * Ví dụ: sửa/xóa công nhân -> tự làm mới cache giường, tổng quan và biến động
 * nhưng giữ nguyên bản chụp vừa cập nhật tại tab hiện tại khi truyền `preserveKeys`.
 */
export function invalidateDomainCaches(domain: CacheDomain, options?: InvalidateDomainOptions): void {
  ensureCrossTabSync();
  invalidateDomainCachesInternal(domain, true, options?.preserveKeys);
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
