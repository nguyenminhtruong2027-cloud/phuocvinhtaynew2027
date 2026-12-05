'use client';

import jsQR from 'jsqr';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource,
} from '@zxing/library';
import { suggestCccdExpiryDate, suggestCccdIssuingAuthority } from '@/lib/cccdHelpers';

export interface DecodedCCCDData {
  cccd: string;
  cmndCu?: string;
  hoVaTen: string;
  ngaySinh: string;
  gioiTinh: string;
  hoKhauTinh: string;
  queQuan?: string;
  cccdNgayCap?: string;
  cccdNgayHetHan?: string;
  cccdNoiCap?: string;
}

export interface DecodeImageOptions {
  onProgress?: (stageLabel: string) => void;
}

export interface OCRResult {
  data: Partial<DecodedCCCDData>;
  rawText: string;
  confidence: number;
  error?: string;
}

// ─── Singleton Decoders (avoid re-instantiating per video frame) ─────────────
type NativeBarcodeDetector = {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
};

let cachedNativeDetector: NativeBarcodeDetector | null | undefined;
function getNativeBarcodeDetector(): NativeBarcodeDetector | null {
  if (cachedNativeDetector !== undefined) return cachedNativeDetector;
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
    cachedNativeDetector = null;
    return null;
  }
  try {
    type DetectorCtor = new (opts: { formats: string[] }) => NativeBarcodeDetector;
    const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    cachedNativeDetector = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
  } catch {
    cachedNativeDetector = null;
  }
  return cachedNativeDetector;
}

const zxingQrReader = new QRCodeReader();
const zxingHints = new Map<DecodeHintType, unknown>([
  [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]],
  [DecodeHintType.TRY_HARDER, true],
  [DecodeHintType.CHARACTER_SET, 'UTF-8'],
]);

/**
 * Parse Vietnamese chip-based CCCD QR string:
 * Format: CCCD|CMND|Họ và tên|DDMMYYYY|Giới tính|Địa chỉ thường trú|Ngày cấp(DDMMYYYY)
 */
export function parseVietnameseCCCDQR(raw: string): DecodedCCCDData | null {
  const cleaned = (raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  if (!cleaned) return null;

  const parts = cleaned.split('|');
  if (parts.length < 6) return null;

  const rawCccd = (parts[0] || '').trim().replace(/\s+/g, '');
  const cccd = /^\d{9,12}$/.test(rawCccd) ? rawCccd : (rawCccd.match(/\d{9,12}/)?.[0] || rawCccd);
  const cmndCu = (parts[1] || '').trim().replace(/\s+/g, '');
  const hoVaTen = (parts[2] || '').trim().replace(/\s{2,}/g, ' ');

  const rawDob = (parts[3] || '').trim().replace(/\s+/g, '');
  let ngaySinh = rawDob;
  if (/^\d{8}$/.test(rawDob)) {
    ngaySinh = `${rawDob.slice(0, 2)}/${rawDob.slice(2, 4)}/${rawDob.slice(4, 8)}`;
  } else if (/^\d{1,2}[-.]\d{1,2}[-.]\d{4}$/.test(rawDob)) {
    ngaySinh = rawDob.replace(/[-.]/g, '/');
  }

  const rawGender = (parts[4] || '').trim().toLowerCase();
  const gioiTinh = rawGender.includes('nữ') || rawGender === 'nu' || rawGender === 'f' ? 'Nữ' : 'Nam';
  const hoKhauTinh = (parts[5] || '').trim().replace(/\s{2,}/g, ' ');

  const rawIssue = (parts[6] || '').trim().replace(/\s+/g, '');
  let cccdNgayCap = '';
  if (/^\d{8}$/.test(rawIssue)) {
    cccdNgayCap = `${rawIssue.slice(0, 2)}/${rawIssue.slice(2, 4)}/${rawIssue.slice(4, 8)}`;
  } else if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(rawIssue)) {
    cccdNgayCap = rawIssue.replace(/[-.]/g, '/');
  }

  const cccdNgayHetHan = cccdNgayCap ? suggestCccdExpiryDate(ngaySinh, cccdNgayCap) : '';
  const cccdNoiCap = cccdNgayCap ? suggestCccdIssuingAuthority(cccdNgayCap) : '';

  if (!cccd && !hoVaTen) return null;
  return {
    cccd,
    cmndCu: cmndCu || undefined,
    hoVaTen,
    ngaySinh,
    gioiTinh,
    hoKhauTinh,
    cccdNgayCap: cccdNgayCap || undefined,
    cccdNgayHetHan: cccdNgayHetHan || undefined,
    cccdNoiCap: cccdNoiCap || undefined,
  };
}

// ─── Grayscale & Photocopy Restoration Filters (O(W*H) Fast TypedArrays) ─────

