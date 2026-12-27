BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE TABLE IF NOT EXISTS public.room_attendance_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_date date NOT NULL,
  ktx text NOT NULL DEFAULT '',
  day text NOT NULL DEFAULT '',
  phong_so text NOT NULL DEFAULT '',
  room_leader_id text,
  room_leader_name text DEFAULT '',
  total_residents integer NOT NULL DEFAULT 0,
  present_count integer NOT NULL DEFAULT 0,
  absent_unexcused_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  absent_excused_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text DEFAULT '',
  recorded_by text DEFAULT '',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT room_attendance_unique_slot UNIQUE (attendance_date, ktx, day, phong_so)
);
ALTER TABLE public.room_attendance_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.room_attendance_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.room_attendance_logs TO authenticated;
DROP POLICY IF EXISTS room_attendance_authenticated_select ON public.room_attendance_logs;
DROP POLICY IF EXISTS room_attendance_authenticated_write ON public.room_attendance_logs;
CREATE POLICY room_attendance_read_scope ON public.room_attendance_logs FOR SELECT TO authenticated USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day));
CREATE POLICY room_attendance_add_scope ON public.room_attendance_logs FOR INSERT TO authenticated WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));
CREATE POLICY room_attendance_edit_scope ON public.room_attendance_logs FOR UPDATE TO authenticated USING (public.is_internal_staff_user() AND public.can_access_block(ktx, day)) WITH CHECK (public.is_internal_staff_user() AND public.can_access_block(ktx, day));
NOTIFY pgrst, 'reload schema';
COMMIT;
