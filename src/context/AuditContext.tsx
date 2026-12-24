'use client';
import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/context/AuthContext';

const PUBLIC_PATHS = ['/login', '/register', '/checkout', '/attendance', '/report-issue', '/portal'];

export type AuditAction =
  | 'Thêm'
  | 'Sửa'
  | 'Xóa'
  | 'Chuyển phòng'
  | 'Đổi trạng thái tạm trú'
  | 'Import'
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'IMPORT'
  | 'CHECKOUT_REQUEST'
  | 'CHECKOUT_APPROVED'
  | 'BED_REASSIGN'
  | 'BED_INSPECT_CONFIRM'
  | 'APPROVE_REGISTRATION'
  | 'FACILITY_CREATE'
  | 'FACILITY_UPDATE'
  | 'FACILITY_DELETE'
  | 'ATTENDANCE_SESSION'
  | 'ATTENDANCE_UPDATE'
  | 'USER_PASSWORD_RESET'
  | 'WORKER_HARD_DELETE'
  | 'AUDIT_ARCHIVE_PURGE'
  | 'MAINTENANCE_TICKET_CREATE'
  | 'MAINTENANCE_TICKET_UPDATE'
  | 'MAINTENANCE_TICKET_RESOLVE'
  | 'MAINTENANCE_TICKET_DELETE'
  | 'SYSTEM_BACKUP'
  | 'SYSTEM_RESTORE'
  | 'DISCIPLINE_CREATE'
  | 'DISCIPLINE_UPDATE'
  | 'DISCIPLINE_DELETE'
  | 'BLACKLIST_ADD'
  | 'BLACKLIST_REVOKE'
  | 'ROOM_CONSOLIDATION'
  | 'BATCH_CHECKOUT'
  | 'SWAP_BEDS'
  | 'RESERVE_BED'
  | 'CANCEL_RESERVE_BED'
  | 'SHIFT_HANDOVER_CREATE'
  | 'SHIFT_HANDOVER_ACK'
  | 'WORKFLOW_PROPOSAL_CREATE'
  | 'WORKFLOW_PROPOSAL_APPROVE'
  | 'WORKFLOW_PROPOSAL_REJECT'
  | 'GATE_LOG_CREATE'
  | 'PREVENTIVE_MAINT_UPDATE'
  | 'CROSS_KTX_TRANSFER'
  | 'FACILITY_BULK_UPDATE';

export interface AuditEntry {
  id: string;
  timestamp: string;
  account: string;
  action: AuditAction;
  detail: string;
  actorId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
}

import { dedupeById } from '@/lib/dedupe';

export interface AuditFilterParams {
  account?: string;
  accounts?: string[];
  action?: string;
  actions?: string[];
  keyword?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}

interface AuditContextValue {
  logs: AuditEntry[];
  totalLogCount: number;
  addLog: (account: string, action: AuditAction, detail: string) => void;
  prependRealtimeEntry: (entry: AuditEntry) => void;
  loading: boolean;
  refetchLogs: () => Promise<void>;
  fetchLogsPage: (page: number, pageSize: number) => Promise<{ entries: AuditEntry[]; total: number }>;
  fetchFilteredLogs: (filters: AuditFilterParams) => Promise<AuditEntry[]>;
  fetchLogEntryDiff: (id: string) => Promise<{
    beforeData: Record<string, unknown> | null;
    afterData: Record<string, unknown> | null;
  }>;
}

const AUDIT_LOG_COLUMNS = 'id, timestamp, account, action, detail';
const AUDIT_LOG_COLUMNS_LIST = 'id, timestamp, account, action, detail, actor_id, entity_type, entity_id';

function mapAuditRow(row: Record<string, unknown>): AuditEntry {
  return {
    id: String(row.id ?? ''),
    timestamp: String(row.timestamp ?? ''),
    account: String(row.account ?? ''),
    action: row.action as AuditAction,
    detail: String(row.detail ?? ''),
    actorId: typeof row.actor_id === 'string' ? row.actor_id : null,
    entityType: typeof row.entity_type === 'string' ? row.entity_type : null,
    entityId: typeof row.entity_id === 'string' ? row.entity_id : null,
    beforeData:
      row.before_data && typeof row.before_data === 'object' && !Array.isArray(row.before_data)
        ? (row.before_data as Record<string, unknown>)
        : null,
    afterData:
      row.after_data && typeof row.after_data === 'object' && !Array.isArray(row.after_data)
        ? (row.after_data as Record<string, unknown>)
        : null,
  };
}

const AuditContext = createContext<AuditContextValue | null>(null);

