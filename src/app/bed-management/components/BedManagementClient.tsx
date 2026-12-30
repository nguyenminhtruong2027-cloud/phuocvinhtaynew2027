'use client';
import { inventory, planArrival, type ArrivalRoom } from '@/lib/inventory';
import { matchesKtxScope } from '@/lib/operationalTruth';

import {liveHubOrAll} from '@/lib/hubPolicy';
import {confirmedCheckout} from '@/lib/confirmedCheckout'
import {applyPlacementBatch} from '@/lib/smartRoomAssign'
import {swapWorkerBeds} from '@/lib/bedSwap'
import {bedState} from '@/lib/stayChecks'
import {Turnover,HandoverOption} from '@/components/StayActions'
import StayHistory from '@/components/StayHistory'
import StayPanel from './StayPanel'
import {useHubFilter} from '@/lib/useHubView';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useState, useRef } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  BedDouble, RefreshCw, Search, X, User, UserCheck, UserX, Box,
  ArrowRightLeft, Loader2, Building2, Phone, Briefcase, VenusAndMars,
  AlertCircle, LayoutGrid, Table2, BarChart3, Wrench, DoorOpen, Calendar,
  ExternalLink, UserPlus, CheckCircle2, Printer, Lock, Download, Minimize2,
  BookmarkCheck, ArrowLeftRight, GripVertical, Move, Trash2, CalendarClock,
  MoreHorizontal, SlidersHorizontal, Users, ClipboardCheck, Wand2,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { useWorkspace } from '@/context/WorkspaceContext';
import { compareKtxNames, DEFAULT_ROOM_CAPACITY } from '@/data/workers';
import { buildRoomCapacityMapFromFacilities, fetchFacilitiesList, FacilityItem, resolveRoomCapacity, RoomCapacityMap, formatRoomDisplay, normalizeRoomLabel, extractRoomNumber, invalidateFacilitiesCache } from '@/lib/facilityCapacity';
import { reconcileBedsWithWorkers, normalizeBedLabel, deduplicateBedRows } from '@/lib/bedSync';
import { preserveDeletedWorkerEntries } from '@/lib/workerFluctuation';
import { invalidateDeletedTombstoneCache } from '@/lib/workerDeletionIntegrity';
import { invalidateWorkerHierarchyCache } from '@/lib/workerHierarchy';
import { invalidateKtxStructureCache } from '@/lib/ktxStructure';
import { exportToExcel } from '@/lib/lazyExcel';
import { getVNDateString } from '@/lib/vnDate';
import { CACHE_KEYS, getCachedData, setCachedData } from '@/lib/clientCache';
import { subscribeTableChanges } from '@/lib/realtimeHub';
import { loadSavedRoomGenderMap, saveRoomGenderMap, syncRoomGenderToSupabase, fetchRoomLabelsAuthoritative } from '@/lib/roomGender';
import {
  fetchRoomLocks,
  loadLocalRoomLocks,
  setRoomLockState,
  setRoomLocksBulk,
  getRoomLockEntry,
  getRoomLockModeLabel,
  RoomLockMap,
  RoomLockMode,
} from '@/lib/roomLocks';
import { printDoorRosterSheets, DoorRosterRoomPayload } from '@/lib/doorRosterPrint';
import { compareRoomsInBuilding, fetchRoomOrderMap, loadLocalRoomOrderMap, RoomOrderMap } from '@/lib/roomOrder';
import {
  BedReservation,
  BedReservationSlotInput,
  buildReservationSlotKey,
  cancelBedReservation,
  fetchActiveReservations,


  isReservationOverdue,
} from '@/lib/bedReservations';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { AdaptiveActionMenu } from '@/components/ui/AdaptiveActionMenu';
import { SlidingTabs } from '@/components/ui/MotionPrimitives';
import RoomOverviewBoard, { OverviewBedRow, OverviewRoomGroup } from './RoomOverviewBoard';
import UnassignedWorkersDock, { UnassignedWorkerItem } from './UnassignedWorkersDock';

const BedQrPrintModal = dynamic(() => import('./BedQrPrintModal'), { ssr: false });
const BedTransferModal = dynamic(() => import('./BedTransferModal'), { ssr: false });
const RoomConsolidationModal = dynamic(() => import('./RoomConsolidationModal'), { ssr: false });
const BedSwapModal = dynamic(() => import('./BedSwapModal'), { ssr: false });
const BedReserveModal = dynamic(() => import('./BedReserveModal'), { ssr: false });
const GroupIntakeModal = dynamic(() => import('./GroupIntakeModal'), { ssr: false });
const HallwayInspectorModal = dynamic(() => import('@/components/HallwayInspectorModal'), { ssr: false });
const BatchAssignClient = dynamic(() => import('@/app/batch-assign/components/BatchAssignClient'), { ssr: false });
const RoomAttendanceTab = dynamic(() => import('./RoomAttendanceTab'), { ssr: false });

type BedStatus = 'empty' | 'occupied' | 'maintenance';
type BedFilterStatus = 'all' | BedStatus | 'reserved' | 'ready';
type ViewMode = 'rooms' | 'grid' | 'table' | 'analytics';
type WorkspaceTab = 'map' | 'batch' | 'dispatch' | 'attendance';

interface BedRow {
  id: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  status: BedStatus;
  ma_nv: string | null;
  ho_va_ten: string | null;
  worker_id: string | null;
}

interface WorkerLite {
  id: string;
  hoVaTen: string;
  maNV: string;
  cccd: string;
  donVi: string;
  gioiTinh: string;
  soDienThoai: string;
  ngayVaoKTX: string;
  ktx: string;
  day: string;
  phongSo: string;
  giuong: string;
}

const PAGE = 1000;

function formatGiuongTag(raw?: string | null): string {
  const norm = normalizeBedLabel(raw);
  return norm ? `G${norm}` : raw ? `G${raw}` : '—';
}

const BedHoverSlot = React.memo(function BedHoverSlot({
  enabled,
  className,
  onClick,
  renderTooltip,
  draggable,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  children,
}: {
  enabled: boolean;
  className: string;
  onClick: () => void;
  renderTooltip?: () => React.ReactNode;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLButtonElement>) => void;
  onDragOver?: (e: React.DragEvent<HTMLButtonElement>) => void;
  onDragLeave?: (e: React.DragEvent<HTMLButtonElement>) => void;
  onDrop?: (e: React.DragEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMouseEnter={enabled ? () => setHovered(true) : undefined}
      onMouseLeave={enabled ? () => setHovered(false) : undefined}
      onClick={onClick}
      className={className}
    >
      {children}
      {enabled && hovered && renderTooltip ? renderTooltip() : null}
    </button>
  );
});

async function fetchAllRows<T extends { id?: unknown }>(
  supabase: ReturnType<typeof createClient>,
  table: string,
  select: string
): Promise<T[]> {
  const byId = new Map<string, T>();
  const first=await supabase.from(table).select(select,{count:'exact'}).order('id').range(0,PAGE-1)
  if(first.error||first.count==null||!first.data||first.count>100000)throw new Error('Chưa xác minh đủ giường.')
  const size=first.data.length
  if(!size&&first.count)throw new Error('Không tải được dữ liệu giường.')
  const add=(rows:T[])=>{
    for(const row of rows){
      if(!row.id||byId.has(String(row.id)))throw new Error('Giường thiếu hoặc trùng mã.')
      byId.set(String(row.id),row)
    }
  }
  add(first.data as unknown as T[])
  for(let from=size;from<first.count;from+=size*4){
    const wave=[]
    for(let start=from;start<first.count&&wave.length<4;start+=size){
      wave.push(supabase.from(table).select(select).order('id').range(start,start+size-1))
    }
    for(const result of await Promise.all(wave)){
      if(result.error||!result.data)throw new Error('Tải giường không đầy đủ.')
      add(result.data as unknown as T[])
    }
  }
  if(byId.size!==first.count)throw new Error('Số giường đã thay đổi. Hãy tải lại.')
  return Array.from(byId.values())
}

function shortName(full?: string | null): string {
  const s = (full || '').trim();
  if (!s) return '';
  const parts = s.split(/\s+/);
  return parts[parts.length - 1] || s;
}

