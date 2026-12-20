'use client';

import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import { getVNDateString } from '@/lib/vnDate';

// ─── Maintenance Parts & Cost Metadata (backward-compatible resolution_note encoding) ───

export interface MaintenancePartUsage {
  name: string;
  qty: number;
  unitCost: number; // VND
}

export interface ExtractedPartsMeta {
  cleanNote: string;
  parts: MaintenancePartUsage[];
  totalCost: number;
}

export const COMMON_MAINTENANCE_PARTS: Array<{ name: string; defaultCost: number }> = [
  { name: 'Bóng đèn LED tuýp 1.2m', defaultCost: 65000 },
  { name: 'Ổ cắm điện đôi', defaultCost: 45000 },
  { name: 'Công tắc điện', defaultCost: 25000 },
  { name: 'Tụ quạt treo tường', defaultCost: 20000 },
  { name: 'Quạt treo tường mới', defaultCost: 380000 },
  { name: 'Vòi nước inox', defaultCost: 95000 },
  { name: 'Ống xả lavabo / Xi phông', defaultCost: 75000 },
  { name: 'Ổ khóa tay nắm tròn', defaultCost: 140000 },
  { name: 'Nạp gas / vệ sinh điều hòa', defaultCost: 250000 },
  { name: 'CB / Aptomat chống giật', defaultCost: 185000 },
];

const PARTS_TAG_REGEX = /\n?\[\[PARTS_META:(\{[\s\S]*?\})\]\]\s*$/;

export function encodePartsIntoResolutionNote(
  rawNote: string,
  parts: MaintenancePartUsage[]
): string {
  const clean = (rawNote || '').replace(PARTS_TAG_REGEX, '').trim();
  const validParts = parts
    .filter(p => p.name.trim() && p.qty > 0)
    .map(p => ({
      name: p.name.trim(),
      qty: Math.max(1, Math.round(p.qty)),
      unitCost: Math.max(0, Math.round(p.unitCost || 0)),
    }));

  if (validParts.length === 0) return clean;
  const totalCost = validParts.reduce((s, p) => s + p.qty * p.unitCost, 0);
  const tag = `[[PARTS_META:${JSON.stringify({ parts: validParts, totalCost })}]]`;
  return clean ? `${clean}\n${tag}` : tag;
}

export function extractPartsFromResolutionNote(rawNote?: string | null): ExtractedPartsMeta {
  const text = rawNote || '';
  const match = text.match(PARTS_TAG_REGEX);
  if (!match || !match[1]) {
    return { cleanNote: text.trim(), parts: [], totalCost: 0 };
  }
  const cleanNote = text.replace(PARTS_TAG_REGEX, '').trim();
  try {
    const parsed = JSON.parse(match[1]) as { parts?: MaintenancePartUsage[]; totalCost?: number };
    const parts = Array.isArray(parsed.parts) ? parsed.parts : [];
    const totalCost =
      typeof parsed.totalCost === 'number'
        ? parsed.totalCost
        : parts.reduce((s, p) => s + (p.qty || 0) * (p.unitCost || 0), 0);
    return { cleanNote, parts, totalCost };
  } catch {
    return { cleanNote, parts: [], totalCost: 0 };
  }
}

