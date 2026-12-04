-- ═══════════════════════════════════════════════════════════════════════════
-- Migration: 20261204000000_worker_portal_rpc.sql
-- Purpose:
--   Zero-PII SECURITY DEFINER RPC for the public 1-Tap Worker Portal (/portal).
--   Given an exact Mã NV or CCCD, returns:
--     1. Active residency profile (Digital Residency Pass, CCCD masked)
--     2. Latest registration approval status (pending / approved / rejected)
--     3. Latest check-out approval status (pending / approved / rejected)
--     4. Active attendance session for today (VN date) & check-in status
--     5. Open/in-progress maintenance tickets count for the worker's room
--   Idempotent, safe for anon & authenticated callers, never exposes raw CCCD,
--   phone numbers, or other workers' data.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.lookup_worker_portal_profile(
  p_code TEXT,
  p_today TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_code, ''));
  v_code_lower TEXT := LOWER(v_raw);
  v_code_nospace TEXT := REGEXP_REPLACE(v_raw, '\s+', '', 'g');
  v_today TEXT := COALESCE(
    NULLIF(TRIM(COALESCE(p_today, '')), ''),
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')
  );

  v_worker RECORD;
  v_has_worker BOOLEAN := FALSE;
  v_masked_cccd TEXT := '';

  v_match_ma_nv TEXT := v_code_lower;
  v_match_cccd TEXT := v_code_nospace;

  v_reg RECORD;
  v_reg_json JSONB := NULL;

  v_co RECORD;
  v_co_json JSONB := NULL;

  v_session RECORD;
  v_att_rec RECORD;
  v_att_json JSONB := NULL;

  v_room_tickets_count INTEGER := 0;
  v_norm_room TEXT := '';
  v_norm_day TEXT := '';
