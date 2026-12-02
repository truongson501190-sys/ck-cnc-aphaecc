BEGIN;

ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS ma_may TEXT,
  ADD COLUMN IF NOT EXISTS ten_may TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS ma_loai TEXT,
  ADD COLUMN IF NOT EXISTS ten_loai TEXT,
  ADD COLUMN IF NOT EXISTS don_vi TEXT,
  ADD COLUMN IF NOT EXISTS ghi_chu TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS ma_du_an TEXT,
  ADD COLUMN IF NOT EXISTS ten_du_an TEXT,
  ADD COLUMN IF NOT EXISTS khach_hang TEXT,
  ADD COLUMN IF NOT EXISTS ngay_bat_dau DATE,
  ADD COLUMN IF NOT EXISTS ngay_ket_thuc DATE,
  ADD COLUMN IF NOT EXISTS ghi_chu TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

ALTER TABLE public.warehouses
  ADD COLUMN IF NOT EXISTS ma_kho TEXT,
  ADD COLUMN IF NOT EXISTS ten_kho TEXT,
  ADD COLUMN IF NOT EXISTS vi_tri TEXT,
  ADD COLUMN IF NOT EXISTS ghi_chu TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

UPDATE public.machines
SET ma_may = COALESCE(ma_may, "maMay"),
    ten_may = COALESCE(ten_may, "tenMay"),
    created_at = COALESCE(created_at, "createdAt", now()),
    updated_at = COALESCE(updated_at, "updatedAt", now()),
    "maMay" = COALESCE("maMay", ma_may),
    "tenMay" = COALESCE("tenMay", ten_may),
    "createdAt" = COALESCE("createdAt", created_at, now()),
    "updatedAt" = COALESCE("updatedAt", updated_at, now());

UPDATE public.categories
SET ma_loai = COALESCE(ma_loai, "maLoai"),
    ten_loai = COALESCE(ten_loai, "tenLoai"),
    don_vi = COALESCE(don_vi, "donVi"),
    ghi_chu = COALESCE(ghi_chu, "ghiChu"),
    created_at = COALESCE(created_at, "createdAt", now()),
    updated_at = COALESCE(updated_at, "updatedAt", now()),
    "maLoai" = COALESCE("maLoai", ma_loai),
    "tenLoai" = COALESCE("tenLoai", ten_loai),
    "donVi" = COALESCE("donVi", don_vi),
    "ghiChu" = COALESCE("ghiChu", ghi_chu),
    "createdAt" = COALESCE("createdAt", created_at, now()),
    "updatedAt" = COALESCE("updatedAt", updated_at, now());

UPDATE public.projects
SET ma_du_an = COALESCE(ma_du_an, "maDuAn"),
    ten_du_an = COALESCE(ten_du_an, "tenDuAn"),
    khach_hang = COALESCE(khach_hang, "khachHang"),
    ngay_bat_dau = COALESCE(ngay_bat_dau, "ngayBatDau"),
    ngay_ket_thuc = COALESCE(ngay_ket_thuc, "ngayKetThuc"),
    ghi_chu = COALESCE(ghi_chu, "ghiChu"),
    created_at = COALESCE(created_at, "createdAt", now()),
    updated_at = COALESCE(updated_at, "updatedAt", now()),
    "maDuAn" = COALESCE("maDuAn", ma_du_an),
    "tenDuAn" = COALESCE("tenDuAn", ten_du_an),
    "khachHang" = COALESCE("khachHang", khach_hang),
    "ngayBatDau" = COALESCE("ngayBatDau", ngay_bat_dau),
    "ngayKetThuc" = COALESCE("ngayKetThuc", ngay_ket_thuc),
    "ghiChu" = COALESCE("ghiChu", ghi_chu),
    "createdAt" = COALESCE("createdAt", created_at, now()),
    "updatedAt" = COALESCE("updatedAt", updated_at, now());

UPDATE public.warehouses
SET ma_kho = COALESCE(ma_kho, "maKho"),
    ten_kho = COALESCE(ten_kho, "tenKho"),
    vi_tri = COALESCE(vi_tri, "diaChi"),
    ghi_chu = COALESCE(ghi_chu, "ghiChu"),
    created_at = COALESCE(created_at, "createdAt", now()),
    updated_at = COALESCE(updated_at, "updatedAt", now()),
    "maKho" = COALESCE("maKho", ma_kho),
    "tenKho" = COALESCE("tenKho", ten_kho),
    "diaChi" = COALESCE("diaChi", vi_tri),
    "ghiChu" = COALESCE("ghiChu", ghi_chu),
    "createdAt" = COALESCE("createdAt", created_at, now()),
    "updatedAt" = COALESCE("updatedAt", updated_at, now());

