"use client";
import { Eye, EyeOff, Globe } from "lucide-react";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { invalidateKtxZonesCache, fetchKtxZones } from "@/lib/ktxZones";
import type { Campus } from "./HubControls";
type Action = "hide" | "activate" | "default" | "rename" | "merge" | "delete" | "update_config";
type Entry = {
  zone_name: string;
  action: Action;
  changed_at: string;
  reason: string;
  capacity: number;
  rooms: number;
  actor_id: string;
  actor_name?: string;
};
const labels: Record<Action, string> = {
  hide: "Tạm ẩn",
  activate: "Kích hoạt lại",
  default: "Đặt mặc định chung",
  rename: "Đổi tên nguyên tử",
  merge: "Gộp khu",
  delete: "Xóa an toàn",
  update_config: "Cập nhật cấu hình",
};
export default function ZonePublish({
  setSaving,
  onSuccess,
  cards,
  approved,
}: {
  onSuccess: (action: Action) => void;
  setSaving: (value: boolean) => void;
  cards: Campus[];
  approved: string;
}) {
  const [change, choose] = useState<{ card: Campus; action: Action } | null>(
    null,
  );
  const [reason, describe] = useState("");
  const [events, history] = useState<Entry[]>([]);
  const [busy, lock] = useState(false),
    [msg, note] = useState("");
  async function load() {
    const db = createClient();
    let res = await db
      .from("ktx_zone_events")
      .select("zone_name,action,changed_at,reason,rooms,capacity,actor_id,actor_name")
      .order("changed_at", { ascending: false })
      .limit(50);
    if (res.error && String(res.error.message || "").toLowerCase().includes("actor_name")) {
      res = (await db
        .from("ktx_zone_events")
        .select("zone_name,action,changed_at,reason,rooms,capacity,actor_id")
        .order("changed_at", { ascending: false })
        .limit(50)) as typeof res;
    }
    if (res.error) {
      note("Không đọc được nhật ký");
      return;
    }
    history((res.data as Entry[]) || []);
  }
  function begin(card: Campus, action: Action) {
    choose({ card, action });
    describe("");
    note("");
  }
  async function confirm() {
    if (!change || busy || !reason.trim()) return;
    const { card, action } = change;
    if (action === "hide" && approved !== card.meta.name) {
      note("Kiểm tra lại điều kiện tạm ẩn");
      return;
    }
    lock(true);
    setSaving(true);
    try {
      const { error } = await createClient().rpc("ktx_zone_transition", {
        p_zone: card.meta.id,
        p_expected: card.meta.status,
        p_action: action,
        p_reason: reason.trim(),
      });
      if (error) {
        note("Chưa cập nhật. " + error.message);
        return;
      }
      choose(null);
      invalidateKtxZonesCache();
      await fetchKtxZones(true);
      onSuccess(action);
    } catch {
      note("Không xác minh được kết quả. Tải lại trước khi thử tiếp.");
    } finally {
      lock(false);
      setSaving(false);
    }
  }
  return (
    <section className="space-y-3 border-t border-bdr pt-3">
      <h3 className="flex items-center gap-2 font-semibold">
        <Globe size={15} aria-hidden />
        Toàn hệ thống
      </h3>
      <div className="space-y-2">
        {!change &&
          cards
            .filter((c) => ["active", "hidden"].includes(c.meta.status))
            .map((c) => (
              <div
                key={c.meta.id}
                className="flex gap-2 flex-wrap items-center border-t border-bdr pt-2"
              >
                {c.meta.hub_default && <b>Khu mặc định</b>}
                {c.meta.status === "hidden" ? (
                  <button
                    type="button"
                    className="rounded-lg border border-bdr px-3 py-2 hover:bg-act"
                    onClick={() => begin(c, "activate")}
                  >
                    <Eye size={15} className="inline mr-1" aria-hidden />
                    Hiện lại
                  </button>
                ) : (
                  !c.meta.hub_default && (
                    <>
                      <button
                        type="button"
                        className="rounded-lg px-3 py-2 hover:bg-act"
                        onClick={() => begin(c, "default")}
                      >
                        Đặt mặc định chung
                      </button>
                      <button
                        type="button"
                        className="rounded-lg border border-bdr px-3 py-2 hover:bg-act disabled:opacity-50"
                        disabled={approved !== c.meta.name}
                        onClick={() => begin(c, "hide")}
                      >
                        <EyeOff size={15} className="inline mr-1" aria-hidden />
                        Tạm ẩn
                      </button>
                    </>
                  )
                )}
              </div>
            ))}
      </div>
      {change && (
        <div className="rounded-xl p-3 bg-act space-y-2">
          <b>
            {labels[change.action]} · {change.card.meta.name}
          </b>
          <p>
            {change.card.accRooms} phòng · {change.card.capacity} chỗ ·{" "}
            {change.card.openTickets} sự cố mở. Các thay đổi có hiệu lực với mọi
            tài khoản.
          </p>
          <input
            aria-label="Lý do thay đổi chính thức"
            placeholder="Lý do bắt buộc"
            value={reason}
            maxLength={120}
            onChange={(e) => describe(e.target.value)}
            className="w-full p-2 bg-surf"
          />
          <div className="flex justify-between">
            <button type="button" disabled={busy} onClick={() => choose(null)}>
              Hủy
            </button>
            <button
              type="button"
              className="rounded-lg bg-pri2 px-3 py-2 text-white disabled:opacity-50"
              disabled={
                busy ||
                !reason.trim() ||
                (change.action === "hide" && approved !== change.card.meta.name)
              }
              onClick={confirm}
            >
              Xác nhận ghi chính thức
            </button>
          </div>
        </div>
      )}
      <button type="button" onClick={load} className="underline">
        Xem 50 thay đổi gần nhất
      </button>
      <p role="status">{msg}</p>
      {events.map((e, i) => (
        <p key={i} className="text-xs leading-relaxed">
          {new Date(e.changed_at).toLocaleString("vi-VN")} · {e.zone_name} ·{" "}
          <strong>{labels[e.action] || e.action}</strong> · {e.rooms} phòng / {e.capacity} chỗ · {e.reason} ·{" "}
          {e.actor_name ? e.actor_name : `ID ${e.actor_id}`}
        </p>
      ))}
    </section>
  );
}
