export type BaseUserRole = import('./ktxV5').Position | 'technician';

/**
 * 12 Granular Operational Capabilities (Hybrid RBAC).
 * Each user inherits defaults from their base role (`super_admin` | `admin` | `staff` | `technician`),
 * and explicit boolean overrides in `profiles.permissions` enable versatile multi-purpose accounts
 * without breaking any legacy account or existing role check.
 */
export type CapabilityKey =
  | 'workers_write'
  | 'workers_bulk_ops'
  | 'rooms_assign'
  | 'qr_approve'
  | 'tam_tru_export'
  | 'maintenance_operate'
  | 'security_discipline'
  | 'blacklist_manage'
  | 'proposals_approve'
  | 'reports_export'
  | 'audit_view'
  | 'accounts_manage';

export type UserPermissionsMap = Partial<Record<CapabilityKey, boolean>>;

export interface CapabilityDefinition {
  key: CapabilityKey;
  label: string;
  shortLabel: string;
  description: string;
  group: 'Nhân sự & Phòng' | 'Vận hành & An ninh' | 'Báo cáo & Quản trị';
  /** Only super_admin / admin can grant sensitive capabilities */
  adminOnlyGrant?: boolean;
}

export const CAPABILITY_DEFINITIONS: CapabilityDefinition[] = [
  {
    key: 'workers_write',
    label: 'Thêm / Sửa / Trả phòng công nhân',
    shortLabel: 'Sửa hồ sơ CN',
    description: 'Thêm mới, cập nhật hồ sơ, chuyển phòng và làm thủ tục rời KTX trong phạm vi được giao.',
    group: 'Nhân sự & Phòng',
  },
  {
    key: 'workers_bulk_ops',
    label: 'Thao tác hàng loạt & Import Excel',
    shortLabel: 'Xử lý hàng loạt',
    description: 'Import danh sách công nhân, cập nhật tạm trú hàng loạt, chuẩn hóa địa chỉ và xóa nhiều dòng.',
    group: 'Nhân sự & Phòng',
  },
  {
    key: 'rooms_assign',
    label: 'Xếp phòng, đổi giường & giữ chỗ',
    shortLabel: 'Xếp phòng/giường',
    description: 'Xếp giường trên mặt bằng phòng, xếp hàng loạt thông minh, khóa phòng và đặt giữ chỗ.',
    group: 'Nhân sự & Phòng',
  },
  {
    key: 'qr_approve',
    label: 'Duyệt đơn QR Vào / Ra KTX',
    shortLabel: 'Duyệt QR',
    description: 'Xác nhận hồ sơ công nhân tự đăng ký qua mã QR hoặc gửi yêu cầu trả phòng QR.',
    group: 'Nhân sự & Phòng',
  },
  {
    key: 'tam_tru_export',
    label: 'Khai báo & xuất hồ sơ Tạm trú',
    shortLabel: 'Hồ sơ Tạm trú',
    description: 'Đánh dấu trạng thái tạm trú, xuất mẫu CT01/Excel nộp công an và theo dõi quá hạn.',
    group: 'Nhân sự & Phòng',
  },
  {
    key: 'maintenance_operate',
    label: 'Xử lý phiếu Kỹ thuật & Bảo trì',
    shortLabel: 'Bảo trì CSVC',
    description: 'Tiếp nhận, cập nhật tiến độ, hoàn tất phiếu bảo trì cơ sở vật chất và bảo trì giường.',
    group: 'Vận hành & An ninh',
  },
  {
    key: 'security_discipline',
    label: 'An ninh, Cổng gác & Biên bản Kỷ luật',
    shortLabel: 'An ninh & Kỷ luật',
    description: 'Lập biên bản vi phạm, theo dõi hạn giải trình 24h, ghi sổ trực ca và kiểm soát cổng.',
    group: 'Vận hành & An ninh',
  },
  {
    key: 'blacklist_manage',
    label: 'Quản lý Danh sách Đen (Blacklist)',
    shortLabel: 'Blacklist',
    description: 'Thêm mới, gỡ bỏ hoặc ghi đè cảnh báo Danh sách đen cấm tái nhập KTX.',
    group: 'Vận hành & An ninh',
    adminOnlyGrant: true,
  },
  {
    key: 'proposals_approve',
    label: 'Duyệt đề xuất chuyển phòng liên dãy',
    shortLabel: 'Duyệt đề xuất',
    description: 'Phê duyệt hoặc từ chối phiếu đề xuất điều chuyển công nhân giữa các dãy / cụm KTX.',
    group: 'Vận hành & An ninh',
  },
  {
    key: 'reports_export',
    label: 'Xem Báo cáo & Xuất Excel / A4',
    shortLabel: 'Báo cáo & Xuất file',
    description: 'Truy cập báo cáo biến động, in bản tin giao ban A4/Zalo và xuất dữ liệu Excel.',
    group: 'Báo cáo & Quản trị',
  },
  {
    key: 'audit_view',
    label: 'Xem Nhật ký hệ thống (Audit Log)',
    shortLabel: 'Nhật ký hệ thống',
    description: 'Tra cứu toàn bộ dấu vết thao tác thêm, sửa, xóa và đối soát lịch sử biến động.',
    group: 'Báo cáo & Quản trị',
  },
  {
    key: 'accounts_manage',
    label: 'Quản trị tài khoản & Cấu hình KTX',
    shortLabel: 'Quản trị hệ thống',
    description: 'Tạo/sửa tài khoản nhân sự, phân quyền khu vực, cấu hình quy chuẩn vận hành và sao lưu.',
    group: 'Báo cáo & Quản trị',
    adminOnlyGrant: true,
  },
];

