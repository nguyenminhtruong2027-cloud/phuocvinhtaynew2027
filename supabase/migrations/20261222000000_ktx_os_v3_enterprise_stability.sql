-- ============================================================================
-- KTX OS 3.0 — Enterprise Stability, Atomic Workflows, Hybrid RBAC RLS &
-- Multi-Zone Analytics RPC (100% Idempotent & Backward Compatible)
-- ============================================================================

-- ── 1. Audit Logs Hardening (actor_id, structured diff, hybrid audit_view RLS)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'audit_logs') THEN
    ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_id UUID;
    ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entity_type TEXT;
    ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS entity_id TEXT;
    ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS before_data JSONB;
    ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS after_data JSONB;

    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON public.audit_logs (actor_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.stamp_audit_log_actor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID;
  v_profile_name TEXT;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NOT NULL THEN
    NEW.actor_id := v_uid;
    -- Prevent spoofed account labels when authenticated client writes directly
    SELECT COALESCE(NULLIF(trim(full_name), ''), email)
    INTO v_profile_name
    FROM public.profiles
    WHERE id = v_uid;

    IF v_profile_name IS NOT NULL AND trim(v_profile_name) <> '' THEN
      NEW.account := v_profile_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'audit_logs') THEN
    DROP TRIGGER IF EXISTS trg_stamp_audit_log_actor ON public.audit_logs;
    CREATE TRIGGER trg_stamp_audit_log_actor
      BEFORE INSERT ON public.audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION public.stamp_audit_log_actor();

    -- Allow admin/super_admin OR any user explicitly granted hybrid capability `audit_view`
    DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
    CREATE POLICY "audit_logs_select_admin"
      ON public.audit_logs
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('admin', 'super_admin')
        )
        OR public.has_capability('audit_view')
      );
  END IF;
END $$;

-- ── 2. system_settings Optimistic Version Control & Key-Tiered RLS
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'system_settings') THEN
    ALTER TABLE public.system_settings
      ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.bump_system_settings_version()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.version := COALESCE(OLD.version, 0) + 1;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'system_settings') THEN
    DROP TRIGGER IF EXISTS trg_bump_system_settings_version ON public.system_settings;
    CREATE TRIGGER trg_bump_system_settings_version
      BEFORE UPDATE ON public.system_settings
      FOR EACH ROW
      EXECUTE FUNCTION public.bump_system_settings_version();

    -- Drop overly broad staff write policy covering admin-only configuration keys
    DROP POLICY IF EXISTS "system_settings_write_staff" ON public.system_settings;
    DROP POLICY IF EXISTS "system_settings_write_admin_keys" ON public.system_settings;
    DROP POLICY IF EXISTS "system_settings_write_operational_keys" ON public.system_settings;

    CREATE POLICY "system_settings_write_admin_keys"
      ON public.system_settings
      FOR ALL
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('admin', 'super_admin')
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('admin', 'super_admin')
        )
      );

    CREATE POLICY "system_settings_write_operational_keys"
      ON public.system_settings
      FOR ALL
      TO authenticated
      USING (
        "key" NOT IN (
          'operational_policy',
          'ktx_zones_registry_v1',
          'fluctuation_baseline_v1',
          'campus_layout_v1',
          'facility_bunks_v1',
          'ktx3d_labels_v1'
        )
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('staff', 'admin', 'super_admin')
        )
      )
      WITH CHECK (
        "key" NOT IN (
          'operational_policy',
          'ktx_zones_registry_v1',
          'fluctuation_baseline_v1',
          'campus_layout_v1',
          'facility_bunks_v1',
          'ktx3d_labels_v1'
        )
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('staff', 'admin', 'super_admin')
        )
      );
  END IF;
END $$;

