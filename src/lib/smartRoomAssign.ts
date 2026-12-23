import { Worker, DEFAULT_ROOM_CAPACITY, naturalSortCompare } from '@/data/workers';
import { FacilityItem, formatRoomDisplay, normalizeRoomLabel } from '@/lib/facilityCapacity';
import { normalizeBedLabel } from '@/lib/bedSync';
import { getRoomGenderInfo, normalizeGender } from '@/lib/roomGender';
import { createClient } from '@/lib/supabase/client';
import { readPages } from './verifiedPages';

export const FACILITY_ISSUE_REGEX = /hỏng|hư|sửa|bảo trì|lỗi|thay|kém|yếu|chập/i;

export function hasFacilityIssueNote(note?: string | null): boolean {
  return Boolean(note && FACILITY_ISSUE_REGEX.test(note));
}

export interface RoomAssignmentCandidate {
  ktx: string;
  day: string;
  room: string;
  capacity: number;
  currentCount: number;
  availableSlots: number;
  firstFreeBed: string;
  genderType: 'male' | 'female' | 'empty' | 'mixed';
  sameUnitCount: number;
  samePlatoonCount: number;
  hasIssue: boolean;
  isPhase1: boolean;
  score: number;
  reasons: string[];
}

export interface SmartAssignTarget {
  id?: string;
  gioiTinh?: string;
  donVi?: string;
  tieuDoan?: string;
  ktx?: string;
}

export interface SmartAssignOptions {
  preferPhase1?: boolean;
  allowedDays?: string[];
  limit?: number;
  preferEmptyRooms?: boolean;
  strictAvoidIssues?: boolean;
  preferredDayHint?: string;
  extraOccupiedByRoom?: Map<string, number>;
  extraOccupiedBeds?: Map<string, Set<string>>;
  extraAssignedGender?: Map<string, 'male' | 'female'>;
  lockedRoomKeys?: Set<string>;
  /** Beds unavailable for assignment (maintenance beds & active bed_reservations), keyed by `${ktx}||${day}||${normRoom}` */
  blockedBedsByRoom?: Map<string, Set<string>>;
}

export interface RoomAllocationConstraints {
  lockedRoomKeys: Set<string>;
  blockedBedsByRoom: Map<string, Set<string>>;
}

/**
 * Fetches live room locks, maintenance beds, and active bed reservations in parallel
 * so Smart Room Assignment, Batch Assignment, QR Approval, and Room Consolidation never collide.
 */
export async function fetchRoomAllocationConstraints(confirmedReservationId?:string): Promise<RoomAllocationConstraints> {
  const lockedRoomKeys = new Set<string>();
  const blockedBedsByRoom = new Map<string, Set<string>>();

  const addBlockedBed = (ktx?: string | null, day?: string | null, room?: string | null, bed?: string | null) => {
    const k = (ktx || '').trim();
    const d = (day || '').trim();
    const r = normalizeRoomLabel(room || '');
    const b = normalizeBedLabel(bed || '');
    if (!k || !d || !r || !b) return;
    const key = `${k}||${d}||${r}`;
    let set = blockedBedsByRoom.get(key);
    if (!set) {
      set = new Set<string>();
      blockedBedsByRoom.set(key, set);
    }
    set.add(b);
  };

  const db = createClient();
  type Slot = {id:string;ktx:string;day:string;phong_so:string;giuong:string};
  const [locks, maintenance, reserved] = await Promise.all([
    readPages<{room_key:string}>((a,b)=>db.from('room_locks').select('room_key',{count:'exact'}).eq('locked',true).order('room_key').range(a,b),100000,r=>r.room_key),
    ...['beds','bed_reservations'].map(table=>readPages<Slot>((a,b)=>db.from(table)
      .select('id,ktx,day,phong_so,giuong',{count:'exact'}).eq('status',table==='beds'?'maintenance':'active')
      .order('id').range(a,b),100000,r=>r.id)),
  ]);
  for (const {room_key} of locks) {
    const parts = room_key.split('||');
    if(parts.length!==3) throw new Error('Không xác minh được mã phòng khóa.');
    lockedRoomKeys.add(parts[0].trim()+'||'+parts[1].trim()+'||'+normalizeRoomLabel(parts[2]));
  }
  if(confirmedReservationId&&!reserved.some(r=>r.id===confirmedReservationId))throw new Error('Lượt giữ chỗ đã thay đổi.')
  for(const row of [...maintenance,...reserved.filter(r=>r.id!==confirmedReservationId)]) addBlockedBed(row.ktx,row.day,row.phong_so,row.giuong);
  return { lockedRoomKeys, blockedBedsByRoom };
}

