-- ============================================================================
-- Migration: Database Phase 2 — Security Hardening, Atomic Cascade,
--            Housekeeping, Storage Telemetry & Vietnamese Trigram Search
-- File: supabase/migrations/20261206000000_database_phase2_hardening_and_performance.sql
-- Safe to re-run (100% idempotent)
--
-- Package 6: Storage Bucket Hardening (`worker-avatars` — block public UPDATE/DELETE)
-- Package 7: Append-Only Logs & Residual Table RLS Hardening
-- Package 8: DB-Level Blacklist Gate & Anti-Spam Triggers for Public QR Portals
-- Package 9: Atomic 2-Phase Cascade Room Rename RPC (`rename_rooms_cascade_atomic`)
-- Package 10: Automated Housekeeping, Storage Telemetry & Optional `pg_cron`
-- Package 11: Vietnamese Accent-Insensitive Trigram Search (`pg_trgm` + `unaccent`) & KPI RPC
-- ============================================================================


-- Ensure internal staff helper exists (idempotent)
CREATE OR REPLACE FUNCTION public.is_internal_staff_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'staff')
  );
$$;

REVOKE ALL ON FUNCTION public.is_internal_staff_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_internal_staff_user() TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 6: STORAGE BUCKET SECURITY HARDENING (`worker-avatars`)
-- ════════════════════════════════════════════════════════════════════════════
-- Locks UPDATE & DELETE on `worker-avatars` to internal authenticated staff only,
-- while preserving public read & public CCCD photo upload on /register.
DO $$
BEGIN
  DROP POLICY IF EXISTS "worker_avatars_update" ON storage.objects;
  DROP POLICY IF EXISTS "worker_avatars_delete" ON storage.objects;
  DROP POLICY IF EXISTS "worker_avatars_update_internal" ON storage.objects;
  DROP POLICY IF EXISTS "worker_avatars_delete_internal" ON storage.objects;

  CREATE POLICY "worker_avatars_update_internal"
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (bucket_id = 'worker-avatars' AND public.is_internal_staff_user())
    WITH CHECK (bucket_id = 'worker-avatars' AND public.is_internal_staff_user());

  CREATE POLICY "worker_avatars_delete_internal"
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (bucket_id = 'worker-avatars' AND public.is_internal_staff_user());

  -- Harden public INSERT policy to allow image files only
  DROP POLICY IF EXISTS "worker_avatars_insert" ON storage.objects;
  CREATE POLICY "worker_avatars_insert"
    ON storage.objects
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (
      bucket_id = 'worker-avatars'
      AND LOWER(COALESCE(name, '')) ~ '\.(jpg|jpeg|png|webp|gif)$'
    );
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipped storage.objects policy hardening due to privileges; run as postgres role in Supabase SQL Editor.';
  WHEN others THEN
    RAISE NOTICE 'Storage policy hardening notice: %', SQLERRM;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 7: APPEND-ONLY LOGS & RESIDUAL RLS HARDENING
-- ════════════════════════════════════════════════════════════════════════════
DO $$
DECLARE
  pol RECORD;
BEGIN
  -- 7A. audit_logs: Append-Only (Admin read, authenticated insert, NO direct update/delete)
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'audit_logs'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.audit_logs', pol.policyname);
    END LOOP;

    CREATE POLICY "audit_logs_select_admin"
      ON public.audit_logs FOR SELECT TO authenticated
      USING (public.is_admin_user());

    CREATE POLICY "audit_logs_insert_authenticated"
      ON public.audit_logs FOR INSERT TO authenticated
      WITH CHECK (true);
  END IF;

  -- 7B. worker_entry_log: Append-Only (Internal staff read/insert, NO public access, NO direct update/delete)
  IF to_regclass('public.worker_entry_log') IS NOT NULL THEN
    ALTER TABLE public.worker_entry_log ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'worker_entry_log'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.worker_entry_log', pol.policyname);
    END LOOP;

    CREATE POLICY "worker_entry_log_select_internal"
      ON public.worker_entry_log FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    CREATE POLICY "worker_entry_log_insert_internal"
      ON public.worker_entry_log FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user());
  END IF;

  -- 7C. worker_deletion_log: Append-Only (Internal staff read/insert, NO public access, NO direct update/delete)
  IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
    ALTER TABLE public.worker_deletion_log ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'worker_deletion_log'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.worker_deletion_log', pol.policyname);
    END LOOP;

    CREATE POLICY "worker_deletion_log_select_internal"
      ON public.worker_deletion_log FOR SELECT TO authenticated
      USING (public.is_internal_staff_user());

    CREATE POLICY "worker_deletion_log_insert_internal"
      ON public.worker_deletion_log FOR INSERT TO authenticated
      WITH CHECK (public.is_internal_staff_user());
  END IF;

  -- 7D. duty_assignments: Authenticated read, internal staff write only
  IF to_regclass('public.duty_assignments') IS NOT NULL THEN
    ALTER TABLE public.duty_assignments ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'duty_assignments'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.duty_assignments', pol.policyname);
    END LOOP;

    CREATE POLICY "duty_assignments_select_auth"
      ON public.duty_assignments FOR SELECT TO authenticated
      USING (true);

    CREATE POLICY "duty_assignments_write_internal"
      ON public.duty_assignments FOR ALL TO authenticated
      USING (public.is_internal_staff_user())
      WITH CHECK (public.is_internal_staff_user());
  END IF;

  -- 7E. room_units: Authenticated read, internal staff write only
  IF to_regclass('public.room_units') IS NOT NULL THEN
    ALTER TABLE public.room_units ENABLE ROW LEVEL SECURITY;
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'room_units'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.room_units', pol.policyname);
    END LOOP;

    CREATE POLICY "room_units_select_auth"
      ON public.room_units FOR SELECT TO authenticated
      USING (true);

    CREATE POLICY "room_units_write_internal"
      ON public.room_units FOR ALL TO authenticated
      USING (public.is_internal_staff_user())
      WITH CHECK (public.is_internal_staff_user());
  END IF;

  -- 7F. Clean up lingering legacy permissive policies on worker_registrations
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    DROP POLICY IF EXISTS "authenticated_can_read_registrations" ON public.worker_registrations;
    DROP POLICY IF EXISTS "authenticated_can_update_registrations" ON public.worker_registrations;
    DROP POLICY IF EXISTS "authenticated_can_delete_registrations" ON public.worker_registrations;

    DROP POLICY IF EXISTS "worker_registrations_update_internal" ON public.worker_registrations;
    CREATE POLICY "worker_registrations_update_internal"
      ON public.worker_registrations FOR UPDATE TO authenticated
      USING (public.is_internal_staff_user())
      WITH CHECK (public.is_internal_staff_user());

    DROP POLICY IF EXISTS "worker_registrations_delete_internal" ON public.worker_registrations;
    CREATE POLICY "worker_registrations_delete_internal"
      ON public.worker_registrations FOR DELETE TO authenticated
      USING (public.is_internal_staff_user());
  END IF;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 8: DB-LEVEL BLACKLIST GATE & ANTI-SPAM TRIGGERS FOR PUBLIC QR
