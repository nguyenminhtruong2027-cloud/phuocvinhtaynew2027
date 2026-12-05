'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildRoomKey,
  extractRoomNumber,
  fetchBunkOverridesMap,
  invalidateFacilitiesCache,
  normalizeRoomLabel,
  saveLocalBunkOverrides,
  type BunkOverridesMap,
} from '@/lib/facilityCapacity';
import { syncBedsForFacilityRoom } from '@/lib/bedSync';
import {
  fetchKtx3DCustomLabels,
  makeRoomLabelKey,
  saveKtx3DCustomLabels,
} from '@/lib/ktx3dLabels';
import { loadSavedRoomGenderMap, saveRoomGenderMap } from '@/lib/roomGender';
import { invalidateKtxStructureCache } from '@/lib/ktxStructure';
import {
  compareRoomsInBuilding,
  fetchRoomOrderMap,
  makeBuildingOrderKey,
  saveRoomOrderMap,
  type RoomOrderMap,
} from '@/lib/roomOrder';
import { saveSystemSetting } from '@/lib/systemSettings';

export interface RoomRenameOp {
  facilityId: string;
  ktx: string;
  day: string;
  oldName: string;
  newName: string;
  /** Optional room_type change applied alongside the rename (e.g. Phòng ở -> Chức năng) */
  newRoomType?: 'accommodation' | 'functional';
  oldRoomType?: 'accommodation' | 'functional';
  giuong?: number;
  is_visible?: boolean;
}

export interface RoomRenameSummary {
  renamedRooms: number;
  updatedWorkers: number;
  updatedBeds: number;
  updatedUnits: number;
  updatedReservations: number;
  updatedTickets: number;
}

function canonicalRoomKey(rawName: string): string {
  const extracted = extractRoomNumber(rawName).trim();
  return extracted || rawName.trim();
}

function formatWorkerRoomValue(oldWorkerRoom: string, newFacilityName: string): string {
  const trimmedNew = newFacilityName.trim();
  const canonical = canonicalRoomKey(trimmedNew);
  const oldTrim = (oldWorkerRoom || '').trim();
  // Preserve "Phòng ..." style if worker previously stored it and new name also starts with "Phòng"
  if (/^phòng\s+/i.test(oldTrim) && /^phòng\s+/i.test(trimmedNew)) {
    return trimmedNew;
  }
  return canonical;
}

function isMissingTableError(error: { message?: string } | null | undefined): boolean {
  if (!error?.message) return false;
  const lower = error.message.toLowerCase();
  return (
    lower.includes('does not exist') ||
    lower.includes('schema cache') ||
    lower.includes('could not find the table') ||
    lower.includes('relation')
  );
}

/**
 * Collision-proof batch room rename & renumber engine.
 * Supports single room renames (e.g. "Phòng 1" -> "BQL") AND cyclic/shifted batch
 * renumbers (e.g. "Phòng 1" -> "BQL", "Phòng 2" -> "Phòng 1", ..., "Phòng 15" -> "Phòng 14")
 * without violating UNIQUE constraints on `beds`, `room_units`, or `bed_reservations`,
 * and without double-shifting workers or triggering stray dummy beds.
 */