-- Version-checked atomic save for system_settings (prevents concurrent lost updates)
CREATE OR REPLACE FUNCTION public.save_system_setting_versioned(
  p_key TEXT,
  p_value JSONB,
  p_expected_version INTEGER DEFAULT NULL,
  p_updated_by TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cur_ver INTEGER;
  v_new_ver INTEGER;
  v_role TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập.');
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  IF COALESCE(v_role, '') NOT IN ('staff', 'admin', 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không có quyền cập nhật cấu hình.');
  END IF;

  IF p_key IN (
    'operational_policy',
    'ktx_zones_registry_v1',
    'fluctuation_baseline_v1',
    'campus_layout_v1',
    'facility_bunks_v1',
    'ktx3d_labels_v1'
  ) AND v_role NOT IN ('admin', 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chỉ Quản trị viên mới được sửa khóa cấu hình này.');
  END IF;

  SELECT version INTO v_cur_ver
  FROM public.system_settings
  WHERE "key" = p_key
  FOR UPDATE;

  IF v_cur_ver IS NULL THEN
    INSERT INTO public.system_settings ("key", "value", updated_by, updated_at, version)
    VALUES (p_key, p_value, COALESCE(p_updated_by, ''), NOW(), 1)
    RETURNING version INTO v_new_ver;
    RETURN jsonb_build_object('ok', true, 'version', v_new_ver);
  END IF;

  IF p_expected_version IS NOT NULL AND v_cur_ver <> p_expected_version THEN
    RETURN jsonb_build_object(
      'ok', false,
      'conflict', true,
      'current_version', v_cur_ver,
      'error', 'Cấu hình vừa được tài khoản khác cập nhật. Vui lòng tải lại trước khi lưu.'
    );
  END IF;

  UPDATE public.system_settings
  SET "value" = p_value,
      updated_by = COALESCE(p_updated_by, updated_by),
      updated_at = NOW()
  WHERE "key" = p_key
  RETURNING version INTO v_new_ver;

  RETURN jsonb_build_object('ok', true, 'version', v_new_ver);
END;
$$;

REVOKE ALL ON FUNCTION public.save_system_setting_versioned(TEXT, JSONB, INTEGER, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_system_setting_versioned(TEXT, JSONB, INTEGER, TEXT) TO authenticated;

-- ── 3. shift_handover_logs Hardened RLS (Lock acknowledged logs)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'shift_handover_logs') THEN
    DROP POLICY IF EXISTS "shift_handover_update_authenticated" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_insert_authenticated" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_insert_internal" ON public.shift_handover_logs;
    DROP POLICY IF EXISTS "shift_handover_update_scoped" ON public.shift_handover_logs;

    CREATE POLICY "shift_handover_insert_internal"
      ON public.shift_handover_logs
      FOR INSERT
      TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('staff', 'technician', 'admin', 'super_admin')
        )
      );

    CREATE POLICY "shift_handover_update_scoped"
      ON public.shift_handover_logs
      FOR UPDATE
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND (
            p.role IN ('admin', 'super_admin')
            OR (status <> 'acknowledged' AND p.role IN ('staff', 'technician'))
          )
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role IN ('staff', 'technician', 'admin', 'super_admin')
        )
      );
  END IF;
END $$;

