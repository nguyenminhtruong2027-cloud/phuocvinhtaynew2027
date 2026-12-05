'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Database,
  ShieldCheck,
  ShieldAlert,
  Wrench,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Camera,
  History,
  Lock,
  Layers,
  Search,
  Copy,
  Check,
  ArrowUpRight,
  Loader2,
  Calendar,
  Sparkles,
  HardDrive,
  Broom,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useAudit } from '@/context/AuditContext';
import { removeAccents } from '@/data/workers';
import { getVNDateString } from '@/lib/vnDate';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { StatusTag } from '@/components/ui/StatusTag';
import {
  DatabaseHealthAuditReport,
  DatabaseStorageTelemetry,
  DailyOccupancySnapshot,
  WorkerStayHistoryRow,
  UPGRADE_MIGRATION_FILE,
  PHASE2_MIGRATION_FILE,
  runDatabaseHealthAudit,
  repairDatabaseBedSync,
  runDatabaseHousekeeping,
  fetchDatabaseStorageTelemetry,
  captureDailyOccupancySnapshot,
  fetchDailyOccupancySnapshots,
  searchWorkerStayHistoryFast,
} from '@/lib/databaseUpgrade';

type TabKey = 'security' | 'integrity' | 'storage' | 'history';

const SECURITY_CHECK_META: Array<{
  key: keyof DatabaseHealthAuditReport['security_checks'];
  title: string;
  desc: string;
  phase: 1 | 2;
}> = [
  {
    key: 'attendance_locked',
    title: 'Khóa truy cập công khai bảng Điểm danh QR',
    desc: 'Chặn anon/public đọc trực tiếp attendance_sessions & attendance_records, dùng RPC bảo mật.',
    phase: 1,
  },
  {
    key: 'technician_isolated',
    title: 'Cách ly Kỹ thuật viên khỏi dữ liệu nhân sự (PII)',
    desc: 'Gỡ bỏ các policy SELECT mở rộng thừa trên workers / registrations / checkout_requests.',
    phase: 1,
  },
  {
    key: 'bed_reservations_fixed',
    title: 'Sửa thứ tự tham số phân quyền dãy trên Đặt giữ giường',
    desc: 'Chuẩn hóa can_access_block(ktx, day) trên bảng bed_reservations.',
    phase: 1,
  },
  {
    key: 'atomic_rpcs_ready',
    title: 'Giao dịch nguyên tử khóa hàng (FOR UPDATE)',
    desc: 'Kích hoạt swap_worker_beds_atomic & batch_assign_workers_atomic chống ghi đè đồng thời.',
    phase: 1,
  },
  {
    key: 'stay_history_trigger_ready',
    title: 'Trigger tự động lưu trữ lịch sử lưu trú đầy đủ',
    desc: 'Tự động chụp toàn bộ hồ sơ công nhân vào worker_stay_history trước khi xóa/check-out.',
    phase: 1,
  },
  {
    key: 'storage_avatars_locked',
    title: 'Khóa bảo mật kho ảnh CCCD (worker-avatars)',
    desc: 'Chặn public/anon sửa hoặc xóa ảnh CCCD trong Storage, chỉ cho tải ảnh hợp lệ.',
    phase: 2,
  },
  {
    key: 'logs_append_only',
    title: 'Chế độ Chỉ-Ghi-Thêm (Append-Only) cho các bảng Nhật ký',
    desc: 'Cấm sửa/xóa trực tiếp audit_logs, worker_entry_log, worker_deletion_log; chỉ xóa qua RPC Super Admin.',
    phase: 2,
  },
  {
    key: 'qr_blacklist_trigger_ready',
    title: 'Lá chắn Danh sách Đen & Chống spam QR ở tầng PostgreSQL',
    desc: 'Trigger BEFORE INSERT chặn CCCD thuộc Blacklist và chặn nộp lặp đơn QR rác.',
    phase: 2,
  },
  {
    key: 'rename_cascade_rpc_ready',
    title: 'Đổi tên / Dồn số phòng nguyên tử 6 bảng trên máy chủ',
    desc: 'Kích hoạt rename_rooms_cascade_atomic tự động ROLLBACK nếu lỗi, không để lại phòng tạm.',
    phase: 2,
  },
  {
    key: 'trigram_search_ready',
    title: 'Chỉ mục tìm kiếm tiếng Việt không dấu (pg_trgm GIN)',
    desc: 'Tăng tốc tìm kiếm mờ không dấu trên workers & worker_stay_history dưới 15ms.',
    phase: 2,
  },
  {
    key: 'housekeeping_ready',
    title: 'Bảo trì tự động định kỳ & Giám sát dung lượng bảng',
    desc: 'Hết hạn đặt giữ giường cũ, đóng phiên điểm danh treo, chốt snapshot & đo dung lượng MB.',
    phase: 2,
  },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DbHealthClient() {
  const { currentUser, isAdmin, loading: authLoading } = useAuth();
  const { refreshWorkers } = useWorkers();
  const { addLog } = useAudit();

  const [activeTab, setActiveTab] = useState<TabKey>('security');
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [phase2Missing, setPhase2Missing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<DatabaseHealthAuditReport | null>(null);
  const [telemetry, setTelemetry] = useState<DatabaseStorageTelemetry | null>(null);
  const [snapshots, setSnapshots] = useState<DailyOccupancySnapshot[]>([]);
  const [stayHistory, setStayHistory] = useState<WorkerStayHistoryRow[]>([]);
  const [usingTrigramSearch, setUsingTrigramSearch] = useState(false);
  const [searchingHistory, setSearchingHistory] = useState(false);

  const [repairing, setRepairing] = useState(false);
  const [housekeeping, setHousekeeping] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [snapshotDate, setSnapshotDate] = useState<string>(() => getVNDateString());
  const [snapshotKtxFilter, setSnapshotKtxFilter] = useState<string>('Tất cả KTX');
  const [historySearch, setHistorySearch] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const loadAll = useCallback(async (showToast = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [auditRes, telRes, snapRes, histRes] = await Promise.all([
        runDatabaseHealthAudit(),
        fetchDatabaseStorageTelemetry(),
        fetchDailyOccupancySnapshots(90),
        searchWorkerStayHistoryFast('', 120),
      ]);

      setMigrationMissing(auditRes.migrationMissing);
      setPhase2Missing(!auditRes.migrationMissing && telRes.migrationMissing);
      if (auditRes.error) {
        setErrorMsg(auditRes.error);
      }
      setReport(auditRes.report);
      setTelemetry(telRes.telemetry);
      setSnapshots(snapRes.data || []);
      setStayHistory(histRes.data || []);
      setUsingTrigramSearch(histRes.usedServerTrigram);

      if (showToast && !auditRes.migrationMissing && !auditRes.error) {
        toast.success('Đã hoàn tất quét chẩn đoán cơ sở dữ liệu.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải báo cáo chẩn đoán CSDL.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && isAdmin) {
      void loadAll(false);
    }
  }, [authLoading, isAdmin, loadAll]);

  // Debounced server-side trigram search for stay history when Phase 2 is active
  useEffect(() => {
    if (!isAdmin || migrationMissing || !usingTrigramSearch) return;
    let active = true;
    const timer = setTimeout(async () => {
      setSearchingHistory(true);
      try {
        const res = await searchWorkerStayHistoryFast(historySearch, 120);
        if (active && !res.error) {
          setStayHistory(res.data || []);
        }
      } finally {
        if (active) setSearchingHistory(false);
      }
    }, 260);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [historySearch, isAdmin, migrationMissing, usingTrigramSearch]);

  const handleCopyPath = async (filePath: string) => {
    try {
      await navigator.clipboard.writeText(filePath);
      setCopiedPath(filePath);
      toast.success('Đã sao chép đường dẫn file SQL migration.');
      setTimeout(() => setCopiedPath(null), 2000);
    } catch {
      toast.error('Không thể sao chép tự động, vui lòng bôi đen đường dẫn.');
    }
  };

  const handleRepairBeds = async () => {
    setRepairing(true);
    try {
      const res = await repairDatabaseBedSync();
      if (res.migrationMissing) {
        setMigrationMissing(true);
        toast.warning('Vui lòng chạy file SQL nâng cấp trên Supabase trước khi sử dụng tính năng này.');
        return;
      }
      if (res.error || !res.result?.ok) {
        toast.error(res.error || res.result?.error || 'Đồng bộ sửa lỗi giường thất bại.');
        return;
      }

      const released = res.result.released_orphans ?? 0;
      const synced = res.result.synced_occupied ?? 0;
      toast.success(`Đã đồng bộ xong: giải phóng ${released} giường mồ côi, liên kết lại ${synced} công nhân.`);
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'BED_REASSIGN',
        `Đồng bộ sửa lỗi CSDL (Sức khỏe CSDL): giải phóng ${released} giường lệch, liên kết lại ${synced} giường đang ở.`
      );
      await Promise.all([loadAll(false), refreshWorkers()]);
    } finally {
      setRepairing(false);
    }
  };

  const handleRunHousekeeping = async () => {
    setHousekeeping(true);
    try {
      const res = await runDatabaseHousekeeping();
      if (res.migrationMissing) {
        setPhase2Missing(true);
        toast.warning('Vui lòng chạy file SQL nâng cấp Giai đoạn 2 trước khi chạy bảo trì.');
        return;
      }
      if (res.error || !res.result?.ok) {
        toast.error(res.error || res.result?.error || 'Chạy bảo trì CSDL thất bại.');
        return;
      }
      const r = res.result;
      toast.success(
        `Bảo trì xong: hết hạn ${r.expired_reservations ?? 0} giữ chỗ cũ, đóng ${r.closed_sessions ?? 0} phiên điểm danh treo, dọn ${r.cleaned_temp_beds ?? 0} giường tạm${r.snapshot_captured ? ' & chốt snapshot hôm nay' : ''}.`
      );
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'BED_REASSIGN',
        `Bảo trì dọn dẹp CSDL: hết hạn ${r.expired_reservations ?? 0} đặt giữ giường, đóng ${r.closed_sessions ?? 0} phiên điểm danh cũ, dọn ${r.cleaned_temp_beds ?? 0} giường tạm.`
      );
      await loadAll(false);
    } finally {
      setHousekeeping(false);
    }
  };

  const handleCaptureSnapshot = async () => {
    setCapturing(true);
    try {
      const res = await captureDailyOccupancySnapshot(snapshotDate || undefined);
      if (res.migrationMissing) {
        setMigrationMissing(true);
        toast.warning('Vui lòng chạy file SQL nâng cấp trên Supabase trước khi chốt số liệu.');
        return;
      }
      if (res.error || !res.result?.ok) {
        toast.error(res.error || res.result?.error || 'Chốt số liệu ngày thất bại.');
        return;
      }
      toast.success(
        `Đã chốt snapshot ngày ${res.result.snapshot_date || snapshotDate} (${res.result.captured_scopes ?? 1} phạm vi KTX).`
      );
      await loadAll(false);
    } finally {
      setCapturing(false);
    }
  };

  const healthMetrics = useMemo(() => {
    if (!report) {
      return {
        score: 0,
        secPassed: 0,
        secTotal: SECURITY_CHECK_META.length,
        idxReady: 0,
        idxTotal: 0,
        rlsTables: 0,
        existingTables: 0,
        integrityIssues: 0,
        housekeepingPending: 0,
      };
    }

    const secPassed = SECURITY_CHECK_META.filter(m => Boolean(report.security_checks[m.key])).length;
    const secTotal = SECURITY_CHECK_META.length;

    const existingTables = report.tables.filter(t => t.exists);
    const rlsTables = existingTables.filter(t => t.rls_enabled).length;

    const idxReady = report.indexes.filter(i => i.exists).length;
    const idxTotal = report.indexes.length || 1;

    const dupCount = report.integrity.duplicate_cccd.length + report.integrity.duplicate_ma_nv.length;
    const bedDrift = report.integrity.orphan_beds + report.integrity.unlinked_workers;
    const housekeepingPending =
      (report.integrity.expired_reservations ?? 0) + (report.integrity.stale_attendance_sessions ?? 0);
    const integrityIssues = dupCount + bedDrift + housekeepingPending;

    let score = 100;
    score -= Math.round(((secTotal - secPassed) / secTotal) * 35);
    score -= Math.min(20, report.open_rls_warnings.length * 10);
    score -= Math.min(15, (existingTables.length - rlsTables) * 5);
    score -= Math.round(((idxTotal - idxReady) / idxTotal) * 10);
    if (bedDrift > 0) score -= Math.min(10, 4 + Math.ceil(bedDrift / 5));
    if (dupCount > 0) score -= Math.min(10, dupCount * 3);

    return {
      score: Math.max(0, Math.min(100, score)),
      secPassed,
      secTotal,
      idxReady,
      idxTotal,
      rlsTables,
      existingTables: existingTables.length,
      integrityIssues,
      housekeepingPending,
    };
  }, [report]);

  const snapshotKtxOptions = useMemo(() => {
    const set = new Set<string>(['Tất cả KTX']);
    snapshots.forEach(s => {
      if (s.ktx) set.add(s.ktx);
    });
    return Array.from(set);
  }, [snapshots]);

  const filteredSnapshots = useMemo(() => {
    return snapshots.filter(s => s.ktx === snapshotKtxFilter);
  }, [snapshots, snapshotKtxFilter]);

  const filteredHistory = useMemo(() => {
    if (usingTrigramSearch) return stayHistory;
    const q = removeAccents(historySearch.trim()).toLowerCase();
    if (!q) return stayHistory;
    return stayHistory.filter(h => {
      const hay = removeAccents(
        `${h.ho_va_ten} ${h.ma_nv} ${h.cccd} ${h.so_dien_thoai} ${h.don_vi} ${h.ktx} ${h.day} ${h.phong_so}`
      ).toLowerCase();
      return hay.includes(q);
    });
  }, [stayHistory, historySearch, usingTrigramSearch]);

  if (authLoading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[40vh] text-mu text-sm gap-2">
        <Loader2 size={18} className="animate-spin text-pri2" />
        <span>Đang xác thực quyền quản trị...</span>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="p-6 max-w-xl mx-auto mt-10">
        <div className="bg-surf border border-bdr rounded-2xl p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl tint-dgr border border-dgr/35 mx-auto flex items-center justify-center text-dgr">
            <Lock size={22} />
          </div>
          <h1 className="text-lg font-bold text-tx">Khu vực dành riêng cho Quản trị viên</h1>
          <p className="text-sm text-mu">
            Chỉ tài khoản Quản trị viên hoặc Quản trị tối cao mới có quyền chẩn đoán bảo mật và sửa lỗi đồng bộ Cơ sở dữ liệu.
          </p>
          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-pri text-white text-sm font-semibold hover:opacity-95"
            >
              <span>Quay lại Tổng quan</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const scoreTone =
    healthMetrics.score >= 90 ? 'teal' : healthMetrics.score >= 70 ? 'amber' : 'rose';

  const maxTableBytes = Math.max(
    1,
    ...(telemetry?.tables.map(t => t.total_bytes) || [1])
  );

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-surf border border-bdr rounded-2xl p-4 sm:p-5">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <CraftIconBadge icon={Database} badgeIcon={ShieldCheck} tone="blue" size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-extrabold text-tx tracking-tight">
                Trung Tâm Sức Khỏe Cơ Sở Dữ Liệu
              </h1>
              {!migrationMissing && report && (
                <StatusTag tone={scoreTone}>Điểm sức khỏe: {healthMetrics.score}/100</StatusTag>
              )}
            </div>
            <p className="text-xs sm:text-sm text-mu mt-0.5">
              Kiểm toán bảo mật RLS &amp; Storage, chỉ mục Trigram, sửa lệch Giường ↔ Công nhân, bảo trì định kỳ &amp; đo dung lượng bảng.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            disabled={housekeeping || migrationMissing || phase2Missing}
            onClick={() => void handleRunHousekeeping()}
            className="px-3.5 py-2 rounded-xl bg-act hover:bg-surf border border-bdr2 text-tx text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {housekeeping ? <Loader2 size={15} className="animate-spin text-pri2" /> : <Broom size={15} className="text-lnk" />}
            <span>Bảo trì &amp; Dọn dẹp</span>
          </button>
          <button
            type="button"
            disabled={capturing || migrationMissing}
            onClick={() => void handleCaptureSnapshot()}
            className="px-3.5 py-2 rounded-xl bg-act hover:bg-surf border border-bdr2 text-tx text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {capturing ? <Loader2 size={15} className="animate-spin text-pri2" /> : <Camera size={15} className="text-lnk" />}
            <span>Chốt số liệu hôm nay</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll(true)}
            className="px-3.5 py-2 rounded-xl btn-glow-primary text-xs sm:text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            <span>Quét lại CSDL</span>
          </button>
        </div>
      </div>

      {/* Phase 1 Migration Pending Notice */}
      {migrationMissing && (
        <div className="rounded-2xl tint-wn border border-wn/45 p-5 space-y-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-wn shrink-0 mt-0.5" />
            <div className="space-y-1.5 flex-1 min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-tx">
                Cần chạy file SQL nâng cấp trên Supabase SQL Editor để kích hoạt chẩn đoán CSDL
              </h2>
              <p className="text-xs sm:text-sm text-tx/85 leading-relaxed">
                Hãy mở Supabase SQL Editor và chạy lần lượt 2 file nâng cấp dưới đây:
              </p>
              <div className="flex flex-col gap-2 pt-1">
                {[UPGRADE_MIGRATION_FILE, PHASE2_MIGRATION_FILE].map(file => (
                  <div key={file} className="flex flex-wrap items-center gap-2">
                    <code className="px-3 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono text-lnk break-all">
                      {file}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyPath(file)}
                      className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedPath === file ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
                      <span>{copiedPath === file ? 'Đã sao chép' : 'Sao chép'}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Phase 2 Migration Pending Notice (when Phase 1 is already active) */}
      {!migrationMissing && phase2Missing && (
        <div className="rounded-2xl tint-wn border border-wn/45 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Zap size={18} className="text-wn shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1">
              <p className="text-xs sm:text-sm font-bold text-tx">
                Có bản nâng cấp CSDL Giai đoạn 2 (6 gói bảo mật Storage, Append-Only, Chống spam QR, Đổi phòng nguyên tử, Trigram &amp; Dung lượng)
              </p>
              <code className="inline-block px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-[11px] font-mono text-lnk break-all">
                {PHASE2_MIGRATION_FILE}
              </code>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyPath(PHASE2_MIGRATION_FILE)}
            className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedPath === PHASE2_MIGRATION_FILE ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
            <span>{copiedPath === PHASE2_MIGRATION_FILE ? 'Đã sao chép' : 'Sao chép tên file'}</span>
          </button>
        </div>
      )}

      {errorMsg && !migrationMissing && (
        <div className="rounded-2xl tint-dgr border border-dgr/45 p-4 flex items-center gap-3 text-sm text-dgr">
          <XCircle size={18} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 4 Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-surf border border-bdr rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-mu font-semibold">
            <span>Điểm sức khỏe tổng thể</span>
            <Sparkles size={15} className="text-lnk" />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {migrationMissing ? '—' : `${healthMetrics.score}%`}
          </div>
          <p className="text-[11px] text-mu">
            {report?.audited_at
              ? `Quét lúc ${new Date(report.audited_at).toLocaleTimeString('vi-VN')}`
              : 'Chưa chạy bản nâng cấp SQL'}
          </p>
        </div>

        <div className="bg-surf border border-bdr rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-mu font-semibold">
            <span>Bảo mật RLS, Storage &amp; RPC</span>
            <ShieldCheck size={15} className="text-ok" />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {migrationMissing ? '—' : `${healthMetrics.secPassed}/${healthMetrics.secTotal}`}
          </div>
          <p className="text-[11px] text-mu">
            {report
              ? `${healthMetrics.rlsTables}/${healthMetrics.existingTables} bảng RLS · ${report.open_rls_warnings.length} cảnh báo mở`
              : 'Kiểm tra cô lập quyền theo vai trò'}
          </p>
        </div>

        <div className="bg-surf border border-bdr rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-mu font-semibold">
            <span>Cần sửa lỗi / Bảo trì</span>
            <Wrench size={15} className={healthMetrics.integrityIssues > 0 ? 'text-wn' : 'text-ok'} />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {migrationMissing ? '—' : healthMetrics.integrityIssues}
          </div>
          <p className="text-[11px] text-mu">
            {report
              ? `${report.integrity.orphan_beds + report.integrity.unlinked_workers} lệch giường · ${healthMetrics.housekeepingPending} hết hạn/treo`
              : 'Rà soát đồng bộ bảng beds ↔ workers'}
          </p>
        </div>

        <div className="bg-surf border border-bdr rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-mu font-semibold">
            <span>Tổng dung lượng CSDL</span>
            <HardDrive size={15} className="text-lnk" />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {telemetry ? telemetry.total_pretty : `${report?.counts.stay_history ?? stayHistory.length} HS`}
          </div>
          <p className="text-[11px] text-mu">
            {telemetry
              ? `${telemetry.tables.length} bảng · ${report?.counts.stay_history ?? 0} lịch sử · ${report?.counts.daily_snapshots ?? 0} snapshot`
              : `${report?.counts.daily_snapshots ?? snapshots.length} bản chốt ngày`}
          </p>
        </div>
      </div>

      {/* Segmented Tabs */}
      <div className="flex items-center gap-1.5 p-1 bg-surf border border-bdr rounded-2xl w-full sm:w-fit overflow-x-auto">
        {[
          { key: 'security' as TabKey, label: 'Bảo mật & Chỉ mục', icon: ShieldCheck },
          {
            key: 'integrity' as TabKey,
            label: `Toàn vẹn & Bảo trì${healthMetrics.integrityIssues > 0 ? ` (${healthMetrics.integrityIssues})` : ''}`,
            icon: Wrench,
          },
          { key: 'storage' as TabKey, label: 'Dung lượng & Hiệu năng', icon: HardDrive },
          { key: 'history' as TabKey, label: 'Snapshot & Lịch sử lưu trú', icon: History },
        ].map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-act text-tx border border-bdr2 shadow-sm'
                  : 'text-mu hover:text-tx border border-transparent'
              }`}
            >
              <Icon size={15} className={active ? 'text-lnk' : ''} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: SECURITY & INDEXES */}
      {activeTab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Core Security & RPC Checklist */}
          <div className="lg:col-span-7 bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck size={17} className="text-lnk" />
                <h2 className="text-sm sm:text-base font-bold text-tx">
                  Kiểm toán {SECURITY_CHECK_META.length} hạng mục bảo mật, Storage &amp; giao dịch lõi
                </h2>
              </div>
              {report && (
                <StatusTag mono tone={healthMetrics.secPassed === healthMetrics.secTotal ? 'teal' : 'amber'}>
                  {healthMetrics.secPassed}/{healthMetrics.secTotal} đạt chuẩn
                </StatusTag>
              )}
            </div>

            {loading && !report ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-mu">
                <Loader2 size={16} className="animate-spin text-pri2" />
                <span>Đang kiểm tra policy &amp; RPC...</span>
              </div>
            ) : !report ? (
              <div className="py-8 text-center text-xs text-mu">
                Chạy migration SQL để xem báo cáo kiểm toán bảo mật trực tiếp từ PostgreSQL.
              </div>
            ) : (
              <div className="space-y-2.5">
                {SECURITY_CHECK_META.map(item => {
                  const passed = Boolean(report.security_checks[item.key]);
                  return (
                    <div
                      key={item.key}
                      className="p-3 rounded-xl bg-page/60 border border-bdr flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {passed ? (
                          <CheckCircle2 size={17} className="text-ok shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle size={17} className="text-wn shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs sm:text-sm font-bold text-tx">{item.title}</p>
                            {item.phase === 2 && (
                              <StatusTag tone="blue">GĐ 2</StatusTag>
                            )}
                          </div>
                          <p className="text-[11px] sm:text-xs text-mu mt-0.5">{item.desc}</p>
                        </div>
                      </div>
                      <StatusTag tone={passed ? 'teal' : 'amber'}>
                        {passed ? 'Đã khóa' : 'Cần nâng cấp'}
                      </StatusTag>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Open RLS Warnings */}
            {report && report.open_rls_warnings.length > 0 && (
              <div className="mt-4 rounded-xl tint-dgr border border-dgr/40 p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-dgr">
                  <ShieldAlert size={15} />
                  <span>Phát hiện {report.open_rls_warnings.length} policy ghi mở công khai (public/anon)</span>
                </div>
                <div className="space-y-1 text-xs text-tx">
                  {report.open_rls_warnings.map((w, i) => (
                    <div key={`${w.table}-${w.policy}-${i}`} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span>{w.table} · {w.policy}</span>
                      <StatusTag mono tone="rose">{w.cmd}</StatusTag>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Performance & Unique Indexes */}
          <div className="lg:col-span-5 bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers size={17} className="text-lnk" />
                <h2 className="text-sm sm:text-base font-bold text-tx">Chỉ mục tăng tốc, Trigram &amp; Ràng buộc</h2>
              </div>
              {report && (
                <StatusTag mono tone={healthMetrics.idxReady === healthMetrics.idxTotal ? 'teal' : 'amber'}>
                  {healthMetrics.idxReady}/{healthMetrics.idxTotal}
                </StatusTag>
              )}
            </div>

            {!report ? (
              <div className="py-8 text-center text-xs text-mu">Chưa có dữ liệu kiểm tra chỉ mục.</div>
            ) : (
              <div className="space-y-1.5">
                {report.indexes.map(idx => (
                  <div
                    key={idx.name}
                    className="px-3 py-2 rounded-xl bg-page/60 border border-bdr flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[11px] text-tx truncate">{idx.name}</span>
                    {idx.exists ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-ok shrink-0">
                        <CheckCircle2 size={13} /> Hoạt động
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-wn shrink-0">
                        <AlertTriangle size={13} /> Chưa tạo
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* All Tables RLS Matrix */}
          {report && (
            <div className="lg:col-span-12 bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-tx">
                  Trạng thái bảo vệ RLS của {report.tables.length} bảng hệ thống
                </h2>
                <div className="flex items-center gap-2 text-xs text-mu font-tabular">
                  <span>CN đang ở: <strong className="text-tx">{report.counts.workers}</strong></span>
                  <span>·</span>
                  <span>Phòng CSVC: <strong className="text-tx">{report.counts.facilities}</strong></span>
                  <span>·</span>
                  <span>Giường: <strong className="text-tx">{report.counts.beds}</strong></span>
                  <span>·</span>
                  <span>Nhật ký: <strong className="text-tx">{report.counts.audit_logs}</strong></span>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
                {report.tables.map(tbl => (
                  <div
                    key={tbl.name}
                    className="px-3 py-2 rounded-xl bg-page/60 border border-bdr flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[11px] text-tx truncate" title={tbl.name}>
                      {tbl.name}
                    </span>
                    {!tbl.exists ? (
                      <StatusTag tone="slate">Chưa tạo</StatusTag>
                    ) : tbl.rls_enabled ? (
                      <StatusTag tone="teal">RLS</StatusTag>
                    ) : (
                      <StatusTag tone="rose">Mở</StatusTag>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DATA INTEGRITY & 1-CLICK REPAIR + HOUSEKEEPING */}
      {activeTab === 'integrity' && (
        <div className="space-y-4">
          {/* Bed <-> Worker Sync Repair Card */}
          <div className="bg-surf border border-bdr rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Wrench size={18} className="text-lnk" />
                <h2 className="text-base font-bold text-tx">Đồng bộ Giường ↔ Công nhân (Atomic Reconciliation)</h2>
              </div>
              <p className="text-xs sm:text-sm text-mu max-w-2xl">
                Tự động phát hiện và giải phóng các giường đang hiển thị &ldquo;Đã có người&rdquo; nhưng công nhân đã rời KTX/chuyển phòng (giường mồ côi), đồng thời liên kết lại các công nhân đang ở nhưng chưa khớp bản ghi giường. Giường đang bảo trì luôn được giữ nguyên.
              </p>
              {report && (
                <div className="flex items-center gap-3 pt-1 flex-wrap text-xs">
                  <StatusTag tone={report.integrity.orphan_beds > 0 ? 'amber' : 'teal'}>
                    Giường mồ côi / lệch vị trí: {report.integrity.orphan_beds}
                  </StatusTag>
                  <StatusTag tone={report.integrity.unlinked_workers > 0 ? 'amber' : 'teal'}>
                    CN có giường chưa liên kết: {report.integrity.unlinked_workers}
                  </StatusTag>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={repairing || migrationMissing}
              onClick={() => void handleRepairBeds()}
              className="px-4 py-2.5 rounded-xl btn-glow-primary text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {repairing ? <Loader2 size={15} className="animate-spin" /> : <Wrench size={15} />}
              <span>Tự động đồng bộ Giường ↔ Công nhân</span>
            </button>
          </div>

          {/* Automated Housekeeping Card (Phase 2) */}
          <div className="bg-surf border border-bdr rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <Broom size={18} className="text-lnk" />
                <h2 className="text-base font-bold text-tx">Bảo trì &amp; Dọn dẹp Định kỳ (Database Housekeeping)</h2>
                {telemetry && (
                  <StatusTag tone={telemetry.pg_cron_enabled ? 'teal' : 'slate'}>
                    {telemetry.pg_cron_enabled ? 'pg_cron 23:55 hằng đêm' : 'Chạy thủ công 1 chạm'}
                  </StatusTag>
                )}
              </div>
              <p className="text-xs sm:text-sm text-mu max-w-2xl">
                Chuyển các đặt giữ giường đã quá ngày dự kiến sang trạng thái hết hạn, tự động đóng các phiên điểm danh cũ còn treo quá 2 ngày, xóa giường tạm mồ côi và chốt Snapshot quân số hôm nay.
              </p>
              {report && (
                <div className="flex items-center gap-3 pt-1 flex-wrap text-xs">
                  <StatusTag tone={(report.integrity.expired_reservations ?? 0) > 0 ? 'amber' : 'teal'}>
                    Đặt giữ giường quá hạn: {report.integrity.expired_reservations ?? 0}
                  </StatusTag>
                  <StatusTag tone={(report.integrity.stale_attendance_sessions ?? 0) > 0 ? 'amber' : 'teal'}>
                    Phiên điểm danh cũ chưa đóng: {report.integrity.stale_attendance_sessions ?? 0}
                  </StatusTag>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={housekeeping || migrationMissing || phase2Missing}
              onClick={() => void handleRunHousekeeping()}
              className="px-4 py-2.5 rounded-xl bg-act hover:bg-page border border-bdr2 text-tx text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {housekeeping ? <Loader2 size={15} className="animate-spin text-pri2" /> : <Broom size={15} className="text-lnk" />}
              <span>Chạy bảo trì ngay</span>
            </button>
          </div>

          {/* Duplicate CCCD & Ma NV */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-tx">Trùng số CCCD đang lưu trú</h3>
                <StatusTag tone={(report?.integrity.duplicate_cccd.length || 0) > 0 ? 'rose' : 'teal'}>
                  {report ? `${report.integrity.duplicate_cccd.length} nhóm` : '—'}
                </StatusTag>
              </div>
              {!report || report.integrity.duplicate_cccd.length === 0 ? (
                <div className="py-8 text-center text-xs text-mu space-y-1">
                  <CheckCircle2 size={22} className="mx-auto text-ok" />
                  <p>Không phát hiện số CCCD trùng lặp trong danh sách đang ở.</p>
                </div>
              ) : (
                <div className="divide-y divide-bdr border border-bdr rounded-xl overflow-hidden">
                  {report.integrity.duplicate_cccd.map(item => (
                    <div key={item.cccd} className="px-3.5 py-2.5 bg-page/40 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusTag mono tone="rose">{item.cccd}</StatusTag>
                          <span className="text-xs font-bold text-tx">{item.count} hồ sơ</span>
                        </div>
                        <p className="text-xs text-mu truncate mt-0.5">{item.names}</p>
                      </div>
                      <Link
                        href={`/worker-management?search=${encodeURIComponent(item.cccd)}`}
                        className="px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-xs font-semibold text-lnk hover:bg-act inline-flex items-center gap-1 shrink-0"
                      >
                        <span>Xử lý</span>
                        <ArrowUpRight size={12} />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-tx">Trùng Mã Nhân Viên đang lưu trú</h3>
                <StatusTag tone={(report?.integrity.duplicate_ma_nv.length || 0) > 0 ? 'amber' : 'teal'}>
                  {report ? `${report.integrity.duplicate_ma_nv.length} nhóm` : '—'}
                </StatusTag>
              </div>
              {!report || report.integrity.duplicate_ma_nv.length === 0 ? (
                <div className="py-8 text-center text-xs text-mu space-y-1">
                  <CheckCircle2 size={22} className="mx-auto text-ok" />
                  <p>Không phát hiện Mã NV trùng lặp trong danh sách đang ở.</p>
                </div>
              ) : (
                <div className="divide-y divide-bdr border border-bdr rounded-xl overflow-hidden">
                  {report.integrity.duplicate_ma_nv.map(item => (
                    <div key={item.ma_nv} className="px-3.5 py-2.5 bg-page/40 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusTag mono tone="amber">#{item.ma_nv}</StatusTag>
                          <span className="text-xs font-bold text-tx">{item.count} hồ sơ</span>
                        </div>
                        <p className="text-xs text-mu truncate mt-0.5">{item.names}</p>
                      </div>
                      <Link
                        href={`/worker-management?search=${encodeURIComponent(item.ma_nv)}`}
                        className="px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-xs font-semibold text-lnk hover:bg-act inline-flex items-center gap-1 shrink-0"
                      >
                        <span>Xử lý</span>
                        <ArrowUpRight size={12} />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: STORAGE & PERFORMANCE TELEMETRY (PHASE 2) */}
      {activeTab === 'storage' && (
        <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-tx flex items-center gap-2">
                <HardDrive size={16} className="text-lnk" />
                <span>Giám Sát Dung Lượng &amp; Hiệu Năng Từng Bảng PostgreSQL</span>
              </h2>
              <p className="text-xs text-mu mt-0.5">
                Phân tích dung lượng dữ liệu, dung lượng chỉ mục và tỷ lệ dead tuples để phát hiện sớm bảng phình to.
              </p>
            </div>
            {telemetry && (
              <div className="flex items-center gap-2 flex-wrap">
                <StatusTag mono tone="blue">Tổng: {telemetry.total_pretty}</StatusTag>
                <StatusTag tone={telemetry.pg_cron_enabled ? 'teal' : 'slate'}>
                  pg_cron: {telemetry.pg_cron_enabled ? 'Đang bật' : 'Chưa bật'}
                </StatusTag>
              </div>
            )}
          </div>

          {!telemetry ? (
            <div className="py-10 text-center text-xs text-mu border border-dashed border-bdr2 rounded-xl space-y-1.5">
              <HardDrive size={24} className="mx-auto opacity-50" />
              <p className="font-semibold text-tx">Chưa kích hoạt thống kê dung lượng CSDL</p>
              <p>Chạy file SQL Giai đoạn 2 ({PHASE2_MIGRATION_FILE}) trên Supabase để xem biểu đồ dung lượng từng bảng.</p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-bdr rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-act/60 text-mu font-semibold border-b border-bdr">
                  <tr>
                    <th className="px-3 py-2.5">Tên bảng</th>
                    <th className="px-3 py-2.5 text-right">Số dòng (ước tính)</th>
                    <th className="px-3 py-2.5 text-right">Dead Tuples</th>
                    <th className="px-3 py-2.5 text-right">Dữ liệu</th>
                    <th className="px-3 py-2.5 text-right">Chỉ mục</th>
                    <th className="px-3 py-2.5 text-right">Tổng dung lượng</th>
                    <th className="px-3 py-2.5 w-36">Tỷ trọng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-bdr font-tabular">
                  {telemetry.tables.map(t => {
                    const pct = Math.max(2, Math.round((t.total_bytes / maxTableBytes) * 100));
                    return (
                      <tr key={t.table_name} className="hover:bg-act/30">
                        <td className="px-3 py-2 font-mono font-semibold text-tx">{t.table_name}</td>
                        <td className="px-3 py-2 text-right text-tx">{t.row_estimate.toLocaleString('vi-VN')}</td>
                        <td className="px-3 py-2 text-right">
                          <span className={t.dead_tuples > 500 ? 'text-wn font-semibold' : 'text-mu'}>
                            {t.dead_tuples.toLocaleString('vi-VN')}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right text-mu">{formatBytes(t.table_bytes)}</td>
                        <td className="px-3 py-2 text-right text-mu">{formatBytes(t.index_bytes)}</td>
                        <td className="px-3 py-2 text-right font-bold text-tx">{t.total_pretty}</td>
                        <td className="px-3 py-2">
                          <div className="h-2 rounded-full bg-act overflow-hidden">
                            <div
                              className="h-full rounded-full bg-pri2"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: DAILY SNAPSHOTS & STAY HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {/* Daily Occupancy Snapshots */}
          <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-tx flex items-center gap-2">
                  <Calendar size={16} className="text-lnk" />
                  <span>Snapshot Quân Số &amp; Công Suất Hàng Ngày</span>
                </h2>
                <p className="text-xs text-mu mt-0.5">
                  Lưu ảnh chụp quân số cuối ngày theo từng KTX để đối chiếu lịch sử và tính xu hướng lấp đầy.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={snapshotKtxFilter}
                  onChange={e => setSnapshotKtxFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-page border border-bdr2 text-xs font-semibold text-tx focus:outline-none focus:border-pri2"
                >
                  {snapshotKtxOptions.map(opt => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={snapshotDate}
                  onChange={e => setSnapshotDate(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-page border border-bdr2 text-xs font-mono text-tx focus:outline-none focus:border-pri2"
                />
                <button
                  type="button"
                  disabled={capturing || migrationMissing}
                  onClick={() => void handleCaptureSnapshot()}
                  className="px-3 py-1.5 rounded-xl bg-pri text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {capturing ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
                  <span>Chốt ngày này</span>
                </button>
              </div>
            </div>

            {filteredSnapshots.length === 0 ? (
              <div className="py-8 text-center text-xs text-mu border border-dashed border-bdr2 rounded-xl">
                Chưa có bản chốt số liệu nào cho &ldquo;{snapshotKtxFilter}&rdquo;. Bấm &ldquo;Chốt ngày này&rdquo; để tạo bản ghi đầu tiên.
              </div>
            ) : (
              <div className="overflow-x-auto border border-bdr rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-act/60 text-mu font-semibold border-b border-bdr">
                    <tr>
                      <th className="px-3 py-2.5">Ngày</th>
                      <th className="px-3 py-2.5">Phạm vi</th>
                      <th className="px-3 py-2.5 text-right">Quân số</th>
                      <th className="px-3 py-2.5 text-right">Định mức</th>
                      <th className="px-3 py-2.5 text-right">Trống</th>
                      <th className="px-3 py-2.5 text-right">Nam / Nữ</th>
                      <th className="px-3 py-2.5 text-right">Vào / Ra</th>
                      <th className="px-3 py-2.5 text-right">Thiếu TT</th>
                      <th className="px-3 py-2.5 text-right">Báo hỏng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bdr font-tabular">
                    {filteredSnapshots.slice(0, 30).map(s => {
                      const pct = s.total_capacity > 0 ? Math.round((s.total_workers / s.total_capacity) * 100) : 0;
                      return (
                        <tr key={s.id} className="hover:bg-act/30">
                          <td className="px-3 py-2 font-mono font-semibold text-tx">{s.snapshot_date}</td>
                          <td className="px-3 py-2 text-tx">{s.ktx}</td>
                          <td className="px-3 py-2 text-right font-bold text-tx">
                            {s.total_workers} <span className="text-mu font-normal">({pct}%)</span>
                          </td>
                          <td className="px-3 py-2 text-right text-mu">{s.total_capacity}</td>
                          <td className="px-3 py-2 text-right text-ok font-semibold">{s.vacant_beds}</td>
                          <td className="px-3 py-2 text-right text-mu">{s.male_count} / {s.female_count}</td>
                          <td className="px-3 py-2 text-right">
                            <span className="text-ok font-semibold">+{s.checkins_count}</span>
                            <span className="text-mu"> / </span>
                            <span className="text-dgr font-semibold">-{s.checkouts_count}</span>
                          </td>
                          <td className="px-3 py-2 text-right text-wn font-semibold">{s.missing_tam_tru}</td>
                          <td className="px-3 py-2 text-right text-mu">{s.open_tickets}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Full Worker Stay History Archive */}
          <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-tx flex items-center gap-2 flex-wrap">
                  <History size={16} className="text-lnk" />
                  <span>Kho Lưu Trữ Lịch Sử Lưu Trú Đầy Đủ ({filteredHistory.length})</span>
                  {usingTrigramSearch && (
                    <StatusTag tone="teal" icon={Zap}>Trigram SQL</StatusTag>
                  )}
                </h2>
                <p className="text-xs text-mu mt-0.5">
                  Tự động sao lưu đầy đủ hồ sơ công nhân trước khi rời KTX, phục vụ tra cứu pháp lý và Tái nhập 1 chạm.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                {searchingHistory ? (
                  <Loader2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-pri2 animate-spin" />
                ) : (
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu" />
                )}
                <input
                  type="text"
                  value={historySearch}
                  onChange={e => setHistorySearch(e.target.value)}
                  placeholder="Tìm không dấu: tên, CCCD, Mã NV, phòng..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-page border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                />
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="py-8 text-center text-xs text-mu border border-dashed border-bdr2 rounded-xl">
                {stayHistory.length === 0 && !historySearch.trim()
                  ? 'Chưa có hồ sơ công nhân nào được lưu trữ kể từ khi bật trigger worker_stay_history.'
                  : 'Không có hồ sơ lịch sử nào khớp từ khóa tìm kiếm.'}
              </div>
            ) : (
              <div className="overflow-x-auto border border-bdr rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-act/60 text-mu font-semibold border-b border-bdr">
                    <tr>
                      <th className="px-3 py-2.5">Họ và tên</th>
                      <th className="px-3 py-2.5">Mã NV / CCCD</th>
                      <th className="px-3 py-2.5">Đơn vị / SĐT</th>
                      <th className="px-3 py-2.5">Vị trí cũ</th>
                      <th className="px-3 py-2.5">Vào → Ra</th>
                      <th className="px-3 py-2.5 text-right">Số ngày ở</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bdr font-tabular">
                    {filteredHistory.slice(0, 80).map(h => (
                      <tr key={h.id} className="hover:bg-act/30">
                        <td className="px-3 py-2 font-bold text-tx">
                          <div>{h.ho_va_ten}</div>
                          <div className="text-[11px] font-normal text-mu">{h.gioi_tinh || '—'} · {h.ho_khau_tinh || '—'}</div>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px]">
                          <div className="text-tx">{h.ma_nv ? `#${h.ma_nv}` : '—'}</div>
                          <div className="text-mu">{h.cccd || '—'}</div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="text-tx truncate max-w-[180px]">{h.don_vi || '—'}</div>
                          <div className="text-[11px] text-mu">{h.so_dien_thoai || '—'}</div>
                        </td>
                        <td className="px-3 py-2 text-mu">
                          {[h.ktx, h.day, h.phong_so ? `P.${h.phong_so}` : '', h.giuong ? `G.${h.giuong}` : '']
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-mu">
                          <div>{h.ngay_vao_ktx || '—'} → {h.ngay_ra_ktx || h.archived_at.slice(0, 10)}</div>
                          {h.archived_by && <div className="font-sans text-[10px]">Bởi: {h.archived_by}</div>}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-tx">
                          {h.stay_days !== null ? `${h.stay_days} ngày` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
