'use client';
import { readPages } from './verifiedPages';

import { createClient } from '@/lib/supabase/client';
import { subscribeTableChanges } from '@/lib/realtimeHub';
import { getTodayDateVietnam, isTableMissingError } from '@/lib/dutyRoster';

export type ShiftType = 'day' | 'night';
export type HandoverStatus = 'draft' | 'pending_ack' | 'acknowledged';

export interface ShiftSnapshotMetrics {
  totalWorkers: number;
  totalCapacity: number;
  vacantBeds: number;
  todayCheckIns: number;
  todayCheckOuts: number;
  pendingQrRegistrations: number;
  pendingQrCheckouts: number;
  openMaintenanceTickets: number;
  overdueSlaTickets: number;
  missingTamTruCount: number;
  unassignedBedCount: number;
  capturedAt: string;
}

export interface ShiftChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  note?: string;
}

export interface ShiftHandoverLog {
  id: string;
  shift_date: string;
  shift_type: ShiftType;
  ktx_scope: string;
  handover_by_id: string | null;
  handover_by_name: string;
  handover_to_id: string | null;
  handover_to_name: string | null;
  status: HandoverStatus;
  snapshot_metrics: ShiftSnapshotMetrics;
  checklist: ShiftChecklistItem[];
  handover_notes: string;
  pending_tasks: string;
  incidents_summary: string;
  ack_notes: string | null;
  handed_over_at: string;
  acknowledged_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateShiftHandoverInput {
  shift_date: string;
  shift_type: ShiftType;
  ktx_scope: string;
  handover_by_id?: string | null;
  handover_by_name: string;
  handover_to_id?: string | null;
  handover_to_name?: string | null;
  status?: HandoverStatus;
  snapshot_metrics: ShiftSnapshotMetrics;
  checklist: ShiftChecklistItem[];
  handover_notes: string;
  pending_tasks: string;
  incidents_summary: string;
}

const LOCAL_STORAGE_KEY = 'ktx_shift_handover_logs_v1';

export function detectCurrentShiftVN(): { date: string; shiftType: ShiftType; label: string } {
  const date = getTodayDateVietnam();
  let hour = 8;
  try {
    const hStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      hour12: false,
    }).format(new Date());
    hour = parseInt(hStr, 10);
  } catch {
    hour = new Date().getHours();
  }
  const isDay = hour >= 7 && hour < 19;
  return {
    date,
    shiftType: isDay ? 'day' : 'night',
    label: isDay ? 'Ca ngày (07:00 – 19:00)' : 'Ca đêm (19:00 – 07:00)',
  };
}

export function getShiftLabel(shiftType: ShiftType): string {
  return shiftType === 'day' ? 'Ca ngày (07:00–19:00)' : 'Ca đêm (19:00–07:00)';
}

export function buildDefaultHandoverChecklist(): ShiftChecklistItem[] {
  return [
    { id: 'chk_headcount', label: 'Đối chiếu quân số hiện diện, vào mới & check-out trong ca', checked: false },
    { id: 'chk_qr', label: 'Rà soát & duyệt các yêu cầu QR (Đăng ký / Check-out / Báo hỏng)', checked: false },
    { id: 'chk_utilities', label: 'Kiểm tra hệ thống điện, nước, chiếu sáng hành lang & thiết bị PCCC', checked: false },
    { id: 'chk_keys', label: 'Bàn giao đủ chùm chìa khóa phòng trống, bộ đàm & sổ sách phòng trực', checked: false },
    { id: 'chk_security', label: 'Kiểm tra an ninh cổng ra vào, bãi để xe công nhân & khu vực nhà ăn', checked: false },
    { id: 'chk_pending', label: 'Đã ghi rõ các đầu việc tồn đọng cần ca sau theo dõi tiếp', checked: false },
  ];
}

function generateLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sh-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function loadLocalShiftHandovers(): ShiftHandoverLog[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ShiftHandoverLog[]) : [];
  } catch {
    return [];
  }
}

