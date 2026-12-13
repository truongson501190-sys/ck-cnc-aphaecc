-- 048: Thêm phân loại máy thứ 4 "other" (Máy Khác) vào ràng buộc category.
-- Thay thế constraint cũ (047) để cho phép category = 'other'.

ALTER TABLE public.machines DROP CONSTRAINT IF EXISTS machines_category_check;
ALTER TABLE public.machines
  ADD CONSTRAINT machines_category_check CHECK (category IN ('large', 'small', 'portable', 'other'));

COMMENT ON COLUMN public.machines.category IS 'Phân loại máy: large (máy lớn), small (máy nhỏ), portable (máy di động), other (máy khác).';
