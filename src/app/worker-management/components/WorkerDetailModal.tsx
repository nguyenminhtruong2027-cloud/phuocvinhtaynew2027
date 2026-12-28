'use client';
import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Worker, calcSoNgay, getProfileStatus } from '@/data/workers';
import {
  X,
  Pencil,
  Trash2,
  Phone,
  Building2,
  User,
  Users,
  History,
  Loader2,
  Printer,
  CheckCircle2,
  Box,
  Copy,
  Check,
  FileText,
  CalendarClock,
  Download,
  ExternalLink,
  AlertTriangle,
  ShieldAlert,
  Plus,
  Image as ImageIcon,
  MessageSquare,
  ChevronUp,
  ChevronDown,
  Pin,
  PinOff,
  DoorOpen,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace, makeWorkerWorkspaceKey } from '@/context/WorkspaceContext';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { printWorkerProfileA4 } from '@/lib/workerProfilePrint';
import { exportToExcel } from '@/lib/exportExcel';
import { normalizeBedLabel } from '@/lib/bedSync';
import { getVNDateString, residenceDaysVN } from '@/lib/vnDate';
import {
  DISCIPLINE_SEVERITY_META,
  type DisciplineRecord,
  countPriorViolationsForRecord,
  extractDisciplineMeta,
  fetchWorkerDisciplines,
  formatDisciplineZaloMessage,
  getDefenseDeadlineInfo,
} from '@/lib/disciplineService';
import { printDisciplineReportA4 } from '@/lib/disciplinePrint';
import {
  TAM_TRU_TYPES,
  getTamTruLoaiLabel,
  getDateExpiryStatus,
  getTodayDDMMYYYY,
  addMonthsToDateDDMMYYYY,
  type TamTruLoai,
} from '@/lib/cccdHelpers';
import { getEffectivePostMergerAddress } from '@/lib/vnAddress2025';

interface Props {
  worker: Worker;
  onClose: () => void;
  onEdit: (w: Worker) => void;
  onDelete?: (w: Worker) => void;
  canEdit?: boolean;
  onNavigatePrev?: () => void;
  onNavigateNext?: () => void;
  positionLabel?: string;
}

type ResidencyCategory = 'all' | 'transfer' | 'tam_tru' | 'tam_vang' | 'leave_restore';

interface TimelineEvent {
  id: string;
  time: string;
  title: string;
  detail: string;
  actor?: string;
  category: Exclude<ResidencyCategory, 'all'> | 'checkin';
}

interface ChangeAuditItem {
  id: string;
  time: string;
  action: string;
  actor: string;
  detail: string;
  changedFields: number;
}

function formatHistoryTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatShortDate(raw?: string): string {
  if (!raw) return '—';
  const s = raw.trim();
  if (!s) return '—';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  return s;
}

