-- ============================================================================
-- MULTI-KTX INTEGRITY & CLARITY MIGRATION (PHASE 2 — 100% IDEMPOTENT)
-- Bổ sung: render_profile, accent_color, aliases[] & RPC Đổi tên / Gộp khu nguyên tử
-- Chạy an toàn nhiều lần trên Supabase SQL Editor — Không làm mất dữ liệu cũ
-- ============================================================================

-- 1. Mở rộng bảng danh mục ktx_zones (đảm bảo tách render_profile khỏi tên chữ)
ALTER TABLE public.ktx_zones
  ADD COLUMN IF NOT EXISTS render_profile TEXT NOT NULL DEFAULT 'parametric_auto';

ALTER TABLE public.ktx_zones
  ADD COLUMN IF NOT EXISTS accent_color TEXT NOT NULL DEFAULT 'emerald';

ALTER TABLE public.ktx_zones
  ADD COLUMN IF NOT EXISTS aliases TEXT[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ktx_zones_render_profile_check'
  ) THEN
    ALTER TABLE public.ktx_zones
      ADD CONSTRAINT ktx_zones_render_profile_check
      CHECK (render_profile IN ('vincons_bespoke', 'parametric_auto'));
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Bảo toàn bản vẽ 3D Vincons cho khu KTX Phước Vĩnh Tây dù sau này có đổi tên
UPDATE public.ktx_zones
SET render_profile = 'vincons_bespoke',
    accent_color = COALESCE(NULLIF(TRIM(accent_color), ''), 'emerald')
WHERE LOWER(TRIM(name)) LIKE '%phước vĩnh tây%'
   OR LOWER(TRIM(name)) LIKE '%phuoc vinh tay%';

