-- Restrict the fleet-user cleanup trigger function to trusted database ownership.
-- The trigger was created by postgres and remains attached to public.fleet_users.
-- PostgreSQL checks EXECUTE permission when a trigger is created, not on each firing.

ALTER FUNCTION public.handle_delete_fleet_user()
  SET search_path = pg_catalog;

REVOKE EXECUTE ON FUNCTION public.handle_delete_fleet_user()
  FROM PUBLIC, anon, authenticated;
