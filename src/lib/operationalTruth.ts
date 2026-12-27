import type { SupabaseClient } from '@supabase/supabase-js';
import type { Worker } from '@/data/workers';
import { DEFAULT_ROOM_CAPACITY } from '@/data/workers';
import {
  buildCanonicalBedKey,
  deduplicateBedRows,
  normalizeBedLabel,
  normalizeDayKey,
  normalizeKtxCompact,
  type CanonicalBedLike,
} from '@/lib/bedSync';
import { normalizeRoomLabel, resolveRoomCapacity, type RoomCapacityMap } from '@/lib/facilityCapacity';
import { normalizeGender } from '@/lib/roomGender';
import {entryIssue} from './operationReview';
import { daysSinceVN, getVNDateString } from '@/lib/vnDate';
import { analyzeVietnameseAddress } from '@/lib/vnAddress2025';
import type { OperationalPolicy } from '@/lib/operationalConfig';

export function isAllKtxScope(ktx?: string | null): boolean {
  const norm = (ktx || '').trim().toLowerCase();
  return !norm || norm === 'all' || norm === 'tất cả' || norm === 'tat ca' || norm === 'tất cả ktx';
}

/**
 * Canonical KTX scope matcher used across Sidebar, NotificationCenter,
 * OperationsContext, Dashboard, and ShiftActionInbox.
 */
export function matchesKtxScope(
  itemKtx: string | null | undefined,
  selectedKtx: string | null | undefined,
  options?: { treatEmptyAsGlobal?: boolean }
): boolean {
  if (isAllKtxScope(selectedKtx)) return true;
  const target = normalizeKtxCompact(selectedKtx);
  if (!target) return true;
  const rawItem = (itemKtx || '').trim();
  if (!rawItem) return Boolean(options?.treatEmptyAsGlobal);
  if (isAllKtxScope(rawItem)) return Boolean(options?.treatEmptyAsGlobal);
  return normalizeKtxCompact(rawItem) === target;
}

/**
 * Single Source of Truth predicate: Is this worker an active KTX resident?
 */
export function isActiveResident(w: Worker): boolean {
  if ((w.ngayRaKTX || '').trim() !== '') return false;
  const note = w.ghiChu || '';
  if (note.includes('[Đã Check-out') || note.includes('[CHECKOUT]')) return false;
  return true;
}

/**
 * Detects ghost/stale departed markers left in the active worker list that still hold a room/bed.
 */
export function isDepartedStillHoldingBed(w: Worker): boolean {
  const markedDeparted =
    (w.ngayRaKTX || '').trim() !== '' ||
    Boolean(w.ghiChu?.includes('[Đã Check-out') || w.ghiChu?.includes('[CHECKOUT]'));
  if (!markedDeparted) return false;
  return Boolean((w.phongSo || '').trim() || (w.giuong || '').trim());
}

/**
 * Single Source of Truth predicate: Active resident missing building, room, or bed slot.
 */
export function isUnbeddedResident(w: Worker): boolean {
  if (!isActiveResident(w)) return false;
  return !(w.day || '').trim() || !(w.phongSo || '').trim() || !(w.giuong || '').trim();
}

/**
 * Single Source of Truth predicate: Active resident missing critical CCCD or phone number.
 */
export function isMissingIdentity(w: Worker): boolean {
  if (!isActiveResident(w)) return false;
  return !(w.cccd || '').trim() || !(w.soDienThoai || '').trim();
}

/**
 * Single Source of Truth predicate: Active resident overdue for temporary residence registration.
 */
export function isOverdueTamTru(w: Worker, overdueDays: number): boolean {
  if (!isActiveResident(w)) return false;
  if ((w.tamTruStatus || 'unregistered') === 'registered') return false;
  if (entryIssue(w.ngayVaoKTX, getVNDateString())) return false;
  const days = daysSinceVN(w.ngayVaoKTX);
  return days !== null && days > overdueDays;
}

/**
 * Checks whether a worker's CCCD permanent address needs 2025 post-merger standardization.
 */
export function isAddressNeeds2025Standardization(w: Worker): boolean {
  if (!isActiveResident(w)) return false;
  if ((w.hoKhauMoi || '').trim() !== '') return false;
  if (!(w.hoKhauTinh || '').trim()) return false;
  const analysis = analyzeVietnameseAddress(w.hoKhauTinh);
  return analysis.needsReview;
}

