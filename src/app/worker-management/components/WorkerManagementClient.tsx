'use client';
import { reviewImport } from '@/lib/stayChecks';
import { useHubFilter } from '@/lib/useHubView';
import { isActiveResident } from '@/data/workers';
import { applyPlacementBatch } from '@/lib/smartRoomAssign';
import { useState,useMemo,useCallback,useRef,useEffect,useDeferredValue } from 'react';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import { Worker,getProfileStatus,DEFAULT_ROOM_CAPACITY,removeAccents } from '@/data/workers';
import WorkerTable from './WorkerTable';
import WorkerFilters from './WorkerFilters';
import BulkActionBar from './BulkActionBar';
import TamTruBatchPanel,{ type TamTruCardFilterType } from './TamTruBatchPanel';
import Link from 'next/link';
import { Plus,Download,Upload,X,AlertTriangle,FileCheck,ChevronDown,Trash2,Building2,Filter,Users,UserMinus,MoreHorizontal,Sparkles,Clock,BedDouble,CheckCircle2,CalendarCheck,Columns3,Bookmark,BookmarkPlus,RotateCcw,Rows3,MapPin } from 'lucide-react';
import { exportToExcel } from '@/lib/lazyExcel';
import {
buildFullWorkerExportRows
} from '@/lib/tamTruExport';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { AdaptiveActionMenu } from '@/components/ui/AdaptiveActionMenu';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useSearchParams } from 'next/navigation';
import { normalizeDayLabel,normalizeKtxLabel } from '@/lib/ktxStructure';
import { resolveCanonicalKtxName } from '@/lib/ktxZones';
import { formatAssignedBlocksSummary } from '@/lib/blockScope';
import { FacilityItem,fetchFacilitiesList,buildRoomCapacityMapFromFacilities,resolveRoomCapacity,RoomCapacityMap } from '@/lib/facilityCapacity';
import { findActiveReservationForBed,fulfillReservationForBed } from '@/lib/bedReservations';
import { loadSavedRoomGenderMap } from '@/lib/roomGender';
import { BatchAssignmentPlanItem } from '@/lib/smartRoomAssign';
import { residenceDaysVN } from '@/lib/vnDate';
import {
fetchDisciplineSummaryIndex,type DisciplineLookupIndex
} from '@/lib/disciplineService';
import { CACHE_KEYS,getCachedData,setCachedData } from '@/lib/clientCache';
import {
DEFAULT_WORKER_TABLE_PREFS,
TOGGLEABLE_WORKER_COLUMNS,
type SavedWorkerView,
type WorkerTableColumnKey,
type WorkerTableDensity,
type WorkerTablePrefs,
loadSavedWorkerViews,
loadWorkerTablePrefs,
saveSavedWorkerViews,
saveWorkerTablePrefs,
} from '@/lib/workerTablePrefs';
import { analyzeWorkerHygiene } from './workerHygiene';
import { getDateExpiryStatus } from '@/lib/cccdHelpers';
import type { TamTruBatchUpdatePayload } from './TamTruBatchUpdateModal';
import type { DepartureConfirmPayload } from './DeleteConfirmModal';
import { bulkUpdateTamTruAtomic } from '@/lib/databaseUpgrade';
import { DEPARTURE_REASON_META,recordDepartedWorkers,syncV3 } from '@/lib/departedWorkers';
import { analyzeVietnameseAddress } from '@/lib/vnAddress2025';
const StayReview=dynamic(()=>import('@/components/StayReview'),{ssr:false});

const WorkerFormModal = dynamic(() => import('./WorkerFormModal'), { ssr: false });
const WorkerDetailModal = dynamic(() => import('./WorkerDetailModal'), { ssr: false });
const DeleteConfirmModal = dynamic(() => import('./DeleteConfirmModal'), { ssr: false });
const BatchSmartAssignModal = dynamic(() => import('./BatchSmartAssignModal'), { ssr: false });
const BatchCheckoutReconcileModal = dynamic(() => import('./BatchCheckoutReconcileModal'), { ssr: false });
const DataHygieneModal = dynamic(() => import('./DataHygieneModal'), { ssr: false });
const TamTruBatchUpdateModal = dynamic(() => import('./TamTruBatchUpdateModal'), { ssr: false });
const QuickReentryModal = dynamic(() => import('./QuickReentryModal'), { ssr: false });
const AddressStandardizationModal = dynamic(() => import('@/components/AddressStandardizationModal'), { ssr: false });
const TeamsManagementClient = dynamic(() => import('@/app/teams/components/TeamsManagementClient'), { ssr: false });

export interface FilterState {
  search: string;
  ktx: string;
  building: string;
  room: string;
  platoon: string;
  profileStatus: string;
  toTruong: string;
  province: string;
  tamTruStatus: string;
}

const DEFAULT_FILTERS: FilterState = {
  search: '', ktx: '', building: '', room: '', platoon: '',
  profileStatus: '', toTruong: '', province: '', tamTruStatus: '',
};

