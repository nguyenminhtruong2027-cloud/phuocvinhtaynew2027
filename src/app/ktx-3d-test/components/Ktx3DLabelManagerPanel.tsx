'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Check, DoorOpen, Pencil, Tag, Trash2, X } from 'lucide-react';
import type { CampusBuildingNode, CampusRoomNode } from '../types';

interface Ktx3DLabelManagerPanelProps {
  buildings: CampusBuildingNode[];
  initialTab?: 'buildings' | 'rooms';
  initialBuildingKey?: string | null;
  roomGenderMap: Record<string, 'male' | 'female' | 'auto'>;
  isLight: boolean;
  hudCard: string;
  hudMuted: string;
  hudSubtleBtn: string;
  labelSaving: boolean;
  roomStatusBusy: boolean;
  onSaveBuildingName: (ktx: string, day: string, name: string) => Promise<void>;
  onSaveRoomName: (room: CampusRoomNode, name: string) => Promise<void>;
  onChangeRoomGender: (room: CampusRoomNode, gender: 'male' | 'female' | 'auto') => Promise<void>;
  onFocusBuilding: (building: CampusBuildingNode) => void;
  onClose: () => void;
}

export default function Ktx3DLabelManagerPanel({
  buildings,
  initialTab = 'buildings',
  initialBuildingKey = null,
  roomGenderMap,
  isLight,
  hudCard,
  hudMuted,
  hudSubtleBtn,
  labelSaving,
  roomStatusBusy,
  onSaveBuildingName,
  onSaveRoomName,
  onChangeRoomGender,
  onFocusBuilding,
  onClose,
}: Ktx3DLabelManagerPanelProps) {
  const [activeTab, setActiveTab] = useState<'buildings' | 'rooms'>(initialTab);
  const [selectedBuildingKey, setSelectedBuildingKey] = useState<string>(
    initialBuildingKey || buildings[0]?.key || ''
  );
  const [buildingDrafts, setBuildingDrafts] = useState<Record<string, string>>({});
  const [roomDrafts, setRoomDrafts] = useState<Record<string, string>>({});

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

  const inputCls = isLight
    ? 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
    : 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-400';

  const rowBgCls = isLight
    ? 'bg-slate-50/90 border-slate-200'
    : 'bg-slate-900/80 border-slate-800';

  return (
    <div
      className={`rounded-2xl border p-3.5 text-xs space-y-3 max-w-2xl w-full shadow-2xl ${hudCard}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Pencil size={14} className="text-amber-500 shrink-0" />
          <div className="min-w-0">
            <h2 className="font-bold text-xs sm:text-sm truncate">
              Đặt tên Dãy nhà, Tên phòng &amp; Màu Nam/Nữ trên sơ đồ 3D
            </h2>
            <p className={`text-[11px] ${hudMuted}`}>
              Tên đặt sẽ hiển thị trực tiếp lên mái nhà, biển đầu dãy và biển từng phòng 3D
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`p-1 rounded-lg ${hudMuted} hover:text-blue-500 shrink-0 cursor-pointer`}
          aria-label="Đóng bảng đặt tên"
        >
          <X size={14} />
        </button>
      </div>

      {/* Mode Tabs */}
      <div
        className={`grid grid-cols-2 gap-1 rounded-xl border p-1 ${
          isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-900 border-slate-800'
        }`}
      >
        <button
          type="button"
          onClick={() => setActiveTab('buildings')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg font-bold transition-colors cursor-pointer ${
            activeTab === 'buildings'
              ? 'bg-amber-600 text-white'
              : `${hudMuted} hover:text-amber-500`
          }`}
        >
          <Building2 size={13} />
          <span>Đặt tên cả Dãy ({buildings.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('rooms')}
          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg font-bold transition-colors cursor-pointer ${
            activeTab === 'rooms'
              ? 'bg-blue-600 text-white'
              : `${hudMuted} hover:text-blue-500`
          }`}
        >
          <DoorOpen size={13} />
          <span>Tên từng Phòng &amp; Nam/Nữ</span>
        </button>
      </div>

      {/* Tab 1: Rename Entire Building Rows */}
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

      {/* Tab 2: Rename Individual Rooms & Toggle Male/Female Colors */}
      {activeTab === 'rooms' && (
        <div className="space-y-2.5">
          {/* Building selector pills */}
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
              {activeBuilding.rooms.map(room => {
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
                        <span className="font-bold">{room.roomLabel}</span>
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
