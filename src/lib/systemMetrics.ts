import { inventory } from '@/lib/inventory';
import { Worker, DEFAULT_ROOM_CAPACITY, compareKtxNames, RoomCapacityLookup } from '@/data/workers';
import { getRoomGenderInfo, normalizeGender } from '@/lib/roomGender';
import { FacilityItem, normalizeRoomLabel } from '@/lib/facilityCapacity';

export type CapacityMode = 'design' | 'actual';

export const CAPACITY_MODE_STORAGE_KEY = 'ktx_dashboard_capacity_mode_v1';
export const CAPACITY_MODE_EVENT = 'ktx_capacity_mode_changed';

export function loadCapacityMode(): CapacityMode {
  if (typeof window === 'undefined') return 'actual';
  try {
    const raw = window.localStorage.getItem(CAPACITY_MODE_STORAGE_KEY);
    return raw === 'design' ? 'design' : 'actual';
  } catch {
    return 'actual';
  }
}

export function saveCapacityMode(mode: CapacityMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CAPACITY_MODE_STORAGE_KEY, mode);
    window.dispatchEvent(new CustomEvent(CAPACITY_MODE_EVENT, { detail: mode }));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Design capacity for an operational accommodation room:
 * Strictly uses the standard room capacity (default 20 beds/room) so design scale
 * is always exact (e.g. 43 rooms × 20 = 860), independent of under-equipped or
 * uninstalled CSVC bed counts. Actual installed capacity is tracked separately.
 */
export function resolveDesignRoomCapacity(
  _actualCap?: number,
  defaultCap: number = DEFAULT_ROOM_CAPACITY
): number {
  return Number.isFinite(defaultCap) && defaultCap > 0
    ? Math.floor(defaultCap)
    : DEFAULT_ROOM_CAPACITY;
}

export interface KtxMetricItem {
  ktx: string;
  totalWorkers: number;
  male: number;
  female: number;
  maleRooms: number;
  femaleRooms: number;
  mixedRooms: number;
  emptyRooms: number;
  readyEmptyRooms: number;
  uninstalledEmptyRooms: number;
  totalRooms: number;
  readyRooms: number;
  uninstalledRooms: number;
  /** Operational rooms with 0 < actualCap < standard 20 beds */
  underEquippedRooms: number;
  /** Missing beds across under-equipped rooms */
  underEquippedShortfall: number;
  /** Missing beds across 0-bed rooms (uninstalledRooms × 20) */
  uninstalledShortfall: number;
  buildingCount: number;
  /** Installed bed capacity from CSVC (kept for backward compatibility) */
  capacity: number;
  /** Installed / ready-to-occupy bed capacity (CSVC actual beds) */
  readyCapacity: number;
  /** Design / standard capacity across all operational accommodation rooms */
  designCapacity: number;
  /** Total capacity gap vs design standard (designCapacity - readyCapacity) */
  pendingCapacity: number;
  fillRate: number;
  designFillRate: number;
  vacant: number;
  designVacant: number;
  overflow: number;
}

export interface SystemMetrics {
  activeKtxList: string[];
  totalWorkersAll: number;
  selectedWorkersCount: number;
  maleWorkers: number;
  femaleWorkers: number;
  uniqueBuildings: string[];
  buildingCount: number;
  uniqueRooms: string[];
  roomCount: number;
  readyRooms: number;
  uninstalledRooms: number;
  /** Operational rooms with 0 < actualCap < standard 20 beds */
  underEquippedRooms: number;
  /** Missing beds across under-equipped rooms */
  underEquippedShortfall: number;
  /** Missing beds across 0-bed rooms (uninstalledRooms × 20) */
  uninstalledShortfall: number;
  /** Installed bed capacity from CSVC (kept for backward compatibility) */
  capacity: number;
  /** Installed / ready-to-occupy bed capacity */
  readyCapacity: number;
  /** Design / standard capacity across all operational accommodation rooms */
  designCapacity: number;
  /** Total capacity gap vs design standard */
  pendingCapacity: number;
  workersWithRoom: number;
  workersWithoutRoom: number;
  fillRate: number;
  actualFillRate: number;
  designFillRate: number;
  vacantSpots: number;
  actualVacantSpots: number;
  designVacantSpots: number;
  overloadedRooms: number;
  emptyRoomsCount: number;
  readyEmptyRooms: number;
  uninstalledEmptyRooms: number;
  maleRooms: number;
  femaleRooms: number;
  mixedRooms: number;
  emptyRooms: number;
  totalRooms: number;
  contractors: [string, number][];
  contractorByKtx: Record<string, [string, number][]>;
  genderByKtx: Record<string, { male: number; female: number }>;
  ktxBreakdown: KtxMetricItem[];
  overallRoomTotals: {
    maleRooms: number;
    femaleRooms: number;
    mixedRooms: number;
    emptyRooms: number;
    totalRooms: number;
  };
}

