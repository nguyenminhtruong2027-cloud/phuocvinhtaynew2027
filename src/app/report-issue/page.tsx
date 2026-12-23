'use client';

import {useHubFilter} from '@/lib/useHubView';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Wrench,
  Snowflake,
  Fan,
  Zap,
  Droplets,
  BedDouble,
  DoorClosed,
  HelpCircle,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Loader2,
  Send,
  RotateCcw,
  Building2,
  Phone,
  User,
  Edit3,
  Clock,
  Search,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_META,
  TicketCategory,
  TicketPriority,
  PublicRoomActiveTicket,
  PublicTicketStatusResult,
  fetchPublicRoomActiveTickets,
  lookupPublicTicketStatus,
  submitPublicMaintenanceTicket,
} from '@/lib/maintenanceTickets';
import { useKtxStructure } from '@/lib/ktxStructure';
import { fetchKtxZones, resolveCanonicalKtxName } from '@/lib/ktxZones';
import {
  FacilityItem,
  extractRoomNumber,
  fetchFacilitiesList,
  formatRoomDisplay,
} from '@/lib/facilityCapacity';
import {
  DayOrderMap,
  fetchDayOrderMap,
  resolveOrderedDaysForKtx,
} from '@/lib/dayOrder';
import { naturalSortCompare } from '@/data/workers';

const CATEGORY_ICONS: Record<TicketCategory, React.ComponentType<{ size?: number; className?: string }>> = {
  ac: Snowflake,
  fan: Fan,
  electric: Zap,
  plumbing: Droplets,
  bed_locker: BedDouble,
  door_lock: DoorClosed,
  other: HelpCircle,
};

const QUICK_SUGGESTIONS: Record<TicketCategory, string[]> = {
  ac: ['Điều hòa không mát', 'Điều hòa chảy nước', 'Hỏng điều khiển (remote)', 'Điều hòa không lên nguồn'],
  fan: ['Quạt không quay', 'Quạt kêu to / rung lắc', 'Hỏng công tắc quạt'],
  electric: ['Cháy bóng đèn phòng', 'Hỏng ổ cắm điện', 'Nhảy aptomat / mất điện phòng'],
  plumbing: ['Rò rỉ vòi nước', 'Tắc cống thoát nước', 'Hỏng vòi sen / bồn cầu'],
  bed_locker: ['Giường lỏng ốc / kêu cót két', 'Hỏng khóa tủ cá nhân', 'Gãy thang leo giường tầng'],
  door_lock: ['Hỏng ổ khóa cửa phòng', 'Cửa bị kẹt không đóng được', 'Hỏng chốt cửa sổ'],
  other: ['Cần kiểm tra thiết bị phòng'],
};

function formatShortVnTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

function TicketStatusPill({ status }: { status: 'open' | 'in_progress' | 'resolved' }) {
  if (status === 'resolved') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-okbg text-ok border border-ok2/35 text-[11px] font-bold">
        <CheckCircle2 size={11} />
        Đã hoàn thành
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-pri/15 text-lnk border border-pri2/35 text-[11px] font-bold">
        <Wrench size={11} />
        KTV đang xử lý
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md tint-wn text-wn border border-wn/35 text-[11px] font-bold">
      <Clock size={11} />
      Chờ KTV tiếp nhận
    </span>
  );
}

