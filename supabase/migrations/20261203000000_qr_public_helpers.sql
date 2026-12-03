-- ═══════════════════════════════════════════════════════════════════════════
-- Migration: 20261203000000_qr_public_helpers.sql
-- Purpose:
--   1. Public room active maintenance tickets lookup (zero reporter PII)
--      so workers scanning room QR immediately see open/in-progress issues.
--   2. Public ticket status lookup by ticket_code (zero reporter PII)
--      so workers can check repair progress on /report-issue.
--   3. Public pending registration duplicate check by CCCD (zero PII)
--      so /register prevents duplicate pending submissions.
-- All functions are SECURITY DEFINER, idempotent, and safe for anon/authenticated.
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Active maintenance tickets for a specific room (zero reporter PII)
CREATE OR REPLACE FUNCTION public.lookup_public_room_tickets(
  p_ktx TEXT,
  p_day TEXT,
  p_phong_so TEXT
)
RETURNS TABLE (
  ticket_code TEXT,
  category TEXT,
  priority TEXT,
  status TEXT,
  description TEXT,
  assigned_to_name TEXT,
  created_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.ticket_code,
    t.category,
    t.priority,
    t.status,
    t.description,
    t.assigned_to_name,
    t.created_at,
    t.started_at
  FROM public.maintenance_tickets t
  WHERE t.status IN ('open', 'in_progress')
    AND LOWER(TRIM(COALESCE(t.ktx, ''))) = LOWER(TRIM(COALESCE(p_ktx, '')))
    AND LOWER(TRIM(COALESCE(t.day, ''))) = LOWER(TRIM(COALESCE(p_day, '')))
    AND LOWER(TRIM(REGEXP_REPLACE(COALESCE(t.phong_so, ''), '^(phòng|phong|p\.?)\s*', '', 'i')))
      = LOWER(TRIM(REGEXP_REPLACE(COALESCE(p_phong_so, ''), '^(phòng|phong|p\.?)\s*', '', 'i')))
  ORDER BY
    CASE WHEN t.priority = 'urgent' THEN 0 ELSE 1 END,
    t.created_at DESC
  LIMIT 15;
$$;

REVOKE ALL ON FUNCTION public.lookup_public_room_tickets(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_public_room_tickets(TEXT, TEXT, TEXT) TO anon, authenticated;

-- 2. Public ticket progress lookup by ticket_code (zero reporter PII)
CREATE OR REPLACE FUNCTION public.lookup_public_ticket_status(
  p_ticket_code TEXT
)
RETURNS TABLE (
  ticket_code TEXT,
  ktx TEXT,
  day TEXT,
  phong_so TEXT,
  category TEXT,
  priority TEXT,
  status TEXT,
  description TEXT,
  assigned_to_name TEXT,
  resolved_by_name TEXT,
  resolution_note TEXT,
  created_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.ticket_code,
    t.ktx,
    t.day,
    t.phong_so,
    t.category,
    t.priority,
    t.status,
    t.description,
    t.assigned_to_name,
    t.resolved_by_name,
    t.resolution_note,
    t.created_at,
    t.started_at,
    t.resolved_at
  FROM public.maintenance_tickets t
  WHERE UPPER(TRIM(COALESCE(t.ticket_code, ''))) = UPPER(TRIM(COALESCE(p_ticket_code, '')))
    AND CHAR_LENGTH(TRIM(COALESCE(p_ticket_code, ''))) >= 4
  ORDER BY t.created_at DESC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.lookup_public_ticket_status(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_public_ticket_status(TEXT) TO anon, authenticated;

-- 3. Public pending registration duplicate check by CCCD (zero PII)
CREATE OR REPLACE FUNCTION public.check_pending_registration_public(
  p_cccd TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_cccd, '')), '\s+', '', 'g');
  v_row RECORD;
BEGIN
  IF CHAR_LENGTH(v_clean) < 9 THEN
    RETURN jsonb_build_object('has_pending', false);
  END IF;

  SELECT r.created_at, r.ktx, r.day, r.phong_so
    INTO v_row
  FROM public.worker_registrations r
  WHERE r.status = 'pending'
    AND NOT COALESCE(r.ghi_chu, '') ILIKE '[CHECKOUT]%'
    AND REGEXP_REPLACE(TRIM(COALESCE(r.so_cccd, '')), '\s+', '', 'g') = v_clean
  ORDER BY r.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'has_pending', true,
      'created_at', v_row.created_at,
      'ktx', COALESCE(v_row.ktx, ''),
      'day', COALESCE(v_row.day, ''),
      'phong_so', COALESCE(v_row.phong_so, '')
    );
  END IF;

  RETURN jsonb_build_object('has_pending', false);
END;
$$;

REVOKE ALL ON FUNCTION public.check_pending_registration_public(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_pending_registration_public(TEXT) TO anon, authenticated;
