-- ============================================================================
-- Phase 5: 6,000-Worker Scale Engine — Room Leader Attendance, Scale Indexes
-- & Atomic Bed Sync RPCs (Idempotent)
-- ============================================================================

-- 1. Room Leader Daily Attendance Logs (1-click room roll call + 3-night absence tracking)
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'room_attendance_logs'
      AND policyname = 'room_attendance_authenticated_select'
  ) THEN
    CREATE POLICY room_attendance_authenticated_select
      ON public.room_attendance_logs
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'room_attendance_logs'
      AND policyname = 'room_attendance_authenticated_write'
  ) THEN
    CREATE POLICY room_attendance_authenticated_write
      ON public.room_attendance_logs
      FOR ALL
      TO authenticated
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

-- 2. Scale Indexes for 6,000+ Workers & 6,000+ Beds (Delta Sync + Fast Filtering)
CREATE INDEX IF NOT EXISTS idx_workers_updated_at_desc
  ON public.workers (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workers_active_location
  ON public.workers (ktx, day, phong_so)
  WHERE (ngay_ra_ktx IS NULL OR trim(ngay_ra_ktx) = '');

CREATE INDEX IF NOT EXISTS idx_workers_tam_tru_active
  ON public.workers (tam_tru_status, ngay_vao_ktx)
  WHERE (ngay_ra_ktx IS NULL OR trim(ngay_ra_ktx) = '');

CREATE INDEX IF NOT EXISTS idx_beds_location_status
  ON public.beds (ktx, day, phong_so, status);

CREATE INDEX IF NOT EXISTS idx_beds_worker_id
  ON public.beds (worker_id)
  WHERE worker_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_room_attendance_date_loc
  ON public.room_attendance_logs (attendance_date DESC, ktx, day, phong_so);

-- 3. Atomic Bed Assignment & Release RPCs (Single-Source-of-Truth Guarantee)
CREATE OR REPLACE FUNCTION public.assign_bed_atomic(
  p_bed_id uuid,
  p_worker_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bed record;
  v_worker record;
BEGIN
  SELECT id, ktx, day, phong_so, giuong, status, worker_id
  INTO v_bed
  FROM public.beds
  WHERE id = p_bed_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không tìm thấy giường được chọn.');
  END IF;

  IF v_bed.status = 'maintenance' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Giường đang ở trạng thái bảo trì.');
  END IF;

  IF v_bed.status = 'occupied' AND v_bed.worker_id IS NOT NULL AND v_bed.worker_id <> p_worker_id THEN
    RETURN jsonb_build_object('ok', false, 'conflict', true, 'error', 'Giường này vừa được xếp cho công nhân khác.');
  END IF;

  SELECT id, ho_va_ten, ma_nv
  INTO v_worker
  FROM public.workers
  WHERE id = p_worker_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không tìm thấy hồ sơ công nhân.');
  END IF;

  -- Release any other bed currently held by this worker
  UPDATE public.beds
  SET status = 'empty', worker_id = NULL, ma_nv = NULL, ho_va_ten = NULL
  WHERE worker_id = p_worker_id AND id <> p_bed_id AND status <> 'maintenance';

  -- Occupy target bed
  UPDATE public.beds
  SET
    status = 'occupied',
    worker_id = p_worker_id,
    ma_nv = v_worker.ma_nv,
    ho_va_ten = v_worker.ho_va_ten
  WHERE id = p_bed_id;

  -- Sync worker location atomically
  UPDATE public.workers
  SET
    ktx = v_bed.ktx,
    day = v_bed.day,
    phong_so = v_bed.phong_so,
    giuong = v_bed.giuong,
    khoa_tra_cuu = v_bed.ktx || '|' || v_bed.day || '|' || v_bed.phong_so,
    updated_at = now()
  WHERE id = p_worker_id;

  RETURN jsonb_build_object(
    'ok', true,
    'bed_id', p_bed_id,
    'worker_id', p_worker_id,
    'ktx', v_bed.ktx,
    'day', v_bed.day,
    'phong_so', v_bed.phong_so,
    'giuong', v_bed.giuong
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_bed_atomic(uuid, uuid) TO authenticated;