export const ROLE_DEFAULT_CAPABILITIES: Record<BaseUserRole, Record<CapabilityKey, boolean>> = {
  super_admin: {
    workers_write: true,
    workers_bulk_ops: true,
    rooms_assign: true,
    qr_approve: true,
    tam_tru_export: true,
    maintenance_operate: true,
    security_discipline: true,
    blacklist_manage: true,
    proposals_approve: true,
    reports_export: true,
    audit_view: true,
    accounts_manage: true,
  },
  admin: {
    workers_write: true,
    workers_bulk_ops: true,
    rooms_assign: true,
    qr_approve: true,
    tam_tru_export: true,
    maintenance_operate: true,
    security_discipline: true,
    blacklist_manage: true,
    proposals_approve: true,
    reports_export: true,
    audit_view: true,
    accounts_manage: true,
  },
  coordinator: {workers_write:true,workers_bulk_ops:true,rooms_assign:true,qr_approve:true,tam_tru_export:true,maintenance_operate:true,security_discipline:true,blacklist_manage:true,proposals_approve:true,reports_export:true,audit_view:false,accounts_manage:true},
  medical: {workers_write:false,workers_bulk_ops:false,rooms_assign:false,qr_approve:false,tam_tru_export:false,maintenance_operate:false,security_discipline:false,blacklist_manage:false,proposals_approve:false,reports_export:false,audit_view:false,accounts_manage:false},
  staff: {
    workers_write: true,
    workers_bulk_ops: false,
    rooms_assign: true,
    qr_approve: true,
    tam_tru_export: true,
    maintenance_operate: true,
    security_discipline: true,
    blacklist_manage: false,
    proposals_approve: false,
    reports_export: true,
    audit_view: false,
    accounts_manage: false,
  },
  technician: {
    workers_write: false,
    workers_bulk_ops: false,
    rooms_assign: false,
    qr_approve: false,
    tam_tru_export: false,
    maintenance_operate: true,
    security_discipline: false,
    blacklist_manage: false,
    proposals_approve: false,
    reports_export: false,
    audit_view: false,
    accounts_manage: false,
  },
};

