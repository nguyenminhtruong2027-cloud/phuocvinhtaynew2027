'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X,
  RotateCcw,
  Search,
  ShieldAlert,
  Loader2,
  UserPlus,
  Calendar,
  Building2,
  CreditCard,
  Phone,
  CheckCircle2,
  Trash2,
  AlertTriangle,
  CheckSquare,
  Square,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Worker, removeAccents } from '@/data/workers';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { fetchBlacklist, matchBlacklistInMemory, type BlacklistRecord } from '@/lib/disciplineService';
import { purgeReentryHistoryAtomic } from '@/lib/databaseUpgrade';
import { getVNDateString } from '@/lib/vnDate';
import { MonoChip, StatusTag } from '@/components/ui/StatusTag';

interface FormerWorkerEntry {
  key: string;
  hoVaTen: string;
  maNV: string;
  cccd: string;
  soDienThoai: string;
  donVi: string;
  tieuDoan: string;
  gioiTinh: string;
  ngaySinh: string;
  hoKhauTinh: string;
  toTruong: string;
  sdtToTruong: string;
  // Extended CCCD & identity fields (carried over on 1-tap re-entry)
  cccdNgayCap: string;
  cccdNgayHetHan: string;
  cccdNoiCap: string;
  cmndCu: string;
  danToc: string;
  quocTich: string;
  queQuan: string;
  ngheNghiep: string;
  lastLocation: string;
  leftAt: string;
  // Source tracking for clean atomic Option A purge
  stayHistoryIds: string[];
  deletionLogIds: string[];
  hasFullArchive: boolean;
  fromSoftCheckoutWorker: boolean;
}

type QuickFilterMode = 'all' | 'legacy_incomplete' | 'already_active';

interface Props {
  activeWorkers: Worker[];
  onSelectReentry: (prefill: Partial<Worker>) => void;
  onClose: () => void;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val.trim());
}

