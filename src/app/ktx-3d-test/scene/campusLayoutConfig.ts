/**
 * Campus Blueprint Layout Configuration & Persistence
 * ---------------------------------------------------------------------------
 * Cấu hình mặt bằng tọa độ thực tế cho Bản đồ 3D KTX Phước Vĩnh Tây.
 *
 * - `mode: 'auto'` tự động xếp gọn các Khu KTX và Dãy nhà dựa trên dữ liệu thực.
 * - `mode: 'blueprint'` cho phép Admin chỉnh tọa độ (x, z), góc xoay, số tầng (1-3),
 *   số phòng/tầng và các công trình phụ trợ (Cổng, Nhà xe, Sân chung, Căn tin...)
 *   ngay trên giao diện trực quan, tự lưu bộ nhớ trình duyệt & đồng bộ lên Supabase.
 */

import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';

export type CampusLandmarkType = 'gate' | 'parking' | 'courtyard' | 'canteen' | 'utility';

export type BuildingRoomDirection = 'east_to_west' | 'west_to_east';

export interface BuildingBlueprintOverride {
  /** Tên KTX (VD: "KTX 1") */
  ktx: string;
  /** Tên Dãy (VD: "Dãy 1") */
  day: string;
  /** Tọa độ tâm dãy nhà theo trục X (mét) */
  x: number;
  /** Tọa độ tâm dãy nhà theo trục Z (mét) */
  z: number;
  /** Góc xoay theo trục đứng (0 = nằm ngang Đông-Tây, 90 = dọc Bắc-Nam) */
  rotationDeg?: number;
  /** Khi bật true (hoặc trong chế độ blueprint), áp dụng tọa độ X/Z/xoay trực tiếp lên bản đồ 3D */
  useCustomPos?: boolean;
  /** Chiều sắp xếp đầu dãy: 'east_to_west' (mặc định hướng cổng chính) hoặc 'west_to_east' (đảo chiều) */
  direction?: BuildingRoomDirection;
  /** Số tầng của dãy nhà (mặc định 1) */
  floors?: number;
  /** Số phòng tối đa mỗi tầng (nếu chia nhiều tầng) */
  roomsPerFloor?: number;
}

export interface FunctionalZoneBlueprintOverride {
  /** Mã định danh khu chức năng (VD: 'vincons-dining-1', 'vincons-dining-2') */
  id: string;
  /** Nhãn hiển thị gợi nhớ */
  label?: string;
  /** Tọa độ tâm X (mét) */
  x: number;
  /** Tọa độ tâm Z (mét) */
  z: number;
  /** Góc xoay trục Y (độ) */
  rotationDeg?: number;
}

export interface KtxZoneBlueprintOverride {
  ktx: string;
  /** Tâm cụm KTX (mét) */
  x: number;
  z: number;
  width?: number;
  depth?: number;
}

export interface CampusLandmarkConfig {
  id: string;
  type: CampusLandmarkType;
  label: string;
  subtext?: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  rotationDeg?: number;
}

export interface CampusBlueprintBase {
  mode: 'vincons' | 'blueprint';
  /** KTX lán trại 1 tầng cố định */
  defaultFloors: 1;
  /** Danh sách ghi đè tọa độ từng Khu KTX */
  ktxZones: KtxZoneBlueprintOverride[];
  /** Danh sách ghi đè tọa độ, góc xoay & chiều dãy cho từng Dãy nhà */
  buildings: BuildingBlueprintOverride[];
  /** Danh sách ghi đè tọa độ & góc xoay cho các khu chức năng trung tâm (Nhà ăn 1, Nhà ăn 2...) */
  functionalZones?: FunctionalZoneBlueprintOverride[];
  /** Các hạng mục hạ tầng phụ trợ (Cổng bảo vệ, Nhà xe, Sân chung...) */
  landmarks: CampusLandmarkConfig[];
}

export interface CampusBlueprintConfig extends CampusBlueprintBase {
  /** Cấu hình sa bàn 3D tách biệt theo từng Khu KTX (không ghi đè chéo giữa các khu) */
  blueprintsByZone?: Record<string, CampusBlueprintBase>;
}

export const CAMPUS_BLUEPRINT_CONFIG: CampusBlueprintConfig = {
  mode: 'vincons',
  defaultFloors: 1,
  ktxZones: [],
  buildings: [],
  functionalZones: [],
  landmarks: [],
  blueprintsByZone: {},
};

const LOCAL_STORAGE_KEY = 'ktx_3d_blueprint_config_v2';
const REMOTE_SENTINEL = {
  ktx: '__SYSTEM__',
  day_nha: '__3D_BLUEPRINT__',
  phong_so: 'config_v2',
};

