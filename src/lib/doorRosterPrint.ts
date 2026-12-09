'use client';

import QRCode from 'qrcode';
import { getVNDateString } from '@/lib/vnDate';
import { formatRoomDisplay } from '@/lib/facilityCapacity';

export interface DoorRosterBedItem {
  bedNumber: string;
  bunkSet: number;
  tierLabel: 'Tầng dưới' | 'Tầng trên';
  status: 'empty' | 'occupied' | 'maintenance';
  hoVaTen: string;
  maNV: string;
  donVi: string;
  soDienThoai: string;
  ghiChu: string;
}

export interface DoorRosterRoomPayload {
  ktx: string;
  day: string;
  room: string;
  genderLabel: string;
  capacity: number;
  occupiedCount: number;
  primaryUnit?: string;
  teamLeader?: string;
  lockedReason?: string;
  beds: DoorRosterBedItem[];
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateVNDisplay(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/**
 * Generates an A4 Door Roster Sheet ("BẢNG DANH SÁCH PHÒNG Ở KÝ TÚC XÁ")
 * for 1 room or a whole block and prints via a hidden iframe (no window.open).
 */
export async function printDoorRosterSheets(
  rooms: DoorRosterRoomPayload[],
  options?: { titlePrefix?: string }
): Promise<boolean> {
  if (typeof window === 'undefined' || rooms.length === 0) return false;

  const origin = window.location.origin;
  const todayStr = formatDateVNDisplay(getVNDateString());

  const pagesHtml = await Promise.all(
    rooms.map(async (room, roomIdx) => {
      const firstBed = room.beds[0]?.bedNumber || '1';
      const inspectUrl = `${origin}/qr-portal?tab=bed_inspect&ktx=${encodeURIComponent(room.ktx)}&day=${encodeURIComponent(room.day)}&phong_so=${encodeURIComponent(room.room)}&giuong=${encodeURIComponent(firstBed)}`;
      let qrDataUrl = '';
      try {
        qrDataUrl = await QRCode.toDataURL(inspectUrl, {
          width: 140,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
      } catch {
        qrDataUrl = '';
      }

      const bunkCount = Math.ceil(Math.max(room.capacity, room.beds.length) / 2);
      const rowsHtml = room.beds
        .map((b, idx) => {
          const isOccupied = b.status === 'occupied' && b.hoVaTen;
          const isMaint = b.status === 'maintenance';
          const statusNote = isMaint
            ? 'Đang bảo trì'
            : b.ghiChu || (isOccupied ? '' : 'Còn trống');
          return `
            <tr class="${idx % 2 === 1 ? 'alt' : ''} ${isMaint ? 'maint' : ''}">
              <td class="c bold">G${escapeHtml(b.bedNumber)}</td>
              <td class="c muted">Bộ ${b.bunkSet} · ${b.tierLabel === 'Tầng dưới' ? 'Dưới' : 'Trên'}</td>
              <td class="${isOccupied ? 'bold' : 'muted'}">${isOccupied ? escapeHtml(b.hoVaTen) : '—'}</td>
              <td class="c mono">${isOccupied && b.maNV ? escapeHtml(b.maNV) : ''}</td>
              <td>${isOccupied && b.donVi ? escapeHtml(b.donVi) : ''}</td>
              <td class="c mono">${isOccupied && b.soDienThoai ? escapeHtml(b.soDienThoai) : ''}</td>
              <td class="muted">${escapeHtml(statusNote)}</td>
            </tr>
          `;
        })
        .join('');

      const isLast = roomIdx === rooms.length - 1;
      const roomDisplay = formatRoomDisplay(room.room);

      return `
        <section class="sheet ${isLast ? '' : 'page-break'}">
          <header class="hdr">
            <div class="hdr-left">
              <div class="org">${escapeHtml(options?.titlePrefix || 'BAN QUẢN LÝ KÝ TÚC XÁ PHƯỚC VĨNH TÂY')}</div>
              <h1>BẢNG DANH SÁCH PHÒNG Ở</h1>
              <div class="room-banner">
                <span class="room-name">${escapeHtml(room.ktx)} — ${escapeHtml(room.day)} — ${escapeHtml(roomDisplay)}</span>
              </div>
              <div class="meta-line">
                <span><strong>Phân loại:</strong> ${escapeHtml(room.genderLabel)}</span>
                <span>·</span>
                <span><strong>Sĩ số:</strong> ${room.occupiedCount} / ${room.capacity} chỗ (${bunkCount} bộ giường tầng)</span>
                ${room.primaryUnit ? `<span>·</span><span><strong>Đơn vị chính:</strong> ${escapeHtml(room.primaryUnit)}</span>` : ''}
                ${room.teamLeader ? `<span>·</span><span><strong>Tổ trưởng:</strong> ${escapeHtml(room.teamLeader)}</span>` : ''}
              </div>
              ${room.lockedReason ? `<div class="lock-note">Trạng thái khóa phòng: ${escapeHtml(room.lockedReason)}</div>` : ''}
            </div>
            ${
              qrDataUrl
                ? `<div class="qr-box">
                    <img src="${qrDataUrl}" alt="QR tra cứu phòng" />
                    <div class="qr-cap">Quét tra cứu phòng</div>
                  </div>`
                : ''
            }
          </header>

          <table>
            <thead>
              <tr>
                <th style="width: 7%;">Giường</th>
                <th style="width: 14%;">Vị trí tầng</th>
                <th style="width: 26%;">Họ và tên công nhân</th>
                <th style="width: 12%;">Mã NV</th>
                <th style="width: 16%;">Đơn vị / Tổ</th>
                <th style="width: 13%;">Số điện thoại</th>
                <th style="width: 12%;">Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>

          <footer class="ftr">
            <div>Ngày in: <strong>${todayStr}</strong> · Đề nghị giữ gìn vệ sinh chung &amp; tuân thủ nội quy PCCC Ký túc xá.</div>
            <div class="sigs">
              <div>
                <div class="sig-title">TỔ TRƯỞNG / ĐẠI DIỆN PHÒNG</div>
                <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
              </div>
              <div>
                <div class="sig-title">BAN QUẢN LÝ KÝ TÚC XÁ</div>
                <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
              </div>
            </div>
          </footer>
        </section>
      `;
    })
  );

  const fullHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Bảng danh sách phòng KTX</title>
  <style>
    @page { size: A4 portrait; margin: 11mm 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: "Segoe UI", Arial, Helvetica, sans-serif;
      color: #0f172a;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet { width: 100%; }
    .page-break { page-break-after: always; break-after: page; }
    .hdr {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 10px;
    }
    .hdr-left { flex: 1; }
    .org { font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em; color: #334155; }
    h1 { margin: 2px 0 6px; font-size: 18px; font-weight: 800; letter-spacing: 0.02em; }
    .room-banner {
      display: inline-block;
      background: #0f172a;
      color: #ffffff;
      padding: 4px 10px;
      border-radius: 4px;
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .meta-line {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11px;
      color: #334155;
    }
    .lock-note {
      margin-top: 4px;
      font-size: 10.5px;
      font-weight: 700;
      color: #b45309;
    }
    .qr-box {
      text-align: center;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 4px;
      width: 92px;
      flex-shrink: 0;
    }
    .qr-box img { width: 78px; height: 78px; display: block; margin: 0 auto; }
    .qr-cap { font-size: 8.5px; color: #475569; margin-top: 2px; font-weight: 600; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 11px;
    }
    th, td {
      border: 1px solid #94a3b8;
      padding: 4.5px 6px;
      text-align: left;
      vertical-align: middle;
    }
    th {
      background: #f1f5f9;
      font-weight: 700;
      font-size: 10.5px;
      color: #0f172a;
      text-align: center;
    }
    tr.alt td { background: #f8fafc; }
    tr.maint td { background: #fef3c7; }
    .c { text-align: center; }
    .bold { font-weight: 700; }
    .muted { color: #64748b; font-size: 10px; }
    .mono { font-family: ui-monospace, Consolas, monospace; font-size: 10.5px; }
    .ftr {
      margin-top: 10px;
      font-size: 10.5px;
      color: #334155;
    }
    .sigs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-top: 12px;
      text-align: center;
    }
    .sig-title { font-weight: 700; font-size: 11px; color: #0f172a; }
    .sig-sub { font-size: 10px; color: #64748b; font-style: italic; margin-top: 2px; }
  </style>
</head>
<body>
  ${pagesHtml.join('\n')}
</body>
</html>`;

  // Print cleanly via hidden iframe (avoids window.open popup blocks in iframes)
  return new Promise<boolean>(resolve => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const cleanup = () => {
      setTimeout(() => {
        try {
          iframe.parentNode?.removeChild(iframe);
        } catch {}
      }, 1500);
    };

    iframe.onload = () => {
      try {
        const win = iframe.contentWindow;
        if (!win) {
          cleanup();
          resolve(false);
          return;
        }
        win.focus();
        win.print();
        cleanup();
        resolve(true);
      } catch {
        cleanup();
        resolve(false);
      }
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      cleanup();
      resolve(false);
      return;
    }
    doc.open();
    doc.write(fullHtml);
    doc.close();
  });
}
