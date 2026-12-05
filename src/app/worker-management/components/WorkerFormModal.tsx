'use client';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { Worker, calcSoNgay, compareKtxNames } from '@/data/workers';
import { X, Loader2, Save, ScanLine, CheckCircle2, Camera, AlertTriangle, AlertCircle, Check, RefreshCw, Sparkles, ShieldAlert, ImagePlus, RotateCcw, CalendarClock } from 'lucide-react';
import { toast } from 'sonner';
import { useKtxStructure, compareDayNames, normalizeDayLabel, normalizeKtxLabel } from '@/lib/ktxStructure';
import { fetchRoomBedAvailability, RoomBedAvailability } from '@/lib/workerHierarchy';
import { FacilityItem, fetchFacilitiesList, formatRoomDisplay, normalizeRoomLabel } from '@/lib/facilityCapacity';
import { normalizeBedLabel } from '@/lib/bedSync';
import { parseVNDateSafe } from '@/lib/vnDate';
import { loadSavedRoomGenderMap, normalizeGender } from '@/lib/roomGender';
import { createClient } from '@/lib/supabase/client';
import { RoomAssignmentCandidate, suggestOptimalRooms } from '@/lib/smartRoomAssign';
import { useAuth } from '@/context/AuthContext';
import { fetchBlacklist, matchBlacklistInMemory, type BlacklistRecord } from '@/lib/disciplineService';
import { decodeQrTextFromCanvas, decodeCCCDFromImageFile, parseVietnameseCCCDQR, type DecodedCCCDData } from '@/lib/cccdQrDecoder';
import {
  VN_ETHNIC_GROUPS,
  VN_NATIONALITIES,
  CCCD_ISSUING_AUTHORITIES,
  OCCUPATION_SUGGESTIONS,
  TAM_TRU_TYPES,
  suggestCccdExpiryDate,
  suggestCccdIssuingAuthority,
  getDateExpiryStatus,
  getTodayDDMMYYYY,
  addMonthsToDateDDMMYYYY,
} from '@/lib/cccdHelpers';
import { useFormDraft, formatDraftAgeVN } from '@/lib/useFormDraft';
import { extractAssignedBlockPairs, formatAssignedBlocksSummary, normKtxText } from '@/lib/blockScope';

interface Props {
  worker: Worker | null;
  prefillData?: Partial<Worker> | null;
  onSave: (w: Worker) => Promise<boolean | void> | boolean | void;
  onClose: () => void;
  allWorkers?: Worker[];
}

type FormData = Omit<Worker, 'id' | 'stt' | 'khoaTraCuu'>;

const PROVINCES = [
  'An Giang','Bạc Liêu','Bến Tre','Bình Dương','Bình Phước','Bình Thuận',
  'Cà Mau','Cần Thơ','Đà Nẵng','Đắk Lắk','Đồng Nai','Đồng Tháp',
  'Gia Lai','Hải Phòng','Hậu Giang','Khánh Hòa','Kiên Giang','Lâm Đồng',
  'Lạng Sơn','Long An','Nghệ An','Quảng Nam','Quảng Ngãi','Quảng Trị',
  'Sóc Trăng','Tây Ninh','Tiền Giang','TP Hồ Chí Minh','Trà Vinh',
  'Vĩnh Long','Thanh Hóa','Thừa Thiên Huế','Bình Định','Ninh Bình',
];

type CCCDData = DecodedCCCDData;

/** Simple OCR extraction from CCCD front image using canvas text analysis.
 * Attempts to extract key fields from a captured frame via pattern matching.
 * Returns partial data — user must confirm before applying.
 */
function extractOCRFromText(text: string): Partial<CCCDData> {
  const result: Partial<CCCDData> = {};
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);

  // CCCD number: 12 digits
  const cccdMatch = text.match(/\b(\d{12})\b/);
  if (cccdMatch) result.cccd = cccdMatch[1];

  // Date of birth: DD/MM/YYYY or DD-MM-YYYY
  const dobMatch = text.match(/\b(\d{2})[\/\-](\d{2})[\/\-](\d{4})\b/);
  if (dobMatch) result.ngaySinh = `${dobMatch[1]}/${dobMatch[2]}/${dobMatch[3]}`;

  // Gender
  if (/\bNam\b/i.test(text)) result.gioiTinh = 'Nam';
  else if (/\bN[uư][̃]?\b/i.test(text) || /\bFemale\b/i.test(text)) result.gioiTinh = 'Nữ';

  // Name: look for all-caps Vietnamese name pattern (typically 2-4 words)
  const nameMatch = text.match(/([A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚĂĐĨŨƠƯẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼỀỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴỶỸ]{2,}\s+){1,3}[A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚĂĐĨŨƠƯẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼỀỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴỶỸ]{2,}/);
  if (nameMatch) result.hoVaTen = nameMatch[0].trim();

  // Province: check against known provinces
  for (const p of PROVINCES) {
    if (text.includes(p)) { result.hoKhauTinh = p; break; }
  }

  return result;
}

