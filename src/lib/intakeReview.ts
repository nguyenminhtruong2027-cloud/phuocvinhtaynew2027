export type Gender = 'male' | 'female' | 'open' | 'unknown';
export type RoomInput = {
  key: string;
  capacity: number;
  gender: Gender;
  occupants: string[];
  locked: boolean;
  blocked: string[];
  empty: string[];
};
export function assessRoom(r: RoomInput) {
  const occupied = new Set(r.occupants);
  const unavailable = new Set([...r.blocked, ...occupied]);
  const candidates = [...new Set(r.empty)].filter((b) => b && !unavailable.has(b));
  const uncertain =
    occupied.has('') ||
    occupied.size !== r.occupants.length ||
    r.occupants.some((b) => r.empty.includes(b) || r.blocked.includes(b)) ||
    r.gender === 'unknown' ||
    r.occupants.length > r.capacity ||
    new Set(r.empty).size !== r.empty.length;
  const free =
    r.locked || uncertain ? 0 : Math.max(0, Math.min(candidates.length, r.capacity - unavailable.size));
  return { key: r.key, gender: r.gender, free, uncertain, used: r.occupants.length };
}
type Room = ReturnType<typeof assessRoom>;
export function simulate(rooms: Room[], male: number, female: number, preferEmpty = false) {
  const need = { male, female };
  const plan: { key: string; gender: 'male' | 'female'; count: number }[] = [];
  const sorted = rooms
    .filter((r) => r.free > 0 && r.gender !== 'unknown')
    .sort((a, b) => {
      const shared = Number(a.gender === 'open') - Number(b.gender === 'open');
      return (
        shared ||
        (preferEmpty ? 1 : -1) * (a.used - b.used) ||
        b.free - a.free ||
        a.key.localeCompare(b.key, 'vi', { numeric: true })
      );
    });
  for (const r of sorted) {
    const gender = r.gender === 'open' ? (need.male >= need.female ? 'male' : 'female') : r.gender;
    if (gender === 'unknown') continue;
    const count = Math.min(need[gender], r.free);
    if (count > 0) {
      plan.push({ key: r.key, gender, count });
      need[gender] -= count;
    }
  }
  return { plan, need };
}
export function consumption(start: number, end: number, rate: number, days: number) {
  if (![start, end, rate, days].every(Number.isFinite) || start < 0 || end < start || rate < 0 || days <= 0)
    return null;
  const used = end - start;
  return { used, cost: Math.round(used * rate), daily: used / days };
}
