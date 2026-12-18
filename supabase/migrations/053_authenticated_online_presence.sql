BEGIN;

CREATE TABLE IF NOT EXISTS public.app_online_presence (
  auth_user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  msnv TEXT NOT NULL,
  full_name TEXT NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_online_presence ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.app_online_presence TO authenticated;

DROP POLICY IF EXISTS authenticated_read_app_online_presence
  ON public.app_online_presence;
CREATE POLICY authenticated_read_app_online_presence
  ON public.app_online_presence
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS authenticated_insert_own_online_presence
  ON public.app_online_presence;
CREATE POLICY authenticated_insert_own_online_presence
  ON public.app_online_presence
  FOR INSERT
  TO authenticated
  WITH CHECK (auth_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS authenticated_update_own_online_presence
  ON public.app_online_presence;
CREATE POLICY authenticated_update_own_online_presence
  ON public.app_online_presence
  FOR UPDATE
  TO authenticated
  USING (auth_user_id = (SELECT auth.uid()))
  WITH CHECK (auth_user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS authenticated_delete_own_online_presence
  ON public.app_online_presence;
CREATE POLICY authenticated_delete_own_online_presence
  ON public.app_online_presence
  FOR DELETE
  TO authenticated
  USING (auth_user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.touch_app_online_presence(
  p_msnv TEXT,
  p_full_name TEXT
)
RETURNS VOID
LANGUAGE SQL
SECURITY INVOKER
SET search_path = ''
AS $function$
  INSERT INTO public.app_online_presence (auth_user_id, msnv, full_name, last_seen)
  VALUES ((SELECT auth.uid()), p_msnv, p_full_name, now())
  ON CONFLICT (auth_user_id) DO UPDATE
  SET msnv = EXCLUDED.msnv,
      full_name = EXCLUDED.full_name,
      last_seen = now();
$function$;

REVOKE ALL ON FUNCTION public.touch_app_online_presence(TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_app_online_presence(TEXT, TEXT)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.list_app_online_presence()
RETURNS TABLE (msnv TEXT, full_name TEXT)
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT presence.msnv, presence.full_name
  FROM public.app_online_presence AS presence
  WHERE presence.last_seen > now() - interval '90 seconds'
  ORDER BY presence.full_name;
$function$;

REVOKE ALL ON FUNCTION public.list_app_online_presence()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_app_online_presence()
  TO authenticated;

COMMIT;
