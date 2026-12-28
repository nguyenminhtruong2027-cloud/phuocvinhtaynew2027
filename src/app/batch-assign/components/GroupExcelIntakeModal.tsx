'use client';

import { ImportUnconfirmed } from '@/lib/excelTransaction';
import React, { useRef, useState } from 'react';

import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  ShieldAlert,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Worker } from '@/data/workers';
import { fetchBlacklist, matchBlacklistInMemory, type BlacklistRecord } from '@/lib/disciplineService';
import { fetchAllDepartedWorkers } from '@/lib/departedWorkers';
import { getVNDateString } from '@/lib/vnDate';

interface ParsedCandidate {
  rowNum: number;
  worker: Worker;
  status: 'ready' | 'blacklist' | 'duplicate_active' | 'duplicate_file';
  reason?: string;
  formerNotice?: string;
}

interface GroupExcelIntakeModalProps {
  existingWorkers: Worker[];
  defaultKtx: string;
  onImportWorkers: (rows: Worker[]) => Promise<boolean>;
  onImportedIds: (workerIds: string[], unitHint?: string) => void;
  onClose: () => void;
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function pickCol(row: Record<string, unknown>, keys: string[]): string {
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeader(k);
    if (keys.some(target => nk === target || nk.includes(target))) {
      const val = String(v ?? '').trim();
      if (val) return val;
    }
  }
  return '';
}

