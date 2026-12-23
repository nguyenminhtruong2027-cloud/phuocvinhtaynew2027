"use client";
import StayRecords, { type Scope } from "./StayRecords";
import { useState, useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { X, History, CalendarClock, Undo2 } from "lucide-react";
const live = process.env.NEXT_PUBLIC_STAY_V2 === "enabled";
type Batch = { batch: string; latest: string; total: number };
type Review = { ids: string[]; created: number; skipped: number };
const sample = { batch: "demo", latest: "", total: 4 };
const tabs = ["Hoàn tác Excel", "Lịch sử ở", "Giữ chỗ"];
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
    [batches, setBatches] = useState<Batch[]>(live ? [] : [sample]),
    [chosen, choose] = useState<Batch>(),
    [plan, setPlan] = useState<Review>(),
    [busy, pending] = useState(false),
    [note, say] = useState(""),
    [ok, confirm] = useState(false);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  async function run(batch?: Batch, approved?: Review) {
    if (busy) return;
    pending(true);
    say("");
    confirm(false);
    setPlan(undefined);
    choose(batch);
    try {
      if (!live) {
        if (approved) {
          setBatches([]);
          say(
            "Đã mô phỏng khôi phục 2 hồ sơ và thu hồi 1 hồ sơ mới. Giữ nguyên 1 dòng đã sửa tiếp.",
          );
        } else if (batch)
          setPlan({ ids: ["1", "2", "3"], created: 1, skipped: 1 });
        else setBatches([sample]);
        return;
      }
      const { data, error } = await createClient().rpc("pvt_excel_review", {
        target: batch?.batch ?? null,
        expected: approved?.ids ?? null,
      });
      if (error)
        throw new Error(
          "Không thể xử lý. Hãy tải lại danh sách và kiểm tra quyền hoặc thay đổi mới.",
        );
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
        setBatches(data);
        if (!data.length) say("Chưa có đợt nhập còn hạn.");
      }
    } catch (e) {
      say(e instanceof Error ? e.message : "Không thể kiểm tra.");
    } finally {
      pending(false);
    }
  }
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
      {!live && tab === 0 && (
        <p className="my-2 text-wn text-xs">
          Mô phỏng bằng dữ liệu mẫu · Không ghi vào hệ thống
        </p>
      )}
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
                {live ? "Tải danh sách" : "Đặt lại"}
              </button>
            </div>
            <p className="text-mu text-xs">
              Bỏ qua dòng đã sửa tiếp, đổi vị trí hoặc thay đổi định danh. Chỉ
              thu hồi hồ sơ mới đủ điều kiện.
            </p>
            {batches.map((b) => (
              <button
                type="button"
                key={b.batch}
                disabled={busy}
                className={cls + " flex justify-between w-full"}
                onClick={() => run(b)}
              >
                <span>
                  {live
                    ? new Date(b.latest).toLocaleString("vi-VN")
                    : "Danh sách mẫu"}{" "}
                  · {b.total} dòng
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
                      {live ? "Xác nhận hoàn tác" : "Thử hoàn tác"}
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
