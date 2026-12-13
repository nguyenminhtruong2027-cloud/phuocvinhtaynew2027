-- ============================================================================
-- KTX Phước Vĩnh Tây — Operational Audit Fixes & Domain Modules
-- 100% Idempotent: Safe to re-run in Supabase SQL Editor.
--
-- Includes:
-- 1. Fix can_access_maintenance_block(p_ktx, p_day) to strictly match both
--    KTX and Day when assigned_blocks contains "KTX - Dãy" entries.
-- 2. Add 2025 address columns (ho_khau_moi, que_quan_moi, dia_chi_status) to
--    public.departed_workers so departures/restores preserve them natively.
-- 3. Create public.gate_activity_logs (Curfew Late-Entry & Gate Visitor Log)
--    with RLS allowing super_admin/admin/staff and blocking technician.
-- 4. Create public.preventive_maintenance_schedules (Periodic Maintenance)
--    with RLS allowing super_admin/admin/staff/technician.
-- 5. Create public.workflow_proposals (Cross-Block Transfer, Room Unlock,
--    Bed Reclaim 1-Click Approval Workflow) with RLS blocking technician.
-- 6. Enable Supabase Realtime publication for the 3 new tables.
-- ============================================================================

-- ─── 1. Fix KTX+Day Scope Matching in can_access_maintenance_block ──────────
CREATE OR REPLACE FUNCTION public.can_access_maintenance_block(p_ktx text, p_day text)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_blocks text[];
  v_b text;
  v_b_norm text;
  v_ktx text := lower(trim(coalesce(p_ktx, '')));
  v_day text := lower(trim(coalesce(p_day, '')));
  v_combined text;
BEGIN
  SELECT role, coalesce(assigned_blocks, '{}'::text[])
    INTO v_role, v_blocks
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_role IN ('super_admin', 'admin') THEN
    RETURN true;
  END IF;

  -- Technician with empty assigned_blocks has full-campus maintenance scope
  IF v_role = 'technician' THEN
    IF array_length(v_blocks, 1) IS NULL OR array_length(v_blocks, 1) = 0 THEN
      RETURN true;
    END IF;
  ELSIF v_role = 'staff' THEN
    IF array_length(v_blocks, 1) IS NULL OR array_length(v_blocks, 1) = 0 THEN
      RETURN false;
    END IF;
  ELSE
    RETURN false;
  END IF;

  v_combined := v_ktx || ' - ' || v_day;
  FOREACH v_b IN ARRAY v_blocks LOOP
    v_b_norm := lower(trim(v_b));
    IF position(' - ' in v_b_norm) > 0 THEN
      -- Scoped entry "KTX - Dãy": match BOTH KTX and Dãy (unless p_ktx is empty)
      IF v_b_norm = v_combined
         OR (v_ktx = '' AND lower(trim(split_part(v_b_norm, ' - ', 2))) = v_day)
      THEN
        RETURN true;
      END IF;
    ELSE
      -- Legacy Day-only entry: match Dãy directly
      IF v_b_norm = v_day THEN
        RETURN true;
      END IF;
    END IF;
  END LOOP;

  RETURN false;
END;
$$;

-- ─── 2. Preserve 2025 Address Columns on public.departed_workers ────────────
DO $$
BEGIN
  IF to_regclass('public.departed_workers') IS NOT NULL THEN
    ALTER TABLE public.departed_workers ADD COLUMN IF NOT EXISTS ho_khau_moi TEXT DEFAULT '';
    ALTER TABLE public.departed_workers ADD COLUMN IF NOT EXISTS que_quan_moi TEXT DEFAULT '';
    ALTER TABLE public.departed_workers ADD COLUMN IF NOT EXISTS dia_chi_status TEXT DEFAULT '';
  END IF;
END $$;