function rgbaToGrayscale(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const len = width * height;
  const lum = new Uint8ClampedArray(len);
  for (let i = 0, p = 0; i < len; i++, p += 4) {
    // Fast Rec.601 luminance
    lum[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return lum;
}

function grayscaleToRgba(lum: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const len = width * height;
  const rgba = new Uint8ClampedArray(len * 4);
  for (let i = 0, p = 0; i < len; i++, p += 4) {
    const v = lum[i];
    rgba[p] = v;
    rgba[p + 1] = v;
    rgba[p + 2] = v;
    rgba[p + 3] = 255;
  }
  return rgba;
}

/**
 * Percentile contrast stretch (2%..98%) + 3x3 Unsharp Mask sharpening.
 * Dramatically improves blurry phone shots and low-contrast / washed-out photocopies.
 */
function enhanceContrastAndSharpen(
  lum: Uint8ClampedArray,
  width: number,
  height: number,
  sharpenAmount = 1.15
): Uint8ClampedArray {
  const len = width * height;
  const hist = new Uint32Array(256);
  for (let i = 0; i < len; i++) hist[lum[i]]++;

  const lowTarget = Math.floor(len * 0.02);
  const highTarget = Math.floor(len * 0.98);
  let low = 0;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= lowTarget) {
      low = i;
      break;
    }
  }
  let high = 255;
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc >= len - highTarget) {
      high = i;
      break;
    }
  }

  const range = Math.max(12, high - low);
  const stretched = new Uint8ClampedArray(len);
  const scale = 255 / range;
  for (let i = 0; i < len; i++) {
    const v = (lum[i] - low) * scale;
    stretched[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }

  if (sharpenAmount <= 0 || width < 3 || height < 3) return stretched;

  const out = new Uint8ClampedArray(len);
  out.set(stretched);
  const k = sharpenAmount;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const blur =
        (stretched[idx - width - 1] +
          stretched[idx - width] * 2 +
          stretched[idx - width + 1] +
          stretched[idx - 1] * 2 +
          stretched[idx] * 4 +
          stretched[idx + 1] * 2 +
          stretched[idx + width - 1] +
          stretched[idx + width] * 2 +
          stretched[idx + width + 1]) >>
        4;
      const sharp = stretched[idx] + k * (stretched[idx] - blur);
      out[idx] = sharp < 0 ? 0 : sharp > 255 ? 255 : sharp;
    }
  }
  return out;
}

/**
 * Bradley-Roth O(W*H) integral-image local adaptive threshold.
 * Eliminates shadows, glossy card glare, and gray photocopy paper tones.
 */
function bradleyAdaptiveThreshold(
  lum: Uint8ClampedArray,
  width: number,
  height: number,
  windowDivisor = 10,
  thresholdPercent = 12
): Uint8ClampedArray {
  const len = width * height;
  const integral = new Float64Array(len);
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += lum[rowOffset + x];
      integral[rowOffset + x] = y === 0 ? rowSum : integral[rowOffset - width + x] + rowSum;
    }
  }

  const out = new Uint8ClampedArray(len);
  const s = Math.max(9, Math.round(Math.min(width, height) / windowDivisor));
  const half = s >> 1;
  const factor = (100 - thresholdPercent) / 100;

  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - half);
    const y2 = Math.min(height - 1, y + half);
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - half);
      const x2 = Math.min(width - 1, x + half);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const A = y1 > 0 && x1 > 0 ? integral[(y1 - 1) * width + (x1 - 1)] : 0;
      const B = y1 > 0 ? integral[(y1 - 1) * width + x2] : 0;
      const C = x1 > 0 ? integral[y2 * width + (x1 - 1)] : 0;
      const D = integral[y2 * width + x2];
      const sum = D - B - C + A;
      out[rowOffset + x] = lum[rowOffset + x] * count < sum * factor ? 0 : 255;
    }
  }
  return out;
}

/**
 * Anti-smudge filter for ink-bled photocopies (lem mực):
 * Gently erodes black pixels bordering white gaps (1px) to separate merged dark QR modules.
 */
function erodeBlackModules(binaryLum: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(binaryLum);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (binaryLum[idx] === 0) {
        let whiteNeighbors = 0;
        if (binaryLum[idx - 1] === 255) whiteNeighbors++;
        if (binaryLum[idx + 1] === 255) whiteNeighbors++;
        if (binaryLum[idx - width] === 255) whiteNeighbors++;
        if (binaryLum[idx + width] === 255) whiteNeighbors++;
        if (whiteNeighbors >= 2) {
          out[idx] = 255;
        }
      }
    }
  }
  return out;
}

/**
 * Faded toner filter (bản photo mờ nhạt):
 * Gently thickens faint black QR modules by 1px when surrounded by black neighbors.
 */