function normKtxCompact(raw?: string | null): string {
  return String(raw || '').normalize('NFC').replace(/[\s\-_.]+/g, '').toLowerCase();
}

function normDayKey(raw?: string | null): string {
  let cleaned = String(raw || '').normalize('NFC').trim();
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/^(?:dãy|day|khu|block|d[.\s]*)\s*/i, '').trim();
  }
  if (/^\d+$/.test(cleaned)) {
    return String(parseInt(cleaned, 10));
  }
  return cleaned.toLowerCase();
}

function isActiveWorkerRecord(w: Worker): boolean {
  if ((w.ngayRaKTX || '').trim() !== '') return false;
  const note = w.ghiChu || '';
  if (note.includes('[Đã Check-out') || note.includes('[CHECKOUT]')) return false;
  return true;
}

function matchesSelectedKtx(rawKtx: string | undefined | null, selectedKtx: string): boolean {
  if (selectedKtx === 'all') return true;
  return normKtxCompact(rawKtx) === normKtxCompact(selectedKtx);
}

/**
 * Returns strictly the list of KTX areas that actually exist and have active data
 * in the database / system (from workers or physical facilities).
 */
export function getActiveKtxList(
  workers: Worker[] = [],
  knownKtxList: string[] = [],
  facilitiesList: FacilityItem[] = []
): string[] {
  const ktxByNorm = new Map<string, string>();
  const isCleanKtx = (k: string) => {
    if (!k) return false;
    const l = k.toLowerCase();
    return !l.includes('tổng') && !l.includes('tong') && !l.includes('cơ sở vật chất') && !l.includes('chưa phân');
  };
  const register = (raw?: string | null) => {
    const k = (raw ?? '').trim();
    if (!isCleanKtx(k)) return;
    const norm = normKtxCompact(k);
    if (norm && !ktxByNorm.has(norm)) ktxByNorm.set(norm, k);
  };

  (facilitiesList || []).forEach(f => {
    if ((f.room_type || 'accommodation') === 'accommodation' && f.is_visible !== false) {
      register(f.ktx);
    }
  });

  // Always include KTXs that have active workers (e.g. KTX 3 / KTX 4 added via workers/QR before facilities)
  const safeWorkers = Array.isArray(workers) ? workers : [];
  safeWorkers.forEach(w => {
    if (isActiveWorkerRecord(w)) register(w.ktx);
  });

  if (ktxByNorm.size === 0) {
    knownKtxList.forEach(k => register(k));
  }
  return Array.from(ktxByNorm.values()).sort(compareKtxNames);
}

/**
 * Single Source of Truth for all operational numbers across Dashboard,
 * Reports ("Tổng quan đa chiều"), and Heatmap.
 * Merges physical accommodation facilities with active worker rooms,
 * while respecting functional/hidden exclusions.
 */
