'use client';

import {liveHubOrAll} from '@/lib/hubPolicy';
import {useHubFilter} from '@/lib/useHubView';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  BedDouble,
  PanelLeft,
  Box,
  Building2,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  DoorOpen,
  ExternalLink,
  Eye,
  EyeOff,
  Filter,
  Hand,
  Layers,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  Orbit,
  Palette,
  Pencil,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Tag,
  Trash2,
  Unlock,
  User,
  Users,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import { getVNDateString } from '@/lib/vnDate';
import {
  applyTheme,
  getCurrentTheme,
  subscribeThemeChange,
  type ThemeMode,
} from '@/lib/themeConfig';
import { useWorkers } from '@/context/WorkerContext';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useOperations } from '@/context/OperationsContext';
import { inferFloorNumberFromRoom, isVinconsZone, useKtxZones } from '@/lib/ktxZones';
import {
  fetchMaintenanceTickets,
  getTicketCategoryShortLabel,
  getTicketSlaStatus,
  type MaintenanceTicket,
} from '@/lib/maintenanceTickets';
import {
  compareKtxNames,
  DEFAULT_ROOM_CAPACITY,
  naturalSortCompare,
  removeAccents,
  type Worker,
} from '@/data/workers';
import {
  buildRoomCapacityMapFromFacilities,
  fetchFacilitiesList,
  formatRoomDisplay,
  resolveRoomCapacity,
  invalidateFacilitiesCache,
  isMissingBunkColumnError,
  normalizeRoomLabel,
  saveBunkOverridesBatch,
  type FacilityItem,
  type RoomCapacityMap,
} from '@/lib/facilityCapacity';
import { invalidateKtxStructureCache } from '@/lib/ktxStructure';
import { subscribeTableChangesDebounced } from '@/lib/realtimeHub';
import {
  fetchRoomLabelsAuthoritative,
  getRoomGenderInfo,
  loadSavedRoomGenderMap,
  normalizeGender,
  saveRoomGenderMap,
  syncRoomGenderToSupabase,
} from '@/lib/roomGender';
import {
  fetchKtx3DCustomLabels,
  loadLocalCustomLabels,
  makeBuildingLabelKey,
  makeRoomLabelKey,
  sanitizeCustomLabel,
  saveKtx3DCustomLabels,
  type Ktx3DCustomLabels,
} from '@/lib/ktx3dLabels';
import {
  buildFunctionalFirstSequence,
  compareRoomsInBuilding,
  fetchRoomOrderMap,
  loadLocalRoomOrderMap,
  makeBuildingOrderKey,
  moveRoomByStep,
  moveRoomToStart,
  resetBuildingRoomOrder,
  saveBuildingRoomOrder,
  swapRoomsInSequence,
  type RoomOrderMap,
} from '@/lib/roomOrder';
import {
  deduplicateBedRows,
  normalizeBedLabel,
  normalizeDayKey,
  normalizeKtxCompact,
  releaseBedsForWorkers,
  syncBedsForFacilityRoom,
} from '@/lib/bedSync';
import { createClient } from '@/lib/supabase/client';
import Ktx3DViewport, { type Ktx3DViewportHandle } from './Ktx3DViewport';
import BlueprintEditorPanel from './BlueprintEditorPanel';
import BedOperationsPanel from './BedOperationsPanel';
import RoomEquipmentEditorPanel, {
  type FacilityEquipmentPatch,
} from './RoomEquipmentEditorPanel';
import RoomQuickInspectorCard from './RoomQuickInspectorCard';
import Ktx3DLabelManagerPanel from './Ktx3DLabelManagerPanel';
import { getContractorColorSpec, getRoomUnitMatchCount } from '../scene/campusBuilder';
import {
  composeExecutive3DSnapshot,
  type SnapshotLegendItem,
} from '../utils/executiveSnapshot';
import {
  CAMPUS_BLUEPRINT_CONFIG,
  fetchCampusBlueprintConfig,
  findBuildingBlueprint,
  mergeZoneBlueprintConfig,
  resolveZoneBlueprintConfig,
  saveCampusBlueprintConfig,
  type BuildingRoomDirection,
  type CampusBlueprintConfig,
} from '../scene/campusLayoutConfig';
import type {
  AlertCategory,
  BedTierFilter,
  CameraNavMode,
  CameraPreset,
  CampusBuildingNode,
  CampusColorMode,
  CampusKtxNode,
  CampusRoomNode,
  FunctionalAreaNode,
  HoverInfo,
  RoomBedSlot,
  RoomEquipmentCategory,
  SceneTheme,
  SiteLandmarkNode,
  UnitXRayFilter,
  ViewLevel,
} from '../types';

const BED_CACHE_TTL_MS = 30_000;

interface RawBedRow {
  id: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  status: string;
  worker_id: string | null;
  ma_nv: string | null;
  ho_va_ten: string | null;
}

function getBedStatusLabel(status: RoomBedSlot['status']): string {
  if (status === 'occupied') return 'Đang ở';
  if (status === 'maintenance') return 'Đang sửa chữa';
  if (status === 'checkout_pending') return 'Chờ check-out';
  return 'Giường trống';
}

function getBedStatusBadgeClass(status: RoomBedSlot['status']): string {
  if (status === 'occupied') return 'bg-blue-500/20 text-blue-300 border-blue-400/40';
  if (status === 'maintenance') return 'bg-rose-500/20 text-rose-300 border-rose-400/40';
  if (status === 'checkout_pending') return 'bg-amber-500/20 text-amber-300 border-amber-400/40';
  return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40';
}

function formatPlatoonOptionLabel(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  return /^(tiểu\s*đoàn|tđ)\b/i.test(t) ? t : `Tiểu đoàn ${t}`;
}

function hasFacilityIssueNote(ghiChu: string): boolean {
  const t = (ghiChu || '').trim();
  if (!t) return false;
  return /hỏng|hong|hư|hu\b|sửa|sua\b|bảo\s*trì|bao\s*tri|lỗi|loi\b|rò\s*rỉ|ro\s*ri|cháy|chay\b|vỡ|vo\b|kẹt|ket\b|chập|chap\b|không\s*mát|khong\s*mat|mất|mat\b|thay\s|gãy|gay\b|sự\s*cố|su\s*co|thấm\s*dột|tham\s*dot/i.test(
    t
  );
}

