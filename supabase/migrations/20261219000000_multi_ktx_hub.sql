-- ============================================================================
-- MULTI-KTX HUB UPGRADE MIGRATION (100% IDEMPOTENT & BACKWARD-COMPATIBLE)
-- Chạy an toàn nhiều lần trên Supabase SQL Editor — Không mất dữ liệu cũ
-- ============================================================================

-- 1. Bảng Danh mục Khu KTX chuẩn (ktx_zones)
CREATE TABLE IF NOT EXISTS public.ktx_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'onboarding', 'archived')),
  layout_style TEXT NOT NULL DEFAULT 'rows' CHECK (layout_style IN ('rows', 'multistory', 'mixed')),
  manager_note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ktx_zones_sort_order ON public.ktx_zones(sort_order, name);

-- Seed khu KTX gốc Phước Vĩnh Tây (không ghi đè nếu đã có)
INSERT INTO public.ktx_zones (name, code, address, status, layout_style, manager_note, sort_order)
VALUES (
  'KTX Phước Vĩnh Tây',
  'PVT',
  'Khu dự án Phước Vĩnh Tây, Cần Giuộc, Tây Ninh (Long An cũ)',
  'active',
  'rows',
  'Khu KTX trung tâm chuẩn bản vẽ Vincons 6 dãy.',
  1
)
ON CONFLICT (name) DO NOTHING;

-- Đồng bộ tự động mọi khu KTX đang có sẵn trong facilities hoặc workers vào ktx_zones
INSERT INTO public.ktx_zones (name, code, status, layout_style, sort_order)
SELECT DISTINCT
  TRIM(src.ktx) AS name,
  UPPER(LEFT(REGEXP_REPLACE(TRIM(src.ktx), '[^A-Za-z0-9]', '', 'g'), 5)) AS code,
  'active',
  'rows',
  10
FROM (
  SELECT ktx FROM public.facilities WHERE ktx IS NOT NULL AND TRIM(ktx) <> ''
  UNION
  SELECT ktx FROM public.workers WHERE ktx IS NOT NULL AND TRIM(ktx) <> ''
) AS src
WHERE NOT EXISTS (
  SELECT 1 FROM public.ktx_zones z WHERE LOWER(TRIM(z.name)) = LOWER(TRIM(src.ktx))
)
ON CONFLICT (name) DO NOTHING;

-- Bật RLS cho ktx_zones
ALTER TABLE public.ktx_zones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ktx_zones_read_all" ON public.ktx_zones;
CREATE POLICY "ktx_zones_read_all"
  ON public.ktx_zones
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "ktx_zones_admin_write" ON public.ktx_zones;
CREATE POLICY "ktx_zones_admin_write"
  ON public.ktx_zones
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'manager')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('super_admin', 'admin', 'manager')
    )
  );

-- 2. Bổ sung cột floor_number cho bảng facilities (hỗ trợ KTX nhiều tầng & Cắt lớp 3D)
ALTER TABLE public.facilities
  ADD COLUMN IF NOT EXISTS floor_number INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_facilities_ktx_day_floor
  ON public.facilities(ktx, day, floor_number);

-- 3. Nâng cấp hàm phân quyền RLS hỗ trợ quyền "Quản lý toàn khu KTX" dạng "<Tên KTX> - *"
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

  IF v_blocks IS NULL OR array_length(v_blocks, 1) IS NULL THEN
    RETURN FALSE;
  END IF;

  FOREACH v_entry IN ARRAY v_blocks LOOP
    v_entry := TRIM(COALESCE(v_entry, ''));
    IF v_entry = '' THEN
      CONTINUE;
    END IF;

    -- Trường hợp định dạng "Tên KTX - Dãy" hoặc "Tên KTX - *"
    IF position(' - ' IN v_entry) > 0 THEN
      v_entry_ktx := LOWER(TRIM(split_part(v_entry, ' - ', 1)));
      v_entry_day := LOWER(TRIM(substring(v_entry FROM position(' - ' IN v_entry) + 3)));

      -- Wildcard toàn khu: quản lý mọi dãy thuộc KTX này
      IF v_entry_day IN ('*', 'toàn khu', 'toan khu', 'all') THEN
        IF v_target_ktx = '' OR v_entry_ktx = v_target_ktx THEN
          RETURN TRUE;
        END IF;
      ELSIF (v_target_ktx = '' OR v_entry_ktx = v_target_ktx)
        AND (v_target_day = '' OR v_entry_day = v_target_day) THEN
        RETURN TRUE;
      END IF;
    ELSE
      -- Định dạng cũ chỉ ghi tên dãy ("Dãy 1")
      IF v_target_day <> '' AND LOWER(v_entry) = v_target_day THEN
        RETURN TRUE;
      END IF;
    END IF;
  END LOOP;

  RETURN FALSE;
END;
$$;

-- 4. Bật Realtime cho bảng ktx_zones (an toàn nếu đã tồn tại trong publication)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'ktx_zones'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ktx_zones;
  END IF;
EXCEPTION
  WHEN undefined_object THEN
    NULL;
END $$;
