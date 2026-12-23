-- ============================================================================
-- KTX PHUOC VINH TAY — SAFE DATABASE AUDIT & MISSING SCHEMA SUPPLEMENT
-- File: supabase/migrations/20261223150000_db_health_audit_and_missing_schema_safe.sql
-- ============================================================================
-- Mục đích:
--   1. Hoàn tất an toàn 4 hạng mục Giai đoạn 4 còn thiếu trên Trung Tâm Sức Khỏe CSDL
--      (từ 19/23 = 94% -> 23/23 = 100%) mà KHÔNG ghi đè các hàm đang vận hành:
--        - Giữ nguyên save_worker_atomic() v3 (20261215 + 20261216)
--        - Giữ nguyên delete_workers_atomic() (bảo toàn mã MD5 của pvt_stay v1/v2)
--        - Giữ nguyên approve_checkout_remove_worker(), batch_assign_workers_atomic(),
--          swap_worker_beds_atomic() và can_access_block() (20261222)
--   2. Bổ sung an toàn các bảng/cột/hàm mà mã nguồn mới (Hub V2 & pvt_stay) tham chiếu
--      nhưng còn thiếu trong lịch sử supabase/migrations/:
--        - public.ktx_zones.hub_default & trạng thái 'hidden'
--        - public.ktx_zone_events (RLS chỉ Admin đọc, ghi qua RPC)
--        - public.ktx_zone_transition(UUID, TEXT, TEXT, TEXT)
--        - ktx_internal.zone_key(TEXT) (chỉ tạo nếu chưa có)
--        - public.bed_history (chỉ tạo nếu chưa có, có RLS)
--        - public.workers.deleted_at (chỉ tạo nếu chưa có)
--
-- An toàn: 100% idempotent (có thể chạy lại nhiều lần không lỗi, không mất dữ liệu).
-- ============================================================================

SET LOCAL lock_timeout = '5s';

