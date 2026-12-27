SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
-- Same identity as idx_beds_canonical_slot_unique, including hidden rooms.
CREATE UNIQUE INDEX facilities_room_identity_unique ON public.facilities (public._norm_ktx_compact(ktx), public._norm_day_key(day), lower(public._canonical_room(phong_khu_vuc)));