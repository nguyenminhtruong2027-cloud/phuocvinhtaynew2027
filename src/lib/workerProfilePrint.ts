'use client';

import { calcSoNgay, type Worker } from '@/data/workers';
import { normalizeBedLabel } from '@/lib/bedSync';
import { getTamTruLoaiLabel, type TamTruLoai } from '@/lib/cccdHelpers';
import { formatRoomDisplay } from '@/lib/facilityCapacity';
import { escapeHtml, printHtmlViaIframe } from '@/lib/printHtml';
import { getEffectivePostMergerAddress } from '@/lib/vnAddress2025';

export interface WorkerProfilePrintOptions {
  worker: Worker;
  avatar?: string | null;
  tamTruStatus?: 'registered' | 'unregistered';
  tamTruLoai?: TamTruLoai;
  tamTruNgayDK?: string;
  tamTruHetHan?: string;
  tamTruMaHoSo?: string;
  postMergerAddress?: string;
  printedBy?: string;
}

function formatDateVN(raw?: string | null): string {
  if (!raw) return '—';
  const s = raw.trim();
  if (!s) return '—';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  return s;
}

function getCurrentVNDateParts(): {
  day: string;
  month: string;
  year: string;
  ddmmyyyy: string;
  timeHHMM: string;
} {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value || '';
  const day = get('day') || '01';
  const month = get('month') || '01';
  const year = get('year') || String(now.getFullYear());
  const hour = get('hour') || '00';
  const minute = get('minute') || '00';
  return {
    day,
    month,
    year,
    ddmmyyyy: `${day}/${month}/${year}`,
    timeHHMM: `${hour}:${minute}`,
  };
}

