BEGIN;

-- Forward-only reconciliation; keep the historical 008 and 015 migrations unchanged.
-- Add quoted camel-case columns used by the production report client.
ALTER TABLE public.production_reports
  ADD COLUMN IF NOT EXISTS "ngayThang" DATE,
  ADD COLUMN IF NOT EXISTS "maySanXuat" TEXT,
  ADD COLUMN IF NOT EXISTS "duAn" TEXT,
  ADD COLUMN IF NOT EXISTS "banVeSo" TEXT,
  ADD COLUMN IF NOT EXISTS "chiTietSo" TEXT,
  ADD COLUMN IF NOT EXISTS "tenChiTiet" TEXT,
  ADD COLUMN IF NOT EXISTS "noiDungGiaCong" TEXT,
  ADD COLUMN IF NOT EXISTS "soLuongHoanThanh" NUMERIC(18, 4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "vatLieu" TEXT,
  ADD COLUMN IF NOT EXISTS "nguyenCongSo" TEXT,
  ADD COLUMN IF NOT EXISTS "toolEntries" JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS "cpMay" NUMERIC(18, 4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cpDaoCu" NUMERIC(18, 4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "nguoiVanHanh" TEXT,
  ADD COLUMN IF NOT EXISTS "nguoiKiemTra" TEXT,
  ADD COLUMN IF NOT EXISTS "tgTrenCa" TEXT,
  ADD COLUMN IF NOT EXISTS "tgGaPhoi" TEXT,
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "isLocked" BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS "lockedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "lockedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "gioGa" NUMERIC(18, 4),
  ADD COLUMN IF NOT EXISTS "gioChay" NUMERIC(18, 4),
  ADD COLUMN IF NOT EXISTS "chiPhiGa" NUMERIC(18, 4),
  ADD COLUMN IF NOT EXISTS "chiPhiChayMay" NUMERIC(18, 4),
  ADD COLUMN IF NOT EXISTS "chiPhiDao" NUMERIC(18, 4);

CREATE INDEX IF NOT EXISTS idx_prod_reports_ngayThang
  ON public.production_reports ("ngayThang" DESC);
CREATE INDEX IF NOT EXISTS idx_prod_reports_maySanXuat
  ON public.production_reports ("maySanXuat");
CREATE INDEX IF NOT EXISTS idx_prod_reports_duAn
  ON public.production_reports ("duAn");
CREATE INDEX IF NOT EXISTS idx_prod_reports_khach_hang
  ON public.production_reports (khach_hang);
CREATE INDEX IF NOT EXISTS idx_prod_reports_status
  ON public.production_reports (status);
CREATE INDEX IF NOT EXISTS idx_prod_reports_locked
  ON public.production_reports (is_locked)
  WHERE is_locked = true;

-- Extend the canonical inventory-count schema without changing its status or variance columns.
ALTER TABLE public.inventory_count_sessions
  ADD COLUMN IF NOT EXISTS completed_by TEXT,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS posted_by TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE public.inventory_count_lines
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(18, 4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS counted_by TEXT,
  ADD COLUMN IF NOT EXISTS counted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_inv_count_sessions_warehouse
  ON public.inventory_count_sessions (warehouse_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_sessions_status
  ON public.inventory_count_sessions (status);
CREATE INDEX IF NOT EXISTS idx_inv_count_sessions_created
  ON public.inventory_count_sessions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inv_count_lines_session
  ON public.inventory_count_lines (session_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_lines_product
  ON public.inventory_count_lines (product_id);
CREATE INDEX IF NOT EXISTS idx_inv_count_lines_variance
  ON public.inventory_count_lines (session_id)
  WHERE variance_qty <> 0;

COMMIT;
