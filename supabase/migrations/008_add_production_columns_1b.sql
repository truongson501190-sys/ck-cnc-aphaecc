-- 008_add_production_columns_1b.sql
-- Batch đệm giữa 007 và 009: các cột + index tra cứu mà mapReportToDb gửi lên
-- nhưng 007/009 chưa cover. Tất cả đều IF NOT EXISTS để idempotent với 010.

ALTER TABLE public.production_reports
  ADD COLUMN IF NOT EXISTS "ngayThang"        DATE,
  ADD COLUMN IF NOT EXISTS "maySanXuat"       TEXT,
  ADD COLUMN IF NOT EXISTS "duAn"             TEXT,
  ADD COLUMN IF NOT EXISTS "khachHang"        TEXT,
  ADD COLUMN IF NOT EXISTS "banVeSo"          TEXT,
  ADD COLUMN IF NOT EXISTS "chiTietSo"        TEXT,
  ADD COLUMN IF NOT EXISTS "tenChiTiet"       TEXT,
  ADD COLUMN IF NOT EXISTS "noiDungGiaCong"   TEXT,
  ADD COLUMN IF NOT EXISTS "soLuongHoanThanh" NUMERIC(18,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "vatLieu"          TEXT,
  ADD COLUMN IF NOT EXISTS "nguyenCongSo"     TEXT,
  ADD COLUMN IF NOT EXISTS "toolEntries"      JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "workTimeEntries"  JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "setupTimeEntries" JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "ca"               TEXT,
  ADD COLUMN IF NOT EXISTS "cpMay"            NUMERIC(18,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cpDaoCu"           NUMERIC(18,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "nguoiVanHanh"      TEXT,
  ADD COLUMN IF NOT EXISTS "nguoiKiemTra"      TEXT,
  ADD COLUMN IF NOT EXISTS "tgTrenCa"          TEXT,
  ADD COLUMN IF NOT EXISTS "tgGaPhoi"          TEXT;

-- Index tra cứu (không trùng với 010 – 010 không tạo index)
CREATE INDEX IF NOT EXISTS idx_prod_reports_ngayThang
  ON public.production_reports ("ngayThang" DESC);
CREATE INDEX IF NOT EXISTS idx_prod_reports_maySanXuat
  ON public.production_reports ("maySanXuat");
CREATE INDEX IF NOT EXISTS idx_prod_reports_duAn
  ON public.production_reports ("duAn");
CREATE INDEX IF NOT EXISTS idx_prod_reports_khachHang
  ON public.production_reports ("khachHang");
CREATE INDEX IF NOT EXISTS idx_prod_reports_status
  ON public.production_reports (status);
CREATE INDEX IF NOT EXISTS idx_prod_reports_locked
  ON public.production_reports (is_locked) WHERE is_locked = true;
