-- A new weekly class is one call that saves all or nothing: the class, its weekly slots (the database
-- makes their sessions), its monthly price and its packages. Before, the app saved them one by one, and
-- a refused slot or price left a class with no schedule behind.

/**
 * Creates a weekly class at a school and returns its id. `fields`: name, teacher (an active teacher, or
 * none yet), max, monthly_sessions, per_visit, for_kids, slots [{weekday, start, end, room}], from,
 * until, monthly_price (from today) and in_packages (all the school's packages offered now, or none).
 */
create or replace function public.create_class(school uuid, fields jsonb) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    made uuid;
    new_price numeric := (fields->>'monthly_price')::numeric;
begin
    if school is null or not private.is_director(school) then
        raise exception 'Only the school''s directors create its classes' using errcode = '42501';
    end if;
    if jsonb_array_length(coalesce(fields->'slots', '[]'::jsonb)) = 0 then
        raise exception 'A weekly class needs at least one day and time' using errcode = '22023';
    end if;

    insert into public.class (school_id, name, teacher_id, kind, max_students, monthly_sessions, per_visit, for_kids)
    values (school, btrim(fields->>'name'), nullif(fields->>'teacher', '')::uuid, 'weekly', (fields->>'max')::smallint,
            (fields->>'monthly_sessions')::smallint, coalesce((fields->>'per_visit')::boolean, true),
            coalesce((fields->>'for_kids')::boolean, false))
    returning id into made;

    insert into public.schedule (school_id, class_id, weekday, start_time, end_time, first_date, last_date, room_id)
    select school, made, (s->>'weekday')::smallint, (s->>'start')::time, (s->>'end')::time,
           (fields->>'from')::date, (fields->>'until')::date, (s->>'room')::uuid
    from jsonb_array_elements(fields->'slots') s;

    if new_price is not null then
        insert into public.price (school_id, kind, class_id, amount, starts_on)
        values (school, 'monthly', made, new_price, private.school_today(school));
    end if;

    if coalesce((fields->>'in_packages')::boolean, false) then
        insert into public.package_offer_class (offer_id, class_id)
        select o.id, made from public.package_offer o where o.school_id = school and o.retired_at is null;
    end if;
    return made;
end $$;

revoke execute on function public.create_class(uuid, jsonb) from public, anon;
grant execute on function public.create_class(uuid, jsonb) to authenticated;
