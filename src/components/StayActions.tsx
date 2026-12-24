"use client";
import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { QrCodeImage } from "./QrCodeImage";
import { toast } from "sonner";
import { QrCode, ClipboardCheck } from "lucide-react";
import { confirmDialog } from "./ui/ConfirmDialog";

async function act(a: string, j: Record<string, string>) {
  const { data, error } = await createClient().rpc("pvt_stay_action", { a, j });
  if (error) throw new Error(error.message);
  return data;
}
const btn =
  "text-xs font-semibold px-3 py-2 border border-bdr rounded-lg hover:bg-act disabled:opacity-50";
function fail(e: unknown) {
  toast.error(e instanceof Error ? e.message : "Chưa xác minh được kết quả.");
}
export function StayBadge({ id }: { id: string }) {
  const [value, set] = useState<{ token: string; until: string } | null>(null);
  const [busy, wait] = useState(false);
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(
      () => set(null),
      Math.max(0, Date.parse(value.until) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [value]);
  async function issue(a: "issue" | "revoke") {
    if (
      !(await confirmDialog(
        a === "issue"
          ? "Cấp mã 10 phút cho hồ sơ đang lưu. Mã cũ sẽ hết hiệu lực."
          : "Thu hồi mã cá nhân của hồ sơ này?",
      ))
    )
      return;
    wait(true);
    try {
      const x = await act(a, { worker: id });
      set(a === "issue" ? x : null);
      if (a === "revoke") toast.success("Đã thu hồi mã.");
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="text-xs space-y-2 rounded-xl border border-bdr p-3">
      <div className="flex flex-wrap gap-2 items-center">
        <QrCode size={16} />
        <strong className="mr-auto">QR cá nhân · 10 phút</strong>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => issue("issue")}
        >
          Cấp mã
        </button>
        <button
          type="button"
          className={btn}
          disabled={busy}
          onClick={() => issue("revoke")}
        >
          Thu hồi
        </button>
      </div>
      {value && (
        <div className="flex gap-3 items-center flex-wrap">
          <QrCodeImage value={"PVT1:" + value.token} margin={4} />
          <span>
            Dùng đến {new Date(value.until).toLocaleTimeString("vi-VN")} · Chỉ
            để đối chiếu nội bộ
          </span>
        </div>
      )}
    </section>
  );
}
const events = {
  absent: "Vắng mặt",
  mismatch: "Sai giường",
  vacant: "Trống thực tế",
  unknown: "Chưa rõ người ở",
  damage: "Hư hỏng",
};
export function InspectNote({ bed }: { bed: string }) {
  const [busy, wait] = useState(false);
  async function note(event: keyof typeof events) {
    if (
      !(await confirmDialog(
        "Ghi kiểm kê “" +
          events[event] +
          "” cho giường đang xem? Không thay đổi người ở.",
      ))
    )
      return;
    wait(true);
    try {
      await act("inspect", { bed, event });
      toast.success("Đã lưu trong lịch sử giường.");
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  }
  return (
    <details className="rounded-xl bg-surf border border-bdr p-3 text-xs">
      <summary className="font-bold cursor-pointer">
        Ghi nhận sai lệch kiểm kê
      </summary>
      <div className="flex flex-wrap gap-2 mt-3">
        {(Object.keys(events) as (keyof typeof events)[]).map((e) => (
          <button
            type="button"
            className={btn}
            disabled={busy}
            key={e}
            onClick={() => note(e)}
          >
            {events[e]}
          </button>
        ))}
      </div>
    </details>
  );
}
export function HandoverOption({
  active,
  change,
}: {
  active: boolean;
  change: (enabled: boolean) => void;
}) {
  return (
    <label className="flex gap-2 items-center text-xs text-tx py-2">
      <input
        type="checkbox"
        checked={active}
        onChange={(e) => change(e.target.checked)}
      />
      Giữ giường chờ bàn giao sau khi trả
    </label>
  );
}
const labels = {
  handover: "Chờ bàn giao",
  cleaning: "Vệ sinh",
  repair: "Sửa chữa",
  ready: "Mở lại",
};
type Stage = keyof typeof labels;
type Item = { id: string; stage: Stage; at: string };
type Bed = {
  id: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
};
export function Turnover({
  beds,
  reload,
}: {
  beds: Bed[];
  reload: () => void;
}) {
  const [queue, set] = useState<Item[]>([]);
  const [busy, wait] = useState(false);
  const [offline, error] = useState(false);
  const load = useCallback(async () => {
    try {
      set(await act("queue", {}));
      error(false);
    } catch {
      error(true);
    }
  }, []);
  useEffect(() => {
    void load();
    window.addEventListener("stay_refresh", load);
    return () => window.removeEventListener("stay_refresh", load);
  }, [load]);
  async function advance(item: Item, to: Stage, where: string) {
    if (
      !(await confirmDialog(
        where +
          " · " +
          labels[item.stage] +
          " → " +
          labels[to] +
          (to === "ready"
            ? "? Xác nhận đã kiểm tra và có thể tiếp nhận người mới."
            : "?"),
      ))
    )
      return;
    wait(true);
    try {
      await act("stage", { bed: item.id, from: item.stage, to });
      toast.success("Đã cập nhật bàn giao.");
      reload();
    } catch (e) {
      fail(e);
    } finally {
      await load();
      wait(false);
    }
  }
  if (offline)
    return (
      <button type="button" className={btn} onClick={load}>
        Chưa tải được bàn giao · Thử lại
      </button>
    );
  if (!queue.length) return null;
  const map = new Map(beds.map((b) => [b.id, b]));
  const items = queue.filter((item) => map.has(item.id));
  if (!items.length) return null;
  return (
    <section className="p-4 border border-bdr rounded-xl bg-surf space-y-2">
      <strong className="flex gap-2 items-center text-sm">
        <ClipboardCheck size={17} />
        Bàn giao · {items.length}
      </strong>
      {items.map((item) => {
        const b = map.get(item.id)!;
        const where = [b.ktx, b.day, "P." + b.phong_so, "G." + b.giuong].join(
          " · ",
        );
        const actions: Stage[] =
          item.stage === "repair"
            ? ["cleaning"]
            : item.stage === "cleaning"
              ? ["repair", "ready"]
              : ["cleaning", "repair", "ready"];
        return (
          <div
            className="flex items-center gap-2 flex-wrap border-t border-bdr pt-2 text-xs"
            key={b.id}
          >
            <span className="mr-auto">
              {where} · <b className="text-wn">{labels[item.stage]}</b>
            </span>
            {actions.map((to) => (
              <button
                type="button"
                className={btn}
                disabled={busy}
                key={to}
                onClick={() => advance(item, to, where)}
              >
                {labels[to]}
              </button>
            ))}
          </div>
        );
      })}
    </section>
  );
}
