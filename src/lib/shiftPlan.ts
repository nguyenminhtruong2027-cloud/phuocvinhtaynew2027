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
export type Plan = { jobs: Job[] };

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