function ReportIssueContent() {
  const searchParams = useSearchParams();
  const { ktxGroups } = useKtxStructure();

  const paramKtx = (searchParams.get('ktx') || '').trim();
  const paramDay = (searchParams.get('day') || '').trim();
  const rawParamPhong = (searchParams.get('phong') || searchParams.get('room') || '').trim();
  const paramPhong = rawParamPhong ? (extractRoomNumber(rawParamPhong) || rawParamPhong) : '';
  const paramTrackCode = (searchParams.get('code') || '').trim().toUpperCase();

  const hasPrefilledRoom = Boolean(paramKtx && paramDay && paramPhong);

  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [dayOrderMap, setDayOrderMap] = useState<DayOrderMap>({});
  const [editingLocation, setEditingLocation] = useState(!hasPrefilledRoom);

  const [ktx, setKtx] = useState(paramKtx || 'KTX Phước Vĩnh Tây');
  const [day, setDay] = useState(paramDay || '');
  const [phongSo, setPhongSo] = useState(paramPhong || '');

  const [category, setCategory] = useState<TicketCategory>('electric');
  const [priority, setPriority] = useState<TicketPriority>('normal');
  const [description, setDescription] = useState('');
  const [reporterName, setReporterName] = useState('');
  const [reporterPhone, setReporterPhone] = useState('');

  // Live active tickets in selected room (prevent duplicate reports)
  const [roomActiveTickets, setRoomActiveTickets] = useState<PublicRoomActiveTicket[]>([]);
  const [loadingRoomTickets, setLoadingRoomTickets] = useState(false);

  // Ticket progress lookup by code
  const [lookupOpen, setLookupOpen] = useState(Boolean(paramTrackCode));
  const [lookupCode, setLookupCode] = useState(paramTrackCode);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<PublicTicketStatusResult | null>(null);
  const [lookupSearched, setLookupSearched] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    ticketCode: string;
    duplicate: boolean;
    ktx: string;
    day: string;
    phongSo: string;
    category: TicketCategory;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetchKtxZones(false)
      .then(zones => {
        if (!active) return;
        setKtx(prev => {
          const resolved = resolveCanonicalKtxName(prev, zones);
          return resolved || prev;
        });
      })
      .catch(() => {});
    fetchFacilitiesList(false)
      .then(list => {
        if (active && Array.isArray(list)) {
          setFacilities(list.filter(f => f.is_visible !== false));
        }
      })
      .catch(() => {});
    fetchDayOrderMap()
      .then(map => {
        if (active && map) setDayOrderMap(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const refreshRoomTickets = useCallback(async (k: string, d: string, p: string) => {
    if (!k.trim() || !d.trim() || !p.trim()) {
      setRoomActiveTickets([]);
      return;
    }
    setLoadingRoomTickets(true);
    try {
      const res = await fetchPublicRoomActiveTickets(k, d, p);
      setRoomActiveTickets(res.tickets);
    } catch {
      setRoomActiveTickets([]);
    } finally {
      setLoadingRoomTickets(false);
    }
  }, []);

  useEffect(() => {
    void refreshRoomTickets(ktx, day, phongSo);
  }, [ktx, day, phongSo, refreshRoomTickets]);

  const handleLookupTicket = useCallback(async (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    setLookupError(null);
    setLookupResult(null);
    setLookupSearched(false);
    if (clean.length < 4) {
      setLookupError('Vui lòng nhập mã phiếu hợp lệ (VD: BT-0312-A1B2).');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await lookupPublicTicketStatus(clean);
      setLookupSearched(true);
      if (res.rpcUnavailable) {
        setLookupError('Tính năng tra cứu mã phiếu cần Quản trị viên chạy bản SQL cập nhật mới nhất.');
        return;
      }
      setLookupResult(res.ticket);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Không thể tra cứu mã phiếu.');
    } finally {
      setLookupBusy(false);
    }
  }, []);

  useEffect(() => {
    if (paramTrackCode) {
      void handleLookupTicket(paramTrackCode);
    }
  }, [paramTrackCode, handleLookupTicket]);

  const {visible:hubVisible,loading:zoneLoading}=useHubFilter();
  const ktxOptions = useMemo(() => {
    const set = new Set<string>();
    ktxGroups.forEach(g => {
      if (g.ktx) set.add(g.ktx);
    });
    facilities.forEach(f => {
      if (f.ktx) set.add(f.ktx);
    });
    if (ktx) set.add(ktx);
    return Array.from(set).filter(hubVisible).sort(naturalSortCompare);
  }, [ktxGroups, facilities, ktx,hubVisible]);

  const dayOptions = useMemo(() => {
    const set = new Set<string>();
    const group = ktxGroups.find(g => g.ktx === ktx);
    group?.days.forEach(d => set.add(d));
    facilities
      .filter(f => !ktx || f.ktx === ktx)
      .forEach(f => {
        if (f.day) set.add(f.day);
      });
    if (day) set.add(day);
    return resolveOrderedDaysForKtx(ktx, Array.from(set), dayOrderMap);
  }, [ktxGroups, facilities, ktx, day, dayOrderMap]);

  const roomOptions = useMemo(() => {
    const set = new Set<string>();
    facilities
      .filter(f => (!ktx || f.ktx === ktx) && (!day || f.day === day))
      .forEach(f => {
        const clean = extractRoomNumber(f.phong_khu_vuc) || (f.phong_khu_vuc || '').trim();
        if (clean) set.add(clean);
      });
    if (phongSo) set.add(phongSo);
    return Array.from(set).sort(naturalSortCompare);
  }, [facilities, ktx, day, phongSo]);

  useEffect(() => {
    if (!ktx && ktxOptions.length > 0) {
      setKtx(ktxOptions[0]);
    }
  }, [ktx, ktxOptions]);

  useEffect(() => {
    if (!day && dayOptions.length > 0) {
      setDay(dayOptions[0]);
    }
  }, [day, dayOptions]);

  useEffect(() => {
    if (!phongSo && roomOptions.length > 0) {
      setPhongSo(roomOptions[0]);
    }
  }, [phongSo, roomOptions]);

  const matchingActiveCategoryTicket = useMemo(
    () => roomActiveTickets.find(t => t.category === category) || null,
    [roomActiveTickets, category]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if(zoneLoading||!hubVisible(ktx)){setErrorMsg(zoneLoading?'Đang kiểm tra khu, vui lòng thử lại.':'Khu đang tạm ngừng. Hãy liên hệ ban quản lý KTX.');return;}
    setErrorMsg(null);

    if (!ktx.trim() || !day.trim() || !phongSo.trim()) {
      setErrorMsg('Vui lòng chọn đầy đủ khu KTX, Dãy và Số phòng.');
      return;
    }
    if (description.trim().length < 3) {
      setErrorMsg('Vui lòng chọn gợi ý nhanh hoặc mô tả ngắn sự cố (tối thiểu 3 ký tự).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPublicMaintenanceTicket({
        ktx,
        day,
        phong_so: phongSo,
        category,
        priority,
        description,
        reporter_name: reporterName,
        reporter_phone: reporterPhone,
      });
      setSubmittedResult({
        ticketCode: res.ticketCode,
        duplicate: res.duplicate,
        ktx,
        day,
        phongSo,
        category,
      });
      void refreshRoomTickets(ktx, day, phongSo);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể gửi phiếu báo hỏng. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setSubmittedResult(null);
    setDescription('');
    setPriority('normal');
    setErrorMsg(null);
  };

  if (submittedResult) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-page">
        <div className="w-full max-w-md rounded-2xl bg-surf border border-bdr2 shadow-xl p-6 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-okbg border border-ok2/35 text-ok flex items-center justify-center mx-auto">
            <CheckCircle2 size={34} />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-extrabold text-tx">
              {submittedResult.duplicate ? 'Sự cố đã được ghi nhận trước đó' : 'Đã gửi báo hỏng thành công!'}
            </h1>
            <p className="text-xs sm:text-sm text-mu leading-relaxed">
              {submittedResult.duplicate
                ? 'Phòng của bạn đã có phiếu báo hỏng cùng hạng mục vừa được gửi trong ít phút trước. Tổ kỹ thuật đã nhận được thông báo.'
                : 'Thông tin đã chuyển thẳng đến Tổ Kỹ thuật & Bảo trì KTX để kiểm tra và khắc phục.'}
            </p>
          </div>

          <div className="rounded-xl bg-act border border-bdr2 p-4 space-y-2 text-left text-xs sm:text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-mu">Mã phiếu theo dõi</span>
              <span className="font-mono font-extrabold text-lnk text-sm tracking-wide">
                {submittedResult.ticketCode}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-mu">Vị trí phòng</span>
              <span className="font-bold text-tx">
                {submittedResult.day} · {formatRoomDisplay(submittedResult.phongSo)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-mu">Hạng mục</span>
              <span className="font-semibold text-tx">
                {TICKET_CATEGORY_META[submittedResult.category].label}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={() => {
                const code = submittedResult.ticketCode;
                setSubmittedResult(null);
                setLookupOpen(true);
                setLookupCode(code);
                void handleLookupTicket(code);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-act hover:bg-bdg border border-bdr2 text-tx font-bold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              <Search size={15} />
              <span>Xem tiến độ phiếu</span>
            </button>
            <button
              type="button"
              onClick={handleResetForm}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl bg-pri hover:bg-pri2 text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              <RotateCcw size={15} />
              <span>Báo sự cố khác</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-page py-5 px-3 sm:px-4">
      <div className="w-full max-w-lg mx-auto space-y-4">
        {/* Top Brand Card */}
        <div className="rounded-2xl bg-surf border border-bdr2 shadow-sm p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-500 flex items-center justify-center shrink-0">
              <Wrench size={22} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-lnk">
                {ktx || 'Hệ thống KTX'} · Kỹ thuật &amp; Bảo trì
              </p>
              <h1 className="text-lg sm:text-xl font-extrabold text-tx leading-tight mt-0.5">
                Báo Hỏng Thiết Bị Phòng / Khu Vực
              </h1>
              <p className="text-xs text-mu mt-0.5">
                Không cần đăng nhập · Gửi trực tiếp đến Tổ kỹ thuật trong 10 giây
              </p>
            </div>
          </div>

          {/* Toggle Ticket Progress Lookup */}
          <div className="pt-2 border-t border-bdr">
            <button
              type="button"
              onClick={() => setLookupOpen(prev => !prev)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-act/70 hover:bg-act border border-bdr text-xs font-semibold text-tx transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Search size={13} className="text-lnk" />
                <span>Đã gửi báo hỏng? Tra cứu tiến độ xử lý theo mã phiếu</span>
              </span>
              {lookupOpen ? <ChevronUp size={14} className="text-mu" /> : <ChevronDown size={14} className="text-mu" />}
            </button>

            {lookupOpen && (
              <div className="mt-2.5 p-3 rounded-xl bg-page border border-bdr2 space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={lookupCode}
                    onChange={e => setLookupCode(e.target.value.toUpperCase())}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleLookupTicket(lookupCode);
                      }
                    }}
                    placeholder="Nhập mã phiếu (VD: BT-0312-A1B2)"
                    className="flex-1 px-3 py-2 rounded-lg bg-surf border border-bdr2 text-xs sm:text-sm font-mono uppercase text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
                  />
                  <button
                    type="button"
                    disabled={lookupBusy}
                    onClick={() => void handleLookupTicket(lookupCode)}
                    className="px-3.5 py-2 rounded-lg bg-pri hover:bg-pri2 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {lookupBusy ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                    <span>Tra cứu</span>
                  </button>
                </div>

                {lookupError && (
                  <p className="text-xs text-dgr font-medium">{lookupError}</p>
                )}

                {lookupSearched && !lookupError && !lookupResult && (
                  <p className="text-xs text-mu">
                    Không tìm thấy phiếu mã <strong className="font-mono text-tx">{lookupCode}</strong>. Vui lòng kiểm tra lại chính xác mã phiếu.
                  </p>
                )}

                {lookupResult && (
                  <div className="rounded-lg bg-surf border border-bdr p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-mono font-extrabold text-lnk">{lookupResult.ticket_code}</span>
                      <TicketStatusPill status={lookupResult.status} />
                    </div>
                    <p className="font-semibold text-tx">
                      {lookupResult.day} · {formatRoomDisplay(lookupResult.phong_so)} — {TICKET_CATEGORY_META[lookupResult.category]?.label || 'Sự cố khác'}
                    </p>
                    <p className="text-mu leading-relaxed">{lookupResult.description}</p>
                    <div className="pt-1.5 border-t border-bdr space-y-1 text-[11px] text-mu">
                      <p>Gửi lúc: <strong className="text-tx">{formatShortVnTime(lookupResult.created_at)}</strong></p>
                      {lookupResult.assigned_to_name && (
                        <p>
                          KTV phụ trách: <strong className="text-tx">{lookupResult.assigned_to_name}</strong>
                          {lookupResult.started_at ? ` (tiếp nhận ${formatShortVnTime(lookupResult.started_at)})` : ''}
                        </p>
                      )}
                      {lookupResult.status === 'resolved' && (
                        <>
                          <p className="text-ok font-semibold">
                            Hoàn thành lúc {formatShortVnTime(lookupResult.resolved_at)}
                            {lookupResult.resolved_by_name ? ` bởi ${lookupResult.resolved_by_name}` : ''}
                          </p>
                          {lookupResult.resolution_note && (
                            <p className="text-tx bg-okbg/60 border border-ok2/25 rounded px-2 py-1 mt-1">
                              Kết quả xử lý: {lookupResult.resolution_note}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Room Location Section */}
          <div className="rounded-2xl bg-surf border border-bdr2 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-mu">
                <MapPin size={14} className="text-lnk" />
                <span>Vị trí phòng / khu vực gặp sự cố</span>
              </div>
              {hasPrefilledRoom && !editingLocation && (
                <button
                  type="button"
                  onClick={() => setEditingLocation(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-lnk hover:underline cursor-pointer"
                >
                  <Edit3 size={12} />
                  <span>Đổi phòng</span>
                </button>
              )}
            </div>

            {!editingLocation && ktx && day && phongSo ? (
              <div className="rounded-xl bg-act border border-bdr2 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-pri/15 text-lnk flex items-center justify-center shrink-0">
                    <Building2 size={18} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-tx truncate">
                      {day} · {formatRoomDisplay(phongSo)}
                    </p>
                    <p className="text-xs text-mu truncate">{ktx}</p>
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-okbg text-ok border border-ok2/30 shrink-0">
                  Từ mã QR
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="text-xs font-semibold text-mu block mb-1">Khu KTX</label>
                  <select
                    value={ktx}
                    onChange={e => {
                      setKtx(e.target.value);
                      setDay('');
                      setPhongSo('');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx focus:outline-none focus:border-pri2"
                    required
                  >
                    {ktxOptions.length === 0 && <option value="KTX Phước Vĩnh Tây">KTX Phước Vĩnh Tây</option>}
                    {ktxOptions.map(k => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-mu block mb-1">Dãy / Khu vực</label>
                  <select
                    value={day}
                    onChange={e => {
                      setDay(e.target.value);
                      setPhongSo('');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx focus:outline-none focus:border-pri2"
                    required
                  >
                    <option value="">-- Chọn Dãy --</option>
                    {dayOptions.map(d => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-mu block mb-1">Phòng / Điểm</label>
                  {roomOptions.length > 0 ? (
                    <select
                      value={phongSo}
                      onChange={e => setPhongSo(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx focus:outline-none focus:border-pri2"
                      required
                    >
                      <option value="">-- Chọn Phòng --</option>
                      {roomOptions.map(r => (
                        <option key={r} value={r}>
                          {formatRoomDisplay(r)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={phongSo}
                      onChange={e => setPhongSo(e.target.value)}
                      placeholder="VD: 01, 02..."
                      className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx focus:outline-none focus:border-pri2"
                      required
                    />
                  )}
                </div>
              </div>
            )}

            {/* Active open/in-progress tickets in this room */}
            {loadingRoomTickets && (
              <div className="flex items-center gap-2 text-xs text-mu pt-1">
                <Loader2 size={12} className="animate-spin" />
                <span>Đang kiểm tra các sự cố đang xử lý tại vị trí này...</span>
              </div>
            )}

            {!loadingRoomTickets && roomActiveTickets.length > 0 && (
              <div className="rounded-xl tint-wn border border-wn/35 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-wn">
                  <Info size={14} className="shrink-0" />
                  <span>
                    Vị trí này hiện có {roomActiveTickets.length} sự cố đang chờ/đang sửa (không cần báo trùng):
                  </span>
                </div>
                <div className="space-y-1.5">
                  {roomActiveTickets.map(t => (
                    <div
                      key={t.ticket_code}
                      className="rounded-lg bg-surf/90 border border-bdr px-2.5 py-2 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-bold text-tx">
                          {TICKET_CATEGORY_META[t.category]?.shortLabel || 'Khác'}{' '}
                          <span className="font-mono text-[11px] font-normal text-mu">({t.ticket_code})</span>
                        </span>
                        <TicketStatusPill status={t.status} />
                      </div>
                      <p className="text-[11px] text-mu line-clamp-2">{t.description}</p>
                      <p className="text-[10px] text-ic">
                        Báo lúc {formatShortVnTime(t.created_at)}
                        {t.assigned_to_name ? ` · KTV: ${t.assigned_to_name}` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Category Picker */}
          <div className="rounded-2xl bg-surf border border-bdr2 p-4 space-y-3">
            <label className="text-xs font-bold uppercase tracking-wider text-mu block">
              1. Chọn thiết bị gặp sự cố
            </label>
            <div className="grid grid-cols-2 gap-2">
              {TICKET_CATEGORIES.map(cat => {
                const Icon = CATEGORY_ICONS[cat];
                const meta = TICKET_CATEGORY_META[cat];
                const active = category === cat;
                const alreadyOpen = roomActiveTickets.some(t => t.category === cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`relative flex items-start gap-2.5 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'bg-pri/12 border-pri2 text-tx shadow-sm'
                        : 'bg-page/70 border-bdr text-nav hover:bg-act hover:text-tx'
                    }`}
                  >
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        active ? 'bg-pri text-white' : 'bg-surf border border-bdr text-ic'
                      }`}
                    >
                      <Icon size={16} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold leading-snug">{meta.shortLabel}</p>
                      <p className="text-[11px] text-mu leading-tight mt-0.5 line-clamp-2">
                        {alreadyOpen ? 'Đang có phiếu xử lý' : meta.hint}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {matchingActiveCategoryTicket && (
              <div className="rounded-xl bg-act border border-wn/40 px-3 py-2 text-xs text-wn font-medium flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>
                  Hạng mục <strong>{TICKET_CATEGORY_META[category].shortLabel}</strong> đã có phiếu{' '}
                  <strong className="font-mono">{matchingActiveCategoryTicket.ticket_code}</strong> đang mở. Chỉ gửi thêm nếu đây là sự cố khác.
                </span>
              </div>
            )}
          </div>

          {/* Priority + Description */}
          <div className="rounded-2xl bg-surf border border-bdr2 p-4 space-y-3.5">
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-mu block mb-2">
                2. Mức độ ưu tiên
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPriority('normal')}
                  className={`py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                    priority === 'normal'
                      ? 'bg-act border-pri2 text-tx'
                      : 'bg-page border-bdr text-mu hover:text-tx'
                  }`}
                >
                  Bình thường
                </button>
                <button
                  type="button"
                  onClick={() => setPriority('urgent')}
                  className={`py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    priority === 'urgent'
                      ? 'bg-dgrbg border-dgr text-dgr'
                      : 'bg-page border-bdr text-mu hover:text-dgr'
                  }`}
                >
                  <AlertTriangle size={15} />
                  <span>Khẩn cấp</span>
                </button>
              </div>
              {priority === 'urgent' && (
                <p className="text-[11px] text-dgr mt-1.5">
                  Dùng cho sự cố mất điện toàn phòng, chập điện, vỡ ống nước hoặc hỏng khóa cửa không vào được.
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-mu block mb-1.5">
                3. Mô tả ngắn tình trạng hỏng <span className="text-dgr">*</span>
              </label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {QUICK_SUGGESTIONS[category].map(sugg => (
                  <button
                    key={sugg}
                    type="button"
                    onClick={() =>
                      setDescription(prev => {
                        const clean = prev.trim();
                        if (!clean) return sugg;
                        if (clean.toLowerCase().includes(sugg.toLowerCase())) return prev;
                        return `${clean}; ${sugg}`;
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-act hover:bg-bdg border border-bdr text-[11px] font-medium text-tx transition-colors cursor-pointer"
                  >
                    + {sugg}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                maxLength={600}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="VD: Quạt trần số 2 không quay, đã bật công tắc nhưng không lên..."
                className="w-full px-3 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx placeholder:text-mu focus:outline-none focus:border-pri2 resize-none"
                required
              />
              <div className="flex justify-end text-[11px] text-mu mt-1 tabular-nums">
                {description.length}/600
              </div>
            </div>

            {/* Optional Reporter Contact */}
            <div className="pt-2 border-t border-bdr grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-medium text-mu flex items-center gap-1 mb-1">
                  <User size={12} />
                  <span>Tên người báo (không bắt buộc)</span>
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={reporterName}
                  onChange={e => setReporterName(e.target.value)}
                  placeholder="VD: Nguyễn Văn A"
                  className="w-full px-3 py-2 rounded-xl bg-page border border-bdr text-sm text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-mu flex items-center gap-1 mb-1">
                  <Phone size={12} />
                  <span>SĐT liên hệ (không bắt buộc)</span>
                </label>
                <input
                  type="tel"
                  maxLength={30}
                  value={reporterPhone}
                  onChange={e => setReporterPhone(e.target.value)}
                  placeholder="Để kỹ thuật gọi khi đến phòng"
                  className="w-full px-3 py-2 rounded-xl bg-page border border-bdr text-sm text-tx placeholder:text-mu focus:outline-none focus:border-pri2"
                />
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-dgrbg border border-dgr/35 px-4 py-3 text-xs sm:text-sm text-dgr font-medium flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 px-5 rounded-xl bg-pri hover:bg-pri2 text-white font-bold text-sm sm:text-base shadow-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            <span>{submitting ? 'Đang gửi báo hỏng...' : 'Gửi phiếu báo hỏng ngay'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}

export default function ReportIssuePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-page">
          <Loader2 size={28} className="animate-spin text-lnk" />
        </div>
      }
    >
      <ReportIssueContent />
    </Suspense>
  );
}
