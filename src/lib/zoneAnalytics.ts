import { inventory } from '@/lib/inventory';
import type { Worker } from '@/data/workers';
import type { FacilityItem } from '@/lib/facilityCapacity';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import type { MaintenanceTicket } from '@/lib/maintenanceTickets';
import { getTicketCategoryShortLabel } from '@/lib/maintenanceTickets';
import type { ShiftHandoverLog } from '@/lib/shiftHandover';
import type { DisciplineRecord } from '@/lib/disciplineService';
import type { RoomLockMap } from '@/lib/roomLocks';
import { isRoomLockedInMap } from '@/lib/roomLocks';
import { normKtxText } from '@/lib/blockScope';
import { resolveKtxZoneMeta, type KtxZoneRecord } from '@/lib/ktxZones';
import { isActiveResident } from '@/lib/operationalTruth';
import { exportMultiSheetExcel, type ExcelSheetInput } from '@/lib/exportExcel';
import { normalizeGender } from '@/lib/roomGender';

export interface ZoneSummaryRow {
  ktxKey: string;
  ktxName: string;
  code: string;
  accentColor: string;
  blockCount: number;
  accommodationRooms: number;
  functionalRooms: number;
  lockedRooms: number;
  totalCapacity: number;
  activeWorkers: number;
  vacantBeds: number;
  occupancyPct: number;
  maleCount: number;
  femaleCount: number;
  unbeddedCount: number;
  tamTruRegistered: number;
  tamTruUnregistered: number;
  tamTruOverdue: number;
  tamTruPct: number;
  openTickets: number;
  urgentTickets: number;
  pendingHandovers: number;
  activeDisciplines: number;
  singleOccupantRooms: number;
}

export interface ConsolidatedZoneTotals {
  zoneCount: number;
  blockCount: number;
  accommodationRooms: number;
  functionalRooms: number;
  lockedRooms: number;
  totalCapacity: number;
  activeWorkers: number;
  vacantBeds: number;
  occupancyPct: number;
  maleCount: number;
  femaleCount: number;
  unbeddedCount: number;
  tamTruRegistered: number;
  tamTruUnregistered: number;
  tamTruOverdue: number;
  tamTruPct: number;
  openTickets: number;
  urgentTickets: number;
  pendingHandovers: number;
  activeDisciplines: number;
  singleOccupantRooms: number;
}

export interface ZoneBlockStat {
  day: string;
  roomCount: number;
  lockedRooms: number;
  capacity: number;
  activeWorkers: number;
  vacantBeds: number;
  occupancyPct: number;
  openTickets: number;
}

export interface ZoneRoomStat {
  day: string;
  room: string;
  capacity: number;
  activeWorkers: number;
  vacantBeds: number;
  occupancyPct: number;
  maleCount: number;
  femaleCount: number;
  locked: boolean;
  openTickets: number;
}

export interface PerZoneAnalyticsDetail {
  summary: ZoneSummaryRow;
  blocks: ZoneBlockStat[];
  rooms: ZoneRoomStat[];
  topUnits: Array<{ name: string; count: number; pct: number }>;
  ticketsByCategory: Array<{ category: string; label: string; count: number }>;
}

export interface BuildZoneAnalyticsInput {
  workers: Worker[];
  facilities: FacilityItem[];
  tickets: MaintenanceTicket[];
  pendingHandovers: ShiftHandoverLog[];
  disciplines: DisciplineRecord[];
  roomLocks: RoomLockMap;
  zones: KtxZoneRecord[];
  overdueWorkerIds?: Set<string>;
  allowedKtxKeys?: Set<string> | null;
  visible?:(name:string)=>boolean;
}

