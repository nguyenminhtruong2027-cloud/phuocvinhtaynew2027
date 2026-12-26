'use client';

import { createClient } from '@/lib/supabase/client';
import type { Worker } from '@/data/workers';
import { normalizeRoomLabel } from '@/lib/facilityCapacity';
import { getVNDateString, parseVNDateSafe } from '@/lib/vnDate';
import { loadOperationalPolicy } from '@/lib/operationalConfig';
import { subscribeTableChanges } from '@/lib/realtimeHub';

export type DisciplineCategory =
  | 'alcohol'
  | 'fighting'
  | 'fire_safety'
  | 'property_damage'
  | 'curfew'
  | 'hygiene'
  | 'other';

export type DisciplineSeverity = 'reminder' | 'warning' | 'record' | 'expulsion';

export interface DisciplineRecord {
  id: string;
  worker_id?: string | null;
  ho_va_ten: string;
  ma_nv: string;
  cccd: string;
  so_dien_thoai: string;
  don_vi: string;
  ktx: string;
  day: string;
  phong_so: string;
  category: DisciplineCategory;
  severity: DisciplineSeverity;
  title: string;
  description: string;
  action_taken: string;
  incident_date: string;
  status: 'open' | 'resolved';
  recorded_by: string;
  recorded_by_email?: string;
  created_at: string;
  // Extended Internal Regulation (Quy định Nội bộ chung) fields — optional for 100% backward compatibility
  rule_code?: string | null;
  rule_group?: 1 | 2 | 3 | null;
  rule_article_id?: string | null;
  rule_title?: string | null;
  repeat_count?: number | null;
  witness_name?: string | null;
  refused_to_sign?: boolean | null;
  evidence_photos?: string[] | null;
}

export interface ExtractedDisciplineMeta {
  ruleCode: string;
  ruleGroup: 1 | 2 | 3 | null;
  ruleArticleId: string;
  ruleTitle: string;
  repeatCount: number;
  witnessName: string;
  refusedToSign: boolean;
  evidencePhotos: string[];
  cleanDescription: string;
}

const NBC_META_REGEX = /\n?\[\[NBC_META:(\{[\s\S]*?\})\]\]\s*$/;

interface CompactMetaPayload {
  rc?: string;
  rg?: 1 | 2 | 3;
  ra?: string;
  rt?: string;
  rp?: number;
  wn?: string;
  rs?: boolean;
  ep?: string[];
}

function encodeDescriptionWithMeta(
  rawDescription: string,
  meta: {
    rule_code?: string | null;
    rule_group?: 1 | 2 | 3 | null;
    rule_article_id?: string | null;
    rule_title?: string | null;
    repeat_count?: number | null;
    witness_name?: string | null;
    refused_to_sign?: boolean | null;
    evidence_photos?: string[] | null;
  }
): string {
  const clean = (rawDescription || '').replace(NBC_META_REGEX, '').trim();
  const compact: CompactMetaPayload = {};
  if (meta.rule_code) compact.rc = meta.rule_code;
  if (meta.rule_group === 1 || meta.rule_group === 2 || meta.rule_group === 3) compact.rg = meta.rule_group;
  if (meta.rule_article_id) compact.ra = meta.rule_article_id;
  if (meta.rule_title) compact.rt = meta.rule_title;
  if (typeof meta.repeat_count === 'number' && meta.repeat_count > 0) compact.rp = meta.repeat_count;
  if (meta.witness_name && meta.witness_name.trim()) compact.wn = meta.witness_name.trim();
  if (meta.refused_to_sign) compact.rs = true;
  if (Array.isArray(meta.evidence_photos) && meta.evidence_photos.length > 0) {
    compact.ep = meta.evidence_photos.slice(0, 3);
  }

  if (Object.keys(compact).length === 0) return clean;
  const tag = `[[NBC_META:${JSON.stringify(compact)}]]`;
  return clean ? `${clean}\n${tag}` : tag;
}

export function extractDisciplineMeta(record: Partial<DisciplineRecord>): ExtractedDisciplineMeta {
  const rawDesc = record.description || '';
  let parsed: CompactMetaPayload = {};
  let cleanDescription = rawDesc;

  const match = rawDesc.match(NBC_META_REGEX);
  if (match && match[1]) {
    cleanDescription = rawDesc.replace(NBC_META_REGEX, '').trim();
    try {
      const obj = JSON.parse(match[1]);
      if (obj && typeof obj === 'object') {
        parsed = obj as CompactMetaPayload;
      }
    } catch {
      // ignore malformed tag
    }
  }

  const ruleCode = (record.rule_code || parsed.rc || '').trim();
  const rawGroup = record.rule_group ?? parsed.rg ?? null;
  const ruleGroup: 1 | 2 | 3 | null =
    rawGroup === 1 || rawGroup === 2 || rawGroup === 3 ? rawGroup : null;
  const ruleArticleId = (
    record.rule_article_id ||
    parsed.ra ||
    (ruleCode ? ruleCode.split('-#')[0] : '')
  ).trim();
  const ruleTitle = (record.rule_title || parsed.rt || '').trim();
  const repeatCount =
    typeof record.repeat_count === 'number'
      ? record.repeat_count
      : typeof parsed.rp === 'number'
      ? parsed.rp
      : 0;
  const witnessName = (record.witness_name || parsed.wn || '').trim();
  const refusedToSign = Boolean(record.refused_to_sign ?? parsed.rs ?? false);
  const rawPhotos = Array.isArray(record.evidence_photos) && record.evidence_photos.length > 0
    ? record.evidence_photos
    : Array.isArray(parsed.ep)
    ? parsed.ep
    : [];
  const evidencePhotos = rawPhotos
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .slice(0, 3);

  return {
    ruleCode,
    ruleGroup,
    ruleArticleId,
    ruleTitle,
    repeatCount,
    witnessName,
    refusedToSign,
    evidencePhotos,
    cleanDescription,
  };
}

function hydrateDisciplineRecord(rec: DisciplineRecord): DisciplineRecord {
  const meta = extractDisciplineMeta(rec);
  return {
    ...rec,
    rule_code: meta.ruleCode || null,
    rule_group: meta.ruleGroup,
    rule_article_id: meta.ruleArticleId || null,
    rule_title: meta.ruleTitle || null,
    repeat_count: meta.repeatCount,
    witness_name: meta.witnessName || null,
    refused_to_sign: meta.refusedToSign,
    evidence_photos: meta.evidencePhotos,
  };
}

export interface BlacklistRecord {
  id: string;
  cccd: string;
  ma_nv: string;
  ho_va_ten: string;
  don_vi: string;
  reason: string;
  severity: 'permanent' | 'temporary';
  banned_until?: string | null;
  is_active: boolean;
  banned_by: string;
  banned_by_email?: string;
  revoked_by?: string | null;
  revoked_at?: string | null;
  revoke_note?: string | null;
  created_at: string;
}

export interface BlacklistCheckResult {
  isBanned: boolean;
  reason: string;
  severity: 'permanent' | 'temporary' | '';
  bannedUntil: string | null;
  matchedRecord?: BlacklistRecord;
}

export interface GhostWorkerCandidate {
  worker: Worker;
  totalSessionsInScope: number;
  missedCount: number;
  consecutiveMissed: number;
  lastPresentDate: string | null;
  riskLevel: 'high' | 'medium';
}

export interface RepeatOffenseAnalysis {
  totalPriorCount: number;
  sameFamilyPriorCount: number;
  group3Last30DaysCount: number;
  isRepeat: boolean;
  escalationLevel: 'none' | 'warning' | 'critical';
  escalationHeadline: string;
  suggestedPenalty: string;
  suggestedSeverity: DisciplineSeverity | null;
  suggestBlacklist: boolean;
  priorRecords: DisciplineRecord[];
}

// Paired STT families in Quy định Nội bộ chung where first-offense & repeat-offense sit in adjacent STTs
const PAIRED_OFFENSE_FAMILIES: string[][] = [
  ['N2-STT2', 'N2-STT3', 'N1-STT6'], // Gây rối, cãi vã -> xô xát -> đánh nhau
  ['N2-STT5', 'N2-STT6'], // Đánh bạc, cá độ, chất cấm
  ['N2-STT7', 'N2-STT8', 'N2-STT9', 'N1-STT4'], // Không tuân thủ phân công / chống lệnh
  ['N2-STT10', 'N2-STT11'], // Hư hỏng, thất thoát vật tư vượt định mức
  ['N3-STT1', 'N3-STT2'], // Chấm công sai, đi muộn / về sớm
  ['N3-STT3', 'N3-STT4'], // Đồng phục / BHLĐ
];