function dilateBlackModules(binaryLum: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(binaryLum);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (binaryLum[idx] === 255) {
        let blackNeighbors = 0;
        if (binaryLum[idx - 1] === 0) blackNeighbors++;
        if (binaryLum[idx + 1] === 0) blackNeighbors++;
        if (binaryLum[idx - width] === 0) blackNeighbors++;
        if (binaryLum[idx + width] === 0) blackNeighbors++;
        if (blackNeighbors >= 2) {
          out[idx] = 0;
        }
      }
    }
  }
  return out;
}

// ─── Multi-Engine QR Decoding (ZXing + jsQR + Native BarcodeDetector) ────────

function decodeLuminanceWithZXing(lum: Uint8ClampedArray, width: number, height: number): string | null {
  try {
    const source = new RGBLuminanceSource(lum, width, height);
    // 1. HybridBinarizer (best for uneven illumination & dense Version 8-11 CCCD QR)
    try {
      const bitmap = new BinaryBitmap(new HybridBinarizer(source));
      const res = zxingQrReader.decode(bitmap, zxingHints);
      const txt = res?.getText();
      if (txt) return txt;
    } catch {
      // try global histogram next
    }
    // 2. GlobalHistogramBinarizer (sometimes outperforms hybrid on flat low-contrast scans)
    try {
      const bitmap = new BinaryBitmap(new GlobalHistogramBinarizer(source));
      const res = zxingQrReader.decode(bitmap, zxingHints);
      const txt = res?.getText();
      if (txt) return txt;
    } catch {
      // ignore
    }
    // 3. Inverted luminance (dark background / inverted scans)
    try {
      const invBitmap = new BinaryBitmap(new HybridBinarizer(source.invert()));
      const res = zxingQrReader.decode(invBitmap, zxingHints);
      const txt = res?.getText();
      if (txt) return txt;
    } catch {
      // ignore
    }
  } catch {
    // ignore
  }
  return null;
}

function decodeLuminanceWithBothEngines(
  lum: Uint8ClampedArray,
  width: number,
  height: number
): string | null {
  // Try ZXing first (far stronger on blurry, skewed, smudged Version 8-11 QR codes)
  const zxingText = decodeLuminanceWithZXing(lum, width, height);
  if (zxingText) return zxingText;

  // Fallback to jsQR
  try {
    const rgba = grayscaleToRgba(lum, width, height);
    const code = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
    if (code?.data) return code.data;
  } catch {
    // ignore
  }
  return null;
}

/**
 * Decode a QR code from a canvas element using 3 engines (Native BarcodeDetector + ZXing + jsQR).
 * Optionally applies photocopy/blur enhancement pipeline when `enhanced` is true.
 */
export async function decodeQrTextFromCanvas(
  canvas: HTMLCanvasElement,
  ctx?: CanvasRenderingContext2D | null,
  options?: { enhanced?: boolean; includePhotocopyCleanup?: boolean }
): Promise<string | null> {
  const context = ctx ?? canvas.getContext('2d', { willReadFrequently: true });
  if (!context || canvas.width === 0 || canvas.height === 0) return null;

  // Engine 1: Native BarcodeDetector (fast hardware-backed when available)
  const nativeDetector = getNativeBarcodeDetector();
  if (nativeDetector && !options?.enhanced) {
    try {
      const codes = await nativeDetector.detect(canvas);
      if (Array.isArray(codes) && codes.length > 0 && codes[0]?.rawValue) {
        return String(codes[0].rawValue);
      }
    } catch {
      // fall through
    }
  }

  let imageData: ImageData;
  try {
    imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return null;
  }

  const { width, height, data } = imageData;
  const gray = rgbaToGrayscale(data, width, height);

  // Raw pass: ZXing + jsQR
  const rawHit = decodeLuminanceWithZXing(gray, width, height);
  if (rawHit) return rawHit;

  try {
    const jsQrHit = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
    if (jsQrHit?.data) return jsQrHit.data;
  } catch {
    // ignore
  }

  if (!options?.enhanced) return null;

  // Enhanced Pass A: Contrast stretch + Unsharp Mask (fixes camera blur & light photocopies)
  const sharpened = enhanceContrastAndSharpen(gray, width, height, 1.35);
  const sharpHit = decodeLuminanceWithBothEngines(sharpened, width, height);
  if (sharpHit) return sharpHit;

  // Enhanced Pass B: Local Adaptive Threshold (fixes uneven lighting & gray photocopy background)
  const adaptive = bradleyAdaptiveThreshold(sharpened, width, height, 11, 10);
  const adaptiveHit = decodeLuminanceWithBothEngines(adaptive, width, height);
  if (adaptiveHit) return adaptiveHit;

  if (!options?.includePhotocopyCleanup) return null;

  // Enhanced Pass C: Ink-bleed de-smudging (fixes lem mực on B&W photocopies)
  const eroded = erodeBlackModules(adaptive, width, height);
  const erodeHit = decodeLuminanceWithBothEngines(eroded, width, height);
  if (erodeHit) return erodeHit;

  // Enhanced Pass D: Higher threshold bias for heavy dark smudges
  const adaptiveDark = bradleyAdaptiveThreshold(sharpened, width, height, 9, 17);
  const darkHit = decodeLuminanceWithBothEngines(adaptiveDark, width, height);
  if (darkHit) return darkHit;

  const darkEroded = erodeBlackModules(adaptiveDark, width, height);
  const darkErodeHit = decodeLuminanceWithBothEngines(darkEroded, width, height);
  if (darkErodeHit) return darkErodeHit;

  // Enhanced Pass E: Faded toner thickening (bản photo nhạt mực)
  const adaptiveLight = bradleyAdaptiveThreshold(sharpened, width, height, 12, 6);
  const dilated = dilateBlackModules(adaptiveLight, width, height);
  const dilateHit = decodeLuminanceWithBothEngines(dilated, width, height);
  if (dilateHit) return dilateHit;

  return null;
}

