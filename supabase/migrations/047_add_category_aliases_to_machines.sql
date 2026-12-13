-- 047: Nâng cấp danh mục máy lên Database.
-- Thêm cột category (phân loại máy) và aliases (tên viết tắt) cho bảng machines,
-- đồng thời seed 34 máy từ MACHINE_CATALOG (FE) để chuẩn hóa ERP.
-- Seed khớp theo ma_may (MAY001..MAY034) nên chạy lại nhiều lần vẫn an toàn.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Thêm cột category + aliases
-- ---------------------------------------------------------------------------
ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'small',
  ADD COLUMN IF NOT EXISTS aliases TEXT[] NOT NULL DEFAULT '{}'::text[];

-- ---------------------------------------------------------------------------
-- 2. Ràng buộc giá trị hợp lệ cho category
-- ---------------------------------------------------------------------------
ALTER TABLE public.machines DROP CONSTRAINT IF EXISTS machines_category_check;
ALTER TABLE public.machines
  ADD CONSTRAINT machines_category_check
  CHECK (category IN ('large', 'small', 'portable'));

-- ---------------------------------------------------------------------------
-- 3. Đảm bảo ma_may là duy nhất để dùng làm conflict target khi seed.
--    (Index một phần, chỉ áp cho các dòng có ma_may khác NULL.)
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS ux_machines_ma_may
  ON public.machines (ma_may)
  WHERE ma_may IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Seed 34 máy từ MACHINE_CATALOG
-- ---------------------------------------------------------------------------
INSERT INTO public.machines (ma_may, ten_may, category, aliases, status)
VALUES
  ('MAY001', 'Máy CNC FB160HC', 'large', ARRAY['BF160HC', 'FB160HC']::text[], 'active'),
  ('MAY002', 'Máy CNC TOS VARNSDORF', 'large', ARRAY['TOS VARNSDORF', 'TOS']::text[], 'active'),
  ('MAY003', 'Máy MITSUBISHI M-VB24/13', 'large', ARRAY['M-VB24/13', 'MITSUBISHI']::text[], 'active'),
  ('MAY004', 'Máy Phay CNC LP5020', 'large', ARRAY['LP5020']::text[], 'active'),
  ('MAY005', 'Máy Phay CNC SP2016', 'large', ARRAY['SP2016']::text[], 'active'),
  ('MAY006', 'Máy Phay CNC Hision GNU', 'large', ARRAY['Hision GNU', 'GNU']::text[], 'active'),
  ('MAY007', 'Máy doa Phay Union', 'large', ARRAY['Union']::text[], 'active'),
  ('MAY008', 'Máy doa SHIBAURA B2', 'large', ARRAY['Shibaura B2', 'B2']::text[], 'active'),
  ('MAY009', 'Máy tiện SHIBAURA TSS - 30/55A', 'large', ARRAY['SHIBAURA TSS', 'TSS-30/55A']::text[], 'active'),
  ('MAY010', 'Máy tiện O-M-LTD', 'large', ARRAY['O-M-LTD', 'OM']::text[], 'active'),
  ('MAY011', 'Máy tiện KOTOBUKI', 'large', ARRAY['KOTOBUKI']::text[], 'active'),
  ('MAY012', 'Máy Tiện DAINICHI', 'large', ARRAY['DAINICHI']::text[], 'active'),
  ('MAY013', 'Máy tiện Hankook', 'large', ARRAY['Hankook']::text[], 'active'),
  ('MAY014', 'Máy bào UCHIDA', 'large', ARRAY['UCHIDA']::text[], 'active'),
  ('MAY015', 'Máy khoan OGAWA', 'large', ARRAY['OGAWA']::text[], 'active'),
  ('MAY016', 'Máy doa MODEL 2K636', 'large', ARRAY['2K636', 'MODEL 2K636']::text[], 'active'),
  ('MAY017', 'Máy Phay Hision VMC1300II', 'small', ARRAY['Máy Phay Hisian VMC1300II', 'VMC1300II']::text[], 'active'),
  ('MAY018', 'Máy Phay Hision VMC1200II', 'small', ARRAY['Máy Phay Hisian VMC1200II', 'VMC1200II']::text[], 'active'),
  ('MAY019', 'Máy Phay CNC Hision VMC1000II/P', 'small', ARRAY['VMC1000II/P']::text[], 'active'),
  ('MAY020', 'Máy Phay CNC Hision VMC1000II', 'small', ARRAY['VMC1000II']::text[], 'active'),
  ('MAY021', 'MÁY PHAY DOOSAN', 'small', ARRAY['DOOSAN']::text[], 'active'),
  ('MAY022', 'MÁY PHAY HITACHI SEIKI', 'small', ARRAY['HITACHI SEIKI', 'HITACHI']::text[], 'active'),
  ('MAY023', 'MÁY PHAY OKK', 'small', ARRAY['OKK']::text[], 'active'),
  ('MAY024', 'MÁY TIỆN DOOSAN LYNX 300', 'small', ARRAY['LYNX 300']::text[], 'active'),
  ('MAY025', 'Máy tiện CNC HISION TC25', 'small', ARRAY['TC25', 'HISION TC25']::text[], 'active'),
  ('MAY026', 'Máy tiện Okuma', 'small', ARRAY['Okuma']::text[], 'active'),
  ('MAY027', 'Máy tiện LLA', 'small', ARRAY['LLA']::text[], 'active'),
  ('MAY028', 'Máy Tiện Tuda', 'small', ARRAY['Tuda']::text[], 'active'),
  ('MAY029', 'Máy cắt dây DATE', 'small', ARRAY['DATE']::text[], 'active'),
  ('MAY030', 'Máy doa di động', 'portable', ARRAY[]::text[], 'active'),
  ('MAY031', 'Portable Machine tool CLIMAX', 'portable', ARRAY['CLIMAX']::text[], 'active'),
  ('MAY032', 'ID Mounted Electric portable Flange facing machine FLS-610', 'portable', ARRAY['FLS-610']::text[], 'active'),
  ('MAY033', 'ID Mounted Electric Flange facing machine', 'portable', ARRAY[]::text[], 'active'),
  ('MAY034', 'Manual Flange facing machine MFC-350', 'portable', ARRAY['MFC-350']::text[], 'active')
ON CONFLICT (ma_may) WHERE ma_may IS NOT NULL
DO UPDATE SET
  ten_may = EXCLUDED.ten_may,
  category = EXCLUDED.category,
  aliases = EXCLUDED.aliases,
  status = EXCLUDED.status;

COMMIT;

COMMENT ON COLUMN public.machines.category IS 'Phân loại máy: large (máy lớn), small (máy nhỏ), portable (máy di động).';
COMMENT ON COLUMN public.machines.aliases IS 'Danh sách tên viết tắt/bí danh để chuẩn hóa tên máy.';