function normalizeText(v?: string | null): string {
  return (v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .toLowerCase();
}

export function isPhase1Day(day: string): boolean {
  const m = (day || '').match(/(\d+)/);
  if (!m) return false;
  const num = parseInt(m[1], 10);
  return num >= 1 && num <= 3;
}

function findFirstAvailableBed(capacity: number, usedBeds: Set<string>): string {
  const limit = Math.max(1, capacity || DEFAULT_ROOM_CAPACITY);
  for (let i = 1; i <= limit; i++) {
    const label = String(i);
    if (!usedBeds.has(label)) {
      return label;
    }
  }
  return String(limit + 1);
}

export function toRoomGenderBucket(val?: string | null): 'male' | 'female' | 'unknown' {
  const g = normalizeGender(val);
  if (g === 'nam') return 'male';
  if (g === 'nu') return 'female';
  return 'unknown';
}

/**
 * Computes ranked optimal room + bed suggestions for a worker based on:
 * - Hard gender separation (respects roomGenderMap and current occupants)
 * - Capacity ceiling (no overflow)
 * - Same unit / platoon grouping & same-row cohesion
 * - Phase 1 priority (Dãy 1–3) when enabled
 * - Packing partially filled rooms OR opening clean empty rooms (configurable)
 * - Avoiding rooms with reported facility issues
 */
export function suggestOptimalRooms(
  target: SmartAssignTarget,
  workers: Worker[],
  facilities: FacilityItem[],
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>,
  options: SmartAssignOptions = {}
): RoomAssignmentCandidate[] {
  const {
    preferPhase1 = true,
    allowedDays,
    limit = 6,
    preferEmptyRooms = false,
    strictAvoidIssues = false,
    preferredDayHint,
    extraOccupiedByRoom,
    extraOccupiedBeds,
    extraAssignedGender,
    lockedRoomKeys,
    blockedBedsByRoom,
  } = options;

  const targetGender = toRoomGenderBucket(target.gioiTinh);
  const targetUnit = normalizeText(target.donVi);
  const targetPlatoon = normalizeText(target.tieuDoan);
  const targetKtx = (target.ktx || '').trim();
  const preferredDayNorm = preferredDayHint ? normalizeText(preferredDayHint) : '';
  const allowedDaySet =
    allowedDays && allowedDays.length > 0
      ? new Set(allowedDays.map(d => normalizeText(d)))
      : null;

  const workersByRoom = new Map<string, Worker[]>();
  const usedBedsByRoom = new Map<string, Set<string>>();

  for (const w of workers) {
    if (target.id && w.id === target.id) continue;
    if ((w.ngayRaKTX || '').trim()) continue;
    const k = (w.ktx || '').trim();
    const d = (w.day || '').trim();
    const r = normalizeRoomLabel(w.phongSo || '');
    if (!k || !d || !r) continue;
    const key = `${k}||${d}||${r}`;
    let list = workersByRoom.get(key);
    if (!list) {
      list = [];
      workersByRoom.set(key, list);
    }
    list.push(w);

    const bedNorm = normalizeBedLabel(w.giuong || '');
    if (bedNorm) {
      let beds = usedBedsByRoom.get(key);
      if (!beds) {
        beds = new Set<string>();
        usedBedsByRoom.set(key, beds);
      }
      beds.add(bedNorm);
    }
  }

  const rooms = facilities.filter(f => {
    if ((f.room_type || 'accommodation') !== 'accommodation') return false;
    if (f.is_visible === false) return false;
    if (targetKtx && f.ktx.trim() !== targetKtx) return false;
    if (allowedDaySet && !allowedDaySet.has(normalizeText(f.day))) return false;
    return Boolean(f.ktx && f.day && f.phong_khu_vuc);
  });

  const candidates: RoomAssignmentCandidate[] = [];

  for (const fac of rooms) {
    const ktx = fac.ktx.trim();
    const day = fac.day.trim();
    const rawRoom = fac.phong_khu_vuc.trim();
    const normRoom = normalizeRoomLabel(rawRoom);
    if (!normRoom) continue;

    const normKey = `${ktx}||${day}||${normRoom}`;
    const rawKey = `${ktx}||${day}||${rawRoom}`;

    if (lockedRoomKeys && (lockedRoomKeys.has(normKey) || lockedRoomKeys.has(rawKey))) {
      continue;
    }

    const rawCap = Number(fac.giuong);
    const capacity = Number.isFinite(rawCap) && rawCap >= 0 ? Math.floor(rawCap) : 0;
    if (capacity <= 0) continue;

    const hasIssue = hasFacilityIssueNote(fac.ghi_chu);
    if (strictAvoidIssues && hasIssue) continue;

    const existing = workersByRoom.get(normKey) || [];
    const existingBeds = usedBedsByRoom.get(normKey) || new Set<string>();
    const blockedBeds = blockedBedsByRoom?.get(normKey) || blockedBedsByRoom?.get(rawKey);
    let distinctBlockedCount = 0;
    if (blockedBeds) {
      blockedBeds.forEach(b => {
        const bedNum = parseInt(b, 10);
        if (!existingBeds.has(b) && (!Number.isFinite(bedNum) || bedNum <= capacity)) {
          distinctBlockedCount++;
        }
      });
    }
    const extraCount = extraOccupiedByRoom?.get(normKey) || 0;
    const currentCount = existing.length + extraCount;
    const availableSlots = capacity - currentCount - distinctBlockedCount;

    if (availableSlots <= 0) continue;

    const adminGender = roomGenderMap[rawKey] || roomGenderMap[normKey];
    const overrideLabel = adminGender === 'male' ? 'Nam' : adminGender === 'female' ? 'Nữ' : null;
    const gInfo = getRoomGenderInfo(existing, overrideLabel);
    const batchGender = extraAssignedGender?.get(normKey);

    let effectiveGender: 'male' | 'female' | 'empty' | 'mixed' = gInfo.gender;
    if (effectiveGender === 'empty' && batchGender) {
      effectiveGender = batchGender;
    }

    if (targetGender === 'male' && (effectiveGender === 'female' || effectiveGender === 'mixed')) {
      continue;
    }
    if (targetGender === 'female' && (effectiveGender === 'male' || effectiveGender === 'mixed')) {
      continue;
    }

    let sameUnitCount = 0;
    let samePlatoonCount = 0;
    if (targetUnit || targetPlatoon) {
      for (const w of existing) {
        if (targetUnit && normalizeText(w.donVi) === targetUnit) sameUnitCount++;
        if (targetPlatoon && normalizeText(w.tieuDoan) === targetPlatoon) samePlatoonCount++;
      }
    }

    const phase1 = isPhase1Day(day);

    let score = 0;
    const reasons: string[] = [];

    if (sameUnitCount > 0) {
      score += 110 + Math.min(sameUnitCount * 4, 40);
      reasons.push(`Cùng đơn vị (${sameUnitCount} người)`);
    }
    if (samePlatoonCount > 0) {
      score += 45 + Math.min(samePlatoonCount * 3, 24);
      reasons.push(`Cùng tiểu đoàn (${samePlatoonCount})`);
    }
    if (preferredDayNorm && normalizeText(day) === preferredDayNorm) {
      score += 42;
      reasons.push(`Liền kề cùng ${day}`);
    }

    if (preferEmptyRooms) {
      if (currentCount === 0 && extraCount === 0) {
        score += 75;
        reasons.push('Phòng trống nguyên căn');
      } else if (extraCount > 0 && existing.length === 0) {
        // Keep filling the fresh room just opened for this incoming batch
        score += 125;
        reasons.push('Ghép chung đợt vào mới');
      }
    } else {
      if (targetGender !== 'unknown' && effectiveGender === targetGender) {
        score += 55;
        reasons.push(targetGender === 'female' ? 'Phòng Nữ' : 'Phòng Nam');
      } else if (effectiveGender === 'empty') {
        score += 20;
        reasons.push('Phòng trống sẵn sàng');
      }
      if (currentCount > 0) {
        score += 18 + Math.min(currentCount, 12);
      }
    }

    if (preferPhase1 && phase1) {
      score += 35;
      reasons.push('Ưu tiên GĐ 1 (Dãy 1–3)');
    }

    if (hasIssue) {
      score -= 80;
      reasons.push('Có ghi chú bảo trì');
    }

    const dayNumMatch = day.match(/(\d+)/);
    const roomNumMatch = normRoom.match(/(\d+)/);
    const dayNum = dayNumMatch ? parseInt(dayNumMatch[1], 10) : 99;
    const roomNum = roomNumMatch ? parseInt(roomNumMatch[1], 10) : 99;
    score -= dayNum * 0.5 + roomNum * 0.05;

    const usedBeds = new Set<string>(usedBedsByRoom.get(normKey) || []);
    const batchBeds = extraOccupiedBeds?.get(normKey);
    if (batchBeds) {
      batchBeds.forEach(b => usedBeds.add(b));
    }
    if (blockedBeds) {
      blockedBeds.forEach(b => usedBeds.add(b));
    }
    const firstFreeBed = findFirstAvailableBed(capacity, usedBeds);
    const firstBedNum = parseInt(firstFreeBed, 10);
    if (Number.isFinite(firstBedNum) && firstBedNum > capacity) continue;

    candidates.push({
      ktx,
      day,
      room: normRoom,
      capacity,
      currentCount,
      availableSlots,
      firstFreeBed,
      genderType: effectiveGender,
      sameUnitCount,
      samePlatoonCount,
      hasIssue,
      isPhase1: phase1,
      score,
      reasons,
    });
  }

  candidates.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 0.001) return b.score - a.score;
    const dCmp = naturalSortCompare(a.day, b.day);
    if (dCmp !== 0) return dCmp;
    return naturalSortCompare(a.room, b.room);
  });

  return candidates.slice(0, limit);
}

