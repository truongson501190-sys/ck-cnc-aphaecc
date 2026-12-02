-- Theo dõi tiến độ sản xuất

CREATE TABLE IF NOT EXISTS public.progress_tracking (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL,
  product_code TEXT NOT NULL,
  product_name TEXT NOT NULL,
  machine TEXT,
  operator TEXT,
  progress_percent NUMERIC(5,2) DEFAULT 0
    CHECK (progress_percent >= 0 AND progress_percent <= 100),
  status TEXT NOT NULL DEFAULT 'on_track'
    CHECK (status IN ('on_track', 'delayed', 'completed')),
  updated_at DATE NOT NULL DEFAULT CURRENT_DATE,
  comment TEXT,
  raw_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_progress_tracking_order
  ON public.progress_tracking(order_number);
CREATE INDEX IF NOT EXISTS idx_progress_tracking_updated
  ON public.progress_tracking(updated_at DESC);

ALTER TABLE public.progress_tracking ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS progress_tracking_all ON public.progress_tracking;
CREATE POLICY progress_tracking_all ON public.progress_tracking
  FOR ALL USING (true) WITH CHECK (true);
GRANT ALL ON public.progress_tracking TO anon, authenticated;

COMMENT ON TABLE public.progress_tracking IS 'Ghi nhận tiến độ theo đơn hàng và lệnh sản xuất.';
