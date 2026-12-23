'use client';
import NextImage from 'next/image';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Loader2 } from 'lucide-react';

const MAX_QR_CACHE = 400;
const qrDataUrlCache = new Map<string, string>();
const qrInFlight = new Map<string, Promise<string>>();

function buildQrCacheKey(
  text: string,
  width: number,
  margin: number,
  darkColor: string,
  lightColor: string
): string {
  return `${width}|${margin}|${darkColor}|${lightColor}|${text}`;
}

export function getCachedQrDataUrl(
  text: string,
  options?: { width?: number; margin?: number; darkColor?: string; lightColor?: string }
): string | null {
  if (!text) return null;
  const key = buildQrCacheKey(
    text,
    options?.width ?? 320,
    options?.margin ?? 2,
    options?.darkColor ?? '#1b2430',
    options?.lightColor ?? '#ffffff'
  );
  const hit = qrDataUrlCache.get(key);
  if (!hit) return null;
  // Refresh insertion order (LRU)
  qrDataUrlCache.delete(key);
  qrDataUrlCache.set(key, hit);
  return hit;
}

export async function generateQrDataUrl(
  text: string,
  options?: { width?: number; margin?: number; darkColor?: string; lightColor?: string }
): Promise<string> {
  if (!text) return '';
  const width = options?.width ?? 320;
  const margin = options?.margin ?? 2;
  const darkColor = options?.darkColor ?? '#1b2430';
  const lightColor = options?.lightColor ?? '#ffffff';
  const key = buildQrCacheKey(text, width, margin, darkColor, lightColor);

  const cached = qrDataUrlCache.get(key);
  if (cached) {
    qrDataUrlCache.delete(key);
    qrDataUrlCache.set(key, cached);
    return cached;
  }

  const pending = qrInFlight.get(key);
  if (pending) return pending;

  const task = QRCode.toDataURL(text, {
    width,
    margin,
    errorCorrectionLevel: 'M',
    color: { dark: darkColor, light: lightColor },
  })
    .then(url => {
      qrDataUrlCache.set(key, url);
      if (qrDataUrlCache.size > MAX_QR_CACHE) {
        const oldestKey = qrDataUrlCache.keys().next().value;
        if (oldestKey !== undefined) qrDataUrlCache.delete(oldestKey);
      }
      return url;
    })
    .finally(() => {
      qrInFlight.delete(key);
    });

  qrInFlight.set(key, task);
  return task;
}

export async function downloadQrPng(
  text: string,
  filename: string,
  width = 640
): Promise<boolean> {
  if (!text || typeof document === 'undefined') return false;
  try {
    const dataUrl = await generateQrDataUrl(text, { width, margin: 3 });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename.endsWith('.png') ? filename : `${filename}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch (err) {
    console.warn('[QrCode] downloadQrPng error:', err);
    return false;
  }
}

interface QrCodeImageProps {
  value: string;
  size?: number;
  alt?: string;
  className?: string;
  margin?: number;
  darkColor?: string;
}

export function QrCodeImage({
  value,
  size = 240,
  alt = 'Mã QR',
  className = 'w-40 h-40 object-contain',
  margin = 2,
  darkColor = '#1b2430',
}: QrCodeImageProps) {
  const renderWidth = Math.max(size * 2, 320);
  const [src, setSrc] = useState<string>(
    () => getCachedQrDataUrl(value, { width: renderWidth, margin, darkColor }) || ''
  );

  useEffect(() => {
    let active = true;
    if (!value) {
      setSrc('');
      return;
    }
    const cached = getCachedQrDataUrl(value, { width: renderWidth, margin, darkColor });
    if (cached) {
      setSrc(cached);
      return;
    }
    generateQrDataUrl(value, { width: renderWidth, margin, darkColor })
      .then(url => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setSrc('');
      });
    return () => {
      active = false;
    };
  }, [value, renderWidth, margin, darkColor]);

  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-white text-slate-400 ${className}`}>
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  return <NextImage unoptimized src={src} alt={alt} width={size} height={size} className={className} />;
}
