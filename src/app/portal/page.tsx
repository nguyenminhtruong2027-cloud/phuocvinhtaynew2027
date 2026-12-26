'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import {
  Building2,
  QrCode,
  ScanLine,
  Search,
  RefreshCw,
  LogOut,
  CheckCircle2,
  Clock,
  XCircle,
  AlertTriangle,
  ClipboardCheck,
  Wrench,
  DoorOpen,
  UserPlus,
  ShieldCheck,
  ChevronRight,
  Loader2,
  X,
  ImagePlus,
  Calendar,
  Briefcase,
  Maximize2,
  Info,
} from 'lucide-react';
import { QrCodeImage } from '@/components/QrCodeImage';
import ThemeSwitcher from '@/components/ui/ThemeSwitcher';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { fetchKtxZones, resolveCanonicalKtxName } from '@/lib/ktxZones';
import { useHubFilter } from '@/lib/useHubView';
import { getVNDateString } from '@/lib/vnDate';
import {
  decodeCCCDFromVideoFrame,
  decodeCCCDFromImageFile,
} from '@/lib/cccdQrDecoder';
import {
  WorkerPortalProfile,
  PortalRequestStatus,
  fetchWorkerPortalProfile,
  loadSavedPortalCode,
  savePortalCode,
  clearSavedPortalCode,
  formatPortalDayLabel,
  getTamTruSummary,
  computeStayDays,
} from '@/lib/workerPortal';

function formatVNDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatVNTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function PortalCCCDScannerModal({
  onDetected,
  onClose,
}: {
  onDetected: (cccd: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const lastDecodeAtRef = useRef<number>(0);
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState('');
  const [galleryBusy, setGalleryBusy] = useState(false);

  useEffect(() => {
    let active = true;
    let frameCount = 0;
    let busyFrame = false;
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (!active) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setStatus('scanning');
          scanLoop();
        }
      } catch (e: unknown) {
        setStatus('error');
        setErrorMsg(
          e instanceof Error
            ? e.message
            : 'Không thể bật camera. Bạn có thể chọn ảnh thẻ CCCD từ điện thoại bên dưới.'
        );
      }
    }

    async function scanLoop() {
      if (!active || !videoRef.current || !canvasRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const now = performance.now();
      if (!busyFrame && video.readyState === video.HAVE_ENOUGH_DATA && now - lastDecodeAtRef.current >= 140) {
        lastDecodeAtRef.current = now;
        busyFrame = true;
        frameCount += 1;
        try {
          const res = await decodeCCCDFromVideoFrame(video, canvas, frameCount, false);
          if (active && res.data?.cccd) {
            onDetected(res.data.cccd);
            return;
          }
        } finally {
          busyFrame = false;
        }
      }
      rafRef.current = requestAnimationFrame(scanLoop);
    }

    start();
    return () => {
      active = false;
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [onDetected]);

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setGalleryBusy(true);
    try {
      const res = await decodeCCCDFromImageFile(file);
      if (res.data?.cccd) {
        onDetected(res.data.cccd);
      } else {
        setErrorMsg(res.error || 'Không đọc được mã QR CCCD từ ảnh này.');
      }
    } finally {
      setGalleryBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4">
      <div className="bg-surf rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden border border-bdr">
        <div className="w-10 h-1 bg-bdr2 rounded-full mx-auto mt-2.5 sm:hidden" />
        <div className="flex items-center justify-between px-4 py-3 border-b border-bdr">
          <div className="flex items-center gap-2">
            <ScanLine size={18} className="text-pri2" />
            <span className="text-sm font-bold text-tx">Quét mã QR trên thẻ CCCD</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng khung quét"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl hover:bg-act text-mu hover:text-tx cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="relative bg-black aspect-video">
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-44 h-44 border-2 border-white/75 rounded-2xl" />
          </div>
        </div>

        <div className="p-4 space-y-3">
          {status === 'starting' && (
            <p className="text-xs text-mu text-center flex items-center justify-center gap-1.5">
              <Loader2 size={13} className="animate-spin" /> Đang mở camera...
            </p>
          )}
          {status === 'scanning' && (
            <p className="text-xs text-mu text-center">
              Đưa mã QR góc trên bên phải thẻ CCCD vào khung hình để tự động mở thẻ cư trú.
            </p>
          )}
          {errorMsg && <p className="text-xs text-dgr text-center font-medium">{errorMsg}</p>}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleGalleryUpload}
            className="hidden"
          />
          <button
            type="button"
            disabled={galleryBusy}
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[48px] px-4 border border-bdr2 bg-page hover:bg-act text-tx rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {galleryBusy ? (
              <Loader2 size={16} className="animate-spin text-pri2" />
            ) : (
              <ImagePlus size={16} className="text-pri2" />
            )}
            <span>{galleryBusy ? 'Đang đọc mã QR từ ảnh...' : 'Chọn ảnh CCCD từ điện thoại'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function PersonalQrZoomModal({
  qrValue,
  fullName,
  maNv,
  locationText,
  onClose,
}: {
  qrValue: string;
  fullName: string;
  maNv: string;
  locationText: string;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-surf rounded-t-3xl sm:rounded-2xl border border-bdr w-full max-w-sm p-5 pb-6 space-y-4 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="w-10 h-1 bg-bdr2 rounded-full mx-auto -mt-2 sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-mu">
              Mã QR Thẻ Cư Trú Cá Nhân
            </p>
            <h3 className="text-lg font-bold text-tx mt-0.5">{fullName}</h3>
            {maNv && <p className="text-xs font-mono text-mu mt-0.5">Mã NV: {maNv}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng mã QR"
            className="min-w-[44px] min-h-[44px] -mt-1 -mr-2 flex items-center justify-center rounded-xl hover:bg-act text-mu hover:text-tx cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-5 flex flex-col items-center justify-center border border-slate-200">
          <QrCodeImage
            value={qrValue}
            size={240}
            alt={`QR thẻ cư trú ${fullName}`}
            className="w-60 h-60 object-contain"
          />
          <p className="mt-3 text-xs font-mono font-semibold text-slate-800 tracking-wide">
            {qrValue}
          </p>
        </div>

        <div className="text-center space-y-1">
          {locationText && <p className="text-sm font-semibold text-tx">{locationText}</p>}
          <p className="text-xs text-mu">
            Đưa mã QR này cho bảo vệ hoặc quản lý quét để kiểm tra vị trí phòng &amp; giường nhanh.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[48px] rounded-xl bg-pri hover:bg-pri2 text-white text-sm font-semibold cursor-pointer transition-colors"
        >
          Đóng
        </button>
      </div>
    </div>
  );
}

function RequestStatusRow({
  title,
  req,
  fallbackHref,
  fallbackLabel,
}: {
  title: string;
  req: PortalRequestStatus;
  fallbackHref?: string;
  fallbackLabel?: string;
}) {
  const statusMeta =
    req.status === 'approved'
      ? {
          icon: <CheckCircle2 size={18} className="text-ok shrink-0" />,
          label: 'Đã duyệt',
          textCls: 'text-ok',
          iconBg: 'bg-okbg',
        }
      : req.status === 'rejected'
      ? {
          icon: <XCircle size={18} className="text-dgr shrink-0" />,
          label: 'Từ chối',
          textCls: 'text-dgr',
          iconBg: 'bg-dgrbg',
        }
      : {
          icon: <Clock size={18} className="text-wn shrink-0" />,
          label: 'Chờ ban quản lý duyệt',
          textCls: 'text-wn',
          iconBg: 'tint-wn',
        };

  const loc = [
    req.ktx,
    req.day ? formatPortalDayLabel(req.day) : '',
    req.phong_so ? formatRoomDisplay(req.phong_so) : '',
    req.giuong ? `Giường ${req.giuong}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const timeText =
    req.status === 'pending'
      ? req.created_at
        ? `Gửi lúc ${formatVNDateTime(req.created_at)}`
        : ''
      : req.reviewed_at
      ? `Cập nhật ${formatVNDateTime(req.reviewed_at)}`
      : req.created_at
      ? `Gửi lúc ${formatVNDateTime(req.created_at)}`
      : '';

  return (
    <div className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
      <div
        className={`w-9 h-9 rounded-xl ${statusMeta.iconBg} flex items-center justify-center shrink-0 mt-0.5`}
      >
        {statusMeta.icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <p className="text-sm font-semibold text-tx">{title}</p>
          <span className={`text-xs font-bold ${statusMeta.textCls}`}>{statusMeta.label}</span>
        </div>
        {loc && <p className="text-xs text-mu mt-0.5">{loc}</p>}
        {timeText && <p className="text-[11px] text-mu/80 mt-0.5 tabular-nums">{timeText}</p>}
        {req.status === 'rejected' && fallbackHref && fallbackLabel && (
          <Link
            href={fallbackHref}
            className="inline-flex items-center gap-1 mt-2 text-xs font-semibold text-pri2 hover:underline"
          >
            <span>{fallbackLabel}</span>
            <ChevronRight size={13} />
          </Link>
        )}
      </div>
    </div>
  );
}

export default function WorkerPortalPage() {
  const { visible: hubVisible } = useHubFilter();
  const [hydrated, setHydrated] = useState(false);
  const [posterKtx, setPosterKtx] = useState('');
  const [posterDay, setPosterDay] = useState('');

  const [codeInput, setCodeInput] = useState('');
  const [activeCode, setActiveCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [profile, setProfile] = useState<WorkerPortalProfile | null>(null);

  const [showScanner, setShowScanner] = useState(false);
  const [showQrZoom, setShowQrZoom] = useState(false);

  const remember = useRef(false);
  const [remembered, setRemembered] = useState(false);
  const lookupVersion = useRef(0);
  const runLookup = useCallback(async (rawCode: string, opts?: { isRefresh?: boolean; silentNotFound?: boolean }) => {
    const clean = rawCode.trim();
    if (clean.length < 2) {
      setLookupError('Vui lòng nhập đầy đủ số CCCD hoặc Mã nhân viên.');
      return;
    }

    setLookupError('');
    const version = ++lookupVersion.current;
    if (opts?.isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const result = await fetchWorkerPortalProfile(clean);
      if (version !== lookupVersion.current) return;
      if (!result.found) {
        if (!opts?.silentNotFound) {
          setLookupError(
            'Không tìm thấy hồ sơ lưu trú hoặc đơn đăng ký nào khớp với CCCD / Mã NV này. Kiểm tra lại số đã nhập hoặc chọn Đăng ký cư trú mới.'
          );
        }
        setProfile(null);
        setActiveCode('');
        clearSavedPortalCode();
        return;
      }

      const rememberedKey = result.resident?.ma_nv || clean;
      if (!opts?.isRefresh && !opts?.silentNotFound) {
        savePortalCode(remember.current ? result.resident?.ma_nv || '' : '');
      }
      setRemembered(loadSavedPortalCode() === rememberedKey);
      setActiveCode(rememberedKey);
      setCodeInput(rememberedKey);
      setProfile(result);
    } catch {
      if (version !== lookupVersion.current) return;
      setLookupError('Không thể kết nối máy chủ lúc này. Vui lòng thử lại sau ít giây.');
    } finally {
      if (version === lookupVersion.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // Hydrate URL hints and remembered device identity
  useEffect(() => {
    setHydrated(true);
    try {
      const params = new URLSearchParams(window.location.search);
      const qKtx = (params.get('ktx') || '').trim();
      const qDay = (params.get('day') || '').trim();
      const qCode = (params.get('code') || '').trim();

      if (qKtx) {
        setPosterKtx(qKtx);
        void fetchKtxZones(false)
          .then(zones => {
            const resolved = resolveCanonicalKtxName(qKtx, zones);
            if (resolved) setPosterKtx(resolved);
          })
          .catch(() => {});
      }
      if (qDay) setPosterDay(qDay);

      if (qCode) {
        params.delete('code');
        window.history.replaceState(window.history.state, '', window.location.pathname + (params.size ? '?' + params : ''));
      }
      const initialCode = qCode || loadSavedPortalCode();
      if (initialCode) {
        setCodeInput(initialCode);
        void runLookup(initialCode, { silentNotFound: !qCode });
      }
    } catch {
      // ignore
    }
  }, [runLookup]);

  const handleSubmitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    void runLookup(codeInput);
  };

  const handleSwitchWorker = useCallback(() => {
    lookupVersion.current++;
    remember.current = false;
    setRemembered(false);
    setShowQrZoom(false);
    setShowScanner(false);
    setLoading(false);
    setRefreshing(false);
    clearSavedPortalCode();
    setProfile(null);
    setActiveCode('');
    setCodeInput('');
    setLookupError('');
  }, []);

  useEffect(() => {
    if (!profile && !codeInput) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!remembered || !activeCode || loadSavedPortalCode() !== activeCode) handleSwitchWorker();
        else reset();
      }, 120000);
    };
    reset();
    const events = ['pointerdown', 'keydown', 'scroll'];
    events.forEach(event => window.addEventListener(event, reset));
    return () => {
      clearTimeout(timer);
      events.forEach(event => window.removeEventListener(event, reset));
    };
  }, [profile, codeInput, handleSwitchWorker, remembered, activeCode]);

  const handleCccdDetected = useCallback(
    (cccd: string) => {
      setShowScanner(false);
      setCodeInput(cccd);
      void runLookup(cccd);
    },
    [runLookup]
  );

  // Build contextual 1-tap deep links prefilled with worker room & code
  const resident = profile?.resident || null;
  const attendanceToday = profile?.attendance_today || null;

  const prefilledLinks = useMemo(() => {
    const ktx = resident?.ktx || posterKtx;
    const day = resident?.day || posterDay;
    const phong = resident?.phong_so || '';
    const workerCode = resident?.ma_nv || activeCode;

    // 1. Attendance link: match active session scope if present, plus worker code for 1-tap prefill
    const attParams = new URLSearchParams();
    attParams.set('date', attendanceToday?.session_date || getVNDateString());
    if (attendanceToday) {
      if (attendanceToday.zone_ktx) attParams.set('ktx', attendanceToday.zone_ktx);
      if (attendanceToday.zone_day) attParams.set('day', attendanceToday.zone_day);
      if (attendanceToday.zone_phong) attParams.set('phong', attendanceToday.zone_phong);
    }
    if (workerCode) attParams.set('code', workerCode);

    // 2. Report Issue link: exact room prefill
    const issueParams = new URLSearchParams();
    if (ktx) issueParams.set('ktx', ktx);
    if (day) issueParams.set('day', day);
    if (phong) issueParams.set('phong', phong);

    // 3. Checkout link: exact room prefill
    const checkoutParams = new URLSearchParams();
    if (ktx) checkoutParams.set('ktx', ktx);
    if (day) checkoutParams.set('day', day);
    if (phong) checkoutParams.set('phong', phong);

    // 4. Register link: poster KTX/Day prefill only if zone is currently visible/active
    const regParams = new URLSearchParams();
    if (posterKtx && hubVisible(posterKtx)) regParams.set('ktx', posterKtx);
    if (posterDay && (!posterKtx || hubVisible(posterKtx))) regParams.set('day', posterDay);

    return {
      attendance: `/attendance?${attParams.toString()}`,
      reportIssue: issueParams.toString() ? `/report-issue?${issueParams.toString()}` : '/report-issue',
      checkout: checkoutParams.toString() ? `/checkout?${checkoutParams.toString()}` : '/checkout',
      register: regParams.toString() ? `/register?${regParams.toString()}` : '/register',
    };
  }, [resident, attendanceToday, activeCode, posterKtx, posterDay, hubVisible]);

  const tamTruSummary = useMemo(() => {
    if (!resident) return null;
    return getTamTruSummary(resident.tam_tru_status, resident.ngay_vao_ktx);
  }, [resident]);

  const stayDays = useMemo(() => {
    if (!resident?.ngay_vao_ktx) return null;
    return computeStayDays(resident.ngay_vao_ktx);
  }, [resident]);

  const residentLocationText = useMemo(() => {
    if (!resident) return '';
    return [
      resident.ktx,
      resident.day ? formatPortalDayLabel(resident.day) : '',
      resident.phong_so ? formatRoomDisplay(resident.phong_so) : '',
      resident.giuong ? `Giường ${resident.giuong}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }, [resident]);

  const personalQrValue = resident?.ma_nv || activeCode;

  if (!hydrated) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-4">
        <Loader2 size={24} className="animate-spin text-pri2" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-page text-tx flex flex-col">
      {/* Compact Sticky Mobile Top Bar (52px — well within 15% mobile sticky cap) */}
      <header className="theme-sidebar-surface sticky top-0 z-30 h-[52px] bg-side/95 backdrop-blur-md border-b border-bdr">
        <div className="max-w-5xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-pri/15 border border-pri/30 flex items-center justify-center shrink-0">
              <Building2 size={17} className="text-pri2" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-tx leading-tight truncate">
                Cổng Công Nhân KTX
              </h1>
              <p className="text-[11px] text-mu leading-tight truncate">
                {resident?.ktx || posterKtx || 'Hệ thống KTX'}{posterDay ? ` · ${formatPortalDayLabel(posterDay)}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {profile && (
              <>
                <button
                  type="button"
                  onClick={() => void runLookup(activeCode, { isRefresh: true })}
                  disabled={refreshing}
                  aria-label="Làm mới thông tin"
                  title="Làm mới thông tin"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw size={17} className={refreshing ? 'animate-spin text-pri2' : ''} />
                </button>
                <button
                  type="button"
                  onClick={handleSwitchWorker}
                  aria-label="Đổi người hoặc đăng xuất"
                  title="Đổi CCCD / Mã NV"
                  className="min-h-[44px] px-2.5 flex items-center gap-1.5 rounded-xl text-xs font-semibold text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
                >
                  <LogOut size={16} />
                  <span className="hidden sm:inline">Đổi người</span>
                </button>
              </>
            )}
            <ThemeSwitcher compact placement="down" align="right" />
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-8">
        {!profile ? (
          /* ═══════════════════════════════════════════════════════════════════
             STATE 1: ZERO-STATE IDENTITY LOOKUP (FIRST VISIT / SWITCH USER)
             ═══════════════════════════════════════════════════════════════════ */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start pt-1 sm:pt-4">
            {/* Lookup Card */}
            <section className="lg:col-span-7 bg-surf border border-bdr rounded-2xl p-5 sm:p-7 space-y-5">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-pri2">
                  Thẻ Cư Trú Điện Tử &amp; Tiện Ích 1-Chạm
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-tx tracking-tight">
                  Tra cứu hồ sơ lưu trú của bạn
                </h2>
                <p className="text-sm text-mu leading-relaxed">
                  Nhập số CCCD hoặc mã nhân viên. Trên máy dùng chung, phiên tra cứu tự đóng sau 2 phút không thao tác.
                </p>
              </div>

              <form onSubmit={handleSubmitLookup} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label htmlFor="portal-code-input" className="block text-xs font-semibold text-tx">
                    Số CCCD (12 số) hoặc Mã nhân viên
                  </label>
                  <div className="relative">
                    <Search
                      size={18}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-mu pointer-events-none"
                    />
                    <input
                      id="portal-code-input"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      autoCapitalize="characters"
                      value={codeInput}
                      onChange={e => {
                        setCodeInput(e.target.value);
                        if (lookupError) setLookupError('');
                      }}
                      placeholder="VD: 079201012345 hoặc NV001"
                      className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-page border border-bdr2 text-tx text-base font-mono placeholder:font-sans placeholder:text-mu/70 focus:outline-none focus:border-pri2 transition-colors"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-sm text-tx">
                  <input type="checkbox" onChange={e => { remember.current = e.target.checked; }} />
                  Ghi nhớ mã nhân viên 24 giờ trên máy cá nhân
                </label>
                {lookupError && (
                  <div className="p-3.5 rounded-xl bg-dgrbg border border-dgr/30 flex items-start gap-2.5 text-xs text-dgr leading-relaxed">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>{lookupError}</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={loading || codeInput.trim().length < 2}
                    className="flex-1 min-h-[48px] px-5 rounded-xl bg-pri hover:bg-pri2 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99]"
                  >
                    {loading ? (
                      <>
                        <Loader2 size={17} className="animate-spin" />
                        <span>Đang tra cứu hồ sơ...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck size={17} />
                        <span>Mở Thẻ Cư Trú</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowScanner(true)}
                    className="min-h-[48px] px-4 rounded-xl bg-page hover:bg-act border border-bdr2 text-tx text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <ScanLine size={17} className="text-pri2" />
                    <span>Quét QR CCCD</span>
                  </button>
                </div>
              </form>

              {/* Divider + New Worker Shortcut */}
              <div className="pt-4 border-t border-bdr flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-mu">
                  Bạn mới đến nhận phòng và chưa có hồ sơ tại KTX?
                </div>
                <Link
                  href={prefilledLinks.register}
                  className="min-h-[44px] px-4 rounded-xl bg-act hover:bg-bdr text-tx text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
                >
                  <UserPlus size={15} className="text-pri2" />
                  <span>Đăng ký cư trú mới</span>
                  <ChevronRight size={14} className="text-mu" />
                </Link>
              </div>
            </section>

            {/* Right / Bottom Benefits Summary (clean flat rows, no fluff) */}
            <aside className="lg:col-span-5 bg-surf border border-bdr rounded-2xl p-5 sm:p-6 space-y-4">
              <h3 className="text-sm font-bold text-tx">Tiện ích trên Cổng Công Nhân</h3>
              <div className="divide-y divide-bdr">
                <div className="py-3 first:pt-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-pri/15 flex items-center justify-center shrink-0">
                    <QrCode size={17} className="text-pri2" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-tx">Thẻ cư trú điện tử</p>
                    <p className="text-xs text-mu mt-0.5">
                      Xem nhanh Dãy, Phòng, Giường đang ở và mã QR cá nhân để bảo vệ đối chiếu.
                    </p>
                  </div>
                </div>
                <div className="py-3 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-okbg flex items-center justify-center shrink-0">
                    <ClipboardCheck size={17} className="text-ok" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-tx">Điểm danh · Báo hỏng · Check-out 1 chạm</p>
                    <p className="text-xs text-mu mt-0.5">
                      Tự động điền sẵn phòng và mã nhân viên, không cần nhập lại thông tin nhiều lần.
                    </p>
                  </div>
                </div>
                <div className="py-3 last:pb-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl tint-wn flex items-center justify-center shrink-0">
                    <Clock size={17} className="text-wn" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-tx">Theo dõi duyệt đơn &amp; tạm trú</p>
                    <p className="text-xs text-mu mt-0.5">
                      Biết ngay kết quả duyệt đăng ký mới, duyệt Check-out và hạn khai báo tạm trú.
                    </p>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        ) : (
          /* ═══════════════════════════════════════════════════════════════════
             STATE 2: DIGITAL RESIDENCY PASS + STATUS TRACKERS + 1-TAP HUB
             ═══════════════════════════════════════════════════════════════════ */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
            {/* LEFT COLUMN (Desktop 7 cols / Mobile top): HERO RESIDENCY PASS */}
            <div className="lg:col-span-7 space-y-5">
              {resident ? (
                <section className="bg-surf border border-bdr rounded-2xl overflow-hidden">
                  {/* Top Identity Strip */}
                  <div className="p-5 sm:p-6 bg-gradient-to-br from-pri/15 via-surf to-surf border-b border-bdr">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-ok">
                          <CheckCircle2 size={14} />
                          <span>Đang cư trú tại KTX</span>
                        </div>
                        <h2 className="text-xl sm:text-2xl font-extrabold text-tx tracking-tight leading-snug break-words">
                          {resident.ho_va_ten}
                        </h2>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-mu pt-0.5 tabular-nums">
                          {resident.ma_nv && <span>Mã NV: {resident.ma_nv}</span>}
                          {resident.cccd_masked && <span>CCCD: {resident.cccd_masked}</span>}
                        </div>
                      </div>

                      {/* Personal QR Preview Trigger (Tap-to-Zoom) */}
                      {personalQrValue && (
                        <button
                          type="button"
                          onClick={() => setShowQrZoom(true)}
                          title="Chạm để phóng to mã QR cá nhân"
                          className="group shrink-0 bg-white p-1.5 rounded-xl border border-slate-200 hover:border-pri2 transition-colors cursor-pointer flex flex-col items-center"
                        >
                          <QrCodeImage
                            value={personalQrValue}
                            size={72}
                            alt="Mã QR cá nhân"
                            className="w-[68px] h-[68px] object-contain"
                          />
                          <span className="mt-1 text-[10px] font-semibold text-slate-600 group-hover:text-blue-600 flex items-center gap-0.5">
                            <Maximize2 size={9} />
                            Phóng to
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 4-Cell Location Grid (Scannable in < 1 second) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 divide-x divide-bdr border-b border-bdr">
                    <div className="p-3.5 sm:p-4">
                      <p className="text-[11px] font-medium text-mu">Khu KTX</p>
                      <p className="text-sm sm:text-base font-bold text-tx mt-0.5 truncate">
                        {resident.ktx || '—'}
                      </p>
                    </div>
                    <div className="p-3.5 sm:p-4">
                      <p className="text-[11px] font-medium text-mu">Dãy nhà</p>
                      <p className="text-sm sm:text-base font-bold text-tx mt-0.5 truncate">
                        {resident.day ? formatPortalDayLabel(resident.day) : '—'}
                      </p>
                    </div>
                    <div className="p-3.5 sm:p-4">
                      <p className="text-[11px] font-medium text-mu">Phòng</p>
                      <p className="text-sm sm:text-base font-bold font-mono text-pri2 mt-0.5 tabular-nums truncate">
                        {resident.phong_so ? formatRoomDisplay(resident.phong_so) : 'Chưa xếp'}
                      </p>
                    </div>
                    <div className="p-3.5 sm:p-4">
                      <p className="text-[11px] font-medium text-mu">Giường</p>
                      <p className="text-sm sm:text-base font-bold font-mono text-tx mt-0.5 tabular-nums truncate">
                        {resident.giuong || 'Chưa xếp'}
                      </p>
                    </div>
                  </div>

                  {/* Secondary Meta Row */}
                  <div className="px-5 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-mu">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Briefcase size={14} className="shrink-0 text-mu/80" />
                      <span className="truncate">
                        Đơn vị: <strong className="text-tx font-semibold">{resident.don_vi || 'Chưa cập nhật'}</strong>
                      </span>
                    </div>
                    {resident.ngay_vao_ktx && (
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <Calendar size={14} className="shrink-0 text-mu/80" />
                        <span>
                          Vào KTX: <strong className="text-tx font-semibold">{resident.ngay_vao_ktx}</strong>
                          {stayDays !== null ? ` (${stayDays} ngày)` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                </section>
              ) : (
                /* Non-active worker (e.g., pending registration, rejected, or already checked out) */
                <section className="bg-surf border border-bdr rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                        profile.latest_registration?.status === 'pending'
                          ? 'tint-wn'
                          : profile.latest_checkout?.status === 'approved'
                          ? 'bg-okbg'
                          : 'bg-dgrbg'
                      }`}
                    >
                      {profile.latest_registration?.status === 'pending' ? (
                        <Clock size={22} className="text-wn" />
                      ) : profile.latest_checkout?.status === 'approved' ? (
                        <CheckCircle2 size={22} className="text-ok" />
                      ) : (
                        <AlertTriangle size={22} className="text-dgr" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold text-tx">
                        {profile.latest_registration?.ho_va_ten ||
                          profile.latest_checkout?.ho_va_ten ||
                          `Mã tra cứu: ${activeCode}`}
                      </h2>
                      <p className="text-sm text-mu mt-1 leading-relaxed">
                        {profile.latest_registration?.status === 'pending'
                          ? 'Đơn đăng ký cư trú của bạn đang chờ Ban Quản Lý KTX duyệt và xếp giường. Khi được duyệt, Thẻ Cư Trú Điện Tử sẽ tự động hiển thị tại đây.'
                          : profile.latest_checkout?.status === 'approved'
                          ? `Bạn đã hoàn tất thủ tục Check-out khỏi ${profile.latest_checkout?.ktx || posterKtx || 'KTX'}. Nếu quay lại lưu trú, bạn có thể đăng ký mới ngay bên dưới.`
                          : 'Hiện bạn chưa có tên trong danh sách đang lưu trú tại KTX.'}
                      </p>
                    </div>
                  </div>

                  <div className="pt-1 flex flex-wrap gap-2.5">
                    <Link
                      href={prefilledLinks.register}
                      className="min-h-[48px] px-5 rounded-xl bg-pri hover:bg-pri2 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <UserPlus size={17} />
                      <span>Đăng ký cư trú mới</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => void runLookup(activeCode, { isRefresh: true })}
                      className="min-h-[48px] px-4 rounded-xl bg-page hover:bg-act border border-bdr2 text-tx text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
                      <span>Kiểm tra lại kết quả</span>
                    </button>
                  </div>
                </section>
              )}

              {/* STATUS TRACKER CARD (Temporary Residence + Approval Results + Open Room Issues) */}
              <section className="bg-surf border border-bdr rounded-2xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-tx">Trạng thái hồ sơ &amp; cư trú</h3>
                  <span className="text-[11px] text-mu tabular-nums">
                    Hôm nay {getVNDateString().split('-').reverse().join('/')}
                  </span>
                </div>

                <div className="divide-y divide-bdr">
                  {/* 1. Temporary Residence Status */}
                  {resident && tamTruSummary && (
                    <div className="flex items-start gap-3 py-3.5 first:pt-0 last:pb-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                          tamTruSummary.state === 'registered'
                            ? 'bg-okbg'
                            : tamTruSummary.state === 'overdue'
                            ? 'bg-dgrbg'
                            : tamTruSummary.state === 'pending'
                            ? 'tint-wn'
                            : 'bg-act'
                        }`}
                      >
                        {tamTruSummary.state === 'registered' ? (
                          <ShieldCheck size={18} className="text-ok" />
                        ) : tamTruSummary.state === 'overdue' ? (
                          <AlertTriangle size={18} className="text-dgr" />
                        ) : tamTruSummary.state === 'pending' ? (
                          <Clock size={18} className="text-wn" />
                        ) : (
                          <Info size={18} className="text-mu" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2 flex-wrap">
                          <p className="text-sm font-semibold text-tx">Khai báo tạm trú</p>
                          <span
                            className={`text-xs font-bold ${
                              tamTruSummary.state === 'registered'
                                ? 'text-ok'
                                : tamTruSummary.state === 'overdue'
                                ? 'text-dgr'
                                : tamTruSummary.state === 'pending'
                                ? 'text-wn'
                                : 'text-mu'
                            }`}
                          >
                            {tamTruSummary.label}
                          </span>
                        </div>
                        <p className="text-xs text-mu mt-0.5 leading-relaxed">
                          {tamTruSummary.detail}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* 2. Latest Registration Approval Status */}
                  {profile.latest_registration && (
                    <RequestStatusRow
                      title="Đơn đăng ký cư trú"
                      req={profile.latest_registration}
                      fallbackHref={prefilledLinks.register}
                      fallbackLabel="Gửi lại đơn đăng ký"
                    />
                  )}

                  {/* 3. Latest Check-out Approval Status */}
                  {profile.latest_checkout && (
                    <RequestStatusRow
                      title="Đơn xin Check-out trả phòng"
                      req={profile.latest_checkout}
                      fallbackHref={resident ? prefilledLinks.checkout : undefined}
                      fallbackLabel="Gửi lại yêu cầu Check-out"
                    />
                  )}

                  {/* 4. Room Active Maintenance Tickets Notice */}
                  {resident && profile.room_open_tickets > 0 && (
                    <Link
                      href={prefilledLinks.reportIssue}
                      className="flex items-center gap-3 py-3.5 first:pt-0 last:pb-0 group"
                    >
                      <div className="w-9 h-9 rounded-xl tint-wn flex items-center justify-center shrink-0">
                        <Wrench size={17} className="text-wn" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-tx group-hover:text-pri2 transition-colors">
                          Phòng bạn có {profile.room_open_tickets} phiếu sửa chữa đang xử lý
                        </p>
                        <p className="text-xs text-mu mt-0.5">
                          Chạm để xem tiến độ sửa chữa hoặc gửi thêm báo hỏng
                        </p>
                      </div>
                      <ChevronRight size={17} className="text-mu shrink-0" />
                    </Link>
                  )}
                </div>

                {!profile.extendedRpcAvailable && (
                  <p className="text-[11px] text-mu/80 pt-2 border-t border-bdr">
                    Lưu ý: Hệ thống đang dùng chế độ tra cứu cơ bản; lịch sử duyệt đơn đầy đủ sẽ tự kích hoạt sau khi quản trị viên cập nhật cơ sở dữ liệu.
                  </p>
                )}
              </section>
            </div>

            {/* RIGHT COLUMN (Desktop 5 cols / Mobile bottom thumb zone): 1-TAP ACTION HUB */}
            <aside className="lg:col-span-5 space-y-4">
              <section className="bg-surf border border-bdr rounded-2xl p-5 sm:p-6 space-y-3.5">
                <div>
                  <h3 className="text-sm font-bold text-tx">Thao tác nhanh 1 chạm</h3>
                  <p className="text-xs text-mu mt-0.5">
                    Thông tin phòng &amp; mã nhân viên của bạn được điền sẵn tự động.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {/* Action 1: Attendance Today */}
                  <Link
                    href={prefilledLinks.attendance}
                    className={`w-full min-h-[64px] p-3.5 rounded-xl border flex items-center gap-3.5 transition-all active:scale-[0.99] ${
                      attendanceToday && !attendanceToday.already_checked_in
                        ? 'bg-pri text-white border-pri hover:bg-pri2'
                        : 'bg-page border-bdr2 hover:bg-act text-tx'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        attendanceToday && !attendanceToday.already_checked_in
                          ? 'bg-white/20 text-white'
                          : attendanceToday?.already_checked_in
                          ? 'bg-okbg text-ok'
                          : 'bg-pri/15 text-pri2'
                      }`}
                    >
                      <ClipboardCheck size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold leading-snug">
                        {attendanceToday?.already_checked_in
                          ? 'Đã điểm danh hôm nay'
                          : attendanceToday
                          ? 'Điểm danh ngay hôm nay'
                          : 'Điểm danh lưu trú'}
                      </p>
                      <p
                        className={`text-xs mt-0.5 truncate ${
                          attendanceToday && !attendanceToday.already_checked_in
                            ? 'text-white/85'
                            : 'text-mu'
                        }`}
                      >
                        {attendanceToday?.already_checked_in
                          ? `Ghi nhận lúc ${formatVNTime(attendanceToday.checked_in_at) || 'hôm nay'}`
                          : attendanceToday
                          ? 'Đang mở đợt điểm danh — bấm xác nhận 1 chạm'
                          : 'Mở trang điểm danh với mã NV điền sẵn'}
                      </p>
                    </div>
                    <ChevronRight
                      size={18}
                      className={
                        attendanceToday && !attendanceToday.already_checked_in
                          ? 'text-white/80 shrink-0'
                          : 'text-mu shrink-0'
                      }
                    />
                  </Link>

                  {/* Action 2: Report Room Maintenance Issue */}
                  <Link
                    href={prefilledLinks.reportIssue}
                    className="w-full min-h-[64px] p-3.5 rounded-xl bg-page hover:bg-act border border-bdr2 flex items-center gap-3.5 transition-all active:scale-[0.99]"
                  >
                    <div className="w-10 h-10 rounded-xl tint-wn flex items-center justify-center shrink-0">
                      <Wrench size={20} className="text-wn" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-tx leading-snug">
                        Báo hỏng cơ sở vật chất
                      </p>
                      <p className="text-xs text-mu mt-0.5 truncate">
                        {resident?.phong_so
                          ? `Gửi yêu cầu sửa chữa cho ${formatRoomDisplay(resident.phong_so)} · ${formatPortalDayLabel(resident.day)}`
                          : 'Báo sự cố điện, nước, điều hòa, giường tủ'}
                      </p>
                    </div>
                    <ChevronRight size={18} className="text-mu shrink-0" />
                  </Link>

                  {/* Action 3: Check-out */}
                  {resident && (
                    <Link
                      href={prefilledLinks.checkout}
                      className="w-full min-h-[64px] p-3.5 rounded-xl bg-page hover:bg-act border border-bdr2 flex items-center gap-3.5 transition-all active:scale-[0.99]"
                    >
                      <div className="w-10 h-10 rounded-xl bg-dgrbg flex items-center justify-center shrink-0">
                        <DoorOpen size={20} className="text-dgr" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-tx leading-snug">
                          Đăng ký Check-out trả phòng
                        </p>
                        <p className="text-xs text-mu mt-0.5 truncate">
                          Khai báo dọn ra &amp; bàn giao giường {resident.giuong || ''}
                        </p>
                      </div>
                      <ChevronRight size={18} className="text-mu shrink-0" />
                    </Link>
                  )}

                  {/* Action 4: Show Personal QR full screen */}
                  {resident && personalQrValue && (
                    <button
                      type="button"
                      onClick={() => setShowQrZoom(true)}
                      className="w-full min-h-[56px] p-3.5 rounded-xl bg-page hover:bg-act border border-bdr2 flex items-center gap-3.5 transition-all cursor-pointer active:scale-[0.99] text-left"
                    >
                      <div className="w-10 h-10 rounded-xl bg-pri/15 flex items-center justify-center shrink-0">
                        <QrCode size={20} className="text-pri2" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-tx leading-snug">
                          Xuất trình mã QR cá nhân
                        </p>
                        <p className="text-xs text-mu mt-0.5 truncate">
                          Phóng to mã QR cho bảo vệ / quản lý kiểm tra giường
                        </p>
                      </div>
                      <ChevronRight size={18} className="text-mu shrink-0" />
                    </button>
                  )}
                </div>
              </section>

              {/* Device switch footer note */}
              <div className="px-1 flex items-center justify-between gap-2 text-xs text-mu">
                <span>{remembered ? 'Đã ghi nhớ mã nhân viên' : 'Phiên dùng chung · Tự đóng sau 2 phút'}</span>
                <button
                  type="button"
                  onClick={handleSwitchWorker}
                  className="font-semibold text-pri2 hover:underline py-2 cursor-pointer"
                >
                  Đổi người khác
                </button>
              </div>
            </aside>
          </div>
        )}
      </main>

      {/* Modals */}
      {showScanner && (
        <PortalCCCDScannerModal
          onDetected={handleCccdDetected}
          onClose={() => setShowScanner(false)}
        />
      )}

      {showQrZoom && resident && personalQrValue && (
        <PersonalQrZoomModal
          qrValue={personalQrValue}
          fullName={resident.ho_va_ten}
          maNv={resident.ma_nv}
          locationText={residentLocationText}
          onClose={() => setShowQrZoom(false)}
        />
      )}
    </div>
  );
}