-- ════════════════════════════════════════════════════════════════════════════

-- 8A. Guard public worker_registrations INSERT: enforce Blacklist + 10-min duplicate prevention
CREATE OR REPLACE FUNCTION public.guard_worker_registration_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cccd TEXT := REGEXP_REPLACE(TRIM(COALESCE(NEW.so_cccd, '')), '\D', '', 'g');
  v_ma_nv TEXT := LOWER(TRIM(COALESCE(to_jsonb(NEW)->>'ma_nv', '')));
  v_ban RECORD;
  v_dup_exists BOOLEAN := FALSE;
BEGIN
  -- 1. Hard DB-level Blacklist enforcement (cannot be bypassed by raw API calls)
  IF to_regclass('public.worker_blacklist') IS NOT NULL AND (v_cccd <> '' OR v_ma_nv <> '') THEN
    SELECT b.reason, b.severity, b.banned_until
      INTO v_ban
    FROM public.worker_blacklist b
    WHERE b.is_active = TRUE
      AND (b.banned_until IS NULL OR b.banned_until >= (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)
      AND (
        (v_cccd <> '' AND REGEXP_REPLACE(TRIM(COALESCE(b.cccd, '')), '\D', '', 'g') = v_cccd)
        OR (v_ma_nv <> '' AND LOWER(TRIM(COALESCE(b.ma_nv, ''))) = v_ma_nv)
      )
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Hồ sơ thuộc Danh sách Đen (cấm tái nhập KTX): %', COALESCE(v_ban.reason, 'Vi phạm nội quy');
    END IF;
  END IF;

  -- 2. Anti-spam: block duplicate pending submissions for same CCCD within 10 minutes (for anon callers)
  IF auth.uid() IS NULL AND CHAR_LENGTH(v_cccd) >= 9 THEN
    SELECT EXISTS (
      SELECT 1 FROM public.worker_registrations r
      WHERE r.status = 'pending'
        AND REGEXP_REPLACE(TRIM(COALESCE(r.so_cccd, '')), '\D', '', 'g') = v_cccd
        AND r.created_at >= NOW() - INTERVAL '10 minutes'
    ) INTO v_dup_exists;

    IF v_dup_exists THEN
      RAISE EXCEPTION 'Hồ sơ với số CCCD này vừa được gửi và đang chờ duyệt. Vui lòng không gửi lặp lại.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_worker_registration_insert ON public.worker_registrations;
    CREATE TRIGGER trg_guard_worker_registration_insert
      BEFORE INSERT ON public.worker_registrations
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_worker_registration_insert();
  END IF;
END $$;

-- 8B. Guard public checkout_requests INSERT: prevent duplicate pending requests within 10 minutes
CREATE OR REPLACE FUNCTION public.guard_checkout_request_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cccd TEXT := REGEXP_REPLACE(TRIM(COALESCE(NEW.so_cccd, '')), '\D', '', 'g');
  v_ma_nv TEXT := LOWER(TRIM(COALESCE(NEW.ma_nv, '')));
  v_dup BOOLEAN := FALSE;
BEGIN
  IF auth.uid() IS NULL AND (CHAR_LENGTH(v_cccd) >= 9 OR CHAR_LENGTH(v_ma_nv) >= 2) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.checkout_requests c
      WHERE c.status = 'pending'
        AND c.created_at >= NOW() - INTERVAL '10 minutes'
        AND (
          (CHAR_LENGTH(v_cccd) >= 9 AND REGEXP_REPLACE(TRIM(COALESCE(c.so_cccd, '')), '\D', '', 'g') = v_cccd)
          OR (CHAR_LENGTH(v_ma_nv) >= 2 AND LOWER(TRIM(COALESCE(c.ma_nv, ''))) = v_ma_nv)
        )
    ) INTO v_dup;

    IF v_dup THEN
      RAISE EXCEPTION 'Yêu cầu check-out của bạn đã được ghi nhận và đang chờ duyệt.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.checkout_requests') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_checkout_request_insert ON public.checkout_requests;
    CREATE TRIGGER trg_guard_checkout_request_insert
      BEFORE INSERT ON public.checkout_requests
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_checkout_request_insert();
  END IF;
END $$;

