BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.ktx_zones ADD COLUMN delete_protected boolean NOT NULL DEFAULT false;
UPDATE public.ktx_zones SET delete_protected = true
 WHERE render_profile = 'vincons_bespoke' OR lower(name) LIKE '%phước vĩnh tây%' OR lower(name) LIKE '%phuoc vinh tay%';

CREATE FUNCTION public.guard_ktx_delete_protection() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.delete_protected OR OLD.hub_default THEN
      RAISE EXCEPTION 'Khu đang được bảo vệ hoặc là khu mặc định.';
    END IF;
    IF current_user IN ('anon','authenticated') THEN
      RAISE EXCEPTION 'Chỉ xóa qua quy trình kiểm tra an toàn.';
    END IF;
    RETURN OLD;
  END IF;
  IF (TG_OP = 'INSERT' AND NEW.delete_protected) OR
     (TG_OP = 'UPDATE' AND NEW.delete_protected IS DISTINCT FROM OLD.delete_protected) THEN
    IF public.is_super_admin_user() IS NOT TRUE THEN
      RAISE EXCEPTION 'Chỉ quản trị tối cao được đổi khóa bảo vệ.';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.name IS DISTINCT FROM OLD.name OR NEW.status IS DISTINCT FROM OLD.status OR NEW.hub_default IS DISTINCT FROM OLD.hub_default) THEN
      RAISE EXCEPTION 'Cần thay đổi khóa riêng biệt.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER ktx_delete_protection BEFORE INSERT OR UPDATE OR DELETE ON public.ktx_zones
FOR EACH ROW EXECUTE FUNCTION public.guard_ktx_delete_protection();

