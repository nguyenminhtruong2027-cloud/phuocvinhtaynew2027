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
  DailyOccupancySnapshot,
  WorkerStayHistoryRow,
  UPGRADE_MIGRATION_FILE,
  runDatabaseHealthAudit,
  repairDatabaseBedSync,
  captureDailyOccupancySnapshot,
  fetchDailyOccupancySnapshots,
  fetchWorkerStayHistory,
} from '@/lib/databaseUpgrade';

type TabKey = 'security' | 'integrity' | 'history';

const SECURITY_CHECK_META: Array<{
  key: keyof DatabaseHealthAuditReport['security_checks'];
  title: string;
  desc: string;
}> = [
  {
    key: 'attendance_locked',
    title: 'Khóa truy cập công khai bảng Điểm danh QR',
    desc: 'Chặn anon/public đọc trực tiếp attendance_sessions & attendance_records, dùng RPC bảo mật.',
  },
  {
    key: 'technician_isolated',
    title: 'Cách ly Kỹ thuật viên khỏi dữ liệu nhân sự (PII)',
    desc: 'Gỡ bỏ các policy SELECT mở rộng thừa trên workers / registrations / checkout_requests.',
  },
  {
    key: 'bed_reservations_fixed',
    title: 'Sửa thứ tự tham số phân quyền dãy trên Đặt giữ giường',
    desc: 'Chuẩn hóa can_access_block(ktx, day) trên bảng bed_reservations.',
  },
  {
    key: 'atomic_rpcs_ready',
    title: 'Giao dịch nguyên tử khóa hàng (FOR UPDATE)',
    desc: 'Kích hoạt swap_worker_beds_atomic & batch_assign_workers_atomic chống ghi đè đồng thời.',
  },
  {
    key: 'stay_history_trigger_ready',
    title: 'Trigger tự động lưu trữ lịch sử lưu trú đầy đủ',
    desc: 'Tự động chụp toàn bộ hồ sơ công nhân vào worker_stay_history trước khi xóa/check-out.',
  },
];

