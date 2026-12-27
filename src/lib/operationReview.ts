// Calendar dates, without conversion through the browser timezone.
export function entryIssue(value: string | null | undefined, today: string): string {
  const raw = value?.trim();
  if (!raw) return 'Thiếu ngày vào KTX';
  const vn = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  const [y,m,d] = vn ? [+vn[3],+vn[2],+vn[1]] : iso ? [+iso[1],+iso[2],+iso[3]] : [0,0,0];
  const parsed = new Date(Date.UTC(y,m-1,d));
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m-1 || parsed.getUTCDate() !== d)
    return 'Ngày vào không hợp lệ. Nhập ngày/tháng/năm';
  return parsed.toISOString().slice(0,10) > today ? 'Ngày vào KTX chưa đến' : '';
}

export function recentGaps(today: string, saved: string[], days = 7) {
  const seen = new Set(saved);
  const start = Date.parse(today + 'T00:00:00Z');
  const missing: string[] = [];
  for (let i=1; i<=days; i++) {
    const date = new Date(start-i*86400000).toISOString().slice(0,10);
    if (!seen.has(date)) missing.push(date);
  }
  return missing;
}

type Room = {ktx?: string|null; day?: string|null; phong_khu_vuc?: string|null; is_visible?: boolean|null; room_type?: string|null};
export function repeatedRooms(rooms: Room[]) {
  const seen = new Map<string,string>();
  const repeated = new Set<string>();
  for (const row of rooms) {
    if (row.is_visible === false || row.room_type === 'functional') continue;
    const parts = [row.ktx, row.day, row.phong_khu_vuc].map(s => s?.trim().replace(/\s+/g,' ') || '');
    if (parts.some(s => !s)) continue;
    const key = JSON.stringify(parts).normalize('NFC').toLowerCase();
    if (seen.has(key)) repeated.add(seen.get(key)!);
    else seen.set(key,parts.join(' · '));
  }
  return [...repeated];
}

export function expiryReview(raw:string | undefined, today:string) {
  if (!raw || entryIssue(raw, '9999-12-31')) return 'Thiếu hoặc sai hạn tạm trú';
  const parts = raw.trim().includes('/') ? raw.trim().split('/').reverse() : raw.trim().split('-');
  const days = (Date.UTC(+parts[0], +parts[1]-1, +parts[2]) - Date.parse(today))/86400000;
  return days < 0 ? 'Tạm trú đã hết hạn' : days === 0 ? 'Tạm trú hết hạn hôm nay' :
    days <= 7 ? 'Tạm trú còn ' + days + ' ngày' : '';
}