-- ════════════════════════════════════════════════════════════════════════════
-- 1. BỔ SUNG CỘT CẦN THIẾT (KHÔNG GHI ĐÈ DỮ LIỆU)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  END IF;
  IF to_regclass('public.beds') IS NOT NULL THEN
    ALTER TABLE public.beds ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  END IF;
  IF to_regclass('public.facilities') IS NOT NULL THEN
    ALTER TABLE public.facilities ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 2. HÀM CHUẨN HÓA DỮ LIỆU CHUẨN (CHỈ TẠO NẾU CHƯA CÓ)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regprocedure('public.normalize_ktx_canonical(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_ktx_canonical(p_text TEXT)
      RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $body$
      DECLARE
        v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
        v_m TEXT[];
      BEGIN
        IF v_s = '' THEN RETURN ''; END IF;
        IF v_s ~* '^ktx\s*\d+$' THEN
          v_m := REGEXP_MATCH(v_s, '^ktx\s*(\d+)$', 'i');
          RETURN 'KTX ' || v_m[1];
        END IF;
        RETURN v_s;
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.normalize_day_canonical(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_day_canonical(p_text TEXT)
      RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $body$
      DECLARE
        v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
        v_rest TEXT;
      BEGIN
        IF v_s = '' THEN RETURN ''; END IF;
        IF v_s ~ '^\d+$' THEN RETURN 'Dãy ' || v_s; END IF;
        IF v_s ~* '^(?:dãy|day)\s+' THEN
          v_rest := TRIM(REGEXP_REPLACE(v_s, '^(?:dãy|day)\s+', '', 'i'));
          IF v_rest <> '' THEN RETURN 'Dãy ' || v_rest; END IF;
        END IF;
        RETURN v_s;
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.normalize_room_canonical(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_room_canonical(p_text TEXT)
      RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $body$
      DECLARE
        v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
        v_clean TEXT;
      BEGIN
        IF v_s = '' THEN RETURN ''; END IF;
        v_clean := v_s;
        IF v_clean ~* '^(?:phòng|phong|p[.\s]*)\s*(?:ở\s*)?\d+[a-z]?$' THEN
          v_clean := TRIM(REGEXP_REPLACE(v_clean, '^(?:phòng|phong|p[.\s]*)\s*(?:ở\s*)?', '', 'i'));
          IF v_clean ~ '^\d+$' THEN RETURN (v_clean::INTEGER)::TEXT; END IF;
          RETURN UPPER(v_clean);
        END IF;
        IF v_clean ~ '^\d+$' THEN RETURN (v_clean::INTEGER)::TEXT; END IF;
        RETURN v_s;
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.normalize_bed_canonical(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_bed_canonical(p_text TEXT)
      RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $body$
      DECLARE
        v_s TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
        v_m TEXT[];
      BEGIN
        IF v_s = '' THEN RETURN ''; END IF;
        IF v_s ~* '^(?:giường|giuong|g[.\s\-]*)\s*\d+$' THEN
          v_m := REGEXP_MATCH(v_s, '(\d+)$');
          RETURN 'G' || (v_m[1]::INTEGER)::TEXT;
        END IF;
        IF v_s ~ '^\d+$' THEN RETURN 'G' || (v_s::INTEGER)::TEXT; END IF;
        RETURN UPPER(v_s);
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.normalize_cccd_canonical(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_cccd_canonical(p_text TEXT)
      RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $body$
      DECLARE
        v_raw TEXT := TRIM(COALESCE(p_text, ''));
        v_digits TEXT;
      BEGIN
        IF v_raw = '' THEN RETURN ''; END IF;
        v_digits := REGEXP_REPLACE(v_raw, '\D', '', 'g');
        IF v_raw !~ '[A-Za-z]' AND CHAR_LENGTH(v_digits) BETWEEN 9 AND 12 THEN
          RETURN v_digits;
        END IF;
        RETURN REGEXP_REPLACE(v_raw, '\s+', '', 'g');
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.normalize_vn_date_ddmmyyyy(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_vn_date_ddmmyyyy(p_text TEXT)
      RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $body$
      DECLARE
        v_raw TEXT := TRIM(COALESCE(p_text, ''));
        v_d DATE;
      BEGIN
        IF v_raw = '' THEN RETURN ''; END IF;
        v_d := public.parse_vn_date(v_raw);
        IF v_d IS NULL THEN RETURN v_raw; END IF;
        RETURN TO_CHAR(v_d, 'DD/MM/YYYY');
      END;
      $body$;
    $ddl$;
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 3. TRIGGER CHUẨN HÓA TỰ ĐỘNG (CHỈ TẠO NẾU CHƯA CÓ)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regprocedure('public.trg_fn_workers_canonical_normalize()') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.trg_fn_workers_canonical_normalize()
      RETURNS TRIGGER LANGUAGE plpgsql AS $body$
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

        IF COALESCE(TRIM(NEW.ngay_sinh), '') <> '' THEN
          NEW.ngay_sinh := public.normalize_vn_date_ddmmyyyy(NEW.ngay_sinh);
        END IF;
        IF COALESCE(TRIM(NEW.ngay_vao_ktx), '') <> '' THEN
          NEW.ngay_vao_ktx := public.normalize_vn_date_ddmmyyyy(NEW.ngay_vao_ktx);
        END IF;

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
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.trg_fn_beds_canonical_normalize()') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.trg_fn_beds_canonical_normalize()
      RETURNS TRIGGER LANGUAGE plpgsql AS $body$
      BEGIN
        NEW.ktx := public.normalize_ktx_canonical(NEW.ktx);
        NEW.day := public.normalize_day_canonical(NEW.day);
        NEW.phong_so := public.normalize_room_canonical(NEW.phong_so);
        NEW.giuong := public.normalize_bed_canonical(NEW.giuong);
        NEW.updated_at := NOW();
        RETURN NEW;
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regprocedure('public.trg_fn_facilities_canonical_normalize()') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.trg_fn_facilities_canonical_normalize()
      RETURNS TRIGGER LANGUAGE plpgsql AS $body$
      BEGIN
        NEW.ktx := public.normalize_ktx_canonical(NEW.ktx);
        NEW.day := public.normalize_day_canonical(NEW.day);
        NEW.phong_khu_vuc := REGEXP_REPLACE(TRIM(COALESCE(NEW.phong_khu_vuc, '')), '\s+', ' ', 'g');
        NEW.updated_at := NOW();
        RETURN NEW;
      END;
      $body$;
    $ddl$;
  END IF;

  IF to_regclass('public.workers') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = 'workers' AND t.tgname = 'trg_workers_canonical_normalize' AND NOT t.tgisinternal
     ) THEN
    CREATE TRIGGER trg_workers_canonical_normalize
      BEFORE INSERT OR UPDATE ON public.workers
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_workers_canonical_normalize();
  END IF;

  IF to_regclass('public.beds') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = 'beds' AND t.tgname = 'trg_beds_canonical_normalize' AND NOT t.tgisinternal
     ) THEN
    CREATE TRIGGER trg_beds_canonical_normalize
      BEFORE INSERT OR UPDATE ON public.beds
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_beds_canonical_normalize();
  END IF;

  IF to_regclass('public.facilities') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE c.relname = 'facilities' AND t.tgname = 'trg_facilities_canonical_normalize' AND NOT t.tgisinternal
     ) THEN
    CREATE TRIGGER trg_facilities_canonical_normalize
      BEFORE INSERT OR UPDATE ON public.facilities
      FOR EACH ROW
      EXECUTE FUNCTION public.trg_fn_facilities_canonical_normalize();
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 4. BẢO TOÀN RPC LÕI (KHÔNG GHI ĐÈ save_worker_atomic v3 & delete_workers_atomic)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regprocedure('public.save_worker_atomic(text,jsonb,timestamp with time zone)') IS NULL THEN
    RAISE NOTICE '[SAFE] public.save_worker_atomic chưa tồn tại. Trên CSDL mới, hãy chạy 20261210 -> 20261215 -> 20261216 theo đúng thứ tự.';
  END IF;
  IF to_regprocedure('public.delete_workers_atomic(uuid[],text)') IS NULL THEN
    RAISE NOTICE '[SAFE] public.delete_workers_atomic chưa tồn tại. Trên CSDL mới, hãy chạy 20261210 trước pvt_stay.';
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 5. BỔ SUNG get_dashboard_bootstrap & normalize_all_data_canonical (NẾU THIẾU)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regprocedure('public.get_dashboard_bootstrap()') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.get_dashboard_bootstrap()
      RETURNS JSONB
      LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
      AS $body$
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

        IF to_regclass('public.system_settings') IS NOT NULL THEN
          SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb) INTO v_settings FROM public.system_settings;
        END IF;

        BEGIN
          IF v_settings ? 'fluctuation_baseline_date' THEN
            v_baseline_raw := COALESCE(
              v_settings->'fluctuation_baseline_date'->>'baselineDate',
              TRIM(BOTH '"' FROM (v_settings->'fluctuation_baseline_date')::text)
            );
            IF v_baseline_raw ~ '^\d{4}-\d{2}-\d{2}$' THEN v_baseline_date := v_baseline_raw::date; END IF;
          END IF;
        EXCEPTION WHEN others THEN
          v_baseline_date := NULL;
        END;

        IF to_regclass('public.profiles') IS NOT NULL THEN
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', p.id,
            'full_name', COALESCE(p.full_name, ''),
            'email', COALESCE(p.email, ''),
            'role', COALESCE(p.role, 'staff'),
            'assigned_blocks', COALESCE(p.assigned_blocks, ARRAY[]::text[])
          ) ORDER BY p.full_name ASC), '[]'::jsonb)
          INTO v_profiles FROM public.profiles p;
        END IF;

        IF to_regclass('public.beds') IS NOT NULL THEN
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', b.id,
            'ktx', COALESCE(b.ktx, ''),
            'day', COALESCE(b.day, ''),
            'phong_so', COALESCE(b.phong_so, ''),
            'giuong', COALESCE(b.giuong, '')
          )), '[]'::jsonb)
          INTO v_maint_beds FROM public.beds b WHERE b.status = 'maintenance';
        END IF;

        IF to_regclass('public.maintenance_tickets') IS NOT NULL THEN
          SELECT COUNT(*)::INT INTO v_open_tickets
          FROM public.maintenance_tickets WHERE status IN ('open', 'in_progress');
        END IF;

        IF v_is_staff THEN
          IF to_regclass('public.worker_registrations') IS NOT NULL THEN
            SELECT
              COUNT(*) FILTER (WHERE COALESCE(ghi_chu, '') NOT LIKE '[CHECKOUT]%')::INT,
              COUNT(*) FILTER (WHERE COALESCE(ghi_chu, '') LIKE '[CHECKOUT]%')::INT
            INTO v_pending_reg, v_pending_chk
            FROM public.worker_registrations WHERE status = 'pending';
          END IF;

          IF v_baseline_date IS NULL OR v_today >= v_baseline_date THEN
            IF to_regclass('public.workers') IS NOT NULL AND to_regclass('public.worker_entry_log') IS NOT NULL THEN
              SELECT COUNT(DISTINCT wid)::INT INTO v_entered_today
              FROM (
                SELECT w.id::text AS wid FROM public.workers w
                WHERE w.created_at IS NOT NULL AND (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
                UNION
                SELECT COALESCE(NULLIF(el.worker_id::text, ''), el.id::text) AS wid FROM public.worker_entry_log el
                WHERE el.entered_at IS NOT NULL AND (el.entered_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today
              ) entries;
            ELSIF to_regclass('public.workers') IS NOT NULL THEN
              SELECT COUNT(*)::INT INTO v_entered_today
              FROM public.workers w
              WHERE w.created_at IS NOT NULL AND (w.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_today;
            END IF;

            IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
              SELECT COUNT(DISTINCT COALESCE(NULLIF(worker_id::text, ''), id::text))::INT INTO v_left_today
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
          'pending_qr', jsonb_build_object('registrations', v_pending_reg, 'checkouts', v_pending_chk),
          'today_fluctuation', jsonb_build_object('date', v_today_iso, 'entered', v_entered_today, 'left', v_left_today)
        );
      END;
      $body$;
    $ddl$;
    REVOKE ALL ON FUNCTION public.get_dashboard_bootstrap() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.get_dashboard_bootstrap() TO authenticated;
  END IF;

  IF to_regprocedure('public.normalize_all_data_canonical()') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.normalize_all_data_canonical()
      RETURNS JSONB
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
      AS $body$
      DECLARE
        v_workers_fixed INTEGER := 0;
        v_beds_fixed INTEGER := 0;
        v_facilities_fixed INTEGER := 0;
        v_garbage_beds_removed INTEGER := 0;
      BEGIN
        IF NOT public.is_admin_user() THEN
          RETURN jsonb_build_object('ok', false, 'error', 'Chỉ Quản trị viên mới được phép chạy chuẩn hóa dữ liệu toàn hệ thống.');
        END IF;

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
      $body$;
    $ddl$;
    REVOKE ALL ON FUNCTION public.normalize_all_data_canonical() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.normalize_all_data_canonical() TO authenticated;
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 6. BỔ SUNG 7 CHỈ MỤC HIỆU NĂNG GIAI ĐOẠN 4 (IF NOT EXISTS)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'timestamp'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp_desc ON public.audit_logs ("timestamp" DESC);
    ELSIF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'created_at'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp_desc ON public.audit_logs (created_at DESC);
    END IF;
  END IF;

  IF to_regclass('public.worker_stay_history') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'worker_stay_history' AND column_name = 'archived_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_worker_stay_history_archived_desc ON public.worker_stay_history (archived_at DESC);
  END IF;

  IF to_regclass('public.worker_deletion_log') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'worker_deletion_log' AND column_name = 'deleted_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_worker_deletion_log_deleted_desc ON public.worker_deletion_log (deleted_at DESC);
  END IF;

  IF to_regclass('public.worker_entry_log') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'worker_entry_log' AND column_name = 'entered_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_worker_entry_log_entered_desc ON public.worker_entry_log (entered_at DESC);
  END IF;

  IF to_regclass('public.beds') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_beds_status_loc ON public.beds (status, ktx, day, phong_so);
  END IF;

  IF to_regclass('public.facilities') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'facilities' AND column_name = 'room_type'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'facilities' AND column_name = 'is_visible'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_facilities_type_vis_loc ON public.facilities (room_type, is_visible, ktx, day);
    ELSE
      CREATE INDEX IF NOT EXISTS idx_facilities_type_vis_loc ON public.facilities (ktx, day);
    END IF;
  END IF;

  IF to_regclass('public.workers') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'updated_at'
     ) THEN
    CREATE INDEX IF NOT EXISTS idx_workers_updated_at ON public.workers (updated_at DESC);
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 7. BỔ SUNG SCHEMA CÒN THIẾU CỦA HUB V2 & pvt_stay (AN TOÀN, IF NOT EXISTS)
-- ════════════════════════════════════════════════════════════════════════════

-- 7a. ktx_internal.zone_key(text) (dùng bởi pvt_stay v1/v2)
CREATE SCHEMA IF NOT EXISTS ktx_internal;
DO $$
BEGIN
  IF to_regprocedure('ktx_internal.zone_key(text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION ktx_internal.zone_key(p_text TEXT)
      RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $body$
        SELECT LOWER(REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g'));
      $body$;
    $ddl$;
  END IF;
END $$;
GRANT USAGE ON SCHEMA ktx_internal TO authenticated;
GRANT EXECUTE ON FUNCTION ktx_internal.zone_key(TEXT) TO authenticated;

-- 7b. public.bed_history (dùng bởi pvt_stay v1 action 'history')
CREATE TABLE IF NOT EXISTS public.bed_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bed_id UUID NOT NULL,
  ktx TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  event_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor UUID
);
CREATE INDEX IF NOT EXISTS idx_bed_history_bed_at ON public.bed_history (bed_id, event_at DESC);
ALTER TABLE public.bed_history ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bed_history' AND policyname = 'bed_history_select_scoped'
  ) THEN
    CREATE POLICY "bed_history_select_scoped"
      ON public.bed_history FOR SELECT TO authenticated
      USING (public.can_access_block(ktx, day));
  END IF;
END $$;

-- 7c. ktx_zones.hub_default & cho phép status = 'hidden'
DO $$
DECLARE
  v_con RECORD;
BEGIN
  IF to_regclass('public.ktx_zones') IS NOT NULL THEN
    ALTER TABLE public.ktx_zones ADD COLUMN IF NOT EXISTS hub_default BOOLEAN NOT NULL DEFAULT FALSE;

    -- Mở rộng CHECK constraint trên cột status để chấp nhận 'hidden' (nếu constraint cũ chưa có)
    FOR v_con IN
      SELECT c.conname, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'ktx_zones'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%status%'
        AND pg_get_constraintdef(c.oid) NOT ILIKE '%hidden%'
    LOOP
      EXECUTE format('ALTER TABLE public.ktx_zones DROP CONSTRAINT %I', v_con.conname);
      ALTER TABLE public.ktx_zones
        ADD CONSTRAINT ktx_zones_status_check
        CHECK (status IN ('active', 'onboarding', 'hidden', 'archived'));
    END LOOP;
  END IF;
END $$;

-- 7d. Bảng nhật ký public.ktx_zone_events (ZonePublish.tsx)
CREATE TABLE IF NOT EXISTS public.ktx_zone_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id UUID REFERENCES public.ktx_zones(id) ON DELETE SET NULL,
  zone_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('hide', 'activate', 'default')),
  reason TEXT NOT NULL DEFAULT '',
  rooms INTEGER NOT NULL DEFAULT 0,
  capacity INTEGER NOT NULL DEFAULT 0,
  actor_id UUID,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ktx_zone_events_changed_at ON public.ktx_zone_events (changed_at DESC);
