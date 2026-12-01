-- Migration: add explicit bunk bed sets column (`so_bo_giuong`) to `public.facilities`
-- Keeps `giuong` as operational sleeping capacity (chỗ nằm) so Dashboard, Room Grid,
-- 3D Map, Reports, and `facilities_seed_beds_trigger` remain 100% backward-compatible.
-- Timestamp: 20261202000000

ALTER TABLE public.facilities
  ADD COLUMN IF NOT EXISTS so_bo_giuong INTEGER;

COMMENT ON COLUMN public.facilities.so_bo_giuong IS
  'Số bộ giường tầng vật lý (tài sản CSVC). Mặc định 1 bộ giường tầng = 2 chỗ nằm.';

COMMENT ON COLUMN public.facilities.giuong IS
  'Sức chứa thực tế (số chỗ nằm / số mã giường G1..GN). Mặc định = so_bo_giuong * 2, có thể chỉnh tay theo ngoại lệ phòng.';

-- Safely backfill existing rows without modifying operational capacity (`giuong`)
UPDATE public.facilities
SET so_bo_giuong = CASE
  WHEN coalesce(room_type, 'accommodation') = 'functional' THEN 0
  ELSE ceil(greatest(coalesce(giuong, 0), 0)::numeric / 2)::integer
END
WHERE so_bo_giuong IS NULL;