const SHIFT_HANDOVER_COLUMNS =
  'id, shift_date, shift_type, ktx_scope, handover_by_id, handover_by_name, handover_to_id, handover_to_name, status, snapshot_metrics, checklist, handover_notes, pending_tasks, incidents_summary, ack_notes, handed_over_at, acknowledged_at, created_at, updated_at';

export function saveLocalShiftHandovers(logs: ShiftHandoverLog[], notify = true) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(logs.slice(0, 30)));
    if (notify) {
      window.dispatchEvent(new CustomEvent('ktx_shift_handover_updated'));
    }
  } catch {}
}

function normalizeDbRow(row: Record<string, unknown>): ShiftHandoverLog {
  const defaultMetrics: ShiftSnapshotMetrics = {
    totalWorkers: 0,
    totalCapacity: 0,
    vacantBeds: 0,
    todayCheckIns: 0,
    todayCheckOuts: 0,
    pendingQrRegistrations: 0,
    pendingQrCheckouts: 0,
    openMaintenanceTickets: 0,
    overdueSlaTickets: 0,
    missingTamTruCount: 0,
    unassignedBedCount: 0,
    capturedAt: String(row.handed_over_at || row.created_at || new Date().toISOString()),
  };
  const m = (row.snapshot_metrics && typeof row.snapshot_metrics === 'object'
    ? { ...defaultMetrics, ...(row.snapshot_metrics as Record<string, unknown>) }
    : defaultMetrics) as ShiftSnapshotMetrics;

  const chk = Array.isArray(row.checklist)
    ? (row.checklist as ShiftChecklistItem[])
    : buildDefaultHandoverChecklist();

  return {
    id: String(row.id || ''),
    shift_date: String(row.shift_date || getTodayDateVietnam()),
    shift_type: row.shift_type === 'night' ? 'night' : 'day',
    ktx_scope: String(row.ktx_scope || 'Tất cả KTX'),
    handover_by_id: row.handover_by_id ? String(row.handover_by_id) : null,
    handover_by_name: String(row.handover_by_name || 'Cán bộ trực ban'),
    handover_to_id: row.handover_to_id ? String(row.handover_to_id) : null,
    handover_to_name: row.handover_to_name ? String(row.handover_to_name) : null,
    status:
      row.status === 'acknowledged'
        ? 'acknowledged'
        : row.status === 'draft'
          ? 'draft'
          : 'pending_ack',
    snapshot_metrics: m,
    checklist: chk,
    handover_notes: String(row.handover_notes || ''),
    pending_tasks: String(row.pending_tasks || ''),
    incidents_summary: String(row.incidents_summary || ''),
    ack_notes: row.ack_notes ? String(row.ack_notes) : null,
    handed_over_at: String(row.handed_over_at || row.created_at || new Date().toISOString()),
    acknowledged_at: row.acknowledged_at ? String(row.acknowledged_at) : null,
    created_at: String(row.created_at || new Date().toISOString()),
    updated_at: String(row.updated_at || new Date().toISOString()),
  };
}

const SHIFT_HANDOVER_COLS =
  'id, shift_date, shift_type, ktx_scope, handover_by_id, handover_by_name, handover_to_id, handover_to_name, status, snapshot_metrics, checklist, handover_notes, pending_tasks, incidents_summary, ack_notes, handed_over_at, acknowledged_at, created_at, updated_at';

const HANDOVERS_CACHE_TTL_MS = 30_000;
let _handoversCache: { limit: number; data: ShiftHandoverLog[]; isTableMissing: boolean; at: number } | null = null;
let _handoversInflight: Promise<{ data: ShiftHandoverLog[]; isTableMissing: boolean }> | null = null;
let _handoversRealtimeBound = false;

export function invalidateShiftHandoversCache(): void {
  _handoversCache = null;
}

