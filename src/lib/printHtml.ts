/**
 * Prints an HTML document cleanly via a hidden offscreen iframe,
 * avoiding `window.open()` popups which are blocked in embedded iframes.
 */
export function printHtmlViaIframe(htmlDocument: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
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
    if (!doc) {
      document.body.removeChild(iframe);
      return false;
    }

    doc.open();
    doc.write(htmlDocument);
    doc.close();

    const triggerPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Ignore print error on cancelled print dialog
      }
      setTimeout(() => {
        try {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        } catch {}
      }, 2000);
    };

    // Wait briefly so inline images/styles finish layout before print
    setTimeout(triggerPrint, 250);
    return true;
  } catch (err) {
    console.warn('[printHtmlViaIframe] error:', err);
    return false;
  }
}

export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveKtxPrintTitle(ktxName?: string | null, fallback = 'Hệ thống quản lý KTX'): string {
  const clean = String(ktxName || '').trim();
  if (!clean || clean === 'all' || clean === 'Tất cả KTX') return fallback;
  return clean;
}

export interface UnifiedPrintDocumentOptions {
  title: string;
  ktxName?: string | null;
  subtitle?: string;
  printedBy?: string;
  bodyHtml: string;
  landscape?: boolean;
  extraStyles?: string;
}

export function buildUnifiedPrintDocument(opts: UnifiedPrintDocumentOptions): string {
  const headerKtx = resolveKtxPrintTitle(opts.ktxName);
  const printedAt = new Date().toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(opts.title)}</title>
  <style>
    @page { size: A4 ${opts.landscape ? 'landscape' : 'portrait'}; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #0f172a; margin: 0; font-size: 12px; line-height: 1.45; }
    .print-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 14px; }
    .print-header .ktx { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }
    .print-header h1 { margin: 3px 0 0; font-size: 17px; font-weight: 800; color: #0f172a; }
    .print-header .sub { font-size: 11px; color: #334155; margin-top: 2px; }
    .print-header .meta { text-align: right; font-size: 11px; color: #475569; }
    ${opts.extraStyles || ''}
  </style>
</head>
<body>
  <div class="print-header">
    <div>
      <div class="ktx">${escapeHtml(headerKtx)}</div>
      <h1>${escapeHtml(opts.title)}</h1>
      ${opts.subtitle ? `<div class="sub">${escapeHtml(opts.subtitle)}</div>` : ''}
    </div>
    <div class="meta">
      <div>Ngày in: ${escapeHtml(printedAt)}</div>
      ${opts.printedBy ? `<div>Người in: ${escapeHtml(opts.printedBy)}</div>` : ''}
    </div>
  </div>
  ${opts.bodyHtml}
</body>
</html>`;
}