/**
 * Checks if a worker's old CCCD province can be deterministically mapped (63 -> 34) right now.
 */
export function getDeterministic2025AutoFix(w: Worker): { eligible: boolean; newAddress: string } {
  if (!isActiveResident(w)) return { eligible: false, newAddress: '' };
  if ((w.hoKhauMoi || '').trim() !== '') return { eligible: false, newAddress: '' };
  if (!(w.hoKhauTinh || '').trim()) return { eligible: false, newAddress: '' };
  const analysis = analyzeVietnameseAddress(w.hoKhauTinh);
  if (analysis.provinceNameChanged && analysis.deterministicNewAddress) {
    return { eligible: true, newAddress: analysis.deterministicNewAddress };
  }
  return { eligible: false, newAddress: '' };
}

export interface DuplicateGroup {
  key: string;
  workers: Worker[];
}

export interface OverloadedRoomIssue {
  ktx: string;
  day: string;
  room: string;
  count: number;
  capacity: number;
}

export interface MixedGenderRoomIssue {
  ktx: string;
  day: string;
  room: string;
  male: number;
  female: number;
}

export interface ScopedOperationalTruth {
  activeWorkers: Worker[];
  unbeddedWorkers: Worker[];
  overdueTamTruWorkers: Worker[];
  missingIdentityWorkers: Worker[];
  address2025PendingWorkers: Worker[];
  address2025AutoFixable: Array<{ worker: Worker; newAddress: string }>;
  departedHoldingBedWorkers: Worker[];
  duplicateCccdGroups: DuplicateGroup[];
  duplicateMaNvGroups: DuplicateGroup[];
  overloadedRooms: OverloadedRoomIssue[];
  mixedGenderRooms: MixedGenderRoomIssue[];
  /** Instant total of structural data integrity issues (excluding normal operational tasks) */
  integrityIssueCount: number;
}