-- ─── 3. Gate Activity Logs (Curfew Late-Entry & Gate Visitor Log) ───────────
CREATE TABLE IF NOT EXISTS public.gate_activity_logs (
  id TEXT PRIMARY KEY,
  log_type TEXT NOT NULL CHECK (log_type IN ('curfew_late', 'visitor')),
  log_date TEXT NOT NULL,
  ktx TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL DEFAULT '',
  phong_so TEXT NOT NULL DEFAULT '',
  worker_id TEXT,
  worker_name TEXT,
  ma_nv TEXT,
  cccd TEXT,
  don_vi TEXT,
  curfew_hour_applied INTEGER,
  visitor_name TEXT,
  visitor_id_number TEXT,
  visitor_phone TEXT,
  purpose TEXT,
  host_name TEXT,
  check_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  check_out_at TIMESTAMPTZ,
  note TEXT DEFAULT '',
  recorded_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gate_activity_logs_date_type
  ON public.gate_activity_logs (log_date DESC, log_type);

CREATE INDEX IF NOT EXISTS idx_gate_activity_logs_active_visitors
  ON public.gate_activity_logs (log_type, check_out_at)
  WHERE log_type = 'visitor' AND check_out_at IS NULL;

ALTER TABLE public.gate_activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gate_logs_ops_select" ON public.gate_activity_logs;
CREATE POLICY "gate_logs_ops_select"
  ON public.gate_activity_logs FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  );

DROP POLICY IF EXISTS "gate_logs_ops_write" ON public.gate_activity_logs;
CREATE POLICY "gate_logs_ops_write"
  ON public.gate_activity_logs FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  );

-- ─── 4. Preventive Maintenance Schedules (Bảo dưỡng định kỳ) ────────────────
CREATE TABLE IF NOT EXISTS public.preventive_maintenance_schedules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('ac_cleaning', 'fire_safety', 'electrical', 'plumbing', 'general')),
  ktx TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL DEFAULT '',
  location_label TEXT NOT NULL DEFAULT '',
  interval_days INTEGER NOT NULL DEFAULT 90 CHECK (interval_days >= 1),
  last_done_date TEXT,
  next_due_date TEXT NOT NULL,
  last_done_by TEXT,
  estimated_cost INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_preventive_maint_due_date
  ON public.preventive_maintenance_schedules (status, next_due_date ASC);

ALTER TABLE public.preventive_maintenance_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "preventive_maint_select" ON public.preventive_maintenance_schedules;
CREATE POLICY "preventive_maint_select"
  ON public.preventive_maintenance_schedules FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff', 'technician')
    )
  );

DROP POLICY IF EXISTS "preventive_maint_write" ON public.preventive_maintenance_schedules;
CREATE POLICY "preventive_maint_write"
  ON public.preventive_maintenance_schedules FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'technician')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'technician')
    )
  );

-- ─── 5. Workflow Proposals (Cross-Block Transfer, Room Unlock, Bed Reclaim) ─
CREATE TABLE IF NOT EXISTS public.workflow_proposals (
  id TEXT PRIMARY KEY,
  proposal_type TEXT NOT NULL CHECK (proposal_type IN ('cross_block_transfer', 'room_unlock', 'bed_reclaim')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  worker_id TEXT,
  worker_name TEXT,
  worker_ma_nv TEXT,
  worker_gender TEXT,
  source_ktx TEXT NOT NULL DEFAULT '',
  source_day TEXT NOT NULL DEFAULT '',
  source_room TEXT NOT NULL DEFAULT '',
  source_bed TEXT,
  target_ktx TEXT NOT NULL DEFAULT '',
  target_day TEXT NOT NULL DEFAULT '',
  target_room TEXT NOT NULL DEFAULT '',
  target_bed TEXT,
  reason TEXT NOT NULL DEFAULT '',
  requested_by_id TEXT NOT NULL DEFAULT '',
  requested_by_name TEXT NOT NULL DEFAULT '',
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by_name TEXT,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_workflow_proposals_status_time
  ON public.workflow_proposals (status, requested_at DESC);

ALTER TABLE public.workflow_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workflow_proposals_ops_select" ON public.workflow_proposals;
CREATE POLICY "workflow_proposals_ops_select"
  ON public.workflow_proposals FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  );

DROP POLICY IF EXISTS "workflow_proposals_ops_insert" ON public.workflow_proposals;
CREATE POLICY "workflow_proposals_ops_insert"
  ON public.workflow_proposals FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  );

DROP POLICY IF EXISTS "workflow_proposals_ops_update" ON public.workflow_proposals;
CREATE POLICY "workflow_proposals_ops_update"
  ON public.workflow_proposals FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin', 'staff')
    )
  );

DROP POLICY IF EXISTS "workflow_proposals_admin_delete" ON public.workflow_proposals;
CREATE POLICY "workflow_proposals_admin_delete"
  ON public.workflow_proposals FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role IN ('super_admin', 'admin')
    )
  );

-- ─── 6. Enable Supabase Realtime Safely ─────────────────────────────────────
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.gate_activity_logs;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.preventive_maintenance_schedules;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.workflow_proposals;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;
