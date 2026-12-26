import { normalizeRoomLabel } from "./facilityCapacity";

type Unit = {
  ktx?: string;
  day?: string;
  phong_khu_vuc?: string;
  room_type?: string;
  is_visible?: boolean;
  giuong?: number;
};
function normKtxKey(raw?: string | null): string {
  return String(raw || "")
    .normalize("NFC")
    .replace(/[\s\-_.]+/g, "")
    .toLowerCase();
}

function normDayKey(raw?: string | null): string {
  let cleaned = String(raw || "").normalize("NFC").trim();
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/^(?:dãy|day|khu|block|d[.\s]*)\s*/i, "").trim();
  }
  if (/^\d+$/.test(cleaned)) return String(parseInt(cleaned, 10));
  return cleaned.toLowerCase();
}

export function inventory<T extends Unit>(rows: readonly T[]) {
  const rooms = new Map<string, T>();
  const duplicates = new Set<string>();
  const excluded: T[] = [];
  for (const row of rows) {
    if (
      row.is_visible === false ||
      (row.room_type || "accommodation") !== "accommodation"
    )
      continue;
    const [site, block, name] = [row.ktx, row.day, row.phong_khu_vuc].map(
      (v) => v?.trim().normalize("NFC") || "",
    );
    const room = normalizeRoomLabel(name);
    if (
      !site ||
      !block ||
      !room ||
      [site, block, name].some((v) => /^(tổng|tong)(\s|$)/i.test(v)) ||
      /^\d+\s*phòng$/i.test(name)
    ) {
      excluded.push(row);
      continue;
    }
    const key = [normKtxKey(site), normDayKey(block), room].join(" · ");
    if (rooms.has(key)) duplicates.add(key);
    // Match the capacity map's last record, without adding duplicate places.
    rooms.set(key, row);
  }
  return {
    rows: Array.from(rooms.values()),
    duplicates: Array.from(duplicates),
    excluded,
  };
}

export interface ArrivalRoom {
  key: string;
  ready: number;
  occupied: number;
  gender: 'male' | 'female' | 'auto';
  units: string[];
}

// Only verified, operational rooms are passed here. No reservations or writes.
export function planArrival(rooms: ArrivalRoom[], size: number, gender: 'male' | 'female', unit: string) {
  if (!Number.isSafeInteger(size) || size < 1) return null;
  const wanted = unit.trim().normalize('NFC').toLowerCase();
  const rank = (r: ArrivalRoom) => wanted && r.units.some(u => u.trim().normalize('NFC').toLowerCase() === wanted)
    ? 2 : r.occupied ? 1 : 0;
  const candidates = rooms.filter(r => r.ready > 0 && (r.gender === gender || r.gender === 'auto'))
    .sort((a,b) => rank(b)-rank(a) || b.ready-a.ready || a.key.localeCompare(b.key,'vi',{numeric:true}));
  let remaining = size;
  const allocations = [];
  for (const room of candidates) {
    if (!remaining) break;
    const places = Math.min(remaining,room.ready);
    allocations.push({key:room.key,places});
    remaining -= places;
  }
  return {allocations,remaining};
}
