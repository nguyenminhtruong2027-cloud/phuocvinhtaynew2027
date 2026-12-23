"use client";
import { useState } from "react";
import { History } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Entry = { date: string; event: string };
const labels: Record<string, string> = {
  assigned: "Nhận giường",
  released: "Trả giường",
  occupied: "Đang ở",
  empty: "Giải phóng",
  maintenance: "Bảo trì",
  transfer: "Điều chuyển",
  swap: "Đổi giường",
  assign: "Xếp giường",
  release: "Trả giường",
  checkout: "Trả giường",
  handover: "Chờ bàn giao",
  cleaning: "Chờ vệ sinh",
  repair: "Chờ sửa chữa",
  ready: "Hoàn tất bàn giao",
  absent: "Vắng mặt",
  mismatch: "Sai vị trí",
  vacant: "Trống thực tế",
  unknown: "Chưa xác minh người ở",
  damage: "Ghi nhận hư hỏng",
};
export default function StayHistory({
  kind,
  id,
}: {
  kind: "worker" | "bed";
  id: string;
}) {
  const [rows, setRows] = useState<Entry[]>([]);
  const [state, setState] = useState<"closed" | "loading" | "error" | "done">(
    "closed",
  );
  async function show() {
    if (state === "done") {
      setState("closed");
      return;
    }
    setState("loading");
    try {
      const db = createClient();
      if (kind === "bed") {
        const { data, error } = await db.rpc("pvt_stay_action", {
          a: "history",
          j: { bed: id },
        });
        if (error) throw error;
        setRows(
          data.map((r: { event_type: string; event_at: string }) => ({
            date: r.event_at,
            event: labels[String(r.event_type).toLowerCase()] || r.event_type,
          })),
        );
      } else {
        const { data, error } = await db
          .from("worker_stay_history")
          .select(
            "archived_at,ngay_vao_ktx,ngay_ra_ktx,ktx,day,phong_so,giuong",
          )
          .eq("worker_id", id)
          .order("archived_at", { ascending: false })
          .limit(25);
        if (error) throw error;
        setRows(
          data.map((r) => ({
            date: r.archived_at,
            event: [
              r.ktx,
              r.day,
              r.phong_so && "P." + r.phong_so,
              r.giuong && "G." + r.giuong,
              (r.ngay_vao_ktx || "—") + " → " + (r.ngay_ra_ktx || "—"),
            ]
              .filter(Boolean)
              .join(" · "),
          })),
        );
      }
      setState("done");
    } catch {
      setState("error");
    }
  }
  return (
    <div className="border border-bdr rounded-xl px-3 py-2 text-xs">
      <button
        type="button"
        disabled={state === "loading"}
        aria-expanded={state === "done"}
        onClick={show}
        className="flex w-full items-center gap-2 font-semibold text-lnk"
      >
        <History size={15} />
        {kind === "bed" ? "Lịch sử giường" : "Các đợt lưu trú theo mã hồ sơ"}
        <span className="ml-auto">
          {state === "loading"
            ? "Đang tải…"
            : state === "done"
              ? "Thu gọn"
              : state === "error"
                ? "Thử lại"
                : "Xem"}
        </span>
      </button>
      {state === "error" && (
        <p role="alert" className="text-wn mt-2">
          Chưa đọc được lịch sử. Kiểm tra quyền xem.
        </p>
      )}
      {state === "done" && (
        <div className="mt-2 max-h-44 overflow-auto">
          <p className="text-mu">
            {rows.length
              ? "Tối đa 25 bản ghi gần nhất"
              : "Chưa thấy bản ghi theo mã này trong phạm vi được xem."}
          </p>
          {rows.map((r, i) => (
            <div
              key={i}
              className="flex justify-between flex-wrap gap-2 py-2 border-t border-bdr"
            >
              <span>{r.event}</span>
              <time className="text-mu">
                {r.date
                  ? new Date(r.date).toLocaleString("vi-VN", {
                      timeZone: "Asia/Ho_Chi_Minh",
                    })
                  : "—"}
              </time>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
