"use client";
import StayRecords, { type Scope } from "./StayRecords";
import { useState, useEffect, useRef, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { X, History, CalendarClock, Undo2 } from "lucide-react";

type Batch = { batch: string; latest: string; total: number };
type Review = { ids: string[]; created: number; skipped: number };
const tabs = ["Hoàn tác Excel", "Lịch sử ở", "Giữ chỗ"];

function isMissingRpcError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return (
    code === "42883" ||
    code === "PGRST202" ||
    (msg.includes("pvt_excel_review") && (msg.includes("does not exist") || msg.includes("not found")))
  );
}

export default function StayReview({
  close,
  refresh,
  ...context
}: Scope & {
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(0),
    [batches, setBatches] = useState<Batch[]>([]),
    [chosen, choose] = useState<Batch>(),
    [plan, setPlan] = useState<Review>(),
    [busy, pending] = useState(false),
    [note, say] = useState(""),
    [missingSql, setMissingSql] = useState(false),
    [ok, confirm] = useState(false);

  const busyRef = useRef(false);
  const run = useCallback(async (batch?: Batch, approved?: Review) => {
    if (busyRef.current) return;
    busyRef.current = true;
    pending(true);
    say("");
    confirm(false);
    setPlan(undefined);
    choose(batch);
    try {
      const { data, error } = await createClient().rpc("pvt_excel_review", {
        target: batch?.batch ?? null,
        expected: approved?.ids ?? null,
      });
      if (error) {
        if (isMissingRpcError(error)) {
          setMissingSql(true);
          setBatches([]);
          say("Chưa kích hoạt hàm pvt_excel_review trên cơ sở dữ liệu. Vui lòng chạy migration 20261223125025_pvt_stay_v2_excel_visits_expiry.sql để bật hoàn tác nhập Excel.");
          return;
        }
        throw new Error(
          "Không thể xử lý. Hãy tải lại danh sách và kiểm tra quyền hoặc thay đổi mới.",
        );
      }
      setMissingSql(false);
      if (approved) {
        setBatches([]);
        say(
          "Đã hoàn tác " +
            data.ids.length +
            " dòng. Bỏ qua " +
            data.skipped +
            ".",
        );
        try {
          await refresh();
        } catch {
          say("Đã hoàn tác. Hãy tải lại trang để đồng bộ danh sách.");
        }
      } else if (batch) setPlan(data);
      else {
        const rows = Array.isArray(data) ? data : [];
        setBatches(rows);
        if (!rows.length) say("Chưa có đợt nhập còn hạn.");
      }
    } catch (e) {
      say(e instanceof Error ? e.message : "Không thể kiểm tra.");
    } finally {
      busyRef.current = false;
      pending(false);
    }
  }, [refresh]);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    void run();
    return () => el?.close();
  }, [run]);

  const cls =
    "rounded-lg px-3 py-2 border border-bdr hover:bg-act disabled:opacity-50";
  return (
    <dialog
      ref={dialog}
      aria-label="Kiểm soát lưu trú"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="m-auto w-[94vw] max-w-xl rounded-2xl border border-bdr bg-surf text-tx shadow-2xl backdrop:bg-black/60 p-5 text-sm"
    >
      <div className="flex justify-between items-center">
        <h2 className="font-bold text-lg">Kiểm soát lưu trú</h2>
        <button
          type="button"
          disabled={busy}
          aria-label="Đóng"
          className="p-2"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      <div className="flex gap-1 flex-wrap border-b border-bdr py-3">
        {tabs.map((t, i) => {
          const Icon = [Undo2, History, CalendarClock][i];
          return (
            <button
              type="button"
              key={t}
              disabled={busy}
              aria-pressed={tab === i}
              onClick={() => setTab(i)}
              className={
                "inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-semibold " +
                (tab === i ? "bg-pri text-white" : "text-mu hover:bg-act")
              }
            >
              <Icon size={15} />
              {t}
            </button>
          );
        })}
      </div>
      <section className="mt-4 space-y-3 leading-relaxed">
        {tab === 0 ? (
          <>
            <div className="flex justify-between items-center">
              <strong>Đợt nhập của tôi · 7 ngày</strong>
              <button
                type="button"
                className={cls}
                disabled={busy}
                onClick={() => run()}
              >
                Tải danh sách
              </button>
            </div>
            <p className="text-mu text-xs">
              Bỏ qua dòng đã sửa tiếp, đổi vị trí hoặc thay đổi định danh. Chỉ
              thu hồi hồ sơ mới đủ điều kiện.
            </p>
            {missingSql && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                Tính năng hoàn tác nhập Excel cần chạy migration bổ sung{" "}
                <code className="font-mono">20261223125025_pvt_stay_v2_excel_visits_expiry.sql</code>{" "}
                trên Supabase SQL Editor. Hai tab <strong>Lịch sử ở</strong> và{" "}
                <strong>Giữ chỗ</strong> vẫn hoạt động bình thường.
              </div>
            )}
            {batches.map((b) => (
              <button
                type="button"
                key={b.batch}
                disabled={busy}
                className={cls + " flex justify-between w-full"}
                onClick={() => run(b)}
              >
                <span>
                  {new Date(b.latest).toLocaleString("vi-VN")} · {b.total} dòng
                </span>
                <strong className="text-lnk">Kiểm tra</strong>
              </button>
            ))}
            {plan && chosen && (
              <div className="space-y-3 p-3 rounded-xl border border-bdr">
                <div>
                  Khôi phục {plan.ids.length - plan.created} · Thu hồi{" "}
                  {plan.created} · Bỏ qua {plan.skipped}
                </div>
                {!!plan.ids.length && (
                  <>
                    <label className="flex gap-2 items-start">
                      <input
                        type="checkbox"
                        checked={ok}
                        onChange={(e) => confirm(e.target.checked)}
                      />
                      Tôi đồng ý khôi phục thông tin cũ
                      {plan.created > 0
                        ? " và xóa " +
                          plan.created +
                          " hồ sơ tạo mới chưa gắn giường"
                        : ""}
                      .
                    </label>
                    <button
                      type="button"
                      className={cls + " font-semibold text-wn"}
                      disabled={!ok || busy}
                      onClick={() => run(chosen, plan)}
                    >
                      Xác nhận hoàn tác
                    </button>
                  </>
                )}
              </div>
            )}
            <p role="status">{busy ? "Đang xử lý…" : note}</p>
          </>
        ) : (
          <StayRecords key={tab} history={tab === 1} {...context} />
        )}
      </section>
    </dialog>
  );
}

