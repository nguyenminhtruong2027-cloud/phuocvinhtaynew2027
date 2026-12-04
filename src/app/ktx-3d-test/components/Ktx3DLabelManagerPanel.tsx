'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpDown,
  ArrowUpToLine,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  DoorOpen,
  GripVertical,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { CampusBuildingNode, CampusRoomNode } from '../types';
import type { BuildingRoomDirection } from '../scene/campusLayoutConfig';

export type LayoutStudioTab = 'positions' | 'campus_layout' | 'buildings' | 'rooms';

interface Ktx3DLabelManagerPanelProps {
  buildings: CampusBuildingNode[];
  initialTab?: LayoutStudioTab;
  initialBuildingKey?: string | null;
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>;
  hasCustomOrderForBuilding?: (ktx: string, day: string) => boolean;
  getBuildingDirection?: (ktx: string, day: string) => BuildingRoomDirection;
  onToggleBuildingDirection?: (ktx: string, day: string) => void;
  campusLayoutNode?: React.ReactNode;
  isLight: boolean;
  hudCard: string;
  hudMuted: string;
  hudSubtleBtn: string;
  labelSaving: boolean;
  roomStatusBusy: boolean;
  orderSaving?: boolean;
  onSaveBuildingName: (ktx: string, day: string, name: string) => Promise<void>;
  onSaveRoomName: (room: CampusRoomNode, name: string) => Promise<void>;
  onChangeRoomGender: (room: CampusRoomNode, gender: 'male' | 'female' | 'auto') => Promise<void>;
  onReorderBuildingRooms?: (ktx: string, day: string, orderedRoomNames: string[]) => Promise<void>;
  onMoveFunctionalFirst?: (building: CampusBuildingNode) => Promise<void>;
  onResetBuildingOrder?: (ktx: string, day: string) => Promise<void>;
  onFocusBuilding: (building: CampusBuildingNode) => void;
  onClose: () => void;
}