function sanitizeBaseBlueprint(raw: unknown): CampusBlueprintBase {
  if (!raw || typeof raw !== 'object') {
    return {
      mode: 'vincons',
      defaultFloors: 1,
      ktxZones: [],
      buildings: [],
      functionalZones: [],
      landmarks: [],
    };
  }
  const obj = raw as Partial<CampusBlueprintBase>;
  const mode: 'vincons' | 'blueprint' = obj.mode === 'blueprint' ? 'blueprint' : 'vincons';
  const defaultFloors: 1 = 1;
  const buildings: BuildingBlueprintOverride[] = Array.isArray(obj.buildings)
    ? obj.buildings
        .filter(b => b && typeof b.ktx === 'string' && typeof b.day === 'string')
        .map(b => ({
          ktx: b.ktx.trim(),
          day: b.day.trim(),
          x: Number.isFinite(Number(b.x)) ? Number(b.x) : 0,
          z: Number.isFinite(Number(b.z)) ? Number(b.z) : 0,
          rotationDeg: Number.isFinite(Number(b.rotationDeg)) ? Number(b.rotationDeg) : 0,
          useCustomPos: typeof b.useCustomPos === 'boolean'
            ? b.useCustomPos
            : (Number.isFinite(Number(b.x)) && (Number(b.x) !== 0 || Number(b.z) !== 0 || Number(b.rotationDeg) !== 0)),
          direction: b.direction === 'west_to_east' ? 'west_to_east' : 'east_to_west',
          floors: 1,
          roomsPerFloor: undefined,
        }))
    : [];
  const functionalZones: FunctionalZoneBlueprintOverride[] = Array.isArray(obj.functionalZones)
    ? obj.functionalZones
        .filter(f => f && typeof f.id === 'string' && f.id.trim())
        .map(f => ({
          id: f.id.trim(),
          label: typeof f.label === 'string' ? f.label.trim() : undefined,
          x: Number.isFinite(Number(f.x)) ? Number(f.x) : 0,
          z: Number.isFinite(Number(f.z)) ? Number(f.z) : 0,
          rotationDeg: Number.isFinite(Number(f.rotationDeg)) ? Number(f.rotationDeg) : 0,
        }))
    : [];
  const ktxZones: KtxZoneBlueprintOverride[] = Array.isArray(obj.ktxZones)
    ? obj.ktxZones
        .filter(z => z && typeof z.ktx === 'string')
        .map(z => ({
          ktx: z.ktx.trim(),
          x: Number(z.x) || 0,
          z: Number(z.z) || 0,
          width: z.width ? Number(z.width) : undefined,
          depth: z.depth ? Number(z.depth) : undefined,
        }))
    : [];
  const validLandmarkTypes: CampusLandmarkType[] = [
    'gate',
    'parking',
    'courtyard',
    'canteen',
    'utility',
  ];
  const landmarks: CampusLandmarkConfig[] = Array.isArray(obj.landmarks)
    ? obj.landmarks
        .filter(l => l && typeof l.label === 'string')
        .map((l, i) => ({
          id: String(l.id || `lm-${i + 1}`),
          type: validLandmarkTypes.includes(l.type) ? l.type : 'utility',
          label: l.label.trim() || 'Công trình',
          subtext: typeof l.subtext === 'string' ? l.subtext.trim() : undefined,
          x: Number.isFinite(Number(l.x)) ? Number(l.x) : 0,
          z: Number.isFinite(Number(l.z)) ? Number(l.z) : 0,
          width: Math.max(1.5, Math.min(40, Number(l.width) || 4)),
          depth: Math.max(1.5, Math.min(40, Number(l.depth) || 3)),
          rotationDeg: Number.isFinite(Number(l.rotationDeg)) ? Number(l.rotationDeg) : 0,
        }))
    : [];

  return { mode, defaultFloors, ktxZones, buildings, functionalZones, landmarks };
}

export function sanitizeBlueprintConfig(raw: unknown): CampusBlueprintConfig {
  if (!raw || typeof raw !== 'object') return { ...CAMPUS_BLUEPRINT_CONFIG, blueprintsByZone: {} };
  const base = sanitizeBaseBlueprint(raw);
  const rawByZone = (raw as Partial<CampusBlueprintConfig>).blueprintsByZone;
  const blueprintsByZone: Record<string, CampusBlueprintBase> = {};
  if (rawByZone && typeof rawByZone === 'object' && !Array.isArray(rawByZone)) {
    for (const [zoneKey, zoneVal] of Object.entries(rawByZone)) {
      const trimmedKey = zoneKey.trim();
      if (!trimmedKey || !zoneVal || typeof zoneVal !== 'object') continue;
      blueprintsByZone[trimmedKey] = sanitizeBaseBlueprint(zoneVal);
    }
  }
  return { ...base, blueprintsByZone };
}

/**
 * Resolves the active 3D blueprint config for a specific KTX scope.
 * - Consolidated ('all'): returns the root blueprint config.
 * - Single KTX zone: returns its isolated entry in `blueprintsByZone[ktxScope]` if present,
 *   otherwise falls back cleanly to legacy root customizations (for Vincons) or an empty
 *   isolated parametric blueprint (for new campuses so landmarks/zones never leak across campuses).
 */
