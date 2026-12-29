'use client';
import {useHubFilter} from '@/lib/useHubView';
import dynamic from 'next/dynamic';
import { inventory } from '@/lib/inventory';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { subscribeTableChangesDebounced } from '@/lib/realtimeHub';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useWorkers } from '@/context/WorkerContext';
import { useOperations } from '@/context/OperationsContext';
import { toast } from 'sonner';
import {
  Search, Edit2, Check, X, Plus, Loader2, BedDouble, Package, Fan,
  Zap, Tv, Lightbulb, UtensilsCrossed, ChevronDown, ChevronUp, Upload,
  AlertCircle, CheckCircle2, Download, Trash2, Filter, Snowflake, AlertTriangle, CheckSquare, Lock, Building2, Box, Eye, EyeOff, Layers,
  Users, FileSpreadsheet, Link2, Unlink, ListOrdered, GripVertical, ArrowUpToLine, RotateCcw,
  Copy, Table2, Save, CornerDownLeft, ArrowUpDown,
} from 'lucide-react';
import { CraftIconBadge } from '@/components/ui/CraftIcon';
import { AdaptiveActionMenu } from '@/components/ui/AdaptiveActionMenu';
import { SlidingTabs } from '@/components/ui/MotionPrimitives';
const Sync3DBlueprintModal=dynamic(()=>import('./Sync3DBlueprintModal'));
import type { EquipmentNumericField } from './BulkEquipmentModal';
const BulkEquipmentModal=dynamic(()=>import('./BulkEquipmentModal'));
import RenumberRoomsModal, { ALL_DAYS_SCOPE } from './RenumberRoomsModal';
const CopyTemplateModal=dynamic(()=>import('./CopyTemplateModal'));
import AddDiningHallsModal, {
  OFFICIAL_DINING_DAY,
  detectDiningHallSlot,
  getMissingDiningHalls,
} from './AddDiningHallsModal';
import type { DaySummaryItem } from './DayOrderModal';
const DayOrderModal=dynamic(()=>import('./DayOrderModal'));
import { cascadeRenameRooms, type RoomRenameOp } from '@/lib/roomRenameSync';
import {
  useKtxStructure,
  invalidateKtxStructureCache,
  normalizeKtxLabel,
  normalizeDayLabel,
} from '@/lib/ktxStructure';
import { resolveCanonicalKtxName } from '@/lib/ktxZones';
import { compareKtxNames, DEFAULT_ROOM_CAPACITY, naturalSortCompare } from '@/data/workers';
import { getVNDateString } from '@/lib/vnDate';
import { syncBedsForFacilityRoom } from '@/lib/bedSync';
import {
  buildRoomKey,
  deriveBunkBedSets,
  fetchBunkOverridesMap,
  invalidateFacilitiesCache,
  isCustomCapacity,
  isMissingBunkColumnError,
  normalizeRoomLabel,
  saveBunkOverridesBatch,
} from '@/lib/facilityCapacity';
import {
  buildFunctionalFirstSequence,
  compareRoomsInBuilding,
  fetchRoomOrderMap,
  loadLocalRoomOrderMap,
  makeBuildingOrderKey,
  moveRoomByStep,
  moveRoomToStart,
  reorderRoomSequence,
  saveBuildingRoomOrder,
  saveRoomOrderMap,
  type RoomOrderMap,
} from '@/lib/roomOrder';
import {
  compareDaysInKtx,
  fetchDayOrderMap,
  loadLocalDayOrderMap,
  resolveOrderedDaysForKtx,
  saveKtxDayOrder,
  type DayOrderMap,
} from '@/lib/dayOrder';
import {
  type FacilityExcelRecord,
  type LegacyBedInterpretation,
  type ParsedFacilityDraftRow,
} from '@/lib/facilityExcel';

interface FacilityRow {
  id: string;
  ktx: string;
  day: string;
  phong_khu_vuc: string;
  /** Số bộ giường tầng vật lý (tài sản CSVC) */
  so_bo_giuong: number;
  /** Sức chứa thực tế (số chỗ nằm / số mã giường G1..GN) */
  giuong: number;
  dieu_hoa: number;
  tu: number;
  quat: number;
  o_cam_dien: number;
  remote: number;
  bong_tuyp: number;
  ban_an: number;
  ghe_an: number;
  ghi_chu: string;
  room_type: 'accommodation' | 'functional';
  is_visible: boolean;
}

interface EditingRow {
  id: string;
  phong_khu_vuc: string;
  so_bo_giuong: number;
  giuong: number;
  dieu_hoa: number;
  tu: number;
  quat: number;
  o_cam_dien: number;
  remote: number;
  bong_tuyp: number;
  ban_an: number;
  ghe_an: number;
  ghi_chu: string;
  room_type: 'accommodation' | 'functional';
  is_visible: boolean;
}

interface QuickRowDraft {
  so_bo_giuong: number;
  giuong: number;
  dieu_hoa: number;
  tu: number;
  quat: number;
  o_cam_dien: number;
  remote: number;
  bong_tuyp: number;
  ban_an: number;
  ghe_an: number;
  ghi_chu: string;
  autoLinkCap: boolean;
}

interface MetricCard {
  label: string;
  shortLabel?: string;
  key: keyof Pick<FacilityRow, 'so_bo_giuong' | 'giuong' | 'dieu_hoa' | 'tu' | 'quat' | 'o_cam_dien' | 'remote' | 'bong_tuyp' | 'ban_an' | 'ghe_an'>;
  icon: React.ReactNode;
  color: string;
  unit?: string;
}

interface ImportResult {
  success: boolean;
  message: string;
  inserted: number;
  updated: number;
  customCapacityCount?: number;
}

const METRIC_CARDS: MetricCard[] = [
  { label: 'Giường tầng (bộ)', shortLabel: 'Giường tầng', key: 'so_bo_giuong', icon: <BedDouble size={18} />, color: 'text-lnk bg-bdg', unit: 'bộ' },
  { label: 'Sức chứa (chỗ)', shortLabel: 'Sức chứa', key: 'giuong', icon: <Users size={18} />, color: 'text-ok bg-okbg', unit: 'chỗ' },
  { label: 'Điều hòa', key: 'dieu_hoa', icon: <Snowflake size={18} />, color: 'text-ok bg-okbg' },
  { label: 'Tủ', key: 'tu', icon: <Package size={18} />, color: 'text-wn tint-wn' },
  { label: 'Quạt', key: 'quat', icon: <Fan size={18} />, color: 'text-ok bg-okbg' },
  { label: 'Ổ cắm điện', shortLabel: 'Ổ cắm', key: 'o_cam_dien', icon: <Zap size={18} />, color: 'text-wn tint-wn' },
  { label: 'Remote', key: 'remote', icon: <Tv size={18} />, color: 'text-lnk bg-bdg' },
  { label: 'Bóng tuýp', key: 'bong_tuyp', icon: <Lightbulb size={18} />, color: 'text-pri2 bg-bdg' },
  { label: 'Bàn ăn', key: 'ban_an', icon: <UtensilsCrossed size={18} />, color: 'text-ok bg-okbg' },
  { label: 'Ghế ăn', key: 'ghe_an', icon: <UtensilsCrossed size={18} />, color: 'text-mu bg-act' },
];

const NUMERIC_FIELDS: (keyof EditingRow)[] = [
  'so_bo_giuong',
  'giuong',
  'dieu_hoa',
  'tu',
  'quat',
  'o_cam_dien',
  'remote',
  'bong_tuyp',
  'ban_an',
  'ghe_an',
];

const OTHER_EQUIPMENT_FIELDS: (keyof EditingRow)[] = [
  'dieu_hoa',
  'tu',
  'quat',
  'o_cam_dien',
  'remote',
  'bong_tuyp',
  'ban_an',
  'ghe_an',
];

const ISSUE_NOTE_REGEX = /hỏng|hư|sửa|bảo trì|lỗi|thay|kém|yếu|chập/i;

function hasFacilityIssue(note?: string | null): boolean {
  return Boolean(note && ISSUE_NOTE_REGEX.test(note));
}

