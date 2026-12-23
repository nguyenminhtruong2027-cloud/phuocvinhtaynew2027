'use client';

import {useAuth as useHubAuth} from '@/context/AuthContext';
import {useHubFilter} from '@/lib/useHubView';
import React, { useState, useEffect, useMemo } from 'react';
import {
  Download,
  Printer,
  ExternalLink,
  Copy,
  Check,
  CheckCircle2,
  KeyRound,
  FileCheck2,
  ClipboardList,
  ArrowRight,
  MapPin,
} from 'lucide-react';
import { toast } from 'sonner';
import { QrCodeImage, downloadQrPng } from '@/components/QrCodeImage';
import { printQrBulletinPoster, PosterPaperSize } from '@/lib/qrPosterPrint';
import { useKtxStructure } from '@/lib/ktxStructure';
import { useOperations } from '@/context/OperationsContext';
import { useKtxZones } from '@/lib/ktxZones';
import { isDiningZoneLabel } from '@/lib/dayOrder';
import { naturalSortCompare } from '@/data/workers';

export default function CheckoutPortalClient({
  onOpenApprovalTab,
  embedded = false,
}: {
  onOpenApprovalTab?: () => void;
  embedded?: boolean;
}) {
  const { ktxGroups } = useKtxStructure();
  const { selectedKtxScope } = useOperations();
  const { zones: ktxZones } = useKtxZones();
  const [isMounted, setIsMounted] = useState(false);
  const [origin, setOrigin] = useState('');
  const [selectedKtx, setSelectedKtx] = useState(() => (selectedKtxScope !== 'all' ? selectedKtxScope : ''));
  const [selectedDay, setSelectedDay] = useState('');
  const [copied, setCopied] = useState(false);
  const [paperSize, setPaperSize] = useState<PosterPaperSize>('A4');

  useEffect(() => {
    setIsMounted(true);
    if (typeof window !== 'undefined') {
      setOrigin(window.location.origin);
    }
  }, []);

  useEffect(() => {
    if (selectedKtxScope !== 'all') {
      setSelectedKtx(selectedKtxScope);
      setSelectedDay('');
    }
  }, [selectedKtxScope]);

  const {currentUser:viewer}=useHubAuth();
  const {visible:hubVisible}=useHubFilter(viewer?.id,viewer?.role==='super_admin');
  const ktxOptions = useMemo(() => {
    const set = new Set<string>();
    ktxGroups.forEach(g => { if (g.ktx) set.add(g.ktx); });
    ktxZones.forEach(z => { if (z.name && z.status !== 'archived') set.add(z.name); });
    return Array.from(set).filter(hubVisible).sort(naturalSortCompare);
  }, [hubVisible,ktxGroups, ktxZones]);

  const dayOptions = useMemo(() => {
    if (!selectedKtx) return [];
    const group = ktxGroups.find(g => g.ktx === selectedKtx);
    return (group?.days || [])
      .filter(d => d && !isDiningZoneLabel(d))
      .sort(naturalSortCompare);
  }, [ktxGroups, selectedKtx]);

  const checkoutPath = useMemo(() => {
    const params = new URLSearchParams();
    if (selectedKtx.trim()) params.set('ktx', selectedKtx.trim());
    if (selectedDay.trim()) params.set('day', selectedDay.trim());
    const qs = params.toString();
    return qs ? `/checkout?${qs}` : '/checkout';
  }, [selectedKtx, selectedDay]);

  const checkoutUrl = useMemo(() => {
    return origin ? `${origin}${checkoutPath}` : checkoutPath;
  }, [origin, checkoutPath]);

  const scopeLabel = useMemo(() => {
    if (!selectedKtx) return 'Toàn hệ thống KTX';
    if (!selectedDay) return selectedKtx;
    return `${selectedKtx} · ${selectedDay}`;
  }, [selectedKtx, selectedDay]);

  if (!isMounted) {
    return (
      <div className={embedded ? 'space-y-4 animate-pulse' : 'p-4 md:p-6 space-y-4 max-w-7xl mx-auto animate-pulse'} suppressHydrationWarning>
        <div className="h-56 bg-surf border border-bdr rounded-xl" />
      </div>
    );
  }

  const handleDownload = async () => {
    const suffix = [selectedKtx, selectedDay].filter(Boolean).join('_').replace(/\s+/g, '_');
    const filename = suffix ? `qr-check-out-${suffix}.png` : 'qr-check-out-ktx.png';
    const ok = await downloadQrPng(checkoutUrl, filename, 640);
    if (!ok) toast.error('Không thể tạo file ảnh QR.');
    else toast.success('Đã tải ảnh QR Check-out.');
  };

  const handlePrint = async (size: PosterPaperSize = paperSize) => {
    const ok = await printQrBulletinPoster({
      url: checkoutUrl,
      paperSize: size,
      orgName: selectedKtx || undefined,
      badgeText: 'Thủ tục dọn ra & trả phòng',
      title: selectedDay
        ? `Khai Báo Check-out — ${selectedDay}`
        : selectedKtx
          ? `Khai Báo Check-out — ${selectedKtx}`
          : 'Khai Báo Check-out Ký Túc Xá',
      subtitle:
        'Công nhân rời ký túc xá vui lòng quét mã QR bên dưới để khai báo trả phòng, hoàn trả giường và bàn giao cơ sở vật chất.',
      metaLine: selectedKtx ? `Khu vực áp dụng: ${scopeLabel} (điền sẵn khi quét)` : undefined,
      accentHex: '#b45309',
      steps: [
        {
          title: 'Quét mã QR',
          detail: 'Dùng Camera điện thoại hoặc Zalo quét mã niêm yết tại bảng tin / cổng KTX.',
        },
        {
          title: 'Xác nhận vị trí',
          detail: selectedDay
            ? `Hệ thống đã chọn sẵn ${scopeLabel}, chỉ cần chọn số phòng và tên công nhân.`
            : 'Chọn KTX, Dãy, Phòng đang lưu trú và xác nhận tên công nhân, lý do dọn ra.',
        },
        {
          title: 'Bàn giao & phê duyệt',
          detail: 'Bàn giao chìa khóa, nệm cho bảo vệ hoặc quản lý để hoàn tất giải phóng giường.',
        },
      ],
      footerNote: `Ban Quản Lý ${selectedKtx || 'Hệ Thống KTX'} · Vui lòng hoàn tất bàn giao chìa khóa & thiết bị trước khi rời khu lưu trú`,
    });
    if (!ok) toast.error('Không thể tạo mẫu in Poster QR.');
  };

  const handleCopyLink = () => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(checkoutUrl);
      setCopied(true);
      toast.success('Đã sao chép đường dẫn check-out.');
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className={embedded ? 'space-y-4 font-sans' : 'p-4 md:p-6 space-y-4 max-w-7xl mx-auto font-sans'}>
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-bdr">
          <div>
            <h1 className="text-lg md:text-xl font-bold tracking-tight text-tx">
              Mã QR Check-out &amp; Bàn Giao Phòng
            </h1>
            <p className="text-xs text-mu mt-0.5">
              Mã tiếp nhận khai báo dọn ra khỏi KTX để bảo vệ và ban quản trị đối chiếu bàn giao, giải phóng chỗ ở
            </p>
          </div>
          {onOpenApprovalTab && (
            <button
              type="button"
              onClick={onOpenApprovalTab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-bdr bg-surf hover:bg-act text-tx rounded-lg text-xs font-semibold transition-colors cursor-pointer w-fit whitespace-nowrap shrink-0"
            >
              <span>Mở danh sách Duyệt Check-out</span>
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      )}

      {/* Main QR Card */}
      <div className="bg-surf border border-bdr rounded-xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-6">
          <div className="shrink-0 flex flex-col items-center gap-2.5 w-44">
            <div className="p-2.5 border border-bdr bg-white rounded-lg">
              <QrCodeImage
                value={checkoutUrl}
                size={160}
                alt="Mã QR Check-out KTX"
                className="w-40 h-40 object-contain"
              />
            </div>

            <div className="flex items-center gap-1.5 w-full">
              <button
                type="button"
                onClick={handleDownload}
                className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 bg-side hover:bg-act text-tx border border-bdr rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors"
              >
                <Download size={12} />
                <span>Tải mã</span>
              </button>
              <button
                type="button"
                onClick={() => handlePrint(paperSize)}
                className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 bg-pri hover:opacity-90 text-white rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-opacity"
                title={`In Poster niêm yết khổ ${paperSize}`}
              >
                <Printer size={12} />
                <span>In {paperSize}</span>
              </button>
            </div>

            <div className="inline-flex items-center w-full bg-page border border-bdr rounded-lg p-0.5 text-[11px]">
              {(['A4', 'A5'] as const).map(sz => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setPaperSize(sz)}
                  className={`flex-1 py-1 rounded font-semibold transition-colors cursor-pointer ${
                    paperSize === sz ? 'bg-surf text-tx border border-bdr' : 'text-mu hover:text-tx'
                  }`}
                >
                  Poster {sz}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 text-center sm:text-left space-y-3 w-full">
            <div>
              <p className="text-xs font-semibold text-wn">Cổng dọn ra trực tuyến</p>
              <h2 className="font-bold text-base text-tx mt-0.5">
                Mã QR Check-out &amp; Bàn Giao Cơ Sở Vật Chất
              </h2>
              <p className="text-xs text-mu mt-1 leading-relaxed">
                Có thể in mã QR chung toàn KTX hoặc chọn sẵn KTX / Dãy để niêm yết riêng tại bảng tin từng dãy — công nhân quét mã sẽ được điền sẵn khu vực đang ở.
              </p>
            </div>

            {/* Optional KTX / Day prefill selector */}
            <div className="bg-page rounded-lg border border-bdr p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-tx inline-flex items-center gap-1.5">
                  <MapPin size={12} className="text-wn" />
                  Điền sẵn khu vực cho mã QR (tùy chọn)
                </span>
                {(selectedKtx || selectedDay) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedKtx('');
                      setSelectedDay('');
                    }}
                    className="text-[11px] text-lnk hover:underline font-semibold cursor-pointer"
                  >
                    Dùng chung toàn KTX
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={selectedKtx}
                  onChange={e => {
                    setSelectedKtx(e.target.value);
                    setSelectedDay('');
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr text-xs text-tx focus:outline-none focus:border-wn"
                >
                  <option value="">Toàn hệ thống KTX (mặc định)</option>
                  {ktxOptions.map(k => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedDay}
                  onChange={e => setSelectedDay(e.target.value)}
                  disabled={!selectedKtx}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr text-xs text-tx focus:outline-none focus:border-wn disabled:opacity-50"
                >
                  <option value="">Tất cả Dãy trong KTX</option>
                  {dayOptions.map(d => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* URL Box */}
            <div className="bg-page rounded-lg border border-bdr p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-mu">
                  Đường dẫn trả phòng ({scopeLabel})
                </span>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex items-center gap-1 text-wn hover:underline font-semibold cursor-pointer whitespace-nowrap"
                >
                  {copied ? (
                    <>
                      <Check size={12} className="text-ok" />
                      <span className="text-ok">Đã sao chép</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} />
                      <span>Sao chép link</span>
                    </>
                  )}
                </button>
              </div>

              <code className="block text-xs bg-surf px-2.5 py-1.5 rounded font-mono text-tx break-all border border-bdr">
                {checkoutUrl}
              </code>

              <div className="pt-0.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                <a
                  href={checkoutPath}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-tx hover:underline font-semibold"
                >
                  <ExternalLink size={12} className="text-wn" />
                  <span>Mở trang check-out để kiểm tra giao diện</span>
                </a>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2.5 gap-y-1 pt-0.5 text-xs text-mu">
              <span className="text-ok font-medium">Tiếp nhận trực tuyến 24/7</span>
              <span aria-hidden="true">·</span>
              <span>Đối chiếu bàn giao chìa khóa &amp; thiết bị</span>
              <span aria-hidden="true">·</span>
              <span>Hoàn trả giường phòng ngay khi duyệt</span>
            </div>
          </div>
        </div>
      </div>

      {!embedded && (
        <>
          {/* Step Guide Section */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            {[
              {
                step: '01',
                title: 'Quét mã QR',
                desc: 'Công nhân quét mã QR bằng Camera điện thoại hoặc Zalo tại bảng tin KTX.',
                icon: <ClipboardList className="text-wn" size={16} />,
              },
              {
                step: '02',
                title: 'Điền thông tin',
                desc: 'Chọn phòng đang lưu trú và xác nhận họ tên, giường, lý do dọn ra.',
                icon: <FileCheck2 className="text-wn" size={16} />,
              },
              {
                step: '03',
                title: 'Bàn giao tài sản',
                desc: 'Bàn giao nệm, chìa khóa và kiểm tra tình trạng cơ sở vật chất phòng ở.',
                icon: <KeyRound className="text-wn" size={16} />,
              },
              {
                step: '04',
                title: 'Quản lý phê duyệt',
                desc: 'Quản lý bấm phê duyệt dọn ra để hoàn trả chỗ trống tức thì trên toàn hệ thống.',
                icon: <CheckCircle2 className="text-ok" size={16} />,
              },
            ].map((item) => (
              <div
                key={item.step}
                className="bg-surf border border-bdr rounded-xl p-4 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-mu font-tabular">
                    Bước {item.step}
                  </span>
                  <div className="p-1.5 rounded-lg bg-page border border-bdr">{item.icon}</div>
                </div>
                <h3 className="font-bold text-tx text-sm">{item.title}</h3>
                <p className="text-xs text-mu leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
