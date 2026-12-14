-- 049: Thêm cờ auto_progress (tự động tính tiến độ theo thời gian) cho module Kế hoạch sản xuất.
ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS auto_progress BOOLEAN DEFAULT FALSE;