function genId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function GroupExcelIntakeModal({
  existingWorkers,
  defaultKtx,
  onImportWorkers,
  onImportedIds,
  onClose,
}: GroupExcelIntakeModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useState('');
  const [candidates, setCandidates] = useState<ParsedCandidate[]>([]);

  const handleDownloadSample = async () => {
    const sample = [
      {
        'Họ và tên': 'Nguyễn Văn An',
        'Mã NV': '4501234',
        'CCCD': '079095001234',
        'Giới tính': 'Nam',
        'Ngày sinh': '15/05/1995',
        'Số điện thoại': '0912345678',
        'Đơn vị': 'XD',
        'Tiểu đoàn': '06.1',
        'Tổ trưởng': 'Trần Văn B',
        'SĐT Tổ trưởng': '0987654321',
        'Hộ khẩu / Tỉnh': 'Long An',
      },
    ];
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DoanMoi');
    XLSX.writeFile(wb, 'Mau_Don_Doan_Moi_KTX.xlsx');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    try {
      setCandidates([]);
      const [buf, blacklist, departed] = await Promise.all([
        file.arrayBuffer(),
        fetchBlacklist().then(res => res.data).catch(() => [] as BlacklistRecord[]),
        fetchAllDepartedWorkers(existingWorkers).catch(() => []),
      ]);

      const XLSX = await import('xlsx');
      const wb = XLSX.read(buf, { type: 'array' });
      if (wb.SheetNames.length !== 1) throw new Error('Tệp nhập phải có đúng một trang tính.');
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });

      if (rawRows.length === 0) {
        toast.error('File Excel không có dòng dữ liệu nào.');
        setCandidates([]);
        return;
      }

      const activeCccdMap = new Map<string, Worker>();
      const activeMaNvMap = new Map<string, Worker>();
      existingWorkers.forEach(w => {
        if (w.ngayRaKTX) return;
        const cccdDigits = (w.cccd || '').replace(/\D/g, '');
        if (cccdDigits.length >= 9) activeCccdMap.set(cccdDigits, w);
        const ma = (w.maNV || '').trim().toLowerCase();
        if (ma && ma !== '-' && ma !== 'chờ mã') activeMaNvMap.set(ma, w);
      });

      const departedCccdSet = new Set(
        departed.map(d => (d.cccd || '').replace(/\D/g, '')).filter(s => s.length >= 9)
      );

      const seenCccdInFile = new Set<string>();
      const today = getVNDateString();
      const parsed: ParsedCandidate[] = [];

      rawRows.forEach((raw, idx) => {
        const hoVaTen = pickCol(raw, ['hovaten', 'hoten', 'tencongnhan', 'fullname', 'name']);
        if (!hoVaTen) throw new Error('Thiếu họ tên ở dòng dữ liệu ' + (idx+1));

        const maNV = pickCol(raw, ['manv', 'manhanvien', 'workercode', 'msnv']);
        const cccd = pickCol(raw, ['cccd', 'cmnd', 'socccd', 'idcard']);
        const gioiTinhRaw = pickCol(raw, ['gioitinh', 'gender', 'gt']) || 'Nam';
        const gioiTinh = gioiTinhRaw.toLowerCase().includes('nu') || gioiTinhRaw.toLowerCase().includes('nữ') ? 'Nữ' : 'Nam';
        const ngaySinh = pickCol(raw, ['ngaysinh', 'dob', 'namsinh']);
        const soDienThoai = pickCol(raw, ['sodienthoai', 'sdt', 'dienthoai', 'phone']);
        const donVi = pickCol(raw, ['donvi', 'nhathau', 'congty', 'unit', 'company']);
        const tieuDoan = pickCol(raw, ['tieudoan', 'battalion', 'to', 'doi']);
        const toTruong = pickCol(raw, ['totruong', 'teamleader']);
        const sdtToTruong = pickCol(raw, ['sdttotruong', 'dienthoaitotruong']);
        const hoKhauTinh = pickCol(raw, ['hokhau', 'diachi', 'tinh', 'quequan', 'hometown']);

        const cccdDigits = cccd.replace(/\D/g, '');
        const maLower = maNV.trim().toLowerCase();

        const worker: Worker = {
          id: genId(),
          stt: 0,
          hoVaTen,
          maNV,
          cccd,
          gioiTinh,
          ngaySinh,
          soDienThoai,
          donVi,
          tieuDoan,
          toTruong,
          sdtToTruong,
          hoKhauTinh,
          ktx: defaultKtx,
          day: '',
          phongSo: '',
          giuong: '',
          ngayVaoKTX: today,
          ghiChu: `Đón đoàn Excel (${today})`,
          khoaTraCuu: `${defaultKtx}||`,
          tamTruStatus: 'unregistered',
        };

        // 1. Check Blacklist
        const blHit = matchBlacklistInMemory(blacklist, worker.cccd, worker.maNV);
        if (blHit.isBanned) {
          parsed.push({
            rowNum: idx + 2,
            worker,
            status: 'blacklist',
            reason: `Danh sách đen: ${blHit.reason || 'Cấm lưu trú'}`,
          });
          return;
        }

        // 2. Check active duplicate
        const dupCccd = cccdDigits.length >= 9 ? activeCccdMap.get(cccdDigits) : undefined;
        const dupMa = maLower && maLower !== '-' ? activeMaNvMap.get(maLower) : undefined;
        if (dupCccd || dupMa) {
          const hit = dupCccd || dupMa;
          parsed.push({
            rowNum: idx + 2,
            worker,
            status: 'duplicate_active',
            reason: `Đang lưu trú (${hit?.hoVaTen} · ${hit?.day || ''} ${hit?.phongSo || ''})`,
          });
          return;
        }

        // 3. Check duplicate within uploaded file
        if (cccdDigits.length >= 9) {
          if (seenCccdInFile.has(cccdDigits)) {
            parsed.push({
              rowNum: idx + 2,
              worker,
              status: 'duplicate_file',
              reason: 'Trùng số CCCD trong cùng file Excel',
            });
            return;
          }
          seenCccdInFile.add(cccdDigits);
        }

        parsed.push({
          rowNum: idx + 2,
          worker,
          status: 'ready',
          formerNotice: cccdDigits.length >= 9 && departedCccdSet.has(cccdDigits)
            ? 'Từng ở KTX (trong 60 ngày gần đây)'
            : undefined,
        });
      });

      setCandidates(parsed);
    } catch (err: any) {
      toast.error(err?.message || 'Không đọc được file Excel.');
    } finally {
      setParsing(false);
      if (e.target) e.target.value = '';
    }
  };

  const readyRows = candidates.filter(c => c.status === 'ready');
  const blacklistRows = candidates.filter(c => c.status === 'blacklist');
  const duplicateRows = candidates.filter(c => c.status === 'duplicate_active' || c.status === 'duplicate_file');

  const handleConfirmImport = async () => {
    if (readyRows.length === 0 || importing) return;
    setImporting(true);
    try {
      const workersToImport = readyRows.map(c => c.worker);
      if (readyRows.length !== candidates.length) throw new Error('Dừng cả tệp. Hãy xử lý các dòng trùng hoặc thuộc danh sách chặn.');
      const refreshed = await onImportWorkers(workersToImport);
      if (!refreshed) {
        toast.warning('Đã lưu toàn bộ. Tải lại danh sách trước khi xếp phòng, không nhập lại tệp.');
        onClose();
        return;
      }
      const unitCounts = new Map<string, number>();
      workersToImport.forEach(w => {
        if (w.donVi) unitCounts.set(w.donVi, (unitCounts.get(w.donVi) || 0) + 1);
      });
      const primaryUnit = Array.from(unitCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      toast.success(`Đã nhập ${workersToImport.length} công nhân đoàn mới và tự chọn sẵn để xếp phòng!`);
      onImportedIds(workersToImport.map(w => w.id), primaryUnit);
      onClose();
    } catch (err: any) {
      if (err instanceof ImportUnconfirmed) onClose();
      toast.error(err?.message || 'Không thể nhập đoàn công nhân.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-bdr2 bg-surf shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-bdr flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-tx flex items-center gap-2">
              <Users size={18} className="text-pri" />
              <span>Đón Đoàn Lớn Khép Kín (Import → Kiểm tra Blacklist/Trùng → Xếp phòng)</span>
            </h2>
            <p className="text-xs text-mu mt-0.5">
              Tự động lọc trùng CCCD/Mã NV đang ở, chặn danh sách đen, sau đó đẩy thẳng sang bước xếp cụm phòng &amp; in A4 dán cửa.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-mu hover:text-tx hover:bg-act cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleFileChange} />

          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-dashed border-bdr2 bg-page/60">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-tx">
                {fileName ? `Đã chọn file: ${fileName}` : 'Chọn file Excel danh sách đoàn công nhân mới (100–300 người)'}
              </p>
              <p className="text-[11px] text-mu">
                Cột hỗ trợ: Họ và tên, Mã NV, CCCD, Giới tính, Ngày sinh, SĐT, Đơn vị, Tiểu đoàn, Tổ trưởng, Hộ khẩu.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer"
              >
                <FileSpreadsheet size={14} className="text-ok" />
                <span>File mẫu</span>
              </button>
              <button
                type="button"
                disabled={parsing}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-pri text-white text-xs font-bold hover:opacity-95 cursor-pointer disabled:opacity-50"
              >
                {parsing ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                <span>{parsing ? 'Đang kiểm tra...' : 'Chọn file Excel'}</span>
              </button>
            </div>
          </div>

          {candidates.length > 0 && (
            <>
              {/* Audit Summary */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-ok2/45 bg-okbg/30 p-3">
                  <div className="text-[11px] font-semibold text-ok">Hợp lệ — sẵn sàng nhập</div>
                  <div className="text-xl font-extrabold font-mono font-tabular text-ok mt-0.5">
                    {readyRows.length}
                  </div>
                </div>
                <div className="rounded-xl border border-dgr/45 tint-dgr p-3">
                  <div className="text-[11px] font-semibold text-dgr">Chặn Blacklist</div>
                  <div className="text-xl font-extrabold font-mono font-tabular text-dgr mt-0.5">
                    {blacklistRows.length}
                  </div>
                </div>
                <div className="rounded-xl border border-wn/45 tint-wn p-3">
                  <div className="text-[11px] font-semibold text-wn">Bỏ qua do trùng CCCD/Mã NV</div>
                  <div className="text-xl font-extrabold font-mono font-tabular text-wn mt-0.5">
                    {duplicateRows.length}
                  </div>
                </div>
              </div>

              {/* Blacklist / Duplicate Warnings */}
              {(blacklistRows.length > 0 || duplicateRows.length > 0) && (
                <div className="rounded-xl border border-bdr bg-page/50 max-h-56 overflow-y-auto divide-y divide-bdr">
                  {[...blacklistRows, ...duplicateRows].map(item => (
                    <div key={`${item.rowNum}-${item.worker.id}`} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.status === 'blacklist' ? (
                          <ShieldAlert size={14} className="text-dgr shrink-0" />
                        ) : (
                          <AlertTriangle size={14} className="text-wn shrink-0" />
                        )}
                        <span className="font-semibold text-tx truncate">
                          Dòng {item.rowNum}: {item.worker.hoVaTen}
                        </span>
                        <span className="text-mu font-mono shrink-0">{item.worker.cccd || item.worker.maNV}</span>
                      </div>
                      <span className={`text-[11px] font-semibold shrink-0 ${item.status === 'blacklist' ? 'text-dgr' : 'text-wn'}`}>
                        {item.reason}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Ready Preview */}
              {readyRows.length > 0 && (
                <div className="rounded-xl border border-bdr bg-surf overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-bdr bg-page/60 text-xs font-bold text-tx flex items-center justify-between">
                    <span>Xem trước danh sách hợp lệ ({readyRows.length} công nhân)</span>
                    <span className="text-[11px] font-normal text-mu">
                      Hiển thị tối đa 30 dòng đầu
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-bdr">
                    {readyRows.slice(0, 30).map((item, idx) => (
                      <div key={item.worker.id} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-mono text-mu mr-2">{idx + 1}.</span>
                          <span className="font-semibold text-tx">{item.worker.hoVaTen}</span>
                          <span className="text-mu ml-2">
                            {item.worker.gioiTinh} · {item.worker.donVi || '—'} · {item.worker.cccd || item.worker.maNV || '—'}
                          </span>
                        </div>
                        {item.formerNotice ? (
                          <span className="text-[11px] font-semibold text-lnk whitespace-nowrap">
                            {item.formerNotice}
                          </span>
                        ) : (
                          <CheckCircle2 size={14} className="text-ok shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-bdr bg-page/40 flex items-center justify-between gap-3">
          <span className="text-xs text-mu">
            KTX mặc định: <strong className="text-tx">{defaultKtx || 'Chưa chọn'}</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-bdr2 bg-surf hover:bg-act text-xs font-semibold text-tx cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={readyRows.length === 0 || importing}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glow-primary text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {importing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              <span>
                {importing
                  ? 'Đang nhập đoàn...'
                  : `Nhập ${readyRows.length} người & Chuyển sang xếp phòng`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
