-- Đồng bộ master data camelCase và snake_case cho schema live

ALTER TABLE public.machines
  ADD COLUMN IF NOT EXISTS "maMay" TEXT,
  ADD COLUMN IF NOT EXISTS "tenMay" TEXT,
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ghi_chu TEXT;

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS "maLoai" TEXT,
  ADD COLUMN IF NOT EXISTS "tenLoai" TEXT,
  ADD COLUMN IF NOT EXISTS "donVi" TEXT,
  ADD COLUMN IF NOT EXISTS gia NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "ghiChu" TEXT,
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ;

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS "maDuAn" TEXT,
  ADD COLUMN IF NOT EXISTS "tenDuAn" TEXT,
  ADD COLUMN IF NOT EXISTS "khachHang" TEXT,
  ADD COLUMN IF NOT EXISTS "ngayBatDau" DATE,
  ADD COLUMN IF NOT EXISTS "ngayKetThuc" DATE,
  ADD COLUMN IF NOT EXISTS "ghiChu" TEXT,
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ;

ALTER TABLE public.warehouses
  ADD COLUMN IF NOT EXISTS "maKho" TEXT,
  ADD COLUMN IF NOT EXISTS "tenKho" TEXT,
  ADD COLUMN IF NOT EXISTS "diaChi" TEXT,
  ADD COLUMN IF NOT EXISTS "ghiChu" TEXT,
  ADD COLUMN IF NOT EXISTS ghi_chu TEXT,
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ;

UPDATE public.machines
SET
  "maMay" = COALESCE("maMay", ma_may),
  "tenMay" = COALESCE("tenMay", ten_may),
  "createdAt" = COALESCE("createdAt", created_at),
  "updatedAt" = COALESCE("updatedAt", updated_at)
WHERE "maMay" IS NULL OR "tenMay" IS NULL OR "createdAt" IS NULL OR "updatedAt" IS NULL;

UPDATE public.categories
SET
  "maLoai" = COALESCE("maLoai", ma_loai),
  "tenLoai" = COALESCE("tenLoai", ten_loai),
  "donVi" = COALESCE("donVi", don_vi),
  "createdAt" = COALESCE("createdAt", created_at),
  "updatedAt" = COALESCE("updatedAt", updated_at)
WHERE "maLoai" IS NULL OR "tenLoai" IS NULL OR "donVi" IS NULL
   OR "createdAt" IS NULL OR "updatedAt" IS NULL;

UPDATE public.projects
SET
  "maDuAn" = COALESCE("maDuAn", ma_du_an),
  "tenDuAn" = COALESCE("tenDuAn", ten_du_an),
  "khachHang" = COALESCE("khachHang", khach_hang),
  "ngayBatDau" = COALESCE("ngayBatDau", ngay_bat_dau),
  "ngayKetThuc" = COALESCE("ngayKetThuc", ngay_ket_thuc),
  "createdAt" = COALESCE("createdAt", created_at),
  "updatedAt" = COALESCE("updatedAt", updated_at)
WHERE "maDuAn" IS NULL OR "tenDuAn" IS NULL OR "createdAt" IS NULL OR "updatedAt" IS NULL;

UPDATE public.warehouses
SET
  "maKho" = COALESCE("maKho", ma_kho),
  "tenKho" = COALESCE("tenKho", ten_kho),
  "diaChi" = COALESCE("diaChi", vi_tri),
  "ghiChu" = COALESCE("ghiChu", ghi_chu),
  "createdAt" = COALESCE("createdAt", created_at),
  "updatedAt" = COALESCE("updatedAt", updated_at)
WHERE "maKho" IS NULL OR "tenKho" IS NULL OR "createdAt" IS NULL OR "updatedAt" IS NULL;

CREATE OR REPLACE FUNCTION public.sync_master_data_machines()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."maMay" := COALESCE(NEW."maMay", NEW.ma_may);
  NEW.ma_may := NEW."maMay";
  NEW."tenMay" := COALESCE(NEW."tenMay", NEW.ten_may);
  NEW.ten_may := NEW."tenMay";
  NEW."createdAt" := COALESCE(NEW."createdAt", NEW.created_at, now());
  NEW.created_at := NEW."createdAt";
  NEW."updatedAt" := COALESCE(NEW."updatedAt", NEW.updated_at, now());
  NEW.updated_at := NEW."updatedAt";
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sync_master_data_machines ON public.machines;
CREATE TRIGGER sync_master_data_machines
BEFORE INSERT OR UPDATE ON public.machines
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_machines();

CREATE OR REPLACE FUNCTION public.sync_master_data_categories()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."maLoai" := COALESCE(NEW."maLoai", NEW.ma_loai);
  NEW.ma_loai := NEW."maLoai";
  NEW."tenLoai" := COALESCE(NEW."tenLoai", NEW.ten_loai);
  NEW.ten_loai := NEW."tenLoai";
  NEW."donVi" := COALESCE(NEW."donVi", NEW.don_vi);
  NEW.don_vi := NEW."donVi";
  NEW."createdAt" := COALESCE(NEW."createdAt", NEW.created_at, now());
  NEW.created_at := NEW."createdAt";
  NEW."updatedAt" := COALESCE(NEW."updatedAt", NEW.updated_at, now());
  NEW.updated_at := NEW."updatedAt";
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sync_master_data_categories ON public.categories;
CREATE TRIGGER sync_master_data_categories
BEFORE INSERT OR UPDATE ON public.categories
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_categories();

CREATE OR REPLACE FUNCTION public.sync_master_data_projects()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."maDuAn" := COALESCE(NEW."maDuAn", NEW.ma_du_an);
  NEW.ma_du_an := NEW."maDuAn";
  NEW."tenDuAn" := COALESCE(NEW."tenDuAn", NEW.ten_du_an);
  NEW.ten_du_an := NEW."tenDuAn";
  NEW."khachHang" := COALESCE(NEW."khachHang", NEW.khach_hang);
  NEW.khach_hang := NEW."khachHang";
  NEW."createdAt" := COALESCE(NEW."createdAt", NEW.created_at, now());
  NEW.created_at := NEW."createdAt";
  NEW."updatedAt" := COALESCE(NEW."updatedAt", NEW.updated_at, now());
  NEW.updated_at := NEW."updatedAt";
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sync_master_data_projects ON public.projects;
CREATE TRIGGER sync_master_data_projects
BEFORE INSERT OR UPDATE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_projects();

CREATE OR REPLACE FUNCTION public.sync_master_data_warehouses()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."maKho" := COALESCE(NEW."maKho", NEW.ma_kho);
  NEW.ma_kho := NEW."maKho";
  NEW."tenKho" := COALESCE(NEW."tenKho", NEW.ten_kho);
  NEW.ten_kho := NEW."tenKho";
  NEW."diaChi" := COALESCE(NEW."diaChi", NEW.vi_tri);
  NEW.vi_tri := NEW."diaChi";
  NEW."createdAt" := COALESCE(NEW."createdAt", NEW.created_at, now());
  NEW.created_at := NEW."createdAt";
  NEW."updatedAt" := COALESCE(NEW."updatedAt", NEW.updated_at, now());
  NEW.updated_at := NEW."updatedAt";
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sync_master_data_warehouses ON public.warehouses;
CREATE TRIGGER sync_master_data_warehouses
BEFORE INSERT OR UPDATE ON public.warehouses
FOR EACH ROW EXECUTE FUNCTION public.sync_master_data_warehouses();
