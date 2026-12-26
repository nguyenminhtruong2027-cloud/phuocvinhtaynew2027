-- Migration: Fix data consistency across RLS, beds, and provide read-only audit RPC
-- Timestamp: 20261225100000
-- Safe & idempotent: can be re-run safely in Supabase SQL Editor.

-- 1. Ensure canonical normalization helpers exist (exact parity with 20261125000000)
CREATE OR REPLACE FUNCTION public._norm_ktx_compact(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(regexp_replace(coalesce(raw, ''), '[\s\-_.]+', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public._norm_day_key(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v text := lower(trim(regexp_replace(coalesce(raw, ''), '\s+', ' ', 'g')));
  prev text := '';
BEGIN
  WHILE v <> prev LOOP
    prev := v;
    v := trim(regexp_replace(v, '^(?:dãy|day|khu|block|d[.\s]*)\s*', '', 'i'));
  END LOOP;
  IF v ~ '^\d+$' THEN
    v := ltrim(v, '0');
    IF v = '' THEN v := '0'; END IF;
  END IF;
  RETURN v;
END;
$$;

-- 2. Upgrade can_access_block to compare KTX and Dãy via canonical normalized keys
--    Preserves all delimiter ('||', ' - '), wildcard ('*', 'toàn khu', 'toan khu', 'all'),
--    and legacy day-only rules from 20261224100000_multi_hub_hardening_and_config.sql.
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
  v_entry_ktx_norm TEXT;
  v_entry_day_norm TEXT;
  v_target_ktx_norm TEXT := public._norm_ktx_compact(p_ktx);
  v_target_day_norm TEXT := public._norm_day_key(p_day);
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

    -- Prioritize safe delimiter '||' if present; otherwise fallback to ' - '
    v_sep_pos := position('||' IN v_entry);
    IF v_sep_pos > 0 THEN
      v_sep_len := 2;
    ELSE
      v_sep_pos := position(' - ' IN v_entry);
      v_sep_len := 3;
    END IF;

    IF v_sep_pos > 0 THEN
      v_entry_ktx := TRIM(substring(v_entry FROM 1 FOR v_sep_pos - 1));
      v_entry_day := TRIM(substring(v_entry FROM v_sep_pos + v_sep_len));
      v_entry_ktx_norm := public._norm_ktx_compact(v_entry_ktx);
      v_entry_day_norm := public._norm_day_key(v_entry_day);

      IF LOWER(v_entry_day) IN ('*', 'toàn khu', 'toan khu', 'all') THEN
        IF v_target_ktx_norm = '' OR v_entry_ktx_norm = v_target_ktx_norm THEN
          RETURN TRUE;
        END IF;
      ELSIF (v_target_ktx_norm = '' OR v_entry_ktx_norm = v_target_ktx_norm)
        AND (v_target_day_norm = '' OR v_entry_day_norm = v_target_day_norm) THEN
        RETURN TRUE;
      END IF;
    ELSE
      IF v_target_day_norm <> '' AND public._norm_day_key(v_entry) = v_target_day_norm THEN
        RETURN TRUE;
      END IF;
    END IF;
  END LOOP;

  RETURN FALSE;
END;
$$;

-- 3. Release stale occupied/linked beds whose worker is deleted or checked out
--    NEVER modifies beds with status = 'maintenance'.
UPDATE public.beds b
SET
  status = 'empty',
  worker_id = NULL,
  ma_nv = NULL,
  ho_va_ten = NULL,
  updated_at = CURRENT_TIMESTAMP
WHERE b.status <> 'maintenance'
  AND (
    (b.worker_id IS NOT NULL AND trim(b.worker_id) <> '' AND NOT EXISTS (
      SELECT 1
      FROM public.workers w
      WHERE w.id::text = b.worker_id
        AND trim(coalesce(w.ngay_ra_ktx, '')) = ''
        AND position('[Đã Check-out' IN coalesce(w.ghi_chu, '')) = 0
        AND position('[CHECKOUT]' IN coalesce(w.ghi_chu, '')) = 0
    ))
    OR (b.status = 'occupied' AND (b.worker_id IS NULL OR trim(b.worker_id) = ''))
  );

-- 4. Read-only data consistency audit RPC (admin / super_admin / SQL Editor postgres role)
CREATE OR REPLACE FUNCTION public.audit_data_consistency()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin') THEN
      RAISE EXCEPTION 'Forbidden: admin role required';
    END IF;
  END IF;

  WITH active_workers AS (
    SELECT
      id::text AS id_text,
      public._norm_ktx_compact(ktx) AS ktx_key,
      public._norm_day_key(day) AS day_key,
      lower(public._canonical_room(phong_so)) AS room_key,
      lower(public._canonical_bed(giuong)) AS bed_key
    FROM public.workers
    WHERE trim(coalesce(ngay_ra_ktx, '')) = ''
      AND position('[Đã Check-out' IN coalesce(ghi_chu, '')) = 0
      AND position('[CHECKOUT]' IN coalesce(ghi_chu, '')) = 0
  ),
  fac_groups AS (
    SELECT
      public._norm_ktx_compact(f.ktx) AS ktx_key,
      public._norm_day_key(f.day) AS day_key,
      lower(public._canonical_room(f.phong_khu_vuc)) AS room_key,
      COUNT(*) AS row_count,
      BOOL_OR(
        coalesce(to_jsonb(f)->>'room_type', 'accommodation') = 'functional'
        OR coalesce((to_jsonb(f)->>'is_visible')::boolean, true) = false
      ) AS has_blocked,
      BOOL_OR(
        coalesce(to_jsonb(f)->>'room_type', 'accommodation') = 'accommodation'
        AND coalesce((to_jsonb(f)->>'is_visible')::boolean, true) = true
      ) AS has_active_acc
    FROM public.facilities f
    WHERE trim(coalesce(f.ktx, '')) <> ''
      AND trim(coalesce(f.day, '')) <> ''
      AND trim(coalesce(f.phong_khu_vuc, '')) <> ''
    GROUP BY 1, 2, 3
  )
  SELECT jsonb_build_object(
    'checked_at', CURRENT_TIMESTAMP,
    'total_workers', (SELECT COUNT(*) FROM public.workers),
    'active_workers', (SELECT COUNT(*) FROM active_workers),
    'checked_out_workers', (SELECT COUNT(*) FROM public.workers) - (SELECT COUNT(*) FROM active_workers),
    'total_beds', (SELECT COUNT(*) FROM public.beds),
    'occupied_beds', (SELECT COUNT(*) FROM public.beds WHERE status = 'occupied'),
    'maintenance_beds', (SELECT COUNT(*) FROM public.beds WHERE status = 'maintenance'),
    'empty_beds', (SELECT COUNT(*) FROM public.beds WHERE status = 'empty'),
    'stale_occupied_beds', (
      SELECT COUNT(*)
      FROM public.beds b
      WHERE b.status <> 'maintenance'
        AND (
          (b.worker_id IS NOT NULL AND trim(b.worker_id) <> '' AND NOT EXISTS (
            SELECT 1 FROM active_workers aw WHERE aw.id_text = b.worker_id
          ))
          OR (b.status = 'occupied' AND (b.worker_id IS NULL OR trim(b.worker_id) = ''))
        )
    ),
    'active_workers_missing_bed_link', (
      SELECT COUNT(*)
      FROM active_workers aw
      WHERE aw.ktx_key <> '' AND aw.day_key <> '' AND aw.room_key <> '' AND aw.bed_key <> ''
        AND NOT EXISTS (
          SELECT 1 FROM public.beds b WHERE b.worker_id = aw.id_text AND b.status = 'occupied'
        )
    ),
    'duplicate_facility_rooms', (
      SELECT COUNT(*) FROM fac_groups WHERE row_count > 1
    ),
    'conflicting_hidden_functional_rooms', (
      SELECT COUNT(*) FROM fac_groups WHERE has_blocked AND has_active_acc
    ),
    'duplicate_canonical_bed_slots', (
      SELECT COUNT(*) FROM (
        SELECT 1
        FROM public.beds
        GROUP BY
          public._norm_ktx_compact(ktx),
          public._norm_day_key(day),
          lower(public._canonical_room(phong_so)),
          lower(public._canonical_bed(giuong))
        HAVING COUNT(*) > 1
      ) dup
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_data_consistency() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.audit_data_consistency() TO authenticated;
