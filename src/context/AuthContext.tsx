'use client';
import React, { createContext, useContext, useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  createClient,
  getRememberMePreference,
  setRememberMePreference,
} from '@/lib/supabase/client';
import { invalidateCachedData } from '@/lib/clientCache';
import { matchesAssignedBlock } from '@/lib/blockScope';
import { subscribeTableChanges } from '@/lib/realtimeHub';
import { isMissingColumnError } from '@/lib/cccdHelpers';
import {
  hasCapability,
  resolveEffectiveCapabilities,
  sanitizePermissionsMap,
  sanitizeUserPreferences,
  type CapabilityKey,
  type UserCloudPreferences,
  type UserPermissionsMap,
} from '@/lib/permissions';

import {titles, positions, manages, type Position} from '@/lib/ktxV5';
export type UserRole = Position | 'technician';
export type { CapabilityKey, UserPermissionsMap, UserCloudPreferences };

const v5Ready = process.env.NEXT_PUBLIC_KTX_RBAC_V5 === 'enabled';
const PROFILE_CACHE_KEY = 'ktx_profile_cache_v1';

function readCachedProfile(userId: string): AppUser | null {
  if (typeof window === 'undefined') return null;
  const stores: Storage[] = [];
  try { stores.push(window.localStorage); } catch {}
  try { stores.push(window.sessionStorage); } catch {}
  for (const store of stores) {
    try {
      const raw = store.getItem(PROFILE_CACHE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<AppUser>;
      if (parsed && parsed.id === userId && typeof parsed.email === 'string') {
        return {
          id: parsed.id,
          email: parsed.email,
          name: typeof parsed.name === 'string' && parsed.name ? parsed.name : parsed.email.split('@')[0],
          role: normalizeUserRole(parsed.role),
          status: 'active',
          assignedBlocks: Array.isArray(parsed.assignedBlocks) ? parsed.assignedBlocks : [],
          permissions: sanitizePermissionsMap(parsed.permissions),
          preferences: sanitizeUserPreferences(parsed.preferences),
        };
      }
    } catch {}
  }
  return null;
}

function writeCachedProfile(profile: AppUser): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify({
    id: profile.id,
    email: profile.email,
    name: profile.name,
    role: profile.role,
    assignedBlocks: profile.assignedBlocks,
    permissions: profile.permissions ?? {},
    preferences: profile.preferences ?? {},
  });
  try {
    if (getRememberMePreference()) {
      window.localStorage.setItem(PROFILE_CACHE_KEY, serialized);
      window.sessionStorage.removeItem(PROFILE_CACHE_KEY);
    } else {
      window.sessionStorage.setItem(PROFILE_CACHE_KEY, serialized);
      window.localStorage.removeItem(PROFILE_CACHE_KEY);
    }
  } catch {}
}

function clearCachedProfile(): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.removeItem(PROFILE_CACHE_KEY); } catch {}
  try { window.sessionStorage.removeItem(PROFILE_CACHE_KEY); } catch {}
}

export function isSuperAdminRole(role?: string | null): boolean {
  return role === 'super_admin';
}

export function isAdminRole(role?: string | null): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function isTechnicianRole(role?: string | null): boolean {
  return role === 'technician';
}

export function normalizeUserRole(role?: string | null): UserRole {
  if(role==='technician')return role;
  return positions.includes(role as Position) ? role as Position : 'staff';
}

export function getRoleDisplayLabel(role?: string | null): string {
  if(role==='technician')return 'Tài khoản cũ';
  return titles[role as Position] || 'Chưa xác định';
}

export interface AppUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: 'active' | 'inactive';
  assignedBlocks: string[];
  permissions?: UserPermissionsMap;
  preferences?: UserCloudPreferences;
}

export interface AccountPermissionResult {
  canEdit: boolean;
  canDelete: boolean;
  canChangeRole: boolean;
}

