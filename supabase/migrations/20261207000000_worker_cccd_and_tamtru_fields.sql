-- ============================================================================
-- Migration: CCCD Metadata & Legal Residence Fields (Mẫu CT01 / ASM)
-- File: supabase/migrations/20261207000000_worker_cccd_and_tamtru_fields.sql
-- Safe to re-run (100% idempotent, text-only — zero Storage quota impact)
--
-- Scope:
--   1. Add CCCD metadata, personal identity (Mẫu CT01 / ASM), and temporary
--      residence lifecycle columns to public.workers, public.worker_registrations,
--      and public.worker_stay_history.
--   2. Update archive_worker_stay_before_delete() trigger function to preserve
--      the new CCCD & temporary residence fields on worker checkout/deletion.
--   3. Add partial indexes for CCCD expiry & temporary residence expiry monitoring.
-- ============================================================================

-- ════════════════════════════════════════════════════════════════════════════
-- 1. ADD COLUMNS TO public.workers
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.workers') IS NOT NULL THEN
    -- Nhóm 1: Thông tin thẻ CCCD
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cccd_ngay_cap TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cccd_ngay_het_han TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cccd_noi_cap TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS cmnd_cu TEXT DEFAULT '';

    -- Nhóm 2: Thông tin nhân thân khai báo Mẫu CT01 & ASM / DVC Cư trú
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS dan_toc TEXT DEFAULT 'Kinh';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS quoc_tich TEXT DEFAULT 'Việt Nam';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS que_quan TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS nghe_nghiep TEXT DEFAULT '';

    -- Nhóm 3: Vòng đời pháp lý tạm trú / lưu trú
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_loai TEXT DEFAULT 'tam_tru';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_ngay_dk TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_het_han TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS ngay_du_kien_ra TEXT DEFAULT '';
    ALTER TABLE public.workers ADD COLUMN IF NOT EXISTS tam_tru_ma_ho_so TEXT DEFAULT '';

    -- Chỉ mục hỗ trợ lọc nhanh CCCD hết hạn & tạm trú sắp hết hạn
    CREATE INDEX IF NOT EXISTS idx_workers_cccd_het_han
      ON public.workers (cccd_ngay_het_han)
      WHERE TRIM(COALESCE(cccd_ngay_het_han, '')) <> '';

    CREATE INDEX IF NOT EXISTS idx_workers_tam_tru_het_han
      ON public.workers (tam_tru_het_han)
      WHERE TRIM(COALESCE(tam_tru_het_han, '')) <> '';

    CREATE INDEX IF NOT EXISTS idx_workers_tam_tru_loai
      ON public.workers (tam_tru_loai)
      WHERE TRIM(COALESCE(tam_tru_loai, '')) <> '';
  END IF;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- 2. ADD COLUMNS TO public.worker_registrations (Cổng tự đăng ký QR)
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS cccd_ngay_cap TEXT DEFAULT '';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS cccd_ngay_het_han TEXT DEFAULT '';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS cccd_noi_cap TEXT DEFAULT '';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS cmnd_cu TEXT DEFAULT '';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS dan_toc TEXT DEFAULT 'Kinh';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS quoc_tich TEXT DEFAULT 'Việt Nam';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS que_quan TEXT DEFAULT '';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS nghe_nghiep TEXT DEFAULT '';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS tam_tru_loai TEXT DEFAULT 'tam_tru';
    ALTER TABLE public.worker_registrations ADD COLUMN IF NOT EXISTS ngay_du_kien_ra TEXT DEFAULT '';
  END IF;
END $$;


