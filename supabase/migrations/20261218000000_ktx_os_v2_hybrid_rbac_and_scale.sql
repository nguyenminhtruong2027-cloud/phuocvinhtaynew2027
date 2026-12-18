-- ============================================================================
-- KTX OS 2.0 — Hybrid RBAC (12 Capabilities), Cloud Preferences & Big-Data Scale
-- 100% Idempotent & Backward Compatible Migration for Supabase PostgreSQL
-- ============================================================================

-- 1. Add granular RBAC overrides (`permissions`) & cloud-synced per-account settings (`preferences`)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.profiles.permissions IS
  'Hybrid RBAC per-capability overrides (JSONB boolean map over base role defaults).';
COMMENT ON COLUMN public.profiles.preferences IS
  'Per-account cloud preferences (pinnedItems, savedWorkerViews, workerTablePrefs, defaultKtxScope).';

-- 2. Server-side Hybrid RBAC evaluation helper: public.has_capability(capability_key)
CREATE OR REPLACE FUNCTION public.has_capability(p_capability TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_perms JSONB;
  v_override TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT role, COALESCE(permissions, '{}'::jsonb)
  INTO v_role, v_perms
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_role IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Super Admin always holds every capability
  IF v_role = 'super_admin' THEN
    RETURN TRUE;
  END IF;

  -- Explicit per-account JSONB override takes precedence
  IF v_perms ? p_capability THEN
    v_override := v_perms ->> p_capability;
    IF v_override = 'true' THEN
      RETURN TRUE;
    ELSIF v_override = 'false' THEN
      RETURN FALSE;
    END IF;
  END IF;

  -- Base role defaults (aligned with src/lib/permissions.ts)
  IF v_role = 'admin' THEN
    RETURN p_capability IN (
      'edit_workers',
      'delete_workers',
      'bulk_import_export',
      'manage_beds_rooms',
      'approve_qr',
      'approve_proposals',
      'manage_discipline',
      'manage_blacklist',
      'manage_maintenance',
      'manage_handover',
      'manage_accounts',
      'manage_system'
    );
  ELSIF v_role = 'staff' THEN
    RETURN p_capability IN (
      'edit_workers',
      'manage_beds_rooms',
      'approve_qr',
      'manage_discipline',
      'manage_handover'
    );
  ELSIF v_role = 'technician' THEN
    RETURN p_capability IN (
      'manage_maintenance',
      'manage_handover'
    );
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.has_capability(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_capability(TEXT) TO authenticated;

-- 3. Anti-Escalation Trigger on public.profiles:
--    Users may update their own `preferences` / display name,
--    but ONLY admin / super_admin may change `role`, `permissions`, or `assigned_blocks`.
CREATE OR REPLACE FUNCTION public.guard_profile_privilege_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT;
BEGIN
  -- Allow service_role / postgres migrations / SQL editor
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_caller_role
  FROM public.profiles
  WHERE id = auth.uid();

  -- Non-admins cannot alter role, permissions, or assigned_blocks
  IF COALESCE(v_caller_role, '') NOT IN ('admin', 'super_admin') THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.permissions IS DISTINCT FROM OLD.permissions
       OR NEW.assigned_blocks IS DISTINCT FROM OLD.assigned_blocks THEN
      RAISE EXCEPTION 'Không có quyền thay đổi vai trò, quyền chi tiết hoặc phạm vi dãy phụ trách.';
    END IF;
  END IF;

  -- Regular admin cannot promote anyone to super_admin or modify an existing super_admin
  IF v_caller_role = 'admin' THEN
    IF OLD.role = 'super_admin' OR NEW.role = 'super_admin' THEN
      RAISE EXCEPTION 'Chỉ Siêu Quản Trị (super_admin) mới được thay đổi tài khoản Siêu Quản Trị.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privilege_escalation ON public.profiles;
CREATE TRIGGER trg_guard_profile_privilege_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privilege_escalation();

-- Allow every authenticated user to update their own profile row (trigger blocks role/permissions escalation)
DROP POLICY IF EXISTS "profiles_update_own_preferences" ON public.profiles;
CREATE POLICY "profiles_update_own_preferences"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 4. High-Scale Composite Indexes for 20,000+ Workers & < 50ms Delta Cursor Sync
CREATE INDEX IF NOT EXISTS idx_workers_active_updated_at
  ON public.workers (updated_at DESC)
  WHERE ngay_ra_ktx IS NULL OR ngay_ra_ktx = '';

CREATE INDEX IF NOT EXISTS idx_workers_active_location
  ON public.workers (ktx, day, phong_so)
  WHERE ngay_ra_ktx IS NULL OR ngay_ra_ktx = '';

CREATE INDEX IF NOT EXISTS idx_workers_active_unit
  ON public.workers (don_vi)
  WHERE ngay_ra_ktx IS NULL OR ngay_ra_ktx = '';

-- Refresh PostgREST schema cache so new columns & RPC are immediately available
NOTIFY pgrst, 'reload schema';