export function buildMultiZoneAnalytics(input: BuildZoneAnalyticsInput): {
  zoneRows: ZoneSummaryRow[];
  totals: ConsolidatedZoneTotals;
  detailsByKey: Map<string, PerZoneAnalyticsDetail>;
} {
  const {
    workers,
    facilities,
    tickets,
    pendingHandovers,
    disciplines,
    roomLocks,
    zones,
    overdueWorkerIds,
    allowedKtxKeys,
  } = input;

  // Canonical KTX registry map (key -> display name)
  const ktxDisplayMap = new Map<string, string>();
  const registerKtx = (raw?: string | null) => {
    const clean = (raw || '').trim();
    if (!clean || (input.visible&&!input.visible(clean))) return;
    const key = normKtxText(clean);
    if (!key) return;
    if (allowedKtxKeys && allowedKtxKeys.size > 0 && !allowedKtxKeys.has(key)) return;
    if (!ktxDisplayMap.has(key)) {
      ktxDisplayMap.set(key, clean);
    }
  };

  zones.forEach(z => {
    if (z.status !== 'archived') registerKtx(z.name);
  });
  facilities.forEach(f => registerKtx(f.ktx));
  workers.forEach(w => {
    if (isActiveResident(w)) registerKtx(w.ktx);
  });
  tickets.forEach(t => {
    if (t.status === 'open' || t.status === 'in_progress') registerKtx(t.ktx);
  });

  // Group facilities by ktxKey
  const facByKtx = new Map<string, FacilityItem[]>();
  for (const f of facilities) {
    const k = normKtxText(f.ktx || '');
    if (!k || !ktxDisplayMap.has(k)) continue;
    const arr = facByKtx.get(k);
    if (arr) arr.push(f);
    else facByKtx.set(k, [f]);
  }

  // Group active workers by ktxKey
  const workersByKtx = new Map<string, Worker[]>();
  for (const w of workers) {
    if (!isActiveResident(w)) continue;
    const k = normKtxText(w.ktx || '');
    if (!k || !ktxDisplayMap.has(k)) continue;
    const arr = workersByKtx.get(k);
    if (arr) arr.push(w);
    else workersByKtx.set(k, [w]);
  }

  // Group open tickets by ktxKey
  const ticketsByKtx = new Map<string, MaintenanceTicket[]>();
  for (const t of tickets) {
    if (t.status !== 'open' && t.status !== 'in_progress') continue;
    const k = normKtxText(t.ktx || '');
    if (!k || !ktxDisplayMap.has(k)) continue;
    const arr = ticketsByKtx.get(k);
    if (arr) arr.push(t);
    else ticketsByKtx.set(k, [t]);
  }

  // Pending handovers by ktxKey
  const handoverCountByKtx = new Map<string, number>();
  for (const h of pendingHandovers) {
    if (h.status !== 'pending_ack') continue;
    const k = normKtxText(h.ktx_scope || '');
    if (!k || k === 'tatcaktx') {
      // System-wide handover belongs to all active zones count cautiously via totals
      continue;
    }
    if (ktxDisplayMap.has(k)) {
      handoverCountByKtx.set(k, (handoverCountByKtx.get(k) || 0) + 1);
    }
  }

  // Active discipline counts by ktxKey (fallback matching worker id -> ktx)
  const workerKtxById = new Map<string, string>();
  workers.forEach(w => {
    if (w.id && w.ktx) workerKtxById.set(w.id, normKtxText(w.ktx));
  });
  const disciplineCountByKtx = new Map<string, number>();
  for (const d of disciplines) {
    if (d.status !== 'open') continue;
    const k = normKtxText((d as { ktx?: string }).ktx || '') || (d.worker_id ? workerKtxById.get(d.worker_id) || '' : '');
    if (k && ktxDisplayMap.has(k)) {
      disciplineCountByKtx.set(k, (disciplineCountByKtx.get(k) || 0) + 1);
    }
  }

  const zoneRows: ZoneSummaryRow[] = [];
  const detailsByKey = new Map<string, PerZoneAnalyticsDetail>();

  for (const [ktxKey, ktxName] of ktxDisplayMap.entries()) {
    const meta = resolveKtxZoneMeta(ktxName, zones);
    const zFacs = facByKtx.get(ktxKey) || [];
    const zWorkers = workersByKtx.get(ktxKey) || [];
    const zTickets = ticketsByKtx.get(ktxKey) || [];

    const blockSet = new Set<string>();
    let accommodationRooms = 0;
    let functionalRooms = 0;
    let lockedRooms = 0;
    let totalCapacity = 0;

    // Room-level index (normalized Day + Room keys so "Dãy 01" and "1" never split)
    const normDayKeyLocal = (raw?: string | null): string => {
      let cleaned = String(raw || '').normalize('NFC').trim();
      let prev = '';
      while (cleaned !== prev) {
        prev = cleaned;
        cleaned = cleaned.replace(/^(?:dãy|day|khu|block|d[.\s]*)\s*/i, '').trim();
      }
      if (/^\d+$/.test(cleaned)) return String(parseInt(cleaned, 10));
      return cleaned.toLowerCase();
    };
    const blockDisplayByNorm = new Map<string, string>();
    const registerDay = (raw?: string | null): string => {
      const clean = (raw || '').trim();
      const dNorm = normDayKeyLocal(clean);
      if (!dNorm) return '';
      if (!blockDisplayByNorm.has(dNorm)) blockDisplayByNorm.set(dNorm, clean);
      return dNorm;
    };

    const hiddenOrFunctionalRoomKeys = new Set<string>();
    const funcRoomKeys = new Set<string>();
    for (const f of zFacs) {
      const dNorm = normDayKeyLocal(f.day);
      const rNorm = normalizeRoomLabel(f.phong_khu_vuc || '') || (f.phong_khu_vuc || '').trim().toLowerCase();
      if (f.room_type === 'functional' && f.is_visible !== false && dNorm && rNorm) {
        funcRoomKeys.add(`${dNorm}||${rNorm}`);
      }
      if (((f.room_type || 'accommodation') !== 'accommodation' || f.is_visible === false) && dNorm && rNorm) {
        hiddenOrFunctionalRoomKeys.add(`${dNorm}||${rNorm}`);
      }
    }

    const roomMap = new Map<string, ZoneRoomStat>();
    const ticketCountByRoom = new Map<string, number>();
    const ticketCountByBlock = new Map<string, number>();
    const ticketCatMap = new Map<string, number>();

    for (const t of zTickets) {
      const bNorm = registerDay(t.day) || '__unknown__';
      const r = normalizeRoomLabel(t.phong_so || '') || (t.phong_so || '').trim();
      ticketCountByBlock.set(bNorm, (ticketCountByBlock.get(bNorm) || 0) + 1);
      ticketCountByRoom.set(`${bNorm}||${r}`, (ticketCountByRoom.get(`${bNorm}||${r}`) || 0) + 1);
      ticketCatMap.set(t.category || 'other', (ticketCatMap.get(t.category || 'other') || 0) + 1);
    }

    functionalRooms = funcRoomKeys.size;
    for (const f of inventory(zFacs).rows) {
      const day = (f.day || '').trim();
      const dNorm = registerDay(day);
      if (dNorm) blockSet.add(dNorm);

      accommodationRooms += 1;
      const cap = Math.max(0, Number(f.giuong || 0));
      totalCapacity += cap;
      const roomNorm = normalizeRoomLabel(f.phong_khu_vuc || '') || (f.phong_khu_vuc || '').trim();
      const locked = isRoomLockedInMap(roomLocks, f.ktx || ktxName, day, roomNorm);
      if (locked) lockedRooms += 1;

      const rKey = `${dNorm}||${roomNorm}`;
      roomMap.set(rKey, {
        day: blockDisplayByNorm.get(dNorm) || day,
        room: f.phong_khu_vuc || roomNorm,
        capacity: cap,
        activeWorkers: 0,
        vacantBeds: cap,
        occupancyPct: 0,
        maleCount: 0,
        femaleCount: 0,
        locked,
        openTickets: ticketCountByRoom.get(rKey) || 0,
      });
    }

    let maleCount = 0;
    let femaleCount = 0;
    let unbeddedCount = 0;
    let tamTruRegistered = 0;
    let tamTruOverdue = 0;
    const unitCounts = new Map<string, number>();

    for (const w of zWorkers) {
      const g = normalizeGender(w.gioiTinh);
      if (g === 'nu') femaleCount += 1;
      else maleCount += 1;

      if (!(w.giuong || '').trim()) unbeddedCount += 1;
      if (w.tamTruStatus === 'registered') tamTruRegistered += 1;
      if (overdueWorkerIds?.has(w.id)) tamTruOverdue += 1;

      const unitName = (w.donVi || '').trim() || 'Chưa rõ đơn vị';
      unitCounts.set(unitName, (unitCounts.get(unitName) || 0) + 1);

      const day = (w.day || '').trim();
      const dNorm = registerDay(day);
      if (dNorm) blockSet.add(dNorm);
      const roomNorm = normalizeRoomLabel(w.phongSo || '') || (w.phongSo || '').trim();
      if (dNorm && roomNorm) {
        const rKey = `${dNorm}||${roomNorm}`;
        let rStat = roomMap.get(rKey);
        if (!rStat && !hiddenOrFunctionalRoomKeys.has(rKey)) {
          rStat = {
            day: blockDisplayByNorm.get(dNorm) || day,
            room: w.phongSo || roomNorm,
            capacity: 0,
            activeWorkers: 0,
            vacantBeds: 0,
            occupancyPct: 0,
            maleCount: 0,
            femaleCount: 0,
            locked: isRoomLockedInMap(roomLocks, w.ktx || ktxName, day, roomNorm),
            openTickets: ticketCountByRoom.get(rKey) || 0,
          };
          roomMap.set(rKey, rStat);
        }
        if (rStat) {
          rStat.activeWorkers += 1;
          if (g === 'nu') rStat.femaleCount += 1;
          else rStat.maleCount += 1;
        }
      }
    }

    const rooms = Array.from(roomMap.values()).sort(
      (a, b) => a.day.localeCompare(b.day, 'vi', { numeric: true }) || a.room.localeCompare(b.room, 'vi', { numeric: true })
    );
    let singleOccupantRooms = 0;
    const blockMap = new Map<string, ZoneBlockStat>();

    for (const r of rooms) {
      r.vacantBeds = Math.max(0, r.capacity - r.activeWorkers);
      r.occupancyPct = r.capacity > 0 ? Math.min(100, Math.round((r.activeWorkers / r.capacity) * 100)) : 0;
      if (r.activeWorkers === 1 && r.capacity >= 4) singleOccupantRooms += 1;

      const bNorm = normDayKeyLocal(r.day) || '__unknown__';
      const bLabel = blockDisplayByNorm.get(bNorm) || r.day || 'Chưa rõ';
      let bStat = blockMap.get(bNorm);
      if (!bStat) {
        bStat = {
          day: bLabel,
          roomCount: 0,
          lockedRooms: 0,
          capacity: 0,
          activeWorkers: 0,
          vacantBeds: 0,
          occupancyPct: 0,
          openTickets: ticketCountByBlock.get(bNorm) || 0,
        };
        blockMap.set(bNorm, bStat);
      }
      bStat.roomCount += 1;
      if (r.locked) bStat.lockedRooms += 1;
      bStat.capacity += r.capacity;
      bStat.activeWorkers += r.activeWorkers;
      bStat.vacantBeds += r.vacantBeds;
    }

    const blocks = Array.from(blockMap.values())
      .map(b => ({
        ...b,
        occupancyPct: b.capacity > 0 ? Math.round((b.activeWorkers / b.capacity) * 100) : 0,
      }))
      .sort((a, b) => a.day.localeCompare(b.day, 'vi', { numeric: true }));

    const activeWorkers = zWorkers.length;
    const vacantBeds = Math.max(0, totalCapacity - activeWorkers);
    const occupancyPct = totalCapacity > 0 ? Math.round((activeWorkers / totalCapacity) * 100) : 0;
    const tamTruUnregistered = Math.max(0, activeWorkers - tamTruRegistered);
    const tamTruPct = activeWorkers > 0 ? Math.round((tamTruRegistered / activeWorkers) * 100) : 0;
    const urgentTickets = zTickets.filter(t => t.priority === 'urgent').length;

    const summary: ZoneSummaryRow = {
      ktxKey,
      ktxName,
      code: meta.code,
      accentColor: meta.accent_color,
      blockCount: blockSet.size,
      accommodationRooms,
      functionalRooms,
      lockedRooms,
      totalCapacity,
      activeWorkers,
      vacantBeds,
      occupancyPct,
      maleCount,
      femaleCount,
      unbeddedCount,
      tamTruRegistered,
      tamTruUnregistered,
      tamTruOverdue,
      tamTruPct,
      openTickets: zTickets.length,
      urgentTickets,
      pendingHandovers: handoverCountByKtx.get(ktxKey) || 0,
      activeDisciplines: disciplineCountByKtx.get(ktxKey) || 0,
      singleOccupantRooms,
    };

    const topUnits = Array.from(unitCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({
        name,
        count,
        pct: activeWorkers > 0 ? Math.round((count / activeWorkers) * 100) : 0,
      }));

    const ticketsByCategory = Array.from(ticketCatMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([category, count]) => ({
        category,
        label: getTicketCategoryShortLabel(category),
        count,
      }));

    zoneRows.push(summary);
    detailsByKey.set(ktxKey, {
      summary,
      blocks,
      rooms,
      topUnits,
      ticketsByCategory,
    });
  }

  zoneRows.sort((a, b) => b.activeWorkers - a.activeWorkers || a.ktxName.localeCompare(b.ktxName, 'vi'));

  const totals = zoneRows.reduce<ConsolidatedZoneTotals>(
    (acc, z) => {
      acc.zoneCount += 1;
      acc.blockCount += z.blockCount;
      acc.accommodationRooms += z.accommodationRooms;
      acc.functionalRooms += z.functionalRooms;
      acc.lockedRooms += z.lockedRooms;
      acc.totalCapacity += z.totalCapacity;
      acc.activeWorkers += z.activeWorkers;
      acc.vacantBeds += z.vacantBeds;
      acc.maleCount += z.maleCount;
      acc.femaleCount += z.femaleCount;
      acc.unbeddedCount += z.unbeddedCount;
      acc.tamTruRegistered += z.tamTruRegistered;
      acc.tamTruUnregistered += z.tamTruUnregistered;
      acc.tamTruOverdue += z.tamTruOverdue;
      acc.openTickets += z.openTickets;
      acc.urgentTickets += z.urgentTickets;
      acc.pendingHandovers += z.pendingHandovers;
      acc.activeDisciplines += z.activeDisciplines;
      acc.singleOccupantRooms += z.singleOccupantRooms;
      return acc;
    },
    {
      zoneCount: 0,
      blockCount: 0,
      accommodationRooms: 0,
      functionalRooms: 0,
      lockedRooms: 0,
      totalCapacity: 0,
      activeWorkers: 0,
      vacantBeds: 0,
      occupancyPct: 0,
      maleCount: 0,
      femaleCount: 0,
      unbeddedCount: 0,
      tamTruRegistered: 0,
      tamTruUnregistered: 0,
      tamTruOverdue: 0,
      tamTruPct: 0,
      openTickets: 0,
      urgentTickets: 0,
      pendingHandovers: 0,
      activeDisciplines: 0,
      singleOccupantRooms: 0,
    }
  );
  totals.occupancyPct = totals.totalCapacity > 0 ? Math.round((totals.activeWorkers / totals.totalCapacity) * 100) : 0;
  totals.tamTruPct = totals.activeWorkers > 0 ? Math.round((totals.tamTruRegistered / totals.activeWorkers) * 100) : 0;

  return { zoneRows, totals, detailsByKey };
}