export function formatVnd(amount: number): string {
  if (!amount || amount <= 0) return '0đ';
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

// ─── Preventive Maintenance Schedule (Bảo dưỡng định kỳ) ────────────────────

export type PreventiveCategory = 'ac_cleaning' | 'fire_safety' | 'electrical' | 'plumbing' | 'general';

export const PREVENTIVE_CATEGORY_META: Record<PreventiveCategory, { label: string; shortLabel: string }> = {
  ac_cleaning: { label: 'Vệ sinh Điều hòa / Quạt', shortLabel: 'Điều hòa' },
  fire_safety: { label: 'Kiểm định Bình chữa cháy & PCCC', shortLabel: 'PCCC' },
  electrical: { label: 'Kiểm tra Tủ điện & Aptomat', shortLabel: 'Hệ thống điện' },
  plumbing: { label: 'Vệ sinh Bồn nước / Đường ống', shortLabel: 'Cấp thoát nước' },
  general: { label: 'Bảo dưỡng CSVC chung', shortLabel: 'CSVC chung' },
};

export interface PreventiveMaintenanceTask {
  id: string;
  title: string;
  category: PreventiveCategory;
  ktx: string;
  day: string;
  location_label: string;
  interval_days: number;
  last_done_date?: string | null; // YYYY-MM-DD
  next_due_date: string; // YYYY-MM-DD
  last_done_by?: string | null;
  estimated_cost: number;
  notes?: string;
  status: 'active' | 'paused';
  updated_at: string;
}

const SETTING_KEY = 'preventive_maintenance_v1';
const LOCAL_KEY = 'ktx_preventive_maintenance_v1';
let _tableMissing: boolean | null = null;
let _tableMissingCheckedAt = 0;
const TABLE_MISSING_RETRY_MS = 60_000;

function shouldTryTable(): boolean {
  if (_tableMissing !== true) return true;
  if (Date.now() - _tableMissingCheckedAt > TABLE_MISSING_RETRY_MS) {
    _tableMissing = null;
    return true;
  }
  return false;
}

function isMissingTableErr(err?: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

export function addDaysYMD(baseYmd: string, deltaDays: number): string {
  const parts = baseYmd.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return baseYmd;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

export function getPreventiveDueStatus(task: PreventiveMaintenanceTask): {
  state: 'overdue' | 'due_soon' | 'ok';
  daysLeft: number;
  label: string;
} {
  const today = getVNDateString();
  const [ty, tm, td] = today.split('-').map(Number);
  const [ny, nm, nd] = (task.next_due_date || today).split('-').map(Number);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const dueMs = Date.UTC(ny, nm - 1, nd);
  const daysLeft = Math.round((dueMs - todayMs) / 86_400_000);

  if (daysLeft < 0) {
    return { state: 'overdue', daysLeft, label: `Quá hạn ${Math.abs(daysLeft)} ngày` };
  }
  if (daysLeft === 0) {
    return { state: 'due_soon', daysLeft: 0, label: 'Đến hạn hôm nay' };
  }
  if (daysLeft <= 7) {
    return { state: 'due_soon', daysLeft, label: `Còn ${daysLeft} ngày` };
  }
  return { state: 'ok', daysLeft, label: `Còn ${daysLeft} ngày` };
}

function readLocal(): PreventiveMaintenanceTask[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PreventiveMaintenanceTask[]) : [];
  } catch {
    return [];
  }
}

const PREVENTIVE_TASK_COLUMNS =
  'id, title, category, ktx, day, location_label, interval_days, last_done_date, next_due_date, last_done_by, estimated_cost, notes, status, updated_at';

function writeLocal(list: PreventiveMaintenanceTask[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
  } catch {}
}

export async function fetchPreventiveTasks(): Promise<PreventiveMaintenanceTask[]> {
  if (shouldTryTable()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('preventive_maintenance_schedules')
        .select(PREVENTIVE_TASK_COLUMNS)
        .order('next_due_date', { ascending: true })
        .limit(500);

      if (!error && Array.isArray(data)) {
        _tableMissing = false;
        const rows = data as PreventiveMaintenanceTask[];
        writeLocal(rows);
        return rows;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true; _tableMissingCheckedAt = Date.now();
      }
    } catch {
      // fallback
    }
  }

  try {
    const remote = await fetchSystemSetting<PreventiveMaintenanceTask[]>(SETTING_KEY);
    if (remote.found && Array.isArray(remote.value)) {
      writeLocal(remote.value);
      return remote.value;
    }
  } catch {
    // local
  }
  return readLocal();
}

