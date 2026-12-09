-- Phase 6: Mở rộng bảng worker_disciplines hỗ trợ trích dẫn Quy định Nội bộ chung (Nhóm 1/2/3, Mã tình huống, Tái phạm, Người làm chứng)
DO $$
BEGIN
  IF to_regclass('public.worker_disciplines') IS NOT NULL THEN
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS rule_code TEXT DEFAULT '';
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS rule_group SMALLINT;
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS rule_article_id TEXT DEFAULT '';
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS rule_title TEXT DEFAULT '';
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS repeat_count INTEGER DEFAULT 0;
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS witness_name TEXT DEFAULT '';
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS refused_to_sign BOOLEAN DEFAULT false;
    ALTER TABLE public.worker_disciplines ADD COLUMN IF NOT EXISTS evidence_photos JSONB DEFAULT '[]'::jsonb;

    CREATE INDEX IF NOT EXISTS idx_worker_disciplines_rule_group
      ON public.worker_disciplines (rule_group, incident_date DESC);
    CREATE INDEX IF NOT EXISTS idx_worker_disciplines_rule_article
      ON public.worker_disciplines (rule_article_id);
  END IF;
END $$;
