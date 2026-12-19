-- ============================================================================
-- MULTI-KTX SAFE ATOMIC DELETE MIGRATION (100% IDEMPOTENT)
-- Bổ sung RPC: delete_empty_ktx_zone_atomic(p_ktx_name TEXT)
-- Xóa sạch toàn bộ phòng CSVC, giường, đặt chỗ, khóa phòng, phân quyền & danh mục khu
-- khi và chỉ khi khu KTX có 0 công nhân đang lưu trú.
-- Chạy an toàn nhiều lần trên Supabase SQL Editor.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.delete_empty_ktx_zone_atomic(
  p_ktx_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_target TEXT := TRIM(COALESCE(p_ktx_name, ''));
  v_active_workers INTEGER := 0;
  v_render_profile TEXT;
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
  -- 1. Kiểm tra quyền Quản trị (super_admin hoặc admin)
  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (super_admin / admin) mới được phép xóa khu KTX.';
  END IF;

  IF v_target = '' THEN
    RAISE EXCEPTION 'Tên khu KTX cần xóa không được để trống.';
  END IF;

  -- 2. Bảo vệ khu trung tâm chuẩn Vincons
  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    SELECT render_profile INTO v_render_profile
    FROM public.ktx_zones
    WHERE LOWER(TRIM(name)) = LOWER(v_target)
    LIMIT 1;
  END IF;

  IF v_render_profile = 'vincons_bespoke'
     OR LOWER(v_target) LIKE '%phước vĩnh tây%'
     OR LOWER(v_target) LIKE '%phuoc vinh tay%' THEN
    RAISE EXCEPTION 'Không thể xóa khu KTX trung tâm chuẩn Vincons. Hãy chuyển trạng thái sang Lưu trữ nếu ngừng vận hành.';
  END IF;

  -- 3. Chặn cứng nếu vẫn còn công nhân đang cư trú (ngay_ra_ktx IS NULL hoặc rỗng)
  IF to_regclass('public.workers') IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER INTO v_active_workers
    FROM public.workers
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_target)
      AND (ngay_ra_ktx IS NULL OR TRIM(COALESCE(ngay_ra_ktx::TEXT, '')) = '');

    IF v_active_workers > 0 THEN
      RAISE EXCEPTION 'Khu "%" hiện vẫn còn % công nhân đang lưu trú. Vui lòng chuyển khu hoặc cho công nhân ra KTX trước khi xóa.', v_target, v_active_workers;
    END IF;
  END IF;

  -- 4. Xóa sạch dữ liệu cấu trúc phòng, giường, khóa phòng theo đúng thứ tự phụ thuộc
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

  -- 5. Xóa room_units thuộc khu (bảo vệ tuyệt đối dòng sentinel __SYSTEM__)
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

  -- 6. Gỡ phân quyền khu khỏi profiles.assigned_blocks
  IF to_regclass('public.profiles') IS NOT NULL THEN
    FOR v_prof IN
      SELECT id, assigned_blocks
      FROM public.profiles
      WHERE assigned_blocks IS NOT NULL AND array_length(assigned_blocks, 1) > 0
    LOOP
      v_next_blocks := '{}';
      v_prof_changed := FALSE;

      FOREACH v_blk IN ARRAY v_prof.assigned_blocks LOOP
        IF position(' - ' IN COALESCE(v_blk, '')) > 0 THEN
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
        UPDATE public.profiles
        SET assigned_blocks = v_next_blocks
        WHERE id = v_prof.id;
        v_prof_count := v_prof_count + 1;
      END IF;
    END LOOP;

    IF v_prof_count > 0 THEN
      v_counts := v_counts || jsonb_build_object('profiles_unbound', v_prof_count);
    END IF;
  END IF;

  -- 7. Xóa bản ghi khu trong danh mục ktx_zones
  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    DELETE FROM public.ktx_zones
    WHERE LOWER(TRIM(name)) = LOWER(v_target);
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

GRANT EXECUTE ON FUNCTION public.delete_empty_ktx_zone_atomic(TEXT) TO authenticated;
