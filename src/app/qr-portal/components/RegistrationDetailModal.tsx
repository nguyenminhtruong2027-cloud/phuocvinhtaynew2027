'use client';
import NextImage from 'next/image';
import { useHubFilter } from '@/lib/useHubView';
import React,{ useState,useEffect,useMemo } from 'react';
import {
CheckCircle2,
XCircle,Loader2,X,
AlertCircle,AlertTriangle,User,
Home,Sparkles,ShieldAlert
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { toast } from 'sonner';
import { normalizeBedLabel } from '@/lib/bedSync';
import {
extractRoomNumber,
FacilityItem,normalizeRoomLabel
} from '@/lib/facilityCapacity';
import { loadSavedRoomGenderMap,normalizeGender } from '@/lib/roomGender';
import { fetchBlacklist,matchBlacklistInMemory,type BlacklistRecord } from '@/lib/disciplineService';
import {
fetchRoomBedAvailability,WorkerHierarchyData,
RoomBedAvailability,checkDuplicateWorker
} from '@/lib/workerHierarchy';
import {
useKtxStructure
} from '@/lib/ktxStructure';
import { Worker } from '@/data/workers';
import { fetchRoomAllocationConstraints,suggestOptimalRooms } from '@/lib/smartRoomAssign';
import {
VN_ETHNIC_GROUPS,
VN_NATIONALITIES,
CCCD_ISSUING_AUTHORITIES,
OCCUPATION_SUGGESTIONS,
suggestCccdExpiryDate,
suggestCccdIssuingAuthority
} from '@/lib/cccdHelpers';
import ParallelAddressAssistant from '@/components/ParallelAddressAssistant';
import {
getEffectivePostMergerAddress,
type AddressStandardizationStatus
} from '@/lib/vnAddress2025';
import { type WorkerRegistration,STATUS_CONFIG } from './registrationModel';
const inputCls =
  'w-full px-2.5 py-1.5 text-xs sm:text-sm border border-bdr rounded bg-surf text-tx focus:outline-none focus:border-wn';
const labelCls = 'text-xs text-mu mb-1 block font-medium';

/**
 * Khung Chi Tiết Hồ Sơ Đăng Ký (Console style)
 */
export default function DetailModal({
  reg,
  onClose,
  onApprove,
  onReject,
  processing,
  hierarchy,
  workers,
  facilities,
}: {
  reg: WorkerRegistration;
  onClose: () => void;
  onApprove: (
    updatedReg: WorkerRegistration,
    tamTruStatus: 'registered' | 'unregistered',
    options?: { allowBlacklistOverride?: boolean }
  ) => void;
  onReject: (id: string) => void;
  processing: string | null;
  hierarchy: WorkerHierarchyData;
  workers: Worker[];
  facilities: FacilityItem[];
}) {
  const isProcessing = processing === reg.id;
  const cfg = STATUS_CONFIG[reg.status];
  const isPending = reg.status === 'pending';
  const [markTamTruRegistered, setMarkTamTruRegistered] = useState(false);

  const [editForm, setEditForm] = useState({
    ho_va_ten: reg.ho_va_ten || '',
    ma_nv: reg.ma_nv || '',
    so_cccd: reg.so_cccd || '',
    cmnd_cu: reg.cmnd_cu || '',
    cccd_ngay_cap: reg.cccd_ngay_cap || '',
    cccd_ngay_het_han: reg.cccd_ngay_het_han || '',
    cccd_noi_cap: reg.cccd_noi_cap || '',
    dan_toc: reg.dan_toc || 'Kinh',
    quoc_tich: reg.quoc_tich || 'Việt Nam',
    nghe_nghiep: reg.nghe_nghiep || '',
    so_dien_thoai: reg.so_dien_thoai || '',
    ngay_sinh: reg.ngay_sinh || '',
    gioi_tinh: reg.gioi_tinh || 'Nam',
    que_quan: reg.que_quan || '',
    ho_khau_tinh: reg.ho_khau_tinh || '',
    ho_khau_moi: reg.ho_khau_moi || '',
    dia_chi_status: (reg.dia_chi_status || 'chua_ra_soat') as AddressStandardizationStatus,
    don_vi: reg.don_vi || '',
    tieu_doan: reg.tieu_doan || '',
    to_truong: reg.to_truong || '',
    sdt_to_truong: reg.sdt_to_truong || '',
    ktx: reg.ktx || hierarchy.ktxList[0] || '',
    day: reg.day || '',
    phong_so: reg.phong_so || '',
    giuong: reg.giuong || '',
    ngay_vao_ktx: reg.ngay_vao_ktx || '',
    ngay_du_kien_ra: reg.ngay_du_kien_ra || '',
    ghi_chu: reg.ghi_chu || '',
  });

  const [isCustomUnit, setIsCustomUnit] = useState(
    Boolean(reg.don_vi && !hierarchy.units.includes(reg.don_vi))
  );
  const [customUnit, setCustomUnit] = useState(
    reg.don_vi && !hierarchy.units.includes(reg.don_vi) ? reg.don_vi : ''
  );

  const { currentUser: editor, isAdmin, canWriteBlock } = useAuth();
  const {visible} = useHubFilter(editor?.id, editor?.role === 'super_admin');
  const { ktxGroups } = useKtxStructure();
  const autoPickFirstBedRef = React.useRef(false);

  const availableKtx = useMemo(() => {
    const set = new Set<string>(hierarchy.ktxList);
    ktxGroups.forEach(g => { if (g.ktx) set.add(g.ktx); });
    return Array.from(set).filter(visible).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
  }, [hierarchy.ktxList, ktxGroups, visible]);

  const availableDays = useMemo(() => {
    if (!editForm.ktx) return [];
    const set = new Set<string>(hierarchy.daysByKtx[editForm.ktx] || []);
    const group = ktxGroups.find(g => g.ktx === editForm.ktx);
    group?.days.forEach(d => set.add(d));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
  }, [hierarchy.daysByKtx, ktxGroups, editForm.ktx]);

  const availableRooms = useMemo(() => {
    if (!editForm.ktx || !editForm.day) return [];
    return hierarchy.roomsByKtxDay[`${editForm.ktx}__${editForm.day}`] || [];
  }, [hierarchy.roomsByKtxDay, editForm.ktx, editForm.day]);

  const [bedAvail, setBedAvail] = useState<RoomBedAvailability | null>(null);
  const [loadingBeds, setLoadingBeds] = useState(false);

  useEffect(() => {
    if (!isPending || !editForm.ktx || !editForm.day || !editForm.phong_so) {
      setBedAvail(null);
      return;
    }
    let active = true;
    setLoadingBeds(true);
    fetchRoomBedAvailability(editForm.ktx, editForm.day, editForm.phong_so, hierarchy)
      .then(res => {
        if (!active) return;
        setBedAvail(res);
        if (autoPickFirstBedRef.current) {
          autoPickFirstBedRef.current = false;
          if (res.emptyBeds.length > 0) {
            setEditForm(prev => ({ ...prev, giuong: res.emptyBeds[0] }));
          }
        }
      })
      .catch(() => { if (active) setBedAvail(null); })
      .finally(() => { if (active) setLoadingBeds(false); });
    return () => { active = false; };
  }, [isPending, editForm.ktx, editForm.day, editForm.phong_so, hierarchy]);

  useEffect(() => {
    if (isPending && !editForm.day && availableDays.length > 0) {
      const nextDay = availableDays[0];
      const nextRooms = hierarchy.roomsByKtxDay[`${editForm.ktx}__${nextDay}`] || [];
      setEditForm(prev => ({
        ...prev,
        day: nextDay,
        phong_so: prev.phong_so || nextRooms[0] || '',
      }));
    }
  }, [editForm.ktx, editForm.day, availableDays, hierarchy.roomsByKtxDay, isPending]);

  const handleKtxChange = (newKtx: string) => {
    const daySet = new Set<string>(hierarchy.daysByKtx[newKtx] || []);
    ktxGroups.find(g => g.ktx === newKtx)?.days.forEach(d => daySet.add(d));
    const days = Array.from(daySet).sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }));
    const nextDay = days.includes(editForm.day) ? editForm.day : (days[0] || '');
    const rooms = hierarchy.roomsByKtxDay[`${newKtx}__${nextDay}`] || [];
    const nextRoom = rooms.includes(editForm.phong_so) ? editForm.phong_so : (rooms[0] || '');
    setEditForm(prev => ({
      ...prev,
      ktx: newKtx,
      day: nextDay,
      phong_so: nextRoom,
      giuong: '',
    }));
  };

  const handleDayChange = (newDay: string) => {
    const rooms = hierarchy.roomsByKtxDay[`${editForm.ktx}__${newDay}`] || [];
    const nextRoom = rooms.includes(editForm.phong_so) ? editForm.phong_so : (rooms[0] || '');
    setEditForm(prev => ({
      ...prev,
      day: newDay,
      phong_so: nextRoom,
      giuong: '',
    }));
  };

  const handleUnitSelect = (val: string) => {
    if (val === '__other__') {
      setIsCustomUnit(true);
      setEditForm(prev => ({ ...prev, don_vi: customUnit }));
    } else {
      setIsCustomUnit(false);
      setEditForm(prev => ({ ...prev, don_vi: val }));
    }
  };

  const handleCustomUnitChange = (val: string) => {
    setCustomUnit(val);
    setEditForm(prev => ({ ...prev, don_vi: val }));
  };

  const [blacklistRecords, setBlacklistRecords] = useState<BlacklistRecord[]>([]);
  const [adminOverrideBlacklist, setAdminOverrideBlacklist] = useState(false);
  const [roomConstraints, setRoomConstraints] = useState<{
    lockedRoomKeys: Set<string>;
    blockedBedsByRoom: Map<string, Set<string>>;
  }>(() => ({ lockedRoomKeys: new Set(), blockedBedsByRoom: new Map() }));

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchBlacklist().catch(() => null),
      fetchRoomAllocationConstraints().catch(() => null),
    ]).then(([res, constraints]) => {
      if (!active) return;
      if (res && !res.tableMissing) setBlacklistRecords(res.data);
      if (constraints) setRoomConstraints(constraints);
    });
    return () => { active = false; };
  }, []);

  const blacklistHit = useMemo(() => {
    const res = matchBlacklistInMemory(blacklistRecords, editForm.so_cccd, editForm.ma_nv);
    return res.isBanned ? (res.matchedRecord ?? null) : null;
  }, [blacklistRecords, editForm.so_cccd, editForm.ma_nv]);

  useEffect(() => {
    setAdminOverrideBlacklist(false);
  }, [editForm.so_cccd, editForm.ma_nv]);

  const dupMatch = useMemo(() => {
    return checkDuplicateWorker(hierarchy.workers, editForm.so_cccd, editForm.so_dien_thoai);
  }, [hierarchy.workers, editForm.so_cccd, editForm.so_dien_thoai]);

  const savedGenderMap = useMemo(() => loadSavedRoomGenderMap(), []);

  const roomGenderWarning = useMemo(() => {
    if (!editForm.ktx || !editForm.day || !editForm.phong_so) return null;
    const applicantG = normalizeGender(editForm.gioi_tinh);
    if (applicantG === 'other') return null;

    const normRoom = normalizeRoomLabel(editForm.phong_so);
    const exactKey = `${editForm.ktx.trim()}||${editForm.day.trim()}||${editForm.phong_so.trim()}`;
    const normKey = `${editForm.ktx.trim()}||${editForm.day.trim()}||${normRoom}`;
    const adminLabel = savedGenderMap[exactKey] ?? savedGenderMap[normKey];

    if (adminLabel === 'male' && applicantG === 'nu') {
      return 'Phòng được gắn nhãn Phòng Nam nhưng công nhân khai báo giới tính Nữ.';
    }
    if (adminLabel === 'female' && applicantG === 'nam') {
      return 'Phòng được gắn nhãn Phòng Nữ nhưng công nhân khai báo giới tính Nam.';
    }

    const occupants = hierarchy.workers.filter(
      w =>
        w.ktx.trim() === editForm.ktx.trim() &&
        w.day.trim() === editForm.day.trim() &&
        normalizeRoomLabel(w.phongSo) === normRoom
    );
    const hasMale = occupants.some(w => normalizeGender(w.gioiTinh) === 'nam');
    const hasFemale = occupants.some(w => normalizeGender(w.gioiTinh) === 'nu');

    if (applicantG === 'nam' && hasFemale) {
      return `Phòng ${editForm.phong_so} hiện đang có công nhân Nữ lưu trú. Cân nhắc chọn phòng Nam hoặc phòng trống.`;
    }
    if (applicantG === 'nu' && hasMale) {
      return `Phòng ${editForm.phong_so} hiện đang có công nhân Nam lưu trú. Cân nhắc chọn phòng Nữ hoặc phòng trống.`;
    }
    return null;
  }, [editForm.ktx, editForm.day, editForm.phong_so, editForm.gioi_tinh, savedGenderMap, hierarchy.workers]);

  const smartRoomSuggestions = useMemo(() => {
    if (!isPending) return [];
    const targetUnit = (isCustomUnit ? customUnit : editForm.don_vi).trim();
    const allowedDays = !isAdmin
      ? availableDays.filter(d => canWriteBlock(d, editForm.ktx))
      : undefined;

    return suggestOptimalRooms(
      {
        gioiTinh: editForm.gioi_tinh,
        donVi: targetUnit,
        tieuDoan: editForm.tieu_doan,
        ktx: editForm.ktx || undefined,
      },
      workers,
      facilities,
      savedGenderMap,
      {
        preferPhase1: true,
        allowedDays,
        limit: 4,
        lockedRoomKeys: roomConstraints.lockedRoomKeys,
        blockedBedsByRoom: roomConstraints.blockedBedsByRoom,
      }
    );
  }, [
    isPending,
    editForm.gioi_tinh,
    editForm.don_vi,
    editForm.tieu_doan,
    editForm.ktx,
    isCustomUnit,
    customUnit,
    workers,
    facilities,
    savedGenderMap,
    isAdmin,
    availableDays,
    canWriteBlock,
    roomConstraints,
  ]);

  const selectedBedError = useMemo(() => {
    if (!isPending || loadingBeds || !bedAvail) return null;
    const normBed = normalizeBedLabel(editForm.giuong);
    if (!normBed) return null;
    const match = bedAvail.allBeds.find(b => normalizeBedLabel(b.giuong) === normBed);
    if (!match) return null;
    if (match.status === 'maintenance') {
      return `Giường ${editForm.giuong.trim()} đang bảo trì, không thể xếp công nhân.`;
    }
    if (match.status === 'occupied') {
      return `Giường ${editForm.giuong.trim()} đã có công nhân đang ở. Vui lòng chọn giường trống.`;
    }
    return null;
  }, [isPending, loadingBeds, bedAvail, editForm.giuong]);

  const selectedBedReservationWarning = useMemo(() => {
    if (!isPending || loadingBeds || !bedAvail || !bedAvail.reservedBeds?.length) return null;
    const normBed = normalizeBedLabel(editForm.giuong);
    if (!normBed) return null;
    const match = bedAvail.reservedBeds.find(r => normalizeBedLabel(r.giuong) === normBed);
    if (!match) return null;
    return `Giường ${editForm.giuong.trim()} đang được giữ chỗ cho đoàn "${match.groupName}"${match.expectedDate ? ` (dự kiến ${match.expectedDate})` : ''}. Nếu đúng công nhân thuộc đoàn này, bấm Duyệt sẽ tự động hoàn tất giữ chỗ.`;
  }, [isPending, loadingBeds, bedAvail, editForm.giuong]);

  const handleApproveSubmit = () => {
    const finalUnit = isCustomUnit ? customUnit.trim() : editForm.don_vi.trim();
    onApprove(
      {
        ...reg,
        ...editForm,
        don_vi: finalUnit,
        que_quan: editForm.que_quan.trim(),
        ho_khau_tinh: editForm.ho_khau_tinh.trim(),
        ho_khau_moi: editForm.ho_khau_moi.trim(),
        dia_chi_status: editForm.dia_chi_status,
      },
      markTamTruRegistered ? 'registered' : 'unregistered',
      { allowBlacklistOverride: Boolean(isAdmin && adminOverrideBlacklist) }
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop-scrim fade-in p-4">
      <div className="modal-enter bg-surf border border-bdr rounded-md w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Navy Header */}
        <div className="flex items-center justify-between p-4 bg-side text-tx border-b border-bdr">
          <div>
            <h3 className="font-bold text-sm tracking-wide">
              {isPending ? 'CHỈNH SỬA & DUYỆT HỒ SƠ ĐĂNG KÝ' : 'CHI TIẾT HỒ SƠ ĐĂNG KÝ'}
            </h3>
            <p className="text-xs text-mu mt-0.5 font-normal">
              {isPending&&Date.now()-Date.parse(reg.created_at)>86400000&&<strong className="text-amber-500">Chờ trên 24 giờ · </strong>}Mã hồ sơ: <span className="font-mono text-wn">{reg.id}</span> · Đăng ký lúc: {new Date(reg.created_at).toLocaleString('vi-VN')}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-act text-mu hover:text-tx cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-bdr">
            <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold ${cfg.badgeCls}`}>
              {cfg.icon} {cfg.label}
            </div>
            {isPending && (
              <span className="text-xs text-mu">
                * Người duyệt có thể trực tiếp sửa thông tin trước khi duyệt
              </span>
            )}
          </div>

          {/* CẢNH BÁO AN NINH: DANH SÁCH ĐEN (BLACKLIST GUARD) */}
          {blacklistHit && (
            <div className="p-3.5 rounded-xl tint-dgr border border-dgr text-xs space-y-2">
              <div className="flex items-start gap-2">
                <ShieldAlert size={16} className="text-dgr shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1 min-w-0">
                  <p className="font-extrabold text-dgr uppercase tracking-wide">
                    CẢNH BÁO AN NINH — CÔNG NHÂN THUỘC DANH SÁCH ĐEN (BLACKLIST)
                  </p>
                  <p className="text-tx font-semibold">
                    {blacklistHit.ho_va_ten} · CCCD: <span className="font-mono">{blacklistHit.cccd}</span>
                    {blacklistHit.ma_nv ? ` · Mã NV: ${blacklistHit.ma_nv}` : ''}
                  </p>
                  <p className="text-dgr font-medium">
                    Lý do cấm: {blacklistHit.reason}
                  </p>
                  <p className="text-[11px] text-mu">
                    Ban hành bởi {blacklistHit.banned_by} · Khuyến nghị từ chối hồ sơ này.
                  </p>
                </div>
              </div>
              {isPending && isAdmin && (
                <label className="flex items-center gap-2 pt-2 border-t border-dgr/30 cursor-pointer select-none text-tx font-semibold">
                  <input
                    type="checkbox"
                    checked={adminOverrideBlacklist}
                    onChange={e => setAdminOverrideBlacklist(e.target.checked)}
                    className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                  />
                  <span>Tôi là Quản trị viên và xác nhận ngoại lệ duyệt lại hồ sơ thuộc Danh sách Đen này</span>
                </label>
              )}
              {isPending && !isAdmin && (
                <p className="pt-1.5 border-t border-dgr/30 text-[11px] font-bold text-dgr">
                  Chuyên viên không được phép duyệt hồ sơ thuộc Danh sách Đen. Vui lòng từ chối hoặc báo cáo Quản trị viên.
                </p>
              )}
            </div>
          )}

          {/* Cảnh báo trùng hồ sơ */}
          {dupMatch && (
            <div className="p-3 tint-wn border border-wn/50 rounded-lg text-xs text-wn space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-dgr">
                <AlertTriangle size={14} />
                <span>Cảnh báo: Có thể trùng với hồ sơ công nhân đã có trong hệ thống</span>
              </div>
              <p className="font-semibold text-tx">
                {dupMatch.worker.hoVaTen} — Mã NV [{dupMatch.worker.maNV || 'Chưa có'}]
              </p>
              <p className="text-[11px] text-mu">
                Vị trí hiện tại: {dupMatch.worker.ktx} · {dupMatch.worker.day} · P.{extractRoomNumber(dupMatch.worker.phongSo) || dupMatch.worker.phongSo} · Khớp theo {dupMatch.field}: <span className="font-mono font-bold text-dgr">{dupMatch.matchedValue}</span>
              </p>
            </div>
          )}

          {isPending ? (
            <div className="space-y-4">
              <div className="text-xs font-bold text-tx uppercase tracking-wider flex items-center gap-1.5 pb-1 border-b border-bdr">
                <User size={13} className="text-wn" /> 1. Thông tin công nhân
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Họ và tên <span className="text-dgr">*</span></label>
                  <input
                    type="text"
                    value={editForm.ho_va_ten}
                    onChange={e => setEditForm(prev => ({ ...prev, ho_va_ten: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Mã nhân viên</label>
                  <input
                    type="text"
                    value={editForm.ma_nv}
                    onChange={e => setEditForm(prev => ({ ...prev, ma_nv: e.target.value }))}
                    placeholder="VD: NV001"
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Số CCCD <span className="text-dgr">*</span></label>
                  <input
                    type="text"
                    value={editForm.so_cccd}
                    onChange={e => setEditForm(prev => ({ ...prev, so_cccd: e.target.value }))}
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Số điện thoại <span className="text-dgr">*</span></label>
                  <input
                    type="tel"
                    value={editForm.so_dien_thoai}
                    onChange={e => setEditForm(prev => ({ ...prev, so_dien_thoai: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Ngày sinh (DD/MM/YYYY) <span className="text-dgr">*</span></label>
                  <input
                    type="text"
                    value={editForm.ngay_sinh}
                    onChange={e => setEditForm(prev => ({ ...prev, ngay_sinh: e.target.value }))}
                    placeholder="DD/MM/YYYY"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Giới tính</label>
                  <select
                    value={editForm.gioi_tinh}
                    onChange={e => setEditForm(prev => ({ ...prev, gioi_tinh: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Số CMND cũ (nếu có)</label>
                  <input
                    type="text"
                    value={editForm.cmnd_cu}
                    onChange={e => setEditForm(prev => ({ ...prev, cmnd_cu: e.target.value }))}
                    placeholder="9 số cũ"
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Ngày cấp CCCD</label>
                  <input
                    type="text"
                    value={editForm.cccd_ngay_cap}
                    onChange={e => {
                      const val = e.target.value;
                      setEditForm(prev => ({
                        ...prev,
                        cccd_ngay_cap: val,
                        cccd_ngay_het_han: prev.cccd_ngay_het_han || suggestCccdExpiryDate(prev.ngay_sinh, val),
                        cccd_noi_cap: prev.cccd_noi_cap || suggestCccdIssuingAuthority(val),
                      }));
                    }}
                    placeholder="DD/MM/YYYY"
                    className={`${inputCls} font-mono`}
                  />
                </div>

                <div>
                  <label className={labelCls}>Có giá trị đến</label>
                  <input
                    type="text"
                    value={editForm.cccd_ngay_het_han}
                    onChange={e => setEditForm(prev => ({ ...prev, cccd_ngay_het_han: e.target.value }))}
                    placeholder="DD/MM/YYYY hoặc Không thời hạn"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Nơi cấp CCCD</label>
                  <input
                    type="text"
                    list="qr-modal-issuing-list"
                    value={editForm.cccd_noi_cap}
                    onChange={e => setEditForm(prev => ({ ...prev, cccd_noi_cap: e.target.value }))}
                    placeholder="Cục Cảnh sát QLHC về TTXH"
                    className={inputCls}
                  />
                  <datalist id="qr-modal-issuing-list">
                    {CCCD_ISSUING_AUTHORITIES.map(a => <option key={a} value={a} />)}
                  </datalist>
                </div>

                <div>
                  <label className={labelCls}>Dân tộc</label>
                  <input
                    type="text"
                    list="qr-modal-ethnic-list"
                    value={editForm.dan_toc}
                    onChange={e => setEditForm(prev => ({ ...prev, dan_toc: e.target.value }))}
                    className={inputCls}
                  />
                  <datalist id="qr-modal-ethnic-list">
                    {VN_ETHNIC_GROUPS.map(g => <option key={g} value={g} />)}
                  </datalist>
                </div>

                <div>
                  <label className={labelCls}>Quốc tịch</label>
                  <input
                    type="text"
                    list="qr-modal-nat-list"
                    value={editForm.quoc_tich}
                    onChange={e => setEditForm(prev => ({ ...prev, quoc_tich: e.target.value }))}
                    className={inputCls}
                  />
                  <datalist id="qr-modal-nat-list">
                    {VN_NATIONALITIES.map(n => <option key={n} value={n} />)}
                  </datalist>
                </div>

                <div>
                  <label className={labelCls}>Nghề nghiệp</label>
                  <input
                    type="text"
                    list="qr-modal-occ-list"
                    value={editForm.nghe_nghiep}
                    onChange={e => setEditForm(prev => ({ ...prev, nghe_nghiep: e.target.value }))}
                    className={inputCls}
                  />
                  <datalist id="qr-modal-occ-list">
                    {OCCUPATION_SUGGESTIONS.map(o => <option key={o} value={o} />)}
                  </datalist>
                </div>

                <div>
                  <label className={labelCls}>Dự kiến lưu trú đến</label>
                  <input
                    type="text"
                    value={editForm.ngay_du_kien_ra}
                    onChange={e => setEditForm(prev => ({ ...prev, ngay_du_kien_ra: e.target.value }))}
                    placeholder="DD/MM/YYYY"
                    className={inputCls}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className={labelCls}>Quê quán (theo CCCD gốc)</label>
                  <input
                    type="text"
                    value={editForm.que_quan}
                    onChange={e => setEditForm(prev => ({ ...prev, que_quan: e.target.value }))}
                    placeholder="VD: Vĩnh Hòa Hưng Bắc, Gò Quao, Kiên Giang"
                    className={inputCls}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className={labelCls}>Nơi thường trú (theo CCCD gốc)</label>
                  <input
                    type="text"
                    value={editForm.ho_khau_tinh}
                    onChange={e => setEditForm(prev => ({ ...prev, ho_khau_tinh: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div className="sm:col-span-2">
                  <ParallelAddressAssistant
                    compact
                    oldAddress={editForm.ho_khau_tinh}
                    newAddress={editForm.ho_khau_moi}
                    onNewAddressChange={(nextVal, nextStatus) =>
                      setEditForm(prev => ({
                        ...prev,
                        ho_khau_moi: nextVal,
                        dia_chi_status: nextStatus || prev.dia_chi_status,
                      }))
                    }
                  />
                </div>

                <div>
                  <label className={labelCls}>Đơn vị / Nhà thầu</label>
                  <select
                    value={isCustomUnit ? '__other__' : editForm.don_vi}
                    onChange={e => handleUnitSelect(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">-- Chọn đơn vị --</option>
                    {hierarchy.units.map(u => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                    <option value="__other__">Khác (tự nhập)...</option>
                  </select>
                  {isCustomUnit && (
                    <input
                      type="text"
                      value={customUnit}
                      onChange={e => handleCustomUnitChange(e.target.value)}
                      placeholder="Nhập tên đơn vị khác..."
                      className={`${inputCls} mt-1.5`}
                      autoFocus
                    />
                  )}
                </div>

                <div>
                  <label className={labelCls}>Tiểu đoàn / Trung đoàn</label>
                  <input
                    type="text"
                    value={editForm.tieu_doan}
                    onChange={e => setEditForm(prev => ({ ...prev, tieu_doan: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>Họ tên Tổ trưởng</label>
                  <input
                    type="text"
                    value={editForm.to_truong}
                    onChange={e => setEditForm(prev => ({ ...prev, to_truong: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className={labelCls}>SĐT Tổ trưởng</label>
                  <input
                    type="tel"
                    value={editForm.sdt_to_truong}
                    onChange={e => setEditForm(prev => ({ ...prev, sdt_to_truong: e.target.value }))}
                    className={inputCls}
                  />
                </div>
              </div>

              {/* Vị trí lưu trú (Dropdown liên kết theo tầng từ dữ liệu công nhân) */}
              <div className="text-xs font-bold text-tx uppercase tracking-wider flex items-center gap-1.5 pt-2 pb-1 border-b border-bdr">
                <Home size={13} className="text-wn" /> 2. Vị trí phòng lưu trú (Liên kết từ dữ liệu công nhân)
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelCls}>Khu KTX <span className="text-dgr">*</span></label>
                  <select
                    value={editForm.ktx}
                    onChange={e => handleKtxChange(e.target.value)}
                    className={inputCls}
                  >
                    {availableKtx.map(k => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                    {!availableKtx.includes(editForm.ktx) && editForm.ktx && (
                      <option value={editForm.ktx}>{editForm.ktx} (Khai báo)</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Dãy nhà <span className="text-dgr">*</span></label>
                  <select
                    value={editForm.day}
                    onChange={e => handleDayChange(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">-- Chọn Dãy --</option>
                    {availableDays.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                    {!availableDays.includes(editForm.day) && editForm.day && (
                      <option value={editForm.day}>{editForm.day} (Khai báo)</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Phòng số <span className="text-dgr">*</span></label>
                  <select
                    value={editForm.phong_so}
                    onChange={e => setEditForm(prev => ({ ...prev, phong_so: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="">-- Chọn Phòng --</option>
                    {availableRooms.map(p => (
                      <option key={p} value={p}>Phòng {p}</option>
                    ))}
                    {!availableRooms.includes(editForm.phong_so) && editForm.phong_so && (
                      <option value={editForm.phong_so}>Phòng {editForm.phong_so} (Khai báo)</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Số giường</label>
                  <input
                    type="text"
                    value={editForm.giuong}
                    onChange={e => setEditForm(prev => ({ ...prev, giuong: e.target.value }))}
                    placeholder="VD: 1, 2..."
                    className={inputCls}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className={labelCls}>Ngày vào KTX *</label>
                  <input
                    type="text"
                    value={editForm.ngay_vao_ktx}
                    onChange={e => setEditForm(prev => ({ ...prev, ngay_vao_ktx: e.target.value }))}
                    placeholder="VD: 01/10/2026"
                    className={inputCls}
                  />
                </div>
              </div>

              {smartRoomSuggestions.length > 0 && (
                <div className="rounded bg-page border border-bdr p-2.5 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 font-semibold text-lnk">
                      <Sparkles size={13} />
                      <span>Gợi ý phòng tối ưu ({editForm.gioi_tinh || 'phù hợp'} · GĐ 1 ưu tiên)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const top = smartRoomSuggestions[0];
                        if (!top) return;
                        autoPickFirstBedRef.current = true;
                        setEditForm(prev => ({
                          ...prev,
                          ktx: top.ktx,
                          day: top.day,
                          phong_so: top.room,
                          giuong: top.firstFreeBed,
                        }));
                        toast.success(`Đã chọn ${top.day} · P.${top.room} · Giường ${top.firstFreeBed}`);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-pri hover:opacity-95 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles size={11} />
                      <span>Chọn phòng tối ưu nhất</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {smartRoomSuggestions.map((s, idx) => (
                      <button
                        key={`${s.ktx}-${s.day}-${s.room}-${idx}`}
                        type="button"
                        onClick={() => {
                          autoPickFirstBedRef.current = true;
                          setEditForm(prev => ({
                            ...prev,
                            ktx: s.ktx,
                            day: s.day,
                            phong_so: s.room,
                            giuong: s.firstFreeBed,
                          }));
                        }}
                        className="px-2.5 py-1.5 rounded border border-bdr bg-surf hover:border-lnk hover:bg-bdg/40 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-tx">
                            {s.day} · P.{s.room} · G.{s.firstFreeBed}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums text-ok font-bold">
                            Trống {s.availableSlots}/{s.capacity}
                          </span>
                        </div>
                        {s.reasons.length > 0 && (
                          <div className="text-[10px] text-mu truncate mt-0.5">
                            {s.reasons.slice(0, 3).join(' · ')}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {roomGenderWarning && (
                <div className="p-2.5 rounded border border-dgr/40 bg-dgrbg text-dgr text-xs flex items-start gap-2">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>{roomGenderWarning}</span>
                </div>
              )}

              {selectedBedError && (
                <div className="p-2.5 rounded border border-dgr/50 bg-dgrbg text-dgr text-xs font-semibold flex items-start gap-2">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{selectedBedError}</span>
                </div>
              )}

              {!selectedBedError && selectedBedReservationWarning && (
                <div className="p-2.5 rounded border border-wn/50 bg-wnbg text-wn text-xs font-semibold flex items-start gap-2">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{selectedBedReservationWarning}</span>
                </div>
              )}

              {editForm.ktx && editForm.day && editForm.phong_so && (loadingBeds || (bedAvail && bedAvail.capacity > 0)) && (
                <div className="rounded bg-page border border-bdr p-2.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-mu font-medium">
                      Giường trống Phòng {editForm.phong_so}:
                    </span>
                    {loadingBeds ? (
                      <span className="text-mu">Đang tải...</span>
                    ) : bedAvail && bedAvail.emptyBeds.length > 0 ? (
                      <span className="text-ok font-semibold">
                        Còn {bedAvail.emptyBeds.length}/{bedAvail.capacity} giường trống
                        {bedAvail.reservedBeds.length > 0 ? ` · ${bedAvail.reservedBeds.length} đang giữ chỗ` : ''}
                      </span>
                    ) : bedAvail && bedAvail.reservedBeds.length > 0 ? (
                      <span className="text-wn font-semibold">
                        Hết giường trống ({bedAvail.occupiedCount} ở · {bedAvail.reservedBeds.length} giữ chỗ/{bedAvail.capacity})
                      </span>
                    ) : (
                      <span className="text-dgr font-semibold">
                        Đã kín ({bedAvail?.occupiedCount}/{bedAvail?.capacity})
                      </span>
                    )}
                  </div>
                  {!loadingBeds && bedAvail && editForm.giuong.trim() && bedAvail.occupiedBeds.includes(normalizeBedLabel(editForm.giuong.trim())) && (
                    <p className="text-[11px] text-wn font-medium">
                      Lưu ý: Giường {editForm.giuong.trim()} hiện đang có công nhân ở. Nên chọn giường trống bên dưới.
                    </p>
                  )}
                  {!loadingBeds && bedAvail && bedAvail.emptyBeds.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {bedAvail.emptyBeds.slice(0, 14).map(b => {
                        const selected = normalizeBedLabel(editForm.giuong) === normalizeBedLabel(b);
                        return (
                          <button
                            key={b}
                            type="button"
                            onClick={() => setEditForm(prev => ({ ...prev, giuong: b }))}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                              selected
                                ? 'bg-wn text-wn-fg border-wn'
                                : 'bg-surf text-tx border-bdr hover:border-wn'
                            }`}
                          >
                            G.{b}
                          </button>
                        );
                      })}
                      {bedAvail.emptyBeds.length > 14 && (
                        <span className="text-[11px] text-mu self-center">+{bedAvail.emptyBeds.length - 14}</span>
                      )}
                    </div>
                  )}
                  {!loadingBeds && bedAvail && bedAvail.reservedBeds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-bdr/70">
                      <span className="text-[11px] text-wn font-semibold mr-0.5">Đang giữ chỗ:</span>
                      {bedAvail.reservedBeds.slice(0, 10).map(r => {
                        const selected = normalizeBedLabel(editForm.giuong) === normalizeBedLabel(r.giuong);
                        return (
                          <button
                            key={r.giuong}
                            type="button"
                            title={`Đang giữ chỗ cho đoàn "${r.groupName}"${r.expectedDate ? ` · Dự kiến ${r.expectedDate}` : ''} — bấm để xếp công nhân thuộc đoàn này`}
                            onClick={() => setEditForm(prev => ({ ...prev, giuong: r.giuong }))}
                            className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border transition-colors cursor-pointer ${
                              selected
                                ? 'bg-wn text-wn-fg border-wn'
                                : 'bg-wnbg text-wn border-wn/40 hover:border-wn'
                            }`}
                          >
                            G.{r.giuong} · {r.groupName}
                          </button>
                        );
                      })}
                      {bedAvail.reservedBeds.length > 10 && (
                        <span className="text-[11px] text-mu self-center">+{bedAvail.reservedBeds.length - 10}</span>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className={labelCls}>Ghi chú</label>
                <textarea
                  value={editForm.ghi_chu}
                  onChange={e => setEditForm(prev => ({ ...prev, ghi_chu: e.target.value }))}
                  rows={2}
                  className={`${inputCls} resize-none`}
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 text-xs bg-page p-3.5 rounded border border-bdr">
              <div className="col-span-2">
                <span className="text-ic block">Họ và tên</span>
                <p className="font-bold text-sm text-tx mt-0.5">{reg.ho_va_ten}</p>
              </div>
              <div>
                <span className="text-ic block">Mã nhân viên</span>
                <p className="font-mono font-semibold mt-0.5">{reg.ma_nv || '—'}</p>
              </div>
              <div>
                <span className="text-ic block">Số CCCD</span>
                <p className="font-mono font-semibold mt-0.5">{reg.so_cccd}</p>
              </div>
              <div>
                <span className="text-ic block">Số điện thoại</span>
                <p className="font-semibold mt-0.5">{reg.so_dien_thoai}</p>
              </div>
              <div>
                <span className="text-ic block">Đơn vị</span>
                <p className="font-semibold mt-0.5">{reg.don_vi || '—'}</p>
              </div>
              <div>
                <span className="text-ic block">Ngày cấp / Hạn CCCD</span>
                <p className="font-mono font-semibold mt-0.5">
                  {reg.cccd_ngay_cap || '—'} · {reg.cccd_ngay_het_han || '—'}
                </p>
              </div>
              <div>
                <span className="text-ic block">Dân tộc / Quốc tịch</span>
                <p className="font-semibold mt-0.5">
                  {reg.dan_toc || 'Kinh'} · {reg.quoc_tich || 'Việt Nam'}
                </p>
              </div>
              <div className="col-span-2">
                <span className="text-ic block">Quê quán (theo CCCD)</span>
                <p className="font-medium mt-0.5">{reg.que_quan || '—'}</p>
              </div>
              <div className="col-span-2">
                <span className="text-ic block">Nơi thường trú (theo CCCD)</span>
                <p className="font-medium mt-0.5">{reg.ho_khau_tinh || '—'}</p>
              </div>
              {(() => {
                const pm = getEffectivePostMergerAddress(reg.ho_khau_tinh, reg.ho_khau_moi);
                if (!pm.address) return null;
                return (
                  <div className="col-span-2">
                    <span className="text-ic block">
                      Địa chỉ sau sáp nhập (2025){pm.isAutoFallback ? ' · Gợi ý quy đổi 63→34 tỉnh' : ''}
                    </span>
                    <p className="font-semibold text-pri2 mt-0.5">{pm.address}</p>
                  </div>
                );
              })()}
              <div className="col-span-2 pt-2 border-t border-bdr">
                <span className="text-ic block">Vị trí phòng ở</span>
                <p className="font-bold mt-0.5">
                  {reg.ktx} — {reg.day} — Phòng {reg.phong_so} {reg.giuong ? `(G.${reg.giuong})` : ''}
                </p>
              </div>
            </div>
          )}

          {reg.cccd_image_url && (
            <div>
              <span className="text-xs text-ic block mb-1">Ảnh chụp CCCD</span>
              <NextImage unoptimized width={640} height={400} style={{height: "auto"}}
                src={reg.cccd_image_url}
                alt={`Ảnh CCCD của ${reg.ho_va_ten}`}
                className="w-full rounded border border-bdr object-cover max-h-48"
              />
            </div>
          )}

          {isPending && (
            <div className="space-y-3 pt-3 border-t border-bdr">
              <label className="flex items-center gap-2 text-xs text-tx cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={markTamTruRegistered}
                  onChange={e => setMarkTamTruRegistered(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600 cursor-pointer"
                />
                <span>
                  Đánh dấu <strong className="text-ok">Đã đăng ký tạm trú</strong> ngay khi duyệt (mặc định: <em>Chưa đăng ký</em>)
                </span>
              </label>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => onReject(reg.id)}
                  disabled={isProcessing}
                  className="flex-1 py-2 px-3 border border-dgr text-dgr hover:bg-dgrbg rounded text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer text-center"
                >
                  {isProcessing ? <Loader2 size={13} className="animate-spin inline mr-1" /> : <XCircle size={13} className="inline mr-1" />}
                  Từ chối hồ sơ
                </button>
                <button
                  type="button"
                  onClick={handleApproveSubmit}
                  disabled={
                    isProcessing ||
                    Boolean(selectedBedError) ||
                    Boolean(blacklistHit && (!isAdmin || !adminOverrideBlacklist))
                  }
                  className="flex-1 py-2 px-3 bg-ok2 hover:opacity-90 text-ok2-fg rounded text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer text-center"
                >
                  {isProcessing ? <Loader2 size={13} className="animate-spin inline mr-1" /> : <CheckCircle2 size={13} className="inline mr-1" />}
                  {blacklistHit && !isAdmin
                    ? 'Bị chặn bởi Danh sách Đen'
                    : 'Duyệt hồ sơ (Lưu bản chỉnh sửa)'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

