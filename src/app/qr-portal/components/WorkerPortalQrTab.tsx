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
  MapPin,
  QrCode,
  ShieldCheck,
  ClipboardCheck,
  Wrench,
  Clock,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import { QrCodeImage, downloadQrPng } from '@/components/QrCodeImage';
import { printQrBulletinPoster, PosterPaperSize } from '@/lib/qrPosterPrint';
import { useKtxStructure } from '@/lib/ktxStructure';
import { useOperations } from '@/context/OperationsContext';
import { useKtxZones } from '@/lib/ktxZones';
import { isDiningZoneLabel } from '@/lib/dayOrder';
import { naturalSortCompare } from '@/data/workers';

export default function WorkerPortalQrTab() {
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

  const portalPath = useMemo(() => {
    const params = new URLSearchParams();
    if (selectedKtx.trim()) params.set('ktx', selectedKtx.trim());
    if (selectedDay.trim()) params.set('day', selectedDay.trim());
    const qs = params.toString();
    return qs ? `/portal?${qs}` : '/portal';
  }, [selectedKtx, selectedDay]);

  const portalUrl = useMemo(() => {
    return origin ? `${origin}${portalPath}` : portalPath;
  }, [origin, portalPath]);

  const scopeLabel = useMemo(() => {
    if (!selectedKtx) return 'Toàn hệ thống KTX';
    if (!selectedDay) return selectedKtx;
    return `${selectedKtx} · ${selectedDay}`;
  }, [selectedKtx, selectedDay]);

  if (!isMounted) {
    return (
      <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto animate-pulse" suppressHydrationWarning>
        <div className="h-64 bg-surf border border-bdr rounded-xl" />
      </div>
    );
  }

  const localOnly = !origin || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(new URL(origin).hostname);
  const handleDownload = async () => {
    const suffix = [selectedKtx, selectedDay].filter(Boolean).join('_').replace(/\s+/g, '_');
    const filename = suffix ? `qr-cong-cong-nhan-${suffix}.png` : 'qr-cong-cong-nhan-ktx.png';
    const ok = await downloadQrPng(portalUrl, filename, 720);
    if (!ok) toast.error('Không thể tạo file ảnh QR.');
    else toast.success('Đã tải ảnh QR Cổng Công Nhân.');
  };

  const handlePrint = async (size: PosterPaperSize = paperSize) => {
    const ok = await printQrBulletinPoster({
      url: portalUrl,
      paperSize: size,
      orgName: selectedKtx || undefined,
      badgeText: 'Cổng Công Nhân 1-Chạm · Thẻ Cư Trú Điện Tử',
      title: selectedDay
        ? `Cổng Công Nhân KTX — ${selectedDay}`
        : selectedKtx
          ? `Cổng Công Nhân — ${selectedKtx}`
          : 'Cổng Công Nhân Ký Túc Xá 1-Chạm',
      subtitle:
        'Quét 1 mã QR duy nhất để mở Thẻ Cư Trú Điện Tử, xem phòng/giường, tra cứu kết quả duyệt hồ sơ & tạm trú, và Điểm danh / Báo hỏng / Check-out nhanh.',
      metaLine: selectedKtx ? `Khu vực niêm yết: ${scopeLabel}` : 'Áp dụng cho toàn hệ thống Ký Túc Xá',
      accentHex: '#1d4ed8',
      steps: [
        {
          title: 'Quét mã QR bằng điện thoại',
          detail: 'Dùng Camera hoặc Zalo quét mã QR trên bảng tin để mở Cổng Công Nhân.',
        },
        {
          title: 'Nhập CCCD hoặc Mã NV (chỉ 1 lần)',
          detail: 'Điện thoại sẽ tự ghi nhớ thông tin để các lần sau mở thẳng Thẻ Cư Trú Điện Tử.',
        },
        {
          title: 'Dùng mọi tiện ích với 1 chạm',
          detail: 'Xuất trình QR cá nhân, xem tình trạng tạm trú, Điểm danh, Báo hỏng phòng hoặc Check-out.',
        },
      ],
      footerNote: `Ban Quản Lý ${selectedKtx || 'Hệ Thống KTX'} · Giữ gìn bảng mã QR sạch sẽ để toàn thể công nhân sử dụng thuận tiện`,
    });
    if (!ok) toast.error('Không thể tạo mẫu in Poster QR.');
  };

  const handleCopyLink = () => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(portalUrl);
      setCopied(true);
      toast.success('Đã sao chép đường dẫn Cổng Công Nhân.');
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-5 max-w-7xl mx-auto">
      {/* Header Banner */}
      <div className="bg-surf border border-bdr rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-pri/15 border border-pri/30 flex items-center justify-center shrink-0">
            <Smartphone size={22} className="text-pri2" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-tx">
              Phát hành QR Cổng Công Nhân 1-Chạm
            </h2>
            <p className="text-xs sm:text-sm text-mu mt-0.5 max-w-2xl">
              Một mã QR thống nhất dán tại cổng bảo vệ, bảng tin và từng dãy nhà. Công nhân quét để mở Thẻ Cư Trú Điện Tử, tra cứu duyệt đơn / tạm trú và Điểm danh, Báo hỏng, Check-out mà không cần quét nhiều mã rời rạc.
            </p>
          </div>
        </div>

        <a
          href={portalPath}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[44px] px-4 rounded-xl bg-pri hover:bg-pri2 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shrink-0"
        >
          <ExternalLink size={15} />
          <span>Mở xem thử /portal</span>
        </a>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: QR Preview & Print Controls */}
        <div className="lg:col-span-7 bg-surf border border-bdr rounded-2xl p-5 space-y-5">
          {/* Optional Zone Label Selector */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-tx">
              <MapPin size={14} className="text-pri2" />
              <span>Phạm vi hiển thị trên Poster (tuỳ chọn)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-mu mb-1">Khu KTX</label>
                <select
                  value={selectedKtx}
                  onChange={e => {
                    setSelectedKtx(e.target.value);
                    setSelectedDay('');
                  }}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-page border border-bdr2 text-xs sm:text-sm text-tx focus:outline-none focus:border-pri2"
                >
                  <option value="">Tất cả KTX (QR dùng chung cổng chính)</option>
                  {ktxOptions.map(k => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-mu mb-1">Dãy nhà</label>
                <select
                  value={selectedDay}
                  disabled={!selectedKtx}
                  onChange={e => setSelectedDay(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-page border border-bdr2 text-xs sm:text-sm text-tx focus:outline-none focus:border-pri2 disabled:opacity-50"
                >
                  <option value="">Tất cả các dãy trong khu</option>
                  {dayOptions.map(d => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {localOnly && <p className="text-xs text-wn" role="status">Mã tự phục vụ chỉ dùng trên máy này. In và chia sẻ từ website chính thức.</p>}
          {/* QR Code Showcase + URL */}
          <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-2xl bg-page border border-bdr">
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shrink-0 shadow-sm">
              <QrCodeImage
                value={portalUrl}
                size={180}
                alt="Mã QR Cổng Công Nhân"
                className="w-[180px] h-[180px] object-contain"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-3 w-full">
              <div>
                <p className="text-xs font-semibold text-pri2 uppercase tracking-wider">
                  {scopeLabel}
                </p>
                <h3 className="text-base font-bold text-tx mt-0.5">
                  Mã QR Cổng Công Nhân KTX
                </h3>
                <p className="text-xs text-mu mt-1 leading-relaxed">
                  Hỗ trợ đầy đủ trên điện thoại Android &amp; iPhone qua Camera hoặc Zalo, không cần cài ứng dụng.
                </p>
              </div>

              <div className="flex items-center gap-2 p-2 rounded-xl bg-surf border border-bdr">
                <code className="text-[11px] font-mono text-mu truncate flex-1 select-all">
                  {portalUrl}
                </code>
                <button
                  type="button"
                  disabled={localOnly} style={{opacity:localOnly ? 0.5 : 1}} onClick={handleCopyLink}
                  className="min-h-[34px] px-2.5 rounded-lg bg-act hover:bg-bdr text-tx text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                >
                  {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
                  <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Paper Size & Export Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="inline-flex items-center rounded-xl bg-page border border-bdr p-1 self-start">
              {(['A4', 'A5'] as PosterPaperSize[]).map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setPaperSize(size)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    paperSize === size
                      ? 'bg-pri text-white'
                      : 'text-mu hover:text-tx'
                  }`}
                >
                  Khổ {size}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={localOnly} style={{opacity:localOnly ? 0.5 : 1}} onClick={handleDownload}
                className="min-h-[42px] px-4 rounded-xl bg-page hover:bg-act border border-bdr2 text-tx text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Download size={15} className="text-pri2" />
                <span>Tải ảnh PNG</span>
              </button>

              <button
                type="button"
                disabled={localOnly} style={{opacity:localOnly ? 0.5 : 1}} onClick={() => void handlePrint(paperSize)}
                className="min-h-[42px] px-4 rounded-xl bg-pri hover:bg-pri2 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Printer size={15} />
                <span>In Poster {paperSize}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right: Operational Guide & Capabilities */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-surf border border-bdr rounded-2xl p-5 space-y-3.5">
            <h3 className="text-sm font-bold text-tx">Công nhân làm được gì khi quét mã này?</h3>
            <div className="divide-y divide-bdr">
              <div className="py-3 first:pt-0 flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-pri/15 flex items-center justify-center shrink-0">
                  <QrCode size={16} className="text-pri2" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-semibold text-tx">
                    Thẻ Cư Trú Điện Tử &amp; QR Cá Nhân
                  </p>
                  <p className="text-xs text-mu mt-0.5">
                    Hiển thị rõ KTX, Dãy, Phòng, Giường và mã QR phóng to tương thích trực tiếp với máy quét Kiểm Tra Giường của quản lý.
                  </p>
                </div>
              </div>

              <div className="py-3 flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-okbg flex items-center justify-center shrink-0">
                  <ClipboardCheck size={16} className="text-ok" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-semibold text-tx">
                    Điểm danh &amp; Báo hỏng tự điền sẵn
                  </p>
                  <p className="text-xs text-mu mt-0.5">
                    Tự nhận diện đợt điểm danh đang mở hôm nay, tự điền sẵn Mã NV và vị trí phòng khi bấm Điểm danh, Báo hỏng hoặc Check-out.
                  </p>
                </div>
              </div>

              <div className="py-3 flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg tint-wn flex items-center justify-center shrink-0">
                  <Clock size={16} className="text-wn" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-semibold text-tx">
                    Tự tra cứu duyệt đơn &amp; hạn tạm trú
                  </p>
                  <p className="text-xs text-mu mt-0.5">
                    Hiển thị ngay kết quả duyệt Đăng ký mới, duyệt Check-out và cảnh báo nếu công nhân quá hạn 7 ngày chưa khai báo tạm trú.
                  </p>
                </div>
              </div>

              <div className="py-3 last:pb-0 flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-act flex items-center justify-center shrink-0">
                  <ShieldCheck size={16} className="text-ok" />
                </div>
                <div>
                  <p className="text-xs sm:text-sm font-semibold text-tx">
                    Bảo mật dữ liệu nhân sự (Zero-PII)
                  </p>
                  <p className="text-xs text-mu mt-0.5">
                    Số CCCD hiển thị dạng che ký tự giữa, không lộ số điện thoại hay thông tin của công nhân khác.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-surf border border-bdr rounded-2xl p-4 flex items-start gap-3">
            <Wrench size={16} className="text-pri2 shrink-0 mt-0.5" />
            <div className="text-xs text-mu leading-relaxed">
              <span className="font-semibold text-tx">Gợi ý niêm yết:</span> In Poster{' '}
              <strong className="text-tx">khổ A4</strong> dán tại cổng bảo vệ &amp; khu nhà ăn, và in{' '}
              <strong className="text-tx">khổ A5</strong> gắn đầu mỗi dãy nhà để công nhân dễ dàng quét lần đầu.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
