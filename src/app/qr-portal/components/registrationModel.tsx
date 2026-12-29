'use client';
import {
CheckCircle2,
XCircle,
Clock
} from 'lucide-react';
import {
type AddressStandardizationStatus
} from '@/lib/vnAddress2025';
export interface WorkerRegistration {
  id: string;
  ho_va_ten: string;
  ma_nv: string;
  so_cccd: string;
  so_dien_thoai: string;
  ngay_sinh: string;
  que_quan: string;
  gioi_tinh: string;
  don_vi: string;
  tieu_doan: string;
  to_truong: string;
  sdt_to_truong: string;
  ho_khau_tinh: string;
  ho_khau_moi?: string;
  dia_chi_status?: AddressStandardizationStatus;
  ktx: string;
  day: string;
  phong_so: string;
  giuong: string;
  ngay_vao_ktx: string;
  cccd_image_url: string | null;
  cccd_ngay_cap?: string;
  cccd_ngay_het_han?: string;
  cccd_noi_cap?: string;
  cmnd_cu?: string;
  dan_toc?: string;
  quoc_tich?: string;
  nghe_nghiep?: string;
  tam_tru_loai?: string;
  ngay_du_kien_ra?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  ghi_chu: string;
  created_at: string;
}

export const STATUS_CONFIG = {
  pending: {
    label: 'Chờ duyệt',
    badgeCls: 'tint-wn text-wn border border-wn/30',
    icon: <Clock size={12} />,
  },
  approved: {
    label: 'Đã duyệt',
    badgeCls: 'bg-okbg text-ok border border-bdr2',
    icon: <CheckCircle2 size={12} />,
  },
  rejected: {
    label: 'Từ chối',
    badgeCls: 'bg-dgrbg text-dgr border border-dgr/30',
    icon: <XCircle size={12} />,
  },
};