function getArticleFamily(articleId: string): Set<string> {
  const clean = articleId.split('-#')[0];
  for (const fam of PAIRED_OFFENSE_FAMILIES) {
    if (fam.includes(clean)) return new Set(fam);
  }
  return new Set([clean]);
}

function isSameWorkerTarget(
  rec: Pick<DisciplineRecord, 'worker_id' | 'cccd' | 'ma_nv' | 'ho_va_ten'>,
  target: { worker_id?: string | null; cccd?: string | null; ma_nv?: string | null; ho_va_ten?: string | null }
): boolean {
  const tCccd = normalizeIdCode(target.cccd);
  const rCccd = normalizeIdCode(rec.cccd);
  // Prevent false-positive collision between two different people with distinct CCCDs
  if (tCccd && rCccd && tCccd !== rCccd) return false;

  if (target.worker_id && rec.worker_id && target.worker_id === rec.worker_id) return true;
  if (tCccd && rCccd && tCccd === rCccd) return true;

  const tMa = normalizeMaNvKey(target.ma_nv);
  const rMa = normalizeMaNvKey(rec.ma_nv);
  if (tMa && rMa && tMa === rMa) return true;

  // Safe name fallback when either record or target lacks CCCD/MaNV (legacy manual records)
  if (!rCccd || !tCccd) {
    const tName = (target.ho_va_ten || '').trim().toLowerCase();
    const rName = (rec.ho_va_ten || '').trim().toLowerCase();
    if (tName.length >= 4 && rName === tName) return true;
  }
  return false;
}

/**
 * Counts prior violations for the same worker before (or on) this record's incident date,
 * ensuring legacy records with repeat_count=0 still show accurate repeat history on A4 print & UI.
 */
export function countPriorViolationsForRecord(
  allDisciplines: DisciplineRecord[],
  record: DisciplineRecord
): number {
  const meta = extractDisciplineMeta(record);
  const recDateStr = record.incident_date || record.created_at || '';
  const recCreatedStr = record.created_at || '';
  let priorCount = 0;

  for (const other of allDisciplines) {
    if (other.id === record.id) continue;
    if (!isSameWorkerTarget(other, record)) continue;
    const otherDateStr = other.incident_date || other.created_at || '';
    if (otherDateStr < recDateStr) {
      priorCount++;
    } else if (otherDateStr === recDateStr && (other.created_at || '') < recCreatedStr) {
      priorCount++;
    }
  }

  return Math.max(meta.repeatCount || 0, priorCount);
}

export interface DefenseDeadlineInfo {
  daysElapsed: number;
  daysRemaining: number;
  isOverdue: boolean;
  isDueSoon: boolean;
  label: string;
}

/**
 * Tracks the configurable self-defense window (default 10 days from Quy định Nội bộ chung, Nhóm 2 - STT 17)
 * for records that are still in 'open' status.
 */
export function getDefenseDeadlineInfo(
  record: DisciplineRecord,
  deadlineDays?: number
): DefenseDeadlineInfo | null {
  if (record.status === 'resolved') return null;
  const d = parseVNDateSafe(record.incident_date || record.created_at);
  if (!d) return null;
  const limit = Math.max(
    1,
    Math.min(30, Math.round(deadlineDays ?? loadOperationalPolicy().defenseDeadlineDays))
  );
  const dueSoonAt = Math.max(1, limit - 3);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const daysElapsed = Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
  const daysRemaining = limit - daysElapsed;
  const isOverdue = daysElapsed > limit;
  const isDueSoon = !isOverdue && daysElapsed >= dueSoonAt;

  let label = `Còn ${daysRemaining} ngày hạn bào chữa`;
  if (isOverdue) {
    label = `Quá hạn bào chữa ${limit} ngày (+${daysElapsed - limit} ngày) — Cần chốt quyết định`;
  } else if (daysRemaining === 0) {
    label = `Hôm nay hết hạn bào chữa ${limit} ngày`;
  }

  return { daysElapsed, daysRemaining, isOverdue, isDueSoon, label };
}

/**
 * Compresses an uploaded evidence image into a lightweight JPEG data URL (~40-75KB)
 * suitable for inline storage, instant preview, and crisp A4 printing.
 */
