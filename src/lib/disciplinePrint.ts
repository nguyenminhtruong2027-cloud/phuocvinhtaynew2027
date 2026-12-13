'use client';

import type { DisciplineRecord } from '@/lib/disciplineService';
import {
  DISCIPLINE_CATEGORY_META,
  DISCIPLINE_SEVERITY_META,
  extractDisciplineMeta,
} from '@/lib/disciplineService';
import {
  findArticleById,
  findSituationByCode,
  REGULATION_GROUP_META,
} from '@/data/internalRegulations';
import { formatRoomDisplay } from '@/lib/facilityCapacity';

function esc(val?: string | number | null): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateVN(isoDate?: string | null): string {
  if (!isoDate) return '.... / .... / 20....';
  const m = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `ngày ${m[3]} tháng ${m[2]} năm ${m[1]}`;
  return isoDate;
}

/**
 * Prints an official A4 Violation Record ("BIÊN BẢN VI PHẠM NỘI QUY") via a hidden iframe.
 * Avoids window.open() so it works cleanly inside embedded sandboxes & desktop browsers.
 */
export function printDisciplineReportA4(
  record: DisciplineRecord,
  priorRecordsCount = 0
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const meta = extractDisciplineMeta(record);
  const sit = findSituationByCode(meta.ruleCode);
  const article = sit?.article || findArticleById(meta.ruleArticleId || meta.ruleCode);
  const groupInfo = meta.ruleGroup ? REGULATION_GROUP_META[meta.ruleGroup] : null;
  const sevLabel = DISCIPLINE_SEVERITY_META[record.severity]?.label || record.severity;
  const catLabel = DISCIPLINE_CATEGORY_META[record.category]?.label || record.category;
  const locationText = [
    record.ktx,
    record.day,
    record.phong_so ? formatRoomDisplay(record.phong_so) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const effectiveRepeats = Math.max(meta.repeatCount || 0, priorRecordsCount);
  const recordCode = `BB-${(record.incident_date || '').replace(/-/g, '')}-${record.id.slice(-4).toUpperCase()}`;

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<title>Biên bản vi phạm - ${esc(record.ho_va_ten)}</title>
<style>
  @page { size: A4 portrait; margin: 16mm 18mm; }
  * { box-sizing: border-box; }
  body {
    font-family: "Times New Roman", Times, Georgia, serif;
    color: #111827;
    font-size: 13px;
    line-height: 1.5;
    margin: 0;
    padding: 0;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 1.5px solid #111827;
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .header-left { width: 46%; text-align: center; }
  .header-right { width: 52%; text-align: center; }
  .org { font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: 0.3px; }
  .sub-org { font-size: 12px; font-weight: 700; margin-top: 2px; }
  .motto { font-weight: 700; font-size: 12.5px; text-transform: uppercase; }
  .sub-motto { font-weight: 700; font-size: 12px; text-decoration: underline; margin-top: 2px; }
  .doc-num { font-size: 11.5px; font-style: italic; margin-top: 4px; color: #374151; }
  h1 {
    text-align: center;
    font-size: 17px;
    font-weight: 700;
    text-transform: uppercase;
    margin: 10px 0 3px;
    letter-spacing: 0.4px;
  }
  .subtitle {
    text-align: center;
    font-size: 12px;
    font-style: italic;
    color: #374151;
    margin-bottom: 14px;
  }
  .section-title {
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    margin: 12px 0 6px;
    padding-bottom: 2px;
    border-bottom: 1px solid #d1d5db;
  }
  table.info {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 8px;
  }
  table.info td {
    padding: 4px 6px;
    vertical-align: top;
    border: 1px solid #d1d5db;
    font-size: 12.5px;
  }
  table.info td.label {
    width: 22%;
    font-weight: 700;
    background: #f9fafb;
  }
  .box {
    border: 1px solid #9ca3af;
    padding: 9px 12px;
    margin: 6px 0 10px;
    background: #ffffff;
  }
  .rule-header {
    font-weight: 700;
    margin-bottom: 4px;
    font-size: 12.5px;
  }
  .rule-note {
    margin-top: 6px;
    padding-top: 5px;
    border-top: 1px dashed #d1d5db;
    font-size: 11.5px;
    color: #374151;
  }
  .alert-box {
    border: 1px solid #b91c1c;
    background: #fef2f2;
    padding: 7px 10px;
    margin: 8px 0;
    font-size: 12px;
  }
  .evidence-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin: 8px 0 10px;
    page-break-inside: avoid;
  }
  .evidence-card {
    border: 1px solid #d1d5db;
    padding: 4px;
    text-align: center;
    background: #ffffff;
  }
  .evidence-card img {
    width: 100%;
    height: 115px;
    object-fit: cover;
    display: block;
  }
  .evidence-cap {
    font-size: 10.5px;
    color: #4b5563;
    margin-top: 3px;
  }
  .legal-note {
    font-size: 11.5px;
    font-style: italic;
    color: #374151;
    margin: 10px 0 14px;
  }
  .signatures {
    display: flex;
    justify-content: space-between;
    margin-top: 18px;
    text-align: center;
    page-break-inside: avoid;
  }
  .sig-col {
    width: 31%;
  }
  .sig-title {
    font-weight: 700;
    font-size: 12.5px;
    text-transform: uppercase;
  }
  .sig-hint {
    font-size: 11px;
    font-style: italic;
    color: #4b5563;
  }
  .sig-space {
    height: 62px;
  }
  .sig-name {
    font-weight: 700;
    font-size: 12.5px;
  }
  .footer {
    margin-top: 18px;
    padding-top: 6px;
    border-top: 1px solid #e5e7eb;
    font-size: 10.5px;
    color: #6b7280;
    display: flex;
    justify-content: space-between;
  }
</style>
</head>
<body>
  <div class="header">
    <div class="header-left">
      <div class="org">CÔNG TY VINCONS</div>
      <div class="sub-org">BAN QUẢN LÝ KÝ TÚC XÁ PHƯỚC VĨNH TÂY</div>
      <div class="doc-num">Số: ${esc(recordCode)}</div>
    </div>
    <div class="header-right">
      <div class="motto">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
      <div class="sub-motto">Độc lập – Tự do – Hạnh phúc</div>
      <div class="doc-num">Lập ${esc(formatDateVN(record.incident_date))}</div>
    </div>
  </div>

  <h1>BIÊN BẢN VI PHẠM NỘI QUY LAO ĐỘNG &amp; KÝ TÚC XÁ</h1>
  <div class="subtitle">(Căn cứ Quy định Nội bộ chung — Chế tài xử lý vi phạm Vincons)</div>

  <div class="section-title">I. Thông tin người vi phạm</div>
  <table class="info">
    <tr>
      <td class="label">Họ và tên</td>
      <td><strong>${esc(record.ho_va_ten)}</strong></td>
      <td class="label">Mã nhân viên</td>
      <td>${esc(record.ma_nv || '—')}</td>
    </tr>
    <tr>
      <td class="label">Số CCCD</td>
      <td>${esc(record.cccd || '—')}</td>
      <td class="label">Số điện thoại</td>
      <td>${esc(record.so_dien_thoai || '—')}</td>
    </tr>
    <tr>
      <td class="label">Đơn vị / Nhà thầu</td>
      <td>${esc(record.don_vi || '—')}</td>
      <td class="label">Nơi lưu trú KTX</td>
      <td>${esc(locationText || '—')}</td>
    </tr>
  </table>

  <div class="section-title">II. Điều khoản vi phạm theo Quy định Nội bộ chung</div>
  <div class="box">
    <div class="rule-header">
      ${
        sit && article
          ? `Nhóm ${article.group} · STT ${article.stt} · Tình huống #${sit.situation.num}: ${esc(article.title)}`
          : article
          ? `Nhóm ${article.group} · STT ${article.stt}: ${esc(article.title)}`
          : `Phân loại: ${esc(catLabel)} · Mức độ: ${esc(sevLabel)}`
      }
    </div>
    ${groupInfo ? `<div><strong>Khung chế tài:</strong> ${esc(groupInfo.name)} (${esc(groupInfo.actionBadge)})</div>` : ''}
    ${sit ? `<div style="margin-top:4px;"><strong>Hành vi quy định (#${sit.situation.num}):</strong> ${esc(sit.situation.text)}</div>` : ''}
    ${
      article && article.penalties.length > 0
        ? `<div class="rule-note"><strong>Mức xử lý theo quy định:</strong> ${esc(article.penalties.join(' • '))}</div>`
        : ''
    }
  </div>

  ${
    effectiveRepeats > 0
      ? `<div class="alert-box">
          <strong>LƯU Ý TÁI PHẠM:</strong> Hồ sơ hệ thống ghi nhận công nhân đã có <strong>${effectiveRepeats} lần vi phạm trước đó</strong>. Đề nghị Ban chỉ huy / Phòng Nhân sự xem xét áp dụng khung xử lý tăng nặng theo quy định tái phạm.
        </div>`
      : ''
  }

  <div class="section-title">III. Nội dung sự việc &amp; Biện pháp xử lý đề xuất</div>
  <table class="info">
    <tr>
      <td class="label">Tóm tắt vụ việc</td>
      <td><strong>${esc(record.title)}</strong></td>
    </tr>
    <tr>
      <td class="label">Diễn biến chi tiết</td>
      <td>${esc(meta.cleanDescription || 'Ghi nhận trực tiếp theo biên bản hiện trường.')}</td>
    </tr>
    <tr>
      <td class="label">Mức độ kỷ luật KTX</td>
      <td><strong>${esc(sevLabel)}</strong>${article ? '' : ` (${esc(catLabel)})`}</td>
    </tr>
    <tr>
      <td class="label">Biện pháp xử lý / Đề xuất chế tài</td>
      <td>${esc(record.action_taken || article?.firstOffensePenalty || 'Theo quyết định của Ban Quản Lý và Phòng Nhân sự.')}</td>
    </tr>
    <tr>
      <td class="label">Ghi nhận ký biên bản</td>
      <td>${
        meta.refusedToSign
          ? `<strong>Người vi phạm TỪ CHỐI KÝ BIÊN BẢN</strong> (đã mời người làm chứng xác nhận theo Nhóm 2 – STT 17${meta.witnessName ? `: ${esc(meta.witnessName)}` : ''}).`
          : 'Người vi phạm đã đọc lại nội dung biên bản và thống nhất ký tên xác nhận.'
      }</td>
    </tr>
  </table>

  ${
    meta.evidencePhotos.length > 0
      ? `<div class="section-title">IV. Ảnh hiện trường / Bằng chứng đính kèm (${meta.evidencePhotos.length} ảnh)</div>
         <div class="evidence-grid">
           ${meta.evidencePhotos
             .map(
               (src, idx) =>
                 `<div class="evidence-card"><img src="${esc(src)}" alt="Ảnh chứng cứ ${idx + 1}" /><div class="evidence-cap">Ảnh hiện trường #${idx + 1}</div></div>`
             )
             .join('')}
         </div>`
      : ''
  }

  <div class="legal-note">
    * Lưu ý theo Quy định Nội bộ chung (Nhóm 2 – STT 17): Người lao động có quyền tự bào chữa hoặc nhờ người bào chữa trong thời hạn 10 ngày kể từ ngày lập biên bản. Biên bản được lập thành 02 bản có giá trị như nhau: 01 bản lưu Ban Quản Lý KTX/Nhân sự, 01 bản giao người vi phạm hoặc Tổ trưởng quản lý trực tiếp.
  </div>

  <div class="signatures">
    <div class="sig-col">
      <div class="sig-title">Người lập biên bản</div>
      <div class="sig-hint">(Ký, ghi rõ họ tên)</div>
      <div class="sig-space"></div>
      <div class="sig-name">${esc(record.recorded_by || '')}</div>
    </div>
    <div class="sig-col">
      <div class="sig-title">Người vi phạm</div>
      <div class="sig-hint">${meta.refusedToSign ? '(Từ chối ký biên bản)' : '(Ký, ghi rõ họ tên)'}</div>
      <div class="sig-space"></div>
      <div class="sig-name">${meta.refusedToSign ? '—' : esc(record.ho_va_ten)}</div>
    </div>
    <div class="sig-col">
      <div class="sig-title">Người làm chứng / Tổ trưởng</div>
      <div class="sig-hint">(Ký, ghi rõ họ tên)</div>
      <div class="sig-space"></div>
      <div class="sig-name">${esc(meta.witnessName || '')}</div>
    </div>
  </div>

  <div class="footer">
    <span>Tài liệu nội bộ — Không đăng tải lên mạng xã hội</span>
    <span>Mã hồ sơ: ${esc(recordCode)}</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 150);
}