ALTER TABLE public.ktx_zone_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ktx_zone_events' AND policyname = 'ktx_zone_events_select_admin'
  ) THEN
    CREATE POLICY "ktx_zone_events_select_admin"
      ON public.ktx_zone_events FOR SELECT TO authenticated
      USING (public.is_admin_user());
  END IF;
END $$;

-- 7e. RPC public.ktx_zone_transition (ZonePublish.tsx — chỉ tạo nếu chưa có)
DO $$
BEGIN
  IF to_regprocedure('public.ktx_zone_transition(uuid,text,text,text)') IS NULL THEN
    EXECUTE $ddl$
      CREATE FUNCTION public.ktx_zone_transition(
        p_zone UUID,
        p_expected TEXT,
        p_action TEXT,
        p_reason TEXT
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_zone public.ktx_zones%ROWTYPE;
        v_reason TEXT := LEFT(TRIM(COALESCE(p_reason, '')), 120);
        v_action TEXT := LOWER(TRIM(COALESCE(p_action, '')));
        v_rooms INTEGER := 0;
        v_capacity INTEGER := 0;
        v_active_zones INTEGER := 0;
        v_residents INTEGER := 0;
        v_occupied_beds INTEGER := 0;
        v_pending_qr INTEGER := 0;
        v_holds INTEGER := 0;
      BEGIN
        IF auth.uid() IS NULL OR NOT public.is_admin_user() THEN
          RAISE EXCEPTION 'Chỉ Quản trị viên mới được phép thay đổi trạng thái khu KTX toàn hệ thống.';
        END IF;

        IF v_reason = '' THEN
          RAISE EXCEPTION 'Vui lòng nhập lý do thay đổi.';
        END IF;

        IF v_action NOT IN ('hide', 'activate', 'default') THEN
          RAISE EXCEPTION 'Thao tác không hợp lệ.';
        END IF;

        SELECT * INTO v_zone
        FROM public.ktx_zones
        WHERE id = p_zone
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Không tìm thấy khu KTX.';
        END IF;

        IF v_zone.status IS DISTINCT FROM p_expected THEN
          RAISE EXCEPTION 'Trạng thái khu KTX vừa thay đổi. Vui lòng tải lại trước khi thử lại.';
        END IF;

        IF to_regclass('public.facilities') IS NOT NULL THEN
          SELECT
            COUNT(*) FILTER (WHERE COALESCE((to_jsonb(f)->>'room_type'), 'accommodation') <> 'functional' AND COALESCE((to_jsonb(f)->>'is_visible')::boolean, TRUE))::INT,
            COALESCE(SUM(CASE WHEN COALESCE((to_jsonb(f)->>'room_type'), 'accommodation') <> 'functional' AND COALESCE((to_jsonb(f)->>'is_visible')::boolean, TRUE) THEN GREATEST(COALESCE(f.giuong, 0), 0) ELSE 0 END), 0)::INT
          INTO v_rooms, v_capacity
          FROM public.facilities f
          WHERE ktx_internal.zone_key(f.ktx) = ktx_internal.zone_key(v_zone.name)
             OR ktx_internal.zone_key(f.ktx) = ANY(SELECT ktx_internal.zone_key(a) FROM unnest(COALESCE(v_zone.aliases, '{}')) AS a);
        END IF;

        IF v_action = 'hide' THEN
          IF v_zone.hub_default THEN
            RAISE EXCEPTION 'Hãy chọn khu mặc định khác trước khi tạm ẩn khu này.';
          END IF;

          SELECT COUNT(*)::INT INTO v_active_zones
          FROM public.ktx_zones
          WHERE status = 'active' AND id <> v_zone.id;
          IF v_active_zones < 1 THEN
            RAISE EXCEPTION 'Cần giữ ít nhất một khu KTX đang hoạt động.';
          END IF;

          IF to_regclass('public.workers') IS NOT NULL THEN
            SELECT COUNT(*)::INT INTO v_residents
            FROM public.workers w
            WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
              AND (
                ktx_internal.zone_key(w.ktx) = ktx_internal.zone_key(v_zone.name)
                OR ktx_internal.zone_key(w.ktx) = ANY(SELECT ktx_internal.zone_key(a) FROM unnest(COALESCE(v_zone.aliases, '{}')) AS a)
              );
            IF v_residents > 0 THEN
              RAISE EXCEPTION 'Không thể tạm ẩn khi vẫn còn % người đang lưu trú.', v_residents;
            END IF;
          END IF;

          IF to_regclass('public.beds') IS NOT NULL THEN
            SELECT COUNT(*)::INT INTO v_occupied_beds
            FROM public.beds b
            WHERE (b.status = 'occupied' OR b.worker_id IS NOT NULL)
              AND (
                ktx_internal.zone_key(b.ktx) = ktx_internal.zone_key(v_zone.name)
                OR ktx_internal.zone_key(b.ktx) = ANY(SELECT ktx_internal.zone_key(a) FROM unnest(COALESCE(v_zone.aliases, '{}')) AS a)
              );
            IF v_occupied_beds > 0 THEN
              RAISE EXCEPTION 'Không thể tạm ẩn khi vẫn còn % giường đang có người.', v_occupied_beds;
            END IF;
          END IF;

          IF to_regclass('public.worker_registrations') IS NOT NULL THEN
            SELECT COUNT(*)::INT INTO v_pending_qr
            FROM public.worker_registrations r
            WHERE r.status = 'pending'
              AND (
                ktx_internal.zone_key(r.ktx) = ktx_internal.zone_key(v_zone.name)
                OR ktx_internal.zone_key(r.ktx) = ANY(SELECT ktx_internal.zone_key(a) FROM unnest(COALESCE(v_zone.aliases, '{}')) AS a)
              );
            IF v_pending_qr > 0 THEN
              RAISE EXCEPTION 'Không thể tạm ẩn khi vẫn còn % hồ sơ QR chờ duyệt.', v_pending_qr;
            END IF;
          END IF;

          IF to_regclass('public.bed_reservations') IS NOT NULL THEN
            SELECT COUNT(*)::INT INTO v_holds
            FROM public.bed_reservations br
            WHERE br.status = 'active'
              AND (
                ktx_internal.zone_key(br.ktx) = ktx_internal.zone_key(v_zone.name)
                OR ktx_internal.zone_key(br.ktx) = ANY(SELECT ktx_internal.zone_key(a) FROM unnest(COALESCE(v_zone.aliases, '{}')) AS a)
              );
            IF v_holds > 0 THEN
              RAISE EXCEPTION 'Không thể tạm ẩn khi vẫn còn % giường đang giữ chỗ.', v_holds;
            END IF;
          END IF;

          UPDATE public.ktx_zones
          SET status = 'hidden', updated_at = NOW()
          WHERE id = v_zone.id;

        ELSIF v_action = 'activate' THEN
          UPDATE public.ktx_zones
          SET status = 'active', updated_at = NOW()
          WHERE id = v_zone.id;

        ELSIF v_action = 'default' THEN
          IF v_zone.status <> 'active' THEN
            RAISE EXCEPTION 'Chỉ có thể đặt khu đang hoạt động làm mặc định chung.';
          END IF;
          UPDATE public.ktx_zones
          SET hub_default = FALSE, updated_at = NOW()
          WHERE hub_default = TRUE AND id <> v_zone.id;
          UPDATE public.ktx_zones
          SET hub_default = TRUE, updated_at = NOW()
          WHERE id = v_zone.id;
        END IF;

        INSERT INTO public.ktx_zone_events (zone_id, zone_name, action, reason, rooms, capacity, actor_id, changed_at)
        VALUES (v_zone.id, v_zone.name, v_action, v_reason, v_rooms, v_capacity, auth.uid(), NOW());

        RETURN jsonb_build_object('ok', true, 'zone_id', v_zone.id, 'action', v_action);
      END;
      $body$;
    $ddl$;
    REVOKE ALL ON FUNCTION public.ktx_zone_transition(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.ktx_zone_transition(UUID, TEXT, TEXT, TEXT) TO authenticated;
  END IF;
END $$;

-- ════════════════════════════════════════════════════════════════════════════
-- 8. CẬP NHẬT run_database_health_audit() LÊN ĐỦ 23 HẠNG MỤC KIỂM TOÁN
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
          AND policyname IN ('shift_handover_update_sealed', 'shift_handover_update_scoped')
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

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'cccd', norm_cccd, 'count', cnt, 'names', names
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
    GROUP BY 1 HAVING COUNT(*) > 1 LIMIT 20
  ) d;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'ma_nv', norm_manv, 'count', cnt, 'names', names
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
    GROUP BY 1 HAVING COUNT(*) > 1 LIMIT 20
  ) d;

  SELECT
    COUNT(*) FILTER (
      WHERE (COALESCE(TRIM(ngay_sinh), '') <> '' AND ngay_sinh IS DISTINCT FROM public.normalize_vn_date_ddmmyyyy(ngay_sinh))
         OR (COALESCE(TRIM(ngay_vao_ktx), '') <> '' AND ngay_vao_ktx IS DISTINCT FROM public.normalize_vn_date_ddmmyyyy(ngay_vao_ktx))
    )::INT,
    COUNT(*) FILTER (WHERE cccd IS DISTINCT FROM public.normalize_cccd_canonical(cccd))::INT,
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
    SELECT COUNT(*)::INT INTO v_orphan_beds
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

    SELECT COUNT(*)::INT INTO v_unlinked_workers
    FROM public.workers w
    WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
      AND TRIM(COALESCE(w.ktx, '')) <> ''
      AND TRIM(COALESCE(w.day, '')) <> ''
      AND TRIM(COALESCE(w.phong_so, '')) <> ''
      AND TRIM(COALESCE(w.giuong, '')) <> ''
      AND NOT EXISTS (
        SELECT 1 FROM public.beds b
        WHERE b.worker_id::text = w.id::text AND b.status = 'occupied'
      );

    SELECT COUNT(*)::INT INTO v_garbage_beds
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
    FROM public.bed_reservations WHERE status = 'active' AND expected_date < v_today;
  END IF;

  IF to_regclass('public.attendance_sessions') IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_stale_sessions
    FROM public.attendance_sessions
    WHERE is_active = TRUE AND session_date::text < TO_CHAR(v_today - 2, 'YYYY-MM-DD');
  END IF;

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

NOTIFY pgrst, 'reload schema';
