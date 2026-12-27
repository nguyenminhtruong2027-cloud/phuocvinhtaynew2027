'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import {
  Search,
  LayoutDashboard,
  BarChart2,
  Users,
  Building2,
  BedDouble,
  QrCode,
  UserCog,
  ClipboardList,
  Sun,
  Moon,
  PanelLeft,
  RefreshCw,
  ArrowRight,
  Command,
  X,
  UserCheck,
  Box,
  DoorOpen,
  Wrench,
  ShieldAlert,
  Minimize2,
  Users2,
  UserMinus,
  ArrowLeftRight,
  BookmarkCheck,
  Clock,
  Sparkles,
  RotateCcw,
  ClipboardCheck,
  Wand2,
  Database,
  Scale,
  Ban,
  FileWarning,
  SlidersHorizontal,
  Inbox,
  Briefcase,
} from 'lucide-react';
import { useWorkers } from '@/context/WorkerContext';
import { useAuth } from '@/context/AuthContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import {
  applyTheme,
  getCurrentTheme,
  subscribeThemeChange,
  THEME_OPTIONS,
  type ThemeMode,
} from '@/lib/themeConfig';
import { MonoChip, StatusTag } from '@/components/ui/StatusTag';
import {
  FacilityItem,
  fetchFacilitiesList,
  formatRoomDisplay,
  normalizeRoomLabel,
} from '@/lib/facilityCapacity';
import { getKtxAccentToken, resolveKtxZoneMeta, useKtxZones } from '@/lib/ktxZones';
import { useHubFilter } from '@/lib/useHubView';
import { isAllKtxScope, matchesKtxScope } from '@/lib/operationalTruth';
import { getTicketCategoryShortLabel } from '@/lib/maintenanceTickets';
import {
  BlacklistRecord,
  DisciplineRecord,
  DISCIPLINE_SEVERITY_META,
  fetchBlacklist,
  fetchDisciplines,
  isBlacklistRecordEffective,
} from '@/lib/disciplineService';
import {
  REGULATION_GROUP_META,
  searchRegulationSituations,
} from '@/data/internalRegulations';
import { CACHE_KEYS, getCachedData } from '@/lib/clientCache';

interface RecentCommandRecord {
  id: string;
  label: string;
  sublabel?: string;
  href: string;
}

const RECENT_CMD_KEY = 'ktx_cmd_recent_v1';

function loadRecentCommands(): RecentCommandRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_CMD_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.slice(0, 5) : [];
  } catch {
    return [];
  }
}

