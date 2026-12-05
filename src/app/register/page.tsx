'use client';
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useKtxStructure, normalizeKtxLabel, normalizeDayLabel } from '@/lib/ktxStructure';
import {
  fetchWorkerHierarchy,
  fetchRoomBedAvailability,
  naturalCompare,
  RoomBedAvailability,
  WorkerRef,
} from '@/lib/workerHierarchy';
import { CheckCircle2, AlertCircle, Loader2, User, X, QrCode, Home, ScanLine, CheckCircle, AlertTriangle, ImagePlus } from 'lucide-react';
import { checkBlacklistPublic } from '@/lib/disciplineService';
import { extractRoomNumber, formatRoomDisplay } from '@/lib/facilityCapacity';
import { decodeQrTextFromCanvas, decodeCCCDFromImageFile, parseVietnameseCCCDQR, type DecodedCCCDData } from '@/lib/cccdQrDecoder';
import {
  VN_ETHNIC_GROUPS,
  VN_NATIONALITIES,
  CCCD_ISSUING_AUTHORITIES,
  OCCUPATION_SUGGESTIONS,
  suggestCccdExpiryDate,
  suggestCccdIssuingAuthority,
  isMissingColumnError,
} from '@/lib/cccdHelpers';

interface RegistrationForm {
  ma_nv: string;
  ho_va_ten: string;
  gioi_tinh: string;
  ngay_sinh: string;
  so_dien_thoai: string;
  so_cccd: string;
  cmnd_cu: string;
  cccd_ngay_cap: string;
  cccd_ngay_het_han: string;
  cccd_noi_cap: string;
  dan_toc: string;
  quoc_tich: string;
  nghe_nghiep: string;
  ho_khau_tinh: string;
  ktx: string;
  tieu_doan: string;
  day: string;
  phong_so: string;
  giuong: string;
  don_vi: string;
  ngay_vao_ktx: string;
  ngay_du_kien_ra: string;
  to_truong: string;
  sdt_to_truong: string;
  ghi_chu: string;
}

const INITIAL_FORM: RegistrationForm = {
  ma_nv: '', ho_va_ten: '', gioi_tinh: '', ngay_sinh: '',
  so_dien_thoai: '', so_cccd: '', cmnd_cu: '',
  cccd_ngay_cap: '', cccd_ngay_het_han: '', cccd_noi_cap: '',
  dan_toc: 'Kinh', quoc_tich: 'Việt Nam', nghe_nghiep: 'Công nhân xây dựng',
  ho_khau_tinh: '',
  ktx: '', tieu_doan: '', day: '', phong_so: '', giuong: '', don_vi: '',
  ngay_vao_ktx: '', ngay_du_kien_ra: '',
  to_truong: '', sdt_to_truong: '',
  ghi_chu: '',
};

const PROVINCES = [
  'An Giang', 'Bà Rịa - Vũng Tàu', 'Bắc Giang', 'Bắc Kạn', 'Bạc Liêu',
  'Bắc Ninh', 'Bến Tre', 'Bình Định', 'Bình Dương', 'Bình Phước',
  'Bình Thuận', 'Cà Mau', 'Cần Thơ', 'Cao Bằng', 'Đà Nẵng',
  'Đắk Lắk', 'Đắk Nông', 'Điện Biên', 'Đồng Nai', 'Đồng Tháp',
  'Gia Lai', 'Hà Giang', 'Hà Nam', 'Hà Nội', 'Hà Tĩnh',
  'Hải Dương', 'Hải Phòng', 'Hậu Giang', 'Hòa Bình', 'Hưng Yên',
  'Khánh Hòa', 'Kiên Giang', 'Kon Tum', 'Lai Châu', 'Lâm Đồng',
  'Lạng Sơn', 'Lào Cai', 'Long An', 'Nam Định', 'Nghệ An',
  'Ninh Bình', 'Ninh Thuận', 'Phú Thọ', 'Phú Yên', 'Quảng Bình',
  'Quảng Nam', 'Quảng Ngãi', 'Quảng Ninh', 'Quảng Trị', 'Sóc Trăng',
  'Sơn La', 'Tây Ninh', 'Thái Bình', 'Thái Nguyên', 'Thanh Hóa',
  'Thừa Thiên Huế', 'Tiền Giang', 'TP Hồ Chí Minh', 'Trà Vinh', 'Tuyên Quang',
  'Vĩnh Long', 'Vĩnh Phúc', 'Yên Bái',
];

const RECENT_REG_STORAGE_KEY = 'ktx_recent_reg_cccd_v1';
const RECENT_REG_TTL_MS = 12 * 60 * 60 * 1000;

function hasLocalRecentRegistration(cccd: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const clean = cccd.replace(/\s+/g, '');
    if (!clean) return false;
    const raw = window.localStorage.getItem(RECENT_REG_STORAGE_KEY);
    if (!raw) return false;
    const map = JSON.parse(raw) as Record<string, number>;
    const ts = map[clean];
    return typeof ts === 'number' && Date.now() - ts < RECENT_REG_TTL_MS;
  } catch {
    return false;
  }
}