function extractDayNumber(dayLabel: string): number | null {
  const m = (dayLabel || '').match(/(\d+)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

function getLandmarkCategoryLabel(category: SiteLandmarkNode['category']): string {
  switch (category) {
    case 'security':
      return 'An ninh & Kiểm soát';
    case 'dining':
      return 'Nhà ăn & SHCĐ';
    case 'canteen':
      return 'Dịch vụ & Tiện ích';
    case 'sanitary':
      return 'Vệ sinh & Tắm giặt';
    case 'water':
      return 'Cấp nước sạch';
    case 'wwtp':
      return 'Xử lý nước thải';
    case 'waste':
      return 'Thu gom rác thải';
    case 'parking':
      return 'Bãi để xe công nhân';
    case 'visitor':
      return 'Đón tiếp thân nhân';
    default:
      return 'Hạ tầng kỹ thuật';
  }
}

export default function Ktx3DTestClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { workers, loading: workersLoading, refreshWorkers } = useWorkers();
  const { currentUser, isAdmin, isStaff, isTechnician, canWriteBlock, canAccessMaintenanceBlock } = useAuth();
  const { addLog } = useAudit();
  const { selectedKtxScope, setSelectedKtxScope } = useOperations();
  const { zones: ktxZones } = useKtxZones();

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [capacities, setCapacities] = useState<RoomCapacityMap>({});
  const [roomGenderMap, setRoomGenderMap] = useState<Record<string, 'male' | 'female' | 'auto'>>({});
  const [customLabels, setCustomLabels] = useState<Ktx3DCustomLabels>({ buildings: {}, rooms: {} });
  const [roomOrderMap, setRoomOrderMap] = useState<RoomOrderMap>(() => loadLocalRoomOrderMap());
  const [orderSaving, setOrderSaving] = useState(false);
  const [labelSaving, setLabelSaving] = useState(false);
  const [labelManagerOpen, setLabelManagerOpen] = useState(false);
  const [roomLabelPanelOpen, setRoomLabelPanelOpen] = useState(false);
  const [roomLabelDraft, setRoomLabelDraft] = useState('');
  const [roomRowLabelDraft, setRoomRowLabelDraft] = useState('');
  const [buildingRenameOpen, setBuildingRenameOpen] = useState(false);
  const [buildingRenameDraft, setBuildingRenameDraft] = useState('');
  const [rootBlueprintConfig, setRootBlueprintConfig] = useState<CampusBlueprintConfig>(
    CAMPUS_BLUEPRINT_CONFIG
  );
  const [metaLoading, setMetaLoading] = useState(true);

  // View & Theme state
  const [viewLevel, setViewLevel] = useState<ViewLevel>('campus');
  const [sceneTheme, setSceneTheme] = useState<SceneTheme>('dark');
  const [selectedKtxFilter, setSelectedKtxFilter] = useState<string>(() => {
    const qKtx = searchParams.get('ktx');
    if (qKtx && qKtx.trim()) return qKtx.trim();
    return selectedKtxScope || 'all';
  });
  const [activeFloorFilter, setActiveFloorFilter] = useState<number | null>(null);

  useEffect(() => {
    const qKtx = searchParams.get('ktx');
    if (qKtx && qKtx.trim()) {
      setSelectedKtxFilter(qKtx.trim());
    } else if (selectedKtxScope) {
      setSelectedKtxFilter(selectedKtxScope);
    }
  }, [searchParams, selectedKtxScope]);

  const activeScopeIsVincons = useMemo(() => {
    if (selectedKtxFilter === 'all') {
      return ktxZones.length <= 1 && isVinconsZone(ktxZones[0]?.name || '', ktxZones);
    }
    return isVinconsZone(selectedKtxFilter, ktxZones);
  }, [selectedKtxFilter, ktxZones]);

  const blueprintConfig = useMemo(
    () => resolveZoneBlueprintConfig(rootBlueprintConfig, selectedKtxFilter, activeScopeIsVincons),
    [rootBlueprintConfig, selectedKtxFilter, activeScopeIsVincons]
  );

  const setBlueprintConfig = useCallback(
    (next: CampusBlueprintConfig | ((prev: CampusBlueprintConfig) => CampusBlueprintConfig)) => {
      setRootBlueprintConfig(prevRoot => {
        const currentScoped = resolveZoneBlueprintConfig(
          prevRoot,
          selectedKtxFilter,
          activeScopeIsVincons
        );
        const resolvedNext = typeof next === 'function' ? next(currentScoped) : next;
        return mergeZoneBlueprintConfig(prevRoot, selectedKtxFilter, resolvedNext);
      });
    },
    [selectedKtxFilter, activeScopeIsVincons]
  );

  const handleSwitchCampus3D = useCallback(
    (nextKtx: string) => {
      const value = nextKtx || 'all';
      setSelectedKtxFilter(value);
      setSelectedKtxScope(value);
      setActiveFloorFilter(null);
      setFocusedBuildingKey(null);
      setFocusedRoomKey(null);
      setHiddenBuildingKeys([]);
    },
    [setSelectedKtxScope]
  );

  const [colorMode, setColorMode] = useState<CampusColorMode>(() =>
    searchParams.get('mode') === 'maintenance' ? 'maintenance' : 'occupancy'
  );
  const [unitXRayFilter, setUnitXRayFilter] = useState<UnitXRayFilter | null>(null);
  const [assignedOnlyFilter, setAssignedOnlyFilter] = useState(false);
  const [focusedRoomKey, setFocusedRoomKey] = useState<string | null>(null);
  const [focusedBuildingKey, setFocusedBuildingKey] = useState<string | null>(null);
  const [hiddenBuildingKeys, setHiddenBuildingKeys] = useState<string[]>([]);
  const [hideRoofs, setHideRoofs] = useState(false);
  const [showRoofLabels, setShowRoofLabels] = useState(true);
  const [showFunctionalRooms, setShowFunctionalRooms] = useState(true);
  const [showHiddenRooms, setShowHiddenRooms] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Operational Alert Bar cycling state
  const [activeAlertCursor, setActiveAlertCursor] = useState<{
    category: AlertCategory;
    index: number;
  } | null>(null);

  // Active Room & Beds state
  const [activeRoomKey, setActiveRoomKey] = useState<string | null>(null);
  const [activeRoomBeds, setActiveRoomBeds] = useState<RoomBedSlot[]>([]);
  const [bedsLoading, setBedsLoading] = useState(false);
  const [selectedBed, setSelectedBed] = useState<RoomBedSlot | null>(null);
  const [bedTierFilter, setBedTierFilter] = useState<BedTierFilter>('all');
  const [showBedNames, setShowBedNames] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  // Safe Operational Mode (Default LOCKED Read-only) + Admin Blueprint Editor
  const [editModeUnlocked, setEditModeUnlocked] = useState(false);
  const [bedOpBusy, setBedOpBusy] = useState(false);
  const [roomStatusBusy, setRoomStatusBusy] = useState(false);
  const [savingEquipment, setSavingEquipment] = useState(false);
  const [equipmentEditDefault, setEquipmentEditDefault] = useState(false);
  const [campusEquipmentRoomKey, setCampusEquipmentRoomKey] = useState<string | null>(null);
  const [blueprintEditorOpen, setBlueprintEditorOpen] = useState(false);
  const [savingBlueprint, setSavingBlueprint] = useState(false);

  // Global maintenance bed counts & active QR tickets per room (powers Maintenance Heatmap, 3D beacons & rooftop telemetry)
  const [maintenanceBedsByRoom, setMaintenanceBedsByRoom] = useState<Record<string, number>>({});
  const [activeTicketsByRoom, setActiveTicketsByRoom] = useState<Record<string, MaintenanceTicket[]>>({});

  // Interactive Vincons Site Infrastructure Landmarks (3 -> 20)
  const [availableLandmarks, setAvailableLandmarks] = useState<SiteLandmarkNode[]>([]);
  const [selectedLandmark, setSelectedLandmark] = useState<SiteLandmarkNode | null>(null);

  // Quick Search, Room Residents & Equipment Popovers + Cache/Refresh
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [residentsPanelOpen, setResidentsPanelOpen] = useState(false);
  const [equipmentPanelOpen, setEquipmentPanelOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<Ktx3DViewportHandle | null>(null);
  const pendingFocusWorkerIdRef = useRef<string | null>(null);
  const pendingFocusBedNumRef = useRef<number | null>(null);
  const pendingFocusLandmarkIdRef = useRef<string | null>(null);
  const deepLinkAppliedRef = useRef(false);
  const roomBedsCacheRef = useRef<Map<string, { rows: RawBedRow[]; fetchedAt: number }>>(new Map());

  // Direct 3D Click-to-Swap Arrange Mode + 3-Tab Bottom Dock
  const [arrangeMode, setArrangeMode] = useState(false);
  const [swapSourceRoomKey, setSwapSourceRoomKey] = useState<string | null>(null);
  const preArrangeHideRoofsRef = useRef<boolean>(false);
  const [dockTab, setDockTab] = useState<'colors' | 'layers' | 'camera'>('colors');

  // Camera & HUD controls
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [navMode, setNavMode] = useState<CameraNavMode>('orbit');
  const [compassHeading, setCompassHeading] = useState<number>(0);
  const [cameraPresetReq, setCameraPresetReq] = useState<{ preset: CameraPreset; seq: number } | null>(null);
  const [focusRoomReq, setFocusRoomReq] = useState<{ roomKey: string; seq: number } | null>(null);
  const [focusBuildingReq, setFocusBuildingReq] = useState<{ buildingKey: string; seq: number } | null>(null);
  const [focusLandmarkReq, setFocusLandmarkReq] = useState<{ landmarkId: string; seq: number } | null>(null);
  const [focusBedReq, setFocusBedReq] = useState<{ bedId: string; seq: number } | null>(null);
  const [zoomReq, setZoomReq] = useState<{ factor: number; seq: number } | null>(null);

  const hasStaffAssignedBlocks =
    isStaff && Boolean(currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0);

  // Default Staff accounts to highlighting their assigned blocks cleanly
  useEffect(() => {
    if (hasStaffAssignedBlocks) {
      setAssignedOnlyFilter(true);
    }
  }, [hasStaffAssignedBlocks]);

  // Default Technician accounts to Maintenance Heatmap so room issue beacons stand out immediately
  useEffect(() => {
    if (isTechnician) {
      setColorMode('maintenance');
    }
  }, [isTechnician]);

  // Sync sceneTheme live with app's active Midnight / Light / Executive mode
  useEffect(() => {
    const mapAppToScene = (t: ThemeMode): SceneTheme =>
      t === 'executive' ? 'executive' : t === 'midnight' ? 'dark' : 'light';
    setSceneTheme(mapAppToScene(getCurrentTheme()));
    return subscribeThemeChange((nextTheme) => {
      setSceneTheme(mapAppToScene(nextTheme));
    });
  }, []);

  // Track Fullscreen API state
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Auto-invalidate bed cache whenever WorkerContext data refreshes
  useEffect(() => {
    roomBedsCacheRef.current.clear();
  }, [workers]);

  // Supabase Realtime subscription for `beds` & `facilities` via shared hub (debounced for zero frame stutter)
  useEffect(() => {
    const unsubBeds = subscribeTableChangesDebounced('beds', () => {
      roomBedsCacheRef.current.clear();
      setRefreshSeq(prev => prev + 1);
    }, 850);

    const unsubFac = subscribeTableChangesDebounced('facilities', () => {
      void fetchFacilitiesList(true)
        .then(facs => {
          setFacilities(facs);
          setCapacities(buildRoomCapacityMapFromFacilities(facs));
        })
        .catch(() => {});
    }, 1000);

    return () => {
      unsubBeds();
      unsubFac();
    };
  }, []);

  // Keyboard shortcuts: H = hide dock, / = search, + / - = zoom, 0 = reset, Esc = close/back
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
        if (e.key === 'Escape') {
          setSearchOpen(false);
          setSearchQuery('');
        }
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed(prev => !prev);
      } else if (e.key === '/') {
        e.preventDefault();
        setSearchOpen(true);
        setResidentsPanelOpen(false);
        setEquipmentPanelOpen(false);
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
      } else if (e.key === '+' || e.key === '=') {
        setZoomReq(prev => ({ factor: 0.78, seq: (prev?.seq || 0) + 1 }));
      } else if (e.key === '-') {
        setZoomReq(prev => ({ factor: 1.28, seq: (prev?.seq || 0) + 1 }));
      } else if (e.key === '0') {
        setCameraPresetReq(prev => ({ preset: 'overview', seq: (prev?.seq || 0) + 1 }));
      } else if (e.key === 'Escape') {
        if (swapSourceRoomKey) {
          setSwapSourceRoomKey(null);
        } else if (arrangeMode) {
          setArrangeMode(false);
          setHideRoofs(preArrangeHideRoofsRef.current);
        } else if (searchOpen) {
          setSearchOpen(false);
          setSearchQuery('');
        } else if (labelManagerOpen) {
          setLabelManagerOpen(false);
        } else if (roomLabelPanelOpen) {
          setRoomLabelPanelOpen(false);
        } else if (blueprintEditorOpen) {
          setBlueprintEditorOpen(false);
        } else if (campusEquipmentRoomKey) {
          setCampusEquipmentRoomKey(null);
        } else if (residentsPanelOpen) {
          setResidentsPanelOpen(false);
        } else if (equipmentPanelOpen) {
          setEquipmentPanelOpen(false);
        } else if (selectedBed) {
          setSelectedBed(null);
        } else if (focusedRoomKey) {
          setFocusedRoomKey(null);
        } else if (selectedLandmark) {
          setSelectedLandmark(null);
          setCameraPresetReq(prev => ({ preset: 'overview', seq: (prev?.seq || 0) + 1 }));
        } else if (focusedBuildingKey) {
          setFocusedBuildingKey(null);
          setCameraPresetReq(prev => ({ preset: 'overview', seq: (prev?.seq || 0) + 1 }));
        } else if (viewLevel === 'room') {
          setViewLevel('campus');
          setActiveRoomKey(null);
          setBedTierFilter('all');
          setEditModeUnlocked(false);
          setHoverInfo(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    swapSourceRoomKey,
    arrangeMode,
    searchOpen,
    labelManagerOpen,
    roomLabelPanelOpen,
    blueprintEditorOpen,
    campusEquipmentRoomKey,
    residentsPanelOpen,
    equipmentPanelOpen,
    selectedBed,
    focusedRoomKey,
    selectedLandmark,
    focusedBuildingKey,
    viewLevel,
  ]);

  // Load real facilities, room gender labels, custom 3D labels & saved 3D blueprint config
  useEffect(() => {
    let active = true;
    const savedGender = loadSavedRoomGenderMap();
    const savedLabels = loadLocalCustomLabels();
    const savedOrder = loadLocalRoomOrderMap();
    setRoomGenderMap(savedGender);
    setCustomLabels(savedLabels);
    setRoomOrderMap(savedOrder);

    Promise.all([
      fetchFacilitiesList(false).catch(() => [] as FacilityItem[]),
      fetchRoomLabelsAuthoritative().catch(() => ({ data: savedGender, ok: false })),
      fetchCampusBlueprintConfig().catch(() => CAMPUS_BLUEPRINT_CONFIG),
      fetchKtx3DCustomLabels().catch(() => savedLabels),
      fetchRoomOrderMap(true).catch(() => savedOrder),
    ]).then(([facs, genderRes, bpCfg, remoteLabels, remoteOrder]) => {
      if (!active) return;
      setFacilities(facs);
      setCapacities(buildRoomCapacityMapFromFacilities(facs));
      if (genderRes.ok) {
        setRoomGenderMap(genderRes.data);
      }
      setRootBlueprintConfig(bpCfg);
      setCustomLabels(remoteLabels);
      setRoomOrderMap(remoteOrder);
      setMetaLoading(false);
    });

    const onRoomOrderUpdated = (e: Event) => {
      const detail = (e as CustomEvent<RoomOrderMap>).detail;
      if (detail && typeof detail === 'object') {
        setRoomOrderMap(detail);
      } else {
        fetchRoomOrderMap(true)
          .then(m => {
            if (active) setRoomOrderMap(m);
          })
          .catch(() => {});
      }
    };
    window.addEventListener('ktx_room_order_updated', onRoomOrderUpdated);

    return () => {
      active = false;
      window.removeEventListener('ktx_room_order_updated', onRoomOrderUpdated);
    };
  }, []);

  // Lightweight global fetch of maintenance beds & active QR tickets per room (powers 3D Maintenance Heatmap, rooftop telemetry & warning beacons)
  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();

    const fetchMaintenanceCounts = async () => {
      try {
        const [{ data, error }, ticketRes] = await Promise.all([
          supabase.from('beds').select('ktx, day, phong_so').eq('status', 'maintenance'),
          fetchMaintenanceTickets({ activeOnly: true }).catch(() => ({ tickets: [] as MaintenanceTicket[], tableMissing: true })),
        ]);

        if (cancelled) return;

        if (!error && Array.isArray(data)) {
          const map: Record<string, number> = {};
          (data as { ktx?: string | null; day?: string | null; phong_so?: string | null }[]).forEach(
            row => {
              const k = `${normalizeKtxCompact(row.ktx || '')}||${normalizeDayKey(
                row.day || ''
              )}||${normalizeRoomLabel(row.phong_so || '')}`;
              if (k !== '||||') {
                map[k] = (map[k] || 0) + 1;
              }
            }
          );
          setMaintenanceBedsByRoom(map);
        }

        const tMap: Record<string, MaintenanceTicket[]> = {};
        for (const t of ticketRes.tickets) {
          const k = `${normalizeKtxCompact(t.ktx || '')}||${normalizeDayKey(
            t.day || ''
          )}||${normalizeRoomLabel(t.phong_so || '')}`;
          if (k !== '||||') {
            if (!tMap[k]) tMap[k] = [];
            tMap[k].push(t);
          }
        }
        setActiveTicketsByRoom(tMap);
      } catch {
        // Non-fatal: rooms still evaluate facility issue notes
      }
    };

    void fetchMaintenanceCounts();

    const unsubTickets = subscribeTableChangesDebounced('maintenance_tickets', () => {
      if (!cancelled) void fetchMaintenanceCounts();
    }, 400);

    return () => {
      cancelled = true;
      unsubTickets();
    };
  }, [refreshSeq]);

  // Manual Refresh: bypasses facility + bed caches to pull latest real-time state
  const handleManualRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      roomBedsCacheRef.current.clear();
      const [facs, genderRes, remoteLabels] = await Promise.all([
        fetchFacilitiesList(true).catch(() => null),
        fetchRoomLabelsAuthoritative().catch(() => ({ data: roomGenderMap, ok: false })),
        fetchKtx3DCustomLabels().catch(() => null),
      ]);
      if (facs) {
        setFacilities(facs);
        setCapacities(buildRoomCapacityMapFromFacilities(facs));
      }
      if (genderRes.ok) {
        setRoomGenderMap(genderRes.data);
      }
      if (remoteLabels) {
        setCustomLabels(remoteLabels);
      }
      void refreshWorkers();
      setRefreshSeq(prev => prev + 1);
      toast.success('Đã đồng bộ dữ liệu 3D mới nhất');
    } catch {
      toast.error('Không thể làm mới dữ liệu lúc này');
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, roomGenderMap, refreshWorkers]);

  // Build hierarchical KTX -> Building -> Room model + Functional Areas + Unit/Platoon catalogs from real data
  const {visible:hubVisible}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  useEffect(() => {
    if (liveHubOrAll(selectedKtxFilter, hubVisible) !== selectedKtxFilter) {
      setSelectedKtxFilter(selectedKtxScope !== 'all' && hubVisible(selectedKtxScope) ? selectedKtxScope : 'all');
    }
  }, [selectedKtxFilter, selectedKtxScope, hubVisible]);

  const { allKtxNodes, allRoomsFlat, roomByKeyMap, xrayOptions } = useMemo(() => {
    const facilityByKey = new Map<string, FacilityItem>();
    const functionalAreasByKtx = new Map<string, FunctionalAreaNode[]>();

    const ktxBuildingsMap = new Map<string, Map<string, Map<string, string>>>();
    const roomWorkersMap = new Map<string, Worker[]>();
    const globalPlatoonCounts = new Map<string, number>();
    const globalUnitCounts = new Map<string, number>();

    const isStandaloneFunctionalFacility = (f: FacilityItem) => {
      if ((f.room_type || 'accommodation') !== 'functional') return false;
      const d = (f.day || '').trim();
      const name = (f.phong_khu_vuc || '').trim();
      if (!d) return true;
      return /nha\s*an|nhà\s*ăn|bep|bếp|can\s*tin|căn\s*tin|căng\s*teen|cang\s*teen/i.test(name);
    };

    const ensureRoomSlot = (ktx: string, day: string, rawRoom: string) => {
      const k = ktx.trim();
      const d = day.trim();
      const norm = normalizeRoomLabel(rawRoom);
      if (!k || !d || !norm) return null;
      const fullKey = `${k}||${d}||${norm}`;

      let bMap = ktxBuildingsMap.get(k);
      if (!bMap) {
        bMap = new Map();
        ktxBuildingsMap.set(k, bMap);
      }
      let rMap = bMap.get(d);
      if (!rMap) {
        rMap = new Map();
        bMap.set(d, rMap);
      }
      if (!rMap.has(norm)) rMap.set(norm, rawRoom.trim());
      return fullKey;
    };

    (facilities || []).forEach((f, idx) => {
      if (!hubVisible(f.ktx)) return;
      if (isStandaloneFunctionalFacility(f)) {
        if (f.is_visible === false) return;
        const k = (f.ktx || '').trim();
        const d = (f.day || '').trim();
        const name = (f.phong_khu_vuc || '').trim() || `Khu chức năng ${idx + 1}`;
        if (!k) return;
        if (!ktxBuildingsMap.has(k)) {
          ktxBuildingsMap.set(k, new Map());
        }
        const list = functionalAreasByKtx.get(k) || [];
        list.push({
          key: `${k}||${d}||func||${f.id ?? idx}`,
          ktx: k,
          day: d,
          name,
          ghiChu: (f.ghi_chu || '').trim(),
          facility: f,
        });
        functionalAreasByKtx.set(k, list);
        return;
      }

      // Keep ALL in-block rooms (accommodation, in-block functional, AND hidden rooms) anchored to their physical Dãy & bay!
      const fullKey = ensureRoomSlot(f.ktx || '', f.day || '', f.phong_khu_vuc || '');
      if (fullKey && !facilityByKey.has(fullKey)) {
        facilityByKey.set(fullKey, f);
      }
    });

    (workers || []).forEach(w => {
      if (!hubVisible(w.ktx)) return;
      const fullKey = ensureRoomSlot(w.ktx || '', w.day || '', w.phongSo || '');
      if (!fullKey) return;
      let list = roomWorkersMap.get(fullKey);
      if (!list) {
        list = [];
        roomWorkersMap.set(fullKey, list);
      }
      list.push(w);

      const td = (w.tieuDoan || '').trim();
      if (td) globalPlatoonCounts.set(td, (globalPlatoonCounts.get(td) || 0) + 1);
      const dv = (w.donVi || '').trim();
      if (dv) globalUnitCounts.set(dv, (globalUnitCounts.get(dv) || 0) + 1);
    });

    const ktxNamesSorted = Array.from(ktxBuildingsMap.keys()).sort(compareKtxNames);
    const flatRooms: CampusRoomNode[] = [];
    const byKey = new Map<string, CampusRoomNode>();

    const nodes: CampusKtxNode[] = ktxNamesSorted.map(ktx => {
      const bMap = ktxBuildingsMap.get(ktx)!;
      const dayNamesSorted = Array.from(bMap.keys()).sort(naturalSortCompare);

      const ktxAllFuncs = (functionalAreasByKtx.get(ktx) || []).sort((a, b) =>
        naturalSortCompare(a.name, b.name)
      );
      const matchedFuncKeys = new Set<string>();

      const buildings: CampusBuildingNode[] = dayNamesSorted.map(day => {
        const rMap = bMap.get(day)!;
        const roomEntries = Array.from(rMap.entries()).sort((a, b) => {
          const facA = facilityByKey.get(`${ktx}||${day}||${a[0]}`);
          const facB = facilityByKey.get(`${ktx}||${day}||${b[0]}`);
          return compareRoomsInBuilding(ktx, day, a[1], b[1], roomOrderMap, {
            a: facA?.room_type === 'functional' ? 'functional' : 'accommodation',
            b: facB?.room_type === 'functional' ? 'functional' : 'accommodation',
          });
        });

        const rooms: CampusRoomNode[] = roomEntries.map(([roomNorm, roomRaw]) => {
          const key = `${ktx}||${day}||${roomNorm}`;
          const fac = facilityByKey.get(key) || null;
          const roomType: 'accommodation' | 'functional' =
            fac?.room_type === 'functional' ? 'functional' : 'accommodation';
          const isVisible = fac ? fac.is_visible !== false : true;
          const ghiChu = (fac?.ghi_chu || '').trim();

          const rWorkers = roomWorkersMap.get(key) || [];
          const cap =
            roomType === 'functional'
              ? 0
              : resolveRoomCapacity(capacities, ktx, day, roomRaw, DEFAULT_ROOM_CAPACITY);
          const occupied = rWorkers.length;
          const adminG =
            roomGenderMap[`${ktx}||${day}||${roomRaw}`] ||
            roomGenderMap[`${ktx}||${day}||${roomNorm}`] ||
            null;
          const genderInfo = getRoomGenderInfo(
            rWorkers,
            adminG === 'male' ? 'Nam' : adminG === 'female' ? 'Nữ' : null
          );

          const platoonCounts: Record<string, number> = {};
          const unitCounts: Record<string, number> = {};
          const combinedCounts = new Map<string, number>();

          let unregisteredTamTruCount = 0;
          let unassignedBedCount = 0;

          rWorkers.forEach(w => {
            const td = (w.tieuDoan || '').trim();
            const dv = (w.donVi || '').trim();
            if (td) platoonCounts[td] = (platoonCounts[td] || 0) + 1;
            if (dv) unitCounts[dv] = (unitCounts[dv] || 0) + 1;
            const uLabel = td ? `TĐ ${td}` : dv;
            if (uLabel) combinedCounts.set(uLabel, (combinedCounts.get(uLabel) || 0) + 1);
            if (w.tamTruStatus !== 'registered') unregisteredTamTruCount++;
            if (!normalizeBedLabel(w.giuong)) unassignedBedCount++;
          });

          let dominantUnit = '';
          let maxU = 0;
          combinedCounts.forEach((cnt, u) => {
            if (cnt > maxU) {
              maxU = cnt;
              dominantUnit = u;
            }
          });

          let dominantContractor = '';
          let maxContractor = 0;
          Object.entries(unitCounts).forEach(([u, cnt]) => {
            if (cnt > maxContractor) {
              maxContractor = cnt;
              dominantContractor = u;
            }
          });
          if (!dominantContractor) dominantContractor = dominantUnit;

          const hasWriteAccess = isAdmin || (isTechnician ? canAccessMaintenanceBlock(day, ktx) : canWriteBlock(day, ktx));
          const maintKey = `${normalizeKtxCompact(ktx)}||${normalizeDayKey(
            day
          )}||${normalizeRoomLabel(roomRaw)}`;
          const maintenanceBedCount = maintenanceBedsByRoom[maintKey] || 0;
          const openRoomTickets = activeTicketsByRoom[maintKey] || [];
          const urgentTicketCount = openRoomTickets.filter(t => t.priority === 'urgent').length;
          const overdueSlaTicketCount = openRoomTickets.filter(
            t => getTicketSlaStatus(t).state === 'overdue'
          ).length;
          const ticketSummary =
            openRoomTickets.length > 0
              ? `${openRoomTickets.length} phiếu QR (${openRoomTickets
                  .slice(0, 2)
                  .map(t => `${getTicketCategoryShortLabel(t.category)}: ${t.description}`)
                  .join('; ')})`
              : '';
          const combinedIssueText = [ghiChu.trim(), ticketSummary].filter(Boolean).join(' · ');
          const hasFacilityIssue = hasFacilityIssueNote(ghiChu) || openRoomTickets.length > 0;

          const sortedRoomUnits = Object.entries(unitCounts)
            .sort((a, b) => b[1] - a[1] || naturalSortCompare(a[0], b[0]))
            .map(([u]) => u);
          const unitNames =
            sortedRoomUnits.length > 0
              ? sortedRoomUnits
              : Array.from(combinedCounts.entries())
                  .sort((a, b) => b[1] - a[1] || naturalSortCompare(a[0], b[0]))
                  .map(([u]) => u);

          const customName =
            customLabels.rooms[makeRoomLabelKey(ktx, day, roomNorm)] ||
            customLabels.rooms[key] ||
            undefined;

          const roomNode: CampusRoomNode = {
            key,
            ktx,
            day,
            roomRaw,
            roomNorm,
            roomLabel: formatRoomDisplay(roomRaw),
            roomType,
            isVisible,
            ghiChu: combinedIssueText,
            capacity: cap,
            occupied,
            vacant: roomType === 'accommodation' && isVisible ? Math.max(0, cap - occupied) : 0,
            overflow: roomType === 'accommodation' && isVisible ? Math.max(0, occupied - cap) : 0,
            fillRate: cap > 0 ? occupied / cap : 0,
            genderInfo,
            workers: rWorkers,
            dominantUnit,
            dominantContractor,
            unitNames,
            customName,
            platoonCounts,
            unitCounts,
            unregisteredTamTruCount,
            unassignedBedCount,
            maintenanceBedCount,
            activeTicketCount: openRoomTickets.length,
            urgentTicketCount,
            overdueSlaTicketCount,
            hasFacilityIssue,
            hasWriteAccess,
            facility: fac,
          };
          flatRooms.push(roomNode);
          byKey.set(key, roomNode);
          return roomNode;
        });

        // Attach standalone functional areas (e.g. Nhà ăn 1 in Dãy 1) directly to their parent building
        const normBldDay = normalizeDayKey(day);
        const bldFuncs = ktxAllFuncs.filter(f => {
          if (!f.day) return false;
          if (normalizeDayKey(f.day) === normBldDay) {
            matchedFuncKeys.add(f.key);
            return true;
          }
          return false;
        });

        const activeAccRooms = rooms.filter(r => r.roomType === 'accommodation' && r.isVisible);
        const maintenanceIssueRoomsCount = rooms.filter(
          r => r.isVisible && (r.maintenanceBedCount > 0 || r.hasFacilityIssue)
        ).length;

        const bldUnitCounts = new Map<string, number>();
        activeAccRooms.forEach(r => {
          const entries = Object.entries(r.unitCounts || {});
          if (entries.length > 0) {
            entries.forEach(([u, cnt]) => {
              const clean = u.trim();
              if (clean) bldUnitCounts.set(clean, (bldUnitCounts.get(clean) || 0) + cnt);
            });
          } else if (r.dominantUnit) {
            bldUnitCounts.set(
              r.dominantUnit,
              (bldUnitCounts.get(r.dominantUnit) || 0) + Math.max(1, r.occupied)
            );
          }
        });
        const bldUnitNames = Array.from(bldUnitCounts.entries())
          .sort((a, b) => b[1] - a[1] || naturalSortCompare(a[0], b[0]))
          .map(([u]) => u);
        const bldUnitSummary =
          bldUnitNames.length > 0
            ? `ĐV: ${bldUnitNames.slice(0, 3).join(', ')}${bldUnitNames.length > 3 ? ` +${bldUnitNames.length - 3}` : ''}`
            : '';
        const bldKey = makeBuildingLabelKey(ktx, day);

        return {
          key: bldKey,
          ktx,
          day,
          customName: customLabels.buildings[bldKey] || undefined,
          unitNames: bldUnitNames,
          unitSummary: bldUnitSummary,
          rooms,
          functionalAreas: bldFuncs,
          totalCapacity: activeAccRooms.reduce((s, r) => s + r.capacity, 0),
          totalOccupied: activeAccRooms.reduce((s, r) => s + r.occupied, 0),
          unregisteredTamTruCount: activeAccRooms.reduce((s, r) => s + r.unregisteredTamTruCount, 0),
          maintenanceIssueRoomsCount,
          hasWriteAccess: isAdmin || (isTechnician ? canAccessMaintenanceBlock(day, ktx) : canWriteBlock(day, ktx)),
        };
      });

      // Only truly standalone functional areas (no matching building day) sit in the KTX yard apron
      const standaloneFunctionalAreas = ktxAllFuncs.filter(f => !matchedFuncKeys.has(f.key));

      return {
        ktx,
        buildings,
        functionalAreas: standaloneFunctionalAreas,
        totalRooms: buildings.reduce(
          (s, b) => s + b.rooms.filter(r => r.roomType === 'accommodation' && r.isVisible).length,
          0
        ),
        totalCapacity: buildings.reduce((s, b) => s + b.totalCapacity, 0),
        totalOccupied: buildings.reduce((s, b) => s + b.totalOccupied, 0),
      };
    });

    const platoonOptions: (UnitXRayFilter & { count: number })[] = Array.from(
      globalPlatoonCounts.entries()
    )
      .sort((a, b) => b[1] - a[1] || naturalSortCompare(a[0], b[0]))
      .map(([value, count]) => ({
        type: 'platoon',
        value,
        label: formatPlatoonOptionLabel(value),
        count,
      }));

    const unitOptions: (UnitXRayFilter & { count: number })[] = Array.from(
      globalUnitCounts.entries()
    )
      .sort((a, b) => b[1] - a[1] || naturalSortCompare(a[0], b[0]))
      .map(([value, count]) => ({
        type: 'unit',
        value,
        label: value,
        count,
      }));

    return {
      allKtxNodes: nodes,
      allRoomsFlat: flatRooms,
      roomByKeyMap: byKey,
      xrayOptions: { platoons: platoonOptions, units: unitOptions },
    };
  }, [hubVisible, facilities, workers, capacities, roomGenderMap, customLabels, roomOrderMap, maintenanceBedsByRoom, activeTicketsByRoom, isAdmin, isTechnician, canWriteBlock, canAccessMaintenanceBlock]);

  const visibleKtxNodes = useMemo(() => {
    if (selectedKtxFilter === 'all') return allKtxNodes;
    return allKtxNodes.filter(n => n.ktx === selectedKtxFilter);
  }, [allKtxNodes, selectedKtxFilter]);


  const ktxSwitcherOptions = useMemo(() => {
    const names = new Set<string>();
    allKtxNodes.forEach(n => names.add(n.ktx));
    ktxZones.forEach(z => {
      if (z.name && z.status !== 'archived') names.add(z.name);
    });
    return Array.from(names).filter(hubVisible).sort(compareKtxNames);
  }, [allKtxNodes, ktxZones,hubVisible]);

  const visibleRoomsFlat = useMemo(() => {
    return allRoomsFlat.filter(r => hubVisible(r.ktx)&&(selectedKtxFilter === 'all'||r.ktx === selectedKtxFilter));
  }, [allRoomsFlat, selectedKtxFilter,hubVisible]);

  const maxVisibleFloors = useMemo(() => {
    let maxFloor = 1;
    visibleRoomsFlat.forEach(r => {
      const f = inferFloorNumberFromRoom(r.roomLabel || r.roomNorm);
      if (f > maxFloor) maxFloor = f;
    });
    return maxFloor;
  }, [visibleRoomsFlat]);

  const activeRoom = useMemo(
    () => (activeRoomKey ? roomByKeyMap.get(activeRoomKey) || null : null),
    [activeRoomKey, roomByKeyMap]
  );

  const focusedRoom = useMemo(
    () => (focusedRoomKey ? roomByKeyMap.get(focusedRoomKey) || null : null),
    [focusedRoomKey, roomByKeyMap]
  );

  const hiddenBuildingSet = useMemo(() => new Set(hiddenBuildingKeys), [hiddenBuildingKeys]);

  const visibleCampusBuildings = useMemo(() => {
    const list: CampusBuildingNode[] = [];
    visibleKtxNodes.forEach(k => {
      k.buildings.forEach(b => list.push(b));
    });
    return list;
  }, [visibleKtxNodes]);

  const focusedBuilding = useMemo(
    () =>
      focusedBuildingKey
        ? visibleCampusBuildings.find(b => b.key === focusedBuildingKey) || null
        : null,
    [focusedBuildingKey, visibleCampusBuildings]
  );

  const hiddenVisibleBuildingsCount = useMemo(
    () => visibleCampusBuildings.filter(b => hiddenBuildingSet.has(b.key)).length,
    [visibleCampusBuildings, hiddenBuildingSet]
  );

  const campusEquipmentRoom = useMemo(
    () => (campusEquipmentRoomKey ? roomByKeyMap.get(campusEquipmentRoomKey) || null : null),
    [campusEquipmentRoomKey, roomByKeyMap]
  );

  const isFocusedBuildingIsolated = useMemo(() => {
    if (!focusedBuilding || visibleCampusBuildings.length <= 1) return false;
    return visibleCampusBuildings.every(
      b => b.key === focusedBuilding.key || hiddenBuildingSet.has(b.key)
    );
  }, [focusedBuilding, visibleCampusBuildings, hiddenBuildingSet]);

  // Live Open-Rows vs Full-Campus Phased Operation totals (Nhóm A — Mục 3)
  const openCampusTotals = useMemo(() => {
    const openBuildings = visibleCampusBuildings.filter(b => !hiddenBuildingSet.has(b.key));
    const rooms = openBuildings.reduce(
      (s, b) => s + b.rooms.filter(r => r.roomType === 'accommodation' && r.isVisible).length,
      0
    );
    const capacity = openBuildings.reduce((s, b) => s + b.totalCapacity, 0);
    const occupied = openBuildings.reduce((s, b) => s + b.totalOccupied, 0);
    const vacant = Math.max(0, capacity - occupied);
    const fillPct = capacity > 0 ? Math.round((occupied / capacity) * 100) : 0;
    return {
      openCount: openBuildings.length,
      totalCount: visibleCampusBuildings.length,
      rooms,
      capacity,
      occupied,
      vacant,
      fillPct,
    };
  }, [visibleCampusBuildings, hiddenBuildingSet]);

  const phaseSplit = useMemo(() => {
    const phase1: string[] = [];
    const phase2: string[] = [];
    const half = Math.ceil(visibleCampusBuildings.length / 2);
    visibleCampusBuildings.forEach((b, idx) => {
      const n = extractDayNumber(b.day);
      if (n !== null) {
        if (n <= 3) phase1.push(b.key);
        else phase2.push(b.key);
      } else if (idx < half) {
        phase1.push(b.key);
      } else {
        phase2.push(b.key);
      }
    });
    return { phase1, phase2 };
  }, [visibleCampusBuildings]);

  const activePhasePreset = useMemo<'all' | 'phase1' | 'phase2' | 'custom'>(() => {
    if (hiddenVisibleBuildingsCount === 0) return 'all';
    if (phaseSplit.phase1.length > 0 && phaseSplit.phase2.length > 0) {
      const p1Only =
        phaseSplit.phase1.every(k => !hiddenBuildingSet.has(k)) &&
        phaseSplit.phase2.every(k => hiddenBuildingSet.has(k));
      if (p1Only) return 'phase1';
      const p2Only =
        phaseSplit.phase2.every(k => !hiddenBuildingSet.has(k)) &&
        phaseSplit.phase1.every(k => hiddenBuildingSet.has(k));
      if (p2Only) return 'phase2';
    }
    return 'custom';
  }, [hiddenVisibleBuildingsCount, phaseSplit, hiddenBuildingSet]);

  // ── Fixed Server-Side Filtered + Paginated Room `beds` Query (100% accurate across ALL KTX zones!) ──
  useEffect(() => {
    if (viewLevel !== 'room' || !activeRoom) {
      setActiveRoomBeds([]);
      return;
    }

    let cancelled = false;
    setBedsLoading(true);

    const loadRoomBeds = async () => {
      const cached = roomBedsCacheRef.current.get(activeRoom.key);
      const cacheFresh = cached && Date.now() - cached.fetchedAt < BED_CACHE_TTL_MS;
      let dbRows: RawBedRow[] = cacheFresh ? cached.rows : [];

      if (!cacheFresh) {
        try {
          const supabase = createClient();
          const targetKtx = normalizeKtxCompact(activeRoom.ktx);
          const targetDay = normalizeDayKey(activeRoom.day);
          const targetRoom = normalizeRoomLabel(activeRoom.roomRaw);

          const collected: RawBedRow[] = [];
          const PAGE_SIZE = 1000;
          let offset = 0;

          // Filter server-side by room number fragment so we never hit a 500-row global cutoff across KTX2/KTX3/KTX4
          for (let page = 0; page < 8; page++) {
            let query = supabase
              .from('beds')
              .select('id, ktx, day, phong_so, giuong, status, worker_id, ma_nv, ho_va_ten')
              .range(offset, offset + PAGE_SIZE - 1);

            if (targetRoom) {
              query = query.ilike('phong_so', `%${targetRoom}%`);
            }

            const { data, error } = await query;
            if (error || !Array.isArray(data)) break;

            const matched = (data as RawBedRow[]).filter(
              row =>
                normalizeKtxCompact(row.ktx) === targetKtx &&
                normalizeDayKey(row.day) === targetDay &&
                normalizeRoomLabel(row.phong_so) === targetRoom
            );
            collected.push(...matched);

            if (data.length < PAGE_SIZE) break;
            offset += PAGE_SIZE;
          }

          dbRows = deduplicateBedRows(collected).kept;
          roomBedsCacheRef.current.set(activeRoom.key, {
            rows: dbRows,
            fetchedAt: Date.now(),
          });
        } catch (err) {
          console.warn('[ktx-3d-test] fetch room beds warning:', err);
        }
      }

      if (cancelled) return;

      const dbByNum = new Map<number, RawBedRow>();
      dbRows.forEach(row => {
        const norm = normalizeBedLabel(row.giuong);
        const n = parseInt(norm, 10);
        if (Number.isFinite(n) && n > 0 && !dbByNum.has(n)) {
          dbByNum.set(n, row);
        }
      });

      const workerById = new Map<string, Worker>();
      const workerByBedNum = new Map<number, Worker>();
      const unplacedWorkers: Worker[] = [];

      activeRoom.workers.forEach(w => {
        workerById.set(w.id, w);
        const n = parseInt(normalizeBedLabel(w.giuong), 10);
        if (Number.isFinite(n) && n > 0 && !workerByBedNum.has(n)) {
          workerByBedNum.set(n, w);
        } else {
          unplacedWorkers.push(w);
        }
      });

      const maxDbBedNum = Array.from(dbByNum.keys()).reduce((m, n) => Math.max(m, n), 0);
      const maxWorkerBedNum = Array.from(workerByBedNum.keys()).reduce((m, n) => Math.max(m, n), 0);
      const totalSlots = Math.max(
        activeRoom.capacity,
        activeRoom.workers.length,
        maxDbBedNum,
        maxWorkerBedNum,
        2
      );
      const evenSlots = totalSlots % 2 === 0 ? totalSlots : totalSlots + 1;

      const slots: RoomBedSlot[] = [];
      const placedWorkerIds = new Set<string>();

      for (let bedNum = 1; bedNum <= evenSlots; bedNum++) {
        const dbRow = dbByNum.get(bedNum);
        const occupant: Worker | undefined =
          (dbRow?.worker_id ? workerById.get(dbRow.worker_id) : undefined) ||
          workerByBedNum.get(bedNum);

        if (occupant) {
          placedWorkerIds.add(occupant.id);
        }

        let status: RoomBedSlot['status'] = 'empty';
        if (dbRow?.status === 'maintenance') {
          status = 'maintenance';
        } else if (dbRow?.status === 'checkout_pending') {
          status = 'checkout_pending';
        } else if (occupant || dbRow?.status === 'occupied') {
          status = 'occupied';
        }

        const rawGender = occupant ? normalizeGender(occupant.gioiTinh) : null;
        const gender: RoomBedSlot['gender'] =
          rawGender === 'nu' ? 'female' : rawGender === 'nam' ? 'male' : 'unknown';

        slots.push({
          id: `${activeRoom.key}||G${bedNum}`,
          bedNumber: bedNum,
          bedLabel: `G${bedNum}`,
          bunkIndex: Math.floor((bedNum - 1) / 2),
          tier: bedNum % 2 === 1 ? 'bottom' : 'top',
          status,
          gender,
          workerId: occupant?.id || dbRow?.worker_id || null,
          hoVaTen: occupant?.hoVaTen || dbRow?.ho_va_ten || null,
          maNV: occupant?.maNV || dbRow?.ma_nv || null,
          tieuDoan: occupant?.tieuDoan || null,
          donVi: occupant?.donVi || null,
          ngayVaoKTX: occupant?.ngayVaoKTX || null,
          bedDbId: dbRow?.id || null,
        });
      }

      const remaining = unplacedWorkers.filter(w => !placedWorkerIds.has(w.id));
      let remIdx = 0;
      for (const slot of slots) {
        if (remIdx >= remaining.length) break;
        if (slot.status === 'empty' && !slot.hoVaTen) {
          const w = remaining[remIdx++];
          const g = normalizeGender(w.gioiTinh);
          slot.status = 'occupied';
          slot.workerId = w.id;
          slot.hoVaTen = w.hoVaTen;
          slot.maNV = w.maNV;
          slot.tieuDoan = w.tieuDoan || null;
          slot.donVi = w.donVi || null;
          slot.ngayVaoKTX = w.ngayVaoKTX || null;
          slot.gender = g === 'nu' ? 'female' : g === 'nam' ? 'male' : 'unknown';
        }
      }

      setActiveRoomBeds(slots);
      setBedsLoading(false);

      // Keep selected bed inspector synced with fresh slot state after realtime/write updates
      setSelectedBed(prev => (prev ? slots.find(s => s.id === prev.id) || null : null));

      // If user jumped here from Quick Search or Deep-Link for a specific worker or bed, auto-select & fly to it!
      const pendingWorkerId = pendingFocusWorkerIdRef.current;
      const pendingBedNum = pendingFocusBedNumRef.current;
      if (pendingWorkerId) {
        pendingFocusWorkerIdRef.current = null;
        pendingFocusBedNumRef.current = null;
        const targetBed = slots.find(s => s.workerId === pendingWorkerId);
        if (targetBed) {
          setSelectedBed(targetBed);
          window.setTimeout(() => {
            setFocusBedReq(prev => ({ bedId: targetBed.id, seq: (prev?.seq || 0) + 1 }));
          }, 120);
        }
      } else if (pendingBedNum !== null) {
        pendingFocusBedNumRef.current = null;
        const targetBed = slots.find(s => s.bedNumber === pendingBedNum);
        if (targetBed) {
          setSelectedBed(targetBed);
          window.setTimeout(() => {
            setFocusBedReq(prev => ({ bedId: targetBed.id, seq: (prev?.seq || 0) + 1 }));
          }, 120);
        }
      }
    };

    loadRoomBeds();

    return () => {
      cancelled = true;
    };
  }, [viewLevel, activeRoom, refreshSeq]);

  // ── Quick Search Results (Rooms + Workers, accent-insensitive) ──
  const searchResults = useMemo(() => {
    const q = removeAccents(searchQuery.trim());
    if (q.length < 1) return { rooms: [] as CampusRoomNode[], workers: [] as { worker: Worker; room: CampusRoomNode | null }[] };

    const matchedRooms = allRoomsFlat
      .filter(r => {
        const hay = removeAccents(`${r.ktx} ${r.day} ${r.roomLabel} phong ${r.roomRaw} ${r.dominantUnit}`);
        return hay.includes(q);
      })
      .slice(0, 6);

    const matchedWorkers = (workers || [])
      .filter(w => {
        const hay = removeAccents(
          `${w.hoVaTen || ''} ${w.maNV || ''} ${w.cccd || ''} ${w.soDienThoai || ''} ${w.ktx || ''} ${w.day || ''} ${w.phongSo || ''}`
        );
        return hay.includes(q);
      })
      .slice(0, 8)
      .map(worker => {
        const normR = normalizeRoomLabel(worker.phongSo || '');
        const key = `${(worker.ktx || '').trim()}||${(worker.day || '').trim()}||${normR}`;
        return { worker, room: roomByKeyMap.get(key) || null };
      });

    return { rooms: matchedRooms, workers: matchedWorkers };
  }, [searchQuery, allRoomsFlat, workers, roomByKeyMap]);

  const handleEnterRoom = useCallback((room: CampusRoomNode) => {
    setActiveRoomKey(room.key);
    setSelectedBed(null);
    setFocusedRoomKey(null);
    setSelectedLandmark(null);
    setCampusEquipmentRoomKey(null);
    setResidentsPanelOpen(false);
    setEquipmentPanelOpen(false);
    setEquipmentEditDefault(false);
    setBlueprintEditorOpen(false);
    setLabelManagerOpen(false);
    setRoomLabelPanelOpen(false);
    setEditModeUnlocked(false);
    setHoverInfo(null);
    setViewLevel('room');
  }, []);

  const handleSelectRoomOnCampus = useCallback(
    (room: CampusRoomNode) => {
      setSelectedLandmark(null);
      setCampusEquipmentRoomKey(null);
      if (room.roomType === 'accommodation' && room.isVisible) {
        handleEnterRoom(room);
        return;
      }
      // Functional rooms & hidden rooms open the quick inspector bar & focus camera smoothly
      setFocusedRoomKey(room.key);
      setHoverInfo(null);
      window.setTimeout(() => {
        setFocusRoomReq(prev => ({ roomKey: room.key, seq: (prev?.seq || 0) + 1 }));
      }, 30);
    },
    [handleEnterRoom]
  );

  const actorLabel = currentUser?.name || currentUser?.email || 'Quản trị viên';

  // Save inline Equipment counts & Issue report directly from 3D (Nhóm B — Mục 5)
  const handleSaveRoomEquipment = useCallback(
    async (room: CampusRoomNode, patch: FacilityEquipmentPatch): Promise<boolean> => {
      if (!room.hasWriteAccess || !room.facility?.id) {
        toast.error('Bạn không có quyền chỉnh sửa cơ sở vật chất phòng này.');
        return false;
      }
      setSavingEquipment(true);
      try {
        const supabase = createClient();
        const prevBeds = Number(room.facility.giuong || 0);
        const fullPayload = {
          so_bo_giuong: patch.so_bo_giuong,
          giuong: patch.giuong,
          dieu_hoa: patch.dieu_hoa,
          tu: patch.tu,
          quat: patch.quat,
          o_cam_dien: patch.o_cam_dien,
          remote: patch.remote,
          bong_tuyp: patch.bong_tuyp,
          ban_an: patch.ban_an,
          ghe_an: patch.ghe_an,
          ghi_chu: patch.ghi_chu,
        };
        let { error } = await supabase
          .from('facilities')
          .update(fullPayload)
          .eq('id', room.facility.id);

        if (error && isMissingBunkColumnError(error)) {
          const { so_bo_giuong: _omit, ...fallbackPayload } = fullPayload;
          const retry = await supabase
            .from('facilities')
            .update(fallbackPayload)
            .eq('id', room.facility.id);
          error = retry.error;
          if (!error) {
            await saveBunkOverridesBatch([
              {
                ktx: room.ktx,
                day: room.day,
                phong_khu_vuc: room.facility.phong_khu_vuc || room.roomRaw,
                so_bo_giuong: patch.so_bo_giuong,
                giuong: patch.giuong,
                room_type: room.roomType,
              },
            ]);
          }
        }

        if (error) {
          toast.error(`Không thể lưu cơ sở vật chất: ${error.message}`);
          return false;
        }

        if (room.roomType === 'accommodation' && patch.giuong !== prevBeds) {
          await syncBedsForFacilityRoom(supabase, {
            ...room.facility,
            ...patch,
          });
        }

        try {
          addLog(
            actorLabel,
            'FACILITY_UPDATE',
            `[3D] Cập nhật CSVC ${room.ktx} · ${room.day} · ${room.roomRaw}: ${patch.so_bo_giuong} bộ GT (${patch.giuong} chỗ), ${patch.dieu_hoa}ĐH, ${patch.quat}Q, ${patch.tu}Tủ${
              patch.ghi_chu ? ` · Ghi chú: ${patch.ghi_chu}` : ''
            }`
          );
        } catch {}

        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        roomBedsCacheRef.current.clear();
        const freshFacs = await fetchFacilitiesList(true);
        setFacilities(freshFacs);
        setCapacities(buildRoomCapacityMapFromFacilities(freshFacs));
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
        setRefreshSeq(prev => prev + 1);
        toast.success(`Đã cập nhật CSVC ${room.day} · ${room.roomLabel} và đồng bộ 3D`);
        return true;
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật thiết bị phòng');
        return false;
      } finally {
        setSavingEquipment(false);
      }
    },
    [actorLabel, addLog]
  );

  const handleSelectEquipmentInRoom = useCallback(
    (_equipmentType: RoomEquipmentCategory) => {
      setEquipmentEditDefault(Boolean(activeRoom?.hasWriteAccess && activeRoom?.facility?.id));
      setEquipmentPanelOpen(true);
      setResidentsPanelOpen(false);
      setSearchOpen(false);
    },
    [activeRoom]
  );

  const handleLandmarksReady = useCallback((landmarks: SiteLandmarkNode[]) => {
    setAvailableLandmarks(prev => {
      const same =
        prev.length === landmarks.length &&
        prev.every((p, i) => {
          const n = landmarks[i];
          if (!n || p.id !== n.id || p.name !== n.name || p.summary !== n.summary) return false;
          const pf = p.facility;
          const nf = n.facility;
          if (Boolean(pf) !== Boolean(nf)) return false;
          if (!pf || !nf) return true;
          return (
            pf.id === nf.id &&
            Number(pf.ban_an) === Number(nf.ban_an) &&
            Number(pf.ghe_an) === Number(nf.ghe_an) &&
            Number(pf.quat) === Number(nf.quat) &&
            Number(pf.bong_tuyp) === Number(nf.bong_tuyp) &&
            Number(pf.o_cam_dien) === Number(nf.o_cam_dien) &&
            Number(pf.dieu_hoa) === Number(nf.dieu_hoa) &&
            Number(pf.tu) === Number(nf.tu) &&
            Number(pf.remote) === Number(nf.remote) &&
            (pf.ghi_chu || '') === (nf.ghi_chu || '')
          );
        });
      return same ? prev : landmarks;
    });

    // Keep open inspector card synced with latest live DB facility counts
    setSelectedLandmark(prev => {
      if (!prev) return prev;
      const fresh = landmarks.find(l => l.id === prev.id);
      return fresh || prev;
    });

    // Apply pending ?landmark= deep-link once campus landmarks are mounted
    const pendingId = pendingFocusLandmarkIdRef.current;
    if (pendingId) {
      const target = landmarks.find(l => l.id === pendingId);
      if (target) {
        pendingFocusLandmarkIdRef.current = null;
        setFocusedRoomKey(null);
        setFocusedBuildingKey(null);
        setCampusEquipmentRoomKey(null);
        setSearchOpen(false);
        setSelectedLandmark(target);
        window.setTimeout(() => {
          setFocusLandmarkReq(prev => ({ landmarkId: target.id, seq: (prev?.seq || 0) + 1 }));
        }, 120);
      }
    }
  }, []);

  const handleSelectLandmarkOnCampus = useCallback((landmark: SiteLandmarkNode) => {
    setFocusedRoomKey(null);
    setFocusedBuildingKey(null);
    setCampusEquipmentRoomKey(null);
    setSearchOpen(false);
    setSelectedLandmark(landmark);
  }, []);

  const handleJumpToLandmark = useCallback(
    (landmarkId: string) => {
      const lm = availableLandmarks.find(l => l.id === landmarkId);
      if (!lm) return;
      setFocusedRoomKey(null);
      setFocusedBuildingKey(null);
      setCampusEquipmentRoomKey(null);
      setSearchOpen(false);
      setSelectedLandmark(lm);
      setFocusLandmarkReq(prev => ({ landmarkId: lm.id, seq: (prev?.seq || 0) + 1 }));
    },
    [availableLandmarks]
  );

  const handleToggleRoomVisibilityIn3D = useCallback(
    async (room: CampusRoomNode) => {
      if (!room.hasWriteAccess || !room.facility?.id) {
        toast.error('Bạn không có quyền thay đổi trạng thái ẩn/hiện phòng này.');
        return;
      }
      const nextVisible = !room.isVisible;
      if (!nextVisible && room.occupied > 0) {
        toast.warning(
          `${room.day} · ${room.roomLabel} đang có ${room.occupied} công nhân lưu trú. Vui lòng chuyển công nhân trước hoặc ẩn tại trang Cơ sở vật chất.`
        );
        return;
      }
      setRoomStatusBusy(true);
      try {
        const supabase = createClient();
        const { error } = await supabase
          .from('facilities')
          .update({ is_visible: nextVisible })
          .eq('id', room.facility.id);
        if (error) {
          toast.error(`Không thể cập nhật hiển thị phòng: ${error.message}`);
          return;
        }
        await syncBedsForFacilityRoom(supabase, {
          ...room.facility,
          is_visible: nextVisible,
        });
        try {
          addLog(
            actorLabel,
            'FACILITY_UPDATE',
            `${nextVisible ? 'Hiện' : 'Ẩn'} phòng từ bản đồ 3D: ${room.ktx} · ${room.day} · ${room.roomRaw}`
          );
        } catch {}
        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        const freshFacs = await fetchFacilitiesList(true);
        setFacilities(freshFacs);
        setCapacities(buildRoomCapacityMapFromFacilities(freshFacs));
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
        if (!nextVisible && viewLevel === 'room' && activeRoomKey === room.key) {
          setViewLevel('campus');
          setActiveRoomKey(null);
          setFocusedRoomKey(room.key);
        }
        toast.success(
          nextVisible
            ? `Đã hiện lại ${room.day} · ${room.roomLabel} trên sơ đồ`
            : `Đã ẩn ${room.day} · ${room.roomLabel} khỏi sơ đồ hoạt động`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái hiển thị phòng');
      } finally {
        setRoomStatusBusy(false);
      }
    },
    [actorLabel, addLog, viewLevel, activeRoomKey]
  );

  const handleToggleRoomTypeIn3D = useCallback(
    async (room: CampusRoomNode) => {
      if (!room.hasWriteAccess || !room.facility?.id) {
        toast.error('Bạn không có quyền thay đổi loại phòng này.');
        return;
      }
      const nextType: 'accommodation' | 'functional' =
        room.roomType === 'functional' ? 'accommodation' : 'functional';
      if (nextType === 'functional' && room.occupied > 0) {
        toast.error(
          `Không thể đổi ${room.day} · ${room.roomLabel} sang Phòng chức năng vì đang có ${room.occupied} công nhân lưu trú.`
        );
        return;
      }
      setRoomStatusBusy(true);
      try {
        const supabase = createClient();
        const { error } = await supabase
          .from('facilities')
          .update({ room_type: nextType })
          .eq('id', room.facility.id);
        if (error) {
          toast.error(`Không thể đổi loại phòng: ${error.message}`);
          return;
        }
        await syncBedsForFacilityRoom(supabase, {
          ...room.facility,
          room_type: nextType,
        });
        try {
          addLog(
            actorLabel,
            'FACILITY_UPDATE',
            `Đổi loại phòng từ bản đồ 3D: ${room.ktx} · ${room.day} · ${room.roomRaw} -> ${
              nextType === 'functional' ? 'Phòng chức năng' : 'Phòng ở'
            }`
          );
        } catch {}
        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        const freshFacs = await fetchFacilitiesList(true);
        setFacilities(freshFacs);
        setCapacities(buildRoomCapacityMapFromFacilities(freshFacs));
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
        if (nextType === 'functional' && viewLevel === 'room' && activeRoomKey === room.key) {
          setViewLevel('campus');
          setActiveRoomKey(null);
          setFocusedRoomKey(room.key);
        }
        toast.success(
          nextType === 'functional'
            ? `Đã chuyển ${room.day} · ${room.roomLabel} thành Phòng chức năng`
            : `Đã chuyển ${room.day} · ${room.roomLabel} về Phòng ở`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật loại phòng');
      } finally {
        setRoomStatusBusy(false);
      }
    },
    [actorLabel, addLog, viewLevel, activeRoomKey]
  );

  const handleBackToCampus = useCallback(() => {
    setViewLevel('campus');
    setActiveRoomKey(null);
    setSelectedBed(null);
    setBedTierFilter('all');
    setResidentsPanelOpen(false);
    setEquipmentPanelOpen(false);
    setEditModeUnlocked(false);
    setHoverInfo(null);
  }, []);

  // ── 2-Way Deep-Linking (?ktx=&day=&room=&worker=&bed=&landmark=) ──
  useEffect(() => {
    if (deepLinkAppliedRef.current || workersLoading || metaLoading || allRoomsFlat.length === 0) {
      return;
    }
    const qWorker = (searchParams.get('worker') || '').trim();
    const qKtx = (searchParams.get('ktx') || '').trim();
    const qDay = (searchParams.get('day') || '').trim();
    const qRoom = (searchParams.get('room') || '').trim();
    const qBed = (searchParams.get('bed') || '').trim();
    const qLandmark = (searchParams.get('landmark') || '').trim();

    if (!qWorker && !qKtx && !qDay && !qRoom && !qBed && !qLandmark) {
      deepLinkAppliedRef.current = true;
      return;
    }

    deepLinkAppliedRef.current = true;

    if (qLandmark) {
      if (qKtx) {
        const tKtx = normalizeKtxCompact(qKtx);
        const matchedKtx = allKtxNodes.find(k => normalizeKtxCompact(k.ktx) === tKtx);
        if (matchedKtx) {
          setSelectedKtxFilter(matchedKtx.ktx);
        }
      }
      const existingLm = availableLandmarks.find(l => l.id === qLandmark);
      if (existingLm) {
        handleJumpToLandmark(existingLm.id);
      } else {
        pendingFocusLandmarkIdRef.current = qLandmark;
      }
      return;
    }

    if (qWorker) {
      const targetWorker = (workers || []).find(w => w.id === qWorker);
      if (targetWorker) {
        const wKtx = normalizeKtxCompact(targetWorker.ktx);
        const wDay = normalizeDayKey(targetWorker.day);
        const wRoom = normalizeRoomLabel(targetWorker.phongSo || '');
        const matchedRoom = allRoomsFlat.find(
          r =>
            normalizeKtxCompact(r.ktx) === wKtx &&
            normalizeDayKey(r.day) === wDay &&
            normalizeRoomLabel(r.roomRaw) === wRoom
        );
        if (matchedRoom) {
          pendingFocusWorkerIdRef.current = targetWorker.id;
          handleEnterRoom(matchedRoom);
          return;
        }
      }
    }

    if (qKtx && qDay && qRoom) {
      const tKtx = normalizeKtxCompact(qKtx);
      const tDay = normalizeDayKey(qDay);
      const tRoom = normalizeRoomLabel(qRoom);
      const matchedRoom = allRoomsFlat.find(
        r =>
          normalizeKtxCompact(r.ktx) === tKtx &&
          normalizeDayKey(r.day) === tDay &&
          normalizeRoomLabel(r.roomRaw) === tRoom
      );
      if (matchedRoom) {
        if (qBed) {
          const parsedBed = parseInt(normalizeBedLabel(qBed), 10);
          if (Number.isFinite(parsedBed) && parsedBed > 0) {
            pendingFocusBedNumRef.current = parsedBed;
          }
        }
        handleEnterRoom(matchedRoom);
        return;
      }
    }

    if (qKtx) {
      const tKtx = normalizeKtxCompact(qKtx);
      const matchedKtx = allKtxNodes.find(k => normalizeKtxCompact(k.ktx) === tKtx);
      if (matchedKtx) {
        setSelectedKtxFilter(matchedKtx.ktx);
        if (qDay) {
          const tDay = normalizeDayKey(qDay);
          const matchedB = matchedKtx.buildings.find(b => normalizeDayKey(b.day) === tDay);
          if (matchedB) {
            window.setTimeout(() => {
              setFocusBuildingReq(prev => ({ buildingKey: matchedB.key, seq: (prev?.seq || 0) + 1 }));
            }, 140);
          }
        }
      }
    }
  }, [
    searchParams,
    workersLoading,
    metaLoading,
    allRoomsFlat,
    allKtxNodes,
    workers,
    availableLandmarks,
    handleEnterRoom,
    handleJumpToLandmark,
  ]);

  const handleToggleFullscreen = useCallback(async () => {
    if (typeof document === 'undefined') return;
    try {
      if (!document.fullscreenElement) {
        await (containerRef.current || document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      toast.error('Trình duyệt không hỗ trợ chế độ toàn màn hình tại khung này');
    }
  }, []);

  const handleCopyDeepLink = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const url = new URL('/ktx-3d', window.location.origin);
    if (viewLevel === 'room' && activeRoom) {
      url.searchParams.set('ktx', activeRoom.ktx);
      url.searchParams.set('day', activeRoom.day);
      url.searchParams.set('room', activeRoom.roomRaw);
      if (selectedBed?.workerId) {
        url.searchParams.set('worker', selectedBed.workerId);
      } else if (selectedBed) {
        url.searchParams.set('bed', String(selectedBed.bedNumber));
      }
    } else if (focusedRoom) {
      url.searchParams.set('ktx', focusedRoom.ktx);
      url.searchParams.set('day', focusedRoom.day);
      url.searchParams.set('room', focusedRoom.roomRaw);
    } else if (selectedLandmark) {
      if (selectedKtxFilter !== 'all') {
        url.searchParams.set('ktx', selectedKtxFilter);
      }
      url.searchParams.set('landmark', selectedLandmark.id);
    } else if (selectedKtxFilter !== 'all') {
      url.searchParams.set('ktx', selectedKtxFilter);
    }

    try {
      await navigator.clipboard.writeText(url.toString());
      toast.success('Đã sao chép đường dẫn 3D trực tiếp');
    } catch {
      toast.error('Không thể sao chép liên kết vào bộ nhớ tạm');
    }
  }, [viewLevel, activeRoom, selectedBed, focusedRoom, selectedLandmark, selectedKtxFilter]);

  const handleSaveBlueprint = useCallback(async () => {
    if (!isAdmin || savingBlueprint) return;
    setSavingBlueprint(true);
    try {
      const payloadToSave = mergeZoneBlueprintConfig(
        rootBlueprintConfig,
        selectedKtxFilter,
        blueprintConfig
      );
      setRootBlueprintConfig(payloadToSave);
      const res = await saveCampusBlueprintConfig(payloadToSave);
      if (res.savedRemote) {
        toast.success(
          selectedKtxFilter === 'all'
            ? 'Đã lưu cấu hình mặt bằng 3D và đồng bộ hệ thống'
            : `Đã lưu mặt bằng 3D riêng cho ${selectedKtxFilter}`
        );
      } else {
        toast.success('Đã lưu mặt bằng 3D trên trình duyệt này (chưa đồng bộ máy chủ)');
      }
    } catch {
      toast.error('Không thể lưu cấu hình mặt bằng 3D');
    } finally {
      setSavingBlueprint(false);
    }
  }, [isAdmin, savingBlueprint, rootBlueprintConfig, selectedKtxFilter, blueprintConfig]);

  const handleResetBlueprintAuto = useCallback(async () => {
    if (!isAdmin) return;
    const resetZoneCfg: CampusBlueprintConfig = {
      ...blueprintConfig,
      mode: 'vincons',
      buildings: [],
      functionalZones: [],
      landmarks: [],
    };
    const nextRoot = mergeZoneBlueprintConfig(rootBlueprintConfig, selectedKtxFilter, resetZoneCfg);
    setRootBlueprintConfig(nextRoot);
    await saveCampusBlueprintConfig(nextRoot);
    toast.success(
      activeScopeIsVincons
        ? 'Đã khôi phục bố cục sa bàn 3D theo bản vẽ Vincons'
        : `Đã đặt lại sa bàn 3D tự động cho ${selectedKtxFilter === 'all' ? 'toàn hệ thống' : selectedKtxFilter}`
    );
  }, [isAdmin, blueprintConfig, rootBlueprintConfig, selectedKtxFilter, activeScopeIsVincons]);

  const getBuildingDirection = useCallback(
    (ktx: string, day: string): BuildingRoomDirection => {
      const found = findBuildingBlueprint(blueprintConfig, ktx, day);
      return found?.direction === 'west_to_east' ? 'west_to_east' : 'east_to_west';
    },
    [blueprintConfig]
  );

  const handleToggleBuildingDirection = useCallback(
    async (ktx: string, day: string) => {
      const canWrite =
        isAdmin || (isTechnician ? canAccessMaintenanceBlock(day, ktx) : canWriteBlock(day, ktx));
      if (!canWrite) {
        toast.error('Bạn không có quyền đảo chiều dãy nhà này');
        return;
      }
      const existing = findBuildingBlueprint(blueprintConfig, ktx, day);
      const nextDir: BuildingRoomDirection =
        existing?.direction === 'west_to_east' ? 'east_to_west' : 'west_to_east';
      const filtered = blueprintConfig.buildings.filter(
        b =>
          !(
            b.ktx.trim().toLowerCase() === ktx.trim().toLowerCase() &&
            b.day.trim().toLowerCase() === day.trim().toLowerCase()
          )
      );
      const nextEntry = existing
        ? { ...existing, direction: nextDir }
        : {
            ktx,
            day,
            x: 0,
            z: 0,
            rotationDeg: 0,
            floors: 1,
            useCustomPos: false,
            direction: nextDir,
          };
      const nextZoneCfg: CampusBlueprintConfig = {
        ...blueprintConfig,
        buildings: [...filtered, nextEntry],
      };
      const nextRoot = mergeZoneBlueprintConfig(rootBlueprintConfig, selectedKtxFilter, nextZoneCfg);
      setRootBlueprintConfig(nextRoot);
      try {
        await saveCampusBlueprintConfig(nextRoot);
        toast.success(
          nextDir === 'west_to_east'
            ? `Đã đảo chiều ${day}: Đầu dãy chuyển sang phía Tây`
            : `Đã đặt lại chiều ${day}: Đầu dãy hướng trục chính (Đông → Tây)`
        );
      } catch {
        toast.error('Không thể lưu hướng dãy nhà');
      }
    },
    [blueprintConfig, rootBlueprintConfig, selectedKtxFilter, isAdmin, isTechnician, canAccessMaintenanceBlock, canWriteBlock]
  );


  const ensureBedDbRow = useCallback(
    async (slot: RoomBedSlot, room: CampusRoomNode): Promise<string | null> => {
      if (slot.bedDbId) return slot.bedDbId;
      const supabase = createClient();
      const targetKtx = normalizeKtxCompact(room.ktx);
      const targetDay = normalizeDayKey(room.day);
      const targetRoom = normalizeRoomLabel(room.roomRaw);
      const targetBed = String(slot.bedNumber);

      const { data: existing } = await supabase
        .from('beds')
        .select('id, ktx, day, phong_so, giuong')
        .ilike('phong_so', `%${targetRoom}%`);

      const matched = ((existing || []) as RawBedRow[]).find(
        row =>
          normalizeKtxCompact(row.ktx) === targetKtx &&
          normalizeDayKey(row.day) === targetDay &&
          normalizeRoomLabel(row.phong_so) === targetRoom &&
          normalizeBedLabel(row.giuong) === targetBed
      );
      if (matched?.id) return matched.id;

      const { data: inserted, error } = await supabase
        .from('beds')
        .insert({
          ktx: room.ktx,
          day: room.day,
          phong_so: room.roomRaw,
          giuong: targetBed,
          status: 'empty',
          worker_id: null,
          ma_nv: null,
          ho_va_ten: null,
        })
        .select('id')
        .single();

      if (error || !inserted?.id) return null;
      return String(inserted.id);
    },
    []
  );

  // ── Safe Operational Bed Actions (Strictly gated by editModeUnlocked && activeRoom.hasWriteAccess) ──
  const handleAssignWorkerToBed = useCallback(
    async (worker: Worker) => {
      if (!activeRoom || !selectedBed || !editModeUnlocked || !activeRoom.hasWriteAccess) {
        toast.error('Bạn cần mở khóa chế độ Vận hành và có quyền ghi tại dãy này');
        return;
      }
      setBedOpBusy(true);
      try {
        const supabase = createClient();
        const bedId = await ensureBedDbRow(selectedBed, activeRoom);
        if (!bedId) {
          toast.error('Không thể khởi tạo bản ghi giường trong cơ sở dữ liệu');
          return;
        }

        // Live occupancy guard: ensure bed wasn't taken by another device in the last second
        const { data: liveRow } = await supabase
          .from('beds')
          .select('id, status, worker_id, ho_va_ten')
          .eq('id', bedId)
          .single();
        if (liveRow && liveRow.status === 'occupied' && liveRow.worker_id && liveRow.worker_id !== worker.id) {
          toast.error(`Giường ${selectedBed.bedLabel} vừa được xếp cho ${liveRow.ho_va_ten || 'người khác'}`);
          roomBedsCacheRef.current.clear();
          setRefreshSeq(prev => prev + 1);
          return;
        }

        // Release any previous bed held by this worker
        await releaseBedsForWorkers(supabase, [worker.id]);

        const bedNumStr = String(selectedBed.bedNumber);
        const { error: wErr } = await supabase
          .from('workers')
          .update({
            ktx: activeRoom.ktx,
            day: activeRoom.day,
            phong_so: activeRoom.roomRaw,
            giuong: bedNumStr,
          })
          .eq('id', worker.id);

        if (wErr) throw new Error(wErr.message);

        const { error: bErr } = await supabase
          .from('beds')
          .update({
            status: 'occupied',
            worker_id: worker.id,
            ma_nv: worker.maNV || null,
            ho_va_ten: worker.hoVaTen || null,
          })
          .eq('id', bedId);

        if (bErr) throw new Error(bErr.message);

        addLog(
          actorLabel,
          'BED_REASSIGN',
          `[3D] Xếp ${worker.hoVaTen} (${worker.maNV || '—'}) vào ${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel} · ${selectedBed.bedLabel}`
        );

        roomBedsCacheRef.current.clear();
        await refreshWorkers();
        setRefreshSeq(prev => prev + 1);
        toast.success(`Đã xếp ${worker.hoVaTen} vào giường ${selectedBed.bedLabel}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi khi xếp giường');
      } finally {
        setBedOpBusy(false);
      }
    },
    [activeRoom, selectedBed, editModeUnlocked, ensureBedDbRow, addLog, actorLabel, refreshWorkers]
  );

  const handleSwapOrMoveBed = useCallback(
    async (targetBed: RoomBedSlot) => {
      if (!activeRoom || !selectedBed || !editModeUnlocked || !activeRoom.hasWriteAccess) {
        toast.error('Bạn cần mở khóa chế độ Vận hành và có quyền ghi tại dãy này');
        return;
      }
      if (!selectedBed.workerId) {
        toast.error('Giường hiện tại không có mã hồ sơ công nhân để di chuyển');
        return;
      }
      setBedOpBusy(true);
      try {
        const supabase = createClient();
        const srcBedId = await ensureBedDbRow(selectedBed, activeRoom);
        const dstBedId = await ensureBedDbRow(targetBed, activeRoom);
        if (!srcBedId || !dstBedId) {
          toast.error('Không thể đồng bộ bản ghi giường để hoán đổi');
          return;
        }

        const srcWorkerId = selectedBed.workerId;
        const srcName = selectedBed.hoVaTen;
        const srcMaNv = selectedBed.maNV;
        const dstWorkerId = targetBed.workerId;
        const dstName = targetBed.hoVaTen;
        const dstMaNv = targetBed.maNV;

        // Move source worker to target bed
        const { error: w1Err } = await supabase
          .from('workers')
          .update({
            ktx: activeRoom.ktx,
            day: activeRoom.day,
            phong_so: activeRoom.roomRaw,
            giuong: String(targetBed.bedNumber),
          })
          .eq('id', srcWorkerId);
        if (w1Err) throw new Error(w1Err.message);

        if (dstWorkerId) {
          // Swap: move target worker to source bed
          const { error: w2Err } = await supabase
            .from('workers')
            .update({
              ktx: activeRoom.ktx,
              day: activeRoom.day,
              phong_so: activeRoom.roomRaw,
              giuong: String(selectedBed.bedNumber),
            })
            .eq('id', dstWorkerId);
          if (w2Err) throw new Error(w2Err.message);

          await supabase
            .from('beds')
            .update({
              status: 'occupied',
              worker_id: dstWorkerId,
              ma_nv: dstMaNv || null,
              ho_va_ten: dstName || null,
            })
            .eq('id', srcBedId);
        } else {
          // Move to empty bed: clear source bed
          await supabase
            .from('beds')
            .update({
              status: 'empty',
              worker_id: null,
              ma_nv: null,
              ho_va_ten: null,
            })
            .eq('id', srcBedId);
        }

        await supabase
          .from('beds')
          .update({
            status: 'occupied',
            worker_id: srcWorkerId,
            ma_nv: srcMaNv || null,
            ho_va_ten: srcName || null,
          })
          .eq('id', dstBedId);

        addLog(
          actorLabel,
          'BED_REASSIGN',
          dstWorkerId
            ? `[3D] Đổi giường ${selectedBed.bedLabel} (${srcName}) ↔ ${targetBed.bedLabel} (${dstName}) tại ${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel}`
            : `[3D] Chuyển ${srcName} từ ${selectedBed.bedLabel} sang ${targetBed.bedLabel} tại ${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel}`
        );

        roomBedsCacheRef.current.clear();
        pendingFocusBedNumRef.current = targetBed.bedNumber;
        await refreshWorkers();
        setRefreshSeq(prev => prev + 1);
        toast.success(
          dstWorkerId
            ? `Đã hoán đổi ${selectedBed.bedLabel} ↔ ${targetBed.bedLabel}`
            : `Đã chuyển ${srcName} sang ${targetBed.bedLabel}`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi khi chuyển / đổi giường');
      } finally {
        setBedOpBusy(false);
      }
    },
    [activeRoom, selectedBed, editModeUnlocked, ensureBedDbRow, addLog, actorLabel, refreshWorkers]
  );

  const handleToggleBedMaintenance = useCallback(
    async (nextStatus: 'maintenance' | 'empty') => {
      if (!activeRoom || !selectedBed || !editModeUnlocked || !activeRoom.hasWriteAccess) {
        toast.error('Bạn cần mở khóa chế độ Vận hành và có quyền ghi tại dãy này');
        return;
      }
      setBedOpBusy(true);
      try {
        const supabase = createClient();
        const bedId = await ensureBedDbRow(selectedBed, activeRoom);
        if (!bedId) {
          toast.error('Không thể cập nhật trạng thái giường');
          return;
        }
        const { error } = await supabase
          .from('beds')
          .update({
            status: nextStatus,
            worker_id: null,
            ma_nv: null,
            ho_va_ten: null,
          })
          .eq('id', bedId);
        if (error) throw new Error(error.message);

        addLog(
          actorLabel,
          'Sửa',
          `[3D] Chuyển ${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel} · ${selectedBed.bedLabel} sang trạng thái ${
            nextStatus === 'maintenance' ? 'Bảo trì / Sửa chữa' : 'Giường trống'
          }`
        );

        roomBedsCacheRef.current.clear();
        setRefreshSeq(prev => prev + 1);
        toast.success(
          nextStatus === 'maintenance'
            ? `Đã đánh dấu ${selectedBed.bedLabel} đang bảo trì`
            : `Đã mở lại ${selectedBed.bedLabel} thành giường trống`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật bảo trì');
      } finally {
        setBedOpBusy(false);
      }
    },
    [activeRoom, selectedBed, editModeUnlocked, ensureBedDbRow, addLog, actorLabel]
  );

  const handleReleaseBed = useCallback(async () => {
    if (!activeRoom || !selectedBed || !editModeUnlocked || !activeRoom.hasWriteAccess) {
      toast.error('Bạn cần mở khóa chế độ Vận hành và có quyền ghi tại dãy này');
      return;
    }
    setBedOpBusy(true);
    try {
      const supabase = createClient();
      const workerName = selectedBed.hoVaTen || 'công nhân';
      if (selectedBed.workerId) {
        await supabase
          .from('workers')
          .update({ giuong: '' })
          .eq('id', selectedBed.workerId);
        await releaseBedsForWorkers(supabase, [selectedBed.workerId]);
      }
      if (selectedBed.bedDbId) {
        await supabase
          .from('beds')
          .update({
            status: 'empty',
            worker_id: null,
            ma_nv: null,
            ho_va_ten: null,
          })
          .eq('id', selectedBed.bedDbId);
      }

      addLog(
        actorLabel,
        'BED_REASSIGN',
        `[3D] Trả giường ${selectedBed.bedLabel} (${workerName}) tại ${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel}`
      );

      roomBedsCacheRef.current.clear();
      await refreshWorkers();
      setRefreshSeq(prev => prev + 1);
      toast.success(`Đã trả giường ${selectedBed.bedLabel}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi khi trả giường');
    } finally {
      setBedOpBusy(false);
    }
  }, [activeRoom, selectedBed, editModeUnlocked, addLog, actorLabel, refreshWorkers]);

  const handleSaveRoomCustomName = useCallback(
    async (room: CampusRoomNode, rawName: string) => {
      if (!room.hasWriteAccess) {
        toast.error('Bạn không có quyền đặt tên cho phòng thuộc dãy này');
        return;
      }
      const clean = sanitizeCustomLabel(rawName);
      const rKey = makeRoomLabelKey(room.ktx, room.day, room.roomNorm);
      const nextRooms = { ...customLabels.rooms };
      if (clean) nextRooms[rKey] = clean;
      else delete nextRooms[rKey];

      const nextPayload: Ktx3DCustomLabels = {
        buildings: { ...customLabels.buildings },
        rooms: nextRooms,
      };
      setLabelSaving(true);
      setCustomLabels(nextPayload);
      try {
        const res = await saveKtx3DCustomLabels(nextPayload);
        setCustomLabels(res.data);
        try {
          addLog(
            actorLabel,
            'FACILITY_UPDATE',
            clean
              ? `[3D] Đặt tên phòng ${room.ktx} · ${room.day} · ${room.roomLabel} thành "${clean}"`
              : `[3D] Xóa tên tùy chỉnh phòng ${room.ktx} · ${room.day} · ${room.roomLabel}`
          );
        } catch {}
        toast.success(
          clean
            ? `Đã lưu tên "${clean}" cho ${room.day} · ${room.roomLabel}`
            : `Đã xóa tên tùy chỉnh của ${room.day} · ${room.roomLabel}`
        );
      } finally {
        setLabelSaving(false);
      }
    },
    [customLabels, addLog, actorLabel]
  );

  const handleSaveBuildingCustomName = useCallback(
    async (ktx: string, day: string, rawName: string) => {
      const allowed = isAdmin || (isTechnician ? canAccessMaintenanceBlock(day, ktx) : canWriteBlock(day, ktx));
      if (!allowed) {
        toast.error(`Bạn không có quyền đặt tên cho ${ktx} · ${day}`);
        return;
      }
      const clean = sanitizeCustomLabel(rawName);
      const bKey = makeBuildingLabelKey(ktx, day);
      const nextBuildings = { ...customLabels.buildings };
      if (clean) nextBuildings[bKey] = clean;
      else delete nextBuildings[bKey];

      const nextPayload: Ktx3DCustomLabels = {
        buildings: nextBuildings,
        rooms: { ...customLabels.rooms },
      };
      setLabelSaving(true);
      setCustomLabels(nextPayload);
      try {
        const res = await saveKtx3DCustomLabels(nextPayload);
        setCustomLabels(res.data);
        try {
          addLog(
            actorLabel,
            'FACILITY_UPDATE',
            clean
              ? `[3D] Đặt tên cả dãy ${ktx} · ${day} thành "${clean}"`
              : `[3D] Xóa tên tùy chỉnh của ${ktx} · ${day}`
          );
        } catch {}
        toast.success(
          clean
            ? `Đã lưu tên "${clean}" lên mái ${day}`
            : `Đã xóa tên tùy chỉnh của ${day}`
        );
      } finally {
        setLabelSaving(false);
      }
    },
    [customLabels, isAdmin, isTechnician, canAccessMaintenanceBlock, canWriteBlock, addLog, actorLabel]
  );

  const handleReorderBuildingRoomsIn3D = useCallback(
    async (ktx: string, day: string, orderedRoomNames: string[]) => {
      const canWrite =
        isAdmin || (isTechnician ? canAccessMaintenanceBlock(day, ktx) : canWriteBlock(day, ktx));
      if (!canWrite) {
        toast.error('Bạn không có quyền sắp xếp vị trí phòng của dãy này');
        return;
      }
      setOrderSaving(true);
      const bKey = makeBuildingOrderKey(ktx, day);
      const optimistic: RoomOrderMap = {
        ...roomOrderMap,
        [bKey]: orderedRoomNames.map(n => normalizeRoomLabel(n)).filter(Boolean),
      };
      setRoomOrderMap(optimistic);
      try {
        const res = await saveBuildingRoomOrder(ktx, day, orderedRoomNames, roomOrderMap);
        setRoomOrderMap(res.data);
        toast.success(`Đã cập nhật vị trí phòng ${day} trên Bản đồ 3D`);
      } catch {
        toast.error('Không thể lưu vị trí phòng');
      } finally {
        setOrderSaving(false);
      }
    },
    [roomOrderMap, isAdmin, isTechnician, canAccessMaintenanceBlock, canWriteBlock]
  );

  const handleMoveFunctionalFirstIn3D = useCallback(
    async (building: CampusBuildingNode) => {
      const nextSeq = buildFunctionalFirstSequence(
        building.rooms.map(r => ({ roomName: r.roomRaw, roomType: r.roomType }))
      );
      await handleReorderBuildingRoomsIn3D(building.ktx, building.day, nextSeq);
    },
    [handleReorderBuildingRoomsIn3D]
  );

  const handleResetBuildingOrderIn3D = useCallback(
    async (ktx: string, day: string) => {
      const canWrite =
        isAdmin || (isTechnician ? canAccessMaintenanceBlock(day, ktx) : canWriteBlock(day, ktx));
      if (!canWrite) {
        toast.error('Bạn không có quyền đặt lại vị trí phòng của dãy này');
        return;
      }
      setOrderSaving(true);
      try {
        const res = await resetBuildingRoomOrder(ktx, day, roomOrderMap);
        setRoomOrderMap(res.data);
        toast.success(`Đã khôi phục thứ tự phòng mặc định (1 → N) cho ${day}`);
      } catch {
        toast.error('Không thể khôi phục thứ tự mặc định');
      } finally {
        setOrderSaving(false);
      }
    },
    [roomOrderMap, isAdmin, isTechnician, canAccessMaintenanceBlock, canWriteBlock]
  );

  const handleMoveRoomPositionQuickIn3D = useCallback(
    async (room: CampusRoomNode, action: 'start' | 'prev' | 'next') => {
      if (!room.hasWriteAccess) {
        toast.error('Bạn không có quyền di chuyển vị trí phòng này');
        return;
      }
      const parentBld = visibleCampusBuildings.find(
        b => b.ktx === room.ktx && b.day === room.day
      );
      if (!parentBld || parentBld.rooms.length < 2) return;
      const currentNames = parentBld.rooms.map(r => r.roomRaw);
      const nextSeq =
        action === 'start'
          ? moveRoomToStart(currentNames, room.roomRaw)
          : moveRoomByStep(currentNames, room.roomRaw, action === 'prev' ? -1 : 1);
      await handleReorderBuildingRoomsIn3D(room.ktx, room.day, nextSeq);
    },
    [visibleCampusBuildings, handleReorderBuildingRoomsIn3D]
  );

  const handleToggleArrangeMode = useCallback(() => {
    setArrangeMode(prev => {
      if (!prev) {
        preArrangeHideRoofsRef.current = hideRoofs;
        setHideRoofs(true);
        setSwapSourceRoomKey(null);
        setFocusedRoomKey(null);
        setSelectedLandmark(null);
        setLabelManagerOpen(false);
        setBlueprintEditorOpen(false);
        setSearchOpen(false);
        toast.info('Chế độ Sắp xếp 3D: Bấm lần lượt 2 phòng trong cùng 1 dãy để đổi vị trí');
        return true;
      }
      setSwapSourceRoomKey(null);
      setHideRoofs(preArrangeHideRoofsRef.current);
      return false;
    });
  }, [hideRoofs]);

  const handleViewportSelectRoom = useCallback(
    (room: CampusRoomNode) => {
      if (!arrangeMode) {
        handleSelectRoomOnCampus(room);
        return;
      }
      if (!room.hasWriteAccess) {
        toast.error('Bạn không có quyền sắp xếp phòng thuộc dãy này');
        return;
      }
      if (!swapSourceRoomKey) {
        setSwapSourceRoomKey(room.key);
        return;
      }
      if (swapSourceRoomKey === room.key) {
        setSwapSourceRoomKey(null);
        return;
      }
      const sourceRoom = roomByKeyMap.get(swapSourceRoomKey);
      if (!sourceRoom || sourceRoom.ktx !== room.ktx || sourceRoom.day !== room.day) {
        setSwapSourceRoomKey(room.key);
        toast.info(`Đã chuyển sang ${room.day} · ${room.roomRaw}. Chọn 1 phòng khác cùng dãy để đổi chỗ.`);
        return;
      }
      const parentBld = visibleCampusBuildings.find(
        b => b.ktx === room.ktx && b.day === room.day
      );
      if (!parentBld) {
        setSwapSourceRoomKey(null);
        return;
      }
      const currentNames = parentBld.rooms.map(r => r.roomRaw);
      const nextSeq = swapRoomsInSequence(currentNames, sourceRoom.roomRaw, room.roomRaw);
      setSwapSourceRoomKey(null);
      void handleReorderBuildingRoomsIn3D(room.ktx, room.day, nextSeq);
      toast.success(`Đã đổi vị trí ${sourceRoom.roomRaw} ↔ ${room.roomRaw} (${room.day})`);
    },
    [
      arrangeMode,
      swapSourceRoomKey,
      roomByKeyMap,
      visibleCampusBuildings,
      handleSelectRoomOnCampus,
      handleReorderBuildingRoomsIn3D,
    ]
  );

  const swapSourceRoom = useMemo(
    () => (swapSourceRoomKey ? roomByKeyMap.get(swapSourceRoomKey) || null : null),
    [swapSourceRoomKey, roomByKeyMap]
  );

  const handleQuickChangeRoomGender = useCallback(
    async (room: CampusRoomNode, nextGender: 'male' | 'female' | 'auto') => {
      if (!room.hasWriteAccess) {
        toast.error('Bạn không có quyền đổi phân loại Nam/Nữ của phòng này');
        return;
      }
      setRoomStatusBusy(true);
      try {
        const rawKey = `${room.ktx}||${room.day}||${room.roomRaw}`;
        const normKey = `${room.ktx}||${room.day}||${room.roomNorm}`;
        const nextMap = { ...roomGenderMap };
        if (nextGender === 'auto') {
          delete nextMap[rawKey];
          delete nextMap[normKey];
        } else {
          nextMap[rawKey] = nextGender;
          nextMap[normKey] = nextGender;
        }
        setRoomGenderMap(nextMap);
        saveRoomGenderMap(nextMap);
        await syncRoomGenderToSupabase(room.ktx, room.day, room.roomRaw, nextGender);
        const gLabel =
          nextGender === 'female' ? 'Phòng Nữ' : nextGender === 'male' ? 'Phòng Nam' : 'Tự động';
        try {
          addLog(
            actorLabel,
            'FACILITY_UPDATE',
            `[3D] Đổi phân loại ${room.ktx} · ${room.day} · ${room.roomLabel} sang ${gLabel}`
          );
        } catch {}
        toast.success(`Đã cập nhật ${room.day} · ${room.roomLabel} thành ${gLabel}`);
      } catch {
        toast.error('Không thể cập nhật phân loại phòng lúc này');
      } finally {
        setRoomStatusBusy(false);
      }
    },
    [roomGenderMap, addLog, actorLabel]
  );

  useEffect(() => {
    setBuildingRenameOpen(false);
    setBuildingRenameDraft(focusedBuilding?.customName || '');
  }, [focusedBuilding?.key, focusedBuilding?.customName]);

  useEffect(() => {
    setRoomLabelPanelOpen(false);
    setRoomLabelDraft(activeRoom?.customName || '');
    setRoomRowLabelDraft(
      activeRoom?.ktx && activeRoom?.day
        ? customLabels.buildings[makeBuildingLabelKey(activeRoom.ktx, activeRoom.day)] || ''
        : ''
    );
  }, [activeRoom?.key, activeRoom?.customName, activeRoom?.ktx, activeRoom?.day, customLabels.buildings]);

  const canRenameAnyVisibleBuilding = useMemo(
    () => isAdmin || visibleCampusBuildings.some(b => b.hasWriteAccess),
    [isAdmin, visibleCampusBuildings]
  );

  const contractorLegend = useMemo(() => {
    const counts = new Map<string, number>();
    visibleRoomsFlat.forEach(r => {
      if (!r.isVisible || r.roomType !== 'accommodation' || r.occupied <= 0) return;
      const label = (r.dominantContractor || r.dominantUnit || '').trim();
      if (!label) return;
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || naturalSortCompare(a[0], b[0]))
      .slice(0, 6)
      .map(([name, roomCount]) => ({
        name,
        roomCount,
        color: getContractorColorSpec(name).css,
      }));
  }, [visibleRoomsFlat]);

  const overdueSlaTotalCount = useMemo(
    () => visibleRoomsFlat.reduce((s, r) => s + (r.overdueSlaTicketCount || 0), 0),
    [visibleRoomsFlat]
  );

  const handleCaptureSnapshot = useCallback(async () => {
    const rawWebglUrl = viewportRef.current?.captureSnapshot();
    if (!rawWebglUrl) {
      toast.error('Không thể chụp ảnh mô hình 3D lúc này');
      return;
    }

    const modeLabels: Record<CampusColorMode, string> = {
      occupancy: 'Tỷ lệ Lấp đầy',
      gender: 'Phân loại Nam / Nữ',
      contractor: 'Theo Nhà thầu / Đơn vị',
      maintenance: 'Sự cố CSVC & Quá hạn SLA',
      tam_tru: 'Tình trạng Tạm trú',
      vacant_only: 'Phòng còn trống',
      overloaded_only: 'Phòng quá tải',
      unit_xray: unitXRayFilter ? `X-quang: ${unitXRayFilter.label}` : 'X-quang Đơn vị',
    };

    let legendItems: SnapshotLegendItem[] = [];
    if (viewLevel === 'room') {
      legendItems = [
        { label: 'Đang ở', color: '#3b82f6' },
        { label: 'Giường trống', color: '#10b981' },
        { label: 'Đang bảo trì', color: '#ef4444' },
        { label: 'Chờ check-out', color: '#f59e0b' },
      ];
    } else if (colorMode === 'gender') {
      legendItems = [
        { label: 'Phòng Nam', color: '#3b82f6' },
        { label: 'Phòng Nữ', color: '#ec4899' },
        { label: 'Hỗn hợp', color: '#f59e0b' },
        { label: 'Trống', color: '#64748b' },
      ];
    } else if (colorMode === 'contractor') {
      legendItems = [
        ...contractorLegend.map(c => ({ label: `${c.name} (${c.roomCount}P)`, color: c.color })),
        { label: 'Phòng trống', color: '#64748b' },
      ];
    } else if (colorMode === 'maintenance') {
      legendItems = [
        { label: 'Khẩn cấp / Quá hạn SLA / ≥2G', color: '#ef4444' },
        { label: 'Sự cố CSVC / 1G bảo trì', color: '#f97316' },
        { label: 'Ổn định', color: '#64748b' },
      ];
    } else if (colorMode === 'tam_tru') {
      legendItems = [
        { label: 'Đủ tạm trú', color: '#10b981' },
        { label: 'Thiếu <50%', color: '#f59e0b' },
        { label: 'Thiếu ≥50%', color: '#ef4444' },
        { label: 'Trống', color: '#64748b' },
      ];
    } else {
      legendItems = [
        { label: 'Phòng Nam', color: '#3b82f6' },
        { label: 'Phòng Nữ', color: '#ec4899' },
        { label: 'Hỗn hợp', color: '#f59e0b' },
        { label: 'Quá tải', color: '#f43f5e' },
        { label: 'Trống', color: '#64748b' },
      ];
    }

    const scopeTitle =
      viewLevel === 'room' && activeRoom
        ? `${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel}`
        : selectedKtxFilter === 'all'
          ? 'Toàn bộ Ký Túc Xá Phước Vĩnh Tây'
          : selectedKtxFilter;

    const totalOcc =
      viewLevel === 'room' && activeRoom
        ? activeRoom.occupied
        : visibleKtxNodes.reduce((s, n) => s + n.totalOccupied, 0);
    const totalCap =
      viewLevel === 'room' && activeRoom
        ? activeRoom.capacity
        : visibleKtxNodes.reduce((s, n) => s + n.totalCapacity, 0);
    const totalRooms =
      viewLevel === 'room' && activeRoom
        ? 1
        : visibleKtxNodes.reduce((s, n) => s + n.totalRooms, 0);
    const issueRooms = visibleRoomsFlat.filter(
      r => r.isVisible && (r.maintenanceBedCount > 0 || r.hasFacilityIssue)
    ).length;

    let finalDataUrl = rawWebglUrl;
    try {
      finalDataUrl = await composeExecutive3DSnapshot({
        webglDataUrl: rawWebglUrl,
        scopeTitle,
        modeLabel: viewLevel === 'room' ? 'Nội thất Phòng 3D' : modeLabels[colorMode],
        theme: sceneTheme,
        stats: {
          occupied: totalOcc,
          capacity: totalCap,
          vacant: Math.max(0, totalCap - totalOcc),
          fillRatePct: totalCap > 0 ? Math.round((totalOcc / totalCap) * 100) : 0,
          roomsCount: totalRooms,
          issueRoomsCount: issueRooms,
          overdueSlaCount: overdueSlaTotalCount,
        },
        legend: legendItems,
      });
    } catch {
      // Fallback to raw WebGL PNG if composition fails
    }

    const rawSlug =
      viewLevel === 'room' && activeRoom
        ? `${activeRoom.ktx}_${activeRoom.day}_${activeRoom.roomLabel}`
        : selectedKtxFilter === 'all'
          ? 'Toan_Khu_KTX'
          : selectedKtxFilter;
    const safeSlug = removeAccents(rawSlug).replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    const stamp = getVNDateString();
    const link = document.createElement('a');
    link.href = finalDataUrl;
    link.download = `KTX_BaoCao3D_${safeSlug}_${stamp}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Đã xuất Ảnh Báo Cáo 3D chuẩn trình chiếu (PNG)');
  }, [
    viewLevel,
    activeRoom,
    selectedKtxFilter,
    colorMode,
    unitXRayFilter,
    contractorLegend,
    sceneTheme,
    visibleKtxNodes,
    visibleRoomsFlat,
    overdueSlaTotalCount,
  ]);

  const handleLocateRoomOnCampus = useCallback(
    (room: CampusRoomNode) => {
      if (selectedKtxFilter !== 'all' && selectedKtxFilter !== room.ktx) {
        setSelectedKtxFilter('all');
      }
      const parentBldKey = `${room.ktx}||${room.day}`;
      setHiddenBuildingKeys(prev =>
        prev.includes(parentBldKey) ? prev.filter(k => k !== parentBldKey) : prev
      );
      setFocusedBuildingKey(null);
      setViewLevel('campus');
      setActiveRoomKey(null);
      setSelectedBed(null);
      setFocusedRoomKey(room.key);
      setSearchOpen(false);
      setSearchQuery('');
      window.setTimeout(() => {
        setFocusRoomReq(prev => ({ roomKey: room.key, seq: (prev?.seq || 0) + 1 }));
      }, 60);
    },
    [selectedKtxFilter]
  );

  const handleLocateWorkerIn3D = useCallback(
    (worker: Worker, room: CampusRoomNode | null) => {
      if (!room) {
        router.push(`/worker-management?view=${encodeURIComponent(worker.id)}`);
        return;
      }
      setSearchOpen(false);
      setSearchQuery('');
      if (viewLevel === 'room' && activeRoomKey === room.key) {
        const targetBed = activeRoomBeds.find(b => b.workerId === worker.id);
        if (targetBed) {
          setSelectedBed(targetBed);
          setFocusBedReq(prev => ({ bedId: targetBed.id, seq: (prev?.seq || 0) + 1 }));
        }
        return;
      }
      pendingFocusWorkerIdRef.current = worker.id;
      handleEnterRoom(room);
    },
    [router, viewLevel, activeRoomKey, activeRoomBeds, handleEnterRoom]
  );

  const handleFocusBed = useCallback((bed: RoomBedSlot) => {
    setSelectedBed(bed);
    setFocusBedReq(prev => ({ bedId: bed.id, seq: (prev?.seq || 0) + 1 }));
  }, []);

  const triggerCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPresetReq(prev => ({ preset, seq: (prev?.seq || 0) + 1 }));
  }, []);

  const triggerZoom = useCallback((factor: number) => {
    setZoomReq(prev => ({ factor, seq: (prev?.seq || 0) + 1 }));
  }, []);

  // Adjacent room navigation inside Room 3D view (only active accommodation rooms)
  const visibleAccommodationRooms = useMemo(
    () => visibleRoomsFlat.filter(r => r.roomType === 'accommodation' && r.isVisible),
    [visibleRoomsFlat]
  );

  const activeRoomIndex = useMemo(() => {
    if (!activeRoomKey) return -1;
    return visibleAccommodationRooms.findIndex(r => r.key === activeRoomKey);
  }, [activeRoomKey, visibleAccommodationRooms]);

  const handleStepRoom = useCallback(
    (dir: -1 | 1) => {
      if (visibleAccommodationRooms.length === 0 || activeRoomIndex < 0) return;
      const nextIdx =
        (activeRoomIndex + dir + visibleAccommodationRooms.length) %
        visibleAccommodationRooms.length;
      handleEnterRoom(visibleAccommodationRooms[nextIdx]);
    },
    [visibleAccommodationRooms, activeRoomIndex, handleEnterRoom]
  );

  // Aggregate summary stats + Operational Alert lists
  const campusTotals = useMemo(() => {
    const rooms = visibleKtxNodes.reduce((s, n) => s + n.totalRooms, 0);
    const inBlockFunctionalCount = visibleRoomsFlat.filter(
      r => r.isVisible && r.roomType === 'functional'
    ).length;
    const standaloneFunctionalCount = visibleKtxNodes.reduce(
      (s, n) =>
        s +
        n.functionalAreas.length +
        n.buildings.reduce((bs, b) => bs + b.functionalAreas.length, 0),
      0
    );
    const functionalCount = inBlockFunctionalCount + standaloneFunctionalCount;
    const hiddenCount = visibleRoomsFlat.filter(r => !r.isVisible).length;
    const activeAccRooms = visibleRoomsFlat.filter(
      r => r.roomType === 'accommodation' && r.isVisible
    );
    const occupied = visibleKtxNodes.reduce((s, n) => s + n.totalOccupied, 0);
    const capacity = visibleKtxNodes.reduce((s, n) => s + n.totalCapacity, 0);
    const vacant = Math.max(0, capacity - occupied);
    const overloaded = activeAccRooms.filter(r => r.occupied > r.capacity).length;
    const unregisteredTamTru = activeAccRooms.reduce((s, r) => s + r.unregisteredTamTruCount, 0);
    const maintenanceIssueRooms = visibleRoomsFlat.filter(
      r => r.isVisible && (r.maintenanceBedCount > 0 || r.hasFacilityIssue)
    ).length;
    const xrayMatchedRooms = unitXRayFilter
      ? activeAccRooms.filter(r => getRoomUnitMatchCount(r, unitXRayFilter) > 0).length
      : 0;
    return {
      rooms,
      functionalCount,
      inBlockFunctionalCount,
      hiddenCount,
      occupied,
      capacity,
      vacant,
      overloaded,
      unregisteredTamTru,
      maintenanceIssueRooms,
      xrayMatchedRooms,
    };
  }, [visibleKtxNodes, visibleRoomsFlat, unitXRayFilter]);

  const alertLists = useMemo(() => {
    const activeAcc = visibleRoomsFlat.filter(r => r.roomType === 'accommodation' && r.isVisible);
    const scopeRooms = assignedOnlyFilter ? activeAcc.filter(r => r.hasWriteAccess) : activeAcc;
    const scopeAllVisible = visibleRoomsFlat.filter(
      r => r.isVisible && (!assignedOnlyFilter || r.hasWriteAccess)
    );
    return {
      overloaded: scopeRooms.filter(r => r.occupied > r.capacity),
      mixed_gender: scopeRooms.filter(r => r.genderInfo.gender === 'mixed'),
      unregistered_tam_tru: scopeRooms.filter(r => r.unregisteredTamTruCount > 0),
      unassigned_bed: scopeRooms.filter(r => r.unassignedBedCount > 0),
      maintenance_issue: scopeAllVisible.filter(
        r => r.maintenanceBedCount > 0 || r.hasFacilityIssue
      ),
    };
  }, [visibleRoomsFlat, assignedOnlyFilter]);

  const handleCycleAlert = useCallback(
    (category: AlertCategory) => {
      const list = alertLists[category];
      if (!list || list.length === 0) return;
      const nextIdx =
        activeAlertCursor && activeAlertCursor.category === category
          ? (activeAlertCursor.index + 1) % list.length
          : 0;
      const targetRoom = list[nextIdx];
      setActiveAlertCursor({ category, index: nextIdx });

      if (category === 'unregistered_tam_tru') {
        setColorMode('tam_tru');
        setUnitXRayFilter(null);
      } else if (category === 'overloaded') {
        setColorMode('overloaded_only');
        setUnitXRayFilter(null);
      } else if (category === 'mixed_gender') {
        setColorMode('gender');
        setUnitXRayFilter(null);
      } else if (category === 'maintenance_issue') {
        setColorMode('maintenance');
        setUnitXRayFilter(null);
      }

      const parentBldKey = `${targetRoom.ktx}||${targetRoom.day}`;
      setHiddenBuildingKeys(prev =>
        prev.includes(parentBldKey) ? prev.filter(k => k !== parentBldKey) : prev
      );
      setSelectedLandmark(null);
      setFocusedBuildingKey(null);
      setFocusedRoomKey(targetRoom.key);
      window.setTimeout(() => {
        setFocusRoomReq(prev => ({ roomKey: targetRoom.key, seq: (prev?.seq || 0) + 1 }));
      }, 40);
    },
    [alertLists, activeAlertCursor]
  );

  const handleFocusBuilding = useCallback((building: CampusBuildingNode) => {
    setFocusedRoomKey(null);
    setSelectedLandmark(null);
    setCampusEquipmentRoomKey(null);
    setHiddenBuildingKeys(prev =>
      prev.includes(building.key) ? prev.filter(k => k !== building.key) : prev
    );
    setFocusedBuildingKey(building.key);
    setFocusBuildingReq(prev => ({ buildingKey: building.key, seq: (prev?.seq || 0) + 1 }));
  }, []);

  const handleClearBuildingFocus = useCallback(() => {
    setFocusedBuildingKey(null);
    setSelectedLandmark(null);
    setCameraPresetReq(prev => ({ preset: 'overview', seq: (prev?.seq || 0) + 1 }));
  }, []);

  const handleApplyPhasePreset = useCallback(
    (preset: 'all' | 'phase1' | 'phase2') => {
      setFocusedRoomKey(null);
      setFocusedBuildingKey(null);
      setSelectedLandmark(null);
      setCampusEquipmentRoomKey(null);
      if (preset === 'all') {
        setHiddenBuildingKeys([]);
        setCameraPresetReq(prev => ({ preset: 'overview', seq: (prev?.seq || 0) + 1 }));
        return;
      }
      const keepSet = new Set(preset === 'phase1' ? phaseSplit.phase1 : phaseSplit.phase2);
      setHiddenBuildingKeys(
        visibleCampusBuildings.filter(b => !keepSet.has(b.key)).map(b => b.key)
      );
      toast.info(
        preset === 'phase1'
          ? 'Phân kỳ GĐ 1: Đang mở Dãy 1–3 (ẩn Dãy 4–6)'
          : 'Phân kỳ GĐ 2: Đang mở Dãy 4–6 (ẩn Dãy 1–3)'
      );
    },
    [phaseSplit, visibleCampusBuildings]
  );

  const handleToggleBuildingVisibility = useCallback((building: CampusBuildingNode) => {
    setHiddenBuildingKeys(prev => {
      const exists = prev.includes(building.key);
      if (exists) {
        return prev.filter(k => k !== building.key);
      }
      setFocusedBuildingKey(curr => (curr === building.key ? null : curr));
      return [...prev, building.key];
    });
  }, []);

  const handleIsolateBuilding = useCallback(
    (building: CampusBuildingNode) => {
      if (visibleCampusBuildings.length <= 1) return;
      const alreadyIsolated = visibleCampusBuildings.every(
        b => b.key === building.key || hiddenBuildingSet.has(b.key)
      );
      if (alreadyIsolated) {
        setHiddenBuildingKeys([]);
      } else {
        setHiddenBuildingKeys(
          visibleCampusBuildings.filter(b => b.key !== building.key).map(b => b.key)
        );
      }
      setFocusedRoomKey(null);
      setSelectedLandmark(null);
      setFocusedBuildingKey(building.key);
      setFocusBuildingReq(prev => ({ buildingKey: building.key, seq: (prev?.seq || 0) + 1 }));
    },
    [visibleCampusBuildings, hiddenBuildingSet]
  );

  const handleShowAllBuildings = useCallback(() => {
    setHiddenBuildingKeys([]);
  }, []);

  const handleSelectBuildingSignboard = useCallback(
    (building: CampusBuildingNode) => {
      handleFocusBuilding(building);
    },
    [handleFocusBuilding]
  );

  const roomBedStats = useMemo(() => {
    let occupied = 0;
    let empty = 0;
    let maintenance = 0;
    let checkoutPending = 0;
    activeRoomBeds.forEach(b => {
      if (b.status === 'occupied') occupied++;
      else if (b.status === 'maintenance') maintenance++;
      else if (b.status === 'checkout_pending') checkoutPending++;
      else empty++;
    });
    return { occupied, empty, maintenance, checkoutPending };
  }, [activeRoomBeds]);

  const handleXRaySelectChange = (rawVal: string) => {
    if (!rawVal) {
      setUnitXRayFilter(null);
      if (colorMode === 'unit_xray') setColorMode('occupancy');
      return;
    }
    const [type, ...rest] = rawVal.split('::');
    const value = rest.join('::');
    if (type === 'platoon') {
      const opt = xrayOptions.platoons.find(o => o.value === value);
      if (opt) {
        setUnitXRayFilter({ type: 'platoon', value: opt.value, label: opt.label });
        setColorMode('unit_xray');
      }
    } else if (type === 'unit') {
      const opt = xrayOptions.units.find(o => o.value === value);
      if (opt) {
        setUnitXRayFilter({ type: 'unit', value: opt.value, label: opt.label });
        setColorMode('unit_xray');
      }
    }
  };

  const isLoading = workersLoading || metaLoading;
  const isExecutive = sceneTheme === 'executive';
  const isLight = sceneTheme === 'light';

  // Crisp theme-adaptive HUD surfaces (Two-Tone Executive: Deep Pine dark HUD framing bright daylight 3D model)
  const hudCard = isExecutive
    ? 'bg-[#0E1F1C]/95 border-[#295048] text-[#F0F7F5] shadow-2xl'
    : isLight
      ? 'bg-white/95 border-slate-300 text-slate-900 shadow-lg'
      : 'bg-[#0f172a]/94 border-slate-700/80 text-slate-100 shadow-2xl';
  const hudMuted = isExecutive
    ? 'text-[#82A39A]'
    : isLight
      ? 'text-slate-600'
      : 'text-slate-400';
  const hudSubtleBtn = isExecutive
    ? 'bg-[#152B27] hover:bg-[#1B3631] border-[#295048] text-[#C4DAD4]'
    : isLight
      ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
      : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200';
  const hudSelect = isExecutive
    ? 'bg-[#152B27] border-[#295048] text-[#F0F7F5]'
    : isLight
      ? 'bg-slate-50 border-slate-300 text-slate-900'
      : 'bg-slate-900 border-slate-700 text-slate-100';
  const hudDivider = isExecutive
    ? 'border-[#1F3D37]'
    : isLight
      ? 'border-slate-200'
      : 'border-slate-800';

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${
        isFullscreen ? 'h-screen' : 'h-[calc(100vh-3.5rem)] lg:h-screen'
      } overflow-hidden ${isExecutive ? 'bg-[#e2ece8]' : isLight ? 'bg-[#dbe7f5]' : 'bg-[#0b1220]'}`}
    >
      {/* ── Dedicated Isolated 3D WebGL Viewport (100% Unobstructed Center) ── */}
      {isLoading ? (
        <div
          className={`w-full h-full flex flex-col items-center justify-center gap-3 ${
            isExecutive ? 'text-[#0D1E1B]' : isLight ? 'text-slate-700' : 'text-slate-300'
          }`}
        >
          <Loader2 size={28} className={`animate-spin ${isExecutive ? 'text-[#0D6E5C]' : 'text-blue-500'}`} />
          <p className="text-sm font-semibold">Đang tải dữ liệu Ký Túc Xá cho bản đồ 3D...</p>
          <p className={`text-xs ${isExecutive ? 'text-[#536B65]' : hudMuted}`}>Đồng bộ trực tiếp với Cơ sở vật chất & Danh sách công nhân</p>
        </div>
      ) : allKtxNodes.length === 0 && blueprintConfig.mode !== 'vincons' ? (
        <div
          className={`w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center ${
            isExecutive ? 'text-[#0D1E1B]' : isLight ? 'text-slate-700' : 'text-slate-300'
          }`}
        >
          <Box size={32} className={isExecutive ? 'text-[#536B65]' : 'text-slate-500'} />
          <p className="text-sm font-semibold">Chưa có dữ liệu phòng để dựng bản đồ 3D</p>
          <p className={`text-xs max-w-md ${isExecutive ? 'text-[#536B65]' : hudMuted}`}>
            Hệ thống cần ít nhất một Khu KTX / phòng ở trong Cơ sở vật chất hoặc danh sách Công nhân để dựng sa bàn.
          </p>
        </div>
      ) : (
        <Ktx3DViewport
          ref={viewportRef}
          viewLevel={viewLevel}
          sceneTheme={sceneTheme}
          campusScopeKey={`${selectedKtxFilter}|${blueprintConfig.mode}`}
          navMode={navMode}
          blueprintConfig={blueprintConfig}
          ktxNodes={visibleKtxNodes}
          ktxZones={ktxZones}
          colorMode={colorMode}
          unitXRayFilter={unitXRayFilter}
          assignedOnlyFilter={assignedOnlyFilter}
          focusedRoomKey={focusedRoomKey}
          focusedBuildingKey={focusedBuildingKey}
          swapSourceRoomKey={swapSourceRoomKey}
          hiddenBuildingKeys={hiddenBuildingKeys}
          activeFloorFilter={activeFloorFilter}
          hideRoofs={hideRoofs}
          showRoofLabels={showRoofLabels}
          showFunctionalRooms={showFunctionalRooms}
          showHiddenRooms={showHiddenRooms}
          activeRoom={activeRoom}
          activeRoomBeds={activeRoomBeds}
          selectedBedId={selectedBed?.id || null}
          bedTierFilter={bedTierFilter}
          showBedNames={showBedNames}
          cameraPresetRequest={cameraPresetReq}
          focusRoomRequest={focusRoomReq}
          focusBuildingRequest={focusBuildingReq}
          focusLandmarkRequest={focusLandmarkReq}
          focusBedRequest={focusBedReq}
          zoomRequest={zoomReq}
          onSelectRoom={handleViewportSelectRoom}
          onSelectBuilding={handleSelectBuildingSignboard}
          onSelectLandmark={handleSelectLandmarkOnCampus}
          onSelectEquipment={handleSelectEquipmentInRoom}
          onLandmarksReady={handleLandmarksReady}
          onSelectBed={setSelectedBed}
          onHoverChange={setHoverInfo}
          onCompassHeadingChange={setCompassHeading}
        />
      )}

      {/* ── Top Bar Overlay (Top-Left Breadcrumb + Operational Controls + Popovers) ── */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex items-start justify-between gap-3">
        <div className="pointer-events-auto flex flex-col gap-2 max-w-[min(94vw,820px)]">
          {/* Primary Header Strip */}
          <div className={`flex flex-wrap items-center gap-2 rounded-2xl border px-3 py-2 ${hudCard}`}>
            {viewLevel === 'room' ? (
              <button
                type="button"
                onClick={handleBackToCampus}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-colors"
              >
                <ArrowLeft size={14} />
                <span>Sa bàn</span>
              </button>
            ) : (
              <span className="w-8 h-8 rounded-xl bg-blue-500/20 border border-blue-400/35 text-blue-500 flex items-center justify-center shrink-0">
                <Box size={16} />
              </span>
            )}

            <div className="min-w-0 flex-1 pr-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm font-bold tracking-tight truncate">
                  {viewLevel === 'campus'
                    ? selectedKtxFilter === 'all'
                      ? 'Bản Đồ 3D Toàn Hệ Thống KTX'
                      : `Bản Đồ 3D · ${selectedKtxFilter}`
                    : activeRoom
                      ? `${activeRoom.ktx} · ${activeRoom.day} · ${activeRoom.roomLabel}`
                      : 'Chi Tiết Phòng 3D'}
                </h1>

                {viewLevel === 'campus' && ktxSwitcherOptions.length > 0 && (
                  <select
                    value={selectedKtxFilter}
                    onChange={e => handleSwitchCampus3D(e.target.value)}
                    aria-label="Chuyển khu KTX trên bản đồ 3D"
                    className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold cursor-pointer focus:outline-none ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-800 hover:border-blue-400'
                        : 'bg-slate-900/80 border-slate-700 text-slate-100 hover:border-blue-500'
                    }`}
                  >
                    <option value="all">Tất cả KTX ({ktxSwitcherOptions.length})</option>
                    {ktxSwitcherOptions.map(k => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                )}

                {viewLevel === 'campus' && maxVisibleFloors > 1 && (
                  <div
                    className={`inline-flex items-center rounded-lg border p-0.5 text-[10px] font-bold ${
                      isLight
                        ? 'bg-slate-100/90 border-slate-300 text-slate-700'
                        : 'bg-slate-900/75 border-slate-700 text-slate-300'
                    }`}
                    title="Cắt lớp mặt bằng theo tầng"
                  >
                    <button
                      type="button"
                      onClick={() => setActiveFloorFilter(null)}
                      className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors ${
                        activeFloorFilter === null
                          ? 'bg-blue-600 text-white'
                          : 'hover:text-blue-400'
                      }`}
                    >
                      Toàn tòa
                    </button>
                    {Array.from({ length: maxVisibleFloors }, (_, idx) => idx + 1).map(floor => (
                      <button
                        key={floor}
                        type="button"
                        onClick={() => setActiveFloorFilter(floor)}
                        className={`px-1.5 py-0.5 rounded-md cursor-pointer transition-colors ${
                          activeFloorFilter === floor
                            ? 'bg-blue-600 text-white'
                            : 'hover:text-blue-400'
                        }`}
                      >
                        T{floor}
                      </button>
                    ))}
                  </div>
                )}

                {viewLevel === 'room' && activeRoom?.customName && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-400 truncate max-w-[160px]">
                    {activeRoom.customName}
                  </span>
                )}

                {viewLevel === 'room' && activeRoom && activeRoom.unitNames.length > 0 && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-sky-400 truncate max-w-[180px]">
                    ĐV: {activeRoom.unitNames.join(', ')}
                  </span>
                )}

                {viewLevel === 'room' && activeRoom?.hasWriteAccess ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditModeUnlocked(prev => {
                        const next = !prev;
                        toast.info(
                          next
                            ? 'Đã mở khóa Vận hành giường 3D cho phòng này'
                            : 'Đã khóa về chế độ Chỉ xem an toàn'
                        );
                        return next;
                      });
                    }}
                    title={
                      editModeUnlocked
                        ? 'Đang bật chế độ Vận hành · Bấm để khóa về Chỉ xem'
                        : 'Đang khóa Chỉ xem · Bấm để mở khóa thao tác giường trực tiếp'
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold transition-colors ${
                      editModeUnlocked
                        ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-500'
                        : 'bg-amber-500/15 border-amber-500/35 text-amber-500 hover:bg-amber-500/25'
                    }`}
                  >
                    {editModeUnlocked ? <Unlock size={10} /> : <Lock size={10} />}
                    <span>{editModeUnlocked ? 'Vận hành' : 'Chỉ xem'}</span>
                  </button>
                ) : viewLevel === 'room' ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-[10px] font-bold text-amber-500">
                    <Eye size={10} />
                    Chỉ xem
                  </span>
                ) : null}
              </div>

              <p className={`text-[11px] font-tabular mt-0.5 ${hudMuted}`}>
                {viewLevel === 'campus' ? (
                  hiddenVisibleBuildingsCount > 0 ? (
                    <>
                      Đang mở{' '}
                      <strong className="text-sky-500">
                        {openCampusTotals.openCount}/{openCampusTotals.totalCount} dãy
                      </strong>{' '}
                      ({openCampusTotals.rooms}P):{' '}
                      <strong className={isLight ? 'text-slate-900' : 'text-slate-200'}>
                        {openCampusTotals.occupied.toLocaleString('vi-VN')}/
                        {openCampusTotals.capacity.toLocaleString('vi-VN')}
                      </strong>{' '}
                      chỗ ({openCampusTotals.fillPct}%) · Trống{' '}
                      {openCampusTotals.vacant.toLocaleString('vi-VN')} · Toàn khu:{' '}
                      {campusTotals.occupied.toLocaleString('vi-VN')}/
                      {campusTotals.capacity.toLocaleString('vi-VN')}
                    </>
                  ) : (
                    <>
                      {campusTotals.rooms} phòng ở
                      {campusTotals.functionalCount > 0
                        ? ` · ${campusTotals.functionalCount} chức năng`
                        : ''}
                      {campusTotals.hiddenCount > 0 ? ` · ${campusTotals.hiddenCount} đang ẩn` : ''} ·{' '}
                      <strong className={isLight ? 'text-slate-900' : 'text-slate-200'}>
                        {campusTotals.occupied.toLocaleString('vi-VN')}/
                        {campusTotals.capacity.toLocaleString('vi-VN')}
                      </strong>{' '}
                      chỗ · Trống {campusTotals.vacant.toLocaleString('vi-VN')}
                      {campusTotals.overloaded > 0 ? ` · Quá tải ${campusTotals.overloaded}` : ''}
                      {colorMode === 'tam_tru'
                        ? ` · Thiếu tạm trú ${campusTotals.unregisteredTamTru.toLocaleString('vi-VN')} người`
                        : ''}
                      {colorMode === 'maintenance'
                        ? ` · Sự cố ${campusTotals.maintenanceIssueRooms}P${overdueSlaTotalCount > 0 ? ` (${overdueSlaTotalCount} quá SLA)` : ''}`
                        : ''}
                      {colorMode === 'contractor'
                        ? ` · ${contractorLegend.length} nhóm nhà thầu chính`
                        : ''}
                      {colorMode === 'unit_xray' && unitXRayFilter
                        ? ` · Khớp ${campusTotals.xrayMatchedRooms} phòng (${unitXRayFilter.label})`
                        : ''}
                    </>
                  )
                ) : (
                  <>
                    {bedsLoading
                      ? 'Đang đồng bộ danh sách giường...'
                      : `${roomBedStats.occupied} đang ở · ${roomBedStats.empty} trống${
                          roomBedStats.maintenance > 0 ? ` · ${roomBedStats.maintenance} sửa chữa` : ''
                        }${
                          roomBedStats.checkoutPending > 0
                            ? ` · ${roomBedStats.checkoutPending} chờ ra`
                            : ''
                        }`}
                  </>
                )}
              </p>
            </div>

            {/* Quick Action Icons */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(prev => {
                    const next = !prev;
                    if (next) {
                      setResidentsPanelOpen(false);
                      setEquipmentPanelOpen(false);
                      window.setTimeout(() => searchInputRef.current?.focus(), 20);
                    }
                    return next;
                  });
                }}
                title="Tìm nhanh công nhân hoặc phòng (Phím /)"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                  searchOpen ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                }`}
              >
                <Search size={13} />
                <span className="hidden sm:inline">Tìm nhanh</span>
              </button>

              {viewLevel === 'campus' && canRenameAnyVisibleBuilding && (
                <>
                  <button
                    type="button"
                    onClick={handleToggleArrangeMode}
                    title="Bật chế độ Hoán đổi 3D: bấm lần lượt 2 phòng trên mô hình để đổi vị trí ngay"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      arrangeMode
                        ? 'bg-amber-600 border-amber-500 text-white'
                        : isLight
                          ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                          : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                    }`}
                  >
                    <ArrowLeftRight size={13} />
                    <span>{arrangeMode ? 'Đang sắp xếp' : 'Sắp xếp 3D'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (arrangeMode) {
                        setArrangeMode(false);
                        setSwapSourceRoomKey(null);
                        setHideRoofs(preArrangeHideRoofsRef.current);
                      }
                      setLabelManagerOpen(prev => !prev);
                      setSearchOpen(false);
                      setBlueprintEditorOpen(false);
                    }}
                    title="Chỉnh bố cục 3D: sắp xếp thứ tự phòng, đảo chiều dãy, di chuyển & xoay Dãy/Nhà ăn, đặt tên"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      labelManagerOpen ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                    }`}
                  >
                    <SlidersHorizontal size={13} />
                    <span className="hidden md:inline">Chỉnh bố cục</span>
                  </button>
                </>
              )}

              {viewLevel === 'room' && (
                <>
                  {activeRoom?.hasWriteAccess && (
                    <button
                      type="button"
                      onClick={() => {
                        setRoomLabelPanelOpen(prev => !prev);
                        setResidentsPanelOpen(false);
                        setEquipmentPanelOpen(false);
                        setSearchOpen(false);
                      }}
                      title="Đặt tên phòng, tên dãy và phân loại màu Phòng Nam / Phòng Nữ"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                        roomLabelPanelOpen
                          ? 'bg-amber-600 border-amber-500 text-white'
                          : isLight
                            ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                            : 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                      }`}
                    >
                      <Pencil size={13} />
                      <span>Đặt tên</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setResidentsPanelOpen(prev => !prev);
                      setEquipmentPanelOpen(false);
                      setRoomLabelPanelOpen(false);
                      setSearchOpen(false);
                    }}
                    title="Xem danh sách giường & cư dân trong phòng"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold font-tabular transition-colors ${
                      residentsPanelOpen ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                    }`}
                  >
                    <Users size={13} />
                    <span>
                      {roomBedStats.occupied}/{activeRoomBeds.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEquipmentPanelOpen(prev => !prev);
                      setResidentsPanelOpen(false);
                      setRoomLabelPanelOpen(false);
                      setSearchOpen(false);
                    }}
                    title="Xem danh sách thiết bị cơ sở vật chất của phòng"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                      equipmentPanelOpen ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                    }`}
                  >
                    <Wrench size={13} />
                    <span className="hidden sm:inline">Thiết bị</span>
                  </button>

                  {activeRoom?.hasWriteAccess && activeRoom.facility?.id && (
                    <>
                      <button
                        type="button"
                        disabled={roomStatusBusy}
                        onClick={() => handleToggleRoomTypeIn3D(activeRoom)}
                        title="Chuyển phòng này thành Phòng chức năng (không tính giường công nhân)"
                        className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-xs font-semibold transition-colors disabled:opacity-50 ${hudSubtleBtn}`}
                      >
                        <Building2 size={13} className="text-violet-400" />
                        <span className="hidden md:inline">Chức năng</span>
                      </button>

                      <button
                        type="button"
                        disabled={roomStatusBusy}
                        onClick={() => handleToggleRoomVisibilityIn3D(activeRoom)}
                        title="Ẩn phòng này khỏi sơ đồ hoạt động & báo cáo sức chứa"
                        className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-xs font-semibold transition-colors disabled:opacity-50 ${hudSubtleBtn}`}
                      >
                        <EyeOff size={13} />
                        <span className="hidden md:inline">Ẩn phòng</span>
                      </button>
                    </>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={refreshing}
                title="Đồng bộ dữ liệu 3D mới nhất"
                className={`p-1.5 rounded-xl border transition-colors ${hudSubtleBtn}`}
                aria-label="Làm mới dữ liệu 3D"
              >
                <RefreshCw size={14} className={refreshing ? 'animate-spin text-blue-500' : ''} />
              </button>

              <button
                type="button"
                onClick={handleCopyDeepLink}
                title="Sao chép đường dẫn 3D hiện tại để chia sẻ nhanh"
                className={`p-1.5 rounded-xl border transition-colors ${hudSubtleBtn}`}
                aria-label="Sao chép đường dẫn 3D"
              >
                <Link2 size={14} />
              </button>

              <button
                type="button"
                onClick={handleCaptureSnapshot}
                title="Chụp ảnh mô hình 3D sắc nét (PNG)"
                className={`p-1.5 rounded-xl border transition-colors ${hudSubtleBtn}`}
                aria-label="Chụp ảnh 3D"
              >
                <Camera size={14} />
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextApp: ThemeMode =
                    sceneTheme === 'dark' ? 'light' : sceneTheme === 'light' ? 'executive' : 'midnight';
                  applyTheme(nextApp);
                }}
                title={
                  sceneTheme === 'dark'
                    ? 'Đang bật: Tối (Midnight) · bấm chuyển Sáng'
                    : sceneTheme === 'light'
                      ? 'Đang bật: Sáng (Light) · bấm chuyển Hai Tông (Executive)'
                      : 'Đang bật: Hai Tông (Executive) · bấm chuyển Tối'
                }
                className={`p-1.5 rounded-xl border transition-colors ${hudSubtleBtn}`}
                aria-label="Đổi giao diện 3D (Tối / Sáng / Hai Tông)"
              >
                {sceneTheme === 'dark' ? (
                  <Moon size={14} />
                ) : sceneTheme === 'light' ? (
                  <Sun size={14} />
                ) : (
                  <PanelLeft size={14} />
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleFullscreen}
                title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình (Trình chiếu phòng trực ban)'}
                className={`hidden sm:inline-flex p-1.5 rounded-xl border transition-colors ${hudSubtleBtn}`}
                aria-label="Toàn màn hình"
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>
          </div>

          {/* ── Direct 3D Click-to-Swap Instruction Banner ── */}
          {viewLevel === 'campus' && arrangeMode && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs shadow-lg ${
                isLight
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-[#1c1917] border-amber-500/60 text-amber-100'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <ArrowLeftRight size={14} className="text-amber-500 shrink-0" />
                <span className="truncate">
                  {swapSourceRoom ? (
                    <>
                      Đang chọn <strong>{swapSourceRoom.day} · {swapSourceRoom.roomRaw}</strong> — bấm phòng khác cùng dãy để đổi chỗ (ESC để bỏ chọn)
                    </>
                  ) : (
                    <>
                      <strong>Chế độ Sắp xếp 3D:</strong> Bấm chọn phòng thứ 1 cần đổi vị trí ngay trên sơ đồ
                    </>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {swapSourceRoom && (
                  <button
                    type="button"
                    onClick={() => setSwapSourceRoomKey(null)}
                    className={`px-2 py-0.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${hudSubtleBtn}`}
                  >
                    Bỏ chọn
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleToggleArrangeMode}
                  className="px-2.5 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold cursor-pointer"
                >
                  Xong
                </button>
              </div>
            </div>
          )}

          {/* ── Unified Chỉnh bố cục 3D Studio Panel (Room Order + Direction + Move/Rotate + Naming) ── */}
          {viewLevel === 'campus' && labelManagerOpen && canRenameAnyVisibleBuilding && (
            <Ktx3DLabelManagerPanel
              buildings={visibleCampusBuildings}
              initialTab="positions"
              initialBuildingKey={focusedBuildingKey}
              roomGenderMap={roomGenderMap}
              hasCustomOrderForBuilding={(k, d) => {
                const list = roomOrderMap[makeBuildingOrderKey(k, d)];
                return Array.isArray(list) && list.length > 0;
              }}
              getBuildingDirection={getBuildingDirection}
              onToggleBuildingDirection={handleToggleBuildingDirection}
              campusLayoutNode={
                isAdmin ? (
                  <BlueprintEditorPanel
                    embedded
                    config={blueprintConfig}
                    allKtxNodes={selectedKtxFilter === 'all' ? allKtxNodes : visibleKtxNodes}
                    isLight={isLight}
                    saving={savingBlueprint}
                    getBuiltBuildingPositions={() => viewportRef.current?.getBuiltBuildingPositions() || {}}
                    getBuiltFunctionalZonePositions={() =>
                      viewportRef.current?.getBuiltFunctionalZonePositions() || {}
                    }
                    onChange={setBlueprintConfig}
                    onSave={handleSaveBlueprint}
                    onResetAuto={handleResetBlueprintAuto}
                    onClose={() => setLabelManagerOpen(false)}
                    onFocusBuilding={buildingKey =>
                      setFocusBuildingReq(prev => ({ buildingKey, seq: (prev?.seq || 0) + 1 }))
                    }
                    onFocusLandmark={handleJumpToLandmark}
                    onToggleBuildingDirection={handleToggleBuildingDirection}
                  />
                ) : undefined
              }
              isLight={isLight}
              hudCard={hudCard}
              hudMuted={hudMuted}
              hudSubtleBtn={hudSubtleBtn}
              labelSaving={labelSaving}
              roomStatusBusy={roomStatusBusy}
              orderSaving={orderSaving}
              onSaveBuildingName={handleSaveBuildingCustomName}
              onSaveRoomName={handleSaveRoomCustomName}
              onChangeRoomGender={handleQuickChangeRoomGender}
              onReorderBuildingRooms={handleReorderBuildingRoomsIn3D}
              onMoveFunctionalFirst={handleMoveFunctionalFirstIn3D}
              onResetBuildingOrder={handleResetBuildingOrderIn3D}
              onFocusBuilding={bld => handleFocusBuilding(bld)}
              onClose={() => setLabelManagerOpen(false)}
            />
          )}

          {/* ── Top-Bar Inline Naming & Male/Female Panel (Room Interior View) ── */}
          {viewLevel === 'room' && roomLabelPanelOpen && activeRoom && activeRoom.hasWriteAccess && (
            <div className={`rounded-2xl border p-3 text-xs space-y-2.5 max-w-xl shadow-xl ${hudCard}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-amber-500 inline-flex items-center gap-1.5">
                  <Pencil size={13} />
                  <span>
                    Đặt tên &amp; Màu phòng · {activeRoom.day} {activeRoom.roomLabel}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setRoomLabelPanelOpen(false)}
                  className={`p-1 rounded-lg ${hudMuted} hover:text-blue-500 cursor-pointer`}
                >
                  <X size={13} />
                </button>
              </div>

              {/* Male/Female toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`font-semibold ${hudMuted}`}>Phân loại màu phòng 3D:</span>
                <div className="inline-flex items-center gap-1">
                  {(
                    [
                      { id: 'male', label: '♂ Phòng Nam', cls: 'bg-blue-600 border-blue-500 text-white' },
                      { id: 'female', label: '♀ Phòng Nữ', cls: 'bg-pink-600 border-pink-500 text-white' },
                      { id: 'auto', label: 'Tự động', cls: 'bg-slate-600 border-slate-500 text-white' },
                    ] as const
                  ).map(opt => {
                    const currentG =
                      roomGenderMap[`${activeRoom.ktx}||${activeRoom.day}||${activeRoom.roomRaw}`] ||
                      roomGenderMap[`${activeRoom.ktx}||${activeRoom.day}||${activeRoom.roomNorm}`] ||
                      'auto';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={roomStatusBusy}
                        onClick={() => void handleQuickChangeRoomGender(activeRoom, opt.id)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                          currentG === opt.id ? opt.cls : hudSubtleBtn
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Rename Room */}
              <div className="flex items-center gap-1.5">
                <span className={`text-[11px] font-semibold w-20 shrink-0 ${hudMuted}`}>
                  Tên {activeRoom.roomLabel}:
                </span>
                <input
                  type="text"
                  maxLength={48}
                  value={roomLabelDraft}
                  onChange={e => setRoomLabelDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveRoomCustomName(activeRoom, roomLabelDraft);
                    }
                  }}
                  placeholder="VD: Đội Cốp pha A, Tổ Cơ điện..."
                  className={`flex-1 min-w-0 rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none focus:border-blue-500 ${
                    isLight
                      ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                      : 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-400'
                  }`}
                />
                <button
                  type="button"
                  disabled={labelSaving}
                  onClick={() => void handleSaveRoomCustomName(activeRoom, roomLabelDraft)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Check size={12} />
                  <span>Lưu</span>
                </button>
                {activeRoom.customName && (
                  <button
                    type="button"
                    disabled={labelSaving}
                    onClick={() => {
                      setRoomLabelDraft('');
                      void handleSaveRoomCustomName(activeRoom, '');
                    }}
                    className={`p-1.5 rounded-lg border text-rose-400 hover:bg-rose-500/15 cursor-pointer shrink-0 ${hudSubtleBtn}`}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>

              {/* Rename Entire Row */}
              <div className="flex items-center gap-1.5">
                <span className={`text-[11px] font-semibold w-20 shrink-0 ${hudMuted}`}>
                  Cả {activeRoom.day}:
                </span>
                <input
                  type="text"
                  maxLength={48}
                  value={roomRowLabelDraft}
                  onChange={e => setRoomRowLabelDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveBuildingCustomName(
                        activeRoom.ktx,
                        activeRoom.day,
                        roomRowLabelDraft
                      );
                    }
                  }}
                  placeholder="VD: Nhà thầu Vincons, Khu Công nhân Nữ..."
                  className={`flex-1 min-w-0 rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500 ${
                    isLight
                      ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                      : 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-400'
                  }`}
                />
                <button
                  type="button"
                  disabled={labelSaving}
                  onClick={() =>
                    void handleSaveBuildingCustomName(
                      activeRoom.ktx,
                      activeRoom.day,
                      roomRowLabelDraft
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Check size={12} />
                  <span>Lưu</span>
                </button>
                {customLabels.buildings[makeBuildingLabelKey(activeRoom.ktx, activeRoom.day)] && (
                  <button
                    type="button"
                    disabled={labelSaving}
                    onClick={() => {
                      setRoomRowLabelDraft('');
                      void handleSaveBuildingCustomName(activeRoom.ktx, activeRoom.day, '');
                    }}
                    className={`p-1.5 rounded-lg border text-rose-400 hover:bg-rose-500/15 cursor-pointer shrink-0 ${hudSubtleBtn}`}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ── Compact Operational Alert Bar (Campus view only, when anomalies exist) ── */}
          {viewLevel === 'campus' &&
            (alertLists.overloaded.length > 0 ||
              alertLists.mixed_gender.length > 0 ||
              alertLists.unregistered_tam_tru.length > 0 ||
              alertLists.unassigned_bed.length > 0 ||
              alertLists.maintenance_issue.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {alertLists.overloaded.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleCycleAlert('overloaded')}
                    title="Bấm liên tiếp để bay camera đến từng phòng quá tải"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold font-tabular transition-colors ${
                      activeAlertCursor?.category === 'overloaded'
                        ? 'bg-rose-600 border-rose-500 text-white'
                        : isLight
                          ? 'bg-rose-50/95 border-rose-300 text-rose-700 hover:bg-rose-100'
                          : 'bg-rose-950/90 border-rose-500/45 text-rose-300 hover:bg-rose-900/80'
                    }`}
                  >
                    <AlertTriangle size={11} />
                    <span>Quá tải: {alertLists.overloaded.length}P</span>
                  </button>
                )}

                {alertLists.mixed_gender.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleCycleAlert('mixed_gender')}
                    title="Bấm liên tiếp để bay camera đến từng phòng có Nam/Nữ ở lẫn"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold font-tabular transition-colors ${
                      activeAlertCursor?.category === 'mixed_gender'
                        ? 'bg-amber-600 border-amber-500 text-white'
                        : isLight
                          ? 'bg-amber-50/95 border-amber-300 text-amber-800 hover:bg-amber-100'
                          : 'bg-amber-950/90 border-amber-500/45 text-amber-300 hover:bg-amber-900/80'
                    }`}
                  >
                    <AlertTriangle size={11} />
                    <span>Nam/Nữ lẫn: {alertLists.mixed_gender.length}P</span>
                  </button>
                )}

                {alertLists.unregistered_tam_tru.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleCycleAlert('unregistered_tam_tru')}
                    title="Bấm liên tiếp để bay camera đến từng phòng có người chưa đăng ký tạm trú"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold font-tabular transition-colors ${
                      activeAlertCursor?.category === 'unregistered_tam_tru'
                        ? 'bg-orange-600 border-orange-500 text-white'
                        : isLight
                          ? 'bg-orange-50/95 border-orange-300 text-orange-800 hover:bg-orange-100'
                          : 'bg-orange-950/90 border-orange-500/45 text-orange-300 hover:bg-orange-900/80'
                    }`}
                  >
                    <ShieldCheck size={11} />
                    <span>Thiếu tạm trú: {alertLists.unregistered_tam_tru.length}P</span>
                  </button>
                )}

                {alertLists.unassigned_bed.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleCycleAlert('unassigned_bed')}
                    title="Bấm liên tiếp để bay camera đến từng phòng có người chưa gắn mã giường"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold font-tabular transition-colors ${
                      activeAlertCursor?.category === 'unassigned_bed'
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : isLight
                          ? 'bg-sky-50/95 border-sky-300 text-sky-800 hover:bg-sky-100'
                          : 'bg-sky-950/90 border-sky-500/45 text-sky-300 hover:bg-sky-900/80'
                    }`}
                  >
                    <BedDouble size={11} />
                    <span>Chưa xếp giường: {alertLists.unassigned_bed.length}P</span>
                  </button>
                )}

                {alertLists.maintenance_issue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleCycleAlert('maintenance_issue')}
                    title="Bấm liên tiếp để bay camera đến từng phòng có sự cố CSVC hoặc giường bảo trì"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] font-bold font-tabular transition-colors ${
                      activeAlertCursor?.category === 'maintenance_issue'
                        ? 'bg-orange-600 border-orange-500 text-white'
                        : isLight
                          ? 'bg-orange-50/95 border-orange-300 text-orange-800 hover:bg-orange-100'
                          : 'bg-orange-950/90 border-orange-500/45 text-orange-300 hover:bg-orange-900/80'
                    }`}
                  >
                    <Wrench size={11} />
                    <span>Sự cố CSVC: {alertLists.maintenance_issue.length}P</span>
                  </button>
                )}
              </div>
            )}

          {/* ── Active Room Maintenance / Issue Banner (Room 3D view only) ── */}
          {viewLevel === 'room' &&
            activeRoom &&
            (activeRoom.hasFacilityIssue || activeRoom.maintenanceBedCount > 0) &&
            !equipmentPanelOpen && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs ${
                  isLight
                    ? 'bg-orange-50/95 border-orange-300 text-orange-900 shadow-sm'
                    : 'bg-orange-950/90 border-orange-500/45 text-orange-200 shadow-lg'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <AlertTriangle size={13} className="text-orange-500 shrink-0" />
                  <span className="truncate font-semibold">
                    {activeRoom.maintenanceBedCount > 0
                      ? `${activeRoom.maintenanceBedCount} giường bảo trì`
                      : ''}
                    {activeRoom.maintenanceBedCount > 0 && activeRoom.hasFacilityIssue ? ' · ' : ''}
                    {activeRoom.hasFacilityIssue ? activeRoom.ghiChu : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Link
                    href="/maintenance"
                    className="px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold transition-colors inline-flex items-center gap-1"
                  >
                    <Wrench size={11} />
                    <span>Trung tâm Bảo trì</span>
                  </Link>
                  {activeRoom.hasWriteAccess && activeRoom.facility?.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setEquipmentEditDefault(true);
                        setEquipmentPanelOpen(true);
                        setResidentsPanelOpen(false);
                      }}
                      className="px-2 py-0.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      Cập nhật CSVC
                    </button>
                  )}
                </div>
              </div>
            )}

          {/* ── Quick Search Dropdown Panel (Only when toggled open) ── */}
          {searchOpen && (
            <div className={`rounded-2xl border p-3 w-full max-w-md ${hudCard}`}>
              <div className="relative">
                <Search
                  size={14}
                  className={`absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${hudMuted}`}
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Nhập họ tên, mã NV, SĐT hoặc số phòng (VD: P.5, Dãy 2)..."
                  className={`w-full pl-9 pr-8 py-2 rounded-xl border text-xs focus:outline-none focus:border-blue-500 ${hudSelect}`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${hudMuted} hover:text-blue-500`}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              {searchQuery.trim().length > 0 && (
                <div className={`mt-2.5 max-h-72 overflow-y-auto scrollbar-thin divide-y ${hudDivider}`}>
                  {searchResults.rooms.length === 0 && searchResults.workers.length === 0 ? (
                    <p className={`py-4 text-center text-xs ${hudMuted}`}>
                      Không tìm thấy phòng hoặc công nhân phù hợp
                    </p>
                  ) : (
                    <>
                      {searchResults.rooms.length > 0 && (
                        <div className="pb-2 space-y-1">
                          <p className={`text-[10px] font-bold uppercase tracking-wider px-1 ${hudMuted}`}>
                            Phòng ({searchResults.rooms.length})
                          </p>
                          {searchResults.rooms.map(room => (
                            <div
                              key={`sr-${room.key}`}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl transition-colors ${
                                isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800/80'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleLocateRoomOnCampus(room)}
                                className="flex-1 text-left min-w-0"
                              >
                                <p className="text-xs font-bold truncate flex items-center gap-1.5">
                                  <span>
                                    {room.ktx} · {room.day} · {room.roomLabel}
                                  </span>
                                  {room.roomType === 'functional' && (
                                    <span className="px-1 py-0.2 rounded bg-violet-500/20 text-violet-400 text-[10px] font-semibold">
                                      CN
                                    </span>
                                  )}
                                  {!room.isVisible && (
                                    <span className="px-1 py-0.2 rounded bg-slate-500/25 text-slate-400 text-[10px] font-semibold">
                                      Ẩn
                                    </span>
                                  )}
                                </p>
                                <p className={`text-[11px] font-tabular truncate ${hudMuted}`}>
                                  {!room.isVisible
                                    ? 'Đang ẩn khỏi sơ đồ hoạt động'
                                    : room.roomType === 'functional'
                                      ? room.ghiChu || 'Phòng chức năng'
                                      : `${room.occupied}/${room.capacity} người · ${room.genderInfo.label}`}
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSearchOpen(false);
                                  setSearchQuery('');
                                  handleSelectRoomOnCampus(room);
                                }}
                                className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold shrink-0"
                              >
                                {room.roomType === 'accommodation' && room.isVisible
                                  ? 'Vào 3D'
                                  : 'Xem'}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {searchResults.workers.length > 0 && (
                        <div className="pt-2 space-y-1">
                          <p className={`text-[10px] font-bold uppercase tracking-wider px-1 ${hudMuted}`}>
                            Công nhân ({searchResults.workers.length})
                          </p>
                          {searchResults.workers.map(({ worker, room }) => (
                            <div
                              key={`sw-${worker.id}`}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl transition-colors ${
                                isLight ? 'hover:bg-slate-100' : 'hover:bg-slate-800/80'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleLocateWorkerIn3D(worker, room)}
                                className="flex-1 text-left min-w-0"
                              >
                                <p className="text-xs font-bold truncate">
                                  {worker.hoVaTen}
                                  {worker.maNV ? (
                                    <span className={`ml-1.5 font-mono font-normal ${hudMuted}`}>
                                      #{worker.maNV}
                                    </span>
                                  ) : null}
                                </p>
                                <p className={`text-[11px] font-tabular truncate ${hudMuted}`}>
                                  {room
                                    ? `${room.ktx} · ${room.day} · ${room.roomLabel}${
                                        worker.giuong ? ` · G${normalizeBedLabel(worker.giuong)}` : ''
                                      }`
                                    : 'Chưa xếp phòng'}
                                </p>
                              </button>
                              {room && (
                                <button
                                  type="button"
                                  onClick={() => handleLocateRoomOnCampus(room)}
                                  title="Bay camera định vị trên Sa bàn"
                                  className={`p-1.5 rounded-lg border shrink-0 ${hudSubtleBtn}`}
                                >
                                  <MapPin size={12} />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Focused Room Quick Inspector with Visual Bunk-Bed Map, Custom Naming & Quick Ticket Creator ── */}
          {viewLevel === 'campus' && focusedRoom && (
            <RoomQuickInspectorCard
              room={focusedRoom}
              buildingCustomName={
                customLabels.buildings[makeBuildingLabelKey(focusedRoom.ktx, focusedRoom.day)] || ''
              }
              buildingUnitSummary={
                visibleCampusBuildings.find(
                  b => b.key === makeBuildingLabelKey(focusedRoom.ktx, focusedRoom.day)
                )?.unitSummary || ''
              }
              roomTickets={
                activeTicketsByRoom[
                  `${normalizeKtxCompact(focusedRoom.ktx)}||${normalizeDayKey(focusedRoom.day)}||${normalizeRoomLabel(focusedRoom.roomRaw)}`
                ] || []
              }
              isLight={isLight}
              hudCard={hudCard}
              hudMuted={hudMuted}
              hudSubtleBtn={hudSubtleBtn}
              roomStatusBusy={roomStatusBusy}
              labelSaving={labelSaving}
              equipmentOpen={campusEquipmentRoomKey === focusedRoom.key}
              reporterName={currentUser?.name || currentUser?.email || 'Quản lý 3D'}
              canCreateTicket={Boolean(currentUser)}
              roomGenderOverride={
                roomGenderMap[`${focusedRoom.ktx}||${focusedRoom.day}||${focusedRoom.roomRaw}`] ||
                roomGenderMap[`${focusedRoom.ktx}||${focusedRoom.day}||${focusedRoom.roomNorm}`] ||
                'auto'
              }
              slotIndex={(() => {
                const parentBld = visibleCampusBuildings.find(
                  b => b.ktx === focusedRoom.ktx && b.day === focusedRoom.day
                );
                return parentBld ? parentBld.rooms.findIndex(r => r.key === focusedRoom.key) : -1;
              })()}
              slotTotal={
                visibleCampusBuildings.find(
                  b => b.ktx === focusedRoom.ktx && b.day === focusedRoom.day
                )?.rooms.length || 0
              }
              orderSaving={orderSaving}
              onMoveRoomPosition={handleMoveRoomPositionQuickIn3D}
              onClose={() => setFocusedRoomKey(null)}
              onEnterRoom={handleEnterRoom}
              onEnterRoomAtBed={(r, bedNumber) => {
                pendingFocusBedNumRef.current = bedNumber;
                handleEnterRoom(r);
              }}
              onToggleEquipment={() => {
                setEquipmentEditDefault(true);
                setCampusEquipmentRoomKey(prev =>
                  prev === focusedRoom.key ? null : focusedRoom.key
                );
              }}
              onToggleVisibility={handleToggleRoomVisibilityIn3D}
              onToggleRoomType={handleToggleRoomTypeIn3D}
              onSaveRoomCustomName={handleSaveRoomCustomName}
              onSaveBuildingCustomName={handleSaveBuildingCustomName}
              onChangeRoomGender={handleQuickChangeRoomGender}
              onTicketCreated={created => {
                const key = `${normalizeKtxCompact(created.ktx)}||${normalizeDayKey(created.day)}||${normalizeRoomLabel(created.phong_so)}`;
                setActiveTicketsByRoom(prev => ({
                  ...prev,
                  [key]: [created, ...(prev[key] || [])],
                }));
                try {
                  addLog(
                    actorLabel,
                    'FACILITY_UPDATE',
                    `[3D] Tạo phiếu bảo trì ${created.ticket_code} tại ${created.ktx} · ${created.day} · ${created.phong_so}: ${created.description}`
                  );
                } catch {}
              }}
            />
          )}

          {/* ── Inline Equipment & Issue Editor in Campus View (when opened from Focused Room) ── */}
          {viewLevel === 'campus' && campusEquipmentRoom && (
            <RoomEquipmentEditorPanel
              room={campusEquipmentRoom}
              isLight={isLight}
              saving={savingEquipment}
              defaultEditing={equipmentEditDefault}
              onSave={handleSaveRoomEquipment}
              onClose={() => setCampusEquipmentRoomKey(null)}
            />
          )}

          {/* ── Focused Row (Dãy) Quick Inspection, Custom Naming & Isolation Bar ── */}
          {viewLevel === 'campus' && focusedBuilding && !focusedRoom && (
            <div className={`flex flex-col gap-2 rounded-xl border px-3 py-2 text-xs ${hudCard}`}>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <Layers size={14} className="text-blue-500 shrink-0" />
                  <span className="font-bold truncate">
                    {focusedBuilding.ktx} · {focusedBuilding.day}
                  </span>
                  {focusedBuilding.customName && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-400">
                      {focusedBuilding.customName}
                    </span>
                  )}
                  {focusedBuilding.unitSummary && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-sky-400">
                      {focusedBuilding.unitSummary}
                    </span>
                  )}
                  <span className={`font-tabular text-[11px] ${hudMuted}`}>
                    {focusedBuilding.rooms.filter(r => r.roomType === 'accommodation' && r.isVisible).length} phòng ở
                    {focusedBuilding.rooms.filter(r => r.roomType === 'functional' && r.isVisible).length > 0
                      ? ` · ${focusedBuilding.rooms.filter(r => r.roomType === 'functional' && r.isVisible).length} CN`
                      : ''}
                    {' · '}
                    <strong className={isLight ? 'text-slate-900' : 'text-slate-100'}>
                      {focusedBuilding.totalOccupied}/{focusedBuilding.totalCapacity}
                    </strong>{' '}
                    chỗ
                    {focusedBuilding.maintenanceIssueRoomsCount > 0
                      ? ` · ${focusedBuilding.maintenanceIssueRoomsCount}P sự cố`
                      : ''}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {focusedBuilding.hasWriteAccess && (
                    <button
                      type="button"
                      onClick={() => {
                        setBuildingRenameDraft(focusedBuilding.customName || '');
                        setBuildingRenameOpen(v => !v);
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold transition-colors cursor-pointer ${
                        buildingRenameOpen
                          ? 'bg-amber-600 border-amber-500 text-white'
                          : hudSubtleBtn
                      }`}
                    >
                      <Pencil size={12} className={buildingRenameOpen ? '' : 'text-amber-500'} />
                      <span>Đặt tên dãy</span>
                    </button>
                  )}

                  {visibleCampusBuildings.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleIsolateBuilding(focusedBuilding)}
                      title={
                        isFocusedBuildingIsolated
                          ? 'Hiện lại tất cả các dãy nhà khác'
                          : 'Ẩn tạm tất cả các dãy khác để chỉ quan sát riêng dãy này'
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                        isFocusedBuildingIsolated
                          ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-500 text-white'
                          : 'bg-blue-600 hover:bg-blue-500 border-blue-500 text-white'
                      }`}
                    >
                      {isFocusedBuildingIsolated ? <Eye size={12} /> : <EyeOff size={12} />}
                      <span>{isFocusedBuildingIsolated ? 'Hiện tất cả dãy' : 'Chỉ hiện dãy này'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setHideRoofs(prev => !prev)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold transition-colors ${
                      hideRoofs ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                    }`}
                  >
                    <EyeOff size={12} />
                    <span>{hideRoofs ? 'Hiện mái' : 'Ẩn mái'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleClearBuildingFocus}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold transition-colors ${hudSubtleBtn}`}
                    title="Bỏ chọn dãy và quay lại toàn cảnh KTX (Phím Esc)"
                  >
                    <X size={12} />
                    <span>Toàn khu</span>
                  </button>
                </div>
              </div>

              {buildingRenameOpen && focusedBuilding.hasWriteAccess && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-500/20">
                  <span className={`text-[11px] font-semibold ${hudMuted}`}>
                    Tên hiển thị trên mái {focusedBuilding.day}:
                  </span>
                  <input
                    type="text"
                    maxLength={48}
                    value={buildingRenameDraft}
                    onChange={e => setBuildingRenameDraft(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveBuildingCustomName(
                          focusedBuilding.ktx,
                          focusedBuilding.day,
                          buildingRenameDraft
                        ).then(() => setBuildingRenameOpen(false));
                      }
                    }}
                    placeholder="VD: Nhà thầu Vincons, Khu Công nhân Nữ..."
                    className={`flex-1 min-w-[200px] rounded-lg border px-2.5 py-1 text-xs focus:outline-none focus:border-amber-500 ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                        : 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-400'
                    }`}
                  />
                  <button
                    type="button"
                    disabled={labelSaving}
                    onClick={() =>
                      void handleSaveBuildingCustomName(
                        focusedBuilding.ktx,
                        focusedBuilding.day,
                        buildingRenameDraft
                      ).then(() => setBuildingRenameOpen(false))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold disabled:opacity-50 cursor-pointer"
                  >
                    <Check size={12} />
                    <span>Lưu tên dãy</span>
                  </button>
                  {focusedBuilding.customName && (
                    <button
                      type="button"
                      disabled={labelSaving}
                      onClick={() => {
                        setBuildingRenameDraft('');
                        void handleSaveBuildingCustomName(
                          focusedBuilding.ktx,
                          focusedBuilding.day,
                          ''
                        ).then(() => setBuildingRenameOpen(false));
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-rose-400 hover:bg-rose-500/15 font-semibold cursor-pointer ${hudSubtleBtn}`}
                    >
                      <Trash2 size={12} />
                      <span>Xóa</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Interactive Vincons Site Infrastructure Inspector Card (Nhóm C — Mục 6) ── */}
          {viewLevel === 'campus' && selectedLandmark && !focusedRoom && (
            <div className={`rounded-2xl border p-3.5 text-xs space-y-2.5 max-w-lg ${hudCard}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-sky-500/20 border border-sky-500/40 text-sky-400">
                      {selectedLandmark.code}
                    </span>
                    <span className="font-bold text-xs sm:text-sm truncate">
                      {selectedLandmark.name}
                    </span>
                  </div>
                  <p className={`text-[11px] ${hudMuted}`}>
                    {getLandmarkCategoryLabel(selectedLandmark.category)} · {selectedLandmark.zone}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedLandmark(null);
                    triggerCameraPreset('overview');
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold shrink-0 transition-colors ${hudSubtleBtn}`}
                  title="Đóng thông tin công trình và quay về toàn khu (Esc)"
                >
                  <X size={12} />
                  <span>Toàn khu</span>
                </button>
              </div>

              <p className="text-[11px] leading-relaxed">{selectedLandmark.summary}</p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {selectedLandmark.specs.map(spec => (
                  <div
                    key={spec}
                    className={`rounded-lg border px-2 py-1 text-[11px] leading-snug ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-700'
                        : 'bg-slate-900/75 border-slate-800 text-slate-300'
                    }`}
                  >
                    {spec}
                  </div>
                ))}
              </div>

              {selectedLandmark.facility ? (
                <div className={`pt-2 border-t space-y-2 ${hudDivider}`}>
                  <div className={`text-[11px] font-tabular flex flex-wrap gap-x-2.5 gap-y-1 ${hudMuted}`}>
                    <span className="font-semibold text-sky-500">Thiết bị đồng bộ CSDL:</span>
                    {[
                      Number(selectedLandmark.facility.ban_an) > 0
                        ? `${selectedLandmark.facility.ban_an} bàn ăn`
                        : null,
                      Number(selectedLandmark.facility.ghe_an) > 0
                        ? `${selectedLandmark.facility.ghe_an} ghế ăn`
                        : null,
                      Number(selectedLandmark.facility.quat) > 0
                        ? `${selectedLandmark.facility.quat} quạt`
                        : null,
                      Number(selectedLandmark.facility.bong_tuyp) > 0
                        ? `${selectedLandmark.facility.bong_tuyp} bóng tuýp`
                        : null,
                      Number(selectedLandmark.facility.o_cam_dien) > 0
                        ? `${selectedLandmark.facility.o_cam_dien} ổ cắm`
                        : null,
                      Number(selectedLandmark.facility.dieu_hoa) > 0
                        ? `${selectedLandmark.facility.dieu_hoa} ĐH`
                        : null,
                      Number(selectedLandmark.facility.tu) > 0
                        ? `${selectedLandmark.facility.tu} tủ`
                        : null,
                      Number(selectedLandmark.facility.remote) > 0
                        ? `${selectedLandmark.facility.remote} remote`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Đã liên kết — Chưa nhập số lượng thiết bị'}
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className={`text-[10px] ${hudMuted}`}>
                      Nhóm: <strong>{selectedLandmark.facility.day || 'Khu Nhà ăn'}</strong>
                    </span>
                    <Link
                      href={`/facilities?ktx=${encodeURIComponent(selectedLandmark.facility.ktx || '')}&day=${encodeURIComponent(selectedLandmark.facility.day || '')}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-500 hover:bg-sky-500/25 text-[11px] font-bold transition-colors"
                    >
                      <span>Cập nhật CSVC</span>
                      <ExternalLink size={11} />
                    </Link>
                  </div>
                </div>
              ) : selectedLandmark.category === 'dining' ? (
                <div className={`pt-2 border-t flex items-center justify-between gap-2 flex-wrap ${hudDivider}`}>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-500">
                    <AlertTriangle size={12} />
                    <span>Chưa khai báo trong Cơ sở vật chất</span>
                  </span>
                  <Link
                    href="/facilities?addDining=1"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-500 hover:bg-amber-500/25 text-[11px] font-bold transition-colors"
                  >
                    <span>Bổ sung Nhà ăn ngay</span>
                    <ExternalLink size={11} />
                  </Link>
                </div>
              ) : null}
            </div>
          )}

          {/* ── Collapsible Room Residents & Beds Quick-List (Room 3D view only, closed by default) ── */}
          {viewLevel === 'room' && residentsPanelOpen && (
            <div className={`rounded-2xl border p-3 w-full max-w-sm ${hudCard}`}>
              <div className={`flex items-center justify-between pb-2 mb-2 border-b ${hudDivider}`}>
                <span className="text-xs font-bold">
                  Danh sách giường ({activeRoomBeds.length})
                </span>
                <button
                  type="button"
                  onClick={() => setResidentsPanelOpen(false)}
                  className={`p-1 rounded-lg ${hudMuted} hover:text-blue-500`}
                >
                  <X size={13} />
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto scrollbar-thin space-y-1 pr-0.5">
                {activeRoomBeds.map(bed => {
                  const isSel = selectedBed?.id === bed.id;
                  return (
                    <button
                      key={`rl-${bed.id}`}
                      type="button"
                      onClick={() => handleFocusBed(bed)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left text-xs transition-colors border ${
                        isSel
                          ? 'bg-blue-600/20 border-blue-500/60'
                          : isLight
                            ? 'border-transparent hover:bg-slate-100'
                            : 'border-transparent hover:bg-slate-800/80'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-bold text-[11px] w-8 shrink-0">
                          {bed.bedLabel}
                        </span>
                        <span className="truncate font-medium">
                          {bed.hoVaTen || (
                            <span className={`italic ${hudMuted}`}>
                              {getBedStatusLabel(bed.status)}
                            </span>
                          )}
                        </span>
                      </div>
                      <span className={`text-[10px] shrink-0 ${hudMuted}`}>
                        {bed.tier === 'bottom' ? 'Dưới' : 'Trên'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Room Equipment & Inline Issue Reporter Popover (Synced live with `facilities` & 3D) ── */}
          {viewLevel === 'room' && equipmentPanelOpen && activeRoom && (
            <RoomEquipmentEditorPanel
              room={activeRoom}
              isLight={isLight}
              saving={savingEquipment}
              defaultEditing={equipmentEditDefault}
              onSave={handleSaveRoomEquipment}
              onClose={() => {
                setEquipmentPanelOpen(false);
                setEquipmentEditDefault(false);
              }}
            />
          )}
        </div>

        {/* ── Standalone Admin Visual Blueprint Editor (Fallback) ── */}
        {viewLevel === 'campus' && isAdmin && blueprintEditorOpen && (
          <BlueprintEditorPanel
            config={blueprintConfig}
            allKtxNodes={selectedKtxFilter === 'all' ? allKtxNodes : visibleKtxNodes}
            isLight={isLight}
            saving={savingBlueprint}
            getBuiltBuildingPositions={() => viewportRef.current?.getBuiltBuildingPositions() || {}}
            getBuiltFunctionalZonePositions={() =>
              viewportRef.current?.getBuiltFunctionalZonePositions() || {}
            }
            onChange={setBlueprintConfig}
            onSave={handleSaveBlueprint}
            onResetAuto={handleResetBlueprintAuto}
            onClose={() => setBlueprintEditorOpen(false)}
            onFocusBuilding={buildingKey =>
              setFocusBuildingReq(prev => ({ buildingKey, seq: (prev?.seq || 0) + 1 }))
            }
            onFocusLandmark={handleJumpToLandmark}
            onToggleBuildingDirection={handleToggleBuildingDirection}
          />
        )}

        {/* ── Selected Bed Inspector Card (Top-Right, ONLY when a bed is clicked) ── */}
        {viewLevel === 'room' && selectedBed && (
          <div className={`pointer-events-auto w-72 sm:w-80 rounded-2xl border p-4 max-h-[82vh] overflow-y-auto scrollbar-thin ${hudCard}`}>
            <div className={`flex items-start justify-between gap-2 pb-2.5 border-b ${hudDivider}`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-blue-500/20 border border-blue-400/35 text-blue-500 flex items-center justify-center shrink-0">
                  <BedDouble size={16} />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold font-mono">{selectedBed.bedLabel}</span>
                    <span className={`text-[11px] ${hudMuted}`}>
                      · {selectedBed.tier === 'bottom' ? 'Tầng dưới' : 'Tầng trên'}
                    </span>
                  </div>
                  <span
                    className={`inline-block mt-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${getBedStatusBadgeClass(
                      selectedBed.status
                    )}`}
                  >
                    {getBedStatusLabel(selectedBed.status)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBed(null)}
                className={`p-1.5 rounded-lg transition-colors ${hudMuted} hover:text-blue-500`}
                aria-label="Đóng chi tiết giường"
              >
                <X size={15} />
              </button>
            </div>

            {selectedBed.hoVaTen ? (
              <div className="py-3 space-y-2 text-xs">
                <div className="flex items-center gap-2">
                  <User size={13} className={`${hudMuted} shrink-0`} />
                  <span className="font-bold truncate">{selectedBed.hoVaTen}</span>
                </div>
                <div
                  className={`grid grid-cols-2 gap-2 text-[11px] font-tabular rounded-xl p-2.5 border ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-800'
                      : 'bg-slate-900/75 border-slate-800 text-slate-300'
                  }`}
                >
                  <div>
                    <span className={`${hudMuted} block`}>Mã NV</span>
                    <span className="font-semibold">{selectedBed.maNV || '—'}</span>
                  </div>
                  <div>
                    <span className={`${hudMuted} block`}>Tiểu đoàn / ĐV</span>
                    <span className="font-semibold truncate block">
                      {selectedBed.tieuDoan
                        ? `TĐ ${selectedBed.tieuDoan}`
                        : selectedBed.donVi || '—'}
                    </span>
                  </div>
                  <div className="col-span-2">
                    <span className={`${hudMuted} block`}>Ngày vào KTX</span>
                    <span className="font-semibold">{selectedBed.ngayVaoKTX || '—'}</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className={`py-3 text-xs ${hudMuted}`}>
                {selectedBed.status === 'maintenance'
                  ? 'Giường đang ở trạng thái bảo trì / sửa chữa.'
                  : editModeUnlocked
                    ? 'Giường đang trống. Chọn công nhân bên dưới để xếp trực tiếp vào giường này.'
                    : 'Giường đang trống. Mở khóa chế độ Vận hành ở thanh trên để xếp giường trực tiếp.'}
              </p>
            )}

            {/* Safe Operational Bed Controls (When unlocked + user has write access) */}
            {activeRoom?.hasWriteAccess && editModeUnlocked ? (
              <div className={`pt-2.5 pb-2.5 border-t ${hudDivider}`}>
                <BedOperationsPanel
                  activeRoom={activeRoom}
                  selectedBed={selectedBed}
                  allRoomBeds={activeRoomBeds}
                  allWorkers={workers || []}
                  isLight={isLight}
                  busy={bedOpBusy}
                  onAssignWorker={handleAssignWorkerToBed}
                  onSwapOrMoveBed={handleSwapOrMoveBed}
                  onToggleMaintenance={handleToggleBedMaintenance}
                  onReleaseBed={handleReleaseBed}
                />
              </div>
            ) : activeRoom?.hasWriteAccess ? (
              <div className={`pt-2 pb-2.5 border-t ${hudDivider}`}>
                <button
                  type="button"
                  onClick={() => {
                    setEditModeUnlocked(true);
                    toast.info('Đã mở khóa Vận hành giường 3D cho phòng này');
                  }}
                  className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors ${hudSubtleBtn}`}
                >
                  <Unlock size={12} className="text-emerald-500" />
                  <span>Mở khóa Vận hành (Xếp / Đổi giường)</span>
                </button>
              </div>
            ) : null}

            <div className={`pt-2 border-t flex items-center gap-2 ${hudDivider}`}>
              {selectedBed.workerId && (
                <button
                  type="button"
                  onClick={() =>
                    router.push(`/worker-management?view=${encodeURIComponent(selectedBed.workerId!)}`)
                  }
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                >
                  <ExternalLink size={12} />
                  <span>Hồ sơ CN</span>
                </button>
              )}
              {selectedBed.bedDbId ? (
                <button
                  type="button"
                  onClick={() =>
                    router.push(
                      `/qr-portal?tab=bed_inspect&bed_qr=${encodeURIComponent(selectedBed.bedDbId!)}`
                    )
                  }
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${hudSubtleBtn}`}
                >
                  <QrCode size={12} />
                  <span>Kiểm tra QR</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => router.push('/bed-management')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${hudSubtleBtn}`}
                >
                  <BedDouble size={12} />
                  <span>Mở QL Giường</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Floating Hover Tooltip (Pointer-Events-None, Zero Occlusion) ── */}
      {hoverInfo && (
        <div
          className={`pointer-events-none fixed z-30 rounded-xl border px-3 py-2 text-xs max-w-xs ${hudCard}`}
          style={{
            left: Math.min(
              hoverInfo.screenX + 16,
              (typeof window !== 'undefined' ? window.innerWidth : 1200) - 250
            ),
            top: Math.max(12, hoverInfo.screenY - 12),
          }}
        >
          {hoverInfo.type === 'room' && hoverInfo.room && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold">
                  {hoverInfo.room.ktx} · {hoverInfo.room.day} · {hoverInfo.room.roomLabel}
                </span>
                {!hoverInfo.room.isVisible ? (
                  <span className="px-1.5 py-0.5 rounded bg-slate-500/20 border border-slate-500/40 text-[10px] font-bold text-slate-400">
                    Đang ẩn
                  </span>
                ) : hoverInfo.room.roomType === 'functional' ? (
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-500/40 text-[10px] font-bold text-violet-400">
                    Chức năng
                  </span>
                ) : (
                  <span className="font-tabular font-bold text-sky-500">
                    {hoverInfo.room.occupied}/{hoverInfo.room.capacity}
                  </span>
                )}
              </div>

              {hoverInfo.room.customName && (
                <p className="text-[11px] font-bold text-amber-400">
                  Tên phòng: {hoverInfo.room.customName}
                </p>
              )}

              {!hoverInfo.room.isVisible ? (
                <>
                  <p className={`text-[11px] ${hudMuted}`}>
                    {hoverInfo.room.roomType === 'functional' ? 'Phòng chức năng' : 'Phòng ở'} đang ẩn khỏi báo cáo sức chứa
                  </p>
                  {hoverInfo.room.ghiChu && (
                    <p className={`text-[11px] italic ${hudMuted}`}>{hoverInfo.room.ghiChu}</p>
                  )}
                  <p className="text-[10px] text-emerald-500 font-semibold">
                    Bấm để xem chi tiết &amp; hiện lại phòng →
                  </p>
                </>
              ) : hoverInfo.room.roomType === 'functional' ? (
                <>
                  <p className={`text-[11px] ${hudMuted}`}>
                    Phòng chức năng (không tính giường công nhân)
                  </p>
                  {hoverInfo.room.ghiChu && (
                    <p className={`text-[11px] italic ${hudMuted}`}>{hoverInfo.room.ghiChu}</p>
                  )}
                  <p className="text-[10px] text-violet-400 font-semibold">
                    Bấm để xem thiết bị &amp; chỉnh trạng thái phòng →
                  </p>
                </>
              ) : (
                <>
                  <p className={`text-[11px] ${hudMuted}`}>
                    <span
                      className={
                        hoverInfo.room.genderInfo.gender === 'female'
                          ? 'text-pink-400 font-semibold'
                          : hoverInfo.room.genderInfo.gender === 'male'
                            ? 'text-blue-400 font-semibold'
                            : hoverInfo.room.genderInfo.gender === 'mixed'
                              ? 'text-amber-400 font-semibold'
                              : ''
                      }
                    >
                      {hoverInfo.room.genderInfo.label}
                    </span>
                    {hoverInfo.room.vacant > 0
                      ? ` · Còn ${hoverInfo.room.vacant} chỗ`
                      : hoverInfo.room.overflow > 0
                        ? ` · Quá tải +${hoverInfo.room.overflow}`
                        : ' · Đầy 100%'}
                  </p>
                  {hoverInfo.room.unitNames.length > 0 && (
                    <p className="text-[11px] font-semibold text-sky-400">
                      Đơn vị: {hoverInfo.room.unitNames.join(', ')}
                    </p>
                  )}
                  {colorMode === 'tam_tru' && hoverInfo.room.occupied > 0 && (
                    <p
                      className={`text-[11px] font-semibold font-tabular ${
                        hoverInfo.room.unregisteredTamTruCount > 0 ? 'text-orange-500' : 'text-emerald-500'
                      }`}
                    >
                      {hoverInfo.room.unregisteredTamTruCount > 0
                        ? `Chưa đăng ký tạm trú: ${hoverInfo.room.unregisteredTamTruCount}/${hoverInfo.room.occupied} người`
                        : 'Đã đăng ký tạm trú 100%'}
                    </p>
                  )}
                  {colorMode === 'unit_xray' && unitXRayFilter && (
                    <p className="text-[11px] font-semibold text-sky-500 font-tabular">
                      {unitXRayFilter.label}: {getRoomUnitMatchCount(hoverInfo.room, unitXRayFilter)}/
                      {hoverInfo.room.occupied} người
                    </p>
                  )}
                  {(hoverInfo.room.maintenanceBedCount > 0 || hoverInfo.room.hasFacilityIssue) && (
                    <p className="text-[11px] font-semibold text-orange-500">
                      {[
                        hoverInfo.room.maintenanceBedCount > 0
                          ? `${hoverInfo.room.maintenanceBedCount} giường bảo trì`
                          : null,
                        hoverInfo.room.hasFacilityIssue ? hoverInfo.room.ghiChu : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  <p className="text-[10px] text-blue-500 font-semibold">
                    Bấm để xem mô hình giường tầng bên trong →
                  </p>
                </>
              )}
            </div>
          )}

          {hoverInfo.type === 'building' && hoverInfo.building && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold">
                  {hoverInfo.building.ktx} · {hoverInfo.building.day}
                </span>
                <span className="font-tabular font-bold text-sky-500">
                  {hoverInfo.building.totalOccupied}/{hoverInfo.building.totalCapacity}
                </span>
              </div>
              {hoverInfo.building.customName && (
                <p className="text-[11px] font-bold text-amber-400">
                  Tên dãy: {hoverInfo.building.customName}
                </p>
              )}
              {hoverInfo.building.unitNames.length > 0 && (
                <p className="text-[11px] font-semibold text-sky-400">
                  Đơn vị: {hoverInfo.building.unitNames.join(', ')}
                </p>
              )}
              <p className={`text-[11px] font-tabular ${hudMuted}`}>
                {hoverInfo.building.rooms.length} phòng · Trống{' '}
                {Math.max(0, hoverInfo.building.totalCapacity - hoverInfo.building.totalOccupied)} chỗ
                {hoverInfo.building.maintenanceIssueRoomsCount > 0
                  ? ` · Sự cố ${hoverInfo.building.maintenanceIssueRoomsCount}P`
                  : ''}
                {hoverInfo.building.unregisteredTamTruCount > 0
                  ? ` · Thiếu tạm trú ${hoverInfo.building.unregisteredTamTruCount}`
                  : ''}
              </p>
              <p className="text-[10px] text-blue-500 font-semibold">
                Bấm để căn khung camera &amp; đặt tên dãy nhà này →
              </p>
            </div>
          )}

          {hoverInfo.type === 'landmark' && hoverInfo.landmark && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">
                  {hoverInfo.landmark.code} {hoverInfo.landmark.name}
                </span>
              </div>
              <p className={`text-[11px] ${hudMuted}`}>{hoverInfo.landmark.zone}</p>
              {hoverInfo.landmark.category === 'dining' && (
                <p className="text-[11px] font-tabular text-amber-500 font-semibold">
                  {hoverInfo.landmark.facility
                    ? [
                        Number(hoverInfo.landmark.facility.ban_an) > 0
                          ? `${hoverInfo.landmark.facility.ban_an} bàn ăn`
                          : null,
                        Number(hoverInfo.landmark.facility.ghe_an) > 0
                          ? `${hoverInfo.landmark.facility.ghe_an} ghế`
                          : null,
                        Number(hoverInfo.landmark.facility.quat) > 0
                          ? `${hoverInfo.landmark.facility.quat} quạt`
                          : null,
                        Number(hoverInfo.landmark.facility.bong_tuyp) > 0
                          ? `${hoverInfo.landmark.facility.bong_tuyp} bóng`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Đã đồng bộ CSVC (0 thiết bị)'
                    : 'Chưa khai báo trong Cơ sở vật chất'}
                </p>
              )}
              <p className="text-[10px] text-sky-500 font-semibold">
                Bấm để bay camera &amp; xem thông số công trình →
              </p>
            </div>
          )}

          {hoverInfo.type === 'equipment' && hoverInfo.equipment && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold">{hoverInfo.equipment.label}</span>
                {hoverInfo.equipment.count > 0 && (
                  <span className="font-tabular font-bold text-sky-500">
                    SL: {hoverInfo.equipment.count}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-blue-500 font-semibold">
                Bấm để xem / sửa thiết bị &amp; báo hỏng CSVC →
              </p>
            </div>
          )}

          {hoverInfo.type === 'bed' && hoverInfo.bed && (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold font-mono">
                  {hoverInfo.bed.bedLabel} ·{' '}
                  {hoverInfo.bed.tier === 'bottom' ? 'Tầng dưới' : 'Tầng trên'}
                </span>
                <span className="text-[10px] font-semibold text-sky-500">
                  {getBedStatusLabel(hoverInfo.bed.status)}
                </span>
              </div>
              <p className={`text-[11px] ${hudMuted}`}>
                {hoverInfo.bed.hoVaTen
                  ? `${hoverInfo.bed.hoVaTen}${hoverInfo.bed.maNV ? ` (#${hoverInfo.bed.maNV})` : ''}`
                  : 'Chưa có người ở'}
              </p>
            </div>
          )}

          {hoverInfo.type === 'functional' && hoverInfo.functional && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold text-violet-500">{hoverInfo.functional.name}</span>
                <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 text-[10px] font-bold text-violet-400">
                  Khu chức năng
                </span>
              </div>
              <p className={`text-[11px] ${hudMuted}`}>
                {hoverInfo.functional.ktx}
                {hoverInfo.functional.day ? ` · ${hoverInfo.functional.day}` : ''}
              </p>
              {(Number(hoverInfo.functional.facility.dieu_hoa) > 0 ||
                Number(hoverInfo.functional.facility.quat) > 0 ||
                Number(hoverInfo.functional.facility.ban_an) > 0) && (
                <p className={`text-[11px] font-tabular ${hudMuted}`}>
                  {[
                    Number(hoverInfo.functional.facility.dieu_hoa) > 0
                      ? `${hoverInfo.functional.facility.dieu_hoa} ĐH`
                      : null,
                    Number(hoverInfo.functional.facility.quat) > 0
                      ? `${hoverInfo.functional.facility.quat} quạt`
                      : null,
                    Number(hoverInfo.functional.facility.ban_an) > 0
                      ? `${hoverInfo.functional.facility.ban_an} bàn`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              {hoverInfo.functional.ghiChu && (
                <p className={`text-[11px] italic ${hudMuted}`}>{hoverInfo.functional.ghiChu}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Unified Collapsible Bottom Control Dock (Zero Side-Panel Clutter) ── */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center w-[min(980px,95vw)]">
        <button
          type="button"
          onClick={() => setDockCollapsed(prev => !prev)}
          title="Ẩn/hiện thanh điều khiển (Phím H)"
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1 rounded-t-xl border border-b-0 text-[11px] font-semibold transition-colors ${hudCard}`}
        >
          {dockCollapsed ? (
            <>
              <ChevronUp size={13} />
              <span>Hiện điều khiển (H)</span>
            </>
          ) : (
            <>
              <ChevronDown size={13} />
              <span>Ẩn điều khiển (H)</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className={`pointer-events-auto w-full rounded-2xl border px-3.5 py-2.5 space-y-2 ${hudCard}`}>
            {viewLevel === 'campus' ? (
              <>
                {/* Compact 3-Tab Header Strip + KTX Scope */}
                <div className={`flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b ${hudDivider}`}>
                  <div
                    className={`inline-flex items-center gap-0.5 rounded-xl border p-0.5 text-[11px] ${
                      isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDockTab('colors')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                        dockTab === 'colors'
                          ? 'bg-blue-600 text-white'
                          : `${hudMuted} hover:text-blue-500`
                      }`}
                    >
                      <Palette size={12} />
                      <span>Xem màu</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDockTab('layers')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                        dockTab === 'layers'
                          ? 'bg-blue-600 text-white'
                          : `${hudMuted} hover:text-blue-500`
                      }`}
                    >
                      <Layers size={12} />
                      <span>Dãy &amp; Lớp</span>
                      {hiddenVisibleBuildingsCount > 0 && (
                        <span className="px-1 py-0.2 rounded bg-sky-500/25 text-[10px] font-tabular">
                          {openCampusTotals.openCount}/{openCampusTotals.totalCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDockTab('camera')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                        dockTab === 'camera'
                          ? 'bg-blue-600 text-white'
                          : `${hudMuted} hover:text-blue-500`
                      }`}
                    >
                      <Compass size={12} />
                      <span>Góc nhìn</span>
                    </button>
                  </div>

                  {/* Always-accessible KTX Scope + Quick Roof Toggle */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setHideRoofs(prev => !prev)}
                      title="Ẩn/hiện mái tôn các dãy nhà để quan sát rõ từng phòng"
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        hideRoofs ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                      }`}
                    >
                      {hideRoofs ? <Eye size={11} /> : <EyeOff size={11} />}
                      <span>{hideRoofs ? 'Hiện mái' : 'Ẩn mái'}</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <Filter size={12} className={`${hudMuted} shrink-0`} />
                      <select
                        value={selectedKtxFilter}
                        onChange={e => {
                          setSelectedKtxFilter(e.target.value);
                          setFocusedRoomKey(null);
                        }}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-semibold focus:outline-none focus:border-blue-500 ${hudSelect}`}
                      >
                        <option value="all">Tất cả KTX ({allKtxNodes.length})</option>
                        {allKtxNodes.map(n => (
                          <option key={n.ktx} value={n.ktx}>
                            {n.ktx} ({n.totalRooms} phòng)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* TAB 1: XEM MÀU (Color Modes + Unit X-Ray + Single-Line Active Legend) */}
                {dockTab === 'colors' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        className={`flex items-center gap-0.5 rounded-xl border p-0.5 text-[11px] overflow-x-auto max-w-full ${
                          isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-900/90 border-slate-800'
                        }`}
                      >
                        {(
                          [
                            { id: 'occupancy', label: 'Lấp đầy' },
                            { id: 'gender', label: 'Nam / Nữ' },
                            { id: 'contractor', label: 'Nhà thầu' },
                            { id: 'maintenance', label: 'Sự cố & SLA' },
                            { id: 'tam_tru', label: 'Tạm trú' },
                            { id: 'vacant_only', label: 'Còn trống' },
                            { id: 'overloaded_only', label: 'Quá tải' },
                          ] as { id: CampusColorMode; label: string }[]
                        ).map(opt => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setColorMode(opt.id);
                              setUnitXRayFilter(null);
                            }}
                            className={`px-2 py-1 rounded-lg font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                              colorMode === opt.id
                                ? opt.id === 'maintenance'
                                  ? 'bg-orange-600 text-white'
                                  : opt.id === 'contractor'
                                    ? 'bg-violet-600 text-white'
                                    : 'bg-blue-600 text-white'
                                : `${hudMuted} hover:text-blue-500`
                            }`}
                          >
                            {opt.label}
                            {opt.id === 'maintenance' && campusTotals.maintenanceIssueRooms > 0
                              ? ` (${campusTotals.maintenanceIssueRooms})`
                              : ''}
                          </button>
                        ))}
                      </div>

                      <select
                        value={unitXRayFilter ? `${unitXRayFilter.type}::${unitXRayFilter.value}` : ''}
                        onChange={e => handleXRaySelectChange(e.target.value)}
                        title="Lọc X-quang theo Tiểu đoàn hoặc Đơn vị"
                        className={`rounded-lg border px-2 py-1 text-xs font-medium focus:outline-none focus:border-blue-500 max-w-[190px] ${
                          colorMode === 'unit_xray'
                            ? 'border-sky-500 ring-1 ring-sky-500/40 ' + hudSelect
                            : hudSelect
                        }`}
                      >
                        <option value="">X-quang Tiểu đoàn / ĐV...</option>
                        {xrayOptions.platoons.length > 0 && (
                          <optgroup label="Tiểu đoàn">
                            {xrayOptions.platoons.map(p => (
                              <option key={`pl-${p.value}`} value={`platoon::${p.value}`}>
                                {p.label} ({p.count})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {xrayOptions.units.length > 0 && (
                          <optgroup label="Đơn vị">
                            {xrayOptions.units.map(u => (
                              <option key={`un-${u.value}`} value={`unit::${u.value}`}>
                                {u.label} ({u.count})
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </div>

                    {/* Dynamic 1-Line Legend Matching Active Color Mode */}
                    <div className={`flex flex-wrap items-center gap-3 text-[11px] ${hudMuted}`}>
                      {colorMode === 'unit_xray' && unitXRayFilter ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 font-semibold text-sky-500">
                            <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" />
                            Có {unitXRayFilter.label} ({campusTotals.xrayMatchedRooms} phòng)
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500/50" />
                            Phòng khác
                          </span>
                        </>
                      ) : colorMode === 'tam_tru' ? (
                        <>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                            Đủ tạm trú
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                            Thiếu &lt;50%
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                            Thiếu ≥50%
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500" />
                            Trống
                          </span>
                        </>
                      ) : colorMode === 'contractor' ? (
                        <>
                          {contractorLegend.length > 0 ? (
                            contractorLegend.map(c => (
                              <span key={c.name} className="inline-flex items-center gap-1.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                                  style={{ backgroundColor: c.color }}
                                />
                                <span className="truncate max-w-[140px]">{c.name}</span>
                                <span className="opacity-70 font-tabular">({c.roomCount}P)</span>
                              </span>
                            ))
                          ) : (
                            <span>Chưa có dữ liệu nhà thầu</span>
                          )}
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500/60" />
                            Trống
                          </span>
                        </>
                      ) : colorMode === 'maintenance' ? (
                        <>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                            Khẩn cấp / Quá SLA / ≥2G
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-orange-500" />
                            Sự cố CSVC / 1G bảo trì
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500/50" />
                            Ổn định
                          </span>
                        </>
                      ) : colorMode === 'gender' ? (
                        <>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                            Phòng Nam
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-pink-500" />
                            Phòng Nữ
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                            Hỗn hợp
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500" />
                            Trống
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                            Phòng Nam
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-pink-500" />
                            Phòng Nữ
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                            Hỗn hợp / Đầy
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                            Quá tải
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500" />
                            Trống
                          </span>
                        </>
                      )}
                      {showFunctionalRooms && campusTotals.functionalCount > 0 && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-violet-500" />
                          Chức năng ({campusTotals.functionalCount})
                        </span>
                      )}
                      {showHiddenRooms && campusTotals.hiddenCount > 0 && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-slate-500/40 border border-dashed border-slate-400" />
                          Đang ẩn ({campusTotals.hiddenCount})
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 2: DÃY & LỚP (Buildings, Phases, Layer Toggles & Quick Jump) */}
                {dockTab === 'layers' && (
                  <div className="space-y-2 text-[11px]">
                    {visibleCampusBuildings.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleApplyPhasePreset('all')}
                            className={`px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer ${
                              !focusedBuildingKey && activePhasePreset === 'all'
                                ? 'bg-blue-600 border-blue-500 text-white'
                                : hudSubtleBtn
                            }`}
                          >
                            Toàn khu
                          </button>

                          {visibleCampusBuildings.length >= 4 &&
                            phaseSplit.phase1.length > 0 &&
                            phaseSplit.phase2.length > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApplyPhasePreset('phase1')}
                                  className={`px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer ${
                                    activePhasePreset === 'phase1'
                                      ? 'bg-sky-600 border-sky-500 text-white'
                                      : hudSubtleBtn
                                  }`}
                                >
                                  GĐ 1 (1–3)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleApplyPhasePreset('phase2')}
                                  className={`px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer ${
                                    activePhasePreset === 'phase2'
                                      ? 'bg-sky-600 border-sky-500 text-white'
                                      : hudSubtleBtn
                                  }`}
                                >
                                  GĐ 2 (4–6)
                                </button>
                              </>
                            )}

                          {visibleCampusBuildings.map(bld => {
                            const isHidden = hiddenBuildingSet.has(bld.key);
                            const isFocused = focusedBuildingKey === bld.key;
                            return (
                              <div
                                key={bld.key}
                                className={`inline-flex items-center rounded-md border overflow-hidden transition-colors ${
                                  isFocused
                                    ? 'bg-blue-600 border-blue-500 text-white shadow-sm'
                                    : isHidden
                                      ? isLight
                                        ? 'bg-slate-100/70 border-slate-300 text-slate-400'
                                        : 'bg-slate-900/70 border-slate-800 text-slate-500'
                                      : hudSubtleBtn
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => handleFocusBuilding(bld)}
                                  className={`px-2 py-0.5 font-semibold cursor-pointer ${
                                    isHidden ? 'line-through opacity-75' : ''
                                  }`}
                                >
                                  {bld.day}
                                </button>
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    handleToggleBuildingVisibility(bld);
                                  }}
                                  title={isHidden ? `Hiện lại ${bld.day}` : `Ẩn ${bld.day}`}
                                  aria-label={isHidden ? `Hiện ${bld.day}` : `Ẩn ${bld.day}`}
                                  className={`px-1.5 py-0.5 border-l cursor-pointer ${
                                    isFocused
                                      ? 'border-blue-400/50 hover:bg-blue-700'
                                      : isLight
                                        ? 'border-slate-300/80 hover:bg-slate-200'
                                        : 'border-slate-700/80 hover:bg-slate-700'
                                  }`}
                                >
                                  {isHidden ? <EyeOff size={11} /> : <Eye size={11} />}
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                          {focusedBuilding && visibleCampusBuildings.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleIsolateBuilding(focusedBuilding)}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer ${
                                isFocusedBuildingIsolated
                                  ? 'bg-emerald-600 border-emerald-500 text-white'
                                  : 'bg-blue-600/20 border-blue-500/45 text-blue-400 hover:bg-blue-600/30'
                              }`}
                            >
                              {isFocusedBuildingIsolated ? <Eye size={11} /> : <EyeOff size={11} />}
                              <span>{isFocusedBuildingIsolated ? 'Hiện hết' : 'Cô lập dãy'}</span>
                            </button>
                          )}
                          {hiddenVisibleBuildingsCount > 0 && !isFocusedBuildingIsolated && (
                            <button
                              type="button"
                              onClick={handleShowAllBuildings}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-500/45 bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30 font-semibold cursor-pointer"
                            >
                              <Eye size={11} />
                              <span>Hiện tất cả ({hiddenVisibleBuildingsCount} ẩn)</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Layer Toggles & Quick Jump Dropdowns */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {hasStaffAssignedBlocks && (
                          <button
                            type="button"
                            onClick={() => setAssignedOnlyFilter(prev => !prev)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer ${
                              assignedOnlyFilter
                                ? 'bg-emerald-600 border-emerald-500 text-white'
                                : hudSubtleBtn
                            }`}
                          >
                            <ShieldCheck size={11} />
                            <span>Dãy phụ trách</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (hideRoofs) {
                              setHideRoofs(false);
                              setShowRoofLabels(true);
                            } else {
                              setShowRoofLabels(prev => !prev);
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer ${
                            !hideRoofs && showRoofLabels
                              ? 'bg-sky-600 border-sky-500 text-white'
                              : hudSubtleBtn
                          }`}
                        >
                          <Tag size={11} />
                          <span>Nhãn mái</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowFunctionalRooms(prev => !prev)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer ${
                            showFunctionalRooms
                              ? 'bg-violet-600 border-violet-500 text-white'
                              : hudSubtleBtn
                          }`}
                        >
                          <Building2 size={11} />
                          <span>
                            Khu CN
                            {campusTotals.functionalCount > 0 ? ` (${campusTotals.functionalCount})` : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowHiddenRooms(prev => !prev)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold cursor-pointer ${
                            showHiddenRooms && campusTotals.hiddenCount > 0
                              ? 'bg-slate-600 border-slate-500 text-white'
                              : showHiddenRooms
                                ? hudSubtleBtn
                                : 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                          }`}
                        >
                          {showHiddenRooms ? <Eye size={11} /> : <EyeOff size={11} />}
                          <span>
                            Phòng ẩn
                            {campusTotals.hiddenCount > 0 ? ` (${campusTotals.hiddenCount})` : ''}
                          </span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {availableLandmarks.length > 0 && (
                          <div className="flex items-center gap-1">
                            <MapPin size={12} className="shrink-0 text-sky-500" />
                            <select
                              value={selectedLandmark?.id || ''}
                              onChange={e => {
                                if (e.target.value) handleJumpToLandmark(e.target.value);
                              }}
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-medium focus:outline-none max-w-[168px] ${hudSelect}`}
                            >
                              <option value="">Hạ tầng Vincons...</option>
                              {availableLandmarks.map(lm => (
                                <option key={lm.id} value={lm.id}>
                                  {lm.code} {lm.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="flex items-center gap-1">
                          <DoorOpen size={12} className="shrink-0" />
                          <select
                            value=""
                            onChange={e => {
                              const room = roomByKeyMap.get(e.target.value);
                              if (room) handleSelectRoomOnCampus(room);
                            }}
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium focus:outline-none max-w-[175px] ${hudSelect}`}
                          >
                            <option value="">Mở nhanh phòng...</option>
                            {visibleRoomsFlat.map(r => (
                              <option key={r.key} value={r.key}>
                                {r.ktx} · {r.day} · {r.roomLabel}{' '}
                                {!r.isVisible
                                  ? '[Đang ẩn]'
                                  : r.roomType === 'functional'
                                    ? '[Chức năng]'
                                    : `(${r.occupied}/${r.capacity})`}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 3: GÓC NHÌN (Camera Orbit/Pan, Compass, Presets, Zoom & Shortcuts) */}
                {dockTab === 'camera' && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div
                          className={`flex items-center gap-0.5 rounded-lg border p-0.5 text-[11px] ${
                            isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-900/90 border-slate-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setNavMode('orbit')}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                              navMode === 'orbit'
                                ? 'bg-blue-600 text-white'
                                : `${hudMuted} hover:text-blue-500`
                            }`}
                          >
                            <Orbit size={11} />
                            <span>Xoay 360°</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setNavMode('pan')}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                              navMode === 'pan'
                                ? 'bg-blue-600 text-white'
                                : `${hudMuted} hover:text-blue-500`
                            }`}
                          >
                            <Hand size={11} />
                            <span>Kéo trượt</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => viewportRef.current?.resetNorth()}
                          title="La bàn hướng nhìn — Bấm để xoay thẳng hướng Bắc (0°)"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-mono font-semibold font-tabular cursor-pointer ${hudSubtleBtn}`}
                        >
                          <Compass
                            size={12}
                            className="text-sky-500 transition-transform duration-150"
                            style={{ transform: `rotate(${-compassHeading}deg)` }}
                          />
                          <span>{compassHeading}°</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => viewportRef.current?.orbitStep(-45, 0)}
                          title="Xoay trái 45° (Q)"
                          className={`p-1.5 rounded-lg border cursor-pointer ${hudSubtleBtn}`}
                        >
                          <RotateCcw size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => viewportRef.current?.orbitStep(45, 0)}
                          title="Xoay phải 45° (E)"
                          className={`p-1.5 rounded-lg border cursor-pointer ${hudSubtleBtn}`}
                        >
                          <RotateCw size={12} />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: 'overview', label: '3/4' },
                            { id: 'top', label: 'Trên cao' },
                            { id: 'low', label: 'Góc thấp' },
                          ] as { id: CameraPreset; label: string }[]
                        ).map(cam => (
                          <button
                            key={cam.id}
                            type="button"
                            onClick={() => triggerCameraPreset(cam.id)}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${hudSubtleBtn}`}
                          >
                            {cam.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => triggerZoom(0.78)}
                          title="Phóng to (+)"
                          className={`p-1.5 rounded-lg border cursor-pointer ${hudSubtleBtn}`}
                        >
                          <ZoomIn size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerZoom(1.28)}
                          title="Thu nhỏ (-)"
                          className={`p-1.5 rounded-lg border cursor-pointer ${hudSubtleBtn}`}
                        >
                          <ZoomOut size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFocusedRoomKey(null);
                            setFocusedBuildingKey(null);
                            setSelectedLandmark(null);
                            triggerCameraPreset('overview');
                          }}
                          title="Đặt lại toàn cảnh mặc định (0)"
                          className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${hudSubtleBtn}`}
                        >
                          Reset
                        </button>
                      </div>
                    </div>

                    <div className={`hidden sm:flex items-center justify-between text-[10px] ${hudMuted}`}>
                      <span>
                        {navMode === 'orbit'
                          ? 'Kéo trái: Xoay 360° · Kéo phải / WASD: Di chuyển · Q/E: Xoay · R/F: Nghiêng · Nháy đúp đất: Đổi tâm · H: Ẩn/Hiện thanh'
                          : 'Kéo trái / WASD: Kéo mặt bằng · Kéo phải / Q/E: Xoay 360° · R/F: Nghiêng · Nháy đúp đất: Đổi tâm · H: Ẩn/Hiện thanh'}
                      </span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Room Prev / Select / Next */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleStepRoom(-1)}
                      className={`p-1.5 rounded-lg border transition-colors ${hudSubtleBtn}`}
                      title="Phòng trước"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <select
                      value={activeRoomKey || ''}
                      onChange={e => {
                        const room = roomByKeyMap.get(e.target.value);
                        if (room) handleEnterRoom(room);
                      }}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:border-blue-500 max-w-[230px] ${hudSelect}`}
                    >
                      {visibleAccommodationRooms.map(r => (
                        <option key={r.key} value={r.key}>
                          {r.ktx} · {r.day} · {r.roomLabel} ({r.occupied}/{r.capacity})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleStepRoom(1)}
                      className={`p-1.5 rounded-lg border transition-colors ${hudSubtleBtn}`}
                      title="Phòng kế tiếp"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>

                  {/* Bunk Tier Filter (Tất cả / Tầng dưới / Tầng trên) + Direct Bed Names */}
                  <div className="flex items-center gap-1.5">
                    <div
                      className={`flex items-center gap-0.5 rounded-xl border p-0.5 text-[11px] ${
                        isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-900/90 border-slate-800'
                      }`}
                    >
                      {(
                        [
                          { id: 'all', label: 'Tất cả' },
                          { id: 'bottom', label: 'Tầng dưới' },
                          { id: 'top', label: 'Tầng trên' },
                        ] as { id: BedTierFilter; label: string }[]
                      ).map(opt => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setBedTierFilter(opt.id)}
                          className={`px-2 py-1 rounded-lg font-semibold transition-colors ${
                            bedTierFilter === opt.id
                              ? 'bg-blue-600 text-white'
                              : `${hudMuted} hover:text-blue-500`
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowBedNames(prev => !prev)}
                      title="Hiện/ẩn tên ngắn của công nhân ngay trên bảng tên giường 3D"
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                        showBedNames ? 'bg-blue-600 border-blue-500 text-white' : hudSubtleBtn
                      }`}
                    >
                      <Tag size={11} />
                      <span className="hidden sm:inline">Tên CN</span>
                    </button>
                  </div>

                  {/* Interior Camera Presets + Zoom +/- + Reset */}
                  <div className="flex items-center gap-1">
                    <Layers size={13} className={`${hudMuted} mr-0.5 hidden sm:inline`} />
                    {(
                      [
                        { id: 'overview', label: 'Tổng phòng' },
                        { id: 'left_row', label: 'Dãy trái' },
                        { id: 'right_row', label: 'Dãy phải' },
                        { id: 'top', label: 'Trên cao' },
                      ] as { id: CameraPreset; label: string }[]
                    ).map(cam => (
                      <button
                        key={cam.id}
                        type="button"
                        onClick={() => triggerCameraPreset(cam.id)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${hudSubtleBtn}`}
                      >
                        {cam.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => triggerZoom(0.78)}
                      title="Phóng to (+)"
                      className={`p-1.5 rounded-lg border transition-colors ${hudSubtleBtn}`}
                      aria-label="Phóng to"
                    >
                      <ZoomIn size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerZoom(1.28)}
                      title="Thu nhỏ (-)"
                      className={`p-1.5 rounded-lg border transition-colors ${hudSubtleBtn}`}
                      aria-label="Thu nhỏ"
                    >
                      <ZoomOut size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerCameraPreset('overview')}
                      title="Đặt lại góc nhìn (0)"
                      className={`p-1.5 rounded-lg border transition-colors ${hudSubtleBtn}`}
                      aria-label="Đặt lại góc nhìn"
                    >
                      <RotateCcw size={13} />
                    </button>
                  </div>
                </div>

                {/* Bed Legend */}
                <div className={`flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t text-[11px] ${hudDivider} ${hudMuted}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                      Nam đang ở
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-pink-500" />
                      Nữ đang ở
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                      Giường trống
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                      Chờ check-out
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
                      Sửa chữa
                    </span>
                  </div>
                  <span className="text-[10px] hidden sm:inline">
                    Bấm trực tiếp vào giường hoặc thiết bị (điều hòa, quạt, tủ đồ) để kiểm tra &amp; cập nhật
                  </span>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
