'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';

export type WorkspaceInitialAction = 'move' | 'address' | 'checkout' | 'assign_unbedded';

export type WorkspaceItem =
  | {
      type: 'worker';
      key: string;
      workerId: string;
      label: string;
      sublabel?: string;
      initialAction?: WorkspaceInitialAction;
      updatedAt: number;
    }
  | {
      type: 'room';
      key: string;
      ktx: string;
      day: string;
      room: string;
      label: string;
      sublabel?: string;
      initialAction?: WorkspaceInitialAction;
      updatedAt: number;
    };

export type WorkspaceItemInput =
  | Omit<Extract<WorkspaceItem, { type: 'worker' }>, 'updatedAt'>
  | Omit<Extract<WorkspaceItem, { type: 'room' }>, 'updatedAt'>;

const PINS_STORAGE_KEY = 'ktx_workspace_pins_v1';
const RECENT_STORAGE_KEY = 'ktx_workspace_recent_v1';
const MAX_PINS = 6;
const MAX_RECENT = 8;

export function makeWorkerWorkspaceKey(workerId: string): string {
  return `worker:${workerId}`;
}

export function makeRoomWorkspaceKey(ktx: string, day: string, room: string): string {
  const normRoom = normalizeRoomLabel(room) || room.trim();
  return `room:${ktx.trim()}||${day.trim()}||${normRoom}`;
}

function safeLoadList(storageKey: string, max: number): WorkspaceItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is WorkspaceItem => Boolean(x && typeof x.key === 'string' && (x.type === 'worker' || x.type === 'room')))
      .slice(0, max);
  } catch {
    return [];
  }
}