function sanitizeImageSrc(src?: string | null): string {
  if (!src) return '';
  const trimmed = src.trim();
  if (/^(https?:\/\/|data:image\/|\/)/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

export function buildWorkerProfilePrintHtml(options: WorkerProfilePrintOptions): string {
  const { worker: w } = options;
  const nowVN = getCurrentVNDateParts();

  const resolvedTamTruStatus = options.tamTruStatus ?? w.tamTruStatus ?? 'unregistered';
  const resolvedTamTruLoai: TamTruLoai = options.tamTruLoai ?? w.tamTruLoai ?? 'luu_tru';
  const resolvedTamTruNgayDK = (options.tamTruNgayDK ?? w.tamTruNgayDK ?? '').trim();
  const resolvedTamTruHetHan = (options.tamTruHetHan ?? w.tamTruHetHan ?? '').trim();
  const resolvedTamTruMaHoSo = (options.tamTruMaHoSo ?? w.tamTruMaHoSo ?? '').trim();

  const resolvedPostMerger =
    options.postMergerAddress !== undefined
      ? options.postMergerAddress
      : getEffectivePostMergerAddress(w.hoKhauTinh, w.hoKhauMoi).address;

  const safeAvatar = sanitizeImageSrc(options.avatar ?? w.avatar);
  const stayDays = calcSoNgay(w.ngayVaoKTX, w.ngayRaKTX);
  const cccdValue = (w.cccd || w.soCCCD || '').trim() || '—';

  const rawCode = (w.maNV || w.id?.slice(-6) || '000000')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const dossierCode = `HS-${rawCode}/${nowVN.year}`;

  const campusDisplayName = (w.ktx || '').trim() || 'Ký túc xá Phước Vĩnh Tây';
  const campusUpper = campusDisplayName.toUpperCase();
  const campusShortPlace = campusDisplayName
    .replace(/^(ký\s*túc\s*xá|ky\s*tuc\s*xa|ktx)\s*/i, '')
    .trim() || campusDisplayName;

  const ktxLocation = [
    w.ktx,
    w.day,
    w.phongSo ? formatRoomDisplay(w.phongSo) : '',
    w.giuong ? `Giường ${normalizeBedLabel(w.giuong)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const unitLabel = [w.donVi, w.tieuDoan ? `Tiểu đoàn ${w.tieuDoan}` : '']
    .filter(Boolean)
    .join(' · ');

  const tamTruStatusBadge =
    resolvedTamTruStatus === 'registered'
      ? '<span class="status-tag status-ok">ĐÃ ĐĂNG KÝ</span>'
      : '<span class="status-tag status-pending">CHƯA ĐĂNG KÝ</span>';

  const tamTruDetailParts: string[] = [getTamTruLoaiLabel(resolvedTamTruLoai)];
  if (resolvedTamTruStatus === 'registered') {
    if (resolvedTamTruNgayDK) tamTruDetailParts.push(`Ngày ĐK: ${formatDateVN(resolvedTamTruNgayDK)}`);
    if (resolvedTamTruHetHan) tamTruDetailParts.push(`Hạn đến: ${formatDateVN(resolvedTamTruHetHan)}`);
    if (resolvedTamTruMaHoSo) tamTruDetailParts.push(`Mã HS: ${resolvedTamTruMaHoSo}`);
  } else {
    tamTruDetailParts.push('Cần hoàn thiện hồ sơ khai báo theo quy định');
  }

  const preparerName = (options.printedBy || '').trim();

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<title>Phiếu hồ sơ lưu trú - ${escapeHtml(w.hoVaTen)}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 0;
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #111827;
    font-family: "Times New Roman", Times, Georgia, serif;
    font-size: 12.5px;
    line-height: 1.42;
  }
  .sheet {
    width: 210mm;
    min-height: 290mm;
    margin: 0 auto;
    padding: 12mm 15mm 10mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .content-body {
    flex: 1 1 auto;
  }

  /* ── Masthead Hành chính Việt Nam ── */
  .masthead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    padding-bottom: 8px;
    border-bottom: 1.5px solid #111827;
  }
  .mh-left {
    width: 47%;
    text-align: center;
  }
  .mh-right {
    width: 51%;
    text-align: center;
  }
  .org-top {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }
  .org-sub {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    margin-top: 1px;
  }
  .motto-top {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.25px;
  }
  .motto-sub {
    font-size: 12px;
    font-weight: 700;
    margin-top: 1px;
  }
  .short-rule {
    width: 96px;
    height: 1px;
    background: #111827;
    margin: 3px auto 4px;
  }
  .short-rule-wide {
    width: 132px;
    height: 1px;
    background: #111827;
    margin: 3px auto 4px;
  }
  .doc-meta {
    font-size: 11px;
    font-style: italic;
    color: #374151;
  }

  /* ── Tiêu đề phiếu ── */
  .title-wrap {
    text-align: center;
    margin: 11px 0 10px;
  }
  .title-main {
    font-size: 16.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    margin: 0;
    color: #0f172a;
  }
  .title-sub {
    font-size: 11.5px;
    font-style: italic;
    color: #374151;
    margin-top: 2px;
  }

  /* ── Tiêu đề từng mục ── */
  .sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.25px;
    color: #111827;
    background: #f3f4f6;
    border: 1px solid #4b5563;
    border-bottom: none;
    padding: 4px 8px;
    margin-top: 9px;
  }
  .sec-head-note {
    font-size: 10.5px;
    font-weight: 400;
    font-style: italic;
    text-transform: none;
    letter-spacing: 0;
    color: #4b5563;
  }

  /* ── Khối I: Bảng nhân thân + Ảnh 3x4 ── */
  .identity-grid {
    display: flex;
    align-items: stretch;
    gap: 8px;
    margin-top: 9px;
  }
  .identity-left {
    flex: 1 1 auto;
    min-width: 0;
  }
  .identity-left .sec-head {
    margin-top: 0;
  }
  .photo-col {
    width: 31mm;
    flex: 0 0 31mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
  }
  .photo-box {
    width: 30mm;
    height: 40mm;
    border: 1px solid #374151;
    background: #fafafa;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    overflow: hidden;
    padding: 2px;
  }
  .photo-box img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .photo-label {
    font-size: 11px;
    font-weight: 700;
    color: #4b5563;
    text-transform: uppercase;
  }
  .photo-hint {
    font-size: 9.5px;
    font-style: italic;
    color: #6b7280;
    margin-top: 3px;
    line-height: 1.25;
  }
  .photo-code {
    margin-top: 4px;
    font-size: 10.5px;
    font-weight: 700;
    text-align: center;
    color: #111827;
    letter-spacing: 0.2px;
  }

  /* ── Bảng thông tin ── */
  table.form-tbl {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  table.form-tbl td {
    border: 1px solid #6b7280;
    padding: 4.5px 7px;
    vertical-align: middle;
    font-size: 12px;
    word-wrap: break-word;
  }
  table.form-tbl td.lbl {
    background: #f9fafb;
    font-weight: 700;
    color: #1f2937;
  }
  .val-strong {
    font-weight: 700;
    color: #0f172a;
  }
  .val-upper {
    font-weight: 700;
    text-transform: uppercase;
    font-size: 12.5px;
    color: #0f172a;
    letter-spacing: 0.2px;
  }
  .val-mono {
    font-family: "Courier New", Courier, monospace;
    font-weight: 700;
    font-size: 12px;
    letter-spacing: 0.3px;
  }

  /* ── Thẻ trạng thái thân thiện máy in trắng đen ── */
  .status-tag {
    display: inline-block;
    padding: 1px 6px;
    font-size: 10.5px;
    font-weight: 700;
    border-radius: 2px;
    margin-right: 6px;
    vertical-align: middle;
  }
  .status-ok {
    border: 1px solid #111827;
    background: #ecfdf5;
    color: #065f46;
  }
  .status-pending {
    border: 1px dashed #374151;
    background: #fffbeb;
    color: #92400e;
  }

  /* ── Cam kết ── */
  .pledge-box {
    margin-top: 9px;
    border: 1px solid #6b7280;
    background: #fafafa;
    padding: 7px 10px;
    font-size: 11.5px;
    line-height: 1.45;
  }
  .pledge-title {
    font-weight: 700;
    text-transform: uppercase;
    font-size: 11.5px;
    margin-bottom: 3px;
  }
  .pledge-text {
    font-style: italic;
    color: #1f2937;
    text-align: justify;
    margin: 0;
  }

  /* ── Khu vực chữ ký 3 cột ── */
  .sig-section {
    margin-top: 11px;
    page-break-inside: avoid;
  }
  .sig-date {
    text-align: right;
    font-style: italic;
    font-size: 11.5px;
    color: #1f2937;
    margin-bottom: 8px;
    padding-right: 6px;
  }
  .sig-grid {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    text-align: center;
  }
  .sig-col {
    flex: 1 1 0;
  }
  .sig-role {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    color: #111827;
  }
  .sig-hint {
    font-size: 10.5px;
    font-style: italic;
    color: #4b5563;
    margin-top: 1px;
  }
  .sig-space {
    height: 21mm;
  }
  .sig-name {
    font-size: 12px;
    font-weight: 700;
    color: #111827;
  }
  .sig-dots {
    font-size: 11.5px;
    color: #6b7280;
    letter-spacing: 0.6px;
  }

  /* ── Chân trang nội bộ ── */
  .doc-footer {
    margin-top: 10px;
    padding-top: 5px;
    border-top: 1px solid #9ca3af;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 10px;
    color: #4b5563;
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="content-body">
      <!-- Quốc hiệu & Đơn vị chủ quản -->
      <div class="masthead">
        <div class="mh-left">
          <div class="org-top">CÔNG TY VINCONS</div>
          <div class="org-sub">BAN QUẢN LÝ ${escapeHtml(campusUpper)}</div>
          <div class="short-rule"></div>
          <div class="doc-meta">Số hồ sơ: <strong>${escapeHtml(dossierCode)}</strong></div>
        </div>
        <div class="mh-right">
          <div class="motto-top">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div class="motto-sub">Độc lập – Tự do – Hạnh phúc</div>
          <div class="short-rule-wide"></div>
          <div class="doc-meta">${escapeHtml(campusShortPlace)}, ngày ${escapeHtml(nowVN.day)} tháng ${escapeHtml(nowVN.month)} năm ${escapeHtml(nowVN.year)}</div>
        </div>
      </div>

      <!-- Tiêu đề hồ sơ -->
      <div class="title-wrap">
        <h1 class="title-main">PHIẾU HỒ SƠ LƯU TRÚ CÔNG NHÂN</h1>
        <div class="title-sub">(Hồ sơ tiếp nhận, quản lý lưu trú &amp; đăng ký tạm trú tại Ký túc xá)</div>
      </div>

      <!-- Mục I: Thông tin cá nhân & Ảnh 3x4 -->
      <div class="identity-grid">
        <div class="identity-left">
          <div class="sec-head">
            <span>I. Thông tin cá nhân &amp; Giấy tờ tùy thân</span>
          </div>
          <table class="form-tbl">
            <colgroup>
              <col style="width: 23%" />
              <col style="width: 32%" />
              <col style="width: 20%" />
              <col style="width: 25%" />
            </colgroup>
            <tr>
              <td class="lbl">Họ và tên</td>
              <td class="val-upper">${escapeHtml(w.hoVaTen)}</td>
              <td class="lbl">Mã nhân viên</td>
              <td class="val-mono">${escapeHtml(w.maNV || 'Chờ cấp mã')}</td>
            </tr>
            <tr>
              <td class="lbl">Ngày sinh</td>
              <td>${escapeHtml(formatDateVN(w.ngaySinh))}</td>
              <td class="lbl">Giới tính</td>
              <td>${escapeHtml(w.gioiTinh || '—')}</td>
            </tr>
            <tr>
              <td class="lbl">Dân tộc</td>
              <td>${escapeHtml((w.danToc || '').trim() || 'Kinh')}</td>
              <td class="lbl">Quốc tịch</td>
              <td>${escapeHtml((w.quocTich || '').trim() || 'Việt Nam')}</td>
            </tr>
            <tr>
              <td class="lbl">Số CCCD / ĐDCN</td>
              <td class="val-mono">${escapeHtml(cccdValue)}</td>
              <td class="lbl">Số CMND cũ</td>
              <td class="val-mono">${escapeHtml(w.cmndCu || '—')}</td>
            </tr>
            <tr>
              <td class="lbl">Ngày cấp CCCD</td>
              <td>${escapeHtml(formatDateVN(w.cccdNgayCap))}</td>
              <td class="lbl">Có giá trị đến</td>
              <td>${escapeHtml(w.cccdNgayHetHan ? formatDateVN(w.cccdNgayHetHan) : '—')}</td>
            </tr>
            <tr>
              <td class="lbl">Nơi cấp CCCD</td>
              <td colspan="3">${escapeHtml(w.cccdNoiCap || '—')}</td>
            </tr>
            <tr>
              <td class="lbl">Số điện thoại</td>
              <td class="val-mono">${escapeHtml(w.soDienThoai || '—')}</td>
              <td class="lbl">Nghề nghiệp</td>
              <td>${escapeHtml(w.ngheNghiep || '—')}</td>
            </tr>
          </table>
        </div>

        <div class="photo-col">
          <div class="photo-box">
            ${
              safeAvatar
                ? `<img src="${escapeHtml(safeAvatar)}" alt="Ảnh hồ sơ ${escapeHtml(w.hoVaTen)}" />`
                : `<div class="photo-label">Ảnh 3 × 4 cm</div><div class="photo-hint">(Dán ảnh chân dung<br />và đóng dấu giáp lai)</div>`
            }
          </div>
          <div class="photo-code">${escapeHtml(w.maNV ? `MNV: ${w.maNV}` : dossierCode)}</div>
        </div>
      </div>

      <!-- Mục II: Địa chỉ cư trú -->
      <div class="sec-head">
        <span>II. Địa chỉ cư trú &amp; Đối chiếu hành chính</span>
        <span class="sec-head-note">Chuẩn hóa song song theo NQ 202/2025/QH15</span>
      </div>
      <table class="form-tbl">
        <colgroup>
          <col style="width: 26%" />
          <col style="width: 74%" />
        </colgroup>
        <tr>
          <td class="lbl">Quê quán (theo CCCD)</td>
          <td>${escapeHtml(w.queQuan || '—')}</td>
        </tr>
        <tr>
          <td class="lbl">Nơi thường trú (theo CCCD)</td>
          <td>${escapeHtml(w.hoKhauTinh || '—')}</td>
        </tr>
        <tr>
          <td class="lbl">Địa chỉ sau sáp nhập (2025)</td>
          <td class="val-strong">${escapeHtml(resolvedPostMerger || '—')}</td>
        </tr>
      </table>

      <!-- Mục III: Lưu trú KTX & Tạm trú -->
      <div class="sec-head">
        <span>III. Thông tin lưu trú Ký túc xá &amp; Đăng ký tạm trú</span>
      </div>
      <table class="form-tbl">
        <colgroup>
          <col style="width: 22%" />
          <col style="width: 34%" />
          <col style="width: 20%" />
          <col style="width: 24%" />
        </colgroup>
        <tr>
          <td class="lbl">Vị trí lưu trú KTX</td>
          <td class="val-strong">${escapeHtml(ktxLocation || 'Chưa xếp phòng / giường')}</td>
          <td class="lbl">Đơn vị / Tiểu đoàn</td>
          <td>${escapeHtml(unitLabel || '—')}</td>
        </tr>
        <tr>
          <td class="lbl">Tổ trưởng quản lý</td>
          <td>${escapeHtml(w.toTruong || '—')}</td>
          <td class="lbl">SĐT Tổ trưởng</td>
          <td class="val-mono">${escapeHtml(w.sdtToTruong || '—')}</td>
        </tr>
        <tr>
          <td class="lbl">Ngày vào KTX</td>
          <td>${escapeHtml(formatDateVN(w.ngayVaoKTX))}</td>
          <td class="lbl">Thời gian lưu trú</td>
          <td><strong>${stayDays} ngày</strong>${w.ngayDuKienRa ? ` (Dự kiến ra: ${escapeHtml(formatDateVN(w.ngayDuKienRa))})` : ''}</td>
        </tr>
        <tr>
          <td class="lbl">Loại hình &amp; Tạm trú</td>
          <td colspan="3">${tamTruStatusBadge}<span>${escapeHtml(tamTruDetailParts.join(' · '))}</span></td>
        </tr>
        ${
          w.ghiChu
            ? `<tr><td class="lbl">Ghi chú hồ sơ</td><td colspan="3">${escapeHtml(w.ghiChu)}</td></tr>`
            : ''
        }
      </table>

      <!-- Mục IV: Cam kết -->
      <div class="pledge-box">
        <div class="pledge-title">IV. Cam kết của công nhân lưu trú</div>
        <p class="pledge-text">
          Tôi cam đoan toàn bộ thông tin cá nhân và giấy tờ tùy thân kê khai trong phiếu này là đúng sự thật và hoàn toàn chịu trách nhiệm trước pháp luật.
          Trong thời gian lưu trú tại ${escapeHtml(campusDisplayName)}, tôi cam kết chấp hành nghiêm Nội quy KTX, quy định về an ninh trật tự, phòng cháy chữa cháy,
          bảo quản tài sản trang cấp và thực hiện đầy đủ nghĩa vụ khai báo tạm trú, tạm vắng theo quy định hiện hành.
        </p>
      </div>

      <!-- Mục V: Xác nhận & Chữ ký 3 bên -->
      <div class="sig-section">
        <div class="sig-date">
          ${escapeHtml(campusShortPlace)}, ngày ${escapeHtml(nowVN.day)} tháng ${escapeHtml(nowVN.month)} năm ${escapeHtml(nowVN.year)}
        </div>
        <div class="sig-grid">
          <div class="sig-col">
            <div class="sig-role">Công nhân lưu trú</div>
            <div class="sig-hint">(Ký và ghi rõ họ tên)</div>
            <div class="sig-space"></div>
            <div class="sig-name">${escapeHtml(w.hoVaTen)}</div>
          </div>

          <div class="sig-col">
            <div class="sig-role">Người lập phiếu</div>
            <div class="sig-hint">(Ký và ghi rõ họ tên)</div>
            <div class="sig-space"></div>
            ${
              preparerName
                ? `<div class="sig-name">${escapeHtml(preparerName)}</div>`
                : `<div class="sig-dots">....................................</div>`
            }
          </div>

          <div class="sig-col">
            <div class="sig-role">Ban Quản lý Ký túc xá</div>
            <div class="sig-hint">(Ký, ghi rõ họ tên &amp; đóng dấu)</div>
            <div class="sig-space"></div>
            <div class="sig-dots">....................................</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Chân trang nội bộ -->
    <div class="doc-footer">
      <span>Ban Quản lý ${escapeHtml(campusDisplayName)} · Mã HS: ${escapeHtml(dossierCode)}</span>
      <span>Xuất phiếu lúc ${escapeHtml(nowVN.timeHHMM)} ngày ${escapeHtml(nowVN.ddmmyyyy)} · Trang 1/1</span>
    </div>
  </div>
</body>
</html>`;
}

export function printWorkerProfileA4(options: WorkerProfilePrintOptions): boolean {
  const html = buildWorkerProfilePrintHtml(options);
  return printHtmlViaIframe(html);
}
