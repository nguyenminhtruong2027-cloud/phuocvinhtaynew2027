import { createClient } from '@/lib/supabase/client';
import { getVNDateString } from '@/lib/vnDate';
import { extractRoomNumber } from '@/lib/facilityCapacity';
import { loadOperationalPolicy } from '@/lib/operationalConfig';

export const PORTAL_SAVED_CODE_KEY = 'ktx_pvt_worker_portal_code_v1';

export interface PortalResident {
  id: string;
  ho_va_ten: string;
  ma_nv: string;
  cccd_masked: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  don_vi: string;
  ngay_vao_ktx: string;
  tam_tru_status: 'registered' | 'unregistered' | 'unknown';
}

export interface PortalRequestStatus {
  status: 'pending' | 'approved' | 'rejected';
  ho_va_ten: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  created_at: string | null;
  reviewed_at: string | null;
}

export interface PortalAttendanceToday {
  session_id: string;
  session_date: string;
  zone_ktx: string;
  zone_day: string;
  zone_phong: string;
  already_checked_in: boolean;
  checked_in_at: string | null;
  record_status: string | null;
}

export interface WorkerPortalProfile {
  found: boolean;
  extendedRpcAvailable: boolean;
  resident: PortalResident | null;
  latest_registration: PortalRequestStatus | null;
  latest_checkout: PortalRequestStatus | null;
  attendance_today: PortalAttendanceToday | null;
  room_open_tickets: number;
}

export interface TamTruSummary {
  state: 'registered' | 'pending' | 'overdue' | 'unknown';
  daysSinceEntry: number | null;
  label: string;
  detail: string;
}

export function loadSavedPortalCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(PORTAL_SAVED_CODE_KEY);
    if (!raw) return '';
    const saved = JSON.parse(raw);
    if (typeof saved?.employee === 'string' && saved.expires > Date.now() &&
        !/^\d{9}$|^\d{12}$/.test(saved.employee)) return saved.employee;
    clearSavedPortalCode();
    return '';
  } catch {
    clearSavedPortalCode();
    return '';
  }
}

export function savePortalCode(code: string): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = code.trim();
    if (cleaned && !/^\d{9}$|^\d{12}$/.test(cleaned)) {
      window.localStorage.setItem(PORTAL_SAVED_CODE_KEY, JSON.stringify({
        employee: cleaned, expires: Date.now() + 24 * 60 * 60 * 1000,
      }));
    } else {
      window.localStorage.removeItem(PORTAL_SAVED_CODE_KEY);
    }
  } catch {
    // ignore private browsing quota errors
  }
}

export function clearSavedPortalCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PORTAL_SAVED_CODE_KEY);
  } catch {
    // ignore
  }
}

export function formatPortalDayLabel(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return 'Chưa xếp dãy';
  return /^(?:dãy|day|khu)\b/i.test(cleaned) ? cleaned : `Dãy ${cleaned}`;
}

