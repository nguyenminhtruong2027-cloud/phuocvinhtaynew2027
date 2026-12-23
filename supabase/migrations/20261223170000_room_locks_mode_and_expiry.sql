-- Optional, purely additive migration for public.room_locks
-- Adds lock_mode ('intake_only' | 'full_block') and expected unlock_at date.
-- Safe & idempotent: does not modify any existing RPC, trigger, or RLS policy.

ALTER TABLE public.room_locks
  ADD COLUMN IF NOT EXISTS lock_mode TEXT NOT NULL DEFAULT 'intake_only';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'room_locks_lock_mode_check'
      AND conrelid = 'public.room_locks'::regclass
  ) THEN
    ALTER TABLE public.room_locks
      ADD CONSTRAINT room_locks_lock_mode_check
      CHECK (lock_mode IN ('intake_only', 'full_block'));
  END IF;
END;
$$;

ALTER TABLE public.room_locks
  ADD COLUMN IF NOT EXISTS unlock_at DATE;

CREATE INDEX IF NOT EXISTS idx_room_locks_unlock_at
  ON public.room_locks (unlock_at)
  WHERE locked = TRUE AND unlock_at IS NOT NULL;

NOTIFY pgrst, 'reload schema';