function safeSaveList(storageKey: string, items: WorkspaceItem[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch {}
}

interface WorkspaceContextValue {
  activeTarget: WorkspaceItem | null;
  historyStack: WorkspaceItem[];
  pinnedItems: WorkspaceItem[];
  recentItems: WorkspaceItem[];
  openWorker360: (
    workerId: string,
    meta?: { label?: string; sublabel?: string; initialAction?: WorkspaceInitialAction }
  ) => void;
  openRoom360: (
    ktx: string,
    day: string,
    room: string,
    meta?: { label?: string; sublabel?: string; initialAction?: WorkspaceInitialAction }
  ) => void;
  openItem360: (item: WorkspaceItem) => void;
  goBackInspector: () => void;
  closeInspector: () => void;
  togglePin: (item: WorkspaceItemInput) => void;
  unpinByKey: (key: string) => void;
  isPinned: (key: string) => boolean;
  recordRecent: (item: WorkspaceItemInput) => void;
  clearRecent: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [activeTarget, setActiveTarget] = useState<WorkspaceItem | null>(null);
  const [historyStack, setHistoryStack] = useState<WorkspaceItem[]>([]);
  const [pinnedItems, setPinnedItems] = useState<WorkspaceItem[]>([]);
  const [recentItems, setRecentItems] = useState<WorkspaceItem[]>([]);

  useEffect(() => {
    setPinnedItems(safeLoadList(PINS_STORAGE_KEY, MAX_PINS));
    setRecentItems(safeLoadList(RECENT_STORAGE_KEY, MAX_RECENT));
  }, []);

  const recordRecent = useCallback((input: WorkspaceItemInput) => {
    const entry: WorkspaceItem = { ...input, updatedAt: Date.now() } as WorkspaceItem;
    setRecentItems(prev => {
      const next = [entry, ...prev.filter(i => i.key !== entry.key)].slice(0, MAX_RECENT);
      safeSaveList(RECENT_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const openTargetInternal = useCallback(
    (nextItem: WorkspaceItem) => {
      setActiveTarget(prev => {
        if (prev && prev.key !== nextItem.key) {
          setHistoryStack(stack => [...stack.slice(-9), prev]);
        }
        return nextItem;
      });
      const storedEntry = { ...nextItem, initialAction: undefined } as WorkspaceItem;
      setRecentItems(prev => {
        const next = [storedEntry, ...prev.filter(i => i.key !== storedEntry.key)].slice(0, MAX_RECENT);
        safeSaveList(RECENT_STORAGE_KEY, next);
        return next;
      });
    },
    []
  );

  const openWorker360 = useCallback(
    (workerId: string, meta?: { label?: string; sublabel?: string; initialAction?: WorkspaceInitialAction }) => {
      if (!workerId) return;
      const item: WorkspaceItem = {
        type: 'worker',
        key: makeWorkerWorkspaceKey(workerId),
        workerId,
        label: meta?.label?.trim() || 'Hồ sơ công nhân',
        sublabel: meta?.sublabel?.trim() || undefined,
        initialAction: meta?.initialAction,
        updatedAt: Date.now(),
      };
      openTargetInternal(item);
    },
    [openTargetInternal]
  );

  const openRoom360 = useCallback(
    (ktx: string, day: string, room: string, meta?: { label?: string; sublabel?: string; initialAction?: WorkspaceInitialAction }) => {
      const cleanKtx = (ktx || '').trim();
      const cleanDay = (day || '').trim();
      const normRoom = normalizeRoomLabel(room) || (room || '').trim();
      if (!normRoom) return;
      const item: WorkspaceItem = {
        type: 'room',
        key: makeRoomWorkspaceKey(cleanKtx, cleanDay, normRoom),
        ktx: cleanKtx,
        day: cleanDay,
        room: normRoom,
        label: meta?.label?.trim() || `${cleanDay ? `${cleanDay} · ` : ''}P.${normRoom}`,
        sublabel: meta?.sublabel?.trim() || [cleanDay, cleanKtx].filter(Boolean).join(' · '),
        initialAction: meta?.initialAction,
        updatedAt: Date.now(),
      };
      openTargetInternal(item);
    },
    [openTargetInternal]
  );

  const openItem360 = useCallback(
    (item: WorkspaceItem) => {
      if (item.type === 'worker') {
        openWorker360(item.workerId, { label: item.label, sublabel: item.sublabel });
      } else {
        openRoom360(item.ktx, item.day, item.room, { label: item.label, sublabel: item.sublabel });
      }
    },
    [openWorker360, openRoom360]
  );

  const goBackInspector = useCallback(() => {
    setHistoryStack(stack => {
      if (stack.length === 0) return stack;
      const prevTarget = stack[stack.length - 1];
      setActiveTarget(prevTarget);
      return stack.slice(0, -1);
    });
  }, []);

  const closeInspector = useCallback(() => {
    setActiveTarget(null);
    setHistoryStack([]);
  }, []);

  const togglePin = useCallback((input: WorkspaceItemInput) => {
    setPinnedItems(prev => {
      const exists = prev.some(i => i.key === input.key);
      if (exists) {
        const next = prev.filter(i => i.key !== input.key);
        safeSaveList(PINS_STORAGE_KEY, next);
        toast.info(`Đã bỏ ghim ${input.label}`);
        return next;
      }
      if (prev.length >= MAX_PINS) {
        toast.warning(`Tối đa ${MAX_PINS} mục ghim cùng lúc. Hãy bỏ ghim bớt để thêm mới.`);
        return prev;
      }
      const entry: WorkspaceItem = { ...input, updatedAt: Date.now() } as WorkspaceItem;
      const next = [entry, ...prev];
      safeSaveList(PINS_STORAGE_KEY, next);
      toast.success(`Đã ghim ${input.label} lên thanh đa nhiệm`);
      return next;
    });
  }, []);

  const unpinByKey = useCallback((key: string) => {
    setPinnedItems(prev => {
      const next = prev.filter(i => i.key !== key);
      safeSaveList(PINS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const pinnedKeysSet = useMemo(() => new Set(pinnedItems.map(i => i.key)), [pinnedItems]);
  const isPinned = useCallback((key: string) => pinnedKeysSet.has(key), [pinnedKeysSet]);

  const clearRecent = useCallback(() => {
    setRecentItems([]);
    safeSaveList(RECENT_STORAGE_KEY, []);
  }, []);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      activeTarget,
      historyStack,
      pinnedItems,
      recentItems,
      openWorker360,
      openRoom360,
      openItem360,
      goBackInspector,
      closeInspector,
      togglePin,
      unpinByKey,
      isPinned,
      recordRecent,
      clearRecent,
    }),
    [
      activeTarget,
      historyStack,
      pinnedItems,
      recentItems,
      openWorker360,
      openRoom360,
      openItem360,
      goBackInspector,
      closeInspector,
      togglePin,
      unpinByKey,
      isPinned,
      recordRecent,
      clearRecent,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    return {
      activeTarget: null,
      historyStack: [],
      pinnedItems: [],
      recentItems: [],
      openWorker360: () => {},
      openRoom360: () => {},
      openItem360: () => {},
      goBackInspector: () => {},
      closeInspector: () => {},
      togglePin: () => {},
      unpinByKey: () => {},
      isPinned: () => false,
      recordRecent: () => {},
      clearRecent: () => {},
    };
  }
  return ctx;
}
