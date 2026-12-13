-- 046: Thêm cột setup_hours (thời gian gá đặt máy, đơn vị giờ) cho module Kế hoạch sản xuất.
ALTER TABLE public.production_plans
  ADD COLUMN IF NOT EXISTS setup_hours NUMERIC(18,4) DEFAULT 0;