export async function createPreventiveTask(
  input: Omit<PreventiveMaintenanceTask, 'id' | 'updated_at'>
): Promise<PreventiveMaintenanceTask> {
  const nowIso = new Date().toISOString();
  const draft: PreventiveMaintenanceTask = {
    ...input,
    id: `pm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    updated_at: nowIso,
  };

  if (shouldTryTable()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('preventive_maintenance_schedules')
        .insert({
          title: input.title.trim(),
          category: input.category,
          ktx: input.ktx || '',
          day: input.day || '',
          location_label: input.location_label || '',
          interval_days: Math.max(7, Math.round(input.interval_days || 30)),
          last_done_date: input.last_done_date || null,
          next_due_date: input.next_due_date,
          last_done_by: input.last_done_by || null,
          estimated_cost: Math.max(0, Math.round(input.estimated_cost || 0)),
          notes: input.notes || '',
          status: input.status || 'active',
          updated_at: nowIso,
        })
        .select(PREVENTIVE_TASK_COLUMNS)
        .single();

      if (!error && data) {
        _tableMissing = false;
        const created = data as PreventiveMaintenanceTask;
        const local = readLocal();
        writeLocal([...local.filter(t => t.id !== created.id), created]);
        return created;
      }
      if (isMissingTableErr(error)) { _tableMissing = true; _tableMissingCheckedAt = Date.now(); }
    } catch {
      // fallback
    }
  }

  const remote = await fetchSystemSetting<PreventiveMaintenanceTask[]>(SETTING_KEY).catch(() => ({
    found: false,
    value: null,
  }));
  const existing = (remote.found && Array.isArray(remote.value) ? remote.value : null) || readLocal();
  const next = [...existing, draft];
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return draft;
}

export async function completePreventiveTask(
  task: PreventiveMaintenanceTask,
  actorName: string,
  actualCost?: number,
  completionNote?: string
): Promise<PreventiveMaintenanceTask> {
  const today = getVNDateString();
  const nextDue = addDaysYMD(today, Math.max(7, task.interval_days || 30));
  const nowIso = new Date().toISOString();
  const nextCost =
    typeof actualCost === 'number' && Number.isFinite(actualCost) && actualCost >= 0
      ? Math.round(actualCost)
      : task.estimated_cost;
  const nextNote = completionNote?.trim() ? completionNote.trim() : task.notes || '';

  const updatedLocal: PreventiveMaintenanceTask = {
    ...task,
    last_done_date: today,
    next_due_date: nextDue,
    last_done_by: actorName,
    estimated_cost: nextCost,
    notes: nextNote,
    updated_at: nowIso,
  };

  if (shouldTryTable() && !task.id.startsWith('pm-')) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('preventive_maintenance_schedules')
        .update({
          last_done_date: today,
          next_due_date: nextDue,
          last_done_by: actorName,
          estimated_cost: nextCost,
          notes: nextNote,
          updated_at: nowIso,
        })
        .eq('id', task.id)
        .select(PREVENTIVE_TASK_COLUMNS)
        .single();

      if (!error && data) {
        _tableMissing = false;
        const updated = data as PreventiveMaintenanceTask;
        writeLocal(readLocal().map(t => (t.id === task.id ? updated : t)));
        return updated;
      }
      if (isMissingTableErr(error)) { _tableMissing = true; _tableMissingCheckedAt = Date.now(); }
    } catch {
      // fallback
    }
  }

  const next = readLocal().map(t => (t.id === task.id ? updatedLocal : t));
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return updatedLocal;
}

export async function deletePreventiveTask(id: string): Promise<boolean> {
  if (shouldTryTable() && !id.startsWith('pm-')) {
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from('preventive_maintenance_schedules')
        .delete()
        .eq('id', id);
      if (!error) {
        _tableMissing = false;
        writeLocal(readLocal().filter(t => t.id !== id));
        return true;
      }
      if (isMissingTableErr(error)) { _tableMissing = true; _tableMissingCheckedAt = Date.now(); }
    } catch {
      // fallback
    }
  }

  const next = readLocal().filter(t => t.id !== id);
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return true;
}

export async function seedDefaultPreventiveTemplates(
  ktx: string,
  actorName: string
): Promise<PreventiveMaintenanceTask[]> {
  const today = getVNDateString();
  const templates: Array<Omit<PreventiveMaintenanceTask, 'id' | 'updated_at'>> = [
    {
      title: 'Kiểm tra áp suất & tem kiểm định bình chữa cháy PCCC',
      category: 'fire_safety',
      ktx,
      day: 'Toàn khu',
      location_label: 'Hành lang các dãy nhà ở & Nhà ăn',
      interval_days: 30,
      last_done_date: null,
      next_due_date: addDaysYMD(today, 5),
      last_done_by: actorName,
      estimated_cost: 0,
      notes: 'Kiểm tra kim đồng hồ áp suất, chốt chì, vòi phun và tiêu lệnh PCCC.',
      status: 'active',
    },
    {
      title: 'Vệ sinh lưới lọc điều hòa & bảo dưỡng quạt công nghiệp',
      category: 'ac_cleaning',
      ktx,
      day: 'Dãy 1–3',
      location_label: 'Toàn bộ phòng lưu trú Giai đoạn 1',
      interval_days: 90,
      last_done_date: null,
      next_due_date: addDaysYMD(today, 14),
      last_done_by: actorName,
      estimated_cost: 1500000,
      notes: 'Xịt rửa dàn lạnh, thông ống thoát nước ngưng, tra dầu trục quạt.',
      status: 'active',
    },
    {
      title: 'Kiểm tra tủ điện tổng, siết cos & test Aptomat chống giật',
      category: 'electrical',
      ktx,
      day: 'Toàn khu',
      location_label: 'Tủ điện phân phối từng dãy',
      interval_days: 60,
      last_done_date: null,
      next_due_date: addDaysYMD(today, 10),
      last_done_by: actorName,
      estimated_cost: 300000,
      notes: 'Đo dòng tải giờ cao điểm 18h–21h, bấm nút Test trên RCBO.',
      status: 'active',
    },
    {
      title: 'Súc rửa bể chứa nước sinh hoạt & kiểm tra phao tự động',
      category: 'plumbing',
      ktx,
      day: 'Toàn khu',
      location_label: 'Khu bồn nước cấp sinh hoạt',
      interval_days: 90,
      last_done_date: null,
      next_due_date: addDaysYMD(today, 21),
      last_done_by: actorName,
      estimated_cost: 800000,
      notes: 'Vệ sinh cặn bẩn, kiểm tra bơm tăng áp và van khóa tổng.',
      status: 'active',
    },
  ];

  const created: PreventiveMaintenanceTask[] = [];
  for (const tpl of templates) {
    created.push(await createPreventiveTask(tpl));
  }
  return created;
}