function recordLocalRecentRegistration(cccd: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = cccd.replace(/\s+/g, '');
    if (!clean) return;
    const raw = window.localStorage.getItem(RECENT_REG_STORAGE_KEY);
    const map: Record<string, number> = raw ? JSON.parse(raw) : {};
    const now = Date.now();
    Object.keys(map).forEach(k => {
      if (now - map[k] >= RECENT_REG_TTL_MS) delete map[k];
    });
    map[clean] = now;
    window.localStorage.setItem(RECENT_REG_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

type CCCDData = DecodedCCCDData;

/** QR Scanner for register page */
function CCCDQRScanner({ onScanned, onClose }: {
  onScanned: (data: CCCDData | null) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const lastDecodeAtRef = useRef<number>(0);
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState('');
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [galleryError, setGalleryError] = useState('');

  useEffect(() => {
    let active = true;
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        if (!active) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setStatus('scanning');
          scanLoop();
        }
      } catch (e: any) {
        setStatus('error');
        setErrorMsg(e?.message || 'Không thể truy cập camera');
      }
    }

    async function scanLoop() {
      if (!active || !videoRef.current || !canvasRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const now = performance.now();

      if (video.readyState === video.HAVE_ENOUGH_DATA && now - lastDecodeAtRef.current >= 120) {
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
            if (parsed) {
              onScanned(parsed);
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
  }, [onScanned]);

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setGalleryError('');
    setGalleryBusy(true);
    try {
      const res = await decodeCCCDFromImageFile(file);
      if (res.data) {
        onScanned(res.data);
      } else {
        setGalleryError(res.error || 'Không đọc được mã QR từ ảnh này.');
      }
    } finally {
      setGalleryBusy(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4" suppressHydrationWarning>
      <div className="bg-surf rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden sheet-enter-bottom" suppressHydrationWarning>
        <div className="flex items-center justify-between px-4 py-3 border-b border-bdr" suppressHydrationWarning>
          <div className="flex items-center gap-2" suppressHydrationWarning>
            <ScanLine size={16} className="text-pri2" />
            <span className="text-sm font-semibold text-tx">Quét QR mặt sau CCCD</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-act transition-colors"
            suppressHydrationWarning
          >
            <X size={16} />
          </button>
        </div>
        <div className="relative bg-black aspect-video" suppressHydrationWarning>
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none" suppressHydrationWarning>
            <div className="w-48 h-48 border-2 border-white/70 rounded-xl relative" suppressHydrationWarning>
              <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-pri2 rounded-tl-lg" />
              <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-pri2 rounded-tr-lg" />
              <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-pri2 rounded-bl-lg" />
              <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-pri2 rounded-br-lg" />
            </div>
          </div>
        </div>
        <div className="px-4 py-3 space-y-2" suppressHydrationWarning>
          {status === 'starting' && <p className="text-xs text-mu flex items-center justify-center gap-1.5"><Loader2 size={12} className="animate-spin" />Đang khởi động camera...</p>}
          {status === 'scanning' && <p className="text-xs text-mu text-center">Hướng camera vào mã QR CCCD (hỗ trợ cả iPhone &amp; Android)</p>}
          {status === 'error' && <p className="text-xs text-dgr text-center">{errorMsg || 'Không thể truy cập camera. Hãy chọn ảnh CCCD bên dưới.'}</p>}
          {galleryError && <p className="text-xs text-dgr text-center font-medium">{galleryError}</p>}

          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleGalleryUpload}
            className="hidden"
          />
          <button
            type="button"
            disabled={galleryBusy}
            onClick={() => galleryInputRef.current?.click()}
            className="w-full py-2 border border-bdr2 bg-surf hover:bg-act text-tx rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            suppressHydrationWarning
          >
            {galleryBusy ? <Loader2 size={13} className="animate-spin text-pri2" /> : <ImagePlus size={13} className="text-pri2" />}
            <span>{galleryBusy ? 'Đang giải mã QR từ ảnh...' : 'Chọn ảnh CCCD từ điện thoại'}</span>
          </button>

          <p className="text-[11px] text-mu text-center pt-0.5">
            Nếu mã QR trên thẻ CCCD bị mờ, bạn có thể đóng khung quét để nhập tay nhanh bên dưới.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Unified CCCD Scanner for register page */
function CCCDScanner({ onScanned, onClose }: {
  onScanned: (data: CCCDData | null) => void;
  onClose: () => void;
}) {
  return <CCCDQRScanner onScanned={onScanned} onClose={onClose} />;
}

const inputCls = 'w-full px-3 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30';
const labelCls = 'text-xs text-muted-foreground mb-1 block';
const sectionTitleCls = 'text-sm font-semibold text-foreground flex items-center gap-2 pt-1';

export default function RegisterPage() {
  const { ktxGroups, ktxNames } = useKtxStructure();
  const [isMounted, setIsMounted] = useState(false);
  const [form, setForm] = useState<RegistrationForm>(INITIAL_FORM);
  const [unitOptions, setUnitOptions] = useState<string[]>([
    'XD', 'ME', 'Vin Alpha', 'Trắc đạc', 'DVVS', 'QC', 'Ép cọc', 'QLVTTB', 'Lái xe', 'Tuyển dụng'
  ]);
  const [isCustomUnit, setIsCustomUnit] = useState(false);
  const [customUnit, setCustomUnit] = useState('');

  // Cascading & Fallback states for KTX, Dãy, Phòng
  const [isCustomKtx, setIsCustomKtx] = useState(false);
  const [customKtx, setCustomKtx] = useState('');
  const [isCustomDay, setIsCustomDay] = useState(false);
  const [customDay, setCustomDay] = useState('');
  const [isCustomPhong, setIsCustomPhong] = useState(false);
  const [customPhong, setCustomPhong] = useState('');
  const [hierarchy, setHierarchy] = useState<{
    units: string[];
    ktxList: string[];
    daysByKtx: Record<string, string[]>;
    roomsByKtxDay: Record<string, string[]>;
    roomCapacities: Record<string, number>;
    workers: WorkerRef[];
  }>({
    units: ['XD', 'ME', 'Vin Alpha', 'Trắc đạc', 'DVVS', 'QC', 'Ép cọc', 'QLVTTB', 'Lái xe', 'Tuyển dụng'],
    ktxList: [],
    daysByKtx: {},
    roomsByKtxDay: {},
    roomCapacities: {},
    workers: [],
  });
  const [bedAvail, setBedAvail] = useState<RoomBedAvailability | null>(null);
  const [loadingBeds, setLoadingBeds] = useState(false);

  const [showScanner, setShowScanner] = useState(false);
  const [scanSuccess, setScanSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();

  useEffect(() => {
    setIsMounted(true);
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const prefillKtx = normalizeKtxLabel((params.get('ktx') || '').trim());
        const prefillDay = normalizeDayLabel((params.get('day') || '').trim());
        const rawPhong = (params.get('phong') || params.get('room') || '').trim();
        const prefillPhong = rawPhong ? (extractRoomNumber(rawPhong) || rawPhong) : '';
        if (prefillKtx || prefillDay || prefillPhong) {
          setForm(prev => ({
            ...prev,
            ...(prefillKtx ? { ktx: prefillKtx } : {}),
            ...(prefillDay ? { day: prefillDay } : {}),
            ...(prefillPhong ? { phong_so: prefillPhong } : {}),
          }));
        }
      } catch {
        // ignore malformed query params
      }
    }
    let active = true;
    fetchWorkerHierarchy(true).then(data => {
      if (!active) return;
      if (data) {
        setHierarchy({
          units: data.units?.length ? data.units : ['XD', 'ME', 'Vin Alpha', 'Trắc đạc', 'DVVS', 'QC', 'Ép cọc', 'QLVTTB', 'Lái xe', 'Tuyển dụng'],
          ktxList: data.ktxList || [],
          daysByKtx: data.daysByKtx || {},
          roomsByKtxDay: data.roomsByKtxDay || {},
          roomCapacities: data.roomCapacities || {},
          workers: data.workers || [],
        });
        if (data.units?.length) {
          setUnitOptions(data.units);
        }
      }
    }).catch(err => {
      console.warn('Failed to fetch worker hierarchy:', err);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const k = (form.ktx || '').trim();
    const d = (form.day || '').trim();
    const p = (form.phong_so || '').trim();
    if (!k || !d || !p) {
      setBedAvail(null);
      return;
    }
    let active = true;
    setLoadingBeds(true);
    fetchRoomBedAvailability(k, d, p, hierarchy)
      .then(res => { if (active) setBedAvail(res); })
      .catch(() => { if (active) setBedAvail(null); })
      .finally(() => { if (active) setLoadingBeds(false); });
    return () => { active = false; };
  }, [form.ktx, form.day, form.phong_so, hierarchy]);

  // Cascading lists - merge real worker residency hierarchy + facilities structure
  const availableKtxList = useMemo(() => {
    const set = new Set<string>();
    (hierarchy.ktxList || []).forEach(k => { if (k?.trim()) set.add(k.trim()); });
    (ktxNames || []).forEach(k => { if (k?.trim()) set.add(k.trim()); });
    if (form.ktx?.trim() && !isCustomKtx) set.add(form.ktx.trim());
    return Array.from(set).sort(naturalCompare);
  }, [hierarchy.ktxList, ktxNames, form.ktx, isCustomKtx]);

  const availableDayList = useMemo(() => {
    const currentKtx = (form.ktx || '').trim();
    if (!currentKtx) return [];

    const set = new Set<string>();
    const daysFromHierarchy = hierarchy.daysByKtx[currentKtx] || [];
    daysFromHierarchy.forEach(d => { if (d?.trim()) set.add(d.trim()); });

    // Chỉ fallback sang cấu trúc KTX khi dữ liệu hierarchy chưa có dãy khả dụng (tránh hiện dãy toàn phòng 0 giường)
    if (set.size === 0) {
      const group = (ktxGroups || []).find(g => g.ktx.trim().toLowerCase() === currentKtx.toLowerCase());
      if (group?.days) {
        group.days.forEach(d => { if (d?.trim()) set.add(d.trim()); });
      }
    }
    if (form.day?.trim() && !isCustomDay) set.add(form.day.trim());

    return Array.from(set).sort(naturalCompare);
  }, [form.ktx, form.day, isCustomDay, hierarchy.daysByKtx, ktxGroups]);

  const availableRoomList = useMemo(() => {
    const currentKtx = (form.ktx || '').trim();
    const currentDay = (form.day || '').trim();
    if (!currentKtx || !currentDay) return [];

    const kdKey = `${currentKtx}__${currentDay}`;
    const rooms = hierarchy.roomsByKtxDay[kdKey] || [];
    const set = new Set(rooms.filter(Boolean));
    if (form.phong_so?.trim() && !isCustomPhong) set.add(form.phong_so.trim());
    return Array.from(set).sort(naturalCompare);
  }, [form.ktx, form.day, form.phong_so, isCustomPhong, hierarchy.roomsByKtxDay]);

  const handleField = (k: keyof RegistrationForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setForm(f => ({ ...f, [k]: e.target.value }));
  };

  // Handlers for KTX, Day, Room with Cascading & Fallback
  const handleKtxSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === '__other__') {
      setIsCustomKtx(true);
      setForm(f => ({ ...f, ktx: customKtx, day: '', phong_so: '' }));
      setIsCustomDay(false);
      setCustomDay('');
      setIsCustomPhong(false);
      setCustomPhong('');
    } else {
      setIsCustomKtx(false);
      setCustomKtx('');
      setForm(f => ({ ...f, ktx: val, day: '', phong_so: '' }));
      setIsCustomDay(false);
      setCustomDay('');
      setIsCustomPhong(false);
      setCustomPhong('');
    }
  };

  const handleCustomKtxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setCustomKtx(val);
    setForm(f => ({ ...f, ktx: val }));
  };

  const handleDaySelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === '__other__') {
      setIsCustomDay(true);
      setForm(f => ({ ...f, day: customDay }));
    } else {
      setIsCustomDay(false);
      setForm(f => ({ ...f, day: val, phong_so: '' }));
      setIsCustomPhong(false);
      setCustomPhong('');
    }
  };

  const handleCustomDayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setCustomDay(val);
    setForm(f => ({ ...f, day: val }));
  };

  const handlePhongSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === '__other__') {
      setIsCustomPhong(true);
      setForm(f => ({ ...f, phong_so: customPhong }));
    } else {
      setIsCustomPhong(false);
      setForm(f => ({ ...f, phong_so: val }));
    }
  };

  const handleCustomPhongChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setCustomPhong(val);
    setForm(f => ({ ...f, phong_so: val }));
  };

  const handleUnitSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    if (val === '__other__') {
      setIsCustomUnit(true);
      setForm(f => ({ ...f, don_vi: customUnit }));
    } else {
      setIsCustomUnit(false);
      setForm(f => ({ ...f, don_vi: val }));
    }
  };

  const handleCustomUnitChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setCustomUnit(val);
    setForm(f => ({ ...f, don_vi: val }));
  };

  const handleScanned = useCallback((parsed: CCCDData | null) => {
    setShowScanner(false);
    if (parsed) {
      setForm(f => ({
        ...f,
        so_cccd: parsed.cccd || f.so_cccd,
        cmnd_cu: parsed.cmndCu || f.cmnd_cu,
        ho_va_ten: parsed.hoVaTen || f.ho_va_ten,
        ngay_sinh: parsed.ngaySinh || f.ngay_sinh,
        gioi_tinh: parsed.gioiTinh || f.gioi_tinh,
        ho_khau_tinh: parsed.hoKhauTinh || f.ho_khau_tinh,
        cccd_ngay_cap: parsed.cccdNgayCap || f.cccd_ngay_cap,
        cccd_ngay_het_han: parsed.cccdNgayHetHan || f.cccd_ngay_het_han,
        cccd_noi_cap: parsed.cccdNoiCap || f.cccd_noi_cap,
      }));
      setScanSuccess(true);
      setTimeout(() => setScanSuccess(false), 3000);

      // Immediate public blacklist verification upon scanning CCCD
      if (parsed.cccd && parsed.cccd.trim().length >= 8) {
        void checkBlacklistPublic(parsed.cccd.trim())
          .then(res => {
            if (res.isBanned) {
              const reasonDetail = res.reason ? ` Lý do: ${res.reason}.` : '';
              setError(
                `Số CCCD vừa quét hiện nằm trong Danh sách hạn chế nhập trú của KTX Phước Vĩnh Tây.${reasonDetail} Vui lòng liên hệ trực tiếp Ban Quản Lý KTX.`
              );
            }
          })
          .catch(() => {});
      }
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Required field validation
    const missing: string[] = [];
    if (!form.ngay_sinh.trim()) missing.push('Ngày sinh');
    if (!form.gioi_tinh.trim()) missing.push('Giới tính');
    if (!form.ho_khau_tinh.trim()) missing.push('Địa chỉ thường trú / Hộ khẩu');
    if (!form.ktx.trim()) missing.push('Khu KTX');
    if (!form.day.trim()) missing.push('Dãy nhà');
    if (!form.phong_so.trim()) missing.push('Phòng số');
    if (!form.ho_va_ten.trim()) missing.push('Họ và tên');
    if (!form.so_cccd.trim()) missing.push('Số CCCD');
    if (!form.so_dien_thoai.trim()) missing.push('Số điện thoại');
    if (missing.length > 0) {
      setError(`Vui lòng điền đầy đủ các trường bắt buộc: ${missing.join(', ')}.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const cleanCccd = form.so_cccd.trim().replace(/\s+/g, '');

      // 1. Blacklist Guard (SECURITY DEFINER RPC — returns only ban status & reason, zero PII)
      const banCheck = await checkBlacklistPublic(cleanCccd);
      if (banCheck.isBanned) {
        const reasonDetail = banCheck.reason ? ` Lý do: ${banCheck.reason}.` : '';
        setError(
          `Số CCCD này hiện nằm trong Danh sách hạn chế nhập trú của KTX Phước Vĩnh Tây.${reasonDetail} Vui lòng liên hệ trực tiếp Ban Quản Lý KTX để được giải quyết.`
        );
        setSubmitting(false);
        return;
      }

      // 2. Duplicate Active Resident Guard (via existing SECURITY DEFINER RPC lookup_worker_qr)
      try {
        const { data: existingResidents, error: residentErr } = await supabase.rpc('lookup_worker_qr', {
          p_code: cleanCccd,
        });
        if (!residentErr && Array.isArray(existingResidents) && existingResidents.length > 0) {
          const r = existingResidents[0];
          const loc = [
            r.ktx,
            r.day,
            r.phong_so ? formatRoomDisplay(r.phong_so) : '',
          ].filter(Boolean).join(' · ');
          setError(
            `Số CCCD ${cleanCccd} hiện đã có trong danh sách đang cư trú tại KTX${loc ? ` (${loc})` : ''}. Nếu bạn cần đổi phòng hoặc cập nhật thông tin, vui lòng liên hệ trực tiếp Ban Quản Lý.`
          );
          setSubmitting(false);
          return;
        }
      } catch {
        // non-blocking fallback
      }

      // 3. Duplicate Pending Registration Guard (DB RPC + local browser safeguard)
      let checkedRemotePending = false;
      try {
        const { data: pendingData, error: pendingErr } = await supabase.rpc(
          'check_pending_registration_public',
          { p_cccd: cleanCccd }
        );
        if (!pendingErr && pendingData && typeof pendingData === 'object') {
          checkedRemotePending = true;
          const payload = pendingData as {
            has_pending?: boolean;
            ktx?: string;
            day?: string;
            phong_so?: string;
          };
          if (payload.has_pending) {
            const loc = [
              payload.ktx,
              payload.day,
              payload.phong_so ? formatRoomDisplay(payload.phong_so) : '',
            ].filter(Boolean).join(' · ');
            setError(
              `Số CCCD ${cleanCccd} đã có hồ sơ đăng ký đang chờ xét duyệt${loc ? ` (${loc})` : ''}. Vui lòng chờ Ban Quản Lý phê duyệt, không cần gửi lại.`
            );
            setSubmitting(false);
            return;
          }
        }
      } catch {
        // fallback to local check below
      }

      if (!checkedRemotePending && hasLocalRecentRegistration(cleanCccd)) {
        setError(
          `Hồ sơ với số CCCD ${cleanCccd} vừa được gửi từ thiết bị này và đang chờ Ban Quản Lý xét duyệt. Vui lòng không gửi trùng lặp.`
        );
        setSubmitting(false);
        return;
      }

      const basePayload = {
        ma_nv: form.ma_nv.trim(),
        ho_va_ten: form.ho_va_ten.trim(),
        so_cccd: cleanCccd,
        so_dien_thoai: form.so_dien_thoai.trim(),
        gioi_tinh: form.gioi_tinh.trim(),
        ngay_sinh: form.ngay_sinh.trim(),
        ho_khau_tinh: form.ho_khau_tinh.trim(),
        que_quan: form.ho_khau_tinh.trim(),
        don_vi: form.don_vi.trim(),
        tieu_doan: form.tieu_doan.trim(),
        to_truong: form.to_truong.trim(),
        sdt_to_truong: form.sdt_to_truong.trim(),
        ktx: form.ktx.trim(),
        day: form.day.trim(),
        phong_so: form.phong_so.trim(),
        giuong: form.giuong.trim(),
        ngay_vao_ktx: form.ngay_vao_ktx.trim(),
        ghi_chu: form.ghi_chu.trim(),
        status: 'pending',
      };

      const extendedPayload = {
        ...basePayload,
        cmnd_cu: form.cmnd_cu.trim(),
        cccd_ngay_cap: form.cccd_ngay_cap.trim(),
        cccd_ngay_het_han: form.cccd_ngay_het_han.trim(),
        cccd_noi_cap: form.cccd_noi_cap.trim(),
        dan_toc: form.dan_toc.trim() || 'Kinh',
        quoc_tich: form.quoc_tich.trim() || 'Việt Nam',
        nghe_nghiep: form.nghe_nghiep.trim(),
        ngay_du_kien_ra: form.ngay_du_kien_ra.trim(),
      };

      let { error: insertErr } = await supabase.from('worker_registrations').insert(extendedPayload);
      if (insertErr && isMissingColumnError(insertErr)) {
        const fallback = await supabase.from('worker_registrations').insert(basePayload);
        insertErr = fallback.error;
      }
      if (insertErr) throw new Error(insertErr.message);
      recordLocalRecentRegistration(cleanCccd);
      setSubmitted(true);
    } catch (err: any) {
      setError(`Lỗi gửi đăng ký: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // Safe client-side mount check to prevent browser extensions (LastPass, Password autofill)
  // from causing React Hydration Mismatch with fdprocessedid or injected attributes
  if (!isMounted) {
    return (
      <div className="min-h-screen bg-page py-8 px-4 flex items-center justify-center" suppressHydrationWarning>
        <div className="max-w-lg w-full mx-auto space-y-6" suppressHydrationWarning>
          <div className="text-center space-y-2" suppressHydrationWarning>
            <div className="w-14 h-14 bg-primary/20 rounded-2xl flex items-center justify-center mx-auto shadow-sm animate-pulse">
              <QrCode size={28} className="text-primary opacity-60" />
            </div>
            <h1 className="text-2xl font-bold text-foreground">Đăng Ký Cư Trú</h1>
            <p className="text-sm text-muted-foreground">Ký Túc Xá Phước Vĩnh Tây — Đang tải biểu mẫu an toàn...</p>
          </div>
          <div className="bg-surf rounded-2xl shadow-lg border border-bdr p-6 space-y-4 animate-pulse" suppressHydrationWarning>
            <div className="h-5 w-40 bg-muted/60 rounded" />
            <div className="grid grid-cols-2 gap-3">
              <div className="h-10 bg-muted/30 rounded-xl" />
              <div className="h-10 bg-muted/30 rounded-xl" />
            </div>
            <div className="h-10 bg-muted/30 rounded-xl" />
            <div className="grid grid-cols-2 gap-3">
              <div className="h-10 bg-muted/30 rounded-xl" />
              <div className="h-10 bg-muted/30 rounded-xl" />
            </div>
            <div className="h-10 bg-muted/30 rounded-xl" />
            <div className="h-10 bg-muted/30 rounded-xl" />
            <div className="h-11 bg-primary/30 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-page flex items-center justify-center p-4" suppressHydrationWarning>
        <div className="bg-surf rounded-2xl shadow-xl border border-bdr p-8 max-w-md w-full text-center space-y-4" suppressHydrationWarning>
          <div className="w-16 h-16 bg-okbg rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 size={32} className="text-ok" />
          </div>
          <h2 className="text-xl font-bold text-foreground">Đăng ký thành công!</h2>
          <p className="text-muted-foreground text-sm leading-relaxed">
            Hồ sơ của bạn đã được gửi đến Ban quản lý KTX Phước Vĩnh Tây. Vui lòng chờ xét duyệt trong vòng <strong>1–2 ngày làm việc</strong>.
          </p>
          <div className="bg-muted/50 rounded-xl p-4 text-left space-y-1.5 text-sm" suppressHydrationWarning>
            <div className="flex gap-2"><span className="text-muted-foreground w-28">Họ tên:</span><span className="font-medium">{form.ho_va_ten}</span></div>
            <div className="flex gap-2"><span className="text-muted-foreground w-28">CCCD:</span><span className="font-medium">{form.so_cccd}</span></div>
            <div className="flex gap-2"><span className="text-muted-foreground w-28">SĐT:</span><span className="font-medium">{form.so_dien_thoai}</span></div>
            {form.ktx && <div className="flex gap-2"><span className="text-muted-foreground w-28">KTX:</span><span className="font-medium">{form.ktx}</span></div>}
          </div>
          <button
            type="button"
            onClick={() => {
              setSubmitted(false);
              setForm(INITIAL_FORM);
              setScanSuccess(false);
              setIsCustomKtx(false);
              setCustomKtx('');
              setIsCustomDay(false);
              setCustomDay('');
              setIsCustomPhong(false);
              setCustomPhong('');
            }}
            className="w-full py-2.5 bg-primary text-primary-foreground rounded-xl font-medium hover:opacity-90 transition-opacity text-sm cursor-pointer"
            suppressHydrationWarning
          >
            Đăng ký thêm
          </button>
        </div>
      </div>
    );
  }

  return (
    <div suppressHydrationWarning>
      {showScanner && <CCCDScanner onScanned={handleScanned} onClose={() => setShowScanner(false)} />}
      <div className="min-h-screen bg-page py-8 px-4" suppressHydrationWarning>
        <div className="max-w-lg mx-auto space-y-6" suppressHydrationWarning>
          {/* Header */}
          <div className="text-center space-y-2" suppressHydrationWarning>
            <div className="w-14 h-14 bg-primary rounded-2xl flex items-center justify-center mx-auto shadow-lg">
              <QrCode size={28} className="text-primary-foreground" />
            </div>
            <h1 className="text-2xl font-bold text-foreground">Đăng Ký Cư Trú</h1>
            <p className="text-sm text-muted-foreground">Ký Túc Xá Phước Vĩnh Tây — Điền đầy đủ thông tin để được xét duyệt</p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="bg-surf rounded-2xl shadow-lg border border-bdr p-6 space-y-5"
            suppressHydrationWarning
          >

            {/* ── SECTION 1: Thông tin cá nhân ── */}
            <div className="space-y-3" suppressHydrationWarning>
              <div className="flex items-center justify-between" suppressHydrationWarning>
                <h3 className={sectionTitleCls}>
                  <User size={15} className="text-primary" /> Thông tin cá nhân
                </h3>
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-bdg hover:bg-act text-lnk text-xs font-semibold transition-colors border border-bdr2 cursor-pointer"
                  suppressHydrationWarning
                >
                  <ScanLine size={13} />
                  Quét CCCD
                </button>
              </div>

              {scanSuccess && (
                <div className="flex items-center gap-2 px-3 py-2 bg-okbg border border-bdr2 rounded-xl text-xs text-ok" suppressHydrationWarning>
                  <CheckCircle size={13} />
                  Đã tự động điền thông tin từ CCCD gắn chip
                </div>
              )}

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Mã nhân viên</label>
                  <input
                    type="text"
                    value={form.ma_nv}
                    onChange={handleField('ma_nv')}
                    placeholder="NV001 hoặc để trống"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
                <div>
                  <label className={labelCls}>Giới tính <span className="text-dgr">*</span></label>
                  <select
                    value={form.gioi_tinh}
                    onChange={handleField('gioi_tinh')}
                    className={inputCls}
                    suppressHydrationWarning
                  >
                    <option value="">-- Chọn giới tính --</option>
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                  </select>
                </div>
              </div>

              <div>
                <label className={labelCls}>Họ và tên <span className="text-dgr">*</span></label>
                <input
                  type="text"
                  value={form.ho_va_ten}
                  onChange={handleField('ho_va_ten')}
                  required
                  placeholder="Nguyễn Văn A"
                  className={inputCls}
                  suppressHydrationWarning
                />
              </div>

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Ngày sinh <span className="text-dgr">*</span></label>
                  <input
                    type="text"
                    value={form.ngay_sinh}
                    onChange={handleField('ngay_sinh')}
                    placeholder="VD: 15/06/1990"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
                <div>
                  <label className={labelCls}>Số điện thoại <span className="text-dgr">*</span></label>
                  <input
                    type="tel"
                    value={form.so_dien_thoai}
                    onChange={handleField('so_dien_thoai')}
                    required
                    placeholder="0901234567"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Số CCCD <span className="text-dgr">*</span></label>
                  <input
                    type="text"
                    value={form.so_cccd}
                    onChange={handleField('so_cccd')}
                    required
                    placeholder="012345678901"
                    className={`${inputCls} font-mono`}
                    maxLength={12}
                    suppressHydrationWarning
                  />
                </div>
                <div>
                  <label className={labelCls}>Ngày cấp CCCD</label>
                  <input
                    type="text"
                    value={form.cccd_ngay_cap}
                    onChange={handleField('cccd_ngay_cap')}
                    onBlur={() => {
                      const cap = form.cccd_ngay_cap.trim();
                      if (!cap) return;
                      const exp = suggestCccdExpiryDate(form.ngay_sinh, cap);
                      const auth = suggestCccdIssuingAuthority(cap);
                      setForm(f => ({
                        ...f,
                        cccd_ngay_het_han: f.cccd_ngay_het_han.trim() || exp,
                        cccd_noi_cap: f.cccd_noi_cap.trim() || auth,
                      }));
                    }}
                    placeholder="DD/MM/YYYY"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Có giá trị đến (Hết hạn)</label>
                  <input
                    type="text"
                    value={form.cccd_ngay_het_han}
                    onChange={handleField('cccd_ngay_het_han')}
                    placeholder="DD/MM/YYYY"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
                <div>
                  <label className={labelCls}>Nơi cấp CCCD</label>
                  <input
                    type="text"
                    list="reg-cccd-authority-list"
                    value={form.cccd_noi_cap}
                    onChange={handleField('cccd_noi_cap')}
                    placeholder="Cục CS QLHC / Bộ Công an"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                  <datalist id="reg-cccd-authority-list">
                    {CCCD_ISSUING_AUTHORITIES.map(a => <option key={a} value={a} />)}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Dân tộc</label>
                  <input
                    type="text"
                    list="reg-ethnic-list"
                    value={form.dan_toc}
                    onChange={handleField('dan_toc')}
                    placeholder="Kinh"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                  <datalist id="reg-ethnic-list">
                    {VN_ETHNIC_GROUPS.map(g => <option key={g} value={g} />)}
                  </datalist>
                </div>
                <div>
                  <label className={labelCls}>Quốc tịch</label>
                  <input
                    type="text"
                    list="reg-nationality-list"
                    value={form.quoc_tich}
                    onChange={handleField('quoc_tich')}
                    placeholder="Việt Nam"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                  <datalist id="reg-nationality-list">
                    {VN_NATIONALITIES.map(n => <option key={n} value={n} />)}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Nghề nghiệp</label>
                  <input
                    type="text"
                    list="reg-occupation-list"
                    value={form.nghe_nghiep}
                    onChange={handleField('nghe_nghiep')}
                    placeholder="Công nhân xây dựng"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                  <datalist id="reg-occupation-list">
                    {OCCUPATION_SUGGESTIONS.map(o => <option key={o} value={o} />)}
                  </datalist>
                </div>
                <div>
                  <label className={labelCls}>Dự kiến lưu trú đến</label>
                  <input
                    type="text"
                    value={form.ngay_du_kien_ra}
                    onChange={handleField('ngay_du_kien_ra')}
                    placeholder="DD/MM/YYYY (nếu có)"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Địa chỉ thường trú (theo CCCD — khai báo tạm trú) <span className="text-dgr">*</span></label>
                <input
                  type="text"
                  list="vn-provinces-list"
                  value={form.ho_khau_tinh}
                  onChange={handleField('ho_khau_tinh')}
                  placeholder="Gõ chọn tỉnh/thành hoặc nhập đầy đủ địa chỉ thường trú"
                  className={inputCls}
                  suppressHydrationWarning
                />
                <datalist id="vn-provinces-list">
                  {PROVINCES.map(p => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* ── SECTION 2: Thông tin KTX ── */}
            <div className="space-y-3 pt-1 border-t border-border" suppressHydrationWarning>
              <h3 className={sectionTitleCls}>
                <Home size={15} className="text-primary" /> Thông tin KTX
              </h3>

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Khu KTX <span className="text-dgr">*</span></label>
                  <select
                    value={isCustomKtx ? '__other__' : form.ktx}
                    onChange={handleKtxSelect}
                    className={inputCls}
                    suppressHydrationWarning
                  >
                    <option value="">-- Chọn Khu KTX --</option>
                    {availableKtxList.map(ktx => (
                      <option key={ktx} value={ktx}>{ktx}</option>
                    ))}
                    <option value="__other__">➕ Khác (Nhập thủ công)</option>
                  </select>
                  {isCustomKtx && (
                    <input
                      type="text"
                      value={customKtx}
                      onChange={handleCustomKtxChange}
                      placeholder="Nhập tên Khu KTX mới..."
                      className={`${inputCls} mt-2 animate-in fade-in`}
                      autoFocus
                      suppressHydrationWarning
                    />
                  )}
                </div>
                <div>
                  <label className={labelCls}>Tiểu đoàn / Trung đoàn</label>
                  <input
                    type="text"
                    value={form.tieu_doan}
                    onChange={handleField('tieu_doan')}
                    placeholder="VD: 8, 111, 113..."
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Dãy nhà <span className="text-dgr">*</span></label>
                  <select
                    value={isCustomDay ? '__other__' : form.day}
                    onChange={handleDaySelect}
                    disabled={!form.ktx && !isCustomKtx}
                    className={`${inputCls} ${(!form.ktx && !isCustomKtx) ? 'opacity-60 cursor-not-allowed bg-muted/40' : ''}`}
                    suppressHydrationWarning
                  >
                    <option value="">
                      {!form.ktx && !isCustomKtx ? '-- Chọn Khu KTX trước --' : '-- Chọn Dãy nhà --'}
                    </option>
                    {availableDayList.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                    <option value="__other__">➕ Khác (Nhập thủ công)</option>
                  </select>
                  {isCustomDay && (
                    <input
                      type="text"
                      value={customDay}
                      onChange={handleCustomDayChange}
                      placeholder="Nhập tên Dãy nhà mới..."
                      className={`${inputCls} mt-2 animate-in fade-in`}
                      autoFocus
                      suppressHydrationWarning
                    />
                  )}
                </div>
                <div>
                  <label className={labelCls}>Phòng số <span className="text-dgr">*</span></label>
                  <select
                    value={isCustomPhong ? '__other__' : form.phong_so}
                    onChange={handlePhongSelect}
                    disabled={(!form.day && !isCustomDay) || (!form.ktx && !isCustomKtx)}
                    className={`${inputCls} ${((!form.day && !isCustomDay) || (!form.ktx && !isCustomKtx)) ? 'opacity-60 cursor-not-allowed bg-muted/40' : ''}`}
                    suppressHydrationWarning
                  >
                    <option value="">
                      {!form.ktx && !isCustomKtx
                        ? '-- Chọn Khu KTX trước --'
                        : (!form.day && !isCustomDay)
                        ? '-- Chọn Dãy nhà trước --'
                        : availableRoomList.length === 0
                        ? '-- Chưa có dữ liệu phòng (chọn Nhập thủ công) --'
                        : '-- Chọn Phòng --'}
                    </option>
                    {availableRoomList.map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                    <option value="__other__">➕ Khác (Nhập thủ công)</option>
                  </select>
                  {isCustomPhong && (
                    <input
                      type="text"
                      value={customPhong}
                      onChange={handleCustomPhongChange}
                      placeholder="Nhập số phòng mới..."
                      className={`${inputCls} mt-2 animate-in fade-in`}
                      autoFocus
                      suppressHydrationWarning
                    />
                  )}
                </div>
                <div>
                  <label className={labelCls}>Số giường</label>
                  <input
                    type="text"
                    value={form.giuong}
                    onChange={handleField('giuong')}
                    placeholder="1–20"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>

              {form.ktx && form.day && form.phong_so && (loadingBeds || (bedAvail && bedAvail.capacity > 0)) && (
                <div className="rounded-xl bg-muted/40 border border-border px-3 py-2 text-xs space-y-1.5" suppressHydrationWarning>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-muted-foreground font-medium">
                      Tình trạng Phòng {form.phong_so}:
                    </span>
                    {loadingBeds ? (
                      <span className="text-muted-foreground">Đang kiểm tra giường trống...</span>
                    ) : bedAvail && bedAvail.emptyBeds.length > 0 ? (
                      <span className="text-ok font-semibold">
                        Còn {bedAvail.emptyBeds.length}/{bedAvail.capacity} giường trống
                        {bedAvail.reservedBeds.length > 0 ? ` · ${bedAvail.reservedBeds.length} đang giữ chỗ` : ''}
                      </span>
                    ) : bedAvail && bedAvail.reservedBeds.length > 0 ? (
                      <span className="text-wn font-semibold">
                        Hết giường trống ({bedAvail.occupiedCount} ở · {bedAvail.reservedBeds.length} giữ chỗ/{bedAvail.capacity})
                      </span>
                    ) : (
                      <span className="text-dgr font-semibold">
                        Đã đủ {bedAvail?.occupiedCount}/{bedAvail?.capacity} giường
                      </span>
                    )}
                  </div>
                  {!loadingBeds && bedAvail && form.giuong.trim() && (() => {
                    const matchedRes = bedAvail.reservedBeds.find(r => r.giuong === form.giuong.trim());
                    if (!matchedRes) return null;
                    return (
                      <p className="text-[11px] text-wn font-medium">
                        Lưu ý: Giường {matchedRes.giuong} đang giữ chỗ cho đoàn &ldquo;{matchedRes.groupName}&rdquo;
                        {matchedRes.expectedDate ? ` (dự kiến ${matchedRes.expectedDate})` : ''}. Nếu không thuộc đoàn này, vui lòng chọn giường trống bên dưới.
                      </p>
                    );
                  })()}
                  {!loadingBeds && bedAvail && bedAvail.emptyBeds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {bedAvail.emptyBeds.slice(0, 12).map(b => {
                        const selected = form.giuong.trim() === b;
                        return (
                          <button
                            key={b}
                            type="button"
                            onClick={() => setForm(f => ({ ...f, giuong: b }))}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                              selected
                                ? 'bg-primary text-primary-foreground border-primary'
                                : 'bg-background text-foreground border-border hover:border-primary'
                            }`}
                          >
                            G.{b}
                          </button>
                        );
                      })}
                      {bedAvail.emptyBeds.length > 12 && (
                        <span className="text-[11px] text-muted-foreground self-center">
                          +{bedAvail.emptyBeds.length - 12} giường khác
                        </span>
                      )}
                    </div>
                  )}
                  {!loadingBeds && bedAvail && bedAvail.reservedBeds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/60">
                      <span className="text-[11px] text-wn font-semibold">Đang giữ chỗ:</span>
                      {bedAvail.reservedBeds.slice(0, 8).map(r => (
                        <span
                          key={r.giuong}
                          title={`Đang giữ chỗ cho đoàn ${r.groupName}${r.expectedDate ? ` · Dự kiến ${r.expectedDate}` : ''}`}
                          className="px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border border-wn/40 bg-wn/10 text-wn"
                        >
                          G.{r.giuong} · {r.groupName}
                        </span>
                      ))}
                      {bedAvail.reservedBeds.length > 8 && (
                        <span className="text-[11px] text-muted-foreground">+{bedAvail.reservedBeds.length - 8}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Đơn vị / Nhà thầu</label>
                  <select
                    value={isCustomUnit ? '__other__' : form.don_vi}
                    onChange={handleUnitSelect}
                    className={inputCls}
                    suppressHydrationWarning
                  >
                    <option value="">-- Chọn đơn vị/nhà thầu --</option>
                    {unitOptions.map(u => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                    <option value="__other__">Khác (tự nhập)...</option>
                  </select>
                  {isCustomUnit && (
                    <input
                      type="text"
                      value={customUnit}
                      onChange={handleCustomUnitChange}
                      placeholder="Nhập tên đơn vị/nhà thầu..."
                      className={`${inputCls} mt-2 animate-in fade-in`}
                      autoFocus
                      suppressHydrationWarning
                    />
                  )}
                </div>
                <div>
                  <label className={labelCls}>Ngày vào KTX</label>
                  <input
                    type="text"
                    value={form.ngay_vao_ktx}
                    onChange={handleField('ngay_vao_ktx')}
                    placeholder="VD: 01/09/2026"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>
            </div>

            {/* ── SECTION 3: Thông tin tổ trưởng ── */}
            <div className="space-y-3 pt-1 border-t border-border" suppressHydrationWarning>
              <h3 className={sectionTitleCls}>
                <User size={15} className="text-primary" /> Thông tin tổ trưởng
              </h3>
              <div className="grid grid-cols-2 gap-3" suppressHydrationWarning>
                <div>
                  <label className={labelCls}>Họ tên tổ trưởng</label>
                  <input
                    type="text"
                    value={form.to_truong}
                    onChange={handleField('to_truong')}
                    placeholder="Nguyễn Văn B"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
                <div>
                  <label className={labelCls}>SĐT tổ trưởng</label>
                  <input
                    type="tel"
                    value={form.sdt_to_truong}
                    onChange={handleField('sdt_to_truong')}
                    placeholder="0901234567"
                    className={inputCls}
                    suppressHydrationWarning
                  />
                </div>
              </div>
            </div>

            {/* Ghi chú */}
            <div className="pt-1 border-t border-border" suppressHydrationWarning>
              <label className={labelCls}>Ghi chú (nếu có)</label>
              <textarea
                value={form.ghi_chu}
                onChange={handleField('ghi_chu')}
                rows={2}
                placeholder="Thông tin thêm..."
                className={`${inputCls} resize-none`}
                suppressHydrationWarning
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 bg-dgrbg border border-dgr rounded-xl text-sm text-dgr" suppressHydrationWarning>
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 bg-primary text-primary-foreground rounded-xl font-semibold text-sm hover:opacity-90 disabled:opacity-60 transition-opacity flex items-center justify-center gap-2 cursor-pointer shadow-md"
              suppressHydrationWarning
            >
              {submitting ? <><Loader2 size={16} className="animate-spin" /> Đang gửi...</> : 'Gửi đăng ký'}
            </button>
            <p className="text-xs text-center text-muted-foreground" suppressHydrationWarning>
              <span className="text-dgr">*</span> Trường bắt buộc · Thông tin của bạn được bảo mật và chỉ dùng cho mục đích quản lý cư trú.
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