interface AuthContextValue {
  currentUser: AppUser | null;
  /** Convenient alias for currentUser */
  user: AppUser | null;
  /** Tier 1: Owner / Supreme Admin */
  isSuperAdmin: boolean;
  /** Tier 2: Full-KTX Operational Admin (under Super Admin) */
  isSubAdmin: boolean;
  /** Tier 1 or Tier 2: Operational access across all KTX */
  isAdmin: boolean;
  /** Tier 3: Block-scoped specialist */
  isStaff: boolean;
  /** Tier 4: Facility & Maintenance Technician */
  isTechnician: boolean;
  /** Can accept, resolve, reopen maintenance tickets and resolve facility/bed maintenance */
  canOperateMaintenance: boolean;
  /** Can create internal maintenance tickets */
  canCreateMaintenanceTicket: boolean;
  /** Can delete resolved maintenance tickets (admin can delete any; technician only resolved) */
  canDeleteResolvedTicket: boolean;
  /** Can delete a single worker (admin + staff within scope) */
  canDeleteSingle: boolean;
  /** Can bulk delete filtered/selected records (super_admin + admin) */
  canBulkDelete: boolean;
  /** Can execute global "Delete All" wipes (super_admin only) */
  canDeleteAll: boolean;
  /** Legacy alias for canDeleteSingle */
  canDelete: boolean;
  canManageAccounts: boolean;
  canManageAdmins: boolean;
  canRunMigrations: boolean;
  canConfigKTX: boolean;
  /** Supabase session loading state */
  loading: boolean;
  /** Check if staff can write to a specific block */
  canWriteBlock: (blockName: string, ktxName?: string) => boolean;
  /** Check if user can operate maintenance on a block (technician with empty assignedBlocks = full campus) */
  canAccessMaintenanceBlock: (blockName: string, ktxName?: string) => boolean;
  /** Evaluate hierarchical permissions against a target account */
  getAccountPermissions: (targetRole: UserRole, targetId?: string) => AccountPermissionResult;
  /** Hybrid RBAC: resolved 12-capability map for current user */
  effectiveCapabilities: Record<CapabilityKey, boolean>;
  /** Hybrid RBAC helper: check if current user holds a specific operational capability */
  can: (capability: CapabilityKey) => boolean;
  /** Cloud-synced per-account preferences (pins, saved views, table density, default KTX) */
  preferences: UserCloudPreferences;
  /** Merge & persist per-account preferences locally and to profiles.preferences */
  updatePreferences: (patch: Partial<UserCloudPreferences>) => Promise<void>;
  /** Supabase sign in (rememberMe = true keeps session across browser restarts) */
  signIn: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  /** Supabase sign out */
  signOut: () => Promise<void>;
  // Legacy user management (kept for UserManagementClient compatibility)
  isManager: boolean;
  users: AppUser[];
  addUser: (user: Omit<AppUser, 'id'>) => void;
  updateUser: (id: string, updates: Partial<AppUser>) => void;
  deleteUser: (id: string) => void;
  toggleUserStatus: (id: string) => void;
  updateProfile: (updates: { name?: string; email?: string }) => void;
  changePassword: (password: string) => Promise<void>;
  setCurrentUser: (user: AppUser) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUserState] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<AppUser[]>([]);
  const supabaseRef = useRef(createClient());
  const supabase = supabaseRef.current;
  const loadingUserIdRef = useRef<string | null>(null);
  const loadedUserIdRef = useRef<string | null>(null);
  const lastRefreshAttemptRef = useRef<number>(0);
  const lastProfileFetchAtRef = useRef<number>(0);
  const lastFocusCheckAtRef = useRef<number>(0);
  const currentUserRef = useRef<AppUser | null>(null);
  currentUserRef.current = currentUser;
  const supportsExtendedProfileColsRef = useRef<boolean>(true);
  const prefSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPrefRef = useRef<UserCloudPreferences | null>(null);

  const areUsersEquivalent = (a: AppUser | null, b: AppUser): boolean => {
    if (!a) return false;
    if (
      a.id !== b.id ||
      a.email !== b.email ||
      a.name !== b.name ||
      a.role !== b.role ||
      a.status !== b.status
    ) {
      return false;
    }
    const aBlocks = a.assignedBlocks ?? [];
    const bBlocks = b.assignedBlocks ?? [];
    if (aBlocks.length !== bBlocks.length || aBlocks.some((v, i) => v !== bBlocks[i])) {
      return false;
    }
    if (JSON.stringify(a.permissions ?? {}) !== JSON.stringify(b.permissions ?? {})) {
      return false;
    }
    if (JSON.stringify(a.preferences ?? {}) !== JSON.stringify(b.preferences ?? {})) {
      return false;
    }
    return true;
  };

  const loadUserProfile = useCallback(async (userId: string, email: string, force = false) => {
    if (!force && v5Ready && loadingUserIdRef.current === userId) return;
    if (!force && (loadedUserIdRef.current === userId || loadingUserIdRef.current === userId)) {
      setLoading(false);
      return;
    }

    // Hydrate immediately from verified-session profile cache while refreshing from server
    const cached = readCachedProfile(userId);
    if (!v5Ready && cached && !loadedUserIdRef.current) {
      setCurrentUserState(cached);
    }

    loadingUserIdRef.current = userId;
    const rejectProfile = () => {
      if (loadingUserIdRef.current !== userId) return;
      loadedUserIdRef.current = null;
      clearCachedProfile();
      invalidateCachedData();
      setCurrentUserState(null);
    };
    try {
      const cols = supportsExtendedProfileColsRef.current
        ? 'id, email, full_name, role, assigned_blocks, permissions, preferences'
        : 'id, email, full_name, role, assigned_blocks';
      const firstRes = await supabase
        .from('profiles')
        .select(cols)
        .eq('id', userId)
        .single();

      let data: Record<string, unknown> | null = firstRes.data as Record<string, unknown> | null;
      let error = firstRes.error;

      if (error && supportsExtendedProfileColsRef.current && isMissingColumnError(error)) {
        supportsExtendedProfileColsRef.current = false;
        const fallbackRes = await supabase
          .from('profiles')
          .select('id, email, full_name, role, assigned_blocks')
          .eq('id', userId)
          .single();
        data = fallbackRes.data as Record<string, unknown> | null;
        error = fallbackRes.error;
      }

      if (v5Ready) {
        if (loadingUserIdRef.current !== userId) return;
        // V5 roles must come from the current server profile, never a cached role or implicit staff.
        if (error || !data || data.id !== userId || !positions.includes(data.role as Position)) {
          rejectProfile();
          return;
        }
      }
      if (!error && data) {
        const resolvedUser: AppUser = {
          id: String(data.id),
          email: String(data.email ?? email),
          name: String(data.full_name ?? email.split('@')[0]),
          role: normalizeUserRole(typeof data.role === 'string' ? data.role : null),
          status: 'active',
          assignedBlocks: Array.isArray(data.assigned_blocks) ? (data.assigned_blocks as string[]) : [],
          permissions: sanitizePermissionsMap(data.permissions),
          preferences: sanitizeUserPreferences(data.preferences ?? cached?.preferences),
        };
        loadedUserIdRef.current = userId;
        lastProfileFetchAtRef.current = Date.now();
        writeCachedProfile(resolvedUser);
        setCurrentUserState(prev => (areUsersEquivalent(prev, resolvedUser) ? prev : resolvedUser));
        return;
      }

      // Only attempt first-time profile creation if online and server explicitly reported 0 rows (PGRST116)
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (!isOffline && error?.code === 'PGRST116') {
        const { data: newProfile } = await supabase
          .from('profiles')
          .insert({ id: userId, email, full_name: email.split('@')[0], role: 'staff', assigned_blocks: [] })
          .select()
          .single();

        if (newProfile) {
          const createdUser: AppUser = {
            id: newProfile.id,
            email: newProfile.email ?? email,
            name: newProfile.full_name ?? email.split('@')[0],
            role: normalizeUserRole(newProfile.role),
            status: 'active',
            assignedBlocks: newProfile.assigned_blocks ?? [],
          };
          loadedUserIdRef.current = userId;
          writeCachedProfile(createdUser);
          setCurrentUserState(createdUser);
          return;
        }
      }

      // Transient network hiccup: keep existing/cached user so role & session are never disrupted
      if (cached) {
        loadedUserIdRef.current = userId;
        setCurrentUserState(cached);
      } else {
        // Retry once after brief backoff before ever falling back to restricted staff defaults
        if (!isOffline) {
          await new Promise(r => setTimeout(r, 600));
          const retryRes = await supabase
            .from('profiles')
            .select(cols)
            .eq('id', userId)
            .single();
          if (!retryRes.error && retryRes.data) {
            const rd = retryRes.data as unknown as Record<string, unknown>;
            const recoveredUser: AppUser = {
              id: String(rd.id),
              email: String(rd.email ?? email),
              name: String(rd.full_name ?? email.split('@')[0]),
              role: normalizeUserRole(typeof rd.role === 'string' ? rd.role : null),
              status: 'active',
              assignedBlocks: Array.isArray(rd.assigned_blocks) ? (rd.assigned_blocks as string[]) : [],
              permissions: sanitizePermissionsMap(rd.permissions),
              preferences: sanitizeUserPreferences(rd.preferences),
            };
            loadedUserIdRef.current = userId;
            lastProfileFetchAtRef.current = Date.now();
            writeCachedProfile(recoveredUser);
            setCurrentUserState(prev => (areUsersEquivalent(prev, recoveredUser) ? prev : recoveredUser));
            return;
          }
        }
        setCurrentUserState(prev =>
          prev && prev.id === userId
            ? prev
            : {
                id: userId,
                email,
                name: email.split('@')[0],
                role: 'staff',
                status: 'active',
                assignedBlocks: [],
              }
        );
      }
    } catch {
      if (v5Ready) { rejectProfile(); return; }
      if (cached) {
        loadedUserIdRef.current = userId;
        setCurrentUserState(cached);
      } else {
        setCurrentUserState(prev =>
          prev && prev.id === userId
            ? prev
            : {
                id: userId,
                email,
                name: email.split('@')[0],
                role: 'staff',
                status: 'active',
                assignedBlocks: [],
              }
        );
      }
    } finally {
      if (loadingUserIdRef.current === userId) {
        loadingUserIdRef.current = null;
      }
      setLoading(false);
    }
  }, [supabase]);

  // Proactively keep the Supabase session fresh when returning from background/sleep/offline
  const ensureFreshSession = useCallback(async (minRemainingSeconds = 600) => {
    const now = Date.now();
    if (now - lastRefreshAttemptRef.current < 15000) return;
    try {
      const { data } = await supabase.auth.getSession();
      const session = data?.session;
      if (!session) return;

      const expiresAtMs = (session.expires_at ?? 0) * 1000;
      const shouldRefresh = expiresAtMs > 0 && expiresAtMs - now < minRemainingSeconds * 1000;
      if (shouldRefresh) {
        lastRefreshAttemptRef.current = now;
        await supabase.auth.refreshSession();
      }
    } catch {
      // Transient network issue — keep existing session and retry next visibility/online cycle
    }
  }, [supabase]);

  useEffect(() => {
    let mounted = true;

    const resolveUser = async () => {
      try {
        // Use getSession() first so persisted sessions survive offline startups & tab resumes
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        let session = data?.session ?? null;

        if (session?.user) {
          const expiresAtMs = (session.expires_at ?? 0) * 1000;
          if (expiresAtMs > 0 && expiresAtMs - Date.now() < 300_000) {
            try {
              const refreshed = await supabase.auth.refreshSession();
              if (refreshed?.data?.session) {
                session = refreshed.data.session;
              }
            } catch {
              // Keep local session if momentarily offline
            }
          }
          if (!mounted) return;
          await loadUserProfile(session.user.id, session.user.email ?? '');
        } else {
          loadedUserIdRef.current = null;
          setCurrentUserState(null);
          setLoading(false);
        }
      } catch (err) {
        console.warn('[AuthContext] resolveUser notice:', err);
        if (mounted) {
          setLoading(false);
        }
      }
    };

    void resolveUser();

    let subscription: { unsubscribe: () => void } | undefined;
    try {
      const authSubRes = supabase.auth.onAuthStateChange(async (event, session) => {
        if (!mounted) return;

        if (event === 'SIGNED_OUT') {
          loadedUserIdRef.current = null;
          loadingUserIdRef.current = null;
          clearCachedProfile();
          invalidateCachedData();
          setCurrentUserState(null);
          setLoading(false);
          return;
        }

        if (event === 'TOKEN_REFRESHED') {
          if (session?.user && !loadedUserIdRef.current) {
            await loadUserProfile(session.user.id, session.user.email ?? '');
          }
          return;
        }

        if (session?.user) {
          await loadUserProfile(
            session.user.id,
            session.user.email ?? '',
            event === 'USER_UPDATED' || event === 'SIGNED_IN'
          );
        } else if (event !== 'INITIAL_SESSION') {
          // Double-check storage before clearing state to avoid race conditions
          const check = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
          if (!check?.data?.session && mounted) {
            loadedUserIdRef.current = null;
            loadingUserIdRef.current = null;
            setCurrentUserState(null);
            setLoading(false);
          }
        }
      });
      subscription = authSubRes?.data?.subscription;
    } catch (subErr) {
      console.warn('[AuthContext] onAuthStateChange notice:', subErr);
    }

    // Visibility-aware auto-refresh: prevents background tabs from racing on refresh token rotation
    // and deduplicates rapid visibilitychange + focus events into a single lightweight check.
    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        void supabase.auth.stopAutoRefresh();
        return;
      }
      const now = Date.now();
      if (now - lastFocusCheckAtRef.current < 3_000) return;
      lastFocusCheckAtRef.current = now;

      void supabase.auth.startAutoRefresh();
      void ensureFreshSession(300);
      // Periodically re-sync profile (role & assigned_blocks) only after 10+ minutes away;
      // live role/block changes already arrive instantaneously via Realtime.
      if (loadedUserIdRef.current && now - lastProfileFetchAtRef.current > 10 * 60_000) {
        lastProfileFetchAtRef.current = now;
        void supabase.auth.getSession().then(({ data }) => {
          if (data?.session?.user) {
            void loadUserProfile(data.session.user.id, data.session.user.email ?? '', true);
          }
        });
      }
    };

    const handleOnline = () => {
      void supabase.auth.startAutoRefresh();
      void ensureFreshSession(300);
      if (loadedUserIdRef.current && Date.now() - lastProfileFetchAtRef.current > 60_000) {
        lastProfileFetchAtRef.current = Date.now();
        void supabase.auth.getSession().then(({ data }) => {
          if (data?.session?.user) {
            void loadUserProfile(data.session.user.id, data.session.user.email ?? '', true);
          }
        });
      }
    };

    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void supabase.auth.startAutoRefresh();
    }

    // Supabase SDK handles native auto-refresh; keep a light 15-minute fallback guard for waking tabs
    const keepAliveTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void ensureFreshSession(300);
      }
    }, 15 * 60 * 1000);

    if (typeof window !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
      window.addEventListener('focus', handleVisibilityOrFocus);
      window.addEventListener('online', handleOnline);
    }

    return () => {
      mounted = false;
      clearInterval(keepAliveTimer);
      subscription?.unsubscribe();
      if (typeof window !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
        window.removeEventListener('focus', handleVisibilityOrFocus);
        window.removeEventListener('online', handleOnline);
      }
    };
  }, [supabase, loadUserProfile, ensureFreshSession]);

  // Keep the current user's displayed name/role/blocks in sync with `profiles` in real time,
  // ignoring self-initiated preference-only updates to avoid feedback refetch loops.
  useEffect(() => {
    if (!currentUser?.id) return;
    const targetUserId = currentUser.id;
    const targetEmail = currentUser.email ?? '';
    return subscribeTableChanges('profiles', payload => {
      const changedId = String(payload.new?.id ?? payload.old?.id ?? '');
      if (changedId && changedId !== targetUserId) return;
      const cur = currentUserRef.current;
      const row = payload.new as Record<string, unknown> | undefined;
      if (cur && row && payload.eventType === 'UPDATE') {
        const nextRole = normalizeUserRole(typeof row.role === 'string' ? row.role : null);
        const nextName = String(row.full_name ?? cur.name);
        const nextEmail = String(row.email ?? cur.email);
        const nextBlocks = Array.isArray(row.assigned_blocks) ? (row.assigned_blocks as string[]) : cur.assignedBlocks ?? [];
        const curBlocks = cur.assignedBlocks ?? [];
        const blocksSame =
          nextBlocks.length === curBlocks.length && nextBlocks.every((v, i) => v === curBlocks[i]);
        const nextPerms = sanitizePermissionsMap(row.permissions);
        const permsSame =
          JSON.stringify(nextPerms) === JSON.stringify(cur.permissions ?? {});
        if (
          nextRole === cur.role &&
          nextName === cur.name &&
          nextEmail === cur.email &&
          blocksSame &&
          permsSame
        ) {
          // Only preferences/metadata changed (e.g. own KTX scope save) — skip DB round-trip
          return;
        }
      }
      loadUserProfile(targetUserId, targetEmail, true);
    });
  }, [currentUser?.id, currentUser?.email, loadUserProfile]);

  const signIn = useCallback(async (email: string, password: string, rememberMe = true) => {
    const trimmedEmail = (email || '').trim();
    const trimmedPassword = (password || '').trim();

    if (!trimmedEmail) {
      throw new Error('Vui lòng nhập địa chỉ Email.');
    }
    if (!trimmedPassword) {
      throw new Error('Vui lòng nhập Mật khẩu.');
    }

    // Apply storage persistence mode BEFORE signing in so tokens land in localStorage or sessionStorage
    setRememberMePreference(rememberMe);

    const { data, error } = await supabase.auth.signInWithPassword({
      email: trimmedEmail,
      password: trimmedPassword,
    });

    if (error) {
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('invalid login credentials') || msg.includes('invalid_credentials')) {
        throw new Error('Email hoặc mật khẩu không đúng. Vui lòng kiểm tra lại.');
      }
      throw new Error(error.message);
    }

    if (data?.session?.user) {
      void supabase.auth.startAutoRefresh();
      await loadUserProfile(data.session.user.id, data.session.user.email ?? trimmedEmail, true);
    }
  }, [supabase, loadUserProfile]);

  const signOut = useCallback(async () => {
    loadedUserIdRef.current = null;
    loadingUserIdRef.current = null;
    clearCachedProfile();
    invalidateCachedData();
    try {
      localStorage.removeItem('ktx_local_user');
    } catch {}
    try {
      await supabase.auth.signOut();
    } catch {}
    setCurrentUserState(null);
  }, [supabase]);

  const isSuperAdmin = currentUser?.role === 'super_admin';
  const isSubAdmin = currentUser?.role === 'admin';
  // Existing isAdmin call sites skip all block checks. V5 admins are scoped operators.
  const isAdmin = isSuperAdmin || (!v5Ready && isSubAdmin);
  const isStaff = currentUser?.role === 'staff' || currentUser?.role === 'coordinator' || (v5Ready && isSubAdmin);
  const isTechnician = currentUser?.role === 'technician';
  const isManager = currentUser?.role === 'coordinator';

  const effectiveCapabilities = useMemo(
    () =>
      currentUser
        ? resolveEffectiveCapabilities(currentUser.role, currentUser.permissions)
        : resolveEffectiveCapabilities('technician', { maintenance_operate: false }),
    [currentUser]
  );

  const can = useCallback(
    (capability: CapabilityKey): boolean => {
      const u = currentUser;
      if (!u) return false;
      return hasCapability(u.role, u.permissions, capability);
    },
    [currentUser]
  );

  const preferences = useMemo<UserCloudPreferences>(
    () => currentUser?.preferences ?? {},
    [currentUser?.preferences]
  );

  const updatePreferences = useCallback(
    async (patch: Partial<UserCloudPreferences>) => {
      const cur = currentUserRef.current;
      if (!cur) return;
      const basePrefs = pendingPrefRef.current ?? cur.preferences ?? {};
      const hasRealChange = Object.entries(patch).some(([k, v]) => {
        const prevVal = (basePrefs as Record<string, unknown>)[k];
        return JSON.stringify(prevVal) !== JSON.stringify(v);
      });
      if (!hasRealChange) return;

      const merged: UserCloudPreferences = {
        ...basePrefs,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      pendingPrefRef.current = merged;

      setCurrentUserState(prev => {
        if (!prev) return prev;
        const nextUser: AppUser = { ...prev, preferences: merged };
        writeCachedProfile(nextUser);
        return nextUser;
      });

      if (!supportsExtendedProfileColsRef.current) return;
      if (prefSyncTimerRef.current) clearTimeout(prefSyncTimerRef.current);
      const userId = cur.id;
      prefSyncTimerRef.current = setTimeout(() => {
        prefSyncTimerRef.current = null;
        const payload = pendingPrefRef.current;
        if (!payload) return;
        void (async () => {
          const { error } = await supabase
            .from('profiles')
            .update({ preferences: payload })
            .eq('id', userId);
          if (error && isMissingColumnError(error)) {
            supportsExtendedProfileColsRef.current = false;
          }
        })();
      }, 2000);
    },
    [supabase]
  );

  const canOperateMaintenance = isAdmin || isTechnician || effectiveCapabilities.maintenance_operate;
  const canCreateMaintenanceTicket = canOperateMaintenance || (!v5Ready && isStaff);
  const canDeleteResolvedTicket = false;
  const canDeleteSingle = isAdmin || effectiveCapabilities.workers_write;
  const canBulkDelete = isSuperAdmin;
  const canDeleteAll = isSuperAdmin;
  const canManageAccounts = isAdmin || ((isManager || isSubAdmin) && effectiveCapabilities.accounts_manage);
  const canManageAdmins = isSuperAdmin;
  const canRunMigrations = isSuperAdmin;
  const canConfigKTX = isSuperAdmin;

  const getAccountPermissions = useCallback(
    (targetRole: UserRole, targetId?: string): AccountPermissionResult => {
      if (!currentUser) {
        return { canEdit: false, canDelete: false, canChangeRole: false };
      }
      const isSelf = Boolean(targetId && currentUser.id === targetId);

      if (isSuperAdmin) {
        if (targetRole === 'super_admin') {
          return {
            canEdit: isSelf,
            canDelete: false,
            canChangeRole: false,
          };
        }
        return {
          canEdit: true,
          canDelete: !isSelf,
          canChangeRole: true,
        };
      }

      if (!isSelf && canManageAccounts && currentUser.role!=='technician' && targetRole!=='technician' && manages(currentUser.role,targetRole)) {
        if (targetRole!=='super_admin') {
          return {
            canEdit: true,
            canDelete: false,
            canChangeRole: true,
          };
        }
        return {
          canEdit: false,
          canDelete: false,
          canChangeRole: false,
        };
      }

      return { canEdit: false, canDelete: false, canChangeRole: false };
    },
    [currentUser, isSuperAdmin, canManageAccounts]
  );

  /**
   * Returns true if the current user can write (add/edit/delete) workers in the given KTX + block combination.
   * Only the global administrator bypasses block checks in V5. Staff / versatile accounts require `workers_write` capability + block scope.
   */
  const canWriteBlock = useCallback((blockName: string, ktxName?: string): boolean => {
    if (isAdmin) return true;
    const u = currentUser;
    if (!u || !effectiveCapabilities.workers_write) return false;
    return matchesAssignedBlock(u.assignedBlocks, blockName, ktxName);
  }, [isAdmin, currentUser, effectiveCapabilities.workers_write]);

  /**
   * Maintenance scope check:
   * - Global administrator: full campus
   * - Legacy technician without assigned blocks: full campus
   * - Staff: restricted to assigned blocks
   */
  const canAccessMaintenanceBlock = useCallback((blockName: string, ktxName?: string): boolean => {
    if (isAdmin) return true;
    const u = currentUser;
    if (!u) return false;
    const assigned = u.assignedBlocks ?? [];
    if(!assigned.length)return isTechnician;
    if(!isTechnician&&!effectiveCapabilities.maintenance_operate)return false;
    return matchesAssignedBlock(assigned, blockName, ktxName);
  }, [isAdmin, isTechnician, currentUser, effectiveCapabilities.maintenance_operate]);

  const addUser = useCallback((_user: Omit<AppUser, 'id'>) => {}, []);
  const updateUser = useCallback((_id: string, _updates: Partial<AppUser>) => {}, []);
  const deleteUser = useCallback((_id: string) => {}, []);
  const toggleUserStatus = useCallback((_id: string) => {}, []);
  const updateProfile = useCallback(async (updates: { name?: string; email?: string }) => {
    if (!currentUser) return;
    const payload: { full_name?: string; email?: string } = {};
    if (typeof updates.name === 'string') payload.full_name = updates.name;
    if (typeof updates.email === 'string') payload.email = updates.email;

    const { data, error } = await supabase
      .from('profiles')
      .update(payload)
      .eq('id', currentUser.id)
      .select('id, email, full_name, role, assigned_blocks')
      .single();

    if (!error && data) {
      setCurrentUserState(prev => prev ? {
        ...prev,
        name: data.full_name ?? prev.name,
        email: data.email ?? prev.email,
      } : prev);
    }
  }, [currentUser, supabase]);

  const changePassword = useCallback(async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw new Error(error.message);
  }, [supabase]);

  const setCurrentUser = useCallback((user: AppUser) => { setCurrentUserState(user); }, []);

  const contextValue = useMemo<AuthContextValue>(() => ({
    currentUser,
    user: currentUser,
    isSuperAdmin,
    isSubAdmin,
    isAdmin,
    isStaff,
    isTechnician,
    isManager,
    canOperateMaintenance,
    canCreateMaintenanceTicket,
    canDeleteResolvedTicket,
    canDeleteSingle,
    canBulkDelete,
    canDeleteAll,
    canDelete: canDeleteSingle,
    canManageAccounts,
    canManageAdmins,
    canRunMigrations,
    canConfigKTX,
    loading,
    canWriteBlock,
    canAccessMaintenanceBlock,
    getAccountPermissions,
    effectiveCapabilities,
    can,
    preferences,
    updatePreferences,
    signIn,
    signOut,
    users,
    addUser,
    updateUser,
    deleteUser,
    toggleUserStatus,
    updateProfile,
    changePassword,
    setCurrentUser,
  }), [
    currentUser,
    isSuperAdmin,
    isSubAdmin,
    isAdmin,
    isStaff,
    isTechnician,
    isManager,
    canOperateMaintenance,
    canCreateMaintenanceTicket,
    canDeleteResolvedTicket,
    canDeleteSingle,
    canBulkDelete,
    canDeleteAll,
    canManageAccounts,
    canManageAdmins,
    canRunMigrations,
    canConfigKTX,
    loading,
    canWriteBlock,
    canAccessMaintenanceBlock,
    getAccountPermissions,
    effectiveCapabilities,
    can,
    preferences,
    updatePreferences,
    signIn,
    signOut,
    users,
    addUser,
    updateUser,
    deleteUser,
    toggleUserStatus,
    updateProfile,
    changePassword,
    setCurrentUser,
  ]);

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