function CompactField({
  label,
  value,
  mono,
  copyable,
  tel,
  colSpan2,
  subHint,
  subHintClass,
}: {
  label: string;
  value?: string;
  mono?: boolean;
  copyable?: boolean;
  tel?: boolean;
  colSpan2?: boolean;
  subHint?: string;
  subHintClass?: string;
}) {
  const [copied, setCopied] = useState(false);
  const cleanVal = (value || '').trim();

  const handleCopy = async () => {
    if (!cleanVal) return;
    try {
      await navigator.clipboard.writeText(cleanVal);
      setCopied(true);
      toast.success(`Đã copy ${label}: ${cleanVal}`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Không thể tự động copy.');
    }
  };

  return (
    <div className={colSpan2 ? 'col-span-2' : ''}>
      <p className="text-[11px] font-medium text-mu leading-snug">{label}</p>
      <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
        <p
          className={`text-xs sm:text-[13px] font-semibold text-tx break-words leading-snug ${
            mono ? 'font-mono font-tabular' : ''
          }`}
        >
          {cleanVal || '—'}
        </p>
        {cleanVal && (copyable || tel) && (
          <div className="flex items-center gap-0.5 shrink-0">
            {tel && (
              <a
                href={`tel:${cleanVal.replace(/\s+/g, '')}`}
                className="p-1 rounded-md text-ok hover:bg-okbg/60 transition-colors"
                title={`Gọi ${cleanVal}`}
              >
                <Phone size={11} />
              </a>
            )}
            {copyable && (
              <button
                type="button"
                onClick={handleCopy}
                className="p-1 rounded-md text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
                title={`Sao chép ${label}`}
              >
                {copied ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
              </button>
            )}
          </div>
        )}
      </div>
      {subHint && <p className={`text-[10.5px] mt-0.5 ${subHintClass || 'text-mu'}`}>{subHint}</p>}
    </div>
  );
}

export default function WorkerDetailModal({
  worker: w,
  onClose,
  onEdit,
  onDelete,
  canEdit = true,
  onNavigatePrev,
  onNavigateNext,
  positionLabel,
}: Props) {
  const router = useRouter();
  const { currentUser } = useAuth();
  const { updateTamTruStatus, updateTamTruDetails } = useWorkers();
  const { activeTickets } = useOperations();
  const { openRoom360, togglePin, isPinned, recordRecent } = useWorkspace();

  const workspaceWorkerKey = useMemo(() => makeWorkerWorkspaceKey(w.id), [w.id]);
  const workerPinned = isPinned(workspaceWorkerKey);

  const workerLocSublabel = useMemo(
    () =>
      [
        w.ktx,
        w.day,
        w.phongSo ? `P.${w.phongSo}` : '',
        w.giuong ? `G${normalizeBedLabel(w.giuong)}` : '',
      ]
        .filter(Boolean)
        .join(' · ') || w.donVi || undefined,
    [w.ktx, w.day, w.phongSo, w.giuong, w.donVi]
  );

  useEffect(() => {
    recordRecent({
      key: workspaceWorkerKey,
      type: 'worker',
      label: w.hoVaTen || 'Công nhân',
      sublabel: workerLocSublabel,
      workerId: w.id,
    });
  }, [workspaceWorkerKey, w.id, w.hoVaTen, workerLocSublabel, recordRecent]);

  const roomActiveTickets = useMemo(() => {
    if (!w.ktx || !w.day || !w.phongSo) return [];
    const normR = normalizeRoomLabel(w.phongSo);
    return activeTickets.filter(
      t =>
        t.ktx.trim() === w.ktx.trim() &&
        t.day.trim() === w.day.trim() &&
        normalizeRoomLabel(t.phong_so) === normR
    );
  }, [activeTickets, w.ktx, w.day, w.phongSo]);

  const handleOpenRoom360 = () => {
    if (!w.ktx || !w.day || !w.phongSo) return;
    const normR = normalizeRoomLabel(w.phongSo);
    onClose();
    openRoom360(w.ktx, w.day, normR, {
      label: `${w.day} · P.${normR}`,
      sublabel: w.ktx,
    });
  };

  const [lazyAvatar, setLazyAvatar] = useState<string | undefined>(w.avatar);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [past,setPast]=useState<{id:string;rows:{ktx:string;day:string;phong_so:string;ngay_vao_ktx:string;ngay_ra_ktx:string;linked?:boolean}[];status:string}|null>(null);
  async function viewPrevious(){
    const id=w.id;
    setPast({id,rows:[],status:'Đang tra cứu…'});
    try{
      const sb=createClient();
      const rpcRes=await sb.rpc('pvt_stay_visits',{wid:id});
      if(!rpcRes.error&&Array.isArray(rpcRes.data)){
        setPast({id,rows:rpcRes.data,status:rpcRes.data.length?'Tối đa 50 đợt gần nhất trong phạm vi của bạn':'Chưa có đợt phù hợp trong phạm vi được xem.'});
        return;
      }
      const rpcCode=String(rpcRes.error?.code||'');
      const rpcMsg=String(rpcRes.error?.message||'').toLowerCase();
      const missingRpc=rpcCode==='42883'||rpcCode==='PGRST202'||rpcMsg.includes('does not exist')||rpcMsg.includes('not found');
      if(!missingRpc)throw Error(rpcRes.error?.message||'rpc_error');
      const {data,error}=await sb.from('worker_stay_history')
        .select('ktx,day,phong_so,ngay_vao_ktx,ngay_ra_ktx')
        .eq('worker_id',id).order('archived_at',{ascending:false}).limit(50);
      if(error||!data)throw Error();
      setPast({id,rows:data,status:data.length?'Tối đa 50 đợt gần nhất cùng mã hồ sơ':'Chưa thấy đợt lưu trú cũ cùng mã hồ sơ trong phạm vi được xem.'});
    }catch{setPast({id,rows:[],status:'Không tải được lịch sử. Vui lòng thử lại.'})}
  }
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [auditItems, setAuditItems] = useState<ChangeAuditItem[]>([]);
  const [workerDisciplines, setWorkerDisciplines] = useState<DisciplineRecord[]>([]);
  const [loadingDisciplines, setLoadingDisciplines] = useState(true);
  const [residencyFilter, setResidencyFilter] = useState<ResidencyCategory>('all');

  const [localTamTru, setLocalTamTru] = useState<'registered' | 'unregistered'>(
    w.tamTruStatus === 'registered' ? 'registered' : 'unregistered'
  );
  const [localTamTruLoai, setLocalTamTruLoai] = useState<TamTruLoai>(
    w.tamTruLoai === 'luu_tru' ? 'luu_tru' : 'tam_tru'
  );
  const [localTamTruNgayDK, setLocalTamTruNgayDK] = useState<string>(w.tamTruNgayDK || '');
  const [localTamTruHetHan, setLocalTamTruHetHan] = useState<string>(w.tamTruHetHan || '');
  const [localTamTruMaHoSo, setLocalTamTruMaHoSo] = useState<string>(w.tamTruMaHoSo || '');
  const [showTamTruQuickForm, setShowTamTruQuickForm] = useState(false);
  const [togglingTamTru, setTogglingTamTru] = useState(false);

  useEffect(() => {
    setLocalTamTru(w.tamTruStatus === 'registered' ? 'registered' : 'unregistered');
    setLocalTamTruLoai(w.tamTruLoai === 'luu_tru' ? 'luu_tru' : 'tam_tru');
    setLocalTamTruNgayDK(w.tamTruNgayDK || '');
    setLocalTamTruHetHan(w.tamTruHetHan || '');
    setLocalTamTruMaHoSo(w.tamTruMaHoSo || '');
    setShowTamTruQuickForm(false);
  }, [w.id, w.tamTruStatus, w.tamTruLoai, w.tamTruNgayDK, w.tamTruHetHan, w.tamTruMaHoSo]);

  // Escape closes drawer; ArrowUp / ArrowDown inspects previous / next worker
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxImage) setLightboxImage(null);
        else onClose();
        return;
      }
      if (lightboxImage) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.key === 'ArrowUp' && onNavigatePrev) {
        e.preventDefault();
        onNavigatePrev();
      } else if (e.key === 'ArrowDown' && onNavigateNext) {
        e.preventDefault();
        onNavigateNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, lightboxImage, onNavigatePrev, onNavigateNext]);

  // Lazy load avatar if omitted from list select
  useEffect(() => {
    setLazyAvatar(w.avatar);
    if (w.avatar !== undefined || !w.id) return;
    let cancelled = false;
    const supabase = createClient();
    void (async () => {
      try {
        const { data } = await supabase.from('workers').select('avatar').eq('id', w.id).maybeSingle();
        if (!cancelled && data && typeof (data as { avatar?: unknown }).avatar === 'string' && (data as { avatar: string }).avatar) {
          setLazyAvatar((data as { avatar: string }).avatar);
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [w.id, w.avatar]);

  // Lazy load worker disciplinary records
  useEffect(() => {
    let cancelled = false;
    setLoadingDisciplines(true);
    void (async () => {
      try {
        const list = await fetchWorkerDisciplines({
          worker_id: w.id,
          cccd: w.cccd || w.soCCCD,
          ma_nv: w.maNV,
          ho_va_ten: w.hoVaTen,
        });
        if (!cancelled) {
          setWorkerDisciplines(list);
        }
      } finally {
        if (!cancelled) setLoadingDisciplines(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [w.id, w.cccd, w.soCCCD, w.maNV, w.hoVaTen]);

  // Load both Residency History & Personal Audit Log immediately on open
  useEffect(() => {
    let cancelled = false;
    const loadHistoryAndAudit = async () => {
      setLoadingHistory(true);
      const timelineList: TimelineEvent[] = [];
      const auditList: ChangeAuditItem[] = [];

      const workerNgayVao = residenceDaysVN(w.ngayVaoKTX) === null ? '' : w.ngayVaoKTX;
      const workerNgayRa = w.ngayRaKTX || '';
      const locSummary = [
        w.ktx || 'KTX',
        w.day || '',
        w.phongSo ? `P.${w.phongSo}` : '',
        w.giuong ? `G${normalizeBedLabel(w.giuong)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      if (workerNgayVao) {
        timelineList.push({
          id: `checkin-${w.id}`,
          time: workerNgayVao,
          title: 'Vào KTX',
          detail: `Vào ${locSummary}`,
          category: 'checkin',
        });
      }

      if (workerNgayRa) {
        timelineList.push({
          id: `checkout-${w.id}`,
          time: workerNgayRa,
          title: 'Rời KTX',
          detail: `Trả phòng tại ${locSummary}`,
          category: 'leave_restore',
        });
      }

      if (w.tamTruStatus === 'registered' && w.tamTruNgayDK) {
        timelineList.push({
          id: `tamtru-${w.id}`,
          time: w.tamTruNgayDK,
          title: 'Đăng ký tạm trú',
          detail: `Đã khai báo${w.tamTruHetHan ? ` · Hạn ${w.tamTruHetHan}` : ''}${
            w.tamTruMaHoSo ? ` · HS ${w.tamTruMaHoSo}` : ''
          }`,
          category: 'tam_tru',
        });
      }

      try {
        const supabase = createClient();
        const trimmedMa = (w.maNV || '').trim();
        const isPlaceholderMa =
          !trimmedMa || ['-', '—', 'chờ mã', 'chưa có', 'n/a', 'null'].includes(trimmedMa.toLowerCase());
        const searchTerms = [!isPlaceholderMa ? trimmedMa : '', (w.hoVaTen || '').trim()].filter(Boolean);

        if (w.id || searchTerms.length > 0) {
          let logs: Array<{ id: string; timestamp: string; account: string; action: string; detail: string }> = [];
          const seenIds = new Set<string>();
          let error: { message?: string } | null = null;

          // 1) Fast indexed lookup by entity_id (zero full-text scan, zero name collision)
          if (w.id) {
            const byEntity = await supabase
              .from('audit_logs')
              .select('id, timestamp, account, action, detail')
              .eq('entity_id', w.id)
              .order('timestamp', { ascending: false })
              .limit(45);
            if (!byEntity.error && Array.isArray(byEntity.data)) {
              for (const row of byEntity.data as typeof logs) {
                if (row?.id && !seenIds.has(row.id)) {
                  seenIds.add(row.id);
                  logs.push(row);
                }
              }
            }
          }

          // 2) Legacy fallback only if indexed lookup returned fewer than 15 rows
          if (logs.length < 15 && searchTerms.length > 0) {
            const orFilter = searchTerms.map(t => `detail.ilike.%${t.replace(/[%_(),]/g, '')}%`).join(',');
            const fallback = await supabase
              .from('audit_logs')
              .select('id, timestamp, account, action, detail')
              .or(orFilter)
              .order('timestamp', { ascending: false })
              .limit(45 - logs.length);
            error = fallback.error;
            if (!fallback.error && Array.isArray(fallback.data)) {
              for (const row of fallback.data as typeof logs) {
                if (row?.id && !seenIds.has(row.id)) {
                  seenIds.add(row.id);
                  logs.push(row);
                }
              }
              logs.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
            }
          }

          if (!error && Array.isArray(logs)) {
            for (const row of logs) {
              const act = String(row.action || '');
              const rawDetail = String(row.detail || '');
              const actor = String(row.account || '').trim();
              let prettyDetail = rawDetail;
              let title = act || 'Cập nhật hồ sơ';
              let category: TimelineEvent['category'] = 'checkin';
              let isResidencyEvent = false;
              let changedFields = 1;

              try {
                if (rawDetail.trim().startsWith('{')) {
                  const parsed = JSON.parse(rawDetail);
                  if (parsed && typeof parsed === 'object') {
                    if (act === 'BED_REASSIGN' && parsed.from && parsed.to) {
                      title = 'Chuyển phòng / Đổi giường';
                      prettyDetail = `${parsed.from.day || ''} P.${parsed.from.phong_so || ''} → ${
                        parsed.to.day || ''
                      } P.${parsed.to.phong_so || ''} ${parsed.to.giuong ? `G${parsed.to.giuong}` : ''}`;
                      category = 'transfer';
                      isResidencyEvent = true;
                    } else if (act === 'CHECKOUT_APPROVED' || act === 'CHECKOUT_REQUEST') {
                      title = act === 'CHECKOUT_APPROVED' ? 'Duyệt trả phòng' : 'Yêu cầu trả phòng';
                      prettyDetail = `${parsed.ktx || ''} · ${parsed.day || ''} · P.${parsed.phong_so || ''}${
                        parsed.ly_do ? ` (${parsed.ly_do})` : ''
                      }`;
                      category = 'leave_restore';
                      isResidencyEvent = true;
                    } else if (parsed.changes && typeof parsed.changes === 'object') {
                      changedFields = Object.keys(parsed.changes).length;
                    }
                  }
                }
              } catch {
                // keep plain string
              }

              const lowerAct = act.toLowerCase();
              const lowerDet = prettyDetail.toLowerCase();
              if (
                lowerAct.includes('tạm trú') ||
                lowerDet.includes('tạm trú') ||
                lowerDet.includes('tam tru')
              ) {
                title = 'Cập nhật tạm trú';
                category = 'tam_tru';
                isResidencyEvent = true;
              } else if (lowerAct.includes('tạm vắng') || lowerDet.includes('tạm vắng')) {
                title = 'Ghi nhận tạm vắng';
                category = 'tam_vang';
                isResidencyEvent = true;
              } else if (
                lowerAct.includes('chuyển') ||
                lowerAct === 'bed_reassign' ||
                lowerDet.includes('chuyển phòng') ||
                lowerDet.includes('đổi giường')
              ) {
                title = 'Chuyển phòng / KTX';
                category = 'transfer';
                isResidencyEvent = true;
              } else if (
                lowerAct.includes('xóa') ||
                lowerAct === 'delete' ||
                lowerAct.includes('khôi phục') ||
                lowerDet.includes('khôi phục') ||
                lowerDet.includes('chuyển ra') ||
                lowerAct.includes('checkout')
              ) {
                title = lowerDet.includes('khôi phục') ? 'Khôi phục hồ sơ' : 'Rời KTX / Chuyển ra';
                category = 'leave_restore';
                isResidencyEvent = true;
              }

              if (isResidencyEvent) {
                timelineList.push({
                  id: `audit-ev-${row.id}`,
                  time: String(row.timestamp || ''),
                  title,
                  detail: prettyDetail,
                  actor: actor || undefined,
                  category,
                });
              }

              auditList.push({
                id: String(row.id),
                time: String(row.timestamp || ''),
                action: act || 'Cập nhật',
                actor: actor || 'Hệ thống',
                detail: prettyDetail,
                changedFields,
              });
            }
          }
        }
      } catch {
        // non-blocking
      }

      if (!cancelled) {
        timelineList.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
        setEvents(timelineList);
        setAuditItems(auditList);
        setLoadingHistory(false);
      }
    };

    void loadHistoryAndAudit();
    return () => {
      cancelled = true;
    };
  }, [w.id, w.hoVaTen, w.maNV, w.ktx, w.day, w.phongSo, w.giuong, w.ngayVaoKTX, w.ngayRaKTX, w.tamTruStatus, w.tamTruNgayDK, w.tamTruHetHan, w.tamTruMaHoSo]);

  const profileCheck = useMemo(() => getProfileStatus(w), [w]);
  const stayDays = residenceDaysVN(w.ngayVaoKTX) === null ? null : calcSoNgay(w.ngayVaoKTX, w.ngayRaKTX);
  const cccdExpiryInfo = getDateExpiryStatus(w.cccdNgayHetHan, 30);
  const tamTruExpiryInfo =
    localTamTru === 'registered'
      ? getDateExpiryStatus(localTamTruHetHan, 15)
      : { state: 'unknown' as const, daysLeft: null, label: '' };
  const postMergerAddr = useMemo(
    () => getEffectivePostMergerAddress(w.hoKhauTinh, w.hoKhauMoi),
    [w.hoKhauTinh, w.hoKhauMoi]
  );

  const residencyCounts = useMemo(() => {
    let transfer = 0;
    let tamTru = 0;
    let tamVang = 0;
    let leaveRestore = 0;
    for (const e of events) {
      if (e.category === 'transfer') transfer++;
      else if (e.category === 'tam_tru') tamTru++;
      else if (e.category === 'tam_vang') tamVang++;
      else if (e.category === 'leave_restore') leaveRestore++;
    }
    return { total: events.length, transfer, tamTru, tamVang, leaveRestore };
  }, [events]);

  const visibleEvents = useMemo(() => {
    if (residencyFilter === 'all') return events;
    return events.filter(e => e.category === residencyFilter);
  }, [events, residencyFilter]);

  const auditSummary = useMemo(() => {
    const actors = new Set(auditItems.map(a => a.actor).filter(Boolean));
    const fields = auditItems.reduce((s, a) => s + (a.changedFields || 1), 0);
    const latest = auditItems[0]?.time ? formatShortDate(auditItems[0].time) : '—';
    return {
      events: auditItems.length,
      fields,
      actors: actors.size,
      latest,
    };
  }, [auditItems]);

  const handleOpenTamTruQuickForm = () => {
    if (!canEdit || togglingTamTru) return;
    if (localTamTru === 'registered') {
      void handleRevertTamTru();
      return;
    }
    const today = localTamTruNgayDK || getTodayDDMMYYYY();
    setLocalTamTruNgayDK(today);
    if (!localTamTruHetHan) {
      setLocalTamTruHetHan(addMonthsToDateDDMMYYYY(today, 12));
    }
    setShowTamTruQuickForm(true);
  };

  const handleRevertTamTru = async () => {
    const prevStatus = localTamTru;
    setTogglingTamTru(true);
    setLocalTamTru('unregistered');
    try {
      await updateTamTruStatus(w.id, 'unregistered');
      toast.success(`Đã chuyển ${w.hoVaTen} về Chưa ĐK tạm trú`, {
        duration: 5000,
        action: {
          label: 'Hoàn tác',
          onClick: () => {
            setLocalTamTru(prevStatus);
            void updateTamTruStatus(w.id, prevStatus);
          },
        },
      });
    } catch {
      setLocalTamTru(prevStatus);
      toast.error('Không thể cập nhật trạng thái tạm trú.');
    } finally {
      setTogglingTamTru(false);
    }
  };

  const handleConfirmTamTruDetails = async () => {
    if (!canEdit || togglingTamTru) return;
    setTogglingTamTru(true);
    try {
      await updateTamTruDetails(w.id, {
        tamTruStatus: 'registered',
        tamTruLoai: localTamTruLoai,
        tamTruNgayDK: localTamTruNgayDK.trim() || getTodayDDMMYYYY(),
        tamTruHetHan: localTamTruHetHan.trim(),
        tamTruMaHoSo: localTamTruMaHoSo.trim(),
      });
      setLocalTamTru('registered');
      setShowTamTruQuickForm(false);
      toast.success(`Đã ghi nhận Đã ĐK tạm trú cho ${w.hoVaTen}`);
    } catch {
      toast.error('Không thể lưu thông tin tạm trú.');
    } finally {
      setTogglingTamTru(false);
    }
  };

  const handleCopyProfileCard = async () => {
    const loc = [w.ktx, w.day, w.phongSo ? `P.${w.phongSo}` : '', w.giuong ? `G${normalizeBedLabel(w.giuong)}` : '']
      .filter(Boolean)
      .join(' · ');
    const tamTruSummary =
      localTamTru === 'registered'
        ? `Đã đăng ký (${getTamTruLoaiLabel(localTamTruLoai)})${localTamTruNgayDK ? ` · ĐK: ${localTamTruNgayDK}` : ''}${localTamTruHetHan ? ` · Hạn: ${localTamTruHetHan}` : ''}${localTamTruMaHoSo ? ` · Mã HS: ${localTamTruMaHoSo}` : ''}`
        : 'Chưa đăng ký';
    const text = [
      `Hồ sơ: ${w.hoVaTen}${w.maNV ? ` (${w.maNV})` : ''}`,
      [w.ngaySinh ? `NS: ${formatShortDate(w.ngaySinh)}` : '', w.gioiTinh ? `GT: ${w.gioiTinh}` : '', `DT: ${(w.danToc || '').trim() || 'Kinh'}`, `QT: ${(w.quocTich || '').trim() || 'Việt Nam'}`].filter(Boolean).join(' · '),
      w.cccd ? `CCCD: ${w.cccd}${w.cmndCu ? ` (CMND cũ: ${w.cmndCu})` : ''}` : '',
      [w.cccdNgayCap ? `Ngày cấp: ${formatShortDate(w.cccdNgayCap)}` : '', w.cccdNgayHetHan ? `Hạn: ${formatShortDate(w.cccdNgayHetHan)}` : ''].filter(Boolean).join(' · '),
      w.cccdNoiCap ? `Nơi cấp: ${w.cccdNoiCap}` : '',
      w.soDienThoai ? `SĐT: ${w.soDienThoai}` : '',
      w.queQuan ? `Quê quán: ${w.queQuan}` : '',
      w.hoKhauTinh ? `Thường trú (CCCD): ${w.hoKhauTinh}` : '',
      postMergerAddr.address ? `Địa chỉ sau sáp nhập (2025): ${postMergerAddr.address}` : '',
      w.ngheNghiep ? `Nghề nghiệp: ${w.ngheNghiep}` : '',
      w.donVi ? `Đơn vị: ${w.donVi}${w.tieuDoan ? ` · TD ${w.tieuDoan}` : ''}` : '',
      loc ? `Vị trí KTX: ${loc}` : '',
      `Tạm trú: ${tamTruSummary}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Đã sao chép tóm tắt hồ sơ đầy đủ (sẵn sàng dán Zalo).');
    } catch {
      toast.error('Không thể sao chép.');
    }
  };

  const handlePrintProfile = () => {
    printWorkerProfileA4({
      worker: w,
      avatar: lazyAvatar,
      tamTruStatus: localTamTru,
      tamTruLoai: localTamTruLoai,
      tamTruNgayDK: localTamTruNgayDK,
      tamTruHetHan: localTamTruHetHan,
      tamTruMaHoSo: localTamTruMaHoSo,
      postMergerAddress: postMergerAddr.address,
      printedBy: currentUser?.name || currentUser?.email || '',
    });
  };

  const handleExportResidencyHistory = () => {
    if (events.length === 0) {
      toast.info('Chưa có lịch sử cư trú để xuất.');
      return;
    }
    const rows = events.map((ev, i) => ({
      STT: i + 1,
      'Công nhân': w.hoVaTen,
      'Mã NV': w.maNV || '—',
      'Sự kiện': ev.title,
      'Chi tiết': ev.detail,
      'Thời gian': formatHistoryTime(ev.time),
      'Người thao tác': ev.actor || 'Hệ thống',
    }));
    exportToExcel(rows, `LichSuCuTru_${w.maNV || w.hoVaTen}_${getVNDateString()}`, 'Lịch sử cư trú');
    toast.success('Đã xuất file Excel lịch sử cư trú.');
  };

  const handleExportWorkerAudit = () => {
    if (auditItems.length === 0) {
      toast.info('Chưa có nhật ký thay đổi riêng cho công nhân này.');
      return;
    }
    const rows = auditItems.map((it, i) => ({
      STT: i + 1,
      'Thời điểm': formatHistoryTime(it.time),
      'Hành động': it.action,
      'Người thao tác': it.actor,
      'Chi tiết thay đổi': it.detail,
    }));
    exportToExcel(rows, `NhatKy_${w.maNV || w.hoVaTen}_${getVNDateString()}`, 'Nhật ký thay đổi');
    toast.success('Đã xuất file Excel nhật ký thay đổi.');
  };

  const handleOpenSystemAudit = () => {
    const query = encodeURIComponent(w.hoVaTen || w.maNV || '');
    onClose();
    router.push(`/user-management?tab=audit&search=${query}`);
  };

  const handleOpenIn3D = () => {
    const params = new URLSearchParams();
    if (w.ktx) params.set('ktx', w.ktx);
    if (w.day) params.set('day', w.day);
    if (w.phongSo) params.set('room', w.phongSo);
    onClose();
    router.push(`/ktx-3d?${params.toString()}`);
  };

  const initialLetter = (w.hoVaTen || 'W').trim().charAt(0).toUpperCase();
  const profileComplete = profileCheck === 'full';
  const profileLabel =
    profileCheck === 'full'
      ? 'Đủ hồ sơ'
      : profileCheck === 'no_room'
      ? 'Chưa xếp phòng'
      : profileCheck === 'missing_cccd_sdt'
      ? 'Thiếu CCCD / SĐT'
      : 'Thiếu thông tin';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end modal-backdrop-scrim fade-in"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Hồ sơ công nhân ${w.hoVaTen}`}
        className="w-full max-h-[92dvh] sm:max-h-full sm:max-w-2xl sm:h-full bg-surf border-t sm:border-t-0 sm:border-l border-bdr2 rounded-t-3xl sm:rounded-none shadow-2xl flex flex-col overflow-hidden sheet-enter-bottom"
      >
        {/* Mobile Drag Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0 bg-surf">
          <span className="w-10 h-1 rounded-full bg-bdr3" />
        </div>

        {/* Unified 2-Tier Drawer Header (Zero horizontal squashing on mobile) */}
        <div className="px-4 sm:px-5 pt-2.5 sm:pt-3.5 pb-3 border-b border-bdr bg-surf space-y-2.5 shrink-0">
          {/* Row 1: Avatar + Name/Meta (full breathing room) + ONLY Pin & Close on mobile */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              {lazyAvatar ? (
                <button
                  type="button"
                  onClick={() => setLightboxImage({ url: lazyAvatar, title: w.hoVaTen })}
                  className="w-11 h-11 rounded-xl overflow-hidden border border-bdr2 shrink-0 cursor-pointer"
                  title="Xem ảnh lớn"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={lazyAvatar} alt={w.hoVaTen} className="w-full h-full object-cover" />
                </button>
              ) : (
                <div className="w-11 h-11 rounded-xl bg-pri text-white font-extrabold text-lg flex items-center justify-center shrink-0">
                  {initialLetter}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h2 className="text-base sm:text-lg font-extrabold text-tx truncate leading-tight">
                  {w.hoVaTen}
                </h2>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1 text-xs leading-snug">
                  <span className={`font-semibold whitespace-nowrap ${profileComplete ? 'text-ok' : 'text-wn'}`}>
                    {profileLabel}
                  </span>
                  {w.ktx && (
                    <>
                      <span className="text-ic" aria-hidden="true">·</span>
                      <span className="font-semibold text-wn whitespace-nowrap">{w.ktx}</span>
                    </>
                  )}
                  {w.day && (
                    <>
                      <span className="text-ic" aria-hidden="true">·</span>
                      <span className="font-semibold text-lnk whitespace-nowrap">{w.day}</span>
                    </>
                  )}
                  {w.phongSo && (
                    <>
                      <span className="text-ic" aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={handleOpenRoom360}
                        className="font-semibold text-ok hover:underline cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                        title="Mở ngăn kéo 360° của phòng này"
                      >
                        <span>
                          P.{w.phongSo}
                          {w.giuong ? ` · G${normalizeBedLabel(w.giuong)}` : ''}
                        </span>
                      </button>
                    </>
                  )}
                  {w.gioiTinh && (
                    <>
                      <span className="text-ic" aria-hidden="true">·</span>
                      <span className="font-semibold text-tx whitespace-nowrap">{w.gioiTinh}</span>
                    </>
                  )}
                  {workerDisciplines.length > 0 && (
                    <>
                      <span className="text-ic" aria-hidden="true">·</span>
                      <span className="font-bold text-dgr font-tabular whitespace-nowrap">
                        {workerDisciplines.length} VP
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Right Controls: Mobile = ONLY Pin + Close; Desktop = Full inline bar */}
            <div className="flex items-center gap-1.5 shrink-0">
              {(onNavigatePrev || onNavigateNext) && (
                <div className="hidden sm:inline-flex items-center rounded-xl border border-bdr bg-bg overflow-hidden mr-0.5">
                  <button
                    type="button"
                    onClick={onNavigatePrev}
                    disabled={!onNavigatePrev}
                    title="Công nhân trước (Phím ↑)"
                    className="p-1.5 text-mu hover:text-tx hover:bg-act disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <ChevronUp size={14} />
                  </button>
                  {positionLabel && (
                    <span className="px-1.5 text-[10px] font-mono tabular-nums font-semibold text-mu border-x border-bdr select-none">
                      {positionLabel}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={onNavigateNext}
                    disabled={!onNavigateNext}
                    title="Công nhân tiếp theo (Phím ↓)"
                    className="p-1.5 text-mu hover:text-tx hover:bg-act disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <ChevronDown size={14} />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() =>
                  togglePin({
                    key: workspaceWorkerKey,
                    type: 'worker',
                    label: w.hoVaTen || 'Công nhân',
                    sublabel: workerLocSublabel,
                    workerId: w.id,
                  })
                }
                title={workerPinned ? 'Bỏ ghim hồ sơ khỏi thanh đa nhiệm' : 'Ghim hồ sơ lên thanh đầu trang'}
                className={`w-10 h-10 sm:w-auto sm:h-auto sm:p-2 inline-flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                  workerPinned
                    ? 'bg-pri/15 border-pri2/50 text-lnk'
                    : 'bg-bg hover:bg-act border-bdr text-mu hover:text-tx'
                }`}
              >
                {workerPinned ? <PinOff size={15} /> : <Pin size={15} />}
              </button>

              {/* Desktop-only quick icon actions (on mobile, cleanly labeled below / in footer) */}
              <button
                type="button"
                onClick={handleCopyProfileCard}
                title="Sao chép tóm tắt hồ sơ (Zalo)"
                className="hidden sm:inline-flex items-center justify-center p-2 rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer"
              >
                <Copy size={14} />
              </button>
              <button
                type="button"
                onClick={handlePrintProfile}
                title="In phiếu hồ sơ"
                className="hidden sm:inline-flex items-center justify-center p-2 rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer"
              >
                <Printer size={14} />
              </button>
              {w.day && w.phongSo && (
                <button
                  type="button"
                  onClick={handleOpenIn3D}
                  title="Xem vị trí phòng trên Bản đồ 3D"
                  className="hidden sm:inline-flex items-center justify-center p-2 rounded-xl bg-bg hover:bg-act border border-bdr text-lnk hover:text-pri transition-colors cursor-pointer"
                >
                  <Box size={14} />
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(w)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <Pencil size={13} />
                  <span>Sửa</span>
                </button>
              )}
              {canEdit && onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(w)}
                  title="Chuyển ra / Nghỉ việc"
                  className="hidden sm:inline-flex items-center justify-center p-2 rounded-xl bg-dgrbg hover:opacity-90 border border-dgr/30 text-dgr transition-opacity cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng"
                className="w-10 h-10 sm:w-auto sm:h-auto sm:p-2 inline-flex items-center justify-center rounded-xl bg-bg hover:bg-act border border-bdr text-mu hover:text-tx transition-colors cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* Row 2 (Mobile only): Clean, labeled utility strip — zero mystery icons */}
          <div className="sm:hidden flex items-center gap-1.5 overflow-x-auto scrollbar-none pt-0.5">
            <button
              type="button"
              onClick={handleCopyProfileCard}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-bg hover:bg-act border border-bdr text-xs font-semibold text-tx whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Copy size={13} className="text-mu" />
              <span>Chép Zalo</span>
            </button>
            <button
              type="button"
              onClick={handlePrintProfile}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-bg hover:bg-act border border-bdr text-xs font-semibold text-tx whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer size={13} className="text-mu" />
              <span>In phiếu</span>
            </button>
            {w.day && w.phongSo && (
              <button
                type="button"
                onClick={handleOpenIn3D}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-bg hover:bg-act border border-bdr text-xs font-semibold text-lnk whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Box size={13} />
                <span>Xem 3D</span>
              </button>
            )}
            {w.soDienThoai && (
              <a
                href={`tel:${w.soDienThoai.replace(/\s+/g, '')}`}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-okbg/50 border border-ok2/35 text-xs font-bold text-ok whitespace-nowrap shrink-0"
              >
                <Phone size={13} />
                <span>Gọi điện</span>
              </a>
            )}
          </div>
        </div>

        {/* Slide-Over Scrollable Body */}
        <div className="p-3.5 sm:p-5 overflow-y-auto flex-1 bg-bg/50">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-stretch">
            <div className="col-span-full rounded-xl border border-bdr bg-act p-3 flex flex-wrap gap-3 text-sm"><strong>Hồ sơ cư trú</strong><span>{w.ktx} · {w.day} / {w.phongSo} · Giường {w.giuong||'chưa xếp'}</span><span>{localTamTru==='registered'?'Đã đăng ký':'Chưa đăng ký'} · Hạn {localTamTruHetHan||'chưa có'}</span>{!loadingHistory&&<span>{events.length} mốc lịch sử</span>}{!loadingDisciplines&&<span>{workerDisciplines.length} ghi nhận kỷ luật</span>}</div>
            {/* CARD 1: THÔNG TIN CÁ NHÂN & CCCD (Chuẩn hiển thị theo thẻ CCCD Việt Nam) */}
            <section className="rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                <User size={14} />
                <span>Thông tin cá nhân &amp; CCCD</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                <CompactField
                  label="Mã nhân viên"
                  value={w.maNV || 'Chờ mã'}
                  mono
                  copyable={Boolean(w.maNV)}
                />
                <CompactField
                  label="Số điện thoại"
                  value={w.soDienThoai}
                  mono
                  copyable
                  tel
                />
                <CompactField
                  label="Số CCCD / ĐDCN"
                  value={w.cccd || w.soCCCD}
                  mono
                  copyable
                />
                <CompactField
                  label="Số CMND cũ"
                  value={w.cmndCu}
                  mono
                  copyable={Boolean(w.cmndCu)}
                />
                <CompactField label="Ngày sinh" value={formatShortDate(w.ngaySinh)} mono />
                <CompactField label="Giới tính" value={w.gioiTinh || '—'} />
                <CompactField label="Dân tộc" value={(w.danToc || '').trim() || 'Kinh'} />
                <CompactField label="Quốc tịch" value={(w.quocTich || '').trim() || 'Việt Nam'} />
                <CompactField
                  label="Ngày cấp CCCD"
                  value={formatShortDate(w.cccdNgayCap)}
                  mono
                />
                <CompactField
                  label="Có giá trị đến"
                  value={w.cccdNgayHetHan ? formatShortDate(w.cccdNgayHetHan) : '—'}
                  mono
                  subHint={
                    w.cccdNgayHetHan && cccdExpiryInfo.state !== 'unknown'
                      ? cccdExpiryInfo.state === 'expired'
                        ? `Đã hết hạn (${Math.abs(cccdExpiryInfo.daysLeft ?? 0)} ngày)`
                        : cccdExpiryInfo.state === 'expiring'
                        ? `Sắp hết hạn (còn ${cccdExpiryInfo.daysLeft} ngày)`
                        : cccdExpiryInfo.state === 'lifetime'
                        ? 'Không thời hạn'
                        : 'Còn hạn'
                      : undefined
                  }
                  subHintClass={
                    cccdExpiryInfo.state === 'expired'
                      ? 'text-dgr font-semibold'
                      : cccdExpiryInfo.state === 'expiring'
                      ? 'text-wn font-semibold'
                      : cccdExpiryInfo.state === 'valid' || cccdExpiryInfo.state === 'lifetime'
                      ? 'text-ok'
                      : 'text-mu'
                  }
                />
                <CompactField
                  label="Nơi cấp CCCD"
                  value={w.cccdNoiCap}
                  colSpan2
                />
                <CompactField
                  label="Quê quán (theo CCCD)"
                  value={w.queQuan}
                  colSpan2
                />
                <CompactField
                  label="Nơi thường trú (theo CCCD)"
                  value={w.hoKhauTinh}
                  copyable={Boolean(w.hoKhauTinh)}
                  colSpan2
                />
                <CompactField
                  label="Địa chỉ sau sáp nhập (2025)"
                  value={postMergerAddr.address}
                  copyable={Boolean(postMergerAddr.address)}
                  colSpan2
                  subHint={
                    postMergerAddr.isSaved
                      ? 'Đã chuẩn hóa song song theo NQ 202/2025/QH15'
                      : postMergerAddr.isAutoFallback
                      ? 'Tự quy đổi 63→34 tỉnh · Bấm Sửa để tra cứu xã/phường AI'
                      : 'Chưa cập nhật địa chỉ sau sáp nhập'
                  }
                  subHintClass={
                    postMergerAddr.isSaved
                      ? 'text-ok'
                      : postMergerAddr.isAutoFallback
                      ? 'text-wn font-medium'
                      : 'text-mu'
                  }
                />
                <CompactField
                  label="Nghề nghiệp / Lý do lưu trú"
                  value={w.ngheNghiep}
                  colSpan2
                />
              </div>
            </section>

            {/* CARD 2: THÔNG TIN KTX */}
            <section className="rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                  <Building2 size={14} />
                  <span>Thông tin KTX</span>
                </div>
                {w.ktx && w.day && w.phongSo && (
                  <button
                    type="button"
                    onClick={handleOpenRoom360}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-bg hover:bg-act border border-bdr2 text-[11px] font-semibold text-lnk transition-colors cursor-pointer whitespace-nowrap"
                    title="Xem danh sách bạn cùng phòng, CSVC & phiếu bảo trì tại phòng này"
                  >
                    <DoorOpen size={11} />
                    <span>Xem phòng 360°</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                <CompactField label="KTX" value={w.ktx} />
                <CompactField label="Đơn vị" value={w.donVi} />
                <CompactField label="Tiểu đoàn" value={w.tieuDoan} mono />
                <CompactField label="Dãy nhà" value={w.day} />
                <CompactField
                  label="Phòng · Giường"
                  value={
                    w.phongSo
                      ? `${w.phongSo}${w.giuong ? ` · Giường ${normalizeBedLabel(w.giuong)}` : ' · Chưa xếp giường'}`
                      : 'Chưa xếp phòng'
                  }
                  mono
                />
                <CompactField label="Ngày vào KTX" value={stayDays === null ? 'Cần xác minh' : formatShortDate(w.ngayVaoKTX)} mono />
                <CompactField
                  label="Ngày ra KTX"
                  value={w.ngayRaKTX ? formatShortDate(w.ngayRaKTX) : 'Đang ở'}
                />
                <CompactField label="Số ngày lưu trú" value={stayDays === null ? 'Chưa xác định' : stayDays + ' ngày'} mono />
              </div>
              {roomActiveTickets.length > 0 && (
                <button
                  type="button"
                  onClick={handleOpenRoom360}
                  className="mt-0.5 w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg tint-wn border border-wn/35 text-xs font-semibold text-wn hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Wrench size={13} className="shrink-0" />
                    <span className="truncate">
                      Phòng đang có {roomActiveTickets.length} phiếu bảo trì CSVC mở
                    </span>
                  </span>
                  <span className="text-[11px] underline shrink-0">Xem</span>
                </button>
              )}
            </section>

            {/* CARD 3: TỔ TRƯỞNG */}
            <section className="rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                <Users size={14} />
                <span>Tổ trưởng</span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                <CompactField label="Họ tên tổ trưởng" value={w.toTruong} />
                <CompactField
                  label="SĐT tổ trưởng"
                  value={w.sdtToTruong}
                  mono
                  copyable
                  tel
                />
              </div>
              {w.ghiChu && (
                <div className="pt-2 border-t border-bdr">
                  <p className="text-[11px] font-medium text-mu">Ghi chú hồ sơ</p>
                  <p className="text-xs text-tx mt-0.5 leading-relaxed">{w.ghiChu}</p>
                </div>
              )}
            </section>

            {/* CARD 4: TẠM TRÚ · TẠM VẮNG */}
            <section className="rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                  <CalendarClock size={14} />
                  <span>Tạm trú · Tạm vắng</span>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={togglingTamTru}
                    onClick={handleOpenTamTruQuickForm}
                    className="px-2.5 py-1 rounded-lg bg-bg hover:bg-act border border-bdr2 text-[11px] font-semibold text-tx transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {localTamTru === 'registered' ? 'Đổi về Chưa ĐK' : 'Cập nhật Đã ĐK'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                <div>
                  <p className="text-[11px] font-medium text-mu">Trạng thái</p>
                  <p
                    className={`text-xs sm:text-[13px] font-bold mt-0.5 flex items-center gap-1 ${
                      localTamTru === 'registered' ? 'text-ok' : 'text-wn'
                    }`}
                  >
                    {localTamTru === 'registered' ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                    <span>{localTamTru === 'registered' ? 'Đã đăng ký' : 'Chưa đăng ký'}</span>
                  </p>
                </div>
                <CompactField
                  label="Loại hình cư trú"
                  value={getTamTruLoaiLabel(localTamTruLoai)}
                />
                <CompactField
                  label="Ngày khai báo tạm trú"
                  value={localTamTruNgayDK}
                  mono
                />
                <CompactField
                  label="Hạn tạm trú"
                  value={localTamTruHetHan}
                  mono
                  subHint={
                    tamTruExpiryInfo.state === 'expired'
                      ? 'Đã quá hạn tạm trú'
                      : tamTruExpiryInfo.state === 'expiring'
                      ? `Sắp hết hạn (còn ${tamTruExpiryInfo.daysLeft} ngày)`
                      : undefined
                  }
                  subHintClass={
                    tamTruExpiryInfo.state === 'expired'
                      ? 'text-dgr font-semibold'
                      : tamTruExpiryInfo.state === 'expiring'
                      ? 'text-wn font-semibold'
                      : undefined
                  }
                />
                <CompactField
                  label="Mã hồ sơ DVC"
                  value={localTamTruMaHoSo}
                  mono
                  copyable={Boolean(localTamTruMaHoSo)}
                />
                <CompactField
                  label="Tạm vắng / Dự kiến ra"
                  value={w.ngayDuKienRa || '—'}
                  mono
                />
              </div>

              {showTamTruQuickForm && (
                <div className="pt-2.5 border-t border-bdr space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={localTamTruLoai}
                      onChange={e => setLocalTamTruLoai(e.target.value as TamTruLoai)}
                      className="px-2.5 py-1.5 rounded-lg bg-bg border border-bdr2 text-xs text-tx"
                    >
                      {TAM_TRU_TYPES.map(t => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={localTamTruMaHoSo}
                      onChange={e => setLocalTamTruMaHoSo(e.target.value)}
                      placeholder="Mã hồ sơ (nếu có)"
                      className="px-2.5 py-1.5 rounded-lg bg-bg border border-bdr2 text-xs text-tx"
                    />
                    <input
                      type="text"
                      value={localTamTruNgayDK}
                      onChange={e => setLocalTamTruNgayDK(e.target.value)}
                      placeholder="Ngày ĐK (DD/MM/YYYY)"
                      className="px-2.5 py-1.5 rounded-lg bg-bg border border-bdr2 text-xs text-tx font-tabular"
                    />
                    <input
                      type="text"
                      value={localTamTruHetHan}
                      onChange={e => setLocalTamTruHetHan(e.target.value)}
                      placeholder="Hạn (DD/MM/YYYY)"
                      className="px-2.5 py-1.5 rounded-lg bg-bg border border-bdr2 text-xs text-tx font-tabular"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowTamTruQuickForm(false)}
                      className="px-2.5 py-1 rounded-lg bg-bg border border-bdr text-xs text-mu hover:text-tx cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={togglingTamTru}
                      onClick={handleConfirmTamTruDetails}
                      className="px-3 py-1 rounded-lg bg-pri text-white text-xs font-bold cursor-pointer"
                    >
                      {togglingTamTru ? 'Đang lưu...' : 'Lưu tạm trú'}
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="col-span-full rounded-xl border border-bdr p-3 text-sm">
              <button type="button" className="font-semibold text-pri" onClick={viewPrevious}>Xem các đợt cư trú trước</button>
              {past?.id===w.id&&<div className="max-h-48 overflow-auto"><p role="status">{past.status}</p>{past.rows.map((r,i)=><p key={i} className="border-t border-bdr py-2">{r.linked&&<strong>Khớp thông tin · </strong>}{r.ngay_vao_ktx||'Chưa rõ'} → {r.ngay_ra_ktx||'Chưa rõ'} · {r.ktx} / {r.day} / {r.phong_so}</p>)}</div>}
            </section>
            {/* CARD 5: LỊCH SỬ CƯ TRÚ */}
            <section className="rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                  <History size={14} />
                  <span>Lịch sử cư trú</span>
                </div>
                <button
                  type="button"
                  onClick={handleExportResidencyHistory}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-pri text-white text-[11px] font-bold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <Download size={11} />
                  <span>Xuất lịch sử</span>
                </button>
              </div>

              {/* Interactive filter buttons */}
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: 'all' as ResidencyCategory, label: 'Tổng', count: residencyCounts.total },
                  { id: 'transfer' as ResidencyCategory, label: 'Chuyển phòng/KTX', count: residencyCounts.transfer },
                  { id: 'tam_tru' as ResidencyCategory, label: 'Tạm trú', count: residencyCounts.tamTru },
                  { id: 'tam_vang' as ResidencyCategory, label: 'Tạm vắng', count: residencyCounts.tamVang },
                  { id: 'leave_restore' as ResidencyCategory, label: 'Ra/Khôi phục', count: residencyCounts.leaveRestore },
                ].map(btn => {
                  const active = residencyFilter === btn.id;
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => setResidencyFilter(btn.id)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer font-tabular ${
                        active
                          ? 'bg-pri text-white'
                          : 'bg-bg border border-bdr text-mu hover:text-tx hover:bg-act/60'
                      }`}
                    >
                      {btn.label} <span className="font-mono">{btn.count}</span>
                    </button>
                  );
                })}
              </div>

              {/* Timeline list */}
              <div className="flex-1 max-h-44 overflow-y-auto space-y-2 pr-1">
                {loadingHistory ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-mu">
                    <Loader2 size={14} className="animate-spin text-pri2" />
                    <span>Đang tải lịch sử...</span>
                  </div>
                ) : visibleEvents.length === 0 ? (
                  <div className="py-6 text-center text-xs text-mu border border-dashed border-bdr rounded-xl">
                    Chưa có sự kiện cư trú thuộc mục này.
                  </div>
                ) : (
                  visibleEvents.map(ev => (
                    <div
                      key={ev.id}
                      className="pl-3 relative border-l border-bdr2 py-0.5 text-xs space-y-0.5"
                    >
                      <p className="text-tx font-semibold leading-snug">
                        <span className="text-lnk mr-1.5">{ev.title}</span>
                        <span>{ev.detail}</span>
                      </p>
                      <p className="text-[11px] text-mu font-tabular">
                        {formatHistoryTime(ev.time)}
                        {ev.actor ? ` · ${ev.actor}` : ''}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* CARD 6: NHẬT KÝ THAY ĐỔI */}
            <section className="rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                    <FileText size={14} />
                    <span>Nhật ký thay đổi</span>
                  </div>
                  <p className="text-[11px] text-mu mt-0.5">
                    Theo dõi ai đã sửa, thời điểm sửa và chi tiết thay đổi của hồ sơ này.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportWorkerAudit}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-bg hover:bg-act border border-bdr2 text-[11px] font-semibold text-tx transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download size={12} />
                  <span>Xuất Excel</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenSystemAudit}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-pri text-white text-[11px] font-bold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                >
                  <ExternalLink size={12} />
                  <span>Mở Nhật ký hệ thống</span>
                </button>
              </div>

              {/* Clean unboxed summary stats */}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-mu font-tabular">
                <span>
                  Sự kiện <strong className="text-tx font-mono">{auditSummary.events}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Trường thay đổi <strong className="text-tx font-mono">{auditSummary.fields}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Người thao tác <strong className="text-tx font-mono">{auditSummary.actors}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Lần gần nhất <strong className="text-tx font-mono">{auditSummary.latest}</strong>
                </span>
              </div>

              <div className="flex-1 max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {loadingHistory ? (
                  <div className="py-5 flex items-center justify-center gap-2 text-xs text-mu">
                    <Loader2 size={14} className="animate-spin text-pri2" />
                    <span>Đang tải nhật ký...</span>
                  </div>
                ) : auditItems.length === 0 ? (
                  <div className="py-5 text-center text-xs text-mu border border-dashed border-bdr rounded-xl">
                    Chưa có nhật ký thay đổi riêng cho công nhân này.
                  </div>
                ) : (
                  auditItems.slice(0, 10).map(item => (
                    <div
                      key={item.id}
                      className="p-2 rounded-lg bg-bg/70 border border-bdr text-[11.5px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-tx truncate">{item.action}</span>
                        <span className="text-[10.5px] text-mu font-tabular whitespace-nowrap">
                          {formatHistoryTime(item.time)}
                        </span>
                      </div>
                      <p className="text-mu line-clamp-2">{item.detail}</p>
                      <p className="text-[10.5px] text-ic truncate">Thao tác: {item.actor}</p>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* CARD 7: LỊCH SỬ KỶ LUẬT & VI PHẠM NỘI QUY */}
            <section className="lg:col-span-2 rounded-xl bg-surf border border-bdr p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-lnk tracking-wide">
                  <ShieldAlert size={14} className={workerDisciplines.length > 0 ? 'text-dgr' : 'text-lnk'} />
                  <span>Lịch sử Kỷ luật &amp; Vi phạm nội quy</span>
                  {!loadingDisciplines && (
                    <span
                      className={`font-mono font-tabular text-[11px] font-bold ${
                        workerDisciplines.length > 0 ? 'text-dgr' : 'text-mu'
                      }`}
                    >
                      ({workerDisciplines.length})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      router.push(`/shift-handover?tab=security&recordWorker=${encodeURIComponent(w.id)}`);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-pri text-white text-[11px] font-bold hover:opacity-95 transition-opacity whitespace-nowrap cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>Lập biên bản</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const q = (w.cccd || w.soCCCD || w.hoVaTen || '').trim();
                      onClose();
                      router.push(
                        q
                          ? `/shift-handover?tab=security&search=${encodeURIComponent(q)}`
                          : '/shift-handover?tab=security'
                      );
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-bg hover:bg-act border border-bdr2 text-[11px] font-semibold text-tx transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink size={11} />
                    <span>Xem tất cả</span>
                  </button>
                </div>
              </div>

              {loadingDisciplines ? (
                <div className="py-4 flex items-center justify-center gap-2 text-xs text-mu">
                  <Loader2 size={14} className="animate-spin text-pri2" />
                  <span>Đang kiểm tra hồ sơ kỷ luật...</span>
                </div>
              ) : workerDisciplines.length === 0 ? (
                <p className="text-xs text-mu">
                  Chưa ghi nhận biên bản vi phạm nội quy nào cho công nhân này.
                </p>
              ) : (
                <div className="divide-y divide-bdr border border-bdr rounded-xl overflow-hidden">
                  {workerDisciplines.slice(0, 6).map(rec => {
                    const meta = extractDisciplineMeta(rec);
                    const priorCount = countPriorViolationsForRecord(workerDisciplines, rec);
                    const deadline = getDefenseDeadlineInfo(rec);
                    const photoCount = meta.evidencePhotos.length;
                    const sev = DISCIPLINE_SEVERITY_META[rec.severity];
                    const sevTextClass =
                      sev?.tone === 'rose'
                        ? 'text-dgr'
                        : sev?.tone === 'amber'
                        ? 'text-wn'
                        : 'text-lnk';
                    return (
                      <div
                        key={rec.id}
                        className="px-3 py-2.5 bg-bg/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-tabular text-[11px]">
                            <span className="font-mono text-mu">{rec.incident_date}</span>
                            <span className={`font-bold ${sevTextClass}`}>{sev?.label || rec.severity}</span>
                            {meta.ruleCode && (
                              <span className="font-mono text-mu">
                                · {meta.ruleGroup ? `Nhóm ${meta.ruleGroup} · ` : ''}
                                {meta.ruleCode}
                              </span>
                            )}
                            {priorCount > 0 && (
                              <span className="font-bold text-dgr">
                                · Tái phạm (lần {priorCount + 1})
                              </span>
                            )}
                            {photoCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-lnk font-semibold">
                                · <ImageIcon size={10} /> {photoCount} ảnh
                              </span>
                            )}
                            <span className="text-mu">
                              · {rec.status === 'resolved' ? 'Đã xử lý' : 'Đang theo dõi'}
                            </span>
                            {deadline?.isOverdue && (
                              <span className="font-bold text-dgr">· {deadline.label}</span>
                            )}
                          </div>
                          <p className="font-semibold text-tx leading-snug">{rec.title}</p>
                          {rec.action_taken && (
                            <p className="text-[11px] text-mu line-clamp-1">Xử lý: {rec.action_taken}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  formatDisciplineZaloMessage(rec, priorCount)
                                );
                                toast.success('Đã sao chép mẫu báo cáo Zalo');
                              } catch {
                                toast.error('Không thể sao chép vào bộ nhớ tạm');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surf border border-bdr2 text-[11px] font-semibold text-lnk hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
                            title="Sao chép báo cáo nhanh gửi Zalo"
                          >
                            <MessageSquare size={11} />
                            <span>Zalo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => printDisciplineReportA4(rec, priorCount)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-[11px] font-semibold text-tx hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
                            title="In Biên bản vi phạm A4"
                          >
                            <Printer size={12} />
                            <span>In A4</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Mobile Sticky Bottom Action Bar (Primary thumb-zone actions + safe-area) */}
        {(canEdit || onNavigatePrev || onNavigateNext) && (
          <div className="sm:hidden px-4 pt-3 pb-[calc(14px+env(safe-area-inset-bottom,0px))] border-t border-bdr bg-surf flex items-center gap-2 shrink-0">
            {canEdit && (
              <button
                type="button"
                onClick={() => onEdit(w)}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold transition-opacity cursor-pointer"
              >
                <Pencil size={14} />
                <span>Chỉnh sửa hồ sơ</span>
              </button>
            )}
            {canEdit && onDelete && (
              <button
                type="button"
                onClick={() => onDelete(w)}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-dgrbg border border-dgr/35 text-dgr text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Trash2 size={14} />
                <span>Rời KTX</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Avatar Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-md w-full" onClick={e => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              className="w-full rounded-2xl border border-white/20 shadow-2xl"
            />
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-surf text-tx border border-bdr2 flex items-center justify-center shadow-lg cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}