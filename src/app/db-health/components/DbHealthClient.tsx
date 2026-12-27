'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { healthScore } from '@/lib/healthScore';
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
  FileWarning,
  Trash2,
  Gauge,
  Radio,
  Wand2,
  SlidersHorizontal,
  RotateCcw,
  Save,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useAudit } from '@/context/AuditContext';
import { removeAccents } from '@/data/workers';
import {recentGaps} from '@/lib/operationReview';
import { getVNDateString } from '@/lib/vnDate';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { StatusTag } from '@/components/ui/StatusTag';
import { getActiveRealtimeChannelCount } from '@/lib/realtimeHub';
import { createClient } from '@/lib/supabase/client';
import { migrateLegacyEvidencePhotosToStorage } from '@/lib/disciplineService';
import {
  DEFAULT_OPERATIONAL_POLICY,
  fetchOperationalPolicy,
  loadOperationalPolicy,
  saveOperationalPolicy,
  type OperationalPolicy,
} from '@/lib/operationalConfig';
import {
  DatabaseHealthAuditReport,
  DatabaseStorageTelemetry,
  DailyOccupancySnapshot,
  WorkerStayHistoryRow,
  RetentionCleanupResult,
  QueryLatencyMetric,
  UPGRADE_MIGRATION_FILE,
  PHASE2_MIGRATION_FILE,
  PHASE3_MIGRATION_FILE,
  PHASE4_MIGRATION_FILE,
  RETENTION_FIX_MIGRATION_FILE,
  runDatabaseHealthAudit,
  repairDatabaseBedSync,
  runDatabaseHousekeeping,
  runDatabaseRetentionCleanup,
  normalizeAllDataCanonical,
  measureDatabaseQueryLatencies,
  resetPhase4RpcFlags,
  fetchDatabaseStorageTelemetry,
  captureDailyOccupancySnapshot,
  fetchDailyOccupancySnapshots,
  searchWorkerStayHistoryFast,
} from '@/lib/databaseUpgrade';
import LogQuotaAlertCard from './LogQuotaAlertCard';

type TabKey = 'security' | 'integrity' | 'storage' | 'history' | 'policy';

