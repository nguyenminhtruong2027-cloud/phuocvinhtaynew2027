-- ============================================================================
-- PHASE 5: DATA PERFORMANCE, SINGLE-TRANSACTION ATOMIC SAVE & ANTI-OVERLOAD
-- File: supabase/migrations/20261215000000_data_performance_and_anti_overload.sql
-- Safe to run multiple times (100% Idempotent)
-- ============================================================================

-- 1. Ensure 2025 parallel address columns exist on public.workers before RPC v2
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS ho_khau_moi TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS que_quan_moi TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS dia_chi_status TEXT DEFAULT '';
  END IF;
END $$;

-- 2. Upgrade save_worker_atomic to v2: natively persists ho_khau_moi, que_quan_moi,
--    dia_chi_status inside the SAME atomic transaction (cuts DB writes & Realtime events in half)
CREATE OR REPLACE FUNCTION public.save_worker_atomic(
  p_mode TEXT,
  p_worker JSONB,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode TEXT := LOWER(TRIM(COALESCE(p_mode, 'update')));
  v_id UUID;
  v_existing public.workers%ROWTYPE;
  v_saved public.workers%ROWTYPE;
  v_ktx TEXT := public.normalize_ktx_canonical(p_worker->>'ktx');
  v_day TEXT := public.normalize_day_canonical(p_worker->>'day');
  v_room TEXT := public.normalize_room_canonical(p_worker->>'phong_so');
  v_bed TEXT := public.normalize_bed_canonical(p_worker->>'giuong');
  v_ho_va_ten TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_worker->>'ho_va_ten', '')), '\s+', ' ', 'g');
  v_ma_nv TEXT := TRIM(COALESCE(p_worker->>'ma_nv', ''));
  v_bed_row RECORD;
  v_bed_id TEXT := NULL;
  v_occupant_name TEXT;
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Bạn không có quyền thêm hoặc chỉnh sửa hồ sơ công nhân.');
  END IF;

  IF v_ho_va_ten = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Họ và tên công nhân không được để trống.');
  END IF;

  -- Check block permission on target location
  IF NOT public.is_admin_user() THEN
    IF v_ktx <> '' AND v_day <> '' AND NOT public.can_access_block(v_ktx, v_day) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Bạn không có quyền thao tác trên khu vực ' || v_ktx || ' - ' || v_day || '.');
    END IF;
  END IF;

  IF v_mode = 'update' THEN
    BEGIN
      v_id := (p_worker->>'id')::UUID;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Mã định danh công nhân không hợp lệ.');
    END;

    SELECT * INTO v_existing
    FROM public.workers
    WHERE id = v_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'ok', false,
        'not_found', true,
        'error', 'Hồ sơ công nhân không còn tồn tại trên máy chủ (có thể đã bị xóa ở phiên khác).'
      );
    END IF;

    IF NOT public.is_admin_user() THEN
      IF COALESCE(v_existing.ktx, '') <> '' AND COALESCE(v_existing.day, '') <> ''
         AND NOT public.can_access_block(v_existing.ktx, v_existing.day) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Bạn không có quyền sửa hồ sơ thuộc khu vực ' || v_existing.ktx || ' - ' || v_existing.day || '.');
      END IF;
    END IF;

    -- Optimistic Locking: detect concurrent modification by another manager
    IF p_expected_updated_at IS NOT NULL
       AND v_existing.updated_at IS NOT NULL
       AND v_existing.updated_at > (p_expected_updated_at + INTERVAL '1 second') THEN
      RETURN jsonb_build_object(
        'ok', false,
        'conflict', true,
        'current_updated_at', v_existing.updated_at,
        'error', 'Hồ sơ này vừa được quản lý khác cập nhật gần đây. Vui lòng bấm Làm mới để xem bản mới nhất trước khi lưu lại.'
      );
    END IF;
  ELSE
    BEGIN
      v_id := COALESCE(NULLIF(TRIM(COALESCE(p_worker->>'id', '')), '')::UUID, gen_random_uuid());
    EXCEPTION WHEN others THEN
      v_id := gen_random_uuid();
    END;
  END IF;

  -- Lock and check target bed conflict if assigning a bed
  IF to_regclass('public.beds') IS NOT NULL AND v_ktx <> '' AND v_day <> '' AND v_room <> '' AND v_bed <> '' THEN
    SELECT id, status, worker_id, ho_va_ten
      INTO v_bed_row
    FROM public.beds
    WHERE LOWER(TRIM(ktx)) = LOWER(v_ktx)
      AND LOWER(TRIM(day)) = LOWER(v_day)
      AND public.normalize_room_canonical(phong_so) = v_room
      AND public.normalize_bed_canonical(giuong) = v_bed
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_bed_id := v_bed_row.id::text;
      IF v_bed_row.status = 'maintenance' THEN
        RETURN jsonb_build_object(
          'ok', false,
          'bed_conflict', true,
          'error', 'Giường ' || v_bed || ' (Phòng ' || v_room || ') đang bảo trì, không thể xếp công nhân.'
        );
      END IF;
      IF v_bed_row.status = 'occupied'
         AND v_bed_row.worker_id IS NOT NULL
         AND v_bed_row.worker_id::text <> v_id::text THEN
        SELECT w.ho_va_ten INTO v_occupant_name
        FROM public.workers w
        WHERE w.id::text = v_bed_row.worker_id::text
          AND COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
        LIMIT 1;

        IF v_occupant_name IS NOT NULL THEN
          RETURN jsonb_build_object(
            'ok', false,
            'bed_conflict', true,
            'error', 'Giường ' || v_bed || ' (Phòng ' || v_room || ') vừa có người khác xếp vào (' || v_occupant_name || '). Vui lòng chọn giường khác.'
          );
        END IF;
      END IF;
    END IF;
  END IF;

  -- Single-transaction INSERT or UPDATE including 2025 parallel address fields
  IF v_mode = 'insert' THEN
    INSERT INTO public.workers (
      id, stt, ho_va_ten, ma_nv, tieu_doan, ktx, don_vi, gioi_tinh,
      ngay_sinh, so_dien_thoai, day, phong_so, giuong, cccd, ho_khau_tinh,
      to_truong, sdt_to_truong, ngay_vao_ktx, ngay_ra_ktx, ghi_chu,
      khoa_tra_cuu, avatar, tam_tru_status,
      cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu,
      dan_toc, quoc_tich, que_quan, nghe_nghiep,
      tam_tru_loai, tam_tru_ngay_dk, tam_tru_het_han, ngay_du_kien_ra, tam_tru_ma_ho_so,
      ho_khau_moi, que_quan_moi, dia_chi_status
    )
    VALUES (
      v_id,
      COALESCE(NULLIF(p_worker->>'stt', '')::INT, 0),
      v_ho_va_ten,
      v_ma_nv,
      COALESCE(p_worker->>'tieu_doan', ''),
      v_ktx,
      COALESCE(p_worker->>'don_vi', ''),
      COALESCE(p_worker->>'gioi_tinh', ''),
      COALESCE(p_worker->>'ngay_sinh', ''),
      COALESCE(p_worker->>'so_dien_thoai', ''),
      v_day,
      v_room,
      v_bed,
      COALESCE(p_worker->>'cccd', ''),
      COALESCE(p_worker->>'ho_khau_tinh', ''),
      COALESCE(p_worker->>'to_truong', ''),
      COALESCE(p_worker->>'sdt_to_truong', ''),
      COALESCE(p_worker->>'ngay_vao_ktx', ''),
      NULLIF(TRIM(COALESCE(p_worker->>'ngay_ra_ktx', '')), ''),
      COALESCE(p_worker->>'ghi_chu', ''),
      v_ktx || '|' || v_day || '|' || v_room,
      COALESCE(p_worker->>'avatar', ''),
      COALESCE(NULLIF(p_worker->>'tam_tru_status', ''), 'unregistered'),
      COALESCE(p_worker->>'cccd_ngay_cap', ''),
      COALESCE(p_worker->>'cccd_ngay_het_han', ''),
      COALESCE(p_worker->>'cccd_noi_cap', ''),
      COALESCE(p_worker->>'cmnd_cu', ''),
      COALESCE(NULLIF(p_worker->>'dan_toc', ''), 'Kinh'),
      COALESCE(NULLIF(p_worker->>'quoc_tich', ''), 'Việt Nam'),
      COALESCE(p_worker->>'que_quan', ''),
      COALESCE(p_worker->>'nghe_nghiep', ''),
      COALESCE(NULLIF(p_worker->>'tam_tru_loai', ''), 'tam_tru'),
      COALESCE(p_worker->>'tam_tru_ngay_dk', ''),
      COALESCE(p_worker->>'tam_tru_het_han', ''),
      COALESCE(p_worker->>'ngay_du_kien_ra', ''),
      COALESCE(p_worker->>'tam_tru_ma_ho_so', ''),
      COALESCE(p_worker->>'ho_khau_moi', ''),
      COALESCE(p_worker->>'que_quan_moi', ''),
      COALESCE(p_worker->>'dia_chi_status', '')
    )
    RETURNING * INTO v_saved;
  ELSE
    UPDATE public.workers
    SET
      stt = COALESCE(NULLIF(p_worker->>'stt', '')::INT, stt),
      ho_va_ten = v_ho_va_ten,
      ma_nv = v_ma_nv,
      tieu_doan = COALESCE(p_worker->>'tieu_doan', tieu_doan),
      ktx = v_ktx,
      don_vi = COALESCE(p_worker->>'don_vi', don_vi),
      gioi_tinh = COALESCE(p_worker->>'gioi_tinh', gioi_tinh),
      ngay_sinh = COALESCE(p_worker->>'ngay_sinh', ngay_sinh),
      so_dien_thoai = COALESCE(p_worker->>'so_dien_thoai', so_dien_thoai),
      day = v_day,
      phong_so = v_room,
      giuong = v_bed,
      cccd = COALESCE(p_worker->>'cccd', cccd),
      ho_khau_tinh = COALESCE(p_worker->>'ho_khau_tinh', ho_khau_tinh),
      to_truong = COALESCE(p_worker->>'to_truong', to_truong),
      sdt_to_truong = COALESCE(p_worker->>'sdt_to_truong', sdt_to_truong),
      ngay_vao_ktx = COALESCE(p_worker->>'ngay_vao_ktx', ngay_vao_ktx),
      ngay_ra_ktx = CASE WHEN p_worker ? 'ngay_ra_ktx' THEN NULLIF(TRIM(COALESCE(p_worker->>'ngay_ra_ktx', '')), '') ELSE ngay_ra_ktx END,
      ghi_chu = COALESCE(p_worker->>'ghi_chu', ghi_chu),
      avatar = CASE WHEN p_worker ? 'avatar' THEN COALESCE(p_worker->>'avatar', '') ELSE avatar END,
      tam_tru_status = COALESCE(NULLIF(p_worker->>'tam_tru_status', ''), tam_tru_status),
      cccd_ngay_cap = COALESCE(p_worker->>'cccd_ngay_cap', cccd_ngay_cap),
      cccd_ngay_het_han = COALESCE(p_worker->>'cccd_ngay_het_han', cccd_ngay_het_han),
      cccd_noi_cap = COALESCE(p_worker->>'cccd_noi_cap', cccd_noi_cap),
      cmnd_cu = COALESCE(p_worker->>'cmnd_cu', cmnd_cu),
      dan_toc = COALESCE(p_worker->>'dan_toc', dan_toc),
      quoc_tich = COALESCE(p_worker->>'quoc_tich', quoc_tich),
      que_quan = COALESCE(p_worker->>'que_quan', que_quan),
      nghe_nghiep = COALESCE(p_worker->>'nghe_nghiep', nghe_nghiep),
      tam_tru_loai = COALESCE(NULLIF(p_worker->>'tam_tru_loai', ''), tam_tru_loai),
      tam_tru_ngay_dk = COALESCE(p_worker->>'tam_tru_ngay_dk', tam_tru_ngay_dk),
      tam_tru_het_han = COALESCE(p_worker->>'tam_tru_het_han', tam_tru_het_han),
      ngay_du_kien_ra = COALESCE(p_worker->>'ngay_du_kien_ra', ngay_du_kien_ra),
      tam_tru_ma_ho_so = COALESCE(p_worker->>'tam_tru_ma_ho_so', tam_tru_ma_ho_so),
      ho_khau_moi = CASE WHEN p_worker ? 'ho_khau_moi' THEN COALESCE(p_worker->>'ho_khau_moi', '') ELSE ho_khau_moi END,
      que_quan_moi = CASE WHEN p_worker ? 'que_quan_moi' THEN COALESCE(p_worker->>'que_quan_moi', '') ELSE que_quan_moi END,
      dia_chi_status = CASE WHEN p_worker ? 'dia_chi_status' THEN COALESCE(p_worker->>'dia_chi_status', '') ELSE dia_chi_status END
    WHERE id = v_id
    RETURNING * INTO v_saved;
  END IF;

  -- Synchronize public.beds atomically inside the exact same transaction
  IF to_regclass('public.beds') IS NOT NULL THEN
    UPDATE public.beds
    SET status = 'empty',
        worker_id = NULL,
        ho_va_ten = NULL,
        ma_nv = NULL
    WHERE worker_id::text = v_id::text
      AND status <> 'maintenance'
      AND NOT (
        v_bed <> ''
        AND LOWER(TRIM(ktx)) = LOWER(v_saved.ktx)
        AND LOWER(TRIM(day)) = LOWER(v_saved.day)
        AND public.normalize_room_canonical(phong_so) = v_saved.phong_so
        AND public.normalize_bed_canonical(giuong) = v_saved.giuong
      );

    IF v_saved.ktx <> '' AND v_saved.day <> '' AND v_saved.phong_so <> '' AND v_saved.giuong <> '' THEN
      IF v_bed_id IS NOT NULL THEN
        UPDATE public.beds
        SET status = 'occupied',
            worker_id = v_id::text,
            ho_va_ten = v_saved.ho_va_ten,
            ma_nv = NULLIF(v_saved.ma_nv, '')
        WHERE id::text = v_bed_id;
      ELSE
        INSERT INTO public.beds (ktx, day, phong_so, giuong, status, worker_id, ho_va_ten, ma_nv)
        VALUES (v_saved.ktx, v_saved.day, v_saved.phong_so, v_saved.giuong, 'occupied', v_id::text, v_saved.ho_va_ten, NULLIF(v_saved.ma_nv, ''))
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;

  -- Preserve entry event in worker_entry_log for accurate same-day fluctuation
  IF v_mode = 'insert' AND to_regclass('public.worker_entry_log') IS NOT NULL THEN
    INSERT INTO public.worker_entry_log (worker_id, ho_va_ten, ma_nv, ktx, day, entered_at)
    SELECT v_id::text, v_saved.ho_va_ten, NULLIF(v_saved.ma_nv, ''), v_saved.ktx, v_saved.day, COALESCE(v_saved.created_at, NOW())
    WHERE NOT EXISTS (
      SELECT 1 FROM public.worker_entry_log el
      WHERE el.worker_id::text = v_id::text
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'worker', to_jsonb(v_saved)
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Dữ liệu bị trùng (CCCD hoặc giường đã tồn tại trên hệ thống).');
  WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.save_worker_atomic(TEXT, JSONB, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_worker_atomic(TEXT, JSONB, TIMESTAMPTZ) TO authenticated;

-- 3. Partial & Composite Anti-Overload Indexes for 6,000+ Scale & Multi-User Concurrency
DO $$
BEGIN
  -- Active workers partial indexes (server-side filtered pagination & instant delta sync)
  IF to_regclass('public.workers') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_workers_active_id
      ON public.workers (id)
      WHERE (ngay_ra_ktx IS NULL OR ngay_ra_ktx = '');

    CREATE INDEX IF NOT EXISTS idx_workers_active_updated_at
      ON public.workers (updated_at DESC)
      WHERE (ngay_ra_ktx IS NULL OR ngay_ra_ktx = '');

    CREATE INDEX IF NOT EXISTS idx_workers_active_ktx_day_room
      ON public.workers (ktx, day, phong_so)
      WHERE (ngay_ra_ktx IS NULL OR ngay_ra_ktx = '');
  END IF;

  -- Beds composite & maintenance-only partial index
  IF to_regclass('public.beds') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_beds_ktx_day_status
      ON public.beds (ktx, day, status);

    CREATE INDEX IF NOT EXISTS idx_beds_maintenance_only
      ON public.beds (ktx, day, phong_so)
      WHERE (status = 'maintenance');
  END IF;

  -- Pending QR registrations partial index
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_worker_registrations_pending
      ON public.worker_registrations (created_at DESC)
      WHERE (status = 'pending');
  END IF;

  -- Active maintenance tickets partial index
  IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_maintenance_tickets_active_priority
      ON public.maintenance_tickets (priority, created_at DESC)
      WHERE (status IN ('open', 'in_progress'));
  END IF;

  -- Audit logs descending timestamp index for fast paginated reads
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp_desc
      ON public.audit_logs (timestamp DESC);
  END IF;
END $$;

-- 4. Refresh planner statistics immediately so PostgreSQL picks up new partial indexes
ANALYZE public.workers;
ANALYZE public.beds;
ANALYZE public.facilities;