CREATE FUNCTION public.set_ktx_delete_protection(p_id uuid, p_name text, p_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  previous_transition text := current_setting('ktx.transition', true);
BEGIN
  IF public.is_super_admin_user() IS NOT TRUE THEN RAISE EXCEPTION 'Cần quyền quản trị tối cao.'; END IF;
  -- Only this fixed update may change protection on a hidden zone.
  PERFORM set_config('ktx.transition','on',true);
  UPDATE public.ktx_zones SET delete_protected = p_enabled, updated_at = now()
    WHERE id = p_id AND name = p_name AND delete_protected <> p_enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Khu đã thay đổi. Vui lòng tải lại.'; END IF;
  PERFORM set_config('ktx.transition',coalesce(previous_transition,''),true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_ktx_delete_protection(uuid,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_ktx_delete_protection(uuid,text,boolean) TO authenticated;
CREATE OR REPLACE FUNCTION public.delete_empty_ktx_zone_atomic(
  p_ktx_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role TEXT;
  v_actor_name TEXT := '';
  v_target TEXT := TRIM(COALESCE(p_ktx_name, ''));
  v_active_workers INTEGER := 0;
  v_occupied_beds INTEGER := 0;
  v_pending_qr INTEGER := 0;
  v_pending_checkouts INTEGER := 0;
  v_active_holds INTEGER := 0;
  v_active_zones INTEGER := 0;
  v_zone_status TEXT;
  v_hub_default BOOLEAN := FALSE;
  v_protected BOOLEAN;
  v_zone_id UUID;
  v_counts JSONB := '{}'::JSONB;
  v_rc INTEGER := 0;
  v_total INTEGER := 0;
  v_tbl TEXT;
  v_cleanup_tables TEXT[] := ARRAY[
    'bed_reservations',
    'beds',
    'room_locks',
    'room_leaders',
    'facilities'
  ];
  v_prof RECORD;
  v_next_blocks TEXT[];
  v_blk TEXT;
  v_blk_prefix TEXT;
  v_prof_changed BOOLEAN;
  v_prof_count INTEGER := 0;
BEGIN
  PERFORM set_config('app.ktx_zone_rpc', '1', true);

  SELECT role, COALESCE(full_name, email, '') INTO v_role, v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (super_admin / admin) mới được phép xóa khu KTX.';
  END IF;

  IF v_target = '' THEN
    RAISE EXCEPTION 'Tên khu KTX cần xóa không được để trống.';
  END IF;

  LOCK TABLE public.ktx_zones IN SHARE ROW EXCLUSIVE MODE;
  SELECT id, delete_protected, status, hub_default, name
    INTO STRICT v_zone_id, v_protected, v_zone_status, v_hub_default, v_target
    FROM public.ktx_zones WHERE lower(trim(name)) = lower(v_target) FOR UPDATE;
  IF v_protected THEN
    RAISE EXCEPTION 'Khu đang được bảo vệ khỏi xóa và gộp.';
  END IF;
  -- Prevent a check-in or pending transaction between validation and cleanup.
  LOCK TABLE public.workers, public.beds, public.worker_registrations,
    public.checkout_requests, public.bed_reservations IN SHARE ROW EXCLUSIVE MODE;
  IF v_zone_status = 'hidden' THEN
    RAISE EXCEPTION 'Hãy hiện lại khu đang tạm ẩn trước khi xóa.';
  END IF;
  IF v_hub_default THEN
    RAISE EXCEPTION 'Khu "%" đang là khu mặc định của hệ thống. Hãy chọn khu mặc định khác trước khi xóa.', v_target;
  END IF;

  IF to_regclass('public.ktx_zones') IS NOT NULL AND v_zone_status = 'active' THEN
    SELECT COUNT(*)::INTEGER INTO v_active_zones
    FROM public.ktx_zones
    WHERE status = 'active' AND LOWER(TRIM(name)) <> LOWER(v_target);
    IF v_active_zones < 1 THEN
      RAISE EXCEPTION 'Cần giữ lại ít nhất một khu KTX đang hoạt động trong hệ thống.';
    END IF;
  END IF;

  -- Kiểm tra đầy đủ mọi giao dịch treo trước khi xóa
  IF to_regclass('public.workers') IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_active_workers
    FROM public.workers
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND (ngay_ra_ktx IS NULL OR TRIM(COALESCE(ngay_ra_ktx::TEXT, '')) = '');
    IF v_active_workers > 0 THEN
      RAISE EXCEPTION 'Khu "%" hiện vẫn còn % công nhân đang lưu trú.', v_target, v_active_workers;
    END IF;
  END IF;

  IF to_regclass('public.beds') IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_occupied_beds
    FROM public.beds
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND (status = 'occupied' OR worker_id IS NOT NULL);
    IF v_occupied_beds > 0 THEN
      RAISE EXCEPTION 'Khu "%" vẫn còn % giường đang ở trạng thái có người.', v_target, v_occupied_beds;
    END IF;
  END IF;

  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_pending_qr
    FROM public.worker_registrations
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND status = 'pending';
    IF v_pending_qr > 0 THEN
      RAISE EXCEPTION 'Khu "%" vẫn còn % hồ sơ đăng ký QR đang chờ duyệt.', v_target, v_pending_qr;
    END IF;
  END IF;

  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_pending_checkouts
    FROM public.checkout_requests
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND status = 'pending';
    IF v_pending_checkouts > 0 THEN
      RAISE EXCEPTION 'Khu "%" vẫn còn % yêu cầu trả phòng đang chờ duyệt.', v_target, v_pending_checkouts;
    END IF;
  END IF;

  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_active_holds
    FROM public.bed_reservations
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND status = 'active';
    IF v_active_holds > 0 THEN
      RAISE EXCEPTION 'Khu "%" vẫn còn % giường đang giữ chỗ.', v_target, v_active_holds;
    END IF;
  END IF;

  -- Dọn dữ liệu cấu trúc phòng, giường, khóa phòng (giữ lại lịch sử phiếu bảo trì để đối soát)
  FOREACH v_tbl IN ARRAY v_cleanup_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_tbl AND column_name = 'ktx'
    ) THEN
      EXECUTE format(
        'DELETE FROM public.%I WHERE LOWER(TRIM(COALESCE(ktx, ''''))) = LOWER($1)',
        v_tbl
      ) USING v_target;
      GET DIAGNOSTICS v_rc = ROW_COUNT;
      IF v_rc > 0 THEN
        v_counts := v_counts || jsonb_build_object(v_tbl, v_rc);
        v_total := v_total + v_rc;
      END IF;
    END IF;
  END LOOP;

  IF to_regclass('public.room_units') IS NOT NULL THEN
    DELETE FROM public.room_units
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND ktx <> '__SYSTEM__';
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('room_units', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  IF to_regclass('public.profiles') IS NOT NULL THEN
    FOR v_prof IN
      SELECT id, assigned_blocks
      FROM public.profiles
      WHERE assigned_blocks IS NOT NULL AND array_length(assigned_blocks, 1) > 0
    LOOP
      v_next_blocks := '{}';
      v_prof_changed := FALSE;
      FOREACH v_blk IN ARRAY v_prof.assigned_blocks LOOP
        IF position('||' IN COALESCE(v_blk, '')) > 0 THEN
          v_blk_prefix := TRIM(split_part(v_blk, '||', 1));
        ELSIF position(' - ' IN COALESCE(v_blk, '')) > 0 THEN
          v_blk_prefix := TRIM(split_part(v_blk, ' - ', 1));
        ELSE
          v_blk_prefix := TRIM(COALESCE(v_blk, ''));
        END IF;

        IF LOWER(v_blk_prefix) = LOWER(v_target) THEN
          v_prof_changed := TRUE;
        ELSE
          v_next_blocks := array_append(v_next_blocks, v_blk);
        END IF;
      END LOOP;
      IF v_prof_changed THEN
        UPDATE public.profiles SET assigned_blocks = v_next_blocks WHERE id = v_prof.id;
        v_prof_count := v_prof_count + 1;
      END IF;
    END LOOP;
    IF v_prof_count > 0 THEN
      v_counts := v_counts || jsonb_build_object('profiles_unbound', v_prof_count);
    END IF;
  END IF;

  IF to_regclass('public.user_hub_preferences') IS NOT NULL THEN
    UPDATE public.user_hub_preferences
    SET
      primary_zone = CASE WHEN LOWER(TRIM(primary_zone)) = LOWER(v_target) THEN '' ELSE primary_zone END,
      last_zone = CASE WHEN LOWER(TRIM(last_zone)) = LOWER(v_target) THEN '' ELSE last_zone END,
      hidden = ARRAY(SELECT DISTINCT x FROM unnest(hidden) AS x WHERE LOWER(TRIM(x)) <> LOWER(v_target)),
      pinned = ARRAY(SELECT DISTINCT x FROM unnest(pinned) AS x WHERE LOWER(TRIM(x)) <> LOWER(v_target)),
      zone_order = ARRAY(SELECT x FROM unnest(zone_order) AS x WHERE LOWER(TRIM(x)) <> LOWER(v_target)),
      updated_at = NOW();
  END IF;

  -- Ghi nhật ký xóa vào ktx_zone_events trước khi xóa dòng ktx_zones
  IF to_regclass('public.ktx_zone_events') IS NOT NULL THEN
    INSERT INTO public.ktx_zone_events (zone_id, zone_name, action, reason, rooms, capacity, actor_id, actor_name, changed_at)
    VALUES (
      NULL,
      v_target,
      'delete',
      'Xóa an toàn khu trống (dọn ' || COALESCE((v_counts->>'facilities')::INTEGER, 0) || ' phòng, ' || COALESCE((v_counts->>'beds')::INTEGER, 0) || ' giường)',
      COALESCE((v_counts->>'facilities')::INTEGER, 0),
      0,
      auth.uid(),
      v_actor_name,
      NOW()
    );
  END IF;

  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    DELETE FROM public.ktx_zones WHERE id = v_zone_id;
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('ktx_zones', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'deleted_name', v_target,
    'counts', v_counts,
    'total_deleted', v_total
  );
END;
$$;
COMMIT;
