export type HubZone = { name: string; aliases?: string[]; status: string };
export type HubPref = {
  hidden: string[];
  pinned: string[];
  primary: string;
  remember: boolean;
  last: string;
  order: string[];
};
export const initialHub: HubPref = {
  hidden: [],
  pinned: [],
  primary: "",
  remember: false,
  last: "",
  order: [],
};
export function hubKey(s?: string | null) {
  return (s || "").trim().normalize("NFC").replace(/\s+/g, " ").toLowerCase();
}
export function hubIndex(zones: HubZone[]) {
  const map = new Map<string, HubZone>();
  for (const z of zones)
    for (const a of z.aliases || []) if (hubKey(a)) map.set(hubKey(a), z);
  for (const z of zones) map.set(hubKey(z.name), z);
  return map;
}
// Build once per catalog or trial change, then reuse for all live rows.
export function hubVisibility(zones: HubZone[], preview: string[]) {
  const index = hubIndex(zones);
  const canonical = (name?: string | null) => hubKey(index.get(hubKey(name))?.name || name);
  const blocked = new Set(preview.map(canonical));
  const visible = (name?: string | null) => {
    const zone = index.get(hubKey(name));
    return (!zone || zone.status === "active") && !blocked.has(hubKey(zone?.name || name));
  };
  return { index, canonical, visible };
}

export function hubOptions(
  names: string[],
  zones: HubZone[],
  pref: HubPref,
  preview: string[],
) {
  const {index, canonical, visible} = hubVisibility(zones, preview);
  const hidden = new Set(pref.hidden.map(canonical));
  const pinned = new Set(pref.pinned.map(canonical));
  const order = pref.order.map(canonical);
  const list = new Map<string, string>();
  for (const name of names) {
    const key = canonical(name),
      z = index.get(key);
    if (!key || !visible(name)) continue;
    if (!list.has(key)) list.set(key, z?.name || name);
  }
  const rank = (name: string) => {
    const i = order.indexOf(canonical(name));
    return i < 0 ? order.length : i;
  };
  const all = [...list.values()].sort(
    (a, b) =>
      Number(pinned.has(canonical(b))) - Number(pinned.has(canonical(a))) ||
      rank(a) - rank(b),
  );
  const shown = all.filter((n) => !hidden.has(canonical(n)));
  return { all, shown: shown.length ? shown : all, canonical };
}
export function hideBlocks(input: {
  residents: number;
  pending: number;
  checkouts: number;
  holds: number;
  occupied: number;
  active: number;
  primary: boolean;
  verified: boolean;
}) {
  const x = input;
  return [
    !x.verified && "Chưa xác minh đủ dữ liệu",
    x.active <= 1 && "Cần giữ ít nhất một khu hoạt động",
    x.primary && "Chọn khu mặc định khác trước",
    x.residents > 0 && x.residents + " người đang ở",
    x.occupied > 0 && x.occupied + " giường có người",
    x.pending > 0 && x.pending + " hồ sơ QR chờ duyệt",
    x.checkouts > 0 && x.checkouts + " yêu cầu trả phòng",
    x.holds > 0 && x.holds + " giường đang giữ",
  ].filter(Boolean) as string[];
}

export function liveHubOrAll(selected: string, visible: (name: string) => boolean, fallback = 'all') {
  return selected && selected !== 'all' && !visible(selected) ? fallback : selected;
}

// Historical queries use empty strings for unrestricted filters.
export function movementScope(scope: string) {
  return { ktx: scope === 'all' ? '' : scope, day: '' };
}
