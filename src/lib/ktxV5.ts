export const titles = {
  super_admin: "Quản trị tối cao",
  admin: "Trưởng ban quản lý · Admin cấp 1",
  coordinator: "Cán bộ đầu mối · Admin cấp 2",
  staff: "Chuyên viên quản lý",
  medical: "Nhân viên y tế",
} as const;
export type Position = keyof typeof titles;
export const positions = Object.keys(titles) as Position[];
export const duties = {
  stay: "Lưu trú, giường và QR",
  technical: "Sửa chữa, bảo dưỡng và kiểm kê",
  assign: "Điều phối và phân ca",
  accept: "Nghiệm thu độc lập",
  approve: "Duyệt liên dãy",
  cross: "Duyệt liên khu",
  account: "Quản lý tài khoản cấp dưới",
  blacklist:"Quản lý danh sách đen",
  rooms:"Thêm và sửa phòng, dãy",
  removeRoom:"Xóa phòng, dãy",
  delegate: "Ủy quyền",
  audit: "Nhật ký nghiệp vụ",
  health: "Sổ y tế và vật tư",
  summary: "Tổng hợp vận hành",
  system: "Cấu hình và sao lưu",
};
export type Duty = keyof typeof duties;
export const grants: Record<Position, Duty[]> = {
  super_admin: [
    "stay",
    "technical",
    "blacklist", "rooms", "assign",
    "accept",
    "approve",
    "cross",
    "account",
    "removeRoom", "delegate",
    "audit",
    "summary",
    "system",
  ],
  admin: [
    "stay",
    "technical",
    "blacklist", "rooms", "assign",
    "accept",
    "approve",
    "cross",
    "account",
    "removeRoom", "delegate",
    "audit",
    "summary",
  ],
  coordinator: [
    "account",
    "stay",
    "technical",
    "blacklist", "rooms", "assign",
    "accept",
    "approve",
    "audit",
    "summary",
  ],
  staff: ["stay", "technical"],
  medical: ["health"],
};
export type Delegation = {
  to: string;
  by: string;
  scope: string;
  until: number;
  from: number;
  revoked: boolean;
  duty: "cross" | "removeRoom";
};
export type Actor = {
  id: string;
  role: Position;
  blocks: string[];
  locked?: boolean;
};
export function allowed(
  user: Actor,
  action: Duty,
  scope: string,
  grant?: Delegation,
  author?: string,
  now = Date.now(),
) {
  if (user.locked || !user.id || !scope || !positions.includes(user.role))
    return false;
  if (user.role !== "super_admin" && !user.blocks.includes(scope)) return false;
  if (
    ["approve", "accept", "cross", "account"].includes(action) &&
    author === user.id
  )
    return false;
  if (grants[user.role].includes(action)) return true;
  return (
    !!grant &&
    user.role === "coordinator" &&
    grant.to === user.id &&
    grant.by !== user.id &&
    grant.scope === scope &&
    grant.duty === action &&
    !grant.revoked &&
    grant.from <= now &&
    now < grant.until
  );
}
export function manages(role: Position, target: Position) {
  return role === "super_admin"
    ? target !== "super_admin"
    : (role === "admin" && ["coordinator", "staff", "medical"].includes(target)) || (role==="coordinator"&&["staff","medical"].includes(target));
}
export function scopeContains(parent:string[],child:string[]){
  const parse=(v:string)=>v.split(/\|\|| - /).map(x=>x.trim().toLowerCase());
  return child.length>0&&child.every(value=>{
    const pair=parse(value);
    return pair.length===2&&pair.every(Boolean)&&parent.some(b=>{
      const parts=parse(b);
      return parts.length===2&&parts[0]===pair[0]&&(parts[1]===pair[1]||['*','toàn khu','all'].includes(parts[1]));
    });
  });
}
export const steps = [
  "Chờ tiếp nhận",
  "Đang xử lý",
  "Chờ vật tư",
  "Chờ nghiệm thu",
  "Đã đóng",
] as const;
export type Work = {
  stage: number;
  assignee: string;
  performer: string;
  scope: string;
};
export function moveWork(w: Work, user: Actor, next: number): Work {
  if (!allowed(user, "technical", w.scope))
    throw Error("Ngoài phạm vi kỹ thuật");
  if (
    w.stage === 3 &&
    next === 4 &&
    w.performer &&
    allowed(user, "accept", w.scope, undefined, w.performer)
  )
    return { ...w, stage: 4 };
  if (w.assignee && w.assignee !== user.id)
    throw Error("Phiếu thuộc người khác");
  if (!([[1], [2, 3], [1], [], []][w.stage] || []).includes(next))
    throw Error("Chuyển bước không hợp lệ");
  return { ...w, stage: next, assignee: user.id, performer: user.id };
}
export function stockAfter(
  stock: number,
  delta: number,
  expiry: string,
  today: string,
) {
  if (
    !Number.isSafeInteger(delta) ||
    !delta ||
    stock + delta < 0 ||
    !Number.isSafeInteger(stock + delta)
  )
    throw Error("Số lượng không hợp lệ");
  if (!expiry || expiry < today) throw Error("Lô đã hết hạn");
  return stock + delta;
}
