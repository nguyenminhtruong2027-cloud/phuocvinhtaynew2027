type Identity = { maNV?: string; cccd?: string; soCCCD?: string };
type Previous = Identity & { ngayVaoKTX: string; departedDate: string };
export type ReturnMode = "correction" | "new";
export function returnIssue(
  previous: Previous[],
  active: Identity[],
  mode: ReturnMode,
  date: string,
  today: string,
) {
  const docs = new Set<string>(),
    codes = new Set<string>();
  function remember(w: Identity) {
    const code = (w.maNV || "").toUpperCase().trim(),
      doc = (w.cccd || w.soCCCD || "").replace(/\s/g, "");
    const hit = (code && codes.has(code)) || (doc && docs.has(doc));
    if (code) codes.add(code);
    if (doc) docs.add(doc);
    return hit;
  }
  active.forEach(remember);
  for (const w of previous) {
    if (remember(w))
      return "Trùng mã nhân viên hoặc CCCD với hồ sơ đang ở hoặc trong nhóm đã chọn.";
    const d = mode === "new" ? date : w.ngayVaoKTX;
    if (
      !/^\d{4}-\d\d-\d\d$/.test(d) ||
      !Number.isFinite(Date.parse(d)) ||
      new Date(d).toISOString().slice(0, 10) !== d ||
      d > today
    )
      return "Ngày vào không hợp lệ hoặc ở tương lai.";
    if (
      w.departedDate &&
      (mode === "new" ? d < w.departedDate : d > w.departedDate)
    )
      return "Ngày vào không phù hợp ngày rời KTX. Kiểm tra lại loại tiếp nhận.";
  }
  return "";
}