export function compressDisciplinePhoto(file: File, maxDim = 960, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('File ảnh không hợp lệ.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Trình duyệt không hỗ trợ nén ảnh.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Formats a concise, ready-to-paste Zalo report for Ban Chỉ Huy / Tổ trưởng.
 */
export function formatDisciplineZaloMessage(
  record: DisciplineRecord,
  effectivePriorCount = 0
): string {
  const meta = extractDisciplineMeta(record);
  const sev = DISCIPLINE_SEVERITY_META[record.severity]?.label || record.severity;
  const cat = DISCIPLINE_CATEGORY_META[record.category]?.shortLabel || record.category;
  const location = [record.ktx, record.day, record.phong_so ? `P.${record.phong_so.replace(/^p\.?/i, '')}` : '']
    .filter(Boolean)
    .join(' · ');
  const repeats = Math.max(meta.repeatCount || 0, effectivePriorCount);

  const lines = [
    `[BIÊN BẢN VI PHẠM KTX — ${record.incident_date}]`,
    `• Công nhân: ${record.ho_va_ten}${record.ma_nv ? ` (${record.ma_nv})` : ''}`,
    record.cccd ? `• CCCD: ${record.cccd}` : '',
    record.don_vi ? `• Đơn vị / Nhà thầu: ${record.don_vi}` : '',
    location ? `• Vị trí lưu trú: ${location}` : '',
    meta.ruleCode
      ? `• Căn cứ Quy định NBC: ${meta.ruleGroup ? `Nhóm ${meta.ruleGroup} · ` : ''}${meta.ruleCode}${
          meta.ruleTitle ? ` (${meta.ruleTitle})` : ''
        }`
      : `• Phân loại: ${cat}`,
    `• Mức độ kỷ luật: ${sev}${repeats > 0 ? ` — CẢNH BÁO TÁI PHẠM (Lần ${repeats + 1})` : ''}`,
    `• Nội dung: ${record.title}`,
    meta.cleanDescription && meta.cleanDescription !== record.title
      ? `• Diễn biến: ${meta.cleanDescription}`
      : '',
    record.action_taken ? `• Đề xuất xử lý: ${record.action_taken}` : '',
    meta.refusedToSign
      ? `• Ghi chú ký nhận: TỪ CHỐI KÝ BIÊN BẢN (mời làm chứng theo N2-STT17${
          meta.witnessName ? `: ${meta.witnessName}` : ''
        })`
      : meta.witnessName
      ? `• Người làm chứng / Tổ trưởng: ${meta.witnessName}`
      : '',
    `• Người lập: ${record.recorded_by}`,
  ].filter(Boolean);

  return lines.join('\n');
}

export function analyzeRepeatOffense(
  disciplines: DisciplineRecord[],
  target: { worker_id?: string | null; cccd?: string | null; ma_nv?: string | null; ho_va_ten?: string | null },
  options?: {
    articleId?: string | null;
    ruleGroup?: 1 | 2 | 3 | null;
    repeatOffensePenalty?: string;
  }
): RepeatOffenseAnalysis {
  const empty: RepeatOffenseAnalysis = {
    totalPriorCount: 0,
    sameFamilyPriorCount: 0,
    group3Last30DaysCount: 0,
    isRepeat: false,
    escalationLevel: 'none',
    escalationHeadline: '',
    suggestedPenalty: '',
    suggestedSeverity: null,
    suggestBlacklist: false,
    priorRecords: [],
  };

  if (
    !target.worker_id &&
    !normalizeIdCode(target.cccd) &&
    !normalizeMaNvKey(target.ma_nv) &&
    !(target.ho_va_ten || '').trim()
  ) {
    return empty;
  }

  const matched = disciplines.filter(rec => isSameWorkerTarget(rec, target));
  if (matched.length === 0) return empty;

  const targetArticle = (options?.articleId || '').split('-#')[0];
  const familySet = targetArticle ? getArticleFamily(targetArticle) : null;
  const nowMs = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  let sameFamilyPriorCount = 0;
  let group3Last30DaysCount = 0;

  for (const rec of matched) {
    const meta = extractDisciplineMeta(rec);
    if (familySet && meta.ruleArticleId && familySet.has(meta.ruleArticleId)) {
      sameFamilyPriorCount++;
    }
    const recDate = parseVNDateSafe(rec.incident_date || rec.created_at);
    const isWithin30d = recDate ? nowMs - recDate.getTime() <= THIRTY_DAYS_MS : false;
    if (isWithin30d && (meta.ruleGroup === 3 || rec.severity === 'reminder')) {
      group3Last30DaysCount++;
    }
  }

  const ruleGroup = options?.ruleGroup ?? null;
  const totalPriorCount = matched.length;

  // Determine escalation tier according to Vincons Quy định Nội bộ chung
  if (ruleGroup === 1) {
    return {
      totalPriorCount,
      sameFamilyPriorCount,
      group3Last30DaysCount,
      isRepeat: true,
      escalationLevel: 'critical',
      escalationHeadline: `TÁI PHẠM NGHIÊM TRỌNG (Nhóm 1): Công nhân đã có ${totalPriorCount} hồ sơ vi phạm trước đó${
        sameFamilyPriorCount > 0 ? ` (${sameFamilyPriorCount} lần cùng nhóm hành vi)` : ''
      }.`,
      suggestedPenalty:
        options?.repeatOffensePenalty ||
        'Tái phạm lỗi Nhóm 1: Đề xuất Sa thải / Chấm dứt HĐLĐ, buộc rời KTX và đưa vào Danh sách Đen.',
      suggestedSeverity: 'expulsion',
      suggestBlacklist: true,
      priorRecords: matched,
    };
  }

  if (ruleGroup === 2 && (sameFamilyPriorCount > 0 || totalPriorCount >= 2)) {
    return {
      totalPriorCount,
      sameFamilyPriorCount,
      group3Last30DaysCount,
      isRepeat: true,
      escalationLevel: 'critical',
      escalationHeadline: `TÁI PHẠM NHÓM 2: Đã vi phạm ${totalPriorCount} lần trước đó${
        sameFamilyPriorCount > 0 ? ` (${sameFamilyPriorCount} lần cùng nhóm lỗi)` : ''
      } — Có thể nâng khung lên Sa thải / Buộc rời KTX.`,
      suggestedPenalty:
        options?.repeatOffensePenalty ||
        'Tái phạm Nhóm 2: Trừ 1.000.000đ Thưởng YTCLCV / Chậm nâng lương 06 tháng hoặc đề xuất Sa thải (Điều 38.2).',
      suggestedSeverity: sameFamilyPriorCount >= 1 ? 'expulsion' : 'record',
      suggestBlacklist: sameFamilyPriorCount >= 1,
      priorRecords: matched,
    };
  }

  if (ruleGroup === 3 && group3Last30DaysCount >= 2) {
    return {
      totalPriorCount,
      sameFamilyPriorCount,
      group3Last30DaysCount,
      isRepeat: true,
      escalationLevel: 'critical',
      escalationHeadline: `VƯỢT NGƯỠNG 3 LẦN/THÁNG (Nhóm 3): Đã có ${group3Last30DaysCount} lỗi Nhóm 3 trong 30 ngày qua — Tự động nâng khung sang Nhóm 2!`,
      suggestedPenalty:
        'Vi phạm 03 lần trong tháng (Nhóm 3 nâng khung Nhóm 2): Trừ thưởng YTCLCV & đề xuất kéo dài thời hạn nâng lương không quá 06 tháng.',
      suggestedSeverity: 'record',
      suggestBlacklist: false,
      priorRecords: matched,
    };
  }

  if (ruleGroup === 3 && sameFamilyPriorCount > 0) {
    return {
      totalPriorCount,
      sameFamilyPriorCount,
      group3Last30DaysCount,
      isRepeat: true,
      escalationLevel: 'warning',
      escalationHeadline: `TÁI PHẠM NHÓM 3 (Lần ${sameFamilyPriorCount + 1} cùng lỗi): Không áp dụng nhắc nhở — Chuyển mức trừ thưởng.`,
      suggestedPenalty:
        options?.repeatOffensePenalty ||
        'Tái phạm Nhóm 3: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm; lập biên bản theo dõi.',
      suggestedSeverity: 'warning',
      suggestBlacklist: false,
      priorRecords: matched,
    };
  }

  return {
    totalPriorCount,
    sameFamilyPriorCount,
    group3Last30DaysCount,
    isRepeat: true,
    escalationLevel: 'warning',
    escalationHeadline: `Công nhân đã có ${totalPriorCount} biên bản vi phạm trước đó trong hệ thống — Lưu ý xem xét tăng nặng chế tài.`,
    suggestedPenalty:
      options?.repeatOffensePenalty ||
      'Tái phạm nội quy: Nâng mức kỷ luật lên Cảnh cáo / Lập biên bản & báo Tổ trưởng quản lý.',
    suggestedSeverity: ruleGroup === 2 ? 'record' : 'warning',
    suggestBlacklist: false,
    priorRecords: matched,
  };
}

export const DISCIPLINE_CATEGORY_META: Record<
  DisciplineCategory,
  { label: string; shortLabel: string }
> = {
  alcohol: { label: 'Uống rượu bia / Say xỉn gây rối', shortLabel: 'Rượu bia' },
  fighting: { label: 'Gây gổ / Đánh nhau / Mất ANTT', shortLabel: 'Gây gổ / ANTT' },
  fire_safety: { label: 'Vi phạm PCCC (Nấu ăn, hút thuốc, câu điện)', shortLabel: 'Vi phạm PCCC' },
  property_damage: { label: 'Phá hoại / Làm hư hỏng tài sản KTX', shortLabel: 'Hư hỏng CSVC' },
  curfew: { label: 'Vi phạm giờ giấc / Dẫn người lạ vào phòng', shortLabel: 'Giờ giấc / Người lạ' },
  hygiene: { label: 'Mất vệ sinh chung / Xả rác bừa bãi', shortLabel: 'Vệ sinh' },
  other: { label: 'Vi phạm nội quy khác', shortLabel: 'Khác' },
};

export const DISCIPLINE_SEVERITY_META: Record<
  DisciplineSeverity,
  { label: string; tone: 'blue' | 'amber' | 'rose' }
> = {
  reminder: { label: 'Nhắc nhở', tone: 'blue' },
  warning: { label: 'Cảnh cáo', tone: 'amber' },
  record: { label: 'Lập biên bản', tone: 'amber' },
  expulsion: { label: 'Buộc rời KTX', tone: 'rose' },
};

const LOCAL_DISCIPLINES_KEY = 'ktx_worker_disciplines_v1';
const LOCAL_BLACKLIST_KEY = 'ktx_worker_blacklist_v1';

export function normalizeIdCode(raw?: string | null): string {
  return (raw || '').trim().replace(/\s+/g, '');
}

export function normalizeMaNvKey(raw?: string | null): string {
  const s = (raw || '').trim().toLowerCase();
  if (!s || s === '-' || s === 'chờ mã' || s === 'cho ma') return '';
  return s;
}

function isMissingTableErr(err?: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === 'PGRST205' ||
    err.code === '42P01' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function isMissingColumnErr(err?: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    (msg.includes('column') && (msg.includes('does not exist') || msg.includes('schema cache'))) ||
    msg.includes('could not find the')
  );
}

const DISCIPLINE_BASE_COLS =
  'id, worker_id, ho_va_ten, ma_nv, cccd, so_dien_thoai, don_vi, ktx, day, phong_so, category, severity, title, description, action_taken, incident_date, status, recorded_by, recorded_by_email, created_at';
const DISCIPLINE_EXT_COLS =
  `${DISCIPLINE_BASE_COLS}, rule_code, rule_group, rule_article_id, rule_title, repeat_count, witness_name, refused_to_sign, evidence_photos`;
const DISCIPLINE_LITE_COLS =
  'id, worker_id, ho_va_ten, ma_nv, cccd, so_dien_thoai, don_vi, ktx, day, phong_so, category, severity, title, action_taken, incident_date, status, recorded_by, recorded_by_email, created_at';
const BLACKLIST_COLS =
  'id, cccd, ma_nv, ho_va_ten, don_vi, reason, severity, banned_until, is_active, banned_by, banned_by_email, revoked_by, revoked_at, revoke_note, created_at';

const DISCIPLINE_EVIDENCE_BUCKET = 'discipline-evidence';
let _evidenceBucketUnavailable = false;
let _disciplineExtColsMissing = false;

function readLocal<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function stripBase64ForLocalCache(records: DisciplineRecord[]): DisciplineRecord[] {
  return records.slice(0, 200).map((r) => {
    const safePhotos = (r.evidence_photos || []).filter((p) => !p.startsWith('data:'));
    const cleanDesc = (r.description || '').replace(NBC_META_REGEX, '').trim();
    return {
      ...r,
      description: cleanDesc,
      evidence_photos: safePhotos,
    };
  });
}

function writeLocal<T>(key: string, data: T[]) {
  if (typeof window === 'undefined') return;
  try {
    const payload =
      key === LOCAL_DISCIPLINES_KEY
        ? stripBase64ForLocalCache(data as unknown as DisciplineRecord[])
        : data.slice(0, 500);
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {}
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const [header, b64] = dataUrl.split(',');
    if (!header || !b64) return null;
    const mimeMatch = header.match(/data:([^;]+)/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Compresses an evidence image and uploads it to Supabase Storage (`discipline-evidence`),
 * keeping DB rows tiny. Falls back gracefully to a compressed JPEG data URL if the Storage
 * bucket has not been created yet.
 */
export async function uploadDisciplineEvidencePhoto(file: File): Promise<string> {
  const dataUrl = await compressDisciplinePhoto(file);
  if (_evidenceBucketUnavailable) return dataUrl;
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return dataUrl;

  try {
    const supabase = createClient();
    const safeExt = 'jpg';
    const datePrefix = getVNDateString();
    const rand = Math.random().toString(36).slice(2, 10);
    const path = `${datePrefix}/${Date.now()}-${rand}.${safeExt}`;
    const { error } = await supabase.storage
      .from(DISCIPLINE_EVIDENCE_BUCKET)
      .upload(path, blob, {
        contentType: 'image/jpeg',
        cacheControl: '31536000',
        upsert: false,
      });
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (msg.includes('bucket') && (msg.includes('not found') || msg.includes('does not exist'))) {
        _evidenceBucketUnavailable = true;
      }
      return dataUrl;
    }
    const { data: pub } = supabase.storage
      .from(DISCIPLINE_EVIDENCE_BUCKET)
      .getPublicUrl(path);
    return pub?.publicUrl || dataUrl;
  } catch {
    return dataUrl;
  }
}

function extractEvidenceStoragePaths(urls?: string[] | null): string[] {
  if (!Array.isArray(urls) || urls.length === 0) return [];
  const marker = `/object/public/${DISCIPLINE_EVIDENCE_BUCKET}/`;
  const paths: string[] = [];
  for (const raw of urls) {
    if (typeof raw !== 'string') continue;
    const idx = raw.indexOf(marker);
    if (idx >= 0) {
      const path = raw.slice(idx + marker.length).split('?')[0];
      if (path) paths.push(decodeURIComponent(path));
    }
  }
  return paths;
}

export function isBlacklistRecordEffective(rec: BlacklistRecord): boolean {
  if (!rec.is_active) return false;
  if (rec.severity === 'temporary' && rec.banned_until) {
    const today = getVNDateString();
    if (rec.banned_until < today) return false;
  }
  return true;
}

const DISCIPLINES_CACHE_TTL_MS = 5 * 60_000;
let _disciplinesCache: { data: DisciplineRecord[]; tableMissing: boolean } | null = null;
let _disciplinesCacheAt = 0;
let _disciplinesInflight: Promise<{ data: DisciplineRecord[]; tableMissing: boolean }> | null = null;
let _disciplinesLiteCache: { data: DisciplineRecord[]; tableMissing: boolean } | null = null;
let _disciplinesLiteCacheAt = 0;
let _disciplinesLiteInflight: Promise<{ data: DisciplineRecord[]; tableMissing: boolean }> | null = null;
let _disciplineSummaryCache: DisciplineLookupIndex | null = null;
let _disciplineSummaryCacheAt = 0;
let _disciplineSummaryInflight: Promise<DisciplineLookupIndex> | null = null;
let _disciplinesRealtimeBound = false;

export function invalidateDisciplinesCache(): void {
  _disciplinesCache = null;
  _disciplinesCacheAt = 0;
  _disciplinesLiteCache = null;
  _disciplinesLiteCacheAt = 0;
  _disciplineSummaryCache = null;
  _disciplineSummaryCacheAt = 0;
}

function ensureDisciplinesRealtimeInvalidation(): void {
  if (_disciplinesRealtimeBound || typeof window === 'undefined') return;
  _disciplinesRealtimeBound = true;
  subscribeTableChanges('worker_disciplines', () => {
    invalidateDisciplinesCache();
  });
}

export async function fetchDisciplines(forceRefresh = false): Promise<{
  data: DisciplineRecord[];
  tableMissing: boolean;
}> {
  ensureDisciplinesRealtimeInvalidation();
  const now = Date.now();
  if (!forceRefresh && _disciplinesCache && now - _disciplinesCacheAt < DISCIPLINES_CACHE_TTL_MS) {
    return _disciplinesCache;
  }
  if (!forceRefresh && _disciplinesInflight) {
    return _disciplinesInflight;
  }

  _disciplinesInflight = (async () => {
    const supabase = createClient();
    try {
      const PAGE_SIZE = 1000;
      const MAX_ROWS = 5000;
      const collected: unknown[] = [];
      let error: { message?: string; code?: string } | null = null;
      for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const cols: string = _disciplineExtColsMissing ? DISCIPLINE_BASE_COLS : DISCIPLINE_EXT_COLS;
        let pageRes = await supabase
          .from('worker_disciplines')
          .select(cols)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        let pageData: unknown[] | null = pageRes.data as unknown[] | null;
        let pageError: { message?: string; code?: string } | null = pageRes.error;

        if (pageError && !_disciplineExtColsMissing && isMissingColumnErr(pageError)) {
          _disciplineExtColsMissing = true;
          const retry = await supabase
            .from('worker_disciplines')
            .select(DISCIPLINE_BASE_COLS)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          pageData = retry.data as unknown[] | null;
          pageError = retry.error;
        }
        if (pageError) {
          error = pageError;
          break;
        }
        const batch = pageData || [];
        collected.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }

      if (error && collected.length === 0) {
        const res = {
          data: readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY).map(hydrateDisciplineRecord),
          tableMissing: isMissingTableErr(error),
        };
        if (res.tableMissing) {
          _disciplinesCache = res;
          _disciplinesCacheAt = Date.now();
        }
        return res;
      }

      const list = (collected as unknown as DisciplineRecord[]).map(hydrateDisciplineRecord);
      writeLocal(LOCAL_DISCIPLINES_KEY, list);
      const res = { data: list, tableMissing: false };
      _disciplinesCache = res;
      _disciplinesCacheAt = Date.now();
      return res;
    } catch {
      return {
        data: readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY).map(hydrateDisciplineRecord),
        tableMissing: false,
      };
    } finally {
      _disciplinesInflight = null;
    }
  })();

  return _disciplinesInflight;
}

/**
 * Lightweight disciplines loader for OperationsContext & dashboard analytics.
 * Excludes `description` and base64 `evidence_photos` to cut egress dramatically.
 */
export async function fetchDisciplinesLite(forceRefresh = false): Promise<{
  data: DisciplineRecord[];
  tableMissing: boolean;
}> {
  ensureDisciplinesRealtimeInvalidation();
  const now = Date.now();
  if (!forceRefresh && _disciplinesLiteCache && now - _disciplinesLiteCacheAt < DISCIPLINES_CACHE_TTL_MS) {
    return _disciplinesLiteCache;
  }
  if (!forceRefresh && _disciplinesLiteInflight) {
    return _disciplinesLiteInflight;
  }

  _disciplinesLiteInflight = (async () => {
    const supabase = createClient();
    try {
      const PAGE_SIZE = 1000;
      const MAX_ROWS = 5000;
      const collected: unknown[] = [];
      let error: { message?: string; code?: string } | null = null;
      for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const pageRes = await supabase
          .from('worker_disciplines')
          .select(DISCIPLINE_LITE_COLS)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (pageRes.error) {
          error = pageRes.error;
          break;
        }
        const batch = (pageRes.data || []) as unknown[];
        collected.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }

      if (error && collected.length === 0) {
        const res = {
          data: readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY).map((r) => ({
            ...r,
            description: '',
            evidence_photos: [],
          })),
          tableMissing: isMissingTableErr(error),
        };
        if (res.tableMissing) {
          _disciplinesLiteCache = res;
          _disciplinesLiteCacheAt = Date.now();
        }
        return res;
      }

      const list = (collected as unknown as Array<Partial<DisciplineRecord>>).map((row) => ({
        ...(row as DisciplineRecord),
        description: '',
        evidence_photos: [],
      }));
      const res = { data: list, tableMissing: false };
      _disciplinesLiteCache = res;
      _disciplinesLiteCacheAt = Date.now();
      return res;
    } catch {
      return {
        data: readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY).map((r) => ({
          ...r,
          description: '',
          evidence_photos: [],
        })),
        tableMissing: false,
      };
    } finally {
      _disciplinesLiteInflight = null;
    }
  })();

  return _disciplinesLiteInflight;
}

