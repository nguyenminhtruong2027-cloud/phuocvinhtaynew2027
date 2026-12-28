'use client';

import {useAuth as useHubAuth} from '@/context/AuthContext';
import {useHubFilter} from '@/lib/useHubView';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck2,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Trash2,
  Loader2,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useAudit } from '@/context/AuditContext';
import { useOperations } from '@/context/OperationsContext';
import { fetchFacilitiesList } from '@/lib/facilityCapacity';
import { useKtxZones } from '@/lib/ktxZones';
import { getVNDateString } from '@/lib/vnDate';
import { normalizeToDDMMYYYY } from '@/lib/cccdHelpers';
import {
  addDaysYMD,
  completePreventiveTask,
  createPreventiveTask,
  deletePreventiveTask,
  fetchPreventiveTasks,
  formatVnd,
  getPreventiveDueStatus,
  PREVENTIVE_CATEGORY_META,
  seedDefaultPreventiveTemplates,
  type PreventiveCategory,
  type PreventiveMaintenanceTask,
} from '@/lib/preventiveMaintenance';

export default function PreventiveMaintenanceTab() {
  const { currentUser, isAdmin, canOperateMaintenance, canAccessMaintenanceBlock } = useAuth();
  const { addLog } = useAudit();
  const { selectedKtxScope } = useOperations();
  const { zones: ktxZones } = useKtxZones();

  const [tasks, setTasks] = useState<PreventiveMaintenanceTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [facilityKtxList, setFacilityKtxList] = useState<string[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  // New task form
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<PreventiveCategory>('fire_safety');
  const [ktx, setKtx] = useState(() => (selectedKtxScope !== 'all' ? selectedKtxScope : ''));
  const [day, setDay] = useState('Toàn khu');
  const [locationLabel, setLocationLabel] = useState('');
  const [intervalDays, setIntervalDays] = useState(30);
  const [nextDueDate, setNextDueDate] = useState(() => addDaysYMD(getVNDateString(), 7));
  const [estimatedCost, setEstimatedCost] = useState(0);
  const [notes, setNotes] = useState('');

  const actorLabel = currentUser?.name || currentUser?.email || 'Kỹ thuật / Quản lý';

  const {currentUser:viewer}=useHubAuth();
  const {visible:hubVisible}=useHubFilter(viewer?.id,viewer?.role==='super_admin');
  const ktxList = useMemo(() => {
    const set = new Set<string>();
    ktxZones.forEach(z => {
      if (z.name && z.status !== 'archived') set.add(z.name);
    });
    facilityKtxList.forEach(k => {
      if (k) set.add(k);
    });
    if (set.size === 0) set.add('KTX Chính');
    return Array.from(set).filter(hubVisible);
  }, [hubVisible,ktxZones, facilityKtxList]);

  useEffect(() => {
    if (selectedKtxScope !== 'all') {
      setKtx(selectedKtxScope);
    } else if (ktxList.length > 0 && !ktxList.includes(ktx)) {
      setKtx(ktxList[0]);
    }
  }, [selectedKtxScope, ktxList, ktx]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, facs] = await Promise.all([
        fetchPreventiveTasks(),
        fetchFacilitiesList(false).catch(() => []),
      ]);
      setTasks(list);
      const uniqueKtx = Array.from(new Set(facs.map(f => f.ktx?.trim()).filter(Boolean)));
      setFacilityKtxList(uniqueKtx);
    } catch {
      toast.error('Không thể tải lịch bảo dưỡng định kỳ.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const scopedTasks = useMemo(() => {
    return tasks
      .filter(t => {
        if (!hubVisible(t.ktx)) return false;
        if (selectedKtxScope !== 'all' && t.ktx && t.ktx !== selectedKtxScope) return false;
        if (!isAdmin && t.day && t.day !== 'Toàn khu') {
          return canOperateMaintenance && canAccessMaintenanceBlock(t.day, t.ktx);
        }
        return true;
      })
      .sort((a, b) => (a.next_due_date || '').localeCompare(b.next_due_date || ''));
  }, [hubVisible, tasks, selectedKtxScope, isAdmin, canOperateMaintenance, canAccessMaintenanceBlock]);

  const summary = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    let totalEstimatedCost = 0;
    for (const t of scopedTasks) {
      const st = getPreventiveDueStatus(t);
      if (st.state === 'overdue') overdue++;
      else if (st.state === 'due_soon') dueSoon++;
      totalEstimatedCost += Number(t.estimated_cost || 0);
    }
    return { overdue, dueSoon, total: scopedTasks.length, totalEstimatedCost };
  }, [scopedTasks]);

  const handleSeedTemplates = async () => {
    setSeeding(true);
    try {
      const targetKtx = selectedKtxScope !== 'all' ? selectedKtxScope : ktxList[0] || 'KTX Chính';
      const created = await seedDefaultPreventiveTemplates(targetKtx, actorLabel);
      setTasks(prev => [...prev, ...created]);
      addLog(actorLabel, 'PREVENTIVE_MAINT_UPDATE', `Khởi tạo ${created.length} lịch bảo dưỡng định kỳ mẫu tại ${targetKtx}`);
      toast.success(`Đã tạo ${created.length} hạng mục bảo dưỡng định kỳ chuẩn KTX.`);
    } catch {
      toast.error('Không thể tạo bộ lịch mẫu.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusyId('new');
    try {
      const created = await createPreventiveTask({
        title: title.trim(),
        category,
        ktx: ktx.trim(),
        day: day.trim() || 'Toàn khu',
        location_label: locationLabel.trim(),
        interval_days: Math.max(7, Number(intervalDays) || 30),
        last_done_date: null,
        next_due_date: nextDueDate || addDaysYMD(getVNDateString(), 30),
        last_done_by: null,
        estimated_cost: Math.max(0, Number(estimatedCost) || 0),
        notes: notes.trim(),
        status: 'active',
      });
      setTasks(prev => [...prev, created]);
      addLog(actorLabel, 'PREVENTIVE_MAINT_UPDATE', `Thêm lịch bảo dưỡng định kỳ: ${created.title} (chu kỳ ${created.interval_days} ngày)`);
      toast.success(`Đã thêm hạng mục "${created.title}"`);
      setTitle('');
      setLocationLabel('');
      setEstimatedCost(0);
      setNotes('');
      setShowForm(false);
    } catch {
      toast.error('Không thể thêm lịch bảo dưỡng.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCompleteCycle = async (task: PreventiveMaintenanceTask) => {
    setBusyId(task.id);
    try {
      const updated = await completePreventiveTask(task, actorLabel);
      setTasks(prev => prev.map(t => (t.id === task.id ? updated : t)));
      addLog(
        actorLabel,
        'PREVENTIVE_MAINT_UPDATE',
        `Hoàn thành bảo dưỡng định kỳ "${task.title}" (${task.day}) — Kỳ tiếp theo: ${updated.next_due_date}`
      );
      toast.success(
        `Đã xác nhận hoàn thành! Hạn kỳ kế tiếp tự động chuyển sang ${normalizeToDDMMYYYY(updated.next_due_date)}.`
      );
    } catch {
      toast.error('Không thể cập nhật trạng thái hoàn thành.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task: PreventiveMaintenanceTask) => {
    setBusyId(task.id);
    try {
      await deletePreventiveTask(task.id);
      setTasks(prev => prev.filter(t => t.id !== task.id));
      toast.success(`Đã xóa hạng mục "${task.title}"`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="max-w-screen-2xl mx-auto p-3 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-tx flex items-center gap-2">
            <CalendarCheck2 size={20} className="text-lnk" />
            <span>Lịch Bảo Dưỡng Định Kỳ (Phòng Ngừa Sự Cố)</span>
          </h1>
          <p className="text-xs text-mu mt-0.5">
            Theo dõi chu kỳ vệ sinh điều hòa, kiểm định bình PCCC, kiểm tra tủ điện và bồn nước. Xác nhận 1 chạm để tự tính hạn kỳ sau.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            onClick={() => setShowForm(v => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer"
          >
            <Plus size={14} />
            <span>Thêm lịch bảo dưỡng</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-dgr">Quá hạn bảo dưỡng</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-dgr mt-1">{summary.overdue}</div>
          <p className="text-[11px] text-mu mt-0.5">Cần kiểm tra thực hiện ngay</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-wn">Sắp đến hạn (≤7 ngày)</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-wn mt-1">{summary.dueSoon}</div>
          <p className="text-[11px] text-mu mt-0.5">Chuẩn bị vật tư &amp; nhân lực</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-mu">Tổng hạng mục định kỳ</div>
          <div className="text-2xl font-extrabold font-mono font-tabular text-tx mt-1">{summary.total}</div>
          <p className="text-[11px] text-mu mt-0.5">Đang theo dõi chủ động</p>
        </div>
        <div className="rounded-2xl border border-bdr bg-surf p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-lnk">Dự toán chu kỳ</div>
          <div className="text-xl font-extrabold font-mono font-tabular text-lnk mt-1">
            {formatVnd(summary.totalEstimatedCost)}
          </div>
          <p className="text-[11px] text-mu mt-0.5">Ước tính chi phí vật tư/dịch vụ</p>
        </div>
      </div>

      {/* Add Form */}
      {showForm && (
        <form onSubmit={handleCreate} className="rounded-2xl border border-bdr2 bg-surf p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-tx">Tạo hạng mục bảo dưỡng định kỳ mới</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-tx mb-1">Tên hạng mục *</label>
              <input
                required
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="VD: Vệ sinh điều hòa Dãy 1 & Dãy 2"
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx focus:outline-none focus:border-pri"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Nhóm thiết bị</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value as PreventiveCategory)}
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
              >
                {Object.entries(PREVENTIVE_CATEGORY_META).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Khu KTX</label>
              <select
                value={ktx}
                onChange={e => setKtx(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
              >
                {ktxList.map(k => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Dãy / Phạm vi</label>
              <input
                value={day}
                onChange={e => setDay(e.target.value)}
                placeholder="Toàn khu hoặc Dãy 1"
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Vị trí chi tiết</label>
              <input
                value={locationLabel}
                onChange={e => setLocationLabel(e.target.value)}
                placeholder="Hành lang, tủ điện, phòng 1-15..."
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Chu kỳ lặp (ngày)</label>
              <input
                type="number"
                min={7}
                max={365}
                value={intervalDays}
                onChange={e => setIntervalDays(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs font-mono text-tx"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Hạn thực hiện kế tiếp</label>
              <input
                type="date"
                value={nextDueDate}
                onChange={e => setNextDueDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs font-mono text-tx"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-tx mb-1">Dự toán chi phí (VNĐ)</label>
              <input
                type="number"
                min={0}
                step={10000}
                value={estimatedCost}
                onChange={e => setEstimatedCost(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs font-mono text-tx"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-tx mb-1">Hướng dẫn / Checklist kiểm tra</label>
            <input
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Ghi chú kỹ thuật cần kiểm tra mỗi kỳ..."
              className="w-full px-3 py-2 rounded-xl border border-bdr2 bg-page text-xs text-tx"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-2 rounded-xl border border-bdr2 bg-page text-xs font-semibold text-mu hover:text-tx cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={busyId === 'new'}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {busyId === 'new' ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              <span>Lưu hạng mục</span>
            </button>
          </div>
        </form>
      )}

      {/* Task List */}
      {loading ? (
        <div className="rounded-2xl border border-bdr bg-surf py-12 flex items-center justify-center gap-2 text-xs text-mu">
          <Loader2 size={16} className="animate-spin" />
          <span>Đang tải lịch bảo dưỡng định kỳ...</span>
        </div>
      ) : scopedTasks.length === 0 ? (
        <div className="rounded-2xl border border-bdr bg-surf p-10 text-center space-y-3">
          <CalendarCheck2 size={28} className="mx-auto text-ic" />
          <div>
            <p className="text-sm font-bold text-tx">Chưa có lịch bảo dưỡng định kỳ nào</p>
            <p className="text-xs text-mu mt-0.5">
              Bấm nút bên dưới để nạp sẵn 4 hạng mục tiêu chuẩn KTX (PCCC, Điều hòa, Tủ điện, Bồn nước).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSeedTemplates()}
            disabled={seeding}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pri hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {seeding ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            <span>Nạp bộ lịch mẫu KTX (4 hạng mục)</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {scopedTasks.map(task => {
            const due = getPreventiveDueStatus(task);
            const catMeta = PREVENTIVE_CATEGORY_META[task.category] || PREVENTIVE_CATEGORY_META.general;
            const badgeCls =
              due.state === 'overdue'
                ? 'bg-dgrbg text-dgr border-dgr/35'
                : due.state === 'due_soon'
                ? 'tint-wn text-wn border-wn/35'
                : 'bg-okbg/50 text-ok border-ok2/35';

            return (
              <div
                key={task.id}
                className={`rounded-2xl border bg-surf p-4 flex flex-col justify-between gap-3 ${
                  due.state === 'overdue' ? 'border-dgr/45' : 'border-bdr'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-act border border-bdr2 text-[10px] font-bold text-tx">
                        {catMeta.shortLabel}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 ${badgeCls}`}>
                        {due.state === 'overdue' ? <AlertTriangle size={10} /> : <Clock size={10} />}
                        {due.label}
                      </span>
                      <span className="text-[11px] font-mono text-mu">Chu kỳ {task.interval_days}n</span>
                    </div>
                    {isAdmin && process.env.NEXT_PUBLIC_KTX_RBAC_V5 !== 'enabled' && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(task)}
                        disabled={busyId === task.id}
                        className="p-1 rounded-lg text-mu hover:text-dgr hover:bg-dgrbg/50 cursor-pointer"
                        title="Xóa hạng mục"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>

                  <h4 className="text-sm font-extrabold text-tx leading-snug">{task.title}</h4>

                  <div className="text-[11px] text-mu flex flex-wrap gap-x-2">
                    <span>{task.ktx} · {task.day}</span>
                    {task.location_label && <span>· {task.location_label}</span>}
                    {task.estimated_cost > 0 && (
                      <span className="text-lnk font-semibold">· Dự toán: {formatVnd(task.estimated_cost)}</span>
                    )}
                  </div>

                  {task.notes && <p className="text-xs text-tx/80 pt-0.5">{task.notes}</p>}
                </div>

                <div className="pt-2.5 border-t border-bdr flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="text-mu space-y-0.5">
                    <div>
                      Hạn kế tiếp: <strong className="text-tx font-mono">{normalizeToDDMMYYYY(task.next_due_date)}</strong>
                    </div>
                    {task.last_done_date && (
                      <div>
                        Lần gần nhất: <span className="font-mono">{normalizeToDDMMYYYY(task.last_done_date)}</span>
                        {task.last_done_by ? ` (${task.last_done_by})` : ''}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={busyId === task.id}
                    onClick={() => void handleCompleteCycle(task)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-ok2 hover:opacity-95 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {busyId === task.id ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={13} />
                    )}
                    <span>Hoàn thành kỳ này</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
