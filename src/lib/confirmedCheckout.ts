import type { SupabaseClient } from "@supabase/supabase-js";

import { buildCanonicalBedKey } from "./bedSync";
import { assertSameOccupant } from "./stayChecks";

type Location = { ktx: string; day: string; phong_so: string; giuong: string };
const key = (b: Location) =>
  buildCanonicalBedKey(b.ktx, b.day, b.phong_so, b.giuong);
export async function confirmedCheckout(
  db: SupabaseClient,
  bed: Location & { id: string; worker_id?: string | null },
  worker: { id: string; hoVaTen: string; maNV?: string },
  handover = false,
) {
  const id = worker.id;
  if (!id || id !== bed.worker_id)
    throw new Error("Không xác minh được người đang ở.");
  const [slots, person] = await Promise.all([
    db
      .from("beds")
      .select("id,worker_id,ktx,day,phong_so,giuong,status")
      .eq("worker_id", id)
      .limit(2),
    db
      .from("workers")
      .select("id,ktx,day,phong_so,giuong,ho_va_ten,ma_nv,updated_at")
      .eq("id", id)
      .single(),
  ]);
  const p = person.data,
    b = slots.data?.[0];
  assertSameOccupant(
    id,
    b?.worker_id,
    p?.id,
    !slots.error &&
      !person.error &&
      !!p &&
      !!b &&
      slots.data?.length === 1 &&
      b.id === bed.id &&
      b.status === "occupied" &&
      key(b) === key(bed) &&
      key(p) === key(bed) &&
      p.ho_va_ten === worker.hoVaTen &&
      (p.ma_nv || "") === (worker.maNV || ""),
  );
  if (!p?.updated_at) throw new Error("Chưa xác minh phiên bản hồ sơ.");
  const { data, error } = await db.rpc("pvt_stay_action", {
    a: "checkout",
    j: { worker: id, bed: bed.id, version: p.updated_at, handover },
  });
  if (
    error ||
    data?.status !== "approved" ||
    data.deleted_worker_ids?.length !== 1 ||
    data.deleted_worker_ids[0] !== id ||
    data.released_bed_ids?.[0] !== bed.id
  )
    throw new Error(
      error?.message || "Chưa có xác nhận. Tải lại lịch sử trước khi tiếp tục.",
    );
  return [id];
}