function sanitizePostgrestValue(raw: string): string {
  return raw.replace(/[%_(),."']/g, '').trim();
}

export async function fetchWorkerDisciplines(target: {
  worker_id?: string | null;
  cccd?: string | null;
  ma_nv?: string | null;
  ho_va_ten?: string | null;
}): Promise<DisciplineRecord[]> {
  const supabase = createClient();
  const filters: string[] = [];
  if (target.worker_id) {
    const safeId = sanitizePostgrestValue(target.worker_id);
    if (safeId) filters.push(`worker_id.eq.${safeId}`);
  }
  const cccd = sanitizePostgrestValue(normalizeIdCode(target.cccd));
  if (cccd) {
    filters.push(`cccd.eq.${cccd}`);
  }
  const maNv = normalizeMaNvKey(target.ma_nv);
  if (maNv && target.ma_nv) {
    const safeMa = sanitizePostgrestValue(target.ma_nv);
    if (safeMa) filters.push(`ma_nv.ilike.${safeMa}`);
  }
  const safeName = sanitizePostgrestValue(target.ho_va_ten || '');
  if (safeName.length >= 4) {
    filters.push(`ho_va_ten.ilike.${safeName}`);
  }

  try {
    if (filters.length > 0) {
      const cols: string = _disciplineExtColsMissing ? DISCIPLINE_BASE_COLS : DISCIPLINE_EXT_COLS;
      const primary = await supabase
        .from('worker_disciplines')
        .select(cols)
        .or(filters.join(','))
        .order('created_at', { ascending: false })
        .limit(50);
      let data: unknown[] | null = primary.data as unknown[] | null;
      let error: { message?: string; code?: string } | null = primary.error;

      if (error && !_disciplineExtColsMissing && isMissingColumnErr(error)) {
        _disciplineExtColsMissing = true;
        const retry = await supabase
          .from('worker_disciplines')
          .select(DISCIPLINE_BASE_COLS)
          .or(filters.join(','))
          .order('created_at', { ascending: false })
          .limit(50);
        data = retry.data as unknown[] | null;
        error = retry.error;
      }

      if (!error && Array.isArray(data)) {
        return (data as unknown as DisciplineRecord[])
          .map(hydrateDisciplineRecord)
          .filter(rec => isSameWorkerTarget(rec, target));
      }
    }
  } catch {
    // fallback to local cache below
  }

  const local = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY).map(hydrateDisciplineRecord);
  return local.filter(rec => isSameWorkerTarget(rec, target));
}

export interface WorkerDisciplineBadgeSummary {
  total: number;
  open: number;
  hasSevere: boolean;
}

export interface DisciplineLookupIndex {
  getSummary: (w: Pick<Worker, 'id' | 'cccd' | 'soCCCD' | 'maNV' | 'hoVaTen'>) => WorkerDisciplineBadgeSummary | null;
}

/**
 * Lightweight discipline count index for WorkerManagementClient (6,000-worker safe).
 * Selects only small identifier/status columns without descriptions or photos.
 */
export async function fetchDisciplineSummaryIndex(forceRefresh = false): Promise<DisciplineLookupIndex> {
  ensureDisciplinesRealtimeInvalidation();
  const now = Date.now();
  if (!forceRefresh && _disciplineSummaryCache && now - _disciplineSummaryCacheAt < DISCIPLINES_CACHE_TTL_MS) {
    return _disciplineSummaryCache;
  }
  if (!forceRefresh && _disciplineSummaryInflight) {
    return _disciplineSummaryInflight;
  }

  _disciplineSummaryInflight = (async () => {
  type LiteRow = Pick<DisciplineRecord, 'id' | 'worker_id' | 'cccd' | 'ma_nv' | 'ho_va_ten' | 'severity' | 'status'>;
  let rows: LiteRow[] = [];

  try {
    const supabase = createClient();
    const PAGE_SIZE = 1000;
    const MAX_ROWS = 10000;
    let loadError = false;
    for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('worker_disciplines')
        .select('id, worker_id, cccd, ma_nv, ho_va_ten, severity, status')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error || !Array.isArray(data)) {
        loadError = true;
        break;
      }
      const batch = data as LiteRow[];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    if (loadError && rows.length === 0) {
      rows = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
    }
  } catch {
    rows = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
  }

  const byWorkerId = new Map<string, LiteRow[]>();
  const byCccd = new Map<string, LiteRow[]>();
  const byMaNv = new Map<string, LiteRow[]>();
  const byNameNoCccd = new Map<string, LiteRow[]>();

  const pushMap = (map: Map<string, LiteRow[]>, key: string, r: LiteRow) => {
    if (!key) return;
    const arr = map.get(key);
    if (arr) arr.push(r);
    else map.set(key, [r]);
  };

  for (const r of rows) {
    if (r.worker_id) pushMap(byWorkerId, r.worker_id, r);
    const c = normalizeIdCode(r.cccd);
    if (c) pushMap(byCccd, c, r);
    const m = normalizeMaNvKey(r.ma_nv);
    if (m) pushMap(byMaNv, m, r);
    if (!c && r.ho_va_ten) pushMap(byNameNoCccd, r.ho_va_ten.trim().toLowerCase(), r);
  }

  return {
    getSummary(w) {
      const seen = new Map<string, LiteRow>();
      const addAll = (list?: LiteRow[]) => {
        if (!list) return;
        for (const r of list) {
          if (
            isSameWorkerTarget(r, {
              worker_id: w.id,
              cccd: w.cccd || w.soCCCD,
              ma_nv: w.maNV,
              ho_va_ten: w.hoVaTen,
            })
          ) {
            seen.set(r.id, r);
          }
        }
      };

      if (w.id) addAll(byWorkerId.get(w.id));
      const c = normalizeIdCode(w.cccd || w.soCCCD);
      if (c) addAll(byCccd.get(c));
      const m = normalizeMaNvKey(w.maNV);
      if (m) addAll(byMaNv.get(m));
      const nm = (w.hoVaTen || '').trim().toLowerCase();
      if (nm) addAll(byNameNoCccd.get(nm));

      if (seen.size === 0) return null;
      let open = 0;
      let hasSevere = false;
      seen.forEach(r => {
        if (r.status === 'open') open++;
        if (r.severity === 'expulsion' || r.severity === 'record') hasSevere = true;
      });
      return { total: seen.size, open, hasSevere };
    },
  };
  })();

  try {
    const result = await _disciplineSummaryInflight;
    _disciplineSummaryCache = result;
    _disciplineSummaryCacheAt = Date.now();
    return result;
  } finally {
    _disciplineSummaryInflight = null;
  }
}

