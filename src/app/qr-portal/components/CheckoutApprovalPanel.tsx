'use client';

import { readPages } from '@/lib/verifiedPages';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import { subscribeTableChanges } from '@/lib/realtimeHub';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import {
  buildWorkerHierarchyFromWorkers,
  invalidateWorkerHierarchyCache,
  WorkerRef,
} from '@/lib/workerHierarchy';
import { invalidateKtxStructureCache, normalizeKtxLabel, normalizeDayLabel } from '@/lib/ktxStructure';
import { normalizeBedLabel } from '@/lib/bedSync';
import { preserveDeletedWorkerEntries } from '@/lib/workerFluctuation';
import {
  invalidateDeletedTombstoneCache,
  hardDeleteWorkerRegistration,
  fetchAuthoritativeDeletedRegistrationTombstones,
  isRegistrationTombstoned,
} from '@/lib/workerDeletionIntegrity';
import {
  FacilityItem,
  fetchFacilitiesList,
  invalidateFacilitiesCache,
  normalizeRoomLabel,
  extractRoomNumber,
} from '@/lib/facilityCapacity';
import { exportToExcel } from '@/lib/lazyExcel';
import { getVNDateString } from '@/lib/vnDate';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Clock,
  LogOut,
  Building2,
  Search,
  RefreshCw,
  Trash2,
  Eye,
  Loader2,
  X,
  Phone,
  XCircle,
  Inbox,
  AlertCircle,
  FileSpreadsheet,
  Calendar,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';

export interface CheckoutRequest {
  id: string;
  worker_id?: string | null;
  ho_va_ten: string;
  ma_nv: string;
  so_cccd: string;
  so_dien_thoai: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  ghi_chu: string;
  created_at: string;
}

const STATUS_CONFIG = {
  pending: {
    label: 'Chờ duyệt dọn ra',
    badgeCls: 'tint-wn text-wn border border-wn/30',
    icon: <Clock size={12} />,
  },
  approved: {
    label: 'Đã duyệt trả phòng',
    badgeCls: 'bg-okbg text-ok border border-bdr2',
    icon: <CheckCircle2 size={12} />,
  },
  rejected: {
    label: 'Từ chối',
    badgeCls: 'bg-dgrbg text-dgr border border-dgr/30',
    icon: <XCircle size={12} />,
  },
};

/** Clean [CHECKOUT] prefix from note */
function parseCheckoutNote(rawNote: string = '') {
  const note = rawNote.replace(/^\[CHECKOUT\]\s*/i, '');
  return note || 'Khai báo dọn ra KTX';
}

function normalizeNameForMatch(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeKtxKey(raw?: string | null): string {
  return normalizeKtxLabel(String(raw || ''))
    .normalize('NFC')
    .replace(/[\u00A0\u200B-\u200D\uFEFF\s\-_.]+/g, '')
    .toLowerCase();
}

function normalizeDayKey(raw?: string | null): string {
  return normalizeDayLabel(String(raw || ''))
    .normalize('NFC')
    .trim()
    .replace(/^(?:dãy|day)\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^0+(\d+)$/, '$1')
    .toLowerCase();
}

function formatBedShort(raw?: string | null): string {
  const norm = normalizeBedLabel(raw || '');
  return norm ? `G.${norm}` : String(raw || '').trim();
}

function isPlaceholderCode(raw?: string | null): boolean {
  const s = String(raw || '').normalize('NFC').replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '').toLowerCase();
  return !s || s === '-' || s === '—' || s === 'chờmã' || s === 'chưacó' || s === 'n/a' || s === 'null';
}

function normalizeCodeForMatch(raw?: string | null): string {
  if (isPlaceholderCode(raw)) return '';
  return String(raw || '').normalize('NFC').replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, '').toLowerCase();
}

