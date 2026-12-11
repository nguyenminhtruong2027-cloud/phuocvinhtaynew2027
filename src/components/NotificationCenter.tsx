'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  Bell,
  Wrench,
  AlertTriangle,
  QrCode,
  LogOut,
  Clock,
  CheckCircle2,
  RefreshCw,
  Volume2,
  VolumeX,
  ArrowRight,
  X,
  Trash2,
  RotateCcw,
  ClipboardCheck,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';
import {
  getTicketCategoryShortLabel,
  getTicketSlaStatus,
} from '@/lib/maintenanceTickets';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { isAllKtxScope } from '@/lib/operationalTruth';

interface NotificationCenterProps {
  compact?: boolean;
  collapsed?: boolean;
}

interface ActionAlertItem {
  id: string;
  tone: 'danger' | 'warning' | 'info';
  icon: React.ComponentType<{ size?: number; className?: string }>;
  title: string;
  subtitle: string;
  count: number;
  href?: string;
  onAction?: () => void;
}

const DISMISSED_STORAGE_PREFIX = 'ktx_dismissed_notifications_v1_';
const DISMISSED_SYNC_EVENT = 'ktx_notifications_dismissed_updated';

type DismissedMap = Record<string, string>;

function getDismissedStorageKey(userId?: string | null): string {
  return `${DISMISSED_STORAGE_PREFIX}${userId || 'guest'}`;
}

function loadDismissedMap(userId?: string | null): DismissedMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getDismissedStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as DismissedMap) : {};
  } catch {
    return {};
  }
}

function saveDismissedMap(userId: string | null | undefined, next: DismissedMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getDismissedStorageKey(userId), JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent(DISMISSED_SYNC_EVENT, {
        detail: { userId: userId || 'guest', map: next },
      })
    );
  } catch {
    // ignore quota errors
  }
}

function getAlertFingerprint(item: ActionAlertItem): string {
  return `${item.count}|${item.title}|${item.subtitle}`;
}