export async function createDisciplineRecord(
  input: Omit<DisciplineRecord, 'id' | 'created_at' | 'status'>
): Promise<{ record: DisciplineRecord | null; error?: string; tableMissing?: boolean }> {
  const supabase = createClient();
  const basePayload = {
    worker_id: input.worker_id || null,
    ho_va_ten: input.ho_va_ten.trim(),
    ma_nv: (input.ma_nv || '').trim(),
    cccd: normalizeIdCode(input.cccd),
    so_dien_thoai: (input.so_dien_thoai || '').trim(),
    don_vi: (input.don_vi || '').trim(),
    ktx: (input.ktx || '').trim(),
    day: (input.day || '').trim(),
    phong_so: (input.phong_so || '').trim(),
    category: input.category,
    severity: input.severity,
    title: input.title.trim(),
    description: (input.description || '').trim(),
    action_taken: (input.action_taken || '').trim(),
    incident_date: input.incident_date || getVNDateString(),
    status: 'open' as const,
    recorded_by: input.recorded_by,
    recorded_by_email: input.recorded_by_email || '',
  };

  const extFields = {
    rule_code: (input.rule_code || '').trim() || null,
    rule_group: input.rule_group ?? null,
    rule_article_id: (input.rule_article_id || '').trim() || null,
    rule_title: (input.rule_title || '').trim() || null,
    repeat_count: typeof input.repeat_count === 'number' ? input.repeat_count : 0,
    witness_name: (input.witness_name || '').trim() || null,
    refused_to_sign: Boolean(input.refused_to_sign),
    evidence_photos: Array.isArray(input.evidence_photos) ? input.evidence_photos.slice(0, 3) : [],
  };

  const fullPayload = { ...basePayload, ...extFields };
  const fallbackPayload = {
    ...basePayload,
    description: encodeDescriptionWithMeta(basePayload.description, extFields),
  };

  try {
    const primary = await supabase
      .from('worker_disciplines')
      .insert(fullPayload)
      .select(DISCIPLINE_EXT_COLS)
      .single();
    let data: unknown = primary.data;
    let error: { message?: string; code?: string } | null = primary.error;

    // Graceful fallback if optional regulation SQL migration hasn't been executed yet
    if (error && isMissingColumnErr(error)) {
      _disciplineExtColsMissing = true;
      const retry = await supabase
        .from('worker_disciplines')
        .insert(fallbackPayload)
        .select(DISCIPLINE_BASE_COLS)
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (isMissingTableErr(error)) {
        const localRec: DisciplineRecord = hydrateDisciplineRecord({
          ...fullPayload,
          id: `local-disc-${Date.now()}`,
          created_at: new Date().toISOString(),
        });
        const existing = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
        writeLocal(LOCAL_DISCIPLINES_KEY, [localRec, ...existing]);
        return { record: localRec, tableMissing: true };
      }
      return { record: null, error: error.message };
    }

    const rec = hydrateDisciplineRecord(data as DisciplineRecord);
    invalidateDisciplinesCache();
    const existing = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
    writeLocal(LOCAL_DISCIPLINES_KEY, [rec, ...existing.filter(r => r.id !== rec.id)]);
    return { record: rec };
  } catch (err) {
    return {
      record: null,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase',
    };
  }
}

