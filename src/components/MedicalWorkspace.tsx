"use client";
import React, { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { createClient } from "@/lib/supabase/client";
import { getVNDateString } from "@/lib/vnDate";
import { Stethoscope } from "lucide-react";
type Patient = {
  id: string;
  name: string;
  location: string;
  visits: { at: string; state: string; note: string; followup?: string }[];
};
type Batch = { lot: string; item: string; qty: number; expiry: string };
export default function MedicalWorkspace() {
  const { signOut } = useAuth();
  const [patient, view] = useState<Patient>();
  const [stock, show] = useState<Batch[]>([]);
  const [busy, wait] = useState(false);
  const [msg, say] = useState("");
  const [page, switchPage] = useState<"care" | "store">("care");
  const today = getVNDateString();
  async function run(kind: string, form?: HTMLFormElement) {
    if (busy) return;
    const input = form ? Object.fromEntries(new FormData(form)) : {};
    wait(true);
    say("");
    if (kind === "lookup") view(undefined);
    try {
      const { error, data } = await createClient().rpc("ktx_medical_v5", {
        action: kind,
        payload: { ...input, worker: patient?.id },
      });
      if (error || data == null) throw Error();
      if (kind === "lookup" || kind === "visit") view(data);
      else show(data);
      if (kind === "visit" || kind === "move") {
        form?.reset();
        say("Đã ghi nhận");
      }
    } catch {
      say(
        "Không thể thực hiện. Kiểm tra phạm vi, dữ liệu nhập và kết nối trước khi thử lại.",
      );
    } finally {
      wait(false);
    }
  }
  const input = "rounded-xl p-3 bg-side border border-bdr text-sm w-full";
  const button = "rounded-xl bg-pri text-white px-4 py-3 disabled:opacity-50";
  return (
    <main className="min-h-screen p-5 bg-side text-tx">
      <div className="max-w-3xl mx-auto space-y-4">
        <header className="flex justify-between">
          <h1 className="text-xl font-bold">
            <Stethoscope className="inline" /> Y tế &amp; Sức khỏe
          </h1>
          <button onClick={() => void signOut()}>Đăng xuất</button>
        </header>
        <div className="flex gap-4">
          <button
            disabled={busy}
            onClick={() => {
              switchPage("care");
              say("");
            }}
            className={page === "care" ? button : ""}
          >
            Tiếp nhận
          </button>
          <button
            disabled={busy}
            onClick={() => {
              view(undefined);
              switchPage("store");
              void run("inventory");
            }}
            className={page === "store" ? button : ""}
          >
            Kho vật tư
          </button>
        </div>
        <p role="status">{busy ? "Đang xử lý…" : msg}</p>
        {page === "care" ? (
          <>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run("lookup", e.currentTarget);
              }}
            >
              <input
                name="code"
                required
                maxLength={80}
                placeholder="Mã nhân viên"
                className={input}
              />
              <button className={button} disabled={busy}>
                Tra cứu
              </button>
            </form>
            {patient && (
              <section className="bg-surf p-4 rounded-2xl space-y-3">
                <div className="flex justify-between">
                  <strong>
                    {patient.name} · {patient.location}
                  </strong>
                  <button disabled={busy} onClick={() => view(undefined)}>
                    Đóng hồ sơ
                  </button>
                </div>
                <form
                  key={patient.id}
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run("visit", e.currentTarget);
                  }}
                >
                  <select className={input} name="state">
                    {[
                      "Tiếp nhận",
                      "Theo dõi",
                      "Nghỉ đã xác nhận",
                      "Chuyển viện",
                      "Kết thúc",
                    ].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                  <textarea
                    name="note"
                    className={input}
                    maxLength={2000}
                    required
                    placeholder="Ghi nhận và xử lý của nhân viên y tế"
                  />
                  <label>
                    Ngày kiểm tra lại
                    <input
                      type="date"
                      className={input}
                      name="followup"
                      min={today}
                    />
                  </label>
                  <button disabled={busy} className={button}>
                    Ghi sổ
                  </button>
                </form>
                <h2>20 ghi nhận gần nhất</h2>
                {patient.visits.map((v, i) => (
                  <article key={i} className="border-t border-bdr py-2">
                    <strong>{v.state}</strong> ·{" "}
                    {new Date(v.at).toLocaleString("vi-VN")}
                    <p>{v.note}</p>
                    {v.followup && <p>Kiểm tra lại {v.followup}</p>}
                  </article>
                ))}
              </section>
            )}
          </>
        ) : (
          <>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run("move", e.currentTarget);
              }}
            >
              <input
                className={input}
                required
                name="item"
                maxLength={80}
                placeholder="Tên vật tư"
              />
              <input
                className={input}
                required
                name="lot"
                maxLength={50}
                placeholder="Mã lô"
              />
              <label>
                Hạn dùng
                <input
                  className={input}
                  required
                  type="date"
                  name="expiry"
                  min={today}
                />
              </label>
              <select name="direction" className={input}>
                <option value="in">Nhập</option>
                <option value="out">Xuất</option>
              </select>
              <input
                className={input}
                required
                type="number"
                min={1}
                max={100000}
                name="qty"
                placeholder="Số lượng"
              />
              <button className={button} disabled={busy}>
                Ghi giao dịch
              </button>
            </form>
            {stock.map((b) => (
              <p className={input} key={b.lot}>
                {b.item} · {b.lot} · Còn {b.qty} · Hạn {b.expiry}{" "}
                {b.expiry < today
                  ? "· Hết hạn"
                  : Date.parse(b.expiry) - Date.parse(today) <= 30 * 86400000
                    ? "· Sắp hết hạn"
                    : ""}{" "}
                {b.qty <= 5 ? "· Cần bổ sung" : ""}
              </p>
            ))}
          </>
        )}
      </div>
    </main>
  );
}