export interface BatchAssignmentPlanItem {
  workerId: string;
  workerName: string;
  maNV?: string;
  gioiTinh: string;
  donVi: string;
  tieuDoan?: string;
  toTruong?: string;
  currentLocation?: string;
  assigned: {
    ktx: string;
    day: string;
    room: string;
    bed: string;
    reasons: string[];
    isManualOverride?: boolean;
    keptExistingRoom?: boolean;
  } | null;
}

export interface BatchSmartAssignOptions {
  preferPhase1?: boolean;
  allowedDays?: string[];
  targetKtx?: string;
  preferEmptyRooms?: boolean;
  strictAvoidIssues?: boolean;
  /** When true (default in auto mode), workers who already have a valid room stay in that room and only get assigned a free bed. */
  keepExistingRoom?: boolean;
  manualRoomOverrides?: Record<string, { ktx: string; day: string; room: string }>;
  lockedRoomKeys?: Set<string>;
  blockedBedsByRoom?: Map<string, Set<string>>;
  /** Explicit pinned target rooms (filled in listed order before/instead of auto-search). */
  directTargetRooms?: Array<{ ktx: string; day: string; room: string }>;
  /** When true and directTargetRooms is non-empty, never spill into non-pinned rooms. */
  strictDirectTargetOnly?: boolean;
}

