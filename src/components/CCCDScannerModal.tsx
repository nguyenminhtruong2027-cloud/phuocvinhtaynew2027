'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  X,
  ScanLine,
  Camera,
  ImagePlus,
  Loader2,
  Flashlight,
  FlashlightOff,
  ZoomIn,
  Sparkles,
  FileText,
  Check,
  RefreshCw,
  AlertTriangle,
  Focus,
} from 'lucide-react';
import {
  decodeCCCDFromVideoFrame,
  decodeCCCDFromCanvasDeep,
  decodeCCCDFromImageFile,
  extractCCCDWithOCR,
  type DecodedCCCDData,
} from '@/lib/cccdQrDecoder';

interface CCCDScannerModalProps {
  /** Called when QR or OCR produces data (partial data possible in OCR mode) */
  onScanned: (data: Partial<DecodedCCCDData>) => void;
  onClose: () => void;
  /** Initial tab: 'qr' (default) or 'ocr' */
  initialMode?: 'qr' | 'ocr';
  /** Allow switching to OCR tab (default: true) */
  allowOcr?: boolean;
}

type MediaTrackCapabilitiesWithExtras = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: { min: number; max: number; step?: number };
  focusMode?: string[];
};

export default function CCCDScannerModal({
  onScanned,
  onClose,
  initialMode = 'qr',
  allowOcr = true,
}: CCCDScannerModalProps) {
  const [mode, setMode] = useState<'qr' | 'ocr'>(initialMode);
  const [camStatus, setCamStatus] = useState<'starting' | 'ready' | 'error'>('starting');
  const [camError, setCamError] = useState('');
  const [photocopyBoost, setPhotocopyBoost] = useState(false);

  // Hardware camera capabilities (torch + zoom)
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);

  // Deep scan / gallery / OCR state
  const [busyLabel, setBusyLabel] = useState('');
  const [ocrProgress, setOcrProgress] = useState(0);
  const [scanError, setScanError] = useState('');
  const [ocrDraft, setOcrDraft] = useState<Partial<DecodedCCCDData> | null>(null);
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const workCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const lastDecodeAtRef = useRef<number>(0);
  const frameCountRef = useRef<number>(0);
  const decodingFrameRef = useRef<boolean>(false);
  const photocopyBoostRef = useRef<boolean>(false);
  const busyRef = useRef<boolean>(false);

  useEffect(() => {
    photocopyBoostRef.current = photocopyBoost;
  }, [photocopyBoost]);

  useEffect(() => {
    busyRef.current = Boolean(busyLabel);
  }, [busyLabel]);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setTorchOn(false);
  }, []);

  const applyTrackConstraint = useCallback(async (advancedPatch: Record<string, unknown>) => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    try {
      await track.applyConstraints({
        advanced: [advancedPatch as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore unsupported hardware constraint gracefully
    }
  }, []);

  const handleToggleTorch = useCallback(async () => {
    const next = !torchOn;
    setTorchOn(next);
    await applyTrackConstraint({ torch: next });
  }, [torchOn, applyTrackConstraint]);

  const handleZoomChange = useCallback(
    async (nextZoom: number) => {
      setZoomLevel(nextZoom);
      await applyTrackConstraint({ zoom: nextZoom });
    },
    [applyTrackConstraint]
  );

  // Start / restart camera when mode changes or when returning from OCR confirmation
  const needCamera = !(mode === 'ocr' && ocrDraft !== null);

  useEffect(() => {
    if (!needCamera) {
      stopCamera();
      return;
    }

    let active = true;
    setCamStatus('starting');
    setCamError('');
    setTorchSupported(false);
    setTorchOn(false);
    setZoomRange(null);
    setZoomLevel(1);

    async function startCamera() {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCamStatus('error');
        setCamError('Trình duyệt không hỗ trợ camera trực tiếp. Hãy chọn ảnh từ máy bên dưới.');
        return;
      }

      try {
        // Request Full HD rear camera for dense 1.4cm Vietnamese CCCD QR codes
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920, min: 1080 },
            height: { ideal: 1080, min: 720 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;

        // Probe & configure continuous autofocus, torch, and gentle default zoom (1.5x for QR)
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilitiesWithExtras;
          const initConstraints: Record<string, unknown> = {};

          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            initConstraints.focusMode = 'continuous';
          }
          if (caps.torch) {
            setTorchSupported(true);
          }
          if (caps.zoom && caps.zoom.max > caps.zoom.min) {
            const zMin = caps.zoom.min;
            const zMax = Math.min(caps.zoom.max, 4.5);
            const zStep = caps.zoom.step || 0.1;
            setZoomRange({ min: zMin, max: zMax, step: zStep });
            // Slight 1.5x optical/digital zoom on QR mode lets user hold phone at sharp macro distance
            const defaultZ = mode === 'qr' ? Math.min(zMax, Math.max(zMin, 1.5)) : zMin;
            setZoomLevel(defaultZ);
            if (defaultZ > zMin) {
              initConstraints.zoom = defaultZ;
            }
          }

          if (Object.keys(initConstraints).length > 0 && typeof track.applyConstraints === 'function') {
            try {
              await track.applyConstraints({
                advanced: [initConstraints as MediaTrackConstraintSet],
              });
            } catch {
              // Non-blocking
            }
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (!active) return;
          setCamStatus('ready');

          if (mode === 'qr') {
            frameCountRef.current = 0;
            const scanLoop = async () => {
              if (!active || !videoRef.current || !workCanvasRef.current) return;
              const video = videoRef.current;
              const canvas = workCanvasRef.current;
              const now = performance.now();

              if (
                !busyRef.current &&
                !decodingFrameRef.current &&
                video.readyState === video.HAVE_ENOUGH_DATA &&
                now - lastDecodeAtRef.current >= 130
              ) {
                lastDecodeAtRef.current = now;
                decodingFrameRef.current = true;
                frameCountRef.current += 1;
                try {
                  const res = await decodeCCCDFromVideoFrame(
                    video,
                    canvas,
                    frameCountRef.current,
                    photocopyBoostRef.current
                  );
                  if (active && res.data) {
                    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                      try {
                        navigator.vibrate(70);
                      } catch {
                        // ignore
                      }
                    }
                    stopCamera();
                    onScanned(res.data);
                    return;
                  }
                } finally {
                  decodingFrameRef.current = false;
                }
              }
              if (active) {
                rafRef.current = requestAnimationFrame(scanLoop);
              }
            };
            rafRef.current = requestAnimationFrame(scanLoop);
          }
        }
      } catch (e: unknown) {
        if (!active) return;
        setCamStatus('error');
        setCamError(
          e instanceof Error
            ? e.message
            : 'Không thể truy cập camera. Hãy cấp quyền camera hoặc chọn ảnh CCCD bên dưới.'
        );
      }
    }

    void startCamera();
    return () => {
      active = false;
      stopCamera();
    };
  }, [mode, needCamera, onScanned, stopCamera]);

  // Trigger single-shot high-resolution deep QR scan on current video frame
  const handleFreezeAndDeepScan = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < video.HAVE_CURRENT_DATA || !video.videoWidth) {
      setScanError('Camera chưa sẵn sàng. Hãy đợi hình ảnh ổn định rồi bấm lại.');
      return;
    }
    setScanError('');
    setBusyLabel('Đang chụp khung hình Full HD...');
    try {
      const snapCanvas = document.createElement('canvas');
      snapCanvas.width = video.videoWidth;
      snapCanvas.height = video.videoHeight;
      const ctx = snapCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setScanError('Không thể đọc khung hình camera.');
        return;
      }
      ctx.drawImage(video, 0, 0, snapCanvas.width, snapCanvas.height);

      const res = await decodeCCCDFromCanvasDeep(snapCanvas, snapCanvas.width, snapCanvas.height, {
        onProgress: label => setBusyLabel(label),
      });

      if (res.data) {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(70);
          } catch {
            // ignore
          }
        }
        stopCamera();
        onScanned(res.data);
      } else {
        setScanError(res.error || 'Không giải mã được mã QR ở khung hình này.');
      }
    } finally {
      setBusyLabel('');
    }
  };

  // Capture live camera frame and run Vietnamese Tesseract OCR
  const handleCaptureOcr = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < video.HAVE_CURRENT_DATA || !video.videoWidth) {
      setScanError('Camera chưa sẵn sàng.');
      return;
    }
    setScanError('');
    setOcrProgress(5);
    setBusyLabel('Đang chụp mặt trước CCCD...');
    try {
      const snapCanvas = document.createElement('canvas');
      snapCanvas.width = video.videoWidth;
      snapCanvas.height = video.videoHeight;
      const ctx = snapCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, snapCanvas.width, snapCanvas.height);

      const res = await extractCCCDWithOCR(snapCanvas, (pct, label) => {
        setOcrProgress(pct);
        setBusyLabel(label);
      });

      if (res.error) {
        setScanError(res.error);
      } else {
        setOcrConfidence(res.confidence);
        setOcrDraft(res.data);
        stopCamera();
      }
    } finally {
      setBusyLabel('');
      setOcrProgress(0);
    }
  };

  // Gallery upload handler — works for both QR mode (deep 13-stage decode) and OCR mode
  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError('');

    if (mode === 'qr') {
      setBusyLabel('Đang nạp ảnh & phân tích QR...');
      try {
        const res = await decodeCCCDFromImageFile(file, {
          onProgress: label => setBusyLabel(label),
        });
        if (res.data) {
          stopCamera();
          onScanned(res.data);
        } else {
          setScanError(res.error || 'Không đọc được mã QR từ ảnh này.');
        }
      } finally {
        setBusyLabel('');
      }
    } else {
      setOcrProgress(5);
      setBusyLabel('Đang đọc chữ trên ảnh bản photo...');
      try {
        const res = await extractCCCDWithOCR(file, (pct, label) => {
          setOcrProgress(pct);
          setBusyLabel(label);
        });
        if (res.error) {
          setScanError(res.error);
        } else {
          setOcrConfidence(res.confidence);
          setOcrDraft(res.data);
          stopCamera();
        }
      } finally {
        setBusyLabel('');
        setOcrProgress(0);
      }
    }
  };

  const handleApplyOcr = () => {
    if (!ocrDraft) return;
    onScanned(ocrDraft);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
      suppressHydrationWarning
    >
      <div
        className="surface-elevated rounded-t-3xl sm:rounded-2xl shadow-2xl border border-bdr3 w-full max-w-md overflow-hidden max-h-[92vh] flex flex-col sheet-enter-bottom"
        onClick={e => e.stopPropagation()}
        suppressHydrationWarning
      >
        <div className="sm:hidden flex justify-center pt-2 pb-0.5">
          <div className="w-10 h-1 rounded-full bg-bdr2" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-bdr shrink-0">
          <div className="flex items-center gap-2">
            {mode === 'qr' ? (
              <ScanLine size={16} className="text-pri2" />
            ) : (
              <FileText size={16} className="text-wn" />
            )}
            <span className="text-sm font-bold text-tx">
              {mode === 'qr' ? 'Quét mã QR CCCD (Độ nhạy cao)' : 'Đọc chữ OCR (Bản photo / QR lem)'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Mode Tabs */}
        {allowOcr && (
          <div className="px-4 pt-2.5 pb-2 border-b border-bdr bg-surf2/40 shrink-0">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-act border border-bdr2">
              <button
                type="button"
                onClick={() => {
                  setMode('qr');
                  setOcrDraft(null);
                  setScanError('');
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  mode === 'qr'
                    ? 'bg-surf text-lnk shadow-sm border border-bdr2'
                    : 'text-mu hover:text-tx'
                }`}
              >
                <ScanLine size={13} />
                Quét QR (Chuẩn)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('ocr');
                  setScanError('');
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  mode === 'ocr'
                    ? 'bg-surf text-wn shadow-sm border border-bdr2'
                    : 'text-mu hover:text-tx'
                }`}
              >
                <FileText size={13} />
                Đọc chữ OCR
              </button>
            </div>
          </div>
        )}

        {/* Camera Viewfinder */}
        {needCamera && (
          <div className="relative bg-black aspect-[4/3] sm:aspect-video shrink-0 overflow-hidden">
            <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
            <canvas ref={workCanvasRef} className="hidden" />

            {/* Viewfinder Guide Overlay */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              {mode === 'qr' ? (
                <div className="w-48 h-48 sm:w-52 sm:h-52 border-2 border-white/60 rounded-2xl relative shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                  <div className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-[3px] border-l-[3px] border-pri2 rounded-tl-xl" />
                  <div className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-[3px] border-r-[3px] border-pri2 rounded-tr-xl" />
                  <div className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-[3px] border-l-[3px] border-pri2 rounded-bl-xl" />
                  <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-[3px] border-r-[3px] border-pri2 rounded-br-xl" />
                  <div className="absolute bottom-2 inset-x-0 text-center">
                    <span className="px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-semibold text-white/95">
                      Đặt mã QR vào giữa khung
                    </span>
                  </div>
                </div>
              ) : (
                <div className="w-[86%] h-[62%] border-2 border-wn/85 rounded-xl relative shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                  <div className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-[3px] border-l-[3px] border-wn rounded-tl-lg" />
                  <div className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-[3px] border-r-[3px] border-wn rounded-tr-lg" />
                  <div className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-[3px] border-l-[3px] border-wn rounded-bl-lg" />
                  <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-[3px] border-r-[3px] border-wn rounded-br-lg" />
                  <div className="absolute bottom-2 inset-x-0 text-center">
                    <span className="px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-semibold text-white/95">
                      Canh thẳng mặt trước CCCD / bản photo
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Top Floating Controls: Photocopy Boost & Flashlight */}
            {camStatus === 'ready' && (
              <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2">
                {mode === 'qr' ? (
                  <button
                    type="button"
                    onClick={() => setPhotocopyBoost(v => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold backdrop-blur-md transition-all cursor-pointer border ${
                      photocopyBoost
                        ? 'bg-wn text-wn-fg border-wn shadow-md'
                        : 'bg-black/60 text-white border-white/25 hover:bg-black/75'
                    }`}
                  >
                    <Sparkles size={12} />
                    {photocopyBoost ? 'Bản Photo / Mờ: BẬT' : 'Chế độ Bản Photo'}
                  </button>
                ) : (
                  <span className="px-2.5 py-1 rounded-lg bg-black/60 text-white text-[11px] font-semibold backdrop-blur-md border border-white/20">
                    OCR Tiếng Việt
                  </span>
                )}

                {torchSupported && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold backdrop-blur-md transition-all cursor-pointer border ${
                      torchOn
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-black/60 text-white border-white/25 hover:bg-black/75'
                    }`}
                    title="Bật/tắt đèn flash"
                  >
                    {torchOn ? <Flashlight size={13} /> : <FlashlightOff size={13} />}
                    <span>{torchOn ? 'Flash BẬT' : 'Flash'}</span>
                  </button>
                )}
              </div>
            )}

            {/* Hardware Zoom Control Bar */}
            {camStatus === 'ready' && zoomRange && (
              <div className="absolute bottom-2 inset-x-3 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/60 backdrop-blur-md border border-white/15">
                <ZoomIn size={12} className="text-white/80 shrink-0" />
                <input
                  type="range"
                  min={zoomRange.min}
                  max={zoomRange.max}
                  step={zoomRange.step}
                  value={zoomLevel}
                  onChange={e => void handleZoomChange(Number(e.target.value))}
                  className="w-full accent-pri2 h-1 cursor-pointer"
                  aria-label="Phóng to camera"
                />
                <span className="text-[10px] font-mono font-bold text-white shrink-0 w-8 text-right">
                  {zoomLevel.toFixed(1)}x
                </span>
              </div>
            )}

            {/* Busy Processing Overlay */}
            {busyLabel && (
              <div className="absolute inset-0 bg-black/70 backdrop-blur-xs flex flex-col items-center justify-center gap-2 px-6 text-center">
                <Loader2 size={24} className="animate-spin text-pri2" />
                <p className="text-xs font-semibold text-white">{busyLabel}</p>
                {ocrProgress > 0 && (
                  <div className="w-48 h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="h-full bg-wn transition-all duration-200"
                      style={{ width: `${Math.min(100, ocrProgress)}%` }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Controls & OCR Verification Body */}
        <div className="p-4 space-y-2.5 overflow-y-auto flex-1">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleGalleryUpload}
            className="hidden"
          />

          {mode === 'qr' && (
            <>
              {camStatus === 'starting' && (
                <p className="text-xs text-mu flex items-center justify-center gap-1.5">
                  <Loader2 size={12} className="animate-spin" /> Đang khởi động camera Full HD...
                </p>
              )}
              {camStatus === 'ready' && !busyLabel && (
                <p className="text-[11px] text-mu text-center leading-relaxed">
                  Giữ máy cách thẻ <strong className="text-tx">12–18 cm</strong> để không bị nhòe nét.
                  Với <strong className="text-tx">bản photo mờ / lem mực</strong>, bật <em>Chế độ Bản Photo</em> hoặc bấm <em>Chụp nét &amp; Quét sâu</em>.
                </p>
              )}
              {camStatus === 'error' && (
                <p className="text-xs text-dgr text-center">{camError}</p>
              )}

              {scanError && (
                <div className="flex items-start gap-2 p-2.5 rounded-xl bg-dgr/10 border border-dgr/30 text-xs text-dgr">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <div className="space-y-1.5">
                    <p className="leading-relaxed">{scanError}</p>
                    {allowOcr && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('ocr');
                          setScanError('');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold underline cursor-pointer"
                      >
                        <FileText size={11} />
                        Chuyển sang Đọc chữ OCR mặt trước ngay
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={Boolean(busyLabel) || camStatus !== 'ready'}
                  onClick={handleFreezeAndDeepScan}
                  className="py-2.5 px-3 rounded-xl bg-pri hover:opacity-90 text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Focus size={14} />
                  <span>Chụp nét &amp; Quét sâu</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyLabel)}
                  onClick={() => fileInputRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl border border-bdr2 bg-surf hover:bg-act text-tx text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <ImagePlus size={14} className="text-pri2" />
                  <span>Chọn ảnh / Zalo</span>
                </button>
              </div>
            </>
          )}

          {mode === 'ocr' && ocrDraft === null && (
            <>
              <div className="flex items-start gap-2 p-2.5 rounded-xl tint-wn border border-wn/40">
                <AlertTriangle size={14} className="text-wn shrink-0 mt-0.5" />
                <p className="text-[11px] text-wn leading-relaxed">
                  Dùng khi <strong>bản photo bị lem mực</strong> làm mã QR không thể quét được. Hệ thống sẽ đọc trực tiếp chữ trên mặt trước CCCD để bạn kiểm tra lại trước khi điền.
                </p>
              </div>

              {camStatus === 'error' && (
                <p className="text-xs text-dgr text-center">{camError}</p>
              )}
              {scanError && (
                <p className="text-xs text-dgr text-center font-medium">{scanError}</p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyLabel) || camStatus !== 'ready'}
                  onClick={handleCaptureOcr}
                  className="py-2.5 px-3 rounded-xl bg-wn hover:opacity-90 text-wn-fg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Camera size={14} />
                  <span>Chụp &amp; Đọc chữ</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyLabel)}
                  onClick={() => fileInputRef.current?.click()}
                  className="py-2.5 px-3 rounded-xl border border-bdr2 bg-surf hover:bg-act text-tx text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <ImagePlus size={14} className="text-wn" />
                  <span>Chọn ảnh bản photo</span>
                </button>
              </div>
            </>
          )}

          {mode === 'ocr' && ocrDraft !== null && (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-bdg border border-bdr2 text-xs">
                <span className="font-semibold text-lnk">
                  Kiểm tra lại thông tin vừa bóc tách
                </span>
                {ocrConfidence !== null && (
                  <span className="font-mono text-[11px] font-bold text-tx">
                    Độ nét: {ocrConfidence}%
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-mu block mb-1">Họ và tên</label>
                  <input
                    type="text"
                    value={ocrDraft.hoVaTen || ''}
                    onChange={e => setOcrDraft(d => ({ ...(d || {}), hoVaTen: e.target.value }))}
                    className="input-field text-sm"
                    placeholder="VD: NGUYỄN VĂN A"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">Số CCCD (12 số)</label>
                    <input
                      type="text"
                      value={ocrDraft.cccd || ''}
                      onChange={e => setOcrDraft(d => ({ ...(d || {}), cccd: e.target.value }))}
                      className="input-field text-sm font-mono"
                      placeholder="0xxxxxxxxxxx"
                      maxLength={12}
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">Ngày sinh</label>
                    <input
                      type="text"
                      value={ocrDraft.ngaySinh || ''}
                      onChange={e => setOcrDraft(d => ({ ...(d || {}), ngaySinh: e.target.value }))}
                      className="input-field text-sm font-mono"
                      placeholder="DD/MM/YYYY"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">Giới tính</label>
                    <select
                      value={ocrDraft.gioiTinh || ''}
                      onChange={e => setOcrDraft(d => ({ ...(d || {}), gioiTinh: e.target.value }))}
                      className="input-field text-sm"
                    >
                      <option value="">— Chọn —</option>
                      <option value="Nam">Nam</option>
                      <option value="Nữ">Nữ</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">Có giá trị đến</label>
                    <input
                      type="text"
                      value={ocrDraft.cccdNgayHetHan || ''}
                      onChange={e => setOcrDraft(d => ({ ...(d || {}), cccdNgayHetHan: e.target.value }))}
                      className="input-field text-sm font-mono"
                      placeholder="DD/MM/YYYY"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">Ngày cấp CCCD</label>
                    <input
                      type="text"
                      value={ocrDraft.cccdNgayCap || ''}
                      onChange={e => setOcrDraft(d => ({ ...(d || {}), cccdNgayCap: e.target.value }))}
                      className="input-field text-sm font-mono"
                      placeholder="DD/MM/YYYY"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-mu block mb-1">Nơi cấp CCCD</label>
                    <input
                      type="text"
                      value={ocrDraft.cccdNoiCap || ''}
                      onChange={e => setOcrDraft(d => ({ ...(d || {}), cccdNoiCap: e.target.value }))}
                      className="input-field text-sm"
                      placeholder="Cục CS QLHC về TTXH"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-mu block mb-1">Quê quán</label>
                  <input
                    type="text"
                    value={ocrDraft.queQuan || ''}
                    onChange={e => setOcrDraft(d => ({ ...(d || {}), queQuan: e.target.value }))}
                    className="input-field text-sm"
                    placeholder="Xã, Huyện, Tỉnh"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-mu block mb-1">Nơi thường trú</label>
                  <input
                    type="text"
                    value={ocrDraft.hoKhauTinh || ''}
                    onChange={e => setOcrDraft(d => ({ ...(d || {}), hoKhauTinh: e.target.value }))}
                    className="input-field text-sm"
                    placeholder="Địa chỉ thường trú đầy đủ"
                  />
                </div>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOcrDraft(null);
                    setOcrConfidence(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-bold text-tx flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={13} />
                  Chụp / chọn lại
                </button>
                <button
                  type="button"
                  onClick={handleApplyOcr}
                  className="flex-1 py-2.5 rounded-xl bg-ok2 hover:opacity-90 text-ok2-fg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check size={14} />
                  Áp dụng vào hồ sơ
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
