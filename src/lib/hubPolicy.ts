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
export function hubVisibility(
  zones: HubZone[],
  preview: string[],
  options?: { loading?: boolean; catalogLoaded?: boolean },
) {
  const index = hubIndex(zones);
  const canonical = (name?: string | null) => hubKey(index.get(hubKey(name))?.name || name);
  const blocked = new Set(preview.map(canonical));
  const waitCatalog = options?.loading === true && options?.catalogLoaded === false;
  const visible = (name?: string | null) => {
    const zone = index.get(hubKey(name));
    if (!zone && waitCatalog) return false;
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

export type ZoneValidationCandidate = {
  id?: string;
  name: string;
  code?: string;
  aliases?: string[];
};

export function validateKtxZoneInput(
  candidate: ZoneValidationCandidate,
  existingZones: ZoneValidationCandidate[],
): string[] {
  const errors: string[] = [];
  const name = (candidate.name || "").trim();
  const nameKey = hubKey(name);
  const code = (candidate.code || "").trim().toUpperCase();
  const selfId = candidate.id || "";

  if (!name) {
    errors.push("Tên khu KTX không được để trống.");
    return errors;
  }
  if (name.includes(" - ") || name.includes("||")) {
    errors.push('Tên khu KTX không được chứa ký tự " - " hoặc "||" để tránh lỗi phân quyền và khóa phòng.');
  }

  const others = existingZones.filter((z) => {
    if (selfId && z.id && z.id === selfId) return false;
    return hubKey(z.name) !== nameKey;
  });

  if (code) {
    const dupCode = others.find((z) => (z.code || "").trim().toUpperCase() === code);
    if (dupCode) {
      errors.push(`Mã viết tắt "${code}" đang trùng với khu "${dupCode.name}".`);
    }
  }

  const selfAliases = (candidate.aliases || [])
    .map((a) => a.trim())
    .filter(Boolean);

  for (const other of others) {
    const otherNameKey = hubKey(other.name);
    if (otherNameKey === nameKey) continue;
    const otherAliasKeys = new Set((other.aliases || []).map(hubKey).filter(Boolean));
    if (otherAliasKeys.has(nameKey)) {
      errors.push(`Tên khu "${name}" đang trùng với tên QR cũ (alias) của khu "${other.name}".`);
    }
    for (const alias of selfAliases) {
      const aKey = hubKey(alias);
      if (aKey === otherNameKey) {
        errors.push(`Alias "${alias}" trùng với tên chính thức của khu "${other.name}".`);
      } else if (otherAliasKeys.has(aKey)) {
        errors.push(`Alias "${alias}" đang được dùng bởi khu "${other.name}".`);
      }
    }
  }

  return errors;
}

export function rewriteRoomKeyForKtx(roomKey: string, oldKtx: string, newKtx: string): string {
  const key = String(roomKey || "");
  const sep = key.indexOf("||");
  if (sep <= 0) return key;
  const prefix = key.slice(0, sep);
  if (hubKey(prefix) !== hubKey(oldKtx)) return key;
  return `${newKtx.trim()}||${key.slice(sep + 2)}`;
}

export type ZoneCapacitySnapshot = {
  name: string;
  code: string;
  status: string;
  capacity: number;
  activeWorkers: number;
  vacant: number;
  fillPct: number;
};

export type ZoneBalanceSuggestion = {
  source: ZoneCapacitySnapshot;
  targets: ZoneCapacitySnapshot[];
  recommendedTransfer: number;
};

export function buildZoneBalanceSuggestions(
  zones: ZoneCapacitySnapshot[],
  overloadThresholdPct = 85,
): ZoneBalanceSuggestion[] {
  const active = zones.filter((z) => z.status === "active" && z.capacity > 0);
  const overloaded = active
    .filter((z) => z.fillPct >= overloadThresholdPct)
    .sort((a, b) => b.fillPct - a.fillPct);

  return overloaded
    .map((source) => {
      const targetCap = Math.floor((source.capacity * overloadThresholdPct) / 100);
      const recommendedTransfer = Math.max(1, source.activeWorkers - targetCap);
      const targets = active
        .filter(
          (z) =>
            hubKey(z.name) !== hubKey(source.name) &&
            z.fillPct < overloadThresholdPct - 10 &&
            z.vacant > 0,
        )
        .sort((a, b) => b.vacant - a.vacant || a.fillPct - b.fillPct)
        .slice(0, 3);
      return { source, targets, recommendedTransfer };
    })
    .filter((item) => item.targets.length > 0);
}