export function occupancyPrintCells(name:string,r:ConsolidatedZoneTotals | ZoneSummaryRow) {
  return [name,r.accommodationRooms,r.totalCapacity,r.activeWorkers,r.vacantBeds,r.occupancyPct+'%',r.tamTruRegistered,r.tamTruOverdue];
}

export function formatDailyPulseForZalo(
  totals: ConsolidatedZoneTotals,
  zoneRows: ZoneSummaryRow[],
  focusedZone?: ZoneSummaryRow | null
): string {
  const vnDate = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  if (focusedZone) {
    return [
      `📊 BÁO CÁO KHU [${focusedZone.code}] ${focusedZone.ktxName.toUpperCase()}`,
      `🕒 Cập nhật: ${vnDate}`,
      `────────────────────`,
      `• Quy mô: ${focusedZone.blockCount} dãy · ${focusedZone.accommodationRooms} phòng ở (${focusedZone.lockedRooms} phòng khóa)`,
      `• Quân số: ${focusedZone.activeWorkers}/${focusedZone.totalCapacity} giường (${focusedZone.occupancyPct}%) — Trống ${focusedZone.vacantBeds}`,
      `• Giới tính: Nam ${focusedZone.maleCount} | Nữ ${focusedZone.femaleCount}`,
      `• Chưa xếp giường: ${focusedZone.unbeddedCount}`,
      `• Tạm trú đã ĐK: ${focusedZone.tamTruRegistered}/${focusedZone.activeWorkers} (${focusedZone.tamTruPct}%) · Quá hạn: ${focusedZone.tamTruOverdue}`,
      `• Bảo trì mở: ${focusedZone.openTickets} (Khẩn: ${focusedZone.urgentTickets})`,
      `• Phòng chỉ ở 1 người: ${focusedZone.singleOccupantRooms}`,
    ].join('\n');
  }

  const lines = [
    `📊 TỔNG HỢP VẬN HÀNH TOÀN HỆ THỐNG (${totals.zoneCount} KHU KTX)`,
    `🕒 Cập nhật: ${vnDate}`,
    `────────────────────`,
    `• Quy mô: ${totals.blockCount} dãy · ${totals.accommodationRooms} phòng ở (${totals.lockedRooms} khóa)`,
    `• Quân số: ${totals.activeWorkers}/${totals.totalCapacity} giường (${totals.occupancyPct}%) — Trống ${totals.vacantBeds}`,
    `• Giới tính: Nam ${totals.maleCount} | Nữ ${totals.femaleCount} | Chưa giường: ${totals.unbeddedCount}`,
    `• Tạm trú: ${totals.tamTruRegistered}/${totals.activeWorkers} (${totals.tamTruPct}%) · Quá hạn: ${totals.tamTruOverdue}`,
    `• Sự cố bảo trì mở: ${totals.openTickets} (Khẩn: ${totals.urgentTickets})`,
    `────────────────────`,
    `CHI TIẾT TỪNG KHU:`,
  ];
  zoneRows.forEach(z => {
    lines.push(
      `▸ [${z.code}] ${z.ktxName}: ${z.activeWorkers}/${z.totalCapacity} (${z.occupancyPct}%) · Trống ${z.vacantBeds} · Tạm trú ${z.tamTruPct}% · Sự cố ${z.openTickets}`
    );
  });
  return lines.join('\n');
}