function ensureHandoversRealtimeInvalidation(): void {
  if (_handoversRealtimeBound || typeof window === 'undefined') return;
  _handoversRealtimeBound = true;
  subscribeTableChanges('shift_handover_logs', () => {
    _handoversCache = null;
  });
  window.addEventListener('ktx_shift_handover_updated', () => {
    _handoversCache = null;
  });
}

// The queue must include older unacknowledged shifts, even outside the history window.
export async function fetchPendingHandovers(): Promise<ShiftHandoverLog[]> {
  const db = createClient();
  const rows = await readPages<Record<string, unknown>>((from, to) =>
    db.from('shift_handover_logs')
      .select(SHIFT_HANDOVER_COLS, { count: 'exact' })
      .eq('status', 'pending_ack')
      .order('shift_date').order('created_at').order('id')
      .range(from, to), 100000, row => String(row.id ?? ''));
  return rows.map(normalizeDbRow);
}

export async function fetchShiftHandovers(limit = 60, forceRefresh = false): Promise<{
  data: ShiftHandoverLog[];
  isTableMissing: boolean;
}> {
  ensureHandoversRealtimeInvalidation();
  const now = Date.now();
  if (
    !forceRefresh &&
    _handoversCache &&
    _handoversCache.limit >= limit &&
    now - _handoversCache.at < HANDOVERS_CACHE_TTL_MS
  ) {
    return {
      data: _handoversCache.data.slice(0, limit),
      isTableMissing: _handoversCache.isTableMissing,
    };
  }
  if (!forceRefresh && _handoversInflight) {
    return _handoversInflight;
  }

  _handoversInflight = (async () => {
    const local = loadLocalShiftHandovers();
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('shift_handover_logs')
        .select(SHIFT_HANDOVER_COLS)
        .order('shift_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(limit);

      if (error) {
        const missing = isTableMissingError(error.message, error.code);
        const res = { data: local, isTableMissing: missing };
        if (missing) {
          _handoversCache = { limit, ...res, at: Date.now() };
        }
        return res;
      }

      const mapped = (data || []).map(r => normalizeDbRow(r as Record<string, unknown>));
      // Do NOT dispatch ktx_shift_handover_updated on read hydration (prevents cache-busting refetch loop)
      saveLocalShiftHandovers(mapped, false);
      _handoversCache = { limit, data: mapped, isTableMissing: false, at: Date.now() };
      return { data: mapped, isTableMissing: false };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      return { data: local, isTableMissing: isTableMissingError(msg) };
    } finally {
      _handoversInflight = null;
    }
  })();

  return _handoversInflight;
}

export async function createShiftHandover(input: CreateShiftHandoverInput): Promise<{
  record: ShiftHandoverLog;
  savedRemote: boolean;
  isTableMissing: boolean;
}> {
  const nowIso = new Date().toISOString();
  const localRecord: ShiftHandoverLog = {
    id: generateLocalId(),
    shift_date: input.shift_date,
    shift_type: input.shift_type,
    ktx_scope: input.ktx_scope || 'Tất cả KTX',
    handover_by_id: input.handover_by_id ?? null,
    handover_by_name: input.handover_by_name,
    handover_to_id: input.handover_to_id ?? null,
    handover_to_name: input.handover_to_name ?? null,
    status: input.status || 'pending_ack',
    snapshot_metrics: input.snapshot_metrics,
    checklist: input.checklist,
    handover_notes: input.handover_notes,
    pending_tasks: input.pending_tasks,
    incidents_summary: input.incidents_summary,
    ack_notes: null,
    handed_over_at: nowIso,
    acknowledged_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  // Persist immediately locally
  invalidateShiftHandoversCache();
  const existing = loadLocalShiftHandovers();
  saveLocalShiftHandovers([localRecord, ...existing]);

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('shift_handover_logs')
      .insert({
        id: localRecord.id,
        shift_date: localRecord.shift_date,
        shift_type: localRecord.shift_type,
        ktx_scope: localRecord.ktx_scope,
        handover_by_id: localRecord.handover_by_id,
        handover_by_name: localRecord.handover_by_name,
        handover_to_id: localRecord.handover_to_id,
        handover_to_name: localRecord.handover_to_name,
        status: localRecord.status,
        snapshot_metrics: localRecord.snapshot_metrics,
        checklist: localRecord.checklist,
        handover_notes: localRecord.handover_notes,
        pending_tasks: localRecord.pending_tasks,
        incidents_summary: localRecord.incidents_summary,
        handed_over_at: nowIso,
      })
      .select(SHIFT_HANDOVER_COLUMNS)
      .single();

    if (error) {
      return {
        record: localRecord,
        savedRemote: false,
        isTableMissing: isTableMissingError(error.message, error.code),
      };
    }

    const remoteRec = normalizeDbRow(data as Record<string, unknown>);
    const merged = [remoteRec, ...existing.filter(x => x.id !== remoteRec.id)];
    saveLocalShiftHandovers(merged);
    return { record: remoteRec, savedRemote: true, isTableMissing: false };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    return { record: localRecord, savedRemote: false, isTableMissing: isTableMissingError(msg) };
  }
}

