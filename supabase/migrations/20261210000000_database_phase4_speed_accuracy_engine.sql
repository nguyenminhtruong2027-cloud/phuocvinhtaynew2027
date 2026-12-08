-- ============================================================================
-- KTX PHUOC VINH TAY — DATABASE PHASE 4 UPGRADE (SPEED + ACCURACY + SCALE)
-- ============================================================================
-- Mục tiêu:
--   Gói 1 (Tốc độ):
--     - RPC get_dashboard_bootstrap(): gom settings, profiles, pending QR,
--       giường bảo trì & biến động trong ngày về 1 lượt gọi duy nhất.
--     - Bổ sung chỉ mục (Index) tăng tốc truy vấn, phân trang & báo cáo.
--   Gói 2 (Chuẩn hóa & Chính xác tuyệt đối):
--     - Trigger BEFORE INSERT/UPDATE chuẩn hóa tự động KTX, Dãy, Phòng, Giường,
--       số CCCD và ngày tháng DD/MM/YYYY trên workers, beds, facilities.
--     - Giao dịch nguyên tử save_worker_atomic() (kèm khóa giường FOR UPDATE &
--       Optimistic Locking chống ghi đè đồng thời) và delete_workers_atomic().
--     - RPC normalize_all_data_canonical(): chuẩn hóa dữ liệu cũ + dọn giường rác.
--   Gói 3 (Vận hành bền vững & Giám sát):
--     - Mở rộng run_database_health_audit() kiểm tra 4 hạng mục Phase 4 & đếm
--       bản ghi sai chuẩn ngày/CCCD/vị trí/rác để sửa 1 chạm.
--
-- An toàn: 100% idempotent (có thể chạy lại nhiều lần không lỗi).
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- 1. BỔ SUNG CỘT updated_at ĐỂ CHỐNG XUNG ĐỘT GHI ĐÈ (OPTIMISTIC LOCKING)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  END IF;
  IF to_regclass('public.beds') IS NOT NULL THEN
    ALTER TABLE public.beds ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  END IF;
  IF to_regclass('public.facilities') IS NOT NULL THEN
    ALTER TABLE public.facilities ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. HÀM CHUẨN HÓA DỮ LIỆU CHUẨN (SINGLE SOURCE OF TRUTH)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.normalize_ktx_canonical(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
  v_m TEXT[];
BEGIN
  IF v_s = '' THEN
    RETURN '';
  END IF;
  IF v_s ~* '^ktx\s*\d+$' THEN
    v_m := REGEXP_MATCH(v_s, '^ktx\s*(\d+)$', 'i');
    RETURN 'KTX ' || v_m[1];
  END IF;
  RETURN v_s;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_day_canonical(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
  v_rest TEXT;
BEGIN
  IF v_s = '' THEN
    RETURN '';
  END IF;
  IF v_s ~ '^\d+$' THEN
    RETURN 'Dãy ' || v_s;
  END IF;
  IF v_s ~* '^(?:dãy|day)\s+' THEN
    v_rest := TRIM(REGEXP_REPLACE(v_s, '^(?:dãy|day)\s+', '', 'i'));
    IF v_rest <> '' THEN
      RETURN 'Dãy ' || v_rest;
    END IF;
  END IF;
  RETURN v_s;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_room_canonical(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
  v_clean TEXT;
BEGIN
  IF v_s = '' THEN
    RETURN '';
  END IF;
  v_clean := v_s;
  -- Strip leading "Phòng " / "Phong " / "P." only if followed by a room number/code containing digits
  IF v_clean ~* '^(?:phòng|phong|p[.\s]*)\s*(?:ở\s*)?\d+[a-z]?$' THEN
    v_clean := TRIM(REGEXP_REPLACE(v_clean, '^(?:phòng|phong|p[.\s]*)\s*(?:ở\s*)?', '', 'i'));
    IF v_clean ~ '^\d+$' THEN
      RETURN (v_clean::INTEGER)::TEXT;
    END IF;
    RETURN UPPER(v_clean);
  END IF;
  IF v_clean ~ '^\d+$' THEN
    RETURN (v_clean::INTEGER)::TEXT;
  END IF;
  RETURN v_s;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_bed_canonical(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
  v_m TEXT[];
BEGIN
  IF v_s = '' THEN
    RETURN '';
  END IF;
  IF v_s ~* '^(?:giường|giuong|g[.\s\-]*)\s*\d+$' THEN
    v_m := REGEXP_MATCH(v_s, '(\d+)$');
    RETURN 'G' || (v_m[1]::INTEGER)::TEXT;
  END IF;
  IF v_s ~ '^\d+$' THEN
    RETURN 'G' || (v_s::INTEGER)::TEXT;
  END IF;
  RETURN UPPER(v_s);
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_cccd_canonical(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_text, ''));
  v_digits TEXT;
BEGIN
  IF v_raw = '' THEN
    RETURN '';
  END IF;
  v_digits := REGEXP_REPLACE(v_raw, '\D', '', 'g');
  -- If it looks like a Vietnamese CCCD/CMND (9..12 digits) and has no letters, store clean digits
  IF v_raw !~ '[A-Za-z]' AND CHAR_LENGTH(v_digits) BETWEEN 9 AND 12 THEN
    RETURN v_digits;
  END IF;
  RETURN REGEXP_REPLACE(v_raw, '\s+', '', 'g');
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_vn_date_ddmmyyyy(p_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_text, ''));
  v_d DATE;
BEGIN
  IF v_raw = '' THEN
    RETURN '';
  END IF;
  v_d := public.parse_vn_date(v_raw);
  IF v_d IS NULL THEN
    RETURN v_raw;
  END IF;
  RETURN TO_CHAR(v_d, 'DD/MM/YYYY');
END;
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. TRIGGER CHUẨN HÓA TỰ ĐỘNG (BEFORE INSERT / UPDATE)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.trg_fn_workers_canonical_normalize()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.ho_va_ten := REGEXP_REPLACE(TRIM(COALESCE(NEW.ho_va_ten, '')), '\s+', ' ', 'g');
  NEW.ma_nv := TRIM(COALESCE(NEW.ma_nv, ''));
  NEW.don_vi := REGEXP_REPLACE(TRIM(COALESCE(NEW.don_vi, '')), '\s+', ' ', 'g');
  NEW.tieu_doan := REGEXP_REPLACE(TRIM(COALESCE(NEW.tieu_doan, '')), '\s+', ' ', 'g');
  NEW.ktx := public.normalize_ktx_canonical(NEW.ktx);
  NEW.day := public.normalize_day_canonical(NEW.day);
  NEW.phong_so := public.normalize_room_canonical(NEW.phong_so);
  NEW.giuong := public.normalize_bed_canonical(NEW.giuong);
  NEW.cccd := public.normalize_cccd_canonical(NEW.cccd);
  NEW.so_dien_thoai := REGEXP_REPLACE(TRIM(COALESCE(NEW.so_dien_thoai, '')), '\s+', '', 'g');

  -- Canonicalize Vietnamese dates to DD/MM/YYYY without losing non-empty invalid text
  IF COALESCE(TRIM(NEW.ngay_sinh), '') <> '' THEN
    NEW.ngay_sinh := public.normalize_vn_date_ddmmyyyy(NEW.ngay_sinh);
  END IF;
  IF COALESCE(TRIM(NEW.ngay_vao_ktx), '') <> '' THEN
    NEW.ngay_vao_ktx := public.normalize_vn_date_ddmmyyyy(NEW.ngay_vao_ktx);
  END IF;

  -- Extended legal date columns (Phase 3) — guarded cleanly via direct column access
  BEGIN
    IF COALESCE(TRIM(NEW.cccd_ngay_cap), '') <> '' THEN
      NEW.cccd_ngay_cap := public.normalize_vn_date_ddmmyyyy(NEW.cccd_ngay_cap);
    END IF;
    IF COALESCE(TRIM(NEW.cccd_ngay_het_han), '') <> '' THEN
      NEW.cccd_ngay_het_han := public.normalize_vn_date_ddmmyyyy(NEW.cccd_ngay_het_han);
    END IF;
    IF COALESCE(TRIM(NEW.tam_tru_ngay_dk), '') <> '' THEN
      NEW.tam_tru_ngay_dk := public.normalize_vn_date_ddmmyyyy(NEW.tam_tru_ngay_dk);
    END IF;
    IF COALESCE(TRIM(NEW.tam_tru_het_han), '') <> '' THEN
      NEW.tam_tru_het_han := public.normalize_vn_date_ddmmyyyy(NEW.tam_tru_het_han);
    END IF;
    IF COALESCE(TRIM(NEW.ngay_du_kien_ra), '') <> '' THEN
      NEW.ngay_du_kien_ra := public.normalize_vn_date_ddmmyyyy(NEW.ngay_du_kien_ra);
    END IF;
  EXCEPTION WHEN undefined_column THEN
    NULL;
  END;

  NEW.khoa_tra_cuu := NEW.ktx || '|' || NEW.day || '|' || NEW.phong_so;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_beds_canonical_normalize()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.ktx := public.normalize_ktx_canonical(NEW.ktx);
  NEW.day := public.normalize_day_canonical(NEW.day);
  NEW.phong_so := public.normalize_room_canonical(NEW.phong_so);
  NEW.giuong := public.normalize_bed_canonical(NEW.giuong);
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fn_facilities_canonical_normalize()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.ktx := public.normalize_ktx_canonical(NEW.ktx);
  NEW.day := public.normalize_day_canonical(NEW.day);
  NEW.phong_khu_vuc := REGEXP_REPLACE(TRIM(COALESCE(NEW.phong_khu_vuc, '')), '\s+', ' ', 'g');
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_workers_canonical_normalize ON public.workers;
    CREATE TRIGGER trg_workers_canonical_normalize
      BEFORE INSERT OR UPDATE ON public.workers
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_workers_canonical_normalize();
  END IF;

  IF to_regclass('public.beds') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_beds_canonical_normalize ON public.beds;
    CREATE TRIGGER trg_beds_canonical_normalize
      BEFORE INSERT OR UPDATE ON public.beds
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_beds_canonical_normalize();
  END IF;

  IF to_regclass('public.facilities') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_facilities_canonical_normalize ON public.facilities;
    CREATE TRIGGER trg_facilities_canonical_normalize
      BEFORE INSERT OR UPDATE ON public.facilities
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_facilities_canonical_normalize();
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. GIAO DỊCH NGUYÊN TỬ CÔNG NHÂN (ATOMIC SAVE + OPTIMISTIC LOCKING + ATOMIC DELETE)
-- ════════════════════════════════════════════════════════════════════════════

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
        -- Confirm the occupying worker still actively exists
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

  -- Execute INSERT or UPDATE on public.workers
  IF v_mode = 'insert' THEN
    INSERT INTO public.workers (
      id, stt, ho_va_ten, ma_nv, tieu_doan, ktx, don_vi, gioi_tinh,
      ngay_sinh, so_dien_thoai, day, phong_so, giuong, cccd, ho_khau_tinh,
      to_truong, sdt_to_truong, ngay_vao_ktx, ngay_ra_ktx, ghi_chu,
      khoa_tra_cuu, avatar, tam_tru_status,
      cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu,
      dan_toc, quoc_tich, que_quan, nghe_nghiep,
      tam_tru_loai, tam_tru_ngay_dk, tam_tru_het_han, ngay_du_kien_ra, tam_tru_ma_ho_so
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
      COALESCE(p_worker->>'tam_tru_ma_ho_so', '')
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
      tam_tru_ma_ho_so = COALESCE(p_worker->>'tam_tru_ma_ho_so', tam_tru_ma_ho_so)
    WHERE id = v_id
    RETURNING * INTO v_saved;
  END IF;

  -- Synchronize public.beds atomically inside the exact same transaction
  IF to_regclass('public.beds') IS NOT NULL THEN
    -- Release any previous bed(s) assigned to this worker that do not match the new slot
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

    -- Occupy target bed if assigned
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

  -- Preserve entry event in worker_entry_log so same-day check-in + check-out is accurately counted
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

-- Atomic Delete Workers RPC (1 round-trip: auth check + deletion log + workers delete + bed release)
CREATE OR REPLACE FUNCTION public.delete_workers_atomic(
  p_worker_ids UUID[],
  p_actor TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_ids UUID[];
  v_unauthorized_cnt INTEGER := 0;
  v_deleted_ids UUID[];
  v_released_beds INTEGER := 0;
  v_actor TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_actor, '')), ''), 'Admin');
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF NOT public.is_internal_staff_user() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Bạn không có quyền xóa hồ sơ công nhân.');
  END IF;

  SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(p_worker_ids, ARRAY[]::UUID[]))) INTO v_clean_ids;
  IF COALESCE(array_length(v_clean_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'deleted_count', 0, 'deleted_ids', '[]'::jsonb, 'released_beds', 0);
  END IF;

  -- Verify block scope for non-admins before touching any row
  IF NOT public.is_admin_user() THEN
    SELECT COUNT(*)::INT INTO v_unauthorized_cnt
    FROM public.workers w
    WHERE w.id = ANY(v_clean_ids)
      AND COALESCE(TRIM(w.ktx), '') <> ''
      AND COALESCE(TRIM(w.day), '') <> ''
      AND NOT public.can_access_block(w.ktx, w.day);

    IF v_unauthorized_cnt > 0 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', 'Không đủ quyền xóa ' || v_unauthorized_cnt || ' hồ sơ nằm ngoài khu vực phụ trách của bạn.'
      );
    END IF;
  END IF;

  -- Record worker_deletion_log (avoid duplicate log for same worker_id within last 30s)
  IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
    INSERT INTO public.worker_deletion_log (worker_id, ho_va_ten, ma_nv, ktx, day, deleted_at)
    SELECT w.id::text, w.ho_va_ten, w.ma_nv, w.ktx, w.day, v_now
    FROM public.workers w
    WHERE w.id = ANY(v_clean_ids)
      AND NOT EXISTS (
        SELECT 1 FROM public.worker_deletion_log dl
        WHERE dl.worker_id::text = w.id::text
          AND dl.deleted_at >= v_now - INTERVAL '30 seconds'
      );
  END IF;

  -- Delete workers (automatically triggers trg_workers_archive_stay_history)
  WITH deleted AS (
    DELETE FROM public.workers
    WHERE id = ANY(v_clean_ids)
    RETURNING id
  )
  SELECT COALESCE(ARRAY_AGG(id), ARRAY[]::UUID[]) INTO v_deleted_ids FROM deleted;

  -- Atomically release any beds occupied by these workers
  IF to_regclass('public.beds') IS NOT NULL THEN
    WITH released AS (
      UPDATE public.beds
      SET status = 'empty',
          worker_id = NULL,
          ho_va_ten = NULL,
          ma_nv = NULL
      WHERE worker_id::text = ANY(SELECT unnest(v_clean_ids)::text)
        AND status <> 'maintenance'
      RETURNING id
    )
    SELECT COUNT(*)::INT INTO v_released_beds FROM released;
  END IF;

  -- Release any active bed_reservations pointing to deleted workers
  IF to_regclass('public.bed_reservations') IS NOT NULL THEN
    UPDATE public.bed_reservations
    SET fulfilled_worker_id = NULL
    WHERE fulfilled_worker_id IS NOT NULL
      AND fulfilled_worker_id::text = ANY(SELECT unnest(v_clean_ids)::text);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'deleted_count', COALESCE(array_length(v_deleted_ids, 1), 0),
    'deleted_ids', to_jsonb(COALESCE(v_deleted_ids, ARRAY[]::UUID[])),
    'released_beds', v_released_beds,
    'actor', v_actor
  );