/**
 * Plans non-overlapping, gender-safe, capacity-safe room & bed assignments for a batch of workers.
 * Supports adjacent-room cohesion on the same row and optional manual per-worker overrides.
 */
export function planBatchSmartAssignments(
  targets: Array<{
    id: string;
    hoVaTen: string;
    maNV?: string;
    gioiTinh?: string;
    donVi?: string;
    tieuDoan?: string;
    toTruong?: string;
    ktx?: string;
    day?: string;
    phongSo?: string;
    giuong?: string;
  }>,
  allWorkers: Worker[],
  facilities: FacilityItem[],
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>,
  options: BatchSmartAssignOptions = {}
): BatchAssignmentPlanItem[] {
  const targetIdSet = new Set(targets.map(t => t.id));
  const baselineWorkers = allWorkers.filter(
    w => !targetIdSet.has(w.id) && !(w.ngayRaKTX || '').trim()
  );

  const extraOccupiedByRoom = new Map<string, number>();
  const extraOccupiedBeds = new Map<string, Set<string>>();
  const extraAssignedGender = new Map<string, 'male' | 'female'>();
  const preferredDayByUnit = new Map<string, string>();

  const overrides = options.manualRoomOverrides || {};
  const hasDirectTargets = Boolean(options.directTargetRooms && options.directTargetRooms.length > 0);
  const keepExisting = options.keepExistingRoom ?? !hasDirectTargets;

  const normalizeDayKey = (d?: string | null) => {
    const t = normalizeText(d);
    const m = t.match(/(\d+)/);
    return m ? `day_${parseInt(m[1], 10)}` : t;
  };

  const findExistingFacility = (item: { ktx?: string; day?: string; phongSo?: string }): FacilityItem | null => {
    const rawDay = (item.day || '').trim();
    const normRoom = normalizeRoomLabel(item.phongSo || '');
    if (!rawDay || !normRoom) return null;
    const targetDayKey = normalizeDayKey(rawDay);
    const targetKtxNorm = normalizeText(item.ktx);

    const matchingRoom = facilities.filter(f => {
      if ((f.room_type || 'accommodation') !== 'accommodation') return false;
      if (f.is_visible === false) return false;
      if (normalizeDayKey(f.day) !== targetDayKey) return false;
      return normalizeRoomLabel(f.phong_khu_vuc || '') === normRoom;
    });

    if (matchingRoom.length === 0) return null;
    if (targetKtxNorm) {
      const exactKtx = matchingRoom.find(f => normalizeText(f.ktx) === targetKtxNorm);
      if (exactKtx) return exactKtx;
    }
    return matchingRoom[0];
  };

  // Process manually overridden workers first, then workers keeping their existing room so outside workers never steal their beds
  const ordered = [...targets].sort((a, b) => {
    const aOv = overrides[a.id] ? 0 : 1;
    const bOv = overrides[b.id] ? 0 : 1;
    if (aOv !== bOv) return aOv - bOv;
    if (keepExisting) {
      const aKeep = Boolean((a.day || '').trim() && normalizeRoomLabel(a.phongSo || '')) ? 0 : 1;
      const bKeep = Boolean((b.day || '').trim() && normalizeRoomLabel(b.phongSo || '')) ? 0 : 1;
      if (aKeep !== bKeep) return aKeep - bKeep;
    }
    const gCmp = (a.gioiTinh || '').localeCompare(b.gioiTinh || '', 'vi');
    if (gCmp !== 0) return gCmp;
    const uCmp = (a.donVi || '').localeCompare(b.donVi || '', 'vi');
    if (uCmp !== 0) return uCmp;
    return (a.hoVaTen || '').localeCompare(b.hoVaTen || '', 'vi');
  });

  const results: BatchAssignmentPlanItem[] = [];

  for (const item of ordered) {
    const unitKey = `${toRoomGenderBucket(item.gioiTinh)}::${normalizeText(item.donVi)}`;
    const manual = overrides[item.id];

    let chosen: RoomAssignmentCandidate | null = null;
    let isManual = false;
    let keptExistingRoom = false;

    if (manual) {
      const manualFac = facilities.filter(
        f =>
          f.ktx.trim() === manual.ktx.trim() &&
          f.day.trim() === manual.day.trim() &&
          normalizeRoomLabel(f.phong_khu_vuc) === normalizeRoomLabel(manual.room)
      );
      const manualCandidates = suggestOptimalRooms(
        {
          id: item.id,
          gioiTinh: item.gioiTinh,
          donVi: item.donVi,
          tieuDoan: item.tieuDoan,
          ktx: manual.ktx,
        },
        baselineWorkers,
        manualFac,
        roomGenderMap,
        {
          preferPhase1: false,
          limit: 1,
          strictAvoidIssues: false,
          extraOccupiedByRoom,
          extraOccupiedBeds,
          extraAssignedGender,
          blockedBedsByRoom: options.blockedBedsByRoom,
        }
      );
      if (manualCandidates[0]) {
        chosen = manualCandidates[0];
        isManual = true;
      }
    }

    // Keep workers who already have a room in that exact room, only assigning a free bed
    if (!chosen && keepExisting && !hasDirectTargets) {
      const existingFac = findExistingFacility(item);
      if (existingFac) {
        const facKtx = existingFac.ktx.trim();
        const facDay = existingFac.day.trim();
        const normRoom = normalizeRoomLabel(existingFac.phong_khu_vuc);
        const cap = Math.max(0, Math.floor(Number(existingFac.giuong || 0)));
        const roomKey = `${facKtx}||${facDay}||${normRoom}`;

        const inRoom = baselineWorkers.filter(
          w =>
            w.id !== item.id &&
            (w.ktx || '').trim() === facKtx &&
            (w.day || '').trim() === facDay &&
            normalizeRoomLabel(w.phongSo || '') === normRoom
        );
        const extraCount = extraOccupiedByRoom.get(roomKey) || 0;
        const currentCount = inRoom.length + extraCount;
        const isExistingLocked = Boolean(options.lockedRoomKeys?.has(roomKey));
        const blockedInExisting = options.blockedBedsByRoom?.get(roomKey);

        if (!isExistingLocked && cap > 0 && currentCount < cap) {
          const usedBeds = new Set<string>();
          inRoom.forEach(w => {
            const b = normalizeBedLabel(w.giuong || '');
            if (b) usedBeds.add(b);
          });
          const batchBeds = extraOccupiedBeds.get(roomKey);
          if (batchBeds) {
            batchBeds.forEach(b => usedBeds.add(b));
          }
          if (blockedInExisting) {
            blockedInExisting.forEach(b => usedBeds.add(b));
          }

          const existingBedNorm = normalizeBedLabel(item.giuong || '');
          const chosenBed =
            existingBedNorm && !usedBeds.has(existingBedNorm)
              ? existingBedNorm
              : findFirstAvailableBed(cap, usedBeds);
          const chosenBedNum = parseInt(chosenBed, 10);
          if (Number.isFinite(chosenBedNum) && chosenBedNum > cap) {
            // No unblocked free bed in existing room — fall through to search other rooms
          } else {

          const rawKey = `${facKtx}||${facDay}||${existingFac.phong_khu_vuc.trim()}`;
          const adminGender = roomGenderMap[rawKey] || roomGenderMap[roomKey];
          const overrideLabel = adminGender === 'male' ? 'Nam' : adminGender === 'female' ? 'Nữ' : null;
          const gInfo = getRoomGenderInfo(inRoom, overrideLabel);

          chosen = {
            ktx: facKtx,
            day: facDay,
            room: normRoom,
            capacity: cap,
            currentCount,
            availableSlots: cap - currentCount,
            firstFreeBed: chosenBed,
            genderType: gInfo.gender,
            sameUnitCount: 0,
            samePlatoonCount: 0,
            hasIssue: hasFacilityIssueNote(existingFac.ghi_chu),
            isPhase1: isPhase1Day(facDay),
            score: 9999,
            reasons: ['Giữ nguyên phòng hiện tại (chỉ xếp giường)'],
          };
          keptExistingRoom = true;
          }
        }
      }
    }

    if (!chosen && options.directTargetRooms && options.directTargetRooms.length > 0) {
      for (const pinned of options.directTargetRooms) {
        const pinnedFac = facilities.filter(
          f =>
            f.ktx.trim() === pinned.ktx.trim() &&
            f.day.trim() === pinned.day.trim() &&
            normalizeRoomLabel(f.phong_khu_vuc) === normalizeRoomLabel(pinned.room)
        );
        if (pinnedFac.length === 0) continue;
        const pinnedCandidates = suggestOptimalRooms(
          {
            id: item.id,
            gioiTinh: item.gioiTinh,
            donVi: item.donVi,
            tieuDoan: item.tieuDoan,
            ktx: pinned.ktx,
          },
          baselineWorkers,
          pinnedFac,
          roomGenderMap,
          {
            preferPhase1: false,
            limit: 1,
            strictAvoidIssues: false,
            extraOccupiedByRoom,
            extraOccupiedBeds,
            extraAssignedGender,
            lockedRoomKeys: options.lockedRoomKeys,
            blockedBedsByRoom: options.blockedBedsByRoom,
          }
        );
        if (pinnedCandidates[0]) {
          chosen = {
            ...pinnedCandidates[0],
            reasons: ['Phòng chỉ định trực tiếp', ...pinnedCandidates[0].reasons.filter(r => r !== 'Ưu tiên GĐ 1 (Dãy 1–3)')],
          };
          isManual = true;
          break;
        }
      }
    }

    if (!chosen && !(options.strictDirectTargetOnly && options.directTargetRooms && options.directTargetRooms.length > 0)) {
      const suggestions = suggestOptimalRooms(
        {
          id: item.id,
          gioiTinh: item.gioiTinh,
          donVi: item.donVi,
          tieuDoan: item.tieuDoan,
          ktx: options.targetKtx || undefined,
        },
        baselineWorkers,
        facilities,
        roomGenderMap,
        {
          preferPhase1: options.preferPhase1 ?? true,
          allowedDays: options.allowedDays,
          limit: 1,
          preferEmptyRooms: options.preferEmptyRooms ?? false,
          strictAvoidIssues: options.strictAvoidIssues ?? false,
          preferredDayHint: preferredDayByUnit.get(unitKey),
          extraOccupiedByRoom,
          extraOccupiedBeds,
          extraAssignedGender,
          lockedRoomKeys: options.lockedRoomKeys,
          blockedBedsByRoom: options.blockedBedsByRoom,
        }
      );
      chosen = suggestions[0] || null;
    }

    const currentLoc =
      item.day && item.phongSo
        ? `${item.day} · ${formatRoomDisplay(item.phongSo)}${item.giuong ? ` · G.${item.giuong}` : ''}`
        : 'Chưa xếp giường';

    if (!chosen) {
      results.push({
        workerId: item.id,
        workerName: item.hoVaTen,
        maNV: item.maNV,
        gioiTinh: item.gioiTinh || '',
        donVi: item.donVi || '',
        tieuDoan: item.tieuDoan,
        toTruong: item.toTruong,
        currentLocation: currentLoc,
        assigned: null,
      });
      continue;
    }

    const roomKey = `${chosen.ktx}||${chosen.day}||${chosen.room}`;
    extraOccupiedByRoom.set(roomKey, (extraOccupiedByRoom.get(roomKey) || 0) + 1);
    let bedSet = extraOccupiedBeds.get(roomKey);
    if (!bedSet) {
      bedSet = new Set<string>();
      extraOccupiedBeds.set(roomKey, bedSet);
    }
    bedSet.add(chosen.firstFreeBed);

    const g = toRoomGenderBucket(item.gioiTinh);
    if ((g === 'male' || g === 'female') && !extraAssignedGender.has(roomKey)) {
      extraAssignedGender.set(roomKey, g);
    }
    if (!preferredDayByUnit.has(unitKey)) {
      preferredDayByUnit.set(unitKey, chosen.day);
    }

    results.push({
      workerId: item.id,
      workerName: item.hoVaTen,
      maNV: item.maNV,
      gioiTinh: item.gioiTinh || '',
      donVi: item.donVi || '',
      tieuDoan: item.tieuDoan,
      toTruong: item.toTruong,
      currentLocation: currentLoc,
      assigned: {
        ktx: chosen.ktx,
        day: chosen.day,
        room: chosen.room,
        bed: chosen.firstFreeBed,
        reasons: isManual ? ['Chỉ định thủ công', ...chosen.reasons] : chosen.reasons,
        isManualOverride: isManual,
        keptExistingRoom,
      },
    });
  }

  return results;
}

