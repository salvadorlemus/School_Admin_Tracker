-- Follow-ups to funciones, tickets and teacher ratings (owner, 2026-12-02).
--
-- 1. A student (or guardian) no longer drops a ticket purchase: once bought, it waits for its
--    screenshot (a rejected one is sent again). Only a director drops an unpaid one.
-- 2. When a función's rating closes, each teacher who was rated and the school's directors get an
--    in-app notice that the results are ready, once (rule 27).

create or replace function public.cancel_ticket_order(order_id uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    o public.ticket_order;
begin
    select * into o from public.ticket_order where id = order_id;
    if o.id is null or not private.is_director(o.school_id) then
        raise exception 'Only a director drops a purchase' using errcode = '42501';
    end if;
    if o.state <> 'pending' or exists (select 1 from public.payment_proof p where p.ticket_order_id = o.id and p.state <> 'rejected') then
        raise exception 'Only a purchase with nothing paid can be dropped' using errcode = '22023';
    end if;
    update public.ticket_order set state = 'cancelled' where id = o.id;
end $$;

/**
 * The results are ready: on the days they show, each rated teacher and the directors get one notice
 * per función (kept from repeating by its showcase in `vars`). Run daily by pg_cron, by each school's date.
 */
create or replace function private.notify_review_results() returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc record;
begin
    for sc in
        select s.id, s.school_id, s.name from public.showcase s join public.school z on z.id = s.school_id
        where z.enabled and exists (select 1 from public.teacher_review r where r.showcase_id = s.id)
          and private.school_today(s.school_id) > (private.review_dates(s.id)).closes
          and private.school_today(s.school_id) <= (private.review_dates(s.id)).gone
    loop
        insert into public.notification (person_id, school_id, kind, vars)
        select who, sc.school_id, 'reviews_ready', jsonb_build_object('showcase_id', sc.id, 'showcase', sc.name)
        from (select distinct r.teacher_id as who from public.teacher_review r where r.showcase_id = sc.id
              union
              select m.person_id from public.membership m where m.school_id = sc.school_id and m.role = 'director' and m.status = 'active') people
        where not exists (select 1 from public.notification n where n.person_id = people.who and n.kind = 'reviews_ready'
                          and n.vars ->> 'showcase_id' = sc.id::text);
    end loop;
end $$;

select cron.schedule('lyra-teacher-reviews-ready', '35 6 * * *', $$select private.notify_review_results()$$);

revoke execute on function private.notify_review_results() from public, anon, authenticated;