/** Detail Modal - Operations console styling */
function CheckoutDetailModal({
  req,
  onClose,
  onApprove,
  onReject,
  processing,
}: {
  req: CheckoutRequest;
  onClose: () => void;
  onApprove: (r: CheckoutRequest) => void;
  onReject: (id: string) => void;
  processing: string | null;
}) {
  const isProcessing = processing === req.id;
  const cfg = STATUS_CONFIG[req.status];
  const cleanNote = parseCheckoutNote(req.ghi_chu);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, isProcessing]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim fade-in p-4"
      onClick={() => {
        if (!isProcessing) onClose();
      }}
    >
      <div
        className="bg-surf border border-bdr rounded-md w-full max-w-lg max-h-[90vh] overflow-y-auto modal-enter"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between p-4 bg-side text-tx border-b border-bdr">
          <div>
            <h3 className="font-bold text-sm tracking-wide">CHI TIẾT YÊU CẦU CHECK-OUT</h3>
            <p className="text-xs text-mu mt-0.5 font-normal">
              Mã yêu cầu: <span className="font-mono text-wn">{req.id}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-act text-mu hover:text-tx cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-bdr">
            <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold ${cfg.badgeCls}`}>
              {cfg.icon} {cfg.label}
            </div>
            <span className="text-xs text-ic">
              Gửi lúc: {new Date(req.created_at).toLocaleString('vi-VN')}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs bg-page p-3.5 rounded border border-bdr">
            <div className="col-span-2">
              <span className="text-ic block">Họ và tên công nhân</span>
              <p className="font-bold text-sm text-tx mt-0.5">{req.ho_va_ten}</p>
            </div>

            <div>
              <span className="text-ic block">Mã nhân viên</span>
              <p className="font-mono font-semibold mt-0.5">{req.ma_nv || '—'}</p>
            </div>

            <div>
              <span className="text-ic block">Số CCCD</span>
              <p className="font-mono font-semibold mt-0.5">{req.so_cccd || '—'}</p>
            </div>

            <div>
              <span className="text-ic block">Số điện thoại</span>
              <p className="font-semibold mt-0.5">{req.so_dien_thoai || '—'}</p>
            </div>

            <div>
              <span className="text-ic block">Thời gian tiếp nhận</span>
              <p className="font-medium mt-0.5">
                {new Date(req.created_at).toLocaleString('vi-VN')}
              </p>
            </div>

            <div className="col-span-2 pt-2 border-t border-bdr">
              <span className="text-xs font-bold text-wn block mb-1">
                Vị trí phòng ở cần giải phóng:
              </span>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-surf border border-bdr font-bold">
                  {req.ktx}
                </span>
                <span className="px-2 py-0.5 rounded bg-surf border border-bdr font-semibold">
                  {req.day}
                </span>
                <span className="px-2 py-0.5 rounded bg-surf border border-bdr font-bold">
                  Phòng {req.phong_so}
                </span>
                {req.giuong && (
                  <span className="px-2 py-0.5 rounded bg-surf border border-bdr">
                    {req.giuong}
                  </span>
                )}
              </div>
            </div>

            <div className="col-span-2 pt-2 border-t border-bdr">
              <span className="text-ic block">Lý do dọn ra & Ghi chú</span>
              <p className="font-medium mt-0.5 whitespace-pre-wrap leading-relaxed">
                {cleanNote}
              </p>
            </div>

            {req.reviewed_at && (
              <div className="col-span-2 pt-2 border-t border-bdr text-ic">
                Đã xử lý lúc: {new Date(req.reviewed_at).toLocaleString('vi-VN')}
              </div>
            )}
          </div>

          {req.status === 'pending' && (
            <div className="flex gap-2.5 pt-2 border-t border-bdr">
              <button
                onClick={() => onReject(req.id)}
                disabled={isProcessing}
                className="flex-1 py-2 px-3 border border-dgr text-dgr hover:bg-dgrbg rounded text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer text-center"
              >
                {isProcessing ? <Loader2 size={13} className="animate-spin inline mr-1" /> : <XCircle size={13} className="inline mr-1" />}
                Từ chối
              </button>
              <button
                onClick={() => onApprove(req)}
                disabled={isProcessing}
                className="flex-1 py-2 px-3 bg-ok2 hover:opacity-90 text-ok2-fg rounded text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer text-center"
              >
                {isProcessing ? <Loader2 size={13} className="animate-spin inline mr-1" /> : <CheckCircle2 size={13} className="inline mr-1" />}
                Duyệt dọn ra và giữ giường
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CheckoutApprovalPanel({
  onCountChange,
}: {
  onCountChange?: (count: number) => void;
}) {
  const [isMounted, setIsMounted] = useState(false);
  const [checkouts, setCheckouts] = useState<CheckoutRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [detailReq, setDetailReq] = useState<CheckoutRequest | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CheckoutRequest | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = useState<string | null>(null);

  // Bộ lọc theo KTX / Dãy / Phòng + Khoảng ngày + Bulk selection + Collapsible guide
  const [selectedKtx, setSelectedKtx] = useState<string>('all');
  const [selectedDay, setSelectedDay] = useState<string>('all');
  const [selectedRoom, setSelectedRoom] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchApproving, setBatchApproving] = useState(false);
  const [batchRejecting, setBatchRejecting] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [guideExpanded, setGuideExpanded] = useState<boolean>(false);
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);

  const { currentUser, isAdmin, isSuperAdmin, canWriteBlock } = useAuth();
  const { addLog } = useAudit();
  const { workers, markWorkersDeleted, setWorkers: setContextWorkers, refreshWorkers } = useWorkers();
  const { selectedKtxScope } = useOperations();
  const { openWorker360, openRoom360 } = useWorkspace();
  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    setSelectedKtx(selectedKtxScope);
    setSelectedDay('all');
    setSelectedRoom('all');
  }, [selectedKtxScope]);

  useEffect(() => {
    let active = true;
    fetchFacilitiesList()
      .then(rows => {
        if (active) setFacilities(rows);
      })
      .catch(err => {
        console.warn('Checkout fetchFacilitiesList error:', err);
      });
    return () => { active = false; };
  }, []);

  const hierarchy = useMemo(() => {
    const refs: WorkerRef[] = workers.map(w => ({
      hoVaTen: w.hoVaTen || '',
      maNV: w.maNV || '',
      cccd: w.cccd || '',
      soDienThoai: w.soDienThoai || '',
      ktx: w.ktx || '',
      day: w.day || '',
      phongSo: w.phongSo || '',
      donVi: w.donVi || '',
      giuong: w.giuong || '',
      gioiTinh: w.gioiTinh || '',
    }));
    return buildWorkerHierarchyFromWorkers(refs, facilities);
  }, [workers, facilities]);

  useEffect(() => {
    if (selectedKtx !== 'all' && hierarchy.ktxList.length > 0 && !hierarchy.ktxList.includes(selectedKtx)) {
      setSelectedKtx('all');
      setSelectedDay('all');
      setSelectedRoom('all');
    }
  }, [hierarchy.ktxList, selectedKtx]);

  const onCountChangeRef = useRef(onCountChange);
  const successTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  useEffect(() => {
    setIsMounted(true);
    return () => {
      if (successTimeoutRef.current) {
        clearTimeout(successTimeoutRef.current);
      }
    };
  }, []);


  const processingIdRef = useRef<string | null>(null);

  const checkoutRevision = useRef(0);
  const [checkoutError, setCheckoutError] = useState(false);
  const fetchCheckouts = useCallback(async (silent = false) => {
    const revision = ++checkoutRevision.current;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const [data, tombstones] = await Promise.all([
        readPages<CheckoutRequest>((from,to) => supabase
          .from('worker_registrations')
          .select('id, worker_id, ho_va_ten, ma_nv, so_cccd, so_dien_thoai, ktx, day, phong_so, giuong, status, reviewed_by, reviewed_at, ghi_chu, created_at', {count:'exact'})
          .like('ghi_chu', '[CHECKOUT]%')
          .order('created_at', { ascending: false }).order('id').range(from,to)
          .overrideTypes<CheckoutRequest[],{merge:false}>(),100000,row => row.id),
        fetchAuthoritativeDeletedRegistrationTombstones(supabase, 48),
      ]);

      if (revision === checkoutRevision.current) {
        setCheckoutError(false);
        const filtered = (data as CheckoutRequest[]).filter(
          r => r?.id && !isRegistrationTombstoned(r.id, r.created_at, tombstones)
        );
        const deduped = Array.from(new Map(filtered.map(r => [r.id, r])).values());
        setCheckouts(deduped);
      }
    } catch (e: any) {
      if (revision === checkoutRevision.current) setCheckoutError(true);
      console.error('Fetch checkouts error:', e.message);
    } finally {
      if (revision === checkoutRevision.current) { setLoading(false); setRefreshing(false); }
    }
  }, [supabase]);

  useEffect(() => {
    const revisions = [checkoutRevision];
    let active = true;
    queueMicrotask(() => { if (active) void fetchCheckouts(); });
    return () => { active = false; revisions.forEach(ref => { ref.current++; }); };
  }, [fetchCheckouts]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = (payload: any) => {
      if (processingIdRef.current) return;
      const note = String(payload?.new?.ghi_chu ?? payload?.old?.ghi_chu ?? '');
      if (note && !note.startsWith('[CHECKOUT]')) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fetchCheckouts(true), 450);
    };
    const unsub = subscribeTableChanges('worker_registrations', scheduleReload);
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [fetchCheckouts]);

  // Phân quyền Staff (Requirement 5)
  const scopedCheckouts = useMemo(() => {
    return checkouts.filter(c => isAdmin || canWriteBlock(c.day, c.ktx));
  }, [checkouts, isAdmin, canWriteBlock]);

  const pendingCount = useMemo(
    () => scopedCheckouts.filter(c => c.status === 'pending').length,
    [scopedCheckouts]
  );

  const approvedCount = useMemo(
    () => scopedCheckouts.filter(c => c.status === 'approved').length,
    [scopedCheckouts]
  );

  const rejectedCount = useMemo(
    () => scopedCheckouts.filter(c => c.status === 'rejected').length,
    [scopedCheckouts]
  );

  const availableDays = useMemo(() => {
    if (selectedKtx === 'all') {
      const allDays = new Set<string>();
      Object.values(hierarchy.daysByKtx).forEach(list => list.forEach(d => allDays.add(d)));
      return Array.from(allDays).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
    }
    return hierarchy.daysByKtx[selectedKtx] || [];
  }, [hierarchy, selectedKtx]);

  const availableRooms = useMemo(() => {
    if (selectedKtx !== 'all' && selectedDay !== 'all') {
      return hierarchy.roomsByKtxDay[`${selectedKtx}__${selectedDay}`] || [];
    }
    const allRooms = new Set<string>();
    Object.entries(hierarchy.roomsByKtxDay).forEach(([kd, rooms]) => {
      const [k, d] = kd.split('__');
      if (selectedKtx !== 'all' && k !== selectedKtx) return;
      if (selectedDay !== 'all' && d !== selectedDay) return;
      rooms.forEach(r => allRooms.add(r));
    });
    return Array.from(allRooms).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  }, [hierarchy, selectedKtx, selectedDay]);

  useEffect(() => {
    if (loading || checkoutError || !onCountChangeRef.current) return;
    const timer = setTimeout(() => {
      onCountChangeRef.current?.(pendingCount);
    }, 0);
    return () => clearTimeout(timer);
  }, [pendingCount, loading, checkoutError]);

  /**
   * Duyệt Check-out:
   * Xác định chính xác công nhân qua worker_id / vị trí giường / mã NV / CCCD / (KTX + Dãy + Phòng + Tên chuẩn hóa),
   * XÓA hẳn khỏi bảng workers (xác nhận số dòng đã xóa), giải phóng giường, cập nhật state tức thì.
   * TUYỆT ĐỐI không đánh dấu 'approved' nếu bước xóa hoặc giải phóng giường thất bại.
   */
  const handleApprove = async (
    req: CheckoutRequest,
    opts?: { silent?: boolean }
  ): Promise<boolean> => {
    const silent = Boolean(opts?.silent);
    if(!silent && !(await confirmDialog({title:'Duyệt check-out',message:'Đã kiểm tra đúng người, chìa khóa, tài sản và tình trạng giường? Duyệt sẽ gỡ hồ sơ đang ở và giữ giường chờ bàn giao. Chỉ mở lại sau khi kiểm tra.',confirmLabel:'Duyệt trả giường',tone:'danger'})))return false;
    processingIdRef.current = req.id;
    setProcessingId(req.id);
    if (!silent) {
      setActionSuccessMsg(null);
      setActionErrorMsg(null);
    }
    try {
      const nowStr = new Date().toISOString();
      const reqKtx = normalizeKtxLabel((req.ktx || '').trim());
      const reqDay = normalizeDayLabel((req.day || '').trim());
      const reqKtxKey = normalizeKtxKey(req.ktx);
      const reqDayKey = normalizeDayKey(req.day);
      const normReqRoom = normalizeRoomLabel(req.phong_so || '');
      const normReqBed = normalizeBedLabel(req.giuong || '');
      const normReqName = normalizeNameForMatch(req.ho_va_ten);

      const reqPhoneDigits = String(req.so_dien_thoai || '').replace(/\D/g, '');
      const reqCodeSet = new Set<string>(
        [normalizeCodeForMatch(req.ma_nv), normalizeCodeForMatch(req.so_cccd)].filter(Boolean)
      );
      const rawCodeList = Array.from(
        new Set(
          [req.ma_nv, req.so_cccd]
            .map(v => String(v || '').trim())
            .filter(v => Boolean(v) && !isPlaceholderCode(v))
        )
      );

        const hasStrongIdentity = reqCodeSet.size > 0 || reqPhoneDigits.length >= 8;
        const isMatchingRow = (w: {
          id?: string;
          hoVaTen?: string | null;
          maNV?: string | null;
          cccd?: string | null;
          ktx?: string | null;
          day?: string | null;
          phongSo?: string | null;
          soDienThoai?: string | null;
        }) => {
          if (!w?.id) return false;
          const wMaNorm = normalizeCodeForMatch(w.maNV);
          const wCccdNorm = normalizeCodeForMatch(w.cccd);
          const wNameNorm = normalizeNameForMatch(w.hoVaTen);
          const wKtxKey = normalizeKtxKey(w.ktx);

          if (wCccdNorm && reqCodeSet.has(wCccdNorm)) {
            if (!normReqName || wNameNorm === normReqName || wCccdNorm.replace(/\D/g, '').length >= 9) return true;
          }
          if (wMaNorm && reqCodeSet.has(wMaNorm)) {
            if (!normReqName || wNameNorm === normReqName || wKtxKey === reqKtxKey || wMaNorm.replace(/\D/g, '').length >= 9) {
              return true;
            }
          }
          if (normReqName && wNameNorm === normReqName) {
            const wPhoneDigits = String(w.soDienThoai || '').replace(/\D/g, '');
            if (reqPhoneDigits.length >= 8 && wPhoneDigits === reqPhoneDigits) return true;
            if (
              reqKtxKey &&
              wKtxKey === reqKtxKey &&
              (!normReqRoom || normalizeRoomLabel(w.phongSo || '') === normReqRoom) &&
              (!reqDayKey || !normalizeDayKey(w.day) || normalizeDayKey(w.day) === reqDayKey)
            ) {
              return true;
            }
            if (
              !hasStrongIdentity &&
              reqKtxKey &&
              wKtxKey === reqKtxKey &&
              !wMaNorm &&
              !wCccdNorm &&
              (!normalizeRoomLabel(w.phongSo || '') || !normReqRoom || normalizeRoomLabel(w.phongSo || '') === normReqRoom)
            ) {
              return true;
            }
          }
          return false;
        };

      /**
       * Thu thập toàn bộ bản ghi `workers` khớp với yêu cầu check-out
       * (bao gồm khớp chéo ma_nv <-> cccd, trùng slot, và trùng họ tên + SĐT ở KTX khác).
       */
      const findMatchingWorkerRowsInDb = async (): Promise<any[]> => {
        const foundMap = new Map<string, any>();

        if (req.worker_id && req.worker_id.trim()) {
          const { data: byId, error: byIdErr } = await supabase
            .from('workers')
            .select('id, ho_va_ten, ma_nv, cccd, so_dien_thoai, ktx, day, phong_so, giuong, created_at')
            .eq('id', req.worker_id.trim())
            .limit(5);
          if (byIdErr) throw new Error(byIdErr.message);
          (byId || []).forEach((w: any) => {
            if (w?.id) foundMap.set(String(w.id), w);
          });
        }

        // Cross-match non-placeholder req.ma_nv & req.so_cccd against BOTH workers.ma_nv and workers.cccd
        for (const rawCode of rawCodeList) {
          const codeDigits = rawCode.replace(/\D/g, '');
          const [{ data: byMa,error:maError }, { data: byCccd,error:docError }] = await Promise.all([
            supabase
              .from('workers')
              .select('id, ho_va_ten, ma_nv, cccd, so_dien_thoai, ktx, day, phong_so, giuong, created_at')
              .eq('ma_nv', rawCode),
            supabase
              .from('workers')
              .select('id, ho_va_ten, ma_nv, cccd, so_dien_thoai, ktx, day, phong_so, giuong, created_at')
              .eq('cccd', rawCode),
          ]);
          if(maError||docError) throw new Error('Chưa xác minh được mã hồ sơ trả phòng.');
          (byMa || []).forEach((w: any) => {
            if (
              w?.id &&
              (!normReqName ||
                normalizeNameForMatch(w.ho_va_ten) === normReqName ||
                normalizeKtxKey(w.ktx) === reqKtxKey ||
                codeDigits.length >= 9)
            ) {
              foundMap.set(String(w.id), w);
            }
          });
          (byCccd || []).forEach((w: any) => {
            if (
              w?.id &&
              (!normReqName ||
                normalizeNameForMatch(w.ho_va_ten) === normReqName ||
                codeDigits.length >= 9)
            ) {
              foundMap.set(String(w.id), w);
            }
          });
        }

        const PAGE = 1000;
        let from = 0;
        const cleanNameToken = (req.ho_va_ten || '').trim().replace(/\s+/g, ' ').replace(/[%_]/g, '');
        while (cleanNameToken) {
          const { data: nameRows, error: nameErr } = await supabase
            .from('workers')
            .select('id, ho_va_ten, ma_nv, cccd, so_dien_thoai, ktx, day, phong_so, giuong, created_at')
            .ilike('ho_va_ten', `%${cleanNameToken}%`)
            .order('id', { ascending: true })
            .range(from, from + PAGE - 1);
          if(nameErr)throw new Error('Chưa xác minh được hồ sơ trùng tên.');
          if (!nameRows || nameRows.length === 0) break;

          nameRows.forEach((w: any) => {
            if (
              isMatchingRow({
                id: w.id,
                hoVaTen: w.ho_va_ten,
                maNV: w.ma_nv,
                cccd: w.cccd,
                ktx: w.ktx,
                day: w.day,
                phongSo: w.phong_so,
                soDienThoai: w.so_dien_thoai,
              })
            ) {
              foundMap.set(String(w.id), w);
            }
          });

          if (nameRows.length < PAGE) break;
          from += PAGE;
        }

        // Also inspect hydrated WorkerContext (covers NFD/whitespace variants not matched by ilike)
        (workers || []).forEach(c => {
          if (isMatchingRow(c) && !foundMap.has(String(c.id))) {
            foundMap.set(String(c.id), {
              id: c.id,
              ho_va_ten: c.hoVaTen,
              ma_nv: c.maNV,
              cccd: c.cccd,
              so_dien_thoai: c.soDienThoai,
              ktx: c.ktx,
              day: c.day,
              phong_so: c.phongSo,
              giuong: c.giuong,
              created_at: c.createdAt,
            });
          }
        });

        return Array.from(foundMap.values());
      };

      const candidates = await findMatchingWorkerRowsInDb();
      if(candidates.length!==1)throw new Error('Chưa khớp đúng một hồ sơ. Cần đối soát trước khi duyệt trả phòng.');
      const matched=candidates[0];
      const expectedId=req.worker_id?.trim();
      const validCode=rawCodeList.some(code=>[matched.ma_nv,matched.cccd].some(v=>!!normalizeCodeForMatch(v)&&normalizeCodeForMatch(v)===normalizeCodeForMatch(code)));
      if((expectedId && expectedId!==matched.id)||(!expectedId&&!validCode)||
        (reqKtxKey && normalizeKtxKey(matched.ktx)!==reqKtxKey)||
        (reqDayKey && normalizeDayKey(matched.day)!==reqDayKey)||
        (normReqRoom && normalizeRoomLabel(matched.phong_so||'')!==normReqRoom)||
        (normReqBed && normalizeBedLabel(matched.giuong||'')!==normReqBed)){
        throw new Error('Định danh hoặc vị trí đã thay đổi. Hãy kiểm tra lại đơn trước khi duyệt.');
      }
      const {data:live,error:liveError}=await supabase.from('workers')
        .select('id,ktx,day,phong_so,giuong,ma_nv,cccd,ho_va_ten,updated_at')
        .eq('id',matched.id).single();
      if(liveError||!live||normalizeKtxKey(live.ktx)!==reqKtxKey||
        normalizeDayKey(live.day)!==reqDayKey||normalizeRoomLabel(live.phong_so)!==normReqRoom||
        (normReqBed&&normalizeBedLabel(live.giuong)!==normReqBed)||
        (normReqName&&normalizeNameForMatch(live.ho_va_ten)!==normReqName)||
        rawCodeList.some(code=>![live.ma_nv,live.cccd].some(v=>normalizeCodeForMatch(v)===normalizeCodeForMatch(code))))
        throw new Error('Thông tin lưu trú không khớp với đơn. Hãy kiểm tra lại trước khi duyệt.');
      const {data:rpcData,error:rpcErr}=await supabase.rpc('pvt_stay_action',{
        a:'checkout',j:{registration:req.id,worker:matched.id,version:live.updated_at,handover:true}
      });
      const row=Array.isArray(rpcData)?rpcData[0]:rpcData;
      const actuallyDeletedIds:string[]=Array.isArray(row?.deleted_worker_ids)?row.deleted_worker_ids.map(String):[];
      if(rpcErr||row?.status!=='approved'||actuallyDeletedIds.length!==1||actuallyDeletedIds[0]!==matched.id){
        await refreshWorkers().catch(()=>{});
        throw new Error('Máy chủ chưa xác nhận đúng hồ sơ. Kiểm tra lại lịch sử trước khi thao tác tiếp.');
      }
      const actor=currentUser?.name||currentUser?.email||'Admin';
      preserveDeletedWorkerEntries([{id:matched.id,hoVaTen:matched.ho_va_ten,maNV:matched.ma_nv,ktx:reqKtx,day:reqDay,createdAt:matched.created_at}]);
      // 6. Immediate UI & context tombstone synchronization ONLY for rows genuinely deleted in Postgres
      if (actuallyDeletedIds.length > 0) {
        invalidateDeletedTombstoneCache();
        markWorkersDeleted(actuallyDeletedIds);
        const deletedSet = new Set(actuallyDeletedIds);
        setContextWorkers(prev => prev.filter(w => !deletedSet.has(w.id)));
      }

      setCheckouts(prev =>
        prev.map(c =>
          c.id === req.id ? { ...c, status: 'approved' as const, reviewed_at: nowStr } : c
        )
      );

      // Close detail modal after approval so the fixed overlay never blocks Sidebar navigation
      if (detailReq?.id === req.id) {
        setDetailReq(null);
      }

      addLog(
        actor,
        'CHECKOUT_APPROVED',
        `Duyệt check-out: ${req.ho_va_ten} (${!isPlaceholderCode(req.ma_nv) ? req.ma_nv : 'Không mã NV'}) · ${req.ktx} · ${req.day} · P.${req.phong_so}${req.giuong ? ` · ${formatBedShort(req.giuong)}` : ''}`
      );

      // Invalidate lightweight caches without saturating connections or canceling in-flight updates
      invalidateWorkerHierarchyCache();
      invalidateKtxStructureCache();
      invalidateFacilitiesCache();
      void refreshWorkers().catch(()=>{});

      if (!silent) {
        setActionSuccessMsg('Đã duyệt trả phòng. Giường đang chờ bàn giao trong Phòng & Giường.');
        toast.success(`Đã duyệt check-out cho ${req.ho_va_ten}`);
        if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
        successTimeoutRef.current = setTimeout(() => setActionSuccessMsg(null), 8000);
      }
      return true;
    } catch (err: any) {
      const msg = err?.message || 'Không thể phê duyệt check-out';
      if (!silent) {
        setActionErrorMsg(msg);
        toast.error(`Lỗi khi phê duyệt: ${msg}`);
      }
      return false;
    } finally {
      processingIdRef.current = null;
      setProcessingId(null);
    }
  };

  const handleReject = async (id: string) => {
    processingIdRef.current = id;
    setProcessingId(id);
    try {
      const nowStr = new Date().toISOString();
      const { error: updateErr } = await supabase
        .from('worker_registrations')
        .update({
          status: 'rejected',
          reviewed_by: currentUser?.id,
          reviewed_at: nowStr,
        })
        .eq('id', id);

      if (updateErr) throw new Error(updateErr.message);

      setCheckouts(prev =>
        prev.map(c =>
          c.id === id ? { ...c, status: 'rejected' as const, reviewed_at: nowStr } : c
        )
      );

      if (detailReq?.id === id) {
        setDetailReq(null);
      }
      toast.success('Đã từ chối yêu cầu check-out.');
    } catch (err: any) {
      toast.error(`Lỗi khi từ chối: ${err?.message || 'Không thể cập nhật'}`);
    } finally {
      processingIdRef.current = null;
      setProcessingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deletingId) return;
    const target = deleteTarget;
    setDeletingId(target.id);
    try {
      const actor = currentUser?.name || currentUser?.email || 'Admin';
      await hardDeleteWorkerRegistration(supabase, {
        registration: {
          id: target.id,
          worker_id: target.worker_id,
          ho_va_ten: target.ho_va_ten,
          ma_nv: target.ma_nv,
          so_cccd: target.so_cccd,
          ktx: target.ktx,
          day: target.day,
          phong_so: target.phong_so,
          giuong: target.giuong,
          ghi_chu: target.ghi_chu,
        },
        account: actor,
        sourceContext: 'CheckoutApprovalPanel.handleDelete',
      });

      setCheckouts(prev => prev.filter(c => c.id !== target.id));
      if (detailReq?.id === target.id) {
        setDetailReq(null);
      }
      setDeleteTarget(null);
      toast.success(`Đã xóa triệt để yêu cầu check-out của ${target.ho_va_ten}.`);
    } catch (err: any) {
      toast.error(`Lỗi khi xóa: ${err?.message || 'Không thể xóa'}`);
    } finally {
      setDeletingId(null);
    }
  };

  const filteredCheckouts = useMemo(() => {
    return scopedCheckouts.filter(c => {
      if (filterStatus !== 'all' && c.status !== filterStatus) return false;
      if (selectedKtx !== 'all' && c.ktx !== selectedKtx) return false;
      if (selectedDay !== 'all' && c.day !== selectedDay) return false;
      if (selectedRoom !== 'all' && c.phong_so !== selectedRoom) return false;
      if (dateFrom || dateTo) {
        const dayStr = getVNDateString(new Date(c.created_at));
        if (dateFrom && dayStr < dateFrom) return false;
        if (dateTo && dayStr > dateTo) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          c.ho_va_ten.toLowerCase().includes(q) ||
          (c.ma_nv && c.ma_nv.toLowerCase().includes(q)) ||
          (c.so_cccd && c.so_cccd.toLowerCase().includes(q)) ||
          c.ktx.toLowerCase().includes(q) ||
          c.day.toLowerCase().includes(q) ||
          c.phong_so.toLowerCase().includes(q) ||
          (c.ghi_chu && c.ghi_chu.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [scopedCheckouts, filterStatus, selectedKtx, selectedDay, selectedRoom, dateFrom, dateTo, searchQuery]);

  const selectedVisibleCheckouts = useMemo(
    () => filteredCheckouts.filter(c => selectedIds.has(c.id)),
    [filteredCheckouts, selectedIds]
  );

  const selectedPendingCheckouts = useMemo(
    () => selectedVisibleCheckouts.filter(c => c.status === 'pending'),
    [selectedVisibleCheckouts]
  );

  const allVisibleSelected =
    filteredCheckouts.length > 0 && filteredCheckouts.every(c => selectedIds.has(c.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredCheckouts.map(c => c.id)));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchApprove = async () => {
    if (selectedPendingCheckouts.length === 0 || batchApproving) return;
    if(!(await confirmDialog({title:'Duyệt hàng loạt check-out',message:'Xác nhận đã kiểm tra danh tính, tài sản, chìa khóa và giường cho '+selectedPendingCheckouts.length+' đơn? Thao tác sẽ gỡ hồ sơ đang ở và giữ giường chờ bàn giao.',confirmLabel:'Duyệt '+selectedPendingCheckouts.length+' đơn',tone:'danger'})))return;
    setBatchApproving(true);
    setActionSuccessMsg(null);
    setActionErrorMsg(null);
    let okCount = 0;
    const failedNames: string[] = [];
    const approvedIds: string[] = [];

    for (const req of selectedPendingCheckouts) {
      const ok = await handleApprove(req, { silent: true });
      if (ok) {
        okCount++;
        approvedIds.push(req.id);
      } else {
        failedNames.push(req.ho_va_ten || req.id);
      }
    }

    if (approvedIds.length > 0) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        approvedIds.forEach(id => next.delete(id));
        return next;
      });
    }

    setBatchApproving(false);

    if (okCount > 0 && failedNames.length === 0) {
      toast.success(`Đã duyệt check-out hàng loạt ${okCount} công nhân và chuyển giường sang chờ bàn giao.`);
      setActionSuccessMsg(`✓ Đã duyệt check-out hàng loạt ${okCount} yêu cầu và giữ các giường tương ứng chờ bàn giao.`);
    } else if (okCount > 0 && failedNames.length > 0) {
      toast.warning(
        `Đã duyệt ${okCount} yêu cầu, bỏ qua ${failedNames.length} yêu cầu gặp lỗi (${failedNames.slice(0, 2).join(', ')}).`
      );
    } else if (failedNames.length > 0) {
      toast.error(`Không duyệt được yêu cầu check-out nào (${failedNames.length} lỗi).`);
    }
  };

  const handleBatchReject = async () => {
    if (selectedPendingCheckouts.length === 0) return;
    setBatchRejecting(true);
    const nowStr = new Date().toISOString();
    try {
      const ids = selectedPendingCheckouts.map(c => c.id);
      const { error } = await supabase
        .from('worker_registrations')
        .update({ status: 'rejected', reviewed_by: currentUser?.id, reviewed_at: nowStr })
        .in('id', ids);
      if (error) throw new Error(error.message);
      const idSet = new Set(ids);
      setCheckouts(prev =>
        prev.map(c => (idSet.has(c.id) ? { ...c, status: 'rejected' as const, reviewed_at: nowStr } : c))
      );
      setSelectedIds(prev => {
        const next = new Set(prev);
        ids.forEach(id => next.delete(id));
        return next;
      });
      toast.success(`Đã từ chối hàng loạt ${ids.length} yêu cầu check-out.`);
    } catch (err: any) {
      toast.error(`Lỗi khi từ chối hàng loạt: ${err?.message || 'Không thể cập nhật'}`);
    } finally {
      setBatchRejecting(false);
    }
  };

  const handleBatchDeleteConfirm = async () => {
    if (!isSuperAdmin || selectedVisibleCheckouts.length === 0) return;
    setBatchDeleting(true);
    const actor = currentUser?.name || currentUser?.email || 'Admin';
    const deletedSet = new Set<string>();
    let failedCount = 0;

    for (const target of selectedVisibleCheckouts) {
      try {
        await hardDeleteWorkerRegistration(supabase, {
          registration: {
            id: target.id,
            worker_id: target.worker_id,
            ho_va_ten: target.ho_va_ten,
            ma_nv: target.ma_nv,
            so_cccd: target.so_cccd,
            ktx: target.ktx,
            day: target.day,
            phong_so: target.phong_so,
            giuong: target.giuong,
            ghi_chu: target.ghi_chu,
          },
          account: actor,
          sourceContext: 'CheckoutApprovalPanel.batchDelete',
        });
        deletedSet.add(target.id);
      } catch {
        failedCount++;
      }
    }

    if (deletedSet.size > 0) {
      setCheckouts(prev => prev.filter(c => !deletedSet.has(c.id)));
      setSelectedIds(prev => {
        const next = new Set(prev);
        deletedSet.forEach(id => next.delete(id));
        return next;
      });
      if (detailReq && deletedSet.has(detailReq.id)) setDetailReq(null);
    }

    setBatchDeleting(false);
    setBatchDeleteOpen(false);
    if (deletedSet.size > 0 && failedCount === 0) {
      toast.success(`Đã xóa triệt để ${deletedSet.size} yêu cầu check-out.`);
    } else if (deletedSet.size > 0) {
      toast.warning(`Đã xóa ${deletedSet.size} bản ghi, còn ${failedCount} bản ghi chưa xóa được.`);
    } else {
      toast.error('Không thể xóa các bản ghi đã chọn.');
    }
  };

  const handleExportExcel = async () => {
    if (filteredCheckouts.length === 0) {
      toast.info('Không có yêu cầu check-out nào trong bộ lọc hiện tại để xuất.');
      return;
    }
    const rows = filteredCheckouts.map((c, idx) => {
      const roomNum = extractRoomNumber(c.phong_so) || c.phong_so;
      return {
        STT: idx + 1,
        'Họ và tên': c.ho_va_ten || '',
        'Mã NV': c.ma_nv || '',
        'Số CCCD': c.so_cccd || '',
        'Số điện thoại': c.so_dien_thoai || '',
        'Khu KTX': c.ktx || '',
        'Dãy nhà': c.day || '',
        'Phòng': roomNum ? `P.${roomNum}` : '',
        'Giường': c.giuong ? formatBedShort(c.giuong) : '',
        'Lý do & Ghi chú': parseCheckoutNote(c.ghi_chu),
        'Trạng thái': STATUS_CONFIG[c.status]?.label || c.status,
        'Thời gian gửi': new Date(c.created_at).toLocaleString('vi-VN'),
        'Thời gian duyệt': c.reviewed_at ? new Date(c.reviewed_at).toLocaleString('vi-VN') : '',
      };
    });
    const ok = await exportToExcel(rows, `DanhSachCheckOut_${getVNDateString()}.xlsx`, 'Duyệt Check-out');
    if (ok) toast.success(`Đã xuất ${rows.length} bản ghi check-out ra Excel.`);
  };

  if (!isMounted) {
    return (
      <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto animate-pulse" suppressHydrationWarning>
        <div className="h-20 bg-surf border border-bdr rounded" />
        <div className="h-12 bg-surf border border-bdr rounded" />
        <div className="h-64 bg-surf border border-bdr rounded" />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto" suppressHydrationWarning>
      {/* Batch Delete Confirmation Modal (Super Admin) */}
      {batchDeleteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim fade-in p-4"
          onClick={() => { if (!batchDeleting) setBatchDeleteOpen(false); }}
        >
          <div
            className="bg-surf border border-bdr rounded-xl w-full max-w-sm p-5 space-y-4 modal-enter shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-dgrbg text-dgr flex items-center justify-center shrink-0">
                <Trash2 size={16} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-tx">Xóa hàng loạt lịch sử Check-out</h3>
                <p className="text-xs text-mu">Chỉ dành cho Quản trị tối cao</p>
              </div>
            </div>
            <p className="text-xs text-tx leading-relaxed">
              Xác nhận xóa triệt để <strong className="font-mono text-dgr">{selectedVisibleCheckouts.length}</strong> bản ghi yêu cầu check-out đã chọn khỏi hệ thống? Thao tác này không thể hoàn tác.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBatchDeleteOpen(false)}
                disabled={batchDeleting}
                className="flex-1 py-2 border border-bdr rounded-lg text-xs font-semibold hover:bg-act transition-colors cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleBatchDeleteConfirm}
                disabled={batchDeleting}
                className="flex-1 py-2 bg-dgr hover:opacity-90 text-white rounded-lg text-xs font-bold transition-opacity cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1"
              >
                {batchDeleting && <Loader2 size={12} className="animate-spin" />}
                <span>{batchDeleting ? 'Đang xóa...' : `Xóa ${selectedVisibleCheckouts.length} bản ghi`}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Detail Modal */}
      {detailReq && (
        <CheckoutDetailModal
          req={detailReq}
          onClose={() => setDetailReq(null)}
          onApprove={handleApprove}
          onReject={handleReject}
          processing={processingId}
        />
      )}

      {/* Delete Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim fade-in p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="bg-surf border border-bdr rounded-md w-full max-w-sm p-5 space-y-4 modal-enter"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded bg-dgrbg text-dgr flex items-center justify-center shrink-0">
                <Trash2 size={16} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-tx">Xóa yêu cầu Check-out</h3>
                <p className="text-xs text-mu">Thao tác không thể hoàn tác.</p>
              </div>
            </div>
            <p className="text-xs text-tx">
              Bạn có chắc muốn xóa bản ghi yêu cầu dọn ra của <strong>{deleteTarget.ho_va_ten}</strong> (Phòng {deleteTarget.phong_so})?
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!deletingId) setDeleteTarget(null);
                }}
                disabled={Boolean(deletingId)}
                className="flex-1 py-1.5 border border-bdr rounded text-xs font-semibold hover:bg-act transition-colors cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={Boolean(deletingId)}
                className="flex-1 py-1.5 bg-dgr hover:opacity-90 text-white rounded text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1"
              >
                {deletingId && <Loader2 size={12} className="animate-spin" />}
                <span>{deletingId ? 'Đang xóa...' : 'Xác nhận xóa'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error Notification Banner */}
      {actionErrorMsg && (
        <div className="p-3 tint-dgr border border-dgr rounded-md text-dgr text-xs font-semibold flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span>{actionErrorMsg}</span>
          </div>
          <button
            onClick={() => setActionErrorMsg(null)}
            className="text-dgr hover:opacity-80 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Success Notification Banner */}
      {actionSuccessMsg && (
        <div className="p-3 bg-okbg  border border-ok2 rounded-md text-ok text-xs font-semibold flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="shrink-0" />
            <span>{actionSuccessMsg}</span>
          </div>
          <button
            onClick={() => setActionSuccessMsg(null)}
            className="text-ok hover:opacity-80 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Header title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-bdr">
        <div>
          <h1 className="text-lg md:text-xl font-bold tracking-tight text-tx">
            Duyệt Check-out &amp; Trả Phòng KTX
          </h1>
          <p className="text-xs text-mu mt-0.5">
            Xác nhận dọn ra và hoàn trả chỗ ở cho công nhân rời ký túc xá
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredCheckouts.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-bdr bg-surf text-tx rounded-lg text-xs font-semibold hover:bg-act transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet size={13} className="text-ok" />
            <span>Xuất Excel ({filteredCheckouts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => fetchCheckouts(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-bdr bg-surf text-tx rounded-lg text-xs font-semibold hover:bg-act transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
            <span>Làm mới danh sách</span>
          </button>
        </div>
      </div>

      {/* Compact Collapsible Procedure Notice */}
      <div className="tint-wn border border-wn/40 rounded-xl overflow-hidden text-xs">
        <button
          type="button"
          onClick={() => setGuideExpanded(prev => !prev)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:opacity-90 transition-opacity"
        >
          <span className="inline-flex items-center gap-2 font-semibold text-wn">
            <Info size={14} className="shrink-0" />
            <span>Quy trình giải phóng chỗ ở khi duyệt check-out</span>
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-mu shrink-0">
            <span>{guideExpanded ? 'Thu gọn' : 'Xem hướng dẫn'}</span>
            {guideExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </span>
        </button>
        {guideExpanded && (
          <div className="px-3.5 pb-3 pt-0.5 text-tx/90 leading-relaxed border-t border-wn/20">
            Khi bấm <strong>&ldquo;Duyệt dọn ra&rdquo;</strong>, hệ thống tự động cập nhật trạng thái đơn thành <strong>Đã duyệt</strong>, đồng thời <strong>xóa hẳn công nhân khỏi danh sách lưu trú</strong> trên Supabase và giữ giường chờ bàn giao. Kiểm tra giường trong Phòng &amp; Giường trước khi mở lại.
          </div>
        )}
      </div>

      {/* Staff Permission Badge */}
      {!isAdmin && (
        <div className="p-2.5 tint-wn border border-wn/30 rounded text-xs text-wn flex items-center gap-2">
          <Building2 size={14} className="shrink-0 text-wn" />
          <span>
            {currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0 ? (
              <>
                <strong>Phân quyền phụ trách:</strong> Chỉ hiển thị các yêu cầu check-out thuộc dãy:{' '}
                <span className="font-bold underline">{currentUser.assignedBlocks.join(', ')}</span>
              </>
            ) : (
              <span>Tài khoản Staff chưa được phân quyền phụ trách dãy nào. Vui lòng liên hệ Quản trị viên (Admin).</span>
            )}
          </span>
        </div>
      )}

      {/* DẢI SỐ LIỆU TỔNG QUAN LIỀN KHỐI (Requirement: Segmented stats strip, NO separate floating cards) */}
      <div className="bg-surf border border-bdr rounded-md grid grid-cols-3 divide-x divide-bdr overflow-hidden">
        {[
          {
            key: 'pending',
            label: 'Chờ duyệt dọn ra',
            count: pendingCount,
            activeColor: 'tint-wn text-wn',
            numColor: 'text-wn',
          },
          {
            key: 'approved',
            label: 'Đã duyệt trả phòng',
            count: approvedCount,
            activeColor: 'bg-okbg  text-ok',
            numColor: 'text-ok',
          },
          {
            key: 'rejected',
            label: 'Từ chối',
            count: rejectedCount,
            activeColor: 'bg-dgrbg text-dgr',
            numColor: 'text-dgr',
          },
        ].map(s => {
          const isSelected = filterStatus === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setFilterStatus(s.key as any)}
              className={`p-3 text-center transition-colors cursor-pointer ${
                isSelected ? s.activeColor : 'hover:bg-act'
              }`}
            >
              <div className={`text-2xl font-bold font-mono ${s.numColor}`}>
                {s.count}
              </div>
              <div className="text-xs font-semibold mt-0.5 uppercase tracking-wider text-mu">
                {s.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* THANH BỘ LỌC LIỀN KHỐI (Requirement: Segmented filter button group + console filters) */}
      <div className="bg-surf border border-bdr rounded-md p-3 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Nhóm nút lọc trạng thái liền khối + Chọn nhanh chờ duyệt */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex border border-bdr rounded overflow-hidden divide-x divide-bdr">
              {[
                { key: 'pending', label: `Chờ duyệt (${pendingCount})` },
                { key: 'approved', label: `Đã duyệt (${approvedCount})` },
                { key: 'rejected', label: `Từ chối (${rejectedCount})` },
                { key: 'all', label: `Tất cả (${scopedCheckouts.length})` },
              ].map(tab => {
                const isActive = filterStatus === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilterStatus(tab.key as any)}
                    className={`px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-side text-tx'
                        : 'bg-surf text-mu hover:bg-act'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {pendingCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const pendingVisible = filteredCheckouts.filter(c => c.status === 'pending');
                  if (pendingVisible.length === 0) {
                    setFilterStatus('pending');
                    const allPendingIds = scopedCheckouts.filter(c => c.status === 'pending').map(c => c.id);
                    setSelectedIds(new Set(allPendingIds));
                  } else {
                    setSelectedIds(new Set(pendingVisible.map(c => c.id)));
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-ok2/40 bg-okbg text-ok text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 size={12} />
                <span>Chọn tất cả chờ duyệt ({pendingCount})</span>
              </button>
            )}
          </div>

          {/* Ô tìm kiếm console */}
          <div className="relative w-full sm:w-64">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mu pointer-events-none" />
            <input
              type="text"
              placeholder="Tìm theo tên, mã NV, phòng, KTX..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 text-xs bg-page border border-bdr rounded text-tx focus:outline-none focus:border-wn"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-mu hover:text-black dark:hover:text-tx"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Dropdown Filters KTX / Dãy / Phòng + Khoảng ngày */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 pt-2.5 border-t border-bdr">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ic whitespace-nowrap min-w-[50px]">Khu KTX:</span>
            <select
              value={selectedKtx}
              onChange={e => {
                setSelectedKtx(e.target.value);
                setSelectedDay('all');
                setSelectedRoom('all');
              }}
              className="flex-1 py-1.5 px-2 text-xs bg-page border border-bdr rounded text-tx focus:outline-none focus:border-wn"
            >
              <option value="all">Tất cả KTX</option>
              {hierarchy.ktxList.map(k => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ic whitespace-nowrap min-w-[50px]">Dãy nhà:</span>
            <select
              value={selectedDay}
              onChange={e => {
                setSelectedDay(e.target.value);
                setSelectedRoom('all');
              }}
              className="flex-1 py-1.5 px-2 text-xs bg-page border border-bdr rounded text-tx focus:outline-none focus:border-wn"
            >
              <option value="all">Tất cả Dãy</option>
              {availableDays.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ic whitespace-nowrap min-w-[50px]">Phòng số:</span>
            <select
              value={selectedRoom}
              onChange={e => setSelectedRoom(e.target.value)}
              className="flex-1 py-1.5 px-2 text-xs bg-page border border-bdr rounded text-tx focus:outline-none focus:border-wn"
            >
              <option value="all">Tất cả Phòng</option>
              {availableRooms.map(r => (
                <option key={r} value={r}>Phòng {r}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar size={13} className="text-ic shrink-0" />
            <input
              type="date"
              value={dateFrom}
              onChange={e => setDateFrom(e.target.value)}
              title="Từ ngày"
              className="flex-1 py-1 px-2 text-xs bg-page border border-bdr rounded text-tx focus:outline-none focus:border-wn font-tabular"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-xs text-mu shrink-0">đến</span>
            <input
              type="date"
              value={dateTo}
              onChange={e => setDateTo(e.target.value)}
              title="Đến ngày"
              className="flex-1 py-1 px-2 text-xs bg-page border border-bdr rounded text-tx focus:outline-none focus:border-wn font-tabular"
            />
            {(dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => { setDateFrom(''); setDateTo(''); }}
                className="p-1 text-mu hover:text-tx cursor-pointer"
                title="Xóa lọc ngày"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bulk Selection Bar */}
      {selectedVisibleCheckouts.length > 0 && (
        <div className="bg-surf border border-bdr2 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-tx">
            Đã chọn <span className="text-lnk font-mono font-tabular">{selectedVisibleCheckouts.length}</span> yêu cầu check-out
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            {selectedPendingCheckouts.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleBatchApprove}
                  disabled={batchApproving || batchRejecting || batchDeleting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-ok2 hover:opacity-90 text-ok2-fg rounded-lg text-xs font-bold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {batchApproving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                  <span>
                    {batchApproving
                      ? 'Đang duyệt check-out...'
                      : `Duyệt Check-out hàng loạt (${selectedPendingCheckouts.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleBatchReject}
                  disabled={batchApproving || batchRejecting || batchDeleting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-dgr text-dgr hover:bg-dgrbg rounded-lg text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {batchRejecting ? <Loader2 size={13} className="animate-spin" /> : <XCircle size={13} />}
                  <span>Từ chối hàng loạt ({selectedPendingCheckouts.length})</span>
                </button>
              </>
            )}
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setBatchDeleteOpen(true)}
                disabled={batchApproving || batchRejecting || batchDeleting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-dgr hover:opacity-90 text-white rounded-lg text-xs font-bold disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Trash2 size={13} />
                <span>Xóa hàng loạt ({selectedVisibleCheckouts.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              disabled={batchApproving || batchRejecting || batchDeleting}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-bdr rounded-lg text-xs font-semibold text-mu hover:text-tx hover:bg-act cursor-pointer whitespace-nowrap"
            >
              <X size={12} /> Bỏ chọn
            </button>
          </div>
        </div>
      )}

      {/* BẢNG DANH SÁCH */}
      <div className="bg-surf border border-bdr rounded-xl overflow-hidden">
        {checkoutError ? <p role="alert" className="p-4 text-dgr">Chưa xác minh được danh sách trả phòng. Hãy làm mới.</p> : loading ? (
          <div className="py-16 text-center text-ic flex items-center justify-center gap-2 text-xs">
            <RefreshCw size={16} className="animate-spin text-wn" />
            <span>Đang tải danh sách chờ check-out...</span>
          </div>
        ) : filteredCheckouts.length === 0 ? (
          <div className="p-10 border border-dashed border-bdr m-4 rounded-lg text-center space-y-1.5">
            <Inbox size={32} className="mx-auto text-mu stroke-1" />
            <h4 className="font-bold text-sm text-tx">Không có yêu cầu check-out nào</h4>
            <p className="text-xs text-mu max-w-sm mx-auto">
              {filterStatus === 'pending'
                ? 'Hiện không có công nhân nào đang chờ duyệt dọn ra. Khi công nhân quét mã khai báo, danh sách sẽ hiển thị ngay tại đây.'
                : 'Không tìm thấy yêu cầu nào theo bộ lọc hoặc từ khóa hiện tại.'}
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Checkout Approval Cards (< md) */}
            <div className="md:hidden divide-y divide-bdr">
              <div className="px-3.5 py-2.5 bg-page border-b border-bdr flex items-center justify-between text-xs">
                <label className="inline-flex items-center gap-2 font-medium text-tx cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="rounded border-bdr bg-surf cursor-pointer"
                  />
                  <span>Chọn tất cả ({filteredCheckouts.length})</span>
                </label>
              </div>

              {filteredCheckouts.map(req => {
                const cfg = STATUS_CONFIG[req.status];
                const cleanNote = parseCheckoutNote(req.ghi_chu);
                const isProcessing = processingId === req.id;
                const roomShort = extractRoomNumber(req.phong_so) || req.phong_so;

                return (
                  <div
                    key={req.id}
                    className={`p-3.5 space-y-2.5 transition-colors ${
                      selectedIds.has(req.id) ? 'bg-bdg/30' : 'bg-surf'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(req.id)}
                          onChange={() => toggleSelectRow(req.id)}
                          className="rounded border-bdr bg-surf cursor-pointer mt-1 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-tx leading-snug">{req.ho_va_ten}</div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11px] text-mu font-tabular">
                            <span className="font-mono text-tx/90">{req.ma_nv || '—'}</span>
                            {req.so_dien_thoai && (
                              <span className="inline-flex items-center gap-0.5">· <Phone size={10} /> {req.so_dien_thoai}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${cfg.badgeCls}`}>
                        {cfg.icon}
                        <span>{cfg.label}</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] bg-act/50 rounded-xl p-2.5 font-tabular">
                      <div>
                        <div className="text-mu text-[10px]">Vị trí trả phòng</div>
                        <div className="font-bold text-tx mt-0.5">{req.ktx} · {req.day}</div>
                        <div className="text-mu">{roomShort ? `P.${roomShort}` : '—'}{req.giuong ? ` · ${formatBedShort(req.giuong)}` : ''}</div>
                      </div>
                      <div>
                        <div className="text-mu text-[10px]">CCCD</div>
                        <div className="font-mono font-semibold text-tx mt-0.5 truncate">{req.so_cccd || '—'}</div>
                        <div className="text-mu">{new Date(req.created_at).toLocaleDateString('vi-VN')}</div>
                      </div>
                    </div>

                    {cleanNote && (
                      <p className="text-xs text-tx leading-relaxed bg-act/30 rounded-lg px-2.5 py-1.5">
                        <span className="text-mu">Lý do: </span>{cleanNote}
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-bdr">
                      <button
                        type="button"
                        onClick={() => setDetailReq(req)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-bdr bg-surf text-tx hover:bg-act rounded-lg text-xs font-medium cursor-pointer"
                      >
                        <Eye size={12} />
                        <span>Chi tiết</span>
                      </button>

                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {req.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleReject(req.id)}
                              disabled={isProcessing}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-dgr text-dgr hover:bg-dgrbg rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {isProcessing ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                              <span>Từ chối</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleApprove(req)}
                              disabled={isProcessing}
                              className="inline-flex items-center gap-1 px-3 py-1.5 bg-ok2 hover:opacity-90 text-ok2-fg rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isProcessing ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                              <span>Duyệt ra</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(req)}
                          className="p-1.5 border border-bdr text-mu hover:text-dgr hover:border-dgr rounded-lg cursor-pointer"
                          title="Xóa bản ghi"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-page border-b border-bdr text-[11px] font-bold text-mu uppercase tracking-wider">
                  <th className="py-2.5 px-3 w-8 text-center">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="rounded border-bdr bg-surf cursor-pointer"
                      title="Chọn tất cả yêu cầu đang hiển thị"
                    />
                  </th>
                  <th className="py-2.5 px-3">Công nhân</th>
                  <th className="py-2.5 px-3">Mã NV / CCCD</th>
                  <th className="py-2.5 px-3">Vị trí trả phòng</th>
                  <th className="py-2.5 px-3">Lý do &amp; Ghi chú</th>
                  <th className="py-2.5 px-3">Ngày gửi</th>
                  <th className="py-2.5 px-3">Trạng thái</th>
                  <th className="py-2.5 px-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-bdr">
                {filteredCheckouts.map(req => {
                  const cfg = STATUS_CONFIG[req.status];
                  const cleanNote = parseCheckoutNote(req.ghi_chu);
                  const isProcessing = processingId === req.id;
                  const roomShort = extractRoomNumber(req.phong_so) || req.phong_so;

                  return (
                    <tr
                      key={req.id}
                      className={`transition-colors ${
                        selectedIds.has(req.id) ? 'bg-bdg/30' : 'hover:bg-act'
                      }`}
                    >
                      <td className="py-2.5 px-3 align-top text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(req.id)}
                          onChange={() => toggleSelectRow(req.id)}
                          className="rounded border-bdr bg-surf cursor-pointer mt-0.5"
                        />
                      </td>
                      {/* Cột 1: Họ tên & SĐT */}
                      <td className="py-2.5 px-3 align-top">
                        {req.worker_id ? (
                          <button
                            type="button"
                            onClick={() =>
                              openWorker360(req.worker_id!, {
                                label: req.ho_va_ten,
                                sublabel: [req.day, roomShort ? `P.${roomShort}` : ''].filter(Boolean).join(' · '),
                              })
                            }
                            className="font-bold text-tx hover:text-lnk hover:underline text-xs sm:text-sm text-left cursor-pointer"
                            title="Mở hồ sơ 360° đối chiếu trước khi duyệt"
                          >
                            {req.ho_va_ten}
                          </button>
                        ) : (
                          <div className="font-bold text-tx text-xs sm:text-sm">
                            {req.ho_va_ten}
                          </div>
                        )}
                        {req.so_dien_thoai && (
                          <div className="text-[11px] text-mu mt-0.5 flex items-center gap-1 font-tabular">
                            <Phone size={10} />
                            <span>{req.so_dien_thoai}</span>
                          </div>
                        )}
                      </td>

                      {/* Cột 2: Mã công nhân / CCCD */}
                      <td className="py-2.5 px-3 align-top font-mono text-xs whitespace-nowrap font-tabular">
                        <div className="font-semibold text-tx">
                          {req.ma_nv || '—'}
                        </div>
                        {req.so_cccd && (
                          <div className="text-[11px] text-mu">
                            CCCD: {req.so_cccd}
                          </div>
                        )}
                      </td>

                      {/* Cột 3: Vị trí phòng ở cần giải phóng chuẩn hóa */}
                      <td className="py-2.5 px-3 align-top font-tabular">
                        <div className="font-bold text-xs text-tx">
                          {req.ktx} · {req.day}
                        </div>
                        {req.ktx && req.day && req.phong_so ? (
                          <button
                            type="button"
                            onClick={() => {
                              const normR = normalizeRoomLabel(req.phong_so);
                              openRoom360(req.ktx, req.day, normR, {
                                label: `${req.day} · P.${roomShort || normR}`,
                                sublabel: req.ktx,
                              });
                            }}
                            className="text-[11px] text-lnk hover:underline mt-0.5 text-left cursor-pointer"
                            title="Mở ngăn kéo 360° kiểm tra phòng trước khi duyệt giải phóng giường"
                          >
                            {roomShort ? `P.${roomShort}` : '—'}{req.giuong ? ` · ${formatBedShort(req.giuong)}` : ''}
                          </button>
                        ) : (
                          <div className="text-[11px] text-mu mt-0.5">
                            {roomShort ? `P.${roomShort}` : '—'}{req.giuong ? ` · ${formatBedShort(req.giuong)}` : ''}
                          </div>
                        )}
                      </td>

                      {/* Cột 4: Lý do dọn ra */}
                      <td className="py-2.5 px-3 align-top max-w-xs">
                        <p className="text-xs text-tx truncate font-medium" title={cleanNote}>
                          {cleanNote}
                        </p>
                      </td>

                      {/* Cột 5: Thời gian gửi */}
                      <td className="py-2.5 px-3 align-top text-[11px] text-mu whitespace-nowrap font-tabular">
                        {new Date(req.created_at).toLocaleDateString('vi-VN')}
                        <div className="text-[10px] text-mu">
                          {new Date(req.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      </td>

                      {/* Cột 6: Trạng thái */}
                      <td className="py-2.5 px-3 align-top whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${cfg.badgeCls}`}>
                          {cfg.icon}
                          <span>{cfg.label}</span>
                        </span>
                      </td>

                      {/* Cột 7: Thao tác căn phải (Requirement: Duyệt xanh lá đặc, Từ chối viền đỏ, Xem trung tính) */}
                      <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <button
                            type="button"
                            onClick={() => setDetailReq(req)}
                            className="inline-flex items-center gap-1 px-2 py-1 border border-bdr bg-surf text-mu hover:bg-act rounded text-xs font-medium cursor-pointer"
                            title="Xem chi tiết"
                          >
                            <Eye size={12} />
                            <span>Xem</span>
                          </button>

                          {req.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleReject(req.id)}
                                disabled={isProcessing}
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-dgr text-dgr hover:bg-dgrbg rounded text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                                title="Từ chối yêu cầu dọn ra"
                              >
                                {isProcessing ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                                <span>Từ chối</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApprove(req)}
                                disabled={isProcessing}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-ok2 hover:opacity-90 text-ok2-fg rounded text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                                title="Phê duyệt dọn ra & Giải phóng phòng"
                              >
                                {isProcessing ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                                <span>Duyệt dọn ra</span>
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => setDeleteTarget(req)}
                            className="p-1 border border-bdr text-mu hover:text-dgr hover:border-dgr rounded cursor-pointer transition-colors"
                            title="Xóa bản ghi"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