export function resolveZoneBlueprintConfig(
  rootConfig: CampusBlueprintConfig,
  ktxScope: string,
  isVinconsDefault = false
): CampusBlueprintConfig {
  const scope = (ktxScope || 'all').trim();
  if (!scope || scope.toLowerCase() === 'all') {
    return rootConfig;
  }

  const byZone = rootConfig.blueprintsByZone || {};
  const exactEntry = byZone[scope];
  if (exactEntry) {
    return { ...exactEntry };
  }
  const scopeLower = scope.toLowerCase();
  const ciMatchKey = Object.keys(byZone).find(k => k.trim().toLowerCase() === scopeLower);
  if (ciMatchKey && byZone[ciMatchKey]) {
    return { ...byZone[ciMatchKey] };
  }

  const scopedBuildings = (rootConfig.buildings || []).filter(
    b => b.ktx.trim().toLowerCase() === scopeLower
  );
  const scopedKtxZones = (rootConfig.ktxZones || []).filter(
    z => z.ktx.trim().toLowerCase() === scopeLower
  );

  if (isVinconsDefault) {
    return {
      mode: rootConfig.mode,
      defaultFloors: 1,
      ktxZones: scopedKtxZones,
      buildings: scopedBuildings,
      functionalZones: rootConfig.functionalZones || [],
      landmarks: rootConfig.landmarks || [],
    };
  }

  return {
    mode: scopedBuildings.some(b => b.useCustomPos) ? 'blueprint' : 'vincons',
    defaultFloors: 1,
    ktxZones: scopedKtxZones,
    buildings: scopedBuildings,
    functionalZones: [],
    landmarks: [],
  };
}

/**
 * Merges edits for a single KTX zone back into the root persisted blueprint payload
 * without overwriting or mutating any other KTX campus's 3D layout.
 */
export function mergeZoneBlueprintConfig(
  rootConfig: CampusBlueprintConfig,
  ktxScope: string,
  nextZoneConfig: CampusBlueprintConfig
): CampusBlueprintConfig {
  const scope = (ktxScope || 'all').trim();
  const cleanZone = sanitizeBaseBlueprint(nextZoneConfig);
  const existingByZone = { ...(rootConfig.blueprintsByZone || {}) };

  if (!scope || scope.toLowerCase() === 'all') {
    return {
      ...cleanZone,
      blueprintsByZone: existingByZone,
    };
  }

  // Remove any case-variant duplicate key before writing canonical scope key
  const scopeLower = scope.toLowerCase();
  for (const key of Object.keys(existingByZone)) {
    if (key.trim().toLowerCase() === scopeLower && key !== scope) {
      delete existingByZone[key];
    }
  }
  existingByZone[scope] = cleanZone;

  return {
    ...rootConfig,
    blueprintsByZone: existingByZone,
  };
}

export function loadLocalBlueprintConfig(): CampusBlueprintConfig {
  if (typeof window === 'undefined') return { ...CAMPUS_BLUEPRINT_CONFIG };
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return { ...CAMPUS_BLUEPRINT_CONFIG };
    return sanitizeBlueprintConfig(JSON.parse(raw));
  } catch {
    return { ...CAMPUS_BLUEPRINT_CONFIG };
  }
}

export function saveLocalBlueprintConfig(cfg: CampusBlueprintConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota errors
  }
}

/**
 * Loads authoritative 3D blueprint config from `public.system_settings` (key `campus_layout_v1`),
 * transparently falling back to legacy `room_units` sentinel row and localStorage.
 */
export async function fetchCampusBlueprintConfig(): Promise<CampusBlueprintConfig> {
  const local = loadLocalBlueprintConfig();
  try {
    const res = await fetchSystemSetting<CampusBlueprintConfig>('campus_layout_v1', REMOTE_SENTINEL);
    if (res.found && res.value && typeof res.value === 'object') {
      const parsed = sanitizeBlueprintConfig(res.value);
      saveLocalBlueprintConfig(parsed);
      return parsed;
    }
  } catch {
    // fallback to local
  }
  return local;
}

/**
 * Saves 3D blueprint config locally and persists remotely to `public.system_settings`
 * (with automatic fallback to legacy `room_units` sentinel if `system_settings` is not yet migrated).
 */
export async function saveCampusBlueprintConfig(
  cfg: CampusBlueprintConfig
): Promise<{ savedRemote: boolean }> {
  const clean = sanitizeBlueprintConfig(cfg);
  saveLocalBlueprintConfig(clean);
  try {
    const res = await saveSystemSetting('campus_layout_v1', clean, REMOTE_SENTINEL);
    return { savedRemote: res.saved };
  } catch {
    return { savedRemote: false };
  }
}

export function findBuildingBlueprint(
  config: CampusBlueprintConfig,
  ktx: string,
  day: string
): BuildingBlueprintOverride | undefined {
  const kNorm = ktx.trim().toLowerCase();
  const dNorm = day.trim().toLowerCase();
  return config.buildings.find(
    b => b.ktx.trim().toLowerCase() === kNorm && b.day.trim().toLowerCase() === dNorm
  );
}

export function findFunctionalZoneBlueprint(
  config: CampusBlueprintConfig,
  id: string
): FunctionalZoneBlueprintOverride | undefined {
  const norm = id.trim().toLowerCase();
  return (config.functionalZones || []).find(f => f.id.trim().toLowerCase() === norm);
}
