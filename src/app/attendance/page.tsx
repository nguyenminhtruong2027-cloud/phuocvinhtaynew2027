'use client';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getVNDateString } from '@/lib/vnDate';
import { extractRoomNumber, formatRoomDisplay } from '@/lib/facilityCapacity';
import {
  decodeQrTextFromCanvas,
  decodeCCCDFromImageFile,
  parseVietnameseCCCDQR,
} from '@/lib/cccdQrDecoder';
import { loadSavedPortalCode } from '@/lib/workerPortal';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  QrCode,
  User,
  Hash,
  MapPin,
  Search,
  ScanLine,
  X,
  ImagePlus,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';

interface SessionInfo {
  id: string;
  session_date: string;
  is_active: boolean;
  zone_ktx: string;
  zone_day: string;
  zone_phong: string;
}

interface WorkerInfo {
  ho_va_ten: string;
  ma_nv: string;
  ktx: string;
  day: string;
  phong_so: string;
  verified?: boolean;
}

type PageState = 'form' | 'submitting' | 'success' | 'error' | 'session_closed' | 'already_checked_in';

function formatDayDisplay(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  return /^(?:dãy|day|khu)\b/i.test(cleaned) ? cleaned : `Dãy ${cleaned}`;
}

function normZoneToken(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normDayToken(raw?: string | null): string {
  return normZoneToken(raw)
    .replace(/^(?:dãy|day)\s*/i, '')
    .replace(/^0+(\d+)$/, '$1');
}

function normRoomToken(raw?: string | null): string {
  const extracted = extractRoomNumber(raw || '') || String(raw || '');
  return normZoneToken(extracted).replace(/^0+(\d+)$/, '$1');
}

function isWorkerInSessionZone(worker: WorkerInfo, session: SessionInfo | null): boolean {
  if (!session) return true;
  if (session.zone_ktx && worker.ktx && normZoneToken(session.zone_ktx) !== normZoneToken(worker.ktx)) {
    return false;
  }
  if (session.zone_day && worker.day && normDayToken(session.zone_day) !== normDayToken(worker.day)) {
    return false;
  }
  if (session.zone_phong && worker.phong_so && normRoomToken(session.zone_phong) !== normRoomToken(worker.phong_so)) {
    return false;
  }
  return true;
}

function AttendanceCCCDScanner({
  onDetected,
  onClose,
}: {
  onDetected: (cccd: string, fullName: string) => void;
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
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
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
        setErrorMsg(e instanceof Error ? e.message : 'Không thể mở camera. Bạn có thể chọn ảnh CCCD bên dưới.');
      }
    }

    async function scanLoop() {
      if (!active || !videoRef.current || !canvasRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const now = performance.now();
      if (video.readyState === video.HAVE_ENOUGH_DATA && now - lastDecodeAtRef.current >= 140) {
        lastDecodeAtRef.current = now;
        const maxW = 960;
        const scale = Math.min(1, maxW / Math.max(1, video.videoWidth));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const raw = await decodeQrTextFromCanvas(canvas, ctx);
          if (raw) {
            const parsed = parseVietnameseCCCDQR(raw);
            if (parsed?.cccd) {
              onDetected(parsed.cccd, parsed.hoVaTen || '');
              return;
            }
          }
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
        onDetected(res.data.cccd, res.data.hoVaTen || '');
      } else {
        setErrorMsg(res.error || 'Không đọc được mã QR CCCD từ ảnh này.');
      }
    } finally {
      setGalleryBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4">
      <div className="bg-surf rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden border border-bdr">
        <div className="flex items-center justify-between px-4 py-3 border-b border-bdr">
          <div className="flex items-center gap-2">
            <ScanLine size={16} className="text-pri2" />
            <span className="text-sm font-bold text-tx">Quét QR trên thẻ CCCD</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-act text-mu hover:text-tx cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
        <div className="relative bg-black aspect-video">
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-44 h-44 border-2 border-white/70 rounded-xl" />
          </div>
        </div>
        <div className="p-4 space-y-2.5">
          {status === 'starting' && (
            <p className="text-xs text-mu text-center flex items-center justify-center gap-1.5">
              <Loader2 size={12} className="animate-spin" /> Đang bật camera...
            </p>
          )}
          {status === 'scanning' && (
            <p className="text-xs text-mu text-center">Đưa mã QR trên thẻ CCCD vào khung hình để tự động điền thông tin.</p>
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
            className="w-full py-2.5 border border-bdr2 bg-page hover:bg-act text-tx rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {galleryBusy ? <Loader2 size={13} className="animate-spin text-pri2" /> : <ImagePlus size={13} className="text-pri2" />}
            <span>{galleryBusy ? 'Đang đọc mã QR từ ảnh...' : 'Chọn ảnh CCCD từ điện thoại'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AttendancePage() {
  const [sessionDate, setSessionDate] = useState<string>('');
  const [zoneKtx, setZoneKtx] = useState<string>('');
  const [zoneDay, setZoneDay] = useState<string>('');
  const [zonePhong, setZonePhong] = useState<string>('');
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);

  const [codeInput, setCodeInput] = useState('');
  const [hoVaTen, setHoVaTen] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupStatus, setLookupStatus] = useState<'idle' | 'found' | 'not_found'>('idle');
  const [matchedWorker, setMatchedWorker] = useState<WorkerInfo | null>(null);
  const [zoneMismatchWarning, setZoneMismatchWarning] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);

  const [pageState, setPageState] = useState<PageState>('form');
  const [errorMsg, setErrorMsg] = useState('');
  const [workerInfo, setWorkerInfo] = useState<WorkerInfo | null>(null);
  const [checkedInTime, setCheckedInTime] = useState('');
  const [alreadyCheckedInTime, setAlreadyCheckedInTime] = useState('');

  const supabaseRef = useRef(createClient());
  const supabase = supabaseRef.current;

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const dateParam = params.get('date') || getVNDateString();
      setSessionDate(dateParam);
      setZoneKtx(params.get('ktx') || '');
      setZoneDay(params.get('day') || '');
      setZonePhong(params.get('phong') || '');
      const prefillCode = (params.get('code') || '').trim() || loadSavedPortalCode();
      if (prefillCode) {
        setCodeInput(prefillCode);
      }
    }
  }, []);

  useEffect(() => {
    if (!sessionDate) return;
    const load = async () => {
      setSessionLoading(true);
      try {
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('lookup_attendance_session_public', {
          p_session_date: sessionDate,
          p_zone_ktx: zoneKtx,
          p_zone_day: zoneDay,
          p_zone_phong: zonePhong,
        });
        const isMissingRpc =
          rpcErr &&
          (rpcErr.code === 'PGRST202' ||
            rpcErr.code === '42883' ||
            String(rpcErr.message || '').toLowerCase().includes('could not find the function'));

        if (!rpcErr) {
          const first = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
          setSession(first ? (first as SessionInfo) : null);
          return;
        }

        if (isMissingRpc) {
          const { data, error } = await supabase
            .from('attendance_sessions')
            .select('id, session_date, is_active, zone_ktx, zone_day, zone_phong')
            .eq('session_date', sessionDate)
            .eq('zone_ktx', zoneKtx)
            .eq('zone_day', zoneDay)
            .eq('zone_phong', zonePhong)
            .maybeSingle();
          if (!error && data) setSession(data as SessionInfo);
          else setSession(null);
        } else {
          setSession(null);
        }
      } catch {
        setSession(null);
      } finally {
        setSessionLoading(false);
      }
    };
    load();
  }, [sessionDate, zoneKtx, zoneDay, zonePhong, supabase]);

  const zoneLabel = [
    zoneKtx,
    zoneDay ? formatDayDisplay(zoneDay) : '',
    zonePhong ? formatRoomDisplay(zonePhong) : '',
  ].filter(Boolean).join(' — ') || 'Toàn KTX';

  const lookupWorkerByCode = useCallback(
    async (rawCode: string, fallbackName = ''): Promise<WorkerInfo | null> => {
      const clean = rawCode.trim();
      if (clean.length < 2) {
        setMatchedWorker(null);
        setLookupStatus('idle');
        setZoneMismatchWarning(null);
        return null;
      }
      setLookupBusy(true);
      try {
        const { data: rpcRows, error: rpcErr } = await supabase.rpc('lookup_worker_qr', {
          p_code: clean,
        });
        let found: WorkerInfo | null = null;
        if (!rpcErr && Array.isArray(rpcRows) && rpcRows.length > 0) {
          const match = rpcRows[0];
          found = {
            ho_va_ten: match.ho_va_ten || fallbackName,
            ma_nv: match.ma_nv || clean,
            ktx: match.ktx || '',
            day: match.day || '',
            phong_so: match.phong_so || '',
            verified: true,
          };
        } else {
          const { data: worker } = await supabase
            .from('workers')
            .select('ho_va_ten, ma_nv, ktx, day, phong_so')
            .or(`ma_nv.eq.${clean},cccd.eq.${clean}`)
            .maybeSingle();
          if (worker) {
            found = {
              ho_va_ten: worker.ho_va_ten || fallbackName,
              ma_nv: worker.ma_nv || clean,
              ktx: worker.ktx || '',
              day: worker.day || '',
              phong_so: worker.phong_so || '',
              verified: true,
            };
          }
        }

        if (found) {
          setMatchedWorker(found);
          setLookupStatus('found');
          if (found.ho_va_ten) setHoVaTen(found.ho_va_ten);
          if (!isWorkerInSessionZone(found, session)) {
            const wLoc = [
              found.ktx,
              found.day ? formatDayDisplay(found.day) : '',
              found.phong_so ? formatRoomDisplay(found.phong_so) : '',
            ].filter(Boolean).join(' — ');
            setZoneMismatchWarning(
              `Bạn đang cư trú tại ${wLoc}, không thuộc khu vực phiên điểm danh (${zoneLabel}). Vui lòng quét đúng mã QR của dãy nhà bạn.`
            );
          } else {
            setZoneMismatchWarning(null);
          }
          return found;
        }

        setMatchedWorker(null);
        setLookupStatus('not_found');
        setZoneMismatchWarning(null);
        if (fallbackName && !hoVaTen.trim()) {
          setHoVaTen(fallbackName);
        }
        return null;
      } catch {
        setMatchedWorker(null);
        setLookupStatus('idle');
        setZoneMismatchWarning(null);
        return null;
      } finally {
        setLookupBusy(false);
      }
    },
    [supabase, session, zoneLabel, hoVaTen]
  );

  // Debounced auto-lookup as worker types Mã NV or CCCD
  useEffect(() => {
    const trimmed = codeInput.trim();
    if (trimmed.length < 3) {
      setMatchedWorker(null);
      setLookupStatus('idle');
      setZoneMismatchWarning(null);
      return;
    }
    const timer = setTimeout(() => {
      void lookupWorkerByCode(trimmed);
    }, 420);
    return () => clearTimeout(timer);
  }, [codeInput, lookupWorkerByCode]);

  const handleCccdScanned = useCallback(
    (cccd: string, fullName: string) => {
      setShowScanner(false);
      setCodeInput(cccd);
      if (fullName) setHoVaTen(fullName);
      void lookupWorkerByCode(cccd, fullName);
    },
    [lookupWorkerByCode]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = codeInput.trim();
    if (!trimmedCode || !hoVaTen.trim()) return;
    if (!session?.is_active) {
      setPageState('session_closed');
      return;
    }
    setPageState('submitting');
    try {
      const verified = matchedWorker || (await lookupWorkerByCode(trimmedCode, hoVaTen.trim()));
      const wInfo: WorkerInfo = verified || {
        ho_va_ten: hoVaTen.trim(),
        ma_nv: trimmedCode,
        ktx: '',
        day: '',
        phong_so: '',
        verified: false,
      };

      if (verified && !isWorkerInSessionZone(verified, session)) {
        const wLoc = [
          verified.ktx,
          verified.day ? formatDayDisplay(verified.day) : '',
          verified.phong_so ? formatRoomDisplay(verified.phong_so) : '',
        ].filter(Boolean).join(' — ');
        setErrorMsg(
          `Không thể điểm danh khác khu vực: bạn đang ở ${wLoc}, còn phiên này dành cho ${zoneLabel}.`
        );
        setPageState('error');
        return;
      }

      const finalMaNv = (wInfo.ma_nv || trimmedCode).trim();

      // Primary path: secure zero-PII SECURITY DEFINER RPC (works even with locked RLS)
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('submit_public_attendance_checkin', {
        p_session_id: session.id,
        p_ma_nv: finalMaNv,
        p_ho_va_ten: wInfo.ho_va_ten || hoVaTen.trim(),
        p_ktx: wInfo.ktx || '',
        p_day: wInfo.day || '',
        p_phong_so: wInfo.phong_so || '',
      });

      const isMissingRpc =
        rpcErr &&
        (rpcErr.code === 'PGRST202' ||
          rpcErr.code === '42883' ||
          String(rpcErr.message || '').toLowerCase().includes('could not find the function'));

      if (!rpcErr && rpcRes && typeof rpcRes === 'object') {
        const resObj = rpcRes as {
          ok?: boolean;
          already_checked_in?: boolean;
          checked_in_at?: string;
          error?: string;
        };
        if (!resObj.ok) {
          setErrorMsg(resObj.error || 'Không thể ghi nhận điểm danh.');
          setPageState('error');
          return;
        }
        const timeStr = new Date(resObj.checked_in_at || Date.now()).toLocaleTimeString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
        });
        setWorkerInfo(wInfo);
        if (resObj.already_checked_in) {
          setAlreadyCheckedInTime(timeStr);
          setPageState('already_checked_in');
        } else {
          setCheckedInTime(timeStr);
          setPageState('success');
        }
        return;
      }

      if (!isMissingRpc && rpcErr) {
        setErrorMsg(rpcErr.message || 'Không thể ghi nhận điểm danh.');
        setPageState('error');
        return;
      }

      // Legacy fallback before comprehensive DB migration is applied
      const { data: existingRecord } = await supabase
        .from('attendance_records')
        .select('id, checked_in_at, status')
        .eq('session_id', session.id)
        .eq('ma_nv', finalMaNv)
        .in('status', ['present', 'excused'])
        .maybeSingle();

      if (existingRecord) {
        setAlreadyCheckedInTime(
          new Date(existingRecord.checked_in_at).toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
          })
        );
        setWorkerInfo(wInfo);
        setPageState('already_checked_in');
        return;
      }

      const now = new Date().toISOString();
      const { error: upsertErr } = await supabase
        .from('attendance_records')
        .upsert(
          {
            session_id: session.id,
            session_date: session.session_date,
            ma_nv: finalMaNv,
            ho_va_ten: wInfo.ho_va_ten || hoVaTen.trim(),
            ktx: wInfo.ktx,
            day: wInfo.day,
            phong_so: wInfo.phong_so,
            status: 'present',
            checked_in_at: now,
          },
          { onConflict: 'session_id,ma_nv' }
        );
      if (upsertErr) {
        setErrorMsg(upsertErr.message);
        setPageState('error');
        return;
      }
      setWorkerInfo(wInfo);
      setCheckedInTime(
        new Date(now).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
      );
      setPageState('success');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Có lỗi xảy ra');
      setPageState('error');
    }
  };

  const resetForNext = () => {
    setPageState('form');
    setCodeInput('');
    setHoVaTen('');
    setMatchedWorker(null);
    setLookupStatus('idle');
    setZoneMismatchWarning(null);
    setErrorMsg('');
  };

  // ─── Loading ──────────────────────────────────────────────────────────────
  if (sessionLoading) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-4">
          <Loader2 size={40} className="animate-spin text-pri2" />
          <p className="text-base text-mu font-medium">Đang tải...</p>
        </div>
      </div>
    );
  }

  // ─── No session ───────────────────────────────────────────────────────────
  if (!sessionDate || !session) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-5">
        <div className="bg-surf border border-bdr rounded-3xl shadow-xl p-8 w-full max-w-sm text-center space-y-5">
          <div className="w-20 h-20 tint-wn rounded-full flex items-center justify-center mx-auto">
            <AlertCircle size={40} className="text-wn" />
          </div>
          <h2 className="text-xl font-bold text-tx">Chưa có phiên điểm danh</h2>
          <p className="text-base text-mu leading-relaxed">
            Phiên điểm danh ngày <strong>{sessionDate}</strong>
            {zoneLabel !== 'Toàn KTX' && <> ({zoneLabel})</>} chưa được mở.
          </p>
          <p className="text-sm text-mu">Vui lòng liên hệ ban quản lý.</p>
        </div>
      </div>
    );
  }

  // ─── Session closed ───────────────────────────────────────────────────────
  if (!session.is_active || pageState === 'session_closed') {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-5">
        <div className="bg-surf border border-bdr rounded-3xl shadow-xl p-8 w-full max-w-sm text-center space-y-5">
          <div className="w-20 h-20 bg-act rounded-full flex items-center justify-center mx-auto">
            <QrCode size={40} className="text-mu" />
          </div>
          <h2 className="text-xl font-bold text-tx">Phiên điểm danh đã đóng</h2>
          <p className="text-base text-mu leading-relaxed">
            Phiên ngày <strong>{session.session_date}</strong> ({zoneLabel}) đã kết thúc.
          </p>
          <p className="text-sm text-mu">Liên hệ ban quản lý nếu cần hỗ trợ.</p>
        </div>
      </div>
    );
  }

  // ─── Error ────────────────────────────────────────────────────────────────
  if (pageState === 'error') {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-5">
        <div className="bg-surf border border-bdr rounded-3xl shadow-xl p-8 w-full max-w-sm text-center space-y-5">
          <div className="w-20 h-20 bg-dgrbg rounded-full flex items-center justify-center mx-auto">
            <AlertCircle size={40} className="text-dgr" />
          </div>
          <h2 className="text-2xl font-bold text-tx">Không thể điểm danh</h2>
          <p className="text-sm sm:text-base text-mu leading-relaxed">{errorMsg || 'Vui lòng thử lại.'}</p>
          <button
            type="button"
            onClick={() => setPageState('form')}
            className="w-full py-4 bg-dgr text-white rounded-2xl text-base font-semibold hover:opacity-90 active:scale-95 transition-all cursor-pointer"
          >
            Quay lại kiểm tra
          </button>
        </div>
      </div>
    );
  }

  // ─── Success ──────────────────────────────────────────────────────────────
  if (pageState === 'success' && workerInfo) {
    const workerRoomDisplay = [
      workerInfo.ktx,
      workerInfo.day ? formatDayDisplay(workerInfo.day) : '',
      workerInfo.phong_so ? formatRoomDisplay(workerInfo.phong_so) : '',
    ]
      .filter(Boolean)
      .join(' — ');

    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-5">
        <div className="bg-surf border border-bdr rounded-3xl shadow-2xl p-8 w-full max-w-sm text-center space-y-6">
          <div className="w-24 h-24 bg-okbg rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 size={52} className="text-ok" />
          </div>
          <div>
            <h2 className="text-3xl font-bold text-tx">Điểm danh thành công!</h2>
            <p className="text-base text-mu mt-1">Ngày {session.session_date}</p>
          </div>
          <div className="bg-okbg border border-bdr2 rounded-2xl p-5 text-left space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-surf rounded-full flex items-center justify-center flex-shrink-0">
                <User size={18} className="text-ok" />
              </div>
              <div>
                <p className="text-xs text-mu font-medium uppercase tracking-wide">Họ và tên</p>
                <p className="text-lg font-bold text-tx mt-0.5">{workerInfo.ho_va_ten}</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-surf rounded-full flex items-center justify-center flex-shrink-0">
                <Hash size={18} className="text-ok" />
              </div>
              <div>
                <p className="text-xs text-mu font-medium uppercase tracking-wide">Mã nhân viên</p>
                <p className="text-lg font-bold text-tx font-mono mt-0.5">{workerInfo.ma_nv}</p>
              </div>
            </div>
            {workerRoomDisplay && (
              <div className="flex items-start gap-3 pt-3 border-t border-bdr2">
                <div className="w-10 h-10 bg-surf rounded-full flex items-center justify-center flex-shrink-0">
                  <MapPin size={18} className="text-ok" />
                </div>
                <div>
                  <p className="text-xs text-mu font-medium uppercase tracking-wide">Thông tin phòng</p>
                  <p className="text-base font-semibold text-tx mt-0.5">{workerRoomDisplay}</p>
                </div>
              </div>
            )}
          </div>
          <div className="bg-ok2 text-ok2-fg rounded-2xl px-5 py-4">
            <p className="text-lg font-bold">✓ Đã ghi nhận lúc {checkedInTime}</p>
          </div>
          <button
            type="button"
            onClick={resetForNext}
            className="w-full py-4 border-2 border-pri2 text-lnk rounded-2xl text-base font-semibold hover:bg-act active:scale-95 transition-all cursor-pointer"
          >
            Điểm danh người khác
          </button>
        </div>
      </div>
    );
  }

  // ─── Already checked in ───────────────────────────────────────────────────
  if (pageState === 'already_checked_in' && workerInfo) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-5">
        <div className="bg-surf border border-bdr rounded-3xl shadow-xl p-8 w-full max-w-sm text-center space-y-5">
          <div className="w-20 h-20 tint-wn rounded-full flex items-center justify-center mx-auto">
            <AlertCircle size={40} className="text-wn" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-tx">Đã điểm danh rồi!</h2>
            <p className="text-base text-ic mt-1">Ngày {session?.session_date}</p>
          </div>
          <div className="tint-wn border border-wn rounded-2xl p-5 text-left space-y-3">
            <div>
              <p className="text-xs text-ic font-medium uppercase tracking-wide">Họ và tên</p>
              <p className="text-lg font-bold text-tx mt-0.5">{workerInfo.ho_va_ten}</p>
            </div>
            <div>
              <p className="text-xs text-ic font-medium uppercase tracking-wide">Mã nhân viên</p>
              <p className="text-base font-bold text-tx font-mono mt-0.5">{workerInfo.ma_nv}</p>
            </div>
            <div className="pt-3 border-t border-wn">
              <p className="text-sm text-wn font-semibold">
                ⚠ Bạn đã được ghi nhận điểm danh lúc <strong>{alreadyCheckedInTime}</strong> hôm nay.
              </p>
              <p className="text-xs text-ic mt-1">Không thể điểm danh lại trong cùng một phiên.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={resetForNext}
            className="w-full py-4 border-2 border-wn text-wn rounded-2xl text-base font-semibold hover:tint-wn active:scale-95 transition-all cursor-pointer"
          >
            Điểm danh người khác
          </button>
        </div>
      </div>
    );
  }

  // ─── Form ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-page flex items-center justify-center p-4">
      {showScanner && (
        <AttendanceCCCDScanner
          onDetected={handleCccdScanned}
          onClose={() => setShowScanner(false)}
        />
      )}
      <div className="bg-surf border border-bdr rounded-3xl shadow-2xl w-full max-w-sm overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-7 text-center text-white">
          <div className="w-16 h-16 bg-white/15 rounded-full flex items-center justify-center mx-auto mb-3">
            <QrCode size={34} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold">Điểm Danh KTX</h1>
          <p className="text-blue-100 mt-1 text-sm">Ngày {sessionDate}</p>
          {(zoneKtx || zoneDay || zonePhong) && (
            <div className="inline-flex items-center gap-1.5 mt-2 px-3 py-1 bg-white/15 rounded-full text-xs font-semibold">
              <MapPin size={13} />
              {zoneLabel}
            </div>
          )}
          <div className="inline-flex items-center gap-2 mt-2.5 px-3.5 py-1.5 bg-white/15 rounded-full text-xs font-semibold">
            <div className="w-2 h-2 bg-emerald-300 rounded-full animate-pulse" />
            Phiên đang mở
          </div>
        </div>

        {/* Form body */}
        <div className="px-6 py-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Code input (Mã NV or CCCD) + QR CCCD scanner */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-sm font-semibold text-mu">
                  Mã nhân viên hoặc số CCCD <span className="text-dgr">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-bdg hover:bg-act text-lnk text-xs font-semibold border border-bdr2 cursor-pointer"
                >
                  <ScanLine size={12} />
                  Quét CCCD
                </button>
              </div>
              <div className="relative">
                <input
                  type="text"
                  value={codeInput}
                  onChange={e => setCodeInput(e.target.value)}
                  placeholder="Nhập Mã NV hoặc 12 số CCCD"
                  required
                  autoComplete="off"
                  inputMode="text"
                  className="w-full px-4 py-3.5 pr-11 bg-act border-2 border-bdr text-tx rounded-2xl text-base font-mono focus:outline-none focus:border-pri2 focus:ring-4 focus:ring-pri2/20 transition-all placeholder:text-mu"
                />
                <button
                  type="button"
                  onClick={() => void lookupWorkerByCode(codeInput)}
                  title="Tra cứu nhanh"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-mu hover:text-lnk cursor-pointer"
                >
                  {lookupBusy ? <Loader2 size={18} className="animate-spin text-lnk" /> : <Search size={18} />}
                </button>
              </div>
            </div>

            {/* Verified worker card */}
            {matchedWorker && (
              <div className="rounded-2xl bg-okbg border border-ok2/35 p-3.5 space-y-1 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-ok">
                  <ShieldCheck size={14} />
                  <span>Đã khớp hồ sơ cư trú</span>
                </div>
                <p className="text-sm font-bold text-tx">{matchedWorker.ho_va_ten}</p>
                <p className="text-mu">
                  Mã NV: <strong className="font-mono text-tx">{matchedWorker.ma_nv}</strong>
                  {(matchedWorker.ktx || matchedWorker.day || matchedWorker.phong_so) && (
                    <>
                      {' · '}
                      <strong className="text-tx">
                        {[
                          matchedWorker.ktx,
                          matchedWorker.day ? formatDayDisplay(matchedWorker.day) : '',
                          matchedWorker.phong_so ? formatRoomDisplay(matchedWorker.phong_so) : '',
                        ]
                          .filter(Boolean)
                          .join(' — ')}
                      </strong>
                    </>
                  )}
                </p>
              </div>
            )}

            {/* Zone mismatch warning */}
            {zoneMismatchWarning && (
              <div className="rounded-2xl bg-dgrbg border border-dgr/40 p-3.5 text-xs text-dgr font-medium flex items-start gap-2">
                <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                <span>{zoneMismatchWarning}</span>
              </div>
            )}

            {/* Not found gentle notice */}
            {lookupStatus === 'not_found' && !matchedWorker && (
              <div className="rounded-2xl tint-wn border border-wn/35 p-3 text-xs text-wn">
                Chưa tìm thấy mã này trong danh sách cư trú hiện tại. Vui lòng kiểm tra lại Mã NV / số CCCD hoặc điền đầy đủ Họ và tên bên dưới nếu bạn là nhân sự mới.
              </div>
            )}

            {/* Full name input (auto-filled when matched) */}
            <div>
              <label className="block text-sm font-semibold text-mu mb-1.5">
                Họ và tên <span className="text-dgr">*</span>
              </label>
              <input
                type="text"
                value={hoVaTen}
                onChange={e => setHoVaTen(e.target.value)}
                placeholder="Tự động điền khi khớp mã hoặc nhập tay"
                required
                autoComplete="name"
                className="w-full px-4 py-3.5 bg-act border-2 border-bdr text-tx rounded-2xl text-base focus:outline-none focus:border-pri2 focus:ring-4 focus:ring-pri2/20 transition-all placeholder:text-mu"
              />
            </div>

            <button
              type="submit"
              disabled={
                pageState === 'submitting' ||
                !hoVaTen.trim() ||
                !codeInput.trim() ||
                Boolean(zoneMismatchWarning)
              }
              className="w-full py-4 bg-pri hover:bg-pri2 text-white rounded-2xl text-base font-bold disabled:opacity-50 active:scale-95 transition-all flex items-center justify-center gap-2.5 shadow-lg mt-2 cursor-pointer"
            >
              {pageState === 'submitting' ? (
                <>
                  <Loader2 size={20} className="animate-spin" /> Đang xử lý...
                </>
              ) : (
                <>
                  <CheckCircle2 size={20} /> Xác nhận điểm danh
                </>
              )}
            </button>
          </form>
          <p className="text-center text-xs text-mu mt-4">
            Hệ thống KTX Phước Vĩnh Tây — Điểm danh tự động
          </p>
        </div>
      </div>
    </div>
  );
}
