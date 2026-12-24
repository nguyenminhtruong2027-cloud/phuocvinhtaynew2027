"use client";
import React, { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useOperations } from "@/context/OperationsContext";
import {
  stages,
  type Job,
  type Plan,
} from "@/lib/shiftPlan";

const blank: Plan = { jobs: [] };
const input =
  "rounded-lg border border-bdr bg-surf px-2 py-2 text-sm text-tx min-w-0 w-full";
const action = "rounded-lg bg-pri px-3 py-2 text-sm font-semibold text-white";
export default function ShiftPlan() {
  const { currentUser } = useAuth();
  const { selectedKtxScope } = useOperations();
  if (!currentUser?.id || !selectedKtxScope || selectedKtxScope === "all")
    return <p>Chọn một KTX để mở sổ nháp.</p>;
  const scope = "ktx-plan-v1:" + currentUser.id + ":" + selectedKtxScope;
  return <Desk key={scope} storage={scope} site={selectedKtxScope} />;
}
function Desk({ storage, site }: { storage: string; site: string }) {
  const [data, set] = useState<Plan>(blank),
    [msg, note] = useState(""),
    [tab, choose] = useState(0),
    [ready, enable] = useState(false);
  const [history, remember] = useState<Plan[]>([]);
  const [owner, filterOwner] = useState("");
  const [asset, filterAsset] = useState("");
  const [revision, rev] = useState<string | null>(null);
  useEffect(() => {
    function reload() {
      try {
        const raw = localStorage.getItem(storage);
        const next = raw ? JSON.parse(raw) : blank;
        if (!Array.isArray(next.jobs))
          throw Error();
        set({ jobs: next.jobs });
        rev(raw);
        enable(true);
      } catch {
        enable(false);
        note("Không đọc được sổ nháp trên trình duyệt này.");
      }
    }
    reload();
    const changed = (e: StorageEvent) => {
      if (e.key === storage || e.key === null) {
        remember([]);
        reload();
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [storage]);
  function save(next: Plan, message: string, undo = false) {
    try {
      if (!ready || localStorage.getItem(storage) !== revision) {
        note("Sổ vừa thay đổi. Vui lòng mở lại.");
        return;
      }
      const raw = JSON.stringify(next);
      localStorage.setItem(storage, raw);
      remember((prev) =>
        undo ? prev.slice(0, -1) : [...prev.slice(-9), data],
      );
      rev(raw);
      set(next);
      note(message);
    } catch {
      note("Không thể lưu trên máy. Chưa ghi nhận thay đổi.");
    }
  }
  const tasks = data.jobs
    .filter((j) => j.step < 3)
    .sort(
      (a, b) =>
        Number(b.urgent) - Number(a.urgent) || a.due.localeCompare(b.due),
    );
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (k: string) => String(form.get(k) || "");
    const location = { area: +get("area"), room: +get("room") };
    const j: Job = {
      ...location,
      id: crypto.randomUUID(),
      type: get("type"),
      asset: get("asset").trim().toUpperCase(),
      work: get("work"),
      owner: get("owner"),
      due: get("due"),
      urgent: form.has("urgent"),
      step: 0,
      times: [new Date().toLocaleString("vi-VN")],
    };
    save({ ...data, jobs: [j, ...data.jobs] }, "Đã thêm việc vào sổ nháp");
  }
  return (
    <section className="space-y-3 rounded-xl border border-bdr bg-surf p-4 text-sm">
      <strong>Sổ nháp · {site}</strong>
      <p>
        Chỉ lưu trên trình duyệt này theo tài khoản. Chưa gửi cho ca khác hoặc
        ghi vào hệ thống chính.
      </p>
      <div className="flex justify-between items-center gap-2 flex-wrap">
        <span>
          {tasks.filter((j) => j.due < today).length} quá hạn ·{" "}
          {tasks.filter((j) => j.urgent).length} khẩn ·{" "}
          {tasks.filter((j) => j.step === 2).length} chờ nghiệm thu
        </span>
        <button
          type="button"
          className="underline disabled:opacity-40"
          disabled={!history.length}
          onClick={() =>
            save(
              history[history.length - 1],
              "Đã hoàn tác thay đổi nháp gần nhất",
              true,
            )
          }
        >
          Hoàn tác nháp ({history.length})
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {[
          "Giao ca (" + tasks.length + ")",
          "Bảo trì tài sản",
          "Lịch sử",
        ].map((t, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={tab === i}
            className={
              tab === i ? action : "px-3 py-2 rounded-lg border border-bdr"
            }
            onClick={() => {
              choose(i);
              note("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab < 2 && (
        <form
          key={tab}
          onSubmit={submit}
          className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end"
        >
          <label>
            Dãy số
            <input
              className={input}
              name="area"
              type="number"
              min="1"
              max="999"
              required
            />
          </label>
          <label>
            Phòng số
            <input
              className={input}
              name="room"
              type="number"
              min="1"
              max="9999"
              required
            />
          </label>
          <>
              {tab === 1 && (
                <>
                  <label>
                    Mã thiết bị
                    <input
                      name="asset"
                      pattern="[A-Za-z0-9_\-]{1,24}"
                      required
                      placeholder="VD AC-01"
                      className={input}
                    />
                  </label>
                  <label>
                    Nghiệp vụ
                    <select className={input} name="work">
                      <option>Lắp đặt</option>
                      <option>Bảo dưỡng</option>
                      <option>Sửa chữa</option>
                      <option>Thay thế</option>
                      <option>Thu hồi</option>
                    </select>
                  </label>
                </>
              )}
              <label>
                {tab ? "Thiết bị" : "Công việc"}
                <select className={input} name="type">
                  {(tab
                    ? [
                        "Điều hòa",
                        "Quạt",
                        "Giường",
                        "Đèn",
                        "Ổ cắm",
                        "Đường nước",
                      ]
                    : [
                        "Điểm danh",
                        "Hồ sơ tạm trú",
                        "Kiểm tra phòng",
                        "Kiểm tra an ninh",
                      ]
                  ).map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                Phụ trách
                <select name="owner" className={input}>
                  <option>Ca ngày</option>
                  <option>Ca đêm</option>
                  <option>Kỹ thuật</option>
                  <option>Hành chính</option>
                </select>
              </label>
              <label>
                Hạn xử lý
                <input
                  className={input}
                  name="due"
                  type="date"
                  defaultValue={today}
                  required
                />
              </label>
              <label className="p-2">
                <input type="checkbox" name="urgent" /> Khẩn
              </label>
          </>
          <button disabled={!ready} className={action}>
            Lưu nháp
          </button>
        </form>
      )}
      <p role="status">{msg}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          className={input}
          aria-label="Lọc người phụ trách"
          value={owner}
          onChange={(e) => filterOwner(e.target.value)}
        >
          <option value="">Mọi ca và bộ phận</option>
          {Array.from(new Set(data.jobs.map((j) => j.owner))).map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <input
          className={input}
          placeholder="Tìm theo mã thiết bị"
          aria-label="Lọc thiết bị"
          value={asset}
          onChange={(e) => filterAsset(e.target.value)}
        />
      </div>
      <div className="max-h-72 overflow-auto divide-y divide-bdr">
        {(tab === 2 ? data.jobs : tasks)
              .filter(
                (j) =>
                  (!owner || j.owner === owner) &&
                  (!asset || j.asset?.includes(asset.trim().toUpperCase())) &&
                  (tab !== 1 || j.asset),
              )
              .map((j) => (
                <div
                  className="py-2 flex flex-wrap justify-between items-center gap-2"
                  key={j.id}
                >
                  <div>
                    <b>
                      {j.urgent ? "Khẩn · " : ""}
                      {j.asset && j.asset + " · " + j.work + " · "}
                      {j.type} · Dãy {j.area} / P.{j.room}
                    </b>{" "}
                    · {j.owner} · {stages[j.step]}
                    <p
                      className={
                        j.step < 3 && j.due < today ? "text-dgr font-bold" : ""
                      }
                    >
                      {j.step < 3 && j.due < today ? "Quá hạn" : "Hạn"} {j.due}
                    </p>
                    {tab === 2 &&
                      j.times.map((t, i) => (
                        <p key={i}>
                          {stages[i]} · {t}
                        </p>
                      ))}
                  </div>
                  {tab !== 2 && (
                    <button
                      type="button"
                      className={action}
                      onClick={() =>
                        save(
                          {
                            ...data,
                            jobs: data.jobs.map((x) =>
                              x.id === j.id
                                ? {
                                    ...x,
                                    step: x.step + 1,
                                    times: [
                                      ...x.times,
                                      new Date().toLocaleString("vi-VN"),
                                    ],
                                  }
                                : x,
                            ),
                          },
                          "Đã cập nhật bản nháp",
                        )
                      }
                    >
                      {
                        [
                          "Bắt đầu",
                          "Gửi nghiệm thu nội bộ (nháp)",
                          "Xác nhận hoàn tất",
                        ][j.step]
                      }
                    </button>
                  )}
                </div>
              ))}
      </div>
    </section>
  );
}
