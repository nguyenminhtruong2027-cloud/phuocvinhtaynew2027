'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Compass,
  Download,
  MapPin,
  Plus,
  RotateCcw,
  RotateCw,
  Save,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { getVNDateString } from '@/lib/vnDate';
import type { CampusKtxNode } from '../types';
import {
  findBuildingBlueprint,
  findFunctionalZoneBlueprint,
  sanitizeBlueprintConfig,
  type BuildingBlueprintOverride,
  type CampusBlueprintConfig,
  type CampusLandmarkConfig,
  type CampusLandmarkType,
  type FunctionalZoneBlueprintOverride,
} from '../scene/campusLayoutConfig';

interface BlueprintEditorPanelProps {
  config: CampusBlueprintConfig;
  allKtxNodes: CampusKtxNode[];
  isLight: boolean;
  saving: boolean;
  embedded?: boolean;
  getBuiltBuildingPositions: () => Record<
    string,
    { x: number; z: number; rotationDeg: number }
  >;
  getBuiltFunctionalZonePositions?: () => Record<
    string,
    { x: number; z: number; rotationDeg: number }
  >;
  onChange: (next: CampusBlueprintConfig) => void;
  onSave: () => void;
  onResetAuto: () => void;
  onClose: () => void;
  onFocusBuilding: (buildingKey: string) => void;
  onFocusLandmark?: (landmarkId: string) => void;
  onToggleBuildingDirection?: (ktx: string, day: string) => void;
}

const LANDMARK_LABELS: Record<CampusLandmarkType, string> = {
  gate: 'Cổng bảo vệ',
  parking: 'Nhà xe',
  courtyard: 'Sân chung',
  canteen: 'Căn tin / Nhà ăn',
  utility: 'Kỹ thuật / Phụ trợ',
};

const VINCONS_DINING_ZONES = [
  { id: 'vincons-dining-1', label: 'Nhà ăn 1 (SHCĐ · 100 bàn)' },
  { id: 'vincons-dining-2', label: 'Nhà ăn 2 (SHCĐ · 100 bàn)' },
];