export function AuditProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, isAdmin, can, loading: authLoading } = useAuth();
  const pathname = usePathname();
  const isPublicPath = PUBLIC_PATHS.some(p => pathname?.startsWith(p));
  const isAuditPage = Boolean(pathname?.startsWith('/audit-log'));
  const canViewAudit = isAdmin || can('audit_view');
  const shouldLoadAudit = !authLoading && Boolean(currentUser) && canViewAudit && !isPublicPath;

  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [totalLogCount, setTotalLogCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const hasLoadedLogsRef = useRef(false);
  const hasExtColsRef = useRef<boolean | null>(null);
  const hasDiffColsRef = useRef<boolean | null>(null);
  const supabase = useMemo(() => createClient(), []);

  const fetchLogs = useCallback(async () => {
    if (!hasLoadedLogsRef.current) setLoading(true);
    try {
      const cols = hasExtColsRef.current === false ? AUDIT_LOG_COLUMNS : AUDIT_LOG_COLUMNS_LIST;
      let data: unknown[] | null = null;
      let error: { message?: string } | null = null;
      let count: number | null = null;

      const primary = await supabase
        .from('audit_logs')
        .select(cols, { count: 'estimated' })
        .order('timestamp', { ascending: false })
        .limit(500);
      data = primary.data as unknown[] | null;
      error = primary.error;
      count = primary.count;

      if (error && cols !== AUDIT_LOG_COLUMNS) {
        hasExtColsRef.current = false;
        const fallback = await supabase
          .from('audit_logs')
          .select(AUDIT_LOG_COLUMNS, { count: 'estimated' })
          .order('timestamp', { ascending: false })
          .limit(500);
        data = fallback.data as unknown[] | null;
        error = fallback.error;
        count = fallback.count;
      } else if (!error && cols === AUDIT_LOG_COLUMNS_LIST) {
        hasExtColsRef.current = true;
      }
      if (!error && data) {
        const mapped = (data as Record<string, unknown>[]).map(mapAuditRow);
        hasLoadedLogsRef.current = true;
        setLogs(dedupeById(mapped));
        if (typeof count === 'number') setTotalLogCount(count);
        else setTotalLogCount(mapped.length);
      }
    } catch (err) {
      console.warn('[AuditContext] fetchLogs warning:', err);
    }
    setLoading(false);
  }, [supabase]);

  const fetchLogsPage = useCallback(
    async (page: number, pageSize: number): Promise<{ entries: AuditEntry[]; total: number }> => {
      try {
        const from = Math.max(0, (page - 1) * pageSize);
        const to = from + pageSize - 1;
        const cols = hasExtColsRef.current === false ? AUDIT_LOG_COLUMNS : AUDIT_LOG_COLUMNS_LIST;
        let data: unknown[] | null = null;
        let error: { message?: string } | null = null;
        let count: number | null = null;

        const primary = await supabase
          .from('audit_logs')
          .select(cols, { count: 'estimated' })
          .order('timestamp', { ascending: false })
          .range(from, to);
        data = primary.data as unknown[] | null;
        error = primary.error;
        count = primary.count;

        if (error && cols !== AUDIT_LOG_COLUMNS) {
          hasExtColsRef.current = false;
          const fallback = await supabase
            .from('audit_logs')
            .select(AUDIT_LOG_COLUMNS, { count: 'estimated' })
            .order('timestamp', { ascending: false })
            .range(from, to);
          data = fallback.data as unknown[] | null;
          error = fallback.error;
          count = fallback.count;
        }
        if (error || !data) {
          return { entries: [], total: totalLogCount };
        }
        const entries = dedupeById(
          (data as Record<string, unknown>[]).map(mapAuditRow)
        );
        const total = typeof count === 'number' ? count : entries.length;
        setTotalLogCount(total);
        return { entries, total };
      } catch (err) {
        console.warn('[AuditContext] fetchLogsPage warning:', err);
        return { entries: [], total: totalLogCount };
      }
    },
    [supabase, totalLogCount]
  );

  const fetchFilteredLogs = useCallback(async (filters: AuditFilterParams): Promise<AuditEntry[]> => {
    try {
      const cols = hasExtColsRef.current === false ? AUDIT_LOG_COLUMNS : AUDIT_LOG_COLUMNS_LIST;
      let query = supabase
        .from('audit_logs')
        .select(cols)
        .order('timestamp', { ascending: false })
        .limit(Math.min(Math.max(filters.limit ?? 2000, 100), 5000));

      if (filters.accounts && filters.accounts.length > 0) {
        query = query.in('account', filters.accounts);
      } else if (filters.account) {
        query = query.eq('account', filters.account);
      }

      if (filters.actions && filters.actions.length > 0) {
        query = query.in('action', filters.actions);
      } else if (filters.action) {
        query = query.eq('action', filters.action);
      }

      if (filters.dateFrom) {
        const fromIso = new Date(`${filters.dateFrom}T00:00:00+07:00`).toISOString();
        query = query.gte('timestamp', fromIso);
      }
      if (filters.dateTo) {
        const toIso = new Date(`${filters.dateTo}T23:59:59+07:00`).toISOString();
        query = query.lte('timestamp', toIso);
      }
      const kw = (filters.keyword || '').trim();
      if (kw) {
        const safeKw = kw.replace(/[,%()]/g, ' ').trim();
        if (safeKw) {
          query = query.or(`account.ilike.%${safeKw}%,detail.ilike.%${safeKw}%`);
        }
      }

      const { data, error } = await query;
      if (error || !data) return [];
      return dedupeById(
        (data as unknown as Record<string, unknown>[]).map(mapAuditRow)
      );
    } catch {
      return [];
    }
  }, [supabase]);

  const fetchLogEntryDiff = useCallback(
    async (id: string): Promise<{ beforeData: Record<string, unknown> | null; afterData: Record<string, unknown> | null }> => {
      if (!id || id.startsWith('log-') || hasDiffColsRef.current === false) {
        return { beforeData: null, afterData: null };
      }
      try {
        const { data, error } = await supabase
          .from('audit_logs')
          .select('before_data, after_data')
          .eq('id', id)
          .maybeSingle();
        if (error || !data) {
          if (error) {
            const msg = String(error.message || '').toLowerCase();
            if (msg.includes('before_data') || msg.includes('after_data') || error.code === '42703') {
              hasDiffColsRef.current = false;
            }
          }
          return { beforeData: null, afterData: null };
        }
        hasDiffColsRef.current = true;
        const row = data as Record<string, unknown>;
        return {
          beforeData:
            row.before_data && typeof row.before_data === 'object' && !Array.isArray(row.before_data)
              ? (row.before_data as Record<string, unknown>)
              : null,
          afterData:
            row.after_data && typeof row.after_data === 'object' && !Array.isArray(row.after_data)
              ? (row.after_data as Record<string, unknown>)
              : null,
        };
      } catch {
        return { beforeData: null, afterData: null };
      }
    },
    [supabase]
  );

  useEffect(() => {
    if (authLoading) return;
    if (!shouldLoadAudit) {
      hasLoadedLogsRef.current = false;
      setLogs([]);
      setTotalLogCount(0);
      setLoading(false);
      return;
    }
    if (isAuditPage) {
      void fetchLogs();
    }
  }, [authLoading, shouldLoadAudit, isAuditPage, fetchLogs]);

  const prependRealtimeEntry = useCallback((entry: AuditEntry) => {
    if (!entry?.id) return;
    setLogs(prev => {
      if (prev.some(item => item.id === entry.id)) return prev;
      return [entry, ...prev].slice(0, 600);
    });
    setTotalLogCount(prev => prev + 1);
  }, []);

  const addLog = useCallback(async (account: string, action: AuditAction, detail: string) => {
    const entry: AuditEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      account,
      action,
      detail,
    };
    setLogs(prev => [entry, ...prev].slice(0, 600));
    setTotalLogCount(prev => prev + 1);
    const payload = {
      account,
      action,
      detail,
      ...(currentUser?.id ? { actor_id: currentUser.id } : {}),
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { error } = await supabase.from('audit_logs').insert(payload);
        if (!error) return;
        // Graceful fallback if actor_id migration hasn't been executed yet
        if (attempt === 0 && String(error.message || '').toLowerCase().includes('actor_id')) {
          const fallback = await supabase.from('audit_logs').insert({ account, action, detail });
          if (!fallback.error) return;
        }
        if (attempt === 1) {
          console.warn('[AuditContext] Ghi nhật ký thất bại sau thử lại:', error.message);
        }
      } catch (err) {
        if (attempt === 1) {
          console.warn('[AuditContext] Ghi nhật ký gặp sự cố sau thử lại:', err);
        }
      }
      if (attempt === 0) {
        await new Promise(r => setTimeout(r, 800));
      }
    }
  }, [supabase, currentUser?.id]);

  const contextValue = useMemo<AuditContextValue>(
    () => ({
      logs,
      totalLogCount,
      addLog,
      prependRealtimeEntry,
      loading,
      refetchLogs: fetchLogs,
      fetchLogsPage,
      fetchFilteredLogs,
      fetchLogEntryDiff,
    }),
    [logs, totalLogCount, addLog, prependRealtimeEntry, loading, fetchLogs, fetchLogsPage, fetchFilteredLogs, fetchLogEntryDiff]
  );

  return (
    <AuditContext.Provider value={contextValue}>
      {children}
    </AuditContext.Provider>
  );
}

export function useAudit() {
  const ctx = useContext(AuditContext);
  if (!ctx) throw new Error('useAudit must be used within AuditProvider');
  return ctx;
}