export function computeScopedOperationalTruth(params: {
  workers: Worker[];
  selectedKtx: string;
  policy: OperationalPolicy;
  capacities?: RoomCapacityMap;
  isAdmin?: boolean;
  canWriteBlock?: (day: string, ktx?: string) => boolean;
}): ScopedOperationalTruth {
  const { workers, selectedKtx, policy, capacities, isAdmin = true, canWriteBlock } = params;

  const scopedAll = (workers || []).filter(w => {
    if (!matchesKtxScope(w.ktx, selectedKtx)) return false;
    if (!isAdmin && canWriteBlock && (w.day || '').trim() && !canWriteBlock(w.day, w.ktx)) {
      return false;
    }
    return true;
  });

  const activeWorkers: Worker[] = [];
  const unbeddedWorkers: Worker[] = [];
  const overdueTamTruWorkers: Worker[] = [];
  const missingIdentityWorkers: Worker[] = [];
  const address2025PendingWorkers: Worker[] = [];
  const address2025AutoFixable: Array<{ worker: Worker; newAddress: string }> = [];
  const departedHoldingBedWorkers: Worker[] = [];

  const cccdBuckets = new Map<string, Worker[]>();
  const maNvBuckets = new Map<string, Worker[]>();
  const roomBuckets = new Map<
    string,
    { ktx: string; day: string; room: string; count: number; male: number; female: number }
  >();

  for (const w of scopedAll) {
    if (isDepartedStillHoldingBed(w)) {
      departedHoldingBedWorkers.push(w);
      continue;
    }
    if (!isActiveResident(w)) continue;

    activeWorkers.push(w);

    if (isUnbeddedResident(w)) {
      unbeddedWorkers.push(w);
    }

    if (isOverdueTamTru(w, policy.tamTruOverdueDays)) {
      overdueTamTruWorkers.push(w);
    }

    if (isMissingIdentity(w)) {
      missingIdentityWorkers.push(w);
    }

    if ((w.hoKhauMoi || '').trim() === '' && (w.hoKhauTinh || '').trim() !== '') {
      const addrAnalysis = analyzeVietnameseAddress(w.hoKhauTinh);
      if (addrAnalysis.needsReview) {
        address2025PendingWorkers.push(w);
        if (addrAnalysis.provinceNameChanged && addrAnalysis.deterministicNewAddress) {
          address2025AutoFixable.push({ worker: w, newAddress: addrAnalysis.deterministicNewAddress });
        }
      }
    }

    // Duplicate CCCD detection (digits >= 9)
    const cccdDigits = (w.cccd || '').replace(/\D/g, '');
    if (cccdDigits.length >= 9) {
      const bucket = cccdBuckets.get(cccdDigits) || [];
      bucket.push(w);
      cccdBuckets.set(cccdDigits, bucket);
    }

    // Duplicate MaNV detection
    const maNvKey = (w.maNV || '').trim().toUpperCase();
    if (maNvKey.length >= 3) {
      const bucket = maNvBuckets.get(maNvKey) || [];
      bucket.push(w);
      maNvBuckets.set(maNvKey, bucket);
    }

    // Room occupancy & gender purity
    const k = (w.ktx || '').trim();
    const d = (w.day || '').trim();
    const normR = normalizeRoomLabel(w.phongSo || '');
    if (k && d && normR) {
      const rKey = `${normalizeKtxCompact(k)}||${normalizeDayKey(d)}||${normR}`;
      const existing = roomBuckets.get(rKey) || {
        ktx: k,
        day: d,
        room: normR,
        count: 0,
        male: 0,
        female: 0,
      };
      existing.count += 1;
      const g = normalizeGender(w.gioiTinh);
      if (g === 'nam') existing.male += 1;
      else if (g === 'nu') existing.female += 1;
      roomBuckets.set(rKey, existing);
    }
  }

  const duplicateCccdGroups: DuplicateGroup[] = [];
  cccdBuckets.forEach((group, key) => {
    if (group.length > 1) duplicateCccdGroups.push({ key, workers: group });
  });

  const duplicateMaNvGroups: DuplicateGroup[] = [];
  maNvBuckets.forEach((group, key) => {
    if (group.length > 1) duplicateMaNvGroups.push({ key, workers: group });
  });

  const overloadedRooms: OverloadedRoomIssue[] = [];
  const mixedGenderRooms: MixedGenderRoomIssue[] = [];

  roomBuckets.forEach(entry => {
    const cap = capacities
      ? resolveRoomCapacity(capacities, entry.ktx, entry.day, entry.room, DEFAULT_ROOM_CAPACITY)
      : DEFAULT_ROOM_CAPACITY;
    if (entry.count > cap) {
      overloadedRooms.push({
        ktx: entry.ktx,
        day: entry.day,
        room: entry.room,
        count: entry.count,
        capacity: cap,
      });
    }
    if (entry.male > 0 && entry.female > 0) {
      mixedGenderRooms.push({
        ktx: entry.ktx,
        day: entry.day,
        room: entry.room,
        male: entry.male,
        female: entry.female,
      });
    }
  });

  // Sort overdue Tam Tru by most overdue first
  overdueTamTruWorkers.sort((a, b) => {
    const da = daysSinceVN(a.ngayVaoKTX || a.createdAt || '') ?? 0;
    const db = daysSinceVN(b.ngayVaoKTX || b.createdAt || '') ?? 0;
    return db - da;
  });

  const integrityIssueCount =
    departedHoldingBedWorkers.length +
    duplicateCccdGroups.length +
    duplicateMaNvGroups.length +
    overloadedRooms.length +
    mixedGenderRooms.length +
    address2025AutoFixable.length;

  return {
    activeWorkers,
    unbeddedWorkers,
    overdueTamTruWorkers,
    missingIdentityWorkers,
    address2025PendingWorkers,
    address2025AutoFixable,
    departedHoldingBedWorkers,
    duplicateCccdGroups,
    duplicateMaNvGroups,
    overloadedRooms,
    mixedGenderRooms,
    integrityIssueCount,
  };
}

// ─── Live Cross-Table Beds ↔ Workers Consistency Scanner ────────────────────

export interface BedConsistencySample {
  kind: 'duplicate_bed' | 'stale_occupied' | 'unlinked_worker' | 'outdated_info';
  ktx: string;
  day: string;
  room: string;
  bed: string;
  workerId?: string;
  workerName?: string;
  detail: string;
}

export interface BedConsistencyScanResult {
  totalBedsScanned: number;
  duplicateBedRows: number;
  staleOccupiedBeds: number;
  unlinkedWorkerBeds: number;
  outdatedBedInfo: number;
  totalBedAnomalies: number;
  samples: BedConsistencySample[];
  scannedAt: string;
}

interface RawBedAuditRow extends CanonicalBedLike {
  ma_nv: string | null;
  ho_va_ten: string | null;
}

