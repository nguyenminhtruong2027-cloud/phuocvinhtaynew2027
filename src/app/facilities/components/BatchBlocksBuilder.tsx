'use client';

import React, { useMemo, useState } from 'react';
import {
  Copy,
  CopyPlus,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  UtensilsCrossed,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { FacilityItem } from '@/lib/facilityCapacity';
import {
  buildWizardRoomsPreview,
  extractTemplateBlocksFromFacilities,
  normalizeRoomMatchKey,
  type KtxLayoutStyle,
  type OnboardingBlockDraft,
  type RoomNumberingStyle,
} from '@/lib/ktxZones';

export interface TemplateCampusOption {
  name: string;
  code: string;
  dayCount: number;
  roomCount: number;
}

interface BatchBlocksBuilderProps {
  ktxName: string;
  layoutStyle: KtxLayoutStyle;
  blocks: OnboardingBlockDraft[];
  onChange: (next: OnboardingBlockDraft[]) => void;
  /** Optional list of existing campuses + facilities to clone structure templates from */
  templateCampuses?: TemplateCampusOption[];
  allFacilities?: FacilityItem[];
  /** Optional set of normalized `${day}||${room}` keys already present in target zone (Expand mode) */
  existingRoomKeys?: Set<string>;
}

export function createSmartBlockDraft(
  index: number,
  style: KtxLayoutStyle,
  overrides?: Partial<OnboardingBlockDraft>
): OnboardingBlockDraft {
  const isMultistory = style === 'multistory';
  const letter = String.fromCharCode(65 + ((Math.max(1, index) - 1) % 26));
  return {
    id: `blk-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    name: isMultistory ? `Tòa ${letter}` : `Dãy ${index}`,
    kind: 'accommodation',
    floors: isMultistory ? 3 : 1,
    roomsPerFloor: isMultistory ? 8 : 14,
    numberingStyle: isMultistory ? 'floor' : 'sequential',
    roomPrefix: 'Phòng ',
    startNumber: 1,
    startFloor: 1,
    capacityPerRoom: isMultistory ? 8 : 20,
    bunkBedsPerRoom: isMultistory ? 4 : 10,
    acPerRoom: isMultistory ? 1 : 2,
    fansPerRoom: 2,
    socketsPerRoom: 4,
    lightsPerRoom: 2,
    lockersPerRoom: isMultistory ? 8 : 0,
    ...overrides,
  };
}

function suggestNextBlockName(currentName: string, existingNames: string[]): string {
  const existingLower = new Set(existingNames.map(n => n.trim().toLowerCase()));
  const numMatch = currentName.trim().match(/^(.*?)(\d+)$/);
  if (numMatch) {
    const prefix = numMatch[1];
    let n = Number(numMatch[2]) + 1;
    while (existingLower.has(`${prefix}${n}`.trim().toLowerCase()) && n < 200) {
      n++;
    }
    return `${prefix}${n}`;
  }
  const letterMatch = currentName.trim().match(/^(.*?)([A-Z])$/);
  if (letterMatch) {
    const prefix = letterMatch[1];
    let code = letterMatch[2].charCodeAt(0) + 1;
    while (code <= 90 && existingLower.has(`${prefix}${String.fromCharCode(code)}`.trim().toLowerCase())) {
      code++;
    }
    if (code <= 90) return `${prefix}${String.fromCharCode(code)}`;
  }
  return `${currentName.trim()} (Bản sao)`;
}

export default function BatchBlocksBuilder({
  ktxName,
  layoutStyle,
  blocks,
  onChange,
  templateCampuses = [],
  allFacilities = [],
  existingRoomKeys,
}: BatchBlocksBuilderProps) {
  // Quick Bulk-Generate N Blocks toolbar state
  const [bulkOpen, setBulkOpen] = useState(true);
  const [bulkPrefix, setBulkPrefix] = useState(layoutStyle === 'multistory' ? 'Tòa' : 'Dãy');
  const [bulkNaming, setBulkNaming] = useState<'number' | 'letter'>(
    layoutStyle === 'multistory' ? 'letter' : 'number'
  );
  const [bulkStart, setBulkStart] = useState(1);
  const [bulkCount, setBulkCount] = useState(4);
  const [bulkFloors, setBulkFloors] = useState(layoutStyle === 'multistory' ? 3 : 1);
  const [bulkRoomsPerFloor, setBulkRoomsPerFloor] = useState(layoutStyle === 'multistory' ? 8 : 10);
  const [bulkNumbering, setBulkNumbering] = useState<RoomNumberingStyle>(
    layoutStyle === 'multistory' ? 'floor' : 'sequential'
  );
  const [bulkRoomPrefix, setBulkRoomPrefix] = useState('Phòng ');
  const [bulkRoomStart, setBulkRoomStart] = useState(1);
  const [bulkCapacity, setBulkCapacity] = useState(layoutStyle === 'multistory' ? 8 : 20);
  const [bulkAc, setBulkAc] = useState(layoutStyle === 'multistory' ? 1 : 2);

  // Clone template selector
  const [selectedTemplateKtx, setSelectedTemplateKtx] = useState<string>(
    templateCampuses[0]?.name || ''
  );

  const validTemplateOptions = useMemo(
    () => templateCampuses.filter(t => t.roomCount > 0),
    [templateCampuses]
  );

  const handleBulkGenerate = (mode: 'append' | 'replace') => {
    const cleanPrefix = bulkPrefix.trim() || (bulkNaming === 'letter' ? 'Tòa' : 'Dãy');
    const count = Math.max(1, Math.min(20, Math.floor(bulkCount || 1)));
    const floors = Math.max(1, Math.min(15, Math.floor(bulkFloors || 1)));
    const roomsPerFloor = Math.max(1, Math.min(60, Math.floor(bulkRoomsPerFloor || 1)));
    const cap = Math.max(1, Math.min(50, Math.floor(bulkCapacity || 8)));
    const startIdx = Math.max(1, Math.min(99, Math.floor(bulkStart || 1)));

    const generated: OnboardingBlockDraft[] = [];
    for (let i = 0; i < count; i++) {
      const seqNum = startIdx + i;
      const suffix =
        bulkNaming === 'letter'
          ? String.fromCharCode(65 + ((seqNum - 1) % 26)) +
            (seqNum > 26 ? String(Math.floor((seqNum - 1) / 26) + 1) : '')
          : String(seqNum);
      generated.push({
        id: `bulk-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        name: `${cleanPrefix} ${suffix}`,
        kind: 'accommodation',
        floors,
        roomsPerFloor,
        numberingStyle: bulkNumbering,
        roomPrefix: bulkRoomPrefix,
        startNumber: Math.max(1, Math.floor(bulkRoomStart || 1)),
        startFloor: 1,
        capacityPerRoom: cap,
        bunkBedsPerRoom: Math.ceil(cap / 2),
        acPerRoom: Math.max(0, Math.floor(bulkAc || 0)),
        fansPerRoom: 2,
        socketsPerRoom: 4,
        lightsPerRoom: 2,
        lockersPerRoom: floors > 1 ? cap : 0,
      });
    }

    const totalRoomsAdded = count * floors * roomsPerFloor;
    if (mode === 'replace') {
      onChange(generated);
      toast.success(`Đã tạo nhanh ${count} dãy (${totalRoomsAdded} phòng).`);
    } else {
      onChange([...blocks, ...generated]);
      toast.success(`Đã thêm nhanh ${count} dãy (${totalRoomsAdded} phòng) vào danh sách.`);
    }
  };

  const handleCloneTemplate = () => {
    const sourceName = selectedTemplateKtx || validTemplateOptions[0]?.name;
    if (!sourceName) {
      toast.error('Chưa có khu KTX mẫu có dữ liệu phòng để nhân bản.');
      return;
    }
    const cloned = extractTemplateBlocksFromFacilities(sourceName, allFacilities);
    if (cloned.length === 0) {
      toast.error(`Khu "${sourceName}" hiện chưa có cấu trúc phòng để nhân bản.`);
      return;
    }
    onChange(cloned);
    toast.success(`Đã nhân bản cấu trúc ${cloned.length} dãy từ ${sourceName}. Bạn có thể chỉnh sửa tự do.`);
  };

  const updateBlock = (id: string, patch: Partial<OnboardingBlockDraft>) => {
    onChange(blocks.map(b => (b.id === id ? { ...b, ...patch } : b)));
  };

  const duplicateBlock = (blk: OnboardingBlockDraft) => {
    const nextName = suggestNextBlockName(
      blk.name,
      blocks.map(b => b.name)
    );
    const copy: OnboardingBlockDraft = {
      ...blk,
      id: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: nextName,
    };
    const idx = blocks.findIndex(b => b.id === blk.id);
    const next = [...blocks];
    next.splice(idx + 1, 0, copy);
    onChange(next);
  };

  const addSingleBlock = (kind: 'accommodation' | 'functional') => {
    if (kind === 'functional') {
      onChange([
        ...blocks,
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
    const nextIdx = blocks.filter(b => b.kind === 'accommodation').length + 1;
    onChange([...blocks, createSmartBlockDraft(nextIdx, layoutStyle)]);
  };

  const removeBlock = (id: string) => {
    onChange(blocks.filter(b => b.id !== id));
  };

  // Precompute per-block room preview + collision info
  const blockPreviews = useMemo(() => {
    const map = new Map<
      string,
      {
        totalRooms: number;
        newRooms: number;
        existingRooms: number;
        totalBeds: number;
        sampleLabels: string[];
      }
    >();

    blocks.forEach(blk => {
      const rooms = buildWizardRoomsPreview(ktxName || 'KTX', [blk]);
      let newRooms = 0;
      let existingRooms = 0;
      let totalBeds = 0;
      rooms.forEach(r => {
        const key = normalizeRoomMatchKey(r.day, r.phong_khu_vuc);
        const isExisting = existingRoomKeys ? existingRoomKeys.has(key) : false;
        if (isExisting) {
          existingRooms++;
        } else {
          newRooms++;
          totalBeds += r.suc_chua;
        }
      });
      map.set(blk.id, {
        totalRooms: rooms.length,
        newRooms,
        existingRooms,
        totalBeds,
        sampleLabels: rooms.map(r => r.phong_khu_vuc),
      });
    });
    return map;
  }, [blocks, ktxName, existingRoomKeys]);

  const bulkEstimatedRooms =
    Math.max(1, Math.min(20, bulkCount || 1)) *
    Math.max(1, Math.min(15, bulkFloors || 1)) *
    Math.max(1, Math.min(60, bulkRoomsPerFloor || 1));

  return (
    <div className="space-y-4">
      {/* Toolbar 1: Quick Bulk-Generate N Blocks & Clone Template */}
      <div className="rounded-xl bg-page border border-bdr2 overflow-hidden">
        <div className="px-4 py-2.5 bg-side border-b border-bdr flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setBulkOpen(v => !v)}
            className="inline-flex items-center gap-2 text-xs font-extrabold text-tx cursor-pointer"
          >
            <Wand2 size={14} className="text-pri2" />
            <span>Tạo nhanh N dãy &amp; dải phòng hàng loạt</span>
            <span className="text-[11px] font-medium text-mu">
              ({bulkOpen ? 'Thu gọn' : 'Mở rộng'})
            </span>
          </button>

          {validTemplateOptions.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Copy size={12} className="text-ic shrink-0" />
              <select
                value={selectedTemplateKtx || validTemplateOptions[0]?.name || ''}
                onChange={e => setSelectedTemplateKtx(e.target.value)}
                className="px-2 py-1 rounded-lg bg-surf border border-bdr2 text-[11.5px] font-semibold text-tx max-w-[200px]"
                aria-label="Chọn khu mẫu để nhân bản"
              >
                {validTemplateOptions.map(opt => (
                  <option key={opt.name} value={opt.name}>
                    Mẫu: [{opt.code}] {opt.name} ({opt.dayCount} dãy · {opt.roomCount}P)
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleCloneTemplate}
                className="px-2.5 py-1 rounded-lg bg-surf hover:bg-act border border-bdr2 text-[11.5px] font-bold text-lnk whitespace-nowrap cursor-pointer"
              >
                Nhân bản mẫu
              </button>
            </div>
          )}
        </div>

        {bulkOpen && (
          <div className="p-3.5 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Tiền tố dãy</label>
                <input
                  type="text"
                  value={bulkPrefix}
                  onChange={e => setBulkPrefix(e.target.value)}
                  placeholder="Dãy / Tòa / Khu"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-bold text-tx"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Đặt tên dãy</label>
                <select
                  value={bulkNaming}
                  onChange={e => setBulkNaming(e.target.value as 'number' | 'letter')}
                  className="w-full px-2 py-1.5 rounded-lg bg-surf border border-bdr2 font-semibold text-tx"
                >
                  <option value="number">Số (1, 2, 3...)</option>
                  <option value="letter">Chữ (A, B, C...)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">
                  Bắt đầu từ
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={bulkStart}
                  onChange={e => setBulkStart(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-tx"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">
                  Số lượng dãy (1–20)
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={bulkCount}
                  onChange={e => setBulkCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-pri2"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Số tầng / dãy</label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={bulkFloors}
                  onChange={e => {
                    const fl = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                    setBulkFloors(fl);
                    if (fl > 1) setBulkNumbering('floor');
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-tx"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Phòng / tầng</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={bulkRoomsPerFloor}
                  onChange={e =>
                    setBulkRoomsPerFloor(Math.max(1, Math.min(60, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-tx"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Kiểu số phòng</label>
                <select
                  value={bulkNumbering}
                  onChange={e => setBulkNumbering(e.target.value as RoomNumberingStyle)}
                  className="w-full px-2 py-1.5 rounded-lg bg-surf border border-bdr2 font-semibold text-tx"
                >
                  <option value="sequential">Liên tiếp (1, 2, 3...)</option>
                  <option value="floor">Theo tầng (101, 201...)</option>
                  <option value="odd">Số lẻ (1, 3, 5...)</option>
                  <option value="even">Số chẵn (2, 4, 6...)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Tiền tố phòng</label>
                <select
                  value={bulkRoomPrefix}
                  onChange={e => setBulkRoomPrefix(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg bg-surf border border-bdr2 font-semibold text-tx"
                >
                  <option value="Phòng ">Phòng (Phòng 1)</option>
                  <option value="P.">P. (P.101)</option>
                  <option value="P">P (P101)</option>
                  <option value="">Chỉ số (101)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Số phòng đầu</label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={bulkRoomStart}
                  onChange={e =>
                    setBulkRoomStart(Math.max(1, Math.min(999, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-tx"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Chỗ / phòng</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={bulkCapacity}
                  onChange={e =>
                    setBulkCapacity(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-tx"
                />
              </div>
              <div>
                <label className="block text-[10.5px] font-semibold text-mu mb-1">Điều hòa / P</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={bulkAc}
                  onChange={e => setBulkAc(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 font-mono tabular-nums font-bold text-tx"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-bdr flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-mu font-mono tabular-nums">
                Sẽ sinh:{' '}
                <strong className="text-tx">{bulkCount} dãy</strong> ·{' '}
                <strong className="text-tx">{bulkEstimatedRooms} phòng</strong> ·{' '}
                <strong className="text-ok">
                  {(bulkEstimatedRooms * bulkCapacity).toLocaleString('vi-VN')} chỗ
                </strong>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleBulkGenerate('replace')}
                  className="px-3 py-1.5 rounded-lg bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
                >
                  Thay thế bằng {bulkCount} dãy này
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkGenerate('append')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer"
                >
                  <Sparkles size={13} />
                  <span>Thêm {bulkCount} dãy vào danh sách</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Section Header + Manual Add Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Layers size={14} className="text-lnk" />
          <span className="font-extrabold text-tx">
            Danh sách cấu trúc dãy ({blocks.length} mục)
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => addSingleBlock('accommodation')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
          >
            <Plus size={13} />
            <span>Thêm 1 dãy lẻ</span>
          </button>
          <button
            type="button"
            onClick={() => addSingleBlock('functional')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surf hover:bg-act border border-bdr2 text-xs font-bold text-tx cursor-pointer"
          >
            <UtensilsCrossed size={13} className="text-wn" />
            <span>Thêm khu chức năng</span>
          </button>
        </div>
      </div>

      {/* Block Rows */}
      {blocks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-bdr2 bg-page p-6 text-center space-y-2">
          <p className="text-xs font-bold text-tx">Chưa có dãy hoặc tòa nhà nào trong danh sách</p>
          <p className="text-[11.5px] text-mu">
            Dùng thanh <strong>Tạo nhanh N dãy</strong> ở trên hoặc bấm nút bên dưới để thêm dãy đầu tiên.
          </p>
          <div className="pt-1 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => addSingleBlock('accommodation')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-pri hover:bg-pri2 text-white text-xs font-bold cursor-pointer"
            >
              <Plus size={13} />
              <span>Thêm Dãy 1</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {blocks.map((blk, idx) => {
            const pv = blockPreviews.get(blk.id);
            const showFloorStart = blk.numberingStyle === 'floor' || blk.floors > 1;
            const sample = pv?.sampleLabels || [];
            const previewText =
              sample.length <= 6
                ? sample.join(' · ')
                : `${sample.slice(0, 4).join(' · ')} · ... · ${sample[sample.length - 1]}`;

            return (
              <div
                key={blk.id}
                className="rounded-xl bg-page border border-bdr2 p-3.5 space-y-3"
              >
                {/* Block Row Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-bdr">
                  <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                    <span className="w-6 h-6 rounded-lg bg-surf border border-bdr text-[11px] font-mono tabular-nums font-extrabold text-lnk flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <input
                      type="text"
                      value={blk.name}
                      onChange={e => updateBlock(blk.id, { name: e.target.value })}
                      placeholder="Tên dãy / tòa (VD: Dãy 1, Tòa A...)"
                      className="px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs sm:text-sm font-bold text-tx flex-1 max-w-xs"
                    />
                    <span
                      className={`text-[11px] font-bold ${
                        blk.kind === 'functional' ? 'text-wn' : 'text-mu'
                      }`}
                    >
                      {blk.kind === 'functional' ? 'Khu chức năng' : 'Phòng lưu trú'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => duplicateBlock(blk)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-mu hover:text-tx hover:bg-act cursor-pointer"
                      title="Nhân bản dãy này thành dãy kế tiếp"
                    >
                      <CopyPlus size={13} />
                      <span className="hidden sm:inline">Nhân bản</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeBlock(blk.id)}
                      className="p-1.5 rounded-lg text-mu hover:text-dgr hover:bg-dgrbg/40 cursor-pointer"
                      title="Xóa khối này"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {blk.kind === 'functional' ? (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-semibold text-mu">
                      Danh sách phòng / khu chức năng (ngăn cách bằng dấu phẩy)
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
                  <div className="space-y-2.5">
                    {/* Row 1: Floor & Room Numbering Range */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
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
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Phòng / tầng
                        </label>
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
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Kiểu số phòng
                        </label>
                        <select
                          value={blk.numberingStyle}
                          onChange={e =>
                            updateBlock(blk.id, {
                              numberingStyle: e.target.value as RoomNumberingStyle,
                            })
                          }
                          className="w-full px-2 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-semibold text-tx"
                        >
                          <option value="sequential">Liên tiếp (1,2,3)</option>
                          <option value="floor">Theo tầng (101,201)</option>
                          <option value="odd">Số lẻ (1,3,5)</option>
                          <option value="even">Số chẵn (2,4,6)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Tiền tố phòng
                        </label>
                        <input
                          type="text"
                          value={blk.roomPrefix !== undefined ? blk.roomPrefix : 'Phòng '}
                          onChange={e => updateBlock(blk.id, { roomPrefix: e.target.value })}
                          placeholder="Phòng / P. / trống"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-semibold text-tx"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          {blk.numberingStyle === 'floor' ? 'STT đầu mỗi tầng' : 'Số phòng bắt đầu'}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={999}
                          value={blk.startNumber ?? 1}
                          onChange={e =>
                            updateBlock(blk.id, {
                              startNumber: Math.max(1, Math.min(999, Number(e.target.value) || 1)),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                      {showFloorStart ? (
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">
                            Tầng bắt đầu
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={20}
                            value={blk.startFloor ?? 1}
                            onChange={e =>
                              updateBlock(blk.id, {
                                startFloor: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">
                            Chỗ / phòng
                          </label>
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
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-ok"
                          />
                        </div>
                      )}
                    </div>

                    {/* Row 2: Capacity & Equipment */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                      {showFloorStart && (
                        <div>
                          <label className="block text-[10.5px] font-semibold text-mu mb-1">
                            Chỗ / phòng
                          </label>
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
                            className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-ok"
                          />
                        </div>
                      )}
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Giường tầng / P
                        </label>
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
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Điều hòa / P
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={10}
                          value={blk.acPerRoom}
                          onChange={e =>
                            updateBlock(blk.id, { acPerRoom: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Quạt / P
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={blk.fansPerRoom}
                          onChange={e =>
                            updateBlock(blk.id, {
                              fansPerRoom: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-semibold text-mu mb-1">
                          Ổ cắm điện / P
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={blk.socketsPerRoom}
                          onChange={e =>
                            updateBlock(blk.id, {
                              socketsPerRoom: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-surf border border-bdr2 text-xs font-mono tabular-nums font-bold text-tx"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Inline Live Room Preview Strip (Zero-Pill Clean Text) */}
                {pv && (
                  <div className="pt-2 border-t border-bdr flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-mu truncate max-w-full">
                      Xem trước: <span className="font-mono text-tx">{previewText || '—'}</span>
                    </span>
                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                      <span className="font-bold text-ok">{pv.newRooms} phòng mới</span>
                      {existingRoomKeys && pv.existingRooms > 0 && (
                        <>
                          <span className="text-mu">·</span>
                          <span className="font-semibold text-wn">
                            {pv.existingRooms} đã tồn tại (bỏ qua)
                          </span>
                        </>
                      )}
                      {blk.kind === 'accommodation' && (
                        <>
                          <span className="text-mu">·</span>
                          <span className="text-mu">{pv.totalBeds.toLocaleString('vi-VN')} chỗ</span>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