export interface RolePresetTemplate {
  id: string;
  label: string;
  description: string;
  recommendedBaseRole: BaseUserRole;
  permissions: UserPermissionsMap;
}

export const ROLE_PRESET_TEMPLATES: RolePresetTemplate[] = [
  {
    id: 'standard_staff',
    label: 'Chuyên viên quản lý',
    description: 'Quản lý công nhân, bảo trì, xếp phòng, duyệt QR, tạm trú & lập biên bản trong các dãy được giao.',
    recommendedBaseRole: 'staff',
    permissions: {},
  },
  {
    id: 'coordinator',label:'Cán bộ đầu mối · Admin cấp 2',description:'Điều phối, duyệt liên dãy và xử lý kỹ thuật.',recommendedBaseRole:'coordinator', permissions:{}
  },
  {id:'medical',label:'Nhân viên y tế',description:'Tiếp nhận và theo dõi y tế theo phạm vi.',recommendedBaseRole:'medical',permissions:{}},
  {
    id: 'security_officer',
    label: 'An ninh & Trực cổng',
    description: 'Chuyên trách lập biên bản vi phạm, trực ca, kiểm soát cổng & duyệt QR; không xóa hàng loạt.',
    recommendedBaseRole: 'staff',
    permissions: {
      workers_write: false,
      workers_bulk_ops: false,
      rooms_assign: false,
      qr_approve: true,
      tam_tru_export: false,
      maintenance_operate: false,
      security_discipline: true,
      blacklist_manage: false,
      proposals_approve: false,
      reports_export: true,
      audit_view: false,
      accounts_manage: false,
    },
  },

  {
    id: 'executive_readonly',
    label: 'Ban Lãnh đạo / Giám sát (Chỉ xem)',
    description: 'Xem toàn bộ dữ liệu, báo cáo biến động, xuất Excel/A4 & Nhật ký; khóa mọi thao tác chỉnh sửa.',
    recommendedBaseRole: 'staff',
    permissions: {
      workers_write: false,
      workers_bulk_ops: false,
      rooms_assign: false,
      qr_approve: false,
      tam_tru_export: true,
      maintenance_operate: false,
      security_discipline: false,
      blacklist_manage: false,
      proposals_approve: false,
      reports_export: true,
      audit_view: true,
      accounts_manage: false,
    },
  },
];

export function sanitizePermissionsMap(raw: unknown): UserPermissionsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const validKeys = new Set<string>(CAPABILITY_DEFINITIONS.map(c => c.key));
  const out: UserPermissionsMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (validKeys.has(k) && typeof v === 'boolean') {
      out[k as CapabilityKey] = v;
    }
  }
  return out;
}

export function resolveEffectiveCapabilities(
  role: BaseUserRole,
  overrides?: UserPermissionsMap | null
): Record<CapabilityKey, boolean> {
  if (role === 'super_admin') {
    return { ...ROLE_DEFAULT_CAPABILITIES.super_admin };
  }
  if(role==='medical')return {...ROLE_DEFAULT_CAPABILITIES.medical};
  const defaults = ROLE_DEFAULT_CAPABILITIES[role] || ROLE_DEFAULT_CAPABILITIES.medical;
  if (!overrides || Object.keys(overrides).length === 0) {
    return { ...defaults };
  }
  const merged: Record<CapabilityKey, boolean> = { ...defaults };
  for (const def of CAPABILITY_DEFINITIONS) {
    if (typeof overrides[def.key] === 'boolean') {
      merged[def.key] = overrides[def.key] as boolean;
    }
  }
  return merged;
}

export function hasCapability(
  role: BaseUserRole | null | undefined,
  overrides: UserPermissionsMap | null | undefined,
  capability: CapabilityKey
): boolean {
  if (!role || role==='medical') return false;
  if (role === 'super_admin') return true;
  if (overrides && typeof overrides[capability] === 'boolean') {
    return Boolean(overrides[capability]);
  }
  return Boolean(ROLE_DEFAULT_CAPABILITIES[role]?.[capability]);
}

