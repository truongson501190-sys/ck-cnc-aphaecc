BEGIN;

DROP POLICY IF EXISTS maintenance_reports_all ON public.maintenance_reports;
DROP POLICY IF EXISTS qc_reports_all ON public.qc_reports;

REVOKE ALL PRIVILEGES ON TABLE public.maintenance_reports, public.qc_reports
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.maintenance_reports, public.qc_reports
  TO service_role;

COMMIT;