export default function Ktx3DLabelManagerPanel({
  buildings,
  initialTab = 'positions',
  initialBuildingKey = null,
  roomGenderMap,
  hasCustomOrderForBuilding,
  getBuildingDirection,
  onToggleBuildingDirection,
  campusLayoutNode,
  isLight,
  hudCard,
  hudMuted,
  hudSubtleBtn,
  labelSaving,
  roomStatusBusy,
  orderSaving = false,
  onSaveBuildingName,
  onSaveRoomName,
  onChangeRoomGender,
  onReorderBuildingRooms,
  onMoveFunctionalFirst,
  onResetBuildingOrder,
  onFocusBuilding,
  onClose,
}: Ktx3DLabelManagerPanelProps) {
  const [activeTab, setActiveTab] = useState<LayoutStudioTab>(initialTab);
  const [selectedBuildingKey, setSelectedBuildingKey] = useState<string>(
    initialBuildingKey || buildings[0]?.key || ''
  );
  const [buildingDrafts, setBuildingDrafts] = useState<Record<string, string>>({});
  const [roomDrafts, setRoomDrafts] = useState<Record<string, string>>({});
  const [dragRoomKey, setDragRoomKey] = useState<string | null>(null);
  const [dragOverRoomKey, setDragOverRoomKey] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedBuildingKey || !buildings.some(b => b.key === selectedBuildingKey)) {
      setSelectedBuildingKey(initialBuildingKey || buildings[0]?.key || '');
    }
  }, [buildings, initialBuildingKey, selectedBuildingKey]);

  useEffect(() => {
    const nextB: Record<string, string> = {};
    const nextR: Record<string, string> = {};
    buildings.forEach(b => {
      nextB[b.key] = b.customName || '';
      b.rooms.forEach(r => {
        nextR[r.key] = r.customName || '';
      });
    });
    setBuildingDrafts(nextB);
    setRoomDrafts(nextR);
  }, [buildings]);

  const activeBuilding = useMemo(
    () => buildings.find(b => b.key === selectedBuildingKey) || buildings[0] || null,
    [buildings, selectedBuildingKey]
  );

  const activeDirection: BuildingRoomDirection = activeBuilding
    ? getBuildingDirection?.(activeBuilding.ktx, activeBuilding.day) || 'east_to_west'
    : 'east_to_west';

  const inputCls = isLight
    ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
    : 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-400';

  const rowBgCls = isLight
    ? 'bg-slate-50/90 border-slate-200'
    : 'bg-slate-900/80 border-slate-800';

  const moveRoomToIndex = (building: CampusBuildingNode, fromIdx: number, toIdx: number) => {
    if (!onReorderBuildingRooms) return;
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= building.rooms.length) return;
    const nextNames = building.rooms.map(r => r.roomRaw);
    const [moved] = nextNames.splice(fromIdx, 1);
    nextNames.splice(toIdx, 0, moved);
    void onReorderBuildingRooms(building.ktx, building.day, nextNames);
  };

  return (
    <div
      className={`rounded-2xl border p-3.5 text-xs space-y-3 max-w-2xl w-full shadow-2xl ${hudCard}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <SlidersHorizontal size={14} className="text-blue-500 shrink-0" />
          <div className="min-w-0">
            <h2 className="font-bold text-xs sm:text-sm truncate">
              Chỉnh bố cục 3D · Vị trí phòng, Xoay Dãy &amp; Đặt tên
            </h2>
            <p className={`text-[11px] ${hudMuted}`}>
              Đồng bộ tức thì giữa Bản đồ 3D &amp; Cơ sở vật chất (phòng chức năng mặc định ở đầu dãy)
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`p-1 rounded-lg ${hudMuted} hover:text-blue-500 shrink-0 cursor-pointer`}
          aria-label="Đóng bảng chỉnh bố cục"
        >
          <X size={14} />
        </button>
      </div>

      {/* Mode Tabs */}
      <div
        className={`grid gap-1 rounded-xl border p-1 ${
          campusLayoutNode ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
        } ${isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-900 border-slate-800'}`}
      >
        <button
          type="button"
          onClick={() => setActiveTab('positions')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg font-bold transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'positions'
              ? 'bg-emerald-600 text-white'
              : `${hudMuted} hover:text-emerald-500`
          }`}
        >
          <ArrowUpDown size={13} />
          <span>Thứ tự &amp; Chiều</span>
        </button>
        {campusLayoutNode && (
          <button
            type="button"
            onClick={() => setActiveTab('campus_layout')}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg font-bold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'campus_layout'
                ? 'bg-indigo-600 text-white'
                : `${hudMuted} hover:text-indigo-400`
            }`}
          >
            <Compass size={13} />
            <span>Dãy &amp; Nhà ăn</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('buildings')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg font-bold transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'buildings'
              ? 'bg-amber-600 text-white'
              : `${hudMuted} hover:text-amber-500`
          }`}
        >
          <Building2 size={13} />
          <span>Tên Dãy ({buildings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('rooms')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg font-bold transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'rooms'
              ? 'bg-blue-600 text-white'
              : `${hudMuted} hover:text-blue-500`
          }`}
        >
          <DoorOpen size={13} />
          <span>Tên &amp; Nam/Nữ</span>
        </button>
      </div>

      {/* Tab 1: Drag-and-Drop Room Positions & Direction Flip */}
      {activeTab === 'positions' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {buildings.map(bld => (
                <button
                  key={bld.key}
                  type="button"
                  onClick={() => {
                    setSelectedBuildingKey(bld.key);
                    onFocusBuilding(bld);
                  }}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                    activeBuilding?.key === bld.key
                      ? 'bg-emerald-600 border-emerald-500 text-white'
                      : hudSubtleBtn
                  }`}
                >
                  {bld.day}
                </button>
              ))}
            </div>

            {activeBuilding && activeBuilding.hasWriteAccess && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {onToggleBuildingDirection && (
                  <button
                    type="button"
                    onClick={() => onToggleBuildingDirection(activeBuilding.ktx, activeBuilding.day)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                      activeDirection === 'west_to_east'
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : hudSubtleBtn
                    }`}
                    title="Đảo chiều đầu dãy (hướng ra đường trục chính ↔ hướng ngược lại)"
                  >
                    <ArrowLeftRight size={12} />
                    <span>
                      {activeDirection === 'west_to_east' ? 'Chiều: Đảo ngược' : 'Đảo chiều dãy'}
                    </span>
                  </button>
                )}
                {activeBuilding.rooms.some(r => r.roomType === 'functional') && onMoveFunctionalFirst && (
                  <button
                    type="button"
                    disabled={orderSaving}
                    onClick={() => void onMoveFunctionalFirst(activeBuilding)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold disabled:opacity-50 cursor-pointer"
                    title="Đưa tất cả Phòng chức năng trong dãy này lên đầu dãy (#1)"
                  >
                    <ArrowUpToLine size={12} />
                    <span>CN lên đầu</span>
                  </button>
                )}
                {hasCustomOrderForBuilding?.(activeBuilding.ktx, activeBuilding.day) && onResetBuildingOrder && (
                  <button
                    type="button"
                    disabled={orderSaving}
                    onClick={() => void onResetBuildingOrder(activeBuilding.ktx, activeBuilding.day)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold disabled:opacity-50 cursor-pointer ${hudSubtleBtn}`}
                    title="Khôi phục thứ tự mặc định (Phòng CN đầu dãy → Phòng 1, 2, 3...)"
                  >
                    <RotateCcw size={11} />
                    <span>Mặc định</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <p className={`text-[11px] ${hudMuted}`}>
            Kéo thả từng phòng hoặc bấm mũi tên để sắp xếp vị trí trên dãy 3D. Ô <strong>#1</strong> là đầu dãy ({activeDirection === 'west_to_east' ? 'đang đảo sang đầu phía Tây' : 'đầu phía Đông gần trục chính'}).
          </p>

          {activeBuilding && (
            <div className="space-y-1 max-h-72 overflow-y-auto pr-1 scrollbar-thin">
              {activeBuilding.rooms.map((room, rIdx) => {
                const isFirst = rIdx === 0;
                const isLast = rIdx === activeBuilding.rooms.length - 1;
                const canDrag = activeBuilding.hasWriteAccess && Boolean(onReorderBuildingRooms);
                const isDropTarget = dragOverRoomKey === room.key && dragRoomKey !== room.key;

                return (
                  <div
                    key={room.key}
                    draggable={canDrag}
                    onDragStart={e => {
                      if (!canDrag) return;
                      setDragRoomKey(room.key);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(rIdx));
                    }}
                    onDragOver={e => {
                      if (!canDrag || !dragRoomKey || dragRoomKey === room.key) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverRoomKey !== room.key) setDragOverRoomKey(room.key);
                    }}
                    onDragLeave={() => {
                      if (dragOverRoomKey === room.key) setDragOverRoomKey(null);
                    }}
                    onDrop={e => {
                      e.preventDefault();
                      const fromIdx = activeBuilding.rooms.findIndex(r => r.key === dragRoomKey);
                      setDragRoomKey(null);
                      setDragOverRoomKey(null);
                      if (fromIdx !== -1 && fromIdx !== rIdx) {
                        moveRoomToIndex(activeBuilding, fromIdx, rIdx);
                      }
                    }}
                    onDragEnd={() => {
                      setDragRoomKey(null);
                      setDragOverRoomKey(null);
                    }}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 transition-colors ${
                      isDropTarget
                        ? 'border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/50'
                        : dragRoomKey === room.key
                          ? 'opacity-45 border-blue-500/50'
                          : rowBgCls
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {canDrag && (
                        <span
                          className={`cursor-grab active:cursor-grabbing ${hudMuted}`}
                          title="Kéo thả để di dời vị trí"
                        >
                          <GripVertical size={13} />
                        </span>
                      )}
                      <span className="font-tabular text-[11px] font-bold w-6 text-center text-emerald-500 shrink-0">
                        #{rIdx + 1}
                      </span>
                      <span className="font-bold truncate">{room.roomRaw}</span>
                      {room.roomType === 'functional' ? (
                        <span className="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-violet-500/20 border-violet-500/40 text-violet-300 shrink-0">
                          Chức năng
                        </span>
                      ) : (
                        <span className={`text-[10px] font-tabular shrink-0 ${hudMuted}`}>
                          {room.occupied}/{room.capacity} chỗ
                        </span>
                      )}
                      {!room.isVisible && (
                        <span className="text-[10px] text-amber-400 font-semibold shrink-0">
                          (Đang ẩn)
                        </span>
                      )}
                    </div>

                    {activeBuilding.hasWriteAccess && onReorderBuildingRooms && (
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={orderSaving || isFirst}
                          onClick={() => moveRoomToIndex(activeBuilding, rIdx, 0)}
                          title="Đưa lên đầu dãy (#1)"
                          className={`p-1 rounded-lg border transition-colors disabled:opacity-25 cursor-pointer ${
                            room.roomType === 'functional' && !isFirst
                              ? 'bg-violet-500/20 border-violet-500/40 text-violet-300 hover:bg-violet-500/35'
                              : hudSubtleBtn
                          }`}
                        >
                          <ArrowUpToLine size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={orderSaving || isFirst}
                          onClick={() => moveRoomToIndex(activeBuilding, rIdx, rIdx - 1)}
                          title="Dịch về đầu dãy 1 ô"
                          className={`p-1 rounded-lg border transition-colors disabled:opacity-25 cursor-pointer ${hudSubtleBtn}`}
                        >
                          <ChevronUp size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={orderSaving || isLast}
                          onClick={() => moveRoomToIndex(activeBuilding, rIdx, rIdx + 1)}
                          title="Dịch về cuối dãy 1 ô"
                          className={`p-1 rounded-lg border transition-colors disabled:opacity-25 cursor-pointer ${hudSubtleBtn}`}
                        >
                          <ChevronDown size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Free Move & Rotate Dãy nhà / Nhà ăn / Công trình (Admin) */}
      {activeTab === 'campus_layout' && campusLayoutNode && (
        <div>{campusLayoutNode}</div>
      )}

      {/* Tab 3: Rename Entire Building Rows */}
      {activeTab === 'buildings' && (
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1 scrollbar-thin">
          {buildings.length === 0 ? (
            <p className={`text-center py-4 ${hudMuted}`}>Chưa có dữ liệu dãy nhà</p>
          ) : (
            buildings.map(bld => {
              const draft = buildingDrafts[bld.key] ?? '';
              const isDirty = draft.trim() !== (bld.customName || '').trim();
              return (
                <div
                  key={bld.key}
                  className={`rounded-xl border p-2.5 space-y-1.5 ${rowBgCls}`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => onFocusBuilding(bld)}
                      className="font-bold text-left hover:text-blue-500 transition-colors cursor-pointer"
                      title="Bấm để xoay camera tới dãy này"
                    >
                      {bld.ktx} · {bld.day}
                    </button>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {bld.unitSummary && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-sky-400">
                          <Tag size={9} />
                          {bld.unitSummary}
                        </span>
                      )}
                      <span className={`font-tabular text-[10px] ${hudMuted}`}>
                        {bld.totalOccupied}/{bld.totalCapacity} chỗ
                      </span>
                    </div>
                  </div>

                  {bld.hasWriteAccess ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={48}
                        value={draft}
                        onChange={e =>
                          setBuildingDrafts(prev => ({ ...prev, [bld.key]: e.target.value }))
                        }
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void onSaveBuildingName(bld.ktx, bld.day, draft);
                          }
                        }}
                        placeholder="Nhập tên dãy hiển thị trên mái (VD: Nhà thầu Vincons, Khu Nữ...)"
                        className={`flex-1 min-w-0 rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500 ${inputCls}`}
                      />
                      <button
                        type="button"
                        disabled={labelSaving || !isDirty}
                        onClick={() => void onSaveBuildingName(bld.ktx, bld.day, draft)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold disabled:opacity-40 cursor-pointer shrink-0"
                      >
                        <Check size={12} />
                        <span>Lưu</span>
                      </button>
                      {bld.customName && (
                        <button
                          type="button"
                          disabled={labelSaving}
                          onClick={() => {
                            setBuildingDrafts(prev => ({ ...prev, [bld.key]: '' }));
                            void onSaveBuildingName(bld.ktx, bld.day, '');
                          }}
                          title="Xóa tên tùy chỉnh"
                          className={`p-1.5 rounded-lg border text-rose-400 hover:bg-rose-500/15 cursor-pointer shrink-0 ${hudSubtleBtn}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className={`text-[11px] italic ${hudMuted}`}>
                      {bld.customName ? `Tên hiện tại: ${bld.customName}` : 'Chỉ xem (ngoài phạm vi phụ trách)'}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab 4: Rename Individual Rooms & Toggle Male/Female Colors */}
      {activeTab === 'rooms' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {buildings.map(bld => (
              <button
                key={bld.key}
                type="button"
                onClick={() => setSelectedBuildingKey(bld.key)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                  activeBuilding?.key === bld.key
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : hudSubtleBtn
                }`}
              >
                {bld.day}
                {bld.customName ? ` · ${bld.customName.slice(0, 14)}` : ''}
              </button>
            ))}
          </div>

          {activeBuilding && (
            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1 scrollbar-thin">
              {activeBuilding.rooms.map((room, rIdx) => {
                const draft = roomDrafts[room.key] ?? '';
                const isDirty = draft.trim() !== (room.customName || '').trim();
                const genderOverride =
                  roomGenderMap[`${room.ktx}||${room.day}||${room.roomRaw}`] ||
                  roomGenderMap[`${room.ktx}||${room.day}||${room.roomNorm}`] ||
                  'auto';

                return (
                  <div
                    key={room.key}
                    className={`rounded-xl border p-2 space-y-1.5 ${rowBgCls}`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className={`font-tabular text-[10px] font-bold ${hudMuted}`}>
                          #{rIdx + 1}
                        </span>
                        <span className="font-bold">{room.roomLabel}</span>
                        {room.roomType === 'functional' ? (
                          <span className="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-violet-500/20 border-violet-500/40 text-violet-300">
                            Chức năng
                          </span>
                        ) : (
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              room.genderInfo.gender === 'female'
                                ? 'bg-pink-500/20 border-pink-500/40 text-pink-400'
                                : room.genderInfo.gender === 'male'
                                  ? 'bg-blue-500/20 border-blue-500/40 text-blue-400'
                                  : room.genderInfo.gender === 'mixed'
                                    ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                                    : 'bg-slate-500/20 border-slate-500/40 text-slate-400'
                            }`}
                          >
                            {room.genderInfo.gender === 'female'
                              ? '♀ Nữ'
                              : room.genderInfo.gender === 'male'
                                ? '♂ Nam'
                                : room.genderInfo.gender === 'mixed'
                                  ? '⚡ Hỗn hợp'
                                  : 'Trống'}
                          </span>
                        )}
                        <span className={`font-tabular text-[10px] ${hudMuted}`}>
                          {room.occupied}/{room.capacity}
                        </span>
                        {room.unitNames.length > 0 && (
                          <span className="text-[10px] font-semibold text-sky-400 truncate max-w-[180px]">
                            ĐV: {room.unitNames.join(', ')}
                          </span>
                        )}
                      </div>

                      {room.hasWriteAccess && room.roomType === 'accommodation' && (
                        <div className="inline-flex items-center gap-1 shrink-0">
                          {(
                            [
                              { id: 'male', label: '♂ Nam', cls: 'bg-blue-600 border-blue-500 text-white' },
                              { id: 'female', label: '♀ Nữ', cls: 'bg-pink-600 border-pink-500 text-white' },
                              { id: 'auto', label: 'Auto', cls: 'bg-slate-600 border-slate-500 text-white' },
                            ] as const
                          ).map(opt => (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={roomStatusBusy}
                              onClick={() => void onChangeRoomGender(room, opt.id)}
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                genderOverride === opt.id ? opt.cls : hudSubtleBtn
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {room.hasWriteAccess && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          maxLength={48}
                          value={draft}
                          onChange={e =>
                            setRoomDrafts(prev => ({ ...prev, [room.key]: e.target.value }))
                          }
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void onSaveRoomName(room, draft);
                            }
                          }}
                          placeholder={`Đặt tên hiển thị cho ${room.roomLabel} (VD: Đội Cốp pha, Tổ điện...)`}
                          className={`flex-1 min-w-0 rounded-lg border px-2 py-1 text-[11px] focus:outline-none focus:border-blue-500 ${inputCls}`}
                        />
                        <button
                          type="button"
                          disabled={labelSaving || !isDirty}
                          onClick={() => void onSaveRoomName(room, draft)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-bold disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          <Check size={11} />
                          <span>Lưu</span>
                        </button>
                        {room.customName && (
                          <button
                            type="button"
                            disabled={labelSaving}
                            onClick={() => {
                              setRoomDrafts(prev => ({ ...prev, [room.key]: '' }));
                              void onSaveRoomName(room, '');
                            }}
                            title="Xóa tên tùy chỉnh phòng"
                            className={`p-1 rounded-lg border text-rose-400 hover:bg-rose-500/15 cursor-pointer shrink-0 ${hudSubtleBtn}`}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
