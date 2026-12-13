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

const tableHubs = new Map<string, TableHubEntry>();
const reconnectListeners = new Set<ReconnectListener>();
const CHANNEL_IDLE_TEARDOWN_MS = 2500;
const MAX_RETRY_DELAY_MS = 30_000;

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

function notifyReconnectListeners() {
  reconnectListeners.forEach(fn => {
    try {
      fn();
    } catch {
      // non-blocking
    }
  });
}

function scheduleChannelReconnect(table: string, entry: TableHubEntry) {
  if (entry.retryTimer || entry.listeners.size === 0) return;
  const delay = Math.min(MAX_RETRY_DELAY_MS, 1500 * Math.pow(2, Math.min(entry.retryAttempt, 4)));
  entry.retryAttempt += 1;

  entry.retryTimer = setTimeout(() => {
    entry.retryTimer = null;
    const latest = tableHubs.get(table);
    if (!latest || latest.listeners.size === 0) return;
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
          entry.listeners.forEach(fn => {
            try {
              fn(payload);
            } catch (err) {
              console.warn(`[realtimeHub] listener error on ${table}:`, err);
            }
          });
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
 * Subscribe to Supabase postgres_changes for a table using a single shared channel
 * across the entire browser session. Prevents duplicate WebSocket channels when
 * Sidebar, NotificationCenter, Dashboard, and module pages watch the same table.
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
      isSubscribed: false,
    };
    tableHubs.set(normalizedTable, entry);
  }

  entry.listeners.add(listener);
  if (options?.onStatus) {
    entry.statusListeners.add(options.onStatus);
    try {
      options.onStatus(entry.isSubscribed);
    } catch {
      // non-blocking
    }
  }
  ensureTableChannel(normalizedTable, entry);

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
  delayMs = 350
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
  let count = 0;
  tableHubs.forEach(entry => {
    if (entry.channel) count += 1;
  });
  return count;
}
