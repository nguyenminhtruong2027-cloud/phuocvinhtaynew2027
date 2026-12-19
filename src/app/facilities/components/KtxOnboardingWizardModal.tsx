'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  Box,
  Building2,
  Check,
  CheckCircle2,
  Layers,
  Loader2,
  MapPin,
  Plus,
  QrCode,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useOperations } from '@/context/OperationsContext';
import {
  buildWizardRoomsPreview,
  generateZoneCode,
  provisionNewKtxZone,
  type KtxLayoutStyle,
  type OnboardingBlockDraft,
  type ProvisionKtxResult,
  type ProvisionProgress,
} from '@/lib/ktxZones';

interface KtxOnboardingWizardModalProps {
  existingKtxNames: string[];
  onClose: () => void;
  onSuccess?: (result: ProvisionKtxResult) => void;
}

function createDefaultBlock(index: number, style: KtxLayoutStyle): OnboardingBlockDraft {
  const isMultistory = style === 'multistory';
  return {
    id: `blk-${Date.now()}-${index}`,
    name: isMultistory ? `Tòa ${String.fromCharCode(64 + index)}` : `Dãy ${index}`,
    kind: 'accommodation',
    floors: isMultistory ? 3 : 1,
    roomsPerFloor: isMultistory ? 8 : 14,
    numberingStyle: isMultistory ? 'floor' : 'sequential',
    capacityPerRoom: isMultistory ? 8 : 20,
    bunkBedsPerRoom: isMultistory ? 4 : 10,
    acPerRoom: isMultistory ? 1 : 2,
    fansPerRoom: 2,
    socketsPerRoom: 4,
    lightsPerRoom: 2,
    lockersPerRoom: isMultistory ? 8 : 0,
  };
}

