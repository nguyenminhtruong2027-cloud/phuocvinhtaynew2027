-- Migration: Parallel Vietnam 2025 Post-Merger Address Columns (Nghị quyết 202/2025/QH15)
-- Preserves original CCCD address in `ho_khau_tinh` & `que_quan`, while storing
-- 2-tier post-merger address in `ho_khau_moi`, `que_quan_moi`, and `dia_chi_status`.

ALTER TABLE public.workers
  ADD COLUMN IF NOT EXISTS ho_khau_moi TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS que_quan_moi TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS dia_chi_status TEXT DEFAULT '';

ALTER TABLE public.worker_registrations
  ADD COLUMN IF NOT EXISTS ho_khau_moi TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS que_quan_moi TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS dia_chi_status TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_workers_dia_chi_status
  ON public.workers (dia_chi_status);