export async function acknowledgeShiftHandover(
  id: string,
  receiver: { id?: string | null; name: string; ackNotes?: string }
): Promise<{ record: ShiftHandoverLog | null; savedRemote: boolean }> {
  const nowIso = new Date().toISOString();
  const local = loadLocalShiftHandovers();
  invalidateShiftHandoversCache();

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('shift_handover_logs')
      .update({
        status: 'acknowledged',
        handover_to_id: receiver.id ?? null,
        handover_to_name: receiver.name,
        ack_notes: receiver.ackNotes?.trim() || null,
        acknowledged_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', id)
      .eq('status','pending_ack')
      .select(SHIFT_HANDOVER_COLUMNS)
      .single();

    if (error || !data) {
      return { record: null, savedRemote: false };
    }

    const remoteRec = normalizeDbRow(data as Record<string, unknown>);
    saveLocalShiftHandovers([remoteRec,...local.filter(x=>x.id!==id)]);
    return { record: remoteRec, savedRemote: true };
  } catch {
    return { record: null, savedRemote: false };
  }
}

export async function deleteShiftHandover(id: string): Promise<{ deletedRemote: boolean }> {
  invalidateShiftHandoversCache();
  const nextLocal = loadLocalShiftHandovers().filter(x => x.id !== id);
  try {
    const {data,error} = await createClient().from('shift_handover_logs').delete().eq('id',id).select('id').single();
    if(error || data?.id !== id) return {deletedRemote:false};
    saveLocalShiftHandovers(nextLocal);
    return {deletedRemote:true};
  } catch {
    return { deletedRemote: false };
  }
}

export function formatShiftHandoverForZalo(log: ShiftHandoverLog): string {
  const m = log.snapshot_metrics;
  const doneCount = log.checklist.filter(c => c.checked).length;
  const statusText =
    log.status === 'acknowledged'
      ? `Đã ký nhận ca (${log.handover_to_name || '—'})`
      : 'Đang chờ ca sau ký nhận';

  const lines = [
    `BIÊN BẢN GIAO CA TRỰC BAN KTX`,
    `Ngày: ${log.shift_date} · ${getShiftLabel(log.shift_type)}`,
    `Phạm vi: ${log.ktx_scope}`,
    `Người giao: ${log.handover_by_name} → Người nhận: ${log.handover_to_name || 'Chưa chỉ định'}`,
    `Trạng thái: ${statusText}`,
    '────────────────────────',
    `• Quân số hiện diện: ${m.totalWorkers}/${m.totalCapacity} chỗ (Trống ${m.vacantBeds})`,
    `• Biến động hôm nay: +${m.todayCheckIns} vào / -${m.todayCheckOuts} ra`,
    `• Hồ sơ QR chờ duyệt: ${m.pendingQrRegistrations} đăng ký · ${m.pendingQrCheckouts} check-out`,
    `• Bảo trì mở: ${m.openMaintenanceTickets} phiếu${m.overdueSlaTickets > 0 ? ` (${m.overdueSlaTickets} quá SLA)` : ''}`,
    `• Rủi ro lưu trú: ${m.missingTamTruCount} thiếu tạm trú · ${m.unassignedBedCount} chưa xếp giường`,
    `• Checklist kiểm tra: ${doneCount}/${log.checklist.length} hạng mục đạt`,
  ];

  if (log.handover_notes.trim()) {
    lines.push(`\nDiễn biến trong ca:\n${log.handover_notes.trim()}`);
  }
  if (log.pending_tasks.trim()) {
    lines.push(`\nTồn đọng bàn giao ca sau:\n${log.pending_tasks.trim()}`);
  }
  if (log.incidents_summary.trim()) {
    lines.push(`\nSự cố an ninh / kỹ thuật:\n${log.incidents_summary.trim()}`);
  }
  if (log.ack_notes?.trim()) {
    lines.push(`\nGhi chú người nhận ca:\n${log.ack_notes.trim()}`);
  }

  return lines.join('\n');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Prints a clean formal Vietnamese A4 Shift Handover Sheet using hidden iframe print (no window.open popup!)
 */
export function printShiftHandoverA4(log: ShiftHandoverLog) {
  if (typeof document === 'undefined') return;
  const m = log.snapshot_metrics;
  const formatTime = (iso: string | null) => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };

  const checklistRows = log.checklist
    .map(
      (c, i) => `
      <tr>
        <td style="text-align:center;width:36px;">${i + 1}</td>
        <td>${escapeHtml(c.label)}</td>
        <td style="text-align:center;width:90px;font-weight:700;color:${c.checked ? '#15803d' : '#b45309'};">
          ${c.checked ? 'Đạt' : 'Chưa xong'}
        </td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Biên bản Giao ca KTX - ${escapeHtml(log.shift_date)}</title>
  <style>
    @page { size: A4 portrait; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: "Segoe UI", Arial, sans-serif; color: #0f172a; font-size: 12px; line-height: 1.48; padding: 12mm 14mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
    .title { text-align: center; margin: 12px 0 16px; }
    .title h1 { font-size: 18px; margin: 0 0 4px; letter-spacing: 0.4px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; margin-bottom: 14px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px 12px; border-radius: 6px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; }
    .kpi-label { font-size: 11px; color: #475569; }
    .kpi-val { font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; font-size: 11.5px; }
    .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 9px 12px; margin-bottom: 10px; }
    .box-title { font-weight: 700; font-size: 12px; margin-bottom: 4px; color: #1e293b; }
    .box-body { white-space: pre-wrap; color: #334155; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; margin-top: 24px; text-align: center; }
    .sig-box { min-height: 92px; display: flex; flex-direction: column; justify-content: space-between; }
    .sig-role { font-weight: 700; font-size: 12px; }
    .sig-sub { font-size: 11px; color: #64748b; }
    .sig-name { font-weight: 700; margin-top: 44px; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div style="font-weight:700;font-size:13px;">BAN QUẢN LÝ KÝ TÚC XÁ PHƯỚC VĨNH TÂY</div>
      <div style="font-size:11px;color:#475569;">Hệ thống Điều hành &amp; Trực ban 24/7</div>
    </div>
    <div style="text-align:right;font-size:11px;color:#475569;">
      <div>Mã phiếu: ${escapeHtml(log.id.slice(0, 8).toUpperCase())}</div>
      <div>Trạng thái: <strong>${log.status === 'acknowledged' ? 'ĐÃ KÝ NHẬN CA' : 'CHỜ KÝ NHẬN'}</strong></div>
    </div>
  </div>

  <div class="title">
    <h1>BIÊN BẢN BÀN GIAO CA TRỰC BAN KTX</h1>
    <div style="color:#475569;">Ngày trực: <strong>${escapeHtml(log.shift_date)}</strong> · ${escapeHtml(getShiftLabel(log.shift_type))} · Phạm vi: ${escapeHtml(log.ktx_scope)}</div>
  </div>

  <div class="meta">
    <div>Cán bộ bàn giao ca: <strong>${escapeHtml(log.handover_by_name)}</strong></div>
    <div>Thời điểm giao: <strong>${escapeHtml(formatTime(log.handed_over_at))}</strong></div>
    <div>Cán bộ nhận ca: <strong>${escapeHtml(log.handover_to_name || 'Chưa ký nhận')}</strong></div>
    <div>Thời điểm ký nhận: <strong>${escapeHtml(formatTime(log.acknowledged_at))}</strong></div>
  </div>

  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">Quân số hiện diện</div><div class="kpi-val">${m.totalWorkers} / ${m.totalCapacity} chỗ</div></div>
    <div class="kpi"><div class="kpi-label">Giường còn trống</div><div class="kpi-val">${m.vacantBeds} giường</div></div>
    <div class="kpi"><div class="kpi-label">Biến động trong ngày</div><div class="kpi-val">+${m.todayCheckIns} vào · -${m.todayCheckOuts} ra</div></div>
    <div class="kpi"><div class="kpi-label">Hồ sơ QR chờ duyệt</div><div class="kpi-val">${m.pendingQrRegistrations} ĐK · ${m.pendingQrCheckouts} Check-out</div></div>
    <div class="kpi"><div class="kpi-label">Sự cố bảo trì đang mở</div><div class="kpi-val">${m.openMaintenanceTickets} phiếu (${m.overdueSlaTickets} quá SLA)</div></div>
    <div class="kpi"><div class="kpi-label">Tạm trú &amp; Xếp giường</div><div class="kpi-val">${m.missingTamTruCount} thiếu TT · ${m.unassignedBedCount} chưa giường</div></div>
  </div>

  <table>
    <thead>
      <tr><th>STT</th><th>Hạng mục kiểm tra bàn giao ca</th><th style="text-align:center;">Kết quả</th></tr>
    </thead>
    <tbody>${checklistRows}</tbody>
  </table>

  <div class="box">
    <div class="box-title">1. Diễn biến chính trong ca trực</div>
    <div class="box-body">${escapeHtml(log.handover_notes.trim() || 'Không có ghi nhận bất thường.')}</div>
  </div>

  <div class="box">
    <div class="box-title">2. Công việc tồn đọng bàn giao ca sau xử lý tiếp</div>
    <div class="box-body">${escapeHtml(log.pending_tasks.trim() || 'Không có tồn đọng.')}</div>
  </div>

  <div class="box">
    <div class="box-title">3. Sự cố an ninh, kỷ luật &amp; thiết bị phát sinh</div>
    <div class="box-body">${escapeHtml(log.incidents_summary.trim() || 'An ninh & cơ sở vật chất ổn định.')}</div>
  </div>

  ${
    log.ack_notes?.trim()
      ? `<div class="box"><div class="box-title">4. Ghi chú xác nhận của người nhận ca</div><div class="box-body">${escapeHtml(log.ack_notes.trim())}</div></div>`
      : ''
  }

  <div class="sigs">
    <div class="sig-box">
      <div><div class="sig-role">CÁN BỘ GIAO CA</div><div class="sig-sub">(Ký &amp; ghi rõ họ tên)</div></div>
      <div class="sig-name">${escapeHtml(log.handover_by_name)}</div>
    </div>
    <div class="sig-box">
      <div><div class="sig-role">CÁN BỘ NHẬN CA</div><div class="sig-sub">(Ký &amp; ghi rõ họ tên)</div></div>
      <div class="sig-name">${escapeHtml(log.handover_to_name || '..............................')}</div>
    </div>
    <div class="sig-box">
      <div><div class="sig-role">BAN QUẢN LÝ KTX</div><div class="sig-sub">(Kiểm duyệt)</div></div>
      <div class="sig-name">..............................</div>
    </div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  iframe.onload = () => {
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }, 150);
  };
}
