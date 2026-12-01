-- The admin panel reads each school's platform fee standing from the same function the directors'
-- status and the growth pause use, so all three agree (arrears, corrections, trial, each school's date).

create or replace function public.admin_billing_status()
    returns table (school_id uuid, billing text, due_month date, due_on date)
    language plpgsql stable security definer set search_path = '' as $$
begin
    perform private.admin_only();
    return query
    select s.id, b.billing, b.due_month, b.due_on
    from public.school s, private.billing_state(s.id, (now() at time zone s.time_zone)::date) b;
end $$;

revoke execute on function public.admin_billing_status() from public, anon;
grant execute on function public.admin_billing_status() to authenticated;