/** OCR Scanner: captures front of CCCD, extracts text via canvas, shows confirmation */
function CCCDOCRScanner({
  onConfirm,
  onClose,
}: {
  onConfirm: (data: Partial<CCCDData>) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<'starting' | 'ready' | 'capturing' | 'confirming' | 'error'>('starting');
  const [errorMsg, setErrorMsg] = useState('');
  const [capturedData, setCapturedData] = useState<Partial<CCCDData>>({});
  const [editData, setEditData] = useState<Partial<CCCDData>>({});

  useEffect(() => {
    let active = true;
    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
        });
        if (!active) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setStatus('ready');
        }
      } catch (e: any) {
        setStatus('error');
        setErrorMsg(e?.message || 'Không thể truy cập camera');
      }
    }
    start();
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, []);

  const handleCapture = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    setStatus('capturing');
    const video = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Try to use Tesseract.js if available, otherwise use basic pattern matching on image data
    let extracted: Partial<CCCDData> = {};
    try {
      // @ts-ignore
      if (window.Tesseract) {
        // @ts-ignore
        const result = await window.Tesseract.recognize(canvas, 'vie');
        extracted = extractOCRFromText(result.data.text);
      } else {
        // Fallback: show empty form for manual entry with note
        extracted = {};
      }
    } catch {
      extracted = {};
    }

    setCapturedData(extracted);
    setEditData(extracted);
    setStatus('confirming');
    // Stop camera after capture
    streamRef.current?.getTracks().forEach(t => t.stop());
  };

  const handleConfirm = () => {
    onConfirm(editData);
  };

  const handleRetake = () => {
    setCapturedData({});
    setEditData({});
    setStatus('starting');
    // Restart camera
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
    }).then(stream => {
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
        setStatus('ready');
      }
    }).catch(e => {
      setStatus('error');
      setErrorMsg(e?.message || 'Không thể khởi động lại camera');
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border flex-shrink-0">
          <div className="flex items-center gap-2">
            <Camera size={16} className="text-amber-500" />
            <span className="text-sm font-semibold">Chụp mặt trước CCCD (OCR)</span>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted transition-colors"><X size={16} /></button>
        </div>

        {status !== 'confirming' && (
          <div className="relative bg-black aspect-video flex-shrink-0">
            <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
            <canvas ref={canvasRef} className="hidden" />
            {/* Card outline guide */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-[85%] h-[55%] border-2 border-amber-400/80 rounded-xl relative">
                <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-amber-400 rounded-tl-lg" />
                <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-amber-400 rounded-tr-lg" />
                <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-amber-400 rounded-bl-lg" />
                <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-amber-400 rounded-br-lg" />
              </div>
            </div>
          </div>
        )}

        <div className="px-4 py-3 flex-1 overflow-y-auto">
          {status === 'starting' && (
            <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5 py-2">
              <Loader2 size={12} className="animate-spin" />Đang khởi động camera...
            </p>
          )}
          {status === 'ready' && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground text-center">Đặt mặt trước CCCD vào khung, giữ thẳng và rõ nét</p>
              <div className="flex items-start gap-2 p-2.5 tint-wn border border-wn rounded-lg">
                <AlertTriangle size={13} className="text-wn mt-0.5 flex-shrink-0" />
                <p className="text-xs text-wn">Chế độ OCR dùng khi mã QR mặt sau bị hỏng. Dữ liệu bóc tách cần xác nhận trước khi lưu.</p>
              </div>
              <button
                onClick={handleCapture}
                className="w-full py-2.5 bg-wn hover:opacity-90 text-wn-fg rounded-xl font-semibold text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Camera size={15} />
                Chụp ảnh CCCD
              </button>
            </div>
          )}
          {status === 'capturing' && (
            <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5 py-2">
              <Loader2 size={12} className="animate-spin" />Đang bóc tách dữ liệu...
            </p>
          )}
          {status === 'error' && (
            <p className="text-xs text-red-500 text-center py-2">{errorMsg || 'Không thể truy cập camera.'}</p>
          )}
          {status === 'confirming' && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 p-2.5 bg-bdg border border-bdr2 rounded-lg">
                <AlertCircle size={13} className="text-lnk mt-0.5 flex-shrink-0" />
                <p className="text-xs text-lnk">Mẹo: dùng webcam hoặc điện thoại quét QR mặt sau CCCD để tự điền.</p>
              </div>
              <div className="space-y-2">
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Họ và tên</label>
                  <input
                    type="text"
                    value={editData.hoVaTen || ''}
                    onChange={e => setEditData(d => ({ ...d, hoVaTen: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                    placeholder="Nhập họ tên nếu chưa nhận diện được"
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Số CCCD</label>
                  <input
                    type="text"
                    value={editData.cccd || ''}
                    onChange={e => setEditData(d => ({ ...d, cccd: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
                    placeholder="12 chữ số"
                    maxLength={12}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Ngày sinh</label>
                    <input
                      type="text"
                      value={editData.ngaySinh || ''}
                      onChange={e => setEditData(d => ({ ...d, ngaySinh: e.target.value }))}
                      className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                      placeholder="DD/MM/YYYY"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Giới tính</label>
                    <select
                      value={editData.gioiTinh || ''}
                      onChange={e => setEditData(d => ({ ...d, gioiTinh: e.target.value }))}
                      className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                    >
                      <option value="">Chọn</option>
                      <option value="Nam">Nam</option>
                      <option value="Nữ">Nữ</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1 block">Địa chỉ thường trú / Hộ khẩu</label>
                  <input
                    type="text"
                    value={editData.hoKhauTinh || ''}
                    onChange={e => setEditData(d => ({ ...d, hoKhauTinh: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
                    placeholder="VD: 123 Đường ABC, Phường XYZ, Quận 1, TP Hồ Chí Minh"
                  />
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={handleRetake}
                  className="flex-1 py-2 border border-border rounded-xl text-sm font-medium text-foreground hover:bg-muted transition-colors flex items-center justify-center gap-1.5"
                >
                  <RefreshCw size={13} />
                  Chụp lại
                </button>
                <button
                  onClick={handleConfirm}
                  className="flex-1 py-2 bg-ok2 hover:opacity-90 text-ok2-fg rounded-xl text-sm font-semibold transition-colors flex items-center justify-center gap-1.5"
                >
                  <Check size={13} />
                  Xác nhận đúng
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** CCCDScanner: QR scan mode — works on iOS Safari, Android Chrome & Desktop using bundled jsQR + gallery photo upload */
function CCCDQRScanner({ onScanned, onClose, onSwitchOCR }: {
  onScanned: (data: CCCDData | null) => void;
  onClose: () => void;
  onSwitchOCR: () => void;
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

      // Throttle decoding to ~8 fps to keep iOS/Android smooth & battery friendly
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
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4">
      <div className="bg-card rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden sheet-enter-bottom">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <ScanLine size={16} className="text-primary" />
            <span className="text-sm font-semibold">Quét QR mặt sau CCCD</span>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted transition-colors"><X size={16} /></button>
        </div>
        <div className="relative bg-black aspect-video">
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-48 h-48 border-2 border-white/70 rounded-xl relative">
              <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-primary rounded-tl-lg" />
              <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-primary rounded-tr-lg" />
              <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-primary rounded-bl-lg" />
              <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-primary rounded-br-lg" />
            </div>
          </div>
        </div>
        <div className="px-4 py-3 space-y-2">
          {status === 'starting' && <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5"><Loader2 size={12} className="animate-spin" />Đang khởi động camera...</p>}
          {status === 'scanning' && <p className="text-xs text-muted-foreground text-center">Hướng camera vào mã QR CCCD (hỗ trợ cả iPhone &amp; Android)</p>}
          {status === 'error' && <p className="text-xs text-red-500 text-center">{errorMsg || 'Không thể truy cập camera. Hãy chọn ảnh CCCD bên dưới.'}</p>}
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
          >
            {galleryBusy ? <Loader2 size={13} className="animate-spin text-pri2" /> : <ImagePlus size={13} className="text-pri2" />}
            <span>{galleryBusy ? 'Đang giải mã QR từ ảnh...' : 'Chọn ảnh CCCD từ thư viện (Zalo / Ảnh chụp)'}</span>
          </button>

          <button
            type="button"
            onClick={onSwitchOCR}
            className="w-full py-2 border border-wn/40 tint-wn hover:opacity-90 text-wn rounded-xl text-xs font-semibold transition-opacity flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Camera size={12} />
            Mã QR bị hỏng? Chuyển sang chụp mặt trước (OCR)
          </button>
        </div>
      </div>
    </div>
  );
}

/** Unified CCCD Scanner: QR primary, OCR fallback */
function CCCDScanner({ onScanned, onClose }: {
  onScanned: (data: CCCDData | null) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<'qr' | 'ocr'>('qr');

  const handleOCRConfirm = (data: Partial<CCCDData>) => {
    // Convert partial to full CCCDData (fill missing with empty strings)
    const full: CCCDData = {
      cccd: data.cccd || '',
      hoVaTen: data.hoVaTen || '',
      ngaySinh: data.ngaySinh || '',
      gioiTinh: data.gioiTinh || 'Nam',
      hoKhauTinh: data.hoKhauTinh || '',
    };
    onScanned(full);
  };

  if (mode === 'ocr') {
    return <CCCDOCRScanner onConfirm={handleOCRConfirm} onClose={onClose} />;
  }

  return (
    <CCCDQRScanner
      onScanned={onScanned}
      onClose={onClose}
      onSwitchOCR={() => setMode('ocr')}
    />
  );
}

export default function WorkerFormModal({ worker, prefillData = null, onSave, onClose, allWorkers = [] }: Props) {
  const [saving, setSaving] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [scanSuccess, setScanSuccess] = useState(false);
  const [confirmDuplicateCccd, setConfirmDuplicateCccd] = useState(false);
  const [confirmGenderMismatch, setConfirmGenderMismatch] = useState(false);
  const [blacklistRecords, setBlacklistRecords] = useState<BlacklistRecord[]>([]);
  const [confirmBlacklistOverride, setConfirmBlacklistOverride] = useState(false);
  const { isAdmin, currentUser, canWriteBlock } = useAuth();
  const isEdit = !!worker;
  const assignedBlocks = useMemo(() => currentUser?.assignedBlocks ?? [], [currentUser?.assignedBlocks]);
  const assignedScopeSummary = useMemo(
    () => formatAssignedBlocksSummary(assignedBlocks),
    [assignedBlocks]
  );

  useEffect(() => {
    let active = true;
    fetchBlacklist()
      .then(res => {
        if (active && !res.tableMissing) setBlacklistRecords(res.data);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const { ktxGroups, ktxNames } = useKtxStructure();

  const allAvailableDays = useMemo(() => {
    const set = new Set<string>();
    ktxGroups.forEach(g => g.days.forEach(d => set.add(d)));
    allWorkers.forEach(w => { if (w.day) set.add(w.day); });
    return Array.from(set).sort(compareDayNames);
  }, [ktxGroups, allWorkers]);

  const rawKtxList = useMemo(() => {
    const set = new Set<string>(ktxNames);
    allWorkers.forEach(w => { if (w.ktx) set.add(w.ktx); });
    return Array.from(set).sort(compareKtxNames);
  }, [ktxNames, allWorkers]);

  const staffAssignedPairs = useMemo(
    () => extractAssignedBlockPairs(assignedBlocks, rawKtxList),
    [assignedBlocks, rawKtxList]
  );

  const ktxList = useMemo(() => {
    if (isAdmin) return rawKtxList;
    const set = new Set<string>();
    staffAssignedPairs.forEach(p => {
      if (p.ktx) set.add(p.ktx);
    });
    ktxGroups.forEach(g => {
      if (g.days.some(d => canWriteBlock(d, g.ktx))) {
        set.add(g.ktx);
      }
    });
    allWorkers.forEach(w => {
      if (w.ktx && w.day && canWriteBlock(w.day, w.ktx)) {
        set.add(w.ktx);
      }
    });
    const list = Array.from(set).sort(compareKtxNames);
    return list.length > 0 ? list : rawKtxList;
  }, [isAdmin, rawKtxList, staffAssignedPairs, ktxGroups, allWorkers, canWriteBlock]);

  const platoonList = [...new Set(allWorkers.map(w => w.tieuDoan).filter(Boolean))].sort();

  const defaultKtxVal = useMemo(() => {
    if (!isAdmin) {
      const firstPair = staffAssignedPairs.find(p => p.ktx);
      if (firstPair?.ktx) return firstPair.ktx;
    }
    return ktxList[0] || '';
  }, [isAdmin, staffAssignedPairs, ktxList]);

  const defaultDayVal = useMemo(() => {
    if (!isAdmin) {
      const matchingPair =
        staffAssignedPairs.find(p => !defaultKtxVal || !p.ktx || normKtxText(p.ktx) === normKtxText(defaultKtxVal)) ||
        staffAssignedPairs[0];
      if (matchingPair?.day) return matchingPair.day;
      const firstAuthorized = allAvailableDays.find(d => canWriteBlock(d, defaultKtxVal || undefined));
      if (firstAuthorized) return firstAuthorized;
    }
    return allAvailableDays[0] || '';
  }, [isAdmin, staffAssignedPairs, defaultKtxVal, allAvailableDays, canWriteBlock]);

  const initialKtxVal = useMemo(() => {
    if (worker) return worker.ktx || defaultKtxVal;
    const preKtx = (prefillData?.ktx || '').trim();
    const preDay = (prefillData?.day || '').trim();
    if (!isAdmin && preKtx && preDay && !canWriteBlock(preDay, preKtx)) {
      return defaultKtxVal;
    }
    if (!isAdmin && preKtx && !ktxList.some(k => normKtxText(k) === normKtxText(preKtx))) {
      return defaultKtxVal;
    }
    return preKtx || defaultKtxVal;
  }, [worker, prefillData?.ktx, prefillData?.day, isAdmin, canWriteBlock, defaultKtxVal, ktxList]);

  const initialDayVal = useMemo(() => {
    if (worker) return worker.day || defaultDayVal;
    const preKtx = (prefillData?.ktx || '').trim() || initialKtxVal;
    const preDay = (prefillData?.day || '').trim();
    if (!isAdmin) {
      if (preDay && canWriteBlock(preDay, preKtx || undefined)) return normalizeDayLabel(preDay);
      return defaultDayVal;
    }
    return preDay || defaultDayVal;
  }, [worker, prefillData?.ktx, prefillData?.day, initialKtxVal, isAdmin, canWriteBlock, defaultDayVal]);

  const { register, handleSubmit, watch, setValue, reset, formState: { errors } } = useForm<FormData>({
    defaultValues: worker ? {
      hoVaTen: worker.hoVaTen, maNV: worker.maNV, tieuDoan: worker.tieuDoan,
      ktx: worker.ktx || defaultKtxVal, donVi: worker.donVi || 'XD',
      gioiTinh: worker.gioiTinh || 'Nam', ngaySinh: worker.ngaySinh,
      soDienThoai: worker.soDienThoai, day: worker.day, phongSo: worker.phongSo,
      giuong: worker.giuong, cccd: worker.cccd, hoKhauTinh: worker.hoKhauTinh,
      toTruong: worker.toTruong, sdtToTruong: worker.sdtToTruong,
      ngayVaoKTX: worker.ngayVaoKTX, ngayRaKTX: worker.ngayRaKTX, ghiChu: worker.ghiChu,
      avatar: worker.avatar,
      tamTruStatus: worker.tamTruStatus || 'unregistered',
      cccdNgayCap: worker.cccdNgayCap || '',
      cccdNgayHetHan: worker.cccdNgayHetHan || '',
      cccdNoiCap: worker.cccdNoiCap || '',
      cmndCu: worker.cmndCu || '',
      danToc: worker.danToc || 'Kinh',
      quocTich: worker.quocTich || 'Việt Nam',
      queQuan: worker.queQuan || '',
      ngheNghiep: worker.ngheNghiep || '',
      tamTruLoai: worker.tamTruLoai || 'tam_tru',
      tamTruNgayDK: worker.tamTruNgayDK || '',
      tamTruHetHan: worker.tamTruHetHan || '',
      ngayDuKienRa: worker.ngayDuKienRa || '',
      tamTruMaHoSo: worker.tamTruMaHoSo || '',
    } : {
      ktx: initialKtxVal,
      donVi: prefillData?.donVi || 'XD',
      gioiTinh: prefillData?.gioiTinh || 'Nam',
      day: initialDayVal,
      phongSo: prefillData?.phongSo || '1',
      giuong: prefillData?.giuong || '',
      hoVaTen: prefillData?.hoVaTen || '',
      maNV: prefillData?.maNV || '',
      tieuDoan: prefillData?.tieuDoan || '',
      ngaySinh: prefillData?.ngaySinh || '',
      soDienThoai: prefillData?.soDienThoai || '',
      cccd: prefillData?.cccd || '',
      hoKhauTinh: prefillData?.hoKhauTinh || '',
      toTruong: prefillData?.toTruong || '',
      sdtToTruong: prefillData?.sdtToTruong || '',
      ngayVaoKTX: prefillData?.ngayVaoKTX || '',
      ghiChu: prefillData?.ghiChu || '',
      tamTruStatus: prefillData?.tamTruStatus || 'unregistered',
      cccdNgayCap: prefillData?.cccdNgayCap || '',
      cccdNgayHetHan: prefillData?.cccdNgayHetHan || '',
      cccdNoiCap: prefillData?.cccdNoiCap || '',
      cmndCu: prefillData?.cmndCu || '',
      danToc: prefillData?.danToc || 'Kinh',
      quocTich: prefillData?.quocTich || 'Việt Nam',
      queQuan: prefillData?.queQuan || '',
      ngheNghiep: prefillData?.ngheNghiep || 'Công nhân xây dựng',
      tamTruLoai: prefillData?.tamTruLoai || 'tam_tru',
      tamTruNgayDK: prefillData?.tamTruNgayDK || '',
      tamTruHetHan: prefillData?.tamTruHetHan || '',
      ngayDuKienRa: prefillData?.ngayDuKienRa || '',
      tamTruMaHoSo: prefillData?.tamTruMaHoSo || '',
    },
  });

  // Auto-draft persistence for newly created worker forms (disabled when editing or prefilled from re-entry)
  const {
    hasDraft: hasWorkerDraft,
    draftSavedAt: workerDraftSavedAt,
    saveDraft: saveWorkerDraft,
    consumeDraft: consumeWorkerDraft,
    clearDraft: clearWorkerDraft,
  } = useFormDraft<Partial<FormData>>('new_worker_form', { enabled: !isEdit && !prefillData });

  useEffect(() => {
    if (isEdit) return;
    const subscription = watch(values => {
      const hasMeaningfulInput = Boolean(
        values.hoVaTen?.trim() ||
        values.cccd?.trim() ||
        values.soDienThoai?.trim() ||
        values.maNV?.trim()
      );
      if (hasMeaningfulInput) {
        const { avatar: _omitAvatar, ...safeDraft } = values;
        saveWorkerDraft(safeDraft);
      }
    });
    return () => subscription.unsubscribe();
  }, [isEdit, watch, saveWorkerDraft]);

  const handleRestoreDraft = () => {
    const restored = consumeWorkerDraft();
    if (!restored) return;
    let restoredKtx = restored.ktx || defaultKtxVal;
    let restoredDay = restored.day || defaultDayVal;
    let adjustedForScope = false;
    if (!isAdmin && (!restoredKtx || !restoredDay || !canWriteBlock(restoredDay, restoredKtx))) {
      restoredKtx = defaultKtxVal;
      restoredDay = defaultDayVal;
      adjustedForScope = true;
    }
    reset({
      donVi: 'XD',
      gioiTinh: 'Nam',
      phongSo: '1',
      ...restored,
      ktx: restoredKtx,
      day: restoredDay,
    } as FormData);
    toast.success(
      adjustedForScope
        ? `Đã khôi phục bản nháp và tự chuyển sang dãy phụ trách (${restoredKtx} · ${restoredDay})`
        : 'Đã khôi phục bản nháp công nhân chưa lưu'
    );
  };

  useEffect(() => {
    if (!isEdit || !worker?.id || worker.avatar !== undefined) return;
    let cancelled = false;
    const supabase = createClient();
    void (async () => {
      try {
        const { data } = await supabase
          .from('workers')
          .select('avatar')
          .eq('id', worker.id)
          .maybeSingle();
        if (!cancelled && data && typeof (data as any).avatar === 'string' && (data as any).avatar) {
          setValue('avatar', (data as any).avatar, { shouldDirty: false });
        }
      } catch {
        // ignore lazy avatar fetch failure; undefined preserves DB value on submit
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isEdit, worker?.id, worker?.avatar, setValue]);

  const watchedCheckIn = watch('ngayVaoKTX');
  const watchedCheckOut = watch('ngayRaKTX');
  const watchedNgaySinh = watch('ngaySinh') || '';
  const watchedCccdNgayCap = watch('cccdNgayCap') || '';
  const watchedCccdNgayHetHan = watch('cccdNgayHetHan') || '';
  const watchedCccdNoiCap = watch('cccdNoiCap') || '';
  const watchedTamTruStatus = watch('tamTruStatus') || 'unregistered';
  const watchedTamTruNgayDK = watch('tamTruNgayDK') || '';
  const watchedTamTruHetHan = watch('tamTruHetHan') || '';
  const watchedMaNV = watch('maNV') || '';
  const watchedCccd = watch('cccd') || '';
  const watchedGioiTinh = watch('gioiTinh') || '';
  const watchedDonVi = watch('donVi') || '';
  const watchedTieuDoan = watch('tieuDoan') || '';
  const watchedKtx = watch('ktx') || '';
  const watchedDay = watch('day') || '';
  const watchedPhong = watch('phongSo') || '';
  const watchedGiuong = watch('giuong') || '';
  const previewDays = calcSoNgay(watchedCheckIn || '', watchedCheckOut || '');

  const cccdExpiryStatus = useMemo(
    () => getDateExpiryStatus(watchedCccdNgayHetHan, 30),
    [watchedCccdNgayHetHan]
  );
  const tamTruExpiryStatus = useMemo(
    () => getDateExpiryStatus(watchedTamTruHetHan, 15),
    [watchedTamTruHetHan]
  );
  const suggestedExpiry = useMemo(
    () => suggestCccdExpiryDate(watchedNgaySinh, watchedCccdNgayCap),
    [watchedNgaySinh, watchedCccdNgayCap]
  );
  const suggestedAuthority = useMemo(
    () => suggestCccdIssuingAuthority(watchedCccdNgayCap),
    [watchedCccdNgayCap]
  );

  const [facilitiesCatalog, setFacilitiesCatalog] = useState<FacilityItem[]>([]);
  const [showSmartSuggestions, setShowSmartSuggestions] = useState(false);

  useEffect(() => {
    let active = true;
    fetchFacilitiesList(false)
      .then(list => {
        if (active && list) setFacilitiesCatalog(list);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const smartRoomCandidates = useMemo<RoomAssignmentCandidate[]>(() => {
    if (!showSmartSuggestions || facilitiesCatalog.length === 0) return [];
    const scopedFacilities = isAdmin
      ? facilitiesCatalog
      : facilitiesCatalog.filter(f => canWriteBlock(f.day, f.ktx));
    if (scopedFacilities.length === 0) return [];
    const genderMap = loadSavedRoomGenderMap();
    return suggestOptimalRooms(
      {
        id: worker?.id,
        gioiTinh: watchedGioiTinh,
        donVi: watchedDonVi,
        tieuDoan: watchedTieuDoan,
        ktx: watchedKtx || undefined,
      },
      allWorkers,
      scopedFacilities,
      genderMap,
      { preferPhase1: isAdmin, limit: 4 }
    );
  }, [
    showSmartSuggestions,
    facilitiesCatalog,
    isAdmin,
    canWriteBlock,
    worker?.id,
    watchedGioiTinh,
    watchedDonVi,
    watchedTieuDoan,
    watchedKtx,
    allWorkers,
  ]);

  const applySmartCandidate = (cand: RoomAssignmentCandidate) => {
    setValue('ktx', cand.ktx, { shouldDirty: true });
    setValue('day', cand.day, { shouldDirty: true });
    setValue('phongSo', cand.room, { shouldDirty: true });
    setValue('giuong', cand.firstFreeBed, { shouldDirty: true });
    setShowSmartSuggestions(false);
  };

  const dayList = useMemo(() => {
    const k = watchedKtx.trim();
    const kNorm = normKtxText(k);
    const set = new Set<string>();

    if (!isAdmin) {
      staffAssignedPairs.forEach(p => {
        if (!kNorm || !p.ktx || normKtxText(p.ktx) === kNorm) {
          set.add(p.day);
        }
      });
    }

    if (k) {
      const group = ktxGroups.find(g => normKtxText(g.ktx) === kNorm);
      if (group) {
        group.days.forEach(d => {
          if (isAdmin || canWriteBlock(d, group.ktx)) set.add(d);
        });
      }
      allWorkers.forEach(w => {
        if (normKtxText(w.ktx) === kNorm && w.day) {
          if (isAdmin || canWriteBlock(w.day, w.ktx)) set.add(w.day);
        }
      });
    } else {
      allAvailableDays.forEach(d => {
        if (isAdmin || canWriteBlock(d)) set.add(d);
      });
    }

    if (set.size > 0) return Array.from(set).sort(compareDayNames);
    return isAdmin ? allAvailableDays : [];
  }, [watchedKtx, ktxGroups, allWorkers, allAvailableDays, isAdmin, staffAssignedPairs, canWriteBlock]);

  // Keep staff KTX & Dãy automatically synced to an authorized block when adding new or switching KTX
  useEffect(() => {
    if (isAdmin || isEdit) return;
    if (!watchedKtx.trim() && defaultKtxVal) {
      setValue('ktx', defaultKtxVal, { shouldDirty: false });
      return;
    }
    if (watchedKtx.trim() && dayList.length > 0) {
      const hasValidDay = watchedDay.trim() && canWriteBlock(watchedDay, watchedKtx);
      if (!hasValidDay) {
        setValue('day', dayList[0], { shouldDirty: false });
      }
    }
  }, [isAdmin, isEdit, watchedKtx, watchedDay, defaultKtxVal, dayList, canWriteBlock, setValue]);

  const invalidDateOrder = useMemo(() => {
    const inDt = parseVNDateSafe(watchedCheckIn);
    const outDt = parseVNDateSafe(watchedCheckOut);
    if (!inDt || !outDt) return false;
    return outDt.getTime() < inDt.getTime();
  }, [watchedCheckIn, watchedCheckOut]);

  // Real-time duplicate MaNV / CCCD warning against existing workers
  const duplicateAlerts = useMemo(() => {
    const warnings: { field: string; workerName: string; detail: string }[] = [];
    const cleanMa = watchedMaNV.trim().toLowerCase();
    const isPlaceholderMa = !cleanMa || ['chờ mã', 'cho ma', '-', 'n/a', 'na', '0'].includes(cleanMa);
    const cleanCccd = watchedCccd.replace(/\s+/g, '').trim();

    if (!isPlaceholderMa) {
      const match = allWorkers.find(
        w => w.id !== worker?.id && (w.maNV || '').trim().toLowerCase() === cleanMa
      );
      if (match) {
        warnings.push({
          field: 'Mã NV',
          workerName: match.hoVaTen,
          detail: `${match.ktx || 'KTX?'} · ${match.day || ''} · P.${match.phongSo || '?'}`,
        });
      }
    }

    if (cleanCccd.length >= 8) {
      const match = allWorkers.find(
        w => w.id !== worker?.id && (w.cccd || '').replace(/\s+/g, '').trim() === cleanCccd
      );
      if (match) {
        warnings.push({
          field: 'CCCD',
          workerName: match.hoVaTen,
          detail: `${match.ktx || 'KTX?'} · ${match.day || ''} · P.${match.phongSo || '?'}`,
        });
      }
    }

    return warnings;
  }, [allWorkers, worker?.id, watchedMaNV, watchedCccd]);

  const hasActiveCccdDup = useMemo(() => {
    const cleanCccd = watchedCccd.replace(/\s+/g, '').trim();
    if (cleanCccd.length < 8) return false;
    return allWorkers.some(
      w =>
        w.id !== worker?.id &&
        !(w.ngayRaKTX || '').trim() &&
        (w.cccd || '').replace(/\s+/g, '').trim() === cleanCccd
    );
  }, [allWorkers, worker?.id, watchedCccd]);

  const blacklistHit = useMemo(() => {
    if (isEdit) return null;
    const res = matchBlacklistInMemory(blacklistRecords, watchedCccd, watchedMaNV);
    return res.isBanned ? (res.matchedRecord ?? null) : null;
  }, [isEdit, blacklistRecords, watchedCccd, watchedMaNV]);

  useEffect(() => {
    setConfirmDuplicateCccd(false);
    setConfirmBlacklistOverride(false);
  }, [watchedCccd, watchedMaNV]);

  // Live room bed availability for quick-pick empty beds
  const [bedAvail, setBedAvail] = useState<RoomBedAvailability | null>(null);
  const [loadingBeds, setLoadingBeds] = useState(false);

  const roomOccupants = useMemo(() => {
    const k = watchedKtx.trim();
    const d = watchedDay.trim();
    const p = normalizeRoomLabel(watchedPhong);
    if (!k || !d || !p) return [];
    return allWorkers.filter(
      w => w.id !== worker?.id && w.ktx?.trim() === k && w.day?.trim() === d && normalizeRoomLabel(w.phongSo) === p
    );
  }, [allWorkers, worker?.id, watchedKtx, watchedDay, watchedPhong]);

  useEffect(() => {
    const k = watchedKtx.trim();
    const d = watchedDay.trim();
    const p = watchedPhong.trim();
    if (!k || !d || !p) {
      setBedAvail(null);
      return;
    }
    let active = true;
    setLoadingBeds(true);
    fetchRoomBedAvailability(k, d, p)
      .then(res => { if (active) setBedAvail(res); })
      .catch(() => { if (active) setBedAvail(null); })
      .finally(() => { if (active) setLoadingBeds(false); });
    return () => { active = false; };
  }, [watchedKtx, watchedDay, watchedPhong]);

  const conflictingOccupant = useMemo(() => {
    const normBed = normalizeBedLabel(watchedGiuong);
    if (!normBed) return null;
    return roomOccupants.find(w => normalizeBedLabel(w.giuong) === normBed) || null;
  }, [roomOccupants, watchedGiuong]);

  const isSameExistingBed = useMemo(() => {
    if (!worker) return false;
    return (
      (worker.ktx || '').trim() === watchedKtx.trim() &&
      (worker.day || '').trim() === watchedDay.trim() &&
      normalizeRoomLabel(worker.phongSo) === normalizeRoomLabel(watchedPhong) &&
      normalizeBedLabel(worker.giuong) === normalizeBedLabel(watchedGiuong)
    );
  }, [worker, watchedKtx, watchedDay, watchedPhong, watchedGiuong]);

  const selectedBedEntry = useMemo(() => {
    const normBed = normalizeBedLabel(watchedGiuong);
    if (!normBed || !bedAvail?.allBeds) return null;
    return bedAvail.allBeds.find(b => b.giuong === normBed) || null;
  }, [bedAvail, watchedGiuong]);

  const isMaintenanceBed = selectedBedEntry?.status === 'maintenance';
  const isOccupiedBedConflict = Boolean(conflictingOccupant) || (selectedBedEntry?.status === 'occupied' && !isSameExistingBed);

  const roomGenderWarning = useMemo(() => {
    const k = watchedKtx.trim();
    const d = watchedDay.trim();
    const p = normalizeRoomLabel(watchedPhong);
    const workerG = normalizeGender(watchedGioiTinh);
    if (!k || !d || !p || (workerG !== 'nam' && workerG !== 'nu')) return null;

    const savedMap = loadSavedRoomGenderMap();
    const saved = savedMap[`${k}||${d}||${p}`] || savedMap[`${k}||${d}||${watchedPhong.trim()}`];
    if (saved === 'male' && workerG === 'nu') {
      return `Phòng ${p} đang được gán là Phòng Nam, khác giới tính công nhân (Nữ).`;
    }
    if (saved === 'female' && workerG === 'nam') {
      return `Phòng ${p} đang được gán là Phòng Nữ, khác giới tính công nhân (Nam).`;
    }

    const oppCount = roomOccupants.filter(occ => {
      const og = normalizeGender(occ.gioiTinh);
      return (og === 'nam' || og === 'nu') && og !== workerG;
    }).length;
    if (oppCount > 0) {
      return `Phòng ${p} hiện đang có ${oppCount} công nhân ${workerG === 'nam' ? 'Nữ' : 'Nam'}.`;
    }
    return null;
  }, [watchedKtx, watchedDay, watchedPhong, watchedGioiTinh, roomOccupants]);

  useEffect(() => {
    setConfirmGenderMismatch(false);
  }, [watchedKtx, watchedDay, watchedPhong, watchedGioiTinh]);

  const staffBlockUnauthorized = useMemo(() => {
    if (isAdmin) return false;
    const k = normalizeKtxLabel(watchedKtx);
    const d = normalizeDayLabel(watchedDay);
    if (!d) return true;
    return !canWriteBlock(d, k || undefined);
  }, [isAdmin, watchedKtx, watchedDay, canWriteBlock]);

  const submitBlockedReason = useMemo(() => {
    if (staffBlockUnauthorized) {
      if (assignedBlocks.length === 0) {
        return 'Tài khoản chưa được gán dãy phụ trách — vui lòng liên hệ Quản trị viên để cấp quyền';
      }
      const k = normalizeKtxLabel(watchedKtx);
      const d = normalizeDayLabel(watchedDay);
      return `Bạn không có quyền ghi vào ${[k, d].filter(Boolean).join(' - ') || 'dãy chưa chọn'} (Phạm vi phụ trách: ${assignedScopeSummary})`;
    }
    if (blacklistHit && (!isAdmin || !confirmBlacklistOverride)) {
      return isAdmin
        ? 'Công nhân thuộc Danh sách Đen — cần tick xác nhận ngoại lệ của Quản trị viên'
        : 'Công nhân thuộc Danh sách Đen — Chuyên viên không được phép thêm vào KTX';
    }
    if (invalidDateOrder) return 'Ngày ra KTX không thể nhỏ hơn Ngày vào KTX';
    if (isMaintenanceBed) return `Giường ${normalizeBedLabel(watchedGiuong)} đang bảo trì, hãy chọn giường khác`;
    if (isOccupiedBedConflict) {
      return conflictingOccupant
        ? `Giường ${normalizeBedLabel(watchedGiuong)} đang có ${conflictingOccupant.hoVaTen} ở`
        : `Giường ${normalizeBedLabel(watchedGiuong)} đã có người ở`;
    }
    if (hasActiveCccdDup && !confirmDuplicateCccd) return 'Cần tick xác nhận trùng CCCD trước khi lưu';
    if (roomGenderWarning && !confirmGenderMismatch) return 'Cần tick xác nhận khác giới tính phòng trước khi lưu';
    return null;
  }, [
    staffBlockUnauthorized,
    assignedBlocks.length,
    assignedScopeSummary,
    watchedKtx,
    watchedDay,
    blacklistHit,
    isAdmin,
    confirmBlacklistOverride,
    invalidDateOrder,
    isMaintenanceBed,
    isOccupiedBedConflict,
    conflictingOccupant,
    watchedGiuong,
    hasActiveCccdDup,
    confirmDuplicateCccd,
    roomGenderWarning,
    confirmGenderMismatch,
  ]);

  const handleScanned = (parsed: CCCDData | null) => {
    setShowScanner(false);
    if (parsed) {
      if (parsed.cccd) setValue('cccd', parsed.cccd, { shouldDirty: true });
      if (parsed.cmndCu) setValue('cmndCu', parsed.cmndCu, { shouldDirty: true });
      if (parsed.hoVaTen) setValue('hoVaTen', parsed.hoVaTen, { shouldDirty: true });
      if (parsed.ngaySinh) setValue('ngaySinh', parsed.ngaySinh, { shouldDirty: true });
      if (parsed.gioiTinh) setValue('gioiTinh', parsed.gioiTinh as 'Nam' | 'Nữ', { shouldDirty: true });
      if (parsed.hoKhauTinh) setValue('hoKhauTinh', parsed.hoKhauTinh, { shouldDirty: true });
      if (parsed.cccdNgayCap) setValue('cccdNgayCap', parsed.cccdNgayCap, { shouldDirty: true });
      if (parsed.cccdNgayHetHan) setValue('cccdNgayHetHan', parsed.cccdNgayHetHan, { shouldDirty: true });
      if (parsed.cccdNoiCap) setValue('cccdNoiCap', parsed.cccdNoiCap, { shouldDirty: true });
      setScanSuccess(true);
      setTimeout(() => setScanSuccess(false), 3000);

      // Instant Blacklist & Duplicate CCCD alert right upon scanning
      const cleanCccd = (parsed.cccd || '').replace(/\s+/g, '').trim();
      if (cleanCccd.length >= 8) {
        const blCheck = matchBlacklistInMemory(blacklistRecords, cleanCccd, '');
        if (blCheck.isBanned) {
          toast.error(`CẢNH BÁO BLACKLIST: ${parsed.hoVaTen || cleanCccd} đang bị hạn chế nhập trú (${blCheck.matchedRecord?.reason || 'Danh sách đen'})!`, { duration: 6500 });
        } else {
          const dup = allWorkers.find(
            w => w.id !== worker?.id && !(w.ngayRaKTX || '').trim() && (w.cccd || '').replace(/\s+/g, '').trim() === cleanCccd
          );
          if (dup) {
            toast.warning(`Phát hiện trùng CCCD: ${dup.hoVaTen} đang ở ${dup.ktx} · ${dup.day} · P.${dup.phongSo}`, { duration: 5500 });
          } else {
            toast.success(`Đã đọc CCCD: ${parsed.hoVaTen || cleanCccd}`);
          }
        }
      }
    }
  };

  const onSubmit = async (data: FormData) => {
    if (submitBlockedReason) return;
    setSaving(true);
    try {
      const normalizedKtx = normalizeKtxLabel(data.ktx || '');
      const normalizedDay = normalizeDayLabel(data.day || '');
      const saved: Worker = {
        ...data,
        ktx: normalizedKtx,
        day: normalizedDay,
        id: worker?.id ?? `new-${Date.now()}`,
        stt: worker?.stt ?? 0,
        khoaTraCuu: `${normalizedKtx}|${normalizedDay}|${data.phongSo || ''}`,
        avatar: data.avatar !== undefined ? data.avatar : worker?.avatar,
      };
      const result = await onSave(saved);
      if (!isEdit && result !== false) clearWorkerDraft();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {showScanner && <CCCDScanner onScanned={handleScanned} onClose={() => setShowScanner(false)} />}
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 modal-backdrop-scrim fade-in" onClick={onClose}>
        <div
          onClick={e => e.stopPropagation()}
          className="sheet-enter-bottom bg-surf border-t sm:border border-bdr2 rounded-t-3xl sm:rounded-2xl shadow-2xl w-full sm:max-w-2xl max-h-[93vh] sm:max-h-[92vh] flex flex-col overflow-hidden"
        >
          <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-act/40 shrink-0">
            <span className="w-10 h-1 rounded-full bg-bdr3" />
          </div>
          <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-bdr bg-act/40 shrink-0">
            <h2 className="text-sm sm:text-base font-extrabold text-tx truncate pr-2">
              {isEdit ? `Chỉnh sửa: ${worker.hoVaTen}` : 'Thêm Công Nhân Mới'}
            </h2>
            <button type="button" onClick={onClose} className="p-2 rounded-xl hover:bg-act text-mu hover:text-tx transition-colors shrink-0"><X size={16} /></button>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto scrollbar-thin px-4 sm:px-5 py-4 space-y-5">
              {!isEdit && hasWorkerDraft && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-bdg/60 border border-bdr2 text-xs">
                  <div className="flex items-center gap-2 text-tx font-medium">
                    <RotateCcw size={13} className="text-lnk shrink-0" />
                    <span>
                      Có bản nháp chưa lưu ({formatDraftAgeVN(workerDraftSavedAt)}). Bạn muốn khôi phục không?
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRestoreDraft}
                      className="px-2.5 py-1 rounded-lg bg-pri2 text-white font-semibold hover:opacity-90 cursor-pointer"
                    >
                      Khôi phục
                    </button>
                    <button
                      type="button"
                      onClick={clearWorkerDraft}
                      className="px-2 py-1 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer"
                    >
                      Bỏ qua
                    </button>
                  </div>
                </div>
              )}

              {/* Thông tin cá nhân */}
              <div>
                <div className="flex items-center justify-between mb-3 pb-1 border-b border-border">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Thông tin cá nhân</p>
                  <button
                    type="button"
                    onClick={() => setShowScanner(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold transition-colors"
                  >
                    <ScanLine size={13} />
                    Quét CCCD
                  </button>
                </div>
                {scanSuccess && (
                  <div className="flex items-center gap-2 mb-3 px-3 py-2 bg-okbg border border-bdr2 rounded-lg text-xs text-ok">
                    <CheckCircle2 size={13} />
                    Đã tự động điền thông tin từ CCCD
                  </div>
                )}
                {blacklistHit && (
                  <div className="mb-3 px-3.5 py-3 tint-dgr border border-dgr rounded-xl text-xs space-y-2">
                    <div className="flex items-start gap-2">
                      <ShieldAlert size={15} className="text-dgr shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-extrabold text-dgr uppercase">
                          CẢNH BÁO AN NINH — THUỘC DANH SÁCH ĐEN (BLACKLIST)
                        </p>
                        <p className="text-tx font-semibold">
                          {blacklistHit.ho_va_ten} · CCCD: <span className="font-mono">{blacklistHit.cccd}</span>
                        </p>
                        <p className="text-dgr">Lý do cấm: {blacklistHit.reason}</p>
                      </div>
                    </div>
                    {isAdmin ? (
                      <label className="flex items-center gap-2 pt-2 border-t border-dgr/30 cursor-pointer select-none text-tx font-semibold">
                        <input
                          type="checkbox"
                          checked={confirmBlacklistOverride}
                          onChange={e => setConfirmBlacklistOverride(e.target.checked)}
                          className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                        />
                        <span>Quản trị viên xác nhận ngoại lệ cho phép thêm lại công nhân này</span>
                      </label>
                    ) : (
                      <p className="pt-1.5 border-t border-dgr/30 text-[11px] font-bold text-dgr">
                        Chuyên viên không được phép xếp phòng cho đối tượng thuộc Danh sách Đen.
                      </p>
                    )}
                  </div>
                )}
                {duplicateAlerts.length > 0 && (
                  <div className="mb-3 px-3 py-2.5 tint-wn border border-wn/40 rounded-lg text-xs text-wn space-y-2">
                    <div className="space-y-1">
                      {duplicateAlerts.map((dup, i) => (
                        <div key={`${dup.field}-${i}`} className="flex items-start gap-1.5">
                          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                          <span>
                            Trùng <strong>{dup.field}</strong> với công nhân{' '}
                            <strong className="text-foreground">{dup.workerName}</strong> ({dup.detail})
                          </span>
                        </div>
                      ))}
                    </div>
                    {hasActiveCccdDup && (
                      <label className="flex items-center gap-2 pt-1.5 border-t border-wn/30 cursor-pointer select-none text-tx font-medium">
                        <input
                          type="checkbox"
                          checked={confirmDuplicateCccd}
                          onChange={e => setConfirmDuplicateCccd(e.target.checked)}
                          className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                        />
                        <span>Xác nhận đây không phải hồ sơ trùng và vẫn muốn lưu CCCD này</span>
                      </label>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 form-group">
                    <label className="label-field">Họ và Tên</label>
                    <input {...register('hoVaTen')} className="input-field" placeholder="VD: Nguyễn Văn An" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Mã nhân viên</label>
                    <input {...register('maNV')} className="input-field font-tabular" placeholder="VD: 4218645 hoặc Chờ mã" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Giới tính</label>
                    <select {...register('gioiTinh')} className="input-field">
                      <option value="">-- Chọn giới tính --</option>
                      <option value="Nam">Nam</option>
                      <option value="Nữ">Nữ</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Ngày sinh</label>
                    <input {...register('ngaySinh')} className="input-field font-tabular" placeholder="VD: 15/06/1990" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Số điện thoại</label>
                    <input {...register('soDienThoai')} type="tel" className="input-field font-tabular" placeholder="VD: 0912345678" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Số CCCD (12 số)</label>
                    <input {...register('cccd')} className="input-field font-tabular font-mono" placeholder="12 chữ số" maxLength={12} />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Số CMND cũ (9 số, nếu có)</label>
                    <input {...register('cmndCu')} className="input-field font-tabular font-mono" placeholder="Tự điền khi quét QR" maxLength={12} />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Ngày cấp CCCD</label>
                    <input
                      {...register('cccdNgayCap')}
                      className="input-field font-tabular"
                      placeholder="DD/MM/YYYY"
                      onBlur={e => {
                        const val = e.target.value.trim();
                        if (!val) return;
                        const autoExp = suggestCccdExpiryDate(watchedNgaySinh, val);
                        const autoAuth = suggestCccdIssuingAuthority(val);
                        if (autoExp && !watchedCccdNgayHetHan.trim()) {
                          setValue('cccdNgayHetHan', autoExp, { shouldDirty: true });
                        }
                        if (autoAuth && !watchedCccdNoiCap.trim()) {
                          setValue('cccdNoiCap', autoAuth, { shouldDirty: true });
                        }
                      }}
                    />
                  </div>
                  <div className="form-group">
                    <div className="flex items-center justify-between gap-1">
                      <label className="label-field">Có giá trị đến (Hết hạn)</label>
                      {suggestedExpiry && suggestedExpiry !== watchedCccdNgayHetHan && (
                        <button
                          type="button"
                          onClick={() => setValue('cccdNgayHetHan', suggestedExpiry, { shouldDirty: true })}
                          className="text-[10px] font-bold text-lnk hover:underline cursor-pointer"
                          title="Tự tính theo mốc 25/40/60 tuổi (Luật Căn cước 2023)"
                        >
                          Gợi ý: {suggestedExpiry}
                        </button>
                      )}
                    </div>
                    <input {...register('cccdNgayHetHan')} className="input-field font-tabular" placeholder="DD/MM/YYYY hoặc Không thời hạn" />
                    {watchedCccdNgayHetHan.trim() && cccdExpiryStatus.state !== 'unknown' && (
                      <p className={`text-[11px] font-semibold mt-1 ${
                        cccdExpiryStatus.state === 'expired'
                          ? 'text-dgr'
                          : cccdExpiryStatus.state === 'expiring'
                          ? 'text-wn'
                          : 'text-ok'
                      }`}>
                        {cccdExpiryStatus.state === 'expired' ? '⚠ ' : cccdExpiryStatus.state === 'expiring' ? '⏳ ' : '✓ '}
                        {cccdExpiryStatus.label}
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-2 form-group">
                    <div className="flex items-center justify-between gap-1">
                      <label className="label-field">Nơi cấp CCCD</label>
                      {suggestedAuthority && suggestedAuthority !== watchedCccdNoiCap && (
                        <button
                          type="button"
                          onClick={() => setValue('cccdNoiCap', suggestedAuthority, { shouldDirty: true })}
                          className="text-[10px] font-bold text-lnk hover:underline cursor-pointer"
                        >
                          Gợi ý: {suggestedAuthority}
                        </button>
                      )}
                    </div>
                    <input
                      {...register('cccdNoiCap')}
                      list="cccd-authority-list"
                      className="input-field"
                      placeholder="VD: Cục Cảnh sát QLHC về TTXH hoặc Bộ Công an"
                    />
                    <datalist id="cccd-authority-list">
                      {CCCD_ISSUING_AUTHORITIES.map(a => <option key={a} value={a} />)}
                    </datalist>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Dân tộc</label>
                    <input {...register('danToc')} list="vn-ethnic-list" className="input-field" placeholder="VD: Kinh" />
                    <datalist id="vn-ethnic-list">
                      {VN_ETHNIC_GROUPS.map(g => <option key={g} value={g} />)}
                    </datalist>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Quốc tịch</label>
                    <input {...register('quocTich')} list="vn-nationality-list" className="input-field" placeholder="VD: Việt Nam" />
                    <datalist id="vn-nationality-list">
                      {VN_NATIONALITIES.map(n => <option key={n} value={n} />)}
                    </datalist>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Nghề nghiệp / Lý do lưu trú</label>
                    <input {...register('ngheNghiep')} list="occupation-list" className="input-field" placeholder="VD: Công nhân xây dựng" />
                    <datalist id="occupation-list">
                      {OCCUPATION_SUGGESTIONS.map(o => <option key={o} value={o} />)}
                    </datalist>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Quê quán (theo CCCD)</label>
                    <input {...register('queQuan')} className="input-field" placeholder="VD: Xã A, Huyện B, Tỉnh C" />
                  </div>
                  <div className="sm:col-span-2 form-group">
                    <label className="label-field">Địa chỉ thường trú (Hộ khẩu đầy đủ — dùng khai Mẫu CT01 / ASM)</label>
                    <input {...register('hoKhauTinh')} className="input-field" placeholder="VD: Ấp 17, Xã Khánh Lâm, Huyện U Minh, Cà Mau" />
                  </div>
                </div>
              </div>

              {/* Thông tin KTX */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-3 pb-1 border-b border-border">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Thông tin KTX
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowSmartSuggestions(v => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-bdg hover:opacity-90 border border-bdr2 text-[11px] font-bold text-lnk transition-colors cursor-pointer"
                    title="Tự gợi ý phòng & giường trống tối ưu theo giới tính, đơn vị và GĐ 1 (Dãy 1–3)"
                  >
                    <Sparkles size={12} />
                    <span>Gợi ý phòng thông minh</span>
                  </button>
                </div>

                {!isAdmin && (
                  <div
                    className={`mb-3 px-3 py-2 rounded-lg border text-xs flex items-start gap-2 ${
                      assignedBlocks.length === 0
                        ? 'tint-wn border-wn/40 text-wn'
                        : 'bg-bdg/60 border-bdr2 text-tx'
                    }`}
                  >
                    <ShieldAlert size={14} className={`shrink-0 mt-0.5 ${assignedBlocks.length === 0 ? 'text-wn' : 'text-lnk'}`} />
                    <span>
                      {assignedBlocks.length === 0 ? (
                        <>Tài khoản của bạn chưa được phân công dãy phụ trách. Vui lòng liên hệ Quản trị viên để cấp quyền.</>
                      ) : (
                        <>
                          Phạm vi phụ trách của bạn: <strong className="text-lnk">{assignedScopeSummary}</strong>
                        </>
                      )}
                    </span>
                  </div>
                )}

                {showSmartSuggestions && (
                  <div className="mb-3 p-3 rounded-xl bg-act/60 border border-bdr2 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-tx">
                        Đề xuất phòng tối ưu ({watchedGioiTinh || 'Chưa chọn GT'} · {isAdmin ? 'Ưu tiên GĐ 1' : 'Trong phạm vi phụ trách'})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowSmartSuggestions(false)}
                        className="text-mu hover:text-tx"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    {smartRoomCandidates.length === 0 ? (
                      <p className="text-xs text-mu">
                        {isAdmin
                          ? 'Không tìm thấy phòng trống phù hợp với giới tính hoặc KTX đang chọn.'
                          : 'Không tìm thấy phòng trống phù hợp trong dãy bạn phụ trách.'}
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {smartRoomCandidates.map(c => (
                          <button
                            key={`${c.ktx}-${c.day}-${c.room}`}
                            type="button"
                            onClick={() => applySmartCandidate(c)}
                            className="p-2.5 rounded-lg bg-surf hover:bg-bdg/40 border border-bdr hover:border-pri2 text-left transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-1 text-xs font-bold text-tx">
                              <span>
                                {c.day} · {formatRoomDisplay(c.room)} · G.{c.firstFreeBed}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-ok">
                                Còn {c.availableSlots}/{c.capacity}
                              </span>
                            </div>
                            <p className="text-[11px] text-mu mt-0.5 truncate">
                              {c.reasons.slice(0, 2).join(' · ') || c.ktx}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  <div className="form-group">
                    <label className="label-field">KTX</label>
                    {!isAdmin && ktxList.length > 0 ? (
                      <select {...register('ktx')} className="input-field">
                        {watchedKtx && !ktxList.some(k => normKtxText(k) === normKtxText(watchedKtx)) && (
                          <option value={watchedKtx}>{watchedKtx}</option>
                        )}
                        {ktxList.map(k => (
                          <option key={k} value={k}>{k}</option>
                        ))}
                      </select>
                    ) : (
                      <>
                        <input {...register('ktx')} className="input-field" list="ktx-list" placeholder="VD: KTX Phước Vĩnh Tây" />
                        <datalist id="ktx-list">{ktxList.map(k => <option key={k} value={k} />)}</datalist>
                      </>
                    )}
                  </div>
                  <div className="form-group">
                    <label className="label-field">Tiểu đoàn / Trung đoàn</label>
                    <input {...register('tieuDoan')} className="input-field" list="platoon-list" placeholder="VD: 8, 111, 113..." />
                    <datalist id="platoon-list">
                      <option value="" />
                      {platoonList.map(p => <option key={p} value={p} />)}
                    </datalist>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Dãy nhà</label>
                    {!isAdmin && dayList.length > 0 ? (
                      <select {...register('day')} className="input-field">
                        {watchedDay && !dayList.includes(watchedDay) && (
                          <option value={watchedDay}>{watchedDay} (Ngoài phạm vi)</option>
                        )}
                        {dayList.map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    ) : (
                      <>
                        <input {...register('day')} className="input-field" list="day-list" placeholder="VD: Dãy 3" />
                        <datalist id="day-list">{dayList.map(d => <option key={d} value={d} />)}</datalist>
                      </>
                    )}
                  </div>
                  <div className="form-group">
                    <label className="label-field">Phòng số</label>
                    <input {...register('phongSo')} className="input-field font-tabular" placeholder="VD: 1, 2, 3..." />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Số giường</label>
                    <input {...register('giuong')} className="input-field font-tabular" placeholder="VD: 1–20" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Đơn vị</label>
                    <input {...register('donVi')} className="input-field" placeholder="VD: XD" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Ngày vào KTX</label>
                    <input {...register('ngayVaoKTX')} className="input-field font-tabular" placeholder="VD: 8/19/2026" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Ngày ra KTX</label>
                    <input {...register('ngayRaKTX')} className="input-field font-tabular" placeholder="Để trống nếu còn ở" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Số ngày lưu trú</label>
                    <div className="input-field bg-muted/50 text-muted-foreground text-xs flex items-center">
                      {previewDays !== null ? `${previewDays} ngày (tự tính)` : 'Tự động tính từ ngày vào'}
                    </div>
                  </div>
                </div>

                {watchedKtx.trim() && watchedDay.trim() && watchedPhong.trim() && (
                  <div className="mt-3 rounded-lg bg-muted/40 border border-border p-2.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-muted-foreground font-medium">
                        Phòng {normalizeRoomLabel(watchedPhong)} ({watchedKtx.trim()} · {watchedDay.trim()}): Đang ở {roomOccupants.length} người
                      </span>
                      {loadingBeds ? (
                        <span className="text-muted-foreground">Đang kiểm tra giường...</span>
                      ) : bedAvail && bedAvail.capacity > 0 ? (
                        <span className={bedAvail.emptyBeds.length > 0 ? 'text-ok font-semibold' : 'text-dgr font-semibold'}>
                          Trống {bedAvail.emptyBeds.length}/{bedAvail.capacity} giường
                        </span>
                      ) : null}
                    </div>
                    {invalidDateOrder && (
                      <div className="flex items-center gap-1.5 text-dgr font-medium">
                        <AlertCircle size={12} className="shrink-0" />
                        <span>Ngày ra KTX ({watchedCheckOut}) không thể trước Ngày vào KTX ({watchedCheckIn}).</span>
                      </div>
                    )}
                    {isMaintenanceBed && (
                      <div className="flex items-center gap-1.5 text-dgr font-medium">
                        <AlertCircle size={12} className="shrink-0" />
                        <span>Giường {normalizeBedLabel(watchedGiuong)} đang trong trạng thái bảo trì, không thể xếp người ở.</span>
                      </div>
                    )}
                    {!isMaintenanceBed && isOccupiedBedConflict && (
                      <div className="flex items-center gap-1.5 text-dgr font-medium">
                        <AlertCircle size={12} className="shrink-0" />
                        <span>
                          {conflictingOccupant
                            ? <>Giường {normalizeBedLabel(watchedGiuong)} đang có <strong>{conflictingOccupant.hoVaTen}</strong> ở.</>
                            : <>Giường {normalizeBedLabel(watchedGiuong)} đang có người sử dụng trên sơ đồ giường.</>}
                        </span>
                      </div>
                    )}
                    {roomGenderWarning && (
                      <div className="p-2 rounded-lg tint-wn border border-wn/40 text-wn space-y-1.5">
                        <div className="flex items-start gap-1.5 font-medium">
                          <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                          <span>{roomGenderWarning}</span>
                        </div>
                        <label className="flex items-center gap-2 cursor-pointer select-none text-tx font-medium">
                          <input
                            type="checkbox"
                            checked={confirmGenderMismatch}
                            onChange={e => setConfirmGenderMismatch(e.target.checked)}
                            className="w-3.5 h-3.5 accent-amber-500 rounded cursor-pointer"
                          />
                          <span>Xác nhận vẫn xếp vào phòng này</span>
                        </label>
                      </div>
                    )}
                    {!loadingBeds && bedAvail && bedAvail.emptyBeds.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {bedAvail.emptyBeds.slice(0, 14).map(b => {
                          const selected = normalizeBedLabel(watchedGiuong) === b;
                          return (
                            <button
                              key={b}
                              type="button"
                              onClick={() => setValue('giuong', b, { shouldDirty: true })}
                              className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border transition-colors ${
                                selected
                                  ? 'bg-primary text-primary-foreground border-primary'
                                  : 'bg-background text-foreground border-border hover:border-primary'
                              }`}
                            >
                              G.{b}
                            </button>
                          );
                        })}
                        {bedAvail.emptyBeds.length > 14 && (
                          <span className="text-[11px] text-muted-foreground self-center">
                            +{bedAvail.emptyBeds.length - 14} giường khác
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Hồ sơ Pháp lý Tạm trú (CT01 / ASM) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-3 pb-1 border-b border-border">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                    <CalendarClock size={13} className="text-pri2" />
                    Hồ sơ pháp lý tạm trú / Lưu trú (CT01 &amp; ASM)
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="form-group">
                    <label className="label-field">Trạng thái khai báo Công an</label>
                    <select {...register('tamTruStatus')} className="input-field">
                      <option value="unregistered">Chưa đăng ký / Chưa khai báo</option>
                      <option value="registered">Đã đăng ký tạm trú / lưu trú</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="label-field">Hình thức lưu trú</label>
                    <select {...register('tamTruLoai')} className="input-field">
                      {TAM_TRU_TYPES.map(t => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <div className="flex items-center justify-between gap-1">
                      <label className="label-field">Ngày ĐK tạm trú</label>
                      <button
                        type="button"
                        onClick={() => {
                          const today = getTodayDDMMYYYY();
                          setValue('tamTruNgayDK', today, { shouldDirty: true });
                          if (watchedTamTruStatus !== 'registered') {
                            setValue('tamTruStatus', 'registered', { shouldDirty: true });
                          }
                        }}
                        className="text-[10px] font-bold text-lnk hover:underline cursor-pointer"
                      >
                        Hôm nay
                      </button>
                    </div>
                    <input {...register('tamTruNgayDK')} className="input-field font-tabular" placeholder="DD/MM/YYYY" />
                  </div>
                  <div className="form-group">
                    <div className="flex items-center justify-between gap-1">
                      <label className="label-field">Hạn tạm trú đến ngày</label>
                      <div className="flex items-center gap-1.5">
                        {[
                          { label: '+6T', m: 6 },
                          { label: '+1N', m: 12 },
                          { label: '+2N', m: 24 },
                        ].map(p => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() =>
                              setValue('tamTruHetHan', addMonthsToDateDDMMYYYY(watchedTamTruNgayDK, p.m), { shouldDirty: true })
                            }
                            className="text-[10px] font-bold text-lnk hover:underline cursor-pointer"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input {...register('tamTruHetHan')} className="input-field font-tabular" placeholder="DD/MM/YYYY (tối đa 2 năm)" />
                    {watchedTamTruHetHan.trim() && tamTruExpiryStatus.state !== 'unknown' && (
                      <p className={`text-[11px] font-semibold mt-1 ${
                        tamTruExpiryStatus.state === 'expired'
                          ? 'text-dgr'
                          : tamTruExpiryStatus.state === 'expiring'
                          ? 'text-wn'
                          : 'text-ok'
                      }`}>
                        {tamTruExpiryStatus.state === 'expired' ? '⚠ ' : tamTruExpiryStatus.state === 'expiring' ? '⏳ ' : '✓ '}
                        {tamTruExpiryStatus.label}
                      </p>
                    )}
                  </div>
                  <div className="form-group">
                    <label className="label-field">Dự kiến lưu trú đến ngày (ASM)</label>
                    <input {...register('ngayDuKienRa')} className="input-field font-tabular" placeholder="DD/MM/YYYY (VD: hết hạn hợp đồng)" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">Mã hồ sơ DVC / Biên nhận</label>
                    <input {...register('tamTruMaHoSo')} className="input-field font-mono" placeholder="VD: H21.15-261205-0012" />
                  </div>
                </div>
              </div>

              {/* Tổ trưởng */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 pb-1 border-b border-border">Thông tin tổ trưởng</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="form-group">
                    <label className="label-field">Họ tên tổ trưởng</label>
                    <input {...register('toTruong')} className="input-field" placeholder="VD: Nguyễn Văn Bình" />
                  </div>
                  <div className="form-group">
                    <label className="label-field">SĐT tổ trưởng</label>
                    <input {...register('sdtToTruong')} type="tel" className="input-field font-tabular" placeholder="VD: 0912345678" />
                  </div>
                </div>
              </div>

              {/* Ghi chú */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 pb-1 border-b border-border">Ghi chú</p>
                <div className="form-group">
                  <textarea {...register('ghiChu')} rows={3} className="input-field resize-none" placeholder="Ghi chú thêm..." />
                </div>
              </div>
            </div>

            <div className="shrink-0 bg-surf border-t border-bdr px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {submitBlockedReason ? (
                <span className="text-[11px] font-semibold text-dgr leading-snug">
                  ⚠ {submitBlockedReason}
                </span>
              ) : (
                <span className="hidden sm:inline" />
              )}
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button type="button" onClick={onClose} className="btn-secondary flex-1 sm:flex-none justify-center text-xs">Hủy bỏ</button>
                <button
                  type="submit"
                  disabled={saving || Boolean(submitBlockedReason)}
                  className="btn-glow-primary flex-1 sm:flex-none px-4 py-2 rounded-xl text-xs font-bold min-w-[120px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? <><Loader2 size={13} className="animate-spin" />Đang lưu...</> : <><Save size={13} />{isEdit ? 'Lưu thay đổi' : 'Thêm công nhân'}</>}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}