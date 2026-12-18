'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { useAuth } from '@/context/AuthContext';
import type { CloudWorkspacePin } from '@/lib/permissions';

export type WorkspaceInitialAction = 'move' | 'address' | 'checkout' | 'assign_unbedded' | 'timeline' | 'discipline';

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
    }
  | {
      type: 'unit';
      key: string;
      unitName: string;
      label: string;
      sublabel?: string;
      initialAction?: WorkspaceInitialAction;
      updatedAt: number;
    };

export type WorkspaceItemInput =
  | Omit<Extract<WorkspaceItem, { type: 'worker' }>, 'updatedAt'>
  | Omit<Extract<WorkspaceItem, { type: 'room' }>, 'updatedAt'>
  | Omit<Extract<WorkspaceItem, { type: 'unit' }>, 'updatedAt'>;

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

export function makeUnitWorkspaceKey(unitName: string): string {
  return `unit:${unitName.trim().toLowerCase()}`;
}

function toCloudPins(items: WorkspaceItem[]): CloudWorkspacePin[] {
  return items.slice(0, MAX_PINS).map(item => {
    if (item.type === 'worker') {
      return {
        type: 'worker',
        key: item.key,
        workerId: item.workerId,
        label: item.label,
        sublabel: item.sublabel,
        updatedAt: item.updatedAt,
      };
    }
    if (item.type === 'room') {
      return {
        type: 'room',
        key: item.key,
        ktx: item.ktx,
        day: item.day,
        room: item.room,
        label: item.label,
        sublabel: item.sublabel,
        updatedAt: item.updatedAt,
      };
    }
    return {
      type: 'unit',
      key: item.key,
      unitName: item.unitName,
      label: item.label,
      sublabel: item.sublabel,
      updatedAt: item.updatedAt,
    };
  });
}

function fromCloudPins(pins: CloudWorkspacePin[]): WorkspaceItem[] {
  const out: WorkspaceItem[] = [];
  for (const p of pins) {
    if (p.type === 'worker' && p.workerId) {
      out.push({
        type: 'worker',
        key: p.key,
        workerId: p.workerId,
        label: p.label,
        sublabel: p.sublabel,
        updatedAt: p.updatedAt || Date.now(),
      });
    } else if (p.type === 'room' && p.room) {
      out.push({
        type: 'room',
        key: p.key,
        ktx: p.ktx || '',
        day: p.day || '',
        room: p.room,
        label: p.label,
        sublabel: p.sublabel,
        updatedAt: p.updatedAt || Date.now(),
      });
    } else if (p.type === 'unit' && p.unitName) {
      out.push({
        type: 'unit',
        key: p.key,
        unitName: p.unitName,
        label: p.label,
        sublabel: p.sublabel,
        updatedAt: p.updatedAt || Date.now(),
      });
    }
  }
  return out.slice(0, MAX_PINS);
}

function safeLoadList(storageKey: string, max: number): WorkspaceItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is WorkspaceItem =>
        Boolean(
          x &&
            typeof x.key === 'string' &&
            (x.type === 'worker' || x.type === 'room' || x.type === 'unit')
        )
      )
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
  openUnit360: (
    unitName: string,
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
  const { currentUser, preferences, updatePreferences } = useAuth();
  const [activeTarget, setActiveTarget] = useState<WorkspaceItem | null>(null);
  const [historyStack, setHistoryStack] = useState<WorkspaceItem[]>([]);
  const [pinnedItems, setPinnedItems] = useState<WorkspaceItem[]>([]);
  const [recentItems, setRecentItems] = useState<WorkspaceItem[]>([]);
  const hydratedCloudUserRef = useRef<string | null>(null);

  useEffect(() => {
    setPinnedItems(safeLoadList(PINS_STORAGE_KEY, MAX_PINS));
    setRecentItems(safeLoadList(RECENT_STORAGE_KEY, MAX_RECENT));
  }, []);

  // Hydrate cloud-synced pins once per logged-in user so pins follow across devices
  useEffect(() => {
    if (!currentUser?.id) {
      hydratedCloudUserRef.current = null;
      return;
    }
    if (hydratedCloudUserRef.current === currentUser.id) return;
    if (Array.isArray(preferences.pinnedItems)) {
      hydratedCloudUserRef.current = currentUser.id;
      const cloudList = fromCloudPins(preferences.pinnedItems);
      if (cloudList.length > 0) {
        setPinnedItems(cloudList);
        safeSaveList(PINS_STORAGE_KEY, cloudList);
      }
    }
  }, [currentUser?.id, preferences.pinnedItems]);

  const recordRecent = useCallback((input: WorkspaceItemInput) => {
    const entry: WorkspaceItem = { ...input, updatedAt: Date.now() } as WorkspaceItem;
    setRecentItems(prev => {
      const next = [entry, ...prev.filter(i => i.key !== entry.key)].slice(0, MAX_RECENT);
      safeSaveList(RECENT_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const openTargetInternal = useCallback((nextItem: WorkspaceItem) => {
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
  }, []);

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
    (
      ktx: string,
      day: string,
      room: string,
      meta?: { label?: string; sublabel?: string; initialAction?: WorkspaceInitialAction }
    ) => {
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

  const openUnit360 = useCallback(
    (unitName: string, meta?: { label?: string; sublabel?: string; initialAction?: WorkspaceInitialAction }) => {
      const cleanUnit = (unitName || '').trim();
      if (!cleanUnit) return;
      const item: WorkspaceItem = {
        type: 'unit',
        key: makeUnitWorkspaceKey(cleanUnit),
        unitName: cleanUnit,
        label: meta?.label?.trim() || cleanUnit,
        sublabel: meta?.sublabel?.trim() || 'Nhà thầu / Đơn vị',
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
      } else if (item.type === 'room') {
        openRoom360(item.ktx, item.day, item.room, { label: item.label, sublabel: item.sublabel });
      } else {
        openUnit360(item.unitName, { label: item.label, sublabel: item.sublabel });
      }
    },
    [openWorker360, openRoom360, openUnit360]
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

  const togglePin = useCallback(
    (input: WorkspaceItemInput) => {
      setPinnedItems(prev => {
        const exists = prev.some(i => i.key === input.key);
        if (exists) {
          const next = prev.filter(i => i.key !== input.key);
          safeSaveList(PINS_STORAGE_KEY, next);
          void updatePreferences({ pinnedItems: toCloudPins(next) });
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
        void updatePreferences({ pinnedItems: toCloudPins(next) });
        toast.success(`Đã ghim ${input.label} (đồng bộ theo tài khoản)`);
        return next;
      });
    },
    [updatePreferences]
  );

  const unpinByKey = useCallback(
    (key: string) => {
      setPinnedItems(prev => {
        const next = prev.filter(i => i.key !== key);
        safeSaveList(PINS_STORAGE_KEY, next);
        void updatePreferences({ pinnedItems: toCloudPins(next) });
        return next;
      });
    },
    [updatePreferences]
  );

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
      openUnit360,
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
      openUnit360,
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
      openUnit360: () => {},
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
