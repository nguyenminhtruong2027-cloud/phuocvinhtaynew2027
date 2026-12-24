'use client';

import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';

export interface RealtimeTablePayload {
  eventType?: string;
  schema?: string;
  table?: string;
  new?: Record<string, unknown>;
  old?: Record<string, unknown>;
}

type RealtimeListener = (payload: RealtimeTablePayload) => void;
type StatusListener = (connected: boolean) => void;
type ReconnectListener = () => void;

interface TableHubEntry {
  listeners: Set<RealtimeListener>;
  statusListeners: Set<StatusListener>;
  channel: RealtimeChannel | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryAttempt: number;
  everSubscribed: boolean;
  isSubscribed: boolean;
}

const CORE_MULTIPLEX_TABLES = [
  'workers',
  'facilities',
  'beds',
  'room_units',
  'profiles',
  'maintenance_tickets',
  'worker_registrations',
  'shift_handover_logs',
  'worker_disciplines',
  'system_settings',
  'ktx_zones',
  'departed_workers',
] as const;

const CORE_MULTIPLEX_SET = new Set<string>(CORE_MULTIPLEX_TABLES);

const tableHubs = new Map<string, TableHubEntry>();
const reconnectListeners = new Set<ReconnectListener>();
const CHANNEL_IDLE_TEARDOWN_MS = 30_000;
const MAX_RETRY_DELAY_MS = 60_000;

// Shared multiplexed channel state for all core tables (1 WebSocket channel instead of 11)
let coreChannel: RealtimeChannel | null = null;
let coreIsSubscribed = false;
let coreEverSubscribed = false;
let coreRetryAttempt = 0;
let coreRetryTimer: ReturnType<typeof setTimeout> | null = null;
let coreCleanupTimer: ReturnType<typeof setTimeout> | null = null;
let coreMultiplexDisabled = false;
let visibilityResumeBound = false;

function isTabHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function notifyStatusListeners(entry: TableHubEntry, connected: boolean) {
  entry.isSubscribed = connected;
  entry.statusListeners.forEach(fn => {
    try {
      fn(connected);
    } catch {
      // non-blocking
    }
  });
}

function notifyAllCoreStatus(connected: boolean) {
  coreIsSubscribed = connected;
  CORE_MULTIPLEX_TABLES.forEach(t => {
    const entry = tableHubs.get(t);
    if (entry) {
      notifyStatusListeners(entry, connected);
    }
  });
}

function notifyReconnectListeners() {
  reconnectListeners.forEach(fn => {
    try {
      fn();
    } catch {
      // non-blocking
    }
  });
}

function hasAnyCoreListeners(): boolean {
  for (const t of CORE_MULTIPLEX_TABLES) {
    const entry = tableHubs.get(t);
    if (entry && entry.listeners.size > 0) return true;
  }
  return false;
}

function bindVisibilityResumeOnce() {
  if (visibilityResumeBound || typeof document === 'undefined') return;
  visibilityResumeBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!coreMultiplexDisabled && hasAnyCoreListeners() && !coreChannel && !coreRetryTimer) {
      ensureCoreMultiplexChannel();
    }
    tableHubs.forEach((entry, table) => {
      if (entry.listeners.size === 0) return;
      if (!coreMultiplexDisabled && CORE_MULTIPLEX_SET.has(table)) return;
      if (!entry.channel && !entry.retryTimer) {
        ensureTableChannel(table, entry);
      }
    });
  });
}

function dispatchToTableListeners(table: string, payload: RealtimeTablePayload) {
  const entry = tableHubs.get(table);
  if (!entry || entry.listeners.size === 0) return;
  entry.listeners.forEach(fn => {
    try {
      fn(payload);
    } catch (err) {
      console.warn(`[realtimeHub] listener error on ${table}:`, err);
    }
  });
}

function teardownCoreMultiplexChannel() {
  if (coreRetryTimer) {
    clearTimeout(coreRetryTimer);
    coreRetryTimer = null;
  }
  if (coreChannel) {
    try {
      const supabase = createClient();
      void supabase.removeChannel(coreChannel);
    } catch {
      // non-blocking
    }
    coreChannel = null;
  }
  coreIsSubscribed = false;
}

