type Person = {
  id: string;
  hoVaTen?: string;
  maNV?: string;
  cccd?: string;
  donVi?: string;
  ktx?: string;
  day?: string;
  phongSo?: string;
  giuong?: string;
  ngayRaKTX?: string;
  soDienThoai?: string;
};
const clean = (v?: string) =>
  String(v ?? "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
export const addressOf = (p: Person) =>
  [p.ktx, p.day, p.phongSo, p.giuong].map(clean).join(" / ");
export function reviewImport<T extends Person>(rows: T[], current: T[]) {
  const byId = new Map(current.map((p) => [p.id, p]));
  const ids = new Set<string>(),
    docs = new Map<string, string>(),
    slots = new Map<string, string>();
  const errors: string[] = [];
  let updates = 0,
    preserved = 0;
  function register(p: T, index: number) {
    if (p.ngayRaKTX) return;
    const doc = clean(p.cccd).replace(/\s/g, "");
    const slot = p.giuong && p.phongSo && p.day && p.ktx ? addressOf(p) : "";
    for (const [map, key, label] of [
      [docs, /^\d{9}$|^\d{12}$/.test(doc) ? doc : "", "CCCD/CMND"],
      [slots, slot, "giường"],
    ] as const) {
      if (!key) continue;
      if (index && map.has(key) && map.get(key) !== p.id)
        errors.push("Dòng dữ liệu " + index + " trùng " + label);
      map.set(key, p.id);
    }
  }
  current.forEach((p) => register(p, 0));
  const checked = rows.map((p, i) => {
    if (p.id && ids.has(p.id)) errors.push("Lặp hồ sơ tại dòng " + (i + 1));
    if (p.id) ids.add(p.id);
    const old = byId.get(p.id);
    const next = { ...p };
    if (old) {
      updates++;
      for (const k of Object.keys(old) as (keyof T)[]) {
        if (
          (next[k] == null || String(next[k]).trim() === "") &&
          old[k] != null &&
          String(old[k]).trim() !== ""
        ) {
          next[k] = old[k];
          preserved++;
        }
      }
      if (
        addressOf(next) !== addressOf(old) ||
        clean(old.ngayRaKTX) !== clean(next.ngayRaKTX)
      )
        errors.push(
          "Dòng " +
            (i + 1) +
            " thay đổi lưu trú. Dùng điều chuyển hoặc trả giường.",
        );
    }
    if (!clean(next.hoVaTen)) errors.push("Thiếu họ tên tại dòng " + (i + 1));
    if (next.giuong && (!next.phongSo || !next.ktx || !next.day))
      errors.push("Thiếu vị trí tại dòng " + (i + 1));
    register(next, i + 1);
    return next;
  });
  return { checked, errors, updates, preserved };
}
export function bedState(
  b: {
    status: string;
    worker_id?: string | null;
    ma_nv?: string | null;
    ho_va_ten?: string | null;
  },
  reserved: boolean,
  locked: boolean,
) {
  if (b.status === "occupied") return "occupied";
  if (b.status === "maintenance") return "maintenance";
  if (b.status !== "empty" || b.worker_id || b.ma_nv || b.ho_va_ten)
    return "conflict";
  if (locked) return "locked";
  return reserved ? "reserved" : "ready";
}
export function assertSameOccupant(
  expected: string,
  bedId: string | null,
  personId: string | undefined,
  locationMatches: boolean,
) {
  if (
    !expected ||
    bedId !== expected ||
    personId !== expected ||
    !locationMatches
  )
    throw new Error(
      "Hồ sơ và giường không khớp. Tải lại và kiểm tra trước khi trả giường.",
    );
}
export function forecastBeds(
  ready: number,
  incoming: number,
  released: number,
) {
  const shortage = Math.max(0, incoming - ready);
  return {
    shortage,
    remaining: Math.max(0, ready - incoming),
    conditional: Math.max(0, shortage - released),
  };
}