function normNfcLower(v?: string | null): string {
  return String(v || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normDayValue(v?: string | null): string {
  return normNfcLower(v).replace(/^(?:dãy|day|d[.\s]*)\s*/i, '');
}

export default function BedManagementClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isAdmin, canWriteBlock, currentUser } = useAuth();
  const { addLog } = useAudit();
  const {
    selectedKtxScope,
    facilitiesList: opsFacilitiesList,
    roomCapacities: opsRoomCapacities,
    allActiveTickets: opsAllActiveTickets,
  } = useOperations();
  const { openWorker360, openRoom360 } = useWorkspace();
  const {
    workers: contextWorkers,
    loading: workersLoading,
    setWorkers: setContextWorkers,
    markWorkersDeleted: markContextWorkersDeleted,
    refreshWorkers,
  } = useWorkers();
  const cachedBedsOnMount = () => getCachedData<BedRow[]>(CACHE_KEYS.BEDS_LIST);
  const [beds, setBeds] = useState<BedRow[]>(() => cachedBedsOnMount() ?? []);
  const workers = useMemo<WorkerLite[]>(
    () =>
      (contextWorkers || []).map(w => ({
        id: w.id,
        hoVaTen: w.hoVaTen || '',
        maNV: w.maNV || '',
        cccd: w.cccd || '',
        donVi: w.donVi || '',
        gioiTinh: w.gioiTinh || '',
        soDienThoai: w.soDienThoai || '',
        ngayVaoKTX: w.ngayVaoKTX || '',
        ktx: w.ktx || '',
        day: w.day || '',
        phongSo: w.phongSo || '',
        giuong: w.giuong || '',
      })),
    [contextWorkers]
  );
  const [localCapacities, setLocalCapacities] = useState<RoomCapacityMap>(() => getCachedData<RoomCapacityMap>(CACHE_KEYS.BEDS_CAPACITIES) ?? {});
  const [localFacilitiesList, setLocalFacilitiesList] = useState<FacilityItem[]>(() => getCachedData<FacilityItem[]>(CACHE_KEYS.BEDS_FACILITIES) ?? []);
  const facilitiesList = opsFacilitiesList.length > 0 ? opsFacilitiesList : localFacilitiesList;
  const capacities = opsFacilitiesList.length > 0 ? opsRoomCapacities : localCapacities;
  const [roomOrderMap, setRoomOrderMap] = useState<RoomOrderMap>(() => loadLocalRoomOrderMap());
  const [loading, setLoading] = useState<boolean>(() => !cachedBedsOnMount());
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    let active = true;
    fetchRoomOrderMap().then(map => {
      if (active) setRoomOrderMap(map);
    }).catch(() => {});
    const onOrderUpdated = (e: Event) => {
      const detail = (e as CustomEvent<RoomOrderMap>).detail;
      if (detail && typeof detail === 'object') {
        setRoomOrderMap(detail);
      } else {
        setRoomOrderMap(loadLocalRoomOrderMap());
      }
    };
    window.addEventListener('ktx_room_order_updated', onOrderUpdated);
    return () => {
      active = false;
      window.removeEventListener('ktx_room_order_updated', onOrderUpdated);
    };
  }, []);

  const initialWorkspaceTab = ((): WorkspaceTab => {
    const t = searchParams?.get('tab');
    return t === 'batch' || t === 'dispatch' || t === 'attendance' || t === 'map' ? t : 'map';
  })();
  const initialView = ((): ViewMode => {
    const v = searchParams?.get('view');
    return v === 'table' || v === 'analytics' || v === 'grid' || v === 'rooms' ? v : 'rooms';
  })();
  const initialStatus = ((): BedFilterStatus => {
    const s = searchParams?.get('status');
    return s === 'occupied' || s === 'empty' || s === 'maintenance' || s === 'ready' || s === 'reserved' ? s : 'all';
  })();

  const [dispatchReview]=useState(()=>searchParams?.get('dispatchReview')==='1')
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(initialWorkspaceTab);
  const [view, setView] = useState<ViewMode>(initialView);
  const [searchQuery, setSearchQuery] = useState(() => searchParams?.get('q') || '');
  const deferredSearchQuery = useDeferredValue(searchQuery);

  const [filterKtx, setFilterKtx] = useState(() => searchParams?.get('ktx') || '');
  const [filterDay, setFilterDay] = useState(() => searchParams?.get('day') || '');
  const [filterRoom, setFilterRoom] = useState(() => searchParams?.get('room') || '');
  const [filterStatus, setFilterStatus] = useState<BedFilterStatus>(initialStatus);

  // Sync with GlobalTopBar KTX Scope (preserving explicit URL ?ktx= on initial mount)
  const prevGlobalKtxRef = useRef<string | null>(null);
  useEffect(() => {
    const isInitial = prevGlobalKtxRef.current === null;
    if (prevGlobalKtxRef.current === selectedKtxScope) return;
    prevGlobalKtxRef.current = selectedKtxScope;
    if (isInitial) {
      if (!searchParams?.get('ktx') && selectedKtxScope !== 'all') {
        setFilterKtx(selectedKtxScope);
      }
      return;
    }
    setFilterKtx(selectedKtxScope === 'all' ? '' : selectedKtxScope);
    setFilterDay('');
    setFilterRoom('');
    setGridSelectedDay('');
  }, [selectedKtxScope, searchParams]);
  const [roomLocks, setRoomLocks] = useState<RoomLockMap>(() => loadLocalRoomLocks());
  const [showUnassignedDock, setShowUnassignedDock] = useState<boolean>(false);
  const [pickedWorker, setPickedWorker] = useState<UnassignedWorkerItem | null>(null);
  const [gridSelectedDay, setGridSelectedDay] = useState<string>('');

  // Derive live open ticket counts per room directly from OperationsContext (zero extra Supabase fetch)
  const roomTicketCounts = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const t of opsAllActiveTickets || []) {
      if (t.status === 'resolved') continue;
      const ktx = (t.ktx || '').trim();
      const day = (t.day || '').trim();
      const room = normalizeRoomLabel(t.phong_so || '') || (t.phong_so || '').trim();
      if (!ktx || !day || !room) continue;
      const key = `${ktx}||${day}||${room}`;
      map[key] = (map[key] || 0) + 1;
    }
    return map;
  }, [opsAllActiveTickets]);

  // Sync active filters & workspace tab back into URL cleanly without re-navigation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (workspaceTab !== 'map') params.set('tab', workspaceTab);
    if (view !== 'rooms') params.set('view', view);
    if (filterKtx) params.set('ktx', filterKtx);
    if (filterDay) params.set('day', filterDay);
    if (filterRoom) params.set('room', filterRoom);
    if (filterStatus !== 'all') params.set('status', filterStatus);
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [workspaceTab, view, filterKtx, filterDay, filterRoom, filterStatus, searchQuery]);

  const [assignTarget, setAssignTarget] = useState<BedRow | null>(null);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [immediateReleaseId,setImmediateReleaseId]=useState('')
  const [drawerBed, setDrawerBed] = useState<BedRow | null>(null);
  useEffect(() => setImmediateReleaseId(''), [drawerBed?.id]);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [swapSourceBed, setSwapSourceBed] = useState<BedRow | null>(null);
  const [swapSearch, setSwapSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncingBeds, setSyncingBeds] = useState(false);
  const [showQrPrint, setShowQrPrint] = useState(false);
  const [showConsolidationModal, setShowConsolidationModal] = useState(
    () => searchParams?.get('action') === 'consolidate'
  );
  const [showGroupIntakeModal, setShowGroupIntakeModal] = useState(
    () => searchParams?.get('action') === 'group-intake'
  );
  const [showHallwayInspector, setShowHallwayInspector] = useState(
    () => searchParams?.get('action') === 'inspect'
  );
  const [roomGenderMap, setRoomGenderMap] = useState<Record<string, 'male' | 'female' | 'auto'>>({});
  // Group 3: Bed Reservations, Global Swap Modal, and Drag & Drop Mode
  const [reservations, setReservations] = useState<BedReservation[]>(() => getCachedData<BedReservation[]>(CACHE_KEYS.BEDS_RESERVATIONS) ?? []);
  const [holdsVerified,setHoldsVerified]=useState(false)
  const [roomsLoaded,setRoomsLoaded]=useState(false)
  const [verifiedBeds,setVerifiedBeds]=useState(false)
  const [capacityState, setCapacityState] = useState<'pending' | 'ready' | 'error'>('pending');
  const [holdError, setHoldError] = useState(false);
  const [lockError, setLockError] = useState(false);
  const [bedError, setBedError] = useState(false);
  const [slowRead, setSlowRead] = useState(false);
  const [reservationsMissingTable, setReservationsMissingTable] = useState(false);
  const [reserveModalState, setReserveModalState] = useState<{
    open: boolean;
    mode: 'create' | 'manage';
    preselected: BedReservationSlotInput[];
  }>(() => ({
    open: searchParams?.get('action') === 'reserve',
    mode: 'create',
    preselected: [],
  }));
  const [globalSwapState, setGlobalSwapState] = useState<{
    open: boolean;
    workerAId?: string;
    workerBId?: string;
  }>(() => ({
    open: searchParams?.get('action') === 'swap',
  }));
  const [dragMode, setDragMode] = useState(false);
  const [dragOverBedId, setDragOverBedId] = useState<string | null>(null);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const [pendingDropMove, setPendingDropMove] = useState<{
    worker: WorkerLite;
    fromBed?: BedRow | null;
    targetBed: BedRow;
    targetReservation?: BedReservation | null;
  } | null>(null);

  useEffect(() => {
    setRoomGenderMap(loadSavedRoomGenderMap());
    let active = true;
    fetchRoomLabelsAuthoritative()
      .then(res => {
        if (active && res.ok) setRoomGenderMap(prev => ({ ...prev, ...res.data }));
      })
      .catch(() => {});
    fetchRoomLocks(false,true)
      .then(locks => {
        if (active){setRoomLocks(locks);setRoomsLoaded(true);setLockError(false)}
      })
      .catch(() => {if(active){setRoomsLoaded(false);setLockError(true)}});
    return () => { active = false; };
  }, []);

  // React to CommandPalette / deep-link ?action=... even when already mounted
  useEffect(() => {
    const act = searchParams?.get('action');
    if (act === 'group-intake') setShowGroupIntakeModal(true);
    else if (act === 'inspect') setShowHallwayInspector(true);
    else if (act === 'consolidate') setShowConsolidationModal(true);
    else if (act === 'swap') setGlobalSwapState({ open: true });
    else if (act === 'reserve') setReserveModalState({ open: true, mode: 'create', preselected: [] });
  }, [searchParams]);

  const activeBedFilterCount =
    (filterKtx ? 1 : 0) + (filterDay ? 1 : 0) + (filterRoom ? 1 : 0) + (filterStatus !== 'all' ? 1 : 0);

  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) supabaseRef.current = createClient();
  const supabase = supabaseRef.current;

  // ─── Data loading ──────────────────────────────────────────────────────────
  const bedRevision = useRef(0);
  // Replay changes received while a paged snapshot was in flight.
  const duringRead = useRef<Map<string, BedRow | null> | null>(null);
  const loadBeds = useCallback(async (silent = false) => {
    const revision = ++bedRevision.current;
    const changes = new Map<string, BedRow | null>();
    duringRead.current = changes;
    setBedError(false);
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const rows = await fetchAllRows<Record<string, unknown>>(
        supabase,
        'beds',
        'id,k:ktx,d:day,p:phong_so,g:giuong,s:status,m:ma_nv,h:ho_va_ten,w:worker_id'
      );
      if (revision !== bedRevision.current) return;
      const mapped: BedRow[] = (rows || [])
        .filter(r => {
          const ktx = String(r?.k ?? '').trim().toLowerCase();
          const day = String(r?.d ?? '').trim();
          const room = String(r?.p ?? '').trim();
          const bedNo = String(r?.g ?? '').trim();
          if (!ktx || !day || !room || !bedNo) return false;
          if (
            ktx.includes('tổng') ||
            ktx.includes('tong') ||
            ktx.includes('cơ sở vật chất') ||
            ktx.includes('chưa phân') ||
            ['ktx 5', 'ktx 12', 'ktx 999'].includes(ktx) ||
            room === 'ở' ||
            room === 'chức năng' ||
            /^\d+\s*phòng$/i.test(room)
          ) {
            return false;
          }
          return true;
        })
        .map((r, i) => {
          const rawRoom = String(r?.p ?? '').trim();
          const rawBed = String(r?.g ?? '').trim();
          return {
            id: String(r?.id ?? `bed-${i}`),
            ktx: String(r?.k ?? '').trim(),
            day: String(r?.d ?? '').trim(),
            phong_so: extractRoomNumber(rawRoom) || rawRoom,
            giuong: normalizeBedLabel(rawBed) || rawBed,
            status: (r?.s === 'occupied' ? 'occupied' : r?.s === 'maintenance' ? 'maintenance' : 'empty') as BedStatus,
            ma_nv: r?.m ? String(r.m) : null,
            ho_va_ten: r?.h ? String(r.h) : null,
            worker_id: r?.w ? String(r.w) : null,
          };
        });
      const merged = changes.size ? new Map(mapped.map(row => [row.id, row])) : null;
      if (merged) changes.forEach((row, id) => {
        if (row) merged.set(id, row);
        else merged.delete(id);
      });
      const { kept: deduped } = deduplicateBedRows(merged ? Array.from(merged.values()) : mapped);
      setVerifiedBeds(true)
      setCachedData(CACHE_KEYS.BEDS_LIST, deduped);
      setBeds(deduped);
    } catch (err) {
      if (revision !== bedRevision.current) return;
      setVerifiedBeds(false)
      console.warn('[bed-management] load beds failed:', err);
      setBedError(true);
    } finally {
      if (revision === bedRevision.current) { duringRead.current = null; setRefreshing(false); setLoading(false); }
    }
  }, [supabase]);

  const loadWorkers = useCallback(async () => {
    await refreshWorkers();
  }, [refreshWorkers]);

  const capacityRevision = useRef(0);
  const holdRevision = useRef(0);
  const loadCapacities = useCallback(async () => {
    const request = ++capacityRevision.current;
    try {
      // Single cached fetch (fetchFacilitiesList is TTL-cached + in-flight deduplicated)
      const facList = await fetchFacilitiesList(false, true);
      if (request !== capacityRevision.current) return;
      const capMap = buildRoomCapacityMapFromFacilities(facList);
      setCachedData(CACHE_KEYS.BEDS_CAPACITIES, capMap);
      setCachedData(CACHE_KEYS.BEDS_FACILITIES, facList);
      setLocalCapacities(capMap);
      setLocalFacilitiesList(facList);
      setCapacityState('ready');
    } catch (err) {
      if (request === capacityRevision.current) setCapacityState('error');
      console.warn('[bed-management] load capacities failed:', err);
    }
  }, []);

  const loadReservations = useCallback(async () => {
    const request = ++holdRevision.current;
    const res = await fetchActiveReservations(supabase);
    if (request !== holdRevision.current) return;
    setHoldsVerified(!res.error&&!res.missingTable)
    setHoldError(Boolean(res.error || res.missingTable));
    if (res.error) return;
    const activeList=res.data
    setCachedData(CACHE_KEYS.BEDS_RESERVATIONS, activeList);
    setReservations(activeList);
    setReservationsMissingTable(res.missingTable);
  }, [supabase]);

  useEffect(() => {
    const revisions = [bedRevision, holdRevision];
    // Skip a discarded mount before starting the full paginated read.
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      void loadBeds(Boolean(getCachedData<BedRow[]>(CACHE_KEYS.BEDS_LIST)));
      void loadReservations();
    });
    return () => { active = false; revisions.forEach(ref => { ref.current++; }); };
  }, [loadBeds, loadReservations]);

  useEffect(() => {
    if (!opsFacilitiesList.length) void loadCapacities();
  }, [loadCapacities, opsFacilitiesList.length]);

  useEffect(() => {
    let dirtyWhileHidden = false;
    const mapRealtimeBedRow = (r: Record<string, unknown>): BedRow | null => {
      const rid = String(r?.id ?? '');
      const ktx = String(r?.ktx ?? '').trim();
      const day = String(r?.day ?? '').trim();
      const rawRoom = String(r?.phong_so ?? '').trim();
      const rawBed = String(r?.giuong ?? '').trim();
      if (!rid || !ktx || !day || !rawRoom || !rawBed) return null;
      return {
        id: rid,
        ktx,
        day,
        phong_so: extractRoomNumber(rawRoom) || rawRoom,
        giuong: normalizeBedLabel(rawBed) || rawBed,
        status: r?.status === 'occupied' ? 'occupied' : r?.status === 'maintenance' ? 'maintenance' : 'empty',
        ma_nv: r?.ma_nv ? String(r.ma_nv) : null,
        ho_va_ten: r?.ho_va_ten ? String(r.ho_va_ten) : null,
        worker_id: r?.worker_id ? String(r.worker_id) : null,
      };
    };

    // Coalesce burst realtime bed patches (e.g. room consolidation or auto-sync) into 1 state update
    const pendingPatches = new Map<string, BedRow>();
    const pendingDeletes = new Set<string>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushBedRealtime = () => {
      flushTimer = null;
      if (pendingPatches.size === 0 && pendingDeletes.size === 0) return;
      const patches = new Map(pendingPatches);
      const deletes = new Set(pendingDeletes);
      pendingPatches.clear();
      pendingDeletes.clear();

      setBeds(prev => {
        const seen = new Set<string>();
        const next: BedRow[] = [];
        for (const b of prev) {
          if (deletes.has(b.id)) continue;
          const patched = patches.get(b.id);
          if (patched) {
            next.push(patched);
            seen.add(b.id);
          } else {
            next.push(b);
          }
        }
        for (const [id, row] of patches.entries()) {
          if (!seen.has(id) && !deletes.has(id)) {
            next.push(row);
          }
        }
        setCachedData(CACHE_KEYS.BEDS_LIST, next);
        return next;
      });

      setDrawerBed(prev => {
        if (!prev) return prev;
        if (deletes.has(prev.id)) return null;
        return patches.get(prev.id) ?? prev;
      });
    };

    const scheduleFlush = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        if (pendingPatches.size + pendingDeletes.size > 80) {
          pendingPatches.clear();
          pendingDeletes.clear();
          dirtyWhileHidden = true;
        }
        return;
      }
      const delay = pendingPatches.size + pendingDeletes.size > 15 ? 400 : 120;
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flushBedRealtime, delay);
    };

    const unsubBeds = subscribeTableChanges('beds', (payload) => {
      if ((payload.eventType === 'UPDATE' || payload.eventType === 'INSERT') && payload.new) {
        const mappedRow = mapRealtimeBedRow(payload.new as Record<string, unknown>);
        if (!mappedRow) return;
        duringRead.current?.set(mappedRow.id, mappedRow);
        pendingDeletes.delete(mappedRow.id);
        pendingPatches.set(mappedRow.id, mappedRow);
        scheduleFlush();
      } else if (payload.eventType === 'DELETE' && payload.old) {
        const rid = String((payload.old as Record<string, unknown>)?.id ?? '');
        if (!rid) return;
        duringRead.current?.set(rid, null);
        pendingPatches.delete(rid);
        pendingDeletes.add(rid);
        scheduleFlush();
      }
    });

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (dirtyWhileHidden) {
        dirtyWhileHidden = false;
        void loadBeds(true);
      } else if (pendingPatches.size > 0 || pendingDeletes.size > 0) {
        flushBedRealtime();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      unsubBeds();
    };
  }, [loadBeds]);

  // ─── Derived data (O(1) hash lookups across 6,000+ workers) ────────────────
  const workerById = useMemo(() => {
    const map = new Map<string, WorkerLite>();
    (workers || []).forEach(w => { if (w?.id) map.set(w.id, w); });
    return map;
  }, [workers]);

  const workerBySlot = useMemo(() => {
    const map = new Map<string, WorkerLite>();
    (workers || []).forEach(w => {
      const k = (w.ktx || '').trim();
      const d = (w.day || '').trim();
      const r = normalizeRoomLabel(w.phongSo || '');
      const g = normalizeBedLabel(w.giuong || '');
      if (k && d && r && g) {
        const key = `${k}||${d}||${r}||${g}`;
        if (!map.has(key)) map.set(key, w);
      }
    });
    return map;
  }, [workers]);

  const workerByKtxRoomName = useMemo(() => {
    const map = new Map<string, WorkerLite>();
    (workers || []).forEach(w => {
      const k = (w.ktx || '').trim();
      const r = normalizeRoomLabel(w.phongSo || '');
      const n = (w.hoVaTen || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (k && r && n) {
        const key = `${k}||${r}||${n}`;
        if (!map.has(key)) map.set(key, w);
      }
    });
    return map;
  }, [workers]);

  const getWorkerForBed = useCallback(
    (bed?: BedRow | null): WorkerLite | null => {
      if (!bed) return null;
      if (bed.worker_id) {
        const byId = workerById.get(bed.worker_id);
        if (byId) return byId;
      }
      const ktx = (bed.ktx || '').trim();
      const normRoom = normalizeRoomLabel(bed.phong_so || '');
      const slotKey = `${ktx}||${(bed.day || '').trim()}||${normRoom}||${normalizeBedLabel(bed.giuong || '')}`;
      const bySlot = workerBySlot.get(slotKey);
      if (bySlot) return bySlot;
      if (bed.ho_va_ten) {
        const normName = bed.ho_va_ten.trim().toLowerCase().replace(/\s+/g, ' ');
        const byName = workerByKtxRoomName.get(`${ktx}||${normRoom}||${normName}`);
        if (byName) return byName;
      }
      return null;
    },
    [workerById, workerBySlot, workerByKtxRoomName]
  );

  const roomCap = useCallback(
    (ktx: string, day: string, phong: string) =>
      resolveRoomCapacity(capacities, ktx, day, phong, DEFAULT_ROOM_CAPACITY),
    [capacities]
  );

  const reservationBySlotKey = useMemo(() => {
    const map = new Map<string, BedReservation>();
    for (const r of reservations) {
      map.set(buildReservationSlotKey(r.ktx, r.day, r.phong_so, r.giuong), r);
    }
    return map;
  }, [reservations]);

  const getReservationForBed = useCallback(
    (bed?: BedRow | null): BedReservation | null => {
      if (!bed || bed.status !== 'empty') return null;
      return reservationBySlotKey.get(buildReservationSlotKey(bed.ktx, bed.day, bed.phong_so, bed.giuong)) ?? null;
    },
    [reservationBySlotKey]
  );

  // Exclude beds belonging to functional, hidden, or 0-bed rooms so counts match operational CSVC capacity (e.g. 638)
  const nonOperationalRoomKeys = useMemo(() => {
    const set = new Set<string>();
    (facilitiesList || []).forEach(f => {
      const k = (f.ktx || '').trim();
      const d = (f.day || '').trim();
      const r = normalizeRoomLabel(f.phong_khu_vuc || '');
      if (!k || !d || !r) return;
      const isFunctional = (f.room_type || 'accommodation') === 'functional';
      const isHidden = f.is_visible === false;
      const hasZeroCap = Number(f.giuong || 0) <= 0;
      if (isFunctional || isHidden || hasZeroCap) {
        set.add(`${k}||${d}||${r}`);
      }
    });
    return set;
  }, [facilitiesList]);

  const {visible:hubVisible, loading:hubLoading, catalogLoaded}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  useEffect(() => {
    if (!catalogLoaded && hubLoading) return;
    if (liveHubOrAll(filterKtx, hubVisible) !== filterKtx) {
      setFilterKtx(selectedKtxScope !== 'all' && hubVisible(selectedKtxScope) ? selectedKtxScope : '');
      setFilterDay('');
      setFilterRoom('');
    }
  }, [filterKtx, hubVisible, selectedKtxScope, catalogLoaded, hubLoading]);

  const stateOf=useCallback((b:BedRow)=>{
    const state=bedState(b,!!getReservationForBed(b),!!getRoomLockEntry(roomLocks,b.ktx,b.day,b.phong_so))
    const key=[b.ktx.trim(),b.day.trim(),normalizeRoomLabel(b.phong_so),normalizeBedLabel(b.giuong)].join('||')
    const occupant=workerBySlot.get(key)
    if(occupant&&(state!=='occupied'||b.worker_id!==occupant.id))return 'conflict'
    if(state==='occupied'&&(!occupant||getReservationForBed(b)))return 'conflict'
    return state
  },[getReservationForBed,roomLocks,workerBySlot])
  const roomCoverage = useMemo(() => {
    const { rows, duplicates } = inventory(facilitiesList.filter(f =>
      hubVisible(f.ktx) && (!filterKtx || matchesKtxScope(f.ktx,filterKtx)) &&
      (!filterDay || f.day?.trim() === filterDay.trim()) &&
      (!filterRoom || normalizeRoomLabel(f.phong_khu_vuc || '') === normalizeRoomLabel(filterRoom))));
    const fitted = rows.filter(f => Number(f.giuong) > 0).length;
    return {total:rows.length, fitted, missing:rows.length-fitted, duplicates:duplicates.length};
  }, [facilitiesList, hubVisible, filterKtx, filterDay, filterRoom]);
  const bedsFiltered = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return (beds || []).filter(b => {
      if(!hubVisible(b?.ktx))return false;
        // Only real KTX/Dãy/Phòng/Giường rows — no placeholder rows ever.
      const ktx = String(b?.ktx ?? '').trim();
      const day = String(b?.day ?? '').trim();
      const room = String(b?.phong_so ?? '').trim();
      const bedNo = String(b?.giuong ?? '').trim();
      if (!ktx || !day || !room || !bedNo) return false;
      const roomNormKey = `${ktx}||${day}||${normalizeRoomLabel(room)}`;
      if (nonOperationalRoomKeys.has(roomNormKey) && b?.status !== 'occupied') return false;
      if (filterKtx && !matchesKtxScope(ktx,filterKtx)) return false;
      if (filterDay && day !== filterDay.trim()) return false;
      if (filterRoom && room !== filterRoom.trim()) return false;
      const resv = getReservationForBed(b);
      if(filterStatus==='ready'){if(!holdsVerified||!verifiedBeds||!roomsLoaded||stateOf(b)!=='ready')return false}
      else if (filterStatus === 'reserved') {
        if (!resv) return false;
      } else if (filterStatus === 'empty') {
        if (b?.status !== 'empty' || Boolean(resv)) return false;
      } else if (filterStatus !== 'all' && b?.status !== filterStatus) {
        return false;
      }
      if (!q) return true;
      const w = b?.worker_id ? workerById.get(b.worker_id) : null;
      const haystack = [
        b?.ktx, b?.day, b?.phong_so, b?.giuong, b?.ho_va_ten, b?.ma_nv,
        w?.donVi, w?.soDienThoai, resv?.group_name,
      ].map(v => String(v ?? '').toLowerCase());
      return haystack.some(v => v.includes(q)) || `g${bedNo.toLowerCase().replace(/[^0-9a-z]/g, '')}`.includes(q);
    });
  }, [beds, nonOperationalRoomKeys, filterKtx, filterDay, filterRoom, filterStatus, deferredSearchQuery, workerById, getReservationForBed,hubVisible,stateOf,holdsVerified,verifiedBeds,roomsLoaded]);

  const ktxList = useMemo(
    () =>
      [...new Set((beds || []).map(b => String(b?.ktx ?? '').trim()).filter(Boolean))]
        .filter(k => {
          const l = k.toLowerCase();
          return (
            !l.includes('tổng') &&
            !l.includes('tong') &&
            !l.includes('cơ sở vật chất') &&
            !l.includes('chưa phân') &&
            !['ktx 5', 'ktx 12', 'ktx 999'].includes(l)
          );
        })
        .filter(hubVisible).sort(compareKtxNames),
    [beds,hubVisible]
  );

  const dayList = useMemo(
    () =>
      [...new Set(
        bedsFiltered
          .filter(b => String(b?.ktx ?? '').trim() === (filterKtx || '').trim())
          .map(b => String(b?.day ?? '').trim())
          .filter(Boolean)
      )].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true })),
    [bedsFiltered, filterKtx]
  );

  const roomList = useMemo(
    () =>
      [...new Set(
        bedsFiltered
          .filter(b => String(b?.ktx ?? '').trim() === (filterKtx || '').trim() && String(b?.day ?? '').trim() === (filterDay || '').trim())
          .map(b => String(b?.phong_so ?? '').trim())
          .filter(Boolean)
      )].sort((a, b) => {
        const na = parseInt(a, 10);
        const nb = parseInt(b, 10);
        if (!isNaN(na) && !isNaN(nb)) return na - nb;
        return a.localeCompare(b, 'vi', { numeric: true });
      }),
    [bedsFiltered, filterKtx, filterDay]
  );

  interface RoomGroup {
    ktx: string;
    day: string;
    room: string;
    beds: BedRow[];
    cap: number;
    occupied: number;
    maleCount: number;
    femaleCount: number;
    maintenance: number;
    empty: number;
    overloaded: boolean;
  }

  const roomGroups = useMemo((): RoomGroup[] => {
    const map = new Map<string, RoomGroup>();
    bedsFiltered.forEach(b => {
      const ktx = String(b?.ktx ?? '').trim();
      const day = String(b?.day ?? '').trim();
      const room = String(b?.phong_so ?? '').trim();
      // Chỉ dữ liệu thật: bỏ hẳn các mục rác (Chưa phân …) khỏi ma trận.
      if (!ktx || !day || !room) return;
      const key = `${ktx}||${day}||${room}`;
      if (!map.has(key)) {
        map.set(key, {
          ktx, day, room,
          beds: [],
          cap: roomCap(ktx, day, room),
          occupied: 0,
          maleCount: 0,
          femaleCount: 0,
          maintenance: 0,
          empty: 0,
          overloaded: false,
        });
      }
      const g = map.get(key)!;
      g.beds.push(b);
      if (b?.status === 'occupied') {
        g.occupied++;
        const w = getWorkerForBed(b);
        const gender = (w?.gioiTinh || '').trim().toLowerCase();
        if (gender === 'nữ' || gender === 'nu' || gender === 'female' || gender.includes('nữ')) {
          g.femaleCount++;
        } else {
          g.maleCount++;
        }
      } else if (b?.status === 'maintenance') {
        g.maintenance++;
      } else {
        g.empty++;
      }
    });
    const list = [...map.values()];
    list.forEach(g => {
      g.beds.sort((a, b) => {
        const na = parseInt(String(a?.giuong ?? '9999').replace(/\D/g, ''), 10) || 9999;
        const nb = parseInt(String(b?.giuong ?? '9999').replace(/\D/g, ''), 10) || 9999;
        return na - nb;
      });
      g.overloaded = g.occupied > g.cap;
    });
    list.sort((a, b) => {
      const k = compareKtxNames(a.ktx, b.ktx);
      if (k !== 0) return k;
      const d = a.day.localeCompare(b.day, 'vi', { numeric: true });
      if (d !== 0) return d;
      return compareRoomsInBuilding(a.ktx, a.day, a.room, b.room, roomOrderMap);
    });
    return list;
  }, [bedsFiltered, roomCap, getWorkerForBed, roomOrderMap]);

  const dispatchStats=useMemo(()=>{
    const issues:{title:string;query:string}[]=[]
    const overdueHolds = new Set<string>();
    let ready=0,locked=0;
    let occupiedCount=0, reservedCount=0, emptyCount=0, maintenanceCount=0;
    for(const b of bedsFiltered){
      const state=stateOf(b)
      if(state==='ready')ready++
      if(state==='locked')locked++
      if(state==='conflict')issues.push({title:[b.ktx,b.day,b.phong_so,b.giuong].join(' · ')+' — Kiểm tra người ở và giữ chỗ',query:b.phong_so})
      const hold=getReservationForBed(b)
      if (b.status === 'occupied') occupiedCount++;
      else if (b.status === 'maintenance') maintenanceCount++;
      else if (b.status === 'empty') {
        if (hold) reservedCount++;
        else emptyCount++;
      }
      if(hold&&isReservationOverdue(hold))overdueHolds.add(hold.id)
    }
    const waiting=contextWorkers.filter(w=>!w.ngayRaKTX&&(!w.giuong||!w.phongSo)&&hubVisible(w.ktx)&&(!filterKtx||w.ktx===filterKtx)&&(!filterDay||w.day===filterDay)).length
    return {ready,locked,issues,waiting,overdue:overdueHolds.size,occupiedCount,reservedCount,emptyCount,maintenanceCount}
  },[bedsFiltered,stateOf,contextWorkers,filterKtx,filterDay,hubVisible,getReservationForBed])
  const { occupiedCount, reservedCount, emptyCount, maintenanceCount } = dispatchStats;
  const totalCapInView = useMemo(
    () => (bedsFiltered.length > 0 ? Math.max(bedsFiltered.length, 1) : 0),
    [bedsFiltered]
  );
  const fillRateInView = totalCapInView > 0 ? Math.round((occupiedCount / totalCapInView) * 100) : 0;
  const overloadedRooms = useMemo(() => roomGroups.filter(g => g.overloaded), [roomGroups]);

  const perKtxStats = useMemo(() => {
    const map = new Map<string, { occupied: number; empty: number; maintenance: number; total: number }>();
    bedsFiltered.forEach(b => {
      const ktx = String(b?.ktx ?? '').trim();
      if (!ktx) return;
      if (!map.has(ktx)) map.set(ktx, { occupied: 0, empty: 0, maintenance: 0, total: 0 });
      const s = map.get(ktx)!;
      s.total++;
      if (b?.status === 'occupied') s.occupied++;
      else if (b?.status === 'maintenance') s.maintenance++;
      else s.empty++;
    });
    return [...map.entries()]
      .sort((a, b) => compareKtxNames(a[0], b[0]))
      .map(([ktx, s]) => ({ ktx, ...s }));
  }, [bedsFiltered]);

  const occupiedIds = useMemo(() => {
    const set = new Set<string>();
    (beds || []).forEach(b => { if (b?.worker_id) set.add(b.worker_id); });
    (workers || []).forEach(w => {
      if (w?.id && w?.ktx && w?.day && w?.phongSo && w?.giuong) set.add(w.id);
    });
    return set;
  }, [beds, workers]);

  // ─── Mutations ─────────────────────────────────────────────────────────────
  const applyWorkerBed = useCallback(
    async (workerId: string, bed: { ktx: string; day: string; phong_so: string; giuong: string }) => {
      setBusy(true);
      setActionError('');
      try {
        const source=workerById.get(workerId)
        if(!source||!hubVisible(bed.ktx)||(!isAdmin&&source.ktx&&source.day&&!canWriteBlock(source.day,source.ktx)))throw new Error('Kiểm tra lại phạm vi xếp ở.')
        const key=buildReservationSlotKey(bed.ktx,bed.day,bed.phong_so,bed.giuong)
        const hold=reservationBySlotKey.get(key)
        if(hold&&!(await confirmDialog({title:'Dùng chỗ đang giữ',message:'Dùng chỗ của đoàn '+hold.group_name+' cho '+source.hoVaTen+'?',confirmLabel:'Dùng chỗ này',tone:'warning'})))return false
        const target=beds.find(b=>buildReservationSlotKey(b.ktx,b.day,b.phong_so,b.giuong)===key)
        if(!target||!verifiedBeds||!roomsLoaded||!holdsVerified||!['ready','reserved'].includes(stateOf(target)))throw new Error('Không xác định được giường.')
        const {data:live,error}=await supabase.from('beds').select('id,status,worker_id,ma_nv,ho_va_ten,ktx,day,phong_so,giuong').eq('id',target.id).single()
        if(error||!live||bedState(live,false,false)!=='ready'||buildReservationSlotKey(live.ktx,live.day,live.phong_so,live.giuong)!==key)
          throw new Error('Vị trí đã thay đổi. Hãy tải lại.')
        await applyPlacementBatch([{workerId,ktx:live.ktx,day:live.day,room:live.phong_so,bed:live.giuong,unassigned:!source.giuong,version:contextWorkers.find(w=>w.id===workerId)?.updatedAt}],hold?.id,hold?.updated_at)
        return true;
      } catch (err: any) {
        console.error('[bed-management] apply worker bed failed:', err);
        setActionError(err?.message || 'Không thể cập nhật giường — thử lại.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [supabase,workerById,hubVisible,isAdmin,canWriteBlock,reservationBySlotKey,beds,stateOf,verifiedBeds,roomsLoaded,holdsVerified,contextWorkers]
  );

  const canWriteBed = useCallback(
    (bed?: { day?: string; ktx?: string } | null) =>
      isAdmin || (bed ? canWriteBlock(bed.day || '', bed.ktx || '') : false),
    [isAdmin, canWriteBlock]
  );

  const handleAssign = useCallback(
    async (worker: WorkerLite) => {
      if (!assignTarget || !worker?.id) return;
      if (!canWriteBed(assignTarget)) {
        toast.error(`Bạn không có quyền gán giường tại ${assignTarget.ktx} - ${assignTarget.day}.`);
        return;
      }
      if (!isAdmin && worker.ktx && worker.day && worker.giuong && !canWriteBlock(worker.day, worker.ktx)) {
        toast.error(`Công nhân đang thuộc ${worker.ktx} · ${worker.day} ngoài phạm vi phụ trách của bạn.`);
        return;
      }

      // Live race guard: confirm bed is still empty in DB before writing
      setBusy(true);
      try {
        const { data: liveBed } = await supabase
          .from('beds')
          .select('status')
          .eq('id', assignTarget.id)
          .maybeSingle();
        if (liveBed && liveBed.status !== 'empty') {
          toast.error('Giường này vừa được người khác gán hoặc bảo trì! Đang cập nhật lại sơ đồ...');
          loadBeds(true);
          return;
        }
      } finally {
        setBusy(false);
      }

      const ok = await applyWorkerBed(worker.id, {
        ktx: assignTarget.ktx || '',
        day: assignTarget.day || '',
        phong_so: assignTarget.phong_so || '',
        giuong: assignTarget.giuong || '',
      });
      if (ok) {
        const targetId = assignTarget.id;
        // Optimistic UI update before background sync
        setBeds(prev =>
          prev.map(b => {
            if (b.id === targetId) {
              return {
                ...b,
                status: 'occupied',
                worker_id: worker.id,
                ma_nv: worker.maNV || null,
                ho_va_ten: worker.hoVaTen || null,
              };
            }
            if (b.worker_id === worker.id) {
              return { ...b, status: 'empty', worker_id: null, ma_nv: null, ho_va_ten: null };
            }
            return b;
          })
        );
        const actor = currentUser?.name || currentUser?.email || 'Admin';
        addLog(
          actor,
          'BED_REASSIGN',
          `Gán giường: ${worker.hoVaTen} (${worker.maNV || '—'}) → ${assignTarget.ktx} · ${assignTarget.day} · P${assignTarget.phong_so} · G${assignTarget.giuong}`
        );
        toast.success(`Đã gán ${worker.hoVaTen} vào G${assignTarget.giuong} (Phòng ${assignTarget.phong_so})`);
        setAssignTarget(null);
        setCandidateSearch('');
        loadReservations();
        refreshWorkers();
      }
    },
    [assignTarget, canWriteBed, isAdmin, canWriteBlock, applyWorkerBed, supabase, currentUser, addLog, loadBeds, loadReservations, refreshWorkers]
  );

  // Unassigned active workers list for Dock & Tab 2 Badge
  const unassignedWorkersList = useMemo(
    () => (workers || []).filter(w => w?.id && !occupiedIds.has(w.id)),
    [workers, occupiedIds]
  );

  const [arrivalSize,setArrivalSize] = useState('');
  const [arrivalGender,setArrivalGender] = useState<'male'|'female'>('male');
  const [arrivalUnit,setArrivalUnit] = useState('');
  const planningArrival = !!arrivalSize;
  const arrivalRooms = useMemo(() => {
    if (!planningArrival || !holdsVerified || !verifiedBeds || !roomsLoaded || !filterKtx ||
      filterStatus !== 'all' || deferredSearchQuery.trim()) return null;
    const result: ArrivalRoom[] = [];
    for (const r of roomGroups) {
      if (!r.cap || r.overloaded || r.maintenance || r.beds.some(b => !canWriteBed(b))) continue;
      const key = [r.ktx,r.day,r.room].join('||');
      const states = r.beds.map(stateOf);
      if (states.some(state => state !== 'ready' && state !== 'occupied')) continue;
      const occupants = r.beds.filter(b=>b.status==='occupied').map(b=>getWorkerForBed(b));
      if (occupants.some(w=> !/^(nam|male|nữ|nu|female)$/i.test(w?.gioiTinh?.trim() || ''))) continue;
      if (r.maleCount && r.femaleCount) continue;
      const gender = roomGenderMap[key] || 'auto';
      if ((gender === 'male' && r.femaleCount) || (gender === 'female' && r.maleCount)) continue;
      result.push({key,occupied:r.occupied,units:occupants.map(w=>w?.donVi || ''),
        ready:Math.min(r.cap-r.occupied,states.filter(x=>x==='ready').length),
        gender:r.femaleCount?'female':r.maleCount?'male':gender});
    }
    return result;
  },[planningArrival,holdsVerified,verifiedBeds,roomsLoaded,filterKtx,filterStatus,deferredSearchQuery,roomGroups,canWriteBed,stateOf,getWorkerForBed,roomGenderMap]);
  const arrivalPlan = useMemo(()=>arrivalRooms && planArrival(arrivalRooms,Number(arrivalSize),arrivalGender,arrivalUnit),
    [arrivalRooms,arrivalSize,arrivalGender,arrivalUnit]);

  const sparseRoomsCount = useMemo(
    () => roomGroups.filter(r => r.occupied > 0 && r.occupied <= 5).length,
    [roomGroups]
  );

  // 1-Tap & Drag-Drop direct assignment from Unassigned Dock into a specific bed or room
  const handleQuickAssignWorkerToBed = useCallback(
    async (worker: UnassignedWorkerItem, targetBed: OverviewBedRow) => {
      if (!worker?.id || !targetBed?.id) return;
      if (!canWriteBed(targetBed)) {
        toast.error(`Bạn không có quyền xếp giường tại ${targetBed.ktx} · ${targetBed.day}.`);
        return;
      }
      if (targetBed.status !== 'empty') {
        toast.error('Giường này đã có người ở hoặc đang bảo trì.');
        return;
      }
      const ok = await applyWorkerBed(worker.id, {
        ktx: targetBed.ktx,
        day: targetBed.day,
        phong_so: targetBed.phong_so,
        giuong: targetBed.giuong,
      });
      if (!ok) return;
      setBeds(prev =>
        prev.map(b => {
          if (b.id === targetBed.id) {
            return {
              ...b,
              status: 'occupied',
              worker_id: worker.id,
              ma_nv: worker.maNV || null,
              ho_va_ten: worker.hoVaTen || null,
            };
          }
          if (b.worker_id === worker.id) {
            return { ...b, status: 'empty', worker_id: null, ma_nv: null, ho_va_ten: null };
          }
          return b;
        })
      );
      const actor = currentUser?.name || currentUser?.email || 'Admin';
      addLog(
        actor,
        'BED_REASSIGN',
        `Xếp nhanh: ${worker.hoVaTen} (${worker.maNV || '—'}) → ${targetBed.ktx} · ${targetBed.day} · P${targetBed.phong_so} · G${targetBed.giuong}`
      );
      toast.success(`Đã xếp ${worker.hoVaTen} vào ${targetBed.day} · ${formatRoomDisplay(targetBed.phong_so)} · G${targetBed.giuong}`);
      setPickedWorker(null);
      loadReservations();
      refreshWorkers();
    },
    [canWriteBed, applyWorkerBed, currentUser, addLog, loadReservations, refreshWorkers]
  );

  const handleQuickAssignWorkerToRoom = useCallback(
    async (worker: UnassignedWorkerItem, room: OverviewRoomGroup) => {
      const firstFree = room.beds.find(b => b.status==='empty'&&!getReservationForBed(b)&&!b.worker_id);
      if (!firstFree) {
        toast.warning(`${formatRoomDisplay(room.room)} hiện đã hết giường trống.`);
        return;
      }
      await handleQuickAssignWorkerToBed(worker, firstFree);
    },
    [getReservationForBed, handleQuickAssignWorkerToBed]
  );

  const handleDropWorkerIdOnRoom = useCallback(
    (workerId: string, room: OverviewRoomGroup) => {
      const w = workerById.get(workerId);
      if (!w) return;
      void handleQuickAssignWorkerToRoom(w, room);
    },
    [workerById, handleQuickAssignWorkerToRoom]
  );

  const handleDropWorkerIdOnBed = useCallback(
    (workerId: string, bed: OverviewBedRow) => {
      const w = workerById.get(workerId);
      if (!w) return;
      void handleQuickAssignWorkerToBed(w, bed);
    },
    [workerById, handleQuickAssignWorkerToBed]
  );

  const handleSetRoomGender = useCallback(
    async (ktx: string, day: string, room: string, gender: 'male' | 'female' | 'auto') => {
      const key = `${ktx}||${day}||${room}`;
      setRoomGenderMap(prev => {
        const next = { ...prev, [key]: gender };
        saveRoomGenderMap(next);
        return next;
      });
      await syncRoomGenderToSupabase(ktx, day, room, gender);
      const label = gender === 'male' ? 'Phòng Nam' : gender === 'female' ? 'Phòng Nữ' : 'Tự động theo người ở';
      toast.success(`Đã đặt ${day} · ${formatRoomDisplay(room)} → ${label}`);
    },
    []
  );

  const handleToggleRoomLock = useCallback(
    async (
      ktx: string,
      day: string,
      room: string,
      locked: boolean,
      reason?: string,
      extra?: { lockMode?: RoomLockMode; unlockAt?: string | null }
    ) => {
      const actor = currentUser?.name || currentUser?.email || 'Admin';
      const modeLabel = getRoomLockModeLabel(extra?.lockMode);
      const dueSuffix = extra?.unlockAt ? ` · dự kiến mở ${extra.unlockAt.split('-').reverse().join('/')}` : '';
      try {
        const next = await setRoomLockState(roomLocks, ktx, day, room, locked, {
          reason,
          updatedBy: actor,
          lockMode: extra?.lockMode,
          unlockAt: extra?.unlockAt,
        });
        setRoomLocks(next);
        addLog(
          actor,
          'Sửa',
          locked
            ? `Khóa phòng (${modeLabel}): ${ktx} · ${day} · ${formatRoomDisplay(room)} (${reason || 'Bảo trì / vệ sinh'}${dueSuffix})`
            : `Mở khóa phòng: ${ktx} · ${day} · ${formatRoomDisplay(room)}`
        );
        toast.success(
          locked
            ? `Đã khóa ${day} · ${formatRoomDisplay(room)} (${modeLabel})`
            : `Đã mở khóa ${day} · ${formatRoomDisplay(room)}`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Không thể lưu trạng thái khóa phòng lên máy chủ.';
        toast.error(msg);
        throw err;
      }
    },
    [roomLocks, currentUser, addLog]
  );

  const handleBulkToggleRoomLock = useCallback(
    async (
      rooms: OverviewRoomGroup[],
      locked: boolean,
      options?: { reason?: string; lockMode?: RoomLockMode; unlockAt?: string | null }
    ) => {
      if (rooms.length === 0) return;
      const actor = currentUser?.name || currentUser?.email || 'Admin';
      const modeLabel = getRoomLockModeLabel(options?.lockMode);
      const res = await setRoomLocksBulk(
        roomLocks,
        rooms.map(r => ({ ktx: r.ktx, day: r.day, room: r.room })),
        locked,
        {
          reason: options?.reason,
          updatedBy: actor,
          lockMode: options?.lockMode,
          unlockAt: options?.unlockAt,
        }
      );
      setRoomLocks(res.map);

      if (res.succeeded.length > 0) {
        const labels = res.succeeded
          .slice(0, 8)
          .map(r => formatRoomDisplay(r.room))
          .join(', ');
        const more = res.succeeded.length > 8 ? ` (+${res.succeeded.length - 8}P)` : '';
        const dueSuffix = options?.unlockAt ? ` · dự kiến mở ${options.unlockAt.split('-').reverse().join('/')}` : '';
        addLog(
          actor,
          'Sửa',
          locked
            ? `Khóa hàng loạt ${res.succeeded.length} phòng (${modeLabel}): ${labels}${more} (${options?.reason || 'Bảo trì / vệ sinh'}${dueSuffix})`
            : `Mở khóa hàng loạt ${res.succeeded.length} phòng: ${labels}${more}`
        );
      }

      if (res.failed.length === 0) {
        toast.success(
          locked
            ? `Đã khóa ${res.succeeded.length} phòng (${modeLabel})`
            : `Đã mở khóa ${res.succeeded.length} phòng`
        );
      } else if (res.succeeded.length > 0) {
        toast.warning(
          `Thành công ${res.succeeded.length} phòng, lỗi ${res.failed.length} phòng: ${res.failed[0].error}`
        );
      } else {
        toast.error(res.failed[0]?.error || 'Không thể cập nhật khóa phòng hàng loạt.');
      }
    },
    [roomLocks, currentUser, addLog]
  );

  const buildDoorRosterPayload = useCallback(
    (room: OverviewRoomGroup): DoorRosterRoomPayload => {
      const sortedBeds = [...room.beds].sort((a, b) => {
        const na = parseInt(String(a.giuong || '999').replace(/\D/g, ''), 10) || 999;
        const nb = parseInt(String(b.giuong || '999').replace(/\D/g, ''), 10) || 999;
        return na - nb;
      });
      const unitCounts = new Map<string, number>();
      let teamLeader = '';
      const bedItems = sortedBeds.map((b, idx) => {
        const w = b.status === 'occupied' ? getWorkerForBed(b) : null;
        if (w?.donVi) unitCounts.set(w.donVi, (unitCounts.get(w.donVi) || 0) + 1);
        const fullWorker = w?.id ? contextWorkers.find(cw => cw.id === w.id) : null;
        if (!teamLeader && fullWorker?.toTruong) teamLeader = fullWorker.toTruong;
        const resv = getReservationForBed(b);
        return {
          bedNumber: b.giuong,
          bunkSet: Math.floor(idx / 2) + 1,
          tierLabel: (idx % 2 === 0 ? 'Tầng dưới' : 'Tầng trên') as 'Tầng dưới' | 'Tầng trên',
          status: b.status,
          hoVaTen: b.ho_va_ten || w?.hoVaTen || '',
          maNV: b.ma_nv || w?.maNV || '',
          donVi: w?.donVi || '',
          soDienThoai: w?.soDienThoai || '',
          ghiChu: resv ? `Giữ chỗ: ${resv.group_name}` : '',
        };
      });
      const primaryUnit = Array.from(unitCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      const key = `${room.ktx}||${room.day}||${room.room}`;
      const manualG = roomGenderMap[key];
      const genderLabel =
        manualG === 'male'
          ? 'Phòng Nam'
          : manualG === 'female'
            ? 'Phòng Nữ'
            : room.occupied === 0
              ? 'Phòng Trống'
              : room.femaleCount > 0 && room.maleCount === 0
                ? 'Phòng Nữ'
                : room.maleCount > 0 && room.femaleCount === 0
                  ? 'Phòng Nam'
                  : 'Hỗn hợp';
      const lockEntry = getRoomLockEntry(roomLocks, room.ktx, room.day, room.room);
      return {
        ktx: room.ktx,
        day: room.day,
        room: room.room,
        genderLabel,
        capacity: room.beds.length,
        occupiedCount: room.occupied,
        primaryUnit,
        teamLeader,
        lockedReason: lockEntry?.reason,
        beds: bedItems,
      };
    },
    [getWorkerForBed, getReservationForBed, contextWorkers, roomGenderMap, roomLocks]
  );

  const handlePrintRoomRoster = useCallback(
    async (room: OverviewRoomGroup) => {
      const ok = await printDoorRosterSheets([buildDoorRosterPayload(room)]);
      if (!ok) toast.error('Không thể mở hộp thoại in — hãy kiểm tra quyền in của trình duyệt.');
    },
    [buildDoorRosterPayload]
  );

  const handlePrintDayRosters = useCallback(
    async (dayLabel: string, rooms: OverviewRoomGroup[]) => {
      if (rooms.length === 0) return;
      toast.info(`Đang chuẩn bị ${rooms.length} trang danh sách dán cửa cho ${dayLabel}...`);
      const ok = await printDoorRosterSheets(rooms.map(buildDoorRosterPayload));
      if (!ok) toast.error('Không thể mở hộp thoại in — hãy kiểm tra quyền in của trình duyệt.');
    },
    [buildDoorRosterPayload]
  );

  // Drag & Drop execution helper (move worker from unassigned or another bed into an empty bed)
  const handleConfirmDropMove = useCallback(async () => {
    if (!pendingDropMove) return;
    const { worker, targetBed } = pendingDropMove;
    if (!canWriteBed(targetBed)) {
      toast.error(`Bạn không có quyền xếp giường tại ${targetBed.ktx} - ${targetBed.day}.`);
      setPendingDropMove(null);
      return;
    }
    const ok = await applyWorkerBed(worker.id, {
      ktx: targetBed.ktx,
      day: targetBed.day,
      phong_so: targetBed.phong_so,
      giuong: targetBed.giuong,
    });
    if (ok) {
      setBeds(prev =>
        prev.map(b => {
          if (b.id === targetBed.id) {
            return {
              ...b,
              status: 'occupied',
              worker_id: worker.id,
              ma_nv: worker.maNV || null,
              ho_va_ten: worker.hoVaTen || null,
            };
          }
          if (b.worker_id === worker.id) {
            return { ...b, status: 'empty', worker_id: null, ma_nv: null, ho_va_ten: null };
          }
          return b;
        })
      );
      const actor = currentUser?.name || currentUser?.email || 'Admin';
      addLog(
        actor,
        'BED_REASSIGN',
        `Kéo-thả xếp giường: ${worker.hoVaTen} → ${targetBed.ktx} · ${targetBed.day} · P${targetBed.phong_so} · G${targetBed.giuong}`
      );
      toast.success(`Đã chuyển ${worker.hoVaTen} → ${targetBed.day} · ${formatRoomDisplay(targetBed.phong_so)} · G${targetBed.giuong}`);
      setPendingDropMove(null);
      loadReservations();
      refreshWorkers();
    }
  }, [pendingDropMove, canWriteBed, applyWorkerBed, currentUser, addLog, loadReservations, refreshWorkers]);

  // 1-Click Atomic Swap between two occupied beds (A <-> B)
  const handleSwapBeds = useCallback(
    async (targetBed: BedRow) => {
      const sourceBed = swapSourceBed;
      if (!sourceBed || !targetBed || sourceBed.id === targetBed.id) return;
      if (!sourceBed.worker_id || !targetBed.worker_id || sourceBed.worker_id === targetBed.worker_id) return;
      if (!canWriteBed(sourceBed) || !canWriteBed(targetBed)) {
        toast.error('Bạn không có quyền hoán đổi giường ngoài phạm vi phụ trách.');
        return;
      }

      setBusy(true);
      setActionError('');
      try {
        // Verify live DB state of both beds before swapping
        const { data: livePair, error: liveErr } = await supabase
          .from('beds')
          .select('id, status, worker_id')
          .in('id', [sourceBed.id, targetBed.id]);

        if (liveErr) throw new Error(liveErr.message);
        const liveA = (livePair || []).find(r => String(r.id) === sourceBed.id);
        const liveB = (livePair || []).find(r => String(r.id) === targetBed.id);
        if (!liveA || !liveB || liveA.status !== 'occupied' || liveB.status !== 'occupied' ||
            liveA.worker_id !== sourceBed.worker_id || liveB.worker_id !== targetBed.worker_id) {
          toast.error('Trạng thái một trong hai giường vừa thay đổi. Vui lòng kiểm tra lại!');
          loadBeds(true);
          return;
        }

        const workerAId = sourceBed.worker_id;
        const workerBId = targetBed.worker_id;

        const first=workerById.get(workerAId),second=workerById.get(workerBId)
        if(!first||!second||first.id===second.id)throw new Error('Không xác minh được hai hồ sơ.')
        const same=(w:WorkerLite,b:typeof sourceBed)=>buildReservationSlotKey(w.ktx,w.day,w.phongSo,w.giuong)===buildReservationSlotKey(b.ktx,b.day,b.phong_so,b.giuong)
        if(!same(first,sourceBed)||!same(second,targetBed))throw new Error('Hồ sơ lệch vị trí. Cần đối soát trước.')
        const result=await swapWorkerBeds(supabase,first,second)
        if(!result.ok)throw new Error(result.error)
        // Optimistic state update
        setBeds(prev =>
          prev.map(b => {
            if (b.id === sourceBed.id) {
              return { ...b, worker_id: workerBId, ma_nv: targetBed.ma_nv, ho_va_ten: targetBed.ho_va_ten };
            }
            if (b.id === targetBed.id) {
              return { ...b, worker_id: workerAId, ma_nv: sourceBed.ma_nv, ho_va_ten: sourceBed.ho_va_ten };
            }
            return b;
          })
        );

        const actor = currentUser?.email || currentUser?.name || 'Admin';
        addLog(
          actor,
          'BED_REASSIGN',
          `Hoán đổi giường: ${sourceBed.ho_va_ten || 'A'} (${sourceBed.ktx} · ${sourceBed.day} · P${sourceBed.phong_so} · G${sourceBed.giuong}) ↔ ${targetBed.ho_va_ten || 'B'} (${targetBed.ktx} · ${targetBed.day} · P${targetBed.phong_so} · G${targetBed.giuong})`
        );

        toast.success(
          `Đã hoán đổi: ${shortName(sourceBed.ho_va_ten)} ↔ ${shortName(targetBed.ho_va_ten)}`
        );
        setSwapSourceBed(null);
        setSwapSearch('');
        setDrawerBed(null);
        refreshWorkers();
      } catch (err: any) {
        console.error('[bed-management] swap beds failed:', err);
        const msg = err?.message || 'Không thể hoán đổi giường.';
        setActionError(msg);
        toast.error(msg);
      } finally {
        setBusy(false);
      }
    },
    [workerById, swapSourceBed, canWriteBed, supabase, loadBeds, currentUser, addLog, refreshWorkers]
  );

  const swapCandidates = useMemo(() => {
    if (!swapSourceBed) return [];
    const q = swapSearch.trim().toLowerCase();
    return (beds || [])
      .filter(
        b =>
          b.status === 'occupied' &&
          b.id !== swapSourceBed.id &&
          b.worker_id &&
          b.worker_id !== swapSourceBed.worker_id &&
          canWriteBed(b)
      )
      .filter(b => {
        if (!q) return true;
        const w = b.worker_id ? workerById.get(b.worker_id) : null;
        return [b.ho_va_ten, b.ma_nv, b.ktx, b.day, `P${b.phong_so}`, `G${b.giuong}`, w?.donVi]
          .some(v => String(v ?? '').toLowerCase().includes(q));
      })
      .slice(0, 50);
  }, [swapSourceBed, beds, swapSearch, canWriteBed, workerById]);

  const handleSyncBeds = useCallback(async () => {
    if (!isAdmin) {
      toast.error('Chỉ Quản trị viên (Admin) mới có quyền chạy đồng bộ toàn bộ giường.');
      return;
    }
    if(!(await confirmDialog({title:'Đồng bộ giường toàn hệ thống',message:'Có '+dispatchStats.issues.length+' cảnh báo trong bộ lọc. Đồng bộ sẽ sửa dữ liệu toàn bộ các khu, kể cả ngoài bộ lọc. Tiếp tục?',confirmLabel:'Đồng bộ ngay',tone:'warning'})))return
    setSyncingBeds(true);
    setActionError('');
    try {
      const res = await reconcileBedsWithWorkers(supabase);
      await Promise.all([loadBeds(true), loadWorkers(), loadCapacities()]);
      const changes: string[] = [];
      if (res.deduplicatedCount > 0) changes.push(`dọn ${res.deduplicatedCount} giường trùng lặp`);
      if (res.releasedCount > 0) changes.push(`giải phóng ${res.releasedCount} giường trống`);
      if (res.assignedCount > 0) changes.push(`liên kết ${res.assignedCount} giường`);
      if (res.updatedInfoCount > 0) changes.push(`cập nhật ${res.updatedInfoCount} thông tin`);
      if (changes.length > 0) {
        toast.success(`Đồng bộ giường hoàn tất: ${changes.join(', ')}.`);
      } else {
        toast.success('Dữ liệu giường và công nhân đã đồng bộ hoàn toàn.');
      }
    } catch (err: any) {
      console.error('[bed-management] reconcile error:', err);
      const msg = err?.message || 'Không thể đồng bộ giường.';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSyncingBeds(false);
    }
  }, [isAdmin, supabase, loadBeds, loadWorkers, loadCapacities,dispatchStats.issues.length]);

  /** Resolve worker ID from bed.worker_id, context slot/name fallback, or live Supabase query */
  const resolveLiveWorkerForBed = useCallback(
    async (bed: BedRow): Promise<WorkerLite | null> => {
      const localMatch = getWorkerForBed(bed);
      if (localMatch?.id) return localMatch;

      if (bed.worker_id) {
        const { data } = await supabase
          .from('workers')
          .select('id, ho_va_ten, ma_nv, cccd, don_vi, gioi_tinh, so_dien_thoai, ngay_vao_ktx, ktx, day, phong_so, giuong')
          .eq('id', bed.worker_id)
          .maybeSingle();
        if (data?.id) {
          return {
            id: String(data.id),
            hoVaTen: String(data.ho_va_ten || ''),
            maNV: String(data.ma_nv || ''),
            cccd: String(data.cccd || ''),
            donVi: String(data.don_vi || ''),
            gioiTinh: String(data.gioi_tinh || ''),
            soDienThoai: String(data.so_dien_thoai || ''),
            ngayVaoKTX: String(data.ngay_vao_ktx || ''),
            ktx: String(data.ktx || ''),
            day: String(data.day || ''),
            phongSo: String(data.phong_so || ''),
            giuong: String(data.giuong || ''),
          };
        }
      }

      if (bed.ktx) {
        const normRoom = normalizeRoomLabel(bed.phong_so || '');
        const normBed = normalizeBedLabel(bed.giuong || '');
        const normBedDay = normDayValue(bed.day);
        const normName = normNfcLower(bed.ho_va_ten);

        const ktxWorkers: any[] = [];
        for (let page = 0; page < 15; page++) {
          const from = page * PAGE;
          const { data, error: pageErr } = await supabase
            .from('workers')
            .select('id, ho_va_ten, ma_nv, cccd, don_vi, gioi_tinh, so_dien_thoai, ngay_vao_ktx, ktx, day, phong_so, giuong')
            .ilike('ktx', bed.ktx.trim())
            .order('id', { ascending: true })
            .range(from, from + PAGE - 1);
          if (pageErr || !data || data.length === 0) break;
          ktxWorkers.push(...data);
          if (data.length < PAGE) break;
        }

        const found = ktxWorkers.find((w: any) => {
          const sameRoom = normalizeRoomLabel(String(w?.phong_so || '')) === normRoom;
          const normWorkerDay = normDayValue(w?.day);
          const sameDay = !normBedDay || !normWorkerDay || normWorkerDay === normBedDay;
          const sameBed = Boolean(normBed && normalizeBedLabel(String(w?.giuong || '')) === normBed);
          const sameName = Boolean(normName && normNfcLower(w?.ho_va_ten) === normName);
          return sameDay && sameRoom && (sameBed || sameName);
        });
        if (found?.id) {
          return {
            id: String(found.id),
            hoVaTen: String(found.ho_va_ten || ''),
            maNV: String(found.ma_nv || ''),
            cccd: String(found.cccd || ''),
            donVi: String(found.don_vi || ''),
            gioiTinh: String(found.gioi_tinh || ''),
            soDienThoai: String(found.so_dien_thoai || ''),
            ngayVaoKTX: String(found.ngay_vao_ktx || ''),
            ktx: String(found.ktx || ''),
            day: String(found.day || ''),
            phongSo: String(found.phong_so || ''),
            giuong: String(found.giuong || ''),
          };
        }
      }
      return null;
    },
    [getWorkerForBed, supabase]
  );

  /** Lựa chọn 1: gửi yêu cầu check-out sang QR Portal (status=pending) — giữ nguyên giường cho đến khi duyệt. */
  const handleCheckoutRequest = useCallback(async () => {
    const bed = drawerBed;
    if (!bed || bed.status !== 'occupied') return;
    if (!canWriteBed(bed)) {
      toast.error(`Bạn không có quyền trả phòng tại ${bed.ktx} - ${bed.day}.`);
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      const workerRef = await resolveLiveWorkerForBed(bed);
      const wid = workerRef?.id || bed.worker_id || null;
      const now = new Date().toISOString();

      let pendingCheckQuery = supabase
        .from('worker_registrations')
        .select('id')
        .eq('status', 'pending')
        .like('ghi_chu', '[CHECKOUT]%');

      if (wid) {
        pendingCheckQuery = pendingCheckQuery.eq('worker_id', wid);
      } else {
        pendingCheckQuery = pendingCheckQuery
          .eq('ktx', bed.ktx || '')
          .eq('day', bed.day || '')
          .eq('phong_so', bed.phong_so || '')
          .eq('giuong', bed.giuong || '');
      }

      const { data: existingPending } = await pendingCheckQuery.limit(1);
      if (existingPending && existingPending.length > 0) {
        toast.info('Giường / công nhân này đã có yêu cầu check-out đang chờ duyệt ở QR Portal.');
        return;
      }

      const { error } = await supabase.from('worker_registrations').insert({
        type: 'CHECKOUT',
        worker_id: wid,
        ho_va_ten: bed.ho_va_ten || workerRef?.hoVaTen || '',
        ma_nv: bed.ma_nv || workerRef?.maNV || '',
        so_cccd: workerRef?.cccd || '',
        so_dien_thoai: workerRef?.soDienThoai || '',
        ktx: bed.ktx || '',
        day: bed.day || '',
        phong_so: bed.phong_so || '',
        giuong: bed.giuong || '',
        status: 'pending',
        ghi_chu: `[CHECKOUT] Yêu cầu trả phòng từ Quản Lý Giường | Ngày: ${now.split('T')[0]}`,
      });
      if (error) throw new Error(error.message);

      const actor = currentUser?.name || currentUser?.email || 'Admin';
      addLog(
        actor,
        'CHECKOUT_REQUEST',
        `Gửi yêu cầu check-out (chờ duyệt): ${bed.ho_va_ten || workerRef?.hoVaTen || ''} (${bed.ma_nv || workerRef?.maNV || '—'}) tại ${bed.ktx} · ${bed.day} · P${bed.phong_so} · G${bed.giuong}`
      );
      toast.success('Đã gửi yêu cầu check-out sang QR Portal — giường sẽ giải phóng sau khi quản lý duyệt.');
      setDrawerBed(null);
    } catch (err: any) {
      console.error('[bed-management] checkout request failed:', err);
      const msg = err?.message || 'Không thể gửi yêu cầu check-out.';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }, [drawerBed, canWriteBed, resolveLiveWorkerForBed, supabase, currentUser, addLog]);

  /** Lựa chọn 2: Check-out & Trả giường ngay (xóa hồ sơ khỏi KTX, xác nhận đã xóa, giải phóng giường tức thì). */
  const handleHardDelete = useCallback(async () => {
    const bed = drawerBed;
    if (!bed || bed.status !== 'occupied') return;
    if (!canWriteBed(bed)) {
      toast.error(`Bạn không có quyền check-out / xóa công nhân tại ${bed.ktx} - ${bed.day}.`);
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      const workerRef = await resolveLiveWorkerForBed(bed);
      if(!workerRef||workerRef.id!==bed.worker_id)throw new Error('Cần đối soát đúng người trước khi trả giường.')
      const targetName=workerRef.hoVaTen
      const targetMaNv=workerRef.maNV
      if(!(await confirmDialog({title:'Xác nhận trả giường',message:'Xác nhận xóa hồ sơ đang ở của '+targetName+' tại '+[bed.ktx,bed.day,bed.phong_so,bed.giuong].join(' / ')+' và trả giường?',confirmLabel:'Xóa & trả giường',tone:'danger'})))return
      const actor=currentUser?.name||currentUser?.email||'Admin'
      const handover=immediateReleaseId!==bed.id
      const deletedWorkerIds=await confirmedCheckout(supabase,bed,workerRef,handover)
      setImmediateReleaseId('')
      window.dispatchEvent(new Event('stay_refresh'))
      const deletedWorkerId=deletedWorkerIds[0]
      const deletedSet=new Set(deletedWorkerIds)
      preserveDeletedWorkerEntries([workerRef])
      if (deletedWorkerIds.length > 0) {
        invalidateDeletedTombstoneCache();
        markContextWorkersDeleted(deletedWorkerIds);
        setContextWorkers(prev => prev.filter(w => !deletedSet.has(w.id)));
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('ktx_workers_updated'));
        }
      }

      setBeds(prev =>
        prev.map(b => (b.id === bed.id ? { ...b, status: handover?'maintenance':'empty', worker_id: null, ma_nv: null, ho_va_ten: null } : b))
      );

      addLog(
        actor,
        'CHECKOUT_APPROVED',
        `Check-out trực tiếp & trả giường: ${targetName || '—'} (${targetMaNv || '—'}) tại ${bed.ktx} · ${bed.day} · P${bed.phong_so} · G${bed.giuong}`
      );

      invalidateWorkerHierarchyCache();
      invalidateKtxStructureCache();
      invalidateFacilitiesCache();
      if (deletedWorkerIds.length === 0) {
        refreshWorkers().catch(() => {});
      }

      toast.success(
        handover?'Đã trả chỗ và đưa giường vào danh sách bàn giao.':deletedWorkerId
          ? `Đã check-out "${targetName}" và giải phóng Giường ${bed.giuong}!`
          : `Đã giải phóng Giường ${bed.giuong} (hồ sơ đã được gỡ trước đó)!`
      );
      setDrawerBed(null);
    } catch (err: any) {
      console.error('[bed-management] hard delete failed:', err);
      const msg = err?.message || 'Không thể check-out / xóa công nhân khỏi KTX.';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }, [immediateReleaseId,drawerBed, canWriteBed, resolveLiveWorkerForBed, supabase, currentUser, markContextWorkersDeleted, setContextWorkers, addLog, refreshWorkers]);

  const setBedStatus = useCallback(
    async (bed: BedRow, status: BedStatus) => {
      if (!canWriteBed(bed)) {
        toast.error(`Bạn không có quyền đổi trạng thái giường tại ${bed.ktx} - ${bed.day}.`);
        return;
      }
      setBusy(true);
      setActionError('');
      if(bed.worker_id||bed.status==='occupied'){setBusy(false);toast.error('Chuyển người đang ở trước khi bảo trì.');return}
      const prevStatus = bed.status;
      setBeds(prev => prev.map(b => (b.id === bed.id ? { ...b, status } : b)));
      try {
        const { error } = await supabase
          .from('beds')
          .update({ status })
          .eq('id', bed.id).eq('status',prevStatus).is('worker_id',null).select('id').single();
        if (error) {
          setBeds(prev => prev.map(b => (b.id === bed.id ? { ...b, status: prevStatus } : b)));
          throw new Error(error.message);
        }
        const actor = currentUser?.name || currentUser?.email || 'Admin';
        addLog(
          actor,
          'Sửa',
          `Cập nhật trạng thái giường ${bed.ktx} · ${bed.day} · P${bed.phong_so} · G${bed.giuong} → ${status === 'maintenance' ? 'Bảo trì' : 'Sẵn sàng (Trống)'}`
        );
        drawerBed && setDrawerBed(status === 'empty' ? null : { ...drawerBed, status });
        toast.success(status === 'maintenance' ? `Đã chuyển G${bed.giuong} sang Bảo trì` : `Đã đưa G${bed.giuong} về Sẵn sàng`);
      } catch (err: any) {
        console.error('[bed-management] set bed status failed:', err);
        setActionError(err?.message || 'Không thể cập nhật trạng thái giường.');
      } finally {
        setBusy(false);
      }
    },
    [supabase, canWriteBed, currentUser, addLog, drawerBed]
  );

  const handleExportBeds = useCallback(async () => {
    if (bedsFiltered.length === 0) {
      toast.warning('Không có dữ liệu giường nào khớp bộ lọc để xuất Excel.');
      return;
    }
    const rows = bedsFiltered.map((b, idx) => {
      const w = b?.worker_id ? workerById.get(b.worker_id) : null;
      return {
        'STT': idx + 1,
        'KTX': b.ktx || '—',
        'Dãy': b.day || '—',
        'Phòng': b.phong_so ? `Phòng ${b.phong_so}` : '—',
        'Giường': b.giuong ? formatGiuongTag(b.giuong) : '—',
        'Trạng thái': b.status === 'occupied' ? 'Đã ở' : b.status === 'maintenance' ? 'Đang bảo trì' : 'Còn trống',
        'Điều hành': !holdsVerified||!roomsLoaded||!verifiedBeds?'Chưa xác minh':({ready:'Sẵn sàng',reserved:'Giữ chỗ',locked:'Phòng khóa',maintenance:'Bảo trì',occupied:'Đang ở',conflict:'Cần đối soát'})[stateOf(b)],
        'Họ và tên': b.ho_va_ten || w?.hoVaTen || '',
        'Mã NV': b.ma_nv || w?.maNV || '',
        'Đơn vị': w?.donVi || '',
        'SĐT': w?.soDienThoai || '',
        'Ngày vào KTX': w?.ngayVaoKTX || '',
      };
    });
    const today = getVNDateString();
    const scope = filterKtx ? filterKtx.replace(/\s+/g, '_') : 'TatCa';
    const ok = await exportToExcel(rows, `DanhSach_Giuong_${scope}_${today}.xlsx`, 'Danh sách giường');
    if (ok) {
      toast.success(`Đã xuất ${rows.length.toLocaleString('vi-VN')} giường ra file Excel.`);
    } else {
      toast.error('Không thể xuất file Excel.');
    }
  }, [bedsFiltered, workerById, filterKtx,holdsVerified,stateOf,roomsLoaded,verifiedBeds]);

  const candidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    return (workers || []).filter(w => {
      if (!w?.id) return false;
      if (occupiedIds.has(w.id)) return false;
      if (!q) return true;
      return [w.hoVaTen, w.maNV, w.donVi].some(v => String(v ?? '').toLowerCase().includes(q));
    });
  }, [workers, occupiedIds, candidateSearch]);

  const isFemale = (worker?: WorkerLite | null) => {
    const g = (worker?.gioiTinh || '').trim().toLowerCase();
    return g === 'nữ' || g === 'nu' || g === 'female' || g.includes('nữ');
  };

  // ─── Small building blocks (Sơ Đồ Giường Tầng Trực Quan) ──────────────────
  const statusBadge = (status: BedStatus, female: boolean) => {
    if (status === 'occupied') {
      return female ? (
        <span className="text-[11px] font-bold text-pink-tone tracking-tight">♀ Nữ</span>
      ) : (
        <span className="text-[11px] font-bold text-lnk tracking-tight">♂ Nam</span>
      );
    }
    if (status === 'maintenance') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-wn">
          <Wrench size={10} /> Bảo trì
        </span>
      );
    }
    return <span className="text-[11px] font-semibold text-ok">Còn trống</span>;
  };

  const bedCellClasses = (status: BedStatus, female: boolean) => {
    if (status === 'occupied') {
      return female
        ? 'bg-surf border border-pink-tint hover:border-[var(--pink-fg)] hover:tint-pink'
        : 'bg-surf border border-pri2/55 hover:border-pri2 hover:bg-bdg/45';
    }
    if (status === 'maintenance') {
      return 'tint-wn border border-wn/65 hover:border-wn';
    }
    return 'bg-page/60 border border-dashed border-ok/45 hover:border-ok2 hover:bg-okbg/40';
  };

  const bedHeadboardClass = (status: BedStatus, female: boolean) => {
    if (status === 'occupied') {
      return female ? 'bg-[var(--pink-fg)]' : 'bg-pri2';
    }
    if (status === 'maintenance') {
      return 'bg-wn';
    }
    return 'bg-ok2/45';
  };

  const BedTooltip = ({ bed, worker }: { bed: BedRow; worker?: WorkerLite | null }) => (
    <div
      className="pointer-events-none absolute left-1/2 bottom-full z-40 mb-2 hidden sm:block w-64 -translate-x-1/2"
      role="tooltip"
    >
      <div className="rounded-xl border border-bdr bg-page shadow-lg p-3">
        {(() => {
          const w = bed?.worker_id ? (workerById.get(bed.worker_id) || worker) : worker;
          const name = bed?.ho_va_ten || w?.hoVaTen || null;
          const female = isFemale(w);
          return (
            <>
              <div className="flex items-center gap-2.5 mb-2">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${name ? (female ? 'tint-pink text-pink-tone border border-pink-tint' : 'bg-bdg text-lnk border border-pri2/40') : 'bg-act text-mu'}`}>
                  {name ? name.charAt(0).toUpperCase() : <BedDouble size={16} />}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-tx truncate">{name || 'Giường trống'}</p>
                  <p className="text-[11px] text-mu font-tabular truncate">
                    Mã NV: {bed?.ma_nv || w?.maNV || '—'}
                  </p>
                </div>
              </div>
              {name && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-[11px] text-mu">
                  <dt className="flex items-center gap-1 text-ic"><Phone size={10} /> SĐT</dt>
                  <dd className="font-tabular truncate">{w?.soDienThoai || '—'}</dd>
                  <dt className="flex items-center gap-1 text-ic"><Calendar size={10} /> Vào</dt>
                  <dd className="font-tabular truncate">{w?.ngayVaoKTX || '—'}</dd>
                  <dt className="flex items-center gap-1 text-ic"><Briefcase size={10} /> Đơn vị</dt>
                  <dd className="truncate">{w?.donVi || '—'}</dd>
                  <dt className="flex items-center gap-1 text-ic"><Building2 size={10} /> Giường</dt>
                  <dd className="truncate font-tabular">{[bed?.ktx, bed?.day, `P${bed?.phong_so}`, formatGiuongTag(bed?.giuong)].filter(Boolean).join(' · ')}</dd>
                </dl>
              )}
            </>
          );
        })()}
      </div>
    </div>
  );

  const needsFacilities = !opsFacilitiesList.length;
  const failedRead = bedError ? 'danh sách giường' : holdError ? 'giữ chỗ' :
    lockError ? 'trạng thái khóa phòng' : needsFacilities && capacityState === 'error' ? 'danh mục phòng' : '';
  const readyForCounts = verifiedBeds && holdsVerified && roomsLoaded && !workersLoading &&
    catalogLoaded && (!needsFacilities || capacityState === 'ready') &&
    liveHubOrAll(filterKtx, hubVisible) === filterKtx;
  useEffect(() => {
    if (readyForCounts || failedRead) {
      setSlowRead(false);
      return;
    }
    const timer = setTimeout(() => setSlowRead(true), 4500);
    return () => clearTimeout(timer);
  }, [readyForCounts, failedRead]);

  return (
    <div className="px-3 sm:px-6 lg:px-8 xl:px-10 py-4 sm:py-5 max-w-screen-2xl mx-auto space-y-5 bg-transparent min-h-screen">
      {/* Unified Header — 3 Clear Workspace Tabs + Single Tools Menu */}
      <div className="pvt-module flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-bdr">
        <div className="flex items-center gap-3 min-w-0">
          <CraftIconBadge icon={BedDouble} tone="blue" size="md" />
          <div className="min-w-0">
            <h1 className="text-base sm:text-xl font-extrabold text-tx tracking-tight truncate">
              Quản Lý Phòng &amp; Giường
            </h1>
            <p className="text-[11px] sm:text-xs text-mu mt-0.5 truncate">
              Mặt bằng phòng, xếp phòng hàng loạt và điều phối giữ chỗ tập trung tại một màn hình
            </p>
          </div>
        </div>

        {/* 3 Primary Workspace Tabs + Tools Dropdown */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="pvt-bed-tabs max-w-full inline-flex items-center gap-1 p-1 rounded-xl bg-surf border border-bdr overflow-x-auto">
            <button
              type="button"
              onClick={() => setWorkspaceTab('map')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                workspaceTab === 'map' ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act/60'
              }`}
            >
              <LayoutGrid size={14} />
              <span>Mặt Bằng Phòng</span>
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceTab('batch')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                workspaceTab === 'batch' ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act/60'
              }`}
            >
              <Wand2 size={14} />
              <span>Xếp Hàng Loạt</span>
              {readyForCounts && unassignedWorkersList.length > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[10.5px] font-mono font-tabular font-bold ${
                    workspaceTab === 'batch'
                      ? 'bg-white/20 text-white'
                      : 'tint-wn text-wn border border-wn/35'
                  }`}
                >
                  {unassignedWorkersList.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceTab('dispatch')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                workspaceTab === 'dispatch' ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act/60'
              }`}
            >
              <ArrowLeftRight size={14} />
              <span>Điều Phối &amp; Giữ Chỗ</span>
              {readyForCounts && reservations.length > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-md text-[10.5px] font-mono font-tabular font-bold ${
                    workspaceTab === 'dispatch'
                      ? 'bg-white/20 text-white'
                      : 'bg-purple-500/15 text-purple-400'
                  }`}
                >
                  {reservations.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceTab('attendance')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                workspaceTab === 'attendance' ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act/60'
              }`}
            >
              <ClipboardCheck size={14} />
              <span>Điểm Danh Phòng</span>
            </button>
          </div>

          {readyForCounts && workspaceTab==='map'&&<StayPanel defaultOpen={dispatchReview} {...dispatchStats} available={holdsVerified&&verifiedBeds&&roomsLoaded&&!loading}
            onReady={()=>{setFilterStatus('ready');setView('table')}}
            onSearch={query=>{setFilterStatus('all');setSearchQuery(query);setView('table')}}
            onHolds={()=>setReserveModalState({open:true,mode:'manage',preselected:[]})}
            onExpire={async()=>{
              const cutoff=getVNDateString(new Date(Date.now()-86400000))
              const ids=Array.from(new Set(bedsFiltered.map(b=>getReservationForBed(b)).filter(r=>r&&r.expected_date<cutoff).map(r=>r!.id)))
              if(!isAdmin||!ids.length){setReserveModalState({open:true,mode:'manage',preselected:[]});return}
              if(!(await confirmDialog({title:'Xử lý giữ chỗ quá hạn',message:'Chuyển '+ids.length+' lượt giữ chỗ đã quá hạn hơn một ngày trong phạm vi đang xem sang hết hạn?',confirmLabel:'Chuyển hết hạn',tone:'warning'})))return
              const {data,error}=await supabase.rpc('pvt_stay_action',{a:'expire',j:{ids,count:ids.length}})
              if(error)toast.error(error.message);else toast.success('Đã xử lý '+data.count+' lượt.')
              await loadReservations()
            }}/>}
          {readyForCounts && <div ref={toolsMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setShowToolsMenu(prev => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showToolsMenu ? 'bg-act border-pri2/50 text-tx' : 'bg-surf border-bdr2 text-tx hover:bg-act'
              }`}
              aria-expanded={showToolsMenu}
              aria-label="Công cụ quản lý phòng và giường"
            >
              <MoreHorizontal size={15} className="text-mu" />
              <span className="hidden sm:inline">Công cụ</span>
            </button>

            <AdaptiveActionMenu
              open={showToolsMenu}
              onClose={() => setShowToolsMenu(false)}
              anchorRef={toolsMenuRef}
              title="Công cụ Phòng & Giường"
              width={248}
            >
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => { setShowToolsMenu(false); setShowHallwayInspector(true); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act transition-colors text-left disabled:opacity-50 cursor-pointer"
                >
                  <ClipboardCheck size={14} className="text-ok shrink-0" />
                  <span>Kiểm phòng hành lang (Mobile)</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={syncingBeds || refreshing || loading}
                    onClick={() => { setShowToolsMenu(false); void handleSyncBeds(); }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act transition-colors text-left disabled:opacity-50 cursor-pointer"
                  >
                    <ArrowRightLeft size={14} className={`text-lnk shrink-0 ${syncingBeds ? 'animate-spin' : ''}`} />
                    <span>{syncingBeds ? 'Đang đồng bộ giường...' : 'Đồng bộ giường với CSVC'}</span>
                  </button>
                )}
                <div className="my-1 border-t border-bdr" />
                <button
                  type="button"
                  disabled={loading || bedsFiltered.length === 0}
                  onClick={() => { setShowToolsMenu(false); handleExportBeds(); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act transition-colors text-left disabled:opacity-50 cursor-pointer"
                >
                  <Download size={14} className="text-ok shrink-0" />
                  <span>Xuất danh sách Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowToolsMenu(false); setShowQrPrint(true); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act transition-colors text-left cursor-pointer"
                >
                  <Printer size={14} className="text-mu shrink-0" />
                  <span>In tem QR giường</span>
                </button>
                <button
                  type="button"
                  disabled={refreshing || loading}
                  onClick={() => {
                    setShowToolsMenu(false);
                    loadBeds();
                    loadWorkers();
                    loadCapacities();
                    void fetchRoomLocks(true,true).then(locks=>{setRoomLocks(locks);setRoomsLoaded(true)}).catch(()=>setRoomsLoaded(false))
                    window.dispatchEvent(new Event('stay_refresh'));
                    loadReservations();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act transition-colors text-left disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={14} className={`text-mu shrink-0 ${refreshing || loading ? 'animate-spin text-pri2' : ''}`} />
                  <span>Làm mới dữ liệu</span>
                </button>
            </AdaptiveActionMenu>
          </div>}
        </div>
      </div>

      {!isAdmin && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-bdg border border-bdr2 text-xs text-lnk">
          <Lock size={14} className="shrink-0" />
          <span>
            Chế độ phân quyền: bạn chỉ có thể gán, chuyển hoặc bảo trì giường thuộc phạm vi phụ trách (
            <strong>{currentUser?.assignedBlocks?.length ? currentUser.assignedBlocks.join(', ') : 'Chỉ xem'}</strong>).
          </span>
        </div>
      )}

      {!readyForCounts && (workspaceTab === 'map' || workspaceTab === 'dispatch') && (
        <section className="rounded-2xl border border-bdr bg-surf p-5 space-y-4" role={failedRead ? 'alert' : 'status'}>
          <div className="flex flex-wrap items-center gap-3 text-sm text-tx">
            {failedRead ? <AlertCircle size={18} className="text-dgr" /> : <RefreshCw size={16} className="animate-spin text-pri2" />}
            <span>{failedRead ? 'Không tải được ' + failedRead + '. Chưa thể xác nhận số liệu.' :
              slowRead ? 'Kết nối chậm. Đang xác minh số liệu phòng và giường…' : 'Đang tải phòng và giường…'}</span>
            {(failedRead || slowRead) && <button type="button" onClick={() => window.location.reload()}
              className="ml-auto rounded-lg border border-bdr2 px-3 py-2 font-semibold hover:bg-act">Tải lại trang</button>}
          </div>
          {!failedRead && <div aria-hidden="true" className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
            {Array.from({length:6}, (_,i) => <div key={i} className="h-20 rounded-xl skeleton-pulse" />)}
          </div>}
        </section>
      )}
      {readyForCounts && workspaceTab==='map'&&<Turnover beds={bedsFiltered} reload={()=>void loadBeds(true)}/>}
      {actionError && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl tint-dgr border border-dgr text-dgr text-sm">
          <AlertCircle size={16} className="shrink-0" />
          <span>{actionError}</span>
          <button onClick={() => setActionError('')} className="ml-auto opacity-70 hover:opacity-100"><X size={14} /></button>
        </div>
      )}

      {/* ─── TAB 2: Xếp Phòng Hàng Loạt (Embedded) ─── */}
      {workspaceTab === 'batch' && (
        <BatchAssignClient
          embedded
          externalRoomLocks={roomLocks}
          initialOpenIntake={searchParams?.get('intake') === '1'}
          onCommitted={() => {
            void loadBeds(true);
            void loadCapacities();
          }}
        />
      )}

      {/* ─── TAB 4: Điểm Danh Nhanh Theo Phòng Trưởng ─── */}
      {workspaceTab === 'attendance' && (
        <RoomAttendanceTab initialAlertOnly={searchParams?.get('alert') === '3nights'} />
      )}

      {/* ─── TAB 3: Điều Phối & Giữ Chỗ (Reservations, Group Intake, Swap, Consolidate) ─── */}
      {readyForCounts && workspaceTab === 'dispatch' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 1: Giữ chỗ & Đón đoàn */}
            <div className="rounded-xl border border-bdr bg-surf p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-tx">
                    <BookmarkCheck size={16} className="text-purple-400" />
                    Giữ chỗ &amp; Đón đoàn
                  </span>
                  <span className="text-xs font-mono font-tabular font-bold text-purple-400">
                    {reservations.length} suất đang giữ
                  </span>
                </div>
                <p className="text-xs text-mu leading-relaxed">
                  Đặt trước phòng/giường liền kề cho đoàn công nhân sắp nhận việc, tránh bị người khác xếp đè trước ngày đến.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReserveModalState({ open: true, mode: 'create', preselected: [] })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-pri text-white text-xs font-semibold hover:opacity-95 cursor-pointer whitespace-nowrap"
                >
                  <BookmarkCheck size={13} />
                  <span>Đặt giữ chỗ mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGroupIntakeModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                >
                  <Users size={13} className="text-ok" />
                  <span>Dự báo đón đoàn</span>
                </button>
              </div>
            </div>

            {/* Card 2: Hoán đổi giường A ⇄ B */}
            <div className="rounded-xl border border-bdr bg-surf p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-tx">
                    <ArrowLeftRight size={16} className="text-lnk" />
                    Hoán đổi giường (A ⇄ B)
                  </span>
                  <span className="text-xs font-mono font-tabular text-mu">
                    {occupiedCount} đang ở
                  </span>
                </div>
                <p className="text-xs text-mu leading-relaxed">
                  Đổi chỗ trực tiếp giữa 2 công nhân bất kỳ trong 1 giao dịch nguyên tử, tự động kiểm tra an toàn giới tính phòng.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setGlobalSwapState({ open: true })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeftRight size={13} className="text-lnk" />
                  <span>Mở công cụ Hoán đổi</span>
                </button>
              </div>
            </div>

            {/* Card 3: Dồn phòng tiết kiệm */}
            <div className="rounded-xl border border-bdr bg-surf p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-tx">
                    <Minimize2 size={16} className="text-ok" />
                    Dồn phòng tiết kiệm điện nước
                  </span>
                  <span className="text-xs font-mono font-tabular text-wn font-semibold">
                    {sparseRoomsCount} phòng ở lẻ
                  </span>
                </div>
                <p className="text-xs text-mu leading-relaxed">
                  Gợi ý gom các phòng đang ở lẻ tẻ (1–5 người) về chung phòng cùng giới tính/đơn vị để trả lại phòng trống hoàn chỉnh.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setShowConsolidationModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                >
                  <Minimize2 size={13} className="text-ok" />
                  <span>Phân tích &amp; Dồn phòng</span>
                </button>
              </div>
            </div>
          </div>

          {/* Active Reservations Table */}
          <div className="rounded-xl border border-bdr bg-surf overflow-hidden">
            <div className="px-4 py-3 border-b border-bdr flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-tx">Danh sách giường đang giữ chỗ ({reservations.length})</h2>
                <p className="text-xs text-mu mt-0.5">Tự động giải phóng nếu quá ngày nhận phòng dự kiến quá 1 ngày</p>
              </div>
              {reservations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setReserveModalState({ open: true, mode: 'manage', preselected: [] })}
                  className="px-3 py-1.5 rounded-lg border border-bdr2 bg-page hover:bg-act text-xs font-semibold text-tx cursor-pointer whitespace-nowrap"
                >
                  Quản lý chi tiết
                </button>
              )}
            </div>
            {reservations.length === 0 ? (
              <div className="p-8 text-center text-xs text-mu">
                Hiện chưa có suất giữ chỗ nào. Bấm “Đặt giữ chỗ mới” ở trên khi chuẩn bị đón đoàn công nhân.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-bdr text-mu bg-page/50">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-semibold">Tên đoàn / Ghi chú</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Vị trí giữ</th>
                      <th className="px-4 py-2.5 text-left font-semibold">Ngày đến dự kiến</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bdr">
                    {reservations.slice(0, 30).map(r => (
                      <tr key={r.id} className="hover:bg-act/40">
                        <td className="px-4 py-2.5 font-semibold text-tx">{r.group_name}</td>
                        <td className="px-4 py-2.5 font-mono font-tabular text-lnk">
                          {r.day} · {formatRoomDisplay(r.phong_so)} · G{r.giuong}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-tabular text-mu">{r.expected_date || '—'}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await cancelBedReservation(r.id, supabase);
                              if (ok) {
                                toast.success(`Đã hủy giữ chỗ G${r.giuong} (${formatRoomDisplay(r.phong_so)})`);
                                void loadReservations();
                              }
                            }}
                            className="text-dgr hover:underline font-semibold cursor-pointer"
                          >
                            Hủy giữ chỗ
                          </button>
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

      {/* ─── TAB 1: Mặt Bằng Phòng (Room Cards Default + Sub-Views + Unassigned Dock) ─── */}
      {readyForCounts && workspaceTab === 'map' && (
        <>
          {/* Top Bar Controls (Mobile Collapsible Filters + Clean Stats + Sub-View Switcher) */}
          <div className="surface-elevated rounded-2xl p-3.5 sm:p-5 space-y-3.5">
        {/* Always-visible Search + Mobile Filter Toggle */}
        <div className="flex items-center gap-2 md:hidden">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ic" />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Tìm tên, mã NV, giường (G1)…"
              className="w-full bg-page/70 border border-bdr2 text-tx placeholder-mu rounded-xl pl-9 pr-8 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pri2/50"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ic hover:text-tx p-0.5"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(prev => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold shrink-0 cursor-pointer transition-colors ${
              mobileFiltersOpen || activeBedFilterCount > 0
                ? 'bg-bdg border-pri2/50 text-lnk'
                : 'bg-surf border-bdr2 text-tx'
            }`}
          >
            <SlidersHorizontal size={14} />
            <span>Lọc</span>
            {activeBedFilterCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-md bg-pri text-white text-[10px] font-mono">
                {activeBedFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Filter Selects (Always visible on md+, collapsible on mobile) */}
        <div className={`${mobileFiltersOpen ? 'grid grid-cols-2 gap-2.5 pt-1' : 'hidden'} md:flex md:flex-wrap md:gap-3 md:items-end`}>
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold text-mu">KTX</label>
            <select
              value={filterKtx}
              onChange={e => { setFilterKtx(e.target.value); setFilterDay(''); setFilterRoom(''); }}
              className="bg-page/60 border border-bdr2 text-tx rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50 md:min-w-[130px] cursor-pointer"
            >
              <option value="">Tất cả KTX</option>
              {ktxList.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>
          {filterKtx && (
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-mu">Dãy</label>
              <select
                value={filterDay}
                onChange={e => { setFilterDay(e.target.value); setFilterRoom(''); }}
                className="bg-page/60 border border-bdr2 text-tx rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50 md:min-w-[110px] cursor-pointer"
              >
                <option value="">Tất cả dãy</option>
                {dayList.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          )}
          {filterKtx && filterDay && (
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-mu">Phòng</label>
              <select
                value={filterRoom}
                onChange={e => setFilterRoom(e.target.value)}
                className="bg-page/60 border border-bdr2 text-tx rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50 md:min-w-[110px] cursor-pointer"
              >
                <option value="">Tất cả phòng</option>
                {roomList.map(r => <option key={r} value={r}>{formatRoomDisplay(r)}</option>)}
              </select>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-semibold text-mu">Trạng thái</label>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value as BedFilterStatus)}
              className="bg-page/60 border border-bdr2 text-tx rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-pri2/50 md:min-w-[130px] cursor-pointer"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="occupied">Đã ở</option>
              <option value="empty">Trống chưa giữ</option><option value="ready">Sẵn sàng</option>
              <option value="reserved">Đã giữ chỗ ({reservations.length})</option>
              <option value="maintenance">Đang bảo trì</option>
            </select>
          </div>
          <div className="hidden md:block flex-1 min-w-[220px]">
            <label className="text-[11px] font-semibold text-mu">Tìm kiếm nhanh</label>
            <div className="relative mt-1">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ic" />
              <input
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Tên công nhân, mã NV, số giường (G1), tên đoàn giữ chỗ…"
                className="w-full bg-page/60 border border-bdr2 text-tx placeholder-mu rounded-xl pl-9 pr-8 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pri2/50"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ic hover:text-tx p-0.5"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="v7-coverage flex flex-wrap items-center justify-between gap-2">
        {!!roomCoverage.total && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-mu">
          <b className="text-tx">{roomCoverage.total} phòng lưu trú</b>
          <span>{roomCoverage.fitted} đã lắp giường</span>
          <span className={roomCoverage.missing ? 'text-wn' : ''}>{roomCoverage.missing} chưa lắp giường</span>
          {!!roomCoverage.duplicates && <span className="text-wn">{roomCoverage.duplicates} nhóm phòng trùng · chỉ tính một lần</span>}
        </div>}
        <details className="rounded-xl border border-bdr bg-surf px-3 py-2 text-xs text-tx">
          <summary className="font-semibold cursor-pointer">Dự tính tiếp nhận đoàn</summary>
          <p className="my-2 text-mu">Chỉ gợi ý trong khu, dãy và phòng đang chọn. Ưu tiên cùng đơn vị rồi đến phòng đang ở. Không giữ chỗ.</p>
          <div className="flex flex-wrap gap-2">
            <input type="number" min="1" aria-label="Số người trong đoàn" placeholder="Số người" value={arrivalSize} onChange={e=>setArrivalSize(e.target.value)} className="w-28 rounded-lg bg-bg border border-bdr p-2"/>
            <select aria-label="Giới tính đoàn" value={arrivalGender} onChange={e=>setArrivalGender(e.target.value==='male'?'male':'female')} className="rounded-lg bg-bg border border-bdr p-2"><option value="male">Nam</option><option value="female">Nữ</option></select>
            <input aria-label="Đơn vị ưu tiên" placeholder="Đơn vị (tùy chọn)" value={arrivalUnit} onChange={e=>setArrivalUnit(e.target.value)} className="rounded-lg bg-bg border border-bdr p-2"/>
          </div>
          {planningArrival && <div className="mt-2 space-y-1" role="status">{!arrivalRooms ? 'Chọn một khu, bỏ tìm kiếm và chọn tất cả trạng thái. Chờ xác minh giường và giữ chỗ.' : !arrivalPlan ? 'Nhập số người nguyên dương.' : <>
            <b>{arrivalPlan.allocations.length} phòng · {Number(arrivalSize)-arrivalPlan.remaining} chỗ phù hợp · thiếu {arrivalPlan.remaining}</b>
            {arrivalPlan.allocations.map(a=><p key={a.key}>{a.key.split('||').join(' · ')} — {a.places} người</p>)}
          </>}</div>}
        </details>
        </div>
        {/* Clean Stats Strip (2-col mobile / 3-col sm / 6-col desktop) */}
        <div className="pvt-bed-counts grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 sm:gap-2.5">
          {[
            { label: 'Tổng giường', value: bedsFiltered.length, color: 'text-tx' },
            { label: 'Đã ở', value: occupiedCount, color: 'text-ok' },
            { label: 'Trống chưa giữ', value: emptyCount, color: 'text-lnk' },
            { label: 'Giữ chỗ', value: reservedCount, color: 'text-purple-400' },
            { label: 'Bảo trì', value: maintenanceCount, color: 'text-wn' },
            { label: 'Lấp đầy', value: `${fillRateInView}%`, color: 'text-lnk' },
          ].map(s => (
            <div key={s.label} className="rounded-xl border border-bdr bg-page/45 px-3 py-2.5 sm:px-2.5 sm:py-2">
              <p className="text-[11px] text-mu font-medium truncate">{s.label}</p>
              <p className={`text-lg sm:text-xl font-extrabold font-tabular mt-0.5 ${s.color}`}>
                {typeof s.value === 'number' ? s.value.toLocaleString('vi-VN') : s.value}
              </p>
            </div>
          ))}
        </div>

        {/* Sub-View Switcher + Unassigned Queue Toggle + Compact Legend */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 pt-2.5 border-t border-bdr">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
            <div className="overflow-x-auto scrollbar-thin max-w-full">
              <SlidingTabs
                layoutId="bed-management-subview"
                compact
                value={view}
                onChange={setView}
                tabs={[
                  { id: 'rooms', label: 'Thẻ Phòng', icon: Building2 },
                  { id: 'grid', label: 'Sơ Đồ Giường', icon: LayoutGrid },
                  { id: 'table', label: 'Danh Sách', icon: Table2 },
                ]}
              />
            </div>

            <Link
              href="/report-dashboard?tab=toan-khu"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl border border-bdr2 bg-page hover:bg-act text-xs font-bold text-lnk transition-colors whitespace-nowrap self-start sm:self-auto"
            >
              <BarChart3 size={13} />
              <span>Thống kê lấp đầy</span>
            </Link>

            <button
              type="button"
              onClick={() => setShowUnassignedDock(prev => !prev)}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto ${
                showUnassignedDock
                  ? 'bg-pri text-white border-pri'
                  : unassignedWorkersList.length > 0
                    ? 'tint-wn border-wn/45 text-wn hover:opacity-90'
                    : 'bg-page border-bdr2 text-tx hover:bg-act'
              }`}
            >
              <UserPlus size={13} />
              <span>Chờ xếp giường ({unassignedWorkersList.length})</span>
            </button>

            {view === 'grid' && (
              <button
                type="button"
                onClick={() => {
                  setDragMode(prev => {
                    const next = !prev;
                    if (next) toast.info('Đã bật chế độ Kéo–Thả trên sơ đồ chi tiết giường.');
                    return next;
                  });
                }}
                className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  dragMode
                    ? 'bg-pri text-white border-pri'
                    : 'border-bdr2 bg-page text-tx hover:bg-act'
                }`}
              >
                <Move size={13} />
                <span>{dragMode ? 'Đang Kéo–Thả' : 'Kéo–Thả'}</span>
              </button>
            )}
          </div>

          <div className="pvt-legend flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] sm:text-xs text-mu">
            <span className="inline-flex items-center gap-1 font-medium text-lnk">Nam</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-medium text-pink-tone">Nữ</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-medium text-ok">Trống</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-medium text-purple-400">Giữ chỗ</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-medium text-wn">Bảo trì / Khóa</span>
          </div>
        </div>
      </div>

      {/* Drag & Drop Helper Tray (visible only when dragMode is ON in grid view) */}
      {dragMode && view === 'grid' && (
        <div className="rounded-2xl border border-pri2/45 bg-bdg/45 p-3.5 space-y-2.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-lnk">
              <Move size={15} />
              <span>Chế độ Kéo–Thả đang BẬT</span>
              <span className="font-normal text-mu">
                — Kéo thẻ công nhân bên dưới (hoặc giường đang ở) thả vào giường trống để chuyển; thả đè lên giường khác để hoán đổi A ⇄ B
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDragMode(false)}
              className="px-2.5 py-1 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx hover:bg-act cursor-pointer"
            >
              Tắt Kéo–Thả
            </button>
          </div>
          {(() => {
            const unassigned = (workers || []).filter(w => w?.id && !occupiedIds.has(w.id)).slice(0, 30);
            if (unassigned.length === 0) {
              return (
                <p className="text-xs text-mu">
                  Hiện không có công nhân chưa xếp giường. Anh vẫn có thể kéo trực tiếp các giường đang ở bên dưới để đổi phòng hoặc hoán đổi!
                </p>
              );
            }
            return (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-mu">
                  Công nhân chưa xếp giường ({(workers || []).filter(w => w?.id && !occupiedIds.has(w.id)).length}) — Kéo thả vào ô giường trống:
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                  {unassigned.map(w => (
                    <div
                      key={w.id}
                      draggable
                      onDragStart={e => {
                        e.dataTransfer.setData(
                          'application/json',
                          JSON.stringify({ type: 'unassigned', workerId: w.id })
                        );
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surf border border-pri2/40 text-xs font-semibold text-tx cursor-grab active:cursor-grabbing hover:border-pri2 shadow-xs"
                    >
                      <GripVertical size={12} className="text-mu shrink-0" />
                      <span>{w.hoVaTen}</span>
                      {w.gioiTinh && <span className="text-[10px] text-mu">({w.gioiTinh})</span>}
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[1, 2].map(r => (
            <div key={r} className="rounded-2xl border border-bdr bg-surf p-4 space-y-3">
              <div className="flex justify-between items-center">
                <div className="h-6 w-24 rounded-lg skeleton-pulse" />
                <div className="h-4 w-20 rounded-md skeleton-pulse" />
              </div>
              <div className="h-1.5 w-full rounded-full skeleton-pulse" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                {[1, 2, 3, 4].map(b => (
                  <div key={b} className="h-16 rounded-xl skeleton-pulse" />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : beds.length === 0 ? (
        <div className="rounded-2xl border border-wn tint-wn p-8 text-center space-y-2">
          <BedDouble size={34} className="mx-auto text-wn" />
          <p className="font-semibold text-wn">Chưa có dữ liệu giường trong bảng <code>beds</code></p>
          <p className="text-sm text-wn/80">Chạy <code className="font-mono">supabase/bootstrap.sql</code> trong SQL Editor, hoặc thêm phòng ở Cơ Sở Vật Chất — giường sẽ tự sinh.</p>
        </div>
      ) : (
        <div className={showUnassignedDock ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-start' : ''}>
          {showUnassignedDock && (
            <div className="lg:col-span-3">
              <UnassignedWorkersDock
                workers={unassignedWorkersList}
                pickedWorkerId={pickedWorker?.id || null}
                onPickWorker={setPickedWorker}
                onOpenBatchTab={() => {
                  setShowUnassignedDock(false);
                  setPickedWorker(null);
                  setWorkspaceTab('batch');
                }}
                onClose={() => {
                  setShowUnassignedDock(false);
                  setPickedWorker(null);
                }}
              />
            </div>
          )}

          <div className={showUnassignedDock ? 'lg:col-span-9 min-w-0' : 'min-w-0'}>
            {/* ─── COMPACT ROOM OVERVIEW (Default View) ─── */}
            {view === 'rooms' && (
              <RoomOverviewBoard
                roomGroups={roomGroups}
                roomGenderMap={roomGenderMap}
                roomLocks={roomLocks}
                getWorkerForBed={getWorkerForBed}
                getReservationForBed={getReservationForBed}
                pickedWorker={pickedWorker}
                canWriteRoom={(ktx, day) => isAdmin || canWriteBlock(day, ktx)}
                onQuickAssignWorkerToRoom={handleQuickAssignWorkerToRoom}
                onQuickAssignWorkerToBed={handleQuickAssignWorkerToBed}
                onDropWorkerIdOnRoom={handleDropWorkerIdOnRoom}
                onDropWorkerIdOnBed={handleDropWorkerIdOnBed}
                onOpenEmptyBedAssign={bed => {
                  setAssignTarget(bed);
                  setCandidateSearch('');
                }}
                onOpenBedDrawer={bed => setDrawerBed(bed)}
                onSetRoomGender={handleSetRoomGender}
                onToggleRoomLock={handleToggleRoomLock}
                onBulkToggleRoomLock={handleBulkToggleRoomLock}
                onPrintRoomRoster={handlePrintRoomRoster}
                onPrintDayRosters={handlePrintDayRosters}
                roomTicketCounts={roomTicketCounts}
                busy={busy}
              />
            )}

            {/* ─── DETAILED BED MATRIX VIEW (Auto-scoped by Dãy at >24 rooms to stay smooth at 6,000 beds) ─── */}
            {view === 'grid' && (() => {
              const gridDayList = Array.from(new Set(roomGroups.map(r => r.day))).sort((a, b) =>
                a.localeCompare(b, 'vi', { numeric: true })
              );
              const needsDayScope = roomGroups.length > 24 && gridDayList.length > 1;
              const activeGridDay = needsDayScope
                ? (gridSelectedDay && gridDayList.includes(gridSelectedDay) ? gridSelectedDay : gridDayList[0])
                : 'ALL';
              const visibleGridRooms = activeGridDay === 'ALL'
                ? roomGroups
                : roomGroups.filter(r => r.day === activeGridDay);

              return (
            <div className="space-y-5">
              {needsDayScope && (
                <div className="rounded-xl border border-bdr bg-surf p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {gridDayList.map(d => {
                      const dCount = roomGroups.filter(r => r.day === d).length;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setGridSelectedDay(d)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                            activeGridDay === d ? 'bg-pri text-white' : 'text-mu hover:text-tx hover:bg-act/60'
                          }`}
                        >
                          {d} <span className="opacity-75 font-mono">({dCount}P)</span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-mu whitespace-nowrap">
                    Tự chia theo từng Dãy để hiển thị mượt ở quy mô 6.000 giường
                  </span>
                </div>
              )}
              {visibleGridRooms.length === 0 && (
                <p className="text-sm text-muted-foreground py-10 text-center">Không có giường nào khớp bộ lọc/tìm kiếm.</p>
              )}
              {(() => {
                let currentKtx = '';
                let currentDay = '';
                return visibleGridRooms.map(g => {
                  const showKtx = g.ktx !== currentKtx;
                  const showDay = g.day !== currentDay;
                  currentKtx = g.ktx;
                  currentDay = g.day;
                  const pct = g.cap > 0 ? Math.min(g.occupied / g.cap, 1.2) : 0;
                  const barColor = g.overloaded ? 'bg-dgr' : pct >= 0.9 ? 'bg-wn' : pct >= 0.5 ? 'bg-ok2' : 'bg-pri2';
                  return (
                    <React.Fragment key={`${g.ktx}-${g.day}-${g.room}`}>
                      {showKtx && (
                        <div className="flex items-center gap-2.5 pt-2">
                          <span className="text-sm font-extrabold px-3 py-1.5 rounded-xl border bg-act border-bdr text-tx shadow-lg">
                            {g.ktx}
                          </span>
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-wn">Sơ đồ mặt bằng</span>
                          <div className="flex-1 h-px bg-bdr2" />
                        </div>
                      )}
                      {showDay && (
                        <div className="flex items-center gap-2">
                          <Building2 size={15} className="text-lnk shrink-0" />
                          <h3 className="text-base font-extrabold text-tx">{g.day}</h3>
                        </div>
                      )}
                      {/* Room Card */}
                      <div className={`rounded-2xl border p-3.5 shadow-sm transition-colors ${
                        g.overloaded ? 'border-dgr tint-dgr' : 'border-bdr bg-surf'
                      }`}>
                        <div className="flex items-center justify-between gap-2 mb-2.5">
                          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                            <span className="text-sm font-extrabold text-tx bg-act border border-bdr px-2.5 py-1 rounded-xl shrink-0">
                              {formatRoomDisplay(g.room)}
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-tabular text-mu truncate">
                              {g.occupied > 0 && (
                                <>
                                  {g.maleCount > 0 && <span className="text-lnk font-semibold">♂ {g.maleCount} Nam</span>}
                                  {g.maleCount > 0 && g.femaleCount > 0 && <span className="text-ic">·</span>}
                                  {g.femaleCount > 0 && <span className="text-pink-tone font-semibold">♀ {g.femaleCount} Nữ</span>}
                                  <span className="text-ic">·</span>
                                </>
                              )}
                              <span className={g.empty > 0 ? 'text-ok font-medium' : 'text-mu'}>{g.empty} trống</span>
                            </span>
                            {g.overloaded && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-md tint-dgr text-dgr border border-dgr">
                                <AlertCircle size={9} /> Quá tải
                              </span>
                            )}
                            {g.maintenance > 0 && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-md tint-wn text-wn border border-wn">
                                <Wrench size={9} /> {g.maintenance} bảo trì
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Link
                              href={`/ktx-3d?ktx=${encodeURIComponent(g.ktx)}&day=${encodeURIComponent(g.day)}&room=${encodeURIComponent(g.room)}`}
                              title="Mở sơ đồ giường tầng 3D của phòng này"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-act hover:bg-pri/15 text-lnk border border-bdr2 text-[11px] font-bold transition-colors"
                            >
                              <Box size={11} />
                              <span>3D</span>
                            </Link>
                            <span className="text-xs font-tabular font-extrabold text-tx">
                              {g.occupied}/{g.cap} giường
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-1.5 bg-bdr2 rounded-full overflow-hidden mb-3">
                          <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(pct * 100, 100)}%` }} />
                        </div>
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                          {g.beds.map(bed => {
                            const worker = getWorkerForBed(bed);
                            const occupied = bed?.status === 'occupied';
                            const maintenance = bed?.status === 'maintenance';
                            const reservation = getReservationForBed(bed);
                            const isReserved = Boolean(reservation);
                            const isResvOverdue = reservation ? isReservationOverdue(reservation) : false;
                            const female = occupied && isFemale(worker);
                            const unit = worker?.donVi || '';
                            const bedLabel = bed?.giuong ? formatGiuongTag(bed.giuong) : 'G?';
                            const isDragTarget = dragOverBedId === bed.id;
                            const canDragThis = dragMode && occupied && canWriteBed(bed) && Boolean(bed.worker_id || worker?.id);

                            const tileStyle = isReserved
                              ? isResvOverdue
                                ? 'bg-dgrbg/25 border border-dgr/60 hover:border-dgr'
                                : 'bg-purple-500/10 border border-purple-500/55 hover:border-purple-400'
                              : bedCellClasses(bed?.status ?? 'empty', female);

                            const headboardStyle = isReserved
                              ? isResvOverdue
                                ? 'bg-dgr'
                                : 'bg-purple-500'
                              : bedHeadboardClass(bed?.status ?? 'empty', female);

                            return (
                              <BedHoverSlot
                                key={bed?.id}
                                enabled={occupied && !dragMode}
                                draggable={canDragThis}
                                onDragStart={
                                  canDragThis
                                    ? e => {
                                        const wid = bed.worker_id || worker?.id || '';
                                        e.dataTransfer.setData(
                                          'application/json',
                                          JSON.stringify({ type: 'bed', bedId: bed.id, workerId: wid })
                                        );
                                        e.dataTransfer.effectAllowed = 'move';
                                      }
                                    : undefined
                                }
                                onDragOver={
                                  dragMode && !maintenance
                                    ? e => {
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = 'move';
                                        if (dragOverBedId !== bed.id) setDragOverBedId(bed.id);
                                      }
                                    : undefined
                                }
                                onDragLeave={
                                  dragMode
                                    ? () => {
                                        if (dragOverBedId === bed.id) setDragOverBedId(null);
                                      }
                                    : undefined
                                }
                                onDrop={
                                  dragMode && !maintenance
                                    ? e => {
                                        e.preventDefault();
                                        setDragOverBedId(null);
                                        try {
                                          const raw = e.dataTransfer.getData('application/json');
                                          if (!raw) return;
                                          const payload = JSON.parse(raw) as { type: 'bed' | 'unassigned'; bedId?: string; workerId?: string };
                                          if (!payload.workerId) return;
                                          const draggedWorker = workerById.get(payload.workerId);
                                          if (!draggedWorker) return;

                                          if (occupied) {
                                            const targetWid = bed.worker_id || worker?.id;
                                            if (targetWid && targetWid !== draggedWorker.id) {
                                              setGlobalSwapState({
                                                open: true,
                                                workerAId: draggedWorker.id,
                                                workerBId: targetWid,
                                              });
                                            }
                                            return;
                                          }

                                          // Empty (or reserved) bed target
                                          const fromBed = payload.bedId ? beds.find(b => b.id === payload.bedId) || null : null;
                                          if (fromBed && fromBed.id === bed.id) return;
                                          setPendingDropMove({
                                            worker: draggedWorker,
                                            fromBed,
                                            targetBed: bed,
                                            targetReservation: reservation,
                                          });
                                        } catch {
                                          // Ignore malformed drag data
                                        }
                                      }
                                    : undefined
                                }
                                renderTooltip={occupied ? () => <BedTooltip bed={bed} worker={worker} /> : undefined}
                                onClick={() => {
                                  if (occupied || maintenance || isReserved) {
                                    setDrawerBed(bed);
                                  } else {
                                    if (!canWriteBed(bed)) {
                                      toast.error(`Bạn chỉ có quyền xem giường ở ${bed.ktx} - ${bed.day}.`);
                                      return;
                                    }
                                    setAssignTarget(bed);
                                    setCandidateSearch('');
                                  }
                                }}
                                className={`relative text-left rounded-xl p-2.5 pt-3 transition-all focus:outline-none focus:ring-2 focus:ring-pri2 overflow-visible ${tileStyle} ${
                                  canDragThis ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                                } ${isDragTarget ? 'ring-2 ring-pri scale-[1.02] shadow-lg' : ''}`}
                              >
                                {/* Đầu giường trực quan (Headboard accent strip — không clipping Tooltip) */}
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute inset-x-0 top-0 h-[3.5px] rounded-t-[11px] ${headboardStyle}`}
                                />
                                <div className="flex items-center justify-between gap-1.5 mb-1.5">
                                  <span className="inline-flex items-center gap-1 text-xs font-mono font-tabular font-bold text-tx">
                                    {canDragThis && <GripVertical size={11} className="text-mu -ml-0.5" />}
                                    <BedDouble
                                      size={12}
                                      className={
                                        occupied
                                          ? female
                                            ? 'text-pink-tone'
                                            : 'text-lnk'
                                          : isReserved
                                          ? isResvOverdue
                                            ? 'text-dgr'
                                            : 'text-purple-400'
                                          : maintenance
                                          ? 'text-wn'
                                          : 'text-ok'
                                      }
                                    />
                                    {bedLabel}
                                  </span>
                                  {isReserved ? (
                                    <span
                                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                                        isResvOverdue ? 'text-dgr' : 'text-purple-400'
                                      }`}
                                    >
                                      <BookmarkCheck size={10} />
                                      {isResvOverdue ? 'Quá hạn giữ' : 'Giữ chỗ'}
                                    </span>
                                  ) : (
                                    statusBadge(bed?.status ?? 'empty', female)
                                  )}
                                </div>
                                {occupied ? (
                                  <div className="space-y-0.5 min-w-0">
                                    <p className="text-sm font-bold text-tx truncate">
                                      {shortName(bed?.ho_va_ten) || shortName(worker?.hoVaTen) || '?'}
                                    </p>
                                    <p className="text-[11px] font-tabular truncate flex items-center gap-1 text-mu">
                                      <span className="font-mono font-semibold text-tx/85">MNV {bed?.ma_nv || worker?.maNV || '—'}</span>
                                      {unit && (
                                        <>
                                          <span className="text-ic">·</span>
                                          <span className="truncate text-lnk font-medium">{unit}</span>
                                        </>
                                      )}
                                    </p>
                                  </div>
                                ) : isReserved && reservation ? (
                                  <div className="space-y-0.5 min-w-0">
                                    <p className="text-xs font-bold text-tx truncate" title={reservation.group_name}>
                                      {reservation.group_name}
                                    </p>
                                    <p className="text-[10px] font-mono text-mu flex items-center gap-1">
                                      <CalendarClock size={10} className="shrink-0" />
                                      <span>Dự kiến: {reservation.expected_date}</span>
                                    </p>
                                  </div>
                                ) : maintenance ? (
                                  <p className="text-xs font-semibold text-wn">Đang kiểm tra / sửa</p>
                                ) : (
                                  <p className="text-[11px] font-medium text-mu">
                                    {dragMode ? 'Thả công nhân vào đây…' : 'Bấm để gán công nhân…'}
                                  </p>
                                )}
                              </BedHoverSlot>
                            );
                          })}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                });
              })()}
            </div>
              );
            })()}

          {/* ─── TABLE VIEW (Mobile Cards + Desktop Table) ─── */}
          {view === 'table' && (
            <>
              {/* Mobile Cards (< md) */}
              <div className="md:hidden space-y-2.5">
                {bedsFiltered.length === 0 ? (
                  <div className="surface-elevated rounded-2xl p-8 text-center text-xs text-mu">
                    Không có giường nào khớp bộ lọc.
                  </div>
                ) : (
                  bedsFiltered.slice(0, 120).map(bed => {
                    const worker = bed?.worker_id ? (workerById.get(bed.worker_id) || null) : null;
                    const female = isFemale(worker);
                    const occupantName = bed?.ho_va_ten || worker?.hoVaTen || '';
                    return (
                      <div
                        key={`m-${bed?.id}`}
                        className="surface-elevated rounded-2xl p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-mono font-bold text-lnk">
                              {[bed?.ktx, bed?.day, `P${bed?.phong_so || '—'}`, formatGiuongTag(bed?.giuong)].filter(Boolean).join(' · ')}
                            </p>
                            <p className="text-sm font-bold text-tx mt-0.5 truncate">
                              {occupantName || (bed?.status === 'maintenance' ? 'Đang bảo trì' : 'Giường trống')}
                            </p>
                          </div>
                          {bed?.status === 'occupied' ? (
                            <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold border shrink-0 ${female ? 'tint-pink text-pink-tone border-pink-tint' : 'bg-bdg text-lnk border-pri2/40'}`}>
                              {female ? '♀ Nữ' : '♂ Nam'}
                            </span>
                          ) : bed?.status === 'maintenance' ? (
                            <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold border tint-wn text-wn border-wn shrink-0">Bảo trì</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold border border-dashed bg-okbg text-ok border-ok/40 shrink-0">Trống</span>
                          )}
                        </div>

                        {occupantName && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-mu font-tabular">
                            <span>MNV: <strong className="text-tx">{bed?.ma_nv || worker?.maNV || '—'}</strong></span>
                            {worker?.donVi && <span>· {worker.donVi}</span>}
                            {worker?.soDienThoai && <span>· {worker.soDienThoai}</span>}
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-bdr">
                          {bed?.status === 'empty' && canWriteBed(bed) && (
                            <>
                              <button
                                type="button"
                                onClick={() => setBedStatus(bed, 'maintenance')}
                                disabled={busy}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-wn border border-wn/40 tint-wn disabled:opacity-50"
                              >
                                <Wrench size={12} /> Bảo trì
                              </button>
                              <button
                                type="button"
                                onClick={() => { setAssignTarget(bed); setCandidateSearch(''); }}
                                disabled={busy}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-pri text-white disabled:opacity-50"
                              >
                                <UserPlus size={12} /> Gán người
                              </button>
                            </>
                          )}
                          {bed?.status === 'occupied' && (
                            <button
                              type="button"
                              onClick={() => setDrawerBed(bed)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-act border border-bdr2 text-tx"
                            >
                              <ExternalLink size={12} className="text-ok" /> Xem &amp; Thao tác
                            </button>
                          )}
                          {bed?.status === 'maintenance' && canWriteBed(bed) && (
                            <button
                              type="button"
                              onClick={() => setBedStatus(bed, 'empty')}
                              disabled={busy}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-okbg border border-ok/40 text-ok disabled:opacity-50"
                            >
                              <CheckCircle2 size={12} /> Bỏ bảo trì
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Desktop Table (md+) */}
              <div className="hidden md:block bg-surf border border-bdr rounded-2xl shadow-sm overflow-hidden">
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-bdr text-left">
                        {['KTX', 'Dãy', 'Phòng', 'Giường', 'Trạng thái', 'Họ tên', 'Mã NV', 'Đơn vị', 'SĐT', 'Ngày vào', 'Thao tác'].map(h => (
                          <th key={h} className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-mu whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-bdr">
                      {bedsFiltered.map(bed => {
                        const worker = bed?.worker_id ? (workerById.get(bed.worker_id) || null) : null;
                        const female = isFemale(worker);
                        return (
                          <tr key={bed?.id} className="hover:bg-act/45 transition-colors">
                            <td className="px-3 py-2 text-xs font-bold text-tx whitespace-nowrap">{bed?.ktx || '—'}</td>
                            <td className="px-3 py-2 text-xs text-mu whitespace-nowrap">{bed?.day || '—'}</td>
                            <td className="px-3 py-2 text-xs text-mu font-tabular whitespace-nowrap">P{bed?.phong_so || '—'}</td>
                            <td className="px-3 py-2 text-xs text-tx font-tabular whitespace-nowrap">{formatGiuongTag(bed?.giuong)}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {bed?.status === 'occupied'
                                ? <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${female ? 'tint-pink text-pink-tone border-pink-tint' : 'bg-bdg text-lnk border-pri2/40'}`}>{female ? '♀ Nữ · Đã ở' : '♂ Nam · Đã ở'}</span>
                                : bed?.status === 'maintenance'
                                ? <span className="px-2 py-0.5 rounded-md text-[10px] font-bold border tint-wn text-wn border-wn">Bảo trì</span>
                                : <span className="px-2 py-0.5 rounded-md text-[10px] font-bold border border-dashed bg-okbg text-ok border-ok/40">Trống</span>}
                            </td>
                            <td className="px-3 py-2 text-xs text-tx font-semibold truncate max-w-[160px]">{bed?.ho_va_ten || worker?.hoVaTen || '—'}</td>
                            <td className="px-3 py-2 text-xs text-mu font-tabular whitespace-nowrap">{bed?.ma_nv || worker?.maNV || '—'}</td>
                            <td className="px-3 py-2 text-xs text-mu truncate max-w-[130px]">{worker?.donVi || '—'}</td>
                            <td className="px-3 py-2 text-xs text-mu font-tabular whitespace-nowrap">{worker?.soDienThoai || '—'}</td>
                            <td className="px-3 py-2 text-xs text-mu font-tabular whitespace-nowrap">{worker?.ngayVaoKTX || '—'}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                {bed?.status === 'empty' && canWriteBed(bed) && (
                                  <button
                                    type="button"
                                    onClick={() => { setAssignTarget(bed); setCandidateSearch(''); }}
                                    disabled={busy}
                                    className="p-1.5 rounded-lg text-lnk hover:bg-bdg border border-bdr2 disabled:opacity-50"
                                    title="Gán công nhân"
                                  >
                                    <UserPlus size={13} />
                                  </button>
                                )}
                                {bed?.status === 'occupied' && (
                                  <button
                                    type="button"
                                    onClick={() => { setDrawerBed(bed); }}
                                    className="p-1.5 rounded-lg text-ok hover:bg-okbg border border-bdr2"
                                    title="Chi tiết / thao tác"
                                  >
                                    <ExternalLink size={13} />
                                  </button>
                                )}
                                {bed?.status === 'empty' && canWriteBed(bed) && (
                                  <button
                                    type="button"
                                    onClick={() => setBedStatus(bed, 'maintenance')}
                                    disabled={busy}
                                    className="p-1.5 rounded-lg text-wn hover:bg-okbg border border-wn disabled:opacity-50"
                                    title="Đánh dấu bảo trì"
                                  >
                                    <Wrench size={13} />
                                  </button>
                                )}
                                {bed?.status === 'maintenance' && canWriteBed(bed) && (
                                  <button
                                    type="button"
                                    onClick={() => setBedStatus(bed, 'empty')}
                                    disabled={busy}
                                    className="p-1.5 rounded-lg text-ok hover:bg-okbg border border-bdr2 disabled:opacity-50"
                                    title="Bỏ bảo trì"
                                  >
                                    <CheckCircle2 size={13} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {bedsFiltered.length === 0 && (
                        <tr><td colSpan={11} className="px-3 py-10 text-center text-xs text-ic italic">Không có giường nào khớp bộ lọc.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* ─── ANALYTICS VIEW (consolidated into Report Dashboard) ─── */}
          {view === 'analytics' && (
            <div className="bg-surf border border-bdr rounded-2xl p-6 shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-tx flex items-center gap-2">
                  <BarChart3 size={16} className="text-lnk" />
                  Thống kê lấp đầy đã được hợp nhất về Báo cáo
                </h3>
                <p className="text-xs text-mu">
                  Xem tỷ lệ lấp đầy toàn khu, so sánh từng KTX và danh sách phòng quá tải tại một nguồn số liệu thống nhất.
                </p>
              </div>
              <Link
                href="/report-dashboard?tab=toan-khu"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-pri text-white text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <BarChart3 size={14} />
                <span>Mở Báo cáo Toàn khu</span>
              </Link>
            </div>
          )}
          </div>
        </div>
      )}
        </>
      )}

      {readyForCounts && <>
      {/* Print QR labels modal */}
      {showQrPrint && (<BedQrPrintModal
        open={showQrPrint}
        onClose={() => setShowQrPrint(false)}
        lockedBed={null}
        initialBeds={beds}
        initialKtx={filterKtx}
        initialDay={filterDay}
        initialRoom={filterRoom}
      />)}

      {/* ─── Assign Modal (Bottom Sheet on Mobile) ─── */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 modal-backdrop-scrim fade-in flex items-end sm:items-center justify-center sm:p-4" onClick={() => setAssignTarget(null)}>
          <div className="sheet-enter-bottom bg-surf border-t sm:border border-bdr2 rounded-t-3xl sm:rounded-2xl shadow-2xl w-full sm:max-w-lg flex flex-col max-h-[88vh] sm:max-h-[85vh]" onClick={e => e.stopPropagation()}>
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <span className="w-10 h-1 rounded-full bg-bdr3" />
            </div>
            <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-bdr">
              <div>
                <h3 className="font-bold text-tx flex items-center gap-2"><UserCheck size={16} className="text-ok" /> Gán công nhân vào giường</h3>
                <p className="text-xs text-mu mt-0.5">
                  {assignTarget.ktx || '(KTX)'} · {assignTarget.day || '(Dãy)'} · Phòng {assignTarget.phong_so || '?'} · Giường {assignTarget.giuong || '?'}
                </p>
              </div>
              <button onClick={() => { setAssignTarget(null); setActionError(''); }} className="p-2 rounded-lg hover:bg-act text-mu hover:text-tx"><X size={16} /></button>
            </div>
            <div className="px-5 pt-4">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ic" />
                <input
                  autoFocus
                  value={candidateSearch}
                  onChange={e => setCandidateSearch(e.target.value)}
                  placeholder="Tìm công nhân theo tên / mã NV / đơn vị…"
                  className="w-full bg-page/60 border border-bdr2 text-tx placeholder-mu rounded-xl pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-pri2/50"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-1.5">
              {candidates.length === 0 ? (
                <p className="text-sm text-ic italic text-center py-8">Không tìm thấy công nhân phù hợp.</p>
              ) : (
                candidates.slice(0, 60).map(w => (
                  <button
                    key={w.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handleAssign(w)}
                    className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-xl border border-bdr hover:border-pri2 hover:bg-act/60 transition-colors disabled:opacity-60"
                  >
                    <div className="w-8 h-8 rounded-lg bg-bdg border border-bdr2 flex items-center justify-center text-lnk text-xs font-bold shrink-0">
                      {String(w?.hoVaTen || '?').charAt(0).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-tx truncate">{w?.hoVaTen || '(Không tên)'}</p>
                      <p className="text-[11px] text-mu font-tabular truncate">{w?.maNV || '—'} · {w?.donVi || '—'}</p>
                    </div>
                    <UserCheck size={15} className="text-ok shrink-0" />
                  </button>
                ))
              )}
            </div>
            {busy && (
              <div className="px-5 py-3 border-t border-bdr flex items-center gap-2 text-xs text-mu">
                <Loader2 size={13} className="animate-spin" /> Đang gán giường…
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Quick Drawer (Bottom Sheet on Mobile / Slide-Over on Desktop) ─── */}
      {drawerBed && (
        <>
          <div className="fixed inset-0 z-40 modal-backdrop-scrim fade-in" onClick={() => { setDrawerBed(null); setShowTransferModal(false); }} />
          <div
            className="fixed z-50 sheet-enter-bottom sm:animate-slide-in-right bottom-0 inset-x-0 max-h-[88vh] sm:max-h-full sm:top-0 sm:right-0 sm:left-auto sm:inset-x-auto sm:h-full w-full sm:max-w-md bg-surf border-t sm:border-t-0 sm:border-l border-bdr2 text-tx shadow-2xl flex flex-col rounded-t-3xl sm:rounded-none overflow-hidden"
          >
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-act/80 shrink-0">
              <span className="w-10 h-1 rounded-full bg-bdr3" />
            </div>
            <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-bdr bg-act/80">
              <div className="min-w-0">
                <h3 className="font-bold text-tx flex items-center gap-2">
                  <BedDouble size={16} className="text-pri2" /> Giường {drawerBed?.giuong || '?'}
                </h3>
                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                  <p className="text-xs text-mu font-tabular truncate">
                    {[drawerBed?.ktx, drawerBed?.day, `Phòng ${drawerBed?.phong_so || '?'}`].filter(Boolean).join(' · ')}
                  </p>
                  {drawerBed?.ktx && drawerBed?.day && drawerBed?.phong_so && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = drawerBed;
                        setDrawerBed(null);
                        setShowTransferModal(false);
                        const normR = normalizeRoomLabel(target.phong_so);
                        openRoom360(target.ktx, target.day, normR, {
                          label: `${target.day} · P.${normR}`,
                          sublabel: target.ktx,
                        });
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-bdg hover:bg-act border border-bdr2 text-[10px] font-bold text-lnk cursor-pointer whitespace-nowrap"
                      title="Mở ngăn kéo 360° toàn phòng (cư dân + CSVC + bảo trì)"
                    >
                      <DoorOpen size={10} />
                      <span>Phòng 360°</span>
                    </button>
                  )}
                </div>
              </div>
              {drawerBed?.status === 'maintenance' && (
                <span className="hidden sm:inline-flex mx-2 items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md tint-wn text-wn border border-wn shrink-0"><Wrench size={10} /> Bảo trì</span>
              )}
              <button onClick={() => { setDrawerBed(null); setShowTransferModal(false); }} className="p-2 rounded-xl hover:bg-surf text-mu hover:text-tx shrink-0"><X size={18} /></button>
            </div>

            <div className="px-5 py-4 space-y-3 overflow-y-auto scrollbar-thin">
              {canWriteBed(drawerBed)&&<StayHistory kind="bed" id={drawerBed.id} key={drawerBed.id}/>}
              {(() => {
                const w = getWorkerForBed(drawerBed);
                const name = drawerBed?.ho_va_ten || w?.hoVaTen || '';
                const female = isFemale(w);
                const resolvedWid = drawerBed?.worker_id || w?.id || null;
                if (!name) {
                  return (
                    <div className="rounded-xl border border-bdr2 bg-bdg p-4 text-sm text-lnk">
                      Giường đang trống. Bấm <b>Gán công nhân</b> bên dưới để cấp vị trí.
                    </div>
                  );
                }
                return (
                  <div className="flex items-center gap-4 rounded-xl border border-bdr bg-surf p-4">
                    <div className={`w-14 h-14 rounded-full flex items-center justify-center text-xl font-bold shrink-0 ${female ? 'tint-pink text-pink-tone border border-pink-tint' : 'bg-bdg text-lnk border border-pri2/40'}`}>
                      {name.charAt(0).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        {resolvedWid ? (
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerBed(null);
                              setShowTransferModal(false);
                              openWorker360(resolvedWid, {
                                label: name,
                                sublabel: [drawerBed?.day, drawerBed?.phong_so ? `P.${drawerBed.phong_so}` : '', drawerBed?.giuong ? `G${drawerBed.giuong}` : ''].filter(Boolean).join(' · '),
                              });
                            }}
                            className="text-base font-bold text-tx hover:text-lnk hover:underline flex items-center gap-2 truncate text-left cursor-pointer"
                            title="Mở hồ sơ 360° (Tạm trú · Kỷ luật · Bảo trì)"
                          >
                            <span className="truncate">{name}</span>
                            {female && <VenusAndMars size={14} className="text-pink-tone shrink-0" />}
                          </button>
                        ) : (
                          <p className="text-base font-bold text-tx flex items-center gap-2 truncate">
                            {name}
                            {female && <VenusAndMars size={14} className="text-pink-tone shrink-0" />}
                          </p>
                        )}
                        {resolvedWid && (
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerBed(null);
                              setShowTransferModal(false);
                              openWorker360(resolvedWid, {
                                label: name,
                                sublabel: [drawerBed?.day, drawerBed?.phong_so ? `P.${drawerBed.phong_so}` : ''].filter(Boolean).join(' · '),
                              });
                            }}
                            className="px-2 py-0.5 rounded-md bg-bg hover:bg-act border border-bdr2 text-[11px] font-semibold text-lnk shrink-0 cursor-pointer whitespace-nowrap"
                          >
                            Hồ sơ 360°
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-mu font-tabular flex items-center gap-1.5"><User size={11} className="shrink-0" /> Mã NV: {drawerBed?.ma_nv || w?.maNV || '—'}</p>
                      <p className="text-xs text-mu flex items-center gap-1.5 truncate"><Briefcase size={11} className="shrink-0" /> Đơn vị: {w?.donVi || '—'}</p>
                      <p className="text-xs text-mu font-tabular flex items-center gap-1.5"><Phone size={11} className="shrink-0" /> SĐT: {w?.soDienThoai || '—'}</p>
                      <p className="text-xs text-mu font-tabular flex items-center gap-1.5"><Calendar size={11} className="shrink-0" /> Ngày vào: {w?.ngayVaoKTX || '—'}</p>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 gap-2">
                  {drawerBed && !canWriteBed(drawerBed) && (
                    <div className="rounded-xl border border-bdr2 bg-act p-3 text-xs text-mu flex items-center gap-2">
                      <Lock size={14} className="shrink-0 text-wn" />
                      <span>Bạn chỉ có quyền xem giường thuộc {drawerBed.ktx} · {drawerBed.day}.</span>
                    </div>
                  )}
                  {drawerBed?.status === 'occupied' && canWriteBed(drawerBed) && (() => {
                    const resolvedDrawerWorker = getWorkerForBed(drawerBed);
                    const hasWorkerIdentity = Boolean(drawerBed?.worker_id || resolvedDrawerWorker?.id);
                    return (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={!hasWorkerIdentity || busy}
                          onClick={() => setShowTransferModal(true)}
                          className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-pri hover:opacity-90 text-white text-sm font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <ArrowRightLeft size={14} /> Chuyển giường trống
                        </button>
                        <button
                          type="button"
                          disabled={!hasWorkerIdentity || busy}
                          onClick={() => {
                            const effectiveWid = drawerBed.worker_id || resolvedDrawerWorker?.id || null;
                            setSwapSourceBed({ ...drawerBed, worker_id: effectiveWid });
                            setSwapSearch('');
                          }}
                          className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-bdr2 bg-bdg hover:bg-act text-lnk text-sm font-semibold disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <ArrowRightLeft size={14} /> Hoán đổi 2 người
                        </button>
                      </div>

                      {/* Trả phòng — chọn cách xử lý */}
                      <div className="rounded-xl border border-bdr bg-act p-3 space-y-2">
                        <p className="text-[11px] font-extrabold text-tx uppercase tracking-wider flex items-center gap-1.5">
                          <DoorOpen size={12} className="text-dgr" /> Trả phòng / Check-out khỏi KTX
                        </p>
                        <HandoverOption active={drawerBed.id!==immediateReleaseId} change={on=>setImmediateReleaseId(on?'':drawerBed.id)}/>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleHardDelete}
                          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-dgr hover:opacity-90 text-white text-sm font-extrabold disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {busy ? <Loader2 size={14} className="animate-spin" /> : <UserX size={14} />} Check-out & Trả giường ngay
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleCheckoutRequest}
                          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-wn hover:opacity-90 text-wn-fg text-sm font-extrabold disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {busy ? <Loader2 size={14} className="animate-spin" /> : <DoorOpen size={14} />} Gửi yêu cầu check-out để duyệt
                        </button>
                        <p className="text-[10px] text-mu leading-snug">
                          <b>Check-out ngay</b> → gỡ công nhân khỏi hệ thống và giải phóng giường tức thì. <b>Gửi yêu cầu</b> → chờ duyệt ở tab Duyệt Check-out (QR Portal).
                        </p>
                      </div>
                    </>
                    );
                  })()}
                  {drawerBed?.status === 'empty' && (() => {
                    const resv = getReservationForBed(drawerBed);
                    if (!resv) return null;
                    const overdue = isReservationOverdue(resv);
                    return (
                      <div className={`rounded-xl border p-3.5 space-y-2.5 ${overdue ? 'border-dgr/50 bg-dgrbg/25' : 'border-purple-500/40 bg-purple-500/10'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 ${overdue ? 'text-dgr' : 'text-purple-400'}`}>
                            <BookmarkCheck size={14} /> {overdue ? 'Giữ chỗ đã quá hạn' : 'Đang giữ chỗ cho đoàn'}
                          </span>
                          <span className="text-[11px] font-mono text-tx font-bold">{resv.expected_date}</span>
                        </div>
                        <div className="text-sm font-extrabold text-tx">{resv.group_name}</div>
                        {resv.note && <p className="text-xs text-mu">{resv.note}</p>}
                        {canWriteBed(drawerBed) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                const target = drawerBed;
                                setDrawerBed(null);
                                setAssignTarget(target);
                                setCandidateSearch('');
                              }}
                              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-pri hover:opacity-90 text-white text-xs font-bold cursor-pointer"
                            >
                              <UserPlus size={13} /> Gán người vào giường
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                try {
                                  const out = await cancelBedReservation(resv.id, supabase);
                                  if (!out.ok) {
                                    toast.error(out.error || 'Không thể hủy giữ chỗ.');
                                  } else {
                                    addLog(
                                      currentUser?.email || currentUser?.name || 'Admin',
                                      'CANCEL_RESERVE_BED',
                                      `Hủy giữ chỗ giường ${drawerBed.day} · P${drawerBed.phong_so} · G${drawerBed.giuong} (${resv.group_name})`
                                    );
                                    toast.success('Đã hủy giữ chỗ giường.');
                                    await loadReservations();
                                    setDrawerBed(null);
                                  }
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-dgrbg hover:bg-dgr text-dgr hover:text-white border border-dgr/35 text-xs font-bold transition-colors cursor-pointer"
                            >
                              <Trash2 size={13} /> Hủy giữ chỗ
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  {drawerBed?.status === 'maintenance' && canWriteBed(drawerBed) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setBedStatus(drawerBed, 'empty')}
                      className="flex items-center justify-center gap-2 py-2.5 rounded-xl bg-ok2 hover:opacity-90 text-ok2-fg text-sm font-semibold disabled:opacity-50 transition-colors"
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Hoàn tất — Bỏ bảo trì
                    </button>
                  )}
                </div>

              {busy && (
                <p className="text-xs text-mu flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Đang xử lý…</p>
              )}

              <button
                type="button"
                onClick={() => router.push('/worker-management')}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-xl border border-bdr2 hover:border-bdr3 text-mu hover:text-tx text-xs font-semibold transition-colors"
              >
                <ExternalLink size={12} /> Mở hồ sơ trong Quản Lý Công Nhân
              </button>
            </div>
          </div>
        </>
      )}

      {/* ─── Swap Bed Modal (Hoán đổi 2 công nhân A <-> B) ─── */}
      {swapSourceBed && (
        <div className="fixed inset-0 z-50 modal-backdrop-scrim fade-in flex items-center justify-center p-4" onClick={() => { setSwapSourceBed(null); setSwapSearch(''); }}>
          <div className="modal-enter bg-surf border border-bdr2 rounded-2xl shadow-2xl w-full max-w-lg flex flex-col max-h-[85vh]" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-bdr bg-act/50">
              <div>
                <h3 className="font-bold text-tx flex items-center gap-2">
                  <ArrowRightLeft size={16} className="text-lnk" /> Hoán đổi vị trí 2 công nhân
                </h3>
                <p className="text-xs text-mu mt-0.5 font-tabular">
                  Từ: <strong className="text-tx">{swapSourceBed.ho_va_ten || '—'}</strong> ({swapSourceBed.ktx} · {swapSourceBed.day} · P{swapSourceBed.phong_so} · G{swapSourceBed.giuong})
                </p>
              </div>
              <button onClick={() => { setSwapSourceBed(null); setSwapSearch(''); }} className="p-2 rounded-lg hover:bg-act text-mu hover:text-tx cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="px-5 pt-4">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ic" />
                <input
                  autoFocus
                  value={swapSearch}
                  onChange={e => setSwapSearch(e.target.value)}
                  placeholder="Tìm công nhân/giường cần hoán đổi (tên, mã NV, phòng...)"
                  className="w-full bg-surf border border-bdr text-tx placeholder-mu rounded-xl pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-pri2/50"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-1.5 scrollbar-thin">
              {swapCandidates.length === 0 ? (
                <p className="text-sm text-ic italic text-center py-8">Không có giường đang ở nào phù hợp trong phạm vi quyền của bạn.</p>
              ) : (
                swapCandidates.map(target => {
                  const w = target.worker_id ? workerById.get(target.worker_id) : null;
                  return (
                    <button
                      key={target.id}
                      type="button"
                      disabled={busy}
                      onClick={() => handleSwapBeds(target)}
                      className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-xl border border-bdr hover:border-pri2 hover:bg-act/60 transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-lg bg-okbg border border-bdr2 flex items-center justify-center text-ok text-xs font-bold shrink-0">
                        {String(target.ho_va_ten || '?').charAt(0).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-tx truncate">
                          {target.ho_va_ten || '(Chưa rõ)'}
                          {target.ma_nv ? <span className="text-xs text-mu font-mono ml-1.5">#{target.ma_nv}</span> : null}
                        </p>
                        <p className="text-[11px] text-mu font-tabular truncate">
                          {[target.ktx, target.day, `P${target.phong_so}`, formatGiuongTag(target.giuong), w?.donVi].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-lnk shrink-0">
                        <ArrowRightLeft size={13} /> Đổi chỗ
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            {busy && (
              <div className="px-5 py-3 border-t border-bdr flex items-center gap-2 text-xs text-mu">
                <Loader2 size={13} className="animate-spin" /> Đang hoán đổi 2 giường…
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Transfer modal (cascade KTX → Dãy → Phòng → Giường trống) ─── */}
      {showTransferModal && (<BedTransferModal
        open={showTransferModal}
        onClose={() => setShowTransferModal(false)}
        workerId={drawerBed?.worker_id || getWorkerForBed(drawerBed)?.id || null}
        sourceBed={drawerBed
          ? {
              id: drawerBed.id || '',
              ktx: drawerBed.ktx || '',
              day: drawerBed.day || '',
              phong_so: drawerBed.phong_so || '',
              giuong: drawerBed.giuong || '',
            }
          : null}
        onTransferred={() => { setDrawerBed(null); loadBeds(true); refreshWorkers(); }}
      />)}

      {/* ─── Smart Room Defragmentation / Consolidation Engine Modal ─── */}
      {showConsolidationModal && (
        <RoomConsolidationModal
          onClose={() => setShowConsolidationModal(false)}
          facilities={facilitiesList}
          capacities={capacities}
          ktxList={ktxList}
          defaultKtx={filterKtx || ktxList[0] || ''}
          onExecuted={async () => {
            await loadBeds(true);
            await refreshWorkers();
          }}
        />
      )}

      {/* ─── Global 1-Click Bed Swap Modal (A ⇄ B) ─── */}
      {globalSwapState.open && (
        <BedSwapModal
          occupiedWorkers={(beds || [])
            .filter(b => b.status === 'occupied' && Boolean(b.worker_id || getWorkerForBed(b)?.id))
            .map(b => {
              const w = getWorkerForBed(b);
              return {
                id: b.worker_id || w?.id || '',
                hoVaTen: b.ho_va_ten || w?.hoVaTen || '(Chưa rõ)',
                maNV: b.ma_nv || w?.maNV || '',
                cccd: w?.cccd || '',
                gioiTinh: w?.gioiTinh || '',
                donVi: w?.donVi || '',
                ktx: b.ktx,
                day: b.day,
                phongSo: b.phong_so,
                giuong: b.giuong,
              };
            })
            .filter(item => Boolean(item.id))}
          initialWorkerAId={globalSwapState.workerAId}
          initialWorkerBId={globalSwapState.workerBId}
          onClose={() => setGlobalSwapState({ open: false })}
          onSwapped={async () => {
            await loadBeds(true);
            await refreshWorkers();
          }}
        />
      )}

      {/* ─── Bed Reservation Modal (Giữ chỗ đoàn sắp vào) ─── */}
      {reserveModalState.open && (
        <BedReserveModal
          emptyBeds={(beds || [])
            .filter(b => holdsVerified&&verifiedBeds&&roomsLoaded&&hubVisible(b.ktx)&&canWriteBed(b)&&stateOf(b)==='ready')
            .map(b => ({
              id: b.id,
              ktx: b.ktx,
              day: b.day,
              phong_so: b.phong_so,
              giuong: b.giuong,
            }))}
          activeReservations={reservations}
          missingTable={reservationsMissingTable}
          initialMode={reserveModalState.mode}
          preselectedSlots={reserveModalState.preselected}
          onClose={() => setReserveModalState({ open: false, mode: 'create', preselected: [] })}
          onUpdated={async () => {
            await loadReservations();
          }}
        />
      )}

      {/* ─── Drag & Drop Move Confirmation Dialog ─── */}
      {pendingDropMove && (
        <div
          className="fixed inset-0 z-50 modal-backdrop-scrim fade-in flex items-center justify-center p-4"
          onClick={() => setPendingDropMove(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-surf border border-bdr2 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-bdr bg-side flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-tx flex items-center gap-2">
                <Move size={15} className="text-lnk" /> Xác nhận Kéo–Thả xếp giường
              </h3>
              <button
                type="button"
                onClick={() => setPendingDropMove(null)}
                className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="rounded-xl bg-page border border-bdr p-3 space-y-1">
                <div className="text-sm font-extrabold text-tx">{pendingDropMove.worker.hoVaTen}</div>
                <div className="text-mu">
                  {pendingDropMove.fromBed
                    ? `Từ: ${pendingDropMove.fromBed.day} · ${formatRoomDisplay(pendingDropMove.fromBed.phong_so)} · G${pendingDropMove.fromBed.giuong}`
                    : 'Từ: Danh sách chưa xếp giường'}
                </div>
                <div className="text-ok font-bold">
                  Đến: {pendingDropMove.targetBed.day} · {formatRoomDisplay(pendingDropMove.targetBed.phong_so)} · G{pendingDropMove.targetBed.giuong}
                </div>
              </div>
              {pendingDropMove.targetReservation && (
                <div className="rounded-xl tint-wn border border-wn/40 p-3 text-wn font-semibold">
                  Lưu ý: Giường này đang được giữ chỗ cho đoàn &ldquo;{pendingDropMove.targetReservation.group_name}&rdquo; (dự kiến {pendingDropMove.targetReservation.expected_date}). Nếu xác nhận xếp vào, suất giữ chỗ sẽ tự động hoàn tất.
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-bdr bg-side flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDropMove(null)}
                className="px-3.5 py-2 rounded-xl bg-act border border-bdr text-xs font-semibold text-mu hover:text-tx cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDropMove}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                <span>Xác nhận chuyển</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ─── Group Intake & Contiguous Batch Auto-Assign Modal (Gói 3) ─── */}
      {showGroupIntakeModal && (
        <GroupIntakeModal
          facilities={facilitiesList}
          beds={beds}
          workers={contextWorkers}
          reservations={reservations}
          roomGenderMap={roomGenderMap}
          isAdmin={isAdmin}
          canWriteBlock={canWriteBlock}
          actorName={currentUser?.name || currentUser?.email || 'Admin'}
          onLog={(action, detail) => {
            addLog(currentUser?.email || currentUser?.name || 'Admin', action, detail);
          }}
          onCompleted={async () => {
            await Promise.all([loadBeds(true), loadReservations(), refreshWorkers()]);
          }}
          onClose={() => setShowGroupIntakeModal(false)}
        />
      )}

      {/* ─── Mobile Hallway Inspector Modal (Gói 4) ─── */}
      {showHallwayInspector && (
        <HallwayInspectorModal
          workers={contextWorkers}
          facilities={facilitiesList}
          isAdmin={isAdmin}
          canWriteBlock={canWriteBlock}
          actorName={currentUser?.name || currentUser?.email || 'Admin'}
          actorEmail={currentUser?.email || ''}
          onLog={(action, detail) => {
            addLog(currentUser?.email || currentUser?.name || 'Admin', action, detail);
          }}
          onClose={() => setShowHallwayInspector(false)}
        />
      )}
      </>}
    </div>
  );
}
