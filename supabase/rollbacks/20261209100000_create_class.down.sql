-- Rollback of 20261209100000_create_class.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

drop function public.create_class(uuid, jsonb);

commit;
