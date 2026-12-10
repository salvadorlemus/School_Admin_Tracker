-- Rollback of 20261210100000_app_errors.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- The error log's entries go with it (they hold no data anyone else relies on).
begin;

select cron.unschedule('lyra-app-error-retention');
select cron.unschedule('lyra-app-error-rate-cleanup');
drop function public.app_error_summary(int);
drop function public.log_app_error(text, text, text, text, uuid, text, text, text);
drop function private.mask_personal(text);
drop table private.app_error_rate;
drop table public.app_error;

commit;
