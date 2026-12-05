'use client';
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Worker, calcSoNgay } from '@/data/workers';
import {
  X,
  Pencil,
  Trash2,
  Phone,
  MapPin,
  Calendar,
  Building2,
  Shield,
  User,
  CreditCard,
  Users,
  History,
  Loader2,
  ArrowRightLeft,
  LogIn,
  LogOut,
  Printer,
  CheckCircle2,
  Clock,
  Box,
  Copy,
  Check,
  BedDouble,
  ShieldCheck,
  FileBadge2,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useWorkers } from '@/context/WorkerContext';
import { escapeHtml, printHtmlViaIframe } from '@/lib/printHtml';
import { SlidingTabs } from '@/components/ui/MotionPrimitives';
import { StatusTag, MonoChip } from '@/components/ui/StatusTag';
import { normalizeBedLabel } from '@/lib/bedSync';
import {
  TAM_TRU_TYPES,
  getDateExpiryStatus,
  getTodayDDMMYYYY,
  addMonthsToDateDDMMYYYY,
  type TamTruLoai,
} from '@/lib/cccdHelpers';

interface Props {
  worker: Worker;
  onClose: () => void;
  onEdit: (w: Worker) => void;
  onDelete?: (w: Worker) => void;
  /** If false, Edit buttons are hidden/disabled (read-only mode for staff without write access) */
  canEdit?: boolean;
}

interface TimelineEvent {
  id: string;
  time: string;
  title: string;
  detail: string;
  actor?: string;
  kind: 'checkin' | 'transfer' | 'checkout' | 'update';
}