export function parseFlexibleVNDate(raw?: string | null): Date | null {
  const text = String(raw || '').trim();
  if (!text) return null;

  // YYYY-MM-DD
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (y >= 2000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(Date.UTC(y, m - 1, d));
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const vn = text.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (vn) {
    const d = Number(vn[1]);
    const m = Number(vn[2]);
    const y = Number(vn[3]);
    if (y >= 2000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return new Date(Date.UTC(y, m - 1, d));
    }
  }

  return null;
}

export function computeStayDays(ngayVaoKtx?: string | null): number | null {
  const entry = parseFlexibleVNDate(ngayVaoKtx);
  const today = parseFlexibleVNDate(getVNDateString());
  if (!entry || !today) return null;
  const diffMs = today.getTime() - entry.getTime();
  return Math.max(0, Math.floor(diffMs / 86_400_000));
}

export function getTamTruSummary(
  status: PortalResident['tam_tru_status'],
  ngayVaoKtx?: string | null,
  overdueDaysOverride?: number
): TamTruSummary {
  const limit = Math.max(
    1,
    Math.min(30, Math.round(overdueDaysOverride ?? loadOperationalPolicy().tamTruOverdueDays))
  );
  const days = computeStayDays(ngayVaoKtx);
  if (status === 'registered') {
    return {
      state: 'registered',
      daysSinceEntry: days,
      label: 'Đã khai báo tạm trú',
      detail: 'Hồ sơ tạm trú của bạn đã được cập nhật đầy đủ tại ban quản lý KTX.',
    };
  }
  if (status === 'unknown') {
    return {
      state: 'unknown',
      daysSinceEntry: days,
      label: 'Chưa đồng bộ trạng thái tạm trú',
      detail: 'Vui lòng liên hệ quản lý dãy nếu bạn cần xác nhận tình trạng khai báo tạm trú.',
    };
  }
  if (days !== null && days > limit) {
    return {
      state: 'overdue',
      daysSinceEntry: days,
      label: `Quá hạn tạm trú (${days} ngày)`,
      detail: `Đã quá ${limit} ngày từ lúc nhận phòng. Vui lòng mang CCCD gặp ban quản lý KTX bổ sung ngay.`,
    };
  }
  if (days !== null) {
    const remain = Math.max(0, limit - days);
    return {
      state: 'pending',
      daysSinceEntry: days,
      label: 'Chưa khai báo tạm trú',
      detail:
        remain === 0
          ? `Hôm nay là hạn cuối ${limit} ngày khai báo tạm trú. Vui lòng liên hệ ban quản lý KTX.`
          : `Ngày thứ ${days}/${limit} từ lúc nhận phòng — còn ${remain} ngày để bổ sung tạm trú.`,
    };
  }
  return {
    state: 'pending',
    daysSinceEntry: null,
    label: 'Chưa khai báo tạm trú',
    detail: 'Vui lòng liên hệ ban quản lý KTX để hoàn tất thủ tục đăng ký tạm trú theo quy định.',
  };
}

function normZone(raw?: string | null): string {
  return String(raw || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normDay(raw?: string | null): string {
  return normZone(raw).replace(/^(?:dãy|day)\s*/i, '').replace(/^0+(\d+)$/, '$1');
}

function normRoom(raw?: string | null): string {
  const num = extractRoomNumber(raw || '') || String(raw || '');
  return normZone(num).replace(/^0+(\d+)$/, '$1');
}

function maskCccdClient(raw?: string | null): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.includes('*')) return clean;
  if (clean.length >= 6) {
    return `${clean.slice(0, 3)}${'*'.repeat(Math.max(3, clean.length - 6))}${clean.slice(-3)}`;
  }
  return '***';
}

function normalizeRequestStatus(raw: unknown): PortalRequestStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const st = String(r.status || 'pending');
  const status: PortalRequestStatus['status'] =
    st === 'approved' || st === 'rejected' ? st : 'pending';
  return {
    status,
    ho_va_ten: String(r.ho_va_ten || ''),
    ktx: String(r.ktx || ''),
    day: String(r.day || ''),
    phong_so: String(r.phong_so || ''),
    giuong: String(r.giuong || ''),
    created_at: r.created_at ? String(r.created_at) : null,
    reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
  };
}

/**
 * Tra cứu hồ sơ Cổng Công Nhân bằng Mã NV hoặc số CCCD.
 * Ưu tiên gọi RPC bảo mật `lookup_worker_portal_profile`; tự động lùi về các RPC sẵn có
 * nếu admin chưa kịp chạy migration SQL mới trên Supabase.
 */
