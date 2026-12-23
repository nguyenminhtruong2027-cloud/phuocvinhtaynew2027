"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import type { Worker } from "@/data/workers";
import type { FacilityItem } from "@/lib/facilityCapacity";
import { inventory } from "@/lib/inventory";
import { forecast, monthlyPlan } from "@/lib/shiftPlan";

export default function OperationsDesk({
  scope,
  workers,
  facilities,
  capacity,
}: {
  scope: string;
  workers: Worker[];
  facilities: FacilityItem[];
  capacity: number;
}) {
  const [incoming, a] = useState(0),
    [leaving, b] = useState(0),
    [held, c] = useState(0);
  const result = forecast(capacity, workers.length, incoming, leaving, held);
  const [months, setMonths] = useState(() =>
    Array.from({ length: 6 }, () => ({ incoming: 0, outgoing: 0 })),
  );
  const plan = monthlyPlan(capacity, result?.expected ?? NaN, held, months);
  const origin = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
  const [year, month] = origin.split("-").map(Number);
  const rooms = useMemo(
    () =>
      inventory(facilities.filter((f) => scope === "all" || f.ktx === scope)),
    [facilities, scope],
  );
  const groups = useMemo(() => {
    const today = Date.parse(
      new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }),
    );
    const items = new Map<string, Worker[]>();
    for (const w of workers) {
      const date = (w.tamTruHetHan || "")
        .trim()
        .replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1");
      const days = Math.ceil((Date.parse(date) - today) / 86400000);
      const category =
        w.tamTruStatus !== "registered"
          ? "Chưa đăng ký"
          : !Number.isFinite(days)
            ? "Cần kiểm tra hạn"
            : days < 0
              ? "Đã hết hạn"
              : days <= 3
                ? "Còn 0–3 ngày"
                : days <= 7
                  ? "Còn 4–7 ngày"
                  : days <= 15
                    ? "Còn 8–15 ngày"
                    : days <= 30
                      ? "Còn 16–30 ngày"
                      : "Còn trên 30 ngày";
      if (!items.has(category)) items.set(category, []);
      items.get(category)!.push(w);
    }
    return Array.from(items);
  }, [workers]);
  return (
    <div className="grid md:grid-cols-2 gap-3 text-sm">
      <section className="rounded-xl border border-bdr p-4 bg-surf space-y-2">
        <h3 className="font-bold">Hạn tạm trú · {workers.length} hồ sơ</h3>
        <p>
          Phân loại theo trạng thái và ngày hết hạn đã nhập. Chọn nhóm để mở hồ
          sơ.
        </p>
        {groups.map(([label, list]) => (
          <details key={label}>
            <summary className="cursor-pointer py-1">
              {label} · <b>{list.length}</b>
            </summary>
            <div className="max-h-40 overflow-y-auto">
              {list.map((w) => (
                <Link
                  prefetch={false}
                  className="block underline py-1"
                  key={w.id}
                  href={"/worker-management?view=" + encodeURIComponent(w.id)}
                >
                  {w.day} / {w.phongSo} · {w.hoVaTen}
                </Link>
              ))}
            </div>
          </details>
        ))}
      </section>
      <section className="rounded-xl border border-bdr p-4 bg-surf space-y-3">
        <h3 className="font-bold">
          Dự báo theo kế hoạch · {capacity} chỗ vận hành
        </h3>
        <div className="grid grid-cols-3 gap-2">
          {[incoming, leaving, held].map((v, i) => (
            <label key={i}>
              {["Sắp vào", "Sắp ra", "Giữ / khóa"][i]}
              <input
                type="number"
                min="0"
                className="mt-1 w-full rounded-lg p-2 border border-bdr bg-act"
                value={v}
                onChange={(e) => [a, b, c][i](Number(e.target.value))}
              />
            </label>
          ))}
        </div>
        <p role="status" className="font-bold">
          {result
            ? "Dự kiến " +
              result.expected +
              " người · " +
              (result.balance < 0 ? "Thiếu " : "Còn ") +
              Math.abs(result.balance) +
              " chỗ"
            : "Kiểm tra số người ra và số chỗ giữ."}
        </p>
        <p>
          Nhập số chỗ trống đang bị giữ hoặc khóa. Cần đối soát giường trước khi
          tiếp nhận.
        </p>
        <details className="border-y border-bdr py-2">
          <summary className="cursor-pointer font-bold">
            Kế hoạch 6 tháng tới
          </summary>
          <p className="my-2">
            Tính tiếp từ số dự kiến bên trên, giữ nguyên số chỗ khóa. Kịch bản
            chỉ tồn tại khi mở trang.
          </p>
          <div className="grid grid-cols-4 gap-2 items-center">
            <b>Tháng</b>
            <b>Vào</b>
            <b>Ra</b>
            <b>Còn chỗ</b>
          </div>
          {months.map((row, i) => {
            const period = new Date(year, month + i, 1).toLocaleDateString(
              "vi-VN",
              { month: "2-digit", year: "numeric" },
            );
            const point = plan[i];
            return (
              <div key={i} className="grid grid-cols-4 gap-2 py-1 items-center">
                <span>{period}</span>
                {(["incoming", "outgoing"] as const).map((k) => (
                  <input
                    className="w-full p-2 bg-act rounded-lg"
                    key={k}
                    aria-label={period + (k === "incoming" ? " vào" : " ra")}
                    min="0"
                    type="number"
                    value={row[k]}
                    onChange={(e) =>
                      setMonths(
                        months.map((m, j) =>
                          j === i ? { ...m, [k]: Number(e.target.value) } : m,
                        ),
                      )
                    }
                  />
                ))}
                <strong
                  className={
                    !point || point.balance < 0 ? "text-dgr" : "text-ok"
                  }
                >
                  {point
                    ? point.balance < 0
                      ? "Thiếu " + Math.abs(point.balance)
                      : point.balance
                    : "Kiểm tra"}
                </strong>
              </div>
            );
          })}
        </details>
        <details>
          <summary className="cursor-pointer">
            Kiểm tra danh mục · {rooms.duplicates.length} vị trí trùng ·{" "}
            {rooms.excluded.length} dòng ngoài danh mục
          </summary>
          {[
            ...rooms.duplicates,
            ...rooms.excluded.map((f) =>
              [f.ktx, f.day, f.phong_khu_vuc].join(" · "),
            ),
          ].map((r, i) => (
            <p key={i}>{r}</p>
          ))}
        </details>
      </section>
    </div>
  );
}