export function countCustomOverrides(
  role: BaseUserRole,
  overrides?: UserPermissionsMap | null
): number {
  if (!overrides || role === 'super_admin') return 0;
  const defaults = ROLE_DEFAULT_CAPABILITIES[role] || ROLE_DEFAULT_CAPABILITIES.staff;
  let count = 0;
  for (const def of CAPABILITY_DEFINITIONS) {
    if (typeof overrides[def.key] === 'boolean' && overrides[def.key] !== defaults[def.key]) {
      count += 1;
    }
  }
  return count;
}

// ─── Cloud-Synced Per-Account Preferences ───────────────────────────────────

export interface SavedWorkerFilterView {
  id: string;
  name: string;
  filters: {
    search?: string;
    ktx?: string;
    day?: string;
    tieuDoan?: string;
    phongSo?: string;
    gioiTinh?: string;
    tamTru?: string;
    profileStatus?: string;
    bedStatus?: string;
    address2025?: string;
  };
  createdAt: number;
}

export interface CloudWorkspacePin {
  type: 'worker' | 'room' | 'unit';
  key: string;
  label: string;
  sublabel?: string;
  workerId?: string;
  ktx?: string;
  day?: string;
  room?: string;
  unitName?: string;
  updatedAt: number;
}

export interface UserCloudPreferences {
  defaultKtxScope?: string;
  themeMode?: 'midnight' | 'light' | 'executive';
  pinnedItems?: CloudWorkspacePin[];
  savedWorkerViews?: SavedWorkerFilterView[];
  workerTableCompact?: boolean;
  workerTableDensity?: 'compact' | 'comfortable';
  workerTableHiddenColumns?: string[];
  updatedAt?: string;
}

export function sanitizeUserPreferences(raw: unknown): UserCloudPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const prefs: UserCloudPreferences = {};
  if (typeof obj.defaultKtxScope === 'string') prefs.defaultKtxScope = obj.defaultKtxScope.slice(0, 120);
  if (obj.themeMode === 'midnight' || obj.themeMode === 'light' || obj.themeMode === 'executive') {
    prefs.themeMode = obj.themeMode;
  }
  if (Array.isArray(obj.pinnedItems)) {
    prefs.pinnedItems = obj.pinnedItems
      .filter(
        (x): x is CloudWorkspacePin =>
          Boolean(
            x &&
              typeof x === 'object' &&
              typeof (x as CloudWorkspacePin).key === 'string' &&
              ((x as CloudWorkspacePin).type === 'worker' ||
                (x as CloudWorkspacePin).type === 'room' ||
                (x as CloudWorkspacePin).type === 'unit')
          )
      )
      .slice(0, 6);
  }
  if (Array.isArray(obj.savedWorkerViews)) {
    prefs.savedWorkerViews = obj.savedWorkerViews
      .filter(
        (v): v is SavedWorkerFilterView =>
          Boolean(
            v &&
              typeof v === 'object' &&
              typeof (v as SavedWorkerFilterView).id === 'string' &&
              typeof (v as SavedWorkerFilterView).name === 'string'
          )
      )
      .slice(0, 12);
  }
  if (typeof obj.workerTableCompact === 'boolean') prefs.workerTableCompact = obj.workerTableCompact;
  if (obj.workerTableDensity === 'compact' || obj.workerTableDensity === 'comfortable') {
    prefs.workerTableDensity = obj.workerTableDensity;
  }
  if (Array.isArray(obj.workerTableHiddenColumns)) {
    prefs.workerTableHiddenColumns = obj.workerTableHiddenColumns
      .filter((c): c is string => typeof c === 'string')
      .slice(0, 20);
  }
  if (typeof obj.updatedAt === 'string') prefs.updatedAt = obj.updatedAt;
  return prefs;
}
