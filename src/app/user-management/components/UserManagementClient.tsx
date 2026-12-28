'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth, UserRole, getRoleDisplayLabel } from '@/context/AuthContext';
import { manages, scopeContains, positions, titles, type Position } from '@/lib/ktxV5';
import { useAudit } from '@/context/AuditContext';
import { createClient, getSupabaseConfig } from '@/lib/supabase/client';
import { Columns2, UserPlus, Pencil, Trash2, Shield, ShieldCheck, Crown, Lock, RefreshCw, AlertCircle, CheckCircle, Building2, Search, Database, Check, Copy, KeyRound, UserCog, Wrench, HardDriveDownload, FileSpreadsheet, FileJson, RotateCcw, UtensilsCrossed, ChevronDown, ChevronUp } from 'lucide-react';
import { useKtxStructure, KtxBlockGroup } from '@/lib/ktxStructure';
import { fetchFacilitiesList } from '@/lib/facilityCapacity';
import { naturalSortCompare } from '@/data/workers';
import {
  hasCampusWildcard,
  isCampusWildcardDay,
  makeCampusWildcardEntry,
  matchesAssignedBlock,
  normKtxText,
  splitAssignedBlockEntry,
} from '@/lib/blockScope';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import styles from './AccountLayout.module.css';
import { StatusTag } from '@/components/ui/StatusTag';
import {
  BACKUP_TABLES_COUNT,
  type FullSystemBackupSnapshot,
} from '@/lib/systemBackup';
import { isUpgradeRpcMissingError } from '@/lib/databaseUpgrade';
import { BED_RESERVATIONS_SETUP_SQL } from '@/lib/bedReservations';
import { OPERATIONAL_UPGRADE_SECURITY_SQL, resetSystemSettingsAvailabilityFlag } from '@/lib/systemSettings';
import { isMissingColumnError } from '@/lib/cccdHelpers';
import {
  CAPABILITY_DEFINITIONS,
  ROLE_PRESET_TEMPLATES,
  countCustomOverrides,
  resolveEffectiveCapabilities,
  sanitizePermissionsMap,
  type CapabilityKey,
  type UserPermissionsMap,
} from '@/lib/permissions';
import dynamic from 'next/dynamic';
const BackupRestoreModal = dynamic(() => import('./BackupRestoreModal'), { ssr: false });

interface ProfileRecord {
  locked?:boolean;
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  assigned_blocks: string[];
  permissions?: UserPermissionsMap;
  created_at: string;
  password?: string;
}

interface UserFormData {
  full_name: string;
  email: string;
  password: string;
  role: UserRole;
  assigned_blocks: string[];
  permissions: UserPermissionsMap;
}

const emptyForm: UserFormData = {
  full_name: '',
  email: '',
  password: '',
  role: 'staff',
  assigned_blocks: [],
  permissions: {},
};

// Toast notification component
function Toast({ message, type, onClose }: { message: string; type: 'success' | 'error'; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 5000);
    return () => clearTimeout(timer);
  }, [onClose]);

  return (
    <div className={`fixed top-4 right-4 z-[100] flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border max-w-sm ${
      type === 'success'
        ? 'bg-okbg border-bdr2 text-ok'
        : 'bg-dgrbg border-dgr text-dgr'
    }`}>
      {type === 'success' ? <CheckCircle size={18} className="flex-shrink-0 mt-0.5" /> : <AlertCircle size={18} className="flex-shrink-0 mt-0.5" />}
      <p className="text-sm font-medium leading-snug">{message}</p>
      <button onClick={onClose} className="ml-auto text-current opacity-60 hover:opacity-100 flex-shrink-0">✕</button>
    </div>
  );
}

function saveLocalProfiles(_profiles:ProfileRecord[]){window.dispatchEvent(new Event('ktx_profiles_updated'))}
const v5Ready=process.env.NEXT_PUBLIC_KTX_RBAC_V5==='enabled';
const OperationsV5 = dynamic(() => import('./OperationsV5'), { ssr: false });
const roleLabels: Record<Position, string> = {
  super_admin: 'Quản trị tối cao', admin: 'Admin cấp 1', coordinator: 'Admin cấp 2',
  staff: 'Chuyên viên', medical: 'Y tế',
};
const pendingRole = (role: Position) => !v5Ready && (role === 'coordinator' || role === 'medical');

function AccountRole({profile}: {profile: ProfileRecord}) {
  const {role, permissions} = profile;
  const custom = countCustomOverrides(role, permissions);
  return (
    <div className="flex flex-col items-start gap-1">
      <StatusTag
        tone={role === 'super_admin' ? 'amber' : role === 'admin' ? 'rose' : role === 'coordinator' ? 'teal' : 'blue'}
        icon={role === 'super_admin' ? Crown : role === 'admin' ? ShieldCheck : role === 'technician' ? Wrench : Shield}
        className="!whitespace-normal"
      >
        {getRoleDisplayLabel(role)}
      </StatusTag>
      {custom > 0 && <span className="text-[11px] text-pri2">{custom} quyền tùy chỉnh</span>}
      {profile.locked && <span className="text-[11px] text-dgr">Đã khóa đăng nhập</span>}
    </div>
  );
}

function RoleSummary({role}: {role: Position}) {
  const defaults = resolveEffectiveCapabilities(role);
  const granted = CAPABILITY_DEFINITIONS.filter(cap => defaults[cap.key]);
  return (
    <div className="border-b border-bdr px-4 py-3 bg-act/40 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="text-tx">{titles[role]}</strong>
        {pendingRole(role) && <span className="text-wn">Chờ kích hoạt Supabase V5</span>}
      </div>
      {role === 'medical' ? <p className="mt-1 text-mu">Sổ y tế và vật tư trong khu được giao.</p> :
        <details key={role} className="mt-1 text-mu">
          <summary className="cursor-pointer w-fit">Quyền mặc định · {granted.length}/{CAPABILITY_DEFINITIONS.length} nhóm nghiệp vụ</summary>
          <ul className="grid gap-2 mt-3 sm:grid-cols-2 lg:grid-cols-3">
            {granted.map(cap => <li key={cap.key} title={cap.description} className="flex items-center gap-2 text-tx">
              <Check size={14} className="text-ok shrink-0" />{cap.label}
            </li>)}
          </ul>
        </details>}
    </div>
  );
}