export default function NotificationCenter({
  compact = false,
  collapsed = false,
}: NotificationCenterProps) {
  const router = useRouter();
  const { currentUser, isTechnician } = useAuth();
  const {
    loading,
    policy,
    selectedKtxScope,
    activeTickets,
    pendingRegCount,
    pendingCheckoutCount,
    pendingHandoverCount,
    overdueDefenseCount,
    scopedOverdueTamTruCount,
    scopedIntegrityAlertCount,
    openIntegrityCenter,
    soundEnabled,
    toggleSound,
    refreshOperations,
  } = useOperations();

  const [open, setOpen] = useState(false);
  const [dismissedMap, setDismissedMap] = useState<DismissedMap>({});
  const containerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left?: number; right?: number } | null>(null);

  useEffect(() => {
    const uid = currentUser?.id;
    setDismissedMap(loadDismissedMap(uid));
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string; map?: DismissedMap }>).detail;
      if (detail && detail.userId === (uid || 'guest') && detail.map) {
        setDismissedMap(detail.map);
      }
    };
    window.addEventListener(DISMISSED_SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener(DISMISSED_SYNC_EVENT, onSync);
    };
  }, [currentUser?.id]);

  // Compute floating portal position so sidebar overflow never clips the popover
  const updatePopoverPosition = useCallback(() => {
    if (!containerRef.current || typeof window === 'undefined') return;
    const rect = containerRef.current.getBoundingClientRect();
    if (compact) {
      setPopoverPos({
        top: Math.max(56, rect.bottom + 8),
        right: 12,
      });
    } else {
      const popoverWidth = 380;
      const preferredLeft = rect.right + 12;
      const maxLeft = Math.max(12, window.innerWidth - popoverWidth - 12);
      const clampedTop = Math.max(12, Math.min(rect.top, window.innerHeight - 340));
      setPopoverPos({
        top: clampedTop,
        left: Math.min(preferredLeft, maxLeft),
      });
    }
  }, [compact]);

  // Close on Escape or outside click & keep portal position synced
  useEffect(() => {
    if (!open) return;
    updatePopoverPosition();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideTrigger = containerRef.current?.contains(target);
      const insidePopover = popoverRef.current?.contains(target);
      if (!insideTrigger && !insidePopover) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePopoverPosition);
      window.removeEventListener('scroll', updatePopoverPosition, true);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [open, updatePopoverPosition]);

  // Unified Single Source of Truth: KTX-scoped overdue temporary residence count
  const overdueTamTruCount = isTechnician ? 0 : scopedOverdueTamTruCount;
  const scopeLabel = isAllKtxScope(selectedKtxScope) ? 'Tất cả KTX' : selectedKtxScope;

  const urgentTickets = useMemo(
    () => activeTickets.filter(t => t.priority === 'urgent'),
    [activeTickets]
  );

  const slaOverdueTickets = useMemo(
    () => activeTickets.filter(t => getTicketSlaStatus(t).state === 'overdue'),
    [activeTickets]
  );

  const items = useMemo<ActionAlertItem[]>(() => {
    const list: ActionAlertItem[] = [];

    if (urgentTickets.length > 0) {
      list.push({
        id: 'urgent-maint',
        tone: 'danger',
        icon: AlertTriangle,
        title: `${urgentTickets.length} phiếu báo hỏng KHẨN CẤP`,
        subtitle: urgentTickets
          .slice(0, 2)
          .map(t => `${t.day} ${formatRoomDisplay(t.phong_so)} (${getTicketCategoryShortLabel(t.category)})`)
          .join(' · '),
        count: urgentTickets.length,
        href: '/facilities?tab=maintenance',
      });
    }

    if (slaOverdueTickets.length > 0) {
      list.push({
        id: 'sla-overdue',
        tone: 'danger',
        icon: Clock,
        title: `${slaOverdueTickets.length} phiếu bảo trì quá hạn SLA`,
        subtitle: 'Khẩn cấp > 2 giờ hoặc thường > 24 giờ chưa hoàn thành',
        count: slaOverdueTickets.length,
        href: '/facilities?tab=maintenance',
      });
    }

    const normalOpen = activeTickets.length - urgentTickets.length;
    if (normalOpen > 0) {
      list.push({
        id: 'normal-maint',
        tone: 'warning',
        icon: Wrench,
        title: `${normalOpen} phiếu báo hỏng đang chờ / đang sửa`,
        subtitle: 'Nhấn để mở Trung tâm Kỹ thuật & Bảo trì',
        count: normalOpen,
        href: '/facilities?tab=maintenance',
      });
    }

    if (!isTechnician && pendingRegCount > 0) {
      list.push({
        id: 'qr-reg',
        tone: 'warning',
        icon: QrCode,
        title: `${pendingRegCount} hồ sơ QR đăng ký chờ duyệt`,
        subtitle: 'Công nhân mới quét mã chờ phân phòng & xác nhận',
        count: pendingRegCount,
        href: '/qr-portal?tab=registration',
      });
    }

    if (!isTechnician && pendingCheckoutCount > 0) {
      list.push({
        id: 'qr-checkout',
        tone: 'danger',
        icon: LogOut,
        title: `${pendingCheckoutCount} yêu cầu Check-out chờ duyệt`,
        subtitle: 'Công nhân báo rời KTX cần kiểm tra trả giường',
        count: pendingCheckoutCount,
        href: '/qr-portal?tab=checkout_approval',
      });
    }

    if (pendingHandoverCount > 0) {
      list.push({
        id: 'shift-handover-pending',
        tone: 'warning',
        icon: ClipboardCheck,
        title: `${pendingHandoverCount} biên bản giao ca chờ ký nhận`,
        subtitle: 'Cần xác nhận bàn giao để chốt ca trực 24/7',
        count: pendingHandoverCount,
        href: '/shift-handover?tab=handover',
      });
    }

    if (!isTechnician && overdueDefenseCount > 0) {
      list.push({
        id: 'discipline-overdue-defense',
        tone: 'danger',
        icon: ShieldAlert,
        title: `${overdueDefenseCount} biên bản kỷ luật quá hạn ${policy.defenseDeadlineDays} ngày bào chữa`,
        subtitle: 'Biên bản đang mở đã hết thời hạn giải trình cần chốt xử lý',
        count: overdueDefenseCount,
        href: '/shift-handover?tab=security',
      });
    }

    if (!isTechnician && overdueTamTruCount > 0) {
      list.push({
        id: 'overdue-tamtru',
        tone: 'info',
        icon: Clock,
        title: `${overdueTamTruCount} công nhân quá hạn tạm trú (> ${policy.tamTruOverdueDays} ngày)`,
        subtitle: `Phạm vi ${scopeLabel} · Cần bổ sung đăng ký tạm trú`,
        count: overdueTamTruCount,
        href: '/worker-management?tab=tam_tru&overdue=1',
      });
    }

    if (!isTechnician && scopedIntegrityAlertCount > 0) {
      list.push({
        id: 'integrity-alerts',
        tone: 'warning',
        icon: ShieldAlert,
        title: `${scopedIntegrityAlertCount} điểm lệch dữ liệu cần rà soát`,
        subtitle: `Phạm vi ${scopeLabel} · Bấm mở Quét & Tự sửa 1 chạm`,
        count: scopedIntegrityAlertCount,
        onAction: openIntegrityCenter,
      });
    }

    return list;
  }, [
    urgentTickets,
    slaOverdueTickets,
    activeTickets.length,
    isTechnician,
    pendingRegCount,
    pendingCheckoutCount,
    pendingHandoverCount,
    overdueDefenseCount,
    overdueTamTruCount,
    scopedIntegrityAlertCount,
    scopeLabel,
    openIntegrityCenter,
    policy.tamTruOverdueDays,
    policy.defenseDeadlineDays,
  ]);

  const visibleItems = useMemo(
    () => items.filter(item => dismissedMap[item.id] !== getAlertFingerprint(item)),
    [items, dismissedMap]
  );

  const dismissedItemsCount = items.length - visibleItems.length;

  const handleDismissItem = useCallback(
    (item: ActionAlertItem, e: React.MouseEvent) => {
      e.stopPropagation();
      const next: DismissedMap = {
        ...dismissedMap,
        [item.id]: getAlertFingerprint(item),
      };
      setDismissedMap(next);
      saveDismissedMap(currentUser?.id, next);
      toast.success('Đã xóa thông báo.');
    },
    [dismissedMap, currentUser?.id]
  );

  const handleClearAll = useCallback(() => {
    if (visibleItems.length === 0) return;
    const next: DismissedMap = { ...dismissedMap };
    visibleItems.forEach(item => {
      next[item.id] = getAlertFingerprint(item);
    });
    setDismissedMap(next);
    saveDismissedMap(currentUser?.id, next);
    toast.success(`Đã xóa tất cả ${visibleItems.length} thông báo.`);
  }, [visibleItems, dismissedMap, currentUser?.id]);

  const handleRestoreDismissed = useCallback(() => {
    const next: DismissedMap = {};
    setDismissedMap(next);
    saveDismissedMap(currentUser?.id, next);
    toast.success('Đã khôi phục thông báo.');
  }, [currentUser?.id]);

  const totalActionCount = useMemo(() => {
    let total = 0;
    for (const item of visibleItems) {
      if (item.id === 'sla-overdue') continue; // avoid double-counting tickets already in urgent/normal
      total += item.id === 'overdue-tamtru' ? 1 : item.count;
    }
    return total;
  }, [visibleItems]);

  const hasCritical = useMemo(
    () => visibleItems.some(item => item.tone === 'danger'),
    [visibleItems]
  );

  const handleItemClick = (item: ActionAlertItem) => {
    setOpen(false);
    if (item.onAction) {
      item.onAction();
    } else if (item.href) {
      router.push(item.href);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      {compact ? (
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          className="relative inline-flex items-center justify-center min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 lg:p-2 rounded-xl text-nav hover:text-tx hover:bg-act transition-colors duration-100 cursor-pointer"
          title="Trung tâm thông báo"
          aria-label="Mở trung tâm thông báo"
        >
          <Bell size={18} className={hasCritical ? 'text-dgr' : 'text-tx'} />
          {totalActionCount > 0 && (
            <span
              className={`absolute top-1.5 right-1.5 lg:-top-0.5 lg:-right-0.5 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center font-tabular ${
                hasCritical ? 'bg-dgr' : 'bg-amber-500'
              }`}
            >
              {totalActionCount > 99 ? '99+' : totalActionCount}
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          title="Trung tâm thông báo & việc cần xử lý"
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs text-tx transition-colors cursor-pointer ${
            collapsed ? 'justify-center px-2 relative' : ''
          }`}
          style={{ boxShadow: 'inset 0 1px 0 var(--specular)' }}
        >
          <Bell size={14} className={hasCritical ? 'text-dgr shrink-0' : 'text-lnk shrink-0'} />
          {!collapsed && (
            <>
              <span className="flex-1 text-left truncate font-semibold">Thông báo</span>
              {totalActionCount > 0 ? (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono font-tabular ${
                    hasCritical
                      ? 'bg-dgrbg text-dgr border border-dgr/40'
                      : 'tint-wn text-wn border border-wn/40'
                  }`}
                >
                  {totalActionCount > 99 ? '99+' : totalActionCount}
                </span>
              ) : (
                <span className="text-[10px] text-ok font-semibold">Ổn định</span>
              )}
            </>
          )}
          {collapsed && totalActionCount > 0 && (
            <span
              className={`absolute top-1 right-1 w-2 h-2 rounded-full ${
                hasCritical ? 'bg-dgr' : 'bg-wn'
              }`}
            />
          )}
        </button>
      )}

      {open &&
        popoverPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              top: popoverPos.top,
              left: popoverPos.left,
              right: popoverPos.right,
            }}
            className="fixed z-[90] w-[min(380px,calc(100vw-24px))] rounded-2xl bg-surf border border-bdr2 shadow-2xl overflow-hidden"
          >
            {/* Popover Header */}
            <div className="px-4 py-3 border-b border-bdr bg-side flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bell size={15} className="text-lnk shrink-0" />
                <div className="min-w-0">
                  <span className="text-xs sm:text-sm font-bold text-tx truncate block leading-tight">
                    Việc cần xử lý ngay
                  </span>
                  <span className="text-[10.5px] text-mu font-medium truncate block">
                    Phạm vi: {scopeLabel}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {visibleItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    title="Xóa tất cả thông báo"
                    aria-label="Xóa tất cả thông báo"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-mu hover:text-dgr hover:bg-dgrbg/70 transition-colors cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>Xóa hết</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleSound}
                  title={soundEnabled ? 'Đang bật chuông báo phiếu Khẩn cấp' : 'Đang tắt chuông báo'}
                  className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
                >
                  {soundEnabled ? <Volume2 size={14} className="text-ok" /> : <VolumeX size={14} />}
                </button>
                <button
                  type="button"
                  onClick={() => void refreshOperations()}
                  disabled={loading}
                  title="Làm mới thông báo"
                  className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin text-pri2' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  title="Đóng"
                  className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {/* Items List */}
            <div className="max-h-[65vh] overflow-y-auto divide-y divide-bdr">
              {visibleItems.length === 0 ? (
                <div className="py-10 px-5 text-center space-y-2">
                  <CheckCircle2 size={32} className="mx-auto text-ok" />
                  <p className="text-sm font-bold text-tx">Mọi thứ đều ổn định</p>
                  <p className="text-xs text-mu leading-relaxed">
                    {dismissedItemsCount > 0
                      ? 'Bạn đã xóa các thông báo hiện tại. Thông báo mới sẽ tự hiện lại khi có thay đổi.'
                      : 'Không có phiếu báo hỏng, hồ sơ QR hay cảnh báo tồn đọng cần xử lý ngay.'}
                  </p>
                </div>
              ) : (
                visibleItems.map(item => {
                  const Icon = item.icon;
                  const badgeTone =
                    item.tone === 'danger'
                      ? 'bg-dgrbg text-dgr border-dgr/35'
                      : item.tone === 'warning'
                      ? 'tint-wn text-wn border-wn/35'
                      : 'bg-bdg text-lnk border-bdr2';
                  return (
                    <div
                      key={item.id}
                      className="group flex items-stretch hover:bg-act/70 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleItemClick(item)}
                        className="flex-1 min-w-0 px-4 py-3 text-left flex items-start gap-3 cursor-pointer"
                      >
                        <span
                          className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${badgeTone}`}
                        >
                          <Icon size={15} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-bold text-tx leading-snug">{item.title}</p>
                          <p className="text-[11px] text-mu mt-0.5 line-clamp-2">{item.subtitle}</p>
                        </div>
                        <ArrowRight size={14} className="text-ic shrink-0 mt-1" />
                      </button>
                      <div className="pr-2.5 flex items-center">
                        <button
                          type="button"
                          onClick={e => handleDismissItem(item, e)}
                          title="Xóa thông báo này"
                          aria-label={`Xóa thông báo ${item.title}`}
                          className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-dgrbg transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {dismissedItemsCount > 0 && (
              <div className="px-4 py-2 border-t border-bdr bg-side/70 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-mu">
                  Đã ẩn {dismissedItemsCount} thông báo
                </span>
                <button
                  type="button"
                  onClick={handleRestoreDismissed}
                  className="inline-flex items-center gap-1 font-semibold text-lnk hover:underline cursor-pointer"
                >
                  <RotateCcw size={12} />
                  <span>Khôi phục</span>
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