-- ── 4. Atomic Checkout Approval RPC (1 transaction, prevents double-approve or ghost bed)
DROP FUNCTION IF EXISTS public.approve_checkout_request_atomic(UUID, TEXT);
CREATE OR REPLACE FUNCTION public.approve_checkout_request_atomic(
  p_request_id TEXT,
  p_reviewer_name TEXT DEFAULT 'Quản trị viên'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
  v_worker RECORD;
  v_checkout_date TEXT;
  v_clean_note TEXT;
  v_next_note TEXT;
  v_released_beds INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập.');
  END IF;

  IF NOT (
    public.has_capability('qr_approve')
    OR public.has_capability('workers_write')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Tài khoản không có quyền duyệt yêu cầu check-out.');
  END IF;

  SELECT * INTO v_req
  FROM public.checkout_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không tìm thấy yêu cầu check-out.');
  END IF;

  IF v_req.status <> 'pending' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'conflict', true,
      'error', 'Yêu cầu check-out này đã được xử lý trước đó (' || COALESCE(v_req.status, '') || ').'
    );
  END IF;

  v_checkout_date := COALESCE(NULLIF(trim(v_req.ngay_don_ra), ''), to_char(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD'));

  -- Locate worker reliably (id -> ma_nv -> cccd -> ho_va_ten + phong_so)
  IF v_req.worker_id IS NOT NULL THEN
    SELECT * INTO v_worker FROM public.workers WHERE id = v_req.worker_id FOR UPDATE;
  END IF;
  IF v_worker.id IS NULL AND NULLIF(trim(COALESCE(v_req.ma_nv, '')), '') IS NOT NULL THEN
    SELECT * INTO v_worker FROM public.workers WHERE ma_nv = trim(v_req.ma_nv) LIMIT 1 FOR UPDATE;
  END IF;
  IF v_worker.id IS NULL AND NULLIF(trim(COALESCE(v_req.so_cccd, '')), '') IS NOT NULL THEN
    SELECT * INTO v_worker FROM public.workers WHERE cccd = trim(v_req.so_cccd) LIMIT 1 FOR UPDATE;
  END IF;
  IF v_worker.id IS NULL AND NULLIF(trim(COALESCE(v_req.ho_va_ten, '')), '') IS NOT NULL AND NULLIF(trim(COALESCE(v_req.phong_so, '')), '') IS NOT NULL THEN
    SELECT * INTO v_worker
    FROM public.workers
    WHERE ho_va_ten = trim(v_req.ho_va_ten) AND phong_so = trim(v_req.phong_so)
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF v_worker.id IS NOT NULL THEN
    v_clean_note := regexp_replace(COALESCE(v_worker.ghi_chu, ''), '\[\[CHECKOUT_REQ:[^\]]*\]\]', '', 'g');
    v_next_note := '[Đã Check-out ngày ' || v_checkout_date || ' - Lý do: ' || COALESCE(v_req.ly_do, 'Tự nguyện') || ']'
      || CASE WHEN trim(v_clean_note) <> '' THEN E'\n' || trim(v_clean_note) ELSE '' END;

    UPDATE public.workers
    SET day = '',
        phong_so = '',
        giuong = '',
        ngay_ra_ktx = v_checkout_date,
        tam_tru_status = 'unregistered',
        ghi_chu = v_next_note,
        updated_at = NOW()
    WHERE id = v_worker.id;

    UPDATE public.beds
    SET status = 'empty',
        worker_id = NULL,
        ma_nv = NULL,
        ho_va_ten = NULL
    WHERE worker_id = v_worker.id;
    GET DIAGNOSTICS v_released_beds = ROW_COUNT;
  END IF;

  UPDATE public.checkout_requests
  SET status = 'approved',
      reviewed_by = COALESCE(NULLIF(trim(p_reviewer_name), ''), 'Quản trị viên'),
      reviewed_at = NOW()
  WHERE id = p_request_id;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'audit_logs') THEN
    INSERT INTO public.audit_logs (timestamp, account, action, detail, actor_id, entity_type, entity_id, before_data, after_data)
    VALUES (
      NOW(),
      COALESCE(NULLIF(trim(p_reviewer_name), ''), 'Quản trị viên'),
      'CHECKOUT_APPROVED',
      jsonb_build_object(
        'request_id', p_request_id,
        'worker_id', v_worker.id,
        'ho_va_ten', COALESCE(v_worker.ho_va_ten, v_req.ho_va_ten),
        'checkout_date', v_checkout_date,
        'released_beds', v_released_beds
      )::text,
      auth.uid(),
      'checkout_request',
      p_request_id,
      CASE WHEN v_worker.id IS NOT NULL THEN jsonb_build_object('ktx', v_worker.ktx, 'day', v_worker.day, 'phong_so', v_worker.phong_so, 'giuong', v_worker.giuong) ELSE NULL END,
      jsonb_build_object('status', 'approved', 'ngay_ra_ktx', v_checkout_date, 'released_beds', v_released_beds)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'worker_id', v_worker.id,
    'released_beds', v_released_beds,
    'checkout_date', v_checkout_date
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_checkout_request_atomic(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_checkout_request_atomic(TEXT, TEXT) TO authenticated;

-- ── 5. Atomic Workflow Proposal Approval RPC (Prevents double-approval & race conditions)
DROP FUNCTION IF EXISTS public.approve_workflow_proposal_atomic(UUID, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.approve_workflow_proposal_atomic(
  p_proposal_id TEXT,
  p_reviewer_name TEXT DEFAULT 'Quản trị viên',
  p_review_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prop RECORD;
  v_worker RECORD;
  v_target_bed RECORD;
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập.');
  END IF;

  IF NOT public.has_capability('proposals_approve') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Tài khoản không có quyền duyệt đề xuất điều phối.');
  END IF;

  SELECT * INTO v_prop
  FROM public.workflow_proposals
  WHERE id = p_proposal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không tìm thấy đề xuất điều phối.');
  END IF;

  IF v_prop.status <> 'pending' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'conflict', true,
      'error', 'Đề xuất này đã được xử lý trước đó (' || COALESCE(v_prop.status, '') || ').'
    );
  END IF;

  IF v_prop.worker_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Đề xuất thiếu mã công nhân.');
  END IF;

  SELECT * INTO v_worker
  FROM public.workers
  WHERE id = v_prop.worker_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không tìm thấy hồ sơ công nhân (có thể đã bị xóa).');
  END IF;

  v_before := jsonb_build_object('ktx', v_worker.ktx, 'day', v_worker.day, 'phong_so', v_worker.phong_so, 'giuong', v_worker.giuong);

  IF v_prop.proposal_type = 'cross_block_transfer' THEN
    -- Validate destination bed availability atomically
    IF NULLIF(trim(COALESCE(v_prop.target_bed, '')), '') IS NOT NULL THEN
      SELECT * INTO v_target_bed
      FROM public.beds
      WHERE lower(trim(ktx)) = lower(trim(v_prop.target_ktx))
        AND lower(trim(day)) = lower(trim(v_prop.target_day))
        AND public.norm_room_token(phong_so) = public.norm_room_token(v_prop.target_room)
        AND lower(trim(regexp_replace(giuong, '^(giường|giuong|g[.\s]*)\s*', '', 'i')))
          = lower(trim(regexp_replace(v_prop.target_bed, '^(giường|giuong|g[.\s]*)\s*', '', 'i')))
      LIMIT 1
      FOR UPDATE;

      IF FOUND THEN
        IF v_target_bed.status = 'maintenance' THEN
          RETURN jsonb_build_object('ok', false, 'error', 'Giường đích đang trong trạng thái bảo trì.');
        END IF;
        IF v_target_bed.status = 'occupied' AND v_target_bed.worker_id IS NOT NULL AND v_target_bed.worker_id <> v_worker.id THEN
          RETURN jsonb_build_object('ok', false, 'error', 'Giường đích vừa có ' || COALESCE(v_target_bed.ho_va_ten, 'công nhân khác') || ' nhận.');
        END IF;
      END IF;
    END IF;

    -- Release previous beds held by worker
    UPDATE public.beds
    SET status = 'empty', worker_id = NULL, ma_nv = NULL, ho_va_ten = NULL
    WHERE worker_id = v_worker.id;

    -- Update worker destination
    UPDATE public.workers
    SET ktx = trim(v_prop.target_ktx),
        day = trim(v_prop.target_day),
        phong_so = trim(v_prop.target_room),
        giuong = trim(COALESCE(v_prop.target_bed, '')),
        khoa_tra_cuu = trim(v_prop.target_ktx) || '|' || trim(v_prop.target_day) || '|' || trim(v_prop.target_room),
        updated_at = NOW()
    WHERE id = v_worker.id;

    -- Assign destination bed if found
    IF v_target_bed.id IS NOT NULL THEN
      UPDATE public.beds
      SET status = 'occupied',
          worker_id = v_worker.id,
          ma_nv = v_worker.ma_nv,
          ho_va_ten = v_worker.ho_va_ten
      WHERE id = v_target_bed.id;
    END IF;

    v_after := jsonb_build_object('ktx', trim(v_prop.target_ktx), 'day', trim(v_prop.target_day), 'phong_so', trim(v_prop.target_room), 'giuong', trim(COALESCE(v_prop.target_bed, '')));
  ELSIF v_prop.proposal_type = 'bed_reclaim' THEN
    UPDATE public.beds
    SET status = 'empty', worker_id = NULL, ma_nv = NULL, ho_va_ten = NULL
    WHERE worker_id = v_worker.id;

    UPDATE public.workers
    SET giuong = '', updated_at = NOW()
    WHERE id = v_worker.id;

    v_after := jsonb_build_object('ktx', v_worker.ktx, 'day', v_worker.day, 'phong_so', v_worker.phong_so, 'giuong', '');
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Loại đề xuất không hợp lệ.');
  END IF;

  UPDATE public.workflow_proposals
  SET status = 'approved',
      reviewed_by_name = COALESCE(NULLIF(trim(p_reviewer_name), ''), 'Quản trị viên'),
      review_note = COALESCE(p_review_note, ''),
      reviewed_at = NOW()
  WHERE id = p_proposal_id;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'audit_logs') THEN
    INSERT INTO public.audit_logs (timestamp, account, action, detail, actor_id, entity_type, entity_id, before_data, after_data)
    VALUES (
      NOW(),
      COALESCE(NULLIF(trim(p_reviewer_name), ''), 'Quản trị viên'),
      'WORKFLOW_PROPOSAL_APPROVE',
      jsonb_build_object('proposal_id', p_proposal_id, 'type', v_prop.proposal_type, 'worker_name', v_worker.ho_va_ten, 'note', COALESCE(p_review_note, ''))::text,
      auth.uid(),
      'workflow_proposal',
      p_proposal_id,
      v_before,
      v_after
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'proposal_id', p_proposal_id, 'after', v_after);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_workflow_proposal_atomic(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_workflow_proposal_atomic(TEXT, TEXT, TEXT) TO authenticated;

-- ── 6. Bulk Address Update RPC (1 request instead of N parallel HTTP updates)
CREATE OR REPLACE FUNCTION public.bulk_update_addresses_atomic(p_updates JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập.');
  END IF;

  IF NOT public.has_capability('workers_write') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Không có quyền cập nhật địa chỉ công nhân.');
  END IF;

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Danh sách cập nhật không hợp lệ.');
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_updates)
  LOOP
    UPDATE public.workers
    SET ho_khau_moi = COALESCE(v_item->>'ho_khau_moi', ho_khau_moi),
        que_quan_moi = CASE WHEN v_item ? 'que_quan_moi' THEN v_item->>'que_quan_moi' ELSE que_quan_moi END,
        dia_chi_status = COALESCE(NULLIF(v_item->>'dia_chi_status', ''), 'da_chuan_hoa_day_du'),
        updated_at = NOW()
    WHERE id = v_item->>'id';
    IF FOUND THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'updated', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.bulk_update_addresses_atomic(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bulk_update_addresses_atomic(JSONB) TO authenticated;

-- ── 7. Ultra-Fast Multi-Zone Analytics Summary RPC (<50ms, minimal egress)
CREATE OR REPLACE FUNCTION public.get_multi_zone_analytics_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chưa đăng nhập.');
  END IF;

  WITH zone_workers AS (
    SELECT
      COALESCE(NULLIF(trim(ktx), ''), 'Chưa phân khu') AS ktx_name,
      COUNT(*) AS active_workers,
      COUNT(*) FILTER (WHERE lower(COALESCE(gioi_tinh, '')) LIKE '%nữ%' OR lower(COALESCE(gioi_tinh, '')) = 'nu') AS female_workers,
      COUNT(*) FILTER (WHERE tam_tru_status = 'registered') AS tam_tru_registered,
      COUNT(*) FILTER (WHERE NULLIF(trim(COALESCE(giuong, '')), '') IS NULL) AS unbedded_workers
    FROM public.workers
    WHERE (ngay_ra_ktx IS NULL OR trim(ngay_ra_ktx) = '')
      AND COALESCE(NULLIF(trim(ktx), ''), '') <> ''
    GROUP BY 1
  ),
  zone_facilities AS (
    SELECT
      COALESCE(NULLIF(trim(f.ktx), ''), 'Chưa phân khu') AS ktx_name,
      COUNT(DISTINCT f.day) AS block_count,
      COUNT(*) FILTER (
        WHERE COALESCE(to_jsonb(f)->>'room_type', 'accommodation') = 'accommodation'
          AND COALESCE((to_jsonb(f)->>'is_visible')::boolean, true) = true
      ) AS accommodation_rooms,
      COALESCE(SUM(f.giuong) FILTER (
        WHERE COALESCE(to_jsonb(f)->>'room_type', 'accommodation') = 'accommodation'
          AND COALESCE((to_jsonb(f)->>'is_visible')::boolean, true) = true
      ), 0) AS total_capacity
    FROM public.facilities f
    GROUP BY 1
  ),
  zone_tickets AS (
    SELECT
      COALESCE(NULLIF(trim(ktx), ''), 'Chưa phân khu') AS ktx_name,
      COUNT(*) FILTER (WHERE status IN ('open', 'in_progress')) AS open_tickets,
      COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') AND priority = 'urgent') AS urgent_tickets
    FROM public.maintenance_tickets
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'ok', true,
    'generated_at', NOW(),
    'zones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'ktx', ktx_name,
        'active_workers', COALESCE(w.active_workers, 0),
        'female_workers', COALESCE(w.female_workers, 0),
        'male_workers', GREATEST(0, COALESCE(w.active_workers, 0) - COALESCE(w.female_workers, 0)),
        'tam_tru_registered', COALESCE(w.tam_tru_registered, 0),
        'unbedded_workers', COALESCE(w.unbedded_workers, 0),
        'block_count', COALESCE(f.block_count, 0),
        'accommodation_rooms', COALESCE(f.accommodation_rooms, 0),
        'total_capacity', COALESCE(f.total_capacity, 0),
        'open_tickets', COALESCE(t.open_tickets, 0),
        'urgent_tickets', COALESCE(t.urgent_tickets, 0)
      ) ORDER BY ktx_name)
      FROM (
        SELECT ktx_name FROM zone_workers
        UNION SELECT ktx_name FROM zone_facilities
        UNION SELECT ktx_name FROM zone_tickets
      ) k
      LEFT JOIN zone_workers w USING (ktx_name)
      LEFT JOIN zone_facilities f USING (ktx_name)
      LEFT JOIN zone_tickets t USING (ktx_name)
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_multi_zone_analytics_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_multi_zone_analytics_summary() TO authenticated;

-- ── 8. Tighten workflow_proposals update policy with hybrid `proposals_approve`
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'workflow_proposals') THEN
    DROP POLICY IF EXISTS "workflow_proposals_ops_update" ON public.workflow_proposals;
    DROP POLICY IF EXISTS "workflow_proposals_update_admin" ON public.workflow_proposals;
    CREATE POLICY "workflow_proposals_update_admin"
      ON public.workflow_proposals
      FOR UPDATE
      TO authenticated
      USING (public.has_capability('proposals_approve'))
      WITH CHECK (public.has_capability('proposals_approve'));
  END IF;
END $$;

-- ── 9. Harden can_access_block() (Preserve Multi-KTX wildcard + restore strict staff-only guard)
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

  -- Strictly block technician / non-staff roles from core table RLS bypass
  IF v_role <> 'staff' THEN
    RETURN FALSE;
  END IF;

  IF v_blocks IS NULL OR array_length(v_blocks, 1) IS NULL THEN
    RETURN FALSE;
  END IF;

  FOREACH v_entry IN ARRAY v_blocks LOOP
    v_entry := TRIM(COALESCE(v_entry, ''));
    IF v_entry = '' THEN
      CONTINUE;
    END IF;

    IF position(' - ' IN v_entry) > 0 THEN
      v_entry_ktx := LOWER(TRIM(split_part(v_entry, ' - ', 1)));
      v_entry_day := LOWER(TRIM(substring(v_entry FROM position(' - ' IN v_entry) + 3)));

      -- Wildcard toàn khu: "<Tên KTX> - *"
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

REVOKE ALL ON FUNCTION public.can_access_block(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_block(TEXT, TEXT) TO authenticated;

-- Drop any lingering legacy permissive policies flagged by run_database_health_audit()
DO $$
BEGIN
  IF to_regclass('public.beds') IS NOT NULL THEN
    DROP POLICY IF EXISTS "auth_all_beds" ON public.beds;
  END IF;
  IF to_regclass('public.facilities') IS NOT NULL THEN
    DROP POLICY IF EXISTS "auth_write_facilities" ON public.facilities;
  END IF;
  IF to_regclass('public.room_units') IS NOT NULL THEN
    DROP POLICY IF EXISTS "auth_all_room_units" ON public.room_units;
  END IF;
  IF to_regclass('public.duty_assignments') IS NOT NULL THEN
    DROP POLICY IF EXISTS "auth_all_duty_assignments" ON public.duty_assignments;
  END IF;
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP POLICY IF EXISTS "authenticated_insert_workers" ON public.workers;
    DROP POLICY IF EXISTS "authenticated_update_workers" ON public.workers;
    DROP POLICY IF EXISTS "authenticated_delete_workers" ON public.workers;
  END IF;
END $$;

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