export async function updateDisciplineRecord(
  id: string,
  input: Omit<DisciplineRecord, 'id' | 'created_at' | 'status' | 'recorded_by' | 'recorded_by_email'>
): Promise<{ record: DisciplineRecord | null; error?: string }> {
  const supabase = createClient();
  const basePayload = {
    worker_id: input.worker_id || null,
    ho_va_ten: input.ho_va_ten.trim(),
    ma_nv: (input.ma_nv || '').trim(),
    cccd: normalizeIdCode(input.cccd),
    so_dien_thoai: (input.so_dien_thoai || '').trim(),
    don_vi: (input.don_vi || '').trim(),
    ktx: (input.ktx || '').trim(),
    day: (input.day || '').trim(),
    phong_so: (input.phong_so || '').trim(),
    category: input.category,
    severity: input.severity,
    title: input.title.trim(),
    description: (input.description || '').trim(),
    action_taken: (input.action_taken || '').trim(),
    incident_date: input.incident_date || getVNDateString(),
  };

  const extFields = {
    rule_code: (input.rule_code || '').trim() || null,
    rule_group: input.rule_group ?? null,
    rule_article_id: (input.rule_article_id || '').trim() || null,
    rule_title: (input.rule_title || '').trim() || null,
    repeat_count: typeof input.repeat_count === 'number' ? input.repeat_count : 0,
    witness_name: (input.witness_name || '').trim() || null,
    refused_to_sign: Boolean(input.refused_to_sign),
    evidence_photos: Array.isArray(input.evidence_photos) ? input.evidence_photos.slice(0, 3) : [],
  };

  const fullPayload = { ...basePayload, ...extFields };
  const fallbackPayload = {
    ...basePayload,
    description: encodeDescriptionWithMeta(basePayload.description, extFields),
  };

  if (id.startsWith('local-disc-')) {
    const local = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
    let updatedRec: DisciplineRecord | null = null;
    const nextList = local.map(r => {
      if (r.id !== id) return r;
      updatedRec = hydrateDisciplineRecord({ ...r, ...fullPayload });
      return updatedRec;
    });
    writeLocal(LOCAL_DISCIPLINES_KEY, nextList);
    return { record: updatedRec };
  }

  try {
    const primary = await supabase
      .from('worker_disciplines')
      .update(fullPayload)
      .eq('id', id)
      .select(DISCIPLINE_EXT_COLS)
      .single();
    let data: unknown = primary.data;
    let error: { message?: string; code?: string } | null = primary.error;

    if (error && isMissingColumnErr(error)) {
      _disciplineExtColsMissing = true;
      const retry = await supabase
        .from('worker_disciplines')
        .update(fallbackPayload)
        .eq('id', id)
        .select(DISCIPLINE_BASE_COLS)
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) return { record: null, error: error.message };

    const rec = hydrateDisciplineRecord(data as DisciplineRecord);
    invalidateDisciplinesCache();
    const local = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
    writeLocal(LOCAL_DISCIPLINES_KEY, local.map(r => (r.id === id ? rec : r)));
    return { record: rec };
  } catch (err) {
    return {
      record: null,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase',
    };
  }
}

export async function updateDisciplineStatus(
  id: string,
  status: 'open' | 'resolved'
): Promise<{ ok: boolean; error?: string }> {
  const supabase = createClient();
  const local = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
  const updatedLocal = local.map(r => (r.id === id ? { ...r, status } : r));
  writeLocal(LOCAL_DISCIPLINES_KEY, updatedLocal);

  if (id.startsWith('local-disc-')) return { ok: true };

  try {
    const { error } = await supabase
      .from('worker_disciplines')
      .update({ status })
      .eq('id', id);
    if (error) return { ok: false, error: error.message };
    invalidateDisciplinesCache();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối' };
  }
}

export async function deleteDisciplineRecord(id: string): Promise<{ ok: boolean; error?: string }> {
  const supabase = createClient();
  const local = readLocal<DisciplineRecord>(LOCAL_DISCIPLINES_KEY);
  const existing = local.find(r => r.id === id) || _disciplinesCache?.data.find(r => r.id === id);
  writeLocal(LOCAL_DISCIPLINES_KEY, local.filter(r => r.id !== id));

  if (id.startsWith('local-disc-')) return { ok: true };

  try {
    const storagePaths = extractEvidenceStoragePaths(existing?.evidence_photos);
    const { error } = await supabase.from('worker_disciplines').delete().eq('id', id);
    if (error) return { ok: false, error: error.message };
    invalidateDisciplinesCache();
    if (storagePaths.length > 0) {
      void supabase.storage.from(DISCIPLINE_EVIDENCE_BUCKET).remove(storagePaths).catch(() => {});
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối' };
  }
}

const BLACKLIST_CACHE_TTL_MS = 60_000;
let _blacklistCache: { data: BlacklistRecord[]; tableMissing: boolean } | null = null;
let _blacklistCacheAt = 0;
let _blacklistInflight: Promise<{ data: BlacklistRecord[]; tableMissing: boolean }> | null = null;

export function invalidateBlacklistCache(): void {
  _blacklistCache = null;
  _blacklistCacheAt = 0;
}

export async function fetchBlacklist(forceRefresh = false): Promise<{
  data: BlacklistRecord[];
  tableMissing: boolean;
}> {
  const now = Date.now();
  if (!forceRefresh && _blacklistCache && now - _blacklistCacheAt < BLACKLIST_CACHE_TTL_MS) {
    return _blacklistCache;
  }
  if (!forceRefresh && _blacklistInflight) {
    return _blacklistInflight;
  }

  _blacklistInflight = (async () => {
    const supabase = createClient();
    try {
      const PAGE_SIZE = 1000;
      const MAX_ROWS = 5000;
      const collected: BlacklistRecord[] = [];
      let error: { message?: string; code?: string } | null = null;
      for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
        const pageRes = await supabase
          .from('worker_blacklist')
          .select(BLACKLIST_COLS)
          .order('created_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (pageRes.error) {
          error = pageRes.error;
          break;
        }
        const batch = (pageRes.data || []) as BlacklistRecord[];
        collected.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }

      if (error && collected.length === 0) {
        const res = {
          data: readLocal<BlacklistRecord>(LOCAL_BLACKLIST_KEY),
          tableMissing: isMissingTableErr(error),
        };
        if (res.tableMissing) {
          _blacklistCache = res;
          _blacklistCacheAt = Date.now();
        }
        return res;
      }

      const list = collected;
      writeLocal(LOCAL_BLACKLIST_KEY, list);
      const res = { data: list, tableMissing: false };
      _blacklistCache = res;
      _blacklistCacheAt = Date.now();
      return res;
    } catch {
      return {
        data: readLocal<BlacklistRecord>(LOCAL_BLACKLIST_KEY),
        tableMissing: false,
      };
    } finally {
      _blacklistInflight = null;
    }
  })();

  return _blacklistInflight;
}