function pushRecentCommand(rec: RecentCommandRecord): RecentCommandRecord[] {
  const prev = loadRecentCommands().filter(r => r.href !== rec.href);
  const next = [rec, ...prev].slice(0, 5);
  try {
    window.localStorage.setItem(RECENT_CMD_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

interface CommandItem {
  id: string;
  group:
    | 'recent'
    | 'worker'
    | 'room'
    | 'team'
    | 'ticket'
    | 'regulation'
    | 'discipline'
    | 'blacklist'
    | 'route'
    | 'action';
  label: string;
  sublabel?: string;
  badge?: React.ReactNode;
  icon: React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
  onSelect: () => void;
}

function stripVN(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function openCommandPalette() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ktx:open-command-palette'));
  }
}

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const { workers, workerIndex, refreshWorkers, refreshing } = useWorkers();
  const { currentUser, isAdmin, isTechnician, isSuperAdmin } = useAuth();
  const { activeTickets, policy, refreshOperations, openActionInbox, totalActionInboxCount, selectedKtxScope } = useOperations();
  const { zones: ktxZones } = useKtxZones();
  const { visible: hubVisible } = useHubFilter(currentUser?.id, isSuperAdmin);
  const { openWorker360, openRoom360, openUnit360 } = useWorkspace();

  const [themeMode, setThemeMode] = useState<ThemeMode>('midnight');
  const [roomsCatalog, setRoomsCatalog] = useState<FacilityItem[]>([]);
  const [disciplines, setDisciplines] = useState<DisciplineRecord[]>([]);
  const [blacklist, setBlacklist] = useState<BlacklistRecord[]>([]);
  const securityLoadedRef = useRef(false);
  const [recentRecords, setRecentRecords] = useState<RecentCommandRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    setRecentRecords(loadRecentCommands());
    let active = true;

    if (roomsCatalog.length === 0) {
      fetchFacilitiesList(false)
        .then(list => {
          if (active && list) setRoomsCatalog(list);
        })
        .catch(() => {});
    }

    // Lazy-load Discipline & Blacklist for Ctrl+K global lookup (uses L1 cache when warm)
    if (!isTechnician && !securityLoadedRef.current) {
      const cached = getCachedData<{
        disciplines: DisciplineRecord[];
        blacklist: BlacklistRecord[];
      }>(CACHE_KEYS.SECURITY_BUNDLE);
      if (cached) {
        setDisciplines(cached.disciplines || []);
        setBlacklist(cached.blacklist || []);
        securityLoadedRef.current = true;
      } else {
        Promise.all([fetchDisciplines(), fetchBlacklist()])
          .then(([dRes, bRes]) => {
            if (!active) return;
            setDisciplines(dRes.data || []);
            setBlacklist(bRes.data || []);
            securityLoadedRef.current = true;
          })
          .catch(() => {});
      }
    }

    return () => {
      active = false;
    };
  }, [open, roomsCatalog.length, isTechnician]);

  useEffect(() => {
    setThemeMode(getCurrentTheme());
    return subscribeThemeChange(setThemeMode);
  }, []);

  const selectTheme = useCallback((next: ThemeMode) => {
    applyTheme(next);
    setThemeMode(next);
  }, []);

  // Global keyboard shortcut (Ctrl+K / Cmd+K) + custom trigger event
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(prev => !prev);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onCustomOpen = () => setOpen(true);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('ktx:open-command-palette', onCustomOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('ktx:open-command-palette', onCustomOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const t = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(t);
    }
  }, [open]);

  const navigate = useCallback(
    (href: string, recentMeta?: { id: string; label: string; sublabel?: string }) => {
      if (recentMeta) {
        setRecentRecords(pushRecentCommand({ ...recentMeta, href }));
      }
      setOpen(false);
      router.push(href);
    },
    [router]
  );

  const routeItems: CommandItem[] = useMemo(() => {
    if (isTechnician) {
      return [
        {
          id: 'route-maintenance',
          group: 'route',
          label: 'Kỹ Thuật & Bảo Trì',
          sublabel: 'Tiếp nhận, xử lý phiếu báo hỏng QR & dọn phiếu đã xong',
          icon: Wrench,
          onSelect: () => navigate('/facilities?tab=maintenance'),
        },
        {
          id: 'route-ktx-3d',
          group: 'route',
          label: 'Bản Đồ 3D KTX',
          sublabel: 'Xem bản đồ nhiệt bảo trì 3D & vị trí phòng hỏng',
          icon: Box,
          onSelect: () => navigate('/ktx-3d?mode=maintenance'),
        },
        {
          id: 'route-facilities',
          group: 'route',
          label: 'Cơ Sở Vật Chất',
          sublabel: 'Danh mục phòng, thiết bị & ghi chú bảo trì',
          icon: Building2,
          onSelect: () => navigate('/facilities'),
        },
        {
          id: 'route-shift-handover',
          group: 'route',
          label: 'Sổ Giao Ca & Trực Ban 24/7',
          sublabel: 'Chốt số liệu ca trực, bàn giao tồn đọng & ký nhận ca',
          icon: ClipboardCheck,
          onSelect: () => navigate('/shift-handover'),
        },
      ];
    }

    const list: CommandItem[] = [
      {
        id: 'route-dashboard',
        group: 'route',
        label: 'Tổng Quan KTX',
        sublabel: 'Sơ đồ nhiệt phòng, KPI & hộp thư trực ca',
        icon: LayoutDashboard,
        onSelect: () => navigate('/'),
      },
      {
        id: 'route-report',
        group: 'route',
        label: 'Báo Cáo Biến Động',
        sublabel: 'Thống kê tạm trú, vào/ra & xuất báo cáo',
        icon: BarChart2,
        onSelect: () => navigate('/report-dashboard'),
      },
      {
        id: 'route-shift-handover',
        group: 'route',
        label: 'Trực Ca & Sổ Giao Ca 24/7',
        sublabel: 'Chốt số liệu theo ca, bàn giao tồn đọng, ký nhận & in biên bản A4',
        icon: ClipboardCheck,
        onSelect: () => navigate('/shift-handover'),
      },
      {
        id: 'route-workers',
        group: 'route',
        label: 'Quản Lý Công Nhân',
        sublabel: `${workers.length.toLocaleString('vi-VN')} hồ sơ đang lưu`,
        icon: Users,
        onSelect: () => navigate('/worker-management'),
      },
      {
        id: 'route-batch-assign',
        group: 'route',
        label: 'Xếp Phòng & Giường Hàng Loạt Thông Minh',
        sublabel: 'Gom nhóm theo tổ đội/giới tính, xếp giường nội phòng, gửi Zalo & xuất Excel',
        icon: Wand2,
        onSelect: () => navigate('/bed-management?tab=batch-assign'),
      },
      {
        id: 'route-teams',
        group: 'route',
        label: 'Quản Lý Tổ Đội & Báo Cáo Zalo',
        sublabel: 'Gom nhóm Tổ trưởng / Tiểu đoàn / Đơn vị & copy báo cáo Zalo 1 chạm',
        icon: Users2,
        onSelect: () => navigate('/worker-management?tab=teams'),
      },
      {
        id: 'route-facilities',
        group: 'route',
        label: 'Cơ Sở Vật Chất',
        sublabel: 'Danh mục phòng, thiết bị & định mức giường',
        icon: Building2,
        onSelect: () => navigate('/facilities'),
      },
      {
        id: 'route-beds',
        group: 'route',
        label: 'Quản Lý Giường',
        sublabel: 'Sơ đồ giường trống, kiểm tra có mặt & chuyển giường',
        icon: BedDouble,
        onSelect: () => navigate('/bed-management'),
      },
      {
        id: 'route-ktx-3d',
        group: 'route',
        label: 'Bản Đồ 3D KTX',
        sublabel: 'Mô hình 3D trực quan 6 Dãy × 15 Phòng, nội thất & hạ tầng Vincons',
        icon: Box,
        onSelect: () => navigate('/ktx-3d'),
      },
      {
        id: 'route-maintenance',
        group: 'route',
        label: 'Kỹ Thuật & Bảo Trì',
        sublabel: 'Phiếu báo hỏng QR, phân công xử lý & lịch sử sửa chữa',
        icon: Wrench,
        onSelect: () => navigate('/facilities?tab=maintenance'),
      },
      {
        id: 'route-security',
        group: 'route',
        label: 'An Ninh, Kỷ Luật & Quy Định NBC',
        sublabel: 'Sổ biên bản vi phạm, 274 tình huống NBC, Blacklist & Quét công nhân ảo',
        icon: ShieldAlert,
        onSelect: () => navigate('/shift-handover?tab=security'),
      },
      {
        id: 'route-qr',
        group: 'route',
        label: 'QR Portal',
        sublabel: 'Mã QR tự đăng ký, báo hỏng phòng, check-out & điểm danh',
        icon: QrCode,
        onSelect: () => navigate('/qr-portal'),
      },
    ];
    if (isAdmin) {
      list.push(
        {
          id: 'route-users',
          group: 'route',
          label: 'Quản Lý Tài Khoản',
          sublabel: 'Phân quyền Admin / Chuyên viên / Kỹ thuật viên',
          icon: UserCog,
          onSelect: () => navigate('/user-management'),
        },
        {
          id: 'route-audit',
          group: 'route',
          label: 'Nhật Ký Hệ Thống (Audit Log)',
          sublabel: 'Truy vết thao tác toàn hệ thống',
          icon: ClipboardList,
          onSelect: () => navigate('/user-management?tab=audit'),
        },
        {
          id: 'route-db-health',
          group: 'route',
          label: 'Sức Khỏe CSDL & Ngưỡng Vận Hành',
          sublabel: 'Kiểm toán bảo mật RLS, sửa lệch giường, Snapshot ngày & Ngưỡng chuẩn KTX',
          icon: Database,
          onSelect: () => navigate('/user-management?tab=db-health'),
        }
      );
    }
    return list;
  }, [isAdmin, isTechnician, navigate, workers.length]);

  const actionItems: CommandItem[] = useMemo(
    () => [
      {
        id: 'action-open-inbox',
        group: 'action' as const,
        label: 'Mở Hộp Thư Công Việc Thống Nhất (Action Inbox)',
        sublabel:
          totalActionInboxCount > 0
            ? `${totalActionInboxCount} đầu việc chờ xử lý: Đề xuất, QR, Bảo trì khẩn, Kỷ luật, Bàn giao ca`
            : 'Tập trung toàn bộ đầu việc cần duyệt & xử lý theo mức độ khẩn cấp',
        icon: Inbox,
        onSelect: () => {
          setOpen(false);
          openActionInbox();
        },
      },
      ...(!isTechnician
        ? [
            {
              id: 'action-new-discipline',
              group: 'action' as const,
              label: 'Lập Biên Bản Vi Phạm KTX (Quy định NBC)',
              sublabel: 'Mở ngay biểu mẫu ghi nhận vi phạm gắn mã 274 tình huống chuẩn Vincons',
              icon: FileWarning,
              onSelect: () =>
                navigate('/shift-handover?tab=security&action=new', {
                  id: 'action-new-discipline',
                  label: 'Lập Biên Bản Vi Phạm',
                  sublabel: 'An Ninh & Kỷ Luật',
                }),
            },
            {
              id: 'action-lookup-nbc',
              group: 'action' as const,
              label: 'Tra Cứu 274 Tình Huống Quy Định Nội Bộ Chung (NBC)',
              sublabel: 'Nhóm 1 (Sa thải) · Nhóm 2 (Lỗi lớn) · Nhóm 3 (Lỗi nhỏ) & chế tài chi tiết',
              icon: Scale,
              onSelect: () =>
                navigate('/shift-handover?tab=security&subtab=regulations', {
                  id: 'action-lookup-nbc',
                  label: 'Tra Cứu Quy Định NBC',
                  sublabel: '274 tình huống chuẩn Vincons',
                }),
            },
            {
              id: 'action-batch-checkout',
              group: 'action' as const,
              label: 'Check-out Hàng Loạt & Đối Chiếu Quân Số',
              sublabel: 'Dán danh sách nghỉ việc hoặc đối soát Excel nhân sự công trường ↔ KTX',
              icon: UserMinus,
              onSelect: () => navigate('/worker-management?action=batch-checkout'),
            },
            {
              id: 'action-bed-swap',
              group: 'action' as const,
              label: 'Hoán Đổi Giường 2 Công Nhân (A ⇄ B)',
              sublabel: 'Đổi chỗ trực tiếp 2 người ở Quản lý Giường',
              icon: ArrowLeftRight,
              onSelect: () => navigate('/bed-management?action=swap'),
            },
            {
              id: 'action-bed-reserve',
              group: 'action' as const,
              label: 'Đặt Giữ Chỗ Giường Cho Đoàn Sắp Vào',
              sublabel: 'Khoanh trước phòng/giường trống để tránh xếp nhầm',
              icon: BookmarkCheck,
              onSelect: () => navigate('/bed-management?action=reserve'),
            },
            {
              id: 'action-hallway-inspect',
              group: 'action' as const,
              label: 'Chế độ Đi Kiểm Phòng Thực Địa (Hành lang)',
              sublabel: 'Kiểm nhanh từng phòng trên điện thoại, báo hỏng & xuất Zalo cuối lượt',
              icon: ClipboardCheck,
              onSelect: () =>
                navigate('/bed-management?action=inspect', {
                  id: 'action-hallway-inspect',
                  label: 'Đi Kiểm Phòng Thực Địa',
                  sublabel: 'Kiểm phòng theo hành lang',
                }),
            },
            {
              id: 'action-group-intake',
              group: 'action' as const,
              label: 'Trợ Lý Đón Đoàn & Tự Động Xếp Giường Hàng Loạt',
              sublabel: 'Dự báo sức chứa Nam/Nữ, đặt giữ chỗ & gán giường liền kề',
              icon: Sparkles,
              onSelect: () =>
                navigate('/bed-management?action=group-intake', {
                  id: 'action-group-intake',
                  label: 'Trợ Lý Đón Đoàn & Xếp Giường',
                  sublabel: 'Dự báo sức chứa & xếp giường hàng loạt',
                }),
            },
            {
              id: 'action-quick-reentry',
              group: 'action' as const,
              label: 'Tái Nhập KTX 1 Chạm / Khôi Phục Check-out',
              sublabel: 'Tìm công nhân đã rời KTX để điền sẵn hồ sơ & kiểm tra Blacklist',
              icon: RotateCcw,
              onSelect: () =>
                navigate('/worker-management?open=reentry', {
                  id: 'action-quick-reentry',
                  label: 'Tái Nhập KTX 1 Chạm',
                  sublabel: 'Khôi phục hồ sơ công nhân cũ',
                }),
            },
            {
              id: 'action-overdue-tamtru',
              group: 'action' as const,
              label: `Lọc nhanh: Công nhân quá hạn tạm trú (>${policy.tamTruOverdueDays} ngày)`,
              sublabel: 'Mở ngay danh sách chưa đăng ký tạm trú quá ngưỡng chuẩn',
              icon: Clock,
              onSelect: () => navigate('/worker-management?quick=overdue_tamtru'),
            },
            {
              id: 'action-no-bed',
              group: 'action' as const,
              label: 'Lọc nhanh: Công nhân chưa gắn giường',
              sublabel: 'Rà soát & bổ sung vị trí giường còn trống',
              icon: BedDouble,
              onSelect: () => navigate('/worker-management?quick=no_bed'),
            },
            {
              id: 'action-hygiene',
              group: 'action' as const,
              label: 'Làm sạch & Chuẩn hóa Dữ liệu (Auto-Fix)',
              sublabel: 'Rà trùng CCCD/SĐT, viết hoa chuẩn tên & gộp tên đơn vị sai chính tả',
              icon: Sparkles,
              onSelect: () => navigate('/worker-management?open=hygiene'),
            },
            {
              id: 'action-consolidate',
              group: 'action' as const,
              label: 'Dồn phòng thông minh (Smart Defragmentation)',
              sublabel: 'Tự động gom phòng thưa người để giải phóng phòng trống nguyên căn',
              icon: Minimize2,
              onSelect: () => navigate('/bed-management?action=consolidate'),
            },
          ]
        : []),
      ...(isAdmin
        ? [
            {
              id: 'action-operational-policy',
              group: 'action' as const,
              label: 'Cấu hình Ngưỡng Vận Hành Chuẩn KTX',
              sublabel: `Tạm trú >${policy.tamTruOverdueDays} ngày · Bào chữa ${policy.defenseDeadlineDays} ngày · Vắng ${policy.absenceAlertNights} đêm · Giới nghiêm ${policy.curfewHour}:00`,
              icon: SlidersHorizontal,
              onSelect: () =>
                navigate('/user-management?tab=db-health', {
                  id: 'action-operational-policy',
                  label: 'Cấu hình Ngưỡng Vận Hành',
                  sublabel: 'Sức Khỏe CSDL & Ngưỡng Chuẩn',
                }),
            },
          ]
        : []),
      ...THEME_OPTIONS.map((opt) => ({
        id: `action-theme-${opt.id}`,
        group: 'action' as const,
        label: `Giao diện: ${opt.label}`,
        sublabel:
          themeMode === opt.id
            ? `Đang sử dụng · ${opt.description}`
            : opt.description,
        icon: opt.isLightSurface && opt.id !== 'executive' ? Sun : opt.id === 'executive' ? PanelLeft : Moon,
        onSelect: () => {
          selectTheme(opt.id);
          setOpen(false);
        },
      })),
      {
        id: 'action-sync',
        group: 'action',
        label: refreshing ? 'Đang đồng bộ dữ liệu...' : 'Đồng bộ lại toàn bộ dữ liệu',
        sublabel: 'Tải mới danh sách công nhân, phòng & tác vụ trực ca từ Supabase',
        icon: RefreshCw,
        onSelect: () => {
          refreshWorkers();
          void refreshOperations();
          setOpen(false);
        },
      },
    ],
    [isAdmin, isTechnician, navigate, policy, themeMode, selectTheme, refreshWorkers, refreshOperations, refreshing, openActionInbox, totalActionInboxCount]
  );

  // Smart prefix parser: `p:` rooms, `dv:` units/contractors, `qd:` regulations, `>` commands
  const parsedSearch = useMemo(() => {
    const trimmed = query.trim();
    const match = trimmed.match(/^(p:|phong:|dv:|unit:|qd:|nbc:|>)\s*(.*)$/i);
    if (!match) {
      return { mode: 'all' as const, raw: trimmed, norm: stripVN(trimmed) };
    }
    const prefix = match[1].toLowerCase();
    const rest = (match[2] || '').trim();
    const mode =
      prefix === 'p:' || prefix === 'phong:'
        ? ('room' as const)
        : prefix === 'dv:' || prefix === 'unit:'
        ? ('unit' as const)
        : prefix === 'qd:' || prefix === 'nbc:'
        ? ('regulation' as const)
        : ('command' as const);
    return { mode, raw: rest, norm: stripVN(rest) };
  }, [query]);

  const workerMatches: CommandItem[] = useMemo(() => {
    if (isTechnician) return [];
    if (parsedSearch.mode !== 'all') return [];
    if (!parsedSearch.raw) return [];
    const rawMatched = workerIndex
      .search(parsedSearch.raw, { limit: 20 })
      .filter(w => !w.ktx || hubVisible(w.ktx));
    const scopedFirst = !isAllKtxScope(selectedKtxScope)
      ? [...rawMatched].sort((a, b) => {
          const aIn = matchesKtxScope(a.ktx, selectedKtxScope) ? 0 : 1;
          const bIn = matchesKtxScope(b.ktx, selectedKtxScope) ? 0 : 1;
          return aIn - bIn;
        })
      : rawMatched;
    const matched = scopedFirst.slice(0, 7);

    return matched.map(w => {
      const zMeta = w.ktx ? resolveKtxZoneMeta(w.ktx, ktxZones) : null;
      const zAccent = zMeta ? getKtxAccentToken(zMeta.accent_color) : null;
      const loc = [
        w.day,
        w.phongSo ? `P.${w.phongSo}` : '',
        w.giuong ? `G${w.giuong.replace(/^(?:giường|giuong|g[.\s]*)\s*/i, '').trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return {
        id: `worker-${w.id}`,
        group: 'worker',
        label: w.hoVaTen || 'Không tên',
        sublabel: [
          zMeta ? `[${zMeta.code}]` : '',
          w.toTruong ? `Tổ trưởng: ${w.toTruong}` : w.donVi || 'Công nhân KTX',
        ]
          .filter(Boolean)
          .join(' · '),
        badge: (
          <div className="flex items-center gap-2 flex-wrap justify-end text-[11px]">
            {zMeta && zAccent && (
              <span className="inline-flex items-center gap-1 font-mono font-bold text-tx">
                <span className={`w-1.5 h-1.5 rounded-full ${zAccent.dotClass}`} />
                {zMeta.code}
              </span>
            )}
            {loc && <MonoChip tone="blue">{loc}</MonoChip>}
            {w.maNV && <MonoChip>#{w.maNV}</MonoChip>}
            <StatusTag tone={w.tamTruStatus === 'registered' ? 'teal' : 'amber'}>
              {w.tamTruStatus === 'registered' ? 'Tạm trú' : 'Chưa ĐK'}
            </StatusTag>
          </div>
        ),
        icon: UserCheck,
        onSelect: () => {
          setOpen(false);
          openWorker360(w.id, {
            label: w.hoVaTen || 'Công nhân',
            sublabel: [zMeta ? `[${zMeta.code}]` : '', loc || w.donVi || ''].filter(Boolean).join(' · ') || undefined,
          });
        },
      };
    });
  }, [isTechnician, parsedSearch, workerIndex, openWorker360, selectedKtxScope, ktxZones, hubVisible]);

  const roomMatches: CommandItem[] = useMemo(() => {
    if (parsedSearch.mode !== 'all' && parsedSearch.mode !== 'room') return [];
    const q = parsedSearch.norm;
    if (!q && parsedSearch.mode !== 'room') return [];
    if (roomsCatalog.length === 0) return [];
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const rawMatched = roomsCatalog.filter(f => {
      if (f.is_visible === false) return false;
      if (f.ktx && !hubVisible(f.ktx)) return false;
      if (tokens.length === 0) return true;
      const normR = normalizeRoomLabel(f.phong_khu_vuc);
      const zMeta = resolveKtxZoneMeta(f.ktx, ktxZones);
      const hay = stripVN(
        `${f.ktx} ${zMeta.code} ${f.day} phong ${normR} p.${normR} p${normR} ${f.phong_khu_vuc} ${f.ghi_chu || ''}`
      );
      return tokens.every(tok => hay.includes(tok));
    });
    const ordered = !isAllKtxScope(selectedKtxScope)
      ? [...rawMatched].sort((a, b) => {
          const aIn = matchesKtxScope(a.ktx, selectedKtxScope) ? 0 : 1;
          const bIn = matchesKtxScope(b.ktx, selectedKtxScope) ? 0 : 1;
          return aIn - bIn;
        })
      : rawMatched;
    const matched = ordered.slice(0, parsedSearch.mode === 'room' ? 10 : 6);

    return matched.map(f => {
      const normR = normalizeRoomLabel(f.phong_khu_vuc);
      const roomLabel = formatRoomDisplay(f.phong_khu_vuc);
      const liveResidents = workerIndex.getRoomResidents(f.ktx, f.day, normR).length;
      const zMeta = resolveKtxZoneMeta(f.ktx, ktxZones);
      const zAccent = getKtxAccentToken(zMeta.accent_color);
      return {
        id: `room-${f.id}`,
        group: 'room' as const,
        label: `[${zMeta.code}] ${f.day} · ${roomLabel}`,
        sublabel: `${f.ktx} · ${liveResidents}/${f.giuong || 20} người · Mở ngăn kéo 360°`,
        badge: (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-tx">
              <span className={`w-1.5 h-1.5 rounded-full ${zAccent.dotClass}`} />
              {zMeta.code}
            </span>
            <MonoChip tone="blue">Xem 360°</MonoChip>
          </div>
        ),
        icon: DoorOpen,
        onSelect: () => {
          setOpen(false);
          openRoom360(f.ktx, f.day, normR, {
            label: `[${zMeta.code}] ${f.day} · ${roomLabel}`,
            sublabel: f.ktx,
          });
        },
      };
    });
  }, [parsedSearch, roomsCatalog, workerIndex, openRoom360, selectedKtxScope, ktxZones, hubVisible]);

  const teamMatches: CommandItem[] = useMemo(() => {
    if (isTechnician) return [];
    if (parsedSearch.mode !== 'all' && parsedSearch.mode !== 'unit') return [];
    const q = parsedSearch.norm;
    if (!q && parsedSearch.mode !== 'unit') return [];
    if (parsedSearch.mode === 'all' && q.length < 2) return [];

    const unitItems: CommandItem[] = workerIndex
      .getUnitSummaries()
      .filter(u => !q || stripVN(u.unitName).includes(q))
      .slice(0, parsedSearch.mode === 'unit' ? 10 : 4)
      .map(u => {
        const tamTruPercent =
          u.workerCount > 0 ? Math.round((u.registeredTamTruCount / u.workerCount) * 100) : 0;
        return {
          id: `unit-${u.unitKey}`,
          group: 'team' as const,
          label: u.unitName,
          sublabel: `Đơn vị / Nhà thầu · ${u.workerCount} công nhân · ${u.roomCount} phòng · Tạm trú ${tamTruPercent}%`,
          badge: <MonoChip tone="blue">Đơn vị 360°</MonoChip>,
          icon: Briefcase,
          onSelect: () => {
            setOpen(false);
            openUnit360(u.unitName, {
              label: u.unitName,
              sublabel: `${u.workerCount} CN · ${u.roomCount} phòng`,
            });
          },
        };
      });

    return unitItems;
  }, [isTechnician, parsedSearch, workerIndex, openUnit360]);

  const ticketMatches: CommandItem[] = useMemo(() => {
    if (parsedSearch.mode !== 'all') return [];
    const q = parsedSearch.norm;
    if (!q || activeTickets.length === 0) return [];
    return activeTickets
      .filter(t => {
        if (t.ktx && !hubVisible(t.ktx)) return false;
        const hay = stripVN(
          `${t.ticket_code} ${t.ktx} ${t.day} ${t.phong_so} ${t.description} ${getTicketCategoryShortLabel(t.category)}`
        );
        return hay.includes(q);
      })
      .slice(0, 4)
      .map(t => ({
        id: `ticket-${t.id}`,
        group: 'ticket' as const,
        label: `${t.ticket_code} · ${t.day} · ${formatRoomDisplay(t.phong_so)}`,
        sublabel: `${getTicketCategoryShortLabel(t.category)} — ${t.description}`,
        badge: (
          <StatusTag tone={t.priority === 'urgent' ? 'rose' : 'amber'}>
            {t.status === 'in_progress' ? 'Đang sửa' : 'Chờ xử lý'}
          </StatusTag>
        ),
        icon: Wrench,
        onSelect: () =>
          navigate('/facilities?tab=maintenance', {
            id: `ticket-${t.id}`,
            label: `Phiếu ${t.ticket_code}`,
            sublabel: `${t.day} · ${formatRoomDisplay(t.phong_so)}`,
          }),
      }));
  }, [parsedSearch, activeTickets, navigate, hubVisible]);

  // 274 Vincons Internal Regulations Lookup
  const regulationMatches: CommandItem[] = useMemo(() => {
    if (isTechnician) return [];
    if (parsedSearch.mode !== 'all' && parsedSearch.mode !== 'regulation') return [];
    const q = parsedSearch.raw;
    if (parsedSearch.mode === 'all' && q.length < 2) return [];
    const matches = searchRegulationSituations(q || 'ktx', {
      limit: parsedSearch.mode === 'regulation' ? 10 : 5,
    });
    return matches.map(item => {
      const meta = REGULATION_GROUP_META[item.article.group];
      return {
        id: `reg-${item.code}`,
        group: 'regulation' as const,
        label: `#${item.situation.num} · ${item.situation.text}`,
        sublabel: `${item.article.id} (${item.article.title}) — ${item.article.firstOffensePenalty}`,
        badge: (
          <div className="flex items-center gap-1.5">
            <MonoChip>{item.code}</MonoChip>
            <StatusTag tone={meta.tone}>{meta.shortName}</StatusTag>
          </div>
        ),
        icon: Scale,
        onSelect: () =>
          navigate(
            `/shift-handover?tab=security&subtab=regulations&ruleCode=${encodeURIComponent(item.code)}`,
            {
              id: `reg-${item.code}`,
              label: `Quy định #${item.situation.num} (${meta.shortName})`,
              sublabel: item.article.title,
            }
          ),
      };
    });
  }, [isTechnician, parsedSearch, navigate]);

  // Discipline Records Search
  const disciplineMatches: CommandItem[] = useMemo(() => {
    if (isTechnician || parsedSearch.mode !== 'all') return [];
    const q = parsedSearch.norm;
    if (q.length < 2 || disciplines.length === 0) return [];
    return disciplines
      .filter(d => {
        const hay = stripVN(
          `${d.ho_va_ten} ${d.ma_nv || ''} ${d.cccd || ''} ${d.title} ${d.rule_code || ''} ${d.rule_title || ''} ${d.phong_so || ''}`
        );
        return hay.includes(q);
      })
      .slice(0, 4)
      .map(d => {
        const sev = DISCIPLINE_SEVERITY_META[d.severity];
        return {
          id: `disc-${d.id}`,
          group: 'discipline' as const,
          label: `${d.ho_va_ten} · ${d.title}`,
          sublabel: `${d.incident_date}${d.rule_code ? ` · ${d.rule_code}` : ''}${d.day ? ` · ${d.day} P.${d.phong_so || ''}` : ''}`,
          badge: (
            <StatusTag tone={sev?.tone || 'amber'}>
              {sev?.label || d.severity}
            </StatusTag>
          ),
          icon: FileWarning,
          onSelect: () =>
            navigate(`/shift-handover?tab=security&search=${encodeURIComponent(d.ho_va_ten)}`, {
              id: `disc-${d.id}`,
              label: `Biên bản: ${d.ho_va_ten}`,
              sublabel: d.title,
            }),
        };
      });
  }, [isTechnician, parsedSearch, disciplines, navigate]);

  // Blacklist Search
  const blacklistMatches: CommandItem[] = useMemo(() => {
    if (isTechnician || parsedSearch.mode !== 'all') return [];
    const q = parsedSearch.norm;
    if (q.length < 2 || blacklist.length === 0) return [];
    return blacklist
      .filter(b => {
        if (!isBlacklistRecordEffective(b)) return false;
        const hay = stripVN(`${b.ho_va_ten} ${b.cccd} ${b.ma_nv || ''} ${b.reason}`);
        return hay.includes(q);
      })
      .slice(0, 3)
      .map(b => ({
        id: `bl-${b.id}`,
        group: 'blacklist' as const,
        label: `${b.ho_va_ten} · CCCD ${b.cccd}`,
        sublabel: `Danh sách Đen: ${b.reason}`,
        badge: <StatusTag tone="rose">Cấm tái nhập</StatusTag>,
        icon: Ban,
        onSelect: () =>
          navigate(
            `/shift-handover?tab=security&subtab=blacklist&search=${encodeURIComponent(b.cccd || b.ho_va_ten)}`,
            {
              id: `bl-${b.id}`,
              label: `Blacklist: ${b.ho_va_ten}`,
              sublabel: `CCCD ${b.cccd}`,
            }
          ),
      }));
  }, [isTechnician, parsedSearch, blacklist, navigate]);

  const recentItems: CommandItem[] = useMemo(() => {
    if (query.trim()) return [];
    return recentRecords.map(r => ({
      id: `recent-${r.id}`,
      group: 'recent' as const,
      label: r.label,
      sublabel: r.sublabel || 'Truy cập gần đây',
      icon: Clock,
      onSelect: () => navigate(r.href),
    }));
  }, [query, recentRecords, navigate]);

  const filteredRoutes = useMemo(() => {
    if (parsedSearch.mode !== 'all' && parsedSearch.mode !== 'command') return [];
    const q = parsedSearch.norm;
    if (!q) return routeItems;
    return routeItems.filter(
      r => stripVN(r.label).includes(q) || stripVN(r.sublabel || '').includes(q)
    );
  }, [parsedSearch, routeItems]);

  const filteredActions = useMemo(() => {
    if (parsedSearch.mode !== 'all' && parsedSearch.mode !== 'command') return [];
    const q = parsedSearch.norm;
    if (!q) return actionItems;
    return actionItems.filter(
      a => stripVN(a.label).includes(q) || stripVN(a.sublabel || '').includes(q)
    );
  }, [parsedSearch, actionItems]);

  const allItems = useMemo(
    () => [
      ...recentItems,
      ...roomMatches,
      ...workerMatches,
      ...blacklistMatches,
      ...disciplineMatches,
      ...regulationMatches,
      ...teamMatches,
      ...ticketMatches,
      ...filteredRoutes,
      ...filteredActions,
    ],
    [
      recentItems,
      roomMatches,
      workerMatches,
      blacklistMatches,
      disciplineMatches,
      regulationMatches,
      teamMatches,
      ticketMatches,
      filteredRoutes,
      filteredActions,
    ]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (allItems.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => (i + 1) % allItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => (i - 1 + allItems.length) % allItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = allItems[activeIndex];
      if (target) target.onSelect();
    }
  };

  let runningIndex = -1;

  const renderSection = (title: string, items: CommandItem[]) => {
    if (items.length === 0) return null;
    return (
      <div className="py-1.5">
        <p className="px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-ic">{title}</p>
        <div className="space-y-0.5 px-1.5">
          {items.map(item => {
            runningIndex += 1;
            const idx = runningIndex;
            const isSelected = idx === activeIndex;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={item.onSelect}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-act border border-bdr2 text-tx shadow-sm'
                    : 'border border-transparent text-nav hover:bg-act/50 hover:text-tx'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    isSelected ? 'craft-icon-blue' : 'bg-surf border border-bdr text-ic'
                  }`}
                >
                  <Icon size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm font-semibold text-tx truncate">{item.label}</p>
                  {item.sublabel && (
                    <p className="text-[11px] text-mu truncate mt-0.5">{item.sublabel}</p>
                  )}
                </div>
                {item.badge ? (
                  <div className="shrink-0 hidden sm:block">{item.badge}</div>
                ) : (
                  <ArrowRight
                    size={14}
                    className={`shrink-0 transition-transform ${
                      isSelected ? 'text-lnk translate-x-0.5' : 'text-ic opacity-40'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-stretch sm:items-start justify-center p-0 sm:pt-[12vh] sm:px-4">
      {/* Backdrop */}
      <div
        onClick={() => setOpen(false)}
        className="fixed inset-0 modal-backdrop-scrim fade-in"
        aria-hidden="true"
      />

      {/* Palette Dialog (Mobile: 100dvh full-screen keyboard-safe; Desktop: centered modal) */}
      <div
        role="dialog"
        aria-label="Tìm kiếm nhanh toàn hệ thống"
        className="relative z-10 w-full h-[100dvh] sm:h-auto sm:max-w-2xl surface-elevated rounded-none sm:rounded-2xl overflow-hidden shadow-2xl sm:border border-bdr3 modal-enter flex flex-col pt-[env(safe-area-inset-top,0px)] sm:pt-0 pb-[env(safe-area-inset-bottom,0px)] sm:pb-0"
      >
        {/* Search Input Bar */}
        <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 sm:py-3.5 border-b border-bdr bg-surf/95 shrink-0">
          <Search size={18} className="text-lnk shrink-0 ml-1 sm:ml-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={
              isTechnician
                ? 'Tìm phòng KTX, phiếu bảo trì, 3D...'
                : 'Tìm công nhân, phòng 360°, 274 Quy định NBC...'
            }
            className="flex-1 min-w-0 min-h-[40px] sm:min-h-0 bg-transparent text-sm text-tx placeholder:text-mu focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="w-10 h-10 sm:w-auto sm:h-auto sm:p-1 inline-flex items-center justify-center rounded-xl text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer shrink-0"
              title="Xóa từ khóa"
              aria-label="Xóa từ khóa"
            >
              <X size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="sm:hidden inline-flex items-center justify-center min-h-[40px] px-3 rounded-xl bg-act text-xs font-bold text-tx hover:bg-bdg transition-colors cursor-pointer shrink-0"
          >
            Đóng
          </button>
          <kbd className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md bg-act border border-bdr2 text-[10px] font-mono font-semibold text-mu">
            ESC
          </kbd>
        </div>

        {/* Smart Prefix Quick-Filter Strip */}
        <div className="px-3 sm:px-4 py-1.5 border-b border-bdr bg-act/40 flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0 text-[11px]">
          <span className="text-mu font-semibold shrink-0">Tiền tố:</span>
          {[
            { prefix: 'p: ', label: 'p: Phòng' },
            ...(!isTechnician
              ? [
                  { prefix: 'dv: ', label: 'dv: Đơn vị' },
                  { prefix: 'qd: ', label: 'qd: Quy định' },
                ]
              : []),
            { prefix: '> ', label: '> Lệnh nhanh' },
          ].map(opt => (
            <button
              key={opt.prefix}
              type="button"
              onClick={() => {
                setQuery(opt.prefix);
                inputRef.current?.focus();
              }}
              className="px-2 py-0.5 rounded-md bg-surf hover:bg-act border border-bdr2 font-mono text-[10px] font-semibold text-tx transition-colors cursor-pointer shrink-0"
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Results List */}
        <div className="flex-1 sm:flex-none sm:max-h-[60vh] overflow-y-auto scrollbar-thin py-1.5 bg-surf/90">
          {allItems.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1.5">
              <p className="text-sm font-semibold text-tx">Không tìm thấy kết quả phù hợp</p>
              <p className="text-xs text-mu">
                Thử gõ tên, CCCD, hoặc dùng tiền tố <span className="font-mono text-tx">p:</span> (phòng), <span className="font-mono text-tx">dv:</span> (đơn vị), <span className="font-mono text-tx">qd:</span> (quy định NBC), <span className="font-mono text-tx">&gt;</span> (lệnh)
              </p>
            </div>
          ) : (
            <>
              {renderSection('Truy cập gần đây', recentItems)}
              {renderSection(`Phòng KTX → Xem nhanh 360° (${roomMatches.length})`, roomMatches)}
              {renderSection(`Công nhân → Hồ sơ 360° (${workerMatches.length})`, workerMatches)}
              {renderSection(`Danh sách Đen — Blacklist (${blacklistMatches.length})`, blacklistMatches)}
              {renderSection(`Biên bản kỷ luật (${disciplineMatches.length})`, disciplineMatches)}
              {renderSection(`Quy định Nội bộ chung NBC — 274 tình huống (${regulationMatches.length})`, regulationMatches)}
              {renderSection(`Đơn vị / Nhà thầu → Hồ sơ 360° (${teamMatches.length})`, teamMatches)}
              {renderSection(`Phiếu bảo trì đang mở (${ticketMatches.length})`, ticketMatches)}
              {renderSection('Điều hướng nhanh', filteredRoutes)}
              {renderSection('Tiện ích & Lệnh nhanh', filteredActions)}
            </>
          )}
        </div>

        {/* Footer Hints (Desktop keyboard hints only) */}
        <div className="hidden sm:flex px-4 py-2.5 border-t border-bdr bg-act/60 items-center justify-between text-[11px] text-mu shrink-0">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-surf border border-bdr2 font-mono text-[10px]">↑↓</kbd>
              <span>Di chuyển</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded bg-surf border border-bdr2 font-mono text-[10px]">↵</kbd>
              <span>Mở</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-ic">
            <Command size={11} />
            <span>
              {isAllKtxScope(selectedKtxScope)
                ? 'Hợp nhất'
                : `[${resolveKtxZoneMeta(selectedKtxScope, ktxZones).code}]`}
              {' · '}
              {pathname === '/' ? 'Tổng quan' : pathname}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