export default function QuickReentryModal({ activeWorkers, onSelectReentry, onClose }: Props) {
  const { isAdmin } = useAuth();
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<FormerWorkerEntry[]>([]);
  const [blacklist, setBlacklist] = useState<BlacklistRecord[]>([]);
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<QuickFilterMode>('all');
  const [blockedAlert, setBlockedAlert] = useState<{ entry: FormerWorkerEntry; reason: string } | null>(null);

  // Admin selection & purge dialog state
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [confirmTargets, setConfirmTargets] = useState<FormerWorkerEntry[] | null>(null);
  const [hardDeleteFluctuationLog, setHardDeleteFluctuationLog] = useState(false);
  const [purging, setPurging] = useState(false);

  const activeCccdSet = useMemo(() => {
    const s = new Set<string>();
    activeWorkers.forEach(w => {
      if (!w.ngayRaKTX) {
        const digits = (w.cccd || '').replace(/\D/g, '');
        if (digits.length >= 9) s.add(digits);
      }
    });
    return s;
  }, [activeWorkers]);

  const activeNameCodeSet = useMemo(() => {
    const s = new Set<string>();
    activeWorkers.forEach(w => {
      if (!w.ngayRaKTX) {
        const nameNorm = removeAccents(w.hoVaTen || '').toLowerCase().trim();
        const codeNorm = (w.maNV || '').toLowerCase().trim();
        if (nameNorm && codeNorm) s.add(`${nameNorm}|${codeNorm}`);
      }
    });
    return s;
  }, [activeWorkers]);

  const isEntryActiveNow = useCallback(
    (entry: FormerWorkerEntry) => {
      const digits = entry.cccd.replace(/\D/g, '');
      if (digits.length >= 9 && activeCccdSet.has(digits)) return true;
      const nameNorm = removeAccents(entry.hoVaTen || '').toLowerCase().trim();
      const codeNorm = (entry.maNV || '').toLowerCase().trim();
      if (nameNorm && codeNorm && activeNameCodeSet.has(`${nameNorm}|${codeNorm}`)) return true;
      return false;
    },
    [activeCccdSet, activeNameCodeSet]
  );

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const supabase = createClient();

      const DELETION_LOG_COLS_EXT =
        'id, ho_va_ten, ma_nv, don_vi, ktx, day, phong_so, ngay_vao_ktx, deleted_at, hidden_from_reentry';
      const DELETION_LOG_COLS_CORE =
        'id, ho_va_ten, ma_nv, don_vi, ktx, day, phong_so, ngay_vao_ktx, deleted_at';
      const STAY_HISTORY_COLS_EXT =
        'id, ho_va_ten, ma_nv, cccd, so_dien_thoai, don_vi, tieu_doan, gioi_tinh, ngay_sinh, ho_khau_tinh, to_truong, sdt_to_truong, cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu, dan_toc, quoc_tich, que_quan, nghe_nghiep, ktx, day, phong_so, ngay_ra_ktx, archived_at';
      const STAY_HISTORY_COLS_CORE =
        'id, ho_va_ten, ma_nv, cccd, so_dien_thoai, don_vi, tieu_doan, gioi_tinh, ngay_sinh, ho_khau_tinh, to_truong, sdt_to_truong, ktx, day, phong_so, ngay_ra_ktx, archived_at';

      // Query worker_deletion_log with Option A visibility filter, gracefully falling back if column not migrated yet
      const fetchVisibleDeletionLogs = async () => {
        const primary = await supabase
          .from('worker_deletion_log')
          .select(DELETION_LOG_COLS_EXT)
          .or('hidden_from_reentry.is.null,hidden_from_reentry.eq.false')
          .order('deleted_at', { ascending: false })
          .limit(350);

        if (primary.error && (primary.error.code === '42703' || primary.error.message?.includes('hidden_from_reentry'))) {
          return supabase
            .from('worker_deletion_log')
            .select(DELETION_LOG_COLS_CORE)
            .order('deleted_at', { ascending: false })
            .limit(350);
        }
        return primary;
      };

      const fetchStayHistory = async () => {
        const primary = await supabase
          .from('worker_stay_history')
          .select(STAY_HISTORY_COLS_EXT)
          .order('archived_at', { ascending: false })
          .limit(350);

        if (primary.error && primary.error.code === '42703') {
          return supabase
            .from('worker_stay_history')
            .select(STAY_HISTORY_COLS_CORE)
            .order('archived_at', { ascending: false })
            .limit(350);
        }
        return primary;
      };

      const [historyRes, delRes, blRes] = await Promise.all([
        fetchStayHistory(),
        fetchVisibleDeletionLogs(),
        fetchBlacklist().catch(() => ({ data: [] as BlacklistRecord[], tableMissing: true })),
      ]);

      setBlacklist(blRes.data || []);

      const seen = new Map<string, FormerWorkerEntry>();
      // Secondary index by (normalized name + maNV) so a worker_deletion_log row (which lacks CCCD)
      // merges cleanly into its matching worker_stay_history entry instead of appearing twice.
      const nameCodeToKey = new Map<string, string>();

      const pushArchiveRow = (
        row: Record<string, unknown>,
        source: 'stay_history' | 'deletion_log'
      ) => {
        if (source === 'deletion_log' && row.hidden_from_reentry === true) return;

        const name = String(row.ho_va_ten || row.full_name || '').trim();
        if (!name) return;
        const cccd = String(row.cccd || row.id_card || '').trim();
        const maNV = String(row.ma_nv || row.worker_code || '').trim();
        const rowId = isUuid(row.id) ? row.id.trim() : null;

        const cccdDigits = cccd.replace(/\D/g, '');
        const nameCodeKey = `${removeAccents(name).toLowerCase()}|${maNV.toLowerCase()}`;

        let key = cccdDigits || nameCodeKey;
        if (!cccdDigits && nameCodeToKey.has(nameCodeKey)) {
          key = nameCodeToKey.get(nameCodeKey)!;
        }

        const existing = seen.get(key);
        if (existing) {
          if (rowId) {
            if (source === 'stay_history' && !existing.stayHistoryIds.includes(rowId)) {
              existing.stayHistoryIds.push(rowId);
              existing.hasFullArchive = true;
            } else if (source === 'deletion_log' && !existing.deletionLogIds.includes(rowId)) {
              existing.deletionLogIds.push(rowId);
            }
          }
          return;
        }

        const ktx = String(row.ktx || '').trim();
        const day = String(row.day || '').trim();
        const phong = String(row.phong_so || '').trim();
        const lastLocation = [ktx, day, phong ? `P.${phong}` : ''].filter(Boolean).join(' · ');
        const dateField = source === 'stay_history' ? 'archived_at' : 'deleted_at';

        const entry: FormerWorkerEntry = {
          key,
          hoVaTen: name,
          maNV,
          cccd,
          soDienThoai: String(row.so_dien_thoai || row.phone || '').trim(),
          donVi: String(row.don_vi || row.company || '').trim(),
          tieuDoan: String(row.tieu_doan || row.battalion || '').trim(),
          gioiTinh: String(row.gioi_tinh || row.gender || 'Nam').trim(),
          ngaySinh: String(row.ngay_sinh || row.birth_date || '').trim(),
          hoKhauTinh: String(row.ho_khau_tinh || row.hometown || '').trim(),
          toTruong: String(row.to_truong || row.team_leader || '').trim(),
          sdtToTruong: String(row.sdt_to_truong || row.team_leader_phone || '').trim(),
          cccdNgayCap: String(row.cccd_ngay_cap || '').trim(),
          cccdNgayHetHan: String(row.cccd_ngay_het_han || '').trim(),
          cccdNoiCap: String(row.cccd_noi_cap || '').trim(),
          cmndCu: String(row.cmnd_cu || '').trim(),
          danToc: String(row.dan_toc || '').trim(),
          quocTich: String(row.quoc_tich || '').trim(),
          queQuan: String(row.que_quan || '').trim(),
          ngheNghiep: String(row.nghe_nghiep || '').trim(),
          lastLocation,
          leftAt: String(row.ngay_ra_ktx || row[dateField] || '').slice(0, 10),
          stayHistoryIds: source === 'stay_history' && rowId ? [rowId] : [],
          deletionLogIds: source === 'deletion_log' && rowId ? [rowId] : [],
          hasFullArchive: source === 'stay_history',
          fromSoftCheckoutWorker: false,
        };

        seen.set(key, entry);
        if (maNV || name) {
          if (!nameCodeToKey.has(nameCodeKey)) {
            nameCodeToKey.set(nameCodeKey, key);
          }
        }
      };

      // 1. Prioritize full-profile worker_stay_history (auto-archived via BEFORE DELETE trigger)
      if (!historyRes.error && Array.isArray(historyRes.data)) {
        for (const row of historyRes.data as Record<string, unknown>[]) {
          pushArchiveRow(row, 'stay_history');
        }
      }

      // 2. Fallback / older checkouts from worker_deletion_log (visible rows only)
      if (!delRes.error && Array.isArray(delRes.data)) {
        for (const row of delRes.data as Record<string, unknown>[]) {
          pushArchiveRow(row, 'deletion_log');
        }
      }

      // 3. Also include soft-checked-out workers from workers list if any
      for (const w of activeWorkers) {
        if (!w.ngayRaKTX && !w.ghiChu?.includes('[Đã Check-out') && !w.ghiChu?.includes('[CHECKOUT]')) continue;
        const cccdDigits = (w.cccd || '').replace(/\D/g, '');
        const nameCodeKey = `${removeAccents(w.hoVaTen || '').toLowerCase()}|${(w.maNV || '').toLowerCase()}`;
        const key = cccdDigits || nameCodeToKey.get(nameCodeKey) || nameCodeKey;
        const existing = seen.get(key);
        if (existing) {
          existing.fromSoftCheckoutWorker = true;
          continue;
        }
        seen.set(key, {
          key,
          hoVaTen: w.hoVaTen,
          maNV: w.maNV || '',
          cccd: w.cccd || '',
          soDienThoai: w.soDienThoai || '',
          donVi: w.donVi || '',
          tieuDoan: w.tieuDoan || '',
          gioiTinh: w.gioiTinh || 'Nam',
          ngaySinh: w.ngaySinh || '',
          hoKhauTinh: w.hoKhauTinh || '',
          toTruong: w.toTruong || '',
          sdtToTruong: w.sdtToTruong || '',
          cccdNgayCap: w.cccdNgayCap || '',
          cccdNgayHetHan: w.cccdNgayHetHan || '',
          cccdNoiCap: w.cccdNoiCap || '',
          cmndCu: w.cmndCu || '',
          danToc: w.danToc || '',
          quocTich: w.quocTich || '',
          queQuan: w.queQuan || '',
          ngheNghiep: w.ngheNghiep || '',
          lastLocation: [w.ktx, w.day, w.phongSo ? `P.${w.phongSo}` : ''].filter(Boolean).join(' · '),
          leftAt: w.ngayRaKTX || '',
          stayHistoryIds: [],
          deletionLogIds: [],
          hasFullArchive: false,
          fromSoftCheckoutWorker: true,
        });
      }

      setEntries(Array.from(seen.values()));
    } catch {
      toast.error('Không thể tải danh sách lịch sử công nhân đã rời KTX.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkers]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const counts = useMemo(() => {
    let legacyCount = 0;
    let activeNowCount = 0;
    for (const e of entries) {
      if (!e.hasFullArchive && e.cccd.replace(/\D/g, '').length < 9) legacyCount++;
      if (isEntryActiveNow(e)) activeNowCount++;
    }
    return {
      all: entries.length,
      legacy: legacyCount,
      activeNow: activeNowCount,
    };
  }, [entries, isEntryActiveNow]);

  const filtered = useMemo(() => {
    const q = removeAccents(query.trim()).toLowerCase();
    return entries.filter(e => {
      if (filterMode === 'legacy_incomplete') {
        if (e.hasFullArchive || e.cccd.replace(/\D/g, '').length >= 9) return false;
      } else if (filterMode === 'already_active') {
        if (!isEntryActiveNow(e)) return false;
      }
      if (!q) return true;
      const hay = removeAccents(
        `${e.hoVaTen} ${e.cccd} ${e.maNV} ${e.soDienThoai} ${e.donVi} ${e.lastLocation}`
      ).toLowerCase();
      return hay.includes(q);
    });
  }, [entries, query, filterMode, isEntryActiveNow]);

  const visibleEntries = useMemo(() => filtered.slice(0, 80), [filtered]);

  const deletableVisible = useMemo(
    () => visibleEntries.filter(e => e.stayHistoryIds.length > 0 || e.deletionLogIds.length > 0),
    [visibleEntries]
  );

  const allVisibleSelected =
    deletableVisible.length > 0 && deletableVisible.every(e => selectedKeys.has(e.key));

  const selectedEntries = useMemo(
    () => entries.filter(e => selectedKeys.has(e.key) && (e.stayHistoryIds.length > 0 || e.deletionLogIds.length > 0)),
    [entries, selectedKeys]
  );

  const toggleSelectKey = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        deletableVisible.forEach(e => next.delete(e.key));
      } else {
        deletableVisible.forEach(e => next.add(e.key));
      }
      return next;
    });
  };

  const openConfirmPurge = (targets: FormerWorkerEntry[]) => {
    const validTargets = targets.filter(e => e.stayHistoryIds.length > 0 || e.deletionLogIds.length > 0);
    if (validTargets.length === 0) {
      toast.info('Hồ sơ này đang nằm trực tiếp trong danh sách công nhân, hãy xóa tại màn hình Quản lý Công nhân.');
      return;
    }
    setHardDeleteFluctuationLog(false);
    setConfirmTargets(validTargets);
  };

  const confirmStats = useMemo(() => {
    if (!confirmTargets) return { historyIds: [] as string[], deletionLogIds: [] as string[], labels: [] as string[] };
    const historySet = new Set<string>();
    const deletionSet = new Set<string>();
    const labels: string[] = [];
    for (const t of confirmTargets) {
      t.stayHistoryIds.forEach(id => historySet.add(id));
      t.deletionLogIds.forEach(id => deletionSet.add(id));
      labels.push(t.maNV ? `${t.hoVaTen} (#${t.maNV})` : t.hoVaTen);
    }
    return {
      historyIds: Array.from(historySet),
      deletionLogIds: Array.from(deletionSet),
      labels,
    };
  }, [confirmTargets]);

  const handleConfirmPurge = async () => {
    if (!confirmTargets || confirmTargets.length === 0 || purging) return;
    setPurging(true);
    try {
      const { historyIds, deletionLogIds, labels } = confirmStats;
      const rpcRes = await purgeReentryHistoryAtomic({
        historyIds,
        deletionLogIds,
        hardDeleteDeletionLog: hardDeleteFluctuationLog,
        sampleLabels: labels,
      });

      if (rpcRes.rpcMissing) {
        // Fallback if Admin hasn't run SQL migration yet AND target only exists in worker_stay_history
        if (deletionLogIds.length === 0 && historyIds.length > 0) {
          const supabase = createClient();
          const { error: delErr } = await supabase
            .from('worker_stay_history')
            .delete()
            .in('id', historyIds);
          if (delErr) {
            toast.error(`Không thể xóa hồ sơ lưu trữ: ${delErr.message}`);
            return;
          }
          const purgedKeys = new Set(confirmTargets.map(t => t.key));
          setEntries(prev => prev.filter(e => !purgedKeys.has(e.key)));
          setSelectedKeys(prev => {
            const next = new Set(prev);
            purgedKeys.forEach(k => next.delete(k));
            return next;
          });
          setConfirmTargets(null);
          toast.success(`Đã xóa vĩnh viễn ${confirmTargets.length} hồ sơ khỏi mục Tái nhập.`);
          return;
        }

        toast.error(
          'Cần chạy đoạn SQL nâng cấp (20261209_reentry_history_purge_rpc.sql) trên Supabase trước khi xóa các dòng Log cũ để bảo toàn Báo cáo Biến Động.'
        );
        return;
      }

      if (!rpcRes.ok || !rpcRes.result) {
        toast.error(rpcRes.error || 'Không thể xóa hồ sơ tái nhập.');
        return;
      }

      const purgedKeys = new Set(confirmTargets.map(t => t.key));
      setEntries(prev => prev.filter(e => !purgedKeys.has(e.key)));
      setSelectedKeys(prev => {
        const next = new Set(prev);
        purgedKeys.forEach(k => next.delete(k));
        return next;
      });
      setConfirmTargets(null);

      const { history_deleted, deletion_log_hidden, deletion_log_deleted, hard_delete_mode } = rpcRes.result;
      const parts: string[] = [];
      if (history_deleted > 0) parts.push(`xóa vĩnh viễn ${history_deleted} hồ sơ lưu trữ`);
      if (deletion_log_deleted > 0) parts.push(`xóa trắng ${deletion_log_deleted} log biến động`);
      if (deletion_log_hidden > 0) parts.push(`ẩn ${deletion_log_hidden} log cũ (giữ nguyên báo cáo)`);

      toast.success(
        parts.length > 0
          ? `Đã dọn ${confirmTargets.length} người: ${parts.join(', ')}.`
          : hard_delete_mode
            ? `Đã xóa trắng ${confirmTargets.length} hồ sơ tái nhập.`
            : `Đã dọn sạch ${confirmTargets.length} hồ sơ khỏi mục Tái nhập.`
      );
    } catch {
      toast.error('Có lỗi xảy ra khi xóa hồ sơ tái nhập.');
    } finally {
      setPurging(false);
    }
  };

  const handlePickEntry = (entry: FormerWorkerEntry) => {
    setBlockedAlert(null);
    if (isEntryActiveNow(entry)) {
      toast.warning(`${entry.hoVaTen} (${entry.cccd || entry.maNV || '—'}) hiện vẫn đang có tên trong danh sách đang ở KTX!`);
      return;
    }

    const blHit = matchBlacklistInMemory(blacklist, entry.cccd, entry.maNV);
    if (blHit.isBanned) {
      setBlockedAlert({
        entry,
        reason: `${blHit.reason || 'Thuộc danh sách cấm tái nhập'}${
          blHit.severity === 'permanent' ? ' (Cấm vĩnh viễn)' : blHit.bannedUntil ? ` (Đến ${blHit.bannedUntil})` : ''
        }`,
      });
      toast.error(`Chốt chặn an ninh: ${entry.hoVaTen} thuộc Danh sách Đen!`);
      return;
    }

    onSelectReentry({
      hoVaTen: entry.hoVaTen,
      maNV: entry.maNV,
      cccd: entry.cccd,
      soDienThoai: entry.soDienThoai,
      donVi: entry.donVi,
      tieuDoan: entry.tieuDoan,
      gioiTinh: entry.gioiTinh || 'Nam',
      ngaySinh: entry.ngaySinh,
      hoKhauTinh: entry.hoKhauTinh,
      toTruong: entry.toTruong,
      sdtToTruong: entry.sdtToTruong,
      cccdNgayCap: entry.cccdNgayCap || undefined,
      cccdNgayHetHan: entry.cccdNgayHetHan || undefined,
      cccdNoiCap: entry.cccdNoiCap || undefined,
      cmndCu: entry.cmndCu || undefined,
      danToc: entry.danToc || undefined,
      quocTich: entry.quocTich || undefined,
      queQuan: entry.queQuan || undefined,
      ngheNghiep: entry.ngheNghiep || undefined,
      ngayVaoKTX: getVNDateString(),
      ktx: '',
      day: '',
      phongSo: '',
      giuong: '',
      tamTruStatus: 'unregistered',
      ghiChu: entry.leftAt ? `Tái nhập KTX (rời trước đó: ${entry.leftAt})` : 'Tái nhập KTX',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-2xl max-h-[92vh] sm:max-h-[88vh] flex flex-col overflow-hidden sheet-enter-bottom relative"
        onClick={e => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-bdr2" />
        </div>

        <div className="px-5 py-3.5 border-b border-bdr flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-okbg text-ok border border-ok2/40 flex items-center justify-center shrink-0">
              <RotateCcw size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-tx truncate">Tái Nhập KTX 1 Chạm / Khôi Phục Check-out</h2>
              <p className="text-xs text-mu">
                Tự động điền sẵn hồ sơ cũ &amp; kiểm tra Danh sách Đen trước khi xếp phòng mới
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Search + Quick Cleanup Filters */}
        <div className="px-5 py-3 border-b border-bdr bg-act/30 shrink-0 space-y-2.5">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Tìm công nhân đã rời KTX theo Họ tên, CCCD, Mã NV, Đơn vị..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-surf border border-bdr2 text-xs sm:text-sm text-tx focus:outline-none focus:border-pri2"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-pri2/15 border-pri2/50 text-pri2'
                    : 'bg-surf border-bdr2 text-mu hover:text-tx'
                }`}
              >
                Tất cả ({counts.all})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('legacy_incomplete')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  filterMode === 'legacy_incomplete'
                    ? 'bg-wn/15 border-wn/50 text-wn'
                    : 'bg-surf border-bdr2 text-mu hover:text-tx'
                }`}
              >
                Log cũ / thiếu CCCD ({counts.legacy})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('already_active')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  filterMode === 'already_active'
                    ? 'bg-okbg border-ok2/50 text-ok'
                    : 'bg-surf border-bdr2 text-mu hover:text-tx'
                }`}
              >
                Đang ở KTX ({counts.activeNow})
              </button>
            </div>

            {isAdmin && deletableVisible.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-bdr2 bg-surf hover:bg-act text-tx cursor-pointer"
              >
                {allVisibleSelected ? (
                  <CheckSquare size={13} className="text-pri2" />
                ) : (
                  <Square size={13} className="text-mu" />
                )}
                <span>{allVisibleSelected ? 'Bỏ chọn hết' : `Chọn tất cả (${deletableVisible.length})`}</span>
              </button>
            )}
          </div>

          {blockedAlert && (
            <div className="rounded-xl tint-dgr border border-dgr/45 px-3.5 py-2.5 flex items-start gap-2 text-xs">
              <ShieldAlert size={16} className="text-dgr shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-dgr">
                  CHẶN TÁI NHẬP: {blockedAlert.entry.hoVaTen} ({blockedAlert.entry.cccd || '—'})
                </div>
                <div className="text-tx/90 mt-0.5">Lý do Blacklist: {blockedAlert.reason}</div>
              </div>
            </div>
          )}
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto divide-y divide-bdr">
          {loading ? (
            <div className="py-14 flex flex-col items-center gap-2 text-mu text-xs">
              <Loader2 size={20} className="animate-spin text-pri2" />
              <span>Đang tải lịch sử công nhân đã rời KTX...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-14 text-center space-y-1.5 px-4">
              <CheckCircle2 size={28} className="mx-auto text-mu opacity-50" />
              <p className="text-sm font-bold text-tx">Không tìm thấy hồ sơ công nhân đã rời KTX</p>
              <p className="text-xs text-mu">
                {filterMode !== 'all'
                  ? 'Thử chuyển về bộ lọc "Tất cả" hoặc xóa từ khóa tìm kiếm.'
                  : 'Thử từ khóa khác hoặc bấm "+ Thêm Công Nhân" để tạo hồ sơ mới.'}
              </p>
            </div>
          ) : (
            visibleEntries.map(entry => {
              const isAlreadyActive = isEntryActiveNow(entry);
              const isBl = matchBlacklistInMemory(blacklist, entry.cccd, entry.maNV).isBanned;
              const canPurgeRow = isAdmin && (entry.stayHistoryIds.length > 0 || entry.deletionLogIds.length > 0);
              const isChecked = selectedKeys.has(entry.key);

              return (
                <div
                  key={entry.key}
                  className={`px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isChecked ? 'bg-dgr/5' : 'hover:bg-act/40'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={!canPurgeRow}
                        onClick={() => toggleSelectKey(entry.key)}
                        title={
                          canPurgeRow
                            ? 'Chọn để xóa khỏi mục tái nhập'
                            : 'Hồ sơ này vẫn nằm trong bảng công nhân hiện hành'
                        }
                        className="mt-0.5 p-0.5 text-mu hover:text-tx disabled:opacity-25 cursor-pointer disabled:cursor-not-allowed shrink-0"
                      >
                        {isChecked ? (
                          <CheckSquare size={16} className="text-dgr" />
                        ) : (
                          <Square size={16} />
                        )}
                      </button>
                    )}

                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-tx">{entry.hoVaTen}</span>
                        {entry.maNV && <MonoChip>#{entry.maNV}</MonoChip>}
                        {entry.hasFullArchive ? (
                          <StatusTag tone="slate">Hồ sơ đầy đủ</StatusTag>
                        ) : (
                          <StatusTag tone="amber">Log cũ</StatusTag>
                        )}
                        {isBl && <StatusTag tone="rose">Danh sách Đen</StatusTag>}
                        {isAlreadyActive && <StatusTag tone="teal">Đang ở KTX</StatusTag>}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-mu font-tabular">
                        {entry.cccd && (
                          <span className="inline-flex items-center gap-1">
                            <CreditCard size={11} />
                            {entry.cccd}
                          </span>
                        )}
                        {entry.soDienThoai && (
                          <span className="inline-flex items-center gap-1">
                            <Phone size={11} />
                            {entry.soDienThoai}
                          </span>
                        )}
                        {entry.donVi && (
                          <span className="inline-flex items-center gap-1">
                            <Building2 size={11} />
                            {entry.donVi}
                          </span>
                        )}
                        {entry.leftAt && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar size={11} />
                            Rời: {entry.leftAt}
                          </span>
                        )}
                      </div>
                      {entry.lastLocation && (
                        <div className="text-[11px] text-mu">Phòng trước đây: {entry.lastLocation}</div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isAlreadyActive}
                      onClick={() => handlePickEntry(entry)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        isBl
                          ? 'tint-dgr border border-dgr/40 text-dgr'
                          : 'btn-glow-primary'
                      }`}
                    >
                      <UserPlus size={13} />
                      <span>{isBl ? 'Kiểm tra' : 'Tái nhập'}</span>
                    </button>

                    {canPurgeRow && (
                      <button
                        type="button"
                        onClick={() => openConfirmPurge([entry])}
                        title="Xóa khỏi mục Tái nhập"
                        className="p-2 rounded-xl border border-dgr/30 text-dgr hover:bg-dgr/15 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer / Bulk Action Bar */}
        <div className="px-5 py-3 border-t border-bdr bg-surf flex flex-wrap items-center justify-between gap-2 text-xs text-mu shrink-0">
          {isAdmin && selectedEntries.length > 0 ? (
            <>
              <div className="flex items-center gap-2 text-tx font-semibold">
                <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-md bg-dgr/15 text-dgr font-bold text-[11px]">
                  {selectedEntries.length}
                </span>
                <span>hồ sơ đã chọn</span>
                <button
                  type="button"
                  onClick={() => setSelectedKeys(new Set())}
                  className="text-mu hover:text-tx underline text-[11px] font-medium cursor-pointer ml-1"
                >
                  Bỏ chọn
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openConfirmPurge(selectedEntries)}
                  className="px-3.5 py-1.5 rounded-xl bg-dgr hover:bg-dgr/90 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Trash2 size={13} />
                  <span>Xóa vĩnh viễn ({selectedEntries.length})</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-tx font-semibold cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </>
          ) : (
            <>
              <span>
                Hiển thị {visibleEntries.length}/{filtered.length} hồ sơ rời KTX
                {filtered.length > 80 ? ' (tối đa 80 dòng)' : ''}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-tx font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </>
          )}
        </div>

        {/* Option A Purge Confirmation Dialog Overlay */}
        {confirmTargets && (
          <div
            className="absolute inset-0 z-20 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => !purging && setConfirmTargets(null)}
          >
            <div
              className="surface-elevated border border-bdr3 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
              onClick={e => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-bdr flex items-center gap-2.5 bg-dgr/10">
                <div className="w-8 h-8 rounded-xl bg-dgr/20 text-dgr flex items-center justify-center shrink-0">
                  <AlertTriangle size={16} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-tx">
                    Xác nhận xóa {confirmTargets.length} hồ sơ tái nhập
                  </h3>
                  <p className="text-[11px] text-mu">
                    Thao tác này không thể hoàn tác sau khi thực hiện
                  </p>
                </div>
              </div>

              <div className="px-5 py-4 space-y-3 text-xs">
                {/* Preview list */}
                <div className="rounded-xl bg-act/50 border border-bdr px-3 py-2 space-y-1 max-h-28 overflow-y-auto">
                  {confirmTargets.slice(0, 5).map(t => (
                    <div key={t.key} className="flex items-center justify-between gap-2 text-tx">
                      <span className="font-semibold truncate">{t.hoVaTen}</span>
                      <span className="text-[11px] text-mu font-tabular shrink-0">
                        {t.cccd || (t.maNV ? `#${t.maNV}` : 'Log cũ')}
                      </span>
                    </div>
                  ))}
                  {confirmTargets.length > 5 && (
                    <div className="text-[11px] text-mu pt-0.5 font-medium">
                      + {confirmTargets.length - 5} hồ sơ khác...
                    </div>
                  )}
                </div>

                {/* Breakdown of what Option A will do */}
                <div className="space-y-1.5 text-tx/90 leading-relaxed">
                  {confirmStats.historyIds.length > 0 && (
                    <div className="flex items-start gap-2">
                      <Trash2 size={13} className="text-dgr shrink-0 mt-0.5" />
                      <span>
                        Xóa vĩnh viễn <strong>{confirmStats.historyIds.length}</strong> bản ghi trong kho hồ sơ lưu trữ đầy đủ.
                      </span>
                    </div>
                  )}
                  {confirmStats.deletionLogIds.length > 0 && (
                    <div className="flex items-start gap-2">
                      <ShieldCheck size={13} className={hardDeleteFluctuationLog ? 'text-dgr shrink-0 mt-0.5' : 'text-ok shrink-0 mt-0.5'} />
                      <span>
                        {hardDeleteFluctuationLog ? (
                          <>
                            <strong className="text-dgr">Xóa trắng hoàn toàn</strong>{' '}
                            <strong>{confirmStats.deletionLogIds.length}</strong> dòng nhật ký check-out (số lượt ra trên Báo cáo Biến Động của ngày đó sẽ giảm tương ứng).
                          </>
                        ) : (
                          <>
                            Ẩn vĩnh viễn <strong>{confirmStats.deletionLogIds.length}</strong> nhật ký check-out cũ khỏi mục Tái nhập —{' '}
                            <strong className="text-ok">giữ nguyên số liệu Báo cáo Biến Động</strong>.
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </div>

                {/* Optional Hard-delete checkbox for Fluctuation Report logs (Option A) */}
                {confirmStats.deletionLogIds.length > 0 && (
                  <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-bdr2 bg-surf cursor-pointer hover:border-dgr/50 transition-colors">
                    <input
                      type="checkbox"
                      checked={hardDeleteFluctuationLog}
                      onChange={e => setHardDeleteFluctuationLog(e.target.checked)}
                      disabled={purging}
                      className="mt-0.5 accent-red-500 cursor-pointer"
                    />
                    <span className="text-[11px] leading-snug text-tx">
                      <strong className="text-dgr">Xóa trắng luôn khỏi Báo cáo Biến Động</strong>
                      <span className="block text-mu mt-0.5">
                        Chỉ tick khi đây là dữ liệu thử nghiệm / nhập nhầm cần bỏ khỏi thống kê lượt ra.
                      </span>
                    </span>
                  </label>
                )}

                <div className="rounded-lg bg-okbg/50 border border-ok2/30 px-3 py-2 text-[11px] text-mu flex items-start gap-2">
                  <ShieldCheck size={13} className="text-ok shrink-0 mt-0.5" />
                  <span>
                    Không ảnh hưởng đến <strong>Danh sách Đen</strong>, hồ sơ <strong>Kỷ luật</strong> hay công nhân đang lưu trú. Hệ thống sẽ tự ghi Nhật ký (Audit Log).
                  </span>
                </div>
              </div>

              <div className="px-5 py-3 border-t border-bdr bg-surf flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={purging}
                  onClick={() => setConfirmTargets(null)}
                  className="px-3.5 py-1.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-tx text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={purging}
                  onClick={handleConfirmPurge}
                  className="px-4 py-1.5 rounded-xl bg-dgr hover:bg-dgr/90 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {purging ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  <span>{hardDeleteFluctuationLog ? 'Xóa trắng vĩnh viễn' : 'Xác nhận xóa'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
