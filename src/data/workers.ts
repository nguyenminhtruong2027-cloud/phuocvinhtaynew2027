export interface Worker {
  id: string;
  stt: number;
  hoVaTen: string;
  maNV: string;
  tieuDoan: string;
  ktx: string;
  day: string;
  phongSo: string;
  donVi: string;
  gioiTinh: string;
  ngaySinh?: string;
  queQuan?: string;
  cccd?: string;
  soCCCD?: string;
  soDienThoai?: string;
  giuong?: string;
  hoKhauTinh?: string;
  toTruong?: string;
  sdtToTruong?: string;
  ngayVaoKTX?: string;
  ngayRaKTX?: string;
  ghiChu?: string;
  khoaTraCuu?: string;
  avatar?: string;
  tamTruStatus?: 'registered' | 'unregistered';
  // Group 1: CCCD / ID Card metadata
  cccdNgayCap?: string;
  cccdNgayHetHan?: string;
  cccdNoiCap?: string;
  cmndCu?: string;
  // Group 2: Personal identity fields (Mẫu CT01 & ASM/DVC)
  danToc?: string;
  quocTich?: string;
  ngheNghiep?: string;
  // Group 3: Temporary residence lifecycle
  tamTruLoai?: 'tam_tru' | 'luu_tru';
  tamTruNgayDK?: string;
  tamTruHetHan?: string;
  ngayDuKienRa?: string;
  tamTruMaHoSo?: string;
  // Group 4: Parallel Vietnam 2025 post-merger address (NQ 202/2025/QH15)
  hoKhauMoi?: string;
  queQuanMoi?: string;
  diaChiStatus?: 'chua_ra_soat' | 'da_chuan_hoa_tinh' | 'da_chuan_hoa_day_du' | 'khong_thay_doi';
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string;
}

/** Fallback room capacity only used when `facilities.giuong` has no entry. */
export const DEFAULT_ROOM_CAPACITY = 20;

/** Canonical active-resident predicate shared across dashboards, reports, handovers, and guards. */
export function isActiveResident(w?: Pick<Worker, 'ngayRaKTX' | 'ghiChu'> | null): boolean {
  if (!w) return false;
  if (w.ngayRaKTX && String(w.ngayRaKTX).trim() !== '') return false;
  const note = w.ghiChu || '';
  if (note.includes('[Đã Check-out') || note.includes('[CHECKOUT]')) return false;
  return true;
}

export type RoomCapacityLookup = (ktx: string, day: string, phong: string) => number;

export function compareKtxNames(a: string, b: string): number {
  return a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' });
}

/** Remove Vietnamese accents and convert 'đ'/'Đ' to 'd'/'D' for accent-insensitive search */
export function removeAccents(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, m => (m === 'đ' ? 'd' : 'D'))
    .toLowerCase();
}

/** Extract clean, unique, non-junk team leader (Tổ Trưởng) names sorted in Vietnamese alphabetical order */
export function getUniqueToTruongList(workers: Worker[] = []): string[] {
  const set = new Set<string>();
  (workers || []).forEach(w => {
    const raw = (w.toTruong || '').trim();
    if (!raw || raw === '0' || raw === 'null' || raw === 'undefined' || raw === '—' || raw === '-') return;
    set.add(raw);
  });
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
}

export function getUniqueKTX(workers: Worker[] = []): string[] {
  return [...new Set((workers || []).map(w => w.ktx?.trim()).filter(Boolean) as string[])].sort(compareKtxNames);
}

export interface KtxOccupancy {
  ktx: string;
  rooms: number;
  capacity: number;
  occupied: number;
  vacant: number;
  overflow: number;
  fillRate: number;
}

export function aggregateKtxOccupancy(
  workers: Worker[] = [],
  getCapacity: RoomCapacityLookup = () => DEFAULT_ROOM_CAPACITY
): KtxOccupancy[] {
  const buckets = new Map<string, { rooms: Map<string, number>; occupied: number }>();

  for (const w of (workers || [])) {
    const ktx = w.ktx?.trim();
    if (!ktx) continue;
    let bucket = buckets.get(ktx);
    if (!bucket) {
      bucket = { rooms: new Map(), occupied: 0 };
      buckets.set(ktx, bucket);
    }
    const day = (w.day || '').trim();
    const phong = (w.phongSo || '').trim();
    if (day && phong) {
      const rKey = `${day}||${phong}`;
      if (!bucket.rooms.has(rKey)) {
        bucket.rooms.set(rKey, getCapacity(ktx, day, phong));
      }
      bucket.occupied++;
    }
  }

  return [...buckets.entries()]
    .map(([ktx, { rooms, occupied }]) => {
      const capacity = Array.from(rooms.values()).reduce((sum, v) => sum + v, 0);
      return {
        ktx,
        rooms: rooms.size,
        capacity,
        occupied,
        vacant: Math.max(0, capacity - occupied),
        overflow: Math.max(0, occupied - capacity),
        fillRate: capacity > 0 ? occupied / capacity : 0,
      };
    })
    .sort((a, b) => compareKtxNames(a.ktx, b.ktx));
}

export function getUniqueBuildingKeys(workers: Worker[] = []): string[] {
  const keys = new Set<string>();
  (workers || []).forEach(w => {
    if (!w.day) return;
    keys.add(`${w.ktx || ''}||${w.day}`);
  });
  return [...keys].sort();
}

export function countUniqueBuildings(workers: Worker[] = []): number {
  return getUniqueBuildingKeys(workers).length;
}

export function naturalSortCompare(a: string, b: string): number {
  return (a || '').localeCompare(b || '', 'vi', { numeric: true, sensitivity: 'base' });
}

export function getUniqueBuildings(workers: Worker[] = []): string[] {
  return [...new Set((workers || []).map(w => w.day).filter(Boolean))].sort(naturalSortCompare);
}

export function getUniqueRooms(workers: Worker[] = [], day?: string): string[] {
  const list = day ? (workers || []).filter(w => w.day === day) : (workers || []);
  return [...new Set(list.map(w => w.phongSo).filter(Boolean))].sort(naturalSortCompare);
}

export function getUniquePlatoons(workers: Worker[] = []): string[] {
  return [...new Set((workers || []).map(w => w.tieuDoan).filter(Boolean))].sort();
}

export function getProfileStatus(w: Worker): 'full' | 'missing_cccd_sdt' | 'no_room' | 'incomplete' {
  if (!w.day || !w.phongSo) return 'no_room';
  if (!w.cccd || !w.soDienThoai) return 'missing_cccd_sdt';
  if (w.hoVaTen && w.maNV && w.cccd && w.soDienThoai) return 'full';
  return 'incomplete';
}

export function calcSoNgay(ngayVao?: string, ngayRa?: string): number {
  if (!ngayVao) return 0;
  let start: Date;
  if (ngayVao.includes('/')) {
    const parts = ngayVao.split('/');
    if (parts.length === 3) {
      start = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
    } else {
      start = new Date(ngayVao);
    }
  } else {
    start = new Date(ngayVao);
  }
  if (isNaN(start.getTime())) return 0;

  let end = new Date();
  if (ngayRa) {
    if (ngayRa.includes('/')) {
      const parts = ngayRa.split('/');
      if (parts.length === 3) {
        end = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
      } else {
        end = new Date(ngayRa);
      }
    } else {
      end = new Date(ngayRa);
    }
  }
  const diff = end.getTime() - start.getTime();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60 * 24)));
}