export async function cascadeRenameRooms(
  supabase: SupabaseClient,
  ops: RoomRenameOp[],
  existingSiblings: Array<{ id: string; ktx: string; day: string; phong_khu_vuc: string }>
): Promise<RoomRenameSummary> {
  const cleanedOps = ops
    .map(op => ({
      ...op,
      ktx: (op.ktx || '').trim(),
      day: (op.day || '').trim(),
      oldName: (op.oldName || '').trim(),
      newName: (op.newName || '').trim(),
    }))
    .filter(op => {
      if (!op.facilityId || !op.ktx || !op.day || !op.newName) return false;
      const nameChanged = op.oldName !== op.newName;
      const typeChanged = Boolean(op.newRoomType && op.oldRoomType && op.newRoomType !== op.oldRoomType);
      return nameChanged || typeChanged;
    });

  if (cleanedOps.length === 0) {
    return {
      renamedRooms: 0,
      updatedWorkers: 0,
      updatedBeds: 0,
      updatedUnits: 0,
      updatedReservations: 0,
      updatedTickets: 0,
    };
  }

  // ── 1. Validate uniqueness of final room names within each (ktx, day) ──────
  const opById = new Map<string, (typeof cleanedOps)[number]>();
  cleanedOps.forEach(op => opById.set(op.facilityId, op));

  const seenFinalKeys = new Map<string, string>();
  const allRelevantGroups = new Set(cleanedOps.map(op => `${op.ktx}||${op.day}`));

  // Check untouched sibling rooms first
  for (const sib of existingSiblings) {
    const groupKey = `${(sib.ktx || '').trim()}||${(sib.day || '').trim()}`;
    if (!allRelevantGroups.has(groupKey)) continue;
    if (opById.has(sib.id)) continue;
    const norm = normalizeRoomLabel(sib.phong_khu_vuc);
    const fullKey = `${groupKey}||${norm}`;
    seenFinalKeys.set(fullKey, sib.phong_khu_vuc);
  }

  for (const op of cleanedOps) {
    const norm = normalizeRoomLabel(op.newName);
    if (!norm) {
      throw new Error(`Tên phòng mới không hợp lệ cho "${op.oldName}".`);
    }
    const fullKey = `${op.ktx}||${op.day}||${norm}`;
    const conflict = seenFinalKeys.get(fullKey);
    if (conflict) {
      throw new Error(
        `Trùng tên phòng "${op.newName}" (trùng với "${conflict}") tại ${op.ktx} - ${op.day}. Vui lòng chọn tên khác.`
      );
    }
    seenFinalKeys.set(fullKey, op.newName);
  }

  // Ops that actually change room name (normalized or exact display string)
  const nameChangeOps = cleanedOps.filter(op => op.oldName !== op.newName);
  const normChangeOps = nameChangeOps.filter(
    op => normalizeRoomLabel(op.oldName) !== normalizeRoomLabel(op.newName)
  );

  // Build quick lookup: `${ktx}||${day}` -> Map<oldNorm, op>
  const opsByGroupAndOldNorm = new Map<string, Map<string, (typeof cleanedOps)[number]>>();
  for (const op of normChangeOps) {
    const gKey = `${op.ktx}||${op.day}`;
    if (!opsByGroupAndOldNorm.has(gKey)) opsByGroupAndOldNorm.set(gKey, new Map());
    opsByGroupAndOldNorm.get(gKey)!.set(normalizeRoomLabel(op.oldName), op);
  }

  // Also include display-only changes (e.g. "1" -> "Phòng 1") for facilities update
  let updatedBeds = 0;
  let updatedWorkers = 0;
  let updatedUnits = 0;
  let updatedReservations = 0;
  let updatedTickets = 0;
  let usedAtomicRpc = false;

  // ── 1B. Try atomic server-side 6-table cascade RPC first (Phase 2 upgrade) ─
  try {
    const rpcPayload = cleanedOps.map(op => ({
      facility_id: op.facilityId,
      ktx: op.ktx,
      day: op.day,
      old_name: op.oldName,
      new_name: op.newName,
      new_room_type: op.newRoomType ?? null,
    }));

    const { data: rpcRes, error: rpcErr } = await supabase.rpc('rename_rooms_cascade_atomic', {
      p_ops: rpcPayload,
    });

    if (!rpcErr && rpcRes && (rpcRes as { ok?: boolean }).ok) {
      const stats = rpcRes as {
        updated_beds?: number;
        updated_workers?: number;
        updated_units?: number;
        updated_reservations?: number;
        updated_tickets?: number;
      };
      updatedBeds = Number(stats.updated_beds ?? 0);
      updatedWorkers = Number(stats.updated_workers ?? 0);
      updatedUnits = Number(stats.updated_units ?? 0);
      updatedReservations = Number(stats.updated_reservations ?? 0);
      updatedTickets = Number(stats.updated_tickets ?? 0);
      usedAtomicRpc = true;
    } else if (rpcErr) {
      const code = String((rpcErr as { code?: string }).code || '').toUpperCase();
      const msg = String(rpcErr.message || '').toLowerCase();
      const rpcMissing =
        code === '42883' ||
        code === 'PGRST202' ||
        msg.includes('could not find the function') ||
        msg.includes('does not exist');
      if (!rpcMissing) {
        throw new Error(rpcErr.message || 'Lỗi đổi tên phòng đồng bộ trên máy chủ.');
      }
    }
  } catch (err) {
    if (err instanceof Error && !err.message.toLowerCase().includes('does not exist')) {
      throw err;
    }
  }

  // Always keep localStorage room gender keys synchronized cleanly
  if (usedAtomicRpc && opsByGroupAndOldNorm.size > 0) {
    const localGenderMap = loadSavedRoomGenderMap();
    let localGenderChanged = false;
    for (const [groupKey, oldNormMap] of opsByGroupAndOldNorm.entries()) {
      const [ktx, day] = groupKey.split('||');
      const remappedGenderEntries: Array<[string, 'male' | 'female' | 'auto']> = [];
      const keysToDelete: string[] = [];
      for (const [k, v] of Object.entries(localGenderMap)) {
        const parts = k.split('||');
        if (parts.length !== 3) continue;
        const [gk, gd, gp] = parts;
        if (gk.trim() !== ktx || gd.trim() !== day) continue;
        const matchedOp = oldNormMap.get(normalizeRoomLabel(gp));
        if (matchedOp) {
          keysToDelete.push(k);
          remappedGenderEntries.push([
            `${ktx}||${day}||${formatWorkerRoomValue(gp, matchedOp.newName)}`,
            v,
          ]);
        }
      }
      if (keysToDelete.length > 0) {
        keysToDelete.forEach(k => delete localGenderMap[k]);
        remappedGenderEntries.forEach(([k, v]) => {
          localGenderMap[k] = v;
        });
        localGenderChanged = true;
      }
    }
    if (localGenderChanged) {
      saveRoomGenderMap(localGenderMap);
    }
  }

  // ── 2. Legacy client-side 2-phase move of `beds` BEFORE updating `facilities`
  // Only executes when atomic RPC is not yet installed on Supabase.
  const staleOldNormsToCleanByGroup = new Map<string, Set<string>>();

  if (!usedAtomicRpc) {
  for (const [groupKey, oldNormMap] of opsByGroupAndOldNorm.entries()) {
    const [ktx, day] = groupKey.split('||');
    const newNormSet = new Set(
      Array.from(oldNormMap.values()).map(op => normalizeRoomLabel(op.newName))
    );
    const staleOldNorms = new Set<string>();
    for (const oldNorm of oldNormMap.keys()) {
      if (!newNormSet.has(oldNorm)) staleOldNorms.add(oldNorm);
    }
    if (staleOldNorms.size > 0) {
      staleOldNormsToCleanByGroup.set(groupKey, staleOldNorms);
    }

    const { data: dayBeds, error: bedsFetchErr } = await supabase
      .from('beds')
      .select('id, phong_so, giuong, status, worker_id')
      .eq('ktx', ktx)
      .eq('day', day);

    if (bedsFetchErr) {
      console.warn('[roomRenameSync] fetch beds warning:', bedsFetchErr.message);
    } else if (Array.isArray(dayBeds) && dayBeds.length > 0) {
      const moves: Array<{ id: string; targetRoomKey: string }> = [];
      const emptyIdsOnTargetSlotsToClear: string[] = [];

      // Collect moving beds (by ID)
      const movingBedIds = new Set<string>();
      for (const b of dayBeds as Array<{ id: string; phong_so: string; status: string; worker_id: string | null }>) {
        const bNorm = normalizeRoomLabel(String(b.phong_so || ''));
        const matchedOp = oldNormMap.get(bNorm);
        if (matchedOp) {
          movingBedIds.add(String(b.id));
          moves.push({
            id: String(b.id),
            targetRoomKey: canonicalRoomKey(matchedOp.newName),
          });
        }
      }

      // Remove any stray unmoved `empty` beds sitting on a destination room key so Phase 2 never hits unique_violation
      const targetNormsBeingMovedInto = new Set(
        moves.map(m => normalizeRoomLabel(m.targetRoomKey))
      );
      for (const b of dayBeds as Array<{ id: string; phong_so: string; status: string; worker_id: string | null }>) {
        if (movingBedIds.has(String(b.id))) continue;
        const bNorm = normalizeRoomLabel(String(b.phong_so || ''));
        if (targetNormsBeingMovedInto.has(bNorm) && b.status === 'empty' && !b.worker_id) {
          emptyIdsOnTargetSlotsToClear.push(String(b.id));
        }
      }

      if (emptyIdsOnTargetSlotsToClear.length > 0) {
        for (let i = 0; i < emptyIdsOnTargetSlotsToClear.length; i += 200) {
          await supabase
            .from('beds')
            .delete()
            .in('id', emptyIdsOnTargetSlotsToClear.slice(i, i + 200));
        }
      }

      if (moves.length > 0) {
        const CONCURRENCY = 20;
        // Phase 1: move all affected beds to unique temporary room keys
        for (let i = 0; i < moves.length; i += CONCURRENCY) {
          const batch = moves.slice(i, i + CONCURRENCY);
          await Promise.all(
            batch.map(async m => {
              const { error } = await supabase
                .from('beds')
                .update({ phong_so: `__REN_${m.id}` })
                .eq('id', m.id);
              if (error) console.warn('[roomRenameSync] bed phase1 warning:', error.message);
            })
          );
        }

        // Phase 2: assign final canonical room keys
        for (let i = 0; i < moves.length; i += CONCURRENCY) {
          const batch = moves.slice(i, i + CONCURRENCY);
          await Promise.all(
            batch.map(async m => {
              const { error } = await supabase
                .from('beds')
                .update({ phong_so: m.targetRoomKey })
                .eq('id', m.id);
              if (error) {
                console.warn('[roomRenameSync] bed phase2 warning:', error.message);
              } else {
                updatedBeds++;
              }
            })
          );
        }
      }
    }
  }

  // ── 3. Update `facilities` rows directly by ID ─────────────────────────────
  // Note: `facilities` has no unique constraint on `phong_khu_vuc`, so direct ID update
  // avoids firing `facilities_seed_beds_trigger` on temporary names.
  for (let i = 0; i < cleanedOps.length; i += 15) {
    const chunk = cleanedOps.slice(i, i + 15);
    const results = await Promise.all(
      chunk.map(async op => {
        const patch: Record<string, unknown> = {
          phong_khu_vuc: op.newName,
        };
        if (op.newRoomType) {
          patch.room_type = op.newRoomType;
        }
        const { error } = await supabase
          .from('facilities')
          .update(patch)
          .eq('id', op.facilityId);
        return { op, error };
      })
    );
    const failed = results.find(r => r.error);
    if (failed?.error) {
      throw new Error(`Lỗi cập nhật tên phòng "${failed.op.oldName}": ${failed.error.message}`);
    }
  }

  // ── 4. Update `workers` (phong_so + khoa_tra_cuu) by ID ────────────────────
  for (const [groupKey, oldNormMap] of opsByGroupAndOldNorm.entries()) {
    const [ktx, day] = groupKey.split('||');
    const { data: dayWorkers, error: wErr } = await supabase
      .from('workers')
      .select('id, phong_so')
      .eq('ktx', ktx)
      .eq('day', day);

    if (wErr) {
      console.warn('[roomRenameSync] fetch workers warning:', wErr.message);
    } else if (Array.isArray(dayWorkers) && dayWorkers.length > 0) {
      const workerUpdates: Array<{ id: string; nextPhongSo: string }> = [];
      for (const w of dayWorkers as Array<{ id: string; phong_so: string | null }>) {
        const wNorm = normalizeRoomLabel(String(w.phong_so || ''));
        const matchedOp = oldNormMap.get(wNorm);
        if (matchedOp) {
          workerUpdates.push({
            id: String(w.id),
            nextPhongSo: formatWorkerRoomValue(String(w.phong_so || ''), matchedOp.newName),
          });
        }
      }

      const CONCURRENCY = 20;
      for (let i = 0; i < workerUpdates.length; i += CONCURRENCY) {
        const batch = workerUpdates.slice(i, i + CONCURRENCY);
        await Promise.all(
          batch.map(async u => {
            const { error } = await supabase
              .from('workers')
              .update({
                phong_so: u.nextPhongSo,
                khoa_tra_cuu: `${ktx}|${day}|${u.nextPhongSo}`,
              })
              .eq('id', u.id);
            if (!error) updatedWorkers++;
            else console.warn('[roomRenameSync] worker update warning:', error.message);
          })
        );
      }
    }
  }

  // ── 5. Update `room_units` (gender & unit labels) with 2-phase safety ──────
  const localGenderMap = loadSavedRoomGenderMap();
  let localGenderChanged = false;

  for (const [groupKey, oldNormMap] of opsByGroupAndOldNorm.entries()) {
    const [ktx, day] = groupKey.split('||');
    const { data: unitRows, error: uErr } = await supabase
      .from('room_units')
      .select('*')
      .eq('ktx', ktx)
      .eq('day_nha', day);

    if (!uErr && Array.isArray(unitRows) && unitRows.length > 0) {
      const matchedRows: Array<{
        oldPhongSo: string;
        newPhongSo: string;
        row: Record<string, unknown>;
      }> = [];

      for (const r of unitRows as Array<Record<string, unknown>>) {
        const rawPhong = String(r.phong_so || '').trim();
        if (!rawPhong || (rawPhong.startsWith('__') && rawPhong.endsWith('__'))) continue;
        const rNorm = normalizeRoomLabel(rawPhong);
        const matchedOp = oldNormMap.get(rNorm);
        if (matchedOp) {
          matchedRows.push({
            oldPhongSo: rawPhong,
            newPhongSo: formatWorkerRoomValue(rawPhong, matchedOp.newName),
            row: r,
          });
        }
      }

      if (matchedRows.length > 0) {
        // Delete old rows first to avoid UNIQUE(ktx, day_nha, phong_so) collision during shifts
        for (const m of matchedRows) {
          await supabase
            .from('room_units')
            .delete()
            .eq('ktx', ktx)
            .eq('day_nha', day)
            .eq('phong_so', m.oldPhongSo);
        }

        // Re-insert/upsert with new phong_so
        for (const m of matchedRows) {
          const nextRow: Record<string, unknown> = {
            ...m.row,
            ktx,
            day_nha: day,
            phong_so: m.newPhongSo,
            updated_at: new Date().toISOString(),
          };
          delete nextRow.id;
          const { error: upErr } = await supabase
            .from('room_units')
            .upsert(nextRow, { onConflict: 'ktx,day_nha,phong_so' });
          if (!upErr) updatedUnits++;
        }
      }
    }

    // Remap localStorage gender map keys cleanly in memory
    const remappedGenderEntries: Array<[string, 'male' | 'female' | 'auto']> = [];
    const keysToDelete: string[] = [];
    for (const [k, v] of Object.entries(localGenderMap)) {
      const parts = k.split('||');
      if (parts.length !== 3) continue;
      const [gk, gd, gp] = parts;
      if (gk.trim() !== ktx || gd.trim() !== day) continue;
      const matchedOp = oldNormMap.get(normalizeRoomLabel(gp));
      if (matchedOp) {
        keysToDelete.push(k);
        remappedGenderEntries.push([
          `${ktx}||${day}||${formatWorkerRoomValue(gp, matchedOp.newName)}`,
          v,
        ]);
      }
    }
    if (keysToDelete.length > 0) {
      keysToDelete.forEach(k => delete localGenderMap[k]);
      remappedGenderEntries.forEach(([k, v]) => {
        localGenderMap[k] = v;
      });
      localGenderChanged = true;
    }
  }

  if (localGenderChanged) {
    saveRoomGenderMap(localGenderMap);
  }

  // ── 6. Update `bed_reservations` (2-phase, graceful if table missing) ──────
  for (const [groupKey, oldNormMap] of opsByGroupAndOldNorm.entries()) {
    const [ktx, day] = groupKey.split('||');
    const { data: resRows, error: resErr } = await supabase
      .from('bed_reservations')
      .select('id, phong_so')
      .eq('ktx', ktx)
      .eq('day', day);

    if (resErr) {
      if (!isMissingTableError(resErr)) {
        console.warn('[roomRenameSync] fetch bed_reservations warning:', resErr.message);
      }
      continue;
    }

    if (Array.isArray(resRows) && resRows.length > 0) {
      const moves: Array<{ id: string; nextPhongSo: string }> = [];
      for (const r of resRows as Array<{ id: string; phong_so: string | null }>) {
        const matchedOp = oldNormMap.get(normalizeRoomLabel(String(r.phong_so || '')));
        if (matchedOp) {
          moves.push({
            id: String(r.id),
            nextPhongSo: canonicalRoomKey(matchedOp.newName),
          });
        }
      }
      if (moves.length > 0) {
        for (const m of moves) {
          await supabase
            .from('bed_reservations')
            .update({ phong_so: `__REN_${m.id}` })
            .eq('id', m.id);
        }
        for (const m of moves) {
          const { error } = await supabase
            .from('bed_reservations')
            .update({ phong_so: m.nextPhongSo })
            .eq('id', m.id);
          if (!error) updatedReservations++;
        }
      }
    }
  }

  // ── 7. Update `maintenance_tickets` (by ID, graceful if table missing) ─────
  for (const [groupKey, oldNormMap] of opsByGroupAndOldNorm.entries()) {
    const [ktx, day] = groupKey.split('||');
    const { data: ticketRows, error: tErr } = await supabase
      .from('maintenance_tickets')
      .select('id, phong_so')
      .eq('ktx', ktx)
      .eq('day', day);

    if (tErr) {
      if (!isMissingTableError(tErr)) {
        console.warn('[roomRenameSync] fetch maintenance_tickets warning:', tErr.message);
      }
      continue;
    }

    if (Array.isArray(ticketRows) && ticketRows.length > 0) {
      const ticketMoves: Array<{ id: string; nextPhongSo: string }> = [];
      for (const t of ticketRows as Array<{ id: string; phong_so: string | null }>) {
        const matchedOp = oldNormMap.get(normalizeRoomLabel(String(t.phong_so || '')));
        if (matchedOp) {
          ticketMoves.push({
            id: String(t.id),
            nextPhongSo: formatWorkerRoomValue(String(t.phong_so || ''), matchedOp.newName),
          });
        }
      }
      for (const m of ticketMoves) {
        const { error } = await supabase
          .from('maintenance_tickets')
          .update({ phong_so: m.nextPhongSo })
          .eq('id', m.id);
        if (!error) updatedTickets++;
      }
    }
  }
  } // end if (!usedAtomicRpc)

  // ── 8. Remap sentinel JSON maps (`ktx3dLabels` & `bunkOverrides`) ──────────
  if (normChangeOps.length > 0) {
    try {
      const labels = await fetchKtx3DCustomLabels();
      const nextRooms: Record<string, string> = { ...labels.rooms };
      const renamesToApply: Array<{ oldKey: string; newKey: string; val: string }> = [];

      for (const op of normChangeOps) {
        const oldKey = makeRoomLabelKey(op.ktx, op.day, op.oldName);
        const newKey = makeRoomLabelKey(op.ktx, op.day, op.newName);
        if (oldKey !== newKey && nextRooms[oldKey]) {
          renamesToApply.push({ oldKey, newKey, val: nextRooms[oldKey] });
        }
      }
      if (renamesToApply.length > 0) {
        renamesToApply.forEach(item => delete nextRooms[item.oldKey]);
        renamesToApply.forEach(item => {
          nextRooms[item.newKey] = item.val;
        });
        await saveKtx3DCustomLabels({ ...labels, rooms: nextRooms });
      }
    } catch {
      // non-blocking
    }

    try {
      const bunkMap = await fetchBunkOverridesMap();
      const nextBunkMap: BunkOverridesMap = { ...bunkMap };
      const bunkMoves: Array<{ oldKey: string; newKey: string; val: number }> = [];

      for (const op of normChangeOps) {
        const oldKey = buildRoomKey(op.ktx, op.day, op.oldName);
        const newKey = buildRoomKey(op.ktx, op.day, op.newName);
        if (oldKey !== newKey && nextBunkMap[oldKey] !== undefined) {
          bunkMoves.push({ oldKey, newKey, val: nextBunkMap[oldKey] });
        }
      }
      if (bunkMoves.length > 0) {
        bunkMoves.forEach(item => delete nextBunkMap[item.oldKey]);
        bunkMoves.forEach(item => {
          nextBunkMap[item.newKey] = item.val;
        });
        saveLocalBunkOverrides(nextBunkMap);
        await saveSystemSetting('facility_bunks_v1', nextBunkMap, {
          ktx: '__SYSTEM__',
          day_nha: '__FACILITY_BUNKS__',
          phong_so: 'bunk_sets_v1',
        });
      }
    } catch {
      // non-blocking
    }

    // Preserve physical slot positions in roomOrderMap so renamed rooms (e.g. Phòng 1 -> Phòng BQL KTX)
    // remain at their exact physical slot instead of jumping to the end of the row.
    try {
      const currentOrderMap = await fetchRoomOrderMap(true);
      const nextOrderMap: RoomOrderMap = { ...currentOrderMap };
      let orderChanged = false;

      const opsByGroup = new Map<string, Array<{ oldNorm: string; newNorm: string }>>();
      for (const op of normChangeOps) {
        const gKey = makeBuildingOrderKey(op.ktx, op.day);
        const oldNorm = normalizeRoomLabel(op.oldName);
        const newNorm = normalizeRoomLabel(op.newName);
        if (!oldNorm || !newNorm || oldNorm === newNorm) continue;
        const list = opsByGroup.get(gKey) || [];
        list.push({ oldNorm, newNorm });
        opsByGroup.set(gKey, list);
      }

      for (const [gKey, moves] of opsByGroup.entries()) {
        const [ktx, day] = gKey.split('||');
        const oldToNew = new Map<string, string>();
        moves.forEach(m => oldToNew.set(m.oldNorm, m.newNorm));

        const existingList = nextOrderMap[gKey];
        let baseOrder: string[];
        if (existingList && existingList.length > 0) {
          baseOrder = [...existingList];
        } else {
          // Capture pre-rename visual sequence of all sibling rooms in this Dãy
          baseOrder = existingSiblings
            .filter(s => (s.ktx || '').trim() === ktx && (s.day || '').trim() === day)
            .sort((a, b) =>
              compareRoomsInBuilding(ktx, day, a.phong_khu_vuc || '', b.phong_khu_vuc || '', currentOrderMap)
            )
            .map(s => normalizeRoomLabel(s.phong_khu_vuc || ''))
            .filter(Boolean);
        }

        const remapped: string[] = [];
        const seen = new Set<string>();
        for (const norm of baseOrder) {
          const mapped = oldToNew.get(norm) ?? norm;
          if (!mapped || seen.has(mapped)) continue;
          seen.add(mapped);
          remapped.push(mapped);
        }
        // Ensure any newly renamed room not yet in baseOrder is included
        for (const m of moves) {
          if (!seen.has(m.newNorm)) {
            seen.add(m.newNorm);
            remapped.push(m.newNorm);
          }
        }
        if (remapped.length > 0) {
          nextOrderMap[gKey] = remapped;
          orderChanged = true;
        }
      }

      if (orderChanged) {
        await saveRoomOrderMap(nextOrderMap);
      }
    } catch {
      // non-blocking
    }
  }

  // ── 9. Clean up any orphaned empty beds on abandoned old room names ────────
  for (const [groupKey, staleOldNorms] of staleOldNormsToCleanByGroup.entries()) {
    const [ktx, day] = groupKey.split('||');
    const { data: leftoverBeds } = await supabase
      .from('beds')
      .select('id, phong_so, status, worker_id')
      .eq('ktx', ktx)
      .eq('day', day)
      .eq('status', 'empty');
    if (Array.isArray(leftoverBeds)) {
      const idsToDelete = (leftoverBeds as Array<{ id: string; phong_so: string; worker_id: string | null }>)
        .filter(b => !b.worker_id && staleOldNorms.has(normalizeRoomLabel(String(b.phong_so || ''))))
        .map(b => String(b.id));
      for (let i = 0; i < idsToDelete.length; i += 200) {
        await supabase.from('beds').delete().in('id', idsToDelete.slice(i, i + 200));
      }
    }
  }

  // ── 10. Re-sync beds for affected rooms & invalidate caches ────────────────
  for (let i = 0; i < cleanedOps.length; i += 10) {
    await Promise.all(
      cleanedOps.slice(i, i + 10).map(op =>
        syncBedsForFacilityRoom(supabase, {
          ktx: op.ktx,
          day: op.day,
          phong_khu_vuc: op.newName,
          giuong: Number(op.giuong ?? 0) || 0,
          room_type: op.newRoomType ?? op.oldRoomType ?? 'accommodation',
          is_visible: op.is_visible !== false,
        })
      )
    );
  }

  invalidateFacilitiesCache();
  invalidateKtxStructureCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
  }

  return {
    renamedRooms: cleanedOps.length,
    updatedWorkers,
    updatedBeds,
    updatedUnits,
    updatedReservations,
    updatedTickets,
  };
}