export function computeSystemMetrics(
  workers: Worker[] = [],
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'> = {},
  selectedKtx: string = 'all',
  knownKtxList: string[] = [],
  getCapacity: RoomCapacityLookup = () => DEFAULT_ROOM_CAPACITY,
  facilitiesList: FacilityItem[] = []
): SystemMetrics {
  const safeWorkers = (Array.isArray(workers) ? workers : []).filter(isActiveWorkerRecord);
  const safeRoomGenderMap = roomGenderMap && typeof roomGenderMap === 'object' ? roomGenderMap : {};
  const normRoomGenderMap = new Map<string, 'male' | 'female' | 'auto'>();
  Object.entries(safeRoomGenderMap).forEach(([rawKey, val]) => {
    const parts = rawKey.split('||');
    if (parts.length < 3) return;
    const normK = `${normKtxCompact(parts[0])}||${normDayKey(parts[1])}||${normalizeRoomLabel(parts.slice(2).join('||'))}`;
    normRoomGenderMap.set(normK, val);
  });

  // Track functional or hidden rooms so we don't re-introduce them from workers
  const hiddenOrFunctionalKeys = new Set<string>();
  (facilitiesList || []).forEach(f => {
    const isExcluded = (f.room_type || 'accommodation') !== 'accommodation' || f.is_visible === false;
    if (!isExcluded) return;
    const k = normKtxCompact(f.ktx);
    const b = normDayKey(f.day);
    const r = normalizeRoomLabel(f.phong_khu_vuc ?? '');
    if (k && b && r) {
      hiddenOrFunctionalKeys.add(`${k}||${b}||${r}`);
    }
  });

  // Filter only active physical accommodation rooms (exclude functional, hidden, and summary rows)
  const activeFacilities = inventory(facilitiesList || []).rows;

  const activeKtxList = getActiveKtxList(safeWorkers, knownKtxList, facilitiesList);
  const ktxDisplayByNorm = new Map<string, string>();
  activeKtxList.forEach(k => ktxDisplayByNorm.set(normKtxCompact(k), k));

  // Defensive capacity lookup: never throw / NaN even if facilities data is incomplete.
  const safeCap = (k: string, b: string, r: string): number => {
    try {
      const v = getCapacity(k, b, r);
      return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
    } catch {
      return 0;
    }
  };

  // Filter workers based on selected KTX (normalized compact comparison)
  const filteredWorkers = selectedKtx === 'all'
    ? safeWorkers
    : safeWorkers.filter(w => matchesSelectedKtx(w.ktx, selectedKtx));

  const totalWorkersAll = safeWorkers.length;
  const selectedWorkersCount = filteredWorkers.length;

  // Gender counts for filtered selection
  let maleWorkers = 0;
  let femaleWorkers = 0;
  filteredWorkers.forEach(w => {
    const g = normalizeGender(w.gioiTinh);
    if (g === 'nam') maleWorkers++;
    else if (g === 'nu') femaleWorkers++;
  });

  // Buildings and rooms for filtered selection — activeFacilities merged with active worker rooms
  const buildingSet = new Set<string>();
  const buildingPairSet = new Set<string>();
  const roomSet = new Set<string>();
  const roomKeyByNorm = new Map<string, string>();
  const roomOccupancyMap = new Map<string, Worker[]>();
  let workersWithRoom = 0;

  // 1. Populate rooms and buildings from physical facilities inventory
  activeFacilities.forEach(f => {
    const k = (f.ktx ?? '').trim();
    const b = (f.day ?? '').trim();
    const r = (f.phong_khu_vuc ?? '').trim();
    if (!k || !b || !r) return;
    if (matchesSelectedKtx(k, selectedKtx)) {
      const kNorm = normKtxCompact(k);
      const bNorm = normDayKey(b);
      buildingSet.add(b);
      buildingPairSet.add(`${kNorm}||${bNorm}`);
      const normKey = `${kNorm}||${bNorm}||${normalizeRoomLabel(r)}`;
      if (!roomKeyByNorm.has(normKey)) {
        const roomKey = `${k}||${b}||${r}`;
        roomKeyByNorm.set(normKey, roomKey);
        roomSet.add(roomKey);
        roomOccupancyMap.set(roomKey, []);
      }
    }
  });

  // 2. Count workers into rooms (creating dynamic room entries for KTX/rooms present in workers)
  filteredWorkers.forEach(w => {
    const b = (w.day ?? '').trim();
    const r = (w.phongSo ?? '').trim();
    const k = (w.ktx ?? '').trim();

    if (k && b) {
      buildingSet.add(b);
      buildingPairSet.add(`${normKtxCompact(k)}||${normDayKey(b)}`);
    }

    if (b && r) {
      const exactKey = `${k}||${b}||${r}`;
      const normKey = `${normKtxCompact(k)}||${normDayKey(b)}||${normalizeRoomLabel(r)}`;
      let matchedKey: string | null = roomOccupancyMap.has(exactKey)
        ? exactKey
        : (roomKeyByNorm.get(normKey) ?? null);

      if (!matchedKey && !hiddenOrFunctionalKeys.has(normKey)) {
        matchedKey = exactKey;
        roomKeyByNorm.set(normKey, matchedKey);
        roomSet.add(matchedKey);
        roomOccupancyMap.set(matchedKey, []);
      }

      if (matchedKey) {
        workersWithRoom++;
        roomOccupancyMap.get(matchedKey)!.push(w);
      }
    }
  });

  const uniqueBuildings = Array.from(buildingSet).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
  const buildingCount = buildingPairSet.size;
  const uniqueRooms = Array.from(roomSet);
  const roomCount = uniqueRooms.length;
  let capacity = 0;
  let designCapacity = 0;
  let readyRooms = 0;
  let uninstalledRooms = 0;
  let underEquippedRooms = 0;
  let underEquippedShortfall = 0;
  let uninstalledShortfall = 0;
  uniqueRooms.forEach(roomKey => {
    const [k, b, r] = roomKey.split('||');
    const actualCap = safeCap(k, b, r);
    const stdCap = resolveDesignRoomCapacity(actualCap);
    capacity += actualCap;
    designCapacity += stdCap;
    if (actualCap > 0) {
      readyRooms++;
      if (actualCap < stdCap) {
        underEquippedRooms++;
        underEquippedShortfall += stdCap - actualCap;
      }
    } else {
      uninstalledRooms++;
      uninstalledShortfall += stdCap;
    }
  });
  const pendingCapacity = Math.max(0, designCapacity - capacity);
  const workersWithoutRoom = Math.max(0, selectedWorkersCount - workersWithRoom);
  const fillRate = capacity > 0 ? Math.round((workersWithRoom / capacity) * 100) : 0;
  const designFillRate = designCapacity > 0 ? Math.round((workersWithRoom / designCapacity) * 100) : 0;
  const vacantSpots = Math.max(0, capacity - workersWithRoom);
  const designVacantSpots = Math.max(0, designCapacity - workersWithRoom);

  // Overloaded & empty room counts (split ready-to-assign vs uninstalled 0-bed rooms)
  let overloadedRooms = 0;
  let emptyRoomsCount = 0;
  let readyEmptyRooms = 0;
  let uninstalledEmptyRooms = 0;
  roomOccupancyMap.forEach((rWorkers, roomKey) => {
    const [k, b, r] = roomKey.split('||');
    const actualCap = safeCap(k, b, r);
    if (rWorkers.length > actualCap) overloadedRooms++;
    if (rWorkers.length === 0) {
      emptyRoomsCount++;
      if (actualCap > 0) readyEmptyRooms++;
      else uninstalledEmptyRooms++;
    }
  });

  // Contractors ranking and Gender per KTX
  const donViMap: Record<string, number> = {};
  const contractorPerKtx: Record<string, Record<string, number>> = {};
  const genderByKtx: Record<string, { male: number; female: number }> = {};

  activeKtxList.forEach(k => {
    genderByKtx[k] = { male: 0, female: 0 };
    contractorPerKtx[k] = {};
  });

  safeWorkers.forEach(w => {
    const rawKtx = (w.ktx ?? '').trim();
    const ktxKey = ktxDisplayByNorm.get(normKtxCompact(rawKtx)) || rawKtx;
    const g = normalizeGender(w.gioiTinh);

    if (ktxKey) {
      if (!genderByKtx[ktxKey]) genderByKtx[ktxKey] = { male: 0, female: 0 };
      if (g === 'nam') genderByKtx[ktxKey].male++;
      else if (g === 'nu') genderByKtx[ktxKey].female++;
    }

    const dv = (w.donVi ?? '').trim();
    if (dv) {
      donViMap[dv] = (donViMap[dv] || 0) + 1;
      if (ktxKey) {
        if (!contractorPerKtx[ktxKey]) contractorPerKtx[ktxKey] = {};
        contractorPerKtx[ktxKey][dv] = (contractorPerKtx[ktxKey][dv] || 0) + 1;
      }
    }
  });

  const contractors: [string, number][] = Object.entries(donViMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  const contractorByKtx: Record<string, [string, number][]> = {};
  activeKtxList.forEach(k => {
    contractorByKtx[k] = [];
  });
  Object.keys(contractorPerKtx).forEach(k => {
    contractorByKtx[k] = Object.entries(contractorPerKtx[k])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  });

  // Per-KTX Detailed Breakdown (all active KTXs across facilities & workers)
  const ktxBreakdown: KtxMetricItem[] = activeKtxList.map(ktx => {
    const ktxNorm = normKtxCompact(ktx);
    const ktxWorkers = safeWorkers.filter(w => normKtxCompact(w.ktx) === ktxNorm);
    let male = 0;
    let female = 0;
    const ktxRooms = new Map<string, Worker[]>();
    const ktxRoomKeyByNorm = new Map<string, string>();
    const ktxBuildings = new Set<string>();
    let withRoomCount = 0;

    // 1. Populate physical facility rooms for this KTX
    activeFacilities.forEach(f => {
      const k = (f.ktx ?? '').trim();
      const b = (f.day ?? '').trim();
      const r = (f.phong_khu_vuc ?? '').trim();
      if (normKtxCompact(k) === ktxNorm && b && r) {
        ktxBuildings.add(normDayKey(b));
        const normKey = `${ktxNorm}||${normDayKey(b)}||${normalizeRoomLabel(r)}`;
        if (!ktxRoomKeyByNorm.has(normKey)) {
          const rKey = `${ktx}||${b}||${r}`;
          ktxRoomKeyByNorm.set(normKey, rKey);
          ktxRooms.set(rKey, []);
        }
      }
    });

    // 2. Count workers into rooms (including rooms from workers not yet in facilities)
    ktxWorkers.forEach(w => {
      const g = normalizeGender(w.gioiTinh);
      if (g === 'nam') male++;
      else if (g === 'nu') female++;

      const b = (w.day ?? '').trim();
      const r = (w.phongSo ?? '').trim();
      if (b) ktxBuildings.add(normDayKey(b));

      if (b && r) {
        const exactKey = `${ktx}||${b}||${r}`;
        const normKey = `${ktxNorm}||${normDayKey(b)}||${normalizeRoomLabel(r)}`;
        let matchedKey: string | null = ktxRooms.has(exactKey)
          ? exactKey
          : (ktxRoomKeyByNorm.get(normKey) ?? null);

        if (!matchedKey && !hiddenOrFunctionalKeys.has(normKey)) {
          matchedKey = exactKey;
          ktxRoomKeyByNorm.set(normKey, matchedKey);
          ktxRooms.set(matchedKey, []);
        }

        if (matchedKey) {
          withRoomCount++;
          ktxRooms.get(matchedKey)!.push(w);
        }
      }
    });

    let maleRooms = 0;
    let femaleRooms = 0;
    let mixedRooms = 0;
    let emptyRooms = 0;

    ktxRooms.forEach((rWorkers, rKey) => {
      const [rk, rb, rr] = rKey.split('||');
      const rNormKey = `${normKtxCompact(rk)}||${normDayKey(rb)}||${normalizeRoomLabel(rr || '')}`;
      const adminGender = safeRoomGenderMap[rKey] ?? normRoomGenderMap.get(rNormKey);
      const gInfo = getRoomGenderInfo(
        rWorkers,
        adminGender === 'male' ? 'Nam' : adminGender === 'female' ? 'Nữ' : null
      );
      if (gInfo.gender === 'female') femaleRooms++;
      else if (gInfo.gender === 'male') maleRooms++;
      else if (gInfo.gender === 'mixed') mixedRooms++;
      else if (gInfo.gender === 'empty') emptyRooms++;
    });

    const totalRooms = ktxRooms.size;
    let ktxCapacity = 0;
    let ktxDesignCapacity = 0;
    let ktxReadyRooms = 0;
    let ktxUninstalledRooms = 0;
    let ktxUnderEquippedRooms = 0;
    let ktxUnderEquippedShortfall = 0;
    let ktxUninstalledShortfall = 0;
    let ktxReadyEmptyRooms = 0;
    let ktxUninstalledEmptyRooms = 0;
    ktxRooms.forEach((rWorkers, rKey) => {
      const [k, b, r] = rKey.split('||');
      const actualCap = safeCap(k, b, r);
      const stdCap = resolveDesignRoomCapacity(actualCap);
      ktxCapacity += actualCap;
      ktxDesignCapacity += stdCap;
      if (actualCap > 0) {
        ktxReadyRooms++;
        if (actualCap < stdCap) {
          ktxUnderEquippedRooms++;
          ktxUnderEquippedShortfall += stdCap - actualCap;
        }
        if (rWorkers.length === 0) ktxReadyEmptyRooms++;
      } else {
        ktxUninstalledRooms++;
        ktxUninstalledShortfall += stdCap;
        if (rWorkers.length === 0) ktxUninstalledEmptyRooms++;
      }
    });
    const ktxPendingCapacity = Math.max(0, ktxDesignCapacity - ktxCapacity);
    const ktxFillRate = ktxCapacity > 0 ? Math.round((withRoomCount / ktxCapacity) * 100) : 0;
    const ktxDesignFillRate = ktxDesignCapacity > 0 ? Math.round((withRoomCount / ktxDesignCapacity) * 100) : 0;
    const vacant = Math.max(0, ktxCapacity - withRoomCount);
    const designVacant = Math.max(0, ktxDesignCapacity - withRoomCount);
    const overflow = Math.max(0, withRoomCount - ktxCapacity);

    return {
      ktx,
      totalWorkers: ktxWorkers.length,
      male,
      female,
      maleRooms,
      femaleRooms,
      mixedRooms,
      emptyRooms,
      readyEmptyRooms: ktxReadyEmptyRooms,
      uninstalledEmptyRooms: ktxUninstalledEmptyRooms,
      totalRooms,
      readyRooms: ktxReadyRooms,
      uninstalledRooms: ktxUninstalledRooms,
      underEquippedRooms: ktxUnderEquippedRooms,
      underEquippedShortfall: ktxUnderEquippedShortfall,
      uninstalledShortfall: ktxUninstalledShortfall,
      buildingCount: ktxBuildings.size,
      capacity: ktxCapacity,
      readyCapacity: ktxCapacity,
      designCapacity: ktxDesignCapacity,
      pendingCapacity: ktxPendingCapacity,
      fillRate: ktxFillRate,
      designFillRate: ktxDesignFillRate,
      vacant,
      designVacant,
      overflow,
    };
  });

  // Overall Room Totals across all active KTX
  let overallMaleRooms = 0;
  let overallFemaleRooms = 0;
  let overallMixedRooms = 0;
  let overallEmptyRooms = 0;
  let overallTotalRooms = 0;

  ktxBreakdown.forEach(k => {
    overallMaleRooms += k.maleRooms;
    overallFemaleRooms += k.femaleRooms;
    overallMixedRooms += k.mixedRooms;
    overallEmptyRooms += k.emptyRooms;
    overallTotalRooms += k.totalRooms;
  });

  const currentKtxBreakdown = selectedKtx !== 'all'
    ? ktxBreakdown.find(k => matchesSelectedKtx(k.ktx, selectedKtx))
    : null;

  return {
    activeKtxList,
    totalWorkersAll,
    selectedWorkersCount,
    maleWorkers,
    femaleWorkers,
    uniqueBuildings,
    buildingCount,
    uniqueRooms,
    roomCount,
    readyRooms,
    uninstalledRooms,
    underEquippedRooms,
    underEquippedShortfall,
    uninstalledShortfall,
    capacity,
    readyCapacity: capacity,
    designCapacity,
    pendingCapacity,
    workersWithRoom,
    workersWithoutRoom,
    fillRate,
    actualFillRate: fillRate,
    designFillRate,
    vacantSpots,
    actualVacantSpots: vacantSpots,
    designVacantSpots,
    overloadedRooms,
    emptyRoomsCount,
    readyEmptyRooms,
    uninstalledEmptyRooms,
    maleRooms: currentKtxBreakdown ? currentKtxBreakdown.maleRooms : overallMaleRooms,
    femaleRooms: currentKtxBreakdown ? currentKtxBreakdown.femaleRooms : overallFemaleRooms,
    mixedRooms: currentKtxBreakdown ? currentKtxBreakdown.mixedRooms : overallMixedRooms,
    emptyRooms: currentKtxBreakdown ? currentKtxBreakdown.emptyRooms : overallEmptyRooms,
    totalRooms: currentKtxBreakdown ? currentKtxBreakdown.totalRooms : overallTotalRooms,
    contractors,
    contractorByKtx,
    genderByKtx,
    ktxBreakdown,
    overallRoomTotals: {
      maleRooms: overallMaleRooms,
      femaleRooms: overallFemaleRooms,
      mixedRooms: overallMixedRooms,
      emptyRooms: overallEmptyRooms,
      totalRooms: overallTotalRooms,
    },
  };
}