BEGIN
  IF CHAR_LENGTH(v_code_nospace) < 2 THEN
    RETURN jsonb_build_object(
      'found', FALSE,
      'resident', NULL,
      'latest_registration', NULL,
      'latest_checkout', NULL,
      'attendance_today', NULL,
      'room_open_tickets', 0
    );
  END IF;

  -- 1. Look up active resident in public.workers (exact Mã NV or CCCD)
  IF to_regclass('public.workers') IS NOT NULL THEN
    SELECT
      w.id,
      w.ho_va_ten,
      w.ma_nv,
      w.cccd,
      w.ktx,
      w.day,
      w.phong_so,
      w.giuong,
      w.don_vi,
      w.ngay_vao_ktx,
      w.tam_tru_status
    INTO v_worker
    FROM public.workers w
    WHERE COALESCE(TRIM(w.ngay_ra_ktx), '') = ''
      AND (
        LOWER(TRIM(COALESCE(w.ma_nv, ''))) = v_code_lower
        OR REGEXP_REPLACE(TRIM(COALESCE(w.cccd, '')), '\s+', '', 'g') = v_code_nospace
      )
    ORDER BY w.updated_at DESC NULLS LAST, w.created_at DESC NULLS LAST
    LIMIT 1;

    IF FOUND THEN
      v_has_worker := TRUE;
      IF LENGTH(TRIM(COALESCE(v_worker.cccd, ''))) >= 6 THEN
        v_masked_cccd :=
          LEFT(TRIM(v_worker.cccd), 3)
          || REPEAT('*', GREATEST(3, LENGTH(TRIM(v_worker.cccd)) - 6))
          || RIGHT(TRIM(v_worker.cccd), 3);
      ELSIF LENGTH(TRIM(COALESCE(v_worker.cccd, ''))) > 0 THEN
        v_masked_cccd := '***';
      END IF;

      IF TRIM(COALESCE(v_worker.ma_nv, '')) <> '' THEN
        v_match_ma_nv := LOWER(TRIM(v_worker.ma_nv));
      END IF;
      IF REGEXP_REPLACE(TRIM(COALESCE(v_worker.cccd, '')), '\s+', '', 'g') <> '' THEN
        v_match_cccd := REGEXP_REPLACE(TRIM(v_worker.cccd), '\s+', '', 'g');
      END IF;
    END IF;
  END IF;

  -- 2. Latest non-checkout registration status from worker_registrations
  IF to_regclass('public.worker_registrations') IS NOT NULL THEN
    SELECT
      r.status,
      r.ho_va_ten,
      r.ktx,
      r.day,
      r.phong_so,
      r.giuong,
      r.created_at,
      r.reviewed_at
    INTO v_reg
    FROM public.worker_registrations r
    WHERE NOT COALESCE(r.ghi_chu, '') ILIKE '[CHECKOUT]%'
      AND (
        (v_match_ma_nv <> '' AND LOWER(TRIM(COALESCE(r.ma_nv, ''))) = v_match_ma_nv)
        OR (CHAR_LENGTH(v_match_cccd) >= 6 AND REGEXP_REPLACE(TRIM(COALESCE(r.so_cccd, '')), '\s+', '', 'g') = v_match_cccd)
        OR (CHAR_LENGTH(v_code_nospace) >= 6 AND REGEXP_REPLACE(TRIM(COALESCE(r.so_cccd, '')), '\s+', '', 'g') = v_code_nospace)
      )
    ORDER BY r.created_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_reg_json := jsonb_build_object(
        'status', COALESCE(v_reg.status, 'pending'),
        'ho_va_ten', COALESCE(v_reg.ho_va_ten, ''),
        'ktx', COALESCE(v_reg.ktx, ''),
        'day', COALESCE(v_reg.day, ''),
        'phong_so', COALESCE(v_reg.phong_so, ''),
        'giuong', COALESCE(v_reg.giuong, ''),
        'created_at', v_reg.created_at,
        'reviewed_at', v_reg.reviewed_at
      );
    END IF;

    -- 3. Latest check-out request from worker_registrations ([CHECKOUT]...)
    SELECT
      r.status,
      r.ho_va_ten,
      r.ktx,
      r.day,
      r.phong_so,
      r.giuong,
      r.created_at,
      r.reviewed_at
    INTO v_co
    FROM public.worker_registrations r
    WHERE COALESCE(r.ghi_chu, '') ILIKE '[CHECKOUT]%'
      AND (
        (v_match_ma_nv <> '' AND LOWER(TRIM(COALESCE(r.ma_nv, ''))) = v_match_ma_nv)
        OR (CHAR_LENGTH(v_match_cccd) >= 6 AND REGEXP_REPLACE(TRIM(COALESCE(r.so_cccd, '')), '\s+', '', 'g') = v_match_cccd)
        OR (CHAR_LENGTH(v_code_nospace) >= 6 AND REGEXP_REPLACE(TRIM(COALESCE(r.so_cccd, '')), '\s+', '', 'g') = v_code_nospace)
      )
    ORDER BY r.created_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_co_json := jsonb_build_object(
        'status', COALESCE(v_co.status, 'pending'),
        'ho_va_ten', COALESCE(v_co.ho_va_ten, ''),
        'ktx', COALESCE(v_co.ktx, ''),
        'day', COALESCE(v_co.day, ''),
        'phong_so', COALESCE(v_co.phong_so, ''),
        'giuong', COALESCE(v_co.giuong, ''),
        'created_at', v_co.created_at,
        'reviewed_at', v_co.reviewed_at
      );
    END IF;
  END IF;

  -- Fallback: check legacy checkout_requests table if no checkout found above
  IF v_co_json IS NULL AND to_regclass('public.checkout_requests') IS NOT NULL THEN
    SELECT
      c.status,
      c.ho_va_ten,
      c.ktx,
      c.day,
      c.phong_so,
      c.giuong,
      c.created_at,
      c.reviewed_at
    INTO v_co
    FROM public.checkout_requests c
    WHERE (v_match_ma_nv <> '' AND LOWER(TRIM(COALESCE(c.ma_nv, ''))) = v_match_ma_nv)
       OR (CHAR_LENGTH(v_match_cccd) >= 6 AND REGEXP_REPLACE(TRIM(COALESCE(c.so_cccd, '')), '\s+', '', 'g') = v_match_cccd)
       OR (CHAR_LENGTH(v_code_nospace) >= 6 AND REGEXP_REPLACE(TRIM(COALESCE(c.so_cccd, '')), '\s+', '', 'g') = v_code_nospace)
    ORDER BY c.created_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_co_json := jsonb_build_object(
        'status', COALESCE(v_co.status, 'pending'),
        'ho_va_ten', COALESCE(v_co.ho_va_ten, ''),
        'ktx', COALESCE(v_co.ktx, ''),
        'day', COALESCE(v_co.day, ''),
        'phong_so', COALESCE(v_co.phong_so, ''),
        'giuong', COALESCE(v_co.giuong, ''),
        'created_at', v_co.created_at,
        'reviewed_at', v_co.reviewed_at
      );
    END IF;
  END IF;

  -- 4. Active attendance session today matching the resident's zone + check-in status
  IF v_has_worker AND to_regclass('public.attendance_sessions') IS NOT NULL THEN
    v_norm_day := REGEXP_REPLACE(LOWER(TRIM(COALESCE(v_worker.day, ''))), '^(dãy|day)\s*', '', 'i');
    v_norm_room := REGEXP_REPLACE(LOWER(TRIM(COALESCE(v_worker.phong_so, ''))), '^(phòng|phong|p\.?)\s*', '', 'i');

    SELECT
      s.id,
      s.session_date,
      s.is_active,
      s.zone_ktx,
      s.zone_day,
      s.zone_phong
    INTO v_session
    FROM public.attendance_sessions s
    WHERE s.session_date = v_today
      AND s.is_active = TRUE
      AND (
        COALESCE(TRIM(s.zone_ktx), '') = ''
        OR LOWER(TRIM(s.zone_ktx)) = LOWER(TRIM(COALESCE(v_worker.ktx, '')))
      )
      AND (
        COALESCE(TRIM(s.zone_day), '') = ''
        OR REGEXP_REPLACE(LOWER(TRIM(s.zone_day)), '^(dãy|day)\s*', '', 'i') = v_norm_day
      )
      AND (
        COALESCE(TRIM(s.zone_phong), '') = ''
        OR REGEXP_REPLACE(LOWER(TRIM(s.zone_phong)), '^(phòng|phong|p\.?)\s*', '', 'i') = v_norm_room
      )
    ORDER BY
      (CASE WHEN COALESCE(TRIM(s.zone_phong), '') <> '' THEN 1 ELSE 0 END) DESC,
      (CASE WHEN COALESCE(TRIM(s.zone_day), '') <> '' THEN 1 ELSE 0 END) DESC,
      (CASE WHEN COALESCE(TRIM(s.zone_ktx), '') <> '' THEN 1 ELSE 0 END) DESC,
      s.opened_at DESC NULLS LAST
    LIMIT 1;

    IF FOUND THEN
      IF to_regclass('public.attendance_records') IS NOT NULL THEN
        SELECT ar.status, ar.checked_in_at
          INTO v_att_rec
        FROM public.attendance_records ar
        WHERE ar.session_id = v_session.id
          AND LOWER(TRIM(COALESCE(ar.ma_nv, ''))) = v_match_ma_nv
          AND ar.status IN ('present', 'excused')
        LIMIT 1;
      END IF;

      v_att_json := jsonb_build_object(
        'session_id', v_session.id,
        'session_date', v_session.session_date,
        'zone_ktx', COALESCE(v_session.zone_ktx, ''),
        'zone_day', COALESCE(v_session.zone_day, ''),
        'zone_phong', COALESCE(v_session.zone_phong, ''),
        'already_checked_in', (v_att_rec.status IS NOT NULL),
        'checked_in_at', v_att_rec.checked_in_at,
        'record_status', v_att_rec.status
      );
    END IF;
  END IF;

  -- 5. Count active maintenance tickets in the resident's room
  IF v_has_worker
     AND TRIM(COALESCE(v_worker.phong_so, '')) <> ''
     AND to_regclass('public.maintenance_tickets') IS NOT NULL THEN
    v_norm_room := REGEXP_REPLACE(LOWER(TRIM(COALESCE(v_worker.phong_so, ''))), '^(phòng|phong|p\.?)\s*', '', 'i');
    SELECT COUNT(*)::INTEGER
      INTO v_room_tickets_count
    FROM public.maintenance_tickets t
    WHERE t.status IN ('open', 'in_progress')
      AND LOWER(TRIM(COALESCE(t.ktx, ''))) = LOWER(TRIM(COALESCE(v_worker.ktx, '')))
      AND LOWER(TRIM(COALESCE(t.day, ''))) = LOWER(TRIM(COALESCE(v_worker.day, '')))
      AND REGEXP_REPLACE(LOWER(TRIM(COALESCE(t.phong_so, ''))), '^(phòng|phong|p\.?)\s*', '', 'i') = v_norm_room;
  END IF;

  RETURN jsonb_build_object(
    'found', (v_has_worker OR v_reg_json IS NOT NULL OR v_co_json IS NOT NULL),
    'resident', CASE
      WHEN v_has_worker THEN jsonb_build_object(
        'id', v_worker.id,
        'ho_va_ten', COALESCE(v_worker.ho_va_ten, ''),
        'ma_nv', COALESCE(v_worker.ma_nv, ''),
        'cccd_masked', v_masked_cccd,
        'ktx', COALESCE(v_worker.ktx, ''),
        'day', COALESCE(v_worker.day, ''),
        'phong_so', COALESCE(v_worker.phong_so, ''),
        'giuong', COALESCE(v_worker.giuong, ''),
        'don_vi', COALESCE(v_worker.don_vi, ''),
        'ngay_vao_ktx', COALESCE(v_worker.ngay_vao_ktx, ''),
        'tam_tru_status', COALESCE(v_worker.tam_tru_status, 'unregistered')
      )
      ELSE NULL
    END,
    'latest_registration', v_reg_json,
    'latest_checkout', v_co_json,
    'attendance_today', v_att_json,
    'room_open_tickets', COALESCE(v_room_tickets_count, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_worker_portal_profile(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_worker_portal_profile(TEXT, TEXT) TO anon, authenticated;
