'use client';

import { createClient } from '@/lib/supabase/client';
import { fetchSystemSetting, saveSystemSetting } from '@/lib/systemSettings';
import type { Worker } from '@/data/workers';
import { isActiveResident, removeAccents } from '@/data/workers';
import { buildRoomKey, fetchFacilitiesList, formatRoomDisplay, normalizeRoomLabel } from '@/lib/facilityCapacity';
import { normalizeBedLabel, syncBedForWorkerSave, releaseBedByLocation } from '@/lib/bedSync';
import { findActiveReservationForBed } from '@/lib/bedReservations';
import { fetchRoomLocks, isRoomLockedInMap, setRoomLockState } from '@/lib/roomLocks';
import { normalizeGender } from '@/lib/roomGender';

export type WorkflowProposalType = 'cross_block_transfer' | 'room_unlock' | 'bed_reclaim';
export type WorkflowProposalStatus = 'pending' | 'approved' | 'rejected';

export interface WorkflowProposalRecord {
  id: string;
  proposal_type: WorkflowProposalType;
  status: WorkflowProposalStatus;
  // Worker info (for cross_block_transfer / bed_reclaim)
  worker_id?: string | null;
  worker_name?: string;
  worker_ma_nv?: string;
  worker_gender?: string;
  // Source location
  source_ktx: string;
  source_day: string;
  source_room: string;
  source_bed?: string;
  // Target location (for cross_block_transfer / room_unlock)
  target_ktx: string;
  target_day: string;
  target_room: string;
  target_bed?: string;
  reason: string;
  // Actors
  requested_by_id: string;
  requested_by_name: string;
  requested_at: string;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  review_note?: string | null;
}

const SETTING_KEY = 'workflow_proposals_v1';
const LOCAL_KEY = 'ktx_workflow_proposals_v1';
export const WORKFLOW_PROPOSALS_UPDATED_EVENT = 'ktx_workflow_proposals_updated';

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

function readLocal(): WorkflowProposalRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WorkflowProposalRecord[]) : [];
  } catch {
    return [];
  }
}

const WORKFLOW_PROPOSAL_COLUMNS =
  'id, proposal_type, status, worker_id, worker_name, worker_ma_nv, worker_gender, source_ktx, source_day, source_room, source_bed, target_ktx, target_day, target_room, target_bed, reason, requested_by_id, requested_by_name, requested_at, reviewed_by_name, reviewed_at, review_note';

function writeLocal(list: WorkflowProposalRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 80)));
    window.dispatchEvent(new CustomEvent(WORKFLOW_PROPOSALS_UPDATED_EVENT));
  } catch {}
}

export async function fetchWorkflowProposals(): Promise<WorkflowProposalRecord[]> {
  if (shouldTryTable()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('workflow_proposals')
        .select(WORKFLOW_PROPOSAL_COLUMNS)
        .order('requested_at', { ascending: false })
        .limit(300);

      if (!error && Array.isArray(data)) {
        _tableMissing = false;
        const rows = data as WorkflowProposalRecord[];
        writeLocal(rows);
        return rows;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true;
        _tableMissingCheckedAt = Date.now();
      }
    } catch {
      // fallback
    }
  }

  try {
    const remote = await fetchSystemSetting<WorkflowProposalRecord[]>(SETTING_KEY);
    if (remote.found && Array.isArray(remote.value)) {
      writeLocal(remote.value);
      return remote.value;
    }
  } catch {
    // local
  }
  return readLocal();
}

