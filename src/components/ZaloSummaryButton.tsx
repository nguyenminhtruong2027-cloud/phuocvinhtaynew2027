'use client';

import React, { useState } from 'react';
import { Check, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import { useOperations } from '@/context/OperationsContext';

interface ZaloSummaryMenuItemProps {
  onDone?: () => void;
}

export default function ZaloSummaryMenuItem({ onDone }: ZaloSummaryMenuItemProps) {
  const {
    selectedKtxScope,
    scopedWorkerCount,
    scopedUnbeddedCount,
    scopedOverdueTamTruCount,
    pendingRegCount,
    pendingCheckoutCount,
    pendingMaintenanceCount,
    pendingHandoverCount,
    scopedTruth,
    activeTickets,
  } = useOperations();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const scopeLabel = selectedKtxScope === 'all' ? 'Toàn bộ KTX' : selectedKtxScope;
    const nowStr = new Date().toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const urgentTickets = activeTickets.filter(t => t.priority === 'urgent').length;
    const lines = [
      `📊 BÁO CÁO NHANH — ${scopeLabel}`,
      `🕒 Cập nhật: ${nowStr}`,
      `• Quân số hiện tại: ${scopedWorkerCount.toLocaleString('vi-VN')} người`,
      `• Chưa gắn giường: ${scopedUnbeddedCount} | Quá hạn tạm trú: ${scopedOverdueTamTruCount}`,
      `• Phòng quá tải: ${scopedTruth.overloadedRooms.length} | Ghép Nam/Nữ: ${scopedTruth.mixedGenderRooms.length}`,
      `• Chờ duyệt QR: ${pendingRegCount} vào / ${pendingCheckoutCount} ra`,
      `• Phiếu bảo trì mở: ${pendingMaintenanceCount} (khẩn: ${urgentTickets})`,
      `• Ca trực chờ ký nhận: ${pendingHandoverCount}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      toast.success('Đã sao chép bản tóm tắt để dán gửi Zalo.');
      setTimeout(() => setCopied(false), 1800);
      onDone?.();
    } catch {
      toast.error('Không thể sao chép vào bộ nhớ tạm.');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
    >
      {copied ? (
        <Check size={14} className="text-ok shrink-0" />
      ) : (
        <MessageSquareText size={14} className="text-lnk shrink-0" />
      )}
      <span>{copied ? 'Đã copy tóm tắt Zalo' : 'Copy tóm tắt gửi Zalo'}</span>
    </button>
  );
}
