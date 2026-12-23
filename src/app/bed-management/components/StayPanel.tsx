"use client";
import { useState } from "react";
import { forecastBeds } from "@/lib/stayChecks";
import { ClipboardCheck, ChevronDown } from "lucide-react";

export default function StayPanel({
  ready,
  locked,
  issues,
  waiting,
  overdue,
  onSearch,
  onReady,
  onHolds,
  onExpire,
  defaultOpen = false,
  available = true,
}: {
  ready: number;
  locked: number;
  issues: { title: string; query: string }[];
  waiting: number;
  overdue: number;
  onSearch: (query: string) => void;
  onReady: () => void;
  onHolds: () => void;
  onExpire: () => void;
  defaultOpen?: boolean;
  available?: boolean;
}) {
  const [incoming, setIncoming] = useState(0);
  const [released, setReleased] = useState(0);
  const f = forecastBeds(ready, incoming, released);
  return (
    <details
      open={defaultOpen}
      className="bg-surf border border-bdr rounded-2xl group"
    >
      <summary className="flex items-center flex-wrap gap-3 p-4 cursor-pointer text-sm">
        <ClipboardCheck size={18} className="text-pri2" />
        <strong>Điều hành lưu trú</strong>
        <span className="text-ok font-bold">
          {available ? ready + " sẵn sàng" : "Đang chờ xác minh"}
        </span>
        <span className="text-mu">{waiting} chờ xếp</span>
        <span className={issues.length || overdue ? "text-wn" : "text-mu"}>
          {issues.length} cần đối soát · {overdue} quá hạn
        </span>
        <ChevronDown className="ml-auto group-open:rotate-180" size={16} />
      </summary>
      <div className="grid lg:grid-cols-2 gap-4 border-t border-bdr p-4 text-sm">
        <section className="space-y-3 min-w-0">
          {!available && (
            <p className="text-wn">
              Nếu chưa thấy số chỗ sau khi tải xong, hãy làm mới dữ liệu giường,
              khóa phòng và giữ chỗ.
            </p>
          )}
          <div className="font-bold">Tiếp nhận đoàn</div>
          <p className="text-xs text-mu">
            Theo bộ lọc hiện tại · Loại {locked} giường trống trong phòng khóa.
            Chưa xét điều kiện riêng của từng người.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {["Số người sắp đến", "Chỗ sắp bàn giao"].map((label, i) => (
              <label key={label} className="text-xs text-mu">
                {label}
                <input
                  type="number"
                  min="0"
                  max="100000"
                  placeholder="0"
                  value={(i ? released : incoming) || ""}
                  className="mt-1 block w-full bg-page border border-bdr rounded-lg p-2 text-tx"
                  onChange={(e) =>
                    (i ? setReleased : setIncoming)(
                      Math.min(
                        100000,
                        Math.max(0, Math.floor(Number(e.target.value) || 0)),
                      ),
                    )
                  }
                />
              </label>
            ))}
          </div>
          {available && (
            <p aria-live="polite" className="bg-page p-3 rounded-xl">
              {f.shortage
                ? "Thiếu " +
                  f.shortage +
                  " chỗ ngay. Sau bàn giao dự kiến còn thiếu " +
                  f.conditional +
                  "."
                : "Đủ chỗ · Còn " + f.remaining + " giường."}
            </p>
          )}
          <button
            type="button"
            disabled={!available}
            onClick={onReady}
            className="text-pri2 font-semibold"
          >
            Xem giường sẵn sàng
          </button>
        </section>
        <section className="space-y-2 min-w-0">
          <strong>Kiểm tra theo ca</strong>
          <div className="flex gap-3 flex-wrap">
            <button type="button" className="text-pri2" onClick={onHolds}>
              Xem giữ chỗ
            </button>
            {overdue > 0 && (
              <button type="button" className="text-wn" onClick={onExpire}>
                Rà soát quá hạn
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-3 text-xs font-semibold text-lnk">
            <a href="/worker-management?quick=no_bed">Người chưa xếp</a>
            <a href="/qr-portal?tab=bed_inspect">Kiểm kê QR</a>
            <a href="/qr-portal?tab=checkout_approval">Duyệt trả giường</a>
          </div>
          <p className="text-xs text-mu">
            Giường theo bộ lọc · Người chờ xếp theo khu và dãy. Chọn một dòng để
            tìm phòng.
          </p>
          <div className="max-h-44 overflow-auto">
            {issues.slice(0, 100).map((item, i) => (
              <button
                type="button"
                key={i}
                onClick={() => onSearch(item.query)}
                className="block w-full text-left py-2 border-t border-bdr text-xs"
              >
                {item.title}
              </button>
            ))}
            {issues.length > 100 && <p>Lọc theo dãy để xem các mục còn lại.</p>}
            {!issues.length && (
              <p className="text-mu">
                Không có cảnh báo vị trí trong danh sách này.
              </p>
            )}
          </div>
        </section>
      </div>
    </details>
  );
}
