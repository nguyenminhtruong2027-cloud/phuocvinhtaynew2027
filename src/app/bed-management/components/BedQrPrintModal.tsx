'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Printer, Loader2, QrCode, AlertCircle, Search, CheckSquare, Square } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { compareKtxNames } from '@/data/workers';
import { QrCodeImage, generateQrDataUrl } from '@/components/QrCodeImage';
import { printHtmlViaIframe, escapeHtml } from '@/lib/printHtml';
import { deduplicateBedRows, normalizeBedLabel } from '@/lib/bedSync';
import { extractRoomNumber } from '@/lib/facilityCapacity';

export interface PrintBedRow {
  id: string;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  status: 'empty' | 'occupied' | 'maintenance';
  ma_nv: string | null;
  ho_va_ten: string | null;
}

type LabelSizeMode = '5x8' | '4x6';

const PREVIEW_PAGE_SIZE = 24;
const PRINT_BATCH_SIZE = 12;
const PRINT_WARN_THRESHOLD = 120;
const QR_PRINT_WIDTH = 320; // Shared with QrCodeImage cache key (Math.max(160*2, 320))

function getBedQrBase(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/qr-portal?tab=bed_inspect&bed_qr=`;
  }
  return '/qr-portal?tab=bed_inspect&bed_qr=';
}

function bedQrUrl(bed: PrintBedRow): string {
  const data = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bed?.id || '')
    ? bed.id
    : encodeURIComponent([bed?.ktx, bed?.day, bed?.phong_so, bed?.giuong].filter(Boolean).join('|'));
  return `${getBedQrBase()}${data}`;
}

function normalizePrintBedRows(rows: PrintBedRow[]): PrintBedRow[] {
  const normalized = rows
    .map((r, i) => {
      const rawRoom = String(r?.phong_so ?? '').trim();
      const rawBed = String(r?.giuong ?? '').trim();
      return {
        id: String(r?.id ?? `bed-${i}`),
        ktx: String(r?.ktx ?? '').trim(),
        day: String(r?.day ?? '').trim(),
        phong_so: extractRoomNumber(rawRoom) || rawRoom,
        giuong: normalizeBedLabel(rawBed) || rawBed,
        status:
          r?.status === 'occupied'
            ? ('occupied' as const)
            : r?.status === 'maintenance'
              ? ('maintenance' as const)
              : ('empty' as const),
        ma_nv: r?.ma_nv ? String(r.ma_nv) : null,
        ho_va_ten: r?.ho_va_ten ? String(r.ho_va_ten) : null,
      };
    })
    .filter(b => b.ktx && b.day && b.phong_so && b.giuong);

  return deduplicateBedRows(normalized).kept.sort((a, b) => {
    const kCmp = compareKtxNames(a.ktx, b.ktx);
    if (kCmp !== 0) return kCmp;
    const dCmp = a.day.localeCompare(b.day, 'vi', { numeric: true });
    if (dCmp !== 0) return dCmp;
    const rCmp = a.phong_so.localeCompare(b.phong_so, 'vi', { numeric: true });
    if (rCmp !== 0) return rCmp;
    return a.giuong.localeCompare(b.giuong, 'vi', { numeric: true });
  });
}

function sortRooms(rooms: string[]): string[] {
  return [...rooms].sort((a, b) => {
    const na = parseInt(a, 10);
    const nb = parseInt(b, 10);
    return !isNaN(na) && !isNaN(nb) ? na - nb : a.localeCompare(b, 'vi', { numeric: true });
  });
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Khi đặt, modal chỉ in tem của đúng giường này (dùng cho /qr-portal). */
  lockedBed?: PrintBedRow | null;
  /** Dữ liệu giường đã có sẵn trong bộ nhớ (tránh tải lại toàn bộ bảng beds). */
  initialBeds?: PrintBedRow[];
  /** Phạm vi lọc sẵn từ màn hình Phòng & Giường. */
  initialKtx?: string;
  initialDay?: string;
  initialRoom?: string;
}

export default function BedQrPrintModal({
  open,
  onClose,
  lockedBed = null,
  initialBeds,
  initialKtx = '',
  initialDay = '',
  initialRoom = '',
}: Props) {
  const [beds, setBeds] = useState<PrintBedRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [scopeKtx, setScopeKtx] = useState('');
  const [scopeDay, setScopeDay] = useState('');
  const [scopeRoom, setScopeRoom] = useState('');
  const [searchText, setSearchText] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [previewLimit, setPreviewLimit] = useState(PREVIEW_PAGE_SIZE);
  const [allowBulkPreview, setAllowBulkPreview] = useState(false);
  const [showOccupant, setShowOccupant] = useState(false);
  const [labelSize, setLabelSize] = useState<LabelSizeMode>('5x8');
  const [printing, setPrinting] = useState(false);
  const [printProgress, setPrintProgress] = useState<{ done: number; total: number } | null>(null);

  const scopeCacheRef = useRef<Map<string, PrintBedRow[]>>(new Map());
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) supabaseRef.current = createClient();
  const supabase = supabaseRef.current;

  const hasInitialBeds = Boolean(initialBeds && initialBeds.length > 0);

  // Scoped DB loader (only used when initialBeds is NOT provided)
  const loadScopedBeds = useCallback(
    async (ktxFilter: string, dayFilter: string, roomFilter: string) => {
      const cacheKey = `${ktxFilter}||${dayFilter}||${roomFilter}`;
      const cached = scopeCacheRef.current.get(cacheKey);
      if (cached) {
        setBeds(cached);
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const byId = new Map<string, PrintBedRow>();
        let from = 0;
        const maxPages = roomFilter ? 1 : dayFilter ? 3 : 8;
        for (let page = 0; page < maxPages; page++) {
          let query = supabase
            .from('beds')
            .select('id, ktx, day, phong_so, giuong, status, ma_nv, ho_va_ten')
            .order('id', { ascending: true });
          if (ktxFilter) query = query.eq('ktx', ktxFilter);
          if (dayFilter) query = query.eq('day', dayFilter);
          if (roomFilter) query = query.eq('phong_so', roomFilter);

          const { data, error } = await query.range(from, from + 999);
          if (error) {
            console.warn('[qr-print] load beds error:', error.message);
            break;
          }
          const list = (data ?? []) as Record<string, unknown>[];
          list.forEach((r, i) => {
            const id = String(r?.id ?? `bed-${from}-${i}`);
            byId.set(id, {
              id,
              ktx: String(r?.ktx ?? '').trim(),
              day: String(r?.day ?? '').trim(),
              phong_so: String(r?.phong_so ?? '').trim(),
              giuong: String(r?.giuong ?? '').trim(),
              status:
                r?.status === 'occupied'
                  ? 'occupied'
                  : r?.status === 'maintenance'
                    ? 'maintenance'
                    : 'empty',
              ma_nv: r?.ma_nv ? String(r.ma_nv) : null,
              ho_va_ten: r?.ho_va_ten ? String(r.ho_va_ten) : null,
            });
          });
          if (list.length < 1000) break;
          from += 1000;
        }
        const cleaned = normalizePrintBedRows(Array.from(byId.values()));
        scopeCacheRef.current.set(cacheKey, cleaned);
        setBeds(cleaned);
      } catch (err) {
        console.warn('[qr-print] load beds failed:', err);
      } finally {
        setLoading(false);
      }
    },
    [supabase]
  );

  // Initialize scope & reset transient UI state each time modal opens
  useEffect(() => {
    if (!open) return;
    setSearchText('');
    setSelectedIds(new Set());
    setSelectionMode(false);
    setPreviewLimit(PREVIEW_PAGE_SIZE);
    setAllowBulkPreview(false);
    setPrintProgress(null);

    if (lockedBed) {
      setBeds(normalizePrintBedRows([lockedBed]));
      setScopeKtx(lockedBed.ktx || '');
      setScopeDay(lockedBed.day || '');
      setScopeRoom(lockedBed.phong_so || '');
      setLoading(false);
      return;
    }

    const nextKtx = initialKtx.trim();
    const nextDay = initialDay.trim();
    const nextRoom = initialRoom.trim();
    setScopeKtx(nextKtx);
    setScopeDay(nextDay);
    setScopeRoom(nextRoom);

    if (hasInitialBeds && initialBeds) {
      setBeds(normalizePrintBedRows(initialBeds));
      setLoading(false);
    } else {
      void loadScopedBeds(nextKtx, nextDay, nextRoom);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, lockedBed, hasInitialBeds, initialKtx, initialDay, initialRoom]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setPreviewLimit(PREVIEW_PAGE_SIZE);
    setAllowBulkPreview(Boolean(scopeRoom || scopeDay));
  }, [scopeKtx, scopeDay, scopeRoom, searchText]);

  const ktxList = useMemo(
    () => [...new Set(beds.map(b => b.ktx).filter(Boolean))].sort(compareKtxNames),
    [beds]
  );
  const dayList = useMemo(
    () =>
      [...new Set(beds.filter(b => !scopeKtx || b.ktx === scopeKtx).map(b => b.day).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, 'vi', { numeric: true })
      ),
    [beds, scopeKtx]
  );
  const roomList = useMemo(
    () =>
      sortRooms(
        [
          ...new Set(
            beds
              .filter(b => (!scopeKtx || b.ktx === scopeKtx) && (!scopeDay || b.day === scopeDay))
              .map(b => b.phong_so)
              .filter(Boolean)
          ),
        ]
      ),
    [beds, scopeKtx, scopeDay]
  );

  // If user changes scope AND we did not receive initialBeds, query only the narrowed scope
  const handleChangeKtx = (val: string) => {
    setScopeKtx(val);
    setScopeDay('');
    setScopeRoom('');
    setSelectedIds(new Set());
    setSelectionMode(false);
    if (!hasInitialBeds && !lockedBed) {
      void loadScopedBeds(val, '', '');
    }
  };

  const handleChangeDay = (val: string) => {
    setScopeDay(val);
    setScopeRoom('');
    setSelectedIds(new Set());
    setSelectionMode(false);
    if (!hasInitialBeds && !lockedBed) {
      void loadScopedBeds(scopeKtx, val, '');
    }
  };

  const handleChangeRoom = (val: string) => {
    setScopeRoom(val);
    setSelectedIds(new Set());
    setSelectionMode(false);
    if (!hasInitialBeds && !lockedBed) {
      void loadScopedBeds(scopeKtx, scopeDay, val);
    }
  };

  const filteredBeds = useMemo(() => {
    if (lockedBed) return beds;
    const q = searchText.trim().toLowerCase();
    return beds.filter(b => {
      if (scopeKtx && b.ktx !== scopeKtx) return false;
      if (scopeDay && b.day !== scopeDay) return false;
      if (scopeRoom && b.phong_so !== scopeRoom) return false;
      if (q) {
        const hay = `${b.phong_so} p${b.phong_so} g${b.giuong} ${b.giuong} ${b.ho_va_ten || ''} ${b.ma_nv || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [beds, scopeKtx, scopeDay, scopeRoom, searchText, lockedBed]);

  const bedsToPrint = useMemo(() => {
    if (lockedBed) return beds;
    if (!selectionMode) return filteredBeds;
    return filteredBeds.filter(b => selectedIds.has(b.id));
  }, [lockedBed, beds, selectionMode, filteredBeds, selectedIds]);

  const shouldDeferPreview =
    !lockedBed && !scopeDay && !scopeRoom && !searchText.trim() && !allowBulkPreview && filteredBeds.length > PREVIEW_PAGE_SIZE;

  const visiblePreviewBeds = useMemo(() => {
    if (shouldDeferPreview) return [];
    return filteredBeds.slice(0, previewLimit);
  }, [shouldDeferPreview, filteredBeds, previewLimit]);

  const toggleBedSelection = (id: string) => {
    setSelectionMode(true);
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectionMode(true);
    setSelectedIds(new Set(filteredBeds.map(b => b.id)));
  };

  const handleClearSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };

  const handlePrintLabels = useCallback(async () => {
    if (bedsToPrint.length === 0) return;
    setPrinting(true);
    setPrintProgress({ done: 0, total: bedsToPrint.length });
    try {
      const htmlItems: string[] = [];
      for (let i = 0; i < bedsToPrint.length; i += PRINT_BATCH_SIZE) {
        const chunk = bedsToPrint.slice(i, i + PRINT_BATCH_SIZE);
        const chunkHtml = await Promise.all(
          chunk.map(async bed => {
            const qrSrc = await generateQrDataUrl(bedQrUrl(bed), {
              width: QR_PRINT_WIDTH,
              margin: 2,
              darkColor: '#0B0F17',
            });
            const occupantText =
              bed.status === 'occupied'
                ? bed.ho_va_ten || bed.ma_nv || 'Đã ở'
                : bed.status === 'maintenance'
                  ? 'Đang bảo trì'
                  : 'Giường trống';
            const shortId = bed.id.length > 8 ? bed.id.slice(0, 8).toUpperCase() : bed.id;
            return `
              <div class="label">
                <div class="hd">${escapeHtml(bed.ktx || 'Khu ký túc xá')}</div>
                <div class="qr"><img src="${qrSrc}" alt="QR" /></div>
                <div class="meta">
                  <div class="loc">${escapeHtml([bed.day, `P.${bed.phong_so}`].filter(Boolean).join(' · '))}</div>
                  <div class="room">Giường ${escapeHtml(bed.giuong || '—')}</div>
                  ${showOccupant ? `<div class="occ">${escapeHtml(occupantText)}</div>` : `<div class="code">ID: ${escapeHtml(shortId)}</div>`}
                </div>
              </div>`;
          })
        );
        htmlItems.push(...chunkHtml);
        setPrintProgress({ done: Math.min(i + chunk.length, bedsToPrint.length), total: bedsToPrint.length });
        // Yield briefly so UI progress updates smoothly on large batches
        if (i + PRINT_BATCH_SIZE < bedsToPrint.length) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }

      const isCompact = labelSize === '4x6';
      printHtmlViaIframe(`<!doctype html>
<html><head><meta charset="utf-8"><title>In Tem Mã QR Giường</title>
<style>
  @page { size: A4; margin: ${isCompact ? '6mm' : '8mm'}; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; color: #0B0F17; }
  .grid { display: grid; grid-template-columns: repeat(${isCompact ? 4 : 3}, ${isCompact ? '4.4cm' : '5cm'}); gap: ${isCompact ? '3mm' : '4mm'}; }
  .label { width: ${isCompact ? '4.4cm' : '5cm'}; height: ${isCompact ? '6.2cm' : '8cm'}; border: 1px solid #cbd5e1; border-radius: 6px; padding: ${isCompact ? '2.2mm' : '3mm'}; box-sizing: border-box; display: flex; flex-direction: column; break-inside: avoid; page-break-inside: avoid; }
  .hd { text-align: center; font-size: ${isCompact ? '7.5pt' : '8.5pt'}; font-weight: 800; text-transform: uppercase; letter-spacing: 0.4px; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .qr { flex: 1; display: flex; align-items: center; justify-content: center; min-height: 0; }
  .qr img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .meta { text-align: center; line-height: 1.25; }
  .loc { font-size: ${isCompact ? '8pt' : '9pt'}; font-weight: 800; }
  .room { font-size: ${isCompact ? '9.5pt' : '11pt'}; font-weight: 900; color: #1d4ed8; }
  .occ { font-size: ${isCompact ? '8pt' : '9.5pt'}; font-weight: 700; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .code { font-size: 7pt; font-family: monospace; color: #64748b; margin-top: 1px; }
</style></head>
<body><div class="grid">${htmlItems.join('')}</div></body></html>`);
    } finally {
      setPrinting(false);
      setPrintProgress(null);
    }
  }, [bedsToPrint, showOccupant, labelSize]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-0 sm:p-4"
      onClick={() => !printing && onClose()}
    >
      <div
        className="bg-surf border border-bdr rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-5xl flex flex-col max-h-[92vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-bdr no-print shrink-0">
          <div className="min-w-0">
            <h3 className="font-extrabold text-tx flex items-center gap-2">
              <QrCode size={17} className="text-pri2" /> In Tem Mã QR Giường
            </h3>
            <p className="text-xs text-mu mt-0.5 font-tabular">
              {lockedBed
                ? `Tem cho ${lockedBed.ktx} · ${lockedBed.day} · P.${lockedBed.phong_so} · G.${lockedBed.giuong}`
                : `Sẽ in ${bedsToPrint.length} tem (${labelSize === '5x8' ? '5×8 cm · 3 cột A4' : '4×6 cm · 4 cột A4'}) — ${hasInitialBeds ? 'dùng dữ liệu sẵn, không tải lại toàn hệ thống' : 'tải theo phạm vi chọn'}`}
            </p>
          </div>
          <button
            type="button"
            disabled={printing}
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-act text-mu hover:text-tx shrink-0 cursor-pointer disabled:opacity-40"
            aria-label="Đóng"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scope pickers & Print options */}
        {!lockedBed && (
          <div className="px-5 pt-3.5 pb-3 border-b border-bdr space-y-3 no-print shrink-0">
            <div className="flex flex-wrap gap-2.5 items-end">
              <div>
                <label className="text-[11px] font-bold text-mu uppercase tracking-wider">KTX</label>
                <select
                  value={scopeKtx}
                  onChange={e => handleChangeKtx(e.target.value)}
                  className="mt-1 block bg-page border border-bdr2 text-tx rounded-xl px-3 py-1.5 text-xs sm:text-sm font-semibold min-w-[140px] cursor-pointer"
                >
                  <option value="">Toàn bộ KTX</option>
                  {ktxList.map(k => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Dãy</label>
                <select
                  value={scopeDay}
                  onChange={e => handleChangeDay(e.target.value)}
                  disabled={!scopeKtx && ktxList.length > 1}
                  className="mt-1 block bg-page border border-bdr2 text-tx rounded-xl px-3 py-1.5 text-xs sm:text-sm font-semibold min-w-[115px] cursor-pointer disabled:opacity-40"
                >
                  <option value="">Tất cả dãy</option>
                  {dayList.map(d => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Phòng</label>
                <select
                  value={scopeRoom}
                  onChange={e => handleChangeRoom(e.target.value)}
                  disabled={!scopeDay && dayList.length > 1}
                  className="mt-1 block bg-page border border-bdr2 text-tx rounded-xl px-3 py-1.5 text-xs sm:text-sm font-semibold min-w-[115px] cursor-pointer disabled:opacity-40"
                >
                  <option value="">Tất cả phòng</option>
                  {roomList.map(r => (
                    <option key={r} value={r}>
                      Phòng {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex-1 min-w-[160px]">
                <label className="text-[11px] font-bold text-mu uppercase tracking-wider">Tìm nhanh</label>
                <div className="relative mt-1">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mu" />
                  <input
                    value={searchText}
                    onChange={e => setSearchText(e.target.value)}
                    placeholder="Số phòng, giường, tên..."
                    className="w-full bg-page border border-bdr2 text-tx rounded-xl pl-8 pr-3 py-1.5 text-xs sm:text-sm focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handlePrintLabels()}
                disabled={printing || bedsToPrint.length === 0}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs sm:text-sm font-extrabold transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {printing ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
                <span>
                  {printing && printProgress
                    ? `Đang tạo ${printProgress.done}/${printProgress.total}...`
                    : `In ${bedsToPrint.length} tem`}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-tx cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showOccupant}
                    onChange={e => setShowOccupant(e.target.checked)}
                    className="accent-pri"
                  />
                  <span>In kèm tên người ở</span>
                </label>

                <div className="inline-flex items-center rounded-lg border border-bdr2 bg-page p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setLabelSize('5x8')}
                    className={`px-2 py-1 rounded-md cursor-pointer ${labelSize === '5x8' ? 'bg-pri text-white' : 'text-mu hover:text-tx'}`}
                  >
                    5×8 cm
                  </button>
                  <button
                    type="button"
                    onClick={() => setLabelSize('4x6')}
                    className={`px-2 py-1 rounded-md cursor-pointer ${labelSize === '4x6' ? 'bg-pri text-white' : 'text-mu hover:text-tx'}`}
                  >
                    4×6 cm (tiết kiệm)
                  </button>
                </div>
              </div>

              {filteredBeds.length > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-bdr bg-page hover:bg-act text-tx font-semibold cursor-pointer"
                  >
                    <CheckSquare size={12} /> Chọn tất cả ({filteredBeds.length})
                  </button>
                  {selectionMode && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-bdr bg-page hover:bg-act text-mu hover:text-tx font-semibold cursor-pointer"
                    >
                      <Square size={12} /> Bỏ chọn lẻ ({selectedIds.size})
                    </button>
                  )}
                </div>
              )}
            </div>

            {bedsToPrint.length > PRINT_WARN_THRESHOLD && (
              <div className="rounded-xl border border-wn/50 tint-wn px-3 py-2 flex items-center gap-2 text-xs text-wn">
                <AlertCircle size={14} className="shrink-0" />
                <span>
                  Đang chọn <strong>{bedsToPrint.length} tem</strong>. Nên lọc theo <strong>Dãy</strong> hoặc <strong>Phòng</strong> (hoặc tích chọn lẻ từng giường cần in lại) để in nhanh và đỡ tốn giấy.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Print button cho lockedBed (qr-portal) */}
        {lockedBed && (
          <div className="px-5 pt-3.5 pb-3 border-b border-bdr flex flex-wrap items-center justify-between gap-2 no-print shrink-0">
            <label className="inline-flex items-center gap-1.5 text-xs text-tx cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showOccupant}
                onChange={e => setShowOccupant(e.target.checked)}
                className="accent-pri"
              />
              <span>In kèm tên người ở</span>
            </label>
            <button
              type="button"
              onClick={() => void handlePrintLabels()}
              disabled={printing}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-sm font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
            >
              {printing ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />}
              <span>{printing ? 'Đang tạo tem...' : 'In ngay (5×8 cm)'}</span>
            </button>
          </div>
        )}

        {/* Body */}
        {loading ? (
          <div className="flex-1 flex items-center justify-center py-16 gap-2 text-xs text-mu">
            <Loader2 size={20} className="animate-spin text-pri2" />
            <span>Đang tải danh sách giường theo phạm vi...</span>
          </div>
        ) : filteredBeds.length === 0 ? (
          <div className="m-5 rounded-xl border border-wn/50 tint-wn p-4 flex items-center gap-2 no-print">
            <AlertCircle size={15} className="text-wn shrink-0" />
            <p className="text-xs text-wn">
              Không có giường nào khớp phạm vi lọc. Thử đổi KTX, Dãy, Phòng hoặc từ khóa tìm kiếm.
            </p>
          </div>
        ) : shouldDeferPreview ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 py-12 text-center space-y-3 no-print">
            <div className="w-12 h-12 rounded-2xl bg-bdg border border-bdr2 flex items-center justify-center text-lnk">
              <QrCode size={22} />
            </div>
            <div className="space-y-1 max-w-md">
              <p className="text-sm font-bold text-tx">
                Có {filteredBeds.length.toLocaleString('vi-VN')} tem trong phạm vi hiện tại
              </p>
              <p className="text-xs text-mu leading-relaxed">
                Để máy không bị đơ khi vẽ hàng trăm mã QR cùng lúc, hãy chọn <strong>Dãy</strong> hoặc <strong>Phòng</strong> ở phía trên, hoặc xem trước từng đợt {PREVIEW_PAGE_SIZE} tem.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAllowBulkPreview(true)}
              className="px-4 py-2 rounded-xl border border-bdr2 bg-page hover:bg-act text-xs font-bold text-tx cursor-pointer"
            >
              Xem trước {PREVIEW_PAGE_SIZE} tem đầu tiên
            </button>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-5 py-4 no-print space-y-4">
            <div
              className={`grid gap-3 ${
                labelSize === '4x6'
                  ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {visiblePreviewBeds.map(bed => {
                const isSelected = !selectionMode || selectedIds.has(bed.id);
                const shortId = bed.id.length > 8 ? bed.id.slice(0, 8).toUpperCase() : bed.id;
                return (
                  <button
                    key={bed.id}
                    type="button"
                    onClick={() => !lockedBed && toggleBedSelection(bed.id)}
                    className={`qr-label relative rounded-xl border bg-white p-2.5 text-[#0B0F17] shadow-sm flex flex-col overflow-hidden text-left transition-all ${
                      labelSize === '4x6' ? 'aspect-[4/6]' : 'aspect-[5/8]'
                    } ${
                      !lockedBed ? 'cursor-pointer hover:border-pri2' : ''
                    } ${isSelected ? 'border-pri2 ring-1 ring-pri2/30' : 'border-bdr opacity-45'}`}
                  >
                    {!lockedBed && (
                      <span
                        className={`absolute top-2 right-2 w-5 h-5 rounded-md border flex items-center justify-center text-[10px] font-bold ${
                          isSelected
                            ? 'bg-pri border-pri text-white'
                            : 'bg-white border-slate-300 text-transparent'
                        }`}
                      >
                        ✓
                      </span>
                    )}
                    <p className="text-[9px] font-bold text-center text-slate-500 uppercase tracking-wider truncate px-4">
                      {bed.ktx || 'Khu ký túc xá'}
                    </p>
                    <div className="flex-1 min-h-0 flex items-center justify-center py-1">
                      <QrCodeImage
                        value={bedQrUrl(bed)}
                        size={160}
                        margin={2}
                        darkColor="#0B0F17"
                        alt={`QR giường ${bed.ktx} ${bed.day} P${bed.phong_so} G${bed.giuong}`}
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="space-y-0.5 text-center w-full">
                      <p className="text-[10px] font-extrabold truncate">
                        {[bed.day, `P.${bed.phong_so}`].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-xs font-black truncate text-pri">Giường {bed.giuong || '—'}</p>
                      {showOccupant ? (
                        <p className="text-[10px] font-bold truncate">
                          {bed.status === 'occupied'
                            ? bed.ho_va_ten || bed.ma_nv || 'Đã ở'
                            : bed.status === 'maintenance'
                              ? 'Đang bảo trì'
                              : 'Giường trống'}
                        </p>
                      ) : (
                        <p className="text-[8px] text-slate-400 font-mono truncate">ID: {shortId}</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {filteredBeds.length > previewLimit && (
              <div className="flex items-center justify-center gap-3 pt-1">
                <span className="text-xs text-mu font-tabular">
                  Đang hiện {visiblePreviewBeds.length}/{filteredBeds.length} tem
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewLimit(prev => prev + PREVIEW_PAGE_SIZE)}
                  className="px-3.5 py-1.5 rounded-xl border border-bdr2 bg-page hover:bg-act text-xs font-bold text-tx cursor-pointer"
                >
                  Xem thêm {Math.min(PREVIEW_PAGE_SIZE, filteredBeds.length - previewLimit)} tem
                </button>
              </div>
            )}

            <p className="text-[11px] text-mu text-center no-print">
              Bấm vào từng tem để chọn/bỏ chọn in lẻ. Mẹo: bỏ tick <b>In kèm tên người ở</b> để tem dán cố định lâu dài không cần in lại khi đổi người.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