export async function addToBlacklist(input: {
  cccd: string;
  ma_nv?: string;
  ho_va_ten: string;
  don_vi?: string;
  reason: string;
  severity: 'permanent' | 'temporary';
  banned_until?: string | null;
  banned_by: string;
  banned_by_email?: string;
}): Promise<{ record: BlacklistRecord | null; error?: string; tableMissing?: boolean }> {
  const supabase = createClient();
  const normCccd = normalizeIdCode(input.cccd);
  if (!normCccd) {
    return { record: null, error: 'Số CCCD là bắt buộc để chốt chặn Danh sách Đen.' };
  }

  const payload = {
    cccd: normCccd,
    ma_nv: (input.ma_nv || '').trim(),
    ho_va_ten: input.ho_va_ten.trim(),
    don_vi: (input.don_vi || '').trim(),
    reason: input.reason.trim(),
    severity: input.severity,
    banned_until: input.severity === 'temporary' && input.banned_until ? input.banned_until : null,
    is_active: true,
    banned_by: input.banned_by,
    banned_by_email: input.banned_by_email || '',
  };

  try {
    const { data, error } = await supabase
      .from('worker_blacklist')
      .insert(payload)
      .select(BLACKLIST_COLS)
      .single();

    if (error) {
      if (isMissingTableErr(error)) {
        const localRec: BlacklistRecord = {
          ...payload,
          id: `local-bl-${Date.now()}`,
          created_at: new Date().toISOString(),
        };
        const existing = readLocal<BlacklistRecord>(LOCAL_BLACKLIST_KEY);
        writeLocal(LOCAL_BLACKLIST_KEY, [localRec, ...existing]);
        return { record: localRec, tableMissing: true };
      }
      return { record: null, error: error.message };
    }

    const rec = data as BlacklistRecord;
    invalidateBlacklistCache();
    const existing = readLocal<BlacklistRecord>(LOCAL_BLACKLIST_KEY);
    writeLocal(LOCAL_BLACKLIST_KEY, [rec, ...existing.filter(r => r.id !== rec.id)]);
    return { record: rec };
  } catch (err) {
    return {
      record: null,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Supabase',
    };
  }
}

export async function revokeBlacklistRecord(
  id: string,
  revokedBy: string,
  revokeNote: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = createClient();
  const nowIso = new Date().toISOString();
  const local = readLocal<BlacklistRecord>(LOCAL_BLACKLIST_KEY);
  writeLocal(
    LOCAL_BLACKLIST_KEY,
    local.map(r =>
      r.id === id
        ? { ...r, is_active: false, revoked_by: revokedBy, revoked_at: nowIso, revoke_note: revokeNote }
        : r
    )
  );

  if (id.startsWith('local-bl-')) return { ok: true };

  try {
    const { error } = await supabase
      .from('worker_blacklist')
      .update({
        is_active: false,
        revoked_by: revokedBy,
        revoked_at: nowIso,
        revoke_note: revokeNote.trim(),
      })
      .eq('id', id);

    if (error) return { ok: false, error: error.message };
    invalidateBlacklistCache();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối' };
  }
}

/**
 * Matches a worker's CCCD or MaNV against an already loaded blacklist array (fast synchronous check for Excel Import / QR Approval / Form).
 */
export function matchBlacklistInMemory(
  blacklist: BlacklistRecord[],
  cccd?: string | null,
  maNv?: string | null
): BlacklistCheckResult {
  const normCccd = normalizeIdCode(cccd);
  const normMa = normalizeMaNvKey(maNv);
  if (!normCccd && !normMa) {
    return { isBanned: false, reason: '', severity: '', bannedUntil: null };
  }

  for (const rec of blacklist) {
    if (!isBlacklistRecordEffective(rec)) continue;
    const recCccd = normalizeIdCode(rec.cccd);
    const recMa = normalizeMaNvKey(rec.ma_nv);
    if ((normCccd && recCccd && normCccd === recCccd) || (normMa && recMa && normMa === recMa)) {
      return {
        isBanned: true,
        reason: rec.reason,
        severity: rec.severity,
        bannedUntil: rec.banned_until || null,
        matchedRecord: rec,
      };
    }
  }
  return { isBanned: false, reason: '', severity: '', bannedUntil: null };
}

/**
 * Public-safe Blacklist check using SECURITY DEFINER RPC `check_blacklist_cccd`
 * for anonymous `/register` gate without exposing any PII.
 */
export async function checkBlacklistPublic(
  cccd?: string | null,
  maNv?: string | null
): Promise<BlacklistCheckResult> {
  const normCccd = normalizeIdCode(cccd);
  const normMa = normalizeMaNvKey(maNv);
  if (!normCccd && !normMa) {
    return { isBanned: false, reason: '', severity: '', bannedUntil: null };
  }

  const supabase = createClient();
  try {
    const { data, error } = await supabase.rpc('check_blacklist_cccd', {
      p_cccd: normCccd,
      p_ma_nv: normMa,
    });
    if (!error && Array.isArray(data) && data.length > 0) {
      const row = data[0] as {
        is_banned?: boolean;
        reason?: string;
        severity?: 'permanent' | 'temporary';
        banned_until?: string | null;
      };
      if (row.is_banned) {
        return {
          isBanned: true,
          reason: row.reason || 'Thuộc danh sách hạn chế lưu trú KTX',
          severity: row.severity || 'permanent',
          bannedUntil: row.banned_until || null,
        };
      }
      return { isBanned: false, reason: '', severity: '', bannedUntil: null };
    }
  } catch {
    // RPC may not be migrated yet — check local cache fallback for same-device testing
  }

  const localList = readLocal<BlacklistRecord>(LOCAL_BLACKLIST_KEY);
  return matchBlacklistInMemory(localList, normCccd, normMa);
}

/**
 * Ghost Worker Detector:
 * Compares active residents against recent `attendance_sessions` & `attendance_records`.
 * Identifies workers who have been assigned a bed since before the sessions,
 * match each session's scope (KTX / Day / Room), yet were absent repeatedly.
 */