/**
 * Live read-only diagnostic scan of `beds` vs active `workers` scoped to `selectedKtx`.
 * Runs in <400ms and matches the exact logic of `reconcileBedsWithWorkers`.
 */
export async function scanBedsConsistency(
  supabase: SupabaseClient,
  workers: Worker[],
  selectedKtx: string
): Promise<BedConsistencyScanResult> {
  const PAGE_SIZE = 1000;
  const BED_AUDIT_COLS = 'id, ktx, day, phong_so, giuong, status, worker_id, ma_nv, ho_va_ten';
  const rawBeds: RawBedAuditRow[] = [];

  const firstRes = await supabase
    .from('beds')
    .select(BED_AUDIT_COLS, { count: 'exact' })
    .order('id', { ascending: true })
    .range(0, PAGE_SIZE - 1);

  if (firstRes.error) throw new Error(firstRes.error.message);
  const firstList = (firstRes.data ?? []) as RawBedAuditRow[];
  for (const row of firstList) {
    if (matchesKtxScope(row.ktx, selectedKtx)) rawBeds.push(row);
  }

  if (firstList.length >= PAGE_SIZE) {
    const totalExpected = typeof firstRes.count === 'number' ? firstRes.count : null;
    if (totalExpected !== null && totalExpected > PAGE_SIZE) {
      const offsets: number[] = [];
      for (let off = PAGE_SIZE; off < totalExpected && offsets.length < 25; off += PAGE_SIZE) {
        offsets.push(off);
      }
      const CONCURRENCY = 4;
      for (let i = 0; i < offsets.length; i += CONCURRENCY) {
        const wave = offsets.slice(i, i + CONCURRENCY);
        const results = await Promise.all(
          wave.map(off =>
            supabase
              .from('beds')
              .select(BED_AUDIT_COLS)
              .order('id', { ascending: true })
              .range(off, off + PAGE_SIZE - 1)
          )
        );
        for (const res of results) {
          if (res.error) throw new Error(res.error.message);
          for (const row of (res.data ?? []) as RawBedAuditRow[]) {
            if (matchesKtxScope(row.ktx, selectedKtx)) rawBeds.push(row);
          }
        }
      }
    } else {
      let from = PAGE_SIZE;
      for (let p = 1; p < 25; p++) {
        const { data, error } = await supabase
          .from('beds')
          .select(BED_AUDIT_COLS)
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error) throw new Error(error.message);
        const list = (data ?? []) as RawBedAuditRow[];
        for (const row of list) {
          if (matchesKtxScope(row.ktx, selectedKtx)) rawBeds.push(row);
        }
        if (list.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }
    }
  }

  const { kept: uniqueBeds, duplicateRows } = deduplicateBedRows(rawBeds);
  const samples: BedConsistencySample[] = [];

  for (const dup of duplicateRows.slice(0, 4)) {
    samples.push({
      kind: 'duplicate_bed',
      ktx: dup.ktx || '',
      day: dup.day || '',
      room: normalizeRoomLabel(dup.phong_so || '') || dup.phong_so || '',
      bed: normalizeBedLabel(dup.giuong || '') || dup.giuong || '',
      detail: `Trùng dòng giường G${normalizeBedLabel(dup.giuong || '') || dup.giuong} trong CSDL`,
    });
  }

  const activeWorkerById = new Map<string, Worker>();
  const scopedActiveWorkers = (workers || []).filter(
    w => isActiveResident(w) && matchesKtxScope(w.ktx, selectedKtx)
  );
  for (const w of scopedActiveWorkers) {
    if (w.id) activeWorkerById.set(w.id, w);
  }

  let staleOccupiedBeds = 0;
  let outdatedBedInfo = 0;
  const validLinkedWorkers = new Set<string>();
  const emptyBedKeys = new Map<string, RawBedAuditRow>();

  for (const bed of uniqueBeds) {
    if (bed.status === 'maintenance') continue;
    const isOccupiedOrLinked = bed.status === 'occupied' || Boolean(bed.worker_id);
    const bRoom = normalizeRoomLabel(bed.phong_so || '') || bed.phong_so || '';
    const bBed = normalizeBedLabel(bed.giuong || '') || bed.giuong || '';

    if (!isOccupiedOrLinked) {
      emptyBedKeys.set(buildCanonicalBedKey(bed.ktx, bed.day, bed.phong_so, bed.giuong), bed);
      continue;
    }

    const w = bed.worker_id ? activeWorkerById.get(bed.worker_id) : undefined;
    if (!w) {
      staleOccupiedBeds += 1;
      if (samples.length < 14) {
        samples.push({
          kind: 'stale_occupied',
          ktx: bed.ktx || '',
          day: bed.day || '',
          room: bRoom,
          bed: bBed,
          workerName: bed.ho_va_ten || undefined,
          detail: bed.ho_va_ten
            ? `Giường còn giữ tên ${bed.ho_va_ten} nhưng CN đã rời/xóa`
            : 'Giường báo có người nhưng không có hồ sơ CN',
        });
      }
      emptyBedKeys.set(buildCanonicalBedKey(bed.ktx, bed.day, bed.phong_so, bed.giuong), bed);
      continue;
    }

    const sameKtx = normalizeKtxCompact(w.ktx) === normalizeKtxCompact(bed.ktx);
    const sameDay = normalizeDayKey(w.day) === normalizeDayKey(bed.day);
    const sameRoom = normalizeRoomLabel(w.phongSo) === normalizeRoomLabel(bed.phong_so);
    const wBedNorm = normalizeBedLabel(w.giuong);
    const sameBed = !wBedNorm || wBedNorm === normalizeBedLabel(bed.giuong);

    if (!sameKtx || !sameDay || !sameRoom || !sameBed || validLinkedWorkers.has(w.id)) {
      staleOccupiedBeds += 1;
      if (samples.length < 14) {
        samples.push({
          kind: 'stale_occupied',
          ktx: bed.ktx || '',
          day: bed.day || '',
          room: bRoom,
          bed: bBed,
          workerId: w.id,
          workerName: w.hoVaTen,
          detail: `${w.hoVaTen} đã chuyển sang ${w.day || '—'} · P.${w.phongSo || '—'}`,
        });
      }
      emptyBedKeys.set(buildCanonicalBedKey(bed.ktx, bed.day, bed.phong_so, bed.giuong), bed);
      continue;
    }

    validLinkedWorkers.add(w.id);

    const expectedName = (w.hoVaTen || '').trim() || null;
    const expectedMaNv = (w.maNV || '').trim() || null;
    if (
      bed.status !== 'occupied' ||
      ((bed.ho_va_ten || '').trim() || null) !== expectedName ||
      ((bed.ma_nv || '').trim() || null) !== expectedMaNv
    ) {
      outdatedBedInfo += 1;
      if (samples.length < 14) {
        samples.push({
          kind: 'outdated_info',
          ktx: bed.ktx || '',
          day: bed.day || '',
          room: bRoom,
          bed: bBed,
          workerId: w.id,
          workerName: w.hoVaTen,
          detail: `Tên/Mã NV trên giường chưa đồng bộ với hồ sơ ${w.hoVaTen}`,
        });
      }
    }
  }

  let unlinkedWorkerBeds = 0;
  for (const w of scopedActiveWorkers) {
    if (!w.id || validLinkedWorkers.has(w.id)) continue;
    if (!(w.ktx || '').trim() || !(w.day || '').trim() || !(w.phongSo || '').trim() || !(w.giuong || '').trim()) {
      continue;
    }
    const key = buildCanonicalBedKey(w.ktx, w.day, w.phongSo, w.giuong);
    if (emptyBedKeys.has(key)) {
      unlinkedWorkerBeds += 1;
      if (samples.length < 14) {
        samples.push({
          kind: 'unlinked_worker',
          ktx: w.ktx || '',
          day: w.day || '',
          room: normalizeRoomLabel(w.phongSo || '') || w.phongSo || '',
          bed: normalizeBedLabel(w.giuong || '') || w.giuong || '',
          workerId: w.id,
          workerName: w.hoVaTen,
          detail: `${w.hoVaTen} đã có số giường nhưng sơ đồ giường đang báo trống`,
        });
      }
    }
  }

  const totalBedAnomalies =
    duplicateRows.length + staleOccupiedBeds + unlinkedWorkerBeds + outdatedBedInfo;

  return {
    totalBedsScanned: rawBeds.length,
    duplicateBedRows: duplicateRows.length,
    staleOccupiedBeds,
    unlinkedWorkerBeds,
    outdatedBedInfo,
    totalBedAnomalies,
    samples,
    scannedAt: new Date().toISOString(),
  };
}
