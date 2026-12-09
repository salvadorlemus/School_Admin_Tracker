-- Five small helpers were made without a fixed search path (the database advisor's
-- function_search_path_mutable). They run as the caller and name their schemas, so nothing could be
-- gained through them; fixing it keeps every function to the same rule (CODE-GUIDELINES, B4).

alter function private.is_director(uuid) set search_path = '';
alter function private.is_staff(uuid) set search_path = '';
alter function private.due_day(date, smallint) set search_path = '';
alter function private.period_of(public.pay_days, date) set search_path = '';
alter function private.valid_time_zone(text) set search_path = '';