// ─── Legacy Single-Column "Giường" Excel Import Confirmation Modal ────────────
function LegacyBedImportModal({
  rowCount,
  legacyRowCount,
  sampleValues,
  recommendedMode,
  importing,
  onConfirm,
  onCancel,
}: {
  rowCount: number;
  legacyRowCount: number;
  sampleValues: number[];
  recommendedMode: LegacyBedInterpretation;
  importing: boolean;
  onConfirm: (mode: LegacyBedInterpretation) => void;
  onCancel: () => void;
}) {
  const [selectedMode, setSelectedMode] = useState<LegacyBedInterpretation>(recommendedMode);
  const samplePreview = sampleValues.slice(0, 4);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-lg p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl tint-wn border border-wn/35 flex items-center justify-center text-wn shrink-0">
            <AlertTriangle size={22} />
          </div>
          <div className="min-w-0">
            <h3 className="font-bold text-foreground text-base">
              Xác nhận ý nghĩa cột &quot;Giường&quot; (File mẫu cũ)
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
              Phát hiện <strong>{legacyRowCount}</strong> phòng ở (trên tổng {rowCount} dòng) chỉ có 1 cột chung <strong>&quot;Giường&quot;</strong> với các giá trị mẫu:{' '}
              <strong className="text-foreground font-tabular">{samplePreview.join(', ')}</strong>. Hãy chọn đúng đơn vị để tránh nhân đôi hoặc giảm nửa sức chứa:
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => setSelectedMode('capacity')}
            className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              selectedMode === 'capacity'
                ? 'bg-bdg border-pri2 ring-1 ring-pri2/40'
                : 'bg-background border-border hover:bg-muted/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-foreground">
                A. Là Sức chứa / số chỗ nằm
              </span>
              {recommendedMode === 'capacity' && (
                <span className="px-2 py-0.5 rounded-md bg-okbg text-ok text-[10px] font-bold">
                  Khuyên dùng
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              VD giá trị <strong>{samplePreview[0] ?? 20}</strong> sẽ lưu là{' '}
              <strong className="text-foreground">{samplePreview[0] ?? 20} chỗ</strong> và tự tính{' '}
              <strong className="text-foreground">{Math.ceil((samplePreview[0] ?? 20) / 2)} bộ giường tầng</strong>.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedMode('bunk_sets')}
            className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              selectedMode === 'bunk_sets'
                ? 'bg-bdg border-pri2 ring-1 ring-pri2/40'
                : 'bg-background border-border hover:bg-muted/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-foreground">
                B. Là Số bộ giường tầng (tự ×2 ra sức chứa)
              </span>
              {recommendedMode === 'bunk_sets' && (
                <span className="px-2 py-0.5 rounded-md bg-okbg text-ok text-[10px] font-bold">
                  Khuyên dùng
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              VD giá trị <strong>{samplePreview[0] ?? 10}</strong> sẽ lưu là{' '}
              <strong className="text-foreground">{samplePreview[0] ?? 10} bộ giường tầng</strong> và tự nhân 2 thành{' '}
              <strong className="text-foreground">{(samplePreview[0] ?? 10) * 2} chỗ</strong>.
            </p>
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
          <button
            type="button"
            disabled={importing}
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:bg-muted cursor-pointer"
          >
            Hủy import
          </button>
          <button
            type="button"
            disabled={importing}
            onClick={() => onConfirm(selectedMode)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-bold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {importing ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            <span>Xác nhận &amp; Nhập {rowCount} dòng</span>
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Blocked Delete Modal (Workers still present) ─────────────────────────────
function BlockedDeleteModal({ row, workerCount, onClose }: {
  row: FacilityRow;
  workerCount: number;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-card border border-border rounded-xl shadow-2xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-full bg-dgrbg flex items-center justify-center flex-shrink-0 text-dgr border border-dgr">
            <AlertCircle size={24} />
          </div>
          <div>
            <h3 className="font-bold text-foreground text-base">Không thể xóa phòng này!</h3>
            <p className="text-xs text-dgr font-semibold">Phòng đang có {workerCount} công nhân lưu trú</p>
          </div>
        </div>
        <div className="bg-muted/50 border border-border rounded-lg p-3 text-xs text-muted-foreground space-y-1.5">
          <p><strong className="text-foreground">Vị trí:</strong> {row.day} — {row.phong_khu_vuc} ({row.ktx})</p>
          <p><strong className="text-foreground">Quy tắc an toàn:</strong> Không được xóa phòng khi sĩ số &gt; 0 để tránh mất dữ liệu lưu trú. Vui lòng chuyển phòng hoặc duyệt check-out toàn bộ công nhân trước khi xóa phòng vật lý.</p>
        </div>
        <div className="flex justify-end pt-2">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            Đã hiểu, đóng thông báo
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Delete Confirm Modal ─────────────────────────────────────────────────────
function DeleteConfirmModal({ row, onConfirm, onCancel, deleting }: {
  row: FacilityRow;
  onConfirm: () => void;
  onCancel: () => void;
  deleting: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-card border border-border rounded-xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-dgrbg flex items-center justify-center flex-shrink-0">
            <Trash2 size={18} className="text-dgr" />
          </div>
          <div>
            <h3 className="font-semibold text-foreground">Xóa phòng/khu vực</h3>
            <p className="text-sm text-muted-foreground">Phòng đang trống (0 công nhân). Hành động này không thể hoàn tác.</p>
          </div>
        </div>
        <div className="bg-muted/50 rounded-lg px-3 py-2 text-sm">
          <span className="font-medium">{row.day}</span> — <span>{row.phong_khu_vuc}</span>
          <span className="ml-2 text-muted-foreground text-xs">({row.ktx})</span>
        </div>
        <div className="flex gap-2 justify-end">
          <button onClick={onCancel} disabled={deleting}
            className="px-4 py-2 border border-border rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors">
            Hủy
          </button>
          <button onClick={onConfirm} disabled={deleting}
            className="flex items-center gap-2 px-4 py-2 bg-dgr hover:opacity-90 text-white rounded-lg text-sm font-medium disabled:opacity-50 transition-opacity">
            {deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            Xóa vĩnh viễn
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Bulk & All Delete Confirmation Modal ─────────────────────────────────────
function BulkDeleteModal({
  mode,
  targets,
  occupiedCount,
  totalWorkers,
  onConfirm,
  onCancel,
  deleting,
}: {
  mode: 'selected' | 'all';
  targets: FacilityRow[];
  occupiedCount: number;
  totalWorkers: number;
  onConfirm: () => void;
  onCancel: () => void;
  deleting: boolean;
}) {
  const safeCount = targets.length - occupiedCount;
  const isAllOccupied = targets.length > 0 && safeCount === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-lg p-5 sm:p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center flex-shrink-0 text-dgr">
            <AlertTriangle size={24} />
          </div>
          <div>
            <h3 className="font-bold text-foreground text-base sm:text-lg">
              {mode === 'all' ? 'Xác nhận xóa tất cả cơ sở vật chất' : `Xác nhận xóa hàng loạt (${targets.length} phòng)`}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {mode === 'all'
                ? 'Hành động này sẽ xóa toàn bộ các phòng hợp lệ đang hiển thị'
                : `Hành động này sẽ xóa ${targets.length} phòng/khu vực bạn đã chọn`}
            </p>
          </div>
        </div>

        {occupiedCount > 0 && (
          <div className="tint-wn border border-wn/35 rounded-xl p-3.5 text-xs text-wn space-y-1">
            <p className="font-bold flex items-center gap-1.5 text-wn">
              <AlertCircle size={14} className="shrink-0" />
              <span>Phát hiện {occupiedCount} phòng đang có {totalWorkers} công nhân cư trú:</span>
            </p>
            <p className="text-mu">
              Theo quy tắc bảo toàn dữ liệu lưu trú, hệ thống <strong className="text-tx">sẽ giữ lại</strong> {occupiedCount} phòng này và chỉ tiến hành xóa các phòng trống. {isAllOccupied ? 'Hiện không có phòng trống nào đủ điều kiện xóa.' : `Chỉ ${safeCount} phòng còn lại đang trống (0 người) sẽ bị xóa.`}
            </p>
          </div>
        )}

        <div className="bg-muted/50 border border-border rounded-xl p-3 text-xs space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-muted-foreground">Tổng số phòng yêu cầu xóa:</span>
            <span className="font-bold text-foreground">{targets.length} phòng</span>
          </div>
          {occupiedCount > 0 && (
            <div className="flex justify-between items-center text-wn">
              <span>Bảo vệ (đang có công nhân):</span>
              <span className="font-bold">Giữ lại {occupiedCount} phòng</span>
            </div>
          )}
          <div className="flex justify-between items-center border-t border-border pt-2">
            <span className="text-foreground font-semibold">Thực tế sẽ xóa vĩnh viễn:</span>
            <span className="font-extrabold text-dgr text-sm">{safeCount} phòng (trống)</span>
          </div>
        </div>

        <p className="text-xs text-muted-foreground italic">
          * Lưu ý: Thao tác này không thể hoàn tác. Các phòng bị xóa sẽ mất khỏi danh mục và sơ đồ phòng.
        </p>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="px-4 py-2 border border-border rounded-lg text-xs font-semibold hover:bg-muted text-foreground transition-colors"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting || isAllOccupied}
            className="flex items-center gap-2 px-4 py-2 bg-dgr hover:bg-dgr/90 text-white rounded-lg text-xs font-semibold disabled:opacity-50 transition-opacity shadow-sm"
          >
            {deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            <span>{isAllOccupied ? 'Không có phòng đủ điều kiện xóa' : `Xác nhận xóa ${safeCount} phòng`}</span>
          </button>
        </div>
      </div>
    </div>
  );
}


function normalizeAddKtxName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^\d+$/.test(trimmed)) return resolveCanonicalKtxName(`KTX ${trimmed}`) || `KTX ${trimmed}`;
  const norm = normalizeKtxLabel(trimmed);
  return resolveCanonicalKtxName(norm) || norm;
}

// ─── Add Room Modal ───────────────────────────────────────────────────────────
function AddRoomModal({ activeKtx, ktxOptions, existingRows, onSave, onClose, saving }: {
  activeKtx: string;
  ktxOptions: string[];
  existingRows: FacilityRow[];
  onSave: (row: Omit<FacilityRow, 'id'>, keepOpen?: boolean) => Promise<boolean>;
  onClose: () => void;
  saving: boolean;
}) {
  const { ktxGroups, ktxNames } = useKtxStructure();
  const allKtxChoices = Array.from(
    new Set([...ktxOptions, ...ktxNames, activeKtx].map(s => (s || '').trim()).filter(Boolean))
  ).sort(compareKtxNames);

  const defaultKtx = (activeKtx || allKtxChoices[0] || '').trim();
  const [isCustomKtx, setIsCustomKtx] = useState(!defaultKtx);
  const [newKtxInput, setNewKtxInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const [form, setForm] = useState<Omit<FacilityRow, 'id'>>({
    ktx: defaultKtx, day: '', phong_khu_vuc: '', so_bo_giuong: 10, giuong: 20, dieu_hoa: 2, tu: 4,
    quat: 4, o_cam_dien: 8, remote: 2, bong_tuyp: 4, ban_an: 1, ghe_an: 8, ghi_chu: '',
    room_type: 'accommodation', is_visible: true
  });
  const [autoLinkCapacity, setAutoLinkCapacity] = useState(true);

  const customKtxInputRef = useRef<HTMLInputElement>(null);
  const dayInputRef = useRef<HTMLInputElement>(null);
  const roomInputRef = useRef<HTMLInputElement>(null);

  const resolvedPreviewKtx = normalizeAddKtxName(isCustomKtx ? newKtxInput : form.ktx);
  const suggestedDays = ktxGroups.find(g => g.ktx === resolvedPreviewKtx)?.days || [];

  const handleSubmit = async (keepOpen: boolean) => {
    setValidationError(null);
    const finalKtx = normalizeAddKtxName(isCustomKtx ? newKtxInput : form.ktx);
    const finalDay = normalizeDayLabel(form.day.trim());
    const finalRoom = form.phong_khu_vuc.trim();

    if (!finalKtx) {
      setValidationError('Vui lòng chọn hoặc nhập tên Khu KTX (VD: KTX 3, KTX 4).');
      if (isCustomKtx) customKtxInputRef.current?.focus();
      return;
    }
    if (!finalDay) {
      setValidationError('Vui lòng nhập tên Dãy (VD: Dãy 1).');
      dayInputRef.current?.focus();
      return;
    }
    if (!finalRoom) {
      setValidationError('Vui lòng nhập tên Phòng/Khu vực (VD: Phòng 1 hoặc 1).');
      roomInputRef.current?.focus();
      return;
    }

    const normRoom = normalizeRoomLabel(finalRoom);
    const duplicate = existingRows.find(
      r =>
        (r.ktx || '').trim() === finalKtx &&
        normalizeDayLabel(r.day || '') === finalDay &&
        normalizeRoomLabel(r.phong_khu_vuc || '') === normRoom
    );
    if (duplicate) {
      setValidationError(`Phòng "${duplicate.phong_khu_vuc}" tại ${finalKtx} - ${finalDay} đã tồn tại trong Cơ sở vật chất.`);
      roomInputRef.current?.focus();
      return;
    }

    const ok = await onSave(
      {
        ...form,
        ktx: finalKtx,
        day: finalDay,
        phong_khu_vuc: finalRoom,
      },
      keepOpen
    );

    if (ok && keepOpen) {
      setIsCustomKtx(false);
      setNewKtxInput('');
      setForm(prev => ({
        ...prev,
        ktx: finalKtx,
        day: finalDay,
        phong_khu_vuc: '',
        ghi_chu: '',
      }));
      setTimeout(() => roomInputRef.current?.focus(), 30);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-card border border-border rounded-xl shadow-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-foreground">Thêm phòng/khu vực mới</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground">
            <X size={18} />
          </button>
        </div>

        {validationError && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg border border-dgr/40 bg-dgrbg text-xs text-dgr font-medium">
            <AlertCircle size={15} className="shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {/* KTX selector — required field */}
          <div className="col-span-2 sm:col-span-3">
            <label className="text-xs text-muted-foreground mb-1 block font-medium">Khu KTX *</label>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <select
                value={isCustomKtx ? '__new__' : form.ktx}
                onChange={e => {
                  const val = e.target.value;
                  setValidationError(null);
                  if (val === '__new__') {
                    setIsCustomKtx(true);
                    setForm(r => ({ ...r, ktx: newKtxInput }));
                    setTimeout(() => customKtxInputRef.current?.focus(), 20);
                  } else {
                    setIsCustomKtx(false);
                    setForm(r => ({ ...r, ktx: val }));
                  }
                }}
                className="flex-1 min-w-[180px] px-2.5 py-1.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {allKtxChoices.map(k => <option key={k} value={k}>{k}</option>)}
                <option value="__new__">+ Nhập KTX khác...</option>
              </select>
              {isCustomKtx && (
                <input
                  ref={customKtxInputRef}
                  type="text"
                  placeholder="VD: KTX 3"
                  value={newKtxInput}
                  onChange={e => {
                    const val = e.target.value;
                    setValidationError(null);
                    setNewKtxInput(val);
                    setForm(r => ({ ...r, ktx: val }));
                  }}
                  className="w-full sm:w-44 px-2.5 py-1.5 text-sm border border-primary rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              )}
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Dãy *</label>
            <input
              ref={dayInputRef}
              list="facility_day_suggestions"
              type="text"
              value={form.day}
              onChange={e => { setValidationError(null); setForm(r => ({ ...r, day: e.target.value })); }}
              className="w-full px-2.5 py-1.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              placeholder="VD: Dãy 1"
            />
            {suggestedDays.length > 0 && (
              <datalist id="facility_day_suggestions">
                {suggestedDays.map(d => <option key={d} value={d} />)}
              </datalist>
            )}
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Phòng/Khu vực *</label>
            <input
              ref={roomInputRef}
              type="text"
              value={form.phong_khu_vuc}
              onChange={e => { setValidationError(null); setForm(r => ({ ...r, phong_khu_vuc: e.target.value })); }}
              className="w-full px-2.5 py-1.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              placeholder="VD: Phòng 1 hoặc 1"
            />
          </div>

          {/* Room Type Classification */}
          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Loại phòng</label>
            <select
              value={form.room_type}
              onChange={e => {
                const nextType = e.target.value as 'accommodation' | 'functional';
                setForm(r => {
                  if (nextType === 'functional') {
                    return { ...r, room_type: nextType, so_bo_giuong: 0, giuong: 0 };
                  }
                  const nextBunks = r.so_bo_giuong || 10;
                  return {
                    ...r,
                    room_type: nextType,
                    so_bo_giuong: nextBunks,
                    giuong: autoLinkCapacity ? nextBunks * 2 : (r.giuong || nextBunks * 2),
                  };
                });
              }}
              className="w-full px-2 py-1.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-medium"
            >
              <option value="accommodation">Phòng ở (Tính sức chứa &amp; sơ đồ)</option>
              <option value="functional">Phòng chức năng (BQL, Y tế, Kho...)</option>
            </select>
          </div>

          {/* Highlighted Bunk Sets & Capacity Pair */}
          <div className="col-span-2 sm:col-span-3 rounded-xl border border-bdr2 bg-bdg/30 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <BedDouble size={14} className="text-lnk" />
                <span>Quy mô Giường tầng &amp; Sức chứa (1 bộ giường tầng = 2 chỗ)</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = !autoLinkCapacity;
                  setAutoLinkCapacity(next);
                  if (next) {
                    setForm(r => ({ ...r, giuong: (Number(r.so_bo_giuong) || 0) * 2 }));
                  }
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                  autoLinkCapacity
                    ? 'bg-okbg text-ok border-ok/30'
                    : 'tint-wn text-wn border-wn/30'
                }`}
                title="Bật để tự động tính Sức chứa = Giường tầng × 2; tắt để chỉnh tay sức chứa riêng"
              >
                {autoLinkCapacity ? <Link2 size={11} /> : <Unlink size={11} />}
                <span>{autoLinkCapacity ? 'Tự nhân ×2' : 'Đang chỉnh tay'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block font-medium">
                  Giường tầng (bộ)
                </label>
                <input
                  type="number"
                  min={0}
                  value={form.so_bo_giuong}
                  onFocus={e => e.currentTarget.select()}
                  onChange={e => {
                    const bunks = Math.max(0, Math.floor(Number(e.target.value) || 0));
                    setForm(r => ({
                      ...r,
                      so_bo_giuong: bunks,
                      ...(autoLinkCapacity ? { giuong: bunks * 2 } : {}),
                    }));
                  }}
                  className="w-full px-2.5 py-1.5 text-sm font-bold border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary text-center font-tabular"
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground mb-1 flex items-center justify-between font-medium">
                  <span>Sức chứa (chỗ)</span>
                  {isCustomCapacity(form.so_bo_giuong, form.giuong, form.room_type) && (
                    <span className="text-[10px] font-semibold text-wn">Khác ×2</span>
                  )}
                </label>
                <input
                  type="number"
                  min={0}
                  value={form.giuong}
                  onFocus={e => e.currentTarget.select()}
                  onChange={e => {
                    const cap = Math.max(0, Math.floor(Number(e.target.value) || 0));
                    setAutoLinkCapacity(false);
                    setForm(r => ({ ...r, giuong: cap }));
                  }}
                  className="w-full px-2.5 py-1.5 text-sm font-bold border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary text-center font-tabular"
                />
              </div>
            </div>
          </div>

          {OTHER_EQUIPMENT_FIELDS.map(f => (
            <div key={f as string}>
              <label className="text-xs text-muted-foreground mb-1 block">{METRIC_CARDS.find(m => m.key === f)?.label || f as string}</label>
              <input type="number" min={0} value={(form as any)[f as string]}
                onChange={e => setForm(r => ({ ...r, [f as string]: Math.max(0, Number(e.target.value) || 0) }))}
                className="w-full px-2 py-1.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary text-center font-tabular" />
            </div>
          ))}

          <div className="col-span-2 sm:col-span-3">
            <label className="text-xs text-muted-foreground mb-1 block">Ghi chú</label>
            <input type="text" value={form.ghi_chu} onChange={e => setForm(r => ({ ...r, ghi_chu: e.target.value }))}
              className="w-full px-2.5 py-1.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary" placeholder="Ghi chú..." />
          </div>

          <div className="col-span-2 sm:col-span-3 flex items-center gap-2 pt-1">
            <input
              type="checkbox"
              id="add_is_visible"
              checked={form.is_visible !== false}
              onChange={e => setForm(r => ({ ...r, is_visible: e.target.checked }))}
              className="w-4 h-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
            />
            <label htmlFor="add_is_visible" className="text-xs text-foreground cursor-pointer font-medium select-none">
              Hiển thị phòng này trên Bảng điều khiển và Sơ đồ phòng
            </label>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 justify-end pt-2">
          <button type="button" onClick={onClose} disabled={saving}
            className="px-4 py-2 border border-border rounded-lg text-sm text-muted-foreground hover:bg-muted transition-colors">
            Hủy
          </button>
          <button type="button" onClick={() => handleSubmit(true)} disabled={saving}
            className="flex items-center gap-1.5 px-3.5 py-2 border border-primary/50 text-primary bg-primary/10 rounded-lg text-sm font-medium hover:bg-primary/20 disabled:opacity-50 transition-colors">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Lưu &amp; Thêm tiếp
          </button>
          <button type="button" onClick={() => handleSubmit(false)} disabled={saving}
            className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:opacity-90 disabled:opacity-50 transition-opacity">
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            Lưu phòng
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function FacilitiesClient() {
  const { isAdmin, isTechnician, canDeleteAll, canWriteBlock, canAccessMaintenanceBlock, currentUser } = useAuth();
  const { addLog } = useAudit();
  const { workers, refreshWorkers } = useWorkers();
  const { selectedKtxScope } = useOperations();
  const [rows, setRows] = useState<FacilityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeKtx, setActiveKtx] = useState<string>(() => (selectedKtxScope !== 'all' ? selectedKtxScope : ''));

  // Filters
  const [filterDay, setFilterDay] = useState<string>('');
  const [filterRoomType, setFilterRoomType] = useState<'all' | 'accommodation' | 'functional'>('all');
  const [filterVisibility, setFilterVisibility] = useState<'all' | 'visible' | 'hidden'>('all');
  const [searchPhong, setSearchPhong] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [filterCapacityGap, setFilterCapacityGap] = useState<'all' | 'zero' | 'nonstandard'>('all');

  const prevGlobalKtxRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevGlobalKtxRef.current === selectedKtxScope) return;
    prevGlobalKtxRef.current = selectedKtxScope;
    setFilterDay('');
    if (selectedKtxScope !== 'all') {
      setActiveKtx(selectedKtxScope);
    }
  }, [selectedKtxScope]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const param = new URLSearchParams(window.location.search).get('filter');
    if (param === 'nonstandard' || param === 'zero') {
      setFilterCapacityGap(param);
    }
  }, []);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRow, setEditingRow] = useState<EditingRow | null>(null);
  const [editAutoLinkCap, setEditAutoLinkCap] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Add modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addModalInitialKtx, setAddModalInitialKtx] = useState<string | null>(null);
  const [addingRow, setAddingRow] = useState(false);

  const { ktxNames: structureKtxNames, reload: reloadKtxStructure } = useKtxStructure();
  const activeKtxRef = useRef(activeKtx);
  activeKtxRef.current = activeKtx;

  // Delete & Hide guard modals
  const [deleteTarget, setDeleteTarget] = useState<FacilityRow | null>(null);
  const [blockedTarget, setBlockedTarget] = useState<{ row: FacilityRow; count: number } | null>(null);
  const [hideConfirmTarget, setHideConfirmTarget] = useState<{ row: FacilityRow; count: number } | null>(null);
  const [checkingDeleteId, setCheckingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Multi-select & Bulk Actions state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteModal, setBulkDeleteModal] = useState<{
    mode: 'selected' | 'all';
    targets: FacilityRow[];
    occupiedCount: number;
    totalWorkers: number;
    safeToDelete: FacilityRow[];
  } | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [bulkActionSuccess, setBulkActionSuccess] = useState<string | null>(null);

  const [sortField, setSortField] = useState<keyof FacilityRow>('day');
  const [sortAsc, setSortAsc] = useState(true);

  // Import Excel & 3D Blueprint Sync modal state
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [pendingLegacyImport, setPendingLegacyImport] = useState<{
    draftRows: ParsedFacilityDraftRow[];
    legacyRowCount: number;
    sampleValues: number[];
    recommendedMode: LegacyBedInterpretation;
  } | null>(null);
  const [showSync3DModal, setShowSync3DModal] = useState(false);
  const [showAddDiningModal, setShowAddDiningModal] = useState(false);
  const [showBulkEquipmentModal, setShowBulkEquipmentModal] = useState(false);
  const [copyTemplateRow, setCopyTemplateRow] = useState<FacilityRow | null>(null);
  const initialQueryAppliedRef = useRef(false);
  const [showRenumberModal, setShowRenumberModal] = useState(false);
  const [renumberInitDay, setRenumberInitDay] = useState<string | undefined>(undefined);
  const [renumberAutoPreview, setRenumberAutoPreview] = useState(false);
  const [renumbering, setRenumbering] = useState(false);
  const [roomOrderMap, setRoomOrderMap] = useState<RoomOrderMap>(() => loadLocalRoomOrderMap());
  const [dayOrderMap, setDayOrderMap] = useState<DayOrderMap>(() => loadLocalDayOrderMap());
  const [showDayOrderModal, setShowDayOrderModal] = useState(false);
  const [savingDayOrder, setSavingDayOrder] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [dragOverRowId, setDragOverRowId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Excel-style multi-row quick edit mode & Realtime self-echo suppression
  const [quickEditMode, setQuickEditMode] = useState(false);
  const [quickDrafts, setQuickDrafts] = useState<Record<string, QuickRowDraft>>({});
  const [savingQuickAll, setSavingQuickAll] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const suppressRealtimeUntilRef = useRef<number>(0);
  const isEditingAnyRef = useRef<boolean>(false);
  isEditingAnyRef.current = Boolean(editingId) || quickEditMode;

  const supabase = createClient();

  const canWriteFacility = useCallback(
    (ktx?: string, day?: string) =>
      isAdmin || (isTechnician ? canAccessMaintenanceBlock(day || '', ktx || '') : canWriteBlock(day || '', ktx || '')),
    [isAdmin, isTechnician, canWriteBlock, canAccessMaintenanceBlock]
  );

  const [desktop,setDesktop]=useState(false);
  useEffect(()=>{
    const media=window.matchMedia('(min-width: 1024px)');
    const update=()=>setDesktop(media.matches);
    update();
    media.addEventListener('change',update);
    return ()=>media.removeEventListener('change',update);
  },[]);
  const [loadError,setLoadError]=useState(false);
  const [lastVerified,setLastVerified]=useState('');
  const [showAssets,setShowAssets]=useState(false);
  const requestId=useRef(0);
  const fetchFacilities = useCallback(async (options?: { silent?: boolean }) => {
    const request=++requestId.current; const silent = Boolean(options?.silent);
    if (!silent) setLoading(true);
    try {
      const FACILITY_COLS_EXT =
        'id, ktx, day, phong_khu_vuc, so_bo_giuong, giuong, dieu_hoa, tu, quat, o_cam_dien, remote, bong_tuyp, ban_an, ghe_an, ghi_chu, room_type, is_visible';
      const FACILITY_COLS_CORE =
        'id, ktx, day, phong_khu_vuc, giuong, dieu_hoa, tu, quat, o_cam_dien, remote, bong_tuyp, ban_an, ghe_an, ghi_chu, room_type, is_visible';
      let selectCols: string = FACILITY_COLS_EXT;
      const overridesPromise = fetchBunkOverridesMap().catch(()=>null);
      const PAGE_SIZE = 1000;
      const allData: any[] = [];
      let from = 0;
      for (let page = 0; page < 30; page++) {
        let { data, error } = await supabase
          .from('facilities')
          .select(selectCols)
          .order('day', { ascending: true })
          .order('phong_khu_vuc', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error && selectCols === FACILITY_COLS_EXT && isMissingBunkColumnError(error)) {
          selectCols = FACILITY_COLS_CORE;
          const retry = await supabase
            .from('facilities')
            .select(selectCols)
            .order('day', { ascending: true })
            .order('phong_khu_vuc', { ascending: true })
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          data = retry.data;
          error = retry.error;
        }
        if (error) {
          throw error;
        }
        const chunk = data || [];
        allData.push(...chunk);
        if (chunk.length < PAGE_SIZE) break;
        if(page===29) throw Error('Chưa tải đủ danh mục');
        from += PAGE_SIZE;
      }

      const bunkOverrides = await overridesPromise;
      if(!bunkOverrides)throw Error('Thiếu cấu hình giường');
      const byId = new Map<string, FacilityRow>();
      allData.forEach((r: any, idx: number) => {
        const id = String(r?.id ?? `fac-${idx}`);
        const roomType = (r.room_type || 'accommodation') as 'accommodation' | 'functional';
        const hasNativeBunks = r.so_bo_giuong !== undefined && r.so_bo_giuong !== null;
        const roomKey = buildRoomKey(r?.ktx ?? '', r?.day ?? '', r?.phong_khu_vuc ?? '');
        const resolvedBunks = hasNativeBunks
          ? Math.max(0, Math.floor(Number(r.so_bo_giuong) || 0))
          : bunkOverrides[roomKey] !== undefined
            ? bunkOverrides[roomKey]
            : deriveBunkBedSets(Number(r?.giuong ?? 0), roomType);
        byId.set(id, {
          ...r,
          id,
          so_bo_giuong: resolvedBunks,
          giuong: Number(r?.giuong ?? 0) || 0,
          room_type: roomType,
          is_visible: r.is_visible !== false,
        });
      });
      const fetched: FacilityRow[] = Array.from(byId.values()).sort(
        (a, b) =>
          compareKtxNames(a.ktx || '', b.ktx || '') ||
          naturalSortCompare(a.day || '', b.day || '') ||
          naturalSortCompare(a.phong_khu_vuc || '', b.phong_khu_vuc || '')
      );
      if(request!==requestId.current)return;
      setLoadError(false);
      setLastVerified(new Date().toLocaleTimeString('vi-VN'));
      setRows(fetched);
      if (fetched.length > 0 && !activeKtxRef.current) {
        const firstKtx = Array.from(new Set(fetched.map((r: FacilityRow) => r.ktx).filter(Boolean))).sort(compareKtxNames)[0];
        if (firstKtx) setActiveKtx(firstKtx as string);
      }
    } catch (e: any) {
      if(request===requestId.current)setLoadError(true);
    } finally {
      if(request===requestId.current)setLoading(false);
    }
  }, [supabase]);

  useEffect(() => { fetchFacilities(); }, [fetchFacilities]);

  // Load & subscribe to custom room order (synced across Facilities & 3D Map)
  useEffect(() => {
    let active = true;
    fetchRoomOrderMap(true)
      .then(map => {
        if (active) setRoomOrderMap(map);
      })
      .catch(() => {});
    const onOrderUpdated = (e: Event) => {
      const detail = (e as CustomEvent<RoomOrderMap>).detail;
      if (detail && typeof detail === 'object') {
        setRoomOrderMap(detail);
      } else {
        fetchRoomOrderMap(true).then(m => setRoomOrderMap(m)).catch(() => {});
      }
    };
    window.addEventListener('ktx_room_order_updated', onOrderUpdated);
    return () => {
      active = false;
      window.removeEventListener('ktx_room_order_updated', onOrderUpdated);
    };
  }, []);

  // Load persisted per-KTX Day/Zone order (defaults to 3D campus order with Khu Nhà ăn between Dãy 3 & 4)
  useEffect(() => {
    let active = true;
    fetchDayOrderMap()
      .then(map => {
        if (active) setDayOrderMap(map);
      })
      .catch(() => {});
    const onDayOrderUpdated = (e: Event) => {
      const detail = (e as CustomEvent<DayOrderMap>).detail;
      if (detail && typeof detail === 'object') {
        setDayOrderMap(detail);
      } else {
        fetchDayOrderMap(true).then(m => setDayOrderMap(m)).catch(() => {});
      }
    };
    window.addEventListener('ktx_day_order_updated', onDayOrderUpdated);
    return () => {
      active = false;
      window.removeEventListener('ktx_day_order_updated', onDayOrderUpdated);
    };
  }, []);

  // Realtime: keep facilities list in sync across devices silently via shared hub
  useEffect(() => {
    return subscribeTableChangesDebounced('facilities', () => {
      // Bỏ qua phản hồi lặp từ chính thao tác vừa lưu và không làm gián đoạn khi đang nhập liệu
      if (Date.now() < suppressRealtimeUntilRef.current) return;
      if (isEditingAnyRef.current) return;
      fetchFacilities({ silent: true });
    }, 650);
  }, [fetchFacilities]);

  // ─── Derived KTX tabs from actual DB data ────────────────────────────────
  const {visible:hubVisible}=useHubFilter(currentUser?.id,currentUser?.role==='super_admin');
  const allKtxTabs = Array.from(
    new Set(
      rows
        .map(r => (r.ktx || '').trim())
        .filter(k => k && !k.toLowerCase().includes('tổng') && !k.toLowerCase().includes('tong') && !k.toLowerCase().includes('cơ sở vật chất'))
    )
  ).filter(hubVisible).sort(compareKtxNames);

  const missingFacilityKtxs = structureKtxNames.filter(
    k => hubVisible(k) && k && !(k.startsWith('__') && k.endsWith('__')) && !allKtxTabs.includes(k)
  );

  // If activeKtx not in tabs (e.g. after data load or deleting last room of a tab), reset to first
  useEffect(() => {
    if (allKtxTabs.length > 0 && (!activeKtx || !allKtxTabs.includes(activeKtx))) {
      setActiveKtx(allKtxTabs[0]);
      setFilterDay('');
      setSearchPhong('');
    }
  }, [allKtxTabs, activeKtx]);

  // Apply initial ?ktx=&day= deep-link once KTX tabs load (e.g. clicking "Cập nhật CSVC" from 3D Dining Hall drawer)
  useEffect(() => {
    if (initialQueryAppliedRef.current || allKtxTabs.length === 0 || typeof window === 'undefined') return;
    initialQueryAppliedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const qKtx = (params.get('ktx') || '').trim();
    const qDay = (params.get('day') || '').trim();
    const qOpenDining = params.get('addDining') === '1';

    if (qKtx) {
      const matched = allKtxTabs.find(t => t.toLowerCase() === qKtx.toLowerCase());
      if (matched) setActiveKtx(matched);
    }
    if (qDay) {
      setFilterDay(qDay);
    }
    if (qOpenDining) {
      setShowAddDiningModal(true);
    }
  }, [allKtxTabs]);

  // ─── Derived filter options scoped to active KTX tab ─────────────────────
  const ktxScopedRows = rows.filter(r => r.ktx === activeKtx);
  const allDayOptions = useMemo(() => {
    const rawDays = Array.from(new Set(ktxScopedRows.map(r => r.day).filter(Boolean)));
    return resolveOrderedDaysForKtx(activeKtx, rawDays, dayOrderMap);
  }, [ktxScopedRows, activeKtx, dayOrderMap]);

  const daySummaryItems = useMemo<DaySummaryItem[]>(() => {
    const byDay = new Map<string, DaySummaryItem>();
    for (const r of ktxScopedRows) {
      if (!r.day) continue;
      const cur = byDay.get(r.day) || {
        day: r.day,
        totalRooms: 0,
        functionalCount: 0,
        accommodationCount: 0,
      };
      cur.totalRooms += 1;
      if (r.room_type === 'functional') cur.functionalCount += 1;
      else cur.accommodationCount += 1;
      byDay.set(r.day, cur);
    }
    return allDayOptions.map(
      day =>
        byDay.get(day) || {
          day,
          totalRooms: 0,
          functionalCount: 0,
          accommodationCount: 0,
        }
    );
  }, [ktxScopedRows, allDayOptions]);

  const handleSaveDayOrder = useCallback(
    async (orderedDays: string[]) => {
      if (!activeKtx || savingDayOrder) return;
      setSavingDayOrder(true);
      try {
        const res = await saveKtxDayOrder(activeKtx, orderedDays, dayOrderMap);
        setDayOrderMap(res.map);
        setShowDayOrderModal(false);
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_UPDATE',
            `Cập nhật thứ tự hiển thị các Dãy/Khu vực tại ${activeKtx}: ${orderedDays.join(' → ')}`
          );
        } catch {}
        toast.success(
          res.savedRemote
            ? `Đã lưu thứ tự Dãy (${activeKtx}) và đồng bộ tới mọi thiết bị`
            : `Đã lưu thứ tự Dãy (${activeKtx}) trên trình duyệt này`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
        toast.error(`Không thể lưu thứ tự Dãy: ${msg}`);
      } finally {
        setSavingDayOrder(false);
      }
    },
    [activeKtx, savingDayOrder, dayOrderMap, addLog, currentUser?.email]
  );

  const missingDiningHalls = useMemo(
    () => (activeKtx && ktxScopedRows.length > 0 ? getMissingDiningHalls(ktxScopedRows) : []),
    [activeKtx, ktxScopedRows]
  );

  const getRow3DMapHref = useCallback((row: FacilityRow) => {
    const diningSlot = detectDiningHallSlot(row);
    if (diningSlot) {
      return `/ktx-3d?ktx=${encodeURIComponent(row.ktx)}&landmark=dining-${diningSlot}`;
    }
    return `/ktx-3d?ktx=${encodeURIComponent(row.ktx)}&day=${encodeURIComponent(row.day)}&room=${encodeURIComponent(normalizeRoomLabel(row.phong_khu_vuc))}`;
  }, []);

  const issueCountInKtx = ktxScopedRows.filter(r => hasFacilityIssue(r.ghi_chu)).length;
  const functionalCountInKtx = ktxScopedRows.filter(r => r.room_type === 'functional').length;
  const accommodationCountInKtx = ktxScopedRows.length - functionalCountInKtx;
  const hiddenCountInKtx = ktxScopedRows.filter(r => r.is_visible === false).length;
  const visibleCountInKtx = ktxScopedRows.length - hiddenCountInKtx;
  const nonStandardCountInKtx = ktxScopedRows.filter(r => {
    const isOperational = (r.room_type || 'accommodation') === 'accommodation' && r.is_visible !== false;
    const cap = Number(r.giuong) || 0;
    return isOperational && cap > 0 && cap !== DEFAULT_ROOM_CAPACITY;
  }).length;
  const underStandardCountInKtx = ktxScopedRows.filter(r => {
    const isOperational = (r.room_type || 'accommodation') === 'accommodation' && r.is_visible !== false;
    const cap = Number(r.giuong) || 0;
    return isOperational && cap > 0 && cap < DEFAULT_ROOM_CAPACITY;
  }).length;

  // Detect any Dãy where accommodation rooms have gaps or don't start cleanly at 1..N
  const daysWithRoomNumberGaps = (() => {
    const byDay = new Map<string, FacilityRow[]>();
    for (const r of ktxScopedRows) {
      if (!r.day || !canWriteFacility(r.ktx, r.day)) continue;
      if (r.room_type === 'functional') continue;
      const list = byDay.get(r.day) || [];
      list.push(r);
      byDay.set(r.day, list);
    }
    const gaps: Array<{ day: string; shiftCount: number }> = [];
    for (const [day, list] of byDay.entries()) {
      const sorted = [...list].sort((a, b) =>
        naturalSortCompare(a.phong_khu_vuc || '', b.phong_khu_vuc || '')
      );
      let shiftCount = 0;
      sorted.forEach((r, idx) => {
        const expected = String(idx + 1);
        if (normalizeRoomLabel(r.phong_khu_vuc || '') !== expected) {
          shiftCount++;
        }
      });
      if (shiftCount > 0) {
        gaps.push({ day, shiftCount });
      }
    }
    return gaps.sort((a, b) => naturalSortCompare(a.day, b.day));
  })();

  const openRenumberModal = (targetDay?: string, autoPreview = false) => {
    setRenumberInitDay(targetDay);
    setRenumberAutoPreview(autoPreview);
    setShowRenumberModal(true);
  };

  // ─── Filtered rows — always scoped to activeKtx tab ──────────────────────
  const filteredRows = ktxScopedRows.filter(r => {
    if (filterDay && r.day !== filterDay) return false;
    if (filterRoomType === 'functional' && r.room_type !== 'functional') return false;
    if (filterRoomType === 'accommodation' && r.room_type === 'functional') return false;
    if (filterVisibility === 'hidden' && r.is_visible !== false) return false;
    if (filterVisibility === 'visible' && r.is_visible === false) return false;
    if (onlyIssues && !hasFacilityIssue(r.ghi_chu)) return false;
    if (filterCapacityGap !== 'all') {
      const isOperational = (r.room_type || 'accommodation') === 'accommodation' && r.is_visible !== false;
      const cap = Number(r.giuong) || 0;
      if (!isOperational) return false;
      if (filterCapacityGap === 'zero' && cap !== 0) return false;
      if (filterCapacityGap === 'nonstandard' && (cap <= 0 || cap === DEFAULT_ROOM_CAPACITY)) return false;
    }
    if (searchPhong.trim()) {
      const q = searchPhong.toLowerCase();
      if (
        !r.phong_khu_vuc?.toLowerCase().includes(q) &&
        !r.day?.toLowerCase().includes(q) &&
        !r.ghi_chu?.toLowerCase().includes(q)
      ) {
        return false;
      }
    }
    return true;
  });

  const sortedRows = [...filteredRows].sort((a, b) => {
    if (sortField === 'day') {
      const dayDiff = sortAsc
        ? compareDaysInKtx(a.ktx, a.day || '', b.day || '', dayOrderMap, allDayOptions)
        : compareDaysInKtx(b.ktx, b.day || '', a.day || '', dayOrderMap, allDayOptions);
      if (dayDiff !== 0) return dayDiff;
      return compareRoomsInBuilding(a.ktx, a.day, a.phong_khu_vuc || '', b.phong_khu_vuc || '', roomOrderMap, {
        a: a.room_type,
        b: b.room_type,
      });
    }
    const av = a[sortField];
    const bv = b[sortField];
    let diff = 0;
    if (typeof av === 'number' && typeof bv === 'number') {
      diff = sortAsc ? av - bv : bv - av;
    } else if (typeof av === 'boolean' && typeof bv === 'boolean') {
      diff = sortAsc
        ? (av === bv ? 0 : av ? -1 : 1)
        : (av === bv ? 0 : av ? 1 : -1);
    } else {
      diff = sortAsc
        ? naturalSortCompare(String(av ?? ''), String(bv ?? ''))
        : naturalSortCompare(String(bv ?? ''), String(av ?? ''));
    }
    if (diff !== 0) return diff;
    return (
      compareDaysInKtx(a.ktx, a.day || '', b.day || '', dayOrderMap, allDayOptions) ||
      compareRoomsInBuilding(a.ktx, a.day, a.phong_khu_vuc || '', b.phong_khu_vuc || '', roomOrderMap, {
        a: a.room_type,
        b: b.room_type,
      })
    );
  });

  // Per-building ordered room slots (full Dãy order, unaffected by search/type filters)
  const buildingOrderedRowsMap = (() => {
    const grouped = new Map<string, FacilityRow[]>();
    for (const r of ktxScopedRows) {
      const key = makeBuildingOrderKey(r.ktx, r.day);
      const list = grouped.get(key) || [];
      list.push(r);
      grouped.set(key, list);
    }
    grouped.forEach((list, key) => {
      const [k, d] = key.split('||');
      list.sort((a, b) =>
        compareRoomsInBuilding(k, d, a.phong_khu_vuc || '', b.phong_khu_vuc || '', roomOrderMap, {
          a: a.room_type,
          b: b.room_type,
        })
      );
    });
    return grouped;
  })();

  const canDragReorder = sortField === 'day' && sortAsc && !searchPhong.trim() && filterRoomType === 'all' && filterVisibility === 'all' && !onlyIssues && filterCapacityGap === 'all';

  const hasCustomOrderInActiveKtx = allDayOptions.some(d => {
    if (filterDay && d !== filterDay) return false;
    const key = makeBuildingOrderKey(activeKtx, d);
    return Array.isArray(roomOrderMap[key]) && roomOrderMap[key].length > 0;
  });

  // Metrics calculated from filtered rows — split Operational (visible accommodation) vs Total Assets
  const totals = filteredRows.reduce((acc, r) => {
    METRIC_CARDS.forEach(m => { acc[m.key] = (acc[m.key] || 0) + (r[m.key] || 0); });
    return acc;
  }, {} as Record<string, number>);

  const operationalMetrics = useMemo(() => {
    let opBunks = 0;
    let opCapacity = 0;
    let opRoomsWithBeds = 0;
    let opUninstalledRooms = 0;
    let opUnderStandardRooms = 0;
    let opUnderStandardShortfall = 0;
    let opNonStandardRooms = 0;
    let nonOpBunks = 0;
    let nonOpCapacity = 0;

    const operating = new Set(inventory(filteredRows).rows);
    for (const r of filteredRows) {
      const isOperational = operating.has(r);
      const bunks = Number(r.so_bo_giuong) || 0;
      const cap = Number(r.giuong) || 0;
      if (isOperational) {
        opBunks += bunks;
        opCapacity += cap;
        if (cap > 0) {
          opRoomsWithBeds++;
          if (cap !== DEFAULT_ROOM_CAPACITY) {
            opNonStandardRooms++;
            if (cap < DEFAULT_ROOM_CAPACITY) {
              opUnderStandardRooms++;
              opUnderStandardShortfall += DEFAULT_ROOM_CAPACITY - cap;
            }
          }
        } else {
          opUninstalledRooms++;
        }
      } else {
        nonOpBunks += bunks;
        nonOpCapacity += cap;
      }
    }
    return {
      opBunks,
      opCapacity,
      opRoomsWithBeds,
      opUninstalledRooms,
      opUnderStandardRooms,
      opUnderStandardShortfall,
      opNonStandardRooms,
      nonOpBunks,
      nonOpCapacity,
    };
  }, [filteredRows]);

  // ─── Execute Import (shared by direct new-format import & legacy modal confirm) ──
  const executeFacilityImport = useCallback(
    async (allParsedRows: FacilityExcelRecord[], customCapacityCount: number) => {
      setImporting(true);
      setImportResult(null);
      try {
        // Không xóa dữ liệu ngoài danh sách nhập.
        // Paginated read of existing facilities to support >1,000 rows safely
        const existingData: any[] = [];
        let exFrom = 0;
        const EX_PAGE = 1000;
        for (let p = 0; p < 30; p++) {
          const { data: exChunk, error: fetchErr } = await supabase
            .from('facilities')
            .select('id, ktx, day, phong_khu_vuc')
            .order('id', { ascending: true })
            .range(exFrom, exFrom + EX_PAGE - 1);
          if (fetchErr) throw new Error(fetchErr.message);
          const list = exChunk || [];
          existingData.push(...list);
          if (list.length < EX_PAGE) break;
          if(p===29)throw Error('Chưa đọc hết danh mục, dừng nhập');
          exFrom += EX_PAGE;
        }

        const existingMap = new Map<string, string>();
        existingData.forEach((r: any) =>
          existingMap.set(`${r.ktx}||${r.day}||${r.phong_khu_vuc}`, r.id)
        );
        const toInsert: FacilityExcelRecord[] = [];
        const toUpdate: (FacilityExcelRecord & { id: string })[] = [];
        const importedKeys = new Set<string>();
        allParsedRows.forEach(row => {
          const key = `${row.ktx}||${row.day}||${row.phong_khu_vuc}`;
          if(importedKeys.has(key))throw Error('Trùng phòng trong tệp: '+key);
          importedKeys.add(key);
          const existingId = existingMap.get(key);
          if (existingId) toUpdate.push({ ...row, id: existingId });
          else toInsert.push(row);
        });

        const syncTargets: FacilityExcelRecord[]=[];
        let insertedCount = 0;
        let updatedCount = 0;
        let usedBunkFallback = false;
        const errors: string[] = [];

        if (toInsert.length > 0) {
          for (let i = 0; i < toInsert.length; i += 50) {
            const batch = toInsert.slice(i, i + 50);
            const payload = usedBunkFallback
              ? batch.map(({ so_bo_giuong: _omit, ...rest }) => rest)
              : batch;
            let { error: insertErr } = await supabase.from('facilities').insert(payload);
            if (insertErr && !usedBunkFallback && isMissingBunkColumnError(insertErr)) {
              usedBunkFallback = true;
              const stripped = batch.map(({ so_bo_giuong: _omit, ...rest }) => rest);
              const retry = await supabase.from('facilities').insert(stripped);
              insertErr = retry.error;
            }
            if (insertErr) errors.push(`Insert error: ${insertErr.message}`);
            else {insertedCount += batch.length;syncTargets.push(...batch)}
          }
        }

        if (toUpdate.length > 0) {
          const UPDATE_CHUNK = 10;
          for (let i = 0; i < toUpdate.length; i += UPDATE_CHUNK) {
            const chunk = toUpdate.slice(i, i + UPDATE_CHUNK);
            const results = await Promise.all(
              chunk.map(async row => {
                const { id, ...updateData } = row;
                const payload = usedBunkFallback
                  ? (() => {
                      const { so_bo_giuong: _omit, ...rest } = updateData;
                      return rest;
                    })()
                  : updateData;
                let { error: updateErr } = await supabase
                  .from('facilities')
                  .update(payload).eq('id', id).select('id').single();
                if (updateErr && !usedBunkFallback && isMissingBunkColumnError(updateErr)) {
                  usedBunkFallback = true;
                  const { so_bo_giuong: _omit, ...rest } = updateData;
                  const retry = await supabase.from('facilities').update(rest).eq('id', id).select('id').single();
                  updateErr = retry.error;
                }
                return { row, updateErr };
              })
            );
            for (const { row, updateErr } of results) {
              if (updateErr) {
                errors.push(`Update error (${row.day} - ${row.phong_khu_vuc}): ${updateErr.message}`);
              } else {
                syncTargets.push(row);
                updatedCount++;
              }
            }
          }
        }


        if (usedBunkFallback && syncTargets.length > 0) {
          await saveBunkOverridesBatch(
            syncTargets.map(r => ({
              ktx: r.ktx,
              day: r.day,
              phong_khu_vuc: r.phong_khu_vuc,
              so_bo_giuong: r.so_bo_giuong,
              giuong: r.giuong,
              room_type: r.room_type,
            }))
          );
        }

        // Synchronize beds for imported accommodation rooms in parallel chunks
        for (let i = 0; i < syncTargets.length; i += 10) {
          const batch=syncTargets.slice(i,i+10);
          const results=await Promise.all(batch.map(r=>syncBedsForFacilityRoom(supabase,r)));
          results.forEach((res,j)=>{if(res.failed)errors.push('Chưa đồng bộ giường '+batch[j].day+' / '+batch[j].phong_khu_vuc)});
        }

        if (errors.length > 0) {
          setImportResult({
            success: false,
            message: `Có ${errors.length} lỗi khi nhập hoặc đồng bộ giường. Kiểm tra trước khi thử lại: ${errors.slice(0, 2).join('; ')}`,
            inserted: insertedCount,
            updated: updatedCount,
            customCapacityCount,
          });
        } else {
          setImportResult({
            success: true,
            message: `Import thành công! Đã thêm ${insertedCount} dòng mới, cập nhật ${updatedCount} dòng.`,
            inserted: insertedCount,
            updated: updatedCount,
            customCapacityCount,
          });
          toast.success(`Đã import ${insertedCount + updatedCount} dòng CSVC thành công`);
        }

        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        reloadKtxStructure(true);
        await fetchFacilities();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
      } catch (err: any) {
        setImportResult({
          success: false,
          message: `Lỗi import dữ liệu: ${err.message}`,
          inserted: 0,
          updated: 0,
        });
      } finally {
        setImporting(false);
      }
    },
    [supabase, reloadKtxStructure, fetchFacilities]
  );

  // ─── Import Excel ─────────────────────────────────────────────────────────
  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!isAdmin) {
      toast.error('Chỉ Quản trị viên (Admin) mới có quyền Import Excel hàng loạt.');
      return;
    }
    setImporting(true);
    setImportResult(null);
    try {
      const [arrayBuffer, XLSX, { parseFacilityWorkbook, finalizeParsedFacilityRows }] = await Promise.all([
        file.arrayBuffer(), import('xlsx'), import('@/lib/facilityExcel'),
      ]);
      const workbook = XLSX.read(arrayBuffer, { type: 'array' });
      const parsed = parseFacilityWorkbook(workbook, activeKtx || 'KTX Phước Vĩnh Tây');

      if (parsed.draftRows.length === 0) {
        setImportResult({
          success: false,
          message: `Không tìm thấy dữ liệu hợp lệ trong file. Kiểm tra lại file Excel (sheet: ${workbook.SheetNames.join(', ')}).`,
          inserted: 0,
          updated: 0,
        });
        setImporting(false);
        return;
      }

      if (parsed.needsLegacyBedConfirmation) {
        setPendingLegacyImport({
          draftRows: parsed.draftRows,
          legacyRowCount: parsed.legacyRowCount,
          sampleValues: parsed.sampleLegacyValues,
          recommendedMode: parsed.recommendedLegacyMode,
        });
        setImporting(false);
        return;
      }

      const { records, customCapacityCount } = finalizeParsedFacilityRows(parsed.draftRows, 'capacity');
      await executeFacilityImport(records, customCapacityCount);
    } catch (err: any) {
      setImportResult({
        success: false,
        message: `Lỗi đọc file: ${err.message}`,
        inserted: 0,
        updated: 0,
      });
      setImporting(false);
    }
  };

  const loadExcelTools = async () => {
    try {
      return await import('@/lib/facilityExcel');
    } catch {
      toast.error('Không tải được công cụ Excel. Kiểm tra kết nối và thử lại.');
      return null;
    }
  };

  const handleConfirmLegacyImport = async (mode: LegacyBedInterpretation) => {
    if (!pendingLegacyImport) return;
    const excel = await loadExcelTools();
    if (!excel) return;
    const { finalizeParsedFacilityRows } = excel;
    const { draftRows } = pendingLegacyImport;
    setPendingLegacyImport(null);
    const { records, customCapacityCount } = finalizeParsedFacilityRows(draftRows, mode);
    await executeFacilityImport(records, customCapacityCount);
  };

  // ─── Download Standard Excel Template ─────────────────────────────────────
  const handleDownloadTemplate = async () => {
    const excel = await loadExcelTools();
    if (!excel) return;
    const { downloadFacilityTemplateExcel } = excel;
    const ok = downloadFacilityTemplateExcel(activeKtx || 'KTX Phước Vĩnh Tây');
    if (ok) {
      toast.success('Đã tải file mẫu Excel chuẩn 17 cột (có sẵn công thức Giường tầng × 2)');
    }
  };

  // ─── Export Excel ─────────────────────────────────────────────────────────
  const handleExportExcel = async () => {
    if(loadError||loading)return toast.error('Chưa tải đủ dữ liệu để xuất');
    const filterLabel = activeKtx ? `_${activeKtx.replace(/\s+/g, '')}` : '';
    const fileName = `CSVC_KTX_PhuocVinhTay${filterLabel}_${getVNDateString()}.xlsx`;
    const excel = await loadExcelTools();
    if (!excel) return;
    excel.exportFacilitiesToExcel(sortedRows, fileName, totals);
  };

  // ─── Add row ──────────────────────────────────────────────────────────────
  const handleAddRow = async (newRow: Omit<FacilityRow, 'id'>, keepOpen = false): Promise<boolean> => {
    if (!canWriteFacility(newRow.ktx, newRow.day)) {
      toast.error(`Bạn không có quyền thêm phòng tại ${newRow.ktx} - ${newRow.day}.`);
      return false;
    }
    setAddingRow(true);
    try {
      let usedFallback = false;
      let { data, error } = await supabase.from('facilities').insert(newRow).select().single();
      if (error && isMissingBunkColumnError(error)) {
        usedFallback = true;
        const { so_bo_giuong: _omit, ...fallbackRow } = newRow;
        const retry = await supabase.from('facilities').insert(fallbackRow).select().single();
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        toast.error(`Lỗi thêm phòng: ${error.message}`);
        return false;
      }
      if (data) {
        if (usedFallback) {
          await saveBunkOverridesBatch([
            {
              ktx: newRow.ktx,
              day: newRow.day,
              phong_khu_vuc: newRow.phong_khu_vuc,
              so_bo_giuong: newRow.so_bo_giuong,
              giuong: newRow.giuong,
              room_type: newRow.room_type,
            },
          ]);
        }
        await syncBedsForFacilityRoom(supabase, data as FacilityRow);
        const insertedRow: FacilityRow = {
          ...(data as any),
          so_bo_giuong: newRow.so_bo_giuong,
          giuong: Number((data as any).giuong ?? newRow.giuong) || 0,
          room_type: ((data as any).room_type || 'accommodation') as 'accommodation' | 'functional',
          is_visible: (data as any).is_visible !== false,
        };
        setRows(prev =>
          prev.some(r => r.id === insertedRow.id)
            ? prev.map(r => (r.id === insertedRow.id ? insertedRow : r))
            : [...prev, insertedRow]
        );
        setActiveKtx(insertedRow.ktx);
        setFilterDay('');
        setSearchPhong('');
        if (!keepOpen) {
          setShowAddModal(false);
          setAddModalInitialKtx(null);
        }
        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        reloadKtxStructure(true);
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_CREATE',
            `Thêm phòng: ${insertedRow.ktx} · ${insertedRow.day} · ${insertedRow.phong_khu_vuc} (${insertedRow.so_bo_giuong} bộ giường tầng / ${insertedRow.giuong} chỗ, ${insertedRow.room_type === 'functional' ? 'Phòng chức năng' : 'Phòng ở'})`
          );
        } catch {}
        toast.success(`Đã thêm ${insertedRow.phong_khu_vuc} (${insertedRow.ktx} - ${insertedRow.day})`);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
        return true;
      }
      return false;
    } catch (e: any) {
      toast.error(`Lỗi thêm phòng: ${e.message}`);
      return false;
    } finally {
      setAddingRow(false);
    }
  };

  // ─── Edit row ─────────────────────────────────────────────────────────────
  const startEdit = (row: FacilityRow) => {
    if (!canWriteFacility(row.ktx, row.day)) {
      toast.error(`Bạn không có quyền chỉnh sửa phòng tại ${row.ktx} - ${row.day}.`);
      return;
    }
    const bunks = Number(row.so_bo_giuong ?? deriveBunkBedSets(row.giuong, row.room_type)) || 0;
    const cap = Number(row.giuong) || 0;
    setEditingId(row.id);
    setEditAutoLinkCap(cap === bunks * 2);
    setEditingRow({
      id: row.id,
      phong_khu_vuc: row.phong_khu_vuc || '',
      so_bo_giuong: bunks,
      giuong: cap,
      dieu_hoa: row.dieu_hoa,
      tu: row.tu,
      quat: row.quat,
      o_cam_dien: row.o_cam_dien,
      remote: row.remote,
      bong_tuyp: row.bong_tuyp,
      ban_an: row.ban_an,
      ghe_an: row.ghe_an,
      ghi_chu: row.ghi_chu || '',
      room_type: row.room_type || 'accommodation',
      is_visible: row.is_visible !== false,
    });
    setSaveError(null);
  };

  const handleEditNumericChange = (field: keyof EditingRow, rawValue: number) => {
    const val = Math.max(0, Math.floor(Number.isFinite(rawValue) ? rawValue : 0));
    if (field === 'so_bo_giuong') {
      setEditingRow(r => {
        if (!r) return r;
        return {
          ...r,
          so_bo_giuong: val,
          ...(editAutoLinkCap ? { giuong: val * 2 } : {}),
        };
      });
    } else if (field === 'giuong') {
      setEditAutoLinkCap(false);
      setEditingRow(r => (r ? { ...r, giuong: val } : r));
    } else {
      setEditingRow(r => (r ? { ...r, [field]: val } : r));
    }
  };

  const handleEditRoomTypeChange = (nextType: 'accommodation' | 'functional') => {
    setEditingRow(r => {
      if (!r) return r;
      return { ...r, room_type: nextType };
    });
  };

  const cancelEdit = () => { setEditingId(null); setEditingRow(null); setSaveError(null); };

  const getRoomOccupantCount = useCallback(
    (ktx: string, day: string, room: string) => {
      const k = (ktx || '').trim();
      const d = (day || '').trim();
      const r = normalizeRoomLabel(room);
      if (!k || !d || !r) return 0;
      return workers.filter(
        w =>
          !(w.ngayRaKTX || '').trim() &&
          !w.ghiChu?.includes('[CHECKOUT]') &&
          (w.ktx || '').trim() === k &&
          (w.day || '').trim() === d &&
          normalizeRoomLabel(w.phongSo) === r
      ).length;
    },
    [workers]
  );

  const saveEdit = async (options?: { editNext?: boolean }) => {
    if (!editingRow) return;
    const targetRow = rows.find(r => r.id === editingRow.id);
    if (targetRow && !canWriteFacility(targetRow.ktx, targetRow.day)) {
      toast.error(`Bạn không có quyền chỉnh sửa phòng tại ${targetRow.ktx} - ${targetRow.day}.`);
      return;
    }

    const nextRoomName = (editingRow.phong_khu_vuc || '').trim();
    if (!nextRoomName || !normalizeRoomLabel(nextRoomName)) {
      const msg = 'Tên phòng/khu vực không được để trống.';
      setSaveError(msg);
      toast.error(msg);
      return;
    }

    const roomNameChanged = Boolean(targetRow && nextRoomName !== (targetRow.phong_khu_vuc || '').trim());
    if (targetRow && roomNameChanged) {
      const nextNorm = normalizeRoomLabel(nextRoomName);
      const duplicate = rows.find(
        r =>
          r.id !== targetRow.id &&
          (r.ktx || '').trim() === (targetRow.ktx || '').trim() &&
          (r.day || '').trim() === (targetRow.day || '').trim() &&
          normalizeRoomLabel(r.phong_khu_vuc || '') === nextNorm
      );
      if (duplicate) {
        const msg = `Tên phòng "${nextRoomName}" bị trùng với "${duplicate.phong_khu_vuc}" trong ${targetRow.day}. Nếu muốn dồn/đánh lại số cả dãy, hãy dùng nút "Đổi tên / Đánh số phòng".`;
        setSaveError(msg);
        toast.error(msg);
        return;
      }
    }

    if (targetRow) {
      const occupantCount = getRoomOccupantCount(targetRow.ktx, targetRow.day, targetRow.phong_khu_vuc);
      if (editingRow.room_type === 'functional' && occupantCount > 0) {
        const msg = `Phòng ${targetRow.phong_khu_vuc} đang có ${occupantCount} công nhân ở. Hãy chuyển phòng trước khi đổi sang Phòng chức năng.`;
        setSaveError(msg);
        toast.error(msg);
        return;
      }
      const nextBeds = Number(editingRow.giuong) || 0;
      if (editingRow.room_type === 'accommodation' && nextBeds < occupantCount) {
        const msg = `Sức chứa mới (${nextBeds} chỗ) nhỏ hơn số công nhân đang ở (${occupantCount} người). Hãy chuyển bớt người trước khi giảm sức chứa.`;
        setSaveError(msg);
        toast.error(msg);
        return;
      }
      if (editingRow.is_visible === false && targetRow.is_visible !== false && occupantCount > 0) {
        const msg = `Phòng ${targetRow.phong_khu_vuc} đang có ${occupantCount} công nhân lưu trú. Vui lòng chuyển công nhân ra trước khi ẩn phòng khỏi sơ đồ.`;
        setSaveError(msg);
        toast.error(msg);
        return;
      }
    }

    const currentSortedIdx = sortedRows.findIndex(r => r.id === editingRow.id);
    const nextEditableRow =
      options?.editNext && currentSortedIdx >= 0
        ? sortedRows.slice(currentSortedIdx + 1).find(r => canWriteFacility(r.ktx, r.day)) || null
        : null;

    setSaving(true);
    setSaveError(null);
    suppressRealtimeUntilRef.current = Date.now() + 3500;
    try {
      let renameSummary: { updatedWorkers: number; updatedBeds: number } | null = null;
      if (targetRow && roomNameChanged) {
        renameSummary = await cascadeRenameRooms(
          supabase,
          [
            {
              facilityId: targetRow.id,
              ktx: targetRow.ktx,
              day: targetRow.day,
              oldName: targetRow.phong_khu_vuc,
              newName: nextRoomName,
              oldRoomType: targetRow.room_type,
              newRoomType: editingRow.room_type,
              giuong: Math.max(0, Math.floor(Number(editingRow.giuong) || 0)),
              is_visible: editingRow.is_visible,
            },
          ],
          rows
        );
      }

      const updatePayload: Record<string, any> = {};
      NUMERIC_FIELDS.forEach(f => { updatePayload[f as string] = Math.max(0, Math.floor(Number(editingRow[f]) || 0)); });
      updatePayload['phong_khu_vuc'] = nextRoomName;
      updatePayload['ghi_chu'] = editingRow.ghi_chu;
      updatePayload['room_type'] = editingRow.room_type;
      updatePayload['is_visible'] = editingRow.is_visible;

      let usedFallback = false;
      let { error } = await supabase.from('facilities').update(updatePayload).eq('id', editingRow.id);
      if (error && isMissingBunkColumnError(error)) {
        usedFallback = true;
        const { so_bo_giuong: _omit, ...fallbackPayload } = updatePayload;
        const retry = await supabase.from('facilities').update(fallbackPayload).eq('id', editingRow.id);
        error = retry.error;
      }

      if (error) setSaveError(error.message);
      else {
        if (usedFallback && targetRow) {
          await saveBunkOverridesBatch([
            {
              ktx: targetRow.ktx,
              day: targetRow.day,
              phong_khu_vuc: nextRoomName,
              so_bo_giuong: updatePayload['so_bo_giuong'],
              giuong: updatePayload['giuong'],
              room_type: editingRow.room_type,
            },
          ]);
        }
        const updatedRow = targetRow ? ({ ...targetRow, ...updatePayload } as FacilityRow) : null;
        const bedSyncNeeded = Boolean(
          updatedRow &&
            targetRow &&
            (targetRow.giuong !== updatePayload['giuong'] ||
              targetRow.room_type !== editingRow.room_type ||
              targetRow.is_visible !== editingRow.is_visible ||
              roomNameChanged)
        );
        if (updatedRow && bedSyncNeeded) {
          await syncBedsForFacilityRoom(supabase, updatedRow);
        }
        setRows(prev => prev.map(r => r.id === editingRow.id ? { ...r, ...updatePayload } as FacilityRow : r));

        if (nextEditableRow) {
          startEdit(nextEditableRow);
          if (typeof window !== 'undefined') {
            requestAnimationFrame(() => {
              const el = document.querySelector<HTMLInputElement>(
                `[data-single-edit-id="${nextEditableRow.id}"][data-single-edit-field="so_bo_giuong"]`
              );
              if (el) {
                el.focus();
                el.select();
                el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              }
            });
          }
        } else {
          setEditingId(null);
          setEditingRow(null);
        }

        try {
          const roomLabel = targetRow
            ? roomNameChanged
              ? `${targetRow.ktx} · ${targetRow.day} · ${targetRow.phong_khu_vuc} → ${nextRoomName}`
              : `${targetRow.ktx} · ${targetRow.day} · ${nextRoomName}`
            : editingRow.id;
          addLog(
            currentUser?.email || 'system',
            'FACILITY_UPDATE',
            `Cập nhật CSVC phòng: ${roomLabel} (${updatePayload['so_bo_giuong']} bộ giường tầng / ${updatePayload['giuong']} chỗ, ${editingRow.room_type === 'functional' ? 'Phòng chức năng' : 'Phòng ở'}, ${editingRow.is_visible ? 'Hiện sơ đồ' : 'Ẩn sơ đồ'})`
          );
        } catch {}
        if (roomNameChanged) {
          await refreshWorkers();
          toast.success(
            `Đã đổi tên phòng thành "${nextRoomName}"${
              renameSummary && renameSummary.updatedWorkers > 0
                ? ` & đồng bộ ${renameSummary.updatedWorkers} công nhân`
                : ' & đồng bộ sơ đồ giường, 3D'
            }`
          );
        } else {
          toast.success(
            nextEditableRow
              ? `Đã lưu ${targetRow?.phong_khu_vuc || ''} → chuyển sang ${nextEditableRow.phong_khu_vuc}`
              : `Đã lưu ${targetRow?.phong_khu_vuc || 'phòng'}${bedSyncNeeded ? ' và đồng bộ giường' : ''}`
          );
        }
        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        reloadKtxStructure(true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
      }
    } catch (e: any) {
      setSaveError(e.message);
      toast.error(e.message || 'Không thể cập nhật phòng');
    } finally {
      setSaving(false);
    }
  };

  const handleSingleEditKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!saving) void saveEdit({ editNext: true });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEdit();
    }
  };

  // ─── Excel-style Multi-Row Quick Edit Mode ────────────────────────────────
  const buildBaseQuickDraft = useCallback((row: FacilityRow): QuickRowDraft => {
    const bunks = Number(row.so_bo_giuong ?? deriveBunkBedSets(row.giuong, row.room_type)) || 0;
    const cap = Number(row.giuong) || 0;
    return {
      so_bo_giuong: bunks,
      giuong: cap,
      dieu_hoa: Number(row.dieu_hoa) || 0,
      tu: Number(row.tu) || 0,
      quat: Number(row.quat) || 0,
      o_cam_dien: Number(row.o_cam_dien) || 0,
      remote: Number(row.remote) || 0,
      bong_tuyp: Number(row.bong_tuyp) || 0,
      ban_an: Number(row.ban_an) || 0,
      ghe_an: Number(row.ghe_an) || 0,
      ghi_chu: row.ghi_chu || '',
      autoLinkCap: cap === bunks * 2,
    };
  }, []);

  const isQuickRowDirty = useCallback(
    (row: FacilityRow): boolean => {
      const draft = quickDrafts[row.id];
      if (!draft) return false;
      const base = buildBaseQuickDraft(row);
      return (
        draft.so_bo_giuong !== base.so_bo_giuong ||
        draft.giuong !== base.giuong ||
        draft.dieu_hoa !== base.dieu_hoa ||
        draft.tu !== base.tu ||
        draft.quat !== base.quat ||
        draft.o_cam_dien !== base.o_cam_dien ||
        draft.remote !== base.remote ||
        draft.bong_tuyp !== base.bong_tuyp ||
        draft.ban_an !== base.ban_an ||
        draft.ghe_an !== base.ghe_an ||
        draft.ghi_chu !== base.ghi_chu
      );
    },
    [quickDrafts, buildBaseQuickDraft]
  );

  const quickDirtyRows = useMemo(
    () => rows.filter(r => isQuickRowDirty(r)),
    [rows, isQuickRowDirty]
  );

  const toggleQuickEditMode = useCallback(() => {
    setQuickEditMode(prev => {
      if (!prev) {
        setEditingId(null);
        setEditingRow(null);
        setSaveError(null);
        setQuickDrafts({});
        return true;
      }
      setQuickDrafts({});
      return false;
    });
  }, []);

  const updateQuickDraftNumeric = useCallback(
    (row: FacilityRow, field: keyof EditingRow, rawValue: number) => {
      const val = Math.max(0, Math.floor(Number.isFinite(rawValue) ? rawValue : 0));
      setQuickDrafts(prev => {
        const cur = prev[row.id] ?? buildBaseQuickDraft(row);
        if (field === 'so_bo_giuong') {
          return {
            ...prev,
            [row.id]: {
              ...cur,
              so_bo_giuong: val,
              ...(cur.autoLinkCap ? { giuong: val * 2 } : {}),
            },
          };
        }
        if (field === 'giuong') {
          return {
            ...prev,
            [row.id]: {
              ...cur,
              giuong: val,
              autoLinkCap: false,
            },
          };
        }
        return {
          ...prev,
          [row.id]: {
            ...cur,
            [field]: val,
          },
        };
      });
    },
    [buildBaseQuickDraft]
  );

  const updateQuickDraftNote = useCallback(
    (row: FacilityRow, noteVal: string) => {
      setQuickDrafts(prev => {
        const cur = prev[row.id] ?? buildBaseQuickDraft(row);
        return {
          ...prev,
          [row.id]: {
            ...cur,
            ghi_chu: noteVal,
          },
        };
      });
    },
    [buildBaseQuickDraft]
  );

  const handleQuickGridKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>, rowIdx: number, colIdx: number) => {
      if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        for (let nextR = rowIdx + 1; nextR < sortedRows.length; nextR++) {
          const nextEl = document.querySelector<HTMLInputElement>(
            `[data-qe-row="${nextR}"][data-qe-col="${colIdx}"]`
          );
          if (nextEl) {
            nextEl.focus();
            nextEl.select();
            nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            return;
          }
        }
      } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
        e.preventDefault();
        for (let prevR = rowIdx - 1; prevR >= 0; prevR--) {
          const prevEl = document.querySelector<HTMLInputElement>(
            `[data-qe-row="${prevR}"][data-qe-col="${colIdx}"]`
          );
          if (prevEl) {
            prevEl.focus();
            prevEl.select();
            prevEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            return;
          }
        }
      } else if (e.key === 'Escape') {
        e.currentTarget.blur();
      }
    },
    [sortedRows.length]
  );

  const handleSaveQuickEditAll = useCallback(async () => {
    const dirtyTargets = quickDirtyRows.filter(r => canWriteFacility(r.ktx, r.day));
    if (dirtyTargets.length === 0) {
      toast.info('Chưa có thay đổi nào để lưu.');
      return;
    }

    // Safety guard: prevent capacity reduction below live occupant count
    const violated = dirtyTargets
      .filter(r => (r.room_type || 'accommodation') === 'accommodation')
      .map(r => {
        const d = quickDrafts[r.id];
        const occ = getRoomOccupantCount(r.ktx, r.day, r.phong_khu_vuc);
        return { row: r, nextCap: d ? d.giuong : r.giuong, occ };
      })
      .filter(x => x.nextCap < x.occ);

    if (violated.length > 0) {
      const preview = violated
        .slice(0, 3)
        .map(v => `${v.row.day} · ${v.row.phong_khu_vuc} (đang ở ${v.occ} > sức chứa mới ${v.nextCap})`)
        .join(', ');
      toast.error(
        `Không thể lưu vì ${violated.length} phòng có sức chứa nhỏ hơn số người đang ở: ${preview}${violated.length > 3 ? '...' : ''}.`
      );
      return;
    }

    setSavingQuickAll(true);
    suppressRealtimeUntilRef.current = Date.now() + 5000;
    try {
      let usedFallback = false;
      const updatedMap = new Map<string, Partial<FacilityRow>>();
      const fallbackBunkItems: Array<{
        ktx: string;
        day: string;
        phong_khu_vuc: string;
        so_bo_giuong: number;
        giuong: number;
        room_type: 'accommodation' | 'functional';
      }> = [];
      const roomsNeedingBedSync: FacilityRow[] = [];

      const CONCURRENCY = 8;
      for (let i = 0; i < dirtyTargets.length; i += CONCURRENCY) {
        const chunk = dirtyTargets.slice(i, i + CONCURRENCY);
        await Promise.all(
          chunk.map(async row => {
            const d = quickDrafts[row.id];
            if (!d) return;
            const payload: Record<string, any> = {
              so_bo_giuong: d.so_bo_giuong,
              giuong: d.giuong,
              dieu_hoa: d.dieu_hoa,
              tu: d.tu,
              quat: d.quat,
              o_cam_dien: d.o_cam_dien,
              remote: d.remote,
              bong_tuyp: d.bong_tuyp,
              ban_an: d.ban_an,
              ghe_an: d.ghe_an,
              ghi_chu: d.ghi_chu,
            };

            const writePayload = usedFallback
              ? (() => {
                  const { so_bo_giuong: _omit, ...rest } = payload;
                  return rest;
                })()
              : payload;

            let { error } = await supabase.from('facilities').update(writePayload).eq('id', row.id);
            if (error && !usedFallback && isMissingBunkColumnError(error)) {
              usedFallback = true;
              const { so_bo_giuong: _omit, ...rest } = payload;
              const retry = await supabase.from('facilities').update(rest).eq('id', row.id);
              error = retry.error;
            }
            if (error) throw error;

            if (usedFallback) {
              fallbackBunkItems.push({
                ktx: row.ktx,
                day: row.day,
                phong_khu_vuc: row.phong_khu_vuc,
                so_bo_giuong: d.so_bo_giuong,
                giuong: d.giuong,
                room_type: row.room_type,
              });
            }
            updatedMap.set(row.id, payload as Partial<FacilityRow>);
            if (row.giuong !== d.giuong) {
              roomsNeedingBedSync.push({ ...row, ...payload } as FacilityRow);
            }
          })
        );
      }

      if (fallbackBunkItems.length > 0) {
        await saveBunkOverridesBatch(fallbackBunkItems);
      }
      for (const room of roomsNeedingBedSync) {
        await syncBedsForFacilityRoom(supabase, room);
      }

      setRows(prev =>
        prev.map(r => (updatedMap.has(r.id) ? ({ ...r, ...updatedMap.get(r.id) } as FacilityRow) : r))
      );
      setQuickDrafts({});

      try {
        const sampleRooms = dirtyTargets
          .slice(0, 4)
          .map(r => `${r.day}·${r.phong_khu_vuc}`)
          .join(', ');
        addLog(
          currentUser?.email || 'system',
          'FACILITY_UPDATE',
          `Nhập nhanh hàng loạt ${dirtyTargets.length} phòng (${activeKtx}): ${sampleRooms}${dirtyTargets.length > 4 ? '...' : ''}`
        );
      } catch {}

      invalidateFacilitiesCache();
      invalidateKtxStructureCache();
      reloadKtxStructure(true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
      }

      const msg = `Đã lưu nhanh thành công ${dirtyTargets.length} phòng${roomsNeedingBedSync.length > 0 ? ` & đồng bộ giường cho ${roomsNeedingBedSync.length} phòng` : ''}!`;
      setBulkActionSuccess(msg);
      setTimeout(() => setBulkActionSuccess(null), 6000);
      toast.success(msg);
    } catch (err: any) {
      toast.error(err?.message || 'Lỗi khi lưu hàng loạt dữ liệu phòng');
    } finally {
      setSavingQuickAll(false);
    }
  }, [
    quickDirtyRows,
    quickDrafts,
    canWriteFacility,
    getRoomOccupantCount,
    supabase,
    addLog,
    currentUser,
    activeKtx,
    reloadKtxStructure,
  ]);

  // ─── Batch Rename & Renumber Rooms (per Dãy) ──────────────────────────────
  const handleBatchRenameRooms = useCallback(
    async (ops: RoomRenameOp[]) => {
      if (ops.length === 0) return;
      const unauthorized = ops.find(op => !canWriteFacility(op.ktx, op.day));
      if (unauthorized) {
        toast.error(`Bạn không có quyền đổi tên phòng tại ${unauthorized.ktx} - ${unauthorized.day}.`);
        return;
      }
      setRenumbering(true);
      try {
        const summary = await cascadeRenameRooms(supabase, ops, rows);
        await fetchFacilities();
        await refreshWorkers();
        reloadKtxStructure(true);
        setShowRenumberModal(false);
        setEditingId(null);
        setEditingRow(null);

        const uniqueDays = Array.from(new Set(ops.map(o => o.day).filter(Boolean))).sort(naturalSortCompare);
        const dayLabel =
          uniqueDays.length > 0
            ? `${ops[0]?.ktx || activeKtx} · ${uniqueDays.join(', ')}`
            : activeKtx;
        const previewText = ops
          .slice(0, 4)
          .map(o => `${o.oldName}→${o.newName}`)
          .join(', ');
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_UPDATE',
            `Đổi tên / đánh lại số ${summary.renamedRooms} phòng tại ${dayLabel} (${previewText}${ops.length > 4 ? '...' : ''}; đồng bộ ${summary.updatedWorkers} công nhân, ${summary.updatedBeds} giường)`
          );
        } catch {}

        const msg = `Đã đổi tên ${summary.renamedRooms} phòng tại ${dayLabel}${
          summary.updatedWorkers > 0 ? ` và đồng bộ ${summary.updatedWorkers} công nhân` : ''
        }.`;
        setBulkActionSuccess(msg);
        setTimeout(() => setBulkActionSuccess(null), 7000);
        toast.success(msg);
      } catch (err: any) {
        toast.error(err?.message || 'Lỗi khi đổi tên / đánh lại số phòng');
      } finally {
        setRenumbering(false);
      }
    },
    [supabase, rows, canWriteFacility, fetchFacilities, refreshWorkers, reloadKtxStructure, addLog, currentUser, activeKtx]
  );

  // ─── Custom Room Position / Drag-and-Drop Reordering (synced with 3D Map) ──
  const persistBuildingSequence = useCallback(
    async (ktx: string, day: string, nextSequence: string[], successMessage: string) => {
      setReordering(true);
      const key = makeBuildingOrderKey(ktx, day);
      const optimistic: RoomOrderMap = { ...roomOrderMap, [key]: nextSequence };
      setRoomOrderMap(optimistic);
      try {
        const res = await saveBuildingRoomOrder(ktx, day, nextSequence, roomOrderMap);
        setRoomOrderMap(res.data);
        toast.success(
          res.savedRemote
            ? `${successMessage} (đã đồng bộ sang Bản đồ 3D)`
            : `${successMessage} (đã lưu trên máy này)`
        );
      } catch {
        toast.error('Không thể lưu thứ tự phòng');
      } finally {
        setReordering(false);
      }
    },
    [roomOrderMap]
  );

  const handleMoveRoomStep = useCallback(
    async (row: FacilityRow, delta: -1 | 1) => {
      if (!canWriteFacility(row.ktx, row.day)) {
        toast.error(`Bạn không có quyền sắp xếp phòng tại ${row.ktx} - ${row.day}.`);
        return;
      }
      if (sortField !== 'day' || !sortAsc) {
        setSortField('day');
        setSortAsc(true);
      }
      const key = makeBuildingOrderKey(row.ktx, row.day);
      const siblings = buildingOrderedRowsMap.get(key) || [];
      const currentNames = siblings.map(s => s.phong_khu_vuc);
      const nextSeq = moveRoomByStep(currentNames, row.phong_khu_vuc, delta);
      const newPos = nextSeq.indexOf(normalizeRoomLabel(row.phong_khu_vuc)) + 1;
      await persistBuildingSequence(
        row.ktx,
        row.day,
        nextSeq,
        `Đã chuyển ${row.phong_khu_vuc} sang vị trí #${newPos} · ${row.day}`
      );
    },
    [buildingOrderedRowsMap, canWriteFacility, persistBuildingSequence, sortAsc, sortField]
  );

  const handleMoveRoomToTop = useCallback(
    async (row: FacilityRow) => {
      if (!canWriteFacility(row.ktx, row.day)) {
        toast.error(`Bạn không có quyền sắp xếp phòng tại ${row.ktx} - ${row.day}.`);
        return;
      }
      if (sortField !== 'day' || !sortAsc) {
        setSortField('day');
        setSortAsc(true);
      }
      const key = makeBuildingOrderKey(row.ktx, row.day);
      const siblings = buildingOrderedRowsMap.get(key) || [];
      const currentNames = siblings.map(s => s.phong_khu_vuc);
      const nextSeq = moveRoomToStart(currentNames, row.phong_khu_vuc);
      await persistBuildingSequence(
        row.ktx,
        row.day,
        nextSeq,
        `Đã đưa ${row.phong_khu_vuc} lên đầu ${row.day} (#1)`
      );
    },
    [buildingOrderedRowsMap, canWriteFacility, persistBuildingSequence, sortAsc, sortField]
  );

  const handleDropRoomRow = useCallback(
    async (sourceId: string, targetRow: FacilityRow) => {
      const sourceRow = rows.find(r => r.id === sourceId);
      setDragRowId(null);
      setDragOverRowId(null);
      if (!sourceRow || sourceRow.id === targetRow.id) return;
      if (sourceRow.ktx !== targetRow.ktx || sourceRow.day !== targetRow.day) {
        toast.info('Chỉ hỗ trợ kéo thả đổi vị trí các phòng trong cùng một Dãy.');
        return;
      }
      if (!canWriteFacility(targetRow.ktx, targetRow.day)) {
        toast.error(`Bạn không có quyền sắp xếp phòng tại ${targetRow.ktx} - ${targetRow.day}.`);
        return;
      }
      const key = makeBuildingOrderKey(targetRow.ktx, targetRow.day);
      const siblings = buildingOrderedRowsMap.get(key) || [];
      const currentNames = siblings.map(s => s.phong_khu_vuc);
      const targetIndex = siblings.findIndex(s => s.id === targetRow.id);
      if (targetIndex === -1) return;
      const nextSeq = reorderRoomSequence(currentNames, sourceRow.phong_khu_vuc, targetIndex);
      await persistBuildingSequence(
        targetRow.ktx,
        targetRow.day,
        nextSeq,
        `Đã di chuyển ${sourceRow.phong_khu_vuc} tới vị trí #${targetIndex + 1} · ${targetRow.day}`
      );
    },
    [buildingOrderedRowsMap, canWriteFacility, persistBuildingSequence, rows]
  );

  const handleMoveAllFunctionalToTop = useCallback(async () => {
    const targetDays = filterDay ? [filterDay] : allDayOptions;
    const nextMap: RoomOrderMap = { ...roomOrderMap };
    let movedDaysCount = 0;

    for (const day of targetDays) {
      if (!canWriteFacility(activeKtx, day)) continue;
      const key = makeBuildingOrderKey(activeKtx, day);
      const siblings = buildingOrderedRowsMap.get(key) || [];
      const hasFunc = siblings.some(s => s.room_type === 'functional');
      if (!hasFunc) continue;
      const nextSeq = buildFunctionalFirstSequence(
        siblings.map(s => ({ roomName: s.phong_khu_vuc, roomType: s.room_type }))
      );
      nextMap[key] = nextSeq;
      movedDaysCount++;
    }

    if (movedDaysCount === 0) {
      toast.info('Không có phòng chức năng nào trong phạm vi hiện tại để đưa lên đầu.');
      return;
    }

    if (sortField !== 'day' || !sortAsc) {
      setSortField('day');
      setSortAsc(true);
    }

    setReordering(true);
    setRoomOrderMap(nextMap);
    try {
      const res = await saveRoomOrderMap(nextMap);
      setRoomOrderMap(res.data);
      const msg = `Đã đưa tất cả Phòng chức năng lên vị trí #1 tại ${movedDaysCount} Dãy (đồng bộ Bản đồ 3D).`;
      toast.success(msg);
      setBulkActionSuccess(msg);
      setTimeout(() => setBulkActionSuccess(null), 6000);
    } catch {
      toast.error('Không thể lưu thứ tự phòng chức năng');
    } finally {
      setReordering(false);
    }
  }, [activeKtx, allDayOptions, buildingOrderedRowsMap, canWriteFacility, filterDay, roomOrderMap, sortAsc, sortField]);

  const handleResetRoomOrder = useCallback(async () => {
    const targetDays = filterDay ? [filterDay] : allDayOptions;
    const nextMap: RoomOrderMap = { ...roomOrderMap };
    let cleared = 0;
    for (const day of targetDays) {
      if (!canWriteFacility(activeKtx, day)) continue;
      const key = makeBuildingOrderKey(activeKtx, day);
      if (nextMap[key]) {
        delete nextMap[key];
        cleared++;
      }
    }
    if (cleared === 0) return;
    setReordering(true);
    setRoomOrderMap(nextMap);
    try {
      const res = await saveRoomOrderMap(nextMap);
      setRoomOrderMap(res.data);
      toast.success(`Đã khôi phục thứ tự phòng mặc định (1 → N) cho ${cleared} Dãy.`);
    } catch {
      toast.error('Không thể khôi phục thứ tự mặc định');
    } finally {
      setReordering(false);
    }
  }, [activeKtx, allDayOptions, canWriteFacility, filterDay, roomOrderMap]);

  // ─── Toggle is_visible directly ───────────────────────────────────────────
  const executeToggleVisibility = async (row: FacilityRow, nextVisible: boolean) => {
    setRows(prev => prev.map(r => r.id === row.id ? { ...r, is_visible: nextVisible } : r));
    suppressRealtimeUntilRef.current = Date.now() + 2500;
    try {
      const { error } = await supabase
        .from('facilities')
        .update({ is_visible: nextVisible })
        .eq('id', row.id);
      if (error) {
        console.warn('Update is_visible error:', error.message);
        setRows(prev => prev.map(r => r.id === row.id ? { ...r, is_visible: !nextVisible } : r));
        toast.error(`Không thể cập nhật trạng thái hiển thị: ${error.message}`);
      } else {
        await syncBedsForFacilityRoom(supabase, { ...row, is_visible: nextVisible });
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_UPDATE',
            `${nextVisible ? 'Hiện' : 'Ẩn'} phòng trên sơ đồ: ${row.ktx} · ${row.day} · ${row.phong_khu_vuc}`
          );
        } catch {}
        toast.success(nextVisible ? `Đã hiện ${row.phong_khu_vuc} trên sơ đồ` : `Đã ẩn ${row.phong_khu_vuc} khỏi sơ đồ`);
        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        reloadKtxStructure(true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
      }
    } catch {
      setRows(prev => prev.map(r => r.id === row.id ? { ...r, is_visible: !nextVisible } : r));
    }
  };

  const toggleVisibility = async (row: FacilityRow) => {
    if (!canWriteFacility(row.ktx, row.day)) {
      toast.error(`Bạn không có quyền thay đổi hiển thị phòng tại ${row.ktx} - ${row.day}.`);
      return;
    }
    const nextVisible = row.is_visible === false ? true : false;
    if (!nextVisible) {
      const occ = getRoomOccupantCount(row.ktx, row.day, row.phong_khu_vuc);
      if (occ > 0) {
        setHideConfirmTarget({ row, count: occ });
        return;
      }
    }
    await executeToggleVisibility(row, nextVisible);
  };

  // ─── 1-Click Toggle room_type directly (Phòng ở <-> Chức năng) ────────────
  const toggleRoomType = async (row: FacilityRow) => {
    if (!canWriteFacility(row.ktx, row.day)) {
      toast.error(`Bạn không có quyền thay đổi loại phòng tại ${row.ktx} - ${row.day}.`);
      return;
    }
    const nextType: 'accommodation' | 'functional' =
      row.room_type === 'functional' ? 'accommodation' : 'functional';
    if (nextType === 'functional') {
      const occ = getRoomOccupantCount(row.ktx, row.day, row.phong_khu_vuc);
      if (occ > 0) {
        toast.error(
          `Không thể chuyển ${row.day} · ${row.phong_khu_vuc} sang Phòng chức năng vì đang có ${occ} công nhân lưu trú.`
        );
        return;
      }
    }
    setRows(prev => prev.map(r => r.id === row.id ? { ...r, room_type: nextType } : r));
    suppressRealtimeUntilRef.current = Date.now() + 2500;
    try {
      const { error } = await supabase
        .from('facilities')
        .update({ room_type: nextType })
        .eq('id', row.id);
      if (error) {
        setRows(prev => prev.map(r => r.id === row.id ? { ...r, room_type: row.room_type } : r));
        toast.error(`Không thể cập nhật loại phòng: ${error.message}`);
      } else {
        await syncBedsForFacilityRoom(supabase, { ...row, room_type: nextType });
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_UPDATE',
            `Đổi loại phòng: ${row.ktx} · ${row.day} · ${row.phong_khu_vuc} -> ${
              nextType === 'functional' ? 'Phòng chức năng' : 'Phòng ở'
            }`
          );
        } catch {}
        toast.success(
          nextType === 'functional'
            ? `Đã chuyển ${row.day} · ${row.phong_khu_vuc} thành Phòng chức năng`
            : `Đã chuyển ${row.day} · ${row.phong_khu_vuc} về Phòng ở`
        );
        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        reloadKtxStructure(true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
      }
    } catch {
      setRows(prev => prev.map(r => r.id === row.id ? { ...r, room_type: row.room_type } : r));
    }
  };

  // ─── Delete guard & check ─────────────────────────────────────────────────
  const handleRequestDelete = async (row: FacilityRow) => {
    if (!canWriteFacility(row.ktx, row.day)) {
      toast.error(`Bạn không có quyền xóa phòng tại ${row.ktx} - ${row.day}.`);
      return;
    }
    setCheckingDeleteId(row.id);
    try {
      const { count, error } = await supabase
        .from('workers')
        .select('id', { count: 'exact', head: true })
        .eq('ktx', row.ktx)
        .eq('day', row.day)
        .eq('phong_so', row.phong_khu_vuc);

      const occupantCount = (!error && typeof count === 'number') ? count : 0;

      if (occupantCount > 0) {
        setBlockedTarget({ row, count: occupantCount });
        return;
      }
      setDeleteTarget(row);
    } catch (err) {
      console.warn('Check workers before delete failed:', err);
      setDeleteTarget(row);
    } finally {
      setCheckingDeleteId(null);
    }
  };

  // ─── Delete row ───────────────────────────────────────────────────────────
  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const deletedTarget = deleteTarget;
      const { error } = await supabase.from('facilities').delete().eq('id', deletedTarget.id);
      if (!error) {
        await syncBedsForFacilityRoom(supabase, {
          ...deletedTarget,
          giuong: 0,
          is_visible: false,
        });
        setRows(prev => prev.filter(r => r.id !== deletedTarget.id));
        setSelectedIds(prev => {
          const next = new Set(prev);
          next.delete(deletedTarget.id);
          return next;
        });
        setDeleteTarget(null);
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_DELETE',
            `Xóa phòng: ${deletedTarget.ktx} · ${deletedTarget.day} · ${deletedTarget.phong_khu_vuc}`
          );
        } catch {}
        invalidateKtxStructureCache();
        reloadKtxStructure(true);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }
      }
    } catch (e: any) {
      console.error('Delete error:', e.message);
    } finally {
      setDeleting(false);
    }
  };

  // ─── Check Occupancy across multiple rooms ────────────────────────────────
  const checkRoomsOccupancy = useCallback(async (roomTargets: FacilityRow[]) => {
    try {
      const workersList: any[] = [];
      let from = 0;
      const PAGE_SIZE = 1000;
      while (true) {
        const { data: workerRows, error } = await supabase
          .from('workers')
          .select('ktx, day, phong_so')
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error || !workerRows || workerRows.length === 0) break;
        workersList.push(...workerRows);
        if (workerRows.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }

      const occMap = new Map<string, number>();
      workersList.forEach((w: any) => {
        const k = (w.ktx || '').trim();
        const b = (w.day || '').trim();
        const r = (w.phong_so || w.phongSo || '').trim();
        if (k && b && r) {
          const key = `${k}||${b}||${r}`;
          occMap.set(key, (occMap.get(key) || 0) + 1);
        }
      });

      let occupiedRoomsCount = 0;
      let totalOccWorkers = 0;
      const safeToDelete: FacilityRow[] = [];
      const blockedRooms: FacilityRow[] = [];

      roomTargets.forEach(row => {
        const key = `${(row.ktx || '').trim()}||${(row.day || '').trim()}||${(row.phong_khu_vuc || '').trim()}`;
        const count = occMap.get(key) || 0;
        if (count > 0) {
          occupiedRoomsCount++;
          totalOccWorkers += count;
          blockedRooms.push(row);
        } else {
          safeToDelete.push(row);
        }
      });

      return {
        safeToDelete,
        blockedRooms,
        occupiedCount: occupiedRoomsCount,
        totalWorkers: totalOccWorkers,
      };
    } catch (err) {
      console.warn('Check rooms occupancy error:', err);
      return {
        safeToDelete: roomTargets,
        blockedRooms: [],
        occupiedCount: 0,
        totalWorkers: 0,
      };
    }
  }, [supabase]);

  // Request batch deletion of selected rooms
  const handleRequestBulkDelete = useCallback(async () => {
    const targets = sortedRows.filter(r => selectedIds.has(r.id) && canWriteFacility(r.ktx, r.day));
    if (targets.length === 0) {
      toast.error('Bạn không có quyền xóa các phòng đã chọn.');
      return;
    }
    setDeleting(true);
    const result = await checkRoomsOccupancy(targets);
    setDeleting(false);
    setBulkDeleteModal({
      mode: 'selected',
      targets,
      occupiedCount: result.occupiedCount,
      totalWorkers: result.totalWorkers,
      safeToDelete: result.safeToDelete,
    });
  }, [sortedRows, selectedIds, canWriteFacility, checkRoomsOccupancy]);

  // Batch Hide / Show selected rooms (safely skips occupied rooms when hiding)
  const handleBulkUpdateVisibility = useCallback(async (nextVisible: boolean) => {
    const targets = sortedRows.filter(r => selectedIds.has(r.id) && canWriteFacility(r.ktx, r.day));
    if (targets.length === 0) {
      toast.error('Bạn không có quyền thay đổi hiển thị các phòng đã chọn.');
      return;
    }
    setBulkUpdating(true);
    try {
      let eligible = targets;
      let skippedCount = 0;
      if (!nextVisible) {
        const occResult = await checkRoomsOccupancy(targets);
        eligible = occResult.safeToDelete;
        skippedCount = occResult.occupiedCount;
      }
      if (eligible.length === 0) {
        toast.warning(
          `Không thể ẩn vì cả ${skippedCount} phòng đã chọn đều đang có công nhân lưu trú.`
        );
        return;
      }
      const ids = eligible.map(r => r.id);
      const { error } = await supabase
        .from('facilities')
        .update({ is_visible: nextVisible })
        .in('id', ids);
      if (error) {
        toast.error(`Lỗi cập nhật hiển thị hàng loạt: ${error.message}`);
        return;
      }
      const idSet = new Set(ids);
      setRows(prev => prev.map(r => idSet.has(r.id) ? { ...r, is_visible: nextVisible } : r));
      for (const room of eligible) {
        await syncBedsForFacilityRoom(supabase, { ...room, is_visible: nextVisible });
      }
      try {
        addLog(
          currentUser?.email || 'system',
          'FACILITY_UPDATE',
          `${nextVisible ? 'Hiện' : 'Ẩn'} hàng loạt ${eligible.length} phòng tại ${activeKtx}`
        );
      } catch {}
      invalidateFacilitiesCache();
      invalidateKtxStructureCache();
      reloadKtxStructure(true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
      }
      setSelectedIds(new Set());
      const msg = skippedCount > 0
        ? `Đã ${nextVisible ? 'hiện' : 'ẩn'} ${eligible.length} phòng (bỏ qua ${skippedCount} phòng đang có công nhân).`
        : `Đã ${nextVisible ? 'hiện' : 'ẩn'} thành công ${eligible.length} phòng.`;
      setBulkActionSuccess(msg);
      toast.success(msg);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật hàng loạt');
    } finally {
      setBulkUpdating(false);
    }
  }, [sortedRows, selectedIds, canWriteFacility, checkRoomsOccupancy, supabase, addLog, currentUser, activeKtx, reloadKtxStructure]);

  // Batch switch room_type (Phòng ở <-> Chức năng) for selected rooms
  const handleBulkUpdateRoomType = useCallback(async (nextType: 'accommodation' | 'functional') => {
    const targets = sortedRows.filter(r => selectedIds.has(r.id) && canWriteFacility(r.ktx, r.day));
    if (targets.length === 0) {
      toast.error('Bạn không có quyền đổi loại các phòng đã chọn.');
      return;
    }
    setBulkUpdating(true);
    try {
      let eligible = targets;
      let skippedCount = 0;
      if (nextType === 'functional') {
        const occResult = await checkRoomsOccupancy(targets);
        eligible = occResult.safeToDelete;
        skippedCount = occResult.occupiedCount;
      }
      if (eligible.length === 0) {
        toast.warning(
          `Không thể chuyển sang Phòng chức năng vì cả ${skippedCount} phòng đã chọn đang có công nhân lưu trú.`
        );
        return;
      }
      const ids = eligible.map(r => r.id);
      const { error } = await supabase
        .from('facilities')
        .update({ room_type: nextType })
        .in('id', ids);
      if (error) {
        toast.error(`Lỗi đổi loại phòng hàng loạt: ${error.message}`);
        return;
      }
      const idSet = new Set(ids);
      setRows(prev => prev.map(r => idSet.has(r.id) ? { ...r, room_type: nextType } : r));
      for (const room of eligible) {
        await syncBedsForFacilityRoom(supabase, { ...room, room_type: nextType });
      }
      try {
        addLog(
          currentUser?.email || 'system',
          'FACILITY_UPDATE',
          `Đổi loại hàng loạt ${eligible.length} phòng tại ${activeKtx} -> ${
            nextType === 'functional' ? 'Phòng chức năng' : 'Phòng ở'
          }`
        );
      } catch {}
      invalidateFacilitiesCache();
      invalidateKtxStructureCache();
      reloadKtxStructure(true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
      }
      setSelectedIds(new Set());
      const label = nextType === 'functional' ? 'Phòng chức năng' : 'Phòng ở';
      const msg = skippedCount > 0
        ? `Đã chuyển ${eligible.length} phòng thành ${label} (bỏ qua ${skippedCount} phòng đang có công nhân).`
        : `Đã chuyển ${eligible.length} phòng thành ${label}.`;
      setBulkActionSuccess(msg);
      toast.success(msg);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi đổi loại phòng hàng loạt');
    } finally {
      setBulkUpdating(false);
    }
  }, [sortedRows, selectedIds, canWriteFacility, checkRoomsOccupancy, supabase, addLog, currentUser, activeKtx, reloadKtxStructure]);

  const handleBulkApplyEquipment = useCallback(
    async (
      targetIds: string[],
      patch: Partial<Record<EquipmentNumericField, number>>,
      noteOverride?: string
    ) => {
      const targetRows = rows.filter(
        r => targetIds.includes(r.id) && canWriteFacility(r.ktx, r.day)
      );
      if (targetRows.length === 0) {
        toast.error('Bạn không có quyền cập nhật thiết bị cho các phòng đã chọn.');
        return;
      }

      // Safety guard: prevent bulk capacity reduction below current live occupant count
      if (typeof patch.giuong === 'number') {
        const violated = targetRows
          .filter(r => (r.room_type || 'accommodation') === 'accommodation')
          .map(r => ({ row: r, occ: getRoomOccupantCount(r.ktx, r.day, r.phong_khu_vuc) }))
          .filter(x => x.occ > patch.giuong!);
        if (violated.length > 0) {
          const preview = violated
            .slice(0, 3)
            .map(v => `${v.row.day} · ${v.row.phong_khu_vuc} (${v.occ} người)`)
            .join(', ');
          toast.error(
            `Không thể giảm sức chứa xuống ${patch.giuong} chỗ vì ${violated.length} phòng đang có nhiều người hơn: ${preview}${violated.length > 3 ? '...' : ''}.`
          );
          return;
        }
      }

      const fullPatch: Record<string, any> = { ...patch };
      if (noteOverride !== undefined) {
        fullPatch.ghi_chu = noteOverride;
      }

      setBulkUpdating(true);
      suppressRealtimeUntilRef.current = Date.now() + 4000;
      try {
        const ids = targetRows.map(r => r.id);
        const BATCH = 50;
        let usedFallback = false;
        for (let i = 0; i < ids.length; i += BATCH) {
          const chunk = ids.slice(i, i + BATCH);
          const payload = usedFallback
            ? (() => {
                const { so_bo_giuong: _omit, ...rest } = fullPatch;
                return rest;
              })()
            : fullPatch;
          if (Object.keys(payload).length === 0) continue;
          let { error } = await supabase
            .from('facilities')
            .update(payload)
            .in('id', chunk);
          if (error && !usedFallback && isMissingBunkColumnError(error)) {
            usedFallback = true;
            const { so_bo_giuong: _omit, ...rest } = fullPatch;
            if (Object.keys(rest).length > 0) {
              const retry = await supabase.from('facilities').update(rest).in('id', chunk);
              error = retry.error;
            } else {
              error = null;
            }
          }
          if (error) throw error;
        }

        if (usedFallback && typeof patch.so_bo_giuong === 'number') {
          await saveBunkOverridesBatch(
            targetRows.map(room => ({
              ktx: room.ktx,
              day: room.day,
              phong_khu_vuc: room.phong_khu_vuc,
              so_bo_giuong: patch.so_bo_giuong!,
              giuong: typeof patch.giuong === 'number' ? patch.giuong : room.giuong,
              room_type: room.room_type,
            }))
          );
        }

        // If giuong capacity changed, sync beds table for updated rooms
        if (typeof patch.giuong === 'number') {
          for (const room of targetRows) {
            if (room.giuong !== patch.giuong) {
              await syncBedsForFacilityRoom(supabase, {
                ...room,
                giuong: patch.giuong,
              });
            }
          }
        }

        setRows(prev =>
          prev.map(r => (ids.includes(r.id) ? ({ ...r, ...fullPatch } as FacilityRow) : r))
        );

        const changedLabels = Object.entries(fullPatch)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ');
        try {
          addLog(
            currentUser?.email || 'system',
            'FACILITY_UPDATE',
            `Áp định mức thiết bị hàng loạt cho ${targetRows.length} phòng (${activeKtx}): ${changedLabels}`
          );
        } catch {}

        invalidateFacilitiesCache();
        invalidateKtxStructureCache();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
        }

        setShowBulkEquipmentModal(false);
        setCopyTemplateRow(null);
        setSelectedIds(new Set());
        const msg = `Đã áp định mức thiết bị cho ${targetRows.length} phòng thành công.`;
        setBulkActionSuccess(msg);
        setTimeout(() => setBulkActionSuccess(null), 7000);
        toast.success(msg);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'Lỗi cập nhật định mức thiết bị hàng loạt'
        );
      } finally {
        setBulkUpdating(false);
      }
    },
    [rows, canWriteFacility, getRoomOccupantCount, supabase, addLog, currentUser, activeKtx]
  );

  // Request deletion of all rooms in active view/tab (Super Admin only)
  const handleRequestDeleteAll = useCallback(async () => {
    if (!canDeleteAll) {
      toast.error('Chỉ Quản trị tối cao (Super Admin) mới có quyền xóa toàn bộ danh mục.');
      return;
    }
    if (sortedRows.length === 0) return;
    setDeleting(true);
    const result = await checkRoomsOccupancy(sortedRows);
    setDeleting(false);
    setBulkDeleteModal({
      mode: 'all',
      targets: sortedRows,
      occupiedCount: result.occupiedCount,
      totalWorkers: result.totalWorkers,
      safeToDelete: result.safeToDelete,
    });
  }, [canDeleteAll, sortedRows, checkRoomsOccupancy]);

  // Confirm and execute bulk deletion
  const handleConfirmBulkDelete = useCallback(async () => {
    if (!bulkDeleteModal || bulkDeleteModal.safeToDelete.length === 0) return;
    setBulkDeleting(true);
    try {
      const safeRooms = bulkDeleteModal.safeToDelete;
      const idsToDelete = safeRooms.map(r => r.id);
      const { error } = await supabase
        .from('facilities')
        .delete()
        .in('id', idsToDelete);

      if (error) throw new Error(error.message);

      for (let i = 0; i < safeRooms.length; i += 10) {
        await Promise.all(
          safeRooms.slice(i, i + 10).map(r =>
            syncBedsForFacilityRoom(supabase, { ...r, giuong: 0, is_visible: false })
          )
        );
      }

      setRows(prev => prev.filter(r => !idsToDelete.includes(r.id)));
      setSelectedIds(prev => {
        const next = new Set(prev);
        idsToDelete.forEach(id => next.delete(id));
        return next;
      });
      setBulkDeleteModal(null);

      try {
        const ktxListLabel = Array.from(new Set(safeRooms.map(r => r.ktx).filter(Boolean))).join(', ');
        addLog(
          currentUser?.email || 'system',
          'FACILITY_DELETE',
          `${bulkDeleteModal.mode === 'all' ? 'Xóa toàn bộ phòng trống' : 'Xóa hàng loạt phòng'}: ${idsToDelete.length} phòng${ktxListLabel ? ` (${ktxListLabel})` : ''}`
        );
      } catch {}

      // Trigger sync event for Dashboard & KTX structure cache
      invalidateKtxStructureCache();
      reloadKtxStructure(true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ktx_facilities_updated'));
      }

      setBulkActionSuccess(`✓ Đã xóa thành công ${idsToDelete.length} phòng/khu vực khỏi cơ sở vật chất.`);
      setTimeout(() => setBulkActionSuccess(null), 6000);
    } catch (err: any) {
      toast.error(`Lỗi khi xóa: ${err?.message || 'Không thể xóa dữ liệu'}`);
    } finally {
      setBulkDeleting(false);
    }
  }, [bulkDeleteModal, supabase, reloadKtxStructure, addLog, currentUser]);

  // Checkbox selection helpers
  const isAllSelected = sortedRows.length > 0 && sortedRows.every(r => selectedIds.has(r.id));
  const isSomeSelected = sortedRows.some(r => selectedIds.has(r.id)) && !isAllSelected;

  type BulkIntent=true|false|'functional'|'accommodation';
  const [changeReview,reviewChange]=useState<{intent:BulkIntent;fingerprint:string}|null>(null);
  const pendingRows=useMemo(()=>selectedIds.size?sortedRows.filter(r=>selectedIds.has(r.id)&&canWriteFacility(r.ktx,r.day)):[],[sortedRows,selectedIds,canWriteFacility]);
  const selectionKey=JSON.stringify(pendingRows.map(r=>[r.id,r.day,r.phong_khu_vuc,r.is_visible,r.room_type,r.giuong]));
  const previewChange=(intent:BulkIntent)=>reviewChange({intent,fingerprint:selectionKey});
  const toggleSelectAll = useCallback(() => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      const next = new Set<string>();
      sortedRows.forEach(r => next.add(r.id));
      setSelectedIds(next);
    }
  }, [isAllSelected, sortedRows]);

  const toggleSelectRow = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSort = (field: keyof FacilityRow) => {
    if (sortField === field) setSortAsc(prev => !prev);
    else { setSortField(field); setSortAsc(true); }
  };

  const SortIcon = ({ field }: { field: keyof FacilityRow }) => {
    if (sortField !== field) return null;
    return sortAsc ? <ChevronUp size={12} className="inline ml-0.5" /> : <ChevronDown size={12} className="inline ml-0.5" />;
  };

  const thClass = "px-3 py-2.5 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider whitespace-nowrap cursor-pointer hover:text-foreground select-none";
  const tdClass = "px-3 py-2 text-sm text-foreground whitespace-nowrap";
  const inputClass = "w-16 px-1.5 py-0.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary text-center";

  const hasActiveFilters = Boolean(
    filterDay || filterRoomType !== 'all' || filterVisibility !== 'all' || searchPhong.trim() || onlyIssues || filterCapacityGap !== 'all'
  );

  return (
    <div className="p-4 md:p-6 space-y-5">
      {/* Modals */}
      {pendingLegacyImport && (
        <LegacyBedImportModal
          rowCount={pendingLegacyImport.draftRows.length}
          legacyRowCount={pendingLegacyImport.legacyRowCount}
          sampleValues={pendingLegacyImport.sampleValues}
          recommendedMode={pendingLegacyImport.recommendedMode}
          importing={importing}
          onConfirm={handleConfirmLegacyImport}
          onCancel={() => setPendingLegacyImport(null)}
        />
      )}
      {showAddModal && (
        <AddRoomModal
          activeKtx={addModalInitialKtx || activeKtx}
          ktxOptions={allKtxTabs}
          existingRows={rows}
          onSave={handleAddRow}
          onClose={() => { setShowAddModal(false); setAddModalInitialKtx(null); }}
          saving={addingRow}
        />
      )}
      {blockedTarget && (
        <BlockedDeleteModal
          row={blockedTarget.row}
          workerCount={blockedTarget.count}
          onClose={() => setBlockedTarget(null)}
        />
      )}
      {deleteTarget && (
        <DeleteConfirmModal
          row={deleteTarget}
          onConfirm={handleDeleteConfirm}
          onCancel={() => setDeleteTarget(null)}
          deleting={deleting}
        />
      )}
      {bulkDeleteModal && (
        <BulkDeleteModal
          mode={bulkDeleteModal.mode}
          targets={bulkDeleteModal.targets}
          occupiedCount={bulkDeleteModal.occupiedCount}
          totalWorkers={bulkDeleteModal.totalWorkers}
          onConfirm={handleConfirmBulkDelete}
          onCancel={() => setBulkDeleteModal(null)}
          deleting={bulkDeleting}
        />
      )}
      {hideConfirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4" onClick={() => setHideConfirmTarget(null)}>
          <div className="surface-elevated rounded-2xl shadow-modal w-full max-w-md p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl tint-wn border border-wn/30 flex items-center justify-center text-wn shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-tx">Cảnh báo ẩn phòng đang có người ở</h3>
                <p className="text-xs text-mu leading-relaxed">
                  <strong>{hideConfirmTarget.row.ktx} · {hideConfirmTarget.row.day} · {hideConfirmTarget.row.phong_khu_vuc}</strong> hiện đang có{' '}
                  <strong className="text-wn">{hideConfirmTarget.count} công nhân</strong> đang lưu trú. Nếu ẩn phòng, phòng này sẽ không xuất hiện trên sơ đồ tổng quan và báo cáo sức chứa.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-bdr">
              <button
                type="button"
                onClick={() => setHideConfirmTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-bdr2 bg-surf text-tx text-xs font-semibold hover:bg-act cursor-pointer"
              >
                Giữ hiển thị
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = hideConfirmTarget.row;
                  setHideConfirmTarget(null);
                  await executeToggleVisibility(target, false);
                }}
                className="px-3.5 py-2 rounded-xl bg-wn text-wn-fg text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                Vẫn ẩn phòng này
              </button>
            </div>
          </div>
        </div>
      )}

      {showSync3DModal && isAdmin && (
        <Sync3DBlueprintModal
          existingRows={rows}
          workerCount={workers.length}
          actorEmail={currentUser?.email || 'admin'}
          onAuditLog={details => {
            try {
              addLog(currentUser?.email || 'system', 'FACILITY_UPDATE', details);
            } catch {}
          }}
          onCompleted={async summary => {
            setShowSync3DModal(false);
            setActiveKtx(summary.ktxName);
            setFilterDay('');
            setSearchPhong('');
            await fetchFacilities();
            reloadKtxStructure(true);
            toast.success(
              `Đã khởi tạo xong ${summary.ktxName}: ${summary.roomCount} phòng · ${summary.bedCount.toLocaleString('vi-VN')} giường trống khớp 1:1 với Sơ đồ 3D!`
            );
            if (summary.staleStaffCount > 0) {
              toast.info(
                `Lưu ý: Có ${summary.staleStaffCount} tài khoản Nhân viên đang gắn tên dãy cũ — hãy cập nhật lại trong Quản lý Tài khoản.`,
                { duration: 8000 }
              );
            }
            setBulkActionSuccess(
              `✓ Đã đồng bộ hoàn tất ${summary.ktxName} (${summary.roomCount} phòng · ${summary.bedCount.toLocaleString('vi-VN')} chỗ) khớp 1:1 với Bản đồ 3D.`
            );
            setTimeout(() => setBulkActionSuccess(null), 9000);
          }}
          onClose={() => setShowSync3DModal(false)}
        />
      )}

      {showAddDiningModal && activeKtx && missingDiningHalls.length > 0 && (
        <AddDiningHallsModal
          ktxName={activeKtx}
          missingHalls={missingDiningHalls}
          onBeforeWrite={() => {
            suppressRealtimeUntilRef.current = Date.now() + 2500;
          }}
          onAuditLog={details => {
            try {
              addLog(currentUser?.email || 'system', 'FACILITY_UPDATE', details);
            } catch {}
          }}
          onCompleted={async createdNames => {
            setShowAddDiningModal(false);
            await fetchFacilities({ silent: true });
            setFilterDay(OFFICIAL_DINING_DAY);
            setFilterRoomType('all');
            setSearchPhong('');
            toast.success(
              `Đã bổ sung ${createdNames.join(' & ')} vào ${OFFICIAL_DINING_DAY} và đồng bộ 2 chiều với Bản đồ 3D!`
            );
            setBulkActionSuccess(
              `✓ Đã thêm ${createdNames.join(', ')} (${OFFICIAL_DINING_DAY}) — Bàn ăn, Ghế ăn và thiết bị sẽ đồng bộ trực tiếp lên Bản đồ 3D.`
            );
            setTimeout(() => setBulkActionSuccess(null), 8000);
          }}
          onClose={() => setShowAddDiningModal(false)}
        />
      )}

      {showDayOrderModal && activeKtx && daySummaryItems.length > 0 && (
        <DayOrderModal
          ktxName={activeKtx}
          initialOrderedDays={daySummaryItems}
          saving={savingDayOrder}
          onSave={handleSaveDayOrder}
          onClose={() => setShowDayOrderModal(false)}
        />
      )}

      {showBulkEquipmentModal && (
        <BulkEquipmentModal
          allRows={rows}
          selectedIds={selectedIds}
          activeKtx={activeKtx}
          applying={bulkUpdating}
          onApply={handleBulkApplyEquipment}
          onClose={() => setShowBulkEquipmentModal(false)}
        />
      )}
      {copyTemplateRow && (
        <CopyTemplateModal
          sourceRow={copyTemplateRow}
          allRows={rows}
          filteredRows={sortedRows}
          selectedIds={selectedIds}
          canWriteRow={canWriteFacility}
          applying={bulkUpdating}
          onApply={handleBulkApplyEquipment}
          onClose={() => setCopyTemplateRow(null)}
        />
      )}
      {showRenumberModal && (
        <RenumberRoomsModal
          allRows={rows}
          activeKtx={activeKtx}
          initialDay={renumberInitDay ?? (filterDay || undefined)}
          autoPreviewOnOpen={renumberAutoPreview}
          getOccupantCount={getRoomOccupantCount}
          canWriteDay={canWriteFacility}
          applying={renumbering}
          onApply={handleBatchRenameRooms}
          onClose={() => setShowRenumberModal(false)}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 pb-3 border-b border-bdr">
        <div className="flex items-center gap-3">
          <CraftIconBadge icon={Building2} badgeIcon={BedDouble} tone="blue" size="md" />
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-tx tracking-tight">Quản lý Cơ sở vật chất</h1>
            <p className="text-xs sm:text-sm text-mu mt-0.5">Theo dõi và cập nhật trang thiết bị từng phòng/khu vực</p>
          </div>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel} />

          {/* Clean consolidated Tools dropdown (replaces 7 scattered buttons) */}
          <div className="relative" ref={toolsMenuRef}>
            <button
              type="button"
              onClick={() => setToolsMenuOpen(prev => !prev)}
              disabled={loading || importing || deleting}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 border border-bdr2 bg-surf text-tx hover:bg-act rounded-xl text-xs sm:text-sm font-semibold disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {importing ? <Loader2 size={15} className="animate-spin text-ok" /> : <Layers size={15} className="text-mu" />}
              <span>{importing ? 'Đang import...' : 'Công cụ CSVC'}</span>
              <ChevronDown size={14} className={`text-mu transition-transform ${toolsMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            <AdaptiveActionMenu
              open={toolsMenuOpen}
              onClose={() => setToolsMenuOpen(false)}
              anchorRef={toolsMenuRef}
              title="Công cụ Cơ sở vật chất"
              width={256}
            >
                {(isAdmin || (!isTechnician && currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && rows.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => { setToolsMenuOpen(false); setShowBulkEquipmentModal(true); }}
                      disabled={bulkUpdating}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer disabled:opacity-50"
                    >
                      <Layers size={14} className="text-lnk shrink-0" />
                      <span>Áp định mức thiết bị hàng loạt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setToolsMenuOpen(false); openRenumberModal(filterDay || undefined, false); }}
                      disabled={renumbering}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer disabled:opacity-50"
                    >
                      <ListOrdered size={14} className="text-pri shrink-0" />
                      <span>Đổi tên / Đánh số phòng</span>
                    </button>
                  </>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => { setToolsMenuOpen(false); setShowSync3DModal(true); }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                  >
                    <Box size={14} className="text-pri shrink-0" />
                    <span>Đồng bộ khung chuẩn 3D</span>
                  </button>
                )}

                <div className="my-1 border-t border-bdr" />

                <button
                  type="button"
                  onClick={() => { setToolsMenuOpen(false); handleExportExcel(); }}
                  disabled={sortedRows.length === 0}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer disabled:opacity-50"
                >
                  <Download size={14} className="text-lnk shrink-0" />
                  <span>Xuất danh mục Excel</span>
                </button>
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() => { setToolsMenuOpen(false); fileInputRef.current?.click(); }}
                      disabled={importing}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer disabled:opacity-50"
                    >
                      <Upload size={14} className="text-ok shrink-0" />
                      <span>Import từ Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setToolsMenuOpen(false); handleDownloadTemplate(); }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-tx hover:bg-act text-left cursor-pointer"
                    >
                      <FileSpreadsheet size={14} className="text-ok shrink-0" />
                      <span>Tải file Excel mẫu chuẩn</span>
                    </button>
                  </>
                )}

                {canDeleteAll && (
                  <>
                    <div className="my-1 border-t border-bdr" />
                    <button
                      type="button"
                      onClick={() => { setToolsMenuOpen(false); handleRequestDeleteAll(); }}
                      disabled={loadError || loading || sortedRows.length === 0 || deleting}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-lg text-xs font-bold text-dgr hover:bg-dgrbg/60 text-left cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 size={14} className="shrink-0" />
                      <span>{hasActiveFilters ? 'Xóa phòng theo bộ lọc' : 'Xóa tất cả danh mục'}</span>
                    </button>
                  </>
                )}
            </AdaptiveActionMenu>
          </div>

          {(isAdmin || (!isTechnician && currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
            <button
              type="button"
              onClick={() => { setAddModalInitialKtx(null); setShowAddModal(true); }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 btn-glow-primary rounded-xl text-xs sm:text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus size={15} />
              <span>Thêm phòng mới</span>
            </button>
          )}
        </div>
      </div>

      {!isAdmin && (
        <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-bdg border border-bdr2 text-xs text-lnk">
          <Lock size={14} className="shrink-0" />
          <span>
            {isTechnician ? (
              <>
                <strong>Chế độ Kỹ thuật viên:</strong> bạn có thể cập nhật số lượng thiết bị & ghi chú bảo trì cho phạm vi phụ trách (
                <strong>{currentUser?.assignedBlocks?.length ? currentUser.assignedBlocks.join(', ') : 'Toàn bộ KTX'}</strong>).
              </>
            ) : (
              <>
                Chế độ phân quyền: bạn chỉ có thể thêm, sửa hoặc xóa phòng thuộc phạm vi phụ trách (
                <strong>{currentUser?.assignedBlocks?.length ? currentUser.assignedBlocks.join(', ') : 'Chỉ xem'}</strong>).
              </>
            )}
          </span>
        </div>
      )}

      {/* Missing facility KTX prompt banner (e.g. KTX 3 / KTX 4 already has workers) */}
      {!loading && !isTechnician && missingFacilityKtxs.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl border border-wn/35 tint-wn text-xs">
          <div className="flex items-center gap-2 text-wn font-medium">
            <AlertTriangle size={15} className="shrink-0" />
            <span>
              Phát hiện dữ liệu công nhân tại <strong>{missingFacilityKtxs.join(', ')}</strong> chưa có danh mục phòng cơ sở vật chất:
            </span>
          </div>
          {(isAdmin || (currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {missingFacilityKtxs.map(k => (
                <button
                  key={k}
                  type="button"
                  onClick={() => { setAddModalInitialKtx(k); setShowAddModal(true); }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-primary-foreground font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <Plus size={12} />
                  <span>Thêm phòng {k}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Import Result Banner */}
      {importResult && (
        <div className={`flex items-start gap-3 p-3 rounded-lg border text-sm ${importResult.success ? 'bg-okbg border-bdr2 text-ok' : 'bg-dgrbg border-dgr text-dgr'}`}>
          {importResult.success ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-ok" /> : <AlertCircle size={18} className="mt-0.5 shrink-0 text-dgr" />}
          <div className="flex-1">
            <p className="font-medium">{importResult.message}</p>
            {importResult.success && (
              <p className="text-xs mt-0.5 text-ok">
                Thêm mới: {importResult.inserted} dòng &nbsp;|&nbsp; Cập nhật: {importResult.updated} dòng
                {importResult.customCapacityCount && importResult.customCapacityCount > 0 ? (
                  <span className="ml-2 font-semibold text-wn">
                    · Lưu ý: có {importResult.customCapacityCount} phòng có sức chứa chỉnh tay khác mặc định ×2
                  </span>
                ) : null}
              </p>
            )}
          </div>
          <button onClick={() => setImportResult(null)} className="shrink-0 opacity-60 hover:opacity-100"><X size={16} /></button>
        </div>
      )}

      {/* Dynamic KTX Sub-tabs — auto-generated from DB */}
      {loading ? (
        <div className="flex gap-1 bg-act rounded-xl p-1 w-fit border border-bdr">
          {[1, 2].map(i => <div key={i} className="w-20 h-8 bg-surf/60 rounded-lg animate-pulse" />)}
        </div>
      ) : allKtxTabs.length===1 ? <p className="text-sm font-semibold">{allKtxTabs[0]}</p> : allKtxTabs.length > 0 ? (
        <SlidingTabs<string>
          layoutId="facilities-ktx-tabs"
          value={activeKtx}
          onChange={ktx => {
            setActiveKtx(ktx);
            setEditingId(null);
            setEditingRow(null);
            setFilterDay('');
            setSearchPhong('');
            setSelectedIds(new Set());
          }}
          tabs={allKtxTabs.map(ktx => ({ id: ktx, label: ktx, icon: Building2 }))}
        />
      ) : null}

      {/* Filters scoped to active KTX tab */}
      <div className="flex flex-wrap gap-2.5 items-center">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Filter size={13} />
          <span className="font-medium">Bộ lọc:</span>
        </div>
        <select
          value={filterDay}
          onChange={e => setFilterDay(e.target.value)}
          className="px-3 py-1.5 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          <option value="">Tất cả Dãy</option>
          {allDayOptions.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        <select
          value={filterRoomType}
          onChange={e => setFilterRoomType(e.target.value as 'all' | 'accommodation' | 'functional')}
          className="px-3 py-1.5 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          <option value="all">Tất cả loại ({ktxScopedRows.length})</option>
          <option value="accommodation">Phòng ở ({accommodationCountInKtx})</option>
          <option value="functional">Chức năng ({functionalCountInKtx})</option>
        </select>
        <select
          value={filterVisibility}
          onChange={e => setFilterVisibility(e.target.value as 'all' | 'visible' | 'hidden')}
          className="px-3 py-1.5 text-sm border border-border rounded-lg bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          <option value="all">Tất cả hiển thị</option>
          <option value="visible">Đang hiện ({visibleCountInKtx})</option>
          <option value="hidden">Đang ẩn ({hiddenCountInKtx})</option>
        </select>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Tìm phòng / ghi chú..."
            value={searchPhong}
            onChange={e => setSearchPhong(e.target.value)}
            className="pl-8 pr-3 py-1.5 text-sm border border-border rounded-lg bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 w-44"
          />
        </div>
        <button
          type="button"
          onClick={() => setOnlyIssues(v => !v)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
            onlyIssues
              ? 'tint-wn text-wn border-wn'
              : 'bg-background text-muted-foreground border-border hover:text-foreground'
          }`}
          title="Lọc nhanh các phòng có ghi chú hỏng hóc / sửa chữa / bảo trì"
        >
          <AlertTriangle size={13} />
          <span>Chỉ hiện phòng có sự cố</span>
          {issueCountInKtx > 0 && (
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500/20 text-wn font-tabular">
              {issueCountInKtx}
            </span>
          )}
        </button>
        {(nonStandardCountInKtx > 0 || filterCapacityGap === 'nonstandard') && (
          <button
            type="button"
            onClick={() => setFilterCapacityGap(prev => (prev === 'nonstandard' ? 'all' : 'nonstandard'))}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
              filterCapacityGap === 'nonstandard'
                ? 'tint-dgr text-dgr border-dgr'
                : 'bg-background text-muted-foreground border-border hover:text-foreground'
            }`}
            title={`Lọc nhanh các phòng ở đang hiện có sức chứa khác định mức ${DEFAULT_ROOM_CAPACITY} chỗ/phòng (ví dụ phòng nhập 9 bộ / 18 chỗ)`}
          >
            <BedDouble size={13} />
            <span>
              {underStandardCountInKtx === nonStandardCountInKtx && underStandardCountInKtx > 0
                ? 'Phòng thiếu giường (<20 chỗ)'
                : `Phòng lệch chuẩn (≠${DEFAULT_ROOM_CAPACITY} chỗ)`}
            </span>
            {nonStandardCountInKtx > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-red-500/20 text-dgr font-tabular">
                {nonStandardCountInKtx}
              </span>
            )}
          </button>
        )}
        {hasActiveFilters && (
          <button
            onClick={() => {
              setFilterDay('');
              setFilterRoomType('all');
              setFilterVisibility('all');
              setSearchPhong('');
              setOnlyIssues(false);
              setFilterCapacityGap('all');
            }}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground border border-border rounded-lg hover:bg-muted transition-colors"
          >
            <X size={12} /> Xóa lọc
          </button>
        )}
      </div>

      {/* Metrics — calculated from filtered rows */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-2.5">
          {METRIC_CARDS.map(m => (
            <div key={m.key} className="bg-card border border-border rounded-xl p-3 animate-pulse">
              <div className="h-4 bg-muted rounded w-3/4 mb-2" />
              <div className="h-6 bg-muted rounded w-1/2" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>Phòng ở theo bộ lọc · <strong>{operationalMetrics.opRoomsWithBeds+operationalMetrics.opUninstalledRooms}</strong> phòng · {operationalMetrics.opRoomsWithBeds} có giường · {operationalMetrics.opUninstalledRooms} chưa lắp</span>
            <button type="button" className="text-pri font-semibold" aria-expanded={showAssets} onClick={()=>setShowAssets(v=>!v)}>{showAssets?'Thu gọn thiết bị':'Xem toàn bộ thiết bị'}</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {METRIC_CARDS.filter(m=>m.key==='so_bo_giuong'||m.key==='giuong').map(m => {
            const isBunkCard = m.key === 'so_bo_giuong';
            const isCapCard = m.key === 'giuong';
            const primaryVal = isBunkCard
              ? operationalMetrics.opBunks
              : isCapCard
                ? operationalMetrics.opCapacity
                : (totals[m.key] || 0);
            const totalAssetVal = totals[m.key] || 0;
            const hasNonOpDiff = (isBunkCard || isCapCard) && totalAssetVal !== primaryVal;

            return (
              <div
                key={m.key}
                className="bg-card border border-border rounded-xl p-3 flex items-center flex-wrap gap-2"
                title={
                  isCapCard
                    ? `Sức chứa vận hành (phòng ở đang hiện): ${operationalMetrics.opCapacity} chỗ · Tổng tài sản toàn khu (gồm chức năng/ẩn): ${totalAssetVal} chỗ`
                    : isBunkCard
                      ? `Bộ giường vận hành (phòng ở đang hiện): ${operationalMetrics.opBunks} bộ · Tổng tài sản toàn khu: ${totalAssetVal} bộ`
                      : undefined
                }
              >
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${m.color}`}>{m.icon}</div>
                <p className="text-[11px] text-muted-foreground leading-tight">
                  {isCapCard ? 'Sức chứa vận hành' : isBunkCard ? 'Bộ giường vận hành' : (m.shortLabel || m.label)}
                </p>
                <p className="text-base sm:text-lg font-bold text-foreground font-tabular leading-none">
                  {primaryVal.toLocaleString()}
                  {m.unit && <span className="text-[11px] font-medium text-muted-foreground ml-1">{m.unit}</span>}
                </p>
                {hasNonOpDiff && (
                  <p className="text-[10px] text-muted-foreground font-tabular leading-tight">
                    Tài sản: <strong className="text-foreground/80">{totalAssetVal.toLocaleString()}</strong>
                    <span className="ml-1 opacity-80">(+{Math.max(0, totalAssetVal - primaryVal)} ngoài vận hành)</span>
                  </p>
                )}
                {isCapCard && operationalMetrics.opUninstalledRooms > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterCapacityGap(prev => (prev === 'zero' ? 'all' : 'zero'))}
                    className="text-left text-[10px] text-amber-500/90 hover:underline font-tabular leading-tight cursor-pointer"
                    title="Bấm để lọc nhanh danh sách các phòng chưa lắp giường"
                  >
                    {operationalMetrics.opUninstalledRooms} phòng chưa lắp giường
                  </button>
                )}
                {isCapCard && operationalMetrics.opNonStandardRooms > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterCapacityGap(prev => (prev === 'nonstandard' ? 'all' : 'nonstandard'))}
                    className="text-left text-[10px] text-dgr hover:underline font-semibold font-tabular leading-tight cursor-pointer"
                    title={`Bấm để lọc ngay phòng đang lệch định mức ${DEFAULT_ROOM_CAPACITY} chỗ/phòng để kiểm tra & sửa`}
                  >
                    {operationalMetrics.opUnderStandardRooms === operationalMetrics.opNonStandardRooms
                      ? `${operationalMetrics.opUnderStandardRooms} phòng thiếu giường (-${operationalMetrics.opUnderStandardShortfall})`
                      : `${operationalMetrics.opNonStandardRooms} phòng lệch chuẩn (≠${DEFAULT_ROOM_CAPACITY})`}
                  </button>
                )}
              </div>
            );
          })}
          </div>
          {showAssets&&<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{METRIC_CARDS.filter(m=>m.key!=='so_bo_giuong'&&m.key!=='giuong').map(m=><div className="flex justify-between border border-bdr rounded-lg p-2 text-sm" key={m.key}>{m.label}<strong>{(totals[m.key]||0).toLocaleString('vi-VN')}</strong></div>)}</div>}
        </div>
      )}
      {loadError?<div role="alert" className="border border-amber-500 rounded-xl p-3">Chưa tải đủ dữ liệu. {lastVerified?'Giữ kết quả lúc '+lastVerified:'Chưa có kết quả xác minh.'} <button className="underline" onClick={()=>fetchFacilities()}>Thử lại</button></div>:lastVerified&&<p className="text-xs text-mu">Đã tải danh mục lúc {lastVerified}</p>}

      {/* Bulk Action Success Notification */}
      {bulkActionSuccess && (
        <div className="flex items-center gap-2 p-3 bg-okbg border border-bdr2 text-ok text-sm rounded-lg animate-in fade-in">
          <CheckCircle2 size={16} className="shrink-0" />
          <span className="flex-1 font-medium">{bulkActionSuccess}</span>
          <button onClick={() => setBulkActionSuccess(null)} className="opacity-60 hover:opacity-100">
            <X size={15} />
          </button>
        </div>
      )}

      {/* 3D Dining Halls Sync Suggestion Banner (Option A — non-destructive) */}
      {!loading && activeKtx && missingDiningHalls.length > 0 && canWriteFacility(activeKtx, OFFICIAL_DINING_DAY) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-amber-500/40 bg-amber-500/[0.06] text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 shrink-0">
              <UtensilsCrossed size={15} />
            </div>
            <div className="min-w-0">
              <span className="font-bold text-tx">
                Sơ đồ 3D có {missingDiningHalls.length} khu Nhà ăn chưa khai báo CSVC:{' '}
                <span className="text-amber-500">
                  {missingDiningHalls.map(h => h.phong_khu_vuc).join(', ')}
                </span>
              </span>
              <p className="text-[11px] text-mu mt-0.5">
                Bổ sung nhanh vào nhóm <strong>{OFFICIAL_DINING_DAY}</strong> (Loại: Chức năng · 0 giường) để thống kê Bàn ăn, Ghế ăn, Quạt, Đèn và đồng bộ 2 chiều lên Bản đồ 3D — không ảnh hưởng các phòng ở.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowAddDiningModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold shadow-sm transition-colors cursor-pointer shrink-0"
          >
            <Plus size={14} />
            <span>
              Bổ sung {missingDiningHalls.length === 2 ? '2 Nhà ăn (3D)' : missingDiningHalls[0].phong_khu_vuc}
            </span>
          </button>
        </div>
      )}

      {/* Smart Room Number Gap Detection Banner */}
      {!loading && daysWithRoomNumberGaps.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl tint-wn border border-wn/40 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <ListOrdered size={17} className="text-wn shrink-0" />
            <div className="min-w-0">
              <span className="font-bold text-tx">
                Phát hiện số thứ tự phòng chưa liên tục tại{' '}
                <span className="text-wn">
                  {daysWithRoomNumberGaps.map(g => `${g.day} (${g.shiftCount} phòng)`).join(', ')}
                </span>
              </span>
              <p className="text-[11px] text-mu mt-0.5">
                Có thể giữ nguyên khoảng trống có chủ đích. Xem trước các phòng, giường và công nhân liên quan trước khi xác nhận.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {daysWithRoomNumberGaps.length === 1 ? (
              <button
                type="button"
                onClick={() => openRenumberModal(daysWithRoomNumberGaps[0].day, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-bold shadow-sm transition-opacity cursor-pointer"
              >
                <ListOrdered size={13} />
                <span>Xem trước · {daysWithRoomNumberGaps[0].day}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openRenumberModal(ALL_DAYS_SCOPE, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-pri hover:opacity-95 text-white text-xs font-bold shadow-sm transition-opacity cursor-pointer"
              >
                <ListOrdered size={13} />
                <span>Kiểm tra đánh số ({daysWithRoomNumberGaps.length} dãy)</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Floating / Sticky Bulk Selection Action Bar */}
      {changeReview&&<div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
 <section role="dialog" aria-modal="true" aria-label="Xem trước thay đổi phòng" className="bg-surf rounded-2xl p-5 w-full max-w-xl text-tx space-y-4 max-h-[90vh] overflow-auto">
 <h2 className="font-bold text-lg">Xem trước · {changeReview.intent===true?'Hiện phòng':changeReview.intent===false?'Ẩn phòng':changeReview.intent==='functional'?'Chuyển sang phòng chức năng':'Chuyển sang phòng ở'}</h2>
 <p>{pendingRows.length} phòng trong bộ lọc có quyền sửa · {selectedIds.size-pendingRows.length} mục ngoài phạm vi. Các phòng đang ở vẫn cần kiểm tra trước khi thay đổi.</p>
 <ul className="max-h-48 divide-y divide-bdr overflow-auto">{pendingRows.map(r=><li className="py-2" key={r.id}>{r.ktx} · {r.day} / {r.phong_khu_vuc} · {r.giuong} chỗ · {r.is_visible===false?'Ẩn':'Hiện'} · {r.room_type==='functional'?'Chức năng':'Phòng ở'}</li>)}</ul>
 {changeReview.fingerprint!==selectionKey&&<p role="alert">Danh sách đã thay đổi, hãy đóng và kiểm tra lại.</p>}
 <div className="flex justify-between"><button type="button" autoFocus onClick={()=>reviewChange(null)}>Hủy thay đổi</button>
 <button type="button" disabled={loadError||loading||bulkUpdating||!pendingRows.length||changeReview.fingerprint!==selectionKey} className="rounded-lg p-2 text-white bg-pri disabled:opacity-40" onClick={()=>{const intent=changeReview.intent;reviewChange(null);if(typeof intent==='boolean')void handleBulkUpdateVisibility(intent);else void handleBulkUpdateRoomType(intent)}}>Xác nhận cập nhật</button></div>
 </section></div>}
 {selectedIds.size > 0 && (
        <div className="flex items-center justify-between p-3 bg-primary/10 border border-primary/30 rounded-xl text-sm flex-wrap gap-2 animate-in fade-in">
          <div className="flex items-center gap-2 text-foreground font-medium">
            <span className="w-6 h-6 rounded-full bg-primary text-primary-foreground text-xs font-bold flex items-center justify-center">
              {selectedIds.size}
            </span>
            <span>Đã chọn <strong>{selectedIds.size}</strong> / {sortedRows.length} phòng đang hiển thị</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-xs text-muted-foreground hover:text-foreground underline ml-2"
            >
              Bỏ chọn
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={bulkUpdating}
              onClick={() => setShowBulkEquipmentModal(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-pri hover:opacity-90 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Layers size={13} />
              <span>Áp thiết bị ({selectedIds.size})</span>
            </button>
            <button
              type="button"
              disabled={bulkUpdating}
              onClick={()=>previewChange(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              <Eye size={13} />
              <span>Hiện ({selectedIds.size})</span>
            </button>
            <button
              type="button"
              disabled={bulkUpdating}
              onClick={()=>previewChange(false)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-600 hover:bg-slate-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              <EyeOff size={13} />
              <span>Ẩn ({selectedIds.size})</span>
            </button>
            <button
              type="button"
              disabled={bulkUpdating}
              onClick={()=>previewChange('functional')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              <Building2 size={13} />
              <span>Đặt Chức năng</span>
            </button>
            <button
              type="button"
              disabled={bulkUpdating}
              onClick={()=>previewChange('accommodation')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              <BedDouble size={13} />
              <span>Đặt Phòng ở</span>
            </button>
            <button
              type="button"
              disabled={bulkUpdating || deleting}
              onClick={handleRequestBulkDelete}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
            >
              <Trash2 size={13} />
              <span>Xóa ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="surface-elevated rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-bdr flex items-center justify-between flex-wrap gap-2 bg-act/30">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold text-tx">
              {activeKtx} — {sortedRows.length} phòng/khu vực
              {hasActiveFilters && <span className="ml-2 text-xs tint-wn text-wn border border-wn/40 px-2 py-0.5 rounded-md font-semibold">đang lọc</span>}
            </span>
            {selectedIds.size > 0 && (
              <span className="text-xs bg-bdg text-lnk border border-pri2/35 font-semibold px-2 py-0.5 rounded-md">
                Đã chọn {selectedIds.size}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {saveError && <span className="text-xs text-dgr">{saveError}</span>}
            {sortedRows.length > 0 && (
              <>
                {sortedRows.some(r => canWriteFacility(r.ktx, r.day)) && (
                  <button
                    type="button"
                    disabled={savingQuickAll || bulkUpdating}
                    onClick={toggleQuickEditMode}
                    className={`hidden lg:inline-flex items-center gap-1.5 px-3 py-1 text-xs rounded-md font-bold transition-all cursor-pointer border ${
                      quickEditMode
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 shadow-sm'
                        : 'border-emerald-500/40 bg-emerald-500/10 text-ok hover:bg-emerald-500/20'
                    }`}
                    title="Bật chế độ nhập liệu nhanh nhiều dòng như Excel (dùng Tab / ↑ ↓ / Enter rồi Lưu tất cả 1 lần)"
                  >
                    <Table2 size={13} />
                    <span>{quickEditMode ? 'Đang nhập nhanh (Excel)' : 'Nhập nhanh nhiều dòng'}</span>
                  </button>
                )}
                {(isAdmin || (!isTechnician && currentUser?.assignedBlocks && currentUser.assignedBlocks.length > 0)) && (
                  <>
                    {isAdmin && allDayOptions.length > 1 && (
                      <button
                        type="button"
                        disabled={savingDayOrder}
                        onClick={() => setShowDayOrderModal(true)}
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs border border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 rounded-md font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                        title="Kéo thả sắp xếp thứ tự các Dãy & Khu vực (VD: Khu Nhà ăn nằm giữa Dãy 3 và Dãy 4 như Bản đồ 3D)"
                      >
                        <ArrowUpDown size={13} />
                        <span>Sắp xếp thứ tự Dãy</span>
                      </button>
                    )}
                    {functionalCountInKtx > 0 && (
                      <button
                        type="button"
                        disabled={reordering}
                        onClick={handleMoveAllFunctionalToTop}
                        className="flex items-center gap-1.5 px-2.5 py-1 text-xs border border-pink-500/40 tint-pink text-pink-tone hover:opacity-90 rounded-md font-semibold transition-opacity disabled:opacity-50 cursor-pointer"
                        title="Đưa toàn bộ Phòng chức năng lên đầu mỗi Dãy (#1) và đồng bộ lên Bản đồ 3D"
                      >
                        <ArrowUpToLine size={13} />
                        <span>Chức năng lên đầu</span>
                      </button>
                    )}
                    {hasCustomOrderInActiveKtx && (
                      <button
                        type="button"
                        disabled={reordering}
                        onClick={handleResetRoomOrder}
                        className="flex items-center gap-1 px-2 py-1 text-xs border border-border rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 cursor-pointer"
                        title="Khôi phục thứ tự phòng mặc định theo số 1 → N"
                      >
                        <RotateCcw size={12} />
                        <span>Thứ tự mặc định</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        openRenumberModal(
                          filterDay || (daysWithRoomNumberGaps.length === 1 ? daysWithRoomNumberGaps[0].day : ALL_DAYS_SCOPE),
                          daysWithRoomNumberGaps.length > 0
                        )
                      }
                      className="flex items-center gap-1.5 px-2.5 py-1 text-xs border border-pri/40 bg-pri/10 text-pri hover:bg-pri/20 rounded-md font-semibold transition-colors cursor-pointer"
                      title="Đánh lại số thứ tự Phòng 1, 2, 3... hàng loạt"
                    >
                      <ListOrdered size={13} />
                      <span>Đánh số lại</span>
                    </button>
                  </>
                )}
                {selectedIds.size > 0 ? (
                  <button
                    type="button"
                    onClick={handleRequestBulkDelete}
                    className="flex items-center gap-1.5 px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-md shadow-sm transition-colors"
                  >
                    <Trash2 size={13} />
                    <span>Xóa ({selectedIds.size}) đã chọn</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs border border-border rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <CheckSquare size={13} />
                    <span>Chọn tất cả</span>
                  </button>
                )}
                {/* Xóa hàng loạt chỉ trong Công cụ CSVC */}
              </>
            )}
          </div>
        </div>

        {/* Excel-style Batch Quick Edit Action Ribbon */}
        {quickEditMode && (
          <div className="hidden lg:flex items-center justify-between gap-3 px-4 py-2.5 bg-emerald-500/10 border-b border-emerald-500/30 flex-wrap">
            <div className="flex items-center gap-2.5 text-xs flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-600 text-white font-bold">
                <Table2 size={12} />
                Chế độ nhập nhanh kiểu Excel
              </span>
              <span className="text-muted-foreground">
                Phím <strong className="text-foreground">Tab</strong> chuyển cột ·{' '}
                <strong className="text-foreground">↑ ↓ / Enter</strong> chuyển dòng · Tự tính <strong className="text-ok">Sức chứa = Bộ GT × 2</strong>
              </span>
              {quickDirtyRows.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-wnbg text-wn border border-wn/40 font-bold font-tabular">
                  Đang sửa {quickDirtyRows.length} phòng chưa lưu
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {quickDirtyRows.length > 0 && (
                <button
                  type="button"
                  disabled={savingQuickAll}
                  onClick={() => setQuickDrafts({})}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw size={12} />
                  <span>Hoàn tác ({quickDirtyRows.length})</span>
                </button>
              )}
              <button
                type="button"
                disabled={savingQuickAll || quickDirtyRows.length === 0}
                onClick={handleSaveQuickEditAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-45 cursor-pointer"
              >
                {savingQuickAll ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                <span>Lưu tất cả ({quickDirtyRows.length} phòng)</span>
              </button>
              <button
                type="button"
                disabled={savingQuickAll}
                onClick={toggleQuickEditMode}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-surf text-muted-foreground hover:text-foreground text-xs font-semibold transition-colors cursor-pointer"
              >
                <X size={13} />
                <span>Thoát</span>
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={24} className="animate-spin text-primary" /></div>
        ) : sortedRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
            <Package size={40} className="mb-3 opacity-30" />
            <p className="text-sm">{hasActiveFilters ? 'Không tìm thấy kết quả phù hợp' : `Chưa có dữ liệu cho ${activeKtx}`}</p>
          </div>
        ) : (
          <>
            {/* Mobile / Tablet Card View (< lg) */}
            <div className="lg:hidden divide-y divide-border">
              {/* Mobile select-all + summary strip */}
              <div className="px-3.5 py-2.5 bg-act/60 flex items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    onChange={toggleSelectAll}
                    className="w-4 h-4 rounded border-border text-primary cursor-pointer"
                  />
                  <span>Chọn tất cả ({sortedRows.length})</span>
                </label>
                <span className="text-[11px] text-muted-foreground font-tabular">
                  Giường tầng: <strong className="text-foreground">{(totals.so_bo_giuong || 0).toLocaleString()} bộ</strong> · Sức chứa: <strong className="text-ok">{(totals.giuong || 0).toLocaleString()} chỗ</strong>
                </span>
              </div>

              {!desktop && sortedRows.map(row => {
                const isEditing = editingId === row.id;
                const isSelected = selectedIds.has(row.id);
                const isHiddenRow = row.is_visible === false;
                const customCap = isCustomCapacity(row.so_bo_giuong, row.giuong, row.room_type);
                const equipmentItems = [
                  { label: 'Giường tầng', val: row.so_bo_giuong, suffix: ' bộ' },
                  { label: 'Sức chứa', val: row.giuong, suffix: ' chỗ', custom: customCap },
                  { label: 'Điều hòa', val: row.dieu_hoa },
                  { label: 'Tủ', val: row.tu },
                  { label: 'Quạt', val: row.quat },
                  { label: 'Ổ cắm', val: row.o_cam_dien },
                  { label: 'Remote', val: row.remote },
                  { label: 'Bóng tuýp', val: row.bong_tuyp },
                  { label: 'Bàn ăn', val: row.ban_an },
                  { label: 'Ghế ăn', val: row.ghe_an },
                ];

                return (
                  <div
                    key={row.id}
                    className={`p-3.5 space-y-2.5 transition-colors ${
                      isEditing
                        ? 'bg-primary/5'
                        : isSelected
                          ? 'bg-primary/10'
                          : isHiddenRow
                            ? 'bg-muted/25 opacity-75'
                            : 'bg-surf'
                    }`}
                  >
                    {/* Header: Checkbox + Location + Quick Toggles */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectRow(row.id)}
                          className="w-4 h-4 mt-0.5 rounded border-border text-primary cursor-pointer shrink-0"
                          title={`Chọn phòng ${row.phong_khu_vuc}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {(() => {
                              const siblings = buildingOrderedRowsMap.get(makeBuildingOrderKey(row.ktx, row.day)) || [];
                              const slotIdx = siblings.findIndex(s => s.id === row.id);
                              return slotIdx >= 0 ? (
                                <span className="text-[10px] font-bold font-tabular text-mu shrink-0">
                                  #{slotIdx + 1}
                                </span>
                              ) : null;
                            })()}
                            <div className="text-sm font-bold text-foreground leading-snug truncate">
                              {row.phong_khu_vuc}
                            </div>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {row.ktx} · {row.day}
                          </div>
                        </div>
                      </div>

                      {!isEditing && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleRoomType(row)}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-opacity ${
                              row.room_type === 'functional'
                                ? 'tint-pink text-pink-tone border-pink-tint'
                                : 'bg-bdg text-lnk border-bdr2'
                            }`}
                          >
                            {row.room_type === 'functional' ? 'Chức năng' : 'Phòng ở'}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleVisibility(row)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                              row.is_visible !== false
                                ? 'bg-okbg text-ok border-bdr2'
                                : 'bg-muted text-muted-foreground border-border'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${row.is_visible !== false ? 'bg-ok2' : 'bg-gray-400'}`} />
                            {row.is_visible !== false ? 'Hiện' : 'Ẩn'}
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing && editingRow ? (
                      <div className="space-y-2.5 pt-1">
                        <label className="text-[11px] text-muted-foreground space-y-1 block">
                          <span>Tên phòng / Khu vực (VD: BQL, Phòng 1...)</span>
                          <input
                            type="text"
                            value={editingRow.phong_khu_vuc}
                            onChange={e => setEditingRow(r => r ? { ...r, phong_khu_vuc: e.target.value } : r)}
                            placeholder="VD: BQL, Phòng 1..."
                            className="w-full px-2.5 py-1.5 text-xs font-bold border border-primary/60 rounded-lg bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[11px] text-muted-foreground space-y-1">
                            <span>Loại phòng</span>
                            <select
                              value={editingRow.room_type}
                              onChange={e => handleEditRoomTypeChange(e.target.value as 'accommodation' | 'functional')}
                              className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-background text-foreground"
                            >
                              <option value="accommodation">Phòng ở</option>
                              <option value="functional">Chức năng</option>
                            </select>
                          </label>
                          <label className="flex items-center gap-2 text-xs text-foreground pt-4 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editingRow.is_visible}
                              onChange={e => setEditingRow(r => r ? { ...r, is_visible: e.target.checked } : r)}
                              className="w-4 h-4 rounded border-border text-primary"
                            />
                            <span>Hiển thị trên Dashboard</span>
                          </label>
                        </div>
                        <div className="flex items-center justify-between text-[11px] px-2 py-1 rounded-lg bg-bdg/40 border border-bdr">
                          <span className="text-muted-foreground">1 bộ giường tầng = 2 chỗ</span>
                          <button
                            type="button"
                            onClick={() => {
                              const next = !editAutoLinkCap;
                              setEditAutoLinkCap(next);
                              if (next) {
                                setEditingRow(r => (r ? { ...r, giuong: r.so_bo_giuong * 2 } : r));
                              }
                            }}
                            className={`inline-flex items-center gap-1 font-semibold ${editAutoLinkCap ? 'text-ok' : 'text-wn'}`}
                          >
                            {editAutoLinkCap ? <Link2 size={11} /> : <Unlink size={11} />}
                            <span>{editAutoLinkCap ? 'Tự nhân ×2' : 'Chỉnh tay'}</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {NUMERIC_FIELDS.map(f => {
                            const metric = METRIC_CARDS.find(m => m.key === f);
                            return (
                              <label key={f as string} className="text-[10px] text-muted-foreground space-y-0.5">
                                <span className="truncate block">{metric?.label || String(f)}</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={(editingRow as any)[f as string]}
                                  onFocus={e => e.currentTarget.select()}
                                  onChange={e => handleEditNumericChange(f, Number(e.target.value))}
                                  className="w-full px-2 py-1 text-xs border border-border rounded-lg bg-background text-foreground font-tabular"
                                />
                              </label>
                            );
                          })}
                        </div>
                        <input
                          type="text"
                          value={editingRow.ghi_chu}
                          onChange={e => setEditingRow(r => r ? { ...r, ghi_chu: e.target.value } : r)}
                          placeholder="Ghi chú CSVC / sự cố..."
                          className="w-full px-2.5 py-1.5 text-xs border border-border rounded-lg bg-background text-foreground"
                        />
                        <div className="flex items-center justify-end gap-2 pt-1 flex-wrap">
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="px-3 py-1.5 rounded-lg bg-muted text-muted-foreground text-xs font-semibold"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEdit({ editNext: true })}
                            disabled={saving}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-pri/15 text-pri border border-pri/40 text-xs font-bold disabled:opacity-50"
                          >
                            {saving ? <Loader2 size={13} className="animate-spin" /> : <CornerDownLeft size={13} />}
                            <span>Lưu &amp; Tiếp</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEdit()}
                            disabled={saving}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-okbg text-ok text-xs font-bold disabled:opacity-50"
                          >
                            {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                            <span>Lưu</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Compact Equipment Strip */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-[11px] font-tabular">
                          {equipmentItems.map(eq => (
                            <div
                              key={eq.label}
                              title={eq.custom ? 'Sức chứa đang chỉnh tay khác chuẩn 1 bộ × 2 chỗ' : undefined}
                              className={`flex items-center justify-between px-2 py-1 rounded-lg border ${
                                eq.custom
                                  ? 'tint-wn border-wn/50 text-wn'
                                  : eq.val > 0
                                    ? 'bg-act/60 border-bdr text-tx'
                                    : 'bg-surf border-bdr/50 text-mu opacity-60'
                              }`}
                            >
                              <span className="truncate">{eq.label}</span>
                              <strong className="ml-1 shrink-0">
                                {eq.val}
                                {eq.suffix && <span className="font-normal opacity-80">{eq.suffix}</span>}
                              </strong>
                            </div>
                          ))}
                        </div>

                        {/* Notes / Issues */}
                        {row.ghi_chu && (
                          hasFacilityIssue(row.ghi_chu) ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold tint-wn text-wn border border-wn max-w-full">
                              <AlertTriangle size={12} className="shrink-0" />
                              <span className="truncate">{row.ghi_chu}</span>
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">{row.ghi_chu}</p>
                          )
                        )}

                        {/* Card Footer Actions */}
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-bdr">
                          <Link
                            href={getRow3DMapHref(row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-lnk bg-bdg/60 hover:bg-bdg transition-colors"
                          >
                            <Box size={13} />
                            <span>Bản đồ 3D</span>
                          </Link>

                          {canWriteFacility(row.ktx, row.day) ? (
                            <div className="flex items-center gap-1 flex-wrap justify-end">
                              {(() => {
                                const siblings = buildingOrderedRowsMap.get(makeBuildingOrderKey(row.ktx, row.day)) || [];
                                const slotIdx = siblings.findIndex(s => s.id === row.id);
                                const isFirst = slotIdx <= 0;
                                const isLast = slotIdx === -1 || slotIdx >= siblings.length - 1;
                                return (
                                  <>
                                    {!isFirst && (
                                      <button
                                        type="button"
                                        disabled={reordering}
                                        onClick={() => handleMoveRoomToTop(row)}
                                        title="Đưa lên đầu dãy (#1)"
                                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-xl border border-bdr bg-surf text-pri hover:bg-act disabled:opacity-40 cursor-pointer"
                                      >
                                        <ArrowUpToLine size={14} />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={reordering || isFirst}
                                      onClick={() => handleMoveRoomStep(row, -1)}
                                      title="Di chuyển lên trên"
                                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-xl border border-bdr bg-surf text-tx hover:bg-act disabled:opacity-35 cursor-pointer"
                                    >
                                      <ChevronUp size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={reordering || isLast}
                                      onClick={() => handleMoveRoomStep(row, 1)}
                                      title="Di chuyển xuống dưới"
                                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-xl border border-bdr bg-surf text-tx hover:bg-act disabled:opacity-35 cursor-pointer"
                                    >
                                      <ChevronDown size={14} />
                                    </button>
                                  </>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() => setCopyTemplateRow(row)}
                                title="Chép cấu hình phòng mẫu này cho các phòng khác"
                                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr bg-surf text-pri hover:bg-act text-xs font-semibold cursor-pointer"
                              >
                                <Copy size={13} />
                                <span>Chép mẫu</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => startEdit(row)}
                                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr bg-surf text-tx hover:bg-act text-xs font-semibold cursor-pointer"
                              >
                                <Edit2 size={13} />
                                <span>Sửa</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRequestDelete(row)}
                                disabled={checkingDeleteId === row.id}
                                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-bdr text-dgr hover:bg-dgrbg text-xs font-semibold disabled:opacity-50 cursor-pointer"
                              >
                                {checkingDeleteId === row.id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                                <span>Xóa</span>
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                              <Lock size={11} /> Chỉ xem
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View (lg+) */}
            <div className="hidden lg:block overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[1160px] border-separate border-spacing-0">
              <thead className="bg-act border-b border-bdr2 sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-2.5 w-10 text-center bg-act border-b border-bdr2">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      ref={el => {
                        if (el) el.indeterminate = isSomeSelected;
                      }}
                      onChange={toggleSelectAll}
                      className="w-4 h-4 rounded border-border text-primary cursor-pointer align-middle"
                      title={isAllSelected ? "Bỏ chọn tất cả" : "Chọn tất cả phòng hiển thị"}
                    />
                  </th>
                  <th className="px-2 py-2.5 text-left text-xs font-semibold text-muted-foreground whitespace-nowrap bg-act border-b border-bdr2" title="Kéo thả hoặc bấm mũi tên để sắp xếp vị trí phòng trong Dãy (đồng bộ sang Bản đồ 3D)">
                    Vị trí
                  </th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('ktx')}>KTX <SortIcon field="ktx" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('day')}>Dãy <SortIcon field="day" /></th>
                  <th
                    className={`${thClass} sticky left-0 z-30 bg-act border-b border-bdr2 border-r border-r-bdr shadow-[3px_0_8px_-3px_rgba(0,0,0,0.3)]`}
                    onClick={() => handleSort('phong_khu_vuc')}
                  >
                    Phòng/Khu vực <SortIcon field="phong_khu_vuc" />
                  </th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('room_type')}>Loại phòng <SortIcon field="room_type" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('is_visible')}>Hiển thị <SortIcon field="is_visible" /></th>
                  <th className={`${thClass} text-center bg-act border-b border-bdr2`} onClick={() => handleSort('so_bo_giuong')} title="Số bộ giường tầng vật lý (1 bộ = 2 chỗ)">
                    Giường tầng (bộ) <SortIcon field="so_bo_giuong" />
                  </th>
                  <th className={`${thClass} text-center bg-act border-b border-bdr2`} onClick={() => handleSort('giuong')} title="Tổng sức chứa thực tế (chỗ nằm)">
                    Sức chứa (chỗ) <SortIcon field="giuong" />
                  </th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('dieu_hoa')}>Điều hòa <SortIcon field="dieu_hoa" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('tu')}>Tủ <SortIcon field="tu" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('quat')}>Quạt <SortIcon field="quat" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('o_cam_dien')}>Ổ cắm <SortIcon field="o_cam_dien" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('remote')}>Remote <SortIcon field="remote" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('bong_tuyp')}>Bóng tuýp <SortIcon field="bong_tuyp" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('ban_an')}>Bàn ăn <SortIcon field="ban_an" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`} onClick={() => handleSort('ghe_an')}>Ghế ăn <SortIcon field="ghe_an" /></th>
                  <th className={`${thClass} bg-act border-b border-bdr2`}>Ghi chú</th>
                  <th className={`${thClass} text-right sticky right-0 z-30 bg-act border-b border-bdr2 border-l border-l-bdr shadow-[-3px_0_8px_-3px_rgba(0,0,0,0.3)]`}>
                    Thao tác
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {desktop && sortedRows.map((row, rowIdx) => {
                  const isEditing = !quickEditMode && editingId === row.id;
                  const isSelected = selectedIds.has(row.id);
                  const isHiddenRow = row.is_visible === false;
                  const writableRow = canWriteFacility(row.ktx, row.day);
                  const isQuickRowEditable = quickEditMode && writableRow;
                  const quickDraft = isQuickRowEditable
                    ? (quickDrafts[row.id] ?? buildBaseQuickDraft(row))
                    : null;
                  const isQuickDirty = isQuickRowEditable && isQuickRowDirty(row);
                  const rowDragEnabled = canDragReorder && writableRow && !isEditing && !quickEditMode;
                  const siblings = buildingOrderedRowsMap.get(makeBuildingOrderKey(row.ktx, row.day)) || [];
                  const slotIdx = siblings.findIndex(s => s.id === row.id);
                  const isFirstInDay = slotIdx <= 0;
                  const isLastInDay = slotIdx === -1 || slotIdx >= siblings.length - 1;
                  const draggingRow = dragRowId ? rows.find(r => r.id === dragRowId) : null;
                  const isSameDayDropTarget =
                    dragOverRowId === row.id &&
                    dragRowId !== row.id &&
                    draggingRow?.ktx === row.ktx &&
                    draggingRow?.day === row.day;

                  const stickyCellBg = isEditing
                    ? 'bg-card'
                    : isQuickDirty
                      ? 'bg-card'
                      : isSelected
                        ? 'bg-card'
                        : 'bg-surf';

                  return (
                    <tr
                      key={row.id}
                      draggable={rowDragEnabled}
                      onDragStart={e => {
                        if (!rowDragEnabled) return;
                        setDragRowId(row.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', row.id);
                      }}
                      onDragOver={e => {
                        if (!dragRowId || dragRowId === row.id) return;
                        if (draggingRow && draggingRow.ktx === row.ktx && draggingRow.day === row.day) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverRowId !== row.id) setDragOverRowId(row.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverRowId === row.id) setDragOverRowId(null);
                      }}
                      onDrop={e => {
                        e.preventDefault();
                        const srcId = dragRowId || e.dataTransfer.getData('text/plain');
                        if (srcId) {
                          void handleDropRoomRow(srcId, row);
                        }
                      }}
                      onDragEnd={() => {
                        setDragRowId(null);
                        setDragOverRowId(null);
                      }}
                      className={`transition-colors ${
                        isSameDayDropTarget
                          ? 'bg-primary/15 ring-2 ring-inset ring-primary/60'
                          : dragRowId === row.id
                            ? 'opacity-45 bg-primary/10'
                            : isQuickDirty
                              ? 'bg-emerald-500/10'
                              : isEditing
                                ? 'bg-primary/10'
                                : isSelected
                                  ? 'bg-primary/10'
                                  : isHiddenRow
                                    ? 'bg-muted/25 opacity-70 hover:opacity-100'
                                    : 'hover:bg-muted/30'
                      }`}
                    >
                      <td className="px-3 py-2 w-10 text-center border-b border-bdr/60" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectRow(row.id)}
                          className="w-4 h-4 rounded border-border text-primary cursor-pointer align-middle"
                          title={`Chọn phòng ${row.phong_khu_vuc}`}
                        />
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap border-b border-bdr/60" onClick={e => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1">
                          {rowDragEnabled ? (
                            <span
                              title="Kéo thả để di chuyển vị trí phòng trong Dãy"
                              className="cursor-grab active:cursor-grabbing text-muted-foreground/70 hover:text-foreground p-0.5"
                            >
                              <GripVertical size={13} />
                            </span>
                          ) : (
                            <span className="w-4 inline-block" />
                          )}
                          <span className="text-[11px] font-bold font-tabular text-muted-foreground w-6 text-center">
                            #{slotIdx >= 0 ? slotIdx + 1 : '—'}
                          </span>
                          {writableRow && !isEditing && !quickEditMode && (
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={reordering || isFirstInDay}
                                onClick={() => handleMoveRoomToTop(row)}
                                title={`Đưa ${row.phong_khu_vuc} lên đầu ${row.day} (#1)`}
                                className={`p-0.5 rounded transition-colors disabled:opacity-25 cursor-pointer disabled:cursor-default ${
                                  row.room_type === 'functional' && !isFirstInDay
                                    ? 'text-pink-tone hover:bg-pink-500/15'
                                    : 'text-muted-foreground hover:text-primary hover:bg-muted'
                                }`}
                              >
                                <ArrowUpToLine size={12} />
                              </button>
                              <button
                                type="button"
                                disabled={reordering || isFirstInDay}
                                onClick={() => handleMoveRoomStep(row, -1)}
                                title="Di chuyển lên 1 vị trí"
                                className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-25 cursor-pointer disabled:cursor-default"
                              >
                                <ChevronUp size={12} />
                              </button>
                              <button
                                type="button"
                                disabled={reordering || isLastInDay}
                                onClick={() => handleMoveRoomStep(row, 1)}
                                title="Di chuyển xuống 1 vị trí"
                                className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-25 cursor-pointer disabled:cursor-default"
                              >
                                <ChevronDown size={12} />
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                      <td className={`${tdClass} border-b border-bdr/60`}><span className="text-xs bg-muted px-1.5 py-0.5 rounded font-medium">{row.ktx}</span></td>
                      <td className={`${tdClass} border-b border-bdr/60`}><span className="font-medium">{row.day}</span></td>
                      <td
                        className={`${tdClass} sticky left-0 z-10 ${stickyCellBg} border-b border-bdr/60 border-r border-r-bdr shadow-[3px_0_8px_-3px_rgba(0,0,0,0.28)]`}
                      >
                        {isEditing && editingRow ? (
                          <input
                            type="text"
                            value={editingRow.phong_khu_vuc}
                            onChange={e => setEditingRow(r => r ? { ...r, phong_khu_vuc: e.target.value } : r)}
                            onKeyDown={handleSingleEditKeyDown}
                            placeholder="VD: BQL, Phòng 1..."
                            className="w-32 px-2 py-1 text-xs font-bold border border-primary/60 rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                          />
                        ) : (
                          <div className="flex items-center gap-1.5">
                            {isQuickDirty && (
                              <span
                                className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                                title="Dòng này đã có thay đổi chưa lưu"
                              />
                            )}
                            <div className="leading-tight">
                              <span className="font-semibold text-foreground block">{row.phong_khu_vuc}</span>
                              <span className="text-[10px] text-muted-foreground font-normal block">{row.day}</span>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Loại phòng — 1-click toggle */}
                      <td className={`${tdClass} border-b border-bdr/60`}>
                        {isEditing && editingRow ? (
                          <select
                            value={editingRow.room_type}
                            onChange={e => handleEditRoomTypeChange(e.target.value as 'accommodation' | 'functional')}
                            onKeyDown={handleSingleEditKeyDown}
                            className="px-2 py-1 text-xs border border-border rounded bg-background text-foreground"
                          >
                            <option value="accommodation">Phòng ở</option>
                            <option value="functional">Chức năng</option>
                          </select>
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleRoomType(row)}
                            title={
                              row.room_type === 'functional'
                                ? 'Bấm để chuyển về Phòng ở'
                                : 'Bấm để chuyển thành Phòng chức năng'
                            }
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold transition-opacity hover:opacity-80 ${
                              row.room_type === 'functional'
                                ? 'tint-pink text-pink-tone border border-pink-tint'
                                : 'bg-bdg text-lnk border border-bdr2'
                            }`}
                          >
                            {row.room_type === 'functional' ? 'Chức năng' : 'Phòng ở'}
                          </button>
                        )}
                      </td>

                      {/* Hiển thị */}
                      <td className={`${tdClass} border-b border-bdr/60`}>
                        {isEditing && editingRow ? (
                          <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs">
                            <input
                              type="checkbox"
                              checked={editingRow.is_visible}
                              onChange={e => setEditingRow(r => r ? { ...r, is_visible: e.target.checked } : r)}
                              className="w-3.5 h-3.5 rounded border-border text-primary"
                            />
                            <span>{editingRow.is_visible ? 'Hiện' : 'Ẩn'}</span>
                          </label>
                        ) : (
                          <button
                            type="button"
                            onClick={() => toggleVisibility(row)}
                            title={row.is_visible !== false ? 'Bấm để ẩn khỏi Dashboard & KPI' : 'Bấm để hiện lên Dashboard & KPI'}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold transition-all border ${
                              row.is_visible !== false
                                ? 'bg-okbg text-ok border-bdr2 hover:opacity-85'
                                : 'bg-muted text-muted-foreground border-border opacity-70 hover:opacity-100'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${row.is_visible !== false ? 'bg-ok2' : 'bg-gray-400'}`} />
                            <span>{row.is_visible !== false ? 'Hiện' : 'Ẩn'}</span>
                          </button>
                        )}
                      </td>

                      {isQuickRowEditable && quickDraft ? (
                        <>
                          {NUMERIC_FIELDS.map((f, colIdx) => (
                            <td key={f as string} className="px-1.5 py-1.5 text-center border-b border-bdr/60">
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <input
                                  type="number"
                                  min={0}
                                  data-qe-row={rowIdx}
                                  data-qe-col={colIdx}
                                  value={(quickDraft as any)[f as string]}
                                  onFocus={e => e.currentTarget.select()}
                                  onChange={e => updateQuickDraftNumeric(row, f, Number(e.target.value))}
                                  onKeyDown={e => handleQuickGridKeyDown(e, rowIdx, colIdx)}
                                  className={`${inputClass} ${
                                    (quickDraft as any)[f as string] !== (row as any)[f as string]
                                      ? 'border-emerald-500 ring-1 ring-emerald-500/40 font-bold'
                                      : ''
                                  }`}
                                />
                                {f === 'giuong' && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => {
                                      setQuickDrafts(prev => {
                                        const cur = prev[row.id] ?? buildBaseQuickDraft(row);
                                        const nextAuto = !cur.autoLinkCap;
                                        return {
                                          ...prev,
                                          [row.id]: {
                                            ...cur,
                                            autoLinkCap: nextAuto,
                                            ...(nextAuto ? { giuong: cur.so_bo_giuong * 2 } : {}),
                                          },
                                        };
                                      });
                                    }}
                                    title={quickDraft.autoLinkCap ? 'Tự động = Bộ GT × 2 (bấm để chỉnh tay)' : 'Đang chỉnh tay (bấm để khóa lại ×2)'}
                                    className={`inline-flex items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                                      quickDraft.autoLinkCap ? 'text-ok' : 'text-wn'
                                    }`}
                                  >
                                    {quickDraft.autoLinkCap ? <Link2 size={9} /> : <Unlink size={9} />}
                                    <span>{quickDraft.autoLinkCap ? '×2' : 'tay'}</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          ))}
                          <td className="px-1.5 py-1.5 border-b border-bdr/60">
                            <input
                              type="text"
                              data-qe-row={rowIdx}
                              data-qe-col={NUMERIC_FIELDS.length}
                              value={quickDraft.ghi_chu}
                              onChange={e => updateQuickDraftNote(row, e.target.value)}
                              onKeyDown={e => handleQuickGridKeyDown(e, rowIdx, NUMERIC_FIELDS.length)}
                              placeholder="Ghi chú..."
                              className={`w-28 px-1.5 py-0.5 text-xs border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary ${
                                quickDraft.ghi_chu !== (row.ghi_chu || '')
                                  ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                                  : 'border-border'
                              }`}
                            />
                          </td>
                          <td
                            className={`px-3 py-2 text-right sticky right-0 z-10 ${stickyCellBg} border-b border-bdr/60 border-l border-l-bdr shadow-[-3px_0_8px_-3px_rgba(0,0,0,0.28)]`}
                          >
                            <div className="flex items-center justify-end gap-1">
                              {isQuickDirty ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQuickDrafts(prev => {
                                      const next = { ...prev };
                                      delete next[row.id];
                                      return next;
                                    })
                                  }
                                  title="Hoàn tác thay đổi của phòng này"
                                  className="p-1.5 rounded-lg bg-wnbg text-wn hover:opacity-90 transition-colors cursor-pointer"
                                >
                                  <RotateCcw size={13} />
                                </button>
                              ) : (
                                <span className="text-[10px] text-muted-foreground/70 pr-1">Sẵn sàng</span>
                              )}
                              <button
                                type="button"
                                onClick={() => setCopyTemplateRow(row)}
                                title="Chép cấu hình phòng mẫu này cho các phòng khác"
                                className="p-1.5 rounded-lg text-pri hover:bg-pri/15 transition-colors cursor-pointer"
                              >
                                <Copy size={13} />
                              </button>
                            </div>
                          </td>
                        </>
                      ) : isEditing && editingRow ? (
                        <>
                          {NUMERIC_FIELDS.map(f => (
                            <td key={f as string} className="px-2 py-1.5 text-center border-b border-bdr/60">
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <input
                                  type="number"
                                  min={0}
                                  data-single-edit-id={row.id}
                                  data-single-edit-field={f as string}
                                  value={(editingRow as any)[f as string]}
                                  onFocus={e => e.currentTarget.select()}
                                  onChange={e => handleEditNumericChange(f, Number(e.target.value))}
                                  onKeyDown={handleSingleEditKeyDown}
                                  className={inputClass}
                                />
                                {f === 'giuong' && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => {
                                      const next = !editAutoLinkCap;
                                      setEditAutoLinkCap(next);
                                      if (next) {
                                        setEditingRow(r => (r ? { ...r, giuong: r.so_bo_giuong * 2 } : r));
                                      }
                                    }}
                                    title={editAutoLinkCap ? 'Đang tự động = Bộ GT × 2 (bấm để chỉnh tay)' : 'Đang chỉnh tay (bấm để khóa lại ×2)'}
                                    className={`inline-flex items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                                      editAutoLinkCap ? 'text-ok' : 'text-wn'
                                    }`}
                                  >
                                    {editAutoLinkCap ? <Link2 size={10} /> : <Unlink size={10} />}
                                    <span>{editAutoLinkCap ? '×2' : 'tay'}</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          ))}
                          <td className="px-2 py-1.5 border-b border-bdr/60">
                            <input
                              type="text"
                              value={editingRow.ghi_chu}
                              onChange={e => setEditingRow(r => r ? { ...r, ghi_chu: e.target.value } : r)}
                              onKeyDown={handleSingleEditKeyDown}
                              className="w-28 px-1.5 py-0.5 text-sm border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                          </td>
                          <td
                            className={`px-3 py-2 text-right sticky right-0 z-10 ${stickyCellBg} border-b border-bdr/60 border-l border-l-bdr shadow-[-3px_0_8px_-3px_rgba(0,0,0,0.28)]`}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => saveEdit({ editNext: true })}
                                disabled={saving}
                                title="Lưu & tự mở sửa phòng kế tiếp (Enter)"
                                className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg bg-pri text-white hover:opacity-90 transition-opacity disabled:opacity-50 text-[11px] font-bold cursor-pointer"
                              >
                                {saving ? <Loader2 size={13} className="animate-spin" /> : <CornerDownLeft size={13} />}
                                <span>Tiếp</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => saveEdit()}
                                disabled={saving}
                                title="Lưu & đóng"
                                className="p-1.5 rounded-lg bg-okbg text-ok hover:opacity-90 transition-colors disabled:opacity-50 cursor-pointer"
                              >
                                {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                              </button>
                              <button
                                type="button"
                                onClick={cancelEdit}
                                title="Hủy (Esc)"
                                className="p-1.5 rounded-lg bg-muted text-muted-foreground hover:bg-muted/80 transition-colors cursor-pointer"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className={`${tdClass} text-center font-tabular font-semibold text-lnk border-b border-bdr/60`}>
                            {row.so_bo_giuong}
                          </td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>
                            <div className="inline-flex flex-col items-center leading-tight">
                              <span className="font-bold text-ok">{row.giuong}</span>
                              {isCustomCapacity(row.so_bo_giuong, row.giuong, row.room_type) && (
                                <span
                                  className="text-[10px] font-semibold text-wn"
                                  title={`Sức chứa đang chỉnh tay (${row.giuong} chỗ ≠ ${row.so_bo_giuong} bộ × 2)`}
                                >
                                  chỉnh tay
                                </span>
                              )}
                            </div>
                          </td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.dieu_hoa}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.tu}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.quat}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.o_cam_dien}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.remote}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.bong_tuyp}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.ban_an}</td>
                          <td className={`${tdClass} text-center font-tabular border-b border-bdr/60`}>{row.ghe_an}</td>
                          <td className={`${tdClass} max-w-[160px] border-b border-bdr/60`} title={row.ghi_chu || ''}>
                            {hasFacilityIssue(row.ghi_chu) ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold tint-wn text-wn border border-wn max-w-full truncate">
                                <AlertTriangle size={11} className="shrink-0" />
                                <span className="truncate">{row.ghi_chu}</span>
                              </span>
                            ) : (
                              <span className="text-muted-foreground truncate block">{row.ghi_chu || '—'}</span>
                            )}
                          </td>
                          <td
                            className={`px-3 py-2 text-right sticky right-0 z-10 ${stickyCellBg} border-b border-bdr/60 border-l border-l-bdr shadow-[-3px_0_8px_-3px_rgba(0,0,0,0.28)]`}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <Link
                                href={getRow3DMapHref(row)}
                                className="p-1.5 rounded-lg text-lnk hover:bg-bdg transition-colors"
                                title={detectDiningHallSlot(row) ? 'Mở khu Nhà ăn này trên Bản đồ 3D' : 'Mở phòng này trên Bản đồ 3D'}
                              >
                                <Box size={14} />
                              </Link>
                              {canWriteFacility(row.ktx, row.day) ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setCopyTemplateRow(row)}
                                    className="p-1.5 rounded-lg text-pri hover:bg-pri/15 transition-colors cursor-pointer"
                                    title="Chép cấu hình phòng mẫu này cho các phòng khác / cả Dãy"
                                  >
                                    <Copy size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startEdit(row)}
                                    className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                                    title="Sửa phòng này (bấm Enter để lưu & qua phòng kế tiếp)"
                                  >
                                    <Edit2 size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRequestDelete(row)}
                                    disabled={checkingDeleteId === row.id}
                                    className="p-1.5 rounded-lg text-mu hover:bg-dgrbg hover:text-dgr transition-colors disabled:opacity-50 cursor-pointer"
                                    title="Xóa phòng (Chỉ cho phép khi 0 công nhân)"
                                  >
                                    {checkingDeleteId === row.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                                  </button>
                                </>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/60" title="Chỉ xem">
                                  <Lock size={12} />
                                </span>
                              )}
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-muted/60 border-t-2 border-border">
                <tr>
                  <td className="px-3 py-2.5 text-xs font-bold text-foreground" colSpan={7}>TỔNG CỘNG ({filteredRows.length} phòng)</td>
                  {METRIC_CARDS.map(m => (
                    <td key={m.key} className="px-3 py-2.5 text-center text-sm font-bold text-foreground font-tabular">
                      {(totals[m.key] || 0).toLocaleString()}
                    </td>
                  ))}
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
            </div>
          </>
        )}
      </div>

      {/* Import Help */}
      <div className="text-xs text-muted-foreground bg-muted/40 border border-border rounded-lg px-3 py-2 leading-relaxed">
        <span className="font-semibold text-foreground">Form mẫu chuẩn 17 cột (Nhập &amp; Xuất Excel):</span> Bấm <strong>Tải file mẫu</strong> để lấy file <code className="bg-muted px-1 rounded">.xlsx</code> cài sẵn công thức <strong>Sức chứa (chỗ) = Giường tầng (bộ) × 2</strong> cùng Sheet hướng dẫn. Hỗ trợ các cột: <em>STT, Khu KTX, Dãy, Phòng / Khu vực, Loại phòng, Hiển thị sơ đồ, Giường tầng (bộ), Sức chứa (chỗ), Điều hòa, Tủ, Quạt, Ổ cắm điện, Remote, Bóng tuýp, Bàn ăn, Ghế ăn, Ghi chú</em> (và tương thích ngược với file cũ chỉ có 1 cột &quot;Giường&quot; qua hộp thoại xác nhận).
      </div>

      {/* Floating Bottom Save Bar for Quick Edit Mode */}
      {quickEditMode && quickDirtyRows.length > 0 && (
        <div className="hidden lg:flex fixed bottom-5 right-6 z-40 items-center gap-3 px-4 py-2.5 rounded-2xl bg-card border-2 border-emerald-500/60 shadow-2xl animate-in fade-in">
          <div className="text-xs">
            <span className="font-bold text-foreground">
              Đã chỉnh sửa <span className="text-ok font-tabular">{quickDirtyRows.length}</span> phòng
            </span>
            <span className="text-muted-foreground ml-1.5">chưa lưu</span>
          </div>
          <button
            type="button"
            disabled={savingQuickAll}
            onClick={() => setQuickDrafts({})}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-surf text-muted-foreground hover:text-foreground text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>Hoàn tác</span>
          </button>
          <button
            type="button"
            disabled={savingQuickAll}
            onClick={handleSaveQuickEditAll}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition-colors disabled:opacity-50 cursor-pointer"
          >
            {savingQuickAll ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            <span>Lưu tất cả ({quickDirtyRows.length} phòng)</span>
          </button>
        </div>
      )}
    </div>
  );
}
