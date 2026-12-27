BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public._capture_daily_occupancy_snapshot_internal(p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_date DATE := COALESCE(p_date, (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
  v_ktx TEXT;
  v_rows INTEGER := 0;
  active_names text[];
  scope_names text[];
  v_total_workers INTEGER;
  v_total_capacity INTEGER;
  v_male INTEGER;
  v_female INTEGER;
  v_missing_tt INTEGER;
  v_unassigned INTEGER;
  v_in INTEGER;
  v_out INTEGER;
  v_tickets INTEGER;
BEGIN
  IF to_regclass('public.daily_occupancy_snapshots') IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'Thiếu bảng daily_occupancy_snapshots.');
  END IF;

  IF v_date <> (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date THEN
    RAISE EXCEPTION 'Chỉ chốt ngày hiện tại tại Việt Nam.';
  END IF;
  PERFORM pg_advisory_xact_lock(70129, v_date - DATE '2000-01-01');
  SELECT array_agg(lower(trim(name))) INTO active_names FROM public.ktx_zones WHERE status = 'active';
  IF active_names IS NULL THEN RAISE EXCEPTION 'Không xác định được khu hoạt động'; END IF;
  IF EXISTS (SELECT 1 FROM public.daily_occupancy_snapshots WHERE snapshot_date=v_date) THEN
    RETURN jsonb_build_object('ok',false,'error','Ngày này đã có bản chốt. Không ghi đè.');
  END IF;
  FOR v_ktx IN
    SELECT 'Tất cả KTX'::text UNION ALL SELECT trim(name) FROM public.ktx_zones WHERE status='active'
  LOOP
    scope_names := CASE WHEN v_ktx='Tất cả KTX' THEN active_names ELSE ARRAY[lower(v_ktx)] END;
    SELECT
      COUNT(*)::INT,
      COUNT(*) FILTER (WHERE LOWER(COALESCE(gioi_tinh, '')) LIKE '%nữ%' OR LOWER(TRIM(COALESCE(gioi_tinh, ''))) = 'nu')::INT,
      COUNT(*) FILTER (WHERE COALESCE(tam_tru_status, 'unregistered') <> 'registered')::INT,
      COUNT(*) FILTER (WHERE TRIM(COALESCE(giuong, '')) = '')::INT
    INTO v_total_workers, v_female, v_missing_tt, v_unassigned
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND lower(trim(ktx)) = ANY(scope_names);

    v_male := GREATEST(0, v_total_workers - v_female);

    SELECT COALESCE(sum(cap),0)::int INTO v_total_capacity FROM (
      SELECT max(greatest(0,coalesce(f.giuong,0))) AS cap
      FROM public.facilities f
      WHERE f.is_visible IS NOT FALSE AND f.room_type IS DISTINCT FROM 'functional'
        AND lower(trim(f.ktx)) = ANY(scope_names)
      GROUP BY lower(trim(f.ktx)),lower(trim(f.day)),lower(trim(f.phong_khu_vuc)),f.floor_number
    ) rooms;

    v_in := 0;
    IF to_regclass('public.worker_entry_log') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_in
      FROM public.worker_entry_log
      WHERE (entered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_date
        AND lower(trim(ktx)) = ANY(scope_names);
    END IF;

    v_out := 0;
    IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_out
      FROM public.worker_deletion_log
      WHERE (deleted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_date
        AND lower(trim(ktx)) = ANY(scope_names);
    END IF;

    v_tickets := 0;
    IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
      SELECT COUNT(*)::INT INTO v_tickets
      FROM public.maintenance_tickets
      WHERE status IN ('open', 'in_progress')
        AND lower(trim(ktx)) = ANY(scope_names);
    END IF;

    INSERT INTO public.daily_occupancy_snapshots (
      snapshot_date, ktx, total_workers, total_capacity, vacant_beds,
      male_count, female_count, missing_tam_tru, unassigned_beds,
      checkins_count, checkouts_count, open_tickets, captured_at
    ) VALUES (
      v_date, v_ktx, v_total_workers, v_total_capacity, GREATEST(0, v_total_capacity - v_total_workers),
      v_male, v_female, v_missing_tt, v_unassigned,
      v_in, v_out, v_tickets, NOW()
    )
    ;

    v_rows := v_rows + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', TRUE, 'snapshot_date', v_date, 'captured_scopes', v_rows);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public._capture_daily_occupancy_snapshot_internal(date) FROM PUBLIC, anon, authenticated;
DO $job$
BEGIN
  IF coalesce(current_setting('cron.timezone',true),'') NOT IN ('GMT','UTC','Etc/UTC') THEN
    RAISE EXCEPTION 'Cần xác nhận múi giờ pg_cron trước khi lập lịch';
  END IF;
  PERFORM cron.schedule('ktx_daily_close_v4','55 16 * * *',
    'SELECT public._capture_daily_occupancy_snapshot_internal(NULL::date)');
END;
$job$;
COMMIT;