function scheduleCoreReconnect() {
  if (coreRetryTimer || !hasAnyCoreListeners()) return;
  if (isTabHidden()) {
    // Pause reconnect retries while tab is hidden; visibilitychange handler will resume once visible
    teardownCoreMultiplexChannel();
    return;
  }
  // If core multiplex fails twice before ever subscribing, gracefully fall back to per-table channels
  if (!coreEverSubscribed && coreRetryAttempt >= 2) {
    coreMultiplexDisabled = true;
    teardownCoreMultiplexChannel();
    CORE_MULTIPLEX_TABLES.forEach(t => {
      const entry = tableHubs.get(t);
      if (entry && entry.listeners.size > 0) {
        ensureTableChannel(t, entry);
      }
    });
    return;
  }

  const delay = Math.min(MAX_RETRY_DELAY_MS, 2000 * Math.pow(2, Math.min(coreRetryAttempt, 4)));
  coreRetryAttempt += 1;

  coreRetryTimer = setTimeout(() => {
    coreRetryTimer = null;
    if (!hasAnyCoreListeners()) return;
    if (isTabHidden()) return;
    teardownCoreMultiplexChannel();
    ensureCoreMultiplexChannel();
  }, delay);
}

function ensureCoreMultiplexChannel() {
  bindVisibilityResumeOnce();
  if (coreCleanupTimer) {
    clearTimeout(coreCleanupTimer);
    coreCleanupTimer = null;
  }
  if (coreChannel || coreMultiplexDisabled) return;

  try {
    const supabase = createClient();
    let ch = supabase.channel('ktx_core_multiplex_v1');
    for (const table of CORE_MULTIPLEX_TABLES) {
      ch = ch.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload: RealtimeTablePayload) => {
          dispatchToTableListeners(table, payload);
        }
      );
    }

    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        const wasReconnect = coreEverSubscribed && coreRetryAttempt > 0;
        coreEverSubscribed = true;
        coreRetryAttempt = 0;
        notifyAllCoreStatus(true);
        if (wasReconnect) {
          notifyReconnectListeners();
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        notifyAllCoreStatus(false);
        scheduleCoreReconnect();
      } else if (status === 'CLOSED') {
        notifyAllCoreStatus(false);
      }
    });

    coreChannel = ch;
  } catch (err) {
    console.warn('[realtimeHub] failed to subscribe core multiplex channel:', err);
    notifyAllCoreStatus(false);
    scheduleCoreReconnect();
  }
}

function scheduleCoreIdleTeardownIfUnused() {
  if (hasAnyCoreListeners() || coreCleanupTimer) return;
  coreCleanupTimer = setTimeout(() => {
    coreCleanupTimer = null;
    if (hasAnyCoreListeners()) return;
    teardownCoreMultiplexChannel();
    CORE_MULTIPLEX_TABLES.forEach(t => {
      const entry = tableHubs.get(t);
      if (entry && entry.listeners.size === 0) {
        entry.isSubscribed = false;
        tableHubs.delete(t);
      }
    });
  }, CHANNEL_IDLE_TEARDOWN_MS);
}

function scheduleChannelReconnect(table: string, entry: TableHubEntry) {
  if (entry.retryTimer || entry.listeners.size === 0) return;
  if (isTabHidden()) {
    if (entry.channel) {
      try {
        const supabase = createClient();
        void supabase.removeChannel(entry.channel);
      } catch {
        // non-blocking
      }
      entry.channel = null;
    }
    return;
  }
  const delay = Math.min(MAX_RETRY_DELAY_MS, 2000 * Math.pow(2, Math.min(entry.retryAttempt, 4)));
  entry.retryAttempt += 1;

  entry.retryTimer = setTimeout(() => {
    entry.retryTimer = null;
    const latest = tableHubs.get(table);
    if (!latest || latest.listeners.size === 0) return;
    if (isTabHidden()) return;
    if (latest.channel) {
      try {
        const supabase = createClient();
        void supabase.removeChannel(latest.channel);
      } catch {
        // non-blocking
      }
      latest.channel = null;
    }
    ensureTableChannel(table, latest);
  }, delay);
}

