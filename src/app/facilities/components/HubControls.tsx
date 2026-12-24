"use client";
import {
  Eye,
  EyeOff,
  SlidersHorizontal,
  ChevronDown,
  RotateCcw,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
const ZonePublish = dynamic(() => import("./ZonePublish"));
import React, { useState, useRef } from "react";
import { useAuth } from "@/context/AuthContext";
import { useHubView } from "@/lib/useHubView";
import { hideBlocks, hubKey } from "@/lib/hubPolicy";
import type { KtxZoneRecord } from "@/lib/ktxZones";
import { createClient } from "@/lib/supabase/client";

export type Campus = {
  meta: KtxZoneRecord;
  capacity: number;
  accRooms: number;
  activeWorkers: number;
  openTickets: number;
};
type Counts = {
  pending: number;
  checkouts: number;
  holds: number;
  occupied: number;
  verified: boolean;
};
const empty: Counts = {
  pending: 0,
  checkouts: 0,
  holds: 0,
  occupied: 0,
  verified: false,
};
const chip =
  "px-3 py-2 rounded-lg border border-bdr hover:bg-act text-sm font-semibold disabled:opacity-50";
const key = (c: Campus) => c.meta.name;
const toggle = (arr: string[], name: string) =>
  arr.includes(name) ? arr.filter((n) => n !== name) : [...arr, name];
export default function HubControls({
  visibilityRef,
  cards,
  busy,
  tab,
  setTab,
}: {
  visibilityRef: React.RefObject<((name: string) => void) | null>;
  cards: Campus[];
  busy: boolean;
  tab: string;
  setTab: (v: string) => void;
}) {
  const { currentUser, isSuperAdmin } = useAuth();
  const { prefs, preview, save, simulate } = useHubView(
    currentUser?.id,
    isSuperAdmin,
  );
  const [msg, say] = useState(""),
    [target, pick] = useState(""),
    [reason, explain] = useState(""),
    [checking, check] = useState(false);
  const [counts, record] = useState(empty);
  const [log, append] = useState<string[]>([]);
  const [personal, setPersonal] = useState(false);
  const visibilityPanel = useRef<HTMLDialogElement>(null);
  const [shortcut, setShortcut] = useState<{
    name: string;
    card: Campus;
  } | null>(null);
  React.useImperativeHandle(visibilityRef, () => (name: string) => {
    const card = cards.find((c) => key(c) === name);
    if (!card || busy || !isSuperAdmin) return;
    say("");
    setShortcut({ name, card });
    if (active.includes(card)) void inspect(card);
    else {
      serial.current++;
      check(false);
      pick("");
    }
  });
  const panelId = React.useId();
  const [saving, setSaving] = useState(false);
  const closeDialog = () => {
    if (saving) return;
    serial.current++;
    visibilityPanel.current?.close();
    setShortcut(null);
    check(false);
    pick("");
    explain("");
    record(empty);
  };
  React.useEffect(() => {
    if (shortcut) visibilityPanel.current?.showModal();
  }, [shortcut]);
  const serial = useRef(0);
  const active = cards.filter(
    (c) => c.meta.status === "active" && !preview.includes(key(c)),
  );
  const choices = active.filter((c) => !prefs.hidden.includes(key(c)));
  const shown = choices.length ? choices : active;
  const current = cards.find((c) => key(c) === target);
  const blocks = hideBlocks({
    ...counts,
    residents: current?.activeWorkers || 0,
    active: active.length,
    primary: prefs.primary === target || !!current?.meta.hub_default,
    verified: counts.verified && !busy,
  });
  const status = (c: Campus) =>
    preview.includes(key(c)) ? "hidden" : c.meta.status;
  const order = active.map(key);
  const sorted = [
    ...prefs.order.filter((n) => order.includes(n)),
    ...order.filter((n) => !prefs.order.includes(n)),
  ];
  const sortedCards = [...active].sort(
    (a, b) => sorted.indexOf(key(a)) - sorted.indexOf(key(b)),
  );
  function change(p: Parameters<typeof save>[0]) {
    say(
      save(p)
        ? "Đã lưu lựa chọn riêng trên máy."
        : "Trình duyệt không cho lưu.",
    );
  }
  function shift(name: string, offset: number) {
    const from = sorted.indexOf(name),
      to = from + offset;
    if (from < 0 || to < 0 || to >= sorted.length) return;
    [sorted[from], sorted[to]] = [sorted[to], sorted[from]];
    change({ order: sorted });
  }
  async function inspect(card: Campus) {
    const request = ++serial.current;
    pick(key(card));
    explain("");
    record(empty);
    check(true);
    say("");
    try {
      const db = createClient();
      const targets = [key(card), ...card.meta.aliases].filter(Boolean);
      async function total(table: string, status: string) {
        const { error, count } = await db
          .from(table)
          .select("id", { count: "exact", head: true })
          .in("ktx", targets)
          .eq("status", status);
        if (error || count == null) throw Error();
        return count;
      }
      const [pending, checkouts, holds, occupied] = await Promise.all([
        total("worker_registrations", "pending"),
        total("checkout_requests", "pending"),
        total("bed_reservations", "active"),
        total("beds", "occupied"),
      ]);
      if (request === serial.current)
        record({ pending, checkouts, holds, occupied, verified: true });
    } catch {
      if (request === serial.current) record(empty);
    } finally {
      if (request === serial.current) check(false);
    }
  }
  function trial(c: Campus, restore = false) {
    if (saving) return;
    if (
      !isSuperAdmin ||
      (!restore &&
        (blocks.length ||
          checking ||
          !reason.trim() ||
          key(c) !== target ||
          !active.includes(c)))
    )
      return;
    const name = key(c);
    if (
      !simulate(
        restore ? preview.filter((s) => s !== name) : [...preview, name],
      )
    ) {
      say("Không lưu được trạng thái thử.");
      return;
    }
    append((prev) => [
      new Date().toLocaleTimeString("vi-VN") +
        " · " +
        (restore ? "Mở lại" : "Tạm ẩn") +
        " · " +
        name +
        " · " +
        c.accRooms +
        " phòng · " +
        c.capacity +
        " chỗ" +
        (restore ? "" : " · " + reason.trim()),
      ...prev,
    ]);
    closeDialog();
    setTab(restore ? "active" : "hidden");
    say(
      "Đã thay đổi bản xem thử trong tab này. Không đổi trạng thái trên Supabase.",
    );
  }
  const tabs = [
    ["active", "Đang hoạt động"],
    ["onboarding", "Thiết lập"],
    ["hidden", "Tạm ẩn"],
    ["archived", "Lưu trữ"],
    ["all", "Tất cả"],
  ];
  return (
    <section className="space-y-4 text-tx">
      <div className="pvt-scope rounded-2xl border border-bdr bg-surf px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold">
              Phạm vi vận hành{preview.length ? " · Xem thử" : ""}
            </h2>
            <p className="text-sm text-mu">
              {active.length} khu · {active.reduce((n, c) => n + c.accRooms, 0)}{" "}
              phòng ·{" "}
              {active
                .reduce((n, c) => n + c.capacity, 0)
                .toLocaleString("vi-VN")}{" "}
              chỗ
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={personal}
              aria-controls={panelId + "personal"}
              onClick={() => setPersonal(!personal)}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 ${personal ? "border-blue-500/50 bg-blue-500/10 text-lnk" : "border-bdr hover:bg-act"}`}
            >
              <SlidersHorizontal size={16} aria-hidden />
              Cá nhân
              <ChevronDown
                size={14}
                aria-hidden
                className={personal ? "rotate-180" : "text-mu"}
              />
            </button>
            {preview.length > 0 && (
              <button
                className={chip}
                onClick={() => {
                  simulate([]);
                  setTab("active");
                  pick("");
                  say("Đã kết thúc xem thử.");
                }}
              >
                <RotateCcw size={14} className="inline" aria-hidden /> Kết thúc
                thử
              </button>
            )}
          </div>
        </div>
        <div
          id={panelId + "personal"}
          hidden={!personal}
          className="mt-3 border-t border-bdr pt-1"
        >
          <p className="text-sm my-3">
            Ẩn cá nhân chỉ thu gọn bộ chọn của bạn. Báo cáo hợp nhất vẫn tính
            các khu hoạt động. Khu ghim đứng trước.
          </p>
          <div className="flex gap-3 flex-wrap items-center">
            <label className="text-sm">
              Mở đầu phiên{" "}
              <select
                className="bg-act p-2 rounded-lg"
                value={prefs.primary}
                onChange={(e) =>
                  change({ primary: e.target.value, remember: false, last: "" })
                }
              >
                <option value="">Theo hệ thống</option>
                {shown.map((c) => (
                  <option key={key(c)}>{key(c)}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <input
                type="checkbox"
                checked={prefs.remember}
                onChange={(e) =>
                  change({ remember: e.target.checked, last: "" })
                }
              />{" "}
              Nhớ khu chọn gần nhất
            </label>
          </div>
          {sortedCards.map((c, i) => {
            const name = key(c),
              hidden = prefs.hidden.includes(name);
            return (
              <div
                key={name}
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", name)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const n = e.dataTransfer.getData("text/plain");
                  if (sorted.includes(n)) {
                    const next = sorted.filter((v) => v !== n);
                    next.splice(i, 0, n);
                    change({ order: next });
                  }
                }}
                className="flex gap-2 items-center py-2 flex-wrap border-b border-bdr"
              >
                <b className="mr-auto text-sm">
                  {name}
                  {prefs.primary === name ? " · Mặc định" : ""}
                </b>
                <button
                  className={chip}
                  aria-label={"Đưa lên " + name}
                  disabled={!i}
                  onClick={() => shift(name, -1)}
                >
                  ↑
                </button>
                <button
                  className={chip}
                  aria-label={"Đưa xuống " + name}
                  disabled={i === sorted.length - 1}
                  onClick={() => shift(name, 1)}
                >
                  ↓
                </button>
                <button
                  className={chip}
                  onClick={() => change({ pinned: toggle(prefs.pinned, name) })}
                >
                  {prefs.pinned.includes(name) ? "Bỏ ghim" : "Ghim"}
                </button>
                <button
                  className={chip}
                  disabled={
                    !hidden && (shown.length <= 1 || prefs.primary === name)
                  }
                  onClick={() =>
                    change({
                      hidden: toggle(prefs.hidden, name),
                      last: prefs.last === name ? "" : prefs.last,
                    })
                  }
                >
                  {hidden ? (
                    <Eye size={15} className="inline mr-1" aria-hidden />
                  ) : (
                    <EyeOff size={15} className="inline mr-1" aria-hidden />
                  )}
                  {hidden ? "Hiện" : "Ẩn"}
                </button>
              </div>
            );
          })}
        </div>
        {isSuperAdmin && shortcut && (
          <dialog
            ref={visibilityPanel}
            aria-labelledby={panelId + "title"}
            onCancel={(event) => {
              event.preventDefault();
              closeDialog();
            }}
            className="m-auto w-[calc(100%_-_2rem)] max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border border-bdr bg-surf p-5 text-sm text-tx shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-sm"
          >
            <div className="space-y-4">
              <header className="flex items-center gap-3">
                <span className="rounded-xl bg-act p-2 text-lnk">
                  {current ? (
                    <EyeOff size={19} aria-hidden />
                  ) : (
                    <Eye size={19} aria-hidden />
                  )}
                </span>
                <h2
                  id={panelId + "title"}
                  className="flex-1 text-base font-bold break-words"
                >
                  {current ? "Kiểm tra ẩn" : "Hiện lại"} · {shortcut.name}
                </h2>
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeDialog}
                  aria-label="Đóng hộp thoại"
                  className="p-2 rounded-lg text-mu hover:bg-act hover:text-tx"
                >
                  <X size={18} />
                </button>
              </header>
              {current && (
                <div className="bg-act p-4 rounded-xl space-y-2">
                  <b>
                    {current.accRooms} phòng ·{" "}
                    {current.capacity.toLocaleString("vi-VN")} chỗ
                  </b>
                  <p>
                    {current.activeWorkers} người đang ở · {current.openTickets}{" "}
                    việc bảo trì mở
                  </p>
                  {checking ? (
                    <p role="status">Đang kiểm tra…</p>
                  ) : (
                    <>
                      {counts.verified && (
                        <p>
                          QR chờ {counts.pending} · Trả phòng {counts.checkouts}{" "}
                          · Giữ chỗ {counts.holds} · Giường có người{" "}
                          {counts.occupied}
                        </p>
                      )}
                      {blocks.length ? (
                        <ul className="text-dgr">
                          {blocks.map((b) => (
                            <li key={b}>{b}</li>
                          ))}
                        </ul>
                      ) : (
                        <>
                          <p>
                            Nếu ẩn, còn {active.length - 1} khu ·{" "}
                            {active.reduce((s, c) => s + c.capacity, 0) -
                              current.capacity}{" "}
                            chỗ vận hành.
                          </p>
                          <details className="border-t border-bdr pt-2">
                            <summary className="cursor-pointer font-semibold">
                              Ẩn thử trong tab này
                            </summary>
                            <p className="my-2 text-mu">
                              QR và giao dịch thật vẫn hoạt động.
                            </p>
                            <input
                              aria-label="Lý do tạm ẩn"
                              className="w-full bg-surf border border-bdr rounded-lg p-2"
                              maxLength={120}
                              placeholder="Lý do tạm ẩn"
                              value={reason}
                              onChange={(e) => explain(e.target.value)}
                            />
                            <button
                              className={chip}
                              disabled={saving || !reason.trim()}
                              onClick={() => trial(current)}
                            >
                              Áp dụng xem thử
                            </button>
                          </details>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {cards
                .filter(
                  (c) => preview.includes(key(c)) && shortcut.name === key(c),
                )
                .map((c) => (
                  <div
                    key={key(c)}
                    className="flex justify-between items-center"
                  >
                    <span>
                      {key(c)} · {c.capacity} chỗ · Đã ẩn thử
                    </span>
                    <button className={chip} onClick={() => trial(c, true)}>
                      <Eye size={15} className="inline mr-1" aria-hidden />
                      Hiện lại
                    </button>
                  </div>
                ))}
              {preview.length > 0 ? (
                !preview.includes(shortcut.name) && (
                  <p className="rounded-xl border border-wn/40 tint-wn p-3 text-xs text-wn">
                    Đang có khu ở chế độ <strong>Tạm ẩn thử</strong> — hãy bấm <strong>Thoát xem thử</strong> trước khi ẩn hoặc mở ẩn chính thức cho toàn hệ thống.
                  </p>
                )
              ) : (
                <ZonePublish
                  setSaving={setSaving}
                  onSuccess={(action) => {
                    closeDialog();
                    setTab(action === "hide" ? "hidden" : "active");
                    say(
                      "Đã cập nhật " + shortcut.name + " cho toàn hệ thống.",
                    );
                  }}
                  cards={cards.filter((c) => key(c) === shortcut.name)}
                  approved={!blocks.length && !checking ? target : ""}
                />
              )}
              {msg && <p role="status">{msg}</p>}
            </div>
          </dialog>
        )}
        {log.length > 0 && (
          <details>
            <summary>Nhật ký thử từ khi mở trang</summary>
            {log.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
        )}
        {!shortcut && msg && (
          <p role="status" className="mt-2 text-sm">
            {msg}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={
              tab === id
                ? "px-3 py-2 rounded-lg text-sm bg-pri text-white font-bold"
                : chip
            }
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label} ·{" "}
            {cards.filter((c) => id === "all" || status(c) === id).length}
          </button>
        ))}
      </div>
      {!busy && !cards.some((c) => tab === "all" || status(c) === tab) && (
        <p className="text-sm text-mu">Không có khu trong nhóm này.</p>
      )}
    </section>
  );
}