EXCEPTION WHEN others THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_workers_atomic(UUID[], TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_workers_atomic(UUID[], TEXT) TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. RPC KHỞI ĐỘNG NHANH TỔNG QUAN (1 ROUND-TRIP THAY CHO 10-14 REQUEST)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_dashboard_bootstrap()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_today_iso TEXT := TO_CHAR(v_today, 'YYYY-MM-DD');
  v_is_staff BOOLEAN := public.is_internal_staff_user();
  v_settings JSONB := '{}'::jsonb;
  v_profiles JSONB := '[]'::jsonb;
  v_maint_beds JSONB := '[]'::jsonb;
  v_pending_reg INTEGER := 0;
  v_pending_chk INTEGER := 0;
  v_entered_today INTEGER := 0;
  v_left_today INTEGER := 0;
  v_open_tickets INTEGER := 0;
  v_baseline_raw TEXT := NULL;
  v_baseline_date DATE := NULL;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Yêu cầu đăng nhập để tải dữ liệu khởi động.';
  END IF;

  -- 1. All system_settings in 1 shot
  IF to_regclass('public.system_settings') IS NOT NULL THEN
    SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
      INTO v_settings
    FROM public.system_settings;
  END IF;

  -- Parse optional fluctuation_baseline_date so Dashboard matches ReportDashboard 100%
  BEGIN
    IF v_settings ? 'fluctuation_baseline_date' THEN
      v_baseline_raw := COALESCE(
        v_settings->'fluctuation_baseline_date'->>'baselineDate',
        TRIM(BOTH '"' FROM (v_settings->'fluctuation_baseline_date')::text)
      );
      IF v_baseline_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_baseline_date := v_baseline_raw::date;
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    v_baseline_date := NULL;
  END;

  -- 2. Lightweight staff profiles
  IF to_regclass('public.profiles') IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'full_name', COALESCE(p.full_name, ''),
      'email', COALESCE(p.email, ''),
      'role', COALESCE(p.role, 'staff'),
      'assigned_blocks', COALESCE(p.assigned_blocks, ARRAY[]::text[])
    ) ORDER BY p.full_name ASC), '[]'::jsonb)
      INTO v_profiles
    FROM public.profiles p;
  END IF;

  -- 3. Maintenance beds
  IF to_regclass('public.beds') IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'ktx', COALESCE(b.ktx, ''),
      'day', COALESCE(b.day, ''),
      'phong_so', COALESCE(b.phong_so, ''),
      'giuong', COALESCE(b.giuong, '')
    )), '[]'::jsonb)
      INTO v_maint_beds
    FROM public.beds b
    WHERE b.status = 'maintenance';
  END IF;

  -- 4. Open maintenance tickets count
  IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_open_tickets
    FROM public.maintenance_tickets
    WHERE status IN ('open', 'in_progress');
  END IF;

  -- 5. Staff-only metrics (Pending QR + Today Fluctuation aligned with workerFluctuation.ts)
  IF v_is_staff THEN
    IF to_regclass('public.worker_registrations') IS NOT NULL THEN
      SELECT
        COUNT(*) FILTER (WHERE COALESCE(ghi_chu, '') NOT LIKE '[CHECKOUT]%')::INT,
        COUNT(*) FILTER (WHERE COALESCE(ghi_chu, '') LIKE '[CHECKOUT]%')::INT
      INTO v_pending_reg, v_pending_chk
      FROM public.worker_registrations
      WHERE status = 'pending';
    END IF;

    IF v_baseline_date IS NULL OR v_today >= v_baseline_date THEN
      -- Unified deduplicated "Vào hôm nay" across workers.created_at + worker_entry_log.entered_at
      IF to_regclass('public.workers') IS NOT NULL AND to_regclass('public.worker_entry_log') IS NOT NULL THEN
        SELECT COUNT(DISTINCT wid)::INT INTO v_entered_today
        FROM (
          SELECT w.id::text AS wid
          FROM public.workers w
          WHERE w.created_at IS NOT NULL
            AND (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
          UNION
          SELECT COALESCE(NULLIF(el.worker_id::text, ''), el.id::text) AS wid
          FROM public.worker_entry_log el
          WHERE el.entered_at IS NOT NULL
            AND (el.entered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
        ) entries;
      ELSIF to_regclass('public.workers') IS NOT NULL THEN
        SELECT COUNT(*)::INT INTO v_entered_today
        FROM public.workers w
        WHERE w.created_at IS NOT NULL
          AND (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today;
      END IF;

      IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
        SELECT COUNT(DISTINCT COALESCE(NULLIF(worker_id::text, ''), id::text))::INT
          INTO v_left_today
        FROM public.worker_deletion_log
        WHERE (deleted_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'server_time', NOW(),
    'today', v_today_iso,
    'settings', v_settings,
    'profiles', v_profiles,
    'maintenance_beds', v_maint_beds,
    'open_tickets_count', v_open_tickets,
    'pending_qr', jsonb_build_object(
      'registrations', v_pending_reg,
      'checkouts', v_pending_chk
    ),
    'today_fluctuation', jsonb_build_object(
      'date', v_today_iso,
      'entered', v_entered_today,
      'left', v_left_today
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_bootstrap() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_bootstrap() TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 6. RPC CHUẨN HÓA DỮ LIỆU CŨ & DỌN RÁC GIƯỜNG 1 CHẠM (ADMIN ONLY)
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.normalize_all_data_canonical()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_workers_fixed INTEGER := 0;
  v_beds_fixed INTEGER := 0;
  v_facilities_fixed INTEGER := 0;
  v_garbage_beds_removed INTEGER := 0;
BEGIN
  IF NOT public.is_admin_user() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Chỉ Quản trị viên mới được phép chạy chuẩn hóa dữ liệu toàn hệ thống.');
  END IF;

  -- 1. Remove legacy empty garbage beds (never delete beds linked to active workers)
  IF to_regclass('public.beds') IS NOT NULL THEN
    WITH removed AS (
      DELETE FROM public.beds b
      WHERE b.worker_id IS NULL
        AND b.status <> 'occupied'
        AND (
          TRIM(COALESCE(b.ktx, '')) = ''
          OR TRIM(COALESCE(b.day, '')) = ''
          OR TRIM(COALESCE(b.phong_so, '')) = ''
          OR TRIM(COALESCE(b.giuong, '')) = ''
          OR LOWER(TRIM(b.ktx)) LIKE '%tổng%'
          OR LOWER(TRIM(b.ktx)) LIKE '%tong%'
          OR LOWER(TRIM(b.ktx)) LIKE '%cơ sở vật chất%'
          OR LOWER(TRIM(b.ktx)) LIKE '%chưa phân%'
          OR LOWER(TRIM(b.ktx)) IN ('ktx 5', 'ktx 12', 'ktx 999')
          OR LOWER(TRIM(b.phong_so)) IN ('ở', 'chức năng')
          OR TRIM(b.phong_so) ~* '^\d+\s*phòng$'
        )
      RETURNING id
    )
    SELECT COUNT(*)::INT INTO v_garbage_beds_removed FROM removed;
  END IF;

  -- 2. Normalize workers (trigger automatically applies canonical formatting)
  IF to_regclass('public.workers') IS NOT NULL THEN
    WITH fixed_w AS (
      UPDATE public.workers w
      SET
        ktx = public.normalize_ktx_canonical(w.ktx),
        day = public.normalize_day_canonical(w.day),
        phong_so = public.normalize_room_canonical(w.phong_so),
        giuong = public.normalize_bed_canonical(w.giuong),
        cccd = public.normalize_cccd_canonical(w.cccd),
        ngay_sinh = CASE WHEN COALESCE(TRIM(w.ngay_sinh), '') <> '' THEN public.normalize_vn_date_ddmmyyyy(w.ngay_sinh) ELSE w.ngay_sinh END,
        ngay_vao_ktx = CASE WHEN COALESCE(TRIM(w.ngay_vao_ktx), '') <> '' THEN public.normalize_vn_date_ddmmyyyy(w.ngay_vao_ktx) ELSE w.ngay_vao_ktx END
      WHERE
        w.ktx IS DISTINCT FROM public.normalize_ktx_canonical(w.ktx)
        OR w.day IS DISTINCT FROM public.normalize_day_canonical(w.day)
        OR w.phong_so IS DISTINCT FROM public.normalize_room_canonical(w.phong_so)
        OR w.giuong IS DISTINCT FROM public.normalize_bed_canonical(w.giuong)
        OR w.cccd IS DISTINCT FROM public.normalize_cccd_canonical(w.cccd)
        OR (COALESCE(TRIM(w.ngay_sinh), '') <> '' AND w.ngay_sinh IS DISTINCT FROM public.normalize_vn_date_ddmmyyyy(w.ngay_sinh))
        OR (COALESCE(TRIM(w.ngay_vao_ktx), '') <> '' AND w.ngay_vao_ktx IS DISTINCT FROM public.normalize_vn_date_ddmmyyyy(w.ngay_vao_ktx))
      RETURNING id
    )
    SELECT COUNT(*)::INT INTO v_workers_fixed FROM fixed_w;
  END IF;

  -- 3. Normalize beds
  IF to_regclass('public.beds') IS NOT NULL THEN
    WITH fixed_b AS (
      UPDATE public.beds b
      SET
        ktx = public.normalize_ktx_canonical(b.ktx),
        day = public.normalize_day_canonical(b.day),
        phong_so = public.normalize_room_canonical(b.phong_so),
        giuong = public.normalize_bed_canonical(b.giuong)
      WHERE
        b.ktx IS DISTINCT FROM public.normalize_ktx_canonical(b.ktx)
        OR b.day IS DISTINCT FROM public.normalize_day_canonical(b.day)
        OR b.phong_so IS DISTINCT FROM public.normalize_room_canonical(b.phong_so)
        OR b.giuong IS DISTINCT FROM public.normalize_bed_canonical(b.giuong)
      RETURNING id
    )
    SELECT COUNT(*)::INT INTO v_beds_fixed FROM fixed_b;
  END IF;

  -- 4. Normalize facilities
  IF to_regclass('public.facilities') IS NOT NULL THEN
    WITH fixed_f AS (
      UPDATE public.facilities f
      SET
        ktx = public.normalize_ktx_canonical(f.ktx),
        day = public.normalize_day_canonical(f.day),
        phong_khu_vuc = REGEXP_REPLACE(TRIM(COALESCE(f.phong_khu_vuc, '')), '\s+', ' ', 'g')
      WHERE
        f.ktx IS DISTINCT FROM public.normalize_ktx_canonical(f.ktx)
        OR f.day IS DISTINCT FROM public.normalize_day_canonical(f.day)
        OR f.phong_khu_vuc IS DISTINCT FROM REGEXP_REPLACE(TRIM(COALESCE(f.phong_khu_vuc, '')), '\s+', ' ', 'g')
      RETURNING id
    )
    SELECT COUNT(*)::INT INTO v_facilities_fixed FROM fixed_f;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'workers_normalized', v_workers_fixed,
    'beds_normalized', v_beds_fixed,
    'facilities_normalized', v_facilities_fixed,
    'garbage_beds_removed', v_garbage_beds_removed,
    'ran_at', NOW()
  );
EXCEPTION WHEN others THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_all_data_canonical() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_all_data_canonical() TO authenticated;

-- ════════════════════════════════════════════════════════════════════════════
-- 7. CHỈ MỤC TĂNG TỐC TRUY VẤN & PHÂN TRANG DÀI HẠN (GÓI 1 + GÓI 3)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'timestamp'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp_desc
        ON public.audit_logs ("timestamp" DESC);
    ELSIF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'created_at'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp_desc
        ON public.audit_logs (created_at DESC);
    END IF;
  END IF;

  IF to_regclass('public.worker_stay_history') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'worker_stay_history' AND column_name = 'archived_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_worker_stay_history_archived_desc
      ON public.worker_stay_history (archived_at DESC);
  END IF;

  IF to_regclass('public.worker_deletion_log') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'worker_deletion_log' AND column_name = 'deleted_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_worker_deletion_log_deleted_desc
      ON public.worker_deletion_log (deleted_at DESC);
  END IF;

  IF to_regclass('public.worker_entry_log') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'worker_entry_log' AND column_name = 'entered_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_worker_entry_log_entered_desc
      ON public.worker_entry_log (entered_at DESC);
  END IF;

  IF to_regclass('public.beds') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_beds_status_loc
      ON public.beds (status, ktx, day, phong_so);
  END IF;

  IF to_regclass('public.facilities') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'facilities' AND column_name = 'room_type'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'facilities' AND column_name = 'is_visible'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_facilities_type_vis_loc
        ON public.facilities (room_type, is_visible, ktx, day);
    ELSE
      CREATE INDEX IF NOT EXISTS idx_facilities_type_vis_loc
        ON public.facilities (ktx, day);
    END IF;
  END IF;

  IF to_regclass('public.workers') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'updated_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_workers_updated_at
      ON public.workers (updated_at DESC);
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 8. MỞ RỘNG run_database_health_audit() KIỂM TRA PHASE 4 & ĐỘ CHUẨN DỮ LIỆU
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.run_database_health_audit()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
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
  v_unnorm_dates INTEGER := 0;
  v_unnorm_cccd INTEGER := 0;
  v_unnorm_loc INTEGER := 0;
  v_garbage_beds INTEGER := 0;
  v_counts JSONB;
  v_legal_alerts JSONB := NULL;
BEGIN
  IF NOT public.is_admin_user() THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên mới được phép kiểm tra sức khỏe cơ sở dữ liệu.';
  END IF;

  -- 1. Core tables & RLS status
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', t.name,
    'exists', (to_regclass('public.' || t.name) IS NOT NULL),
    'rls_enabled', COALESCE((
      SELECT c.relrowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = t.name
    ), false)
  )), '[]'::jsonb)
  INTO v_tables
  FROM (VALUES
    ('workers'), ('beds'), ('facilities'), ('room_units'), ('profiles'),
    ('system_settings'), ('bed_reservations'), ('worker_registrations'),
    ('checkout_requests'), ('attendance_sessions'), ('attendance_records'),
    ('maintenance_tickets'), ('worker_disciplines'), ('worker_blacklist'),
    ('duty_assignments'), ('audit_logs'), ('worker_entry_log'),
    ('worker_deletion_log'), ('worker_stay_history'),
    ('daily_occupancy_snapshots'), ('shift_handover_logs'),
    ('tam_tru_batches')
  ) AS t(name);

  -- 2. Open RLS warnings
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'table', tablename,
    'policy', policyname,
    'cmd', cmd,
    'roles', roles
  )), '[]'::jsonb)
  INTO v_open_rls_tables
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (roles::text[] && ARRAY['public', 'anon'])
    AND cmd IN ('SELECT', 'UPDATE', 'DELETE', 'ALL')
    AND tablename IN (
      'workers', 'profiles', 'beds', 'attendance_sessions', 'attendance_records',
      'worker_registrations', 'checkout_requests', 'worker_disciplines',
      'worker_blacklist', 'audit_logs', 'worker_stay_history',
      'shift_handover_logs', 'tam_tru_batches'
    );

  -- 3. Security & Architecture Readiness Checks (Phase 1 + Phase 2 + Phase 3 + Phase 4)
  v_rls_checks := jsonb_build_object(
    'attendance_locked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('attendance_sessions', 'attendance_records')
        AND (roles::text[] && ARRAY['public', 'anon'])
        AND cmd IN ('SELECT', 'ALL')
    ),
    'technician_isolated', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'workers'
        AND cmd IN ('SELECT', 'ALL')
        AND (qual = 'true' OR qual IS NULL)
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
    'storage_avatars_locked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND (roles::text[] && ARRAY['public', 'anon'])
        AND cmd IN ('ALL', 'UPDATE', 'DELETE')
        AND COALESCE(qual, '') LIKE '%worker-avatars%'
    ),
    'logs_append_only', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('audit_logs', 'worker_entry_log', 'worker_deletion_log')
        AND cmd IN ('ALL', 'UPDATE', 'DELETE')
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
    ),
    'stay_history_trigger_fixed', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = 'archive_worker_stay_before_delete'
        AND pg_get_functiondef(p.oid) LIKE '%full_name%'
        AND pg_get_functiondef(p.oid) NOT LIKE '%p.name%'
    ),
    'cron_snapshot_fixed', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = '_capture_daily_occupancy_snapshot_internal'
    ),
    'legacy_rls_cleaned', (
      EXISTS (
        SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = 'can_access_block'
          AND pg_get_functiondef(p.oid) LIKE '%staff%'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND policyname IN (
            'auth_all_beds', 'auth_write_facilities', 'auth_all_room_units',
            'auth_all_duty_assignments', 'authenticated_insert_workers',
            'authenticated_update_workers', 'authenticated_delete_workers'
          )
      )
    ),
    'shift_handover_hardened', (
      EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'shift_handover_logs'
          AND policyname = 'shift_handover_update_sealed'
      )
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'shift_handover_logs'
          AND policyname IN ('shift_handover_select', 'shift_handover_insert', 'shift_handover_update')
      )
    ),
    'storage_anon_insert_blocked', NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND (roles::text[] && ARRAY['public', 'anon'])
        AND cmd IN ('INSERT', 'ALL')
        AND (COALESCE(qual, '') LIKE '%worker-avatars%' OR COALESCE(with_check, '') LIKE '%worker-avatars%')
    ),
    'phase3_atomic_rpcs_ready', (
      EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'approve_worker_registration_atomic')
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'bulk_update_tam_tru_atomic')
    ),
    'cccd_tamtru_schema_ready', (
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'cccd_ngay_het_han'
      )
      AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'tam_tru_het_han'
      )
      AND to_regclass('public.tam_tru_batches') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_legal_expiry_alerts_summary')
    ),
    'retention_cleanup_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'run_database_retention_cleanup'
    ),
    -- Phase 4: Speed, Canonical Accuracy & Optimistic Locking
    'phase4_canonical_triggers_ready', (
      EXISTS (
        SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = 'workers' AND t.tgname = 'trg_workers_canonical_normalize' AND NOT t.tgisinternal
      )
      AND EXISTS (
        SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = 'beds' AND t.tgname = 'trg_beds_canonical_normalize' AND NOT t.tgisinternal
      )
    ),
    'phase4_atomic_worker_rpcs_ready', (
      EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'save_worker_atomic')
      AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'delete_workers_atomic')
    ),
    'phase4_dashboard_bootstrap_ready', EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'get_dashboard_bootstrap'
    ),
    'phase4_perf_indexes_ready', (
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('idx_audit_logs_timestamp_desc', 'idx_audit_logs_timestamp'))
      AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_beds_status_loc')
      AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_workers_updated_at')
    )
  );

  -- 4. Key indexes readiness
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
    ('idx_stay_history_vn_trgm_search'),
    ('idx_workers_cccd_het_han_date'),
    ('idx_workers_tam_tru_het_han_date'),
    ('idx_tam_tru_batches_created'),
    ('uniq_shift_handover_slot'),
    ('idx_audit_logs_timestamp_desc'),
    ('idx_worker_stay_history_archived_desc'),
    ('idx_worker_deletion_log_deleted_desc'),
    ('idx_worker_entry_log_entered_desc'),
    ('idx_beds_status_loc'),
    ('idx_facilities_type_vis_loc'),
    ('idx_workers_updated_at')
  ) AS idx(name);

  -- 5. Live Data Integrity & Formatting Quality checks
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

  -- Count formatting anomalies across active workers & beds
  SELECT
    COUNT(*) FILTER (
      WHERE (COALESCE(TRIM(ngay_sinh), '') <> '' AND ngay_sinh IS DISTINCT FROM public.normalize_vn_date_ddmmyyyy(ngay_sinh))
         OR (COALESCE(TRIM(ngay_vao_ktx), '') <> '' AND ngay_vao_ktx IS DISTINCT FROM public.normalize_vn_date_ddmmyyyy(ngay_vao_ktx))
    )::INT,
    COUNT(*) FILTER (
      WHERE cccd IS DISTINCT FROM public.normalize_cccd_canonical(cccd)
    )::INT,
    COUNT(*) FILTER (
      WHERE ktx IS DISTINCT FROM public.normalize_ktx_canonical(ktx)
         OR day IS DISTINCT FROM public.normalize_day_canonical(day)
         OR phong_so IS DISTINCT FROM public.normalize_room_canonical(phong_so)
         OR giuong IS DISTINCT FROM public.normalize_bed_canonical(giuong)
    )::INT
  INTO v_unnorm_dates, v_unnorm_cccd, v_unnorm_loc
  FROM public.workers
  WHERE COALESCE(TRIM(ngay_ra_ktx), '') = '';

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

    SELECT COUNT(*)::INT
      INTO v_garbage_beds
    FROM public.beds b
    WHERE b.worker_id IS NULL
      AND b.status <> 'occupied'
      AND (
        TRIM(COALESCE(b.ktx, '')) = ''
        OR TRIM(COALESCE(b.day, '')) = ''
        OR TRIM(COALESCE(b.phong_so, '')) = ''
        OR TRIM(COALESCE(b.giuong, '')) = ''
        OR LOWER(TRIM(b.ktx)) LIKE '%tổng%'
        OR LOWER(TRIM(b.ktx)) LIKE '%tong%'
        OR LOWER(TRIM(b.ktx)) LIKE '%cơ sở vật chất%'
        OR LOWER(TRIM(b.ktx)) LIKE '%chưa phân%'
        OR LOWER(TRIM(b.ktx)) IN ('ktx 5', 'ktx 12', 'ktx 999')
        OR LOWER(TRIM(b.phong_so)) IN ('ở', 'chức năng')
        OR TRIM(b.phong_so) ~* '^\d+\s*phòng$'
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
    'maintenance_tickets', CASE WHEN to_regclass('public.maintenance_tickets') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.maintenance_tickets) ELSE 0 END,
    'tam_tru_batches', CASE WHEN to_regclass('public.tam_tru_batches') IS NOT NULL THEN (SELECT COUNT(*)::INT FROM public.tam_tru_batches) ELSE 0 END
  );

  -- 7. Legal expiry summary
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_legal_expiry_alerts_summary') THEN
    v_legal_alerts := public.get_legal_expiry_alerts_summary(30, 15, 7);
  END IF;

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
      'stale_attendance_sessions', v_stale_sessions,
      'unnormalized_dates', v_unnorm_dates,
      'unnormalized_cccd', v_unnorm_cccd,
      'unnormalized_locations', v_unnorm_loc,
      'garbage_beds', v_garbage_beds
    ),
    'counts', v_counts,
    'legal_alerts', v_legal_alerts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_database_health_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.run_database_health_audit() TO authenticated;
