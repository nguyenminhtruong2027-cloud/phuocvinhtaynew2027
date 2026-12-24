"use client";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  GripVertical,
  LayoutGrid,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
const ZonePublish = dynamic(() => import("./ZonePublish"));
import React, { useState, useRef, useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { useHubView } from "@/lib/useHubView";
import { hideBlocks } from "@/lib/hubPolicy";
import type { KtxZoneRecord } from "@/lib/ktxZones";
import { createClient } from "@/lib/supabase/client";

export type Campus = {
  meta: KtxZoneRecord;
  capacity: number;
  accRooms: number;
  activeWorkers: number;
  openTickets: number;
};

export type HubViewMode = "grid" | "table";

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

const btnBase =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-bdr bg-surf hover:bg-act text-xs font-semibold text-tx transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pri2/50";

const iconBtn =
  "inline-flex h-7 w-7 items-center justify-center rounded-lg border border-bdr bg-surf hover:bg-act text-mu hover:text-tx transition-colors shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pri2/50";

const key = (c: Campus) => c.meta.name;
const toggle = (arr: string[], name: string) =>
  arr.includes(name) ? arr.filter((n) => n !== name) : [...arr, name];

export default function HubControls({
  visibilityRef,
  cards,
  busy,
  tab,
  setTab,
  search = "",
  setSearch,
  viewMode = "grid",
  setViewMode,
}: {
  visibilityRef: React.RefObject<((name: string) => void) | null>;
  cards: Campus[];
  busy: boolean;
  tab: string;
  setTab: (v: string) => void;
  search?: string;
  setSearch?: (v: string) => void;
  viewMode?: HubViewMode;
  setViewMode?: (v: HubViewMode) => void;
}) {
  const { currentUser, isSuperAdmin } = useAuth();
  const { prefs, preview, save, simulate } = useHubView(
    currentUser?.id,
    isSuperAdmin,
  );
  const [msg, say] = useState("");
  const [target, pick] = useState("");
  const [reason, explain] = useState("");
  const [checking, check] = useState(false);
  const [counts, record] = useState(empty);
  const [log, append] = useState<string[]>([]);
  const [personal, setPersonal] = useState(false);
  const visibilityPanel = useRef<HTMLDialogElement>(null);
  const personalPanel = useRef<HTMLDialogElement>(null);
  const [shortcut, setShortcut] = useState<{
    name: string;
    card: Campus;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const panelId = React.useId();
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

  useEffect(() => {
    if (shortcut) visibilityPanel.current?.showModal();
  }, [shortcut]);

  useEffect(() => {
    const el = personalPanel.current;
    if (!el) return;
    if (personal) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [personal]);

  function change(p: Parameters<typeof save>[0]) {
    say(
      save(p)
        ? "Đã lưu lựa chọn cá nhân."
        : "Trình duyệt không cho phép lưu cài đặt.",
    );
  }

  function shift(name: string, offset: number) {
    const from = sorted.indexOf(name);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= sorted.length) return;
    const next = [...sorted];
    [next[from], next[to]] = [next[to], next[from]];
    change({ order: next });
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
      async function total(table: string, statusVal: string) {
        const { error, count } = await db
          .from(table)
          .select("id", { count: "exact", head: true })
          .in("ktx", targets)
          .eq("status", statusVal);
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
      say("Không lưu được trạng thái xem thử.");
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
      "Đã cập nhật bản xem thử trong tab này (không đổi trạng thái trên hệ thống).",
    );
  }

  const tabs: [string, string][] = [
    ["active", "Hoạt động"],
    ["onboarding", "Thiết lập"],
    ["hidden", "Tạm ẩn"],
    ["archived", "Lưu trữ"],
    ["all", "Tất cả"],
  ];

  const personalBadgeCount =
    prefs.pinned.filter((n) => order.includes(n)).length +
    prefs.hidden.filter((n) => order.includes(n)).length;

  return (
    <section className="space-y-2.5 text-tx">
      {/* Unified single-row toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
        {/* Segmented status filter bar */}
        <div
          role="tablist"
          aria-label="Lọc theo trạng thái khu KTX"
          className="inline-flex items-center gap-0.5 overflow-x-auto rounded-xl border border-bdr bg-surf p-1 max-w-full"
        >
          {tabs.map(([id, label]) => {
            const count = cards.filter(
              (c) => id === "all" || status(c) === id,
            ).length;
            const isSelected = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? "bg-pri text-white font-bold shadow-xs"
                    : "text-mu hover:text-tx hover:bg-act font-semibold"
                }`}
              >
                <span>{label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    isSelected ? "text-white/85" : "text-mu/80"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right utility controls: Search + View toggle + Personal dialog trigger + Preview reset */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          {setSearch && (
            <div className="relative flex-1 sm:flex-initial sm:w-56 min-w-[180px]">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mu"
                aria-hidden
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên, mã, phụ trách..."
                aria-label="Tìm kiếm khu KTX"
                className="h-9 w-full rounded-xl border border-bdr bg-surf pl-8 pr-7 text-xs text-tx placeholder:text-mu/80 focus:border-pri2 focus:outline-none focus:ring-2 focus:ring-pri2/15"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-mu hover:text-tx hover:bg-act cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          {setViewMode && (
            <div
              role="group"
              aria-label="Chế độ hiển thị"
              className="inline-flex items-center rounded-xl border border-bdr bg-surf p-0.5 shrink-0"
            >
              <button
                type="button"
                aria-pressed={viewMode === "grid"}
                onClick={() => setViewMode("grid")}
                title="Xem dạng thẻ"
                className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-act text-tx"
                    : "text-mu hover:text-tx"
                }`}
              >
                <LayoutGrid size={13} aria-hidden />
                <span>Thẻ</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "table"}
                onClick={() => setViewMode("table")}
                title="Xem dạng bảng so sánh"
                className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === "table"
                    ? "bg-act text-tx"
                    : "text-mu hover:text-tx"
                }`}
              >
                <Table2 size={13} aria-hidden />
                <span>Bảng</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              say("");
              setPersonal(true);
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              personalBadgeCount > 0
                ? "border-pri2/50 bg-pri2/10 text-lnk"
                : "border-bdr bg-surf hover:bg-act text-tx"
            }`}
          >
            <SlidersHorizontal size={14} aria-hidden />
            <span>Tùy chọn cá nhân</span>
            {personalBadgeCount > 0 && (
              <span className="font-mono tabular-nums text-[11px] font-bold">
                ({personalBadgeCount})
              </span>
            )}
          </button>

          {preview.length > 0 && (
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-wn/50 bg-wn/10 hover:bg-wn/20 px-3 text-xs font-bold text-wn whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              onClick={() => {
                simulate([]);
                setTab("active");
                pick("");
                say("Đã kết thúc chế độ xem thử.");
              }}
            >
              <RotateCcw size={13} aria-hidden />
              <span>Kết thúc thử ({preview.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* Transient preview banner or inline status notice */}
      {preview.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-wn/35 bg-wn/8 px-3.5 py-2 text-xs text-wn">
          <span>
            Đang xem thử ẩn <strong>{preview.length}</strong> khu ({preview.join(", ")}) trên trình duyệt này. Dữ liệu thật và QR vẫn hoạt động bình thường.
          </span>
        </div>
      )}

      {!shortcut && !personal && msg && (
        <p role="status" className="text-xs text-mu px-0.5">
          {msg}
        </p>
      )}

      {/* Personal Preferences Modal Dialog (keeps zone grid immediately visible above the fold) */}
      <dialog
        ref={personalPanel}
        aria-labelledby={panelId + "personal-title"}
        onCancel={(event) => {
          event.preventDefault();
          setPersonal(false);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setPersonal(false);
        }}
        className="m-auto w-[calc(100%_-_2rem)] max-w-lg max-h-[85dvh] overflow-hidden rounded-2xl border border-bdr2 bg-surf p-0 text-sm text-tx shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-xs"
      >
        <div className="flex flex-col max-h-[85dvh]">
          <header className="flex items-center justify-between gap-3 border-b border-bdr bg-side px-5 py-3.5 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-surf border border-bdr text-lnk shrink-0">
                <SlidersHorizontal size={15} aria-hidden />
              </span>
              <div className="min-w-0">
                <h2
                  id={panelId + "personal-title"}
                  className="text-sm font-extrabold text-tx truncate"
                >
                  Tùy chọn cá nhân
                </h2>
                <p className="text-[11px] text-mu truncate">
                  Chỉ áp dụng trên bộ chọn khu của riêng bạn
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPersonal(false)}
              aria-label="Đóng tùy chọn cá nhân"
              className="rounded-lg p-1.5 text-mu hover:bg-act hover:text-tx cursor-pointer"
            >
              <X size={17} />
            </button>
          </header>

          <div className="overflow-y-auto px-5 py-4 space-y-4">
            {/* Session startup preferences */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4 border-b border-bdr">
              <label className="space-y-1 text-xs">
                <span className="block font-semibold text-tx">Mở đầu phiên</span>
                <select
                  className="h-9 w-full rounded-lg border border-bdr bg-page px-2.5 text-xs font-medium text-tx focus:border-pri2 focus:outline-none focus:ring-2 focus:ring-pri2/15"
                  value={prefs.primary}
                  onChange={(e) =>
                    change({
                      primary: e.target.value,
                      remember: false,
                      last: "",
                    })
                  }
                >
                  <option value="">Theo mặc định hệ thống</option>
                  {shown.map((c) => (
                    <option key={key(c)} value={key(c)}>
                      {key(c)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-bdr bg-page/60 px-3 py-2 cursor-pointer self-end min-h-9">
                <input
                  type="checkbox"
                  checked={prefs.remember}
                  onChange={(e) =>
                    change({ remember: e.target.checked, last: "" })
                  }
                  className="mt-0.5 h-4 w-4 accent-pri rounded"
                />
                <span className="text-xs leading-tight">
                  <span className="block font-semibold text-tx">
                    Nhớ khu gần nhất
                  </span>
                  <span className="text-[11px] text-mu">
                    Tự chọn lại khi mở trang
                  </span>
                </span>
              </label>
            </div>

            {/* Draggable compact zone ordering list */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-tx">
                  Thứ tự &amp; ghim khu ({sortedCards.length})
                </p>
                <span className="text-[11px] text-mu">
                  Kéo thả hoặc dùng mũi tên
                </span>
              </div>

              <div className="divide-y divide-bdr rounded-xl border border-bdr bg-page/40 overflow-hidden">
                {sortedCards.length === 0 ? (
                  <p className="px-3.5 py-4 text-xs text-mu text-center">
                    Chưa có khu đang hoạt động.
                  </p>
                ) : (
                  sortedCards.map((c, i) => {
                    const name = key(c);
                    const isHidden = prefs.hidden.includes(name);
                    const isPinned = prefs.pinned.includes(name);
                    const isPrimary = prefs.primary === name;
                    return (
                      <div
                        key={name}
                        draggable
                        onDragStart={(e) =>
                          e.dataTransfer.setData("text/plain", name)
                        }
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
                        className={`flex items-center gap-2 px-3 py-2.5 bg-surf hover:bg-act/50 transition-colors ${
                          isHidden ? "opacity-60" : ""
                        }`}
                      >
                        <GripVertical
                          size={14}
                          className="text-mu/70 cursor-grab shrink-0"
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-bold text-tx truncate">
                              {name}
                            </span>
                            {isPrimary && (
                              <span className="text-[11px] font-semibold text-lnk shrink-0">
                                · Mặc định
                              </span>
                            )}
                            {isPinned && (
                              <span className="text-[11px] font-semibold text-ok shrink-0">
                                · Đã ghim
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-mu font-mono tabular-nums">
                            {c.accRooms} phòng · {c.activeWorkers}/{c.capacity}{" "}
                            chỗ
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            className={iconBtn}
                            aria-label={"Đưa lên " + name}
                            title="Đưa lên"
                            disabled={!i}
                            onClick={() => shift(name, -1)}
                          >
                            <ArrowUp size={13} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className={iconBtn}
                            aria-label={"Đưa xuống " + name}
                            title="Đưa xuống"
                            disabled={i === sorted.length - 1}
                            onClick={() => shift(name, 1)}
                          >
                            <ArrowDown size={13} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className={`${iconBtn} ${
                              isPinned
                                ? "border-ok/40 bg-ok/10 text-ok"
                                : ""
                            }`}
                            aria-label={
                              (isPinned ? "Bỏ ghim " : "Ghim ") + name
                            }
                            title={isPinned ? "Bỏ ghim" : "Ghim lên đầu"}
                            onClick={() =>
                              change({ pinned: toggle(prefs.pinned, name) })
                            }
                          >
                            {isPinned ? (
                              <PinOff size={13} aria-hidden />
                            ) : (
                              <Pin size={13} aria-hidden />
                            )}
                          </button>
                          <button
                            type="button"
                            className={`${iconBtn} ${
                              isHidden
                                ? "border-wn/40 bg-wn/10 text-wn"
                                : ""
                            }`}
                            aria-label={
                              (isHidden ? "Hiện " : "Ẩn ") + name
                            }
                            title={
                              isHidden
                                ? "Hiện lại trong bộ chọn"
                                : "Ẩn khỏi bộ chọn cá nhân"
                            }
                            disabled={
                              !isHidden &&
                              (shown.length <= 1 || prefs.primary === name)
                            }
                            onClick={() =>
                              change({
                                hidden: toggle(prefs.hidden, name),
                                last: prefs.last === name ? "" : prefs.last,
                              })
                            }
                          >
                            {isHidden ? (
                              <Eye size={13} aria-hidden />
                            ) : (
                              <EyeOff size={13} aria-hidden />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <p className="text-[11px] text-mu leading-relaxed">
                Khu ghim luôn đứng đầu bộ chọn. Ẩn cá nhân chỉ thu gọn danh sách
                của bạn; báo cáo hợp nhất vẫn tính đủ các khu đang hoạt động.
              </p>
            </div>

            {log.length > 0 && (
              <details className="rounded-xl border border-bdr bg-page/50 px-3 py-2 text-xs">
                <summary className="cursor-pointer font-semibold text-tx">
                  Nhật ký xem thử ({log.length})
                </summary>
                <div className="mt-2 space-y-1 text-[11px] text-mu font-mono">
                  {log.map((s, i) => (
                    <p key={i}>{s}</p>
                  ))}
                </div>
              </details>
            )}

            {msg && (
              <p role="status" className="text-xs font-medium text-ok">
                {msg}
              </p>
            )}
          </div>

          <footer className="flex items-center justify-end border-t border-bdr bg-side px-5 py-3 shrink-0">
            <button
              type="button"
              onClick={() => setPersonal(false)}
              className="inline-flex h-8 items-center rounded-lg bg-pri hover:bg-pri2 px-4 text-xs font-bold text-white cursor-pointer"
            >
              Xong
            </button>
          </footer>
        </div>
      </dialog>

      {/* Visibility / Hide / Unhide Check Dialog (SuperAdmin) */}
      {isSuperAdmin && shortcut && (
        <dialog
          ref={visibilityPanel}
          aria-labelledby={panelId + "title"}
          onCancel={(event) => {
            event.preventDefault();
            closeDialog();
          }}
          className="m-auto w-[calc(100%_-_2rem)] max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border border-bdr2 bg-surf p-5 text-sm text-tx shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-xs"
        >
          <div className="space-y-4">
            <header className="flex items-center gap-3">
              <span className="rounded-xl bg-act p-2 text-lnk shrink-0">
                {current ? (
                  <EyeOff size={18} aria-hidden />
                ) : (
                  <Eye size={18} aria-hidden />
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
                className="p-2 rounded-lg text-mu hover:bg-act hover:text-tx cursor-pointer"
              >
                <X size={18} />
              </button>
            </header>

            {current && (
              <div className="bg-page border border-bdr p-4 rounded-xl space-y-2 text-xs">
                <p className="font-bold text-tx font-mono tabular-nums">
                  {current.accRooms} phòng ·{" "}
                  {current.capacity.toLocaleString("vi-VN")} chỗ
                </p>
                <p className="text-mu font-mono tabular-nums">
                  {current.activeWorkers} người đang ở · {current.openTickets}{" "}
                  việc bảo trì mở
                </p>
                {checking ? (
                  <p role="status" className="text-mu">
                    Đang kiểm tra…
                  </p>
                ) : (
                  <>
                    {counts.verified && (
                      <p className="text-tx/90 font-mono tabular-nums">
                        QR chờ {counts.pending} · Trả phòng {counts.checkouts} ·
                        Giữ chỗ {counts.holds} · Giường có người{" "}
                        {counts.occupied}
                      </p>
                    )}
                    {blocks.length ? (
                      <ul className="space-y-1 text-dgr list-disc pl-4">
                        {blocks.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    ) : (
                      <>
                        <p className="text-tx/90">
                          Nếu ẩn, còn {active.length - 1} khu ·{" "}
                          {(
                            active.reduce((s, c) => s + c.capacity, 0) -
                            current.capacity
                          ).toLocaleString("vi-VN")}{" "}
                          chỗ vận hành.
                        </p>
                        <details className="border-t border-bdr pt-2 space-y-2">
                          <summary className="cursor-pointer font-semibold text-tx">
                            Ẩn thử trong tab này
                          </summary>
                          <p className="mt-1.5 text-mu">
                            QR và giao dịch thật vẫn hoạt động bình thường.
                          </p>
                          <input
                            aria-label="Lý do tạm ẩn"
                            className="mt-2 w-full bg-surf border border-bdr rounded-lg px-2.5 py-2 text-xs"
                            maxLength={120}
                            placeholder="Nhập lý do tạm ẩn..."
                            value={reason}
                            onChange={(e) => explain(e.target.value)}
                          />
                          <button
                            type="button"
                            className={`${btnBase} mt-2 px-3 py-1.5`}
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
                  className="flex justify-between items-center gap-2 rounded-xl border border-bdr bg-page px-3.5 py-2.5 text-xs"
                >
                  <span>
                    <strong>{key(c)}</strong> · {c.capacity} chỗ · Đã ẩn thử
                  </span>
                  <button
                    type="button"
                    className={`${btnBase} px-2.5 py-1.5`}
                    onClick={() => trial(c, true)}
                  >
                    <Eye size={14} aria-hidden />
                    <span>Hiện lại</span>
                  </button>
                </div>
              ))}

            {preview.length > 0 ? (
              !preview.includes(shortcut.name) && (
                <p className="rounded-xl border border-wn/40 tint-wn p-3 text-xs text-wn">
                  Đang có khu ở chế độ <strong>Tạm ẩn thử</strong> — hãy bấm{" "}
                  <strong>Kết thúc thử</strong> trước khi ẩn hoặc mở ẩn chính
                  thức cho toàn hệ thống.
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

            {msg && (
              <p role="status" className="text-xs text-mu">
                {msg}
              </p>
            )}
          </div>
        </dialog>
      )}
    </section>
  );
}
