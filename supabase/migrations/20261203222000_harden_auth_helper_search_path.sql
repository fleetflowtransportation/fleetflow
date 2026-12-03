-- Harden SECURITY DEFINER helper functions without changing their existing grants.
-- The table reference is schema-qualified so the functions no longer resolve
-- objects through the writable public schema search path.

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT role
  FROM public.fleet_users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_tenant_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT tenant_id
  FROM public.fleet_users
  WHERE auth_user_id = auth.uid()
  LIMIT 1;
$function$;
