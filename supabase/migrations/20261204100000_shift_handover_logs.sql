-- ============================================================================
-- Migration: 24/7 Shift Handover Logs (Sổ Giao Ca & Bàn Giao Trực Ban KTX)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shift_handover_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_date date NOT NULL,
  shift_type text NOT NULL CHECK (shift_type IN ('day', 'night')),
  ktx_scope text NOT NULL DEFAULT 'Tất cả KTX',
  handover_by_id text,
  handover_by_name text NOT NULL,
  handover_to_id text,
  handover_to_name text,
  status text NOT NULL DEFAULT 'pending_ack' CHECK (status IN ('draft', 'pending_ack', 'acknowledged')),
  snapshot_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  handover_notes text NOT NULL DEFAULT '',
  pending_tasks text NOT NULL DEFAULT '',
  incidents_summary text NOT NULL DEFAULT '',
  ack_notes text,
  handed_over_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shift_handover_date_created
  ON public.shift_handover_logs (shift_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_shift_handover_status
  ON public.shift_handover_logs (status);

ALTER TABLE public.shift_handover_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shift_handover_select_authenticated" ON public.shift_handover_logs;
CREATE POLICY "shift_handover_select_authenticated"
  ON public.shift_handover_logs
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "shift_handover_insert_authenticated" ON public.shift_handover_logs;
CREATE POLICY "shift_handover_insert_authenticated"
  ON public.shift_handover_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "shift_handover_update_authenticated" ON public.shift_handover_logs;
CREATE POLICY "shift_handover_update_authenticated"
  ON public.shift_handover_logs
  FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "shift_handover_delete_admin" ON public.shift_handover_logs;
CREATE POLICY "shift_handover_delete_admin"
  ON public.shift_handover_logs
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('super_admin', 'admin')
    )
  );