function PermissionComparison({profiles}: {profiles: ProfileRecord[]}) {
  const accounts = profiles.map(p => ({...p, rights: resolveEffectiveCapabilities(p.role, sanitizePermissionsMap(p.permissions))}));
  if (!accounts.length) return <p className="py-10 text-center text-sm text-mu">Không có tài khoản phù hợp để so sánh.</p>;
  return (
    <section aria-label="So sánh quyền" className="text-xs">
      <p className="px-4 py-3 text-mu">Quyền ứng dụng sau tùy chỉnh · {accounts.length} tài khoản. Phạm vi khu, dãy và quyền trên máy chủ vẫn áp dụng.</p>
      <div className="overflow-auto max-h-[60vh]">
        <table className="w-full text-left">
          <thead className="sticky top-0 z-10 bg-surf">
            <tr><th className="sticky left-0 z-10 bg-surf p-3 min-w-32">Nhóm quyền</th>
              {accounts.map(p => <th key={p.id} className="p-3 min-w-44 max-w-64 align-top break-words">
                {p.full_name || p.email}
                <p className="text-pri2 mt-1">{getRoleDisplayLabel(p.role)}</p>
                <p className="text-mu font-normal mt-1">{p.assigned_blocks?.join(', ') || 'Theo chức danh'}</p>
              </th>)}
            </tr>
          </thead>
          <tbody>{CAPABILITY_DEFINITIONS.map(cap => <tr key={cap.key} className="border-t border-bdr">
            <th scope="row" title={cap.description} className="sticky left-0 bg-surf p-3 font-medium">{cap.label}</th>
            {accounts.map(p => <td key={p.id} className={p.rights[cap.key] ? 'p-3 text-ok font-semibold' : 'p-3 text-mu'}>
              {p.rights[cap.key] ? 'Có' : 'Không'}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}

export default function UserManagementClient({initialTrial = false}: {initialTrial?: boolean}) {
  const {
    canManageAccounts:isAdmin,
    effectiveCapabilities,
    isSuperAdmin,
    canManageAdmins,
    canRunMigrations,
    getAccountPermissions,
    currentUser,
    loading: authLoading,
    signOut,
  } = useAuth();
  const { addLog } = useAudit();
  const router = useRouter();
  const supabase = createClient();
  const { ktxGroups, reload: reloadKtxStructure } = useKtxStructure();
  const [functionalDaysByKtx, setFunctionalDaysByKtx] = useState<Record<string, string[]>>({});

  const loadFunctionalDays = useCallback(async (force = false) => {
    try {
      const list = await fetchFacilitiesList(force);
      const map: Record<string, Set<string>> = {};
      list.forEach(item => {
        if (!item || item.room_type !== 'functional' || item.is_visible === false) return;
        const ktx = (item.ktx || '').trim();
        const day = (item.day || '').trim();
        if (!ktx || !day) return;
        if (!map[ktx]) map[ktx] = new Set<string>();
        map[ktx].add(day);
      });
      const out: Record<string, string[]> = {};
      Object.entries(map).forEach(([ktx, set]) => {
        out[ktx] = Array.from(set).sort(naturalSortCompare);
      });
      setFunctionalDaysByKtx(out);
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    void loadFunctionalDays(false);
    const onFacUpdated = () => {
      void loadFunctionalDays(true);
    };
    window.addEventListener('ktx_facilities_updated', onFacUpdated);
    return () => window.removeEventListener('ktx_facilities_updated', onFacUpdated);
  }, [loadFunctionalDays]);

  const permissionKtxGroups = useMemo(() => {
    const groups: Array<
      KtxBlockGroup & {
        accommodationBlocks: string[];
        functionalBlocks: string[];
      }
    > = [];
    const seenKtx = new Set<string>();

    ktxGroups.forEach(group => {
      seenKtx.add(group.ktx);
      const accDaySet = new Set(group.days.map(d => d.trim().toLowerCase()));
      const funcDays = (functionalDaysByKtx[group.ktx] || []).filter(
        d => !accDaySet.has(d.trim().toLowerCase())
      );
      const funcBlocks = funcDays.map(d => `${group.ktx} - ${d}`);
      groups.push({
        ...group,
        accommodationBlocks: group.blocks,
        functionalBlocks: funcBlocks,
        days: [...group.days, ...funcDays],
        blocks: [...group.blocks, ...funcBlocks],
      });
    });

    // Edge case: a KTX only has functional facilities so far
    Object.entries(functionalDaysByKtx).forEach(([ktx, funcDays], idx) => {
      if (seenKtx.has(ktx) || funcDays.length === 0) return;
      const funcBlocks = funcDays.map(d => `${ktx} - ${d}`);
      groups.push({
        ktx,
        days: funcDays,
        blocks: funcBlocks,
        accommodationBlocks: [],
        functionalBlocks: funcBlocks,
        color: idx % 2 === 0 ? 'blue' : 'orange',
      });
    });

    if (!v5Ready || isSuperAdmin) return groups;
    const own = currentUser?.assignedBlocks ?? [];
    const allowed = (block: string) => scopeContains(own, [block]);
    return groups.map(group => ({
      ...group,
      accommodationBlocks: group.accommodationBlocks.filter(allowed),
      functionalBlocks: group.functionalBlocks.filter(allowed),
      blocks: group.blocks.filter(allowed),
    })).filter(group => group.blocks.length || hasCampusWildcard(own, group.ktx));
  }, [ktxGroups, functionalDaysByKtx, isSuperAdmin, currentUser?.assignedBlocks]);

  const allFunctionalDayLabels = useMemo(() => {
    const set = new Set<string>();
    permissionKtxGroups.forEach(g => {
      g.functionalBlocks.forEach(b => {
        const { day } = splitAssignedBlockEntry(b);
        if (day) set.add(day.trim().toLowerCase());
      });
    });
    return set;
  }, [permissionKtxGroups]);

  const [profiles, setProfiles] = useState<ProfileRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editTarget, setEditTarget] = useState<ProfileRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProfileRecord | null>(null);
  const [resetTarget, setResetTarget] = useState<ProfileRecord | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [form, setForm] = useState<UserFormData>(emptyForm);
  const [formError, setFormError] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | Position>('all');
  const [trial, setTrial] = useState<Position | null>(initialTrial ? 'coordinator' : null);
  const [comparing, setComparing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [checkingMigrations, setCheckingMigrations] = useState(false);
  const [migrationStatus, setMigrationStatus] = useState<{
    entryLog: 'unknown' | 'applied' | 'missing';
    rlsLookup: 'unknown' | 'applied' | 'missing';
    superAdminRbac: 'unknown' | 'applied' | 'missing';
    packageASecurity: 'unknown' | 'applied' | 'missing';
    technicianMaintenance: 'unknown' | 'applied' | 'missing';
    disciplineBlacklist: 'unknown' | 'applied' | 'missing';
    bedReservations: 'unknown' | 'applied' | 'missing';
    operationalUpgrade: 'unknown' | 'applied' | 'missing';
    checkedAt?: string;
  }>({ entryLog: 'unknown', rlsLookup: 'unknown', superAdminRbac: 'unknown', packageASecurity: 'unknown', technicianMaintenance: 'unknown', disciplineBlacklist: 'unknown', bedReservations: 'unknown', operationalUpgrade: 'unknown' });
  const [showMigrationPanel, setShowMigrationPanel] = useState(false);
  const [copiedMigrationPath, setCopiedMigrationPath] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState<'excel' | 'json' | null>(null);
  const [lastBackup, setLastBackup] = useState<{ format: 'Excel' | 'JSON'; snapshot: FullSystemBackupSnapshot } | null>(null);
  const [showBackupRestore, setShowBackupRestore] = useState(false);

  const handleFullSystemBackup = async (format: 'excel' | 'json') => {
    if (!isSuperAdmin || backupBusy) return;
    setBackupBusy(format);
    try {
      const actor = currentUser?.email || currentUser?.name || 'super_admin';
      const { exportFullSystemExcelBackup, exportFullSystemJsonBackup } = await import('@/lib/systemBackup');
      const snapshot =
        format === 'excel'
          ? await exportFullSystemExcelBackup(actor)
          : await exportFullSystemJsonBackup(actor);
      setLastBackup({ format: format === 'excel' ? 'Excel' : 'JSON', snapshot });
      addLog(
        actor,
        'SYSTEM_BACKUP',
        `Sao lưu toàn hệ thống (${format === 'excel' ? 'Excel nhiều sheet' : 'JSON'}) — ${snapshot.totalRecords} bản ghi`
      );
      showToast(
        `Đã xuất gói sao lưu ${format === 'excel' ? 'Excel' : 'JSON'} thành công (${snapshot.totalRecords.toLocaleString('vi-VN')} bản ghi).`,
        'success'
      );
    } catch (err) {
      showToast(`Không thể sao lưu dữ liệu: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`, 'error');
    } finally {
      setBackupBusy(null);
    }
  };

  const checkDatabaseMigrations = useCallback(async () => {
    setCheckingMigrations(true);
    let entryLog: 'applied' | 'missing' = 'missing';
    let rlsLookup: 'applied' | 'missing' = 'missing';
    let superAdminRbac: 'applied' | 'missing' = 'missing';
    let packageASecurity: 'applied' | 'missing' = 'missing';

    try {
      const { error: entryErr } = await supabase.from('worker_entry_log').select('id').limit(1);
      entryLog = !entryErr || !isUpgradeRpcMissingError(entryErr) ? 'applied' : 'missing';
    } catch {
      entryLog = 'missing';
    }

    try {
      const { error: rpcErr } = await supabase.rpc('lookup_worker_qr', { p_code: '__ping__' });
      rlsLookup = !rpcErr || !isUpgradeRpcMissingError(rpcErr) ? 'applied' : 'missing';
    } catch {
      rlsLookup = 'missing';
    }

    try {
      const { data: rbacReady, error: rbacErr } = await supabase.rpc('check_super_admin_rbac_ready');
      superAdminRbac = !rbacErr && rbacReady === true ? 'applied' : 'missing';
    } catch {
      superAdminRbac = 'missing';
    }

    try {
      const { data: pkgAReady, error: pkgAErr } = await supabase.rpc('check_package_a_security_ready');
      packageASecurity = !pkgAErr && pkgAReady === true ? 'applied' : 'missing';
    } catch {
      packageASecurity = 'missing';
    }

    let technicianMaintenance: 'applied' | 'missing' = 'missing';
    try {
      const { error: maintErr } = await supabase.from('maintenance_tickets').select('id').limit(1);
      technicianMaintenance = !maintErr || !isUpgradeRpcMissingError(maintErr) ? 'applied' : 'missing';
    } catch {
      technicianMaintenance = 'missing';
    }

    let disciplineBlacklist: 'applied' | 'missing' = 'missing';
    try {
      const { error: blErr } = await supabase.from('worker_blacklist').select('id').limit(1);
      disciplineBlacklist = !blErr || !isUpgradeRpcMissingError(blErr) ? 'applied' : 'missing';
    } catch {
      disciplineBlacklist = 'missing';
    }

    let bedReservations: 'applied' | 'missing' = 'missing';
    try {
      const { error: brErr } = await supabase.from('bed_reservations').select('id').limit(1);
      bedReservations = !brErr || !isUpgradeRpcMissingError(brErr) ? 'applied' : 'missing';
    } catch {
      bedReservations = 'missing';
    }

    let operationalUpgrade: 'applied' | 'missing' = 'missing';
    try {
      resetSystemSettingsAvailabilityFlag();
      const { data: opReady, error: opErr } = await supabase.rpc('check_operational_upgrade_ready');
      if (!opErr && opReady === true) {
        operationalUpgrade = 'applied';
      } else {
        const { error: ssErr } = await supabase.from('system_settings').select('key').limit(1);
        operationalUpgrade = !ssErr ? 'applied' : 'missing';
      }
    } catch {
      operationalUpgrade = 'missing';
    }

    setMigrationStatus({
      entryLog,
      rlsLookup,
      superAdminRbac,
      packageASecurity,
      technicianMaintenance,
      disciplineBlacklist,
      bedReservations,
      operationalUpgrade,
      checkedAt: new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
    });
    setCheckingMigrations(false);
  }, [supabase]);

  const showToast = (message: string, type: 'success' | 'error') => {
    setToast({ message, type });
  };

  const profileRequest = useRef(0);
  const loadProfiles = useCallback(async () => {
    const request = ++profileRequest.current;
    setLoading(true);
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      if(v5Ready){
        const {data,error}=await supabase.rpc('ktx_v5_accounts');
        if(request!==profileRequest.current)return;
        if(error||!Array.isArray(data)){setProfiles([]);throw Error('scope')}
        setProfiles(data.map(p => ({ ...p, assigned_blocks: p.assigned_blocks ?? [], permissions: sanitizePermissionsMap(p.permissions) })));
        return;
      }
      // Fetch independent data together. Never replace newer results with an older response.
      const permissions = Promise.resolve(supabase.from('profiles').select('id, permissions'))
        .catch(() => null);
      const rpcPromise = supabase.rpc('get_all_profiles');
      const timeoutPromise = new Promise<{ data: null; error: Error }>((resolve) =>
        { timer = setTimeout(() => resolve({ data: null, error: new Error('timeout') }), 2000); }
      );
      const { data: rpcData, error: rpcError } = await Promise.race([rpcPromise, timeoutPromise]);

      if (request !== profileRequest.current) return;
      if (!rpcError && rpcData && Array.isArray(rpcData) && rpcData.length > 0) {
        // Also fetch permissions column if available (get_all_profiles RPC may not include permissions yet)
        const permMap = new Map<string, UserPermissionsMap>();
        try {
          const result = await permissions;
          const permRows = result?.data;
          const permErr = result?.error;
          if (!permErr && Array.isArray(permRows)) {
            permRows.forEach((r: Record<string, unknown>) => {
              if (typeof r.id === 'string') {
                permMap.set(r.id, sanitizePermissionsMap(r.permissions));
              }
            });
          }
        } catch {}

        const dbList = Array.from(
          new Map(
            (rpcData as ProfileRecord[]).map(p => [
              p.id,
              {
                ...p,
                assigned_blocks: p.assigned_blocks ?? [],
                permissions: permMap.get(p.id) ?? sanitizePermissionsMap(p.permissions),
              },
            ])
          ).values()
        );
        if (request !== profileRequest.current) return;
        setProfiles(dbList);
        saveLocalProfiles(dbList);
      } else {
        const firstRes = await supabase
          .from('profiles')
          .select('id, email, full_name, role, assigned_blocks, permissions, created_at')
          .order('created_at', { ascending: false });

        let data: unknown[] | null = firstRes.data as unknown[] | null;
        let error = firstRes.error;

        if (error && isMissingColumnError(error)) {
          const fallbackRes = await supabase
            .from('profiles')
            .select('id, email, full_name, role, assigned_blocks, created_at')
            .order('created_at', { ascending: false });
          data = fallbackRes.data as unknown[] | null;
          error = fallbackRes.error;
        }

        if (!error && data && Array.isArray(data) && data.length > 0) {
          const dbList = Array.from(
            new Map(
              (data as unknown as ProfileRecord[]).map(p => [
                p.id,
                {
                  ...p,
                  assigned_blocks: p.assigned_blocks ?? [],
                  permissions: sanitizePermissionsMap(p.permissions),
                },
              ])
            ).values()
          );
          if (request !== profileRequest.current) return;
          setProfiles(dbList);
          saveLocalProfiles(dbList);
        } else {
          if (request !== profileRequest.current) return;
          if (!error && Array.isArray(data)) {
            setProfiles([]);
            saveLocalProfiles([]);
          } else {
            setToast({ message: 'Không tải được tài khoản mới nhất. Hãy làm mới trước khi chỉnh sửa.', type: 'error' });
          }
        }
      }
    } catch {
      if (request === profileRequest.current) setToast({ message: 'Không thể đồng bộ tài khoản.', type: 'error' });
    } finally {
      clearTimeout(timer);
      if (request === profileRequest.current) setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    if (authLoading || !isAdmin) return;
    if (v5Ready) {
      setProfiles([]);
      setShowModal(false);
      setEditTarget(null);
      setResetTarget(null);
      setDeleteTarget(null);
    }
    void loadProfiles();
    const requests = profileRequest;
    return () => { requests.current++; };
  }, [loadProfiles, authLoading, isAdmin, currentUser?.id, currentUser?.role, currentUser?.assignedBlocks, currentUser?.permissions]);

  // Loading state while checking auth
  if (authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <RefreshCw size={24} className="animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Đang xác thực quyền truy cập...</p>
      </div>
    );
  }

  // Route protection (strictly requires admin or super_admin role — no hardcoded escalation shortcut)
  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4 p-6 text-center">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-wn flex items-center justify-center text-wn">
          <Lock size={28} />
        </div>
        <div className="space-y-1 max-w-md">
          <h2 className="text-lg font-bold text-foreground">Khu vực dành cho Quản trị viên</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Bạn đang đăng nhập với tài khoản <strong>{currentUser?.name || currentUser?.email || 'Chuyên viên'}</strong>. Bạn cần quyền quản lý tài khoản để truy cập mục này.
          </p>
        </div>
        <div className="flex items-center gap-3 pt-2 flex-wrap justify-center">
          <button
            onClick={async () => {
              try {
                await signOut();
              } catch {}
              router.replace('/sign-up-login');
            }}
            className="btn-primary px-4 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer shadow-sm"
          >
            <ShieldCheck size={16} />
            <span>Đăng nhập tài khoản Quản trị khác</span>
          </button>
          <button
            onClick={() => router.push('/')}
            className="btn-secondary px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            Về Trang Chủ
          </button>
        </div>
      </div>
    );
  }

  async function toggleAccess(profile:ProfileRecord){
    if(!v5Ready||!getAccountPermissions(profile.role,profile.id).canEdit||profile.id===currentUser?.id||submitting)return;
    const action=profile.locked?'Mở khóa':'Khóa đăng nhập';
    if(!window.confirm(action+' cho '+profile.full_name+'? Phiên đã cấp có thể còn hiệu lực đến khi hết hạn.'))return;
    setSubmitting(true);
    try{
      const {error,data}=await supabase.functions.invoke('create-user',{body:{lock_id:profile.id,locked:!profile.locked}});
      if(error||!data?.success)throw Error();
      addLog(currentUser?.email||'system','UPDATE',action+' · '+profile.id);
      await loadProfiles();
    }catch{showToast('Không thể cập nhật khóa đăng nhập.','error')}finally{setSubmitting(false)}
  }
  const filteredProfiles = profiles.filter(p => {
    if (activeTab !== 'all' && p.role !== activeTab) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchName = p.full_name?.toLowerCase().includes(q);
      const matchEmail = p.email?.toLowerCase().includes(q);
      const matchBlock = (p.assigned_blocks || []).some(b => b.toLowerCase().includes(q));
      if (!matchName && !matchEmail && !matchBlock) return false;
    }
    return true;
  });

  const blockedGrants = (role: UserRole, caps: UserPermissionsMap) => {
    if (!v5Ready || isSuperAdmin) return [];
    const requested = resolveEffectiveCapabilities(role, caps);
    return CAPABILITY_DEFINITIONS.filter(cap => requested[cap.key] && !effectiveCapabilities[cap.key]);
  };
  const limitedGrants = (role: UserRole, caps: UserPermissionsMap = {}) => {
    const result = { ...caps };
    for (const {key} of blockedGrants(role, caps)) result[key] = false;
    return result;
  };

  const openAdd = () => {
    setEditTarget(null);
    setForm({ ...emptyForm, role: 'staff', permissions: limitedGrants('staff') });
    setFormError('');
    setShowModal(true);
  };

  const openEdit = (profile: ProfileRecord) => {
    const perms = getAccountPermissions(profile.role, profile.id);
    if (!perms.canEdit) {
      showToast('Tài khoản này thuộc cấp quản trị cao hơn hoặc ngang cấp được bảo vệ, bạn không có quyền chỉnh sửa.', 'error');
      return;
    }
    const rawAssigned = profile.assigned_blocks ?? [];
    let normalizedAssigned = rawAssigned;
    if (!v5Ready && permissionKtxGroups.length > 0 && rawAssigned.length > 0) {
      const canonical = new Set<string>();
      permissionKtxGroups.forEach(group => {
        if (hasCampusWildcard(rawAssigned, group.ktx)) {
          canonical.add(makeCampusWildcardEntry(group.ktx));
          return;
        }
        group.blocks.forEach(block => {
          const { ktx, day } = splitAssignedBlockEntry(block);
          if (matchesAssignedBlock(rawAssigned, day, ktx)) {
            canonical.add(block);
          }
        });
      });
      // Also preserve any wildcard entries for KTXs not yet in permissionKtxGroups
      rawAssigned.forEach(entry => {
        const { ktx, day } = splitAssignedBlockEntry(entry);
        if (ktx && isCampusWildcardDay(day)) {
          canonical.add(makeCampusWildcardEntry(ktx));
        }
      });
      if (canonical.size > 0) {
        normalizedAssigned = Array.from(canonical);
      }
    }
    if (v5Ready) {
      // Preserve entries from hidden campuses and unloaded areas when editing a name.
      normalizedAssigned = rawAssigned.map(entry => {
        const {ktx, day} = splitAssignedBlockEntry(entry);
        if (!ktx || !day) return entry;
        return isCampusWildcardDay(day) ? makeCampusWildcardEntry(ktx) : [ktx, day].join(' - ');
      });
    }
    setEditTarget(profile);
    setForm({
      full_name: profile.full_name,
      email: profile.email,
      password: '',
      role: profile.role,
      assigned_blocks: normalizedAssigned,
      permissions: sanitizePermissionsMap(profile.permissions),
    });
    setFormError('');
    setShowModal(true);
  };

  const toggleCapability = (cap: CapabilityKey) => {
    setForm(f => {
      const resolved = resolveEffectiveCapabilities(f.role, f.permissions);
      const nextVal = !resolved[cap];
      return {
        ...f,
        permissions: {
          ...(f.permissions ?? {}),
          [cap]: nextVal,
        },
      };
    });
  };

  const applyRolePreset = (presetId: string) => {
    const preset = ROLE_PRESET_TEMPLATES.find(t => t.id === presetId);
    if (!preset || (!v5Ready && ['medical','coordinator'].includes(preset.recommendedBaseRole))) return;
    setForm(f => ({
      ...f,
      role: canManageAdmins || preset.recommendedBaseRole !== 'admin' ? preset.recommendedBaseRole : f.role,
      permissions: limitedGrants(preset.recommendedBaseRole, preset.permissions),
    }));
  };

  const toggleBlock = (block: string) => {
    setForm(f => {
      const current = f.assigned_blocks ?? [];
      if (current.includes(block)) {
        return { ...f, assigned_blocks: current.filter(b => b !== block) };
      } else {
        return { ...f, assigned_blocks: [...current, block] };
      }
    });
  };

  const toggleCampusWildcard = (group: KtxBlockGroup) => {
    setForm(f => {
      const current = f.assigned_blocks ?? [];
      const targetNorm = normKtxText(group.ktx);
      const isWildcard = hasCampusWildcard(current, group.ktx);
      const withoutThisKtx = current.filter(entry => {
        const { ktx } = splitAssignedBlockEntry(entry);
        return normKtxText(ktx) !== targetNorm;
      });
      if (isWildcard) {
        return { ...f, assigned_blocks: withoutThisKtx };
      }
      return {
        ...f,
        assigned_blocks: [...withoutThisKtx, makeCampusWildcardEntry(group.ktx)],
      };
    });
  };

  const toggleKtxGroup = (group: KtxBlockGroup) => {
    const current = form.assigned_blocks ?? [];
    if (hasCampusWildcard(current, group.ktx)) {
      toggleCampusWildcard(group);
      return;
    }
    const allChecked = group.blocks.every(b => current.includes(b));
    if (allChecked) {
      setForm(f => ({ ...f, assigned_blocks: (f.assigned_blocks ?? []).filter(b => !group.blocks.includes(b)) }));
    } else {
      setForm(f => {
        const prev = f.assigned_blocks ?? [];
        const merged = [...new Set([...prev, ...group.blocks])];
        return { ...f, assigned_blocks: merged };
      });
    }
  };

  const handleSubmit = async () => {
    if (!form.full_name.trim() || !form.email.trim()) {
      setFormError('Vui lòng điền đầy đủ Họ tên và Email.');
      return;
    }
    if (!editTarget && !form.password.trim()) {
      setFormError('Vui lòng nhập mật khẩu cho tài khoản mới.');
      return;
    }
    if (!editTarget && form.password.length < 6) {
      setFormError('Mật khẩu phải có ít nhất 6 ký tự.');
      return;
    }

    // Client-side RBAC guard before hitting database
    const requestedRole: UserRole = editTarget
      ? (getAccountPermissions(editTarget.role, editTarget.id).canChangeRole ? form.role : editTarget.role)
      : form.role;

    if(!currentUser||requestedRole==='technician'||currentUser.role==='technician'||(!manages(currentUser.role,requestedRole)&&!(isSuperAdmin&&editTarget?.id===currentUser.id&&requestedRole==='super_admin'))){
      setFormError('Không được quản lý tài khoản ngang cấp hoặc cấp cao hơn.');return;
    }
    if(!v5Ready&&['medical','coordinator'].includes(requestedRole)){setFormError('Cần kích hoạt Supabase V5.');return}
    if (!canManageAdmins && ['admin','super_admin'].includes(requestedRole)) {
      setFormError('Chỉ Quản trị tối cao (Super Admin) mới có quyền tạo hoặc gán tài khoản Admin.');
      return;
    }
    if (editTarget) {
      const perms = getAccountPermissions(editTarget.role, editTarget.id);
      if (!perms.canEdit) {
        setFormError('Bạn không có quyền chỉnh sửa tài khoản quản trị được bảo vệ.');
        return;
      }
    }
    if (requestedRole === 'super_admin' && editTarget?.role !== 'super_admin') {
      setFormError('Không thể cấp vai trò Quản trị tối cao (Super Admin) từ giao diện.');
      return;
    }

    const effectiveBlocks =
      requestedRole!=='super_admin'&&(v5Ready||requestedRole!=='admin') ? form.assigned_blocks : [];
    const effectivePermissions: UserPermissionsMap =
      ['super_admin','medical'].includes(requestedRole) ? {} : sanitizePermissionsMap(form.permissions);

    if (v5Ready && requestedRole === 'medical') {
      const zones = new Set(effectiveBlocks.map(b => normKtxText(splitAssignedBlockEntry(b).ktx)));
      if (zones.size !== 1 || zones.has('')) {
        setFormError('Nhân viên y tế chỉ phụ trách một khu KTX. Chọn một hoặc nhiều dãy cùng khu.');
        return;
      }
    }
    if(v5Ready&&requestedRole!=='super_admin'&&(!effectiveBlocks.length||(!isSuperAdmin&&!scopeContains(currentUser.assignedBlocks,effectiveBlocks)))){setFormError('Chọn khu và dãy nằm trong phạm vi phụ trách.');return}
    const blocked = blockedGrants(requestedRole, effectivePermissions);
    if (blocked.length) {
      setFormError('Cần quản trị cấp trên xử lý các quyền vượt phạm vi của bạn: ' + blocked.map(c => c.shortLabel).join(', '));
      return;
    }
    if(!isSuperAdmin&&CAPABILITY_DEFINITIONS.some(({key})=>effectivePermissions[key]===true&&!effectiveCapabilities[key])){setFormError('Không được cấp quyền vượt quá quyền của mình.');return}
    setSubmitting(true);
    setFormError('');

    try {
      if (editTarget) {
        if (v5Ready && requestedRole === 'super_admin') {
          const {data, error} = await supabase.from('profiles')
            .update({full_name: form.full_name.trim()})
            .eq('id', editTarget.id).select('id').single();
          if (error || !data) {
            setFormError('Không thể cập nhật tên tài khoản.');
            return;
          }
        } else if(v5Ready){
          const {error}=await supabase.rpc('ktx_v5_edit_account',{target:editTarget.id,new_role:requestedRole,blocks:effectiveBlocks,display_name:form.full_name.trim(),caps:effectivePermissions});
          if(error){setFormError('Không thể cập nhật. Kiểm tra cấp quản trị và phạm vi.');return}
        }else{
        let updateRes = await supabase
          .from('profiles')
          .update({
            full_name: form.full_name.trim(),
            role: requestedRole,
            assigned_blocks: effectiveBlocks,
            permissions: effectivePermissions,
          })
          .eq('id', editTarget.id);

        if (updateRes.error && isMissingColumnError(updateRes.error)) {
          updateRes = await supabase
            .from('profiles')
            .update({
              full_name: form.full_name.trim(),
              role: requestedRole,
              assigned_blocks: effectiveBlocks,
            })
            .eq('id', editTarget.id);
        }

        const updateErr = updateRes.error;

        if (updateErr) {
          const hint = updateErr.message.includes('profiles_role_check')
            ? ' (Kiểm tra phiên bản phân quyền Supabase)'
            : '';
          setFormError(`Không thể cập nhật trên Supabase: ${updateErr.message}${hint}`);
          return;
        }

        }
        const updatedList = profiles.map(p =>
          p.id === editTarget.id
            ? {
                ...p,
                full_name: form.full_name.trim(),
                role: requestedRole,
                assigned_blocks: effectiveBlocks,
                permissions: effectivePermissions,
              }
            : p
        );
        setProfiles(updatedList);
        saveLocalProfiles(updatedList);
        const customCount = countCustomOverrides(requestedRole, effectivePermissions);
        addLog(
          currentUser?.email || 'system',
          'UPDATE',
          `Cập nhật tài khoản ${form.email} (${form.full_name.trim()}) → vai trò ${requestedRole}${customCount > 0 ? ` (+${customCount} quyền tùy chỉnh)` : ''}`
        );
        setShowModal(false);
        if (v5Ready) await loadProfiles();
        showToast(`Đã cập nhật tài khoản ${form.full_name} thành công.`, 'success');
      } else {
        let createdUserId: string | null = null;
        let edgeError: string | null = null;

        try {
          let { data: { session } } = await supabase.auth.getSession();
          if (session && session.access_token !== 'mock-access-token-ktx') {
            try {
              const { data: refreshed } = await supabase.auth.refreshSession();
              if (refreshed?.session?.access_token) {
                session = refreshed.session;
              }
            } catch {}

            const { url: supabaseUrl, key: supabaseKey } = getSupabaseConfig();
            const callCreateUserEdge = async (roleToSend: UserRole) => {
              const res = await fetch(`${supabaseUrl}/functions/v1/create-user`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'apikey': supabaseKey,
                  'Authorization': `Bearer ${session!.access_token}`,
                },
                body: JSON.stringify({
                  email: form.email.trim(),
                  password: form.password,
                  full_name: form.full_name.trim(),
                  role: roleToSend,
                  permissions:effectivePermissions,
                  assigned_blocks: effectiveBlocks,
                }),
              });
              const data = await res.json().catch(() => ({}));
              return { res, data };
            };

            const { res: response, data: result } = await callCreateUserEdge(requestedRole);
            if (response.ok && !result.error) {
              createdUserId = result.user?.id || null;
            } else if (result?.error) {
              edgeError=String(result.error);
            } else if (!response.ok) {
              edgeError = `Lỗi Edge Function (${response.status}).`;
            }
          }
        } catch {
          // Offline or Edge Function unreachable — fall back to profile record below
        }

        if (!createdUserId&&!edgeError)edgeError='Không xác nhận được tài khoản mới. Vui lòng làm mới danh sách.';
        if (edgeError) {
          setFormError(edgeError);
          return;
        }

        const newRecord: ProfileRecord = {
          id: createdUserId || `user-${Date.now()}`,
          email: form.email.trim(),
          full_name: form.full_name.trim(),
          role: requestedRole,
          assigned_blocks: effectiveBlocks,
          permissions: effectivePermissions,
          created_at: new Date().toISOString(),
        };

        if (!v5Ready && createdUserId && Object.keys(effectivePermissions).length > 0) {
          // Persist granular permissions onto newly created auth profile (safe if column exists)
          const { error: permErr } = await supabase
            .from('profiles')
            .update({ permissions: effectivePermissions })
            .eq('id', createdUserId);
          if (permErr && !isMissingColumnError(permErr)) {
            console.warn('Could not persist initial permissions:', permErr.message);
          }
        }
        const nextProfiles = [newRecord, ...profiles];
        setProfiles(nextProfiles);
        saveLocalProfiles(nextProfiles);
        addLog(
          currentUser?.email || 'system',
          'CREATE',
          `Tạo tài khoản mới ${newRecord.email} (${newRecord.full_name}) với vai trò ${requestedRole}`
        );
        setShowModal(false);
        showToast(`Đã tạo tài khoản ${form.full_name} (${form.email}) thành công!`, 'success');
      }
    } catch (err) {
      setFormError(`Lỗi kết nối: ${err instanceof Error ? err.message : 'Không xác định'}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const perms = getAccountPermissions(deleteTarget.role, deleteTarget.id);
    if (!perms.canDelete) {
      showToast('Bạn không có quyền xóa tài khoản này.', 'error');
      setDeleteTarget(null);
      return;
    }

    setSubmitting(true);
    try {
      let edgeError: string | null = null;
      let deletedInEdge = false;
      try {
        let { data: { session } } = await supabase.auth.getSession();
        if (session && session.access_token !== 'mock-access-token-ktx') {
          try {
            const { data: refreshed } = await supabase.auth.refreshSession();
            if (refreshed?.session?.access_token) {
              session = refreshed.session;
            }
          } catch {}

          const { url: supabaseUrl, key: supabaseKey } = getSupabaseConfig();
          const response = await fetch(`${supabaseUrl}/functions/v1/delete-user`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseKey,
              'Authorization': `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ user_id: deleteTarget.id }),
          });
          const resJson = await response.json().catch(() => ({}));
          if (response.ok) {
            deletedInEdge = true;
          } else if (response.status !== 404 && resJson?.error) {
            edgeError = resJson.error;
          }
        }
      } catch {}

      if (edgeError) {
        showToast(edgeError, 'error');
        return;
      }

      if (v5Ready && !deletedInEdge) {
        showToast('Chưa xác nhận được kết quả xóa tài khoản. Hãy làm mới danh sách.', 'error');
        return;
      }
      if (!deletedInEdge) {
        const { error: delErr } = await supabase.from('profiles').delete().eq('id', deleteTarget.id);
        if (delErr) {
          showToast(`Không thể xóa tài khoản: ${delErr.message}`, 'error');
          return;
        }
      }

      const nextProfiles = profiles.filter(p => p.id !== deleteTarget.id);
      setProfiles(nextProfiles);
      saveLocalProfiles(nextProfiles);
      addLog(
        currentUser?.email || 'system',
        'DELETE',
        `Xóa tài khoản ${deleteTarget.email} (${deleteTarget.full_name}, vai trò ${deleteTarget.role})`
      );
      showToast(`Đã xóa tài khoản ${deleteTarget.full_name} thành công.`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      showToast(`Lỗi kết nối: ${err instanceof Error ? err.message : 'Không xác định'}`, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    if (!resetTarget) return;
    const perms = getAccountPermissions(resetTarget.role, resetTarget.id);
    const isSelf = resetTarget.id === currentUser?.id;
    if (!perms.canEdit || isSelf) {
      setResetError('Bạn không có quyền đặt lại mật khẩu cho tài khoản này.');
      return;
    }
    if (!resetPassword || resetPassword.length < 6) {
      setResetError('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }

    setSubmitting(true);
    setResetError('');
    try {
      let { data: { session } } = await supabase.auth.getSession();
      if (!session || session.access_token === 'mock-access-token-ktx') {
        setResetError('Cần phiên đăng nhập hợp lệ để đổi mật khẩu.');
        return;
      }

      try {
        const { data: refreshed } = await supabase.auth.refreshSession();
        if (refreshed?.session?.access_token) {
          session = refreshed.session;
        }
      } catch {}

      const { url: supabaseUrl, key: supabaseKey } = getSupabaseConfig();
      const response = await fetch(`${supabaseUrl}/functions/v1/reset-user-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseKey,
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          user_id: resetTarget.id,
          new_password: resetPassword,
        }),
      });
      const resJson = await response.json().catch(() => ({}));
      if (!response.ok || resJson?.error) {
        if (response.status === 404) {
          setResetError('Chưa deploy Edge Function "reset-user-password" trên Supabase Dashboard.');
        } else {
          setResetError(resJson?.error || `Lỗi đặt lại mật khẩu (${response.status}).`);
        }
        return;
      }

      addLog(
        currentUser?.email || 'system',
        'USER_PASSWORD_RESET',
        `Đặt lại mật khẩu cho tài khoản ${resetTarget.email} (${resetTarget.full_name}, vai trò ${resetTarget.role})`
      );
      showToast(`Đã đặt lại mật khẩu mới cho ${resetTarget.full_name} thành công.`, 'success');
      setResetTarget(null);
      setResetPassword('');
    } catch (err) {
      setResetError(`Lỗi kết nối: ${err instanceof Error ? err.message : 'Không xác định'}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Helper for theme-aware dynamic colors on architectural chips
  const getColorClasses = (color: string) => {
    switch (color) {
      case 'orange':
      case 'amber':
        return {
          border: 'border-wn/40',
          headerBg: 'tint-wn',
          headerText: 'text-wn',
          badgeText: 'text-wn',
          badgeBg: 'tint-wn border-wn/35',
          itemChecked: 'tint-wn border-wn text-wn font-semibold',
        };
      case 'emerald':
      case 'cyan':
        return {
          border: 'border-ok2/35',
          headerBg: 'bg-okbg',
          headerText: 'text-ok',
          badgeText: 'text-ok',
          badgeBg: 'bg-okbg border-ok2/35',
          itemChecked: 'bg-okbg border-ok2 text-ok font-semibold',
        };
      case 'purple':
        return {
          border: 'border-pink-tint',
          headerBg: 'tint-pink',
          headerText: 'text-pink-tone',
          badgeText: 'text-pink-tone',
          badgeBg: 'tint-pink border-pink-tint',
          itemChecked: 'tint-pink border-pink-tint text-pink-tone font-semibold',
        };
      case 'rose':
        return {
          border: 'border-dgr/40',
          headerBg: 'bg-dgrbg',
          headerText: 'text-dgr',
          badgeText: 'text-dgr',
          badgeBg: 'bg-dgrbg border-dgr/40',
          itemChecked: 'bg-dgrbg border-dgr text-dgr font-semibold',
        };
      default: // blue
        return {
          border: 'border-pri2/35',
          headerBg: 'bg-bdg',
          headerText: 'text-lnk',
          badgeText: 'text-lnk',
          badgeBg: 'bg-bdg border-bdr2',
          itemChecked: 'bg-bdg border-bdr2 text-lnk font-semibold',
        };
    }
  };

  // Helper to render assigned blocks grouped by any dynamic KTX
  const renderAssignedBlocks = (assignedBlocks: string[]) => {
    if (!assignedBlocks || assignedBlocks.length === 0) {
      return <span className="text-xs text-wn">Chưa gán dãy</span>;
    }

    // Group assigned blocks by their prefix (e.g. "KTX 1", "KTX 2", "KTX 3", etc.)
    const groupedMap = new Map<string, string[]>();
    assignedBlocks.forEach(b => {
      if (b.includes(' - ')) {
        const [ktx, day] = b.split(' - ');
        if (!groupedMap.has(ktx.trim())) groupedMap.set(ktx.trim(), []);
        groupedMap.get(ktx.trim())!.push(day.trim());
      } else {
        if (!groupedMap.has('Khác')) groupedMap.set('Khác', []);
        groupedMap.get('Khác')!.push(b);
      }
    });

    const entries = Array.from(groupedMap.entries());

    return (
      <div className="flex flex-col gap-1.5">
        {entries.map(([ktx, days], idx) => {
          const colorKey = ktxGroups.find(g => g.ktx === ktx)?.color || (idx % 2 === 0 ? 'blue' : 'orange');
          const styling = getColorClasses(colorKey);

          return (
            <div key={ktx} className="flex flex-wrap items-center gap-1">
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${styling.headerBg} ${styling.headerText} border ${styling.border}`}>
                {ktx}:
              </span>
              {days.map(d => {
                if (isCampusWildcardDay(d)) {
                  return (
                    <span
                      key={d}
                      className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border bg-emerald-500/15 text-emerald-500 border-emerald-500/40"
                    >
                      Toàn khu (tất cả dãy)
                    </span>
                  );
                }
                const isFunc =
                  allFunctionalDayLabels.has(d.trim().toLowerCase()) ||
                  /nhà\s*ăn|nha\s*an|chức\s*năng/i.test(d);
                return (
                  <span
                    key={d}
                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                      isFunc
                        ? 'bg-amber-500/15 text-amber-500 border-amber-500/35'
                        : `${styling.badgeBg} ${styling.badgeText}`
                    }`}
                  >
                    {d}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CraftIconBadge icon={UserCog} badgeIcon={ShieldCheck} tone="blue" size="md" />
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-tx tracking-tight">Tài khoản &amp; phân quyền</h1>
            <p className="text-xs sm:text-sm text-mu mt-0.5">{profiles.length} tài khoản · Bạn là {getRoleDisplayLabel(currentUser?.role)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setTrial(activeTab === 'all' ? 'coordinator' : activeTab)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-act text-pri2 text-xs sm:text-sm font-semibold hover:underline">
            <ShieldCheck size={15} />Thử quyền
          </button>
          <button
            onClick={() => {
              loadProfiles();
              reloadKtxStructure();
              void loadFunctionalDays(true);
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surf border border-bdr2 text-tx text-xs sm:text-sm font-semibold hover:bg-act shadow-sm cursor-pointer transition-colors"
            title="Tải lại danh sách"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin text-pri2' : 'text-mu'} />
            <span>Làm mới</span>
          </button>
          <button
            onClick={openAdd}
            className="btn-glow-primary px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <UserPlus size={15} />
            <span>Tạo tài khoản</span>
          </button>
        </div>
      </div>

      {trial && <OperationsV5 initialRole={trial} onClose={() => {
        setTrial(null);
        const url = new URL(window.location.href);
        if (url.searchParams.get('tab') === 'v5') {
          url.searchParams.set('tab','accounts');
          window.history.replaceState(null, '', url.toString());
        }
      }} />}
      <div className={styles.accounts + " surface-elevated rounded-2xl overflow-hidden"}>
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b border-bdr">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Lọc theo chức danh">
            {(['all', ...positions] as const).map(role => (
              <button key={role} type="button" aria-pressed={activeTab === role}
                onClick={() => setActiveTab(role)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors ${activeTab === role ? 'bg-pri text-white' : 'hover:bg-act text-mu'}`}>
                {role === 'all' ? 'Tất cả' : roleLabels[role]}
                <span className="text-[11px] tabular-nums opacity-80">{role === 'all' ? profiles.length : profiles.filter(p => p.role === role).length}</span>
              </button>
            ))}
          </div>
          <div className="flex gap-2 flex-wrap items-center grow">
            <form role="search" autoComplete="off" onSubmit={e => e.preventDefault()} className="relative flex-1 min-w-40">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu pointer-events-none" />
              <input type="search" name="account-filter" autoComplete="off" disabled={showModal || !!resetTarget} aria-label="Tìm tài khoản" placeholder="Tên, email, dãy…" value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-2 py-2 text-xs bg-background border border-bdr rounded-lg text-tx focus:ring-1 focus:ring-pri" />
            </form>
            {isSuperAdmin && <button type="button" aria-pressed={comparing} onClick={() => setComparing(c => !c)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-bdr text-pri2 hover:bg-act">
              <Columns2 size={14}/>{comparing ? 'Về danh sách' : 'So sánh quyền'}
            </button>}
          </div>
        </div>
        {activeTab !== 'all' && <RoleSummary role={activeTab} />}

        {/* Table & Mobile Account Cards */}
        {loading && profiles.length === 0 ? (
          <div className="py-16 text-center text-muted-foreground flex flex-col items-center gap-2">
            <RefreshCw size={24} className="animate-spin text-primary" />
            <p className="text-xs">Đang tải danh sách tài khoản...</p>
          </div>
        ) : isSuperAdmin && comparing ? (
          <PermissionComparison profiles={filteredProfiles} />
        ) : (
          <>
            {/* Mobile Account Cards */}
            <div className={styles.cards + " divide-y divide-border"}>
              {filteredProfiles.length === 0 ? (
                <div className="px-4 py-12 text-center text-muted-foreground text-xs">
                  {searchQuery.trim() ? 'Không tìm thấy tài khoản khớp từ khóa.' : 'Chưa có tài khoản trong nhóm này.'}
                </div>
              ) : (
                filteredProfiles.map(profile => {
                  const perms = getAccountPermissions(profile.role, profile.id);
                  const isSelf = profile.id === currentUser?.id;

                  return (
                    <div key={profile.id} className="p-3.5 space-y-2.5 bg-surf">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 max-w-full">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-bold text-foreground">
                              {profile.full_name || '—'}
                            </span>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-semibold">
                                Bạn
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground font-mono truncate mt-0.5">
                            {profile.email}
                          </div>
                        </div>

                        <AccountRole profile={profile} />
                      </div>

                      <div className="text-xs space-y-1">
                        <div className="text-[11px] text-muted-foreground">Phạm vi phụ trách:</div>
                        <div>
                          {profile.role === 'super_admin' ? (
                            <span className="text-xs text-wn font-medium">Toàn quyền hệ thống • Toàn bộ KTX</span>
                          ) : profile.role === 'admin' && !v5Ready ? (
                            <span className="text-xs text-muted-foreground italic font-medium">Toàn bộ KTX (Vận hành)</span>
                          ) : profile.role === 'technician' && (!profile.assigned_blocks || profile.assigned_blocks.length === 0) ? (
                            <span className="text-xs text-ok font-medium">Toàn bộ KTX (Bảo trì & 3D)</span>
                          ) : (
                            renderAssignedBlocks(profile.assigned_blocks)
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-bdr">
                        <span className="text-[11px] text-muted-foreground font-tabular">
                          Tạo: {profile.created_at ? new Date(profile.created_at).toLocaleDateString('vi-VN') : '—'}
                        </span>

                        {!perms.canEdit && !perms.canDelete ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-muted/60 text-muted-foreground text-[11px] font-medium">
                            <Lock size={11} /> Được bảo vệ
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {perms.canEdit && (
                              <button
                                onClick={() => openEdit(profile)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr bg-surf text-tx hover:bg-act text-xs font-medium cursor-pointer"
                              >
                                <Pencil size={12} />
                                <span>{isSelf ? "Sửa" : "Sửa & phân quyền"}</span>
                              </button>
                            )}
                            {v5Ready&&perms.canEdit&&!isSelf&&<button className="btn-secondary text-xs px-2 py-1" disabled={submitting} onClick={()=>void toggleAccess(profile)}>{profile.locked?'Mở khóa':'Khóa đăng nhập'}</button>}
                            {isSuperAdmin&&perms.canEdit && !isSelf && (
                              <button
                                onClick={() => {
                                  setResetTarget(profile);
                                  setResetPassword('');
                                  setResetError('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr text-wn hover:bg-act text-xs font-medium cursor-pointer"
                              >
                                <KeyRound size={12} />
                                <span>MK</span>
                              </button>
                            )}
                            {isSuperAdmin&&perms.canDelete && (
                              <button
                                onClick={() => setDeleteTarget(profile)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-bdr text-dgr hover:bg-dgrbg text-xs font-medium cursor-pointer"
                              >
                                <Trash2 size={12} />
                                <span>Xóa</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className={styles.table + " overflow-x-auto"}>
            <table className="w-full text-left text-sm">
              <thead className="bg-act text-mu text-[11px] uppercase tracking-wider font-bold border-b border-bdr2 sticky top-0 z-10">
                <tr>
                  <th className="px-4 py-3">Tài khoản</th>
                  <th className="px-4 py-3">Chức danh</th>
                  <th className="px-4 py-3">KTX + Dãy phụ trách</th>
                  <th className="px-4 py-3">Ngày tạo</th>
                  <th className="px-4 py-3 w-56">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredProfiles.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground text-xs">
                      {searchQuery.trim() ? 'Không tìm thấy tài khoản khớp từ khóa.' : 'Chưa có tài khoản trong nhóm này.'}
                    </td>
                  </tr>
                ) : (
                  filteredProfiles.map((profile) => {
                    const perms = getAccountPermissions(profile.role, profile.id);
                    const isSelf = profile.id === currentUser?.id;

                    return (
                      <tr key={profile.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3 font-semibold text-foreground whitespace-normal break-words">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span>{profile.full_name || '—'}</span>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-muted text-muted-foreground font-semibold">
                                Bạn
                              </span>
                            )}
                          </div>
                          <p className="text-mu text-xs font-normal break-all mt-1">{profile.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          <AccountRole profile={profile} />
                        </td>
                        <td className="px-4 py-3">
                          {profile.role === 'super_admin' ? (
                            <span className="text-xs text-wn font-medium">Toàn quyền hệ thống • Toàn bộ KTX</span>
                          ) : profile.role === 'admin' && !v5Ready ? (
                            <span className="text-xs text-muted-foreground italic font-medium">Toàn bộ KTX (Vận hành)</span>
                          ) : profile.role === 'technician' && (!profile.assigned_blocks || profile.assigned_blocks.length === 0) ? (
                            <span className="text-xs text-ok font-medium">Toàn bộ KTX (Bảo trì & 3D)</span>
                          ) : (
                            renderAssignedBlocks(profile.assigned_blocks)
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground text-xs">
                          {profile.created_at ? new Date(profile.created_at).toLocaleDateString('vi-VN') : '—'}
                        </td>
                        <td className="px-4 py-3">
                          {!perms.canEdit && !perms.canDelete ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-muted/60 text-muted-foreground text-[11px] font-medium"
                              title="Tài khoản được bảo vệ bởi phân cấp quản trị"
                            >
                              <Lock size={11} /> Được bảo vệ
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1">
                              {perms.canEdit && (
                                <button
                                  onClick={() => openEdit(profile)}
                                  title="Sửa tài khoản và phân quyền"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs whitespace-nowrap font-semibold rounded-lg text-pri2 hover:bg-act"
                                >
                                  <Pencil size={14} />{isSelf ? "Sửa" : "Sửa & phân quyền"}
                                </button>
                              )}
                              {v5Ready&&perms.canEdit&&!isSelf&&<button className="btn-secondary text-xs px-2 py-1" disabled={submitting} onClick={()=>void toggleAccess(profile)}>{profile.locked?'Mở khóa':'Khóa đăng nhập'}</button>}
                            {isSuperAdmin&&perms.canEdit && !isSelf && (
                                <button
                                  onClick={() => {
                                    setResetTarget(profile);
                                    setResetPassword('');
                                    setResetError('');
                                  }}
                                  title="Đặt lại mật khẩu"
                                  className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-wn cursor-pointer"
                                >
                                  <KeyRound size={14} />
                                </button>
                              )}
                              {isSuperAdmin&&perms.canDelete && (
                                <button
                                  onClick={() => setDeleteTarget(profile)}
                                  title="Xóa tài khoản"
                                  className="p-1.5 rounded-lg hover:bg-dgrbg transition-colors text-muted-foreground hover:text-dgr cursor-pointer"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>

      {/* Super Admin 1-Click Full System Backup Panel */}
      {isSuperAdmin && (
        <div className="surface-elevated rounded-2xl p-5 space-y-3.5 border border-bdr2">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CraftIconBadge icon={HardDriveDownload} badgeIcon={Crown} tone="amber" size="md" interactive={false} />
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-tx">Sao lưu Toàn hệ thống (1-Click Full Backup)</h2>
                  <StatusTag tone="amber" size="sm" icon={Crown}>Super Admin</StatusTag>
                </div>
                <p className="text-xs text-mu mt-1 leading-relaxed">
                  Đóng gói đồng bộ toàn bộ {BACKUP_TABLES_COUNT} bảng dữ liệu vận hành (Công nhân, Giường, CSVC, Khóa phòng, Trưởng phòng, Báo dọn ra QR, Đã rời KTX, Điểm danh, Nhật ký cổng, Bảo trì, Hồ sơ QR, Lịch sử lưu trú, Giao ca, Tạm trú, Kỷ luật, Danh sách Đen, Tài khoản &amp; Nhật ký) về máy để lưu trữ định kỳ hoặc phục hồi khẩn cấp.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleFullSystemBackup('excel')}
                disabled={backupBusy !== null}
                className="btn-glow-primary px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {backupBusy === 'excel' ? <RefreshCw size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}
                <span>{backupBusy === 'excel' ? 'Đang đóng gói Excel...' : 'Tải Excel nhiều sheet (.xlsx)'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleFullSystemBackup('json')}
                disabled={backupBusy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surf border border-bdr2 text-tx text-xs font-semibold hover:bg-act shadow-sm cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
              >
                {backupBusy === 'json' ? <RefreshCw size={14} className="animate-spin text-pri2" /> : <FileJson size={14} className="text-pri2" />}
                <span>{backupBusy === 'json' ? 'Đang xuất JSON...' : 'Tải gói phục hồi (.json)'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBackupRestore(true)}
                disabled={backupBusy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-bdg/70 border border-bdr2 text-lnk text-xs font-bold hover:bg-bdg shadow-sm cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
              >
                <RotateCcw size={14} />
                <span>Kiểm tra &amp; Khôi phục (.json)</span>
              </button>
            </div>
          </div>

          {showBackupRestore && (
            <BackupRestoreModal
              onClose={() => setShowBackupRestore(false)}
              onRestoreComplete={summaryText => {
                const actor = currentUser?.email || currentUser?.name || 'super_admin';
                addLog(actor, 'SYSTEM_RESTORE', summaryText);
                showToast(summaryText, 'success');
              }}
            />
          )}

          {lastBackup && (
            <div className="pt-3 border-t border-bdr space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-ok flex items-center gap-1.5">
                  <CheckCircle size={13} />
                  Đã sao lưu gói {lastBackup.format} lúc <span className="font-tabular">{lastBackup.snapshot.generatedAtVN}</span>
                </span>
                <span className="font-tabular font-bold text-tx">
                  Tổng: {lastBackup.snapshot.totalRecords.toLocaleString('vi-VN')} bản ghi
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {lastBackup.snapshot.summaries.map(item => (
                  <span
                    key={item.key}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                      item.ok
                        ? 'bg-surf border-bdr text-tx'
                        : 'tint-wn border-wn/35 text-wn'
                    }`}
                    title={item.error || `${item.label}: ${item.count} bản ghi`}
                  >
                    <span>{item.label}</span>
                    <span className="font-tabular font-bold">{item.count}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Database Migration Readiness Panel (Collapsible legacy check) */}
      <div className="bg-card border border-border rounded-2xl shadow-sm p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowMigrationPanel(v => !v)}
            className="flex items-center gap-2.5 text-left cursor-pointer min-w-0"
          >
            <div className="w-9 h-9 rounded-xl bg-bdg border border-bdr2 flex items-center justify-center text-lnk shrink-0">
              <Database size={17} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-foreground">Lịch sử kiểm tra bản vá nền tảng (8 SQL cũ)</h2>
                {showMigrationPanel ? <ChevronUp size={15} className="text-muted-foreground" /> : <ChevronDown size={15} className="text-muted-foreground" />}
              </div>
              <p className="text-xs text-muted-foreground">
                Kiểm toán tổng thể đã chuyển sang tab <strong className="text-foreground">CSDL &amp; Sao lưu</strong> — chỉ mở khi cần đối chiếu các bản vá khởi tạo ban đầu.
              </p>
            </div>
          </button>
          <div className="flex items-center gap-2 shrink-0">
            {canRunMigrations ? (
              <button
                type="button"
                onClick={() => {
                  setShowMigrationPanel(true);
                  void checkDatabaseMigrations();
                }}
                disabled={checkingMigrations}
                className="btn-secondary text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} className={checkingMigrations ? 'animate-spin' : ''} />
                <span>{checkingMigrations ? 'Đang kiểm tra...' : 'Kiểm tra'}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-muted text-muted-foreground text-[11px] font-medium">
                <Lock size={12} /> Super Admin
              </span>
            )}
          </div>
        </div>

        {showMigrationPanel && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 pt-1">
          {[
            {
              file: 'supabase/migrations/20261116000000_create_worker_entry_log.sql',
              title: 'Sổ nhật ký biến động vào/ra (worker_entry_log)',
              status: migrationStatus.entryLog,
              sqlText: undefined as string | undefined,
            },
            {
              file: 'supabase/migrations/20261116010000_harden_rls_policies.sql',
              title: 'Siết RLS & hàm tra cứu QR (lookup_worker_qr)',
              status: migrationStatus.rlsLookup,
              sqlText: undefined as string | undefined,
            },
            {
              file: 'supabase/migrations/20261117000000_add_super_admin_rbac.sql',
              title: 'Phân quyền tài khoản',
              status: migrationStatus.superAdminRbac,
              sqlText: undefined as string | undefined,
            },
            {
              file: 'supabase/migrations/20261118000000_package_a_security_hardening.sql',
              title: 'Bảo mật Gói A (RLS theo dãy, Audit Append-only & RPC)',
              status: migrationStatus.packageASecurity,
              sqlText: undefined as string | undefined,
            },
            {
              file: 'supabase/migrations/20261129000000_technician_rbac_and_maintenance_tickets.sql',
              title: 'Bảo trì và phiếu báo hỏng QR',
              status: migrationStatus.technicianMaintenance,
              sqlText: undefined as string | undefined,
            },
            {
              file: 'supabase/migrations/20261130000000_discipline_and_blacklist.sql',
              title: 'An ninh KTX: Sổ Vi phạm & Danh sách Đen (Blacklist)',
              status: migrationStatus.disciplineBlacklist,
              sqlText: undefined as string | undefined,
            },
            {
              file: 'supabase/migrations/20261201000000_bed_reservations.sql',
              title: 'Giữ chỗ giường cho đoàn sắp vào (bed_reservations)',
              status: migrationStatus.bedReservations,
              sqlText: BED_RESERVATIONS_SETUP_SQL,
            },
            {
              file: 'supabase/migrations/20261202000000_operational_upgrade_and_security.sql',
              title: 'Nâng cấp vận hành: system_settings, che CCCD công khai & siết quyền RLS',
              status: migrationStatus.operationalUpgrade,
              sqlText: OPERATIONAL_UPGRADE_SECURITY_SQL,
            },
          ].map(item => (
            <div key={item.file} className="p-3.5 rounded-xl border border-border bg-muted/20 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">{item.title}</span>
                {item.status === 'applied' ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-okbg text-ok border border-bdr2 shrink-0">
                    Đã áp dụng
                  </span>
                ) : item.status === 'missing' ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold tint-wn text-wn border border-wn shrink-0">
                    Chưa chạy SQL
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-muted text-muted-foreground shrink-0">
                    Chưa kiểm tra
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <code className="truncate font-mono">{item.file}</code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(item.sqlText ?? item.file);
                    setCopiedMigrationPath(item.file);
                    showToast(
                      item.sqlText
                        ? 'Đã chép mã SQL! Dán trực tiếp vào Supabase SQL Editor và bấm Run.'
                        : `Đã chép đường dẫn: ${item.file}`,
                      'success'
                    );
                    setTimeout(() => setCopiedMigrationPath(null), 2000);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border hover:bg-muted text-foreground shrink-0 cursor-pointer"
                  title={item.sqlText ? 'Sao chép trực tiếp mã SQL để dán chạy trong Supabase' : 'Sao chép đường dẫn file SQL'}
                >
                  {copiedMigrationPath === item.file ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
                  <span>{copiedMigrationPath === item.file ? 'Đã chép' : item.sqlText ? 'Chép mã SQL' : 'Chép path'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
        )}

        {showMigrationPanel && migrationStatus.checkedAt && (
          <p className="text-[11px] text-muted-foreground">
            Lần kiểm tra gần nhất: <span className="font-tabular">{migrationStatus.checkedAt}</span>
            {(migrationStatus.entryLog === 'missing' ||
              migrationStatus.rlsLookup === 'missing' ||
              migrationStatus.superAdminRbac === 'missing' ||
              migrationStatus.packageASecurity === 'missing' ||
              migrationStatus.technicianMaintenance === 'missing' ||
              migrationStatus.disciplineBlacklist === 'missing' ||
              migrationStatus.bedReservations === 'missing' ||
              migrationStatus.operationalUpgrade === 'missing') &&
              ' — Mở Supabase Dashboard → SQL Editor và chỉ chạy mục được đánh dấu "Chưa chạy SQL".'}
          </p>
        )}
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-4 overflow-y-auto">
          <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col my-auto text-foreground overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-border bg-muted/30 shrink-0">
              <h2 className="text-lg font-bold text-foreground">
                {editTarget ? 'Sửa tài khoản và phân quyền' : 'Tạo tài khoản mới'}
              </h2>
              {!editTarget && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  Tài khoản sẽ được tạo trong Supabase Auth và lưu vào bảng profiles.
                </p>
              )}
            </div>

            {/* Modal Body (Scrollable) */}
            <div className="px-6 py-4 flex-1 overflow-y-auto space-y-4">
              {formError && (
                <div className="flex items-start gap-2 text-xs text-dgr tint-dgr px-3 py-2.5 rounded-lg border border-dgr/35">
                  <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                  <span className="whitespace-normal break-words">{formError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">Họ và tên *</label>
                <input
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  autoComplete="off" placeholder="Nguyễn Văn A"
                  value={form.full_name}
                  onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">Email *</label>
                <input
                  type="email" autoComplete="off"
                  disabled={!!editTarget}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60 disabled:cursor-not-allowed font-mono text-xs sm:text-sm"
                  placeholder="email@ktx.vn"
                  value={form.email}
                  onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                />
                {editTarget && <p className="text-xs text-muted-foreground mt-1">Email không thể thay đổi sau khi tạo.</p>}
              </div>

              <div hidden={!!editTarget}>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">
                  {editTarget ? 'Đổi mật khẩu mới (để trống nếu giữ nguyên)' : 'Mật khẩu * (tối thiểu 6 ký tự)'}
                </label>
                <input
                  type="password" autoComplete="new-password"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                  placeholder={editTarget ? 'Nhập mật khẩu mới nếu muốn đổi' : '••••••'}
                  value={form.password}
                  onChange={e => setForm(f => ({ ...f, password: e.target.value }))}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted-foreground mb-1">Chức danh</label>
                {editTarget?.role === 'super_admin' ? (
                  <div className="w-full border border-wn/60 tint-wn rounded-lg px-3 py-2 text-sm font-bold text-wn flex items-center gap-2">
                    <Crown size={14} />
                    <span>Quản trị tối cao (Super Admin — Bất khả xâm phạm)</span>
                  </div>
                ) : !canManageAdmins ? (
                  <div className="space-y-1">
                    <select
                      className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
                      value={form.role}
                      onChange={e => setForm(f => ({ ...f, role: e.target.value as UserRole, permissions: limitedGrants(e.target.value as UserRole) }))}
                    >
                      <option value="staff">Chuyên viên quản lý · Lưu trú và kỹ thuật</option>
                    <option disabled={!v5Ready||currentUser?.role==='coordinator'} value="coordinator">Cán bộ đầu mối · Admin cấp 2{!v5Ready?' · Chờ V5':''}</option>
                    <option disabled={!v5Ready} value="medical">Nhân viên y tế{!v5Ready?' · Chờ V5':''}</option>
                    </select>
                    <p className="text-[11px] text-muted-foreground">
                      Chỉ quản lý cấp dưới trong phạm vi được giao.
                    </p>
                  </div>
                ) : (
                  <select
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
                    value={form.role}
                    onChange={e => setForm(f => ({ ...f, role: e.target.value as UserRole, permissions: limitedGrants(e.target.value as UserRole) }))}
                  >
                    <option value="staff">Chuyên viên quản lý · Lưu trú và kỹ thuật</option>
                    <option disabled={!v5Ready||currentUser?.role==='coordinator'} value="coordinator">Cán bộ đầu mối · Admin cấp 2{!v5Ready?' · Chờ V5':''}</option>
                    <option disabled={!v5Ready} value="medical">Nhân viên y tế{!v5Ready?' · Chờ V5':''}</option>
                    <option value="admin">Trưởng ban quản lý · Admin cấp 1</option>
                  </select>
                )}
              </div>

              {/* Dynamic Assigned Blocks Section — grouped by all dynamic KTXs */}
              {(form.role!=='super_admin'&&(form.role!=='admin'||v5Ready)) && (
                <div className="pt-2 border-t border-border">
                  <div className="flex items-center justify-between mb-2 flex-wrap gap-1">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Building2 size={14} className="text-primary" />
                      <span>
                        Phân quyền phụ trách KTX + Dãy
                      </span>
                    </label>
                    <span className="text-[11px] text-muted-foreground">
                      {form.role === 'medical' ? 'Chọn các dãy trong một khu KTX' : 'Chỉ trong phạm vi được giao'}
                    </span>
                  </div>

                  {/* Container for All KTX Groups (Residential Days + Functional Areas like Khu Nhà ăn) */}
                  {permissionKtxGroups.length === 0 ? (
                    <div className="p-4 rounded-xl border border-dashed tint-wn border-wn text-center space-y-2">
                      <p className="text-xs text-wn font-medium">
                        Chưa có dữ liệu KTX/Dãy, hãy nhập phòng trước
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          reloadKtxStructure(true);
                          void loadFunctionalDays(true);
                        }}
                        className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw size={13} />
                        <span>Tải lại dữ liệu</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                      {permissionKtxGroups.map((group) => {
                        const styling = getColorClasses(group.color);
                        const isWholeCampus = hasCampusWildcard(form.assigned_blocks, group.ktx);
                        const checkedCount = isWholeCampus
                          ? group.blocks.length
                          : group.blocks.filter(b => (form.assigned_blocks ?? []).includes(b)).length;
                        const allChecked = isWholeCampus || (group.blocks.length > 0 && checkedCount === group.blocks.length);
                        const someChecked = !isWholeCampus && checkedCount > 0 && !allChecked;

                        return (
                          <div
                            key={group.ktx}
                            className={`shrink-0 border rounded-xl overflow-hidden transition-all ${styling.border} bg-card`}
                          >
                            {/* KTX Header with "Select All" Checkbox + Whole-Campus Manager Toggle */}
                            <div className={`flex flex-wrap items-center gap-2 px-3 py-2 ${styling.headerBg} border-b ${styling.border}`}>
                              <input
                                type="checkbox"
                                disabled={group.blocks.length === 0 && !isWholeCampus}
                                checked={allChecked}
                                ref={el => {
                                  if (el) el.indeterminate = someChecked;
                                }}
                                onChange={() => toggleKtxGroup(group)}
                                className="accent-primary w-4 h-4 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              />
                              <span className={`text-sm font-bold ${styling.headerText}`}>
                                {group.ktx}
                              </span>
                              <button
                                type="button"
                                disabled={v5Ready && !isSuperAdmin && !hasCampusWildcard(currentUser?.assignedBlocks, group.ktx)}
                                onClick={() => toggleCampusWildcard(group)}
                                title="Gán quyền quản lý toàn bộ các dãy hiện tại và tương lai của khu KTX này"
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border transition-colors cursor-pointer ${
                                  isWholeCampus
                                    ? 'bg-emerald-500/20 text-emerald-500 border-emerald-500/45'
                                    : 'bg-background/80 text-muted-foreground border-border hover:border-emerald-500/50 hover:text-emerald-500'
                                }`}
                              >
                                <Building2 size={11} />
                                <span>{isWholeCampus ? 'Đang quản lý toàn khu' : 'Quản lý toàn khu'}</span>
                              </button>
                              <span className="text-xs text-muted-foreground ml-auto font-medium">
                                {isWholeCampus
                                  ? 'Toàn khu (mọi dãy kể cả dãy mới)'
                                  : group.blocks.length === 0
                                    ? 'Chưa có dãy'
                                    : `${checkedCount}/${group.blocks.length} khu/dãy được chọn`}
                              </span>
                            </div>

                            {/* Individual Day & Functional Area Checkboxes */}
                            {isWholeCampus ? (
                              <div className="p-3 bg-emerald-500/5 text-xs text-emerald-500 font-medium flex items-center gap-2">
                                <ShieldCheck size={14} className="shrink-0" />
                                <span>
                                  Tài khoản này có toàn quyền phụ trách tất cả các dãy phòng tại <strong>{group.ktx}</strong> (tự động bao gồm các dãy mới mở sau này).
                                </span>
                              </div>
                            ) : group.blocks.length === 0 ? (
                              <div className="p-3 bg-muted/10 text-xs text-muted-foreground italic font-medium">
                                KTX này chưa có dãy — bạn vẫn có thể bấm <strong>Quản lý toàn khu</strong> ở trên để phân quyền trước.
                              </div>
                            ) : (
                              <div className="p-3 bg-muted/10 space-y-2.5">
                                {group.accommodationBlocks.length > 0 && (
                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                    {group.accommodationBlocks.map(block => {
                                      const checked = (form.assigned_blocks ?? []).includes(block);
                                      const dayLabel = block.replace(`${group.ktx} - `, '');

                                      return (
                                        <label
                                          key={block}
                                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-all text-xs select-none ${
                                            checked
                                              ? styling.itemChecked
                                              : 'bg-background border-border text-muted-foreground hover:border-primary/40'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => toggleBlock(block)}
                                            className="accent-primary w-3.5 h-3.5 cursor-pointer"
                                          />
                                          <span className="font-medium">{dayLabel}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}

                                {group.functionalBlocks.length > 0 && (
                                  <div className="pt-2 border-t border-border/60 space-y-1.5">
                                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-500">
                                      <UtensilsCrossed size={12} />
                                      <span>Khu chức năng / Dùng chung (CSVC &amp; Bảo trì)</span>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                      {group.functionalBlocks.map(block => {
                                        const checked = (form.assigned_blocks ?? []).includes(block);
                                        const dayLabel = block.replace(`${group.ktx} - `, '');

                                        return (
                                          <label
                                            key={block}
                                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-all text-xs select-none ${
                                              checked
                                                ? 'bg-amber-500/15 border-amber-500/50 text-amber-500 font-semibold'
                                                : 'bg-background border-border text-muted-foreground hover:border-amber-500/40'
                                            }`}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={checked}
                                              onChange={() => toggleBlock(block)}
                                              className="accent-amber-500 w-3.5 h-3.5 cursor-pointer"
                                            />
                                            <span className="font-medium">{dayLabel}</span>
                                          </label>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {(form.assigned_blocks ?? []).length === 0 && (
                    <p className="text-xs text-wn">Chưa gán khu và dãy.</p>
                  )}
                  {(form.assigned_blocks ?? []).length > 0 && (
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-2 font-medium">
                      ✓ Đã gán {(form.assigned_blocks ?? []).length} tổ hợp KTX + Dãy
                    </p>
                  )}
                </div>
              )}

              {/* Hybrid RBAC: 1-Click Versatile Presets + 12-Capability Matrix */}
              {form.role !== 'super_admin' && form.role !== 'medical' && (
                <div className="pt-3 border-t border-border space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <ShieldCheck size={14} className="text-primary" />
                      <span>Quyền chi tiết · {CAPABILITY_DEFINITIONS.length} nhóm</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setForm(f => ({ ...f, permissions: limitedGrants(f.role) }))}
                      className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                    >
                      Đặt về mặc định vai trò
                    </button>
                  </div>

                  {blockedGrants(form.role, {}).length > 0 && (
                    <p className="text-xs text-wn">Bạn không thể cấp một số quyền mặc định của chức danh này. Hãy liên hệ quản trị cấp trên nếu cần cấp đủ quyền.</p>
                  )}

                  {/* Quick Role Preset Templates */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] text-muted-foreground">Mẫu quyền theo nghiệp vụ</p>
                    <div className="flex flex-wrap gap-1.5">
                      {ROLE_PRESET_TEMPLATES.filter(p=>!v5Ready || p.id !== 'executive_readonly').filter(p=>!['coordinator','medical'].includes(p.id)||(v5Ready&&(p.id!=='coordinator'||currentUser?.role!=='coordinator'))).map(preset => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyRolePreset(preset.id)}
                          title={preset.description}
                          className="px-2.5 py-1 rounded-lg border border-bdr2 bg-surf hover:bg-act text-[11px] font-semibold text-tx transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 3 Grouped Capability Sections */}
                  {(() => {
                    const effective = resolveEffectiveCapabilities(form.role, form.permissions);
                    const groups: Array<'Nhân sự & Phòng' | 'Vận hành & An ninh' | 'Báo cáo & Quản trị'> = [
                      'Nhân sự & Phòng',
                      'Vận hành & An ninh',
                      'Báo cáo & Quản trị',
                    ];
                    return (
                      <div className="space-y-2.5">
                        {groups.map(groupName => {
                          const caps = CAPABILITY_DEFINITIONS.filter(c => c.group === groupName);
                          return (
                            <div key={groupName} className="rounded-xl border border-border bg-muted/10 p-2.5 space-y-1.5">
                              <p className="text-[11px] font-bold text-muted-foreground">{groupName}</p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                {caps.map(cap => {
                                  const checked = Boolean(effective[cap.key]);
                                  const roleRestricted = v5Ready && (
                                    (cap.key === 'accounts_manage' && !['admin', 'coordinator'].includes(form.role)) ||
                                    (cap.key === 'audit_view' && form.role !== 'admin')
                                  );
                                  const locked = roleRestricted || (!isSuperAdmin && (!effectiveCapabilities[cap.key] || !!cap.adminOnlyGrant));
                                  const isCustom =
                                    typeof form.permissions?.[cap.key] === 'boolean';
                                  return (
                                    <label
                                      key={cap.key}
                                      title={cap.description}
                                      className={`flex items-start gap-2 px-2.5 py-1.5 rounded-lg border text-xs transition-colors select-none ${
                                        locked
                                          ? 'opacity-50 cursor-not-allowed border-border bg-background'
                                          : checked
                                          ? 'border-pri2/50 bg-bdg/45 text-tx cursor-pointer'
                                          : 'border-border bg-background text-muted-foreground hover:border-bdr2 cursor-pointer'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        disabled={locked}
                                        checked={checked}
                                        onChange={() => toggleCapability(cap.key)}
                                        className="accent-primary w-3.5 h-3.5 mt-0.5 shrink-0 cursor-pointer"
                                      />
                                      <span className="min-w-0 leading-snug">
                                        <span className="font-semibold block">{cap.shortLabel}</span>
                                        <span className="text-[10.5px] text-muted-foreground line-clamp-1">
                                          {isCustom ? 'Tùy chỉnh · ' : ''}{cap.label}
                                        </span>
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-border bg-muted/20 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                disabled={submitting}
                className="btn-secondary text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="btn-primary text-sm flex items-center gap-1.5 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" />
                    <span>Đang lưu...</span>
                  </>
                ) : (
                  <span>{editTarget ? 'Lưu thay đổi' : 'Tạo tài khoản'}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-foreground">Xác nhận xóa tài khoản</h3>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Bạn có chắc chắn muốn xóa tài khoản <strong>{deleteTarget.full_name}</strong> ({deleteTarget.email})? Thao tác này không thể hoàn tác.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={submitting}
                className="btn-secondary text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                onClick={handleDelete}
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-dgr hover:opacity-90 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {submitting ? 'Đang xóa...' : 'Xóa tài khoản'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl tint-wn border border-wn flex items-center justify-center text-wn shrink-0">
                <KeyRound size={17} />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">Đặt lại mật khẩu</h3>
                <p className="text-xs text-muted-foreground">
                  {resetTarget.full_name} ({resetTarget.email})
                </p>
              </div>
            </div>

            {resetError && (
              <div className="flex items-start gap-2 text-xs text-dgr bg-dgrbg px-3 py-2.5 rounded-lg border border-dgr/40">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>{resetError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">
                Mật khẩu mới (tối thiểu 6 ký tự)
              </label>
              <input
                type="password" autoComplete="new-password"
                value={resetPassword}
                onChange={e => setResetPassword(e.target.value)}
                placeholder="Nhập mật khẩu mới..."
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  setResetTarget(null);
                  setResetPassword('');
                  setResetError('');
                }}
                disabled={submitting}
                className="btn-secondary text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                onClick={handleResetPassword}
                disabled={submitting}
                className="btn-primary text-sm flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound size={14} />
                <span>{submitting ? 'Đang cập nhật...' : 'Xác nhận đổi mật khẩu'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