export function exportMultiZoneAnalyticsExcel(
  totals: ConsolidatedZoneTotals,
  zoneRows: ZoneSummaryRow[],
  detailsByKey: Map<string, PerZoneAnalyticsDetail>
): boolean {
  const sheets: ExcelSheetInput[] = [
    {
      name: zoneRows.length === 1 ? 'Tong_hop_khu' : 'Tong_hop_toan_he',
      data: [
        {
          'Chỉ tiêu': 'Số khu KTX đang vận hành',
          'Giá trị': totals.zoneCount,
        },
        { 'Chỉ tiêu': 'Tổng số dãy', 'Giá trị': totals.blockCount },
        { 'Chỉ tiêu': 'Tổng số phòng ở', 'Giá trị': totals.accommodationRooms },
        { 'Chỉ tiêu': 'Số phòng chức năng', 'Giá trị': totals.functionalRooms },
        { 'Chỉ tiêu': 'Số phòng đang khóa', 'Giá trị': totals.lockedRooms },
        { 'Chỉ tiêu': 'Tổng sức chứa (giường)', 'Giá trị': totals.totalCapacity },
        { 'Chỉ tiêu': 'Công nhân đang lưu trú', 'Giá trị': totals.activeWorkers },
        { 'Chỉ tiêu': 'Số giường trống', 'Giá trị': totals.vacantBeds },
        { 'Chỉ tiêu': 'Tỷ lệ lấp đầy (%)', 'Giá trị': `${totals.occupancyPct}%` },
        { 'Chỉ tiêu': 'Nam / Nữ', 'Giá trị': `${totals.maleCount} / ${totals.femaleCount}` },
        { 'Chỉ tiêu': 'Chưa xếp giường', 'Giá trị': totals.unbeddedCount },
        { 'Chỉ tiêu': 'Tạm trú đã đăng ký', 'Giá trị': `${totals.tamTruRegistered} (${totals.tamTruPct}%)` },
        { 'Chỉ tiêu': 'Chưa đăng ký tạm trú', 'Giá trị': totals.tamTruUnregistered },
        { 'Chỉ tiêu': 'Tạm trú quá hạn', 'Giá trị': totals.tamTruOverdue },
        { 'Chỉ tiêu': 'Phiếu bảo trì đang mở (Khẩn)', 'Giá trị': `${totals.openTickets} (${totals.urgentTickets})` },
        { 'Chỉ tiêu': 'Phòng ở đơn lẻ (1 người)', 'Giá trị': totals.singleOccupantRooms },
      ],
    },
    {
      name: 'So_sanh_tung_khu',
      data: [
        ...zoneRows.map(z => ({
          'Mã khu': z.code,
          'Tên khu KTX': z.ktxName,
          'Số dãy': z.blockCount,
          'Phòng ở': z.accommodationRooms,
          'Phòng khóa': z.lockedRooms,
          'Sức chứa': z.totalCapacity,
          'Đang ở': z.activeWorkers,
          'Giường trống': z.vacantBeds,
          'Lấp đầy (%)': z.occupancyPct,
          'Nam': z.maleCount,
          'Nữ': z.femaleCount,
          'Chưa xếp giường': z.unbeddedCount,
          'Đã tạm trú': z.tamTruRegistered,
          'Tỷ lệ tạm trú (%)': z.tamTruPct,
          'Tạm trú quá hạn': z.tamTruOverdue,
          'Bảo trì mở': z.openTickets,
          'Bảo trì khẩn': z.urgentTickets,
          'Phòng 1 người': z.singleOccupantRooms,
        })),
        {
          'Mã khu': 'TỔNG',
          'Tên khu KTX': zoneRows.length === 1 ? zoneRows[0].ktxName : 'TOÀN HỆ THỐNG',
          'Số dãy': totals.blockCount,
          'Phòng ở': totals.accommodationRooms,
          'Phòng khóa': totals.lockedRooms,
          'Sức chứa': totals.totalCapacity,
          'Đang ở': totals.activeWorkers,
          'Giường trống': totals.vacantBeds,
          'Lấp đầy (%)': totals.occupancyPct,
          'Nam': totals.maleCount,
          'Nữ': totals.femaleCount,
          'Chưa xếp giường': totals.unbeddedCount,
          'Đã tạm trú': totals.tamTruRegistered,
          'Tỷ lệ tạm trú (%)': totals.tamTruPct,
          'Tạm trú quá hạn': totals.tamTruOverdue,
          'Bảo trì mở': totals.openTickets,
          'Bảo trì khẩn': totals.urgentTickets,
          'Phòng 1 người': totals.singleOccupantRooms,
        },
      ],
    },
  ];

  // Include every visible zone, even when there are more than twelve.
  zoneRows.forEach(z => {
    const detail = detailsByKey.get(z.ktxKey);
    if (!detail) return;
    sheets.push({
      name: `Khu_${z.code}`,
      data: detail.rooms.map(r => ({
        'Khu KTX': z.ktxName,
        'Dãy': r.day,
        'Phòng': r.room,
        'Sức chứa': r.capacity,
        'Đang ở': r.activeWorkers,
        'Trống': r.vacantBeds,
        'Lấp đầy (%)': r.occupancyPct,
        'Nam': r.maleCount,
        'Nữ': r.femaleCount,
        'Trạng thái khóa': r.locked ? 'Đang khóa' : 'Mở',
        'Sự cố mở': r.openTickets,
      })),
    });
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  return exportMultiSheetExcel(sheets, `ThongKe_${zoneRows.length===1 ? zoneRows[0].code : "DaKhu"}_${dateTag}.xlsx`);
}
