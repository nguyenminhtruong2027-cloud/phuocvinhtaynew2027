-- ============================================================================
-- KTX OS v3.0 — PACKAGE 1: CORE NORMALIZED TABLES & 6,000-WORKER INDEXES
-- Safe & 100% Idempotent: can be executed multiple times without errors.
-- Eliminates Read-Modify-Write race conditions on system_settings JSON blobs
-- and adds covering indexes for high-frequency realtime & dashboard queries.
-- ============================================================================

-- 1. Normalized Departed Workers Table (replaces single-row JSON array in system_settings)
CREATE TABLE IF NOT EXISTS public.departed_workers (
  id TEXT PRIMARY KEY,
  identity_key TEXT NOT NULL UNIQUE,
  worker_id TEXT,
  ho_va_ten TEXT NOT NULL,
  ma_nv TEXT DEFAULT '',
  ktx TEXT DEFAULT '',
  day TEXT DEFAULT '',
  phong_so TEXT DEFAULT '',
  giuong TEXT DEFAULT '',
  don_vi TEXT DEFAULT '',
  tieu_doan TEXT DEFAULT '',
  gioi_tinh TEXT DEFAULT 'Nam',
  ngay_sinh TEXT DEFAULT '',
  cccd TEXT DEFAULT '',
  so_dien_thoai TEXT DEFAULT '',
  ho_khau_tinh TEXT DEFAULT '',
  to_truong TEXT DEFAULT '',
  sdt_to_truong TEXT DEFAULT '',
  ngay_vao_ktx TEXT DEFAULT '',
  cccd_ngay_cap TEXT DEFAULT '',
  cccd_ngay_het_han TEXT DEFAULT '',
  cccd_noi_cap TEXT DEFAULT '',
  cmnd_cu TEXT DEFAULT '',
  dan_toc TEXT DEFAULT '',
  quoc_tich TEXT DEFAULT '',
  que_quan TEXT DEFAULT '',
  nghe_nghiep TEXT DEFAULT '',
  reason TEXT NOT NULL DEFAULT 'nghi_viec',
  note TEXT,
  departed_date TEXT NOT NULL,
  departed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  departed_by TEXT,
  restored_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_departed_workers_active_date
  ON public.departed_workers (departed_at DESC)
  WHERE restored_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_departed_workers_cccd
  ON public.departed_workers (cccd)
  WHERE cccd IS NOT NULL AND cccd <> '';

ALTER TABLE public.departed_workers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "departed_workers_auth_select" ON public.departed_workers;
CREATE POLICY "departed_workers_auth_select"
  ON public.departed_workers FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "departed_workers_auth_write" ON public.departed_workers;
CREATE POLICY "departed_workers_auth_write"
  ON public.departed_workers FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 2. Normalized Room Locks Table (atomic per-room lock/unlock)
CREATE TABLE IF NOT EXISTS public.room_locks (
  room_key TEXT PRIMARY KEY,
  ktx TEXT NOT NULL,
  day TEXT NOT NULL,
  phong_so TEXT NOT NULL,
  locked BOOLEAN NOT NULL DEFAULT TRUE,
  reason TEXT DEFAULT 'Tạm khóa (vệ sinh / sửa chữa)',
  updated_by TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_room_locks_active
  ON public.room_locks (ktx, day)
  WHERE locked = TRUE;

ALTER TABLE public.room_locks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "room_locks_auth_select" ON public.room_locks;
CREATE POLICY "room_locks_auth_select"
  ON public.room_locks FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "room_locks_auth_write" ON public.room_locks;
CREATE POLICY "room_locks_auth_write"
  ON public.room_locks FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 3. Normalized Room Leaders Table (atomic per-room leader assignment)
CREATE TABLE IF NOT EXISTS public.room_leaders (
  room_key TEXT PRIMARY KEY,
  ktx TEXT NOT NULL,
  day TEXT NOT NULL,
  phong_so TEXT NOT NULL,
  worker_id TEXT NOT NULL,
  leader_name TEXT NOT NULL,
  leader_phone TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_room_leaders_ktx_day
  ON public.room_leaders (ktx, day);

ALTER TABLE public.room_leaders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "room_leaders_auth_select" ON public.room_leaders;
CREATE POLICY "room_leaders_auth_select"
  ON public.room_leaders FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "room_leaders_auth_write" ON public.room_leaders;
CREATE POLICY "room_leaders_auth_write"
  ON public.room_leaders FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 4. Normalized Duty Roster Table (shift schedule foundation)
CREATE TABLE IF NOT EXISTS public.duty_roster (
  roster_date DATE NOT NULL,
  shift_code TEXT NOT NULL,
  ktx TEXT NOT NULL DEFAULT 'KTX Phước Vĩnh Tây',
  staff_name TEXT NOT NULL,
  staff_phone TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  updated_by TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (roster_date, shift_code, ktx)
);

CREATE INDEX IF NOT EXISTS idx_duty_roster_date
  ON public.duty_roster (roster_date DESC);

ALTER TABLE public.duty_roster ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "duty_roster_auth_select" ON public.duty_roster;
CREATE POLICY "duty_roster_auth_select"
  ON public.duty_roster FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "duty_roster_auth_write" ON public.duty_roster;
CREATE POLICY "duty_roster_auth_write"
  ON public.duty_roster FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 5. Covering Performance Indexes for 6,000+ Workers & Live Operations Hub
DO $$
BEGIN
  -- Fast delta sync & active resident pagination on workers
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'updated_at'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'ngay_ra_ktx'
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_workers_active_updated ON public.workers (updated_at DESC) WHERE ngay_ra_ktx IS NULL OR ngay_ra_ktx = ''''';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'workers' AND column_name = 'ngay_ra_ktx'
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_workers_active_id ON public.workers (id) WHERE ngay_ra_ktx IS NULL OR ngay_ra_ktx = ''''';
  END IF;

  -- Fast pending registration & checkout inbox count
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'worker_registrations' AND column_name = 'status'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'worker_registrations' AND column_name = 'created_at'
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_worker_registrations_pending ON public.worker_registrations (created_at DESC) WHERE status = ''pending''';
  END IF;

  -- Fast active maintenance tickets for OperationsContext
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'maintenance_tickets' AND column_name = 'priority'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'maintenance_tickets' AND column_name = 'status'
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_maintenance_tickets_active ON public.maintenance_tickets (priority, created_at DESC) WHERE status IN (''open'', ''in_progress'')';
  END IF;

  -- Fast pending shift handover acknowledgement lookup (uses shift_date + status = 'pending_ack')
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shift_handover_logs' AND column_name = 'shift_date'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shift_handover_logs' AND column_name = 'status'
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_shift_handover_pending_ack ON public.shift_handover_logs (shift_date DESC, created_at DESC) WHERE status = ''pending_ack''';
  END IF;

  -- Fast open discipline records lookup (10-day defense deadline tracking)
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'worker_disciplines' AND column_name = 'status'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'worker_disciplines' AND column_name = 'created_at'
  ) THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_worker_disciplines_open ON public.worker_disciplines (created_at DESC) WHERE status = ''open''';
  END IF;
END $$;

-- 6. Safely enroll new normalized tables in supabase_realtime publication (if publication exists)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.departed_workers;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_locks;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.room_leaders;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
