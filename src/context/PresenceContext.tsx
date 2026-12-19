'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { Users, AlertTriangle } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth, getRoleDisplayLabel, type UserRole } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';

const PUBLIC_PATHS = ['/sign-up-login', '/login', '/register', '/checkout', '/attendance', '/report-issue', '/portal'];

const ROUTE_LABELS: Array<{ match: string; label: string }> = [
  { match: '/worker-management', label: 'Quản lý Công nhân' },
  { match: '/departures', label: 'Điều chuyển · Nghỉ việc' },
  { match: '/bed-management', label: 'Phòng & Giường' },
  { match: '/batch-assign', label: 'Xếp phòng hàng loạt' },
  { match: '/teams', label: 'Tổ đội & Đơn vị' },
  { match: '/qr-portal', label: 'QR Vào / Ra' },
  { match: '/facilities', label: 'Cơ sở & Bảo trì' },
  { match: '/maintenance', label: 'Kỹ thuật & Bảo trì' },
  { match: '/ktx-3d', label: 'Bản đồ 3D KTX' },
  { match: '/shift-handover', label: 'Trực ca & An ninh' },
  { match: '/security', label: 'An ninh & Kỷ luật' },
  { match: '/report-dashboard', label: 'Báo cáo Biến động' },
  { match: '/user-management', label: 'Quản trị Tài khoản' },
  { match: '/audit-log', label: 'Nhật ký hệ thống' },
  { match: '/db-health', label: 'Sức khỏe CSDL' },
  { match: '/profile', label: 'Hồ sơ cá nhân' },
];

function getRouteLabel(pathname: string): string {
  if (!pathname || pathname === '/') return 'Tổng quan Điều hành';
  const found = ROUTE_LABELS.find(r => pathname.startsWith(r.match));
  return found ? found.label : 'Ký túc xá';
}

export interface PresencePeer {
  sessionKey: string;
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  route: string;
  routeLabel: string;
  ktxScope: string;
  editingKey: string | null;
  editingLabel: string | null;
  onlineAt: string;
}

interface PresenceContextValue {
  /** Deduplicated list of currently online users across the team (excluding self or including self via allPeers) */
  onlineTeammates: PresencePeer[];
  /** All online sessions (including own sessions) */
  allPeers: PresencePeer[];
  /** Real WebSocket presence connection status */
  connected: boolean;
  /** Broadcast that current session is actively editing a specific entity (e.g. worker:<id> or room:<key>) */
  setEditingTarget: (editingKey: string | null, editingLabel?: string | null) => void;
  /** Get other teammates currently editing a specific entityKey */
  getOtherEditors: (editingKey: string | null | undefined) => PresencePeer[];
}

const PresenceContext = createContext<PresenceContextValue | null>(null);