export async function createWorkflowProposal(
  input: Omit<WorkflowProposalRecord, 'id' | 'status' | 'requested_at' | 'reviewed_by_name' | 'reviewed_at' | 'review_note'>
): Promise<WorkflowProposalRecord> {
  const nowIso = new Date().toISOString();
  const draft: WorkflowProposalRecord = {
    ...input,
    id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    status: 'pending',
    requested_at: nowIso,
    reviewed_by_name: null,
    reviewed_at: null,
    review_note: null,
  };

  if (shouldTryTable()) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('workflow_proposals')
        .insert({
          proposal_type: input.proposal_type,
          status: 'pending',
          worker_id: input.worker_id || null,
          worker_name: input.worker_name || '',
          worker_ma_nv: input.worker_ma_nv || '',
          worker_gender: input.worker_gender || '',
          source_ktx: input.source_ktx || '',
          source_day: input.source_day || '',
          source_room: normalizeRoomLabel(input.source_room || '') || input.source_room || '',
          source_bed: normalizeBedLabel(input.source_bed || '') || input.source_bed || '',
          target_ktx: input.target_ktx || '',
          target_day: input.target_day || '',
          target_room: normalizeRoomLabel(input.target_room || '') || input.target_room || '',
          target_bed: normalizeBedLabel(input.target_bed || '') || input.target_bed || '',
          reason: input.reason.trim(),
          requested_by_id: input.requested_by_id,
          requested_by_name: input.requested_by_name,
          requested_at: nowIso,
        })
        .select(WORKFLOW_PROPOSAL_COLUMNS)
        .single();

      if (!error && data) {
        _tableMissing = false;
        const created = data as WorkflowProposalRecord;
        const local = readLocal();
        writeLocal([created, ...local.filter(p => p.id !== created.id)]);
        return created;
      }
      if (isMissingTableErr(error)) {
        _tableMissing = true;
        _tableMissingCheckedAt = Date.now();
      } else if (error) {
        throw new Error(error.message);
      }
    } catch (err) {
      if (_tableMissing !== true) throw err;
    }
  }

  const remote = await fetchSystemSetting<WorkflowProposalRecord[]>(SETTING_KEY).catch(() => ({
    found: false,
    value: null,
  }));
  const base = (remote.found && Array.isArray(remote.value) ? remote.value : null) || readLocal();
  const next = [draft, ...base].slice(0, 300);
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return draft;
}

async function persistProposalStatus(
  id: string,
  status: WorkflowProposalStatus,
  reviewerName: string,
  reviewNote: string
): Promise<WorkflowProposalRecord | null> {
  const nowIso = new Date().toISOString();
  if (_tableMissing !== true && !id.startsWith('prop-')) {
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from('workflow_proposals')
        .update({
          status,
          reviewed_by_name: reviewerName,
          reviewed_at: nowIso,
          review_note: reviewNote,
        })
        .eq('id', id)
        .select(WORKFLOW_PROPOSAL_COLUMNS)
        .single();

      if (!error && data) {
        _tableMissing = false;
        const updated = data as WorkflowProposalRecord;
        writeLocal(readLocal().map(p => (p.id === id ? updated : p)));
        return updated;
      }
      if (isMissingTableErr(error)) _tableMissing = true;
    } catch {
      // fallback
    }
  }

  const local = readLocal();
  let updated: WorkflowProposalRecord | null = null;
  const next = local.map(p => {
    if (p.id !== id) return p;
    updated = {
      ...p,
      status,
      reviewed_by_name: reviewerName,
      reviewed_at: nowIso,
      review_note: reviewNote,
    };
    return updated;
  });
  writeLocal(next);
  await saveSystemSetting(SETTING_KEY, next);
  return updated;
}

export async function rejectWorkflowProposal(
  id: string,
  reviewerName: string,
  reviewNote: string
): Promise<WorkflowProposalRecord | null> {
  return persistProposalStatus(id, 'rejected', reviewerName, reviewNote || 'Từ chối phê duyệt');
}

/**
 * Approves and atomically executes a proposal:
 * - `cross_block_transfer`: re-verifies target lock, target bed vacancy & room gender compatibility live, then moves worker + syncs `beds`.
 * - `room_unlock`: unlocks the room via `setRoomLock(..., null)`.
 * - `bed_reclaim`: releases worker's bed assignment (keeps profile intact as unbedded so admin can review/checkout).
 */