export default function KtxOnboardingWizardModal({
  existingKtxNames,
  onClose,
  onSuccess,
}: KtxOnboardingWizardModalProps) {
  const router = useRouter();
  const { currentUser } = useAuth();
  const { addLog } = useAudit();
  const { setSelectedKtxScope } = useOperations();

  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Campus Identity
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [address, setAddress] = useState('');
  const [layoutStyle, setLayoutStyle] = useState<KtxLayoutStyle>('multistory');
  const [managerNote, setManagerNote] = useState('');

  // Step 2: Flexible Multi-Block / Multi-Story Builder
  const [blocks, setBlocks] = useState<OnboardingBlockDraft[]>(() => [
    createDefaultBlock(1, 'multistory'),
    createDefaultBlock(2, 'multistory'),
  ]);

  // Step 3: Provisioning State
  const [provisioning, setProvisioning] = useState(false);
  const [progress, setProgress] = useState<ProvisionProgress | null>(null);
  const [result, setResult] = useState<ProvisionKtxResult | null>(null);

  const duplicateName = useMemo(() => {
    const clean = name.trim().toLowerCase();
    if (!clean) return false;
    return existingKtxNames.some(k => k.trim().toLowerCase() === clean);
  }, [name, existingKtxNames]);

  const previewRooms = useMemo(() => buildWizardRoomsPreview(name || 'KTX Mới', blocks), [name, blocks]);

  const previewStats = useMemo(() => {
    let accRooms = 0;
    let funcRooms = 0;
    let totalBeds = 0;
    let totalBunks = 0;
    let totalAc = 0;
    let maxFloor = 1;
    previewRooms.forEach(r => {
      if (r.room_type === 'functional') {
        funcRooms++;
      } else {
        accRooms++;
        totalBeds += r.suc_chua;
        totalBunks += r.so_bo_giuong;
      }
      totalAc += r.dieu_hoa;
      if (r.floor_number > maxFloor) maxFloor = r.floor_number;
    });
    return { accRooms, funcRooms, totalBeds, totalBunks, totalAc, maxFloor };
  }, [previewRooms]);

  const handleNameChange = (val: string) => {
    setName(val);
    if (!codeTouched) {
      setCode(generateZoneCode(val));
    }
  };

  const applyPreset = (preset: 'rows' | 'multistory' | 'mixed') => {
    setLayoutStyle(preset);
    if (preset === 'rows') {
      setBlocks([
        {
          ...createDefaultBlock(1, 'rows'),
          name: 'Dãy 1',
          floors: 1,
          roomsPerFloor: 14,
          numberingStyle: 'sequential',
          capacityPerRoom: 20,
          bunkBedsPerRoom: 10,
          acPerRoom: 2,
        },
        {
          ...createDefaultBlock(2, 'rows'),
          name: 'Dãy 2',
          floors: 1,
          roomsPerFloor: 14,
          numberingStyle: 'sequential',
          capacityPerRoom: 20,
          bunkBedsPerRoom: 10,
          acPerRoom: 2,
        },
      ]);
    } else if (preset === 'multistory') {
      setBlocks([
        {
          ...createDefaultBlock(1, 'multistory'),
          name: 'Tòa A',
          floors: 3,
          roomsPerFloor: 8,
          numberingStyle: 'floor',
          capacityPerRoom: 8,
          bunkBedsPerRoom: 4,
          acPerRoom: 1,
        },
        {
          ...createDefaultBlock(2, 'multistory'),
          name: 'Tòa B',
          floors: 3,
          roomsPerFloor: 8,
          numberingStyle: 'floor',
          capacityPerRoom: 8,
          bunkBedsPerRoom: 4,
          acPerRoom: 1,
        },
      ]);
    } else {
      setBlocks([
        {
          ...createDefaultBlock(1, 'multistory'),
          name: 'Tòa A',
          floors: 3,
          roomsPerFloor: 6,
          numberingStyle: 'floor',
          capacityPerRoom: 8,
          bunkBedsPerRoom: 4,
          acPerRoom: 1,
        },
        {
          ...createDefaultBlock(2, 'rows'),
          name: 'Dãy 1',
          floors: 1,
          roomsPerFloor: 10,
          numberingStyle: 'sequential',
          capacityPerRoom: 16,
          bunkBedsPerRoom: 8,
          acPerRoom: 2,
        },
        {
          id: `blk-func-${Date.now()}`,
          name: 'Khu Nhà Ăn & Tiện Ích',
          kind: 'functional',
          floors: 1,
          roomsPerFloor: 2,
          numberingStyle: 'sequential',
          capacityPerRoom: 0,
          bunkBedsPerRoom: 0,
          acPerRoom: 2,
          fansPerRoom: 6,
          socketsPerRoom: 6,
          lightsPerRoom: 8,
          lockersPerRoom: 0,
          functionalNames: 'Nhà ăn công nhân, Văn phòng Ban Quản Lý',
        },
      ]);
    }
  };

  const updateBlock = (id: string, patch: Partial<OnboardingBlockDraft>) => {
    setBlocks(prev => prev.map(b => (b.id === id ? { ...b, ...patch } : b)));
  };

  const addBlock = (kind: 'accommodation' | 'functional') => {
    const nextIdx = blocks.filter(b => b.kind === 'accommodation').length + 1;
    if (kind === 'functional') {
      setBlocks(prev => [
        ...prev,
        {
          id: `blk-func-${Date.now()}`,
          name: 'Khu Chức Năng',
          kind: 'functional',
          floors: 1,
          roomsPerFloor: 1,
          numberingStyle: 'sequential',
          capacityPerRoom: 0,
          bunkBedsPerRoom: 0,
          acPerRoom: 1,
          fansPerRoom: 4,
          socketsPerRoom: 4,
          lightsPerRoom: 4,
          lockersPerRoom: 0,
          functionalNames: 'Nhà ăn, Nhà xe, Phòng bảo vệ',
        },
      ]);
      return;
    }
    setBlocks(prev => [...prev, createDefaultBlock(nextIdx, layoutStyle)]);
  };

  const removeBlock = (id: string) => {
    setBlocks(prev => prev.filter(b => b.id !== id));
  };

  const handleProvision = async () => {
    if (!name.trim()) {
      toast.error('Vui lòng nhập tên khu KTX mới.');
      setStep(1);
      return;
    }
    if (duplicateName) {
      toast.error('Tên khu KTX này đã tồn tại. Vui lòng chọn tên khác.');
      setStep(1);
      return;
    }
    if (previewRooms.length === 0) {
      toast.error('Vui lòng cấu hình ít nhất 1 dãy / tòa nhà.');
      setStep(2);
      return;
    }

    setProvisioning(true);
    try {
      const res = await provisionNewKtxZone({
        name: name.trim(),
        code: (code || generateZoneCode(name)).trim().toUpperCase(),
        address: address.trim(),
        layout_style: layoutStyle,
        manager_note: managerNote.trim(),
        blocks,
        onProgress: p => setProgress(p),
      });
      setResult(res);
      setSelectedKtxScope(res.zone.name);
      addLog(
        currentUser?.name || currentUser?.email || 'Admin',
        'FACILITY_BULK_UPDATE',
        `Tiếp quản khu KTX mới "${res.zone.name}" [${res.zone.code}]: tự động khởi tạo ${res.roomsCreated} phòng và ${res.totalCapacity} chỗ ở (${res.bedsCreated} giường).`
      );
      if (res.warning) {
        toast.info(res.warning);
      } else {
        toast.success(`Đã khởi tạo trọn bộ ${res.zone.name} thành công!`);
      }
      onSuccess?.(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể khởi tạo khu KTX mới.';
      toast.error(msg);
    } finally {
      setProvisioning(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 modal-backdrop-scrim fade-in"
      onClick={() => !provisioning && onClose()}
    >
      <div
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Trợ lý Tiếp Quản KTX Mới 1 Chạm"
        className="w-full max-w-4xl max-h-[92dvh] bg-surf border border-bdr2 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-side border-b border-bdr flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-pri/15 border border-pri2/35 text-pri2 flex items-center justify-center shrink-0">
              <Sparkles size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-tx truncate">
                Trợ Lý Tiếp Quản Khu KTX Mới (1 Chạm)
              </h2>
              <p className="text-xs text-mu mt-0.5 truncate">
                Tự động sinh danh mục khu, phòng CSVC, thiết bị, sơ đồ giường, bản đồ 3D và bộ mã QR riêng
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={provisioning}
            onClick={onClose}
            className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-mu hover:text-tx hover:bg-act cursor-pointer disabled:opacity-40"
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        {/* Stepper Bar */}
        {!result && (
          <div className="px-5 py-2.5 bg-page/60 border-b border-bdr flex items-center gap-2 overflow-x-auto shrink-0">
            {[
              { num: 1 as const, label: '1. Định danh khu KTX' },
              { num: 2 as const, label: '2. Cấu trúc Dãy / Tầng & Thiết bị' },
              { num: 3 as const, label: '3. Xem trước & Khởi tạo tự động' },
            ].map(s => {
              const active = step === s.num;
              const done = step > s.num;
              return (
                <button
                  key={s.num}
                  type="button"
                  disabled={provisioning}
                  onClick={() => {
                    if (s.num === 1 || name.trim()) setStep(s.num);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-pri text-white border-pri'
                      : done
                        ? 'bg-okbg text-ok border-ok/35'
                        : 'bg-surf text-mu border-bdr hover:text-tx'
                  }`}
                >
                  {done && <Check size={13} />}
                  <span>{s.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 scrollbar-thin">
          {result ? (
            <div className="py-4 space-y-5 text-center max-w-xl mx-auto">
              <div className="w-16 h-16 rounded-2xl bg-okbg border border-ok/35 text-ok flex items-center justify-center mx-auto">
                <CheckCircle2 size={34} />
              </div>
              <div>
                <h3 className="text-xl font-extrabold text-tx">
                  Tiếp quản thành công: {result.zone.name} [{result.zone.code}]
                </h3>
                <p className="text-xs sm:text-sm text-mu mt-1">
                  Hệ thống đã chuyển phạm vi làm việc sang <strong>{result.zone.name}</strong> và đồng bộ tức thì tới tất cả phân hệ.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3 text-left">
                <div className="rounded-xl bg-page border border-bdr p-3.5">
                  <p className="text-[11px] font-semibold text-mu">Phòng CSVC đã tạo</p>
                  <p className="text-xl font-extrabold text-tx font-tabular mt-1">{result.roomsCreated}</p>
                </div>
                <div className="rounded-xl bg-page border border-bdr p-3.5">
                  <p className="text-[11px] font-semibold text-mu">Tổng sức chứa</p>
                  <p className="text-xl font-extrabold text-ok font-tabular mt-1">{result.totalCapacity} chỗ</p>
                </div>
                <div className="rounded-xl bg-page border border-bdr p-3.5">
                  <p className="text-[11px] font-semibold text-mu">Sơ đồ giường</p>
                  <p className="text-xl font-extrabold text-lnk font-tabular mt-1">{result.bedsCreated} giường</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push('/facilities?tab=facilities');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                >
                  <Building2 size={14} className="text-lnk" />
                  <span>Xem CSVC &amp; Phòng</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push(`/ktx-3d?ktx=${encodeURIComponent(result.zone.name)}`);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer"
                >
                  <Box size={14} />
                  <span>Mở Bản đồ 3D khu mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    router.push(`/qr-portal?ktx=${encodeURIComponent(result.zone.name)}`);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                >
                  <QrCode size={14} className="text-wn" />
                  <span>In bộ mã QR khu mới</span>
                </button>
              </div>
            </div>
          ) : step === 1 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-tx mb-1.5">
                    Tên Khu KTX mới <span className="text-dgr">*</span>
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => handleNameChange(e.target.value)}
                    placeholder="VD: KTX Long Hậu, KTX Bến Lức, KTX Khu B..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx focus:outline-none focus:border-pri2"
                    autoFocus
                  />
                  {duplicateName && (
                    <p className="text-xs text-dgr font-semibold mt-1">
                      Tên khu KTX này đã tồn tại trong hệ thống.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-bold text-tx mb-1.5">
                    Mã viết tắt (Badge)
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={e => {
                      setCodeTouched(true);
                      setCode(e.target.value.toUpperCase().slice(0, 8));
                    }}
                    placeholder="VD: LH, BL, KB"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-page border border-bdr2 text-sm font-mono font-bold uppercase text-tx focus:outline-none focus:border-pri2"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-tx mb-1.5">
                  Địa chỉ thực tế (tự động in lên Poster QR &amp; Hồ sơ công nhân)
                </label>
                <div className="relative">
                  <MapPin size={15} className="text-mu absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={address}
                    onChange={e => setAddress(e.target.value)}
                    placeholder="VD: Đường số 3, KCN Long Hậu, Cần Giuộc, Tây Ninh"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-page border border-bdr2 text-sm text-tx focus:outline-none focus:border-pri2"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-tx">
                  Kiểu kiến trúc mặt bằng (để khởi tạo cấu trúc mẫu &amp; Bản đồ 3D)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {[
                    {
                      id: 'rows' as KtxLayoutStyle,
                      title: 'Dãy trệt công trường',
                      desc: 'Nhiều dãy 1 tầng (Dãy 1, Dãy 2...), phòng 16–20 giường giống Phước Vĩnh Tây.',
                    },
                    {
                      id: 'multistory' as KtxLayoutStyle,
                      title: 'Tòa nhà nhiều tầng',
                      desc: 'Tòa A, Tòa B cao 2–5 tầng, đánh số P.101, P.201... có cắt lớp tầng 3D.',
                    },
                    {
                      id: 'mixed' as KtxLayoutStyle,
                      title: 'Hỗn hợp (Tòa + Dãy + Tiện ích)',
                      desc: 'Kết hợp cả tòa nhiều tầng, dãy trệt và khu nhà ăn / văn phòng dùng chung.',
                    },
                  ].map(opt => {
                    const active = layoutStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => applyPreset(opt.id)}
                        className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'bg-bdg/60 border-pri2 text-tx shadow-sm'
                            : 'bg-page border-bdr hover:border-bdr2 text-mu hover:text-tx'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-tx">{opt.title}</span>
                          {active && <Check size={14} className="text-pri2 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-mu mt-1 leading-relaxed">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-tx mb-1.5">
                  Ghi chú bàn giao / quản lý (tuỳ chọn)
                </label>
                <textarea
                  rows={2}
                  value={managerNote}
                  onChange={e => setManagerNote(e.target.value)}
                  placeholder="VD: Tiếp quản đợt 2 tháng 12, tiếp nhận công nhân tổ kết cấu & MEP..."
                  className="w-full px-3.5 py-2 rounded-xl bg-page border border-bdr2 text-xs sm:text-sm text-tx focus:outline-none focus:border-pri2"
                />
              </div>
            </div>
          ) : step === 2 ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-tx">
                    Thiết kế từng Dãy / Tòa nhà tại {name || 'KTX Mới'}
                  </h3>
                  <p className="text-xs text-mu">
                    Mỗi dãy hoặc tòa nhà có thể tùy chỉnh số tầng, số phòng/tầng, sức chứa và định mức thiết bị riêng.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => addBlock('accommodation')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Thêm Dãy / Tòa ở</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addBlock('functional')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                  >
                    <UtensilsCrossed size={13} className="text-wn" />
                    <span>Thêm Khu chức năng</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {blocks.map((blk, idx) => (
                  <div
                    key={blk.id}
                    className="rounded-xl bg-page border border-bdr2 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-bdr">
                      <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                        <span className="w-6 h-6 rounded-lg bg-surf border border-bdr text-[11px] font-extrabold text-lnk flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <input
                          type="text"
                          value={blk.name}
                          onChange={e => updateBlock(blk.id, { name: e.target.value })}
                          placeholder="Tên dãy / tòa (VD: Tòa A, Dãy 1...)"
                          className="px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs sm:text-sm font-bold text-tx flex-1 max-w-xs"
                        />
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                            blk.kind === 'functional'
                              ? 'bg-amber-500/15 text-amber-500 border-amber-500/35'
                              : 'bg-bdg/70 text-lnk border-bdr2'
                          }`}
                        >
                          {blk.kind === 'functional' ? 'Khu chức năng' : 'Khu phòng ở'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeBlock(blk.id)}
                        disabled={blocks.length <= 1}
                        className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-dgrbg/40 cursor-pointer disabled:opacity-30"
                        title="Xóa khối này"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {blk.kind === 'functional' ? (
                      <div className="space-y-2">
                        <label className="block text-[11px] font-semibold text-mu">
                          Danh sách phòng/khu chức năng (ngăn cách bằng dấu phẩy)
                        </label>
                        <input
                          type="text"
                          value={blk.functionalNames || ''}
                          onChange={e => updateBlock(blk.id, { functionalNames: e.target.value })}
                          placeholder="VD: Nhà ăn số 1, Văn phòng BQL, Nhà xe"
                          className="w-full px-3 py-2 rounded-lg bg-surf border border-bdr2 text-xs text-tx"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Số tầng</label>
                          <input
                            type="number"
                            min={1}
                            max={15}
                            value={blk.floors}
                            onChange={e => {
                              const floors = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                              updateBlock(blk.id, {
                                floors,
                                numberingStyle: floors > 1 ? 'floor' : blk.numberingStyle,
                              });
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Phòng / tầng</label>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={blk.roomsPerFloor}
                            onChange={e =>
                              updateBlock(blk.id, {
                                roomsPerFloor: Math.max(1, Math.min(60, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Kiểu số phòng</label>
                          <select
                            value={blk.numberingStyle}
                            onChange={e =>
                              updateBlock(blk.id, {
                                numberingStyle: e.target.value as 'floor' | 'sequential',
                              })
                            }
                            className="w-full px-2 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-semibold text-tx"
                          >
                            <option value="floor">101, 201...</option>
                            <option value="sequential">1, 2, 3...</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Chỗ / phòng</label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={blk.capacityPerRoom}
                            onChange={e => {
                              const cap = Math.max(1, Math.min(50, Number(e.target.value) || 1));
                              updateBlock(blk.id, {
                                capacityPerRoom: cap,
                                bunkBedsPerRoom: Math.ceil(cap / 2),
                              });
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Giường tầng</label>
                          <input
                            type="number"
                            min={0}
                            max={30}
                            value={blk.bunkBedsPerRoom}
                            onChange={e =>
                              updateBlock(blk.id, {
                                bunkBedsPerRoom: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Điều hòa / P</label>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            value={blk.acPerRoom}
                            onChange={e =>
                              updateBlock(blk.id, { acPerRoom: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">Quạt / P</label>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            value={blk.fansPerRoom}
                            onChange={e =>
                              updateBlock(blk.id, { fansPerRoom: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-bold text-tx"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-2xl bg-page border border-bdr2 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-pri/15 text-pri2 font-mono text-xs font-extrabold">
                        {code || generateZoneCode(name)}
                      </span>
                      <h3 className="text-base font-extrabold text-tx">{name}</h3>
                    </div>
                    {address && <p className="text-xs text-mu mt-1">{address}</p>}
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-surf border border-bdr text-xs font-bold text-lnk">
                    3D: {previewStats.maxFloor > 1 ? `Tự động ${previewStats.maxFloor} tầng + Cắt lớp tầng` : 'Tự động dạng dãy'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  <div className="rounded-xl bg-surf border border-bdr p-3">
                    <p className="text-[11px] text-mu font-semibold">Phòng ở</p>
                    <p className="text-lg font-extrabold text-tx font-tabular">{previewStats.accRooms} phòng</p>
                  </div>
                  <div className="rounded-xl bg-surf border border-bdr p-3">
                    <p className="text-[11px] text-mu font-semibold">Tổng sức chứa</p>
                    <p className="text-lg font-extrabold text-ok font-tabular">{previewStats.totalBeds.toLocaleString('vi-VN')} chỗ</p>
                  </div>
                  <div className="rounded-xl bg-surf border border-bdr p-3">
                    <p className="text-[11px] text-mu font-semibold">Bộ giường tầng</p>
                    <p className="text-lg font-extrabold text-lnk font-tabular">{previewStats.totalBunks.toLocaleString('vi-VN')} bộ</p>
                  </div>
                  <div className="rounded-xl bg-surf border border-bdr p-3">
                    <p className="text-[11px] text-mu font-semibold">Điều hòa &amp; Chức năng</p>
                    <p className="text-lg font-extrabold text-tx font-tabular">
                      {previewStats.totalAc} ĐH · {previewStats.funcRooms} CN
                    </p>
                  </div>
                </div>
              </div>

              {/* Room Sample Preview */}
              <div className="rounded-xl border border-bdr bg-surf overflow-hidden">
                <div className="px-4 py-2.5 bg-side border-b border-bdr flex items-center justify-between text-xs">
                  <span className="font-bold text-tx inline-flex items-center gap-1.5">
                    <Layers size={14} className="text-lnk" />
                    Xem trước danh sách phòng sẽ tự động tạo ({previewRooms.length} mục)
                  </span>
                  <span className="text-mu">Kèm tự động sinh giường trong bảng beds</span>
                </div>
                <div className="max-h-56 overflow-y-auto divide-y divide-bdr text-xs">
                  {previewRooms.slice(0, 30).map((r, i) => (
                    <div key={`${r.day}-${r.phong_khu_vuc}-${i}`} className="px-4 py-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-tx">{r.day}</span>
                        <span className="text-mu">·</span>
                        <span className="font-semibold text-lnk truncate">{r.phong_khu_vuc}</span>
                        {r.floor_number > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-page border border-bdr text-[10px] font-bold text-mu">
                            Tầng {r.floor_number}
                          </span>
                        )}
                      </div>
                      <span className="text-mu font-tabular shrink-0">
                        {r.room_type === 'functional'
                          ? 'Khu chức năng'
                          : `${r.suc_chua} chỗ · ${r.so_bo_giuong} giường tầng · ${r.dieu_hoa} ĐH`}
                      </span>
                    </div>
                  ))}
                  {previewRooms.length > 30 && (
                    <div className="px-4 py-2 text-center text-mu italic">
                      ... và {previewRooms.length - 30} phòng nữa sẽ được tạo hàng loạt
                    </div>
                  )}
                </div>
              </div>

              {provisioning && progress && (
                <div className="rounded-xl bg-bdg/40 border border-pri2/35 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-tx">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 size={14} className="animate-spin text-pri2" />
                      {progress.message}
                    </span>
                    <span className="font-mono text-pri2">{pct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-page overflow-hidden">
                    <div
                      className="h-full bg-pri transition-all duration-200"
                      style={{ width: `${Math.max(8, pct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {!result && (
          <div className="px-5 py-3.5 bg-side border-t border-bdr flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-mu hidden sm:flex items-center gap-2">
              <BedDouble size={14} className="text-ok" />
              <span>
                Dự kiến: <strong className="text-tx">{previewStats.accRooms} phòng</strong> ·{' '}
                <strong className="text-ok">{previewStats.totalBeds.toLocaleString('vi-VN')} chỗ</strong>
              </span>
            </div>

            <div className="flex items-center gap-2 ml-auto">
              {step > 1 && (
                <button
                  type="button"
                  disabled={provisioning}
                  onClick={() => setStep(prev => (prev === 3 ? 2 : 1))}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer disabled:opacity-40"
                >
                  <ArrowLeft size={14} />
                  <span>Quay lại</span>
                </button>
              )}

              {step < 3 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (step === 1 && (!name.trim() || duplicateName)) {
                      toast.error(duplicateName ? 'Tên khu KTX bị trùng.' : 'Vui lòng nhập tên khu KTX mới.');
                      return;
                    }
                    setStep(prev => (prev === 1 ? 2 : 3));
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer"
                >
                  <span>Tiếp tục</span>
                  <ArrowRight size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={provisioning}
                  onClick={() => void handleProvision()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 shadow-sm"
                >
                  {provisioning ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  <span>{provisioning ? 'Đang khởi tạo...' : 'Khởi tạo khu KTX ngay'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
