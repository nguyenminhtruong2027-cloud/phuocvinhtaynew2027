-- ============================================================================
-- MULTI-HUB HARDENING, PER-ZONE CONFIG & CROSS-DEVICE PREFERENCES (IDEMPOTENT)
-- Chạy an toàn nhiều lần trên Supabase SQL Editor — Không làm mất dữ liệu cũ
-- ============================================================================

-- 1. Bổ sung cột cấu hình riêng theo từng khu KTX trên public.ktx_zones
DO $$
BEGIN
  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    ALTER TABLE public.ktx_zones ADD COLUMN IF NOT EXISTS hotline TEXT NOT NULL DEFAULT '';
    ALTER TABLE public.ktx_zones ADD COLUMN IF NOT EXISTS manager_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE public.ktx_zones ADD COLUMN IF NOT EXISTS curfew_hour INTEGER;
    ALTER TABLE public.ktx_zones ADD COLUMN IF NOT EXISTS tam_tru_limit_days INTEGER;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ktx_zones_curfew_hour_check') THEN
      ALTER TABLE public.ktx_zones
        ADD CONSTRAINT ktx_zones_curfew_hour_check CHECK (curfew_hour IS NULL OR (curfew_hour BETWEEN 0 AND 23));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ktx_zones_tam_tru_limit_check') THEN
      ALTER TABLE public.ktx_zones
        ADD CONSTRAINT ktx_zones_tam_tru_limit_check CHECK (tam_tru_limit_days IS NULL OR (tam_tru_limit_days BETWEEN 1 AND 365));
    END IF;
  END IF;
END $$;

-- 2. Mở rộng bảng nhật ký public.ktx_zone_events (thêm rename/merge/delete/update_config & actor_name)
DO $$
DECLARE
  v_con RECORD;
BEGIN
  IF to_regclass('public.ktx_zone_events') IS NOT NULL THEN
    ALTER TABLE public.ktx_zone_events ADD COLUMN IF NOT EXISTS actor_name TEXT NOT NULL DEFAULT '';

    FOR v_con IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'ktx_zone_events'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%action%'
    LOOP
      EXECUTE format('ALTER TABLE public.ktx_zone_events DROP CONSTRAINT %I', v_con.conname);
    END LOOP;

    ALTER TABLE public.ktx_zone_events
      ADD CONSTRAINT ktx_zone_events_action_check
      CHECK (action IN ('hide', 'activate', 'default', 'rename', 'merge', 'delete', 'update_config'));
  END IF;
END $$;

-- 3. Bảng đồng bộ sở thích Hub cá nhân theo user (thay vì chỉ localStorage)
CREATE TABLE IF NOT EXISTS public.user_hub_preferences (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  hidden TEXT[] NOT NULL DEFAULT '{}',
  pinned TEXT[] NOT NULL DEFAULT '{}',
  zone_order TEXT[] NOT NULL DEFAULT '{}',
  primary_zone TEXT NOT NULL DEFAULT '',
  remember BOOLEAN NOT NULL DEFAULT FALSE,
  last_zone TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_hub_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_hub_preferences_self" ON public.user_hub_preferences;
CREATE POLICY "user_hub_preferences_self"
  ON public.user_hub_preferences
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 4. Siết phân quyền RLS cho public.ktx_zones & ẩn manager_note khỏi người dùng chưa đăng nhập
DO $$
BEGIN
  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    -- Chỉ super_admin và admin được phép ghi trực tiếp (loại bỏ manager)
    DROP POLICY IF EXISTS "ktx_zones_admin_write" ON public.ktx_zones;
    CREATE POLICY "ktx_zones_admin_write"
      ON public.ktx_zones
      FOR ALL
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin')
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin')
        )
      );

    -- Thu hồi quyền đọc manager_note từ anon; chỉ cấp quyền đọc các cột công khai
    REVOKE SELECT ON public.ktx_zones FROM anon;
    GRANT SELECT (
      id, name, code, address, status, layout_style, render_profile,
      accent_color, aliases, sort_order, created_at, updated_at,
      hub_default, hotline, manager_name, curfew_hour, tam_tru_limit_days
    ) ON public.ktx_zones TO anon;
    GRANT SELECT ON public.ktx_zones TO authenticated;
  END IF;
