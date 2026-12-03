-- Owner's decisions (2026-12-03):
--
-- 1. Late entry: someone whose bloque is already over can still come in to a later one by paying a
--    small fee the director sets per función (`showcase.late_fee`). At the door, their ticket's answer
--    says so, and letting them in records the fee as a door sale (`ticket_order.late_ticket_id`, no
--    new ticket) and marks their ticket used.
-- 2. Teacher ratings ask five more things (respect, safety, clear corrections, progress, the class's
--    atmosphere): ten in all, 1 to 10.
-- 3. A director's export of the school's data is logged (who, when, and whether it included health
--    data and photos).

-- ---- 1. Late entry ----

alter table showcase add column late_fee numeric(10, 2) check (late_fee >= 0);
alter table ticket_order add column late_ticket_id uuid references ticket on delete set null;

/** A director sets (or clears) the fee for coming in to a later bloque once one's own is over. */
create or replace function public.set_late_fee(showcase_id uuid, fee numeric) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = set_late_fee.showcase_id;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only a director sets the late-entry fee' using errcode = '42501';
    end if;
    update public.showcase set late_fee = fee where id = sc.id;
end $$;

-- The door's answer for a ticket of another bloque says whether it may come in late, and for how much.
create or replace function public.redeem_ticket(slot uuid, code text) returns jsonb
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
    tk public.ticket;
    own public.showcase_slot;
    fee numeric;
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null or not (private.is_director(s.school_id) or private.door_for(s.showcase_id)) then
        raise exception 'Only the door checks tickets' using errcode = '42501';
    end if;
    select * into tk from public.ticket t where t.showcase_id = s.showcase_id and t.code = upper(btrim(redeem_ticket.code)) for update;
    if tk.id is null then
        return jsonb_build_object('result', 'unknown');
    end if;
    if tk.slot_id <> s.id then
        select * into own from public.showcase_slot where id = tk.slot_id;
        select late_fee into fee from public.showcase where id = s.showcase_id;
        return jsonb_build_object('result', 'other_block', 'ticket_id', tk.id, 'slot_id', tk.slot_id,
            'late', own.ends_at < now() and tk.used_at is null and fee is not null, 'fee', fee);
    end if;
    if tk.used_at is not null then
        return jsonb_build_object('result', 'used', 'ticket_id', tk.id, 'used_at', tk.used_at);
    end if;
    update public.ticket set used_at = now(), used_by = private.me() where id = tk.id;
    return jsonb_build_object('result', 'ok', 'ticket_id', tk.id, 'order_id', tk.order_id,
        'left', (select count(*) from public.ticket t where t.order_id = tk.order_id and t.used_at is null));
end $$;

/**
 * Lets in, to this bloque, someone whose own bloque is over: the late fee is recorded as a door sale
 * (paid by `method`) and their ticket is marked used. Returns the sale's id.
 */
create or replace function public.late_entry(slot uuid, ticket_id uuid, method text) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
    tk public.ticket;
    own public.showcase_slot;
    fee numeric;
    saved uuid;
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null or not (private.is_director(s.school_id) or private.door_for(s.showcase_id)) then
        raise exception 'Only the door lets people in' using errcode = '42501';
    end if;
    select * into tk from public.ticket t where t.id = late_entry.ticket_id and t.showcase_id = s.showcase_id for update;
    select * into own from public.showcase_slot where id = tk.slot_id;
    select late_fee into fee from public.showcase where id = s.showcase_id;
    if tk.id is null or tk.slot_id = s.id or tk.used_at is not null or own.ends_at >= now() then
        raise exception 'Only an unused ticket whose bloque is over comes in late' using errcode = '22023';
    end if;
    if fee is null then
        raise exception 'This función has no late-entry fee' using errcode = '22023';
    end if;
    if length(btrim(coalesce(method, ''))) = 0 then
        raise exception 'Say how it was paid' using errcode = '22023';
    end if;
    insert into public.ticket_order (school_id, showcase_id, slot_id, quantity, unit_price, channel, method, state, confirmed_at, created_by, late_ticket_id)
    values (s.school_id, s.showcase_id, s.id, 1, fee, 'door', btrim(method), 'confirmed', now(), private.me(), tk.id)
    returning id into saved;
    update public.ticket set used_at = now(), used_by = private.me() where id = tk.id;
    return saved;
end $$;

-- ---- 2. Ten things to rate a teacher on ----

alter table teacher_review
    add column respect smallint check (respect between 1 and 10),
    add column safety smallint check (safety between 1 and 10),
    add column corrections smallint check (corrections between 1 and 10),
    add column progress smallint check (progress between 1 and 10),
    add column atmosphere smallint check (atmosphere between 1 and 10);

drop function public.rate_teacher(uuid, uuid, uuid, integer, integer, integer, integer, integer);