/**
 * Formats a batch room allocation plan into a crisp Zalo message grouped by Dãy -> Phòng
 */
export function formatBatchPlanForZalo(items: BatchAssignmentPlanItem[], title?: string): string {
  const assigned = items.filter(i => i.assigned !== null);
  const grouped = new Map<string, BatchAssignmentPlanItem[]>();

  assigned.forEach(item => {
    const a = item.assigned!;
    const key = `${a.ktx} · ${a.day} · ${formatRoomDisplay(a.room)}`;
    const list = grouped.get(key) || [];
    list.push(item);
    grouped.set(key, list);
  });

  const sortedKeys = Array.from(grouped.keys()).sort(naturalSortCompare);
  const lines: string[] = [
    `DANH SÁCH PHÂN PHÒNG KTX (${assigned.length} CÔNG NHÂN)`,
    ...(title ? [`Đợt/Nhóm: ${title}`] : []),
    '────────────────────────',
  ];

  sortedKeys.forEach(key => {
    const list = grouped.get(key) || [];
    lines.push(`\n[${key}] (${list.length} người):`);
    list.forEach((w, idx) => {
      const a = w.assigned!;
      lines.push(
        `  ${idx + 1}. ${w.workerName}${w.maNV ? ` (${w.maNV})` : ''} — Giường ${a.bed}${w.donVi ? ` · ${w.donVi}` : ''}`
      );
    });
  });

  const failed = items.length - assigned.length;
  if (failed > 0) {
    lines.push(`\nLưu ý: Còn ${failed} công nhân chưa đủ chỗ phù hợp.`);
  }

  return lines.join('\n');
}