CREATE OR REPLACE FUNCTION public.sync_master_data_compatibility()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  row_new JSONB := to_jsonb(NEW);
  row_old JSONB;
  snake_key TEXT;
  camel_key TEXT;
  snake_value JSONB;
  camel_value JSONB;
  pair_index INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    row_old := to_jsonb(OLD);
  END IF;

  FOR pair_index IN 0..(TG_NARGS / 2 - 1) LOOP
    snake_key := TG_ARGV[pair_index * 2];
    camel_key := TG_ARGV[pair_index * 2 + 1];
    snake_value := row_new -> snake_key;
    camel_value := row_new -> camel_key;

    IF TG_OP = 'UPDATE' AND snake_value IS DISTINCT FROM row_old -> snake_key THEN
      row_new := jsonb_set(row_new, ARRAY[camel_key], snake_value, TRUE);
    ELSIF TG_OP = 'UPDATE' AND camel_value IS DISTINCT FROM row_old -> camel_key THEN
      row_new := jsonb_set(row_new, ARRAY[snake_key], camel_value, TRUE);
    ELSIF TG_OP = 'INSERT' THEN
      IF (snake_value IS NULL OR snake_value = 'null'::jsonb)
         AND (camel_value IS NULL OR camel_value = 'null'::jsonb)
         AND snake_key IN ('created_at', 'updated_at') THEN
        snake_value := to_jsonb(now());
        camel_value := snake_value;
      ELSE
        IF snake_value IS NULL OR snake_value = 'null'::jsonb THEN
          snake_value := camel_value;
        END IF;
        camel_value := snake_value;
      END IF;
      row_new := jsonb_set(row_new, ARRAY[snake_key], COALESCE(snake_value, 'null'::jsonb), TRUE);
      row_new := jsonb_set(row_new, ARRAY[camel_key], COALESCE(camel_value, 'null'::jsonb), TRUE);
    ELSE
      IF snake_value IS NULL OR snake_value = 'null'::jsonb THEN
        row_new := jsonb_set(row_new, ARRAY[snake_key], COALESCE(camel_value, 'null'::jsonb), TRUE);
      END IF;
      IF camel_value IS NULL OR camel_value = 'null'::jsonb THEN
        row_new := jsonb_set(row_new, ARRAY[camel_key], COALESCE(snake_value, 'null'::jsonb), TRUE);
      END IF;
    END IF;
  END LOOP;

  NEW := jsonb_populate_record(NEW, row_new);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_master_data_machines ON public.machines;
DROP TRIGGER IF EXISTS sync_master_data_categories ON public.categories;
DROP TRIGGER IF EXISTS sync_master_data_projects ON public.projects;
DROP TRIGGER IF EXISTS sync_master_data_warehouses ON public.warehouses;
DROP FUNCTION IF EXISTS public.sync_master_data_machines();
DROP FUNCTION IF EXISTS public.sync_master_data_categories();
DROP FUNCTION IF EXISTS public.sync_master_data_projects();
DROP FUNCTION IF EXISTS public.sync_master_data_warehouses();

DROP TRIGGER IF EXISTS sync_master_data_compatibility ON public.machines;
DROP TRIGGER IF EXISTS sync_master_data_compatibility ON public.categories;
DROP TRIGGER IF EXISTS sync_master_data_compatibility ON public.projects;
DROP TRIGGER IF EXISTS sync_master_data_compatibility ON public.warehouses;

CREATE TRIGGER sync_master_data_compatibility
BEFORE INSERT OR UPDATE ON public.machines
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_compatibility(
  'ma_may', 'maMay', 'ten_may', 'tenMay', 'created_at', 'createdAt', 'updated_at', 'updatedAt'
);
CREATE TRIGGER sync_master_data_compatibility
BEFORE INSERT OR UPDATE ON public.categories
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_compatibility(
  'ma_loai', 'maLoai', 'ten_loai', 'tenLoai', 'don_vi', 'donVi', 'ghi_chu', 'ghiChu',
  'created_at', 'createdAt', 'updated_at', 'updatedAt'
);
CREATE TRIGGER sync_master_data_compatibility
BEFORE INSERT OR UPDATE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_compatibility(
  'ma_du_an', 'maDuAn', 'ten_du_an', 'tenDuAn', 'khach_hang', 'khachHang',
  'ngay_bat_dau', 'ngayBatDau', 'ngay_ket_thuc', 'ngayKetThuc', 'ghi_chu', 'ghiChu',
  'created_at', 'createdAt', 'updated_at', 'updatedAt'
);
CREATE TRIGGER sync_master_data_compatibility
BEFORE INSERT OR UPDATE ON public.warehouses
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_compatibility(
  'ma_kho', 'maKho', 'ten_kho', 'tenKho', 'vi_tri', 'diaChi', 'ghi_chu', 'ghiChu',
  'created_at', 'createdAt', 'updated_at', 'updatedAt'
);

COMMIT;
