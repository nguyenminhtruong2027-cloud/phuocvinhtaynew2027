BEGIN;
SET LOCAL lock_timeout = '3s';
-- Abort without modifying attendance records if duplicate scopes exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.attendance_sessions
    GROUP BY session_date, zone_ktx, zone_day, zone_phong HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Có phiên điểm danh trùng phạm vi. Cần đối soát trước.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.attendance_sessions'::regclass
      AND contype = 'u' AND NOT condeferrable
      AND pg_get_constraintdef(oid) IN (
        'UNIQUE (session_date, zone_ktx, zone_day, zone_phong)',
        'UNIQUE NULLS NOT DISTINCT (session_date, zone_ktx, zone_day, zone_phong)'
      )
  ) THEN
    ALTER TABLE public.attendance_sessions ADD CONSTRAINT attendance_sessions_date_scope_key
      UNIQUE NULLS NOT DISTINCT (session_date, zone_ktx, zone_day, zone_phong);
  END IF;
END;
$$;
COMMIT;