/**
 * High-accuracy live video frame decoder designed for dense Vietnamese CCCD QR codes.
 * Crops the center viewfinder ROI at full native camera resolution (no downscaling the QR!)
 * and automatically cycles through raw, sharpened, and photocopy-cleanup passes across frames.
 */
export async function decodeCCCDFromVideoFrame(
  video: HTMLVideoElement,
  workCanvas: HTMLCanvasElement,
  frameCounter: number,
  photocopyBoost = false
): Promise<{ data: DecodedCCCDData | null; rawText: string | null }> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return { data: null, rawText: null };

  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { data: null, rawText: null };

  // 1. Center ROI crop at native sensor sharpness (viewfinder box occupies ~55%-65% of shorter edge)
  const roiSide = Math.round(Math.min(vw, vh) * 0.68);
  const roiX = Math.max(0, Math.round((vw - roiSide) / 2));
  const roiY = Math.max(0, Math.round((vh - roiSide) / 2));
  const targetRoi = Math.min(820, roiSide);

  workCanvas.width = Math.max(1, targetRoi);
  workCanvas.height = Math.max(1, targetRoi);
  ctx.drawImage(video, roiX, roiY, roiSide, roiSide, 0, 0, workCanvas.width, workCanvas.height);

  // Automatically enable enhancement every 2nd frame (or every frame in Photocopy Boost mode)
  const runEnhanced = photocopyBoost || frameCounter % 2 === 1;
  const runCleanup = photocopyBoost || frameCounter % 4 === 3;

  const roiRaw = await decodeQrTextFromCanvas(workCanvas, ctx, {
    enhanced: runEnhanced,
    includePhotocopyCleanup: runCleanup,
  });
  if (roiRaw) {
    const parsed = parseVietnameseCCCDQR(roiRaw);
    if (parsed) return { data: parsed, rawText: roiRaw };
  }

  // 2. Every 3rd frame, also scan full frame (in case user holds full card slightly off-center)
  if (frameCounter % 3 === 0) {
    const fullMax = 1120;
    const scale = Math.min(1, fullMax / Math.max(vw, vh));
    workCanvas.width = Math.max(1, Math.round(vw * scale));
    workCanvas.height = Math.max(1, Math.round(vh * scale));
    ctx.drawImage(video, 0, 0, workCanvas.width, workCanvas.height);

    const fullRaw = await decodeQrTextFromCanvas(workCanvas, ctx, {
      enhanced: photocopyBoost,
      includePhotocopyCleanup: false,
    });
    if (fullRaw) {
      const parsed = parseVietnameseCCCDQR(fullRaw);
      if (parsed) return { data: parsed, rawText: fullRaw };
    }
  }

  return { data: null, rawText: null };
}

