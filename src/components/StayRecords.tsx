"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { hubVisibility, type HubZone } from "@/lib/hubPolicy";
import type { Worker } from "@/data/workers";
import { RefreshCw } from "lucide-react";

export type Scope = {
  scope: string;
  zones: HubZone[];
  preview: string[];
  workers: Worker[];
  loading: boolean;
};
type Item = {
  ktx: string;
  day: string;
  phong_so: string;
  giuong?: string;
  ho_va_ten?: string;
  ngay_vao_ktx?: string;
  ngay_ra_ktx?: string;
  linked?: boolean;
  group_name?: string;
  expected_date?: string;
  status?: string;
};
const labels: Record<string, string> = {
  active: "Đang giữ",
  fulfilled: "Đã nhận",
  expired: "Hết hạn",
  cancelled: "Đã hủy",
};
const size = 20;
function date(value?: string) {
  return value?.match(/^\d{4}-\d\d-\d\d$/)
    ? value.split("-").reverse().join("/")
    : value || "Chưa rõ";
}
export default function StayRecords({
  scope,
  zones,
  preview,
  workers,
  loading,
  history,
}: Scope & { history: boolean }) {
  const { visible, canonical } = hubVisibility(zones, preview);
  const allowed = (name: string) =>
    !!name && visible(name) && (!scope || canonical(name) === canonical(scope));
  const names = JSON.stringify(
    [
      ...new Set(
        zones
          .filter((z) => allowed(z.name))
          .flatMap((z) => [z.name, ...(z.aliases || [])])
          .filter(allowed),
      ),
    ].sort(),
  );
  const people = history ? workers.filter((w) => allowed(w.ktx)) : [];
  const [choice, select] = useState(history ? "" : "active"),
    [page, setPage] = useState(0),
    [reload, update] = useState(0);
  const person = people.find((w) => w.id === choice);
  const filter = history ? person?.id || "" : choice;
  const key = JSON.stringify([names, filter, page, reload, history, loading]);
  const [result, setResult] = useState<{
    key: string;
    items: Item[];
    total: number;
    error?: boolean;
  }>();
  useEffect(() => {
    if (loading) return;
    const namesList: string[] = JSON.parse(names);
    if (!namesList.length) return;
    const controller = new AbortController();
    async function get() {
      const client = createClient();
      const from = page * size;
      const response =
        history && filter
          ? await client
              .rpc("pvt_stay_visits", { wid: filter })
              .abortSignal(controller.signal)
          : history
            ? await client
                .from("worker_stay_history")
                .select(
                  "ho_va_ten,ktx,day,phong_so,giuong,ngay_vao_ktx,ngay_ra_ktx",
                  { count: "exact" },
                )
                .in("ktx", namesList)
                .order("archived_at", { ascending: false })
                .order("id")
                .range(from, from + size - 1)
                .abortSignal(controller.signal)
            : await client
                .from("bed_reservations")
                .select(
                  "ktx,day,phong_so,giuong,group_name,expected_date,status",
                  { count: "exact" },
                )
                .in("ktx", namesList)
                .eq("status", filter)
                .order(filter === "active" ? "expected_date" : "updated_at", {
                  ascending: filter === "active",
                })
                .order("id")
                .range(from, from + size - 1)
                .abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (response.error || !Array.isArray(response.data)) throw Error();
      const items: Item[] = response.data.filter((r: Item) =>
        namesList.includes(r.ktx),
      );
      setResult({ key, items, total: response.count ?? items.length });
    }
    get().catch(() => {
      if (!controller.signal.aborted)
        setResult({ key, items: [], total: 0, error: true });
    });
    return () => controller.abort();
  }, [key, names, history, filter, page, loading]);
  const data = result?.key === key ? result : null;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <strong>{scope || "Tất cả khu đang hiển thị"}</strong>
        <button
          type="button"
          onClick={() => {
            setPage(0);
            update((x) => x + 1);
          }}
          className="inline-flex gap-2 items-center text-lnk text-xs"
        >
          <RefreshCw size={14} />
          Làm mới
        </button>
      </div>
      <select
        aria-label={history ? "Chọn hồ sơ" : "Trạng thái giữ chỗ"}
        className="w-full rounded-lg border border-bdr bg-surf p-2 text-tx"
        value={filter}
        onChange={(e) => {
          select(e.target.value);
          setPage(0);
        }}
      >
        {history ? (
          <>
            <option value="">Tất cả đợt lưu trú đã kết thúc</option>
            {people.map((w) => (
              <option key={w.id} value={w.id}>
                {w.hoVaTen} · {w.maNV || w.phongSo} · {w.ktx}
              </option>
            ))}
          </>
        ) : (
          Object.entries(labels).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))
        )}
      </select>
      {!loading && names === "[]" ? (
        <p role="status">Chưa có khu khả dụng trong phạm vi này.</p>
      ) : !data ? (
        <p role="status">Đang tải…</p>
      ) : data.error ? (
        <p className="text-wn" role="alert">
          Không tải được dữ liệu. Vui lòng làm mới.
        </p>
      ) : (
        <>
          <p className="text-xs text-mu" role="status">
            {history
              ? data.total +
                " đợt lưu trú" +
                (person ? " · Lọc trong 50 đợt gần nhất của hồ sơ" : "")
              : labels[filter] + " · " + data.total + " lượt"}
          </p>
          {!data.items.length ? (
            <p className="py-5 text-center text-mu">
              {history
                ? "Chưa có lịch sử phù hợp."
                : "Không có lượt giữ chỗ phù hợp."}
            </p>
          ) : (
            <ul className="divide-y divide-bdr max-h-[40vh] overflow-y-auto">
              {data.items.map((r, i) => (
                <li className="py-2" key={i}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      {history ? r.ho_va_ten || person?.hoVaTen : r.group_name}
                    </strong>
                    <span className="text-xs text-lnk">
                      {history
                        ? date(r.ngay_vao_ktx) + " → " + date(r.ngay_ra_ktx)
                        : "Dự kiến " + date(r.expected_date)}
                    </span>
                  </div>
                  <p className="text-xs text-mu">
                    {r.ktx} · Dãy {r.day || "—"} · Phòng {r.phong_so || "—"}
                    {r.giuong ? " · Giường " + r.giuong : ""}
                    {r.linked ? " · Khớp thông tin khác mã" : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {!(history && filter) && (page > 0 || data.total > size) && (
            <div className="flex justify-between text-lnk">
              <button
                type="button"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Trước
              </button>
              <span>Trang {page + 1}</span>
              <button
                type="button"
                disabled={(page + 1) * size >= data.total}
                onClick={() => setPage(page + 1)}
              >
                Sau
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