export async function fetchWorkerPortalProfile(rawCode: string): Promise<WorkerPortalProfile> {
  const clean = rawCode.trim();
  if (clean.length < 2) {
    return {
      found: false,
      extendedRpcAvailable: true,
      resident: null,
      latest_registration: null,
      latest_checkout: null,
      attendance_today: null,
      room_open_tickets: 0,
    };
  }

  const supabase = createClient();
  const today = getVNDateString();

  // 1. Primary path: unified zero-PII SECURITY DEFINER RPC
  try {
    const { data, error } = await supabase.rpc('lookup_worker_portal_profile', {
      p_code: clean,
      p_today: today,
    });

    if (!error && data && typeof data === 'object') {
      const payload = data as Record<string, unknown>;
      const rawResident = payload.resident as Record<string, unknown> | null;
      const resident: PortalResident | null = rawResident
        ? {
            id: String(rawResident.id || ''),
            ho_va_ten: String(rawResident.ho_va_ten || ''),
            ma_nv: String(rawResident.ma_nv || ''),
            cccd_masked: maskCccdClient(String(rawResident.cccd_masked || '')),
            ktx: String(rawResident.ktx || ''),
            day: String(rawResident.day || ''),
            phong_so: String(rawResident.phong_so || ''),
            giuong: String(rawResident.giuong || ''),
            don_vi: String(rawResident.don_vi || ''),
            ngay_vao_ktx: String(rawResident.ngay_vao_ktx || ''),
            tam_tru_status:
              rawResident.tam_tru_status === 'registered' ? 'registered' : 'unregistered',
          }
        : null;

      const rawAtt = payload.attendance_today as Record<string, unknown> | null;
      const attendance_today: PortalAttendanceToday | null = rawAtt
        ? {
            session_id: String(rawAtt.session_id || ''),
            session_date: String(rawAtt.session_date || today),
            zone_ktx: String(rawAtt.zone_ktx || ''),
            zone_day: String(rawAtt.zone_day || ''),
            zone_phong: String(rawAtt.zone_phong || ''),
            already_checked_in: Boolean(rawAtt.already_checked_in),
            checked_in_at: rawAtt.checked_in_at ? String(rawAtt.checked_in_at) : null,
            record_status: rawAtt.record_status ? String(rawAtt.record_status) : null,
          }
        : null;

      return {
        found: Boolean(payload.found),
        extendedRpcAvailable: true,
        resident,
        latest_registration: normalizeRequestStatus(payload.latest_registration),
        latest_checkout: normalizeRequestStatus(payload.latest_checkout),
        attendance_today,
        room_open_tickets: Number(payload.room_open_tickets || 0),
      };
    }
  } catch {
    // fall through to safe legacy RPC fallback
  }

  // 2. Graceful fallback using already-deployed RPCs (before 20261204 migration is applied)
  let resident: PortalResident | null = null;
  let latest_registration: PortalRequestStatus | null = null;
  let attendance_today: PortalAttendanceToday | null = null;
  let room_open_tickets = 0;

  try {
    const { data: qrRows } = await supabase.rpc('lookup_worker_qr', { p_code: clean });
    if (Array.isArray(qrRows) && qrRows.length > 0) {
      const m = qrRows[0] as Record<string, unknown>;
      resident = {
        id: String(m.id || ''),
        ho_va_ten: String(m.ho_va_ten || ''),
        ma_nv: String(m.ma_nv || ''),
        cccd_masked: maskCccdClient(String(m.cccd || '')),
        ktx: String(m.ktx || ''),
        day: String(m.day || ''),
        phong_so: String(m.phong_so || ''),
        giuong: String(m.giuong || ''),
        don_vi: String(m.don_vi || ''),
        ngay_vao_ktx: '',
        tam_tru_status: 'unknown',
      };
    }
  } catch {
    // ignore
  }

  if (!resident) {
    try {
      const { data: pendingData } = await supabase.rpc('check_pending_registration_public', {
        p_cccd: clean,
      });
      if (pendingData && typeof pendingData === 'object' && (pendingData as { has_pending?: boolean }).has_pending) {
        const p = pendingData as Record<string, unknown>;
        latest_registration = {
          status: 'pending',
          ho_va_ten: '',
          ktx: String(p.ktx || ''),
          day: String(p.day || ''),
          phong_so: String(p.phong_so || ''),
          giuong: '',
          created_at: p.created_at ? String(p.created_at) : null,
          reviewed_at: null,
        };
      }
    } catch {
      // ignore
    }
  }

  if (resident) {
    try {
      const { data: sessions } = await supabase
        .from('attendance_sessions')
        .select('id, session_date, is_active, zone_ktx, zone_day, zone_phong')
        .eq('session_date', today)
        .eq('is_active', true);

      if (Array.isArray(sessions) && sessions.length > 0) {
        const matched = sessions
          .filter(s => {
            if (s.zone_ktx && normZone(s.zone_ktx) !== normZone(resident!.ktx)) return false;
            if (s.zone_day && normDay(s.zone_day) !== normDay(resident!.day)) return false;
            if (s.zone_phong && normRoom(s.zone_phong) !== normRoom(resident!.phong_so)) return false;
            return true;
          })
          .sort((a, b) => {
            const score = (x: typeof a) =>
              (x.zone_phong ? 4 : 0) + (x.zone_day ? 2 : 0) + (x.zone_ktx ? 1 : 0);
            return score(b) - score(a);
          })[0];

        if (matched) {
          let already = false;
          let checkedAt: string | null = null;
          let recStatus: string | null = null;
          if (resident.ma_nv) {
            const { data: rec } = await supabase
              .from('attendance_records')
              .select('status, checked_in_at')
              .eq('session_id', matched.id)
              .eq('ma_nv', resident.ma_nv)
              .in('status', ['present', 'excused'])
              .maybeSingle();
            if (rec) {
              already = true;
              checkedAt = rec.checked_in_at || null;
              recStatus = rec.status || null;
            }
          }
          attendance_today = {
            session_id: matched.id,
            session_date: matched.session_date,
            zone_ktx: matched.zone_ktx || '',
            zone_day: matched.zone_day || '',
            zone_phong: matched.zone_phong || '',
            already_checked_in: already,
            checked_in_at: checkedAt,
            record_status: recStatus,
          };
        }
      }
    } catch {
      // ignore
    }

    if (resident.ktx && resident.day && resident.phong_so) {
      try {
        const { data: tickets } = await supabase.rpc('lookup_public_room_tickets', {
          p_ktx: resident.ktx,
          p_day: resident.day,
          p_phong_so: resident.phong_so,
        });
        if (Array.isArray(tickets)) {
          room_open_tickets = tickets.length;
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    found: Boolean(resident || latest_registration),
    extendedRpcAvailable: false,
    resident,
    latest_registration,
    latest_checkout: null,
    attendance_today,
    room_open_tickets,
  };
}