function drawRotatedCanvas(
  source: HTMLCanvasElement | HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxDim: number,
  rotationDeg: 0 | 90 | 180 | 270
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const scale = Math.min(1.5, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  const isSwap = rotationDeg === 90 || rotationDeg === 270;
  canvas.width = isSwap ? dh : dw;
  canvas.height = isSwap ? dw : dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.drawImage(source, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.restore();

  return { canvas, ctx };
}

/**
 * Deep multi-pass decoder for a captured high-resolution canvas or uploaded photo.
 * Specifically engineered to recover blurry, low-contrast, skewed, rotated, and ink-smudged
 * photocopy CCCD QR codes.
 */
export async function decodeCCCDFromCanvasDeep(
  source: HTMLCanvasElement | HTMLImageElement,
  naturalW: number,
  naturalH: number,
  options?: DecodeImageOptions
): Promise<{ data: DecodedCCCDData | null; rawText: string | null; error?: string }> {
  const passes: Array<{
    label: string;
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    maxDim: number;
    rotation: 0 | 90 | 180 | 270;
    enhanced: boolean;
    cleanup: boolean;
  }> = [
    // Stage 1: Fast full-frame + CCCD standard top-right QR location
    { label: 'Quét toàn ảnh độ nét cao...', sx: 0, sy: 0, sw: naturalW, sh: naturalH, maxDim: 1600, rotation: 0, enhanced: false, cleanup: false },
    { label: 'Phóng to vùng góc phải CCCD...', sx: Math.floor(naturalW * 0.48), sy: 0, sw: Math.ceil(naturalW * 0.52), sh: Math.ceil(naturalH * 0.58), maxDim: 1100, rotation: 0, enhanced: true, cleanup: false },
    { label: 'Phóng to vùng trung tâm...', sx: Math.floor(naturalW * 0.15), sy: Math.floor(naturalH * 0.15), sw: Math.ceil(naturalW * 0.7), sh: Math.ceil(naturalH * 0.7), maxDim: 1100, rotation: 0, enhanced: true, cleanup: false },
    { label: 'Làm nét & khử mờ bản photo (toàn ảnh)...', sx: 0, sy: 0, sw: naturalW, sh: naturalH, maxDim: 1150, rotation: 0, enhanced: true, cleanup: true },
    // Stage 2: Deep photocopy ink-bleed restoration on all 4 quadrants (A4 photocopies often place card anywhere)
    { label: 'Khử lem mực vùng góc trên phải...', sx: Math.floor(naturalW * 0.45), sy: 0, sw: Math.ceil(naturalW * 0.55), sh: Math.ceil(naturalH * 0.6), maxDim: 1000, rotation: 0, enhanced: true, cleanup: true },
    { label: 'Khử lem mực vùng góc trên trái...', sx: 0, sy: 0, sw: Math.ceil(naturalW * 0.55), sh: Math.ceil(naturalH * 0.6), maxDim: 1000, rotation: 0, enhanced: true, cleanup: true },
    { label: 'Khử lem mực vùng góc dưới phải...', sx: Math.floor(naturalW * 0.45), sy: Math.floor(naturalH * 0.4), sw: Math.ceil(naturalW * 0.55), sh: Math.ceil(naturalH * 0.6), maxDim: 1000, rotation: 0, enhanced: true, cleanup: true },
    { label: 'Khử lem mực vùng góc dưới trái...', sx: 0, sy: Math.floor(naturalH * 0.4), sw: Math.ceil(naturalW * 0.55), sh: Math.ceil(naturalH * 0.6), maxDim: 1000, rotation: 0, enhanced: true, cleanup: true },
    // Stage 3: Extra tight center-crop + lower resolution smoothing (helps dot-matrix / halftone photocopy grain)
    { label: 'Lọc nhiễu hạt bản photo...', sx: Math.floor(naturalW * 0.2), sy: Math.floor(naturalH * 0.2), sw: Math.ceil(naturalW * 0.6), sh: Math.ceil(naturalH * 0.6), maxDim: 680, rotation: 0, enhanced: true, cleanup: true },
    { label: 'Lọc nhiễu toàn ảnh (mịn hạt)...', sx: 0, sy: 0, sw: naturalW, sh: naturalH, maxDim: 760, rotation: 0, enhanced: true, cleanup: true },
    // Stage 4: Rotated photos (sideways / upside-down Zalo photos)
    { label: 'Thử xoay ảnh 90°...', sx: 0, sy: 0, sw: naturalW, sh: naturalH, maxDim: 1200, rotation: 90, enhanced: true, cleanup: false },
    { label: 'Thử xoay ảnh 270°...', sx: 0, sy: 0, sw: naturalW, sh: naturalH, maxDim: 1200, rotation: 270, enhanced: true, cleanup: false },
    { label: 'Thử xoay ảnh 180°...', sx: 0, sy: 0, sw: naturalW, sh: naturalH, maxDim: 1200, rotation: 180, enhanced: true, cleanup: false },
  ];

  let nonCccdQrFound: string | null = null;

  for (const pass of passes) {
    options?.onProgress?.(pass.label);
    // Yield a frame so UI progress stays smooth
    await new Promise<void>(resolve => setTimeout(resolve, 0));

    const { canvas, ctx } = drawRotatedCanvas(
      source,
      pass.sx,
      pass.sy,
      pass.sw,
      pass.sh,
      pass.maxDim,
      pass.rotation
    );

    const raw = await decodeQrTextFromCanvas(canvas, ctx, {
      enhanced: pass.enhanced,
      includePhotocopyCleanup: pass.cleanup,
    });
    if (raw) {
      const parsed = parseVietnameseCCCDQR(raw);
      if (parsed) {
        return { data: parsed, rawText: raw };
      }
      nonCccdQrFound = raw;
    }
  }

  if (nonCccdQrFound) {
    return {
      data: null,
      rawText: nonCccdQrFound,
      error: 'Đã đọc được mã QR nhưng không đúng định dạng CCCD gắn chip Việt Nam.',
    };
  }

  return {
    data: null,
    rawText: null,
    error:
      'Mã QR trong ảnh quá mờ hoặc bị lem mực không thể phục hồi. Hãy chụp gần hơn, bật chế độ Bản Photo hoặc chuyển sang tab "Đọc chữ OCR" để bóc tách trực tiếp chữ trên mặt trước CCCD.',
  };
}

/**
 * Decode CCCD QR code from an uploaded photo (phone gallery, Zalo image, scanned photocopy).
 */
export async function decodeCCCDFromImageFile(
  file: File,
  options?: DecodeImageOptions
): Promise<{ data: DecodedCCCDData | null; rawText: string | null; error?: string }> {
  if (!file || !file.type.startsWith('image/')) {
    return { data: null, rawText: null, error: 'Vui lòng chọn tệp hình ảnh hợp lệ (JPG, PNG, WEBP).' };
  }

  const imageUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc file ảnh này.'));
      el.src = imageUrl;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) {
      return { data: null, rawText: null, error: 'Ảnh rỗng hoặc không đọc được kích thước.' };
    }

    return await decodeCCCDFromCanvasDeep(img, naturalW, naturalH, options);
  } catch (err) {
    return {
      data: null,
      rawText: null,
      error: err instanceof Error ? err.message : 'Lỗi khi đọc ảnh CCCD.',
    };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

// ─── Real Vietnamese OCR Fallback (when Photocopy QR is destroyed/unreadable) ─

const VN_PROVINCE_KEYWORDS = [
  'An Giang', 'Bà Rịa', 'Bắc Giang', 'Bắc Kạn', 'Bạc Liêu', 'Bắc Ninh', 'Bến Tre',
  'Bình Định', 'Bình Dương', 'Bình Phước', 'Bình Thuận', 'Cà Mau', 'Cần Thơ', 'Cao Bằng',
  'Đà Nẵng', 'Đắk Lắk', 'Đắk Nông', 'Điện Biên', 'Đồng Nai', 'Đồng Tháp', 'Gia Lai',
  'Hà Giang', 'Hà Nam', 'Hà Nội', 'Hà Tĩnh', 'Hải Dương', 'Hải Phòng', 'Hậu Giang',
  'Hòa Bình', 'Hưng Yên', 'Khánh Hòa', 'Kiên Giang', 'Kon Tum', 'Lai Châu', 'Lâm Đồng',
  'Lạng Sơn', 'Lào Cai', 'Long An', 'Nam Định', 'Nghệ An', 'Ninh Bình', 'Ninh Thuận',
  'Phú Thọ', 'Phú Yên', 'Quảng Bình', 'Quảng Nam', 'Quảng Ngãi', 'Quảng Ninh', 'Quảng Trị',
  'Sóc Trăng', 'Sơn La', 'Tây Ninh', 'Thái Bình', 'Thái Nguyên', 'Thanh Hóa', 'Thừa Thiên Huế',
  'Tiền Giang', 'Hồ Chí Minh', 'Trà Vinh', 'Tuyên Quang', 'Vĩnh Long', 'Vĩnh Phúc', 'Yên Bái',
];

function cleanOcrLine(s: string): string {
  return s
    .replace(/[|_~`^*=<>[\]{}]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeOcrDate(raw: string): string {
  const m = raw.match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})/);
  if (!m) return '';
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  const yyyy = m[3];
  const day = Number(dd);
  const mon = Number(mm);
  const yr = Number(yyyy);
  if (day < 1 || day > 31 || mon < 1 || mon > 12 || yr < 1920 || yr > 2100) return '';
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Parse Vietnamese CCCD front/back text recognized by Tesseract OCR.
 */
export function parseVietnameseCCCDOcrText(rawText: string): Partial<DecodedCCCDData> {
  const result: Partial<DecodedCCCDData> = {};
  const lines = rawText
    .split(/\r?\n/)
    .map(cleanOcrLine)
    .filter(l => l.length >= 2);
  const joined = lines.join('\n');

  // 1. 12-digit CCCD (fix common OCR confusions O->0, l/I->1 inside candidate token)
  const exact12 = joined.match(/\b(0\d{11})\b/) || joined.match(/\b(\d{12})\b/);
  if (exact12) {
    result.cccd = exact12[1];
  } else {
    const fuzzyLine = lines.find(l => /(?:s[ốo]|no\.?)\s*[:.]?/i.test(l));
    if (fuzzyLine) {
      const normalizedDigits = fuzzyLine
        .replace(/[OoQq]/g, '0')
        .replace(/[Il|]/g, '1')
        .replace(/\s+/g, '');
      const m12 = normalizedDigits.match(/\d{12}/);
      if (m12) result.cccd = m12[0];
    }
  }

  // 2. Full name — usually right after "Họ và tên" / "Full name", in ALL CAPS Vietnamese
  const nameLabelIdx = lines.findIndex(l => /h[ọo]\s*v[àa]\s*t[êe]n|full\s*name/i.test(l));
  const vietUpperRegex =
    /^[A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚĂĐĨŨƠƯẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼỀỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴỶỸ\s]{5,}$/;
  if (nameLabelIdx >= 0) {
    const inlinePart = lines[nameLabelIdx].replace(/.*(?:h[ọo]\s*v[àa]\s*t[êe]n|full\s*name)\s*[:.,-]?\s*/i, '').trim();
    if (inlinePart.length >= 5 && /[A-ZÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚĂĐĨŨƠƯ]/i.test(inlinePart) && !/full\s*name/i.test(inlinePart)) {
      result.hoVaTen = inlinePart.toUpperCase();
    } else if (lines[nameLabelIdx + 1]) {
      const candidate = lines[nameLabelIdx + 1].replace(/^[^A-ZÀ-Ỹ]+/i, '').trim();
      if (candidate.length >= 5 && !/ng[àa]y\s*sinh|date\s*of\s*birth/i.test(candidate)) {
        result.hoVaTen = candidate.toUpperCase();
      }
    }
  }
  if (!result.hoVaTen) {
    const headerBlacklist = /CỘNG HÒA|XÃ HỘI|ĐỘC LẬP|CĂN CƯỚC|CÔNG DÂN|SOCIALIST|CITIZEN|IDENTITY|VIỆT NAM/i;
    const upperLine = lines.find(
      l => vietUpperRegex.test(l) && l.split(/\s+/).length >= 2 && l.split(/\s+/).length <= 6 && !headerBlacklist.test(l)
    );
    if (upperLine) result.hoVaTen = upperLine.trim();
  }

  // 3. Dates (DOB, Expiry, Issue Date)
  const dobLine = lines.find(l => /ng[àa]y\s*sinh|birth/i.test(l));
  if (dobLine) {
    const d = normalizeOcrDate(dobLine);
    if (d) result.ngaySinh = d;
  }
  const expLine = lines.find(l => /gi[áa]\s*tr[ịi]\s*[đd][ếe]n|expiry/i.test(l));
  if (expLine) {
    const d = normalizeOcrDate(expLine);
    if (d) result.cccdNgayHetHan = d;
  }
  const issueLine = lines.find(l => /ng[àa]y\s*c[ấa]p|ng[àa]y,?\s*th[áa]ng/i.test(l));
  if (issueLine) {
    const d = normalizeOcrDate(issueLine);
    if (d) result.cccdNgayCap = d;
  }

  // Fallback date extraction if label was blurred
  const allDates = Array.from(joined.matchAll(/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}\b/g))
    .map(m => normalizeOcrDate(m[0]))
    .filter(Boolean);
  if (!result.ngaySinh && allDates.length > 0) {
    const birthCandidate = allDates.find(d => {
      const y = Number(d.slice(6, 10));
      return y >= 1945 && y <= 2012;
    });
    if (birthCandidate) result.ngaySinh = birthCandidate;
  }
  if (!result.cccdNgayHetHan && allDates.length > 1) {
    const futureCandidate = allDates.find(d => Number(d.slice(6, 10)) >= 2024 && d !== result.ngaySinh);
    if (futureCandidate) result.cccdNgayHetHan = futureCandidate;
  }

  // 4. Gender
  const genderLine = lines.find(l => /gi[ớo]i\s*t[íi]nh|sex/i.test(l)) || joined;
  if (/\bN[ữưũu]\b/i.test(genderLine) || /\bFemale\b/i.test(genderLine)) {
    result.gioiTinh = 'Nữ';
  } else if (/\bNam\b/i.test(genderLine) || /\bMale\b/i.test(genderLine)) {
    result.gioiTinh = 'Nam';
  }

  // 5. Place of origin (Quê quán)
  const originIdx = lines.findIndex(l => /qu[êe]\s*qu[áa]n|place\s*of\s*origin/i.test(l));
  if (originIdx >= 0) {
    const sameLine = lines[originIdx].replace(/.*(?:qu[êe]\s*qu[áa]n|place\s*of\s*origin)\s*[:.,-]?\s*/i, '').trim();
    const nextLine =
      lines[originIdx + 1] && !/n[ơo]i\s*th[ưư]ờng\s*tr[úu]|residence|gi[áa]\s*tr[ịi]/i.test(lines[originIdx + 1])
        ? lines[originIdx + 1]
        : '';
    const originVal = [sameLine, nextLine].filter(Boolean).join(', ').replace(/^,\s*/, '').trim();
    if (originVal.length >= 4) result.queQuan = originVal;
  }

  // 6. Place of residence (Nơi thường trú)
  const resIdx = lines.findIndex(l => /th[ưư][ờo]ng\s*tr[úu]|place\s*of\s*residence/i.test(l));
  if (resIdx >= 0) {
    const sameLine = lines[resIdx].replace(/.*(?:th[ưư][ờo]ng\s*tr[úu]|place\s*of\s*residence)\s*[:.,-]?\s*/i, '').trim();
    const next1 =
      lines[resIdx + 1] && !/gi[áa]\s*tr[ịi]|expiry|qu[ốo]c\s*t[ịi]ch/i.test(lines[resIdx + 1])
        ? lines[resIdx + 1]
        : '';
    const next2 =
      next1 && lines[resIdx + 2] && !/gi[áa]\s*tr[ịi]|expiry/i.test(lines[resIdx + 2]) && lines[resIdx + 2].length <= 60
        ? lines[resIdx + 2]
        : '';
    const resVal = [sameLine, next1, next2].filter(Boolean).join(', ').replace(/^,\s*/, '').trim();
    if (resVal.length >= 5) result.hoKhauTinh = resVal;
  }
  if (!result.hoKhauTinh) {
    for (const p of VN_PROVINCE_KEYWORDS) {
      const lineWithProv = lines.find(l => l.toLowerCase().includes(p.toLowerCase()));
      if (lineWithProv) {
        result.hoKhauTinh = lineWithProv;
        break;
      }
    }
  }

  if (result.cccdNgayCap) {
    if (!result.cccdNgayHetHan && result.ngaySinh) {
      result.cccdNgayHetHan = suggestCccdExpiryDate(result.ngaySinh, result.cccdNgayCap);
    }
    result.cccdNoiCap = suggestCccdIssuingAuthority(result.cccdNgayCap);
  }

  return result;
}

/**
 * Run client-side Vietnamese OCR (`tesseract.js`) on a captured CCCD canvas or uploaded image file.
 * Preprocesses with contrast stretch & unsharp mask for much cleaner recognition on photocopies.
 */
export async function extractCCCDWithOCR(
  source: HTMLCanvasElement | File,
  onProgress?: (pct: number, label: string) => void
): Promise<OCRResult> {
  let imageUrl: string | null = null;
  try {
    onProgress?.(5, 'Đang tiền xử lý ảnh bản photo...');
    const workCanvas = document.createElement('canvas');
    const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { data: {}, rawText: '', confidence: 0, error: 'Trình duyệt không hỗ trợ Canvas.' };
    }

    if (source instanceof File) {
      imageUrl = URL.createObjectURL(source);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
        el.src = imageUrl!;
      });
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      const scale = Math.min(2, 1800 / Math.max(nw, nh));
      workCanvas.width = Math.max(1, Math.round(nw * scale));
      workCanvas.height = Math.max(1, Math.round(nh * scale));
      ctx.drawImage(img, 0, 0, workCanvas.width, workCanvas.height);
    } else {
      const scale = Math.min(2, 1800 / Math.max(source.width, source.height));
      workCanvas.width = Math.max(1, Math.round(source.width * scale));
      workCanvas.height = Math.max(1, Math.round(source.height * scale));
      ctx.drawImage(source, 0, 0, workCanvas.width, workCanvas.height);
    }

    // Apply contrast stretch + sharpen to improve OCR on gray/blurry photocopies
    const imgData = ctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
    const gray = rgbaToGrayscale(imgData.data, workCanvas.width, workCanvas.height);
    const sharp = enhanceContrastAndSharpen(gray, workCanvas.width, workCanvas.height, 1.0);
    const enhancedRgba = grayscaleToRgba(sharp, workCanvas.width, workCanvas.height);
    imgData.data.set(enhancedRgba);
    ctx.putImageData(imgData, 0, 0);

    onProgress?.(15, 'Đang tải bộ nhận diện tiếng Việt (chỉ tải 1 lần)...');
    const Tesseract = await import('tesseract.js');
    const result = await Tesseract.recognize(workCanvas, 'vie', {
      logger: (m: { status?: string; progress?: number }) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(Math.round(30 + m.progress * 68), 'Đang bóc tách chữ trên CCCD...');
        } else if (m.status === 'loading language traineddata' && typeof m.progress === 'number') {
          onProgress?.(Math.round(15 + m.progress * 15), 'Đang nạp gói ngôn ngữ tiếng Việt...');
        }
      },
    });

    onProgress?.(100, 'Hoàn tất nhận diện');
    const rawText = result?.data?.text || '';
    const confidence = Math.round(result?.data?.confidence || 0);
    const parsed = parseVietnameseCCCDOcrText(rawText);

    return { data: parsed, rawText, confidence };
  } catch (err) {
    return {
      data: {},
      rawText: '',
      confidence: 0,
      error: err instanceof Error ? err.message : 'Lỗi nhận diện OCR.',
    };
  } finally {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }
}