-- ════════════════════════════════════════════════════════════════════════════
-- 3. ADD COLUMNS TO public.worker_stay_history & UPDATE ARCHIVE TRIGGER
-- ════════════════════════════════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.worker_stay_history') IS NOT NULL THEN
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cccd_ngay_cap TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cccd_ngay_het_han TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cccd_noi_cap TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS cmnd_cu TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS dan_toc TEXT DEFAULT 'Kinh';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS quoc_tich TEXT DEFAULT 'Việt Nam';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS que_quan TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS nghe_nghiep TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_loai TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_ngay_dk TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_het_han TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS ngay_du_kien_ra TEXT DEFAULT '';
    ALTER TABLE public.worker_stay_history ADD COLUMN IF NOT EXISTS tam_tru_ma_ho_so TEXT DEFAULT '';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.archive_worker_stay_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_in_date DATE := NULL;
  v_out_date DATE := (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_stay_days INTEGER := NULL;
  v_actor TEXT := '';
BEGIN
  BEGIN
    IF TRIM(COALESCE(OLD.ngay_vao_ktx, '')) ~ '^\d{4}-\d{2}-\d{2}' THEN
      v_in_date := LEFT(TRIM(OLD.ngay_vao_ktx), 10)::date;
    ELSIF TRIM(COALESCE(OLD.ngay_vao_ktx, '')) ~ '^\d{1,2}/\d{1,2}/\d{4}$' THEN
      v_in_date := TO_DATE(TRIM(OLD.ngay_vao_ktx), 'DD/MM/YYYY');
    END IF;
    IF v_in_date IS NOT NULL THEN
      v_stay_days := GREATEST(0, (v_out_date - v_in_date));
    END IF;
  EXCEPTION
    WHEN others THEN
      v_stay_days := NULL;
  END;

  IF auth.uid() IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.email), ''), '')
      INTO v_actor
    FROM public.profiles p
    WHERE p.id = auth.uid()
    LIMIT 1;
  END IF;

  INSERT INTO public.worker_stay_history (
    worker_id, ho_va_ten, ma_nv, cccd, gioi_tinh, ngay_sinh,
    so_dien_thoai, ho_khau_tinh, don_vi, tieu_doan, to_truong, sdt_to_truong,
    ktx, day, phong_so, giuong, ngay_vao_ktx, ngay_ra_ktx,
    tam_tru_status, ghi_chu, stay_days, archived_at, archived_by,
    cccd_ngay_cap, cccd_ngay_het_han, cccd_noi_cap, cmnd_cu,
    dan_toc, quoc_tich, que_quan, nghe_nghiep,
    tam_tru_loai, tam_tru_ngay_dk, tam_tru_het_han, ngay_du_kien_ra, tam_tru_ma_ho_so
  ) VALUES (
    OLD.id::text,
    COALESCE(OLD.ho_va_ten, ''),
    COALESCE(OLD.ma_nv, ''),
    COALESCE(OLD.cccd, ''),
    COALESCE(OLD.gioi_tinh, ''),
    COALESCE(OLD.ngay_sinh, ''),
    COALESCE(OLD.so_dien_thoai, ''),
    COALESCE(OLD.ho_khau_tinh, ''),
    COALESCE(OLD.don_vi, ''),
    COALESCE(OLD.tieu_doan, ''),
    COALESCE(OLD.to_truong, ''),
    COALESCE(OLD.sdt_to_truong, ''),
    COALESCE(OLD.ktx, ''),
    COALESCE(OLD.day, ''),
    COALESCE(OLD.phong_so, ''),
    COALESCE(OLD.giuong, ''),
    COALESCE(OLD.ngay_vao_ktx, ''),
    CASE WHEN TRIM(COALESCE(OLD.ngay_ra_ktx, '')) <> '' THEN OLD.ngay_ra_ktx ELSE TO_CHAR(v_out_date, 'YYYY-MM-DD') END,
    COALESCE(OLD.tam_tru_status, ''),
    COALESCE(OLD.ghi_chu, ''),
    v_stay_days,
    NOW(),
    COALESCE(v_actor, ''),
    COALESCE(OLD.cccd_ngay_cap, ''),
    COALESCE(OLD.cccd_ngay_het_han, ''),
    COALESCE(OLD.cccd_noi_cap, ''),
    COALESCE(OLD.cmnd_cu, ''),
    COALESCE(OLD.dan_toc, 'Kinh'),
    COALESCE(OLD.quoc_tich, 'Việt Nam'),
    COALESCE(OLD.que_quan, ''),
    COALESCE(OLD.nghe_nghiep, ''),
    COALESCE(OLD.tam_tru_loai, ''),
    COALESCE(OLD.tam_tru_ngay_dk, ''),
    COALESCE(OLD.tam_tru_het_han, ''),
    COALESCE(OLD.ngay_du_kien_ra, ''),
    COALESCE(OLD.tam_tru_ma_ho_so, '')
  );

  RETURN OLD;
EXCEPTION
  WHEN others THEN
    -- Never block a legitimate delete if history insert hits an unexpected issue
    RETURN OLD;
END;
$$;