function ensureTableChannel(table: string, entry: TableHubEntry) {
  bindVisibilityResumeOnce();
  if (entry.cleanupTimer) {
    clearTimeout(entry.cleanupTimer);
    entry.cleanupTimer = null;
  }
  if (entry.channel) return;

  try {
    const supabase = createClient();
    const channel = supabase
      .channel(`ktx_shared_hub_${table}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload: RealtimeTablePayload) => {
          dispatchToTableListeners(table, payload);
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          const wasReconnect = entry.everSubscribed && entry.retryAttempt > 0;
          entry.everSubscribed = true;
          entry.retryAttempt = 0;
          notifyStatusListeners(entry, true);
          if (wasReconnect) {
            notifyReconnectListeners();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          notifyStatusListeners(entry, false);
          scheduleChannelReconnect(table, entry);
        } else if (status === 'CLOSED') {
          notifyStatusListeners(entry, false);
        }
      });

    entry.channel = channel;
  } catch (err) {
    console.warn(`[realtimeHub] failed to subscribe to ${table}:`, err);
    notifyStatusListeners(entry, false);
    scheduleChannelReconnect(table, entry);
  }
}

/**
 * Subscribe to Supabase postgres_changes for a table.
 * Core operational tables share 1 multiplexed WebSocket channel across the entire session
 * (drastically reducing Supabase Realtime log ingestion & connection overhead), while
 * page-specific auxiliary tables use lazy, shared per-table channels with 30s idle retention.
 */
export function subscribeTableChanges(
  table: string,
  listener: RealtimeListener,
  options?: { onStatus?: StatusListener }
): () => void {
  const normalizedTable = table.trim();
  if (!normalizedTable || typeof window === 'undefined') {
    return () => {};
  }

  let entry = tableHubs.get(normalizedTable);
  if (!entry) {
    entry = {
      listeners: new Set(),
      statusListeners: new Set(),
      channel: null,
      cleanupTimer: null,
      retryTimer: null,
      retryAttempt: 0,
      everSubscribed: false,
      isSubscribed: !coreMultiplexDisabled && CORE_MULTIPLEX_SET.has(normalizedTable) ? coreIsSubscribed : false,
    };
    tableHubs.set(normalizedTable, entry);
  }

  entry.listeners.add(listener);
  const useCoreMultiplex = !coreMultiplexDisabled && CORE_MULTIPLEX_SET.has(normalizedTable);

  if (options?.onStatus) {
    entry.statusListeners.add(options.onStatus);
    try {
      options.onStatus(useCoreMultiplex ? coreIsSubscribed : entry.isSubscribed);
    } catch {
      // non-blocking
    }
  }

  if (useCoreMultiplex) {
    ensureCoreMultiplexChannel();
  } else {
    ensureTableChannel(normalizedTable, entry);
  }

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;

    const current = tableHubs.get(normalizedTable);
    if (!current) return;
    current.listeners.delete(listener);
    if (options?.onStatus) {
      current.statusListeners.delete(options.onStatus);
    }

    if (!coreMultiplexDisabled && CORE_MULTIPLEX_SET.has(normalizedTable)) {
      if (current.listeners.size === 0) {
        scheduleCoreIdleTeardownIfUnused();
      }
      return;
    }

    if (current.listeners.size === 0 && !current.cleanupTimer) {
      current.cleanupTimer = setTimeout(() => {
        const latest = tableHubs.get(normalizedTable);
        if (!latest || latest.listeners.size > 0) return;
        if (latest.retryTimer) {
          clearTimeout(latest.retryTimer);
          latest.retryTimer = null;
        }
        if (latest.channel) {
          try {
            const supabase = createClient();
            void supabase.removeChannel(latest.channel);
          } catch {
            // non-blocking cleanup
          }
          latest.channel = null;
        }
        latest.isSubscribed = false;
        latest.cleanupTimer = null;
        tableHubs.delete(normalizedTable);
      }, CHANNEL_IDLE_TEARDOWN_MS);
    }
  };
}

/**
 * Subscribe to a table with built-in trailing debounce and tab-visibility pause/resume
 * so burst updates collapse into a single reload and idle hidden tabs don't overload Supabase.
 */
export function subscribeTableChangesDebounced(
  table: string,
  onDebouncedChange: (lastPayload: RealtimeTablePayload) => void,
  delayMs = 600
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingWhileHidden: RealtimeTablePayload | null = null;

  const fire = (payload: RealtimeTablePayload) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onDebouncedChange(payload);
    }, delayMs);
  };

  const unsub = subscribeTableChanges(table, (payload) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      pendingWhileHidden = payload;
      return;
    }
    fire(payload);
  });

  const handleVisibility = () => {
    if (document.visibilityState === 'visible' && pendingWhileHidden) {
      const lastPayload = pendingWhileHidden;
      pendingWhileHidden = null;
      fire(lastPayload);
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return () => {
    if (timer) clearTimeout(timer);
    pendingWhileHidden = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    unsub();
  };
}

/**
 * Subscribe to multiple tables with one callback and return a single unsubscribe handle.
 */
export function subscribeTablesChanges(
  tables: string[],
  listener: (table: string, payload: RealtimeTablePayload) => void
): () => void {
  const unsubs = tables.map(table =>
    subscribeTableChanges(table, payload => listener(table, payload))
  );
  return () => {
    unsubs.forEach(fn => fn());
  };
}

/** Register a callback fired when the Realtime Hub recovers after a transient drop. */
export function onRealtimeReconnect(listener: ReconnectListener): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

/** Diagnostic count of currently active shared WebSocket table channels. */
export function getActiveRealtimeChannelCount(): number {
  let count = coreChannel ? 1 : 0;
  tableHubs.forEach(entry => {
    if (entry.channel) count += 1;
  });
  return count;
}

/** True when core Realtime channel is live and subscribed (used to skip unnecessary polling/delta syncs). */
export function isCoreRealtimeConnected(): boolean {
  return coreIsSubscribed;
}