END $$;

-- View công khai an toàn cho trang QR
CREATE OR REPLACE VIEW public.ktx_zones_public AS
SELECT
  id, name, code, address, status, layout_style, render_profile,
  accent_color, aliases, sort_order, created_at, updated_at,
  hub_default, hotline, curfew_hour, tam_tru_limit_days
FROM public.ktx_zones;

GRANT SELECT ON public.ktx_zones_public TO anon, authenticated;

-- 5. Trigger bảo vệ trạng thái 'hidden', cờ 'hub_default' và tên khu khỏi ghi trực tiếp bỏ qua RPC
CREATE OR REPLACE FUNCTION public.guard_ktx_zones_privileged_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  -- Cho phép RPC nội bộ (SECURITY DEFINER như ktx_zone_transition, rename/merge/delete_atomic hoặc cờ app.ktx_zone_rpc)
  -- và thao tác trực tiếp trên Supabase SQL Editor (current_user <> 'authenticated').
  IF COALESCE(current_setting('app.ktx_zone_rpc', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();

  IF (NEW.hub_default IS DISTINCT FROM OLD.hub_default)
     OR (NEW.status IS DISTINCT FROM OLD.status AND (NEW.status = 'hidden' OR OLD.status = 'hidden')) THEN
    IF v_role IS DISTINCT FROM 'super_admin' THEN
      RAISE EXCEPTION 'Chỉ Quản trị tối cao (super_admin) hoặc quy trình hệ thống mới được thay đổi trạng thái Tạm ẩn hoặc Khu mặc định.';
    END IF;
  END IF;

  IF NEW.name IS DISTINCT FROM OLD.name THEN
    RAISE EXCEPTION 'Vui lòng dùng chức năng Đổi tên nguyên tử (rename_ktx_zone_atomic) để đồng bộ khóa phòng và toàn bộ dữ liệu liên quan.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ktx_zones_guard_privileged ON public.ktx_zones;
CREATE TRIGGER trg_ktx_zones_guard_privileged
  BEFORE UPDATE ON public.ktx_zones
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_ktx_zones_privileged_fields();

-- 6. Nâng cấp can_access_block hỗ trợ cả ' - ' cũ lẫn '||' an toàn
CREATE OR REPLACE FUNCTION public.can_access_block(p_ktx TEXT, p_day TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_blocks TEXT[];
  v_entry TEXT;
  v_entry_ktx TEXT;
  v_entry_day TEXT;
  v_target_ktx TEXT := LOWER(TRIM(COALESCE(p_ktx, '')));
  v_target_day TEXT := LOWER(TRIM(COALESCE(p_day, '')));
  v_sep_pos INTEGER;
  v_sep_len INTEGER;
BEGIN
  SELECT role, assigned_blocks
    INTO v_role, v_blocks
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_role IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_role IN ('super_admin', 'admin') THEN
    RETURN TRUE;
  END IF;

  IF v_blocks IS NULL OR array_length(v_blocks, 1) IS NULL THEN
    RETURN FALSE;
  END IF;

  FOREACH v_entry IN ARRAY v_blocks LOOP
    v_entry := TRIM(COALESCE(v_entry, ''));
    IF v_entry = '' THEN
      CONTINUE;
    END IF;

    -- Ưu tiên delimiter an toàn '||' nếu có; sau đó tương thích ' - '
    v_sep_pos := position('||' IN v_entry);
    IF v_sep_pos > 0 THEN
      v_sep_len := 2;
    ELSE
      v_sep_pos := position(' - ' IN v_entry);
      v_sep_len := 3;
    END IF;

    IF v_sep_pos > 0 THEN
      v_entry_ktx := LOWER(TRIM(substring(v_entry FROM 1 FOR v_sep_pos - 1)));
      v_entry_day := LOWER(TRIM(substring(v_entry FROM v_sep_pos + v_sep_len)));

      IF v_entry_day IN ('*', 'toàn khu', 'toan khu', 'all') THEN
        IF v_target_ktx = '' OR v_entry_ktx = v_target_ktx THEN
          RETURN TRUE;
        END IF;
      ELSIF (v_target_ktx = '' OR v_entry_ktx = v_target_ktx)
        AND (v_target_day = '' OR v_entry_day = v_target_day) THEN
        RETURN TRUE;
      END IF;
    ELSE
      IF v_target_day <> '' AND LOWER(v_entry) = v_target_day THEN
        RETURN TRUE;
      END IF;
    END IF;
  END LOOP;

  RETURN FALSE;
END;
$$;

-- Helper nội bộ viết lại tiền tố room_key dạng "<ktx>||<day>||<room>"
CREATE OR REPLACE FUNCTION public._rewrite_ktx_room_key(p_room_key TEXT, p_new_ktx TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN position('||' IN COALESCE(p_room_key, '')) > 0 THEN
      p_new_ktx || '||' || substring(p_room_key FROM position('||' IN p_room_key) + 2)
    ELSE
      p_room_key
  END;
$$;

-- 7. RPC Đổi tên Khu KTX nguyên tử (đã vá room_locks/room_leaders room_key, preferences, audit)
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
  v_actor_name TEXT := '';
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
  PERFORM set_config('app.ktx_zone_rpc', '1', true);

  SELECT role, COALESCE(full_name, email, '') INTO v_role, v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (super_admin / admin) mới được đổi tên khu KTX.';
  END IF;

  IF v_old = '' OR v_new = '' THEN
    RAISE EXCEPTION 'Tên khu cũ và tên khu mới không được để trống.';
  END IF;

  IF position(' - ' IN v_new) > 0 OR position('||' IN v_new) > 0 THEN
    RAISE EXCEPTION 'Tên khu KTX không được chứa ký tự " - " hoặc "||" để đảm bảo an toàn phân quyền và khóa phòng.';
  END IF;

  IF LOWER(v_old) <> LOWER(v_new) THEN
    SELECT id INTO v_existing_target
    FROM public.ktx_zones
    WHERE LOWER(TRIM(name)) = LOWER(v_new)
    LIMIT 1;

    IF v_existing_target IS NOT NULL THEN
      RAISE EXCEPTION 'Tên khu "%" đã tồn tại trong danh mục. Hãy dùng chức năng Gộp khu chuẩn hóa.', v_new;
    END IF;

    -- Chặn trùng alias của khu khác
    IF EXISTS (
      SELECT 1 FROM public.ktx_zones z
      WHERE LOWER(TRIM(z.name)) <> LOWER(v_old)
        AND EXISTS (
          SELECT 1 FROM unnest(COALESCE(z.aliases, '{}')) AS a
          WHERE LOWER(TRIM(a)) = LOWER(v_new)
        )
    ) THEN
      RAISE EXCEPTION 'Tên khu "%" đang được dùng làm định danh QR cũ (alias) của một khu khác.', v_new;
    END IF;
  END IF;

  -- A. Cập nhật danh mục ktx_zones + lưu alias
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
    ON CONFLICT (name) DO NOTHING
    RETURNING id INTO v_zone_id;
  END IF;

  -- B. Cập nhật workers (ktx + khoa_tra_cuu)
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

  -- C. Viết lại room_key + ktx đồng bộ cho room_locks & room_leaders
  FOREACH v_tbl IN ARRAY ARRAY['room_locks', 'room_leaders'] LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format(
        'DELETE FROM public.%I s
         WHERE LOWER(TRIM(COALESCE(s.ktx, ''''))) = LOWER($2)
           AND EXISTS (
             SELECT 1 FROM public.%I t
             WHERE t.room_key = public._rewrite_ktx_room_key(s.room_key, $1)
               AND t.room_key <> s.room_key
           )',
        v_tbl, v_tbl
      ) USING v_new, v_old;

      EXECUTE format(
        'UPDATE public.%I
         SET ktx = $1,
             room_key = public._rewrite_ktx_room_key(room_key, $1)
         WHERE LOWER(TRIM(COALESCE(ktx, ''''))) = LOWER($2)',
        v_tbl
      ) USING v_new, v_old;
      GET DIAGNOSTICS v_rc = ROW_COUNT;
      IF v_rc > 0 THEN
        v_counts := v_counts || jsonb_build_object(v_tbl, v_rc);
        v_total := v_total + v_rc;
      END IF;
    END IF;
  END LOOP;

  -- D. Cập nhật các bảng có cột ktx
  FOREACH v_tbl IN ARRAY v_simple_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_tbl AND column_name = 'ktx'
    ) THEN
      BEGIN
        EXECUTE format(
          'UPDATE public.%I SET ktx = $1 WHERE LOWER(TRIM(COALESCE(ktx, ''''))) = LOWER($2)',
          v_tbl
        ) USING v_new, v_old;
        GET DIAGNOSTICS v_rc = ROW_COUNT;
        IF v_rc > 0 THEN
          v_counts := v_counts || jsonb_build_object(v_tbl, v_rc);
          v_total := v_total + v_rc;
        END IF;
      EXCEPTION
        WHEN unique_violation THEN NULL;
      END;
    END IF;
  END LOOP;

  -- E. Bảng room_units (bỏ qua __SYSTEM__)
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

  -- F. attendance_sessions.zone_ktx & duty_assignments.duty_ktx
  IF to_regclass('public.attendance_sessions') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'attendance_sessions' AND column_name = 'zone_ktx'
  ) THEN
    UPDATE public.attendance_sessions SET zone_ktx = v_new
    WHERE LOWER(TRIM(COALESCE(zone_ktx, ''))) = LOWER(v_old);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('attendance_sessions', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  IF to_regclass('public.duty_assignments') IS NOT NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'duty_assignments' AND column_name = 'duty_ktx'
  ) THEN
    UPDATE public.duty_assignments SET duty_ktx = v_new
    WHERE LOWER(TRIM(COALESCE(duty_ktx, ''))) = LOWER(v_old);
    GET DIAGNOSTICS v_rc = ROW_COUNT;
    IF v_rc > 0 THEN
      v_counts := v_counts || jsonb_build_object('duty_assignments', v_rc);
      v_total := v_total + v_rc;
    END IF;
  END IF;

  -- G. profiles.assigned_blocks
  IF to_regclass('public.profiles') IS NOT NULL THEN
    FOR v_prof IN
      SELECT id, assigned_blocks
      FROM public.profiles
      WHERE assigned_blocks IS NOT NULL AND array_length(assigned_blocks, 1) > 0
    LOOP
      v_new_blocks := '{}';
      v_prof_changed := FALSE;
      FOREACH v_blk IN ARRAY v_prof.assigned_blocks LOOP
        IF position('||' IN COALESCE(v_blk, '')) > 0 THEN
          v_blk_prefix := TRIM(split_part(v_blk, '||', 1));
          v_blk_rest := substring(v_blk FROM position('||' IN v_blk) + 2);
          IF LOWER(v_blk_prefix) = LOWER(v_old) THEN
            v_new_blocks := array_append(v_new_blocks, v_new || '||' || v_blk_rest);
            v_prof_changed := TRUE;
          ELSE
            v_new_blocks := array_append(v_new_blocks, v_blk);
          END IF;
        ELSIF position(' - ' IN COALESCE(v_blk, '')) > 0 THEN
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

  -- H. Đồng bộ sở thích cá nhân user_hub_preferences
  IF to_regclass('public.user_hub_preferences') IS NOT NULL THEN
    UPDATE public.user_hub_preferences
    SET
      primary_zone = CASE WHEN LOWER(TRIM(primary_zone)) = LOWER(v_old) THEN v_new ELSE primary_zone END,
      last_zone = CASE WHEN LOWER(TRIM(last_zone)) = LOWER(v_old) THEN v_new ELSE last_zone END,
      hidden = ARRAY(SELECT DISTINCT CASE WHEN LOWER(TRIM(x)) = LOWER(v_old) THEN v_new ELSE x END FROM unnest(hidden) AS x),
      pinned = ARRAY(SELECT DISTINCT CASE WHEN LOWER(TRIM(x)) = LOWER(v_old) THEN v_new ELSE x END FROM unnest(pinned) AS x),
      zone_order = ARRAY(SELECT CASE WHEN LOWER(TRIM(x)) = LOWER(v_old) THEN v_new ELSE x END FROM unnest(zone_order) AS x),
      updated_at = NOW();
  END IF;

  -- I. Ghi nhật ký ktx_zone_events
  IF to_regclass('public.ktx_zone_events') IS NOT NULL THEN
    INSERT INTO public.ktx_zone_events (zone_id, zone_name, action, reason, rooms, capacity, actor_id, actor_name, changed_at)
    VALUES (
      v_zone_id,
      v_new,
      'rename',
      'Đổi tên từ "' || v_old || '" sang "' || v_new || '" (' || v_total || ' bản ghi)',
      COALESCE((v_counts->>'facilities')::INTEGER, 0),
      0,
      auth.uid(),
      v_actor_name,
      NOW()
    );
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

-- 8. RPC Gộp 2 Khu KTX nguyên tử (đã vá room_key collision cho room_locks/room_leaders)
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
  v_actor_name TEXT := '';
  v_src TEXT := TRIM(COALESCE(p_source_name, ''));
  v_tgt TEXT := TRIM(COALESCE(p_target_name, ''));
  v_tgt_id UUID;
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
  PERFORM set_config('app.ktx_zone_rpc', '1', true);

  SELECT role, COALESCE(full_name, email, '') INTO v_role, v_actor_name
  FROM public.profiles WHERE id = auth.uid();

  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (super_admin / admin) mới được gộp khu KTX.';
  END IF;

  IF v_src = '' OR v_tgt = '' THEN
    RAISE EXCEPTION 'Tên khu nguồn và khu đích không được để trống.';
  END IF;

  IF LOWER(v_src) = LOWER(v_tgt) THEN
    RAISE EXCEPTION 'Khu nguồn và khu đích không được giống nhau.';
  END IF;

  SELECT COALESCE(aliases, '{}') INTO v_src_aliases
  FROM public.ktx_zones
  WHERE LOWER(TRIM(name)) = LOWER(v_src)
  LIMIT 1;

  IF EXISTS (SELECT 1 FROM public.ktx_zones WHERE LOWER(TRIM(name)) = LOWER(v_tgt)) THEN
    UPDATE public.ktx_zones
    SET
      aliases = ARRAY(
        SELECT DISTINCT a
        FROM unnest(COALESCE(aliases, '{}') || COALESCE(v_src_aliases, '{}') || ARRAY[v_src]) AS a
        WHERE TRIM(a) <> '' AND LOWER(TRIM(a)) <> LOWER(v_tgt)
      ),
      updated_at = NOW()
    WHERE LOWER(TRIM(name)) = LOWER(v_tgt)
    RETURNING id INTO v_tgt_id;
  ELSE
    INSERT INTO public.ktx_zones (name, code, aliases, status, layout_style)
    VALUES (
      v_tgt,
      UPPER(LEFT(REGEXP_REPLACE(v_tgt, '[^A-Za-z0-9]', '', 'g'), 5)),
      ARRAY[v_src],
      'active',
      'rows'
    )
    ON CONFLICT (name) DO NOTHING
    RETURNING id INTO v_tgt_id;
  END IF;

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

  -- Gộp an toàn room_locks & room_leaders (ưu tiên giữ bản ghi khu đích nếu trùng phòng)
  FOREACH v_tbl IN ARRAY ARRAY['room_locks', 'room_leaders'] LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format(
        'DELETE FROM public.%I s
         WHERE LOWER(TRIM(COALESCE(s.ktx, ''''))) = LOWER($2)
           AND EXISTS (
             SELECT 1 FROM public.%I t
             WHERE t.room_key = public._rewrite_ktx_room_key(s.room_key, $1)
               AND t.room_key <> s.room_key
           )',
        v_tbl, v_tbl
      ) USING v_tgt, v_src;

      EXECUTE format(
        'UPDATE public.%I
         SET ktx = $1,
             room_key = public._rewrite_ktx_room_key(room_key, $1)
         WHERE LOWER(TRIM(COALESCE(ktx, ''''))) = LOWER($2)',
        v_tbl
      ) USING v_tgt, v_src;
      GET DIAGNOSTICS v_rc = ROW_COUNT;
      IF v_rc > 0 THEN
        v_counts := v_counts || jsonb_build_object(v_tbl, v_rc);
        v_total := v_total + v_rc;
      END IF;
    END IF;
  END LOOP;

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
        WHEN unique_violation THEN NULL;
      END;
    END IF;
  END LOOP;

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

  IF to_regclass('public.profiles') IS NOT NULL THEN
    FOR v_prof IN
      SELECT id, assigned_blocks
      FROM public.profiles
      WHERE assigned_blocks IS NOT NULL AND array_length(assigned_blocks, 1) > 0
    LOOP
      v_new_blocks := '{}';
      v_prof_changed := FALSE;
      FOREACH v_blk IN ARRAY v_prof.assigned_blocks LOOP
        IF position('||' IN COALESCE(v_blk, '')) > 0 THEN
          v_blk_prefix := TRIM(split_part(v_blk, '||', 1));
          v_blk_rest := substring(v_blk FROM position('||' IN v_blk) + 2);
          IF LOWER(v_blk_prefix) = LOWER(v_src) THEN
            v_new_blocks := array_append(v_new_blocks, v_tgt || '||' || v_blk_rest);
            v_prof_changed := TRUE;
          ELSE
            v_new_blocks := array_append(v_new_blocks, v_blk);
          END IF;
        ELSIF position(' - ' IN COALESCE(v_blk, '')) > 0 THEN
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

  IF to_regclass('public.user_hub_preferences') IS NOT NULL THEN
    UPDATE public.user_hub_preferences
    SET
      primary_zone = CASE WHEN LOWER(TRIM(primary_zone)) = LOWER(v_src) THEN v_tgt ELSE primary_zone END,
      last_zone = CASE WHEN LOWER(TRIM(last_zone)) = LOWER(v_src) THEN v_tgt ELSE last_zone END,
      hidden = ARRAY(SELECT DISTINCT x FROM unnest(hidden) AS x WHERE LOWER(TRIM(x)) <> LOWER(v_src)),
      pinned = ARRAY(SELECT DISTINCT x FROM unnest(pinned) AS x WHERE LOWER(TRIM(x)) <> LOWER(v_src)),
      zone_order = ARRAY(SELECT x FROM unnest(zone_order) AS x WHERE LOWER(TRIM(x)) <> LOWER(v_src)),
      updated_at = NOW();
  END IF;

  DELETE FROM public.ktx_zones WHERE LOWER(TRIM(name)) = LOWER(v_src);

  IF to_regclass('public.ktx_zone_events') IS NOT NULL THEN
    INSERT INTO public.ktx_zone_events (zone_id, zone_name, action, reason, rooms, capacity, actor_id, actor_name, changed_at)
    VALUES (
      v_tgt_id,
      v_tgt,
      'merge',
      'Gộp khu "' || v_src || '" vào "' || v_tgt || '" (' || v_total || ' bản ghi)',
      COALESCE((v_counts->>'facilities')::INTEGER, 0),
      0,
      auth.uid(),
      v_actor_name,
      NOW()
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'source_name', v_src,
    'target_name', v_tgt,
    'counts', v_counts,
    'total_updated', v_total
  );
END;
$$;

-- 9. RPC Xóa an toàn Khu KTX (kiểm tra đủ đơn treo, giường occupied, hub_default, khu cuối & ghi nhật ký)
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
  v_render_profile TEXT;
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

  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    SELECT id, render_profile, status, COALESCE(hub_default, FALSE)
      INTO v_zone_id, v_render_profile, v_zone_status, v_hub_default
    FROM public.ktx_zones
    WHERE LOWER(TRIM(name)) = LOWER(v_target)
    LIMIT 1;
  END IF;

  IF v_render_profile = 'vincons_bespoke'
     OR LOWER(v_target) LIKE '%phước vĩnh tây%'
     OR LOWER(v_target) LIKE '%phuoc vinh tay%' THEN
    RAISE EXCEPTION 'Không thể xóa khu KTX trung tâm chuẩn Vincons. Hãy chuyển trạng thái sang Lưu trữ nếu ngừng vận hành.';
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
    DELETE FROM public.ktx_zones WHERE LOWER(TRIM(name)) = LOWER(v_target);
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

GRANT EXECUTE ON FUNCTION public.rename_ktx_zone_atomic(TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.merge_ktx_zones_atomic(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_empty_ktx_zone_atomic(TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
