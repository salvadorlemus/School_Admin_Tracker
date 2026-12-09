-- Two actions the app used to save as several calls, now each one call that saves all or nothing: a
-- confirmed registration fee screenshot is the fee received, and a class edit (its details, teacher,
-- weekly slots, monthly price and packages) is one change. A refused part leaves nothing half done.

/** A director confirms (payment received) or rejects a screenshot, with a reason the student reads. A confirmed fee screenshot is the fee received. */
create or replace function public.decide_proof(proof_id uuid, confirmed boolean, reason text default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    p public.payment_proof;
begin
    select * into p from public.payment_proof where id = proof_id for update;
    if p.id is null or not private.is_director(p.school_id) then
        raise exception 'Only the school''s directors check screenshots' using errcode = '42501';
    end if;
    if not confirmed and length(btrim(coalesce(reason, ''))) = 0 then
        raise exception 'Say why it''s rejected: the student reads it' using errcode = '22023';
    end if;
    update public.payment_proof x
    set state = case when confirmed then 'confirmed' else 'rejected' end::public.proof_state,
        reason = case when confirmed then null else btrim(decide_proof.reason) end,
        decided_by = private.me(), decided_at = now()
    where x.id = p.id;
    if confirmed and p.fee_id is not null then
        update public.registration_fee f set done_by = private.me(), done_at = now()
        where f.id = p.fee_id and f.done_at is null;
    end if;
end $$;

/**
 * Edits a weekly class from a day on (`since`, today or later): the sessions before it never change.
 * `fields`: name, max, monthly_sessions, per_visit, for_kids, teacher (given from that day's session
 * on; never taken away), slots [{weekday, start, end, room}], until, monthly_price (a new price from
 * today when it differs) and in_packages (only when it changes: all the school's packages or none).
 * New days or times end the slots running that day on the day before and start the new ones that day;
 * slots that ended before it are history and stay as they are.
 */
create or replace function public.edit_class(edited uuid, since date, fields jsonb) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    c public.class;
    today date;
    new_teacher uuid := nullif(fields->>'teacher', '')::uuid;
    new_until date := (fields->>'until')::date;
    new_price numeric := (fields->>'monthly_price')::numeric;
    wanted jsonb := coalesce(fields->'slots', '[]'::jsonb);
    from_session uuid;
    old public.schedule;
    slot jsonb;
    taken integer := 0;
begin
    select * into c from public.class where id = edited for update;
    if c.id is null or not private.is_director(c.school_id) then
        raise exception 'Only the school''s directors change its classes' using errcode = '42501';
    end if;
    if c.kind <> 'weekly' then
        raise exception 'Only a weekly class is edited this way' using errcode = '22023';
    end if;
    today := private.school_today(c.school_id);
    if since is null or since < today then
        raise exception 'A change starts today or later' using errcode = '22023';
    end if;

    update public.class x
    set name = btrim(fields->>'name'), max_students = (fields->>'max')::smallint,
        monthly_sessions = (fields->>'monthly_sessions')::smallint,
        per_visit = coalesce((fields->>'per_visit')::boolean, true), for_kids = coalesce((fields->>'for_kids')::boolean, false)
    where x.id = c.id;

    -- A teacher (or another one) from that day's session on; with no session left, the class itself.
    if new_teacher is not null and new_teacher is distinct from c.teacher_id then
        select x.id into from_session from public.session x join public.school z on z.id = x.school_id
        where x.class_id = c.id and x.status = 'scheduled' and (x.starts_at at time zone z.time_zone)::date >= since
        order by x.starts_at limit 1;
        if from_session is not null then
            perform public.change_teacher(c.id, from_session, new_teacher);
        else
            update public.class x set teacher_id = new_teacher where x.id = c.id;
        end if;
    end if;

    -- The same slots keep their rows (only their last day may move); others replace the ones running that day.
    if (select coalesce(string_agg(k, '|' order by k), '') from (
            select concat_ws(' ', x.weekday, x.start_time, x.end_time, x.room_id) as k
            from public.schedule x where x.class_id = c.id and x.last_date >= since) running)
       = (select coalesce(string_agg(k, '|' order by k), '') from (
            select concat_ws(' ', (s->>'weekday')::smallint, (s->>'start')::time, (s->>'end')::time, (s->>'room')::uuid) as k
            from jsonb_array_elements(wanted) s) asked) then
        update public.schedule x set last_date = new_until
        where x.class_id = c.id and x.last_date >= since and x.last_date <> new_until;
    else
        for old in select * from public.schedule x where x.class_id = c.id and x.last_date >= since order by x.first_date, x.id loop
            if old.first_date < since then
                update public.schedule x set last_date = since - 1 where x.id = old.id;
            elsif taken < jsonb_array_length(wanted) then
                -- A slot that hasn't started yet takes one of the new ones.
                slot := wanted->taken;
                taken := taken + 1;
                update public.schedule x
                set weekday = (slot->>'weekday')::smallint, start_time = (slot->>'start')::time, end_time = (slot->>'end')::time,
                    room_id = (slot->>'room')::uuid, first_date = since, last_date = new_until
                where x.id = old.id;
            else
                -- One nothing takes goes, with its sessions that have nothing recorded.
                delete from public.session x
                where x.schedule_id = old.id and x.starts_at > now() and x.status = 'scheduled'
                  and x.substitute_id is null and not private.session_has_records(x.id)
                  and not exists (select 1 from public.session r where r.replaces_id = x.id);
                delete from public.schedule x where x.id = old.id;
            end if;
        end loop;
        insert into public.schedule (school_id, class_id, weekday, start_time, end_time, first_date, last_date, room_id)
        select c.school_id, c.id, (s->>'weekday')::smallint, (s->>'start')::time, (s->>'end')::time, since, new_until, (s->>'room')::uuid
        from jsonb_array_elements(wanted) with ordinality as e(s, n)
        where n > taken;
    end if;

    if new_price is not null and new_price is distinct from private.price_on(c.school_id, 'monthly', today, c.id) then
        insert into public.price (school_id, kind, class_id, amount, starts_on) values (c.school_id, 'monthly', c.id, new_price, today);
    end if;

    if fields ? 'in_packages' then
        if (fields->>'in_packages')::boolean then
            insert into public.package_offer_class (offer_id, class_id)
            select o.id, c.id from public.package_offer o where o.school_id = c.school_id and o.retired_at is null
            on conflict do nothing;
        else
            delete from public.package_offer_class pc using public.package_offer o
            where pc.offer_id = o.id and pc.class_id = c.id and o.school_id = c.school_id and o.retired_at is null;
        end if;
    end if;
end $$;

revoke execute on function public.edit_class(uuid, date, jsonb) from public, anon;
grant execute on function public.edit_class(uuid, date, jsonb) to authenticated;