export async function approveWorkflowProposal(
  proposal: WorkflowProposalRecord,
  reviewerName: string,
  allWorkers: Worker[],
  reviewNote = 'Đã duyệt và thực thi'
): Promise<{ ok: boolean; error?: string; updated?: WorkflowProposalRecord | null; auditSummary: string }> {
  const supabase = createClient();

  if (proposal.proposal_type === 'room_unlock') {
    const currentLocks = await fetchRoomLocks(true).catch(() => ({}));
    await setRoomLockState(
      currentLocks,
      proposal.target_ktx,
      proposal.target_day,
      proposal.target_room,
      false,
      { updatedBy: reviewerName }
    );
    const updated = await persistProposalStatus(proposal.id, 'approved', reviewerName, reviewNote);
    return {
      ok: true,
      updated,
      auditSummary: `Duyệt mở khóa phòng ${proposal.target_ktx} · ${proposal.target_day} · ${formatRoomDisplay(
        proposal.target_room
      )} (Đề xuất: ${proposal.requested_by_name} | Duyệt: ${reviewerName})`,
    };
  }

  // Primary atomic path: single DB transaction for cross_block_transfer & bed_reclaim (prevents double-approve)
  if (
    (proposal.proposal_type === 'cross_block_transfer' || proposal.proposal_type === 'bed_reclaim') &&
    Boolean(proposal.id && proposal.id.trim().length > 0)
  ) {
    const { data: rpcData, error: rpcErr } = await supabase.rpc('approve_workflow_proposal_atomic', {
      p_proposal_id: proposal.id,
      p_reviewer_name: reviewerName,
      p_review_note: reviewNote,
    });
    const isMissingRpc =
      rpcErr &&
      (rpcErr.code === 'PGRST202' ||
        rpcErr.code === '42883' ||
        String(rpcErr.message || '').toLowerCase().includes('could not find the function'));
    if (!isMissingRpc) {
      if (rpcErr) {
        return { ok: false, error: rpcErr.message || 'Không thể duyệt đề xuất.', auditSummary: '' };
      }
      const res = rpcData as { ok?: boolean; error?: string } | null;
      if (!res || res.ok === false) {
        return { ok: false, error: res?.error || 'Đề xuất đã được xử lý hoặc không hợp lệ.', auditSummary: '' };
      }
      const local = readLocal();
      const updatedRec: WorkflowProposalRecord = {
        ...proposal,
        status: 'approved',
        reviewed_by_name: reviewerName,
        reviewed_at: new Date().toISOString(),
        review_note: reviewNote,
      };
      writeLocal(local.map(p => (p.id === proposal.id ? updatedRec : p)));
      return {
        ok: true,
        updated: updatedRec,
        auditSummary:
          proposal.proposal_type === 'cross_block_transfer'
            ? `Duyệt chuyển liên dãy: ${proposal.worker_name} → ${proposal.target_day} · ${formatRoomDisplay(proposal.target_room)}${proposal.target_bed ? ` (G${proposal.target_bed})` : ''} (Đề xuất: ${proposal.requested_by_name} | Duyệt: ${reviewerName})`
            : `Duyệt thu hồi giường trống: ${proposal.worker_name} tại ${proposal.source_day} · ${formatRoomDisplay(proposal.source_room)} G${proposal.source_bed || '—'} (Đề xuất: ${proposal.requested_by_name} | Duyệt: ${reviewerName})`,
      };
    }
  }

  if (proposal.proposal_type === 'cross_block_transfer') {
    if (!proposal.worker_id) {
      return { ok: false, error: 'Thiếu mã công nhân để chuyển phòng.', auditSummary: '' };
    }
    const targetKtx = proposal.target_ktx.trim();
    const targetDay = proposal.target_day.trim();
    const targetRoom = normalizeRoomLabel(proposal.target_room) || proposal.target_room.trim();
    const targetBed = normalizeBedLabel(proposal.target_bed || '') || (proposal.target_bed || '').trim();

    if (!targetKtx || !targetDay || !targetRoom) {
      return { ok: false, error: 'Thiếu thông tin phòng đích để thực thi chuyển phòng.', auditSummary: '' };
    }

    // 1. Live room lock check
    const locks = await fetchRoomLocks(true).catch(() => ({}));
    if (isRoomLockedInMap(locks, targetKtx, targetDay, targetRoom)) {
      return {
        ok: false,
        error: `Phòng đích ${targetDay} · ${formatRoomDisplay(targetRoom)} đang bị khóa. Cần mở khóa trước khi chuyển.`,
        auditSummary: '',
      };
    }

    // 2. Live gender + facility eligibility + capacity + bed maintenance/reservation checks
    const targetOccupants = allWorkers.filter(
      w =>
        w.id !== proposal.worker_id &&
        isActiveResident(w) &&
        (w.ktx || '').trim() === targetKtx &&
        (w.day || '').trim() === targetDay &&
        normalizeRoomLabel(w.phongSo || '') === targetRoom
    );

    const facilitiesList = await fetchFacilitiesList(false).catch(() => []);
    const targetRoomKey = buildRoomKey(targetKtx, targetDay, targetRoom);
    const matchedFac = facilitiesList.find(
      f => buildRoomKey(f.ktx || '', f.day || '', f.phong_khu_vuc || '') === targetRoomKey
    );
    if (matchedFac) {
      if ((matchedFac.room_type || 'accommodation') === 'functional') {
        return {
          ok: false,
          error: `Từ chối tự động: Phòng "${matchedFac.phong_khu_vuc}" là Phòng chức năng, không thể xếp lưu trú.`,
          auditSummary: '',
        };
      }
      if (matchedFac.is_visible === false) {
        return {
          ok: false,
          error: `Từ chối tự động: Phòng "${matchedFac.phong_khu_vuc}" đang ở trạng thái Ẩn.`,
          auditSummary: '',
        };
      }
      const cap = Number(matchedFac.giuong ?? 0);
      if (cap <= 0) {
        return {
          ok: false,
          error: `Từ chối tự động: Phòng "${matchedFac.phong_khu_vuc}" hiện có 0 giường (chưa lắp đặt).`,
          auditSummary: '',
        };
      }
      if (targetOccupants.length >= cap) {
        return {
          ok: false,
          error: `Từ chối tự động: Phòng đích ${targetDay} · ${formatRoomDisplay(targetRoom)} đã đủ định mức (${targetOccupants.length}/${cap} người).`,
          auditSummary: '',
        };
      }
    }

    const workerGender = normalizeGender(proposal.worker_gender);
    if (workerGender === 'nam' && targetOccupants.some(w => normalizeGender(w.gioiTinh) === 'nu')) {
      return {
        ok: false,
        error: `Từ chối tự động: Phòng đích ${targetDay} · ${formatRoomDisplay(targetRoom)} đang có công nhân Nữ.`,
        auditSummary: '',
      };
    }
    if (workerGender === 'nu' && targetOccupants.some(w => normalizeGender(w.gioiTinh) === 'nam')) {
      return {
        ok: false,
        error: `Từ chối tự động: Phòng đích ${targetDay} · ${formatRoomDisplay(targetRoom)} đang có công nhân Nam.`,
        auditSummary: '',
      };
    }

    const existingWorker = allWorkers.find(w => w.id === proposal.worker_id);

    if (targetBed) {
      const occupant = targetOccupants.find(w => normalizeBedLabel(w.giuong || '') === targetBed);
      if (occupant) {
        return {
          ok: false,
          error: `Giường ${targetBed} tại ${targetDay} · ${formatRoomDisplay(targetRoom)} vừa có người (${occupant.hoVaTen}).`,
          auditSummary: '',
        };
      }

      // Live DB bed status check (maintenance / concurrent occupancy)
      const { data: roomBeds } = await supabase
        .from('beds')
        .select('phong_so, giuong, status, worker_id, ho_va_ten')
        .eq('ktx', targetKtx)
        .eq('day', targetDay);
      const matchedBed = (roomBeds || []).find(
        (b: any) =>
          normalizeRoomLabel(b.phong_so || '') === targetRoom &&
          normalizeBedLabel(b.giuong || '') === targetBed
      );
      if (matchedBed) {
        if (matchedBed.status === 'maintenance') {
          return {
            ok: false,
            error: `Từ chối tự động: Giường ${targetBed} tại ${targetDay} · ${formatRoomDisplay(targetRoom)} đang bảo trì.`,
            auditSummary: '',
          };
        }
        if (matchedBed.status === 'occupied' && matchedBed.worker_id && matchedBed.worker_id !== proposal.worker_id) {
          return {
            ok: false,
            error: `Từ chối tự động: Giường ${targetBed} tại ${targetDay} · ${formatRoomDisplay(targetRoom)} vừa có ${matchedBed.ho_va_ten || 'người khác'} ở.`,
            auditSummary: '',
          };
        }
      }

      // Live active bed reservation check
      const activeRes = await findActiveReservationForBed(
        { ktx: targetKtx, day: targetDay, phong_so: targetRoom, giuong: targetBed },
        supabase
      );
      if (activeRes) {
        const workerUnitNorm = removeAccents((existingWorker?.donVi || '').trim()).toLowerCase();
        const resGroupNorm = removeAccents((activeRes.group_name || '').trim()).toLowerCase();
        const isSameGroup =
          Boolean(workerUnitNorm && resGroupNorm) &&
          (resGroupNorm.includes(workerUnitNorm) || workerUnitNorm.includes(resGroupNorm));
        if (!isSameGroup) {
          return {
            ok: false,
            error: `Từ chối tự động: Giường ${targetBed} tại ${targetDay} · ${formatRoomDisplay(targetRoom)} đang được giữ chỗ cho đoàn "${activeRes.group_name}" (dự kiến ${activeRes.expected_date}).`,
            auditSummary: '',
          };
        }
      }
    }

    // 3. Execute transfer on `workers` + sync `beds`
    const { error: updErr } = await supabase
      .from('workers')
      .update({
        ktx: targetKtx,
        day: targetDay,
        phong_so: targetRoom,
        giuong: targetBed,
        khoa_tra_cuu: `${targetKtx}|${targetDay}|${targetRoom}`,
        updated_at: new Date().toISOString(),
      })
      .eq('id', proposal.worker_id);

    if (updErr) {
      return { ok: false, error: `Không thể chuyển phòng trên máy chủ: ${updErr.message}`, auditSummary: '' };
    }

    if (proposal.source_ktx && proposal.source_day && proposal.source_room && proposal.source_bed) {
      await releaseBedByLocation(supabase, {
        workerIds: [proposal.worker_id],
        ktx: proposal.source_ktx,
        day: proposal.source_day,
        phongSo: proposal.source_room,
        giuong: proposal.source_bed,
      }).catch(() => {});
    }

    if (targetBed) {
      const nextWorker: Worker = existingWorker
        ? {
            ...existingWorker,
            ktx: targetKtx,
            day: targetDay,
            phongSo: targetRoom,
            giuong: targetBed,
            ngayRaKTX: '',
          }
        : ({
            id: proposal.worker_id,
            maNV: proposal.worker_ma_nv || '',
            hoVaTen: proposal.worker_name || '',
            ktx: targetKtx,
            day: targetDay,
            phongSo: targetRoom,
            giuong: targetBed,
            gioiTinh: proposal.worker_gender || 'Nam',
            ngayRaKTX: '',
          } as Worker);
      await syncBedForWorkerSave(supabase, existingWorker, nextWorker).catch(() => {});
    }

    const updated = await persistProposalStatus(proposal.id, 'approved', reviewerName, reviewNote);
    return {
      ok: true,
      updated,
      auditSummary: `Duyệt chuyển liên dãy: ${proposal.worker_name} từ ${proposal.source_day} · ${formatRoomDisplay(
        proposal.source_room
      )} → ${targetDay} · ${formatRoomDisplay(targetRoom)}${targetBed ? ` (G${targetBed})` : ''} (Đề xuất: ${
        proposal.requested_by_name
      } | Duyệt: ${reviewerName})`,
    };
  }

  // bed_reclaim: release bed assignment while keeping profile
  if (proposal.proposal_type === 'bed_reclaim' && proposal.worker_id) {
    const { error: updErr } = await supabase
      .from('workers')
      .update({
        giuong: '',
        updated_at: new Date().toISOString(),
      })
      .eq('id', proposal.worker_id);

    if (updErr) {
      return { ok: false, error: `Không thể thu hồi giường: ${updErr.message}`, auditSummary: '' };
    }

    await releaseBedByLocation(supabase, {
      workerIds: [proposal.worker_id],
      ktx: proposal.source_ktx,
      day: proposal.source_day,
      phongSo: proposal.source_room,
      giuong: proposal.source_bed,
    }).catch(() => {});

    const updated = await persistProposalStatus(proposal.id, 'approved', reviewerName, reviewNote);
    return {
      ok: true,
      updated,
      auditSummary: `Duyệt thu hồi giường trống: ${proposal.worker_name} tại ${proposal.source_day} · ${formatRoomDisplay(
        proposal.source_room
      )} G${proposal.source_bed || '—'} (Đề xuất: ${proposal.requested_by_name} | Duyệt: ${reviewerName})`,
    };
  }

  return { ok: false, error: 'Loại đề xuất không hợp lệ.', auditSummary: '' };
}
