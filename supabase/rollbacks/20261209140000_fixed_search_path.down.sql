-- Rollback of 20261209140000_fixed_search_path.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

alter function private.is_director(uuid) reset search_path;
alter function private.is_staff(uuid) reset search_path;
alter function private.due_day(date, smallint) reset search_path;
alter function private.period_of(public.pay_days, date) reset search_path;
alter function private.valid_time_zone(text) reset search_path;

commit;