/** A student (or guardian) rates a teacher, once, while the window is open: ten things, 1 to 10. */
create or replace function public.rate_teacher(showcase uuid, student uuid, teacher uuid, scores jsonb) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    dates record;
    keys text[] := array['attendance', 'punctuality', 'explanations', 'attention', 'listening', 'respect', 'safety', 'corrections', 'progress', 'atmosphere'];
begin
    select * into sc from public.showcase where id = rate_teacher.showcase;
    if sc.id is null or not private.acts_for(sc.school_id, student) then
        raise exception 'Only the student (or their guardian) rates their teachers' using errcode = '42501';
    end if;
    select * into dates from private.review_dates(sc.id);
    if dates.first_day is null or private.school_today(sc.school_id) not between dates.opens and dates.closes then
        raise exception 'Ratings for this función aren''t open' using errcode = '22023';
    end if;
    if not exists (select 1 from private.reviewable_teachers(sc.id, student) t where t = teacher) then
        raise exception 'Only teachers they came to 80%% of their classes with in a month' using errcode = '22023';
    end if;
    if jsonb_typeof(scores) <> 'object' or exists (select 1 from unnest(keys) k
        where not scores ? k or jsonb_typeof(scores -> k) <> 'number' or (scores ->> k)::numeric not in (1, 2, 3, 4, 5, 6, 7, 8, 9, 10)) then
        raise exception 'Rate every one from 1 to 10' using errcode = '22023';
    end if;
    insert into public.teacher_review (school_id, showcase_id, teacher_id, student_id, attendance, punctuality, explanations, attention, listening,
                                       respect, safety, corrections, progress, atmosphere)
    values (sc.school_id, sc.id, teacher, student, (scores ->> 'attendance')::smallint, (scores ->> 'punctuality')::smallint,
            (scores ->> 'explanations')::smallint, (scores ->> 'attention')::smallint, (scores ->> 'listening')::smallint,
            (scores ->> 'respect')::smallint, (scores ->> 'safety')::smallint, (scores ->> 'corrections')::smallint,
            (scores ->> 'progress')::smallint, (scores ->> 'atmosphere')::smallint);
exception when unique_violation then
    raise exception 'This teacher was already rated for this función' using errcode = '23505';
end $$;

drop function public.teacher_review_results(uuid);

/** The results, as before, with the five new things too (averages, never who). */
create or replace function public.teacher_review_results(showcase uuid) returns table (
    teacher_id uuid, answers integer, attendance numeric, punctuality numeric, explanations numeric, attention numeric, listening numeric,
    respect numeric, safety numeric, corrections numeric, progress numeric, atmosphere numeric)
    language plpgsql stable security definer set search_path = '' as $$
declare
    sc public.showcase;
    dates record;
    director boolean;
begin
    select * into sc from public.showcase where id = teacher_review_results.showcase;
    if sc.id is null then return; end if;
    director := private.is_director(sc.school_id);
    if not (director or private.is_member(sc.school_id, '{teacher}')) then
        raise exception 'Only the school''s teachers and directors see the results' using errcode = '42501';
    end if;
    select * into dates from private.review_dates(sc.id);
    if dates.first_day is null or private.school_today(sc.school_id) <= dates.closes then
        return;
    end if;
    return query
        select r.teacher_id, count(*)::integer, round(avg(r.attendance), 1), round(avg(r.punctuality), 1), round(avg(r.explanations), 1),
               round(avg(r.attention), 1), round(avg(r.listening), 1), round(avg(r.respect), 1), round(avg(r.safety), 1),
               round(avg(r.corrections), 1), round(avg(r.progress), 1), round(avg(r.atmosphere), 1)
        from public.teacher_review r
        where r.showcase_id = sc.id and (director or r.teacher_id = private.me())
        group by r.teacher_id;
end $$;

-- ---- 3. Exports, logged ----

create table export_log (
    id           uuid primary key default gen_random_uuid(),
    school_id    uuid not null references school on delete cascade,
    exported_by  uuid references person,
    with_health  boolean not null,
    created_at   timestamptz not null default now()
);
alter table export_log enable row level security;
create policy "directors read their school's exports" on export_log for select to authenticated using (private.is_director(school_id));
grant select on export_log to authenticated;

/** Records a director's export of the school's data (stamped by the database: who and when). */
create or replace function public.log_export(school uuid, with_health boolean) returns void
    language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_director(log_export.school) then
        raise exception 'Only a director exports the school''s data' using errcode = '42501';
    end if;
    insert into public.export_log (school_id, exported_by, with_health) values (log_export.school, private.me(), with_health);
end $$;

revoke execute on function public.set_late_fee(uuid, numeric), public.late_entry(uuid, uuid, text), public.rate_teacher(uuid, uuid, uuid, jsonb),
    public.teacher_review_results(uuid), public.log_export(uuid, boolean) from public, anon;
grant execute on function public.set_late_fee(uuid, numeric), public.late_entry(uuid, uuid, text), public.rate_teacher(uuid, uuid, uuid, jsonb),
    public.teacher_review_results(uuid), public.log_export(uuid, boolean) to authenticated;
