import { normalizeRoomLabel } from "./facilityCapacity";

type Unit = {
  ktx?: string;
  day?: string;
  phong_khu_vuc?: string;
  room_type?: string;
  is_visible?: boolean;
  giuong?: number;
};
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
    const key = [site, block, room].join(" · ");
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