export type Placement = {unassigned?:boolean;version?:string;workerId:string;ktx:string;day:string;room:string;bed:string};
export function validateTargets(plan:Placement[], rules:RoomAllocationConstraints) {
  const slots = new Set<string>(), people = new Set<string>();
  for(const p of plan) {
    const key = p.ktx.trim()+'||'+p.day.trim()+'||'+normalizeRoomLabel(p.room);
    const bed = normalizeBedLabel(p.bed);
    const slot = key+'||'+bed;
    if(!p.workerId || !p.ktx.trim() || !p.day.trim() || !normalizeRoomLabel(p.room) || !bed)
      throw new Error('Phương án thiếu vị trí hoặc định danh.');
    if(people.has(p.workerId)||slots.has(slot)) throw new Error('Trùng công nhân hoặc giường trong phương án.');
    if(rules.lockedRoomKeys.has(key)||rules.blockedBedsByRoom.get(key)?.has(bed))
      throw new Error('Phòng đã khóa hoặc giường đang bảo trì, giữ chỗ. Hãy lập lại phương án.');
    slots.add(slot);
    people.add(p.workerId);
  }
}

export async function applyPlacementBatch(plan:Placement[],confirmedReservationId?:string,holdVersion?:string) {
  if(!plan.length) throw new Error('Chưa có vị trí được chọn.');
  const rules = await fetchRoomAllocationConstraints(confirmedReservationId);
  validateTargets(plan,rules);
  const {data,error}=await createClient().rpc('pvt_stay_assign',{
    plan:plan.map(p=>({worker_id:p.workerId,ktx:p.ktx,day:p.day,phong_so:p.room,giuong:p.bed,unassigned:p.unassigned,version:p.version})),
    hold_id:confirmedReservationId||null,hold_version:holdVersion||null
  });
  if(error || data?.ok!==true || Number(data.assigned_count)!==plan.length)
    throw new Error(error?.message || 'Máy chủ chưa xác nhận đủ vị trí. Tải lại trước khi tiếp tục.');
  return plan.length;
}