function DetailRow({
  label,
  value,
  icon: Icon,
  mono,
  copyable,
  tel,
}: {
  label: string;
  value: string | undefined;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  mono?: boolean;
  copyable?: boolean;
  tel?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const cleanVal = (value || '').trim();
  const handleCopy = async () => {
    if (!cleanVal) return;
    try {
      await navigator.clipboard.writeText(cleanVal);
      setCopied(true);
      toast.success(`Đã copy ${label}: ${cleanVal}`);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error('Không thể tự động copy.');
    }
  };

  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-bdr last:border-0 group">
      {Icon && <Icon size={14} className="text-ic mt-0.5 flex-shrink-0" />}
      <div className="flex-1 min-w-0">
        <p className="text-xs text-mu font-medium">{label}</p>
        <p className={`text-sm text-tx mt-0.5 ${mono ? 'font-mono font-tabular' : 'font-semibold'} break-words`}>
          {cleanVal || <span className="text-mu italic text-xs font-normal">Chưa có thông tin</span>}
        </p>
      </div>
      {cleanVal && (copyable || tel) && (
        <div className="flex items-center gap-1 shrink-0 pt-1">
          {tel && (
            <a
              href={`tel:${cleanVal.replace(/\s+/g, '')}`}
              className="p-1.5 rounded-lg bg-okbg/40 text-ok hover:bg-okbg transition-colors"
              title={`Gọi ${cleanVal}`}
            >
              <Phone size={12} />
            </a>
          )}
          {copyable && (
            <button
              type="button"
              onClick={handleCopy}
              className="p-1.5 rounded-lg bg-act/70 text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
              title={`Sao chép ${label}`}
            >
              {copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function formatHistoryTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function WorkerDetailModal({ worker: w, onClose, onEdit, onDelete, canEdit = true }: Props) {
  const router = useRouter();
  const { updateTamTruStatus, updateTamTruDetails } = useWorkers();
  const [activeTab, setActiveTab] = useState<'info' | 'history'>('info');
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [lazyAvatar, setLazyAvatar] = useState<string | undefined>(w.avatar);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  const [localTamTru, setLocalTamTru] = useState<'registered' | 'unregistered'>(
    w.tamTruStatus === 'registered' ? 'registered' : 'unregistered'
  );
  const [localTamTruLoai, setLocalTamTruLoai] = useState<TamTruLoai>(w.tamTruLoai === 'luu_tru' ? 'luu_tru' : 'tam_tru');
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

  const cccdExpiryInfo = getDateExpiryStatus(w.cccdNgayHetHan, 30);
  const tamTruExpiryInfo = localTamTru === 'registered'
    ? getDateExpiryStatus(localTamTruHetHan, 15)
    : { state: 'unknown' as const, daysLeft: null, label: '' };

  const handleOpenTamTruQuickForm = () => {
    if (!canEdit || togglingTamTru) return;
    if (localTamTru === 'registered') {
      // Quick toggle back to unregistered with Undo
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
        duration: 6000,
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
        ? `Đã đăng ký${localTamTruHetHan ? ` (hạn ${localTamTruHetHan})` : ''}`
        : 'Chưa đăng ký';
    const text = [
      `👤 ${w.hoVaTen}${w.maNV ? ` (#${w.maNV})` : ''}`,
      w.cccd ? `🪪 CCCD: ${w.cccd}${w.cccdNgayCap ? ` (Cấp ${w.cccdNgayCap})` : ''}` : '',
      w.cccdNgayHetHan ? `⏳ Hạn CCCD: ${w.cccdNgayHetHan}` : '',
      w.soDienThoai ? `📞 SĐT: ${w.soDienThoai}` : '',
      w.hoKhauTinh ? `🏠 Thường trú: ${w.hoKhauTinh}` : '',
      w.donVi ? `🏢 Đơn vị: ${w.donVi}${w.tieuDoan ? ` (TD ${w.tieuDoan})` : ''}` : '',
      loc ? `🛏️ Vị trí: ${loc}` : '',
      `📋 Tạm trú: ${tamTruSummary}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Đã copy tóm tắt hồ sơ công nhân (dán thẳng Zalo)!');
    } catch {
      toast.error('Không thể tự copy.');
    }
  };

  const workerId = w.id;
  const workerMaNV = w.maNV || '';
  const workerName = w.hoVaTen || '';
  const workerNgayVao = w.ngayVaoKTX || '';
  const workerNgayRa = w.ngayRaKTX || '';
  const workerKtx = w.ktx || '';
  const workerDay = w.day || '';
  const workerPhong = w.phongSo || '';
  const workerGiuong = w.giuong || '';

  useEffect(() => {
    setLazyAvatar(w.avatar);
    if (w.avatar !== undefined || !w.id) return;
    let cancelled = false;
    const supabase = createClient();
    void (async () => {
      try {
        const { data } = await supabase
          .from('workers')
          .select('avatar')
          .eq('id', w.id)
          .maybeSingle();
        if (!cancelled && data && typeof (data as any).avatar === 'string' && (data as any).avatar) {
          setLazyAvatar((data as any).avatar);
        }
      } catch {
        // ignore lazy avatar load failures
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [w.id, w.avatar]);

  const isFemale =
    (w.gioiTinh || '').toLowerCase().includes('nữ') || (w.gioiTinh || '').toLowerCase() === 'nu';
  const platoonTone = w.tieuDoan === '113' ? 'teal' : w.tieuDoan === '111' ? 'pink' : w.tieuDoan ? 'blue' : 'amber';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (activeTab !== 'history') return;
    let cancelled = false;

    const loadHistory = async () => {
      setLoadingHistory(true);
      const list: TimelineEvent[] = [];

      if (workerNgayVao) {
        list.push({
          id: `checkin-${workerId}`,
          time: workerNgayVao,
          title: 'Tiếp nhận vào KTX',
          detail: `${workerKtx || 'KTX'} · ${workerDay || '—'} · Phòng ${workerPhong || '—'}${
            workerGiuong ? ` · Giường ${workerGiuong}` : ''
          }`,
          kind: 'checkin',
        });
      }

      if (workerNgayRa) {
        list.push({
          id: `checkout-date-${workerId}`,
          time: workerNgayRa,
          title: 'Ngày rời KTX đã ghi nhận',
          detail: `${workerKtx || 'KTX'} · ${workerDay || '—'} · Phòng ${workerPhong || '—'}`,
          kind: 'checkout',
        });
      }

      try {
        const supabase = createClient();
        const trimmedMa = workerMaNV.trim();
        const isPlaceholderMa =
          !trimmedMa ||
          ['-', '—', 'chờ mã', 'chưa có', 'n/a', 'null'].includes(trimmedMa.toLowerCase());
        const searchTerms = [
          !isPlaceholderMa ? trimmedMa : '',
          workerName.trim(),
        ].filter(Boolean);
        const auditRows: Array<{ id: string; timestamp: string; account: string; action: string; detail: string }> = [];

        if (searchTerms.length > 0) {
          const orFilter = searchTerms
            .map(t => `detail.ilike.%${t.replace(/[%_(),]/g, '')}%`)
            .join(',');
          const { data: logs, error } = await supabase
            .from('audit_logs')
            .select('id, timestamp, account, action, detail')
            .or(orFilter)
            .order('timestamp', { ascending: false })
            .limit(40);
          if (!error && logs) {
            auditRows.push(...logs);
          }
        }

        const safeLogFilter = !isPlaceholderMa
          ? `worker_id.eq.${workerId},ma_nv.eq.${trimmedMa}`
          : `worker_id.eq.${workerId}`;

        const [delRes, entryRes] = await Promise.all([
          supabase
            .from('worker_deletion_log')
            .select('id, deleted_at, ktx, day')
            .or(safeLogFilter)
            .order('deleted_at', { ascending: false })
            .limit(20),
          supabase
            .from('worker_entry_log')
            .select('id, entered_at, ktx, day')
            .or(safeLogFilter)
            .order('entered_at', { ascending: false })
            .limit(10),
        ]);

        const formatAuditDetail = (
          action: string,
          rawDetail: string
        ): { title: string; detail: string; kind: TimelineEvent['kind'] } => {
          const act = String(action || '');
          let prettyDetail = rawDetail || '';
          try {
            if (rawDetail.trim().startsWith('{')) {
              const parsed = JSON.parse(rawDetail);
              if (act === 'BED_REASSIGN' && parsed.from && parsed.to) {
                prettyDetail = `Từ ${parsed.from.ktx || ''} · ${parsed.from.day || ''} · P${parsed.from.phong_so || ''} · G${
                  parsed.from.giuong || ''
                } → Sang ${parsed.to.ktx || ''} · ${parsed.to.day || ''} · P${parsed.to.phong_so || ''} · G${
                  parsed.to.giuong || ''
                }`;
                return { title: 'Chuyển / Đổi giường', detail: prettyDetail, kind: 'transfer' };
              }
              if (act === 'BED_INSPECT_CONFIRM') {
                prettyDetail = `Xác nhận có mặt tại ${parsed.ktx || ''} · ${parsed.day || ''} · P${parsed.phong_so || ''} · G${
                  parsed.giuong || ''
                }`;
                return { title: 'Xác nhận kiểm tra giường QR', detail: prettyDetail, kind: 'checkin' };
              }
              if (act === 'CHECKOUT_APPROVED' || act === 'CHECKOUT_REQUEST') {
                prettyDetail = `${parsed.ho_va_ten || ''} (${parsed.ma_nv || '—'}) — ${parsed.ktx || ''} · ${
                  parsed.day || ''
                } · P${parsed.phong_so || ''}${parsed.ly_do ? ` | Lý do: ${parsed.ly_do}` : ''}`;
                return {
                  title: act === 'CHECKOUT_APPROVED' ? 'Duyệt trả phòng KTX' : 'Gửi yêu cầu trả phòng',
                  detail: prettyDetail,
                  kind: 'checkout',
                };
              }
              if (act === 'WORKER_HARD_DELETE') {
                prettyDetail = `${parsed.ho_va_ten || ''} (${parsed.ma_nv || parsed.cccd || '—'}) — ${parsed.ktx || ''} · ${
                  parsed.day || ''
                } · P${parsed.phong_so || ''}${parsed.giuong ? ` · G${parsed.giuong}` : ''} | Đã xác minh toàn vẹn xóa khỏi hệ thống`;
                return {
                  title: 'Xóa triệt để khỏi hệ thống',
                  detail: prettyDetail,
                  kind: 'checkout',
                };
              }
            }
          } catch {
            // Keep raw detail text
          }

          const kind: TimelineEvent['kind'] =
            act.includes('Chuyển') || act.includes('giường') || act === 'BED_REASSIGN'
              ? 'transfer'
              : act.includes('Trả') || act.includes('Xóa') || act.includes('CHECKOUT') || act === 'DELETE' || act === 'WORKER_HARD_DELETE'
              ? 'checkout'
              : act.includes('Thêm') || act.includes('Duyệt') || act === 'CREATE' || act === 'APPROVE_REGISTRATION'
              ? 'checkin'
              : 'update';
          return { title: act || 'Cập nhật hồ sơ', detail: prettyDetail, kind };
        };

        for (const log of auditRows) {
          const parsed = formatAuditDetail(log.action, log.detail);
          list.push({
            id: `audit-${log.id}`,
            time: log.timestamp,
            title: parsed.title,
            detail: parsed.detail,
            actor: log.account || undefined,
            kind: parsed.kind,
          });
        }

        if (!entryRes.error && entryRes.data) {
          for (const e of entryRes.data) {
            list.push({
              id: `entry-${e.id}`,
              time: e.entered_at,
              title: 'Ghi nhận nhập KTX (Hệ thống)',
              detail: `${e.ktx || 'KTX'} · ${e.day || '—'}`,
              kind: 'checkin',
            });
          }
        }

        if (!delRes.error && delRes.data) {
          for (const d of delRes.data) {
            list.push({
              id: `del-${d.id}`,
              time: d.deleted_at,
              title: 'Ghi nhận rời KTX / Trả phòng',
              detail: `${d.ktx || 'KTX'} · ${d.day || '—'}`,
              kind: 'checkout',
            });
          }
        }
      } catch {
        // Bỏ qua lỗi mạng khi tra cứu log bổ sung
      }

      list.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
      if (!cancelled) {
        setEvents(list);
        setLoadingHistory(false);
      }
    };

    loadHistory();
    return () => {
      cancelled = true;
    };
  }, [activeTab, workerId, workerMaNV, workerName, workerNgayVao, workerNgayRa, workerKtx, workerDay, workerPhong, workerGiuong]);

  const normBed = normalizeBedLabel(w.giuong);
  const locLabel = [w.ktx, w.day, w.phongSo ? `P.${w.phongSo}` : '', normBed ? `G${normBed}` : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 modal-backdrop-scrim fade-in" onClick={onClose}>
      <div
        onClick={e => e.stopPropagation()}
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl w-full sm:max-w-lg max-h-[92vh] sm:max-h-[90vh] flex flex-col overflow-hidden border-t sm:border border-bdr2 sheet-enter-bottom"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-act/50 shrink-0">
          <span className="w-10 h-1 rounded-full bg-bdr3" />
        </div>
        {/* Header */}
        <div className="flex items-center gap-3.5 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-bdr bg-act/50 shrink-0">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center text-lg font-extrabold flex-shrink-0 ${
              isFemale ? 'craft-icon-pink' : 'craft-icon-blue'
            }`}
          >
            {w.hoVaTen.split(' ').pop()?.charAt(0) ?? '?'}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-extrabold text-tx truncate">{w.hoVaTen}</h2>
            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
              <StatusTag tone={platoonTone} icon={Shield}>
                {w.tieuDoan ? `TD ${w.tieuDoan}` : 'Chưa phân bổ'}
              </StatusTag>
              {locLabel && <MonoChip tone="blue">{locLabel}</MonoChip>}
              <StatusTag
                tone={localTamTru === 'registered' ? 'teal' : 'amber'}
                icon={localTamTru === 'registered' ? CheckCircle2 : Clock}
              >
                {localTamTru === 'registered'
                  ? (localTamTruLoai === 'luu_tru' ? 'Đã TB lưu trú' : 'Đã ĐK tạm trú')
                  : 'Chưa ĐK'}
              </StatusTag>
              {cccdExpiryInfo.state === 'expired' && (
                <StatusTag tone="rose" icon={AlertTriangle}>
                  CCCD hết hạn
                </StatusTag>
              )}
              {tamTruExpiryInfo.state === 'expired' && (
                <StatusTag tone="rose" icon={AlertTriangle}>
                  Hết hạn tạm trú
                </StatusTag>
              )}
              {tamTruExpiryInfo.state === 'expiring' && (
                <StatusTag tone="amber" icon={Clock}>
                  Tạm trú {tamTruExpiryInfo.label}
                </StatusTag>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                const days = calcSoNgay(w.ngayVaoKTX, w.ngayRaKTX);
                const tamTruText = w.tamTruStatus === 'registered' ? 'Đã đăng ký tạm trú' : 'Chưa đăng ký tạm trú';
                const printedAt = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
                const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8" /><title>Phiếu Cư Trú - ${escapeHtml(w.hoVaTen)}</title>
<style>
  @page { size: A5 landscape; margin: 10mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111827; margin: 0; padding: 12px; font-size: 12px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 12px; }
  .title { font-size: 16px; font-weight: 800; color: #1e3a8a; margin: 0; }
  .sub { font-size: 11px; color: #4b5563; margin-top: 2px; }
  .badge { padding: 4px 10px; border: 1px solid #2563eb; border-radius: 6px; font-weight: 700; font-size: 11px; color: #1d4ed8; background: #eff6ff; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 18px; }
  .box { border: 1px solid #d1d5db; border-radius: 8px; padding: 10px; }
  .box h4 { margin: 0 0 8px 0; font-size: 11px; text-transform: uppercase; color: #374151; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
  .row { display: flex; justify-content: space-between; margin-bottom: 5px; gap: 8px; }
  .lbl { color: #6b7280; }
  .val { font-weight: 700; text-align: right; }
  .signs { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 16px; text-align: center; }
  .sign-box { padding-top: 4px; }
  .sign-line { margin-top: 38px; font-size: 11px; color: #4b5563; }
</style></head><body>
  <div class="header">
    <div>
      <p class="title">PHIẾU THÔNG TIN CƯ TRÚ KTX PHƯỚC VĨNH TÂY</p>
      <p class="sub">Ngày in: ${escapeHtml(printedAt)}</p>
    </div>
    <div class="badge">${escapeHtml(w.ktx || 'KTX')} · ${escapeHtml(w.day || '—')} · P${escapeHtml(w.phongSo || '—')} · G${escapeHtml(w.giuong || '—')}</div>
  </div>
  <div class="grid">
    <div class="box">
      <h4>Thông tin cá nhân</h4>
      <div class="row"><span class="lbl">Họ và tên:</span><span class="val">${escapeHtml(w.hoVaTen)}</span></div>
      <div class="row"><span class="lbl">Mã nhân viên:</span><span class="val">${escapeHtml(w.maNV || '—')}</span></div>
      <div class="row"><span class="lbl">Giới tính / Ngày sinh:</span><span class="val">${escapeHtml(w.gioiTinh || '—')} · ${escapeHtml(w.ngaySinh || '—')}</span></div>
      <div class="row"><span class="lbl">Dân tộc / Quốc tịch:</span><span class="val">${escapeHtml(w.danToc || 'Kinh')} · ${escapeHtml(w.quocTich || 'Việt Nam')}</span></div>
      <div class="row"><span class="lbl">Số CCCD:</span><span class="val">${escapeHtml(w.cccd || '—')}</span></div>
      <div class="row"><span class="lbl">Ngày cấp / Hạn CCCD:</span><span class="val">${escapeHtml(w.cccdNgayCap || '—')} · ${escapeHtml(w.cccdNgayHetHan || '—')}</span></div>
      <div class="row"><span class="lbl">Nơi cấp CCCD:</span><span class="val">${escapeHtml(w.cccdNoiCap || '—')}</span></div>
      <div class="row"><span class="lbl">Số điện thoại:</span><span class="val">${escapeHtml(w.soDienThoai || '—')}</span></div>
      <div class="row"><span class="lbl">Địa chỉ thường trú:</span><span class="val">${escapeHtml(w.hoKhauTinh || '—')}</span></div>
    </div>
    <div class="box">
      <h4>Thông tin lưu trú &amp; đơn vị</h4>
      <div class="row"><span class="lbl">Đơn vị / Tiểu đoàn:</span><span class="val">${escapeHtml(w.donVi || '—')}${w.tieuDoan ? ` (TD ${escapeHtml(w.tieuDoan)})` : ''}</span></div>
      <div class="row"><span class="lbl">Nghề nghiệp:</span><span class="val">${escapeHtml(w.ngheNghiep || 'Công nhân')}</span></div>
      <div class="row"><span class="lbl">Vị trí phòng giường:</span><span class="val">${escapeHtml([w.ktx, w.day, w.phongSo ? `Phòng ${w.phongSo}` : '', w.giuong ? `Giường ${w.giuong}` : ''].filter(Boolean).join(' · '))}</span></div>
      <div class="row"><span class="lbl">Ngày vào / ra KTX:</span><span class="val">${escapeHtml(w.ngayVaoKTX || '—')} → ${escapeHtml(w.ngayRaKTX || 'Đang ở')}</span></div>
      <div class="row"><span class="lbl">Số ngày lưu trú:</span><span class="val">${days !== null ? `${days} ngày` : '—'}</span></div>
      <div class="row"><span class="lbl">Trạng thái tạm trú:</span><span class="val">${escapeHtml(tamTruText)}${localTamTruHetHan ? ` (hạn ${escapeHtml(localTamTruHetHan)})` : ''}</span></div>
      <div class="row"><span class="lbl">Mã hồ sơ DVC:</span><span class="val">${escapeHtml(localTamTruMaHoSo || '—')}</span></div>
      <div class="row"><span class="lbl">Tổ trưởng:</span><span class="val">${escapeHtml(w.toTruong || '—')} (${escapeHtml(w.sdtToTruong || '—')})</span></div>
    </div>
  </div>
  <div class="signs">
    <div class="sign-box"><strong>Người lưu trú ký xác nhận</strong><div class="sign-line">(Ký và ghi rõ họ tên)</div></div>
    <div class="sign-box"><strong>Đại diện Ban Quản Lý KTX</strong><div class="sign-line">(Ký và ghi rõ họ tên)</div></div>
  </div>
</body></html>`;
                printHtmlViaIframe(html);
              }}
              className="p-2 rounded-lg hover:bg-act text-mu hover:text-lnk transition-colors cursor-pointer"
              title="In phiếu cư trú"
            >
              <Printer size={15} />
            </button>
            {canEdit ? (
              <button
                onClick={() => onEdit(w)}
                className="p-2 rounded-lg hover:bg-act text-mu hover:text-lnk transition-colors cursor-pointer"
                title="Chỉnh sửa"
              >
                <Pencil size={15} />
              </button>
            ) : (
              <button
                disabled
                title="Bạn không có quyền sửa công nhân thuộc KTX/Dãy này"
                className="p-2 rounded-lg text-ic cursor-not-allowed"
              >
                <Pencil size={15} />
              </button>
            )}
            {onDelete && (
              <button
                onClick={() => onDelete(w)}
                className="p-2 rounded-lg hover:bg-dgrbg text-mu hover:text-dgr transition-colors cursor-pointer"
                title="Xóa"
              >
                <Trash2 size={15} />
              </button>
            )}
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-act text-mu hover:text-tx transition-colors ml-0.5 cursor-pointer">
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Sliding Tabs */}
        <div className="px-5 py-2.5 border-b border-bdr bg-surf/80 space-y-2.5">
          <SlidingTabs<'info' | 'history'>
            layoutId="worker-detail-tabs"
            compact
            value={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'info', label: 'Thông tin chi tiết', icon: User },
              { id: 'history', label: 'Lịch sử lưu trú', icon: History, count: events.length > 0 ? events.length : undefined },
            ]}
          />

          {/* Quick Action Strip */}
          <div className="flex flex-wrap items-center gap-1.5">
            {canEdit && (
              <button
                type="button"
                disabled={togglingTamTru}
                onClick={handleOpenTamTruQuickForm}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                  localTamTru === 'registered'
                    ? 'bg-okbg/40 text-ok border-ok2/40 hover:bg-okbg/60'
                    : 'tint-wn text-wn border-wn/40 hover:opacity-90'
                }`}
              >
                {localTamTru === 'registered' ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                <span>{localTamTru === 'registered' ? 'Đã ĐK tạm trú' : 'Đánh dấu Đã ĐK tạm trú'}</span>
              </button>
            )}
            {canEdit && localTamTru === 'registered' && !showTamTruQuickForm && (
              <button
                type="button"
                onClick={() => setShowTamTruQuickForm(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-surf border border-bdr2 text-lnk hover:bg-act transition-colors cursor-pointer"
              >
                <FileBadge2 size={12} />
                <span>Sửa hạn ĐK</span>
              </button>
            )}
            {w.soDienThoai && (
              <a
                href={`tel:${w.soDienThoai.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-surf border border-bdr2 text-tx hover:bg-act transition-colors"
              >
                <Phone size={12} className="text-ok" />
                <span>Gọi CN</span>
              </a>
            )}
            {w.sdtToTruong && (
              <a
                href={`tel:${w.sdtToTruong.replace(/\s+/g, '')}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-surf border border-bdr2 text-tx hover:bg-act transition-colors"
              >
                <Phone size={12} className="text-lnk" />
                <span>Gọi Tổ trưởng</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleCopyProfileCard}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-surf border border-bdr2 text-tx hover:bg-act transition-colors cursor-pointer"
            >
              <Copy size={12} className="text-mu" />
              <span>Copy Zalo</span>
            </button>
            {w.ktx && w.day && w.phongSo && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push(`/bed-management?search=${encodeURIComponent(w.maNV || w.hoVaTen)}`);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-surf border border-bdr2 text-lnk hover:bg-act transition-colors cursor-pointer"
              >
                <BedDouble size={12} />
                <span>Đổi giường</span>
              </button>
            )}
          </div>

          {/* Compact Inline Quick TamTru Registration Panel */}
          {canEdit && showTamTruQuickForm && (
            <div className="p-3 rounded-xl bg-act/60 border border-bdr2 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-tx flex items-center gap-1.5">
                  <FileBadge2 size={13} className="text-pri2" />
                  Ghi nhận thông tin Đăng ký Tạm trú / Lưu trú
                </span>
                <button
                  type="button"
                  onClick={() => setShowTamTruQuickForm(false)}
                  className="text-mu hover:text-tx cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <label className="text-[11px] text-mu block mb-0.5">Hình thức</label>
                  <select
                    value={localTamTruLoai}
                    onChange={e => setLocalTamTruLoai(e.target.value as TamTruLoai)}
                    className="input-field text-xs py-1.5"
                  >
                    {TAM_TRU_TYPES.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-mu block mb-0.5">Ngày đăng ký</label>
                  <input
                    type="text"
                    value={localTamTruNgayDK}
                    onChange={e => setLocalTamTruNgayDK(e.target.value)}
                    placeholder="DD/MM/YYYY"
                    className="input-field text-xs py-1.5 font-tabular"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <label className="text-[11px] text-mu">Hạn tạm trú</label>
                    <div className="flex gap-1">
                      {[
                        { l: '+6T', m: 6 },
                        { l: '+1N', m: 12 },
                        { l: '+2N', m: 24 },
                      ].map(p => (
                        <button
                          key={p.l}
                          type="button"
                          onClick={() => setLocalTamTruHetHan(addMonthsToDateDDMMYYYY(localTamTruNgayDK, p.m))}
                          className="text-[10px] font-bold text-lnk hover:underline cursor-pointer"
                        >
                          {p.l}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={localTamTruHetHan}
                    onChange={e => setLocalTamTruHetHan(e.target.value)}
                    placeholder="DD/MM/YYYY"
                    className="input-field text-xs py-1.5 font-tabular"
                  />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] text-mu block mb-0.5">Mã hồ sơ DVC / Biên nhận (tùy chọn)</label>
                  <input
                    type="text"
                    value={localTamTruMaHoSo}
                    onChange={e => setLocalTamTruMaHoSo(e.target.value)}
                    placeholder="VD: H21.15-261205-0012"
                    className="input-field text-xs py-1.5 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowTamTruQuickForm(false)}
                  className="btn-secondary text-[11px] py-1 px-2.5"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={togglingTamTru}
                  onClick={handleConfirmTamTruDetails}
                  className="btn-glow-primary text-[11px] font-bold py-1 px-3 rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {togglingTamTru ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                  <span>Xác nhận Đã ĐK</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto scrollbar-thin px-5 py-3.5">
          {activeTab === 'info' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
              <div>
                <p className="text-[11px] font-bold text-ic uppercase tracking-wider mb-1 mt-1">Thông tin cá nhân &amp; CCCD</p>
                <DetailRow label="Họ và Tên" value={w.hoVaTen} icon={User} copyable />
                <DetailRow label="Mã nhân viên" value={w.maNV} icon={CreditCard} mono copyable />
                <DetailRow label="Giới tính" value={w.gioiTinh} />
                <DetailRow label="Ngày sinh" value={w.ngaySinh} icon={Calendar} mono />
                <DetailRow label="Dân tộc / Quốc tịch" value={`${w.danToc || 'Kinh'} · ${w.quocTich || 'Việt Nam'}`} />
                <DetailRow label="Số điện thoại" value={w.soDienThoai} icon={Phone} mono copyable tel />
                <DetailRow label="Số CCCD" value={w.cccd} icon={CreditCard} mono copyable />
                {w.cmndCu && <DetailRow label="CMND cũ (9 số)" value={w.cmndCu} mono copyable />}
                <DetailRow label="Ngày cấp CCCD" value={w.cccdNgayCap} icon={Calendar} mono />
                <div className="flex items-start gap-3 py-2.5 border-b border-bdr">
                  <Calendar size={14} className="text-ic mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-mu font-medium">Có giá trị đến (Hạn CCCD)</p>
                    <div className="flex items-center gap-2 flex-wrap mt-0.5">
                      <span className="text-sm text-tx font-mono font-tabular">
                        {w.cccdNgayHetHan || <span className="text-mu italic text-xs font-normal font-sans">Chưa có thông tin</span>}
                      </span>
                      {w.cccdNgayHetHan && cccdExpiryInfo.state !== 'unknown' && (
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          cccdExpiryInfo.state === 'expired'
                            ? 'tint-dgr text-dgr'
                            : cccdExpiryInfo.state === 'expiring'
                            ? 'tint-wn text-wn'
                            : 'bg-okbg text-ok'
                        }`}>
                          {cccdExpiryInfo.label}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <DetailRow label="Nơi cấp CCCD" value={w.cccdNoiCap} icon={ShieldCheck} />
                {w.queQuan && <DetailRow label="Quê quán" value={w.queQuan} icon={MapPin} />}
                <DetailRow label="Địa chỉ thường trú" value={w.hoKhauTinh} icon={MapPin} copyable />
                {w.ngheNghiep && <DetailRow label="Nghề nghiệp" value={w.ngheNghiep} />}

                {/* Legacy avatar preview (if present on older records) */}
                {lazyAvatar && (
                  <div className="py-2.5 border-b border-bdr">
                    <p className="text-xs text-mu font-medium mb-1.5">Ảnh hồ sơ (bấm để phóng to)</p>
                    <button
                      type="button"
                      onClick={() => setLightboxImage({ url: lazyAvatar, title: `Ảnh hồ sơ — ${w.hoVaTen}` })}
                      className="group relative rounded-xl overflow-hidden border border-bdr2 bg-act max-w-[200px] cursor-pointer"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={lazyAvatar}
                        alt={`Ảnh hồ sơ của ${w.hoVaTen}`}
                        className="w-full rounded-xl object-cover hover:opacity-90 transition-opacity"
                      />
                    </button>
                  </div>
                )}
              </div>
              <div>
                <p className="text-[11px] font-bold text-ic uppercase tracking-wider mb-1 mt-1">Thông tin KTX</p>
                <DetailRow label="KTX" value={w.ktx} icon={Building2} />
                <DetailRow label="Đơn vị" value={w.donVi} />
                <DetailRow label="Tiểu đoàn" value={w.tieuDoan || 'Chưa phân'} icon={Shield} />
                <DetailRow label="Dãy nhà" value={w.day} icon={Building2} />
                <DetailRow label="Phòng số" value={w.phongSo} mono />
                <DetailRow label="Số giường" value={w.giuong || '—'} mono />
                <DetailRow label="Ngày vào KTX" value={w.ngayVaoKTX} icon={Calendar} mono />
                <DetailRow label="Ngày ra KTX" value={w.ngayRaKTX || 'Đang ở'} mono />
                {w.ngayDuKienRa && <DetailRow label="Dự kiến lưu trú đến" value={w.ngayDuKienRa} icon={Calendar} mono />}
                <DetailRow
                  label="Số ngày lưu trú"
                  value={calcSoNgay(w.ngayVaoKTX, w.ngayRaKTX) !== null ? `${calcSoNgay(w.ngayVaoKTX, w.ngayRaKTX)} ngày` : '—'}
                  mono
                />

                <p className="text-[11px] font-bold text-ic uppercase tracking-wider mb-1 mt-3">Pháp lý Tạm trú (CT01 / ASM)</p>
                <DetailRow
                  label="Trạng thái"
                  value={localTamTru === 'registered' ? 'Đã đăng ký tạm trú / lưu trú' : 'Chưa đăng ký'}
                  icon={FileBadge2}
                />
                <DetailRow
                  label="Hình thức"
                  value={localTamTruLoai === 'luu_tru' ? 'Thông báo lưu trú (< 30 ngày)' : 'Đăng ký tạm trú (≥ 30 ngày)'}
                />
                <DetailRow label="Ngày ĐK tạm trú" value={localTamTruNgayDK} icon={Calendar} mono />
                <div className="flex items-start gap-3 py-2.5 border-b border-bdr">
                  <Calendar size={14} className="text-ic mt-0.5 flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-mu font-medium">Hạn tạm trú đến ngày</p>
                    <div className="flex items-center gap-2 flex-wrap mt-0.5">
                      <span className="text-sm text-tx font-mono font-tabular">
                        {localTamTruHetHan || <span className="text-mu italic text-xs font-normal font-sans">Chưa cập nhật</span>}
                      </span>
                      {localTamTru === 'registered' && localTamTruHetHan && tamTruExpiryInfo.state !== 'unknown' && (
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          tamTruExpiryInfo.state === 'expired'
                            ? 'tint-dgr text-dgr'
                            : tamTruExpiryInfo.state === 'expiring'
                            ? 'tint-wn text-wn'
                            : 'bg-okbg text-ok'
                        }`}>
                          {tamTruExpiryInfo.label}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {localTamTruMaHoSo && <DetailRow label="Mã hồ sơ DVC" value={localTamTruMaHoSo} mono copyable />}

                <p className="text-[11px] font-bold text-ic uppercase tracking-wider mb-1 mt-3">Tổ trưởng</p>
                <DetailRow label="Họ tên tổ trưởng" value={w.toTruong} icon={Users} />
                <DetailRow label="SĐT tổ trưởng" value={w.sdtToTruong} icon={Phone} mono copyable tel />
                {w.ghiChu && (
                  <>
                    <p className="text-[11px] font-bold text-ic uppercase tracking-wider mb-1 mt-3">Ghi chú</p>
                    <p className="text-sm text-tx bg-act/50 border border-bdr rounded-lg p-2.5">{w.ghiChu}</p>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="py-2">
              {loadingHistory ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-mu">
                  <Loader2 size={20} className="animate-spin text-pri2" />
                  <p className="text-xs">Đang tải lịch sử lưu trú &amp; chuyển giường...</p>
                </div>
              ) : events.length === 0 ? (
                <div className="py-12 text-center text-mu">
                  <History size={28} className="mx-auto mb-2 opacity-40" />
                  <p className="text-sm font-semibold text-tx">Chưa có mốc lịch sử nào</p>
                  <p className="text-xs mt-1">
                    Các thao tác chuyển phòng, đổi giường, hoặc duyệt trả phòng sẽ tự động ghi nhận tại đây.
                  </p>
                </div>
              ) : (
                <div className="relative pl-5 space-y-3 before:content-[''] before:absolute before:left-2 before:top-2 before:bottom-2 before:w-px before:bg-bdr2">
                  {events.map(ev => {
                    const dotBg =
                      ev.kind === 'checkin'
                        ? 'bg-ok2'
                        : ev.kind === 'transfer'
                        ? 'bg-pri2'
                        : ev.kind === 'checkout'
                        ? 'bg-dgr'
                        : 'bg-wn';
                    const tagTone =
                      ev.kind === 'checkin'
                        ? 'teal'
                        : ev.kind === 'transfer'
                        ? 'blue'
                        : ev.kind === 'checkout'
                        ? 'rose'
                        : 'amber';
                    const EvIcon =
                      ev.kind === 'checkin'
                        ? LogIn
                        : ev.kind === 'transfer'
                        ? ArrowRightLeft
                        : ev.kind === 'checkout'
                        ? LogOut
                        : History;
                    return (
                      <div key={ev.id} className="relative bg-act/50 border border-bdr rounded-xl p-3">
                        <span className={`absolute -left-[17px] top-4 w-2.5 h-2.5 rounded-full ${dotBg} ring-2 ring-surf`} />
                        <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                          <StatusTag tone={tagTone} icon={EvIcon}>
                            {ev.title}
                          </StatusTag>
                          <span className="text-[11px] font-mono font-tabular text-mu">{formatHistoryTime(ev.time)}</span>
                        </div>
                        <p className="text-xs text-tx/90 break-words leading-relaxed">{ev.detail}</p>
                        {ev.actor && (
                          <p className="text-[11px] text-mu mt-1.5">
                            Thực hiện: <span className="font-semibold text-tx">{ev.actor}</span>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-bdr bg-act/30 flex items-center justify-between gap-2">
          <div>
            {w.ktx && w.day && w.phongSo && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  router.push(`/ktx-3d?worker=${encodeURIComponent(w.id)}`);
                }}
                title="Mở vị trí giường của công nhân này trên Bản Đồ 3D"
                className="btn-secondary text-xs flex items-center gap-1.5 text-lnk"
              >
                <Box size={13} />
                <span>Xem 3D</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="btn-secondary text-xs">
              Đóng
            </button>
            {canEdit ? (
              <button onClick={() => onEdit(w)} className="btn-glow-primary px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                <Pencil size={13} />
                <span>Chỉnh sửa</span>
              </button>
            ) : (
              <button disabled className="btn-primary text-xs opacity-40 cursor-not-allowed">
                <Pencil size={13} />
                <span>Chỉ xem</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Safe in-modal CCCD Lightbox Viewer */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[70] bg-black/85 flex items-center justify-center p-4"
          onClick={e => {
            e.stopPropagation();
            setLightboxImage(null);
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-surf border border-bdr2 rounded-2xl max-w-2xl w-full overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-bdr">
              <span className="text-sm font-bold text-tx truncate">{lightboxImage.title}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 rounded-lg hover:bg-act text-mu hover:text-tx cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-3 bg-black/90 flex items-center justify-center max-h-[75vh]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImage.url}
                alt={lightboxImage.title}
                className="max-w-full max-h-[70vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}