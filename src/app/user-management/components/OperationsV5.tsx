"use client";
import React, { useState } from "react";
import {
  ShieldCheck,
  Wrench,
  Stethoscope,
  RotateCcw,
  ClipboardCheck,
  Check,
  X,
  LockKeyhole,
} from "lucide-react";
import {
  allowed,
  duties,
  positions,
  titles,
  moveWork,
  steps,
  stockAfter,
  manages,
  type Actor,
  type Duty,
  type Delegation,
  type Position,
  type Work,
} from "@/lib/ktxV5";
const scope = "Khu mẫu · Dãy 1";
const card = "rounded-2xl border border-bdr bg-surf p-4 space-y-3";
const btn =
  "rounded-xl px-3 py-2 bg-pri text-white font-semibold text-sm disabled:opacity-40";
const soft =
  "rounded-xl border border-bdr bg-side px-3 py-2 text-sm text-tx hover:bg-act";
const initial: Work = { scope, stage: 0, assignee: "", performer: "" };
export default function OperationsV5({ initialRole, onClose }: { initialRole: Position; onClose: () => void }) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const el = dialog.current!;
    const overflow = document.body.style.overflow;
    el.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      el.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  const [version, reset] = useState(0);
  return (
    <dialog ref={dialog} aria-labelledby="trial-title" onCancel={onClose}
      className="m-auto w-[96vw] max-w-5xl max-h-[92dvh] rounded-2xl border border-bdr bg-side text-tx shadow-2xl backdrop:bg-black/55 overflow-y-auto overscroll-contain">
      <div className="space-y-4 px-4 sm:px-6 pb-5">
      <header className="sticky top-0 z-10 bg-side py-3 border-b border-bdr flex items-center gap-2">
        <div>
          <p className="text-xs font-bold text-pri2 uppercase tracking-widest">
            Dữ liệu mẫu
          </p>
          <h2 id="trial-title" className="text-lg font-bold">Thử quyền theo chức danh</h2>
        </div>
        <button className={soft + " ml-auto shrink-0"} onClick={() => reset((v) => v + 1)}>
          <RotateCcw className="inline mr-2" size={15} />
          Đặt lại
        </button>
        <button className={soft} aria-label="Đóng mô phỏng" onClick={onClose}><X size={17} /></button>
      </header>
      <p className="rounded-xl bg-act p-3 text-sm">
        Chuyển chức danh để thử quy trình. Mọi thao tác chỉ dùng dữ liệu mẫu và được xóa khi đóng.
      </p>
      <Lab key={version} initialRole={initialRole} />
      </div>
    </dialog>
  );
}
function Lab({ initialRole }: { initialRole: Position }) {
  const [role, choose] = useState<Position>(initialRole);
  const [zone, setZone] = useState(scope);
  const [grant, setGrant] = useState<Delegation>();
  const [work, setWork] = useState(initial);
  const [locked, lock] = useState<Position[]>([]);
  const [history, record] = useState<string[]>([]);
  const [visit, setVisit] = useState(0);
  const [qty, setQty] = useState(12);
  const [pending, request] = useState("Chưa có yêu cầu");
  const [shifts, shift] = useState("Chưa phân ca");
  const [assigned, setAssigned] = useState<Position>("staff");
  const [hours, duration] = useState(8);
  const [error, fail] = useState("");
  const [now, tick] = useState(() => Date.now());
  React.useEffect(() => {
    if (!grant) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [grant]);
  const actor: Actor = {
    role,
    id: role,
    blocks: [scope],
    locked: locked.includes(role),
  };
  const can = (d: Duty, author?: string) =>
    allowed(actor, d, zone, grant, author, now);
  function log(text: string) {
    fail("");
    record((h) => [titles[role] + " · " + text, ...h].slice(0, 30));
  }
  function advance(next: number) {
    try {
      setWork(moveWork(work, actor, next));
      log(steps[next]);
    } catch (e) {
      fail((e as Error).message);
    }
  }
  function adjust(n: number) {
    try {
      setQty(
        stockAfter(qty, n, "2030-12-31", new Date().toISOString().slice(0, 10)),
      );
      log("Cập nhật kho " + n);
    } catch (e) {
      fail((e as Error).message);
    }
  }
  const tech = can("technical") && zone === scope;
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        {positions.map((r) => (
          <button
            key={r}
            aria-pressed={role === r}
            onClick={() => {
              choose(r);
              fail("");
            }}
            className={
              "text-left text-sm p-3 rounded-xl border " +
              (r === role
                ? "border-pri bg-act text-pri2"
                : "border-bdr bg-surf text-tx hover:bg-act")
            }
          >
            <span className="block text-xs text-mu mb-1">
              {r==='super_admin'?'Toàn hệ thống':r==='admin'?'Điều hành':r==='coordinator'?'Điều phối':'Nghiệp vụ'} {locked.includes(r) ? "· Đã khóa" : ""}
            </span>
            <strong>{titles[r]}</strong>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Phạm vi thử"
          value={zone}
          onChange={(e) => setZone(e.target.value)}
          className={soft}
        >
          <option>{scope}</option>
          <option>Khu mẫu · Dãy 2</option>
        </select>
        <span className="text-sm text-mu">
          {role === "super_admin" ? "Toàn hệ thống" : "Phụ trách Dãy 1"} ·{" "}
          {Object.keys(duties).filter((d) => can(d as Duty)).length} nhóm quyền
        </span>
      </div>
      {error && (
        <p role="alert" className="text-red-500">
          {error}
        </p>
      )}
      <div className="grid lg:grid-cols-[1fr_1.25fr] gap-4 items-start">
        <section className={card}>
          <h2 className="font-bold">
            <ShieldCheck className="inline mr-2" size={19} />
            {titles[role]}
          </h2>
          {Object.entries(duties).map(([key, label]) => (
            <div
              key={key}
              className="flex justify-between items-center text-sm gap-1"
            >
              <span>{label}</span>
              {can(key as Duty) ? (
                <span className="text-ok font-semibold">
                  <Check className="inline" size={15} /> Có
                </span>
              ) : (
                <span className="text-mu">Không</span>
              )}
            </div>
          ))}
        </section>
        <div className="space-y-3">
          {zone !== scope || actor.locked ? (
            <section className={card}>
              {actor.locked
                ? "Tài khoản mẫu đã khóa"
                : "Dãy 2 không có công việc mẫu."}
            </section>
          ) : (
            <>
              {tech && (
                <section className={card}>
                  <h2 className="font-bold">
                    <Wrench className="inline mr-2" size={17} />
                    Kỹ thuật · BT-001
                  </h2>
                  <p className="text-sm">Phòng 102 · Kiểm tra quạt trần</p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <strong className="text-pri2">{steps[work.stage]}</strong>
                    {work.assignee && (
                      <span className="text-sm text-mu">
                        {titles[work.assignee as Position]}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {work.stage === 0 &&
                      can("assign") &&
                      !locked.includes("staff") && (
                        <button
                          className={soft}
                          onClick={() => {
                            setWork({ ...work, assignee: "staff" });
                            log("Giao BT-001 cho chuyên viên");
                          }}
                        >
                          Giao chuyên viên
                        </button>
                      )}
                    {work.stage === 0 && (
                      <button
                        className={btn}
                        disabled={!!work.assignee && work.assignee !== role}
                        onClick={() => advance(1)}
                      >
                        Nhận xử lý
                      </button>
                    )}
                    {work.stage === 1 && work.performer === role && (
                      <>
                        <button className={soft} onClick={() => advance(2)}>
                          Chờ vật tư
                        </button>
                        <button className={btn} onClick={() => advance(3)}>
                          Hoàn thành sửa chữa
                        </button>
                      </>
                    )}
                    {work.stage === 2 && work.performer === role && (
                      <button className={btn} onClick={() => advance(1)}>
                        Tiếp tục sửa
                      </button>
                    )}
                    {work.stage === 3 &&
                      (can("accept", work.performer) ? (
                        <button className={btn} onClick={() => advance(4)}>
                          Nghiệm thu
                        </button>
                      ) : (
                        <p className="text-sm text-mu">
                          Cần người khác có quyền nghiệm thu.
                        </p>
                      ))}
                  </div>
                </section>
              )}
              {can("stay") && (
                <section className={card}>
                  <h2 className="font-bold">Lưu trú · Chuyển dãy</h2>
                  <p className="text-sm">{pending}</p>
                  {role === "staff" && pending === "Chưa có yêu cầu" && (
                    <button
                      className={btn}
                      onClick={() => {
                        request("Chờ duyệt");
                        log("Đề xuất chuyển dãy");
                      }}
                    >
                      Gửi đề xuất
                    </button>
                  )}
                  {can("approve", "staff") && pending === "Chờ duyệt" && (
                    <div className="flex gap-2">
                      {["Đã duyệt", "Từ chối"].map((d) => (
                        <button
                          key={d}
                          className={soft}
                          onClick={() => {
                            request(d);
                            log(d + " chuyển dãy");
                          }}
                        >
                          {d}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
              {can("assign") && (
                <section className={card}>
                  <h2 className="font-bold">Phân ca</h2>
                  <p className="text-sm">{shifts}</p>
                  <select
                    aria-label="Người trực"
                    className={soft}
                    value={assigned}
                    onChange={(e) => setAssigned(e.target.value as Position)}
                  >
                    {positions.slice(3).map((p) => (
                      <option value={p} key={p}>
                        {titles[p]}
                      </option>
                    ))}
                  </select>{" "}
                  {["Sáng", "Chiều", "Đêm"].map((v) => (
                    <button
                      key={v}
                      disabled={locked.includes(assigned)}
                      className={soft}
                      onClick={() => {
                        shift(v + " · " + titles[assigned]);
                        log("Phân ca " + v);
                      }}
                    >
                      {v}
                    </button>
                  ))}
                </section>
              )}
              {can("delegate") && (
                <section className={card}>
                  <h2 className="font-bold">Ủy quyền cho Cán bộ đầu mối</h2>
                  <p className="text-sm">
                    Duyệt liên khu ·{" "}
                    {grant && !grant.revoked && grant.until > now
                      ? "Đến " + new Date(grant.until).toLocaleString("vi-VN")
                      : "Chưa cấp"}
                  </p>
                  <select
                    aria-label="Thời hạn"
                    className={soft}
                    value={hours}
                    onChange={(e) => duration(+e.target.value)}
                  >
                    {[1, 8, 24, 72].map((v) => (
                      <option value={v} key={v}>
                        {v} giờ
                      </option>
                    ))}
                  </select>{" "}
                  <button
                    disabled={locked.includes("coordinator")}
                    className={btn}
                    onClick={() => {
                      const from = Date.now();
                      tick(from);
                      setGrant({
                        by: role,
                        to: "coordinator",
                        from,
                        scope,
                        until: from + hours * 3600000,
                        revoked: false,
                        duty: "cross",
                      });
                      log("Ủy quyền " + hours + " giờ");
                    }}
                  >
                    Cấp tạm
                  </button>{" "}
                  {grant && !grant.revoked && (
                    <button
                      className={soft}
                      onClick={() => {
                        setGrant(undefined);
                        log("Thu hồi ủy quyền");
                      }}
                    >
                      Thu hồi
                    </button>
                  )}
                </section>
              )}
              {can("account") && (
                <section className={card}>
                  <h2 className="font-bold">
                    <LockKeyhole className="inline mr-2" size={16} />
                    Quản lý tài khoản cấp dưới · Mẫu
                  </h2>
                  {positions
                    .filter((p) => manages(role, p))
                    .map((p) => (
                      <div
                        key={p}
                        className="flex justify-between items-center text-sm"
                      >
                        {titles[p]}
                        <button
                          className={soft}
                          onClick={() => {
                            lock(
                              locked.includes(p)
                                ? locked.filter((r) => r !== p)
                                : [...locked, p],
                            );
                            if (p === "coordinator" || p === grant?.by)
                              setGrant(undefined);
                            log(
                              (locked.includes(p) ? "Mở khóa " : "Khóa ") +
                                titles[p],
                            );
                          }}
                        >
                          {locked.includes(p) ? "Mở khóa" : "Khóa"}
                        </button>
                      </div>
                    ))}
                </section>
              )}
              {can("health") && (
                <section className={card}>
                  <h2 className="font-bold">
                    <Stethoscope className="inline mr-2" size={18} />Y tế &amp;
                    Sức khỏe
                  </h2>
                  <p>
                    CN-001 · P.102 ·{" "}
                    {
                      [
                        "Chưa tiếp nhận",
                        "Đang theo dõi",
                        "Nghỉ đã xác nhận",
                        "Chuyển viện",
                        "Đã kết thúc",
                      ][visit]
                    }
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(visit === 0
                      ? [1]
                      : visit === 1
                        ? [2, 3, 4]
                        : visit === 4
                          ? []
                          : [4]
                    ).map((i) => (
                      <button
                        key={i}
                        className={soft}
                        onClick={() => {
                          setVisit(i);
                          log("Cập nhật lượt tiếp nhận");
                        }}
                      >
                        {
                          [
                            "",
                            "Tiếp nhận",
                            "Xác nhận nghỉ",
                            "Chuyển viện",
                            "Kết thúc",
                          ][i]
                        }
                      </button>
                    ))}
                  </div>
                  <p>
                    Gạc · Lô A01 · Còn {qty} {qty <= 5 ? "· Cần bổ sung" : ""}
                  </p>
                  <button className={soft} onClick={() => adjust(10)}>
                    Nhập 10
                  </button>{" "}
                  <button className={soft} onClick={() => adjust(-1)}>
                    Xuất 1
                  </button>
                </section>
              )}
              {can("stay") && visit > 0 && (
                <p className={card}>
                  Phối hợp y tế ·{" "}
                  {
                    [
                      "",
                      "Đang theo dõi",
                      "Nghỉ đã xác nhận",
                      "Đã chuyển viện",
                      "Đã kết thúc",
                    ][visit]
                  }
                </p>
              )}
              {can("audit") && (
                <section className={card}>
                  <h2 className="font-bold">
                    <ClipboardCheck className="inline mr-2" size={17} />
                    Nhật ký phiên thử
                  </h2>
                  {history.length === 0
                    ? "Chưa có thao tác"
                    : history.map((h, i) => (
                        <p key={i} className="text-sm">
                          {h}
                        </p>
                      ))}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
