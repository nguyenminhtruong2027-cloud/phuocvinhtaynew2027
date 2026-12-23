export function forecast(
  capacity: number,
  residents: number,
  arrivals: number,
  leavers: number,
  held: number,
) {
  if (
    ![capacity, residents, arrivals, leavers, held].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    leavers > residents ||
    held > capacity
  )
    return null;
  const expected = residents + arrivals - leavers;
  const balance = capacity - held - expected;
  return { expected, balance };
}
export function meter(
  start: number,
  end: number,
  price: number,
  previous: number,
) {
  if (
    ![start, end, price, previous].every((n) => Number.isFinite(n) && n >= 0) ||
    end < start
  )
    return null;
  const used = end - start;
  return {
    used,
    cost: Math.round(used * price),
    high: previous > 0 && used > previous * 1.2,
  };
}
export const stages = [
  "Chờ xử lý",
  "Đang làm",
  "Chờ nghiệm thu",
  "Đã hoàn tất",
];
export type Job = {
  asset?: string;
  work?: string;
  id: string;
  type: string;
  area: number;
  room: number;
  owner: string;
  due: string;
  step: number;
  urgent: boolean;
  times: string[];
};
export type Reading = {
  people?: number;
  month: string;
  kind: string;
  area: number;
  room: number;
  start: number;
  end: number;
  price: number;
};
export type Plan = { jobs: Job[]; readings: Reading[] };
export function compareReading(rows: Reading[], r: Reading) {
  const same = rows.filter(
    (x) => x.kind === r.kind && x.area === r.area && x.room === r.room,
  );
  if (same.some((x) => x.month === r.month)) return "Kỳ đã có chỉ số";
  const last = same.sort((a, b) => b.month.localeCompare(a.month))[0];
  if (last && last.month > r.month) return "Chỉ thêm kỳ mới hơn kỳ gần nhất";
  if (last && last.end !== r.start)
    return "Chỉ số đầu cần khớp cuối kỳ trước (" + last.end + ")";
  return meter(r.start, r.end, r.price, last ? last.end - last.start : 0);
}

export function monthlyPlan(
  cap: number,
  current: number,
  held: number,
  months: { incoming: number; outgoing: number }[],
) {
  let count = current;
  return months.map(({ incoming, outgoing }) => {
    const row = forecast(cap, count, incoming, outgoing, held);
    count = row?.expected ?? NaN;
    return row;
  });
}
export function splitCost(total: number, people: number) {
  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    !Number.isSafeInteger(people) ||
    people < 1
  )
    return null;
  const each = Math.floor(total / people);
  return { each, extra: total % people };
}
export function costs(rows: Reading[]) {
  const byMonth = new Map<string, { electric: number; water: number }>();
  for (const r of rows) {
    const value = meter(r.start, r.end, r.price, 0);
    if (!value) continue;
    const entry = byMonth.get(r.month) || { electric: 0, water: 0 };
    if (r.kind.startsWith("Điện")) entry.electric += value.cost;
    else entry.water += value.cost;
    byMonth.set(r.month, entry);
  }
  return Array.from(byMonth.entries()).sort(([a], [b]) => b.localeCompare(a));
}