import { nowVN,formatDateVN,normalizePhong } from './workerToolHelpers';
const ExcelImportModal = dynamic(() => import('./ExcelImportModal'), { ssr: false, loading: () => <p role="status">Đang tải…</p> });
const BulkAssignKtxModal = dynamic(() => import('./WorkerBulkTools').then(m => m.BulkAssignKtxModal), { ssr: false });
const TamTruExportModal = dynamic(() => import('./WorkerBulkTools').then(m => m.TamTruExportModal), { ssr: false });
const DeleteAllConfirmModal = dynamic(() => import('./WorkerBulkTools').then(m => m.DeleteAllConfirmModal), { ssr: false });
const BulkDeleteByFilterModal = dynamic(() => import('./WorkerBulkTools').then(m => m.BulkDeleteByFilterModal), { ssr: false });
const BulkTransferWorkersModal = dynamic(() => import('./WorkerBulkTools').then(m => m.BulkTransferWorkersModal), { ssr: false });
export function WorkerManagementClient() {
  const { workers, loading, addWorker, updateWorker, deleteWorkers, deleteAllWorkers, importWorkers, updateTamTruStatus, bulkUpdateKtx, bulkUpdateWorkers, bulkUpdateAddresses, refreshWorkers } = useWorkers();
  const searchParams = useSearchParams();
  const [hubTab, setHubTab] = useState<'residents' | 'tam_tru' | 'teams'>(() => {
    const t = searchParams?.get('tab');
    if (t === 'tam_tru' || t === 'teams') return t;
    return 'residents';
  });
  const [tamTruCardFilter, setTamTruCardFilter] = useState<TamTruCardFilterType>(() => {
    if (searchParams?.get('overdue') === '1') return 'overdue3';
    return 'all';
  });
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [sortKey, setSortKey] = useState<keyof Worker>('stt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [viewingWorker, setViewingWorker] = useState<Worker | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showQuickReentry, setShowQuickReentry] = useState(false);
  const [reentryPrefill, setReentryPrefill] = useState<Partial<Worker> | null>(null);
  const [stayReview,setStayReview]=useState(()=>searchParams.get('stayReview')==='1');
  const [showImport, setShowImport] = useState(false);
  const [showTamTruExport, setShowTamTruExport] = useState(false);
  const [tamTruBatchState, setTamTruBatchState] = useState<{
    open: boolean;
    targetIds: string[];
    initialTab: 'selected' | 'reconcile';
  }>({ open: false, targetIds: [], initialTab: 'reconcile' });
  const [showDataHygiene, setShowDataHygiene] = useState(false);
  const [showAddressStandardize, setShowAddressStandardize] = useState(false);
  const [quickChip, setQuickChip] = useState<'none' | 'overdue_tamtru' | 'missing_cccd_phone' | 'entered_today' | 'no_bed'>('none');
  const [tablePrefs, setTablePrefs] = useState<WorkerTablePrefs>(DEFAULT_WORKER_TABLE_PREFS);
  const [savedViews, setSavedViews] = useState<SavedWorkerView[]>([]);
  const [showColumnPopover, setShowColumnPopover] = useState(false);
  const [showSaveViewInput, setShowSaveViewInput] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const columnPopoverRef = useRef<HTMLDivElement>(null);
  const [showBulkAssignKtx, setShowBulkAssignKtx] = useState(false);
  const [showBulkTransfer, setShowBulkTransfer] = useState(false);
  const [showBulkDeleteFilter, setShowBulkDeleteFilter] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Worker | Worker[] | null>(null);
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [deleteAllLoading, setDeleteAllLoading] = useState(false);

  const { currentUser, canDeleteSingle, canBulkDelete, canDeleteAll, isAdmin, canWriteBlock, preferences, updatePreferences } = useAuth();
  const { addLog } = useAudit();
  const { policy, selectedKtxScope } = useOperations();
  const hydratedCloudPrefsUserRef = useRef<string | null>(null);
  const addressNeedsReviewCount = useMemo(() => {
    const scopeLower = (selectedKtxScope || 'all').trim().toLowerCase();
    let count = 0;
    for (const w of workers) {
      if ((w.ngayRaKTX || '').trim()) continue;
      if (scopeLower !== 'all' && scopeLower !== '' && (w.ktx || '').trim().toLowerCase() !== scopeLower) continue;
      if ((w.hoKhauMoi || '').trim()) continue;
      if (analyzeVietnameseAddress(w.hoKhauTinh).needsReview) count++;
    }
    return count;
  }, [workers, selectedKtxScope]);
  const [compactTableView, setCompactTableView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem('ktx_worker_table_compact_v1') !== '0';
  });
  const toggleCompactTableView = useCallback((next: boolean) => {
    setCompactTableView(next);
    try {
      localStorage.setItem('ktx_worker_table_compact_v1', next ? '1' : '0');
    } catch {}
    void updatePreferences({ workerTableCompact: next });
  }, [updatePreferences]);
  const prevGlobalKtxRef = useRef<string | null>(null);
  const [roomCapacities, setRoomCapacities] = useState<RoomCapacityMap>(() => getCachedData<RoomCapacityMap>(CACHE_KEYS.BEDS_CAPACITIES) ?? {});
  const [facilitiesCatalog, setFacilitiesCatalog] = useState<FacilityItem[]>(() => getCachedData<FacilityItem[]>(CACHE_KEYS.BEDS_FACILITIES) ?? []);
  const [showBatchSmartAssign, setShowBatchSmartAssign] = useState(false);
  const [applyingSmartAssign, setApplyingSmartAssign] = useState(false);
  const [batchReconcileTab, setBatchReconcileTab] = useState<'batch-checkout' | 'reconcile' | null>(() => {
    const act = searchParams?.get('action');
    if (act === 'batch-checkout') return 'batch-checkout';
    if (act === 'reconcile') return 'reconcile';
    return null;
  });
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement>(null);
  const [excelMenuOpen, setExcelMenuOpen] = useState(false);
  const excelMenuRef = useRef<HTMLDivElement>(null);
  const [bulkToolsMenuOpen, setBulkToolsMenuOpen] = useState(false);
  const bulkToolsMenuRef = useRef<HTMLDivElement>(null);
  const [disciplineIndex, setDisciplineIndex] = useState<DisciplineLookupIndex | null>(null);

  useEffect(() => {
    setTablePrefs(loadWorkerTablePrefs());
    setSavedViews(loadSavedWorkerViews());
    let active = true;
    fetchDisciplineSummaryIndex()
      .then(idx => {
        if (active) setDisciplineIndex(idx);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Hydrate cloud-synced table prefs & saved views once per logged-in user
  useEffect(() => {
    if (!currentUser?.id || hydratedCloudPrefsUserRef.current === currentUser.id) return;
    if (!preferences || Object.keys(preferences).length === 0) return;
    hydratedCloudPrefsUserRef.current = currentUser.id;
    if (typeof preferences.workerTableCompact === 'boolean') {
      setCompactTableView(preferences.workerTableCompact);
    }
    if (preferences.workerTableDensity || Array.isArray(preferences.workerTableHiddenColumns)) {
      const mergedPrefs: WorkerTablePrefs = {
        density: preferences.workerTableDensity || DEFAULT_WORKER_TABLE_PREFS.density,
        hiddenColumns: (preferences.workerTableHiddenColumns as WorkerTableColumnKey[]) || DEFAULT_WORKER_TABLE_PREFS.hiddenColumns,
      };
      setTablePrefs(mergedPrefs);
      saveWorkerTablePrefs(mergedPrefs);
    }
    if (Array.isArray(preferences.savedWorkerViews) && preferences.savedWorkerViews.length > 0) {
      const hydratedViews = preferences.savedWorkerViews as unknown as SavedWorkerView[];
      setSavedViews(hydratedViews);
      saveSavedWorkerViews(hydratedViews);
    }
  }, [currentUser?.id, preferences]);

  useEffect(() => {
    if (!showColumnPopover) return;
    const handleOutside = (e: MouseEvent) => {
      if (columnPopoverRef.current && !columnPopoverRef.current.contains(e.target as Node)) {
        setShowColumnPopover(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showColumnPopover]);

  useEffect(() => {
    if (!excelMenuOpen && !bulkToolsMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (excelMenuOpen && excelMenuRef.current && !excelMenuRef.current.contains(target)) {
        setExcelMenuOpen(false);
      }
      if (bulkToolsMenuOpen && bulkToolsMenuRef.current && !bulkToolsMenuRef.current.contains(target)) {
        setBulkToolsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [excelMenuOpen, bulkToolsMenuOpen]);

  useEffect(() => {
    let active = true;
    let revision = 0;
    const loadCapacities = () => {
      const request = ++revision;
      fetchFacilitiesList(false)
        .then(list => {
          if (active && request === revision && list) {
            const map = buildRoomCapacityMapFromFacilities(list);
            setCachedData(CACHE_KEYS.BEDS_CAPACITIES, map);
            setCachedData(CACHE_KEYS.BEDS_FACILITIES, list);
            setRoomCapacities(map);
            setFacilitiesCatalog(list);
          }
        })
        .catch(() => {});
    };
    loadCapacities();
    if (typeof window !== 'undefined') {
      window.addEventListener('ktx_facilities_updated', loadCapacities);
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('ktx_facilities_updated', loadCapacities);
      }
    };
  }, []);

  // Audit logging must never interrupt the primary operation.
  const writeAuditLog = useCallback((actionType: 'CREATE' | 'UPDATE' | 'DELETE' | 'IMPORT', details: string) => {
    try {
      const performerEmail = currentUser?.email ?? 'unknown';
      const timestamp = formatDateVN(nowVN());
      addLog(performerEmail, actionType, `[${timestamp}] ${details}`);
    } catch {
      // Logging failure is intentionally ignored so the user operation succeeds.
    }
  }, [addLog, currentUser]);

  // Handle URL filter params from dashboard / operational alerts / Command Palette & URL reload
  const lastSyncedQsRef = useRef<string | null>(null);
  const urlHydratedRef = useRef(false);

  useEffect(() => {
    const rawQs = searchParams?.toString() || '';
    if (lastSyncedQsRef.current !== null && rawQs === lastSyncedQsRef.current) {
      return;
    }

    const filterParam = searchParams?.get('filter');
    const ktxParam = searchParams?.get('ktx');
    const buildingParam = searchParams?.get('building');
    const roomParam = searchParams?.get('room');
    const platoonParam = searchParams?.get('platoon');
    const toTruongParam = searchParams?.get('toTruong');
    const provinceParam = searchParams?.get('province');
    const tamTruParam = searchParams?.get('tamTru');
    const searchParam = searchParams?.get('search');
    const pageParam = searchParams?.get('page');

    const hasAnyFilterParam = Boolean(
      filterParam ||
      ktxParam ||
      buildingParam ||
      roomParam ||
      platoonParam ||
      toTruongParam ||
      provinceParam ||
      tamTruParam ||
      searchParam ||
      pageParam
    );

    if (hasAnyFilterParam || urlHydratedRef.current) {
      setFilters({
        ...DEFAULT_FILTERS,
        ...(filterParam === 'missing_room' || filterParam === 'no_room'
          ? { profileStatus: 'no_room' }
          : filterParam === 'missing_cccd_sdt' || filterParam === 'full'
          ? { profileStatus: filterParam }
          : {}),
        ...(ktxParam ? { ktx: ktxParam } : {}),
        ...(buildingParam ? { building: buildingParam } : {}),
        ...(roomParam ? { room: roomParam } : {}),
        ...(platoonParam ? { platoon: platoonParam } : {}),
        ...(toTruongParam ? { toTruong: toTruongParam } : {}),
        ...(provinceParam ? { province: provinceParam } : {}),
        ...(tamTruParam === 'registered' || tamTruParam === 'unregistered' || tamTruParam === 'overdue'
          ? { tamTruStatus: tamTruParam }
          : {}),
        ...(searchParam ? { search: searchParam } : {}),
      });
      const parsedPage = pageParam ? parseInt(pageParam, 10) : 1;
      setPage(Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1);
    }
    urlHydratedRef.current = true;
    lastSyncedQsRef.current = rawQs;
  }, [searchParams]);

  // Sync current filters & page back to URL cleanly without triggering Next navigation reload
  useEffect(() => {
    if (!urlHydratedRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (hubTab !== 'residents') params.set('tab', hubTab);
    if (hubTab === 'tam_tru' && searchParams?.get('overdue') === '1') params.set('overdue', '1');
    const viewParam = searchParams?.get('view');
    if (viewParam) params.set('view', viewParam);
    if (filters.search) params.set('search', filters.search);
    if (filters.ktx) params.set('ktx', filters.ktx);
    if (filters.building) params.set('building', filters.building);
    if (filters.room) params.set('room', filters.room);
    if (filters.platoon) params.set('platoon', filters.platoon);
    if (filters.profileStatus) params.set('filter', filters.profileStatus);
    if (filters.toTruong) params.set('toTruong', filters.toTruong);
    if (filters.province) params.set('province', filters.province);
    if (filters.tamTruStatus) params.set('tamTru', filters.tamTruStatus);
    if (page > 1) params.set('page', String(page));

    const nextQs = params.toString();
    if (nextQs === lastSyncedQsRef.current) return;
    lastSyncedQsRef.current = nextQs;
    const nextUrl = nextQs ? `${window.location.pathname}?${nextQs}` : window.location.pathname;
    window.history.replaceState(null, '', nextUrl);
  }, [filters, page, searchParams, hubTab]);

  // Keep hubTab synced with ?tab= deep links
  useEffect(() => {
    const t = searchParams?.get('tab');
    if (t === 'tam_tru' || t === 'teams') {
      setHubTab(t);
    } else if (t === 'residents') {
      setHubTab('residents');
    }
  }, [searchParams]);

  // Open WorkerDetailModal directly once per ?view=workerId param from CommandPalette
  const lastHandledViewRef = useRef<string | null>(null);
  useEffect(() => {
    const viewId = searchParams?.get('view');
    if (!viewId) {
      lastHandledViewRef.current = null;
      return;
    }
    if (lastHandledViewRef.current === viewId || workers.length === 0) return;
    const match = workers.find(w => w.id === viewId);
    if (match) {
      lastHandledViewRef.current = viewId;
      setViewingWorker(match);
    }
  }, [searchParams, workers]);

  // Handle CommandPalette quick operational shortcuts (?quick=..., ?open=..., ?action=...)
  useEffect(() => {
    const quickParam = searchParams?.get('quick');
    if (quickParam === 'overdue_tamtru') {
      setQuickChip('overdue_tamtru');
      setPage(1);
    } else if (quickParam === 'missing_info' || quickParam === 'missing_cccd_phone') {
      setQuickChip('missing_cccd_phone');
      setPage(1);
    } else if (quickParam === 'no_bed') {
      setQuickChip('no_bed');
      setPage(1);
    } else if (quickParam === 'today' || quickParam === 'entered_today') {
      setQuickChip('entered_today');
      setPage(1);
    }

    const openParam = searchParams?.get('open');
    if (openParam === 'hygiene') {
      setShowDataHygiene(true);
    } else if (openParam === 'reentry') {
      setShowQuickReentry(true);
    }

    const actParam = searchParams?.get('action');
    if (actParam === 'batch-checkout' || actParam === 'reconcile') {
      setBatchReconcileTab(actParam);
    } else if (actParam === 'add') {
      setReentryPrefill(null);
      setShowAddModal(true);
    }
  }, [searchParams]);

  // Sync GlobalTopBar KTX Scope with worker table filter
  useEffect(() => {
    const hasExplicitUrlKtx = Boolean(searchParams?.get('ktx'));
    if (prevGlobalKtxRef.current === null) {
      prevGlobalKtxRef.current = selectedKtxScope;
      if (!hasExplicitUrlKtx && selectedKtxScope && selectedKtxScope !== 'all') {
        setFilters(prev => (prev.ktx === selectedKtxScope ? prev : { ...prev, ktx: selectedKtxScope, building: '', room: '', toTruong: '' }));
      }
      return;
    }
    if (prevGlobalKtxRef.current !== selectedKtxScope) {
      prevGlobalKtxRef.current = selectedKtxScope;
      const nextKtx = selectedKtxScope === 'all' ? '' : selectedKtxScope;
      setFilters(prev => (prev.ktx === nextKtx ? prev : { ...prev, ktx: nextKtx, building: '', room: '', toTruong: '' }));
      setPage(1);
    }
  }, [selectedKtxScope, searchParams]);

  const hiddenColumnsSet = useMemo(() => new Set<string>(tablePrefs.hiddenColumns), [tablePrefs.hiddenColumns]);

  const toggleTableColumn = useCallback((col: WorkerTableColumnKey) => {
    setTablePrefs(prev => {
      const exists = prev.hiddenColumns.includes(col);
      const hiddenColumns = exists
        ? prev.hiddenColumns.filter(c => c !== col)
        : [...prev.hiddenColumns, col];
      const next: WorkerTablePrefs = { ...prev, hiddenColumns };
      saveWorkerTablePrefs(next);
      void updatePreferences({ workerTableHiddenColumns: hiddenColumns });
      return next;
    });
  }, [updatePreferences]);

  const updateTableDensity = useCallback((density: WorkerTableDensity) => {
    setTablePrefs(prev => {
      const next: WorkerTablePrefs = { ...prev, density };
      saveWorkerTablePrefs(next);
      void updatePreferences({ workerTableDensity: density });
      return next;
    });
  }, [updatePreferences]);

  const resetTablePrefs = useCallback(() => {
    saveWorkerTablePrefs(DEFAULT_WORKER_TABLE_PREFS);
    setTablePrefs(DEFAULT_WORKER_TABLE_PREFS);
    void updatePreferences({
      workerTableDensity: DEFAULT_WORKER_TABLE_PREFS.density,
      workerTableHiddenColumns: DEFAULT_WORKER_TABLE_PREFS.hiddenColumns,
    });
    toast.info('Đã khôi phục cấu hình cột & mật độ mặc định');
  }, [updatePreferences]);

  const handleSaveCurrentView = useCallback(() => {
    const trimmed = newViewName.trim();
    if (!trimmed) {
      toast.warning('Nhập tên bộ lọc muốn lưu');
      return;
    }
    const mappedChip: SavedWorkerView['quickChip'] =
      quickChip === 'missing_cccd_phone'
        ? 'missing_info'
        : quickChip === 'entered_today'
        ? 'today'
        : quickChip;
    const entry: SavedWorkerView = {
      id: `view-${Date.now()}`,
      name: trimmed,
      filters: { ...filters },
      quickChip: mappedChip,
      createdAt: Date.now(),
    };
    setSavedViews(prev => {
      const next = [entry, ...prev.filter(v => v.name.toLowerCase() !== trimmed.toLowerCase())].slice(0, 12);
      saveSavedWorkerViews(next);
      void updatePreferences({ savedWorkerViews: next as unknown as NonNullable<typeof preferences.savedWorkerViews> });
      return next;
    });
    setNewViewName('');
    setShowSaveViewInput(false);
    toast.success(`Đã lưu bộ lọc "${trimmed}" (đồng bộ theo tài khoản)`);
  }, [newViewName, filters, quickChip, updatePreferences, preferences]);

  const handleApplySavedView = useCallback((view: SavedWorkerView) => {
    setFilters({ ...DEFAULT_FILTERS, ...view.filters });
    const mappedChip =
      view.quickChip === 'missing_info'
        ? 'missing_cccd_phone'
        : view.quickChip === 'today'
        ? 'entered_today'
        : view.quickChip;
    setQuickChip(mappedChip);
    setPage(1);
    toast.info(`Đã áp dụng bộ lọc "${view.name}"`);
  }, []);

  const handleDeleteSavedView = useCallback((id: string) => {
    setSavedViews(prev => {
      const next = prev.filter(v => v.id !== id);
      saveSavedWorkerViews(next);
      void updatePreferences({ savedWorkerViews: next as unknown as NonNullable<typeof preferences.savedWorkerViews> });
      return next;
    });
  }, [updatePreferences, preferences]);

  const noKtxCount = useMemo(
    () =>
      workers.filter(
        w =>
          (!w.ktx || w.ktx.trim() === '') &&
          !w.ngayRaKTX &&
          !w.ghiChu?.includes('[Đã Check-out') &&
          !w.ghiChu?.includes('[CHECKOUT]')
      ).length,
    [workers]
  );

  const searchIndexById = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workers) {
      map.set(
        w.id,
        removeAccents(
          `${w.hoVaTen || ''} ${w.maNV || ''} ${w.cccd || ''} ${w.soDienThoai || ''} ${w.toTruong || ''} ${w.day || ''} ${w.phongSo || ''} ${w.hoKhauTinh || ''}`
        )
      );
    }
    return map;
  }, [workers]);

  const deferredSearch = useDeferredValue(filters.search);

  const {visible:hubVisible,zones:reviewZones,preview:reviewHidden,loading:reviewLoading}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  const filtered = useMemo(() => {
    let list = workers.filter(w=>hubVisible(w.ktx));
    const s = removeAccents(deferredSearch);
    if (s) {
      list = list.filter(w => (searchIndexById.get(w.id) || '').includes(s));
    }
    if (filters.ktx) list = list.filter(w => w.ktx === filters.ktx);
    if (filters.building) list = list.filter(w => w.day === filters.building);
    if (filters.room) {
      const normR = normalizePhong(filters.room);
      list = list.filter(w => w.phongSo === filters.room || normalizePhong(w.phongSo) === normR);
    }
    if (filters.platoon === '__none__') list = list.filter(w => !w.tieuDoan);
    else if (filters.platoon) list = list.filter(w => w.tieuDoan === filters.platoon);
    if (filters.profileStatus) list = list.filter(w => getProfileStatus(w) === filters.profileStatus);
    // Tổ Trưởng filter: exact match or accent-insensitive match
    if (filters.toTruong) {
      const target = removeAccents(filters.toTruong);
      list = list.filter(w => removeAccents(w.toTruong || '') === target || removeAccents(w.toTruong || '').includes(target));
    }
    if (filters.province) {
      const targetProv = removeAccents(filters.province);
      list = list.filter(w => removeAccents(w.hoKhauTinh || '').includes(targetProv));
    }
    if (filters.tamTruStatus === 'overdue') {
      list = list.filter(w => {
        if ((w.tamTruStatus || 'unregistered') === 'registered') return false;
        if (w.ngayRaKTX || w.ghiChu?.includes('[Đã Check-out') || w.ghiChu?.includes('[CHECKOUT]')) return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > policy.tamTruOverdueDays;
      });
    } else if (filters.tamTruStatus) {
      list = list.filter(w => (w.tamTruStatus || 'unregistered') === filters.tamTruStatus);
    }
    if (hubTab === 'tam_tru' && tamTruCardFilter === 'overdue3') {
      list = list.filter(w => {
        if (w.ngayRaKTX || (w.tamTruStatus || 'unregistered') === 'registered') return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > policy.tamTruOverdueDays;
      });
    } else if (hubTab === 'tam_tru' && (tamTruCardFilter === 'expiring' || tamTruCardFilter === 'expired')) {
      list = list.filter(w => {
        if (w.ngayRaKTX || w.tamTruStatus !== 'registered') return false;
        return getDateExpiryStatus(w.tamTruHetHan, 15).state === tamTruCardFilter;
      });
    }

    // 1-Tap Quick Smart Filter Chips
    if (quickChip === 'overdue_tamtru') {
      list = list.filter(w => {
        if ((w.tamTruStatus || 'unregistered') === 'registered' || w.ngayRaKTX) return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days !== null && days > policy.tamTruOverdueDays;
      });
    } else if (quickChip === 'missing_cccd_phone') {
      list = list.filter(w => {
        if (w.ngayRaKTX) return false;
        const cccdLen = (w.cccd || '').replace(/\D/g, '').length;
        const phoneLen = (w.soDienThoai || '').replace(/\D/g, '').length;
        return cccdLen < 9 || phoneLen < 9;
      });
    } else if (quickChip === 'entered_today') {
      list = list.filter(w => {
        if (w.ngayRaKTX) return false;
        const days = residenceDaysVN(w.ngayVaoKTX);
        return days === 0;
      });
    } else if (quickChip === 'no_bed') {
      list = list.filter(w => isActiveResident(w) && !(w.giuong || '').trim());
    }

    list.sort((a, b) => {
      if (sortKey === 'stt') {
        const cmp = Number(a.stt ?? 0) - Number(b.stt ?? 0);
        return sortDir === 'asc' ? cmp : -cmp;
      }
      const av = String(a[sortKey] ?? '');
      const bv = String(b[sortKey] ?? '');
      const cmp = av.localeCompare(bv, 'vi', { numeric: true, sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [hubVisible,workers, searchIndexById, deferredSearch, filters.ktx, filters.building, filters.room, filters.platoon, filters.profileStatus, filters.toTruong, filters.province, filters.tamTruStatus, quickChip, sortKey, sortDir, hubTab, tamTruCardFilter, policy.tamTruOverdueDays]);

  const hygieneStats = useMemo(
    () => analyzeWorkerHygiene(workers, policy.tamTruOverdueDays),
    [workers, policy.tamTruOverdueDays]
  );
  const enteredTodayCount = useMemo(
    () => workers.filter(w => isActiveResident(w) && residenceDaysVN(w.ngayVaoKTX) === 0).length,
    [workers]
  );

  const handleBulkMarkTamTruByIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const userEmail = currentUser?.email ?? 'unknown';
      const userName = currentUser?.name ?? userEmail;
      const now = formatDateVN(nowVN());
      try {
        let updatedCount = ids.length;
        const rpcRes = await bulkUpdateTamTruAtomic({
          workerIds: ids,
          status: 'registered',
          sourceLabel: 'Đánh dấu nhanh Đã ĐK',
        });
        if (rpcRes.rpcMissing) {
          await bulkUpdateWorkers(ids, { tamTruStatus: 'registered' });
        } else if (!rpcRes.ok) {
          throw new Error(rpcRes.error || 'Không thể cập nhật tạm trú hàng loạt.');
        } else {
          updatedCount = rpcRes.updatedCount ?? ids.length;
          await refreshWorkers();
        }
        addLog(
          `${userName} (${userEmail})`,
          'Đổi trạng thái tạm trú',
          `[${now}] Đánh dấu Đã ĐK tạm trú hàng loạt cho ${updatedCount} công nhân`
        );
        toast.success(`Đã đánh dấu ${updatedCount} công nhân sang "Đã ĐK tạm trú"`);
      } catch (err) {
        toast.error(`Lỗi cập nhật tạm trú: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
      }
    },
    [currentUser, bulkUpdateWorkers, refreshWorkers, addLog]
  );

  const isVirtualAllMode = pageSize === 0;
  const totalPages = isVirtualAllMode ? 1 : Math.ceil(filtered.length / pageSize);
  const paginated = isVirtualAllMode ? filtered : filtered.slice((page - 1) * pageSize, page * pageSize);
  // Row offset for sequential STT: first row on current page = (page-1)*pageSize + 1
  const rowOffset = isVirtualAllMode ? 0 : (page - 1) * pageSize;

  const handleSort = useCallback((key: keyof Worker) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  }, [sortKey]);

  const checkRoomCapacity = useCallback((ktx: string, day: string, phongSo: string, excludeId?: string): { count: number; capacity: number; overCapacity: boolean } => {
    const normP = normalizePhong(phongSo);
    const count = workers.filter(w =>
      w.ktx === ktx && w.day === day && (w.phongSo === phongSo || normalizePhong(w.phongSo) === normP) && w.id !== excludeId
    ).length;
    const capacity = resolveRoomCapacity(roomCapacities, ktx, day, phongSo, DEFAULT_ROOM_CAPACITY);
    return { count, capacity, overCapacity: count >= capacity };
  }, [workers, roomCapacities]);

  const handleSave = useCallback(async (rawData: Worker): Promise<boolean> => {
    const baseKtx = normalizeKtxLabel(rawData.ktx || '');
    const normalizedKtx = resolveCanonicalKtxName(baseKtx) || baseKtx;
    const normalizedDay = normalizeDayLabel(rawData.day || '');
    const data: Worker = {
      ...rawData,
      ktx: normalizedKtx,
      day: normalizedDay,
      khoaTraCuu: `${normalizedKtx}|${normalizedDay}|${rawData.phongSo || ''}`,
    };
    const old = workers.find(w => w.id === data.id);
    const isNew = !old;

    if (!isAdmin) {
      const scopeHint = formatAssignedBlocksSummary(currentUser?.assignedBlocks);
      if (!isNew && old && !canWriteBlock(old.day, old.ktx)) {
        toast.error(
          `Bạn không có quyền sửa công nhân đang thuộc ${old.ktx} - ${old.day}. Phạm vi phụ trách: ${scopeHint}.`
        );
        return false;
      }
      if (!canWriteBlock(data.day, data.ktx)) {
        toast.error(
          `Bạn không có quyền ${isNew ? 'thêm' : 'chuyển'} công nhân ở ${data.ktx} - ${data.day}. Phạm vi phụ trách: ${scopeHint}.`
        );
        return false;
      }
    }

    // Soft capacity & bed reservation warning
    const isBedAssigned = Boolean(data.ktx && data.day && data.phongSo && (data.giuong || '').trim());
    const isBedChanged = Boolean(
      isBedAssigned &&
      (isNew ||
        !old ||
        old.ktx !== data.ktx ||
        old.day !== data.day ||
        old.phongSo !== data.phongSo ||
        (old.giuong || '').trim() !== (data.giuong || '').trim())
    );
    if (isBedChanged) {
      const activeRes = await findActiveReservationForBed({
        ktx: data.ktx,
        day: data.day,
        phong_so: data.phongSo,
        giuong: data.giuong || '',
      });
      if (activeRes) {
        const wUnit = removeAccents((data.donVi || '').trim()).toLowerCase();
        const rGroup = removeAccents((activeRes.group_name || '').trim()).toLowerCase();
        const sameGroup = Boolean(wUnit && rGroup) && (rGroup.includes(wUnit) || wUnit.includes(rGroup));
        if (!sameGroup) {
          toast.warning(
            `Giường ${data.giuong} (${data.day} · P.${data.phongSo}) đang giữ chỗ cho "${activeRes.group_name}" (${activeRes.expected_date}) — sẽ tự chốt giữ chỗ khi lưu.`
          );
        }
      }
    }

    if (!isNew && old) {
      const isRoomChange = old.ktx !== data.ktx || old.day !== data.day || old.phongSo !== data.phongSo;
      if (isRoomChange) {
        const { count, capacity, overCapacity } = checkRoomCapacity(data.ktx, data.day, data.phongSo, data.id);
        if (capacity <= 0) {
          toast.warning(`⚠️ Phòng ${data.phongSo} hiện có 0 giường (chưa lắp đặt) — hãy kiểm tra lại Cơ Sở Vật Chất.`);
        } else if (overCapacity) {
          toast.warning(`⚠️ Phòng quá tải: ${count + 1}/${capacity} người — vẫn lưu được.`);
        }
      }
    } else {
      const { count, capacity, overCapacity } = checkRoomCapacity(data.ktx, data.day, data.phongSo);
      if (capacity <= 0) {
        toast.warning(`⚠️ Phòng ${data.phongSo} hiện có 0 giường (chưa lắp đặt) — hãy kiểm tra lại Cơ Sở Vật Chất.`);
      } else if (overCapacity) {
        toast.warning(`⚠️ Phòng quá tải: ${count + 1}/${capacity} người — vẫn lưu được.`);
      }
    }

    try {
      if (isNew) {
        await addWorker(data);
        // Instant movement log: +Vào
        writeAuditLog('CREATE', `Thêm công nhân: ${data.hoVaTen} (Mã NV: ${data.maNV || data.cccd || 'N/A'})`);
        toast.success('Đã thêm công nhân mới');
      } else {
        const isRoomChange = Boolean(old && (old.ktx !== data.ktx || old.day !== data.day || old.phongSo !== data.phongSo));
        await updateWorker(data);
        if (isRoomChange) {
          // Instant movement log: Chuyển phòng
          writeAuditLog('UPDATE', `Cập nhật công nhân: ${data.hoVaTen} (Mã NV: ${data.maNV || data.cccd || 'N/A'}) — chuyển phòng`);
        } else {
          writeAuditLog('UPDATE', `Cập nhật công nhân: ${data.hoVaTen} (Mã NV: ${data.maNV || data.cccd || 'N/A'})`);
        }
        toast.success('Đã cập nhật thông tin công nhân');
      }
      if (isBedChanged) {
        void fulfillReservationForBed(
          { ktx: data.ktx, day: data.day, phong_so: data.phongSo, giuong: data.giuong || '' },
          data.id
        );
      }
    } catch (err) {
      toast.error(`Lỗi: ${err instanceof Error ? err.message : 'Không thể lưu dữ liệu'}`);
      return false;
    }

    setEditingWorker(null);
    setShowAddModal(false);
    setReentryPrefill(null);
    return true;
  }, [workers, currentUser, writeAuditLog, checkRoomCapacity, addWorker, updateWorker, isAdmin, canWriteBlock]);

  const handleDelete = useCallback(async (targets: Worker | Worker[], payload: DepartureConfirmPayload) => {
    const arr = Array.isArray(targets) ? targets : [targets];
    const ids = arr.map(t => t.id);
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const reason = payload.reason;
    const reasonLabel = DEPARTURE_REASON_META[reason]?.label ?? 'Khác';
    const archiveForRestore = payload?.archiveForRestore ?? true;
    try {
      const selectedIds=new Set(ids)
      if(!ids.length||selectedIds.size!==ids.length||arr.some(w=>!isAdmin&&!canWriteBlock(w.day,w.ktx)))throw new Error('Kiểm tra lại quyền xử lý danh sách.')
      const live=new Map(workers.map(w=>[w.id,w]))
      if(arr.some(w=>!live.has(w.id)||live.get(w.id)?.updatedAt!==w.updatedAt))throw new Error('Hồ sơ đã thay đổi. Hãy chọn lại.')
      if((arr.length>1||!archiveForRestore)&&!(await confirmDialog({title:archiveForRestore?'Xác nhận chuyển ra':'Xác nhận xóa hồ sơ',message:(archiveForRestore?'Chuyển ra: ':'Xóa hẳn: ')+arr.length+' hồ sơ · '+arr.filter(w=>w.giuong).length+' có giường · '+arr.filter(w=>w.tamTruStatus==='registered').length+' đã đăng ký tạm trú. Tiếp tục?',confirmLabel:archiveForRestore?'Chuyển ra':'Xóa hẳn',tone:'danger'})))return
      if (archiveForRestore && !syncV3) {
        await recordDepartedWorkers(arr, {
          reason,
          note: payload?.note,
          departedDate: payload?.departedDate,
          actor: userName,
        });
      }
      await deleteWorkers(ids,archiveForRestore && syncV3 ? {...payload,versions:new Map(arr.map(w=>[w.id,w.updatedAt]))} : undefined);
      setSelectedIds(new Set());
      setDeleteTarget(null);
      arr.forEach(w => {
        writeAuditLog(
          'DELETE',
          `${archiveForRestore ? `Chuyển ra (${reasonLabel})` : 'Xóa hồ sơ'}: ${w.hoVaTen} (Mã NV: ${w.maNV || w.cccd || 'N/A'})${payload?.note ? ` · ${payload.note}` : ''}`
        );
      });
      toast.success(
        archiveForRestore
          ? `Đã chuyển ${ids.length} công nhân sang Điều chuyển · Nghỉ việc (${reasonLabel}, lưu 60 ngày)`
          : `Đã xóa hẳn ${ids.length} hồ sơ công nhân`
      );
    } catch (err) {
      toast.error(`Lỗi xử lý: ${err instanceof Error ? err.message : 'Không thể thực hiện'}`);
    }
  }, [currentUser, writeAuditLog, deleteWorkers,workers,isAdmin,canWriteBlock]);

  const handleBulkDeleteByFilter = useCallback(async (ids: string[]) => {
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    const chosen=new Set(ids)
    const targets = workers.filter(w => chosen.has(w.id))
    if(!ids.length||targets.length!==ids.length||targets.some(w=>!isAdmin&&!canWriteBlock(w.day,w.ktx)))throw new Error('Phạm vi đã thay đổi. Chọn lại hồ sơ.')
    if(!(await confirmDialog({title:'Xóa hàng loạt theo bộ lọc',message:'Xóa '+ids.length+' hồ sơ theo bộ lọc? Có '+targets.filter(w=>w.giuong).length+' hồ sơ gắn giường. Nếu nghỉ việc, hãy dùng Điều chuyển · Nghỉ việc.',confirmLabel:'Xóa '+ids.length+' hồ sơ',tone:'danger'})))throw new Error('Đã hủy xóa.')
    await deleteWorkers(ids);
    setSelectedIds(new Set());
    writeAuditLog('DELETE', `Xóa hàng loạt ${ids.length} công nhân theo bộ lọc`);
    targets.forEach(w => {
      writeAuditLog('DELETE', `Xóa công nhân: ${w.hoVaTen} (Mã NV: ${w.maNV || w.cccd || 'N/A'})`);
    });
  }, [currentUser, writeAuditLog, deleteWorkers, workers,canWriteBlock,isAdmin]);

  const handleDeleteAll = useCallback(async () => {
    setDeleteAllLoading(true);
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    try {
      await deleteAllWorkers();
      writeAuditLog('DELETE', 'Xóa toàn bộ danh sách công nhân');
      setShowDeleteAll(false);
      setSelectedIds(new Set());
      setPage(1);
      toast.success('Đã xóa sạch dữ liệu công nhân.', { duration: 5000 });
    } catch (err) {
      toast.error(`Lỗi xóa tất cả: ${err instanceof Error ? err.message : 'Không thể xóa'}`);
    } finally {
      setDeleteAllLoading(false);
    }
  }, [currentUser, writeAuditLog, deleteAllWorkers]);

  const handleToggleTamTru = useCallback(async (worker: Worker) => {
    const prevStatus: 'registered' | 'unregistered' =
      worker.tamTruStatus === 'registered' ? 'registered' : 'unregistered';
    const newStatus: 'registered' | 'unregistered' =
      prevStatus === 'registered' ? 'unregistered' : 'registered';
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    try {
      await updateTamTruStatus(worker.id, newStatus);
      addLog(
        `${userName} (${userEmail})`,
        'Đổi trạng thái tạm trú',
        `[${now}] ${worker.hoVaTen} (${worker.maNV || 'N/A'}): ${prevStatus === 'registered' ? 'Đã ĐK → Chưa ĐK' : 'Chưa ĐK → Đã ĐK'}`
      );
      toast.success(
        `${worker.hoVaTen}: ${newStatus === 'registered' ? 'Đã đăng ký tạm trú' : 'Chưa đăng ký tạm trú'}`,
        {
          duration: 6000,
          action: {
            label: 'Hoàn tác',
            onClick: () => {
              void updateTamTruStatus(worker.id, prevStatus)
                .then(() => {
                  toast.info(`Đã hoàn tác tạm trú của ${worker.hoVaTen}`);
                })
                .catch(() => {
                  toast.error('Không thể hoàn tác trạng thái tạm trú');
                });
            },
          },
        }
      );
    } catch (err) {
      toast.error(`Lỗi: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    }
  }, [currentUser, addLog, updateTamTruStatus]);

  const handleBulkAssignKtx = useCallback(async (ids: string[], ktxValue: string) => {
    await bulkUpdateKtx(ids, ktxValue);
    writeAuditLog('UPDATE', `Gán ${ids.length} công nhân về ${ktxValue}`);
  }, [bulkUpdateKtx, writeAuditLog]);

  const handleConfirmTamTruBatchUpdate = useCallback(
    async (payload: TamTruBatchUpdatePayload) => {
      if (payload.ids.length === 0) return;
      const userEmail = currentUser?.email ?? 'unknown';
      const userName = currentUser?.name ?? userEmail;
      const now = formatDateVN(nowVN());
      try {
        let updatedCount = payload.ids.length;
        const rpcRes = await bulkUpdateTamTruAtomic({
          workerIds: payload.ids,
          status: payload.tamTruStatus,
          loai: payload.tamTruLoai,
          ngayDK: payload.tamTruNgayDK,
          hetHan: payload.tamTruHetHan,
          maHoSo: payload.tamTruMaHoSo,
          sourceLabel: payload.sourceLabel,
        });

        if (rpcRes.rpcMissing) {
          await bulkUpdateWorkers(payload.ids, {
            tamTruStatus: payload.tamTruStatus,
            ...(payload.tamTruLoai !== undefined ? { tamTruLoai: payload.tamTruLoai } : {}),
            ...(payload.tamTruNgayDK !== undefined ? { tamTruNgayDK: payload.tamTruNgayDK } : {}),
            ...(payload.tamTruHetHan !== undefined ? { tamTruHetHan: payload.tamTruHetHan } : {}),
            ...(payload.tamTruMaHoSo !== undefined ? { tamTruMaHoSo: payload.tamTruMaHoSo } : {}),
          });
        } else if (!rpcRes.ok) {
          throw new Error(rpcRes.error || 'Không thể cập nhật tạm trú hàng loạt.');
        } else {
          updatedCount = rpcRes.updatedCount ?? payload.ids.length;
          await refreshWorkers();
        }

        const metaParts = [
          payload.tamTruNgayDK ? `Ngày ĐK ${payload.tamTruNgayDK}` : '',
          payload.tamTruHetHan ? `Hạn ${payload.tamTruHetHan}` : '',
          payload.tamTruMaHoSo ? `Mã HS ${payload.tamTruMaHoSo}` : '',
        ].filter(Boolean);
        addLog(
          `${userName} (${userEmail})`,
          'Đổi trạng thái tạm trú',
          `[${now}] ${payload.sourceLabel}: cập nhật ${updatedCount} công nhân → ${
            payload.tamTruStatus === 'registered' ? 'Đã ĐK tạm trú' : 'Chưa ĐK tạm trú'
          }${metaParts.length > 0 ? ` (${metaParts.join(' · ')})` : ''}`
        );
        setSelectedIds(new Set());
        toast.success(
          `Đã cập nhật ${updatedCount} công nhân sang "${
            payload.tamTruStatus === 'registered' ? 'Đã ĐK tạm trú' : 'Chưa ĐK tạm trú'
          }"${payload.tamTruHetHan ? ` (hạn ${payload.tamTruHetHan})` : ''}`
        );
      } catch (err) {
        toast.error(`Lỗi cập nhật hàng loạt: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
        throw err;
      }
    },
    [currentUser, bulkUpdateWorkers, refreshWorkers, addLog]
  );

  const handleBulkTamTru = useCallback(async (status: 'registered' | 'unregistered') => {
    const selected = workers.filter(w => selectedIds.has(w.id));
    const authorized = selected.filter(w => isAdmin || canWriteBlock(w.day, w.ktx));
    if (authorized.length === 0) {
      toast.error('Bạn không có quyền cập nhật trạng thái tạm trú cho các công nhân đã chọn.');
      return;
    }
    const ids = authorized.map(w => w.id);
    if (status === 'registered') {
      // Open batch details modal so staff can set 1-time Ngày ĐK, Hạn tạm trú & Mã hồ sơ DVC
      setTamTruBatchState({ open: true, targetIds: ids, initialTab: 'selected' });
      return;
    }
    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());
    try {
      let updatedCount = ids.length;
      const rpcRes = await bulkUpdateTamTruAtomic({
        workerIds: ids,
        status,
        sourceLabel: 'Cập nhật hàng loạt',
      });
      if (rpcRes.rpcMissing) {
        await bulkUpdateWorkers(ids, { tamTruStatus: status });
      } else if (!rpcRes.ok) {
        throw new Error(rpcRes.error || 'Không thể cập nhật tạm trú hàng loạt.');
      } else {
        updatedCount = rpcRes.updatedCount ?? ids.length;
        await refreshWorkers();
      }
      addLog(
        `${userName} (${userEmail})`,
        'Đổi trạng thái tạm trú',
        `[${now}] Cập nhật hàng loạt ${updatedCount} công nhân → Chưa ĐK tạm trú`
      );
      setSelectedIds(new Set());
      toast.success(`Đã cập nhật ${updatedCount} công nhân sang "Chưa ĐK tạm trú"`);
    } catch (err) {
      toast.error(`Lỗi cập nhật hàng loạt: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    }
  }, [workers, selectedIds, isAdmin, canWriteBlock, currentUser, bulkUpdateWorkers, refreshWorkers, addLog]);

  const handleBulkTransfer = useCallback(async (target: {
    ktx: string;
    day: string;
    phongSo: string;
    tieuDoanMode: 'keep' | 'clear' | 'set';
    tieuDoan: string;
  }) => {
    const selected = workers.filter(w => selectedIds.has(w.id));
    const authorized = selected.filter(w => isAdmin || canWriteBlock(w.day, w.ktx));
    if (authorized.length === 0) {
      toast.error('Không có công nhân hợp lệ trong phạm vi quyền của bạn.');
      return;
    }
    if (!isAdmin && !canWriteBlock(target.day, target.ktx)) {
      toast.error(`Bạn không có quyền chuyển công nhân sang ${target.ktx} - ${target.day}.`);
      return;
    }

    const ids = authorized.map(w => w.id);
    const authIdSet = new Set(ids);
    const normR = normalizePhong(target.phongSo);
    const currentDestCount = workers.filter(
      w =>
        !authIdSet.has(w.id) &&
        w.ktx === target.ktx &&
        w.day === target.day &&
        normalizePhong(w.phongSo) === normR
    ).length;

    const userEmail = currentUser?.email ?? 'unknown';
    const userName = currentUser?.name ?? userEmail;
    const now = formatDateVN(nowVN());

    try {
      await bulkUpdateWorkers(ids, {
        ktx: target.ktx,
        day: target.day,
        phongSo: target.phongSo,
        ...(target.tieuDoanMode === 'set'
          ? { tieuDoan: target.tieuDoan }
          : target.tieuDoanMode === 'clear'
          ? { tieuDoan: '' }
          : {}),
        clearBedOnMove: true,
      });

      addLog(
        `${userName} (${userEmail})`,
        'Chuyển phòng',
        `[${now}] Chuyển hàng loạt ${ids.length} công nhân sang ${target.ktx} · ${target.day} · ${target.phongSo}${
          target.tieuDoanMode === 'set' ? ` (TĐ ${target.tieuDoan})` : target.tieuDoanMode === 'clear' ? ' (Xóa TĐ)' : ''
        }`
      );

      setSelectedIds(new Set());
      setShowBulkTransfer(false);

      const targetCapacity = resolveRoomCapacity(roomCapacities, target.ktx, target.day, target.phongSo, DEFAULT_ROOM_CAPACITY);
      if (currentDestCount + ids.length > targetCapacity) {
        toast.warning(
          `Đã chuyển ${ids.length} công nhân sang ${target.day} - ${target.phongSo} (Quá tải: ${currentDestCount + ids.length}/${targetCapacity} người)`
        );
      } else {
        toast.success(`Đã chuyển ${ids.length} công nhân sang ${target.ktx} · ${target.day} · ${target.phongSo}`);
      }
    } catch (err) {
      toast.error(`Lỗi chuyển phòng hàng loạt: ${err instanceof Error ? err.message : 'Không thể cập nhật'}`);
    }
  }, [workers, selectedIds, isAdmin, canWriteBlock, currentUser, bulkUpdateWorkers, addLog, roomCapacities]);

  const handleApplyBatchSmartAssign = useCallback(
    async (plan: BatchAssignmentPlanItem[]) => {
      const valid = plan.filter(p => p.assigned !== null);
      if (valid.length === 0) return;
      setApplyingSmartAssign(true);
      try {
        const byId = new Map(workers.map(w=>[w.id,w]));
        const plan = valid.map(item=>{
          const target=item.assigned!;
          const existing=byId.get(item.workerId);
          if(!existing || !(isAdmin || (canWriteBlock(existing.day,existing.ktx) && canWriteBlock(target.day,target.ktx))))
            throw new Error('Phạm vi phân công thay đổi. Hãy tải lại danh sách.');
          return {workerId:item.workerId,...target};
        });
        const okCount = await applyPlacementBatch(plan);
        await refreshWorkers();
        writeAuditLog(
          'UPDATE',
          `Xếp phòng & giường tự động thông minh cho ${okCount} công nhân`
        );
        setSelectedIds(new Set());
        setShowBatchSmartAssign(false);
        toast.success(`Đã xếp phòng & giường tự động cho ${okCount} công nhân!`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi xếp phòng tự động');
      } finally {
        setApplyingSmartAssign(false);
      }
    },
    [workers, isAdmin, canWriteBlock, refreshWorkers, writeAuditLog]
  );

  const handleExport = useCallback(async () => {
    const data = buildFullWorkerExportRows(filtered);
    const vnDate = formatDateVN(nowVN()).replace(/\//g, '-');
    const fileName = `KTX_CongNhan_${vnDate}.xlsx`;
    if (!(await exportToExcel(data, fileName, 'Danh sách'))) return;
    toast.success(`Đã xuất ${filtered.length} bản ghi đầy đủ thông tin CCCD & lưu trú`);
  }, [filtered]);

  const handleImport = useCallback(async (rows: Worker[]) => {
    const proposed = rows.map(r => {
      const baseKtx = normalizeKtxLabel(r.ktx || '');
      const ktx = resolveCanonicalKtxName(baseKtx) || baseKtx;
      const day = normalizeDayLabel(r.day || '');
      return {
        ...r,
        ktx,
        day,
        khoaTraCuu: `${ktx}|${day}|${r.phongSo || ''}`,
      };
    });

    const permitted=proposed.filter(w=>isAdmin||canWriteBlock(w.day,w.ktx))
    if(permitted.length !== proposed.length) throw new Error('Dừng nhập toàn bộ. Có ' + (proposed.length-permitted.length) + ' dòng ngoài phạm vi phụ trách.')
    const review=reviewImport(permitted,workers)
    if(review.errors.length)throw new Error(review.errors.slice(0,5).join(' · ')+(review.errors.length>5?' · Tổng '+review.errors.length+' lỗi':''))
    const normalizedRows=review.checked
    const existing=new Map(workers.map(w=>[w.id,w]))
    const plan=[]
    for(const w of normalizedRows){
      const old=existing.get(w.id)
      if((old&&!isAdmin&&!canWriteBlock(old.day,old.ktx))||(w.ktx&&!hubVisible(w.ktx)))throw new Error('Kiểm tra quyền và khu của hồ sơ trước khi nhập.')
      w.khoaTraCuu=[w.ktx,w.day,w.phongSo||''].join('|')
      if(!old&&w.giuong)plan.push({ktx:w.ktx,day:w.day,room:w.phongSo,bed:w.giuong,workerId:w.id})
    }
    if(plan.length){
      const {validateTargets,fetchRoomAllocationConstraints}=await import('@/lib/smartRoomAssign')
      validateTargets(plan,await fetchRoomAllocationConstraints())
    }
    if(!(await confirmDialog({title:'Kiểm tra trước khi nhập',message:'Thêm mới: '+(normalizedRows.length-review.updates)+' · Cập nhật: '+review.updates+'\nGiữ lại '+review.preserved+' ô đã có dữ liệu · Lưu trong một giao dịch.\nTiếp tục?',confirmLabel:'Nhập dữ liệu',tone:'warning'})))throw new Error('Đã dừng nhập trước khi ghi.')
    const refreshed = await importWorkers(normalizedRows);
    if (!refreshed) {
      toast.warning('Đã lưu toàn bộ. Hãy tải lại danh sách, không nhập lại tệp.');
      return;
    }
    writeAuditLog('IMPORT', `Import ${normalizedRows.length} công nhân từ file Excel/CSV`);
    toast.success(`Đã nhập thành công ${normalizedRows.length} công nhân vào hệ thống`);
  }, [writeAuditLog, importWorkers, isAdmin, canWriteBlock,workers,hubVisible]);

  const hubStats = useMemo(() => {
    const activeResidents = workers.filter(w => isActiveResident(w));
    let tamTruReg = 0;
    let tamTruUnreg = 0;
    let tamTruOverdue3 = 0;
    let tamTruExpiring = 0;
    let tamTruExpired = 0;
    for (const w of activeResidents) {
      if (w.tamTruStatus === 'registered') {
        tamTruReg++;
        const exp = getDateExpiryStatus(w.tamTruHetHan, 15);
        if (exp.state === 'expired') tamTruExpired++;
        else if (exp.state === 'expiring') tamTruExpiring++;
      } else {
        tamTruUnreg++;
        const d = residenceDaysVN(w.ngayVaoKTX);
        if (d !== null && d > policy.tamTruOverdueDays) tamTruOverdue3++;
      }
    }
    return { activeResidents, tamTruReg, tamTruUnreg, tamTruOverdue3, tamTruExpiring, tamTruExpired };
  }, [workers, policy.tamTruOverdueDays]);

  if (loading) {
    return (
      <div className="min-h-screen bg-page text-tx">
        <div className="px-3 sm:px-6 lg:px-8 xl:px-10 py-4 sm:py-5 max-w-screen-2xl mx-auto space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-bdr">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl skeleton-pulse" />
              <div className="h-6 w-48 rounded-lg skeleton-pulse" />
            </div>
            <div className="flex gap-2">
              <div className="h-9 w-28 rounded-xl skeleton-pulse" />
              <div className="h-9 w-36 rounded-xl skeleton-pulse" />
            </div>
          </div>
          <div className="h-14 rounded-2xl border border-bdr bg-surf p-3 flex gap-3">
            {[1, 2, 3, 4].map(i => <div key={i} className="h-8 flex-1 rounded-lg skeleton-pulse" />)}
          </div>
          <div className="rounded-2xl border border-bdr bg-surf p-4 space-y-3">
            {[1, 2, 3, 4, 5, 6, 7, 8].map(i => (
              <div key={i} className="h-10 w-full rounded-lg skeleton-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-transparent text-tx">
      <div className={`px-3 sm:px-6 lg:px-8 xl:px-10 py-3 sm:py-4 max-w-screen-2xl mx-auto space-y-3 transition-[padding] duration-150 ${selectedIds.size > 0 ? 'pb-24' : ''}`}>
        {/* ── Layer 1: Unified Header + 3-Tab Hub Switcher + Actions ── */}
        <div className="pvt-module flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-bdr">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2.5 shrink-0">
              <CraftIconBadge icon={Users} badgeIcon={FileCheck} tone="blue" size="sm" />
              <div className="flex flex-wrap items-baseline gap-2">
                <h1 className="text-base sm:text-lg font-extrabold text-tx tracking-tight whitespace-nowrap">
                  Quản Lý Công Nhân
                </h1>
                <span className="text-xs text-mu font-mono tabular-nums font-semibold whitespace-nowrap">
                  {workers.length.toLocaleString('vi-VN')} hồ sơ
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-surf border border-bdr w-fit overflow-x-auto max-w-full">
              {[
                { id: 'residents' as const, label: 'Đang ở', count: hubStats.activeResidents.length },
                { id: 'tam_tru' as const, label: 'Tạm trú', count: hubStats.tamTruUnreg },
                { id: 'teams' as const, label: 'Tổ đội & Đơn vị', count: undefined },
              ].map(t => {
                const active = hubTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setHubTab(t.id);
                      if (t.id === 'tam_tru' && tamTruCardFilter === 'all' && !filters.tamTruStatus) {
                        setFilters(prev => ({ ...prev, tamTruStatus: 'unregistered' }));
                        setTamTruCardFilter('unregistered');
                        setPage(1);
                      } else if (t.id === 'residents' && tamTruCardFilter !== 'all') {
                        setTamTruCardFilter('all');
                        setFilters(prev => ({ ...prev, tamTruStatus: '' }));
                        setPage(1);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? 'bg-pri text-white shadow-sm' : 'text-mu hover:text-tx hover:bg-act/60'
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.count !== undefined && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          active
                            ? 'text-white/90'
                            : t.id === 'tam_tru' && t.count > 0
                            ? 'text-wn font-extrabold'
                            : 'text-mu'
                        }`}
                      >
                        {t.count.toLocaleString('vi-VN')}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Mobile Compact Action Bar (< lg) ── */}
          <div className="flex lg:hidden items-center gap-2 relative" ref={mobileMoreRef}>
            {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
              <button
                type="button"
                onClick={() => { setReentryPrefill(null); setShowAddModal(true); }}
                className="flex-1 flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl btn-glow-primary text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <Plus size={15} />
                <span>Thêm Công Nhân</span>
              </button>
            )}

            {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
              <button
                type="button"
                onClick={() => setBatchReconcileTab('batch-checkout')}
                className="flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-2 rounded-xl border border-dgr/40 bg-dgrbg/60 text-dgr text-xs font-bold hover:bg-dgrbg transition-colors cursor-pointer whitespace-nowrap"
              >
                <UserMinus size={14} />
                <span>Check-out</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMoreOpen(prev => !prev)}
              aria-label="Thêm thao tác"
              className="relative flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 rounded-xl border border-bdr3 bg-surf text-tx hover:bg-act transition-colors cursor-pointer shrink-0"
            >
              <MoreHorizontal size={18} />
              {isAdmin && noKtxCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] flex items-center justify-center rounded-full bg-dgr text-white text-[10px] font-bold px-1">
                  {noKtxCount}
                </span>
              )}
            </button>

            <AdaptiveActionMenu
              open={mobileMoreOpen}
              onClose={() => setMobileMoreOpen(false)}
              anchorRef={mobileMoreRef}
              title="Thao tác Quản lý Công nhân"
              width={256}
            >
                {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowQuickReentry(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <RotateCcw size={15} className="text-ok shrink-0" />
                    <span>Tái nhập KTX (CN cũ)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); setShowImport(true); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <Upload size={15} className="text-lnk shrink-0" />
                  <span>Nhập từ Excel</span>
                </button>
{isAdmin&&<button type="button" className="flex gap-2 px-3 py-2 text-xs text-tx font-semibold hover:bg-act w-full" onClick={()=>{setMobileMoreOpen(false);setStayReview(true)}}><RotateCcw size={15}/>Kiểm soát lưu trú</button>}
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); handleExport(); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <Download size={15} className="text-lnk shrink-0" />
                  <span>Xuất Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); setShowTamTruExport(true); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <FileCheck size={15} className="text-ok shrink-0" />
                  <span>Xuất danh sách Tạm Trú</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    setTamTruBatchState({ open: true, targetIds: Array.from(selectedIds), initialTab: 'reconcile' });
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-ok hover:bg-okbg/40 text-left cursor-pointer"
                >
                  <CheckCircle2 size={15} className="text-ok shrink-0" />
                  <span>Cập nhật Tạm Trú (Nạp file)</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setMobileMoreOpen(false); setShowAddressStandardize(true); }}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <MapPin size={15} className="text-wn shrink-0" />
                    <span>Chuẩn hóa địa chỉ 2025</span>
                  </span>
                  {addressNeedsReviewCount > 0 && (
                    <span className="text-[11px] font-mono tabular-nums font-bold text-wn">
                      {addressNeedsReviewCount}
                    </span>
                  )}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowBulkAssignKtx(true); }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Building2 size={15} className="text-lnk shrink-0" />
                      <span>Gán KTX hàng loạt</span>
                    </span>
                    {noKtxCount > 0 && (
                      <span className="min-w-[20px] h-5 flex items-center justify-center rounded-full bg-dgr text-white text-[10px] font-bold px-1.5">
                        {noKtxCount}
                      </span>
                    )}
                  </button>
                )}
                {(canBulkDelete || canDeleteAll) && <div className="my-1 border-t border-bdr" />}
                {canBulkDelete && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowBulkDeleteFilter(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-semibold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                  >
                    <Filter size={15} className="shrink-0" />
                    <span>Xóa theo bộ lọc</span>
                  </button>
                )}
                {canDeleteAll && (
                  <button
                    type="button"
                    onClick={() => { setMobileMoreOpen(false); setShowDeleteAll(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-xs font-bold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                  >
                    <Trash2 size={15} className="shrink-0" />
                    <span>Xóa tất cả hồ sơ</span>
                  </button>
                )}
            </AdaptiveActionMenu>
          </div>

          {/* ── Desktop Action Buttons (lg+): Clean 3-Control Architecture ── */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <div className="relative" ref={excelMenuRef}>
              <button
                type="button"
                onClick={() => { setExcelMenuOpen(v => !v); setBulkToolsMenuOpen(false); }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download size={14} className="text-mu" />
                <span>Excel</span>
                <ChevronDown size={13} className={`text-mu transition-transform ${excelMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {excelMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-bdr2 bg-surf shadow-xl py-1.5 z-50">
                  <button
                    type="button"
                    onClick={() => { setExcelMenuOpen(false); setShowImport(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Upload size={14} className="text-ok shrink-0" />
                    <span>Nhập danh sách từ Excel</span>
                  </button>
{isAdmin&&<button type="button" className="flex gap-2 px-3 py-2 text-xs text-tx font-semibold hover:bg-act w-full" onClick={()=>{setExcelMenuOpen(false);setStayReview(true)}}><RotateCcw size={15}/>Kiểm soát lưu trú</button>}
                  <button
                    type="button"
                    onClick={() => { setExcelMenuOpen(false); handleExport(); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Download size={14} className="text-lnk shrink-0" />
                    <span>Xuất Excel danh sách đang lọc</span>
                  </button>
                  <div className="my-1 border-t border-bdr" />
                  <Link
                    href="/bed-management?tab=batch&intake=1"
                    onClick={() => setExcelMenuOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-lnk hover:bg-act text-left"
                  >
                    <Users size={14} className="shrink-0" />
                    <span>Đón đoàn lớn (Import → Xếp phòng → In A4)</span>
                  </Link>
                </div>
              )}
            </div>

            <div className="relative" ref={bulkToolsMenuRef}>
              <button
                type="button"
                onClick={() => { setBulkToolsMenuOpen(v => !v); setExcelMenuOpen(false); }}
                className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles size={14} className="text-mu" />
                <span>Hàng loạt</span>
                {noKtxCount > 0 && (
                  <span className="ml-0.5 text-[11px] font-mono font-bold text-dgr">
                    ({noKtxCount})
                  </span>
                )}
                <ChevronDown size={13} className={`text-mu transition-transform ${bulkToolsMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {bulkToolsMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-bdr2 bg-surf shadow-xl py-1.5 z-50">
                  <button
                    type="button"
                    onClick={() => { setBulkToolsMenuOpen(false); setShowDataHygiene(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Sparkles size={14} className="text-wn shrink-0" />
                    <span>Chuẩn hóa &amp; Lọc trùng dữ liệu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setBulkToolsMenuOpen(false); setShowAddressStandardize(true); }}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <MapPin size={14} className="text-wn shrink-0" />
                      <span>Chuẩn hóa địa chỉ 2025 (63→34)</span>
                    </span>
                    {addressNeedsReviewCount > 0 && (
                      <span className="text-[11px] font-mono tabular-nums font-bold text-wn">
                        {addressNeedsReviewCount}
                      </span>
                    )}
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => { setBulkToolsMenuOpen(false); setShowBulkAssignKtx(true); }}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Building2 size={14} className="text-lnk shrink-0" />
                        <span>Gán KTX hàng loạt</span>
                      </span>
                      {noKtxCount > 0 && (
                        <span className="text-[11px] font-mono font-bold text-dgr">{noKtxCount}</span>
                      )}
                    </button>
                  )}
                  {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
                    <>
                      <button
                        type="button"
                        onClick={() => { setBulkToolsMenuOpen(false); setBatchReconcileTab('batch-checkout'); }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                      >
                        <UserMinus size={14} className="text-wn shrink-0" />
                        <span>Đối soát &amp; Check-out loạt</span>
                      </button>
                      <Link
                        href="/departures"
                        onClick={() => setBulkToolsMenuOpen(false)}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-ok hover:bg-act text-left"
                      >
                        <RotateCcw size={14} className="shrink-0" />
                        <span>Điều chuyển · Nghỉ việc / Tái nhập</span>
                      </Link>
                    </>
                  )}
                  {(canBulkDelete || canDeleteAll) && (
                    <>
                      <div className="my-1 border-t border-bdr" />
                      {canBulkDelete && (
                        <button
                          type="button"
                          onClick={() => { setBulkToolsMenuOpen(false); setShowBulkDeleteFilter(true); }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                        >
                          <Filter size={14} className="shrink-0" />
                          <span>Xóa hồ sơ theo bộ lọc</span>
                        </button>
                      )}
                      {canDeleteAll && (
                        <button
                          type="button"
                          onClick={() => { setBulkToolsMenuOpen(false); setShowDeleteAll(true); }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer"
                        >
                          <Trash2 size={14} className="shrink-0" />
                          <span>Xóa tất cả hồ sơ (Super Admin)</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
              <button
                type="button"
                onClick={() => { setReentryPrefill(null); setShowAddModal(true); }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-glow-primary text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus size={15} />
                <span>Thêm Công Nhân</span>
              </button>
            )}
          </div>
        </div>

        {hubTab === 'tam_tru' && (
          <TamTruBatchPanel
            activeResidents={hubStats.activeResidents}
            selectedIds={selectedIds}
            counts={{
              overdue3: hubStats.tamTruOverdue3,
              unregistered: hubStats.tamTruUnreg,
              registered: hubStats.tamTruReg,
              expiring: hubStats.tamTruExpiring,
              expired: hubStats.tamTruExpired,
            }}
            activeFilter={tamTruCardFilter}
            onSelectCardFilter={nextId => {
              setTamTruCardFilter(nextId);
              setFilters(prev => ({
                ...prev,
                tamTruStatus:
                  nextId === 'all'
                    ? ''
                    : nextId === 'unregistered' || nextId === 'overdue3'
                      ? 'unregistered'
                      : 'registered',
              }));
              setPage(1);
            }}
            onOpenBatchUpdate={() =>
              setTamTruBatchState({
                open: true,
                targetIds: Array.from(selectedIds),
                initialTab: selectedIds.size > 0 ? 'selected' : 'reconcile',
              })
            }
            onOpenTamTruExport={() => setShowTamTruExport(true)}
            onOpenAddressStandardize={() => setShowAddressStandardize(true)}
            addressNeedsReviewCount={addressNeedsReviewCount}
            onBulkUpdateFallback={bulkUpdateWorkers}
            onRefreshWorkers={refreshWorkers}
            actorName={currentUser?.name || currentUser?.email || 'Quản lý'}
            onAuditLog={detail => {
              try {
                addLog(currentUser?.email || 'system', 'Đổi trạng thái tạm trú', detail);
              } catch {}
            }}
          />
        )}

      {hubTab === 'teams' ? (
        <TeamsManagementClient embedded />
      ) : (
        <>
      <WorkerFilters filters={filters} onChange={f => { setFilters(f); setPage(1); }} workers={workers} />

      {/* 1-Tap Quick Smart Filter Chips + Column/Density Picker + Data Hygiene Trigger */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2 grow min-w-0">
          <button
            type="button"
            style={{display: quickChip !== 'overdue_tamtru' && hygieneStats.overdueTamTru.length === 0 ? 'none' : undefined}}
            onClick={() => { setQuickChip(c => c === 'overdue_tamtru' ? 'none' : 'overdue_tamtru'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'overdue_tamtru'
                ? 'tint-wn border-wn text-wn shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <Clock size={13} className={hygieneStats.overdueTamTru.length > 0 ? 'text-wn' : ''} />
            <span>Quá hạn tạm trú &gt;{policy.tamTruOverdueDays} ngày</span>
            <span className="font-tabular font-bold">{hygieneStats.overdueTamTru.length}</span>
          </button>

          <button
            type="button"
            style={{display: quickChip !== 'missing_cccd_phone' && hygieneStats.missingInfo.length === 0 ? 'none' : undefined}}
            onClick={() => { setQuickChip(c => c === 'missing_cccd_phone' ? 'none' : 'missing_cccd_phone'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'missing_cccd_phone'
                ? 'tint-wn border-wn text-wn shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <AlertTriangle size={13} className={hygieneStats.missingInfo.length > 0 ? 'text-wn' : ''} />
            <span>Thiếu CCCD/SĐT</span>
            <span className="font-tabular font-bold">{hygieneStats.missingInfo.length}</span>
          </button>

          <button
            type="button"
            onClick={() => { setQuickChip(c => c === 'entered_today' ? 'none' : 'entered_today'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'entered_today'
                ? 'bg-okbg/40 border-ok2 text-ok shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <CalendarCheck size={13} className="text-ok" />
            <span>Vào hôm nay</span>
            <span className="font-tabular font-bold">{enteredTodayCount}</span>
          </button>

          <button
            type="button"
            onClick={() => { setQuickChip(c => c === 'no_bed' ? 'none' : 'no_bed'); setPage(1); }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
              quickChip === 'no_bed'
                ? 'bg-bdg border-pri2 text-lnk shadow-sm'
                : 'bg-surf border-bdr text-mu hover:text-tx hover:bg-act'
            }`}
          >
            <BedDouble size={13} className="text-lnk" />
            <span>Chưa gắn giường</span>
            <span className="font-tabular font-bold">{hygieneStats.noBed.length}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Desktop Smart 7-Column / Full 16-Column Mode Switcher */}
          <div
            className="hidden md:inline-flex items-center p-0.5 rounded-lg bg-surf border border-bdr2 shrink-0"
            role="group"
            aria-label="Chế độ hiển thị bảng công nhân"
          >
            <button
              type="button"
              onClick={() => toggleCompactTableView(true)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                compactTableView ? 'bg-pri text-white' : 'text-mu hover:text-tx'
              }`}
              title="Gọn 7 cột chính — không cần cuộn ngang trên laptop"
            >
              Gọn 7 cột
            </button>
            <button
              type="button"
              onClick={() => toggleCompactTableView(false)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                !compactTableView ? 'bg-pri text-white' : 'text-mu hover:text-tx'
              }`}
              title="Đầy đủ 16 cột chi tiết (có thể ẩn/hiện từng cột)"
            >
              Đầy đủ
            </button>
          </div>

          {/* Desktop Column Visibility & Density Picker */}
          <div ref={columnPopoverRef} className="relative hidden md:block">
            <button
              type="button"
              onClick={() => setShowColumnPopover(prev => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                showColumnPopover || (!compactTableView && tablePrefs.hiddenColumns.length > 0) || tablePrefs.density === 'compact'
                  ? 'bg-bdg border-pri2/50 text-lnk'
                  : 'bg-surf border-bdr2 text-tx hover:bg-act'
              }`}
              title="Chọn mật độ dòng và ẩn/hiện cột bảng"
            >
              <Columns3 size={13} />
              <span>{compactTableView ? 'Mật độ' : 'Cột & Mật độ'}</span>
              {!compactTableView && tablePrefs.hiddenColumns.length > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-pri text-white text-[10px] font-tabular font-bold">
                  -{tablePrefs.hiddenColumns.length}
                </span>
              )}
            </button>

            {showColumnPopover && (
              <div className="absolute right-0 top-full mt-1.5 w-72 rounded-2xl dropdown-menu-panel p-3 z-40 fade-in space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-mu flex items-center gap-1">
                      <Rows3 size={12} /> Mật độ dòng
                    </span>
                    <button
                      type="button"
                      onClick={resetTablePrefs}
                      className="text-[11px] font-semibold text-lnk hover:underline cursor-pointer"
                    >
                      Mặc định
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      { id: 'comfortable', label: 'Tiêu chuẩn' },
                      { id: 'compact', label: 'Gọn (nhiều dòng)' },
                    ] as const).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateTableDensity(opt.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                          tablePrefs.density === opt.id
                            ? 'bg-pri text-white border-pri'
                            : 'bg-surf text-tx border-bdr hover:bg-act'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {!compactTableView && (
                  <div className="border-t border-bdr pt-2.5 space-y-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-mu block">
                      Hiển thị cột trên bảng
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 max-h-56 overflow-y-auto scrollbar-thin pr-1">
                      {TOGGLEABLE_WORKER_COLUMNS.map(col => {
                        const visible = !hiddenColumnsSet.has(col.key);
                        return (
                          <label
                            key={col.key}
                            className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-act cursor-pointer text-xs text-tx select-none"
                          >
                            <input
                              type="checkbox"
                              checked={visible}
                              onChange={() => toggleTableColumn(col.key)}
                              className="w-3.5 h-3.5 rounded accent-primary cursor-pointer"
                            />
                            <span className="truncate">{col.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {!showSaveViewInput && savedViews.length === 0 && (
            <button
              type="button"
              onClick={() => setShowSaveViewInput(true)}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-dashed border-bdr2 text-[11px] font-semibold text-mu hover:text-lnk hover:bg-act transition-colors cursor-pointer whitespace-nowrap"
              title="Lưu tổ hợp bộ lọc hiện tại để mở nhanh lần sau"
            >
              <BookmarkPlus size={12} />
              <span>Lưu bộ lọc</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowDataHygiene(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border border-bdr2 bg-surf text-lnk hover:bg-act transition-colors cursor-pointer shrink-0"
          >
            <Sparkles size={13} />
            <span className="hidden xl:inline">Làm sạch dữ liệu</span>
            <span className="xl:hidden">Làm sạch</span>
            {hygieneStats.totalIssues > 0 && (
              <span className="px-1.5 py-0.2 rounded-md bg-wn/20 text-wn font-tabular text-[11px]">
                {hygieneStats.totalIssues}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Saved Filter Views Strip (only shown when views exist or adding a new view) */}
      {(savedViews.length > 0 || showSaveViewInput) && (
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <span className="text-[11px] font-bold text-mu inline-flex items-center gap-1 mr-0.5">
            <Bookmark size={12} /> Bộ lọc đã lưu:
          </span>
          {savedViews.map(v => (
            <div
              key={v.id}
              className="inline-flex items-center rounded-lg border border-bdr2 bg-surf hover:border-pri2/50 overflow-hidden transition-colors"
            >
              <button
                type="button"
                onClick={() => handleApplySavedView(v)}
                className="px-2.5 py-1 text-[11px] font-semibold text-tx hover:text-lnk hover:bg-act/60 transition-colors cursor-pointer"
                title="Bấm để áp dụng nhanh bộ lọc này"
              >
                {v.name}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteSavedView(v.id)}
                aria-label={`Xóa bộ lọc ${v.name}`}
                className="px-1.5 py-1 text-mu hover:text-dgr hover:bg-dgrbg/50 border-l border-bdr transition-colors cursor-pointer"
              >
                <X size={11} />
              </button>
            </div>
          ))}
          {showSaveViewInput ? (
            <div className="inline-flex items-center gap-1 bg-surf border border-pri2/60 rounded-lg px-2 py-0.5">
              <input
                autoFocus
                value={newViewName}
                onChange={e => setNewViewName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleSaveCurrentView();
                  if (e.key === 'Escape') { setShowSaveViewInput(false); setNewViewName(''); }
                }}
                placeholder="VD: KTX 1 chưa ĐK tạm trú..."
                className="bg-transparent text-xs text-tx placeholder-mu focus:outline-none w-44 py-0.5"
              />
              <button
                type="button"
                onClick={handleSaveCurrentView}
                className="px-2 py-0.5 rounded bg-pri text-white text-[11px] font-bold cursor-pointer"
              >
                Lưu
              </button>
              <button
                type="button"
                onClick={() => { setShowSaveViewInput(false); setNewViewName(''); }}
                className="p-0.5 text-mu hover:text-tx cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowSaveViewInput(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-dashed border-bdr2 text-[11px] font-semibold text-lnk hover:bg-bdg/50 transition-colors cursor-pointer"
            >
              <BookmarkPlus size={12} />
              <span>Lưu bộ lọc hiện tại</span>
            </button>
          )}
        </div>
      )}

      <BulkActionBar
        selectedCount={selectedIds.size}
        onDelete={canBulkDelete ? () => setDeleteTarget(workers.filter(w => selectedIds.has(w.id))) : undefined}
        onBulkTamTru={handleBulkTamTru}
        onBulkSmartAssign={() => setShowBatchSmartAssign(true)}
        onBulkMove={() => setShowBulkTransfer(true)}
        onClear={() => setSelectedIds(new Set())}
      />

      <WorkerTable
        workers={paginated}
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={handleSort}
        selectedIds={selectedIds}
        onSelectChange={setSelectedIds}
        allIds={paginated.map(w => w.id)}
        onView={setViewingWorker}
        onEdit={setEditingWorker}
        onDelete={canDeleteSingle ? w => setDeleteTarget(w) : undefined}
        onToggleTamTru={handleToggleTamTru}
        canWriteBlock={canWriteBlock}
        rowOffset={rowOffset}
        hiddenColumns={hiddenColumnsSet}
        density={tablePrefs.density}
        getDisciplineSummary={disciplineIndex?.getSummary}
        compactView={compactTableView}
        activeWorkerId={viewingWorker?.id ?? null}
      />

      {/* Pagination */}
      <div className="mt-4 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs sm:text-sm text-mu">
          <span>Hiển thị</span>
          <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }} className="bg-surf border border-bdr text-tx rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-pri2">
            {[20, 50, 100, 200].map(n => <option key={n} value={n}>{n}</option>)}
            <option value={0}>Tất cả (Cuộn ảo 60fps)</option>
          </select>
          <span>bản ghi (Tổng: <strong className="text-tx font-tabular">{filtered.length.toLocaleString('vi-VN')}</strong>)</span>
        </div>
        {!isVirtualAllMode && (
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(1)} disabled={page === 1} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">«</button>
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">‹</button>
            {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
              const p = Math.max(1, Math.min(totalPages - 4, page - 2)) + i;
              return (
                <button key={p} onClick={() => setPage(p)} className={`min-w-[36px] min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition-all ${page === p ? 'bg-primary text-primary-foreground' : 'btn-ghost'}`}>{p}</button>
              );
            })}
            <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages || totalPages === 0} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">›</button>
            <button onClick={() => setPage(totalPages)} disabled={page === totalPages || totalPages === 0} className="btn-ghost min-w-[36px] min-h-[36px] px-2 py-1 text-xs disabled:opacity-40">»</button>
          </div>
        )}
      </div>
        </>
      )}

      {showAddModal && (
        <WorkerFormModal
          worker={null}
          prefillData={reentryPrefill}
          onSave={handleSave}
          onClose={() => { setShowAddModal(false); setReentryPrefill(null); }}
          allWorkers={workers}
        />
      )}
      {showQuickReentry && (
        <QuickReentryModal
          activeWorkers={workers}
          onSelectReentry={prefill => {
            setShowQuickReentry(false);
            setReentryPrefill(prefill);
            setShowAddModal(true);
          }}
          onClose={() => setShowQuickReentry(false)}
        />
      )}
      {editingWorker && <WorkerFormModal worker={editingWorker} onSave={handleSave} onClose={() => setEditingWorker(null)} allWorkers={workers} />}
      {viewingWorker && (() => {
        const idx = paginated.findIndex(item => item.id === viewingWorker.id);
        return (
          <WorkerDetailModal
            worker={viewingWorker}
            onClose={() => setViewingWorker(null)}
            onEdit={w => { setViewingWorker(null); setEditingWorker(w); }}
            canEdit={canWriteBlock(viewingWorker.day, viewingWorker.ktx)}
            onDelete={canDeleteSingle && canWriteBlock(viewingWorker.day, viewingWorker.ktx) ? w => { setViewingWorker(null); setDeleteTarget(w); } : undefined}
            onNavigatePrev={idx > 0 ? () => setViewingWorker(paginated[idx - 1]) : undefined}
            onNavigateNext={idx >= 0 && idx < paginated.length - 1 ? () => setViewingWorker(paginated[idx + 1]) : undefined}
            positionLabel={idx >= 0 ? `${idx + 1}/${paginated.length}` : undefined}
          />
        );
      })()}
      {deleteTarget && canDeleteSingle && <DeleteConfirmModal target={deleteTarget} onConfirm={(payload) => handleDelete(deleteTarget, payload)} onClose={() => setDeleteTarget(null)} />}
      {isAdmin&&stayReview&&<StayReview scope={filters.ktx||(selectedKtxScope==='all'?'':selectedKtxScope)||''} workers={workers} zones={reviewZones} preview={reviewHidden} loading={reviewLoading} close={()=>setStayReview(false)} refresh={()=>refreshWorkers({forceFull:true})}/>}
      {showImport && <ExcelImportModal onClose={() => setShowImport(false)} onImport={handleImport} existingWorkers={workers} />}
      {showTamTruExport && (
        <TamTruExportModal
          workers={filtered}
          onClose={() => setShowTamTruExport(false)}
          onOpenBatchUpdate={ids => {
            setShowTamTruExport(false);
            setTamTruBatchState({ open: true, targetIds: ids, initialTab: 'selected' });
          }}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
        />
      )}
      {tamTruBatchState.open && (
        <TamTruBatchUpdateModal
          allWorkers={workers}
          initialTargetIds={tamTruBatchState.targetIds}
          initialTab={tamTruBatchState.initialTab}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
          onConfirm={handleConfirmTamTruBatchUpdate}
          onClose={() => setTamTruBatchState(prev => ({ ...prev, open: false }))}
        />
      )}
      {showDataHygiene && (
        <DataHygieneModal
          workers={workers}
          onClose={() => setShowDataHygiene(false)}
          onEditWorker={w => {
            setShowDataHygiene(false);
            setEditingWorker(w);
          }}
          onBulkMarkTamTru={handleBulkMarkTamTruByIds}
          onAutoFixed={async summaryDetail => {
            await refreshWorkers();
            writeAuditLog('UPDATE', summaryDetail);
          }}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
        />
      )}
      {showAddressStandardize && (
        <AddressStandardizationModal
          open={showAddressStandardize}
          onClose={() => setShowAddressStandardize(false)}
          workers={workers}
          ktxScope={selectedKtxScope}
          canWriteBlock={canWriteBlock}
          isAdmin={isAdmin}
          onSaveBatch={async updates => {
            await bulkUpdateAddresses(updates);
            writeAuditLog(
              'UPDATE',
              `Chuẩn hóa địa chỉ sau sáp nhập 2025 cho ${updates.length} công nhân`
            );
          }}
        />
      )}
      {showBulkAssignKtx && isAdmin && <BulkAssignKtxModal workers={workers} onClose={() => setShowBulkAssignKtx(false)} onAssign={handleBulkAssignKtx} />}
      {showBulkTransfer && (
        <BulkTransferWorkersModal
          selectedWorkers={workers.filter(w => selectedIds.has(w.id))}
          allWorkers={workers}
          roomCapacities={roomCapacities}
          onClose={() => setShowBulkTransfer(false)}
          onTransfer={handleBulkTransfer}
          isAdmin={isAdmin}
          canWriteBlock={canWriteBlock}
        />
      )}
      {showBatchSmartAssign && (
        <BatchSmartAssignModal
          selectedWorkers={workers.filter(w => selectedIds.has(w.id))}
          allWorkers={workers}
          facilities={facilitiesCatalog}
          roomGenderMap={loadSavedRoomGenderMap()}
          applying={applyingSmartAssign}
          onApplyPlan={handleApplyBatchSmartAssign}
          onClose={() => setShowBatchSmartAssign(false)}
          isAdmin={isAdmin}
          canWriteBlock={canWriteBlock}
        />
      )}
      {batchReconcileTab && (
        <BatchCheckoutReconcileModal
          workers={workers}
          initialTab={batchReconcileTab}
          onClose={() => setBatchReconcileTab(null)}
        />
      )}
      {showDeleteAll && isAdmin && <DeleteAllConfirmModal onConfirm={handleDeleteAll} onClose={() => setShowDeleteAll(false)} loading={deleteAllLoading} />}
      {showBulkDeleteFilter && isAdmin && <BulkDeleteByFilterModal workers={workers} onClose={() => setShowBulkDeleteFilter(false)} onDelete={handleBulkDeleteByFilter} />}
      </div>
    </div>
  );
}
