'use client';

import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useAuth, getRoleDisplayLabel } from '@/context/AuthContext';

interface QuickShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string[]; desc: string }> = [
  { keys: ['Ctrl', 'K'], desc: 'Tìm nhanh công nhân, phòng, đơn vị hoặc nhảy tới màn hình' },
  { keys: ['Esc'], desc: 'Đóng ngăn kéo, hộp thoại hoặc cửa sổ đang mở' },
  { keys: ['?'], desc: 'Mở bảng phím tắt & mẹo thao tác nhanh này' },
];

export default function QuickShortcutsModal({ open, onClose }: QuickShortcutsModalProps) {
  const { currentUser, isAdmin, isTechnician } = useAuth();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const tips = isTechnician
    ? [
        'Mở mục "QR Vào / Ra" → "QR Báo hỏng phòng" để in nhãn dán cửa phòng.',
        'Dùng "Việc cần làm" trên thanh trên cùng để xem các phiếu bảo trì khẩn cấp.',
        'Mở "Phòng" từ thanh dưới cùng điện thoại để kiểm tra thiết bị theo dãy.',
      ]
    : isAdmin
      ? [
          'Chọn khu KTX ở góc trái thanh trên để đồng bộ số liệu toàn hệ thống theo đúng khu.',
          'Dùng nút "Copy tóm tắt gửi Zalo" trong menu "+ Tạo nhanh" để gửi báo cáo nhanh.',
          'Mở "Quản Trị Hệ Thống → CSDL & Sao lưu" định kỳ để theo dõi hạn mức Free 500 MB.',
        ]
      : [
          'Bấm "Việc cần làm" để xử lý nhanh yêu cầu QR chờ duyệt và phiếu bảo trì quá hạn.',
          'Nội dung Sổ giao ca tự động lưu nháp trên thiết bị nếu lỡ rớt mạng hoặc tải lại trang.',
          'Dùng "Copy tóm tắt gửi Zalo" trong menu "+ Tạo nhanh" để gửi nhanh tình hình ca trực.',
        ];

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-bdr2 bg-surf shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-bdr flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-pri/10 border border-pri2/30 text-lnk flex items-center justify-center">
              <Keyboard size={16} />
            </div>
            <div>
              <h2 id="shortcuts-title" className="text-sm font-bold text-tx">
                Phím tắt &amp; Mẹo sử dụng nhanh
              </h2>
              <p className="text-[11px] text-mu">
                Vai trò hiện tại: {getRoleDisplayLabel(currentUser?.role)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hướng dẫn phím tắt"
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-mu">Phím tắt bàn phím</h3>
            <div className="rounded-xl border border-bdr divide-y divide-bdr">
              {SHORTCUTS.map((s) => (
                <div key={s.desc} className="px-3.5 py-2.5 flex items-center justify-between gap-4 text-xs">
                  <span className="text-tx">{s.desc}</span>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {s.keys.map(k => (
                      <kbd
                        key={k}
                        className="px-1.5 py-0.5 rounded border border-bdr2 bg-act font-mono text-[11px] font-bold text-tx"
                      >
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-mu">Gợi ý thao tác nhanh</h3>
            <ul className="space-y-1.5 text-xs text-tx/90 leading-relaxed">
              {tips.map((t, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-pri2 mt-1.5 shrink-0" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