-- 2. RPC Đổi tên Khu KTX nguyên tử (Atomic Cascade toàn bộ bảng & phân quyền)
CREATE OR REPLACE FUNCTION public.rename_ktx_zone_atomic(
  p_old_name TEXT,
  p_new_name TEXT,
  p_keep_alias BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_old TEXT := TRIM(COALESCE(p_old_name, ''));
  v_new TEXT := TRIM(COALESCE(p_new_name, ''));
  v_counts JSONB := '{}'::JSONB;
  v_rc INTEGER := 0;
  v_total INTEGER := 0;
  v_existing_target UUID;
  v_zone_id UUID;
  v_prof RECORD;
  v_new_blocks TEXT[];
  v_blk TEXT;
  v_blk_prefix TEXT;
  v_blk_rest TEXT;
  v_prof_changed BOOLEAN;
  v_prof_count INTEGER := 0;
  v_tbl TEXT;
  v_simple_tables TEXT[] := ARRAY[
    'beds',
    'facilities',
    'worker_registrations',
    'bed_reservations',
    'maintenance_tickets',
    'preventive_maintenance_schedules',
    'attendance_records',
    'checkout_requests',
    'room_locks',
    'room_leaders',
    'room_attendance_logs',
    'worker_disciplines',
    'departed_workers',
    'worker_stay_history',
    'worker_entry_log',
    'worker_deletion_log',
    'shift_handover_logs',
    'gate_activity_logs',
    'workflow_proposals',
    'daily_occupancy_snapshots'
  ];
BEGIN
  -- Kiểm tra quyền Quản trị (cho phép cả super_admin và admin)
  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (super_admin / admin) mới được đổi tên khu KTX.';
  END IF;

  IF v_old = '' OR v_new = '' THEN
    RAISE EXCEPTION 'Tên khu cũ và tên khu mới không được để trống.';
  END IF;

  IF LOWER(v_old) = LOWER(v_new) THEN
    -- Chỉ đổi chữ hoa/thường: vẫn cho phép nhưng không báo trùng
    NULL;
  ELSE
    SELECT id INTO v_existing_target
    FROM public.ktx_zones
    WHERE LOWER(TRIM(name)) = LOWER(v_new)
    LIMIT 1;

    IF v_existing_target IS NOT NULL THEN
      RAISE EXCEPTION 'Tên khu "%" đã tồn tại trong danh mục. Nếu muốn gộp 2 khu thành 1, hãy dùng chức năng Gộp khu chuẩn hóa.', v_new;
    END IF;
  END IF;

  -- A. Cập nhật bảng danh mục ktx_zones + lưu tên cũ vào aliases[]
  SELECT id INTO v_zone_id
  FROM public.ktx_zones
  WHERE LOWER(TRIM(name)) = LOWER(v_old)
  LIMIT 1;

  IF v_zone_id IS NOT NULL THEN
    UPDATE public.ktx_zones
    SET
      name = v_new,
      aliases = CASE
        WHEN p_keep_alias AND LOWER(v_old) <> LOWER(v_new) THEN
          ARRAY(
            SELECT DISTINCT a
            FROM unnest(array_append(COALESCE(aliases, '{}'), v_old)) AS a
            WHERE TRIM(a) <> '' AND LOWER(TRIM(a)) <> LOWER(v_new)
          )
        ELSE
          ARRAY(
            SELECT DISTINCT a
            FROM unnest(COALESCE(aliases, '{}')) AS a
            WHERE TRIM(a) <> '' AND LOWER(TRIM(a)) <> LOWER(v_new)
          )
      END,
      updated_at = NOW()
    WHERE id = v_zone_id;
  ELSE
    INSERT INTO public.ktx_zones (name, code, aliases, status, layout_style, render_profile)
    VALUES (
      v_new,
      UPPER(LEFT(REGEXP_REPLACE(v_new, '[^A-Za-z0-9]', '', 'g'), 5)),
      CASE WHEN p_keep_alias AND LOWER(v_old) <> LOWER(v_new) THEN ARRAY[v_old] ELSE '{}' END,
      'active',
      'rows',
      CASE WHEN LOWER(v_old) LIKE '%phước vĩnh tây%' OR LOWER(v_old) LIKE '%phuoc vinh tay%' THEN 'vincons_bespoke' ELSE 'parametric_auto' END
    )
    ON CONFLICT (name) DO NOTHING;
  END IF;

  -- B. Cập nhật bảng workers (ktx + tái tạo khoa_tra_cuu đồng bộ)
  IF to_regclass('public.workers') IS NOT NULL THEN
    UPDATE public.workers
    SET
      ktx = v_new,
      khoa_tra_cuu = v_new || '|' || COALESCE(day, '') || '|' || COALESCE(phong_so, '')
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_old);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('workers', v_rc);
    v_total := v_total + v_rc;
  END IF;

  -- C. Cập nhật các bảng dùng cột ktx (kiểm tra tồn tại bảng + cột để không bao giờ lỗi)
  FOREACH v_tbl IN ARRAY v_simple_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_tbl AND column_name = 'ktx'
    ) THEN
      EXECUTE format(
        'UPDATE public.%I SET ktx = $1 WHERE LOWER(TRIM(COALESCE(ktx, ''''))) = LOWER($2)',
        v_tbl
      ) USING v_new, v_old;
      GET DIAGNOSTICS v_rc = ROW_COUNT;
      IF v_rc > 0 THEN
        v_counts := v_counts || jsonb_build_object(v_tbl, v_rc);
        v_total := v_total + v_rc;
      END IF;
    END IF;
  END LOOP;

  -- D. Bảng room_units (bỏ qua dòng sentinel __SYSTEM__)
  IF to_regclass('public.room_units') IS NOT NULL THEN
    UPDATE public.room_units
    SET ktx = v_new
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_old)
      AND ktx <> '__SYSTEM__';
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('room_units', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- E. Bảng attendance_sessions (cột zone_ktx)
  IF to_regclass('public.attendance_sessions') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance_sessions' AND column_name = 'zone_ktx'
  ) THEN
    UPDATE public.attendance_sessions
    SET zone_ktx = v_new
    WHERE LOWER(TRIM(COALESCE(zone_ktx, ''))) = LOWER(v_old);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('attendance_sessions', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- F. Bảng duty_assignments (cột duty_ktx)
  IF to_regclass('public.duty_assignments') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'duty_assignments' AND column_name = 'duty_ktx'
  ) THEN
    UPDATE public.duty_assignments
    SET duty_ktx = v_new
    WHERE LOWER(TRIM(COALESCE(duty_ktx, ''))) = LOWER(v_old);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('duty_assignments', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- G. Cập nhật quyền phân khu trong profiles.assigned_blocks ("<KTX cũ> - Dãy" / "<KTX cũ> - *")
  IF to_regclass('public.profiles') IS NOT NULL THEN
    FOR v_prof IN
      SELECT id, assigned_blocks
      FROM public.profiles
      WHERE assigned_blocks IS NOT NULL AND array_length(assigned_blocks, 1) > 0
    LOOP
      v_new_blocks := '{}';
      v_prof_changed := FALSE;

      FOREACH v_blk IN ARRAY v_prof.assigned_blocks LOOP
        IF position(' - ' IN COALESCE(v_blk, '')) > 0 THEN
          v_blk_prefix := TRIM(split_part(v_blk, ' - ', 1));
          v_blk_rest := substring(v_blk FROM position(' - ' IN v_blk) + 3);
          IF LOWER(v_blk_prefix) = LOWER(v_old) THEN
            v_new_blocks := array_append(v_new_blocks, v_new || ' - ' || v_blk_rest);
            v_prof_changed := TRUE;
          ELSE
            v_new_blocks := array_append(v_new_blocks, v_blk);
          END IF;
        ELSE
          v_new_blocks := array_append(v_new_blocks, v_blk);
        END IF;
      END LOOP;

      IF v_prof_changed THEN
        UPDATE public.profiles
        SET assigned_blocks = ARRAY(SELECT DISTINCT x FROM unnest(v_new_blocks) AS x)
        WHERE id = v_prof.id;
        v_prof_count := v_prof_count + 1;
      END IF;
    END LOOP;

    IF v_prof_count > 0 THEN
      v_counts := v_counts || jsonb_build_object('profiles', v_prof_count);
      v_total := v_total + v_prof_count;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'old_name', v_old,
    'new_name', v_new,
    'keep_alias', p_keep_alias,
    'counts', v_counts,
    'total_updated', v_total
  );
END;
$$;

-- 3. RPC Gộp 2 Khu KTX lệch tên / mồ côi về khu chuẩn duy nhất
CREATE OR REPLACE FUNCTION public.merge_ktx_zones_atomic(
  p_source_name TEXT,
  p_target_name TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_src TEXT := TRIM(COALESCE(p_source_name, ''));
  v_tgt TEXT := TRIM(COALESCE(p_target_name, ''));
  v_counts JSONB := '{}'::JSONB;
  v_rc INTEGER := 0;
  v_total INTEGER := 0;
  v_src_aliases TEXT[] := '{}';
  v_prof RECORD;
  v_new_blocks TEXT[];
  v_blk TEXT;
  v_blk_prefix TEXT;
  v_blk_rest TEXT;
  v_prof_changed BOOLEAN;
  v_prof_count INTEGER := 0;
  v_tbl TEXT;
  v_simple_tables TEXT[] := ARRAY[
    'beds',
    'facilities',
    'worker_registrations',
    'bed_reservations',
    'maintenance_tickets',
    'preventive_maintenance_schedules',
    'attendance_records',
    'checkout_requests',
    'room_locks',
    'room_leaders',
    'room_attendance_logs',
    'worker_disciplines',
    'departed_workers',
    'worker_stay_history',
    'worker_entry_log',
    'worker_deletion_log',
    'shift_handover_logs',
    'gate_activity_logs',
    'workflow_proposals',
    'daily_occupancy_snapshots'
  ];
BEGIN
  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (super_admin / admin) mới được gộp khu KTX.';
  END IF;

  IF v_src = '' OR v_tgt = '' THEN
    RAISE EXCEPTION 'Tên khu nguồn và khu đích không được để trống.';
  END IF;

  IF LOWER(v_src) = LOWER(v_tgt) THEN
    RAISE EXCEPTION 'Khu nguồn và khu đích không được giống nhau.';
  END IF;

  -- Lấy danh sách aliases của khu nguồn trước khi xóa
  SELECT COALESCE(aliases, '{}') INTO v_src_aliases
  FROM public.ktx_zones
  WHERE LOWER(TRIM(name)) = LOWER(v_src)
  LIMIT 1;

  -- A. Đảm bảo khu đích tồn tại trong ktx_zones & ghi nhận khu nguồn vào aliases[]
  IF EXISTS (SELECT 1 FROM public.ktx_zones WHERE LOWER(TRIM(name)) = LOWER(v_tgt)) THEN
    UPDATE public.ktx_zones
    SET
      aliases = ARRAY(
        SELECT DISTINCT a
        FROM unnest(COALESCE(aliases, '{}') || COALESCE(v_src_aliases, '{}') || ARRAY[v_src]) AS a
        WHERE TRIM(a) <> '' AND LOWER(TRIM(a)) <> LOWER(v_tgt)
      ),
      updated_at = NOW()
    WHERE LOWER(TRIM(name)) = LOWER(v_tgt);
  ELSE
    INSERT INTO public.ktx_zones (name, code, aliases, status, layout_style)
    VALUES (
      v_tgt,
      UPPER(LEFT(REGEXP_REPLACE(v_tgt, '[^A-Za-z0-9]', '', 'g'), 5)),
      ARRAY[v_src],
      'active',
      'rows'
    )
    ON CONFLICT (name) DO NOTHING;
  END IF;

  -- B. Gộp workers + tái tạo khoa_tra_cuu
  IF to_regclass('public.workers') IS NOT NULL THEN
    UPDATE public.workers
    SET
      ktx = v_tgt,
      khoa_tra_cuu = v_tgt || '|' || COALESCE(day, '') || '|' || COALESCE(phong_so, '')
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_src);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('workers', v_rc);
    v_total := v_total + v_rc;
  END IF;

  -- C. Gộp room_units an toàn tránh đụng khóa UNIQUE (ktx, day_nha, phong_so)
  IF to_regclass('public.room_units') IS NOT NULL THEN
    DELETE FROM public.room_units s
    WHERE LOWER(TRIM(COALESCE(s.ktx, ''))) = LOWER(v_src)
      AND s.ktx <> '__SYSTEM__'
      AND EXISTS (
        SELECT 1 FROM public.room_units t
        WHERE LOWER(TRIM(COALESCE(t.ktx, ''))) = LOWER(v_tgt)
          AND t.day_nha = s.day_nha
          AND t.phong_so = s.phong_so
      );

    UPDATE public.room_units
    SET ktx = v_tgt
    WHERE LOWER(TRIM(COALESCE(ktx, ''))) = LOWER(v_src)
      AND ktx <> '__SYSTEM__';
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('room_units', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- D. Gộp attendance_sessions an toàn tránh đụng UNIQUE (session_date, zone_ktx, zone_day, zone_phong)
  IF to_regclass('public.attendance_sessions') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance_sessions' AND column_name = 'zone_ktx'
  ) THEN
    DELETE FROM public.attendance_sessions s
    WHERE LOWER(TRIM(COALESCE(s.zone_ktx, ''))) = LOWER(v_src)
      AND EXISTS (
        SELECT 1 FROM public.attendance_sessions t
        WHERE t.session_date = s.session_date
          AND LOWER(TRIM(COALESCE(t.zone_ktx, ''))) = LOWER(v_tgt)
          AND t.zone_day = s.zone_day
          AND t.zone_phong = s.zone_phong
      );

    UPDATE public.attendance_sessions
    SET zone_ktx = v_tgt
    WHERE LOWER(TRIM(COALESCE(zone_ktx, ''))) = LOWER(v_src);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('attendance_sessions', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- E. Gộp các bảng ktx còn lại
  FOREACH v_tbl IN ARRAY v_simple_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_tbl AND column_name = 'ktx'
    ) THEN
      BEGIN
        EXECUTE format(
          'UPDATE public.%I SET ktx = $1 WHERE LOWER(TRIM(COALESCE(ktx, ''''))) = LOWER($2)',
          v_tbl
        ) USING v_tgt, v_src;
        GET DIAGNOSTICS v_rc = ROW_COUNT;
        IF v_rc > 0 THEN
          v_counts := v_counts || jsonb_build_object(v_tbl, v_rc);
          v_total := v_total + v_rc;
        END IF;
      EXCEPTION
        WHEN unique_violation THEN
          -- Nếu đụng khóa duy nhất ở bảng phụ (VD: daily_occupancy_snapshots), bỏ qua bản ghi trùng
          NULL;
      END;
    END IF;
  END LOOP;

  -- F. Bảng duty_assignments
  IF to_regclass('public.duty_assignments') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'duty_assignments' AND column_name = 'duty_ktx'
  ) THEN
    UPDATE public.duty_assignments
    SET duty_ktx = v_tgt
    WHERE LOWER(TRIM(COALESCE(duty_ktx, ''))) = LOWER(v_src);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('duty_assignments', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- G. Hợp nhất quyền cán bộ trong profiles.assigned_blocks
  IF to_regclass('public.profiles') IS NOT NULL THEN
    FOR v_prof IN
      SELECT id, assigned_blocks
      FROM public.profiles
      WHERE assigned_blocks IS NOT NULL AND array_length(assigned_blocks, 1) > 0
    LOOP
      v_new_blocks := '{}';
      v_prof_changed := FALSE;

      FOREACH v_blk IN ARRAY v_prof.assigned_blocks LOOP
        IF position(' - ' IN COALESCE(v_blk, '')) > 0 THEN
          v_blk_prefix := TRIM(split_part(v_blk, ' - ', 1));
          v_blk_rest := substring(v_blk FROM position(' - ' IN v_blk) + 3);
          IF LOWER(v_blk_prefix) = LOWER(v_src) THEN
            v_new_blocks := array_append(v_new_blocks, v_tgt || ' - ' || v_blk_rest);
            v_prof_changed := TRUE;
          ELSE
            v_new_blocks := array_append(v_new_blocks, v_blk);
          END IF;
        ELSE
          v_new_blocks := array_append(v_new_blocks, v_blk);
        END IF;
      END LOOP;

      IF v_prof_changed THEN
        UPDATE public.profiles
        SET assigned_blocks = ARRAY(SELECT DISTINCT x FROM unnest(v_new_blocks) AS x)
        WHERE id = v_prof.id;
        v_prof_count := v_prof_count + 1;
      END IF;
    END LOOP;

    IF v_prof_count > 0 THEN
      v_counts := v_counts || jsonb_build_object('profiles', v_prof_count);
      v_total := v_total + v_prof_count;
    END IF;
  END IF;

  -- H. Xóa dòng khu nguồn thừa trong ktx_zones
  DELETE FROM public.ktx_zones WHERE LOWER(TRIM(name)) = LOWER(v_src);

  RETURN jsonb_build_object(
    'ok', TRUE,
    'source_name', v_src,
    'target_name', v_tgt,
    'counts', v_counts,
    'total_updated', v_total
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rename_ktx_zone_atomic(TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_ktx_zones_atomic(TEXT, TEXT) TO authenticated;