export default function DbHealthClient() {
  const { currentUser, isAdmin, loading: authLoading } = useAuth();
  const { refreshWorkers } = useWorkers();
  const { addLog } = useAudit();

  const [activeTab, setActiveTab] = useState<TabKey>('security');
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<DatabaseHealthAuditReport | null>(null);
  const [snapshots, setSnapshots] = useState<DailyOccupancySnapshot[]>([]);
  const [stayHistory, setStayHistory] = useState<WorkerStayHistoryRow[]>([]);

  const [repairing, setRepairing] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [snapshotDate, setSnapshotDate] = useState<string>(() => getVNDateString());
  const [snapshotKtxFilter, setSnapshotKtxFilter] = useState<string>('Tất cả KTX');
  const [historySearch, setHistorySearch] = useState('');
  const [copiedPath, setCopiedPath] = useState(false);

  const loadAll = useCallback(async (showToast = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [auditRes, snapRes, histRes] = await Promise.all([
        runDatabaseHealthAudit(),
        fetchDailyOccupancySnapshots(90),
        fetchWorkerStayHistory(200),
      ]);

      setMigrationMissing(auditRes.migrationMissing);
      if (auditRes.error) {
        setErrorMsg(auditRes.error);
      }
      setReport(auditRes.report);
      setSnapshots(snapRes.data || []);
      setStayHistory(histRes.data || []);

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

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(UPGRADE_MIGRATION_FILE);
      setCopiedPath(true);
      toast.success('Đã sao chép đường dẫn file SQL migration.');
      setTimeout(() => setCopiedPath(false), 2000);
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
      };
    }

    const secValues = Object.values(report.security_checks);
    const secPassed = secValues.filter(Boolean).length;
    const secTotal = secValues.length || 5;

    const existingTables = report.tables.filter(t => t.exists);
    const rlsTables = existingTables.filter(t => t.rls_enabled).length;

    const idxReady = report.indexes.filter(i => i.exists).length;
    const idxTotal = report.indexes.length || 1;

    const dupCount = report.integrity.duplicate_cccd.length + report.integrity.duplicate_ma_nv.length;
    const bedDrift = report.integrity.orphan_beds + report.integrity.unlinked_workers;
    const integrityIssues = dupCount + bedDrift;

    let score = 100;
    score -= (secTotal - secPassed) * 10;
    score -= Math.min(20, report.open_rls_warnings.length * 10);
    score -= Math.min(15, (existingTables.length - rlsTables) * 5);
    score -= Math.round(((idxTotal - idxReady) / idxTotal) * 15);
    if (bedDrift > 0) score -= Math.min(15, 5 + Math.ceil(bedDrift / 5));
    if (dupCount > 0) score -= Math.min(15, dupCount * 3);

    return {
      score: Math.max(0, Math.min(100, score)),
      secPassed,
      secTotal,
      idxReady,
      idxTotal,
      rlsTables,
      existingTables: existingTables.length,
      integrityIssues,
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
    const q = removeAccents(historySearch.trim()).toLowerCase();
    if (!q) return stayHistory;
    return stayHistory.filter(h => {
      const hay = removeAccents(
        `${h.ho_va_ten} ${h.ma_nv} ${h.cccd} ${h.so_dien_thoai} ${h.don_vi} ${h.ktx} ${h.day} ${h.phong_so}`
      ).toLowerCase();
      return hay.includes(q);
    });
  }, [stayHistory, historySearch]);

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
              Kiểm toán bảo mật RLS, chỉ mục hiệu năng, tự động sửa lệch Giường ↔ Công nhân, chốt Snapshot ngày &amp; tra cứu Lịch sử lưu trú.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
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

      {/* Migration Pending Notice */}
      {migrationMissing && (
        <div className="rounded-2xl tint-wn border border-wn/45 p-5 space-y-3">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-wn shrink-0 mt-0.5" />
            <div className="space-y-1.5 flex-1 min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-tx">
                Cần chạy file SQL nâng cấp trên Supabase SQL Editor để kích hoạt 5 gói tối ưu
              </h2>
              <p className="text-xs sm:text-sm text-tx/85 leading-relaxed">
                Mã nguồn ứng dụng đã sẵn sàng toàn bộ (có chế độ dự phòng an toàn nên hệ thống vẫn hoạt động bình thường). Để kích hoạt khóa bảo mật RLS, chỉ mục tăng tốc, giao dịch nguyên tử, bảng lưu trữ lịch sử lưu trú và chẩn đoán trực tiếp, hãy mở Supabase SQL Editor và chạy file sau:
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <code className="px-3 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono text-lnk break-all">
                  {UPGRADE_MIGRATION_FILE}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyPath()}
                  className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPath ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
                  <span>{copiedPath ? 'Đã sao chép' : 'Sao chép đường dẫn'}</span>
                </button>
              </div>
            </div>
          </div>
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
            <span>Lớp bảo mật RLS &amp; RPC</span>
            <ShieldCheck size={15} className="text-ok" />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {migrationMissing ? '—' : `${healthMetrics.secPassed}/${healthMetrics.secTotal}`}
          </div>
          <p className="text-[11px] text-mu">
            {report
              ? `${healthMetrics.rlsTables}/${healthMetrics.existingTables} bảng bật RLS · ${report.open_rls_warnings.length} cảnh báo mở`
              : 'Kiểm tra cô lập quyền theo vai trò'}
          </p>
        </div>

        <div className="bg-surf border border-bdr rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-mu font-semibold">
            <span>Lệch Giường / Trùng hồ sơ</span>
            <Wrench size={15} className={healthMetrics.integrityIssues > 0 ? 'text-wn' : 'text-ok'} />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {migrationMissing ? '—' : healthMetrics.integrityIssues}
          </div>
          <p className="text-[11px] text-mu">
            {report
              ? `${report.integrity.orphan_beds} giường mồ côi · ${report.integrity.unlinked_workers} CN chưa liên kết`
              : 'Rà soát đồng bộ bảng beds ↔ workers'}
          </p>
        </div>

        <div className="bg-surf border border-bdr rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-mu font-semibold">
            <span>Kho lưu trữ &amp; Snapshot</span>
            <History size={15} className="text-lnk" />
          </div>
          <div className="text-2xl font-extrabold font-tabular text-tx">
            {migrationMissing
              ? `${stayHistory.length + snapshots.length}`
              : `${report?.counts.stay_history ?? stayHistory.length}`}
          </div>
          <p className="text-[11px] text-mu">
            Hồ sơ rời KTX đã lưu · {report?.counts.daily_snapshots ?? snapshots.length} bản chốt ngày
          </p>
        </div>
      </div>

      {/* Segmented Tabs */}
      <div className="flex items-center gap-1.5 p-1 bg-surf border border-bdr rounded-2xl w-full sm:w-fit overflow-x-auto">
        {[
          { key: 'security' as TabKey, label: 'Bảo mật & Chỉ mục', icon: ShieldCheck },
          {
            key: 'integrity' as TabKey,
            label: `Toàn vẹn & Sửa lỗi${healthMetrics.integrityIssues > 0 ? ` (${healthMetrics.integrityIssues})` : ''}`,
            icon: Wrench,
          },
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
                <h2 className="text-sm sm:text-base font-bold text-tx">Kiểm toán 5 hạng mục bảo mật &amp; giao dịch lõi</h2>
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
                          <p className="text-xs sm:text-sm font-bold text-tx">{item.title}</p>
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
                <h2 className="text-sm sm:text-base font-bold text-tx">Chỉ mục tăng tốc &amp; Ràng buộc duy nhất</h2>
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

      {/* TAB 2: DATA INTEGRITY & 1-CLICK REPAIR */}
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

      {/* TAB 3: DAILY SNAPSHOTS & STAY HISTORY */}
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
                <h2 className="text-sm sm:text-base font-bold text-tx flex items-center gap-2">
                  <History size={16} className="text-lnk" />
                  <span>Kho Lưu Trữ Lịch Sử Lưu Trú Đầy Đủ ({filteredHistory.length})</span>
                </h2>
                <p className="text-xs text-mu mt-0.5">
                  Tự động sao lưu đầy đủ hồ sơ công nhân trước khi rời KTX, phục vụ tra cứu pháp lý và Tái nhập 1 chạm.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-mu" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={e => setHistorySearch(e.target.value)}
                  placeholder="Tìm tên, CCCD, Mã NV, đơn vị..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl bg-page border border-bdr2 text-xs text-tx focus:outline-none focus:border-pri2"
                />
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <div className="py-8 text-center text-xs text-mu border border-dashed border-bdr2 rounded-xl">
                {stayHistory.length === 0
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
                    {filteredHistory.slice(0, 60).map(h => (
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