export default function BlueprintEditorPanel({
  config,
  allKtxNodes,
  isLight,
  saving,
  embedded = false,
  getBuiltBuildingPositions,
  getBuiltFunctionalZonePositions,
  onChange,
  onSave,
  onResetAuto,
  onClose,
  onFocusBuilding,
  onFocusLandmark,
  onToggleBuildingDirection,
}: BlueprintEditorPanelProps) {
  const [tab, setTab] = useState<'buildings' | 'dining' | 'landmarks'>('buildings');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allBuildings = useMemo(
    () =>
      allKtxNodes.flatMap(k =>
        k.buildings.map(b => ({
          key: b.key,
          ktx: k.ktx,
          day: b.day,
          roomCount: b.rooms.length,
        }))
      ),
    [allKtxNodes]
  );

  const [selectedBuildingKey, setSelectedBuildingKey] = useState<string>(
    () => allBuildings[0]?.key || ''
  );
  const [selectedDiningId, setSelectedDiningId] = useState<string>(VINCONS_DINING_ZONES[0].id);

  const activeBuilding = useMemo(
    () => allBuildings.find(b => b.key === selectedBuildingKey) || allBuildings[0] || null,
    [allBuildings, selectedBuildingKey]
  );

  const activeOverride: BuildingBlueprintOverride | null = useMemo(() => {
    if (!activeBuilding) return null;
    const found = findBuildingBlueprint(config, activeBuilding.ktx, activeBuilding.day);
    const builtMap = getBuiltBuildingPositions();
    const built = builtMap[activeBuilding.key];
    if (found && (config.mode === 'blueprint' || found.useCustomPos)) {
      return found;
    }
    return {
      ktx: activeBuilding.ktx,
      day: activeBuilding.day,
      x: built ? Math.round(built.x * 10) / 10 : found?.x ?? 0,
      z: built ? Math.round(built.z * 10) / 10 : found?.z ?? 0,
      rotationDeg: built ? Math.round(built.rotationDeg) : found?.rotationDeg ?? 0,
      floors: 1,
      roomsPerFloor: undefined,
      useCustomPos: found?.useCustomPos ?? false,
      direction: found?.direction ?? 'east_to_west',
    };
  }, [activeBuilding, config, getBuiltBuildingPositions]);

  const activeDiningOverride: FunctionalZoneBlueprintOverride = useMemo(() => {
    const found = findFunctionalZoneBlueprint(config, selectedDiningId);
    if (found) return found;
    const builtMap = getBuiltFunctionalZonePositions?.() || {};
    const built = builtMap[selectedDiningId];
    return {
      id: selectedDiningId,
      x: built ? Math.round(built.x * 10) / 10 : 0,
      z: built ? Math.round(built.z * 10) / 10 : 0,
      rotationDeg: built ? Math.round(built.rotationDeg) : 0,
    };
  }, [config, selectedDiningId, getBuiltFunctionalZonePositions]);

  const isActiveDiningCustomized = Boolean(findFunctionalZoneBlueprint(config, selectedDiningId));

  // Keep Vincons campus intact while moving/rotating individual buildings!
  const updateBuildingOverride = (patch: Partial<BuildingBlueprintOverride>) => {
    if (!activeBuilding || !activeOverride) return;
    const existing = findBuildingBlueprint(config, activeBuilding.ktx, activeBuilding.day);
    const nextEntry: BuildingBlueprintOverride = {
      ...activeOverride,
      ...(existing || {}),
      x: activeOverride.x,
      z: activeOverride.z,
      rotationDeg: activeOverride.rotationDeg,
      ...patch,
      ktx: activeBuilding.ktx,
      day: activeBuilding.day,
      floors: 1,
      useCustomPos: patch.useCustomPos ?? true,
    };
    const filtered = config.buildings.filter(
      b =>
        !(
          b.ktx.trim().toLowerCase() === activeBuilding.ktx.trim().toLowerCase() &&
          b.day.trim().toLowerCase() === activeBuilding.day.trim().toLowerCase()
        )
    );
    onChange({
      ...config,
      buildings: [...filtered, nextEntry],
    });
  };

  const resetActiveBuildingPosition = () => {
    if (!activeBuilding) return;
    const existing = findBuildingBlueprint(config, activeBuilding.ktx, activeBuilding.day);
    const filtered = config.buildings.filter(
      b =>
        !(
          b.ktx.trim().toLowerCase() === activeBuilding.ktx.trim().toLowerCase() &&
          b.day.trim().toLowerCase() === activeBuilding.day.trim().toLowerCase()
        )
    );
    if (existing?.direction && existing.direction !== 'east_to_west') {
      onChange({
        ...config,
        buildings: [
          ...filtered,
          {
            ...existing,
            useCustomPos: false,
          },
        ],
      });
    } else {
      onChange({
        ...config,
        buildings: filtered,
      });
    }
    toast.info(`Đã đưa ${activeBuilding.day} về tọa độ gốc bản vẽ`);
  };

  const updateDiningOverride = (patch: Partial<FunctionalZoneBlueprintOverride>) => {
    const nextEntry: FunctionalZoneBlueprintOverride = {
      ...activeDiningOverride,
      ...patch,
      id: selectedDiningId,
    };
    const prevZones = config.functionalZones || [];
    const filtered = prevZones.filter(z => z.id !== selectedDiningId);
    onChange({
      ...config,
      functionalZones: [...filtered, nextEntry],
    });
  };

  const resetActiveDiningPosition = () => {
    const prevZones = config.functionalZones || [];
    onChange({
      ...config,
      functionalZones: prevZones.filter(z => z.id !== selectedDiningId),
    });
    toast.info('Đã đưa Nhà ăn về vị trí gốc bản vẽ Vincons');
  };

  const handleAddLandmark = () => {
    const idx = config.landmarks.length + 1;
    const next: CampusLandmarkConfig = {
      id: `lm-${Date.now()}-${idx}`,
      type: 'gate',
      label: `Cổng / Công trình ${idx}`,
      subtext: 'Hạ tầng KTX',
      x: 0,
      z: 16,
      width: 4,
      depth: 2.5,
      rotationDeg: 0,
    };
    onChange({
      ...config,
      landmarks: [...config.landmarks, next],
    });
  };

  const updateLandmark = (id: string, patch: Partial<CampusLandmarkConfig>) => {
    onChange({
      ...config,
      landmarks: config.landmarks.map(l => (l.id === id ? { ...l, ...patch } : l)),
    });
  };

  const removeLandmark = (id: string) => {
    onChange({
      ...config,
      landmarks: config.landmarks.filter(l => l.id !== id),
    });
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ktx_3d_blueprint_${getVNDateString()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('Đã xuất file cấu hình bố cục 3D (JSON)');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = sanitizeBlueprintConfig(JSON.parse(String(reader.result || '{}')));
        onChange(parsed);
        toast.success('Đã nạp file cấu hình — bấm "Lưu bố cục" để đồng bộ');
      } catch {
        toast.error('File JSON không hợp lệ');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const cardCls = isLight
    ? 'bg-white/95 border-slate-300 text-slate-900 shadow-xl'
    : 'bg-[#0f172a]/96 border-slate-700/85 text-slate-100 shadow-2xl';
  const mutedCls = isLight ? 'text-slate-600' : 'text-slate-400';
  const inputCls = isLight
    ? 'bg-slate-50 border-slate-300 text-slate-900'
    : 'bg-slate-900 border-slate-700 text-slate-100';
  const subtleBtn = isLight
    ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200';
  const dividerCls = isLight ? 'border-slate-200' : 'border-slate-800';

  const bodyContent = (
    <>
      {/* Sub-tabs: Dãy nhà | Nhà ăn (2) | Công trình phụ */}
      <div className="grid grid-cols-3 gap-1.5 text-[11px]">
        <button
          type="button"
          onClick={() => setTab('buildings')}
          className={`py-1.5 px-2 rounded-lg border font-semibold transition-colors cursor-pointer ${
            tab === 'buildings' ? 'bg-blue-600 border-blue-500 text-white' : subtleBtn
          }`}
        >
          Dãy nhà ({allBuildings.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('dining')}
          className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border font-semibold transition-colors cursor-pointer ${
            tab === 'dining' ? 'bg-indigo-600 border-indigo-500 text-white' : subtleBtn
          }`}
        >
          <UtensilsCrossed size={11} />
          <span>Nhà ăn (2)</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('landmarks')}
          className={`py-1.5 px-2 rounded-lg border font-semibold transition-colors cursor-pointer ${
            tab === 'landmarks' ? 'bg-blue-600 border-blue-500 text-white' : subtleBtn
          }`}
        >
          Công trình ({config.landmarks.length})
        </button>
      </div>

      {/* Main Content */}
      <div className={embedded ? 'space-y-3 text-xs max-h-72 overflow-y-auto pr-1 scrollbar-thin' : 'flex-1 overflow-y-auto scrollbar-thin p-3.5 space-y-3 text-xs'}>
        {tab === 'buildings' ? (
          <>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className={`text-[11px] font-semibold ${mutedCls}`}>
                  Di chuyển &amp; Xoay dãy nhà ngay trên sa bàn Vincons
                </label>
                {activeOverride?.useCustomPos && (
                  <button
                    type="button"
                    onClick={resetActiveBuildingPosition}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${subtleBtn}`}
                    title="Đưa riêng dãy này về vị trí mặc định trên bản vẽ"
                  >
                    <RotateCcw size={10} />
                    <span>Vị trí gốc</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={activeBuilding?.key || ''}
                  onChange={e => setSelectedBuildingKey(e.target.value)}
                  className={`flex-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:border-blue-500 ${inputCls}`}
                >
                  {allBuildings.map(b => (
                    <option key={b.key} value={b.key}>
                      {b.ktx} · {b.day} ({b.roomCount} phòng)
                    </option>
                  ))}
                </select>
                {activeBuilding && (
                  <button
                    type="button"
                    onClick={() => onFocusBuilding(activeBuilding.key)}
                    title="Bay camera tới dãy này"
                    className={`p-1.5 rounded-xl border cursor-pointer ${subtleBtn}`}
                  >
                    <MapPin size={14} />
                  </button>
                )}
              </div>
            </div>

            {activeOverride && activeBuilding && (
              <div className="space-y-2.5">
                {/* Per-row direction flip right here too */}
                {onToggleBuildingDirection && (
                  <div
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                      isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/75 border-slate-800'
                    }`}
                  >
                    <span className={`text-[11px] font-semibold ${mutedCls}`}>
                      Chiều đánh số:{' '}
                      <strong className={isLight ? 'text-slate-900' : 'text-slate-100'}>
                        {activeOverride.direction === 'west_to_east'
                          ? 'Đảo ngược (Tây → Đông)'
                          : 'Mặc định (Đông → Tây)'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleBuildingDirection(activeBuilding.ktx, activeBuilding.day)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold cursor-pointer shrink-0"
                    >
                      <ArrowLeftRight size={11} />
                      <span>Đảo chiều</span>
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={`text-[10px] font-semibold block mb-1 ${mutedCls}`}>
                      Tọa độ X (Trái / Phải - m)
                    </label>
                    <input
                      type="number"
                      step={1}
                      value={activeOverride.x}
                      onChange={e => updateBuildingOverride({ x: Number(e.target.value) || 0 })}
                      className={`w-full rounded-lg border px-2 py-1.5 text-xs font-mono font-tabular focus:outline-none focus:border-blue-500 ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`text-[10px] font-semibold block mb-1 ${mutedCls}`}>
                      Tọa độ Z (Trước / Sau - m)
                    </label>
                    <input
                      type="number"
                      step={1}
                      value={activeOverride.z}
                      onChange={e => updateBuildingOverride({ z: Number(e.target.value) || 0 })}
                      className={`w-full rounded-lg border px-2 py-1.5 text-xs font-mono font-tabular focus:outline-none focus:border-blue-500 ${inputCls}`}
                    />
                  </div>
                </div>

                {/* Quick 4-way spatial nudge (±2m) */}
                <div className="flex items-center justify-between gap-1.5">
                  <span className={`text-[10px] font-semibold ${mutedCls}`}>Dịch nhanh (±2m):</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateBuildingOverride({ x: Math.round((activeOverride.x - 2) * 10) / 10 })}
                      title="Dịch sang trái 2m"
                      className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                    >
                      <ArrowLeft size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBuildingOverride({ z: Math.round((activeOverride.z - 2) * 10) / 10 })}
                      title="Dịch ra sau 2m"
                      className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBuildingOverride({ z: Math.round((activeOverride.z + 2) * 10) / 10 })}
                      title="Dịch ra trước 2m"
                      className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateBuildingOverride({ x: Math.round((activeOverride.x + 2) * 10) / 10 })}
                      title="Dịch sang phải 2m"
                      className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                    >
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>

                {/* Free-Angle 0°–359° Rotation Slider + Quick Step Buttons */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className={`text-[10px] font-semibold ${mutedCls}`}>
                      Góc xoay dãy (0° – 359°)
                    </label>
                    <span className="text-[11px] font-mono font-bold text-blue-500 font-tabular">
                      {(((activeOverride.rotationDeg || 0) % 360) + 360) % 360}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={359}
                    step={1}
                    value={(((activeOverride.rotationDeg || 0) % 360) + 360) % 360}
                    onChange={e => updateBuildingOverride({ rotationDeg: Number(e.target.value) })}
                    className="w-full accent-blue-500 cursor-pointer"
                  />
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        updateBuildingOverride({
                          rotationDeg: (((activeOverride.rotationDeg || 0) - 15) % 360 + 360) % 360,
                        })
                      }
                      className={`px-1.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${subtleBtn}`}
                    >
                      -15°
                    </button>
                    {[0, 90, 180, 270].map(deg => (
                      <button
                        key={deg}
                        type="button"
                        onClick={() => updateBuildingOverride({ rotationDeg: deg })}
                        className={`px-1.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${
                          (((activeOverride.rotationDeg || 0) % 360) + 360) % 360 === deg
                            ? 'bg-blue-600 border-blue-500 text-white'
                            : subtleBtn
                        }`}
                      >
                        {deg}°
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        updateBuildingOverride({
                          rotationDeg: ((activeOverride.rotationDeg || 0) + 15) % 360,
                        })
                      }
                      className={`px-1.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${subtleBtn}`}
                    >
                      +15°
                    </button>
                    <input
                      type="number"
                      step={1}
                      value={activeOverride.rotationDeg || 0}
                      onChange={e =>
                        updateBuildingOverride({ rotationDeg: Number(e.target.value) || 0 })
                      }
                      className={`w-14 rounded-lg border px-1.5 py-0.5 text-[11px] font-mono font-tabular focus:outline-none focus:border-blue-500 ${inputCls}`}
                    />
                  </div>
                </div>
              </div>
            )}
          </>
        ) : tab === 'dining' ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className={`text-[11px] font-semibold ${mutedCls}`}>
                Di chuyển &amp; Xoay Nhà ăn (SHCĐ) trên sa bàn
              </label>
              {isActiveDiningCustomized && (
                <button
                  type="button"
                  onClick={resetActiveDiningPosition}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${subtleBtn}`}
                >
                  <RotateCcw size={10} />
                  <span>Vị trí gốc</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <select
                value={selectedDiningId}
                onChange={e => setSelectedDiningId(e.target.value)}
                className={`flex-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:border-indigo-500 ${inputCls}`}
              >
                {VINCONS_DINING_ZONES.map(z => (
                  <option key={z.id} value={z.id}>
                    {z.label}
                  </option>
                ))}
              </select>
              {onFocusLandmark && (
                <button
                  type="button"
                  onClick={() => onFocusLandmark(selectedDiningId)}
                  title="Bay camera tới Nhà ăn này"
                  className={`p-1.5 rounded-xl border cursor-pointer ${subtleBtn}`}
                >
                  <MapPin size={14} />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={`text-[10px] font-semibold block mb-1 ${mutedCls}`}>
                  Tọa độ X (Trái / Phải - m)
                </label>
                <input
                  type="number"
                  step={1}
                  value={activeDiningOverride.x}
                  onChange={e => updateDiningOverride({ x: Number(e.target.value) || 0 })}
                  className={`w-full rounded-lg border px-2 py-1.5 text-xs font-mono font-tabular focus:outline-none focus:border-indigo-500 ${inputCls}`}
                />
              </div>
              <div>
                <label className={`text-[10px] font-semibold block mb-1 ${mutedCls}`}>
                  Tọa độ Z (Trước / Sau - m)
                </label>
                <input
                  type="number"
                  step={1}
                  value={activeDiningOverride.z}
                  onChange={e => updateDiningOverride({ z: Number(e.target.value) || 0 })}
                  className={`w-full rounded-lg border px-2 py-1.5 text-xs font-mono font-tabular focus:outline-none focus:border-indigo-500 ${inputCls}`}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <span className={`text-[10px] font-semibold ${mutedCls}`}>Dịch nhanh (±2m):</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateDiningOverride({ x: Math.round((activeDiningOverride.x - 2) * 10) / 10 })}
                  className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                >
                  <ArrowLeft size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => updateDiningOverride({ z: Math.round((activeDiningOverride.z - 2) * 10) / 10 })}
                  className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => updateDiningOverride({ z: Math.round((activeDiningOverride.z + 2) * 10) / 10 })}
                  className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                >
                  <ArrowDown size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => updateDiningOverride({ x: Math.round((activeDiningOverride.x + 2) * 10) / 10 })}
                  className={`p-1 rounded-lg border cursor-pointer ${subtleBtn}`}
                >
                  <ArrowRight size={12} />
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className={`text-[10px] font-semibold ${mutedCls}`}>
                  Góc xoay Nhà ăn (0° – 359°)
                </label>
                <span className="text-[11px] font-mono font-bold text-indigo-400 font-tabular">
                  {(((activeDiningOverride.rotationDeg || 0) % 360) + 360) % 360}°
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={359}
                step={1}
                value={(((activeDiningOverride.rotationDeg || 0) % 360) + 360) % 360}
                onChange={e => updateDiningOverride({ rotationDeg: Number(e.target.value) })}
                className="w-full accent-indigo-500 cursor-pointer"
              />
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() =>
                    updateDiningOverride({
                      rotationDeg: (((activeDiningOverride.rotationDeg || 0) - 15) % 360 + 360) % 360,
                    })
                  }
                  className={`px-1.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${subtleBtn}`}
                >
                  -15°
                </button>
                {[0, 90, 180, 270].map(deg => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => updateDiningOverride({ rotationDeg: deg })}
                    className={`px-1.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${
                      (((activeDiningOverride.rotationDeg || 0) % 360) + 360) % 360 === deg
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : subtleBtn
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateDiningOverride({
                      rotationDeg: ((activeDiningOverride.rotationDeg || 0) + 15) % 360,
                    })
                  }
                  className={`px-1.5 py-1 rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${subtleBtn}`}
                >
                  +15°
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleAddLandmark}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Plus size={13} />
              <span>Thêm Cổng / Nhà xe / Sân chung</span>
            </button>

            {config.landmarks.length === 0 ? (
              <p className={`text-center py-4 text-[11px] ${mutedCls}`}>
                Chưa có công trình phụ trợ tùy chỉnh thêm ngoài bản vẽ gốc Vincons.
              </p>
            ) : (
              config.landmarks.map(lm => (
                <div
                  key={lm.id}
                  className={`rounded-xl border p-2.5 space-y-2 ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-900/70 border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <select
                      value={lm.type}
                      onChange={e =>
                        updateLandmark(lm.id, { type: e.target.value as CampusLandmarkType })
                      }
                      className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${inputCls}`}
                    >
                      {(Object.keys(LANDMARK_LABELS) as CampusLandmarkType[]).map(k => (
                        <option key={k} value={k}>
                          {LANDMARK_LABELS[k]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={lm.label}
                      onChange={e => updateLandmark(lm.id, { label: e.target.value })}
                      placeholder="Tên hiển thị..."
                      className={`flex-1 min-w-0 rounded-lg border px-2 py-1 text-[11px] font-semibold ${inputCls}`}
                    />
                    <button
                      type="button"
                      onClick={() => removeLandmark(lm.id)}
                      className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                      title="Xóa công trình"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                    <div>
                      <span className={mutedCls}>X</span>
                      <input
                        type="number"
                        value={lm.x}
                        onChange={e => updateLandmark(lm.id, { x: Number(e.target.value) || 0 })}
                        className={`w-full rounded border px-1.5 py-0.5 font-mono ${inputCls}`}
                      />
                    </div>
                    <div>
                      <span className={mutedCls}>Z</span>
                      <input
                        type="number"
                        value={lm.z}
                        onChange={e => updateLandmark(lm.id, { z: Number(e.target.value) || 0 })}
                        className={`w-full rounded border px-1.5 py-0.5 font-mono ${inputCls}`}
                      />
                    </div>
                    <div>
                      <span className={mutedCls}>Rộng</span>
                      <input
                        type="number"
                        value={lm.width}
                        onChange={e =>
                          updateLandmark(lm.id, { width: Math.max(1.5, Number(e.target.value) || 3) })
                        }
                        className={`w-full rounded border px-1.5 py-0.5 font-mono ${inputCls}`}
                      />
                    </div>
                    <div>
                      <span className={mutedCls}>Sâu</span>
                      <input
                        type="number"
                        value={lm.depth}
                        onChange={e =>
                          updateLandmark(lm.id, { depth: Math.max(1.5, Number(e.target.value) || 2) })
                        }
                        className={`w-full rounded border px-1.5 py-0.5 font-mono ${inputCls}`}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-0.5">
                    <RotateCw size={11} className={mutedCls} />
                    <input
                      type="range"
                      min={0}
                      max={359}
                      step={1}
                      value={(((lm.rotationDeg || 0) % 360) + 360) % 360}
                      onChange={e => updateLandmark(lm.id, { rotationDeg: Number(e.target.value) })}
                      className="flex-1 accent-blue-500 cursor-pointer"
                    />
                    <span className="text-[10px] font-mono font-tabular w-8 text-right">
                      {(((lm.rotationDeg || 0) % 360) + 360) % 360}°
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Footer Save / Export / Import / Reset */}
      <div className={embedded ? `pt-2.5 border-t space-y-1.5 ${dividerCls}` : `px-3.5 py-2.5 border-t space-y-2 ${dividerCls}`}>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={saving}
            onClick={onSave}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            <Save size={13} />
            <span>{saving ? 'Đang lưu...' : 'Lưu bố cục sa bàn'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            title="Xuất JSON"
            className={`px-2 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${subtleBtn}`}
          >
            <Download size={13} />
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Nhập JSON"
            className={`px-2 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${subtleBtn}`}
          >
            <Upload size={13} />
          </button>
          <button
            type="button"
            onClick={onResetAuto}
            title="Khôi phục toàn bộ về bản vẽ gốc Vincons"
            className={`px-2 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${subtleBtn}`}
          >
            <RotateCcw size={13} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportJson}
            className="hidden"
          />
        </div>
      </div>
    </>
  );

  if (embedded) {
    return <div className="space-y-2.5">{bodyContent}</div>;
  }

  return (
    <div
      className={`pointer-events-auto w-[min(92vw,370px)] max-h-[calc(100vh-140px)] flex flex-col rounded-2xl border overflow-hidden ${cardCls}`}
    >
      <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 border-b ${dividerCls}`}>
        <div className="flex items-center gap-2 min-w-0">
          <Compass size={15} className="text-blue-500 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-bold truncate">Tọa độ Dãy &amp; Nhà ăn 3D</h3>
            <p className={`text-[10px] truncate ${mutedCls}`}>
              Tùy chỉnh vị trí trực tiếp trên sa bàn Vincons
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={`p-1 rounded-lg ${mutedCls} hover:text-blue-500 cursor-pointer`}
          aria-label="Đóng trình chỉnh mặt bằng"
        >
          <X size={14} />
        </button>
      </div>
      <div className="px-3.5 pt-2.5 flex-1 flex flex-col min-h-0 gap-2.5">
        {bodyContent}
      </div>
    </div>
  );
}