const SECURITY_CHECK_META: Array<{
  key: keyof DatabaseHealthAuditReport['security_checks'];
  title: string;
  desc: string;
  phase: 1 | 2 | 3 | 4;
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
  {
    key: 'stay_history_trigger_fixed',
    title: 'Sửa lỗi cột profiles.full_name trong Trigger Lịch sử Lưu trú',
    desc: 'Đảm bảo mỗi lần công nhân dọn ra hoặc bị xóa đều lưu chắc chắn vào worker_stay_history.',
    phase: 3,
  },
  {
    key: 'cron_snapshot_fixed',
    title: 'Tự động chốt Snapshot quân số hằng đêm qua pg_cron (23:55)',
    desc: 'Tách hàm nội bộ _capture_daily_occupancy_snapshot_internal chạy mượt khi auth.uid() IS NULL.',
    phase: 3,
  },
  {
    key: 'legacy_rls_cleaned',
    title: 'Dọn sạch policy cũ & siết vai trò trong can_access_block()',
    desc: 'Ngăn kỹ thuật viên vượt rào ghi/xóa trên workers, beds, facilities, room_units & duty_assignments.',
    phase: 3,
  },
  {
    key: 'shift_handover_hardened',
    title: 'Bảo mật Sổ Giao Ca 24/7 & niêm phong biên bản đã ký',
    desc: 'Cách ly kỹ thuật viên, chặn sửa biên bản đã xác nhận (trừ Admin) và chống trùng ca.',
    phase: 3,
  },
  {
    key: 'storage_anon_insert_blocked',
    title: 'Khóa upload ẩn danh (anon) trên bucket worker-avatars',
    desc: 'Chặn spam tệp từ bên ngoài để bảo vệ hạn mức 1 GB Supabase Storage miễn phí.',
    phase: 3,
  },
  {
    key: 'phase3_atomic_rpcs_ready',
    title: 'Giao dịch nguyên tử duyệt QR & cập nhật Tạm trú hàng loạt',
    desc: 'Kích hoạt approve_worker_registration_atomic & bulk_update_tam_tru_atomic khóa dòng an toàn.',
    phase: 3,
  },
  {
    key: 'cccd_tamtru_schema_ready',
    title: '13 cột CCCD/Tạm trú, Nhật ký đợt nộp & Cảnh báo hết hạn SQL',
    desc: 'Xác nhận đủ cột pháp lý CT01/ASM, bảng tam_tru_batches và RPC cảnh báo chuẩn kiểu DATE.',
    phase: 3,
  },
  {
    key: 'retention_cleanup_ready',
    title: 'Chính sách dọn gọn log cũ bảo vệ gói Supabase Free 500 MB',
    desc: 'Hỗ trợ xem trước & cắt tỉa nhật ký/đơn QR cũ >120–180 ngày mà giữ nguyên dữ liệu lõi.',
    phase: 3,
  },
  {
    key: 'phase4_canonical_triggers_ready',
    title: 'Trigger tự động chuẩn hóa dữ liệu gốc (KTX/Dãy/Phòng/Giường/CCCD/Ngày)',
    desc: 'Tự động chuẩn hóa định dạng DD/MM/YYYY, CCCD số sạch và tên vị trí ngay trước khi ghi vào PostgreSQL.',
    phase: 4,
  },
  {
    key: 'phase4_atomic_worker_rpcs_ready',
    title: 'Lưu & Xóa công nhân nguyên tử kèm chống ghi đè đồng thời (Optimistic Lock)',
    desc: 'Kích hoạt save_worker_atomic & delete_workers_atomic kiểm tra updated_at và khóa hàng giường FOR UPDATE.',
    phase: 4,
  },
  {
    key: 'phase4_dashboard_bootstrap_ready',
    title: 'Gói khởi động nhanh 1 vòng truy vấn (get_dashboard_bootstrap)',
    desc: 'Gộp cấu hình, nhân sự quản trị, giường bảo trì, QR chờ duyệt và biến động trong ngày thành 1 RPC duy nhất.',
    phase: 4,
  },
  {
    key: 'phase4_perf_indexes_ready',
    title: 'Bộ 7 chỉ mục tăng tốc lịch sử, nhật ký, giường & hồ sơ',
    desc: 'Tăng tốc truy vấn audit_logs, stay_history, entry/deletion log, lọc giường theo vị trí và đồng bộ updated_at.',
    phase: 4,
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
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('section') === 'history') setActiveTab('history');
  }, []);
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [phase2Missing, setPhase2Missing] = useState(false);
  const [phase3Missing, setPhase3Missing] = useState(false);
  const [phase4Missing, setPhase4Missing] = useState(false);
  const [roomLocksExtStatus, setRoomLocksExtStatus] = useState<'unknown' | 'ready' | 'missing'>('unknown');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<DatabaseHealthAuditReport | null>(null);
  const [telemetry, setTelemetry] = useState<DatabaseStorageTelemetry | null>(null);
  const [snapshots, setSnapshots] = useState<DailyOccupancySnapshot[]>([]);
  const [initialHistory, setInitialHistory] = useState<WorkerStayHistoryRow[]>([]);
  const [stayHistory, setStayHistory] = useState<WorkerStayHistoryRow[]>([]);
  const [usingTrigramSearch, setUsingTrigramSearch] = useState(false);
  const [searchingHistory, setSearchingHistory] = useState(false);

  const [repairing, setRepairing] = useState(false);
  const [housekeeping, setHousekeeping] = useState(false);
  const [normalizing, setNormalizing] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [retentionLoading, setRetentionLoading] = useState(false);
  const [retentionPreview, setRetentionPreview] = useState<RetentionCleanupResult | null>(null);
  const [latencies, setLatencies] = useState<QueryLatencyMetric[]>([]);
  const [measuringLatency, setMeasuringLatency] = useState(false);
  const [activeRealtimeChannels, setActiveRealtimeChannels] = useState<number>(0);
  const [auditRetentionDays, setAuditRetentionDays] = useState(180);
  const [qrRetentionDays, setQrRetentionDays] = useState(120);
  const [departedRetentionDays, setDepartedRetentionDays] = useState(90);
  const [opsRetentionDays, setOpsRetentionDays] = useState(180);
  const [migratingEvidence, setMigratingEvidence] = useState(false);
  const [evidenceMigrateNote, setEvidenceMigrateNote] = useState<string | null>(null);
  const snapshotDate = getVNDateString();
  const [snapshotKtxFilter, setSnapshotKtxFilter] = useState<string>('Tất cả KTX');
  const [historySearch, setHistorySearch] = useState('');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [policyDraft, setPolicyDraft] = useState<OperationalPolicy>(() => loadOperationalPolicy());
  const [savingPolicy, setSavingPolicy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchOperationalPolicy(false)
      .then(p => {
        if (active) setPolicyDraft(p);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSavePolicy = async () => {
    setSavingPolicy(true);
    try {
      const saved = await saveOperationalPolicy(
        policyDraft,
        currentUser?.name || currentUser?.email || 'Admin'
      );
      setPolicyDraft(saved);
      addLog(
        currentUser?.email || currentUser?.name || 'Admin',
        'UPDATE',
        `Cập nhật Ngưỡng vận hành: Tạm trú >${saved.tamTruOverdueDays} ngày (cảnh báo ${saved.tamTruWarnDays}n), Bào chữa ${saved.defenseDeadlineDays}n, Vắng đêm ${saved.absenceAlertNights} đêm, Giờ giới nghiêm ${saved.curfewHour}h, Lặp lỗi BT ≥${saved.repeatMaintenanceThreshold}`
      );
      toast.success('Đã lưu ngưỡng vận hành và đồng bộ toàn hệ thống.');
    } catch {
      toast.error('Không thể lưu cấu hình ngưỡng vận hành.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleResetPolicyDefaults = () => {
    setPolicyDraft({ ...DEFAULT_OPERATIONAL_POLICY });
  };

  const loadAll = useCallback(async (showToast = false) => {
    setLoading(true);
    setErrorMsg(null);
    resetPhase4RpcFlags();
    try {
      const [auditRes, telRes, snapRes, histRes, roomLocksExtRes] = await Promise.all([
        runDatabaseHealthAudit(),
        fetchDatabaseStorageTelemetry(),
        fetchDailyOccupancySnapshots(90),
        searchWorkerStayHistoryFast('', 120),
        createClient().from('room_locks').select('lock_mode,unlock_at').limit(1),
      ]);
      if (!roomLocksExtRes.error) {
        setRoomLocksExtStatus('ready');
      } else {
        const code = String(roomLocksExtRes.error.code || '');
        const msg = String(roomLocksExtRes.error.message || '').toLowerCase();
        if (code === '42703' || code === 'PGRST204' || msg.includes('lock_mode') || msg.includes('unlock_at')) {
          setRoomLocksExtStatus('missing');
        } else {
          setRoomLocksExtStatus('unknown');
        }
      }

      const hasReport = Boolean(auditRes.report);
      const checks = auditRes.report?.security_checks;
      const isP2Missing = !auditRes.migrationMissing && telRes.migrationMissing;
      const isP3Missing =
        !auditRes.migrationMissing &&
        !telRes.migrationMissing &&
        hasReport &&
        checks?.retention_cleanup_ready === false;
      const isP4Missing =
        !auditRes.migrationMissing &&
        !isP2Missing &&
        !isP3Missing &&
        hasReport &&
        checks?.phase4_canonical_triggers_ready === false;

      setMigrationMissing(auditRes.migrationMissing);
      setPhase2Missing(isP2Missing);
      setPhase3Missing(isP3Missing);
      setPhase4Missing(isP4Missing);
      if (auditRes.error) {
        setErrorMsg(auditRes.error);
      }
      setReport(auditRes.report);
      setTelemetry(telRes.telemetry);
      setSnapshots(snapRes.data || []);
      setInitialHistory(histRes.data || []);
      setStayHistory(histRes.data || []);
      setUsingTrigramSearch(histRes.usedServerTrigram);
      setLatencies([]);
      setActiveRealtimeChannels(getActiveRealtimeChannelCount());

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

  // Diagnostics must not block the security panel or slow ordinary admin navigation.
  useEffect(() => {
    if (authLoading || !isAdmin || loading || activeTab !== 'storage' || latencies.length) return;
    let active = true;
    setMeasuringLatency(true);
    void measureDatabaseQueryLatencies().then(metrics => {
      if (active) {
        setLatencies(metrics);
        setActiveRealtimeChannels(getActiveRealtimeChannelCount());
      }
    }).catch(() => {
      if (active) toast.error('Không thể đo tốc độ truy vấn.');
    }).finally(() => { if (active) setMeasuringLatency(false); });
    return () => { active = false; };
  }, [activeTab, authLoading, isAdmin, loading, latencies.length]);

  // Debounced server-side trigram search for stay history when Phase 2 is active
  useEffect(() => {
    if (!isAdmin || migrationMissing || !usingTrigramSearch || activeTab !== 'history') return;
    if (!historySearch.trim()) {
      setStayHistory(initialHistory);
      setSearchingHistory(false);
      return;
    }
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
  }, [activeTab, initialHistory, historySearch, isAdmin, migrationMissing, usingTrigramSearch]);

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
        if (!report?.security_checks?.housekeeping_ready) {
          setPhase2Missing(true);
        }
        toast.warning('Không gọi được hàm bảo trì trên Supabase. Vui lòng kiểm tra schema cache hoặc file SQL nâng cấp.');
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
    if (snapshotDate !== getVNDateString()) { toast.warning('Đã sang ngày mới. Vui lòng tải lại.'); return; }
    if (snapshots.some(s => s.snapshot_date === snapshotDate)) {
      toast.warning('Hôm nay đã có bản chốt. Không ghi đè số liệu.');
      return;
    }
    if (!window.confirm('Chốt số liệu hiện tại cho hôm nay? Bản này sẽ được giữ nguyên trong ngày.')) return;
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

  const handleMigrateLegacyEvidence = async () => {
    setMigratingEvidence(true);
    setEvidenceMigrateNote(null);
    try {
      const res = await migrateLegacyEvidencePhotosToStorage(100);
      if (!res.ok) {
        toast.error(res.error || 'Chưa thể chuyển ảnh kỷ luật sang Storage.');
        setEvidenceMigrateNote(res.error || 'Chưa thể chuyển ảnh.');
        return;
      }
      const freedKb = Math.round(res.freedBytesEstimate / 1024);
      const msg =
        res.migratedPhotos > 0
          ? `Đã chuyển ${res.migratedPhotos} ảnh (${res.migratedRows} biên bản), ước tính giải phóng ~${freedKb >= 1024 ? `${(freedKb / 1024).toFixed(1)} MB` : `${freedKb} KB`} trong CSDL.`
          : `Đã quét ${res.scannedRows} biên bản — không còn ảnh base64 cũ trong CSDL.`;
      setEvidenceMigrateNote(msg);
      toast.success(msg);
    } finally {
      setMigratingEvidence(false);
    }
  };

  const handleRetentionCleanup = async (dryRun: boolean) => {
    setRetentionLoading(true);
    try {
      const res = await runDatabaseRetentionCleanup(auditRetentionDays, qrRetentionDays, dryRun, {
        departedDays: departedRetentionDays,
        handoverDays: opsRetentionDays,
        ticketDays: opsRetentionDays,
        attendanceDays: opsRetentionDays,
      });
      if (res.rpcMissing) {
        if (!report?.security_checks?.retention_cleanup_ready) {
          setPhase3Missing(true);
        }
        toast.warning('Chưa tìm thấy hàm dọn gọn log cũ trên Supabase. Vui lòng chạy bản vá nhỏ fix_retention_cleanup_audit_logs_column.sql (không cần chạy lại Giai đoạn 3).');
        return;
      }
      if (res.error || !res.result?.ok) {
        const errLower = (res.error || '').toLowerCase();
        if (errLower.includes('created_at') && errLower.includes('does not exist')) {
          toast.error(
            `Hàm dọn gọn log cũ trên Supabase đang tham chiếu nhầm cột audit_logs.created_at (đúng phải là timestamp). Vui lòng chạy duy nhất bản vá nhỏ: ${RETENTION_FIX_MIGRATION_FILE}`
          );
          void handleCopyPath(RETENTION_FIX_MIGRATION_FILE);
          return;
        }
        toast.error(res.error || res.result?.error || 'Không thể chạy dọn gọn log cũ.');
        return;
      }
      setRetentionPreview(res.result);
      if (dryRun) {
        toast.info(
          `Xem trước: tìm thấy ${res.result.total_affected} bản ghi log/đơn cũ có thể giải phóng (chưa xóa gì).`
        );
      } else {
        toast.success(`Đã dọn gọn ${res.result.total_affected} bản ghi log/đơn cũ an toàn.`);
        const r = res.result;
        const extraSummary = [
          r.departed_affected ? `${r.departed_affected} rời KTX` : '',
          r.handovers_affected ? `${r.handovers_affected} bàn giao ca` : '',
          r.tickets_affected ? `${r.tickets_affected} phiếu sửa chữa` : '',
          r.attendance_affected ? `${r.attendance_affected} điểm danh phòng` : '',
          r.entry_logs_affected ? `${r.entry_logs_affected} lịch sử vào ở` : '',
        ].filter(Boolean).join(', ');
        addLog(
          currentUser?.name || currentUser?.email || 'Admin',
          'BED_REASSIGN',
          `Dọn gọn CSDL (Retention): xóa ${r.audit_logs_affected} audit_logs (>${r.audit_days} ngày), ${r.registrations_affected + r.checkouts_affected} đơn QR cũ (>${r.processed_qr_days} ngày), ${r.reservations_affected} giữ chỗ cũ${extraSummary ? `, ${extraSummary}` : ''}.`
        );
        await loadAll(false);
      }
    } finally {
      setRetentionLoading(false);
    }
  };

  const handleNormalizeCanonical = async () => {
    setNormalizing(true);
    try {
      const res = await normalizeAllDataCanonical();
      if (res.rpcMissing) {
        if (!report?.security_checks?.phase4_canonical_triggers_ready) {
          setPhase4Missing(true);
        }
        toast.warning('Không tìm thấy hàm chuẩn hóa dữ liệu trên Supabase. Vui lòng chạy bản bổ sung an toàn 20261223150000_db_health_audit_and_missing_schema_safe.sql.');
        return;
      }
      if (res.error || !res.result?.ok) {
        toast.error(res.error || res.result?.error || 'Chuẩn hóa dữ liệu thất bại.');
        return;
      }
      const r = res.result;
      toast.success(
        `Đã chuẩn hóa xong: ${r.workers_normalized} công nhân, ${r.beds_normalized} giường, ${r.facilities_normalized} phòng CSVC và dọn ${r.garbage_beds_removed} giường rác.`
      );
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'BED_REASSIGN',
        `Chuẩn hóa dữ liệu chuẩn gốc (GĐ 4): ${r.workers_normalized} CN, ${r.beds_normalized} giường, ${r.facilities_normalized} phòng CSVC, xóa ${r.garbage_beds_removed} giường rác.`
      );
      await Promise.all([loadAll(false), refreshWorkers()]);
    } finally {
      setNormalizing(false);
    }
  };

  const handleMeasureLatency = async () => {
    setMeasuringLatency(true);
    try {
      const metrics = await measureDatabaseQueryLatencies();
      setLatencies(metrics);
      setActiveRealtimeChannels(getActiveRealtimeChannelCount());
      toast.success('Đã cập nhật kết quả đo tốc độ truy vấn thực tế.');
    } finally {
      setMeasuringLatency(false);
    }
  };

  const healthMetrics = useMemo(() => {
    if (!report) {
      return {
        score: null, deductions: [], unknown: 0,
        secPassed: 0,
        secTotal: SECURITY_CHECK_META.length,
        idxReady: 0,
        idxTotal: 0,
        rlsTables: 0,
        existingTables: 0,
        integrityIssues: 0,
        housekeepingPending: 0,
        formattingIssues: 0,
      };
    }

    const secPassed = SECURITY_CHECK_META.filter(m => report.security_checks[m.key] === true).length;
    const secTotal = SECURITY_CHECK_META.length;

    const existingTables = report.tables.filter(t => t.exists);
    const rlsTables = existingTables.filter(t => t.rls_enabled).length;

    const idxReady = report.indexes.filter(i => i.exists).length;
    const idxTotal = report.indexes.length;

    const dupCount = report.integrity.duplicate_cccd.length + report.integrity.duplicate_ma_nv.length;
    const bedDrift = report.integrity.orphan_beds + report.integrity.unlinked_workers;
    const housekeepingPending =
      (report.integrity.expired_reservations ?? 0) + (report.integrity.stale_attendance_sessions ?? 0);
    const formattingIssues =
      (report.integrity.unnormalized_dates ?? 0) +
      (report.integrity.unnormalized_cccd ?? 0) +
      (report.integrity.unnormalized_locations ?? 0) +
      (report.integrity.garbage_beds ?? 0);
    const integrityIssues = dupCount + bedDrift + housekeepingPending + formattingIssues;

    const unknown = SECURITY_CHECK_META.filter(m => typeof report.security_checks[m.key] !== 'boolean').length;
    return {
      ...healthScore({
        secPassed, secTotal, unknown, warnings: report.open_rls_warnings.length,
        unprotected: existingTables.length - rlsTables, idxReady, idxTotal,
        bedDrift, dupCount, formattingIssues,
      }),
      unknown,
      secPassed,
      secTotal,
      idxReady,
      idxTotal,
      rlsTables,
      existingTables: existingTables.length,
      integrityIssues,
      housekeepingPending,
      formattingIssues,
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
    healthMetrics.score === null ? 'amber' : healthMetrics.score >= 90 ? 'teal' : healthMetrics.score >= 70 ? 'amber' : 'rose';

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
                <StatusTag tone={scoreTone}>{healthMetrics.score === null ? 'Chưa đủ dữ liệu' : `Điểm sức khỏe: ${healthMetrics.score}/100`}</StatusTag>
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
                Hãy mở Supabase SQL Editor và chạy lần lượt các file nâng cấp dưới đây:
              </p>
              <div className="flex flex-col gap-2 pt-1">
                {[
                  UPGRADE_MIGRATION_FILE,
                  PHASE2_MIGRATION_FILE,
                  PHASE3_MIGRATION_FILE,
                  RETENTION_FIX_MIGRATION_FILE,
                  PHASE4_MIGRATION_FILE,
                ].map(file => (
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

      {/* Phase 2 / Phase 3 / Phase 4 Migration Pending Notice */}
      {!migrationMissing &&
        healthMetrics.secPassed < healthMetrics.secTotal &&
        (phase2Missing || phase3Missing || phase4Missing) &&
        (() => {
        const nextFile = phase2Missing
          ? PHASE2_MIGRATION_FILE
          : phase3Missing
            ? RETENTION_FIX_MIGRATION_FILE
            : PHASE4_MIGRATION_FILE;
        const bannerTitle = phase2Missing
          ? 'Thiếu RPC thống kê dung lượng & bảo trì định kỳ (kiểm tra trước khi chạy; không ghi đè RPC v3 đang chạy)'
          : phase3Missing
            ? 'Thiếu hàm dọn gọn log cũ — chỉ cần chạy bản vá nhỏ bên dưới (không chạy lại Giai đoạn 3)'
            : 'Có bản bổ sung CSDL an toàn Giai đoạn 4 & Hub V2 (không ghi đè RPC v3 đang chạy; bổ sung Trigger chuẩn hóa, gói khởi động nhanh, 7 chỉ mục & ktx_zone_events)';
        return (
          <div className="rounded-2xl tint-wn border border-wn/45 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Zap size={18} className="text-wn shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <p className="text-xs sm:text-sm font-bold text-tx">{bannerTitle}</p>
                <code className="inline-block px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-[11px] font-mono text-lnk break-all">
                  {nextFile}
                </code>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyPath(nextFile)}
              className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-semibold text-tx inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copiedPath === nextFile ? (
                <Check size={13} className="text-ok" />
              ) : (
                <Copy size={13} />
              )}
              <span>
                {copiedPath === nextFile ? 'Đã sao chép' : 'Sao chép tên file'}
              </span>
            </button>
          </div>
        );
      })()}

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
            {migrationMissing || healthMetrics.score === null ? '—' : `${healthMetrics.score}%`}
          </div>
          <p className="text-[11px] text-mu">
            {report?.audited_at
              ? `Quét lúc ${new Date(report.audited_at).toLocaleTimeString('vi-VN')}`
              : 'Chưa có kết quả quét'}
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

      <LogQuotaAlertCard
        telemetry={telemetry}
        busy={retentionLoading}
        onOpenRetention={() => {
          setActiveTab('storage');
          void handleRetentionCleanup(true);
        }}
      />

      {report && !migrationMissing && healthMetrics.score !== 100 && (
        <section className="rounded-2xl border border-bdr bg-surf p-4 space-y-2 text-sm text-tx">
          <h2 className="font-bold">{healthMetrics.score === null ? 'Cần xác minh thêm' : 'Chi tiết điểm bị trừ'}</h2>
          {healthMetrics.score === null ? (
            <p>{healthMetrics.unknown > 0 && `Còn ${healthMetrics.unknown} tiêu chí bảo mật chưa xác minh. `}
              {!healthMetrics.idxTotal && 'Chưa nhận được danh sách chỉ mục. '}
              Hãy quét lại và đối chiếu phiên bản báo cáo trước khi chạy SQL.</p>
          ) : healthMetrics.deductions.map(d => (
            <div key={d.label} className="flex justify-between gap-3">
              <span>{d.label} ({d.count})</span>
              <strong className="shrink-0 text-wn">{d.points ? `−${d.points} điểm` : '0 điểm sau làm tròn'}</strong>
            </div>
          ))}
        </section>
      )}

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
          { key: 'policy' as TabKey, label: 'Ngưỡng vận hành', icon: SlidersHorizontal },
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
                  const passed = report.security_checks[item.key] === true;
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
                            {item.phase === 3 && (
                              <StatusTag tone="teal">GĐ 3</StatusTag>
                            )}
                            {item.phase === 4 && (
                              <StatusTag tone="blue">GĐ 4</StatusTag>
                            )}
                          </div>
                          <p className="text-[11px] sm:text-xs text-mu mt-0.5">{item.desc}</p>
                        </div>
                      </div>
                      <StatusTag tone={passed ? 'teal' : 'amber'}>
                        {passed ? 'Đạt' : report.security_checks[item.key] === false ? 'Chưa đạt' : 'Chưa xác minh'}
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

            {/* Optional room_locks extended columns info (does not affect 100/100 score) */}
            <div className="pt-2 border-t border-bdr/70 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-mu">Cột mở rộng tùy chọn (không trừ điểm)</p>
              <div className="p-3 rounded-xl bg-page/60 border border-bdr flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-tx">room_locks.lock_mode &amp; unlock_at</p>
                  <p className="text-[11px] text-mu mt-0.5 leading-relaxed">
                    Hỗ trợ 2 chế độ khóa phòng (chặn xếp mới / phong tỏa toàn phòng) và ngày dự kiến mở khóa.
                  </p>
                  {roomLocksExtStatus === 'missing' && (
                    <button
                      type="button"
                      onClick={() => void handleCopyPath('supabase/migrations/20261223170000_room_locks_mode_and_expiry.sql')}
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-mono text-lnk hover:underline cursor-pointer"
                    >
                      {copiedPath === 'supabase/migrations/20261223170000_room_locks_mode_and_expiry.sql' ? (
                        <Check size={12} className="text-ok" />
                      ) : (
                        <Copy size={12} />
                      )}
                      <span>20261223170000_room_locks_mode_and_expiry.sql</span>
                    </button>
                  )}
                </div>
                <StatusTag tone={roomLocksExtStatus === 'ready' ? 'teal' : roomLocksExtStatus === 'missing' ? 'amber' : 'blue'}>
                  {roomLocksExtStatus === 'ready'
                    ? 'Sẵn sàng'
                    : roomLocksExtStatus === 'missing'
                    ? 'Chưa bổ sung'
                    : 'Chưa xác định'}
                </StatusTag>
              </div>
            </div>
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
                    {telemetry.pg_cron_enabled ? 'Có bộ lập lịch · Kiểm tra lịch sử chốt' : 'Chốt thủ công'}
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

          {/* Canonical Data Normalization & Legacy Garbage Sweeper (Phase 4) */}
          <div className="bg-surf border border-bdr rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <Wand2 size={18} className="text-lnk" />
                <h2 className="text-base font-bold text-tx">Chuẩn Hóa Định Dạng &amp; Dọn Giường Rác (Canonical Engine)</h2>
                <StatusTag tone="blue">GĐ 4</StatusTag>
              </div>
              <p className="text-xs sm:text-sm text-mu max-w-2xl">
                Đồng nhất toàn bộ dữ liệu cũ về chuẩn duy nhất: ngày <code>DD/MM/YYYY</code>, CCCD chỉ giữ chữ số sạch, tên KTX/Dãy/Phòng/Giường thống nhất và tự động dọn các bản ghi giường trống lệch chuẩn (<code>101</code>, <code>P.1</code>...) không còn người ở.
              </p>
              {report && (
                <div className="flex items-center gap-2.5 pt-1 flex-wrap text-xs">
                  <StatusTag tone={(report.integrity.unnormalized_dates ?? 0) > 0 ? 'amber' : 'teal'}>
                    Ngày lệch chuẩn: {report.integrity.unnormalized_dates ?? 0}
                  </StatusTag>
                  <StatusTag tone={(report.integrity.unnormalized_cccd ?? 0) > 0 ? 'amber' : 'teal'}>
                    CCCD chứa ký tự thừa: {report.integrity.unnormalized_cccd ?? 0}
                  </StatusTag>
                  <StatusTag tone={(report.integrity.unnormalized_locations ?? 0) > 0 ? 'amber' : 'teal'}>
                    Vị trí chưa chuẩn: {report.integrity.unnormalized_locations ?? 0}
                  </StatusTag>
                  <StatusTag tone={(report.integrity.garbage_beds ?? 0) > 0 ? 'amber' : 'teal'}>
                    Giường trống rác: {report.integrity.garbage_beds ?? 0}
                  </StatusTag>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={normalizing || migrationMissing || phase4Missing}
              onClick={() => void handleNormalizeCanonical()}
              className="px-4 py-2.5 rounded-xl bg-act hover:bg-page border border-bdr2 text-tx text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {normalizing ? <Loader2 size={15} className="animate-spin text-pri2" /> : <Wand2 size={15} className="text-lnk" />}
              <span>Chuẩn hóa &amp; Dọn rác 1 chạm</span>
            </button>
          </div>

          {/* Server-Side Legal Expiry Alerts Card (Phase 3) */}
          {report?.legal_alerts && (
            <div className="bg-surf border border-bdr rounded-2xl p-5 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <FileWarning size={18} className="text-wn" />
                  <h2 className="text-base font-bold text-tx">Cảnh Báo Pháp Lý Tạm Trú &amp; Hạn CCCD (Chuẩn ngày SQL)</h2>
                  <StatusTag tone="blue">{report.legal_alerts.batches_count} đợt nộp DVC</StatusTag>
                </div>
                <Link
                  href="/worker-management"
                  className="px-3 py-1.5 rounded-xl bg-act hover:bg-page border border-bdr2 text-xs font-semibold text-lnk inline-flex items-center gap-1.5 w-fit"
                >
                  <span>Mở Quản lý Công nhân</span>
                  <ArrowUpRight size={13} />
                </Link>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                <div className="p-3 rounded-xl bg-page/60 border border-bdr">
                  <p className="text-[11px] text-mu font-semibold">Tạm trú đã hết hạn</p>
                  <p className={`text-xl font-extrabold font-tabular mt-0.5 ${report.legal_alerts.tam_tru_expired > 0 ? 'text-dgr' : 'text-ok'}`}>
                    {report.legal_alerts.tam_tru_expired}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-page/60 border border-bdr">
                  <p className="text-[11px] text-mu font-semibold">Tạm trú sắp hết hạn ≤15N</p>
                  <p className={`text-xl font-extrabold font-tabular mt-0.5 ${report.legal_alerts.tam_tru_expiring_soon > 0 ? 'text-wn' : 'text-ok'}`}>
                    {report.legal_alerts.tam_tru_expiring_soon}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-page/60 border border-bdr">
                  <p className="text-[11px] text-mu font-semibold">Quá 7 ngày chưa ĐK TT</p>
                  <p className={`text-xl font-extrabold font-tabular mt-0.5 ${report.legal_alerts.tam_tru_unregistered_overdue > 0 ? 'text-dgr' : 'text-ok'}`}>
                    {report.legal_alerts.tam_tru_unregistered_overdue}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-page/60 border border-bdr">
                  <p className="text-[11px] text-mu font-semibold">CCCD đã hết hạn</p>
                  <p className={`text-xl font-extrabold font-tabular mt-0.5 ${report.legal_alerts.cccd_expired > 0 ? 'text-dgr' : 'text-ok'}`}>
                    {report.legal_alerts.cccd_expired}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-page/60 border border-bdr">
                  <p className="text-[11px] text-mu font-semibold">CCCD sắp hết hạn ≤30N</p>
                  <p className={`text-xl font-extrabold font-tabular mt-0.5 ${report.legal_alerts.cccd_expiring_soon > 0 ? 'text-wn' : 'text-ok'}`}>
                    {report.legal_alerts.cccd_expiring_soon}
                  </p>
                </div>
              </div>

              {report.legal_alerts.urgent_items && report.legal_alerts.urgent_items.length > 0 && (
                <div className="divide-y divide-bdr border border-bdr rounded-xl overflow-hidden">
                  {report.legal_alerts.urgent_items.slice(0, 8).map(item => (
                    <div key={item.id} className="px-3.5 py-2 bg-page/40 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <span className="font-bold text-tx">{item.ho_va_ten}</span>
                        <span className="text-mu font-mono ml-2">{item.cccd || item.ma_nv || '—'}</span>
                        <span className="text-mu ml-2">· {[item.day, item.phong_so ? `P.${item.phong_so}` : ''].filter(Boolean).join(' ')}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusTag
                          tone={
                            item.alert_type === 'tam_tru_expired' ||
                            item.alert_type === 'cccd_expired' ||
                            item.alert_type === 'tam_tru_overdue'
                              ? 'rose'
                              : 'amber'
                          }
                        >
                          {item.alert_type === 'tam_tru_expired'
                            ? `TT hết hạn (${item.tam_tru_het_han})`
                            : item.alert_type === 'cccd_expired'
                              ? `CCCD hết hạn (${item.cccd_ngay_het_han})`
                              : item.alert_type === 'tam_tru_overdue'
                                ? `Chưa ĐK từ ${item.ngay_vao_ktx}`
                                : item.alert_type === 'tam_tru_expiring'
                                  ? `TT hạn ${item.tam_tru_het_han}`
                                  : `CCCD hạn ${item.cccd_ngay_het_han}`}
                        </StatusTag>
                        <Link
                          href={`/worker-management?search=${encodeURIComponent(item.cccd || item.ho_va_ten)}`}
                          className="text-lnk hover:underline font-semibold inline-flex items-center gap-0.5"
                        >
                          <span>Mở</span>
                          <ArrowUpRight size={12} />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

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

      {/* TAB 3: STORAGE & PERFORMANCE TELEMETRY (PHASE 2 + PHASE 4) */}
      {activeTab === 'storage' && (
        <div className="space-y-4">
          {/* Live Query Latency & Shared Realtime Hub Monitor (Phase 4) */}
          <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-tx flex items-center gap-2 flex-wrap">
                  <Gauge size={16} className="text-lnk" />
                  <span>Đo Tốc Độ Truy Vấn Thực Tế &amp; Trục Realtime Hợp Nhất</span>
                  <StatusTag tone="blue">GĐ 4</StatusTag>
                </h2>
                <p className="text-xs text-mu mt-0.5">
                  Theo dõi độ trễ mạng thực tế đến Supabase PostgreSQL và số kênh WebSocket đang mở trong phiên trình duyệt này.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <StatusTag mono tone={activeRealtimeChannels <= 8 ? 'teal' : 'amber'} icon={Radio}>
                  Realtime Hub: {activeRealtimeChannels} kênh
                </StatusTag>
                <button
                  type="button"
                  disabled={loading || measuringLatency}
                  onClick={() => void handleMeasureLatency()}
                  className="px-3 py-1.5 rounded-xl bg-act hover:bg-page border border-bdr2 text-xs font-bold text-tx inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={13} className={measuringLatency ? 'animate-spin text-pri2' : 'text-lnk'} />
                  <span>Đo lại tốc độ</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {latencies.map(m => {
                const tone =
                  m.status === 'fast'
                    ? 'teal'
                    : m.status === 'normal'
                      ? 'blue'
                      : m.status === 'slow'
                        ? 'amber'
                        : 'slate';
                const statusLabel =
                  m.status === 'fast'
                    ? 'Rất nhanh'
                    : m.status === 'normal'
                      ? 'Ổn định'
                      : m.status === 'slow'
                        ? 'Chậm'
                        : 'Chưa bật RPC';
                return (
                  <div key={m.key} className="p-3 rounded-xl bg-page/60 border border-bdr space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-mu truncate" title={m.label}>
                        {m.label}
                      </span>
                      <StatusTag tone={tone}>{statusLabel}</StatusTag>
                    </div>
                    <div className="text-xl font-extrabold font-tabular text-tx">
                      {m.status === 'missing' ? '—' : `${m.ms} ms`}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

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

          {/* Free-Tier 500MB Quota Meter + Safe Data Retention Pruning (Phase 3) */}
          <div className="pt-2 border-t border-bdr space-y-3">
            {telemetry && (
              <div className="rounded-xl bg-page/60 border border-bdr p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-tx">Mức sử dụng gói Supabase Free (Giới hạn 500 MB)</span>
                  <span className="font-mono font-bold text-lnk">
                    {telemetry.total_pretty} / 500 MB ({((telemetry.total_bytes / (500 * 1024 * 1024)) * 100).toFixed(2)}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-act overflow-hidden">
                  <div
                    className="h-full rounded-full bg-ok2 transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(1, (telemetry.total_bytes / (500 * 1024 * 1024)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="rounded-xl bg-page/60 border border-bdr p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <Trash2 size={16} className="text-lnk" />
                  <h3 className="text-sm font-bold text-tx">Dọn Gọn Log Cũ An Toàn (Data Retention Guard)</h3>
                  <StatusTag tone="teal">GĐ 3</StatusTag>
                </div>
                <p className="text-xs text-mu max-w-2xl">
                  Dọn gọn nhật ký thao tác (<code>audit_logs</code>), đơn QR đã xử lý, giữ giường, rời KTX, bàn giao ca đã xác nhận, phiếu bảo trì đã xong, điểm danh phòng và lịch sử vào ở quá hạn lưu trữ.{' '}
                  <strong className="text-tx">Tuyệt đối giữ nguyên</strong> hồ sơ công nhân đang ở, danh sách đen, kỷ luật và nhật ký đợt nộp tạm trú.
                </p>
                <div className="flex items-center gap-3 flex-wrap pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-mu">
                    <span>Giữ nhật ký:</span>
                    <select
                      value={auditRetentionDays}
                      onChange={e => setAuditRetentionDays(Number(e.target.value))}
                      className="px-2 py-1 rounded-lg bg-surf border border-bdr2 text-tx font-mono font-semibold"
                    >
                      <option value={90}>90 ngày</option>
                      <option value={180}>180 ngày (khuyên dùng)</option>
                      <option value={365}>365 ngày</option>
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-mu">
                    <span>Giữ đơn QR đã duyệt/từ chối:</span>
                    <select
                      value={qrRetentionDays}
                      onChange={e => setQrRetentionDays(Number(e.target.value))}
                      className="px-2 py-1 rounded-lg bg-surf border border-bdr2 text-tx font-mono font-semibold"
                    >
                      <option value={60}>60 ngày</option>
                      <option value={120}>120 ngày (khuyên dùng)</option>
                      <option value={180}>180 ngày</option>
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-mu">
                    <span>Giữ rời KTX:</span>
                    <select
                      value={departedRetentionDays}
                      onChange={e => setDepartedRetentionDays(Number(e.target.value))}
                      className="px-2 py-1 rounded-lg bg-surf border border-bdr2 text-tx font-mono font-semibold"
                    >
                      <option value={60}>60 ngày</option>
                      <option value={90}>90 ngày (khuyên dùng)</option>
                      <option value={180}>180 ngày</option>
                      <option value={365}>365 ngày</option>
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-mu">
                    <span>Giữ ca / bảo trì / ĐD phòng:</span>
                    <select
                      value={opsRetentionDays}
                      onChange={e => setOpsRetentionDays(Number(e.target.value))}
                      className="px-2 py-1 rounded-lg bg-surf border border-bdr2 text-tx font-mono font-semibold"
                    >
                      <option value={90}>90 ngày</option>
                      <option value={180}>180 ngày (khuyên dùng)</option>
                      <option value={365}>365 ngày</option>
                    </select>
                  </label>
                </div>
                {retentionPreview && (
                  <div className="flex items-center gap-2 flex-wrap pt-1 text-[11px]">
                    <StatusTag tone={retentionPreview.dry_run ? 'blue' : 'teal'}>
                      {retentionPreview.dry_run ? 'Kết quả xem trước' : 'Đã dọn xong'}: {retentionPreview.total_affected} dòng
                    </StatusTag>
                    <span className="text-mu font-mono">
                      audit_logs: {retentionPreview.audit_logs_affected} · QR ĐK: {retentionPreview.registrations_affected} · QR Dọn ra: {retentionPreview.checkouts_affected} · Giữ giường: {retentionPreview.reservations_affected}
                      {typeof retentionPreview.departed_affected === 'number' ? ` · Rời KTX: ${retentionPreview.departed_affected}` : ''}
                      {typeof retentionPreview.handovers_affected === 'number' ? ` · Bàn giao ca: ${retentionPreview.handovers_affected}` : ''}
                      {typeof retentionPreview.tickets_affected === 'number' ? ` · Bảo trì xong: ${retentionPreview.tickets_affected}` : ''}
                      {typeof retentionPreview.attendance_affected === 'number' ? ` · ĐD phòng: ${retentionPreview.attendance_affected}` : ''}
                      {typeof retentionPreview.entry_logs_affected === 'number' ? ` · LS vào ở: ${retentionPreview.entry_logs_affected}` : ''}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  disabled={retentionLoading || migrationMissing || phase3Missing}
                  onClick={() => void handleRetentionCleanup(true)}
                  className="px-3.5 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-tx text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {retentionLoading ? <Loader2 size={14} className="animate-spin text-pri2" /> : <Search size={14} className="text-lnk" />}
                  <span>Xem trước số dòng</span>
                </button>
                <button
                  type="button"
                  disabled={retentionLoading || migrationMissing || phase3Missing}
                  onClick={() => void handleRetentionCleanup(false)}
                  className="px-3.5 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {retentionLoading ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  <span>Dọn gọn ngay</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-page/60 border border-bdr p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Camera size={16} className="text-lnk" />
                  <h3 className="text-sm font-bold text-tx">Chuyển Ảnh Bằng Chứng Kỷ Luật Cũ Sang Storage</h3>
                </div>
                <p className="text-xs text-mu max-w-2xl">
                  Quét các biên bản cũ còn lưu ảnh dạng base64 trong Postgres và chuyển lên bucket <code>discipline-evidence</code> để giảm dung lượng CSDL & tăng tốc tải.
                </p>
                {evidenceMigrateNote && (
                  <p className="text-[11px] font-medium text-tx pt-0.5">{evidenceMigrateNote}</p>
                )}
              </div>
              <button
                type="button"
                disabled={migratingEvidence}
                onClick={() => void handleMigrateLegacyEvidence()}
                className="px-3.5 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-tx text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
              >
                {migratingEvidence ? <Loader2 size={14} className="animate-spin text-pri2" /> : <HardDrive size={14} className="text-lnk" />}
                <span>Chuyển ảnh cũ (100 dòng/lượt)</span>
              </button>
            </div>
          </div>
          </div>
        </div>
      )}

      {/* TAB 4: DAILY SNAPSHOTS & STAY HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {snapshots.length > 0 && (() => {
            const gaps = recentGaps(snapshotDate, snapshots.filter(s => s.ktx === snapshotKtxFilter).map(s => s.snapshot_date));
            return gaps.length > 0 && <p className="rounded-xl border border-bdr bg-surf p-3 text-xs text-wn">
              Chưa thấy bản chốt của {snapshotKtxFilter} trong {gaps.length}/7 ngày trước · {gaps.map(d => d.split('-').reverse().join('/')).join(', ')}. Không dùng quân số hôm nay để điền ngày cũ.
            </p>;
          })()}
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
                <span className="text-xs text-mu">{snapshotDate.split("-").reverse().join("/")}</span>
                <button
                  type="button"
                  disabled={capturing || migrationMissing}
                  onClick={() => void handleCaptureSnapshot()}
                  className="px-3 py-1.5 rounded-xl bg-pri text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {capturing ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
                  <span>Chốt hôm nay</span>
                </button>
              </div>
            </div>

            {filteredSnapshots.length === 0 ? (
              <div className="py-8 text-center text-xs text-mu border border-dashed border-bdr2 rounded-xl">
                Chưa có bản chốt số liệu nào cho &ldquo;{snapshotKtxFilter}&rdquo;. Bấm &ldquo;Chốt hôm nay&rdquo; để tạo bản ghi đầu tiên.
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

      {/* TAB 5: UNIFIED OPERATIONAL POLICY THRESHOLDS */}
      {activeTab === 'policy' && (
        <div className="bg-surf border border-bdr rounded-2xl p-4 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-bdr">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-tx flex items-center gap-2">
                <SlidersHorizontal size={16} className="text-lnk" />
                <span>Cấu hình Ngưỡng Vận Hành Chuẩn (Đồng bộ toàn hệ thống)</span>
              </h2>
              <p className="text-xs text-mu mt-1">
                Một nguồn chuẩn duy nhất áp dụng đồng thời cho Trang Tổng quan, Hộp việc đầu ca, Radar rủi ro và Chuông thông báo.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleResetPolicyDefaults}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-page hover:bg-act border border-bdr2 text-xs font-semibold text-mu hover:text-tx transition-colors cursor-pointer"
              >
                <RotateCcw size={13} />
                <span>Mặc định</span>
              </button>
              <button
                type="button"
                onClick={handleSavePolicy}
                disabled={savingPolicy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-pri text-white text-xs font-bold hover:opacity-95 disabled:opacity-60 transition-opacity cursor-pointer"
              >
                {savingPolicy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                <span>Lưu &amp; Áp dụng ngay</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="p-3.5 rounded-xl bg-page/70 border border-bdr space-y-2">
              <label className="block text-xs font-bold text-tx">Quá hạn đăng ký tạm trú (ngày)</label>
              <input
                type="number"
                min={1}
                max={30}
                value={policyDraft.tamTruOverdueDays}
                onChange={e =>
                  setPolicyDraft(p => ({ ...p, tamTruOverdueDays: Number(e.target.value) || 1 }))
                }
                className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-sm font-mono font-tabular font-bold text-tx"
              />
              <p className="text-[11px] text-mu leading-relaxed">
                Công nhân ở KTX vượt quá số ngày này mà chưa đăng ký tạm trú sẽ bật cảnh báo đỏ trên toàn hệ thống.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-page/70 border border-bdr space-y-2">
              <label className="block text-xs font-bold text-tx">Cảnh báo sớm tạm trú (từ ngày)</label>
              <input
                type="number"
                min={1}
                max={29}
                value={policyDraft.tamTruWarnDays}
                onChange={e =>
                  setPolicyDraft(p => ({ ...p, tamTruWarnDays: Number(e.target.value) || 1 }))
                }
                className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-sm font-mono font-tabular font-bold text-tx"
              />
              <p className="text-[11px] text-mu leading-relaxed">
                Gắn cờ nhắc sớm trước khi chạm hạn (tự động giới hạn nhỏ hơn mốc quá hạn).
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-page/70 border border-bdr space-y-2">
              <label className="block text-xs font-bold text-tx">Hạn tự bào chữa biên bản kỷ luật (ngày)</label>
              <input
                type="number"
                min={3}
                max={30}
                value={policyDraft.defenseDeadlineDays}
                onChange={e =>
                  setPolicyDraft(p => ({ ...p, defenseDeadlineDays: Number(e.target.value) || 10 }))
                }
                className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-sm font-mono font-tabular font-bold text-tx"
              />
              <p className="text-[11px] text-mu leading-relaxed">
                Mặc định 10 ngày theo Quy định NBC (Nhóm 2 - STT 17) cho biên bản đang mở.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-page/70 border border-bdr space-y-2">
              <label className="block text-xs font-bold text-tx">Cảnh báo vắng không phép liên tiếp (đêm)</label>
              <input
                type="number"
                min={2}
                max={14}
                value={policyDraft.absenceAlertNights}
                onChange={e =>
                  setPolicyDraft(p => ({ ...p, absenceAlertNights: Number(e.target.value) || 3 }))
                }
                className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-sm font-mono font-tabular font-bold text-tx"
              />
              <p className="text-[11px] text-mu leading-relaxed">
                Số đêm vắng không phép liên tiếp để đưa vào danh sách rà soát công nhân bỏ KTX.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-page/70 border border-bdr space-y-2">
              <label className="block text-xs font-bold text-tx">Ngưỡng phòng lặp lỗi bảo trì (lần / 30 ngày)</label>
              <input
                type="number"
                min={2}
                max={10}
                value={policyDraft.repeatMaintenanceThreshold}
                onChange={e =>
                  setPolicyDraft(p => ({
                    ...p,
                    repeatMaintenanceThreshold: Number(e.target.value) || 3,
                  }))
                }
                className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-sm font-mono font-tabular font-bold text-tx"
              />
              <p className="text-[11px] text-mu leading-relaxed">
                Phòng phát sinh từ ngưỡng này trở lên trong 30 ngày sẽ hiện lên Radar rủi ro.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-page/70 border border-bdr space-y-2">
              <label className="block text-xs font-bold text-tx">Giờ giới nghiêm KTX (0–23h)</label>
              <input
                type="number"
                min={18}
                max={23}
                value={policyDraft.curfewHour}
                onChange={e =>
                  setPolicyDraft(p => ({ ...p, curfewHour: Number(e.target.value) || 22 }))
                }
                className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-sm font-mono font-tabular font-bold text-tx"
              />
              <p className="text-[11px] text-mu leading-relaxed">
                Mốc giờ chuẩn dùng để đối chiếu trật tự ban đêm và trực ban giao ca 24/7.
              </p>
            </div>
          </div>

          {policyDraft.updatedAt && (
            <p className="text-[11px] text-mu font-tabular">
              Cập nhật gần nhất: {new Date(policyDraft.updatedAt).toLocaleString('vi-VN')}
              {policyDraft.updatedBy ? ` · Bởi ${policyDraft.updatedBy}` : ''}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