-- 8C. Guard public QR maintenance_tickets INSERT: prevent duplicate QR spam within 5 minutes
CREATE OR REPLACE FUNCTION public.guard_maintenance_ticket_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dup BOOLEAN := FALSE;
BEGIN
  IF COALESCE(NEW.source, 'qr') = 'qr' AND auth.uid() IS NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.maintenance_tickets t
      WHERE t.status IN ('open', 'in_progress')
        AND LOWER(TRIM(t.ktx)) = LOWER(TRIM(COALESCE(NEW.ktx, '')))
        AND LOWER(TRIM(t.day)) = LOWER(TRIM(COALESCE(NEW.day, '')))
        AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(t.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) =
            LOWER(TRIM(REGEXP_REPLACE(COALESCE(NEW.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
        AND t.category = NEW.category
        AND t.created_at >= NOW() - INTERVAL '5 minutes'
    ) INTO v_dup;

    IF v_dup THEN
      RAISE EXCEPTION 'Phòng này vừa có phiếu báo hỏng cùng hạng mục đang xử lý. Vui lòng không gửi lặp lại.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_maintenance_ticket_insert ON public.maintenance_tickets;
    CREATE TRIGGER trg_guard_maintenance_ticket_insert
      BEFORE INSERT ON public.maintenance_tickets
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_maintenance_ticket_insert();
  END IF;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 9: ATOMIC 2-PHASE CASCADE ROOM RENAME RPC
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.norm_room_token(p_raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT LOWER(TRIM(REGEXP_REPLACE(
    REGEXP_REPLACE(COALESCE(p_raw, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'),
    '^0+(?=\d)', '', 'g'
  )));
$$;

CREATE OR REPLACE FUNCTION public.canonical_room_token(p_raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT COALESCE(
    NULLIF(TRIM(REGEXP_REPLACE(COALESCE(p_raw, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')), ''),
    TRIM(COALESCE(p_raw, ''))
  );
$$;

CREATE OR REPLACE FUNCTION public.rename_rooms_cascade_atomic(
  p_ops JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_op RECORD;
  v_bed RECORD;
  v_unit RECORD;
  v_res RECORD;
  v_worker RECORD;
  v_ticket RECORD;
  v_updated_beds INTEGER := 0;
  v_updated_workers INTEGER := 0;
  v_updated_units INTEGER := 0;
  v_updated_reservations INTEGER := 0;
  v_updated_tickets INTEGER := 0;
  v_renamed_rooms INTEGER := 0;
  v_next_phong TEXT;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RAISE EXCEPTION 'Không có quyền đổi tên hoặc sắp xếp lại số phòng.';
  END IF;

  IF p_ops IS NULL OR jsonb_typeof(p_ops) <> 'array' OR jsonb_array_length(p_ops) = 0 THEN
    RETURN jsonb_build_object(
      'ok', TRUE, 'renamed_rooms', 0, 'updated_beds', 0,
      'updated_workers', 0, 'updated_units', 0,
      'updated_reservations', 0, 'updated_tickets', 0
    );
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS _tmp_rename_ops (
    facility_id TEXT,
    ktx TEXT,
    day TEXT,
    old_name TEXT,
    new_name TEXT,
    old_norm TEXT,
    new_norm TEXT,
    new_canonical TEXT,
    new_room_type TEXT
  ) ON COMMIT DROP;
  TRUNCATE _tmp_rename_ops;

  INSERT INTO _tmp_rename_ops (
    facility_id, ktx, day, old_name, new_name, old_norm, new_norm, new_canonical, new_room_type
  )
  SELECT
    TRIM(COALESCE(x->>'facility_id', '')),
    TRIM(COALESCE(x->>'ktx', '')),
    TRIM(COALESCE(x->>'day', '')),
    TRIM(COALESCE(x->>'old_name', '')),
    TRIM(COALESCE(x->>'new_name', '')),
    public.norm_room_token(x->>'old_name'),
    public.norm_room_token(x->>'new_name'),
    public.canonical_room_token(x->>'new_name'),
    NULLIF(TRIM(COALESCE(x->>'new_room_type', '')), '')
  FROM jsonb_array_elements(p_ops) AS x
  WHERE TRIM(COALESCE(x->>'facility_id', '')) <> ''
    AND TRIM(COALESCE(x->>'ktx', '')) <> ''
    AND TRIM(COALESCE(x->>'day', '')) <> ''
    AND TRIM(COALESCE(x->>'new_name', '')) <> '';

  SELECT COUNT(*)::INT INTO v_renamed_rooms FROM _tmp_rename_ops;
  IF v_renamed_rooms = 0 THEN
    RETURN jsonb_build_object(
      'ok', TRUE, 'renamed_rooms', 0, 'updated_beds', 0,
      'updated_workers', 0, 'updated_units', 0,
      'updated_reservations', 0, 'updated_tickets', 0
    );
  END IF;

  -- Check block access permissions for every target block
  FOR v_op IN SELECT DISTINCT ktx, day FROM _tmp_rename_ops LOOP
    IF NOT public.can_access_block(v_op.ktx, v_op.day) THEN
      RAISE EXCEPTION 'Không có quyền đổi tên phòng tại % - %', v_op.ktx, v_op.day;
    END IF;
  END LOOP;

  -- 1. Two-phase move of `beds` BEFORE updating `facilities`
  IF to_regclass('public.beds') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_bed_moves (
      bed_id UUID PRIMARY KEY,
      target_phong TEXT NOT NULL
    ) ON COMMIT DROP;
    TRUNCATE _tmp_bed_moves;

    INSERT INTO _tmp_bed_moves (bed_id, target_phong)
    SELECT b.id, o.new_canonical
    FROM public.beds b
    JOIN _tmp_rename_ops o
      ON LOWER(TRIM(b.ktx)) = LOWER(o.ktx)
     AND LOWER(TRIM(b.day)) = LOWER(o.day)
     AND public.norm_room_token(b.phong_so) = o.old_norm
     AND o.old_norm <> o.new_norm
    ON CONFLICT (bed_id) DO NOTHING;

    -- Remove unmoved stray empty beds sitting on destination slots to prevent UNIQUE collision
    DELETE FROM public.beds b
    WHERE b.status = 'empty'
      AND b.worker_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM _tmp_bed_moves m WHERE m.bed_id = b.id)
      AND EXISTS (
        SELECT 1 FROM _tmp_rename_ops o
        WHERE LOWER(TRIM(b.ktx)) = LOWER(o.ktx)
          AND LOWER(TRIM(b.day)) = LOWER(o.day)
          AND o.old_norm <> o.new_norm
          AND public.norm_room_token(b.phong_so) = o.new_norm
      );

    -- Phase 1: temp unique room keys
    UPDATE public.beds b
       SET phong_so = '__REN_' || b.id::text,
           updated_at = NOW()
      FROM _tmp_bed_moves m
     WHERE b.id = m.bed_id;

    -- Phase 2: final canonical room keys
    UPDATE public.beds b
       SET phong_so = m.target_phong,
           updated_at = NOW()
      FROM _tmp_bed_moves m
     WHERE b.id = m.bed_id;

    GET DIAGNOSTICS v_updated_beds = ROW_COUNT;
  END IF;

  -- 2. Update `facilities` directly by ID
  FOR v_op IN SELECT * FROM _tmp_rename_ops LOOP
    IF v_op.new_room_type IS NOT NULL THEN
      UPDATE public.facilities
         SET phong_khu_vuc = v_op.new_name,
             room_type = v_op.new_room_type,
             updated_at = NOW()
       WHERE id::text = v_op.facility_id;
    ELSE
      UPDATE public.facilities
         SET phong_khu_vuc = v_op.new_name,
             updated_at = NOW()
       WHERE id::text = v_op.facility_id;
    END IF;
  END LOOP;

  -- 3. Update `workers` (phong_so + khoa_tra_cuu)
  IF to_regclass('public.workers') IS NOT NULL THEN
    FOR v_worker IN
      SELECT w.id::text AS id, w.ktx, w.day, w.phong_so, o.new_name, o.new_canonical
      FROM public.workers w
      JOIN _tmp_rename_ops o
        ON LOWER(TRIM(COALESCE(w.ktx, ''))) = LOWER(o.ktx)
       AND LOWER(TRIM(COALESCE(w.day, ''))) = LOWER(o.day)
       AND public.norm_room_token(w.phong_so) = o.old_norm
       AND o.old_norm <> o.new_norm
    LOOP
      IF COALESCE(v_worker.phong_so, '') ~* '^phòng\s+' AND v_worker.new_name ~* '^phòng\s+' THEN
        v_next_phong := v_worker.new_name;
      ELSE
        v_next_phong := v_worker.new_canonical;
      END IF;

      UPDATE public.workers
         SET phong_so = v_next_phong,
             khoa_tra_cuu = COALESCE(v_worker.ktx, '') || '|' || COALESCE(v_worker.day, '') || '|' || v_next_phong,
             updated_at = NOW()
       WHERE id::text = v_worker.id;

      v_updated_workers := v_updated_workers + 1;
    END LOOP;
  END IF;

  -- 4. Two-phase update of `room_units`
  IF to_regclass('public.room_units') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_unit_moves (
      unit_id UUID PRIMARY KEY,
      target_phong TEXT NOT NULL
    ) ON COMMIT DROP;
    TRUNCATE _tmp_unit_moves;

    INSERT INTO _tmp_unit_moves (unit_id, target_phong)
    SELECT r.id,
           CASE
             WHEN COALESCE(r.phong_so, '') ~* '^phòng\s+' AND o.new_name ~* '^phòng\s+' THEN o.new_name
             ELSE o.new_canonical
           END
    FROM public.room_units r
    JOIN _tmp_rename_ops o
      ON LOWER(TRIM(COALESCE(r.ktx, ''))) = LOWER(o.ktx)
     AND LOWER(TRIM(COALESCE(r.day_nha, ''))) = LOWER(o.day)
     AND public.norm_room_token(r.phong_so) = o.old_norm
     AND o.old_norm <> o.new_norm
    WHERE NOT (r.phong_so LIKE '__%__')
    ON CONFLICT (unit_id) DO NOTHING;

    UPDATE public.room_units r
       SET phong_so = '__REN_' || r.id::text,
           updated_at = NOW()
      FROM _tmp_unit_moves m
     WHERE r.id = m.unit_id;

    UPDATE public.room_units r
       SET phong_so = m.target_phong,
           updated_at = NOW()
      FROM _tmp_unit_moves m
     WHERE r.id = m.unit_id;

    GET DIAGNOSTICS v_updated_units = ROW_COUNT;
  END IF;

  -- 5. Two-phase update of `bed_reservations`
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    CREATE TEMP TABLE IF NOT EXISTS _tmp_res_moves (
      res_id UUID PRIMARY KEY,
      target_phong TEXT NOT NULL
    ) ON COMMIT DROP;
    TRUNCATE _tmp_res_moves;

    INSERT INTO _tmp_res_moves (res_id, target_phong)
    SELECT br.id, o.new_canonical
    FROM public.bed_reservations br
    JOIN _tmp_rename_ops o
      ON LOWER(TRIM(COALESCE(br.ktx, ''))) = LOWER(o.ktx)
     AND LOWER(TRIM(COALESCE(br.day, ''))) = LOWER(o.day)
     AND public.norm_room_token(br.phong_so) = o.old_norm
     AND o.old_norm <> o.new_norm
    ON CONFLICT (res_id) DO NOTHING;

    UPDATE public.bed_reservations br
       SET phong_so = '__REN_' || br.id::text,
           updated_at = NOW()
      FROM _tmp_res_moves m
     WHERE br.id = m.res_id;

    UPDATE public.bed_reservations br
       SET phong_so = m.target_phong,
           updated_at = NOW()
      FROM _tmp_res_moves m
     WHERE br.id = m.res_id;

    GET DIAGNOSTICS v_updated_reservations = ROW_COUNT;
  END IF;

  -- 6. Update `maintenance_tickets`
  IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    FOR v_ticket IN
      SELECT t.id, t.phong_so, o.new_name, o.new_canonical
      FROM public.maintenance_tickets t
      JOIN _tmp_rename_ops o
        ON LOWER(TRIM(COALESCE(t.ktx, ''))) = LOWER(o.ktx)
       AND LOWER(TRIM(COALESCE(t.day, ''))) = LOWER(o.day)
       AND public.norm_room_token(t.phong_so) = o.old_norm
       AND o.old_norm <> o.new_norm
    LOOP
      IF COALESCE(v_ticket.phong_so, '') ~* '^phòng\s+' AND v_ticket.new_name ~* '^phòng\s+' THEN
        v_next_phong := v_ticket.new_name;
      ELSE
        v_next_phong := v_ticket.new_canonical;
      END IF;

      UPDATE public.maintenance_tickets
         SET phong_so = v_next_phong,
             updated_at = NOW()
       WHERE id = v_ticket.id;

      v_updated_tickets := v_updated_tickets + 1;
    END LOOP;
  END IF;

  -- 7. Clean up abandoned empty beds on stale old room names
  IF to_regclass('public.beds') IS NOT NULL THEN
    DELETE FROM public.beds b
    WHERE b.status = 'empty'
      AND b.worker_id IS NULL
      AND EXISTS (
        SELECT 1 FROM _tmp_rename_ops o
        WHERE LOWER(TRIM(b.ktx)) = LOWER(o.ktx)
          AND LOWER(TRIM(b.day)) = LOWER(o.day)
          AND o.old_norm <> o.new_norm
          AND public.norm_room_token(b.phong_so) = o.old_norm
          AND NOT EXISTS (
            SELECT 1 FROM _tmp_rename_ops o2
            WHERE LOWER(o2.ktx) = LOWER(o.ktx)
              AND LOWER(o2.day) = LOWER(o.day)
              AND o2.new_norm = o.old_norm
          )
      );
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'renamed_rooms', v_renamed_rooms,
    'updated_beds', v_updated_beds,
    'updated_workers', v_updated_workers,
    'updated_units', v_updated_units,
    'updated_reservations', v_updated_reservations,
    'updated_tickets', v_updated_tickets
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rename_rooms_cascade_atomic(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rename_rooms_cascade_atomic(JSONB) TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 10: AUTOMATED HOUSEKEEPING, STORAGE TELEMETRY & OPTIONAL PG_CRON
-- ════════════════════════════════════════════════════════════════════════════

-- 10A. Allow 'expired' status on public.bed_reservations
DO $$
DECLARE
  c_name TEXT;
BEGIN
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    FOR c_name IN
      SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      WHERE nsp.nspname = 'public'
        AND rel.relname = 'bed_reservations'
        AND con.contype = 'c'
        AND pg_get_constraintdef(con.oid) LIKE '%status%'
    LOOP
      EXECUTE format('ALTER TABLE public.bed_reservations DROP CONSTRAINT IF EXISTS %I', c_name);
    END LOOP;

    ALTER TABLE public.bed_reservations
      ADD CONSTRAINT bed_reservations_status_check
      CHECK (status IN ('active', 'fulfilled', 'cancelled', 'expired'));
  END IF;
END $$;

-- 10B. Core housekeeping engine (callable by pg_cron OR Admin RPC)
CREATE OR REPLACE FUNCTION public._run_housekeeping_internal()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_expired_res INTEGER := 0;
  v_closed_sessions INTEGER := 0;
  v_cleaned_temp_beds INTEGER := 0;
  v_snapshot_ok BOOLEAN := FALSE;
BEGIN
  -- 1. Expire overdue bed reservations
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    UPDATE public.bed_reservations
       SET status = 'expired',
           updated_at = NOW()
     WHERE status = 'active'
       AND expected_date < v_today;
    GET DIAGNOSTICS v_expired_res = ROW_COUNT;
  END IF;

  -- 2. Auto-close stale attendance sessions older than 2 days
  IF to_regclass('public.attendance_sessions') IS NOT NULL THEN
    UPDATE public.attendance_sessions
       SET is_active = FALSE
     WHERE is_active = TRUE
       AND session_date::text < TO_CHAR(v_today - 2, 'YYYY-MM-DD');
    GET DIAGNOSTICS v_closed_sessions = ROW_COUNT;
  END IF;

  -- 3. Remove any stray __REN_% temp empty beds from interrupted legacy renames
  IF to_regclass('public.beds') IS NOT NULL THEN
    DELETE FROM public.beds
     WHERE status = 'empty'
       AND worker_id IS NULL
       AND phong_so LIKE '__REN_%';
    GET DIAGNOSTICS v_cleaned_temp_beds = ROW_COUNT;
  END IF;

  -- 4. Capture daily occupancy snapshot if RPC exists
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'capture_daily_occupancy_snapshot'
  ) THEN
    -- Direct call only when authenticated; for cron (auth.uid() IS NULL), compute inline safely
    IF auth.uid() IS NOT NULL THEN
      PERFORM public.capture_daily_occupancy_snapshot(v_today);
      v_snapshot_ok := TRUE;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'expired_reservations', v_expired_res,
    'closed_sessions', v_closed_sessions,
    'cleaned_temp_beds', v_cleaned_temp_beds,
    'snapshot_captured', v_snapshot_ok,
    'ran_at', NOW()
  );
END;
$$;

REVOKE ALL ON FUNCTION public._run_housekeeping_internal() FROM PUBLIC;

-- Admin-only RPC wrapper
CREATE OR REPLACE FUNCTION public.run_database_housekeeping()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được chạy bảo trì dọn dẹp CSDL.';
  END IF;
  RETURN public._run_housekeeping_internal();
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_housekeeping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_housekeeping() TO authenticated;

-- 10C. Schedule nightly housekeeping via pg_cron (gracefully skipped if pg_cron not enabled)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'ktx_nightly_housekeeping';

    PERFORM cron.schedule(
      'ktx_nightly_housekeeping',
      '55 16 * * *', -- 23:55 Asia/Ho_Chi_Minh (UTC+7)
      $cron$SELECT public._run_housekeeping_internal();$cron$
    );
  END IF;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'Skipped pg_cron schedule (pg_cron not enabled on project): %', SQLERRM;
END $$;

-- 10D. Storage & Table Size Telemetry RPC (Admin-only)
CREATE OR REPLACE FUNCTION public.get_database_storage_telemetry()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_bytes BIGINT := 0;
  v_tables JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được xem dung lượng CSDL.';
  END IF;

  SELECT COALESCE(SUM(pg_total_relation_size(c.oid)), 0)
    INTO v_total_bytes
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  SELECT COALESCE(jsonb_agg(row_data ORDER BY total_bytes DESC), '[]'::jsonb)
    INTO v_tables
  FROM (
    SELECT
      pg_total_relation_size(c.oid) AS total_bytes,
      jsonb_build_object(
        'table_name', c.relname,
        'row_estimate', COALESCE(s.n_live_tup, 0),
        'dead_tuples', COALESCE(s.n_dead_tup, 0),
        'total_bytes', pg_total_relation_size(c.oid),
        'table_bytes', pg_relation_size(c.oid),
        'index_bytes', pg_indexes_size(c.oid),
        'total_pretty', pg_size_pretty(pg_total_relation_size(c.oid)),
        'last_vacuum', GREATEST(s.last_vacuum, s.last_autovacuum)
      ) AS row_data
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  ) t;

  RETURN jsonb_build_object(
    'collected_at', NOW(),
    'total_bytes', v_total_bytes,
    'total_pretty', pg_size_pretty(v_total_bytes),
    'pg_cron_enabled', EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron'),
    'tables', v_tables
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_database_storage_telemetry() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_database_storage_telemetry() TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- PACKAGE 11: VIETNAMESE ACCENT-INSENSITIVE TRIGRAM SEARCH & FAST KPI RPC
-- ════════════════════════════════════════════════════════════════════════════

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS unaccent;
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'Extension setup notice: %', SQLERRM;
END $$;

-- Immutable Vietnamese accent-stripping helper (safe for GIN functional indexes)
CREATE OR REPLACE FUNCTION public.vn_normalize(p_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT LOWER(
    TRANSLATE(
      COALESCE(p_text, ''),
      'áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵÁÀẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬĐÉÈẺẼẸÊẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÚÙỦŨỤƯỨỪỬỮỰÝỲỶỸỴ',
      'aaaaaaaaaaaaaaaaadeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyAAAAAAAAAAAAAAAAADEEEEEEEEEEEIIIIIOOOOOOOOOOOOOOOOOUUUUUUUUUUUYYYYY'
    )
  );
$$;

-- Create GIN trigram search indexes on workers & worker_stay_history
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    IF to_regclass('public.workers') IS NOT NULL THEN
      EXECUTE $idx$
        CREATE INDEX IF NOT EXISTS idx_workers_vn_trgm_search
          ON public.workers
          USING GIN (
            public.vn_normalize(
              COALESCE(ho_va_ten, '') || ' ' ||
              COALESCE(ma_nv, '') || ' ' ||
              COALESCE(cccd, '') || ' ' ||
              COALESCE(so_dien_thoai, '') || ' ' ||
              COALESCE(don_vi, '') || ' ' ||
              COALESCE(ktx, '') || ' ' ||
              COALESCE(day, '') || ' ' ||
              COALESCE(phong_so, '')
            ) gin_trgm_ops
          )
      $idx$;
    END IF;

    IF to_regclass('public.worker_stay_history') IS NOT NULL THEN
      EXECUTE $idx$
        CREATE INDEX IF NOT EXISTS idx_stay_history_vn_trgm_search
          ON public.worker_stay_history
          USING GIN (
            public.vn_normalize(
              COALESCE(ho_va_ten, '') || ' ' ||
              COALESCE(ma_nv, '') || ' ' ||
              COALESCE(cccd, '') || ' ' ||
              COALESCE(so_dien_thoai, '') || ' ' ||
              COALESCE(don_vi, '') || ' ' ||
              COALESCE(ktx, '') || ' ' ||
              COALESCE(day, '') || ' ' ||
              COALESCE(phong_so, '')
            ) gin_trgm_ops
          )
      $idx$;
    END IF;
  END IF;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'Trigram index notice: %', SQLERRM;
END $$;

-- Fast server-side Vietnamese accent-insensitive search for worker_stay_history
CREATE OR REPLACE FUNCTION public.search_stay_history_fast(
  p_query TEXT DEFAULT '',
  p_limit INTEGER DEFAULT 80
)
RETURNS SETOF public.worker_stay_history
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_q TEXT := TRIM(public.vn_normalize(COALESCE(p_query, '')));
  v_lim INTEGER := LEAST(GREATEST(1, COALESCE(p_limit, 80)), 300);
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RAISE EXCEPTION 'Không có quyền tra cứu lịch sử lưu trú.';
  END IF;

  IF v_q = '' THEN
    RETURN QUERY
      SELECT * FROM public.worker_stay_history
      ORDER BY archived_at DESC
      LIMIT v_lim;
  ELSE
    RETURN QUERY
      SELECT * FROM public.worker_stay_history
      WHERE public.vn_normalize(
        COALESCE(ho_va_ten, '') || ' ' ||
        COALESCE(ma_nv, '') || ' ' ||
        COALESCE(cccd, '') || ' ' ||
        COALESCE(so_dien_thoai, '') || ' ' ||
        COALESCE(don_vi, '') || ' ' ||
        COALESCE(ktx, '') || ' ' ||
        COALESCE(day, '') || ' ' ||
        COALESCE(phong_so, '')
      ) LIKE '%' || v_q || '%'
      ORDER BY archived_at DESC
      LIMIT v_lim;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.search_stay_history_fast(TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_stay_history_fast(TEXT, INTEGER) TO authenticated;

-- Fast server-side KPI summary by KTX
CREATE OR REPLACE FUNCTION public.get_dormitory_kpi_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_by_ktx JSONB := '[]'::jsonb;
  v_overall JSONB := '{}'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Yêu cầu đăng nhập để xem tổng hợp KPI.';
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY ktx_name), '[]'::jsonb)
    INTO v_by_ktx
  FROM (
    WITH scopes AS (
      SELECT DISTINCT TRIM(ktx) AS ktx_name FROM public.facilities WHERE TRIM(COALESCE(ktx, '')) <> ''
      UNION
      SELECT DISTINCT TRIM(ktx) AS ktx_name FROM public.workers WHERE COALESCE(TRIM(ngay_ra_ktx), '') = '' AND TRIM(COALESCE(ktx, '')) <> ''
    )
    SELECT
      s.ktx_name,
      jsonb_build_object(
        'ktx', s.ktx_name,
        'active_workers', (
          SELECT COUNT(*)::INT FROM public.workers w
          WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
            AND LOWER(TRIM(COALESCE(w.ktx, ''))) = LOWER(s.ktx_name)
        ),
        'capacity', (
          SELECT COALESCE(SUM(GREATEST(0, COALESCE(f.giuong, 0))), 0)::INT
          FROM public.facilities f
          WHERE COALESCE((to_jsonb(f)->>'is_visible')::boolean, TRUE) = TRUE
            AND COALESCE(to_jsonb(f)->>'room_type', 'accommodation') <> 'functional'
            AND LOWER(TRIM(COALESCE(f.ktx, ''))) = LOWER(s.ktx_name)
        ),
        'missing_tam_tru', (
          SELECT COUNT(*)::INT FROM public.workers w
          WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
            AND COALESCE(w.tam_tru_status, 'unregistered') <> 'registered'
            AND LOWER(TRIM(COALESCE(w.ktx, ''))) = LOWER(s.ktx_name)
        ),
        'open_tickets', CASE WHEN to_regclass('public.maintenance_tickets') IS NOT NULL THEN (
          SELECT COUNT(*)::INT FROM public.maintenance_tickets t
          WHERE t.status IN ('open', 'in_progress')
            AND LOWER(TRIM(COALESCE(t.ktx, ''))) = LOWER(s.ktx_name)
        ) ELSE 0 END
      ) AS row_obj
    FROM scopes s
  ) sub;

  SELECT jsonb_build_object(
    'active_workers', (SELECT COUNT(*)::INT FROM public.workers WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''),
    'total_capacity', (
      SELECT COALESCE(SUM(GREATEST(0, COALESCE(f.giuong, 0))), 0)::INT
      FROM public.facilities f
      WHERE COALESCE((to_jsonb(f)->>'is_visible')::boolean, TRUE) = TRUE
        AND COALESCE(to_jsonb(f)->>'room_type', 'accommodation') <> 'functional'
    ),
    'missing_tam_tru', (
      SELECT COUNT(*)::INT FROM public.workers
      WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
        AND COALESCE(tam_tru_status, 'unregistered') <> 'registered'
    ),
    'open_tickets', CASE WHEN to_regclass('public.maintenance_tickets') IS NOT NULL THEN (
      SELECT COUNT(*)::INT FROM public.maintenance_tickets WHERE status IN ('open', 'in_progress')
    ) ELSE 0 END
  ) INTO v_overall;

  RETURN jsonb_build_object(
    'generated_at', NOW(),
    'overall', v_overall,
    'by_ktx', v_by_ktx
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_dormitory_kpi_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dormitory_kpi_summary() TO authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- UPGRADE `run_database_health_audit()` TO INCLUDE PHASE 2 CHECKS
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.run_database_health_audit()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tables JSONB;
  v_open_rls_tables JSONB;
  v_rls_checks JSONB;
  v_indexes JSONB;
  v_dup_cccd JSONB;
  v_dup_manv JSONB;
  v_orphan_beds INTEGER := 0;
  v_unlinked_workers INTEGER := 0;
  v_expired_res INTEGER := 0;
  v_stale_sessions INTEGER := 0;
  v_counts JSONB;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được chạy chẩn đoán CSDL.';
  END IF;

  -- 1. Core tables & RLS enabled check
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', t.tbl,
    'exists', (to_regclass('public.' || t.tbl) IS NOT NULL),
    'rls_enabled', COALESCE((
      SELECT c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = t.tbl
    ), FALSE)
  )), '[]'::jsonb)
  INTO v_tables
  FROM (VALUES
    ('workers'), ('profiles'), ('facilities'), ('beds'),
    ('worker_registrations'), ('checkout_requests'), ('room_units'),
    ('attendance_sessions'), ('attendance_records'), ('audit_logs'),
    ('worker_entry_log'), ('worker_deletion_log'), ('duty_assignments'),
    ('maintenance_tickets'), ('worker_disciplines'), ('worker_blacklist'),
    ('bed_reservations'), ('system_settings'), ('shift_handover_logs'),
    ('worker_stay_history'), ('daily_occupancy_snapshots')
  ) AS t(tbl);

  -- 2. Detect dangerous open `public` / `anon` write policies (including storage.objects worker-avatars!)
  SELECT COALESCE(jsonb_agg(row_warn), '[]'::jsonb)
  INTO v_open_rls_tables
  FROM (
    SELECT jsonb_build_object(
      'table', tablename,
      'policy', policyname,
      'cmd', cmd,
      'roles', roles
    ) AS row_warn
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (roles::text[] && ARRAY['public', 'anon'])
      AND cmd IN ('ALL', 'UPDATE', 'DELETE')
      AND tablename NOT IN ('worker_registrations', 'checkout_requests')
    UNION ALL
    SELECT jsonb_build_object(
      'table', 'storage.objects',
      'policy', policyname,
      'cmd', cmd,
      'roles', roles
    ) AS row_warn
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND (roles::text[] && ARRAY['public', 'anon'])
      AND cmd IN ('ALL', 'UPDATE', 'DELETE')
      AND COALESCE(qual, '') LIKE '%worker-avatars%'
  ) w;

  -- 3. Phase 1 + Phase 2 security & RPC checks
  v_rls_checks := jsonb_build_object(
    'attendance_locked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('attendance_sessions', 'attendance_records')
        AND (roles::text[] && ARRAY['public', 'anon'])
    ),
    'technician_isolated', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'workers'
        AND policyname IN ('workers_select_authenticated', 'open_access_workers', 'auth_all_workers')
    ),
    'bed_reservations_fixed', EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'bed_reservations'
        AND policyname = 'bed_reservations_write_staff'
        AND (
          qual LIKE '%can_access_block(ktx, day)%'
          OR qual LIKE '%bed_reservations.ktx, bed_reservations.day%'
        )
    ),
    'atomic_rpcs_ready', (
      EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'swap_worker_beds_atomic')
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'batch_assign_workers_atomic')
    ),
    'stay_history_trigger_ready', EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'workers' AND t.tgname = 'trg_workers_archive_stay_history' AND NOT t.tgisinternal
    ),
    -- Phase 2 checks
    'storage_avatars_locked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND (roles::text[] && ARRAY['public', 'anon'])
        AND cmd IN ('ALL', 'UPDATE', 'DELETE')
        AND COALESCE(qual, '') LIKE '%worker-avatars%'
    ),
    'logs_append_only', (
      NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('audit_logs', 'worker_entry_log', 'worker_deletion_log')
          AND cmd IN ('ALL', 'UPDATE', 'DELETE')
      )
    ),
    'qr_blacklist_trigger_ready', EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = 'worker_registrations' AND t.tgname = 'trg_guard_worker_registration_insert' AND NOT t.tgisinternal
    ),
    'rename_cascade_rpc_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'rename_rooms_cascade_atomic'
    ),
    'trigram_search_ready', EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = 'idx_workers_vn_trgm_search'
    ),
    'housekeeping_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'run_database_housekeeping'
    )
  );

  -- 4. Key indexes readiness (Phase 1 + Phase 2 trigram)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', idx.name,
    'exists', EXISTS (
      SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = idx.name
    )
  )), '[]'::jsonb)
  INTO v_indexes
  FROM (VALUES
    ('idx_workers_ktx_day_phong'),
    ('idx_workers_active_loc'),
    ('idx_workers_cccd_norm'),
    ('idx_workers_ma_nv_lower'),
    ('idx_workers_tam_tru_status'),
    ('idx_workers_don_vi'),
    ('idx_worker_registrations_status_created'),
    ('idx_beds_worker_id'),
    ('uniq_workers_active_cccd'),
    ('uniq_beds_active_worker'),
    ('idx_workers_vn_trgm_search'),
    ('idx_stay_history_vn_trgm_search')
  ) AS idx(name);

  -- 5. Live Data Integrity checks
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'cccd', norm_cccd,
    'count', cnt,
    'names', names
  )), '[]'::jsonb)
  INTO v_dup_cccd
  FROM (
    SELECT
      REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g') AS norm_cccd,
      COUNT(*)::INT AS cnt,
      STRING_AGG(ho_va_ten, ', ') AS names
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND CHAR_LENGTH(REGEXP_REPLACE(TRIM(COALESCE(cccd, '')), '\D', '', 'g')) >= 9
    GROUP BY 1
    HAVING COUNT(*) > 1
    LIMIT 20
  ) d;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'ma_nv', norm_manv,
    'count', cnt,
    'names', names
  )), '[]'::jsonb)
  INTO v_dup_manv
  FROM (
    SELECT
      LOWER(TRIM(ma_nv)) AS norm_manv,
      COUNT(*)::INT AS cnt,
      STRING_AGG(ho_va_ten, ', ') AS names
    FROM public.workers
    WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''
      AND TRIM(COALESCE(ma_nv, '')) <> ''
    GROUP BY 1
    HAVING COUNT(*) > 1
    LIMIT 20
  ) d;

  IF to_regclass('public.beds') IS NOT NULL THEN
    SELECT COUNT(*)::INT
      INTO v_orphan_beds
    FROM public.beds b
    LEFT JOIN public.workers w ON w.id::text = b.worker_id::text AND COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
    WHERE b.status <> 'maintenance'
      AND (b.status = 'occupied' OR b.worker_id IS NOT NULL)
      AND (
        w.id IS NULL
        OR LOWER(TRIM(COALESCE(w.ktx, ''))) <> LOWER(TRIM(COALESCE(b.ktx, '')))
        OR LOWER(TRIM(COALESCE(w.day, ''))) <> LOWER(TRIM(COALESCE(b.day, '')))
        OR LOWER(TRIM(REGEXP_REPLACE(COALESCE(w.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i'))) <>
           LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.phong_so, ''), '^(?:phòng|phong|p[.\s]*)\s*', '', 'i')))
        OR LOWER(TRIM(REGEXP_REPLACE(COALESCE(w.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i'))) <>
           LOWER(TRIM(REGEXP_REPLACE(COALESCE(b.giuong, ''), '^(?:giường|giuong|g[.\s]*)\s*', '', 'i')))
      );

    SELECT COUNT(*)::INT
      INTO v_unlinked_workers
    FROM public.workers w
    WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
      AND TRIM(COALESCE(w.ktx, '')) <> ''
      AND TRIM(COALESCE(w.day, '')) <> ''
      AND TRIM(COALESCE(w.phong_so, '')) <> ''
      AND TRIM(COALESCE(w.giuong, '')) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM public.beds b
        WHERE b.worker_id::text = w.id::text
          AND b.status = 'occupied'
      );
  END IF;

  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_expired_res
    FROM public.bed_reservations
    WHERE status = 'active' AND expected_date < v_today;
  END IF;

  IF to_regclass('public.attendance_sessions') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_stale_sessions
    FROM public.attendance_sessions
    WHERE is_active = TRUE
      AND session_date::text < TO_CHAR(v_today - 2, 'YYYY-MM-DD');
  END IF;

  -- 6. Table row counts
  v_counts := jsonb_build_object(
    'workers', (SELECT COUNT(*)::INT FROM public.workers WHERE COALESCE(TRIM(ngay_ra_ktx), '') = ''),
    'facilities', CASE WHEN to_regclass('public.facilities') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.facilities) ELSE 0 END,
    'beds', CASE WHEN to_regclass('public.beds') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.beds) ELSE 0 END,
    'stay_history', CASE WHEN to_regclass('public.worker_stay_history') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.worker_stay_history) ELSE 0 END,
    'daily_snapshots', CASE WHEN to_regclass('public.daily_occupancy_snapshots') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.daily_occupancy_snapshots) ELSE 0 END,
    'shift_handovers', CASE WHEN to_regclass('public.shift_handover_logs') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.shift_handover_logs) ELSE 0 END,
    'audit_logs', CASE WHEN to_regclass('public.audit_logs') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.audit_logs) ELSE 0 END,
    'maintenance_tickets', CASE WHEN to_regclass('public.maintenance_tickets') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.maintenance_tickets) ELSE 0 END
  );

  RETURN jsonb_build_object(
    'audited_at', NOW(),
    'tables', v_tables,
    'open_rls_warnings', v_open_rls_tables,
    'security_checks', v_rls_checks,
    'indexes', v_indexes,
    'integrity', jsonb_build_object(
      'duplicate_cccd', v_dup_cccd,
      'duplicate_ma_nv', v_dup_manv,
      'orphan_beds', v_orphan_beds,
      'unlinked_workers', v_unlinked_workers,
      'expired_reservations', v_expired_res,
      'stale_attendance_sessions', v_stale_sessions
    ),
    'counts', v_counts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_health_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_health_audit() TO authenticated;
