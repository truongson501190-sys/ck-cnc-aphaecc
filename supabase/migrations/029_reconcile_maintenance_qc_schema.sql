-- Complete report columns skipped when the tables were first created by migration 002.
BEGIN;

ALTER TABLE public.maintenance_reports
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS created_by TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE public.maintenance_reports
  ALTER COLUMN status SET DEFAULT 'pending',
  ALTER COLUMN updated_at SET DEFAULT now();

ALTER TABLE public.qc_reports
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS created_by TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE public.qc_reports
  ALTER COLUMN status SET DEFAULT 'pending',
  ALTER COLUMN updated_at SET DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_maintenance_reports_ngay
  ON public.maintenance_reports(ngay);
CREATE INDEX IF NOT EXISTS idx_maintenance_reports_machine
  ON public.maintenance_reports(machine_name);
CREATE INDEX IF NOT EXISTS idx_qc_reports_ngay
  ON public.qc_reports(ngay);
CREATE INDEX IF NOT EXISTS idx_qc_reports_du_an
  ON public.qc_reports(du_an);

COMMIT;