export async function detectGhostWorkers(
  workers: Worker[],
  minMissedThreshold = 2
): Promise<{
  candidates: GhostWorkerCandidate[];
  sessionsAnalyzed: number;
  latestSessionDate: string | null;
  error?: string;
}> {
  const supabase = createClient();
  try {
    const { data: sessions, error: sessErr } = await supabase
      .from('attendance_sessions')
      .select('id, session_date, zone_ktx, zone_day, zone_phong')
      .order('session_date', { ascending: false })
      .limit(12);

    if (sessErr) {
      return {
        candidates: [],
        sessionsAnalyzed: 0,
        latestSessionDate: null,
        error: isMissingTableErr(sessErr) ? undefined : sessErr.message,
      };
    }

    const sessionList = (sessions || []) as {
      id: string;
      session_date: string;
      zone_ktx: string;
      zone_day: string;
      zone_phong: string;
    }[];

    if (sessionList.length === 0) {
      return { candidates: [], sessionsAnalyzed: 0, latestSessionDate: null };
    }

    const sessionIds = sessionList.map(s => s.id);
    const PAGE_SIZE = 1000;
    const MAX_RECORDS = 15000;
    const records: Array<{ session_id: string; ma_nv?: string | null; ho_va_ten?: string | null }> = [];
    let recErr: { message: string } | null = null;

    for (let from = 0; from < MAX_RECORDS; from += PAGE_SIZE) {
      const { data: batch, error: batchErr } = await supabase
        .from('attendance_records')
        .select('session_id, ma_nv, ho_va_ten')
        .in('session_id', sessionIds)
        .in('status', ['present', 'excused'])
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (batchErr) {
        recErr = batchErr;
        break;
      }
      const typed = (batch || []) as Array<{ session_id: string; ma_nv?: string | null; ho_va_ten?: string | null }>;
      records.push(...typed);
      if (typed.length < PAGE_SIZE) break;
    }

    if (recErr && records.length === 0) {
      return {
        candidates: [],
        sessionsAnalyzed: sessionList.length,
        latestSessionDate: sessionList[0]?.session_date || null,
        error: recErr.message,
      };
    }

    // Build set of checked-in identifiers per session
    const presentBySession = new Map<string, Set<string>>();
    (records || []).forEach((r: { session_id: string; ma_nv?: string | null; ho_va_ten?: string | null }) => {
      if (!presentBySession.has(r.session_id)) {
        presentBySession.set(r.session_id, new Set<string>());
      }
      const set = presentBySession.get(r.session_id)!;
      const ma = normalizeMaNvKey(r.ma_nv);
      const name = (r.ho_va_ten || '').trim().toLowerCase();
      if (ma) set.add(`ma:${ma}`);
      if (name) set.add(`name:${name}`);
    });

    const activeWorkers = workers.filter(
      w =>
        !w.ngayRaKTX &&
        !w.ghiChu?.includes('[Đã Check-out') &&
        !w.ghiChu?.includes('[CHECKOUT]')
    );

    const candidates: GhostWorkerCandidate[] = [];

    for (const w of activeWorkers) {
      const wKtx = (w.ktx || '').trim().toLowerCase();
      const wDay = (w.day || '').trim().toLowerCase();
      const wRoom = normalizeRoomLabel(w.phongSo);
      const wMa = normalizeMaNvKey(w.maNV);
      const wName = (w.hoVaTen || '').trim().toLowerCase();
      const enteredDate = parseVNDateSafe(w.ngayVaoKTX || w.createdAt);

      let totalSessionsInScope = 0;
      let missedCount = 0;
      let consecutiveMissed = 0;
      let streakOpen = true;
      let lastPresentDate: string | null = null;

      for (const s of sessionList) {
        // Skip sessions before worker entered KTX
        if (enteredDate && s.session_date) {
          const sDate = new Date(`${s.session_date}T23:59:59+07:00`);
          if (!Number.isNaN(sDate.getTime()) && enteredDate.getTime() > sDate.getTime()) {
            continue;
          }
        }

        // Check if worker is in this session's target zone
        const zKtx = (s.zone_ktx || '').trim().toLowerCase();
        const zDay = (s.zone_day || '').trim().toLowerCase();
        const zRoom = normalizeRoomLabel(s.zone_phong);
        if (zKtx && zKtx !== wKtx) continue;
        if (zDay && zDay !== wDay) continue;
        if (zRoom && zRoom !== wRoom) continue;

        totalSessionsInScope++;
        const presentSet = presentBySession.get(s.id);
        const isPresent = Boolean(
          presentSet &&
            ((wMa && presentSet.has(`ma:${wMa}`)) || (wName && presentSet.has(`name:${wName}`)))
        );

        if (isPresent) {
          if (!lastPresentDate) lastPresentDate = s.session_date;
          streakOpen = false;
        } else {
          missedCount++;
          if (streakOpen) consecutiveMissed++;
        }
      }

      if (consecutiveMissed >= minMissedThreshold) {
        candidates.push({
          worker: w,
          totalSessionsInScope,
          missedCount,
          consecutiveMissed,
          lastPresentDate,
          riskLevel: consecutiveMissed >= 3 ? 'high' : 'medium',
        });
      }
    }

    candidates.sort((a, b) => {
      if (b.consecutiveMissed !== a.consecutiveMissed) {
        return b.consecutiveMissed - a.consecutiveMissed;
      }
      return b.missedCount - a.missedCount;
    });

    return {
      candidates,
      sessionsAnalyzed: sessionList.length,
      latestSessionDate: sessionList[0]?.session_date || null,
    };
  } catch (err) {
    return {
      candidates: [],
      sessionsAnalyzed: 0,
      latestSessionDate: null,
      error: err instanceof Error ? err.message : 'Lỗi quét dữ liệu điểm danh',
    };
  }
}

export interface LegacyEvidenceMigrationResult {
  ok: boolean;
  scannedRows: number;
  migratedRows: number;
  migratedPhotos: number;
  freedBytesEstimate: number;
  bucketUnavailable?: boolean;
  error?: string;
}

/**
 * Migrates legacy base64 data URIs in worker_disciplines.evidence_photos
 * into the `discipline-evidence` Supabase Storage bucket to reclaim Postgres space.
 * Safe to run repeatedly; skips photos already stored as HTTPS URLs.
 */
export async function migrateLegacyEvidencePhotosToStorage(
  maxRowsPerRun = 100
): Promise<LegacyEvidenceMigrationResult> {
  const supabase = createClient();
  let scannedRows = 0;
  let migratedRows = 0;
  let migratedPhotos = 0;
  let freedBytesEstimate = 0;

  try {
    const { data, error } = await supabase
      .from('worker_disciplines')
      .select('id, evidence_photos')
      .not('evidence_photos', 'is', null)
      .order('created_at', { ascending: false })
      .limit(Math.min(Math.max(maxRowsPerRun, 1), 300));

    if (error) {
      if (isMissingColumnErr(error) || isMissingTableErr(error)) {
        return { ok: true, scannedRows: 0, migratedRows: 0, migratedPhotos: 0, freedBytesEstimate: 0 };
      }
      return { ok: false, scannedRows, migratedRows, migratedPhotos, freedBytesEstimate, error: error.message };
    }

    const rows = (data || []) as Array<{ id: string; evidence_photos?: unknown }>;
    scannedRows = rows.length;

    for (const row of rows) {
      if (!Array.isArray(row.evidence_photos) || row.evidence_photos.length === 0) continue;
      const photos = row.evidence_photos.filter((p): p is string => typeof p === 'string' && p.length > 0);
      const hasLegacyBase64 = photos.some(p => p.startsWith('data:image/'));
      if (!hasLegacyBase64) continue;

      const updatedUrls: string[] = [];
      let rowMigratedCount = 0;

      for (const photo of photos) {
        if (!photo.startsWith('data:image/')) {
          updatedUrls.push(photo);
          continue;
        }
        const blob = dataUrlToBlob(photo);
        if (!blob) {
          updatedUrls.push(photo);
          continue;
        }
        const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
        const objectPath = `legacy/${row.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from(DISCIPLINE_EVIDENCE_BUCKET)
          .upload(objectPath, blob, { contentType: blob.type || 'image/jpeg', upsert: false });

        if (uploadErr) {
          const msg = String(uploadErr.message || '').toLowerCase();
          if (msg.includes('bucket') || msg.includes('not found')) {
            return {
              ok: false,
              scannedRows,
              migratedRows,
              migratedPhotos,
              freedBytesEstimate,
              bucketUnavailable: true,
              error: 'Bucket discipline-evidence chưa được tạo. Vui lòng chạy migration 20261224120000 trước.',
            };
          }
          updatedUrls.push(photo);
          continue;
        }

        const { data: pubData } = supabase.storage
          .from(DISCIPLINE_EVIDENCE_BUCKET)
          .getPublicUrl(objectPath);
        if (pubData?.publicUrl) {
          updatedUrls.push(pubData.publicUrl);
          rowMigratedCount += 1;
          freedBytesEstimate += photo.length;
        } else {
          updatedUrls.push(photo);
        }
      }

      if (rowMigratedCount > 0) {
        const { error: updErr } = await supabase
          .from('worker_disciplines')
          .update({ evidence_photos: updatedUrls })
          .eq('id', row.id);
        if (!updErr) {
          migratedRows += 1;
          migratedPhotos += rowMigratedCount;
        }
      }
    }

    if (migratedRows > 0) invalidateDisciplinesCache();
    return { ok: true, scannedRows, migratedRows, migratedPhotos, freedBytesEstimate };
  } catch (err) {
    return {
      ok: false,
      scannedRows,
      migratedRows,
      migratedPhotos,
      freedBytesEstimate,
      error: err instanceof Error ? err.message : 'Lỗi chuyển ảnh kỷ luật sang Storage',
    };
  }
}

