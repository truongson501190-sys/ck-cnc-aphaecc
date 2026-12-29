-- Enforce Production Plan access at the database boundary. The employee MSNV
-- is issued by employee-login in app_metadata and cannot be set by the client.
CREATE OR REPLACE FUNCTION public.can_access_production_plan(p_write BOOLEAN DEFAULT FALSE)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN COALESCE((SELECT auth.jwt()) -> 'app_metadata' ->> 'msnv', '') = '' THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM public.employees AS employee
      WHERE employee.msnv = (SELECT auth.jwt()) -> 'app_metadata' ->> 'msnv'
        AND employee.status = 'active'
        AND (
          employee.msnv = '1118'
          OR LOWER(COALESCE(employee.role, '')) = 'admin'
          OR EXISTS (
            SELECT 1
            FROM public.user_permissions AS permission
            WHERE permission.msnv = employee.msnv
              AND permission.module_key = 'ke_hoach_san_xuat'
              AND CASE WHEN p_write
                THEN COALESCE(permission.can_add, FALSE)
                  OR COALESCE(permission.can_edit, FALSE)
                  OR COALESCE(permission.can_delete, FALSE)
                  OR COALESCE(permission.can_approve, FALSE)
                ELSE COALESCE(permission.can_view, FALSE)
                  OR COALESCE(permission.can_add, FALSE)
                  OR COALESCE(permission.can_edit, FALSE)
                  OR COALESCE(permission.can_delete, FALSE)
                  OR COALESCE(permission.can_approve, FALSE)
              END
          )
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.can_access_production_plan(BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_production_plan(BOOLEAN) TO authenticated;

DROP POLICY IF EXISTS production_plans_all ON public.production_plans;
DROP POLICY IF EXISTS production_plans_read_authorized ON public.production_plans;
DROP POLICY IF EXISTS production_plans_insert_authorized ON public.production_plans;
DROP POLICY IF EXISTS production_plans_update_authorized ON public.production_plans;
DROP POLICY IF EXISTS production_plans_delete_authorized ON public.production_plans;
CREATE POLICY production_plans_read_authorized ON public.production_plans
  FOR SELECT TO authenticated USING (public.can_access_production_plan(FALSE));
REVOKE ALL ON public.production_plans FROM anon, authenticated;
GRANT SELECT ON public.production_plans TO authenticated;

DROP POLICY IF EXISTS machine_downtime_all ON public.machine_downtime;
DROP POLICY IF EXISTS machine_downtime_read_authorized ON public.machine_downtime;
DROP POLICY IF EXISTS machine_downtime_insert_authorized ON public.machine_downtime;
DROP POLICY IF EXISTS machine_downtime_update_authorized ON public.machine_downtime;
DROP POLICY IF EXISTS machine_downtime_delete_authorized ON public.machine_downtime;
CREATE POLICY machine_downtime_read_authorized ON public.machine_downtime
  FOR SELECT TO authenticated USING (public.can_access_production_plan(FALSE));
CREATE POLICY machine_downtime_insert_authorized ON public.machine_downtime
  FOR INSERT TO authenticated WITH CHECK (public.can_access_production_plan(TRUE));
CREATE POLICY machine_downtime_update_authorized ON public.machine_downtime
  FOR UPDATE TO authenticated
  USING (public.can_access_production_plan(TRUE))
  WITH CHECK (public.can_access_production_plan(TRUE));
CREATE POLICY machine_downtime_delete_authorized ON public.machine_downtime
  FOR DELETE TO authenticated USING (public.can_access_production_plan(TRUE));
REVOKE ALL ON public.machine_downtime FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.machine_downtime TO authenticated;

DROP POLICY IF EXISTS production_plan_holidays_all ON public.production_plan_holidays;
DROP POLICY IF EXISTS production_plan_holidays_read_authorized ON public.production_plan_holidays;
DROP POLICY IF EXISTS production_plan_holidays_insert_authorized ON public.production_plan_holidays;
DROP POLICY IF EXISTS production_plan_holidays_update_authorized ON public.production_plan_holidays;
DROP POLICY IF EXISTS production_plan_holidays_delete_authorized ON public.production_plan_holidays;
CREATE POLICY production_plan_holidays_read_authorized ON public.production_plan_holidays
  FOR SELECT TO authenticated USING (public.can_access_production_plan(FALSE));
CREATE POLICY production_plan_holidays_insert_authorized ON public.production_plan_holidays
  FOR INSERT TO authenticated WITH CHECK (public.can_access_production_plan(TRUE));
CREATE POLICY production_plan_holidays_update_authorized ON public.production_plan_holidays
  FOR UPDATE TO authenticated
  USING (public.can_access_production_plan(TRUE))
  WITH CHECK (public.can_access_production_plan(TRUE));
CREATE POLICY production_plan_holidays_delete_authorized ON public.production_plan_holidays
  FOR DELETE TO authenticated USING (public.can_access_production_plan(TRUE));
REVOKE ALL ON public.production_plan_holidays FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.production_plan_holidays TO authenticated;

-- Browser clients must not be able to grant themselves permissions. All
-- permission reads and writes now go through the authenticated erp-api edge
-- function, which uses the service role after checking the caller.
DROP POLICY IF EXISTS user_permissions_all ON public.user_permissions;
DROP POLICY IF EXISTS user_permissions_read_own ON public.user_permissions;
REVOKE ALL ON public.user_permissions FROM anon, authenticated;
GRANT ALL ON public.user_permissions TO service_role;

-- Version the complete Production Plan snapshot so concurrent editors cannot
-- silently replace each other's changes with stale browser state.
CREATE TABLE IF NOT EXISTS public.production_plan_state (
  state_id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (state_id = 1),
  revision BIGINT NOT NULL DEFAULT 0
);
INSERT INTO public.production_plan_state (state_id, revision)
VALUES (1, 0)
ON CONFLICT (state_id) DO NOTHING;
ALTER TABLE public.production_plan_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_plan_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.production_plan_state TO service_role;

CREATE OR REPLACE FUNCTION public.load_production_plan_snapshot()
RETURNS JSONB
LANGUAGE PLPGSQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_revision BIGINT;
  plan_rows JSONB;
BEGIN
  IF NOT public.can_access_production_plan(FALSE) THEN
    RAISE EXCEPTION 'Not authorized to view Production Plan';
  END IF;

  SELECT state.revision INTO current_revision
  FROM public.production_plan_state AS state
  WHERE state.state_id = 1;

  SELECT COALESCE(
    jsonb_agg(to_jsonb(plan) ORDER BY plan.plan_date NULLS LAST, plan.id),
    '[]'::JSONB
  ) INTO plan_rows
  FROM public.production_plans AS plan;

  RETURN jsonb_build_object('revision', current_revision, 'plans', plan_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_production_plan_snapshot(
  p_expected_revision BIGINT,
  p_entries JSONB
)
RETURNS BIGINT
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_revision BIGINT;
BEGIN
  IF NOT public.can_access_production_plan(TRUE) THEN
    RAISE EXCEPTION 'Not authorized to edit Production Plan';
  END IF;
  IF jsonb_typeof(p_entries) <> 'array' THEN
    RAISE EXCEPTION 'Production Plan entries must be an array';
  END IF;

  SELECT state.revision INTO current_revision
  FROM public.production_plan_state AS state
  WHERE state.state_id = 1
  FOR UPDATE;

  IF current_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'Production Plan changed since it was loaded. Reload before saving.'
      USING ERRCODE = '40001';
  END IF;

DELETE FROM public.production_plans WHERE id IS NOT NULL;
  INSERT INTO public.production_plans (
    id, plan_date, machine, project, category, part_no, part_name, shift_key,
    setup_hours, planned_qty, actual_qty, auto_progress, status, operation_no,
    sort_order, hold_start_date, notes, raw_data, updated_at
  )
  SELECT
    entry.id, entry.plan_date, entry.machine, entry.project, entry.category,
    entry.part_no, entry.part_name, entry.shift_key, entry.setup_hours,
    entry.planned_qty, entry.actual_qty, entry.auto_progress, entry.status,
    entry.operation_no, entry.sort_order, entry.hold_start_date, entry.notes,
    entry.raw_data, now()
  FROM jsonb_populate_recordset(NULL::public.production_plans, p_entries) AS entry;

  UPDATE public.production_plan_state
  SET revision = current_revision + 1
  WHERE state_id = 1;

  RETURN current_revision + 1;
END;
$$;

REVOKE ALL ON FUNCTION public.load_production_plan_snapshot() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_production_plan_snapshot(BIGINT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.load_production_plan_snapshot() TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_production_plan_snapshot(BIGINT, JSONB) TO authenticated;