export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, loading: authLoading } = useAuth();
  const { selectedKtxScope } = useOperations();
  const pathname = usePathname() || '/';
  const supabase = useMemo(() => createClient(), []);

  const isPublicPath = PUBLIC_PATHS.some(p => pathname.startsWith(p));
  const shouldConnect = !authLoading && Boolean(currentUser?.id) && !isPublicPath;

  const sessionKeyRef = useRef<string>(
    `sess_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
  );
  const channelRef = useRef<RealtimeChannel | null>(null);
  const editingRef = useRef<{ key: string | null; label: string | null }>({ key: null, label: null });
  const joinedAtRef = useRef<string>(new Date().toISOString());
  const lastTrackedSigRef = useRef<string>('');
  const pendingHiddenTrackRef = useRef<boolean>(false);

  const [allPeers, setAllPeers] = useState<PresencePeer[]>([]);
  const [connected, setConnected] = useState(false);

  const buildPayload = useCallback((): PresencePeer | null => {
    if (!currentUser?.id) return null;
    return {
      sessionKey: sessionKeyRef.current,
      userId: currentUser.id,
      name: currentUser.name || currentUser.email.split('@')[0],
      email: currentUser.email,
      role: currentUser.role,
      route: pathname,
      routeLabel: getRouteLabel(pathname),
      ktxScope: selectedKtxScope || 'all',
      editingKey: editingRef.current.key,
      editingLabel: editingRef.current.label,
      onlineAt: joinedAtRef.current,
    };
  }, [currentUser?.id, currentUser?.name, currentUser?.email, currentUser?.role, pathname, selectedKtxScope]);

  const trackCurrentState = useCallback(async (force = false) => {
    const ch = channelRef.current;
    const payload = buildPayload();
    if (!ch || !payload) return;
    if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      pendingHiddenTrackRef.current = true;
      return;
    }
    const sig = `${payload.userId}|${payload.name}|${payload.role}|${payload.route}|${payload.ktxScope}|${payload.editingKey ?? ''}|${payload.editingLabel ?? ''}`;
    if (!force && sig === lastTrackedSigRef.current) return;
    lastTrackedSigRef.current = sig;
    pendingHiddenTrackRef.current = false;
    try {
      await ch.track(payload);
    } catch {
      lastTrackedSigRef.current = '';
    }
  }, [buildPayload]);

  const trackCurrentStateRef = useRef(trackCurrentState);
  trackCurrentStateRef.current = trackCurrentState;

  useEffect(() => {
    if (!shouldConnect || !currentUser?.id) {
      setAllPeers([]);
      setConnected(false);
      lastTrackedSigRef.current = '';
      return;
    }

    joinedAtRef.current = new Date().toISOString();
    lastTrackedSigRef.current = '';
    const channel = supabase.channel('ktx_presence_lobby_v1', {
      config: {
        presence: {
          key: sessionKeyRef.current,
        },
      },
    });
    channelRef.current = channel;

    const syncPeersFromState = () => {
      try {
        const state = channel.presenceState<PresencePeer>();
        const list: PresencePeer[] = [];
        Object.values(state).forEach(metas => {
          if (!Array.isArray(metas)) return;
          metas.forEach(m => {
            if (m && typeof m.userId === 'string') {
              list.push(m);
            }
          });
        });
        setAllPeers(list);
      } catch {
        // non-blocking
      }
    };

    // Supabase Realtime emits `sync` on every join, leave, and initial hydration
    channel
      .on('presence', { event: 'sync' }, syncPeersFromState)
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          setConnected(true);
          void trackCurrentStateRef.current(true);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnected(false);
        }
      });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && pendingHiddenTrackRef.current && channelRef.current) {
        void trackCurrentStateRef.current(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      channelRef.current = null;
      lastTrackedSigRef.current = '';
      setConnected(false);
      try {
        void channel.untrack();
        void supabase.removeChannel(channel);
      } catch {
        // non-blocking
      }
    };
  }, [shouldConnect, currentUser?.id, supabase]);

  // Re-track smoothly (debounced + deduplicated) whenever route, scope, or profile display info changes
  useEffect(() => {
    if (!connected) return;
    const timer = setTimeout(() => {
      void trackCurrentStateRef.current(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [connected, pathname, selectedKtxScope, currentUser?.name, currentUser?.role]);

  const setEditingTarget = useCallback(
    (editingKey: string | null, editingLabel?: string | null) => {
      const cleanKey = editingKey ? editingKey.trim() : null;
      const cleanLabel = editingLabel ? editingLabel.trim() : null;
      if (editingRef.current.key === cleanKey && editingRef.current.label === cleanLabel) return;
      editingRef.current = { key: cleanKey, label: cleanLabel };
      if (channelRef.current) {
        void trackCurrentStateRef.current(false);
      }
    },
    []
  );

  // Deduplicate teammates by userId (excluding self)
  const onlineTeammates = useMemo<PresencePeer[]>(() => {
    const byUser = new Map<string, PresencePeer>();
    for (const peer of allPeers) {
      if (currentUser?.id && peer.userId === currentUser.id) continue;
      const existing = byUser.get(peer.userId);
      // Prefer session that is actively editing something
      if (!existing || (!existing.editingKey && peer.editingKey)) {
        byUser.set(peer.userId, peer);
      }
    }
    return Array.from(byUser.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [allPeers, currentUser?.id]);

  const getOtherEditors = useCallback(
    (editingKey: string | null | undefined): PresencePeer[] => {
      if (!editingKey) return [];
      const seen = new Set<string>();
      const out: PresencePeer[] = [];
      for (const peer of allPeers) {
        if (currentUser?.id && peer.userId === currentUser.id) continue;
        if (peer.editingKey === editingKey && !seen.has(peer.userId)) {
          seen.add(peer.userId);
          out.push(peer);
        }
      }
      return out;
    },
    [allPeers, currentUser?.id]
  );

  const value = useMemo<PresenceContextValue>(
    () => ({
      onlineTeammates,
      allPeers,
      connected,
      setEditingTarget,
      getOtherEditors,
    }),
    [onlineTeammates, allPeers, connected, setEditingTarget, getOtherEditors]
  );

  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

const FALLBACK_PRESENCE: PresenceContextValue = {
  onlineTeammates: [],
  allPeers: [],
  connected: false,
  setEditingTarget: () => {},
  getOtherEditors: () => [],
};

export function usePresence(): PresenceContextValue {
  const ctx = useContext(PresenceContext);
  return ctx ?? FALLBACK_PRESENCE;
}

/**
 * Broadcasts a soft editing lock for `entityKey` while mounted/active,
 * and returns any OTHER teammates currently editing the same entity.
 */
export function useEditingLock(entityKey: string | null | undefined, entityLabel?: string): PresencePeer[] {
  const { setEditingTarget, getOtherEditors } = usePresence();

  useEffect(() => {
    if (!entityKey) return;
    setEditingTarget(entityKey, entityLabel || null);
    return () => {
      setEditingTarget(null, null);
    };
  }, [entityKey, entityLabel, setEditingTarget]);

  return useMemo(() => getOtherEditors(entityKey), [getOtherEditors, entityKey]);
}

/**
 * Compact, high-legibility soft-lock warning banner displayed when another logged-in
 * manager is currently editing the same worker or room.
 */
export function EditingCollisionBanner({
  peers,
  className = '',
}: {
  peers: PresencePeer[];
  className?: string;
}) {
  if (!peers || peers.length === 0) return null;
  const names = peers.map(p => `${p.name} (${getRoleDisplayLabel(p.role)})`).join(', ');
  return (
    <div
      role="status"
      className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl border border-wn/45 tint-wn text-xs ${className}`}
    >
      <AlertTriangle size={15} className="text-wn shrink-0 mt-0.5" />
      <div className="min-w-0 leading-snug">
        <p className="font-bold text-tx">
          Đang có đồng đội mở thao tác đối tượng này
        </p>
        <p className="text-mu mt-0.5">
          <span className="font-semibold text-tx">{names}</span> hiện đang làm việc tại đây. Hãy phối hợp hoặc làm mới trước khi lưu để tránh ghi đè dữ liệu.
        </p>
      </div>
      <Users size={14} className="text-wn shrink-0 ml-auto mt-0.5 opacity-80" />
    </div>
  );
}
