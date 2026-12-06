-- ============================================================================
-- KTX PHUOC VINH TAY — RE-ENTRY HISTORY PURGE (OPTION A: SMART CLEANUP)
-- Migration: 20261209000000_reentry_history_purge_rpc.sql
--
-- Features:
--   1. Adds `hidden_from_reentry` boolean flag on `public.worker_deletion_log`
--      so old check-out logs can be permanently removed from the Re-entry list
--      WITHOUT altering Fluctuation Report (Báo cáo Biến Động) daily counts.
--   2. Keeps `public.worker_deletion_log` strictly APPEND-ONLY for direct
--      client calls (preserving all 19/19 security audit checks).
--   3. Provides Admin-only `SECURITY DEFINER` RPC `purge_reentry_history_atomic`
--      that:
--        - Hard-deletes selected rows from `public.worker_stay_history`
--        - By default hides selected rows in `public.worker_deletion_log`
--          (`hidden_from_reentry = TRUE`) so reports remain accurate
--        - Optionally hard-deletes selected rows from `public.worker_deletion_log`
--          when `p_hard_delete_deletion_log = TRUE` (for test/mistaken entries)
--        - NEVER touches `workers`, `worker_blacklist`, or `worker_disciplines`
--        - Logs every purge operation to `public.audit_logs`
--
-- 100% IDEMPOTENT: Safe to run multiple times in Supabase SQL Editor.
-- ============================================================================

-- 1. Add visibility column + partial index on public.worker_deletion_log
DO $$
BEGIN
  IF to_regclass('public.worker_deletion_log') IS NOT NULL THEN
    ALTER TABLE public.worker_deletion_log
      ADD COLUMN IF NOT EXISTS hidden_from_reentry BOOLEAN NOT NULL DEFAULT FALSE;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_worker_deletion_log_visible_reentry
  ON public.worker_deletion_log (deleted_at DESC)
  WHERE hidden_from_reentry = FALSE;

-- 2. Admin-only atomic purge RPC for Re-entry Modal (Option A)
CREATE OR REPLACE FUNCTION public.purge_reentry_history_atomic(
  p_history_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_deletion_log_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_hard_delete_deletion_log BOOLEAN DEFAULT FALSE,
  p_sample_labels TEXT[] DEFAULT ARRAY[]::TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_history_ids UUID[] := COALESCE(p_history_ids, ARRAY[]::UUID[]);
  v_deletion_ids UUID[] := COALESCE(p_deletion_log_ids, ARRAY[]::UUID[]);
  v_hard_mode BOOLEAN := COALESCE(p_hard_delete_deletion_log, FALSE);
  v_history_deleted INTEGER := 0;
  v_log_hidden INTEGER := 0;
  v_log_deleted INTEGER := 0;
  v_actor TEXT := 'Admin';
  v_samples TEXT := '';
  v_detail TEXT := '';
BEGIN
  -- Strict server-side Admin/Super Admin authorization
  IF NOT public.is_admin_user() THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'Chỉ Admin hoặc Quản trị tối cao mới có quyền xóa hồ sơ tái nhập.'
    );
  END IF;

  -- Guard against empty or excessively large batches
  IF COALESCE(array_length(v_history_ids, 1), 0) = 0
     AND COALESCE(array_length(v_deletion_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'Không có hồ sơ hợp lệ nào được chọn để xóa.'
    );
  END IF;

  IF COALESCE(array_length(v_history_ids, 1), 0) > 500
     OR COALESCE(array_length(v_deletion_ids, 1), 0) > 500 THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'Mỗi lần xóa tối đa 500 bản ghi để đảm bảo an toàn giao dịch.'
    );
  END IF;

  -- 1. Hard-delete archived full profiles from worker_stay_history
  IF COALESCE(array_length(v_history_ids, 1), 0) > 0
     AND to_regclass('public.worker_stay_history') IS NOT NULL THEN
    DELETE FROM public.worker_stay_history
    WHERE id = ANY(v_history_ids);
    GET DIAGNOSTICS v_history_deleted = ROW_COUNT;
  END IF;

  -- 2. Handle worker_deletion_log according to Option A mode
  IF COALESCE(array_length(v_deletion_ids, 1), 0) > 0
     AND to_regclass('public.worker_deletion_log') IS NOT NULL THEN
    IF v_hard_mode THEN
      DELETE FROM public.worker_deletion_log
      WHERE id = ANY(v_deletion_ids);
      GET DIAGNOSTICS v_log_deleted = ROW_COUNT;
    ELSE
      UPDATE public.worker_deletion_log
      SET hidden_from_reentry = TRUE
      WHERE id = ANY(v_deletion_ids)
        AND hidden_from_reentry = FALSE;
      GET DIAGNOSTICS v_log_hidden = ROW_COUNT;
    END IF;
  END IF;

  -- 3. Record immutable audit trail
  IF (v_history_deleted + v_log_hidden + v_log_deleted) > 0
     AND to_regclass('public.audit_logs') IS NOT NULL THEN
    SELECT COALESCE(NULLIF(TRIM(p.full_name), ''), NULLIF(TRIM(p.email), ''), 'Admin')
      INTO v_actor
    FROM public.profiles p
    WHERE p.id = auth.uid()
    LIMIT 1;

    IF COALESCE(array_length(p_sample_labels, 1), 0) > 0 THEN
      SELECT string_agg(LEFT(TRIM(lbl), 80), ', ')
        INTO v_samples
      FROM (
        SELECT unnest(p_sample_labels) AS lbl
        LIMIT 6
      ) s
      WHERE TRIM(COALESCE(lbl, '')) <> '';
    END IF;

    v_detail := format(
      'Dọn mục Tái nhập KTX: xóa vĩnh viễn %s hồ sơ lưu trữ; %s nhật ký check-out%s.',
      v_history_deleted,
      CASE
        WHEN v_hard_mode THEN format('xóa trắng %s', v_log_deleted)
        ELSE format('ẩn khỏi tái nhập %s (giữ nguyên Báo cáo Biến Động)', v_log_hidden)
      END,
      CASE
        WHEN COALESCE(v_samples, '') <> '' THEN format(' [%s]', v_samples)
        ELSE ''
      END
    );

    INSERT INTO public.audit_logs ("timestamp", account, action, detail)
    VALUES (NOW(), COALESCE(v_actor, 'Admin'), 'REENTRY_HISTORY_PURGE', v_detail);
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'history_deleted', v_history_deleted,
    'deletion_log_hidden', v_log_hidden,
    'deletion_log_deleted', v_log_deleted,
    'hard_delete_mode', v_hard_mode,
    'total_affected', v_history_deleted + v_log_hidden + v_log_deleted
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_reentry_history_atomic(UUID[], UUID[], BOOLEAN, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_reentry_history_atomic(UUID[], UUID[], BOOLEAN, TEXT[]) TO authenticated;
