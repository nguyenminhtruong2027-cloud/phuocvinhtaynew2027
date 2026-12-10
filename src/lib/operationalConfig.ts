'use client';

import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';

export interface OperationalPolicy {
  /** Số ngày lưu trú chưa đăng ký tạm trú bị tính là QUÁ HẠN (mặc định: 3 ngày) */
  tamTruOverdueDays: number;
  /** Số ngày sắp chạm hạn tạm trú để cảnh báo sớm (mặc định: 2 ngày) */
  tamTruWarnDays: number;
  /** Thời hạn tự bào chữa / giải trình biên bản kỷ luật (theo Quy định NBC N2-STT17: 10 ngày) */
  defenseDeadlineDays: number;
  /** Số đêm vắng không phép liên tiếp kích hoạt cảnh báo nguy cơ bỏ KTX (mặc định: 3 đêm) */
  absenceAlertNights: number;
  /** Giờ giới nghiêm cổng KTX (0–23, mặc định: 22h) */
  curfewHour: number;
  /** Ngưỡng số phiếu bảo trì lặp lại trong 30 ngày ở cùng 1 phòng để cảnh báo xuống cấp (mặc định: 3) */
  repeatMaintenanceThreshold: number;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_OPERATIONAL_POLICY: OperationalPolicy = {
  tamTruOverdueDays: 3,
  tamTruWarnDays: 2,
  defenseDeadlineDays: 10,
  absenceAlertNights: 3,
  curfewHour: 22,
  repeatMaintenanceThreshold: 3,
};

const SETTING_KEY = 'operational_policy_v1';
const LOCAL_KEY = 'ktx_operational_policy_v1';
export const OPERATIONAL_POLICY_UPDATED_EVENT = 'ktx_operational_policy_updated';

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizeOperationalPolicy(raw?: Partial<OperationalPolicy> | null): OperationalPolicy {
  const tamTruOverdueDays = clampInt(raw?.tamTruOverdueDays, 1, 30, DEFAULT_OPERATIONAL_POLICY.tamTruOverdueDays);
  const rawWarn = clampInt(raw?.tamTruWarnDays, 1, 29, Math.max(1, tamTruOverdueDays - 1));
  const tamTruWarnDays = Math.min(rawWarn, Math.max(1, tamTruOverdueDays - 1));
  return {
    tamTruOverdueDays,
    tamTruWarnDays,
    defenseDeadlineDays: clampInt(raw?.defenseDeadlineDays, 3, 30, DEFAULT_OPERATIONAL_POLICY.defenseDeadlineDays),
    absenceAlertNights: clampInt(raw?.absenceAlertNights, 2, 14, DEFAULT_OPERATIONAL_POLICY.absenceAlertNights),
    curfewHour: clampInt(raw?.curfewHour, 18, 23, DEFAULT_OPERATIONAL_POLICY.curfewHour),
    repeatMaintenanceThreshold: clampInt(
      raw?.repeatMaintenanceThreshold,
      2,
      10,
      DEFAULT_OPERATIONAL_POLICY.repeatMaintenanceThreshold
    ),
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
    updatedBy: typeof raw?.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export function loadOperationalPolicy(): OperationalPolicy {
  if (typeof window === 'undefined') return DEFAULT_OPERATIONAL_POLICY;
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return DEFAULT_OPERATIONAL_POLICY;
    const parsed = JSON.parse(raw) as Partial<OperationalPolicy>;
    return sanitizeOperationalPolicy(parsed);
  } catch {
    return DEFAULT_OPERATIONAL_POLICY;
  }
}

function writeLocalPolicy(policy: OperationalPolicy) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(policy));
    window.dispatchEvent(new CustomEvent(OPERATIONAL_POLICY_UPDATED_EVENT, { detail: policy }));
  } catch {
    // non-blocking
  }
}

export async function fetchOperationalPolicy(forceRefresh = false): Promise<OperationalPolicy> {
  const local = loadOperationalPolicy();
  try {
    const res = await fetchSystemSetting<Partial<OperationalPolicy>>(SETTING_KEY, undefined, forceRefresh);
    if (res.found && res.value && typeof res.value === 'object') {
      const clean = sanitizeOperationalPolicy(res.value);
      writeLocalPolicy(clean);
      return clean;
    }
  } catch {
    // fallback to local
  }
  return local;
}

export async function saveOperationalPolicy(
  patch: Partial<OperationalPolicy>,
  actorName?: string
): Promise<OperationalPolicy> {
  const current = loadOperationalPolicy();
  const next = sanitizeOperationalPolicy({
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
    updatedBy: actorName || current.updatedBy,
  });
  writeLocalPolicy(next);
  try {
    await saveSystemSetting(SETTING_KEY, next, undefined, actorName);
  } catch {
    // non-blocking cloud sync
  }
  return next;
}
