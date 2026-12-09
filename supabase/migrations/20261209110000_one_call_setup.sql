-- Three more actions the app saved in pieces, each now whole or not at all:
--   a package (its details, classes and first price) is one call, save_package;
--   new free hours (the class and its session) are one call, create_free_hours;
--   new terms go up file first: the director uploads the PDF to its path, and only then is the row
--   saved, which checks the file is there. Before, the row came first and notified every student, so a
--   failed upload left students asked to accept a PDF that didn't exist.

/**
 * Saves a package offer: a new one (`offer` null) with its first price, or an existing one's name,
 * sessions a week and classes (its price changes like any other price). Returns its id.
 * `fields`: name, per_week, classes (ids of the school's classes), price (a new one only).
 */
create or replace function public.save_package(school uuid, offer uuid, fields jsonb) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    saved uuid := offer;
    wanted uuid[] := array(select jsonb_array_elements_text(coalesce(fields->'classes', '[]'::jsonb))::uuid);
begin
    if school is null or not private.is_director(school) then
        raise exception 'Only the school''s directors change its packages' using errcode = '42501';
    end if;
    -- Only this school's classes (offer_class_saved checks it too; said here so the refusal is clear).
    if exists (select 1 from unnest(wanted) c where not exists (select 1 from public.class k where k.id = c and k.school_id = school)) then
        raise exception 'A package covers its school''s classes' using errcode = '23514';
    end if;
    if saved is null then
        if fields->>'price' is null then
            raise exception 'A new package needs its price' using errcode = '22023';
        end if;
        insert into public.package_offer (school_id, name, per_week)
        values (school, btrim(fields->>'name'), (fields->>'per_week')::smallint) returning id into saved;
        insert into public.price (school_id, kind, offer_id, amount, starts_on)
        values (school, 'package', saved, (fields->>'price')::numeric, private.school_today(school));
    else
        update public.package_offer o set name = btrim(fields->>'name'), per_week = (fields->>'per_week')::smallint
        where o.id = saved and o.school_id = school;
        if not found then
            raise exception 'That package isn''t this school''s' using errcode = '42501';
        end if;
        delete from public.package_offer_class pc where pc.offer_id = saved and pc.class_id <> all (wanted);
    end if;
    insert into public.package_offer_class (offer_id, class_id)
    select saved, c from unnest(wanted) c
    on conflict do nothing;
    return saved;
end $$;

/**
 * New free hours: the class (a teacher, or none yet; the maximum of attendants; for children or not)
 * and its one session, set by hand. Returns the class's id. `fields`: name, teacher, max, for_kids.
 */
create or replace function public.create_free_hours(school uuid, fields jsonb, starts timestamptz, ends timestamptz, room uuid) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    made uuid;
begin
    if school is null or not private.is_director(school) then
        raise exception 'Only the school''s directors add free hours' using errcode = '42501';
    end if;
    insert into public.class (school_id, name, teacher_id, kind, max_students, for_kids, per_visit)
    values (school, btrim(fields->>'name'), nullif(fields->>'teacher', '')::uuid, 'free', (fields->>'max')::smallint,
            coalesce((fields->>'for_kids')::boolean, false), true)
    returning id into made;
    perform public.add_free_session(made, starts, ends, room);
    return made;
end $$;

-- ---- Terms: the file first ----

/** A new upload is the next version, stamped with who and when; a director's upload needs its PDF already in place. */
create or replace function private.terms_saved() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtext(new.school_id::text));
    select coalesce(max(version), 0) + 1 into new.version from public.terms where school_id = new.school_id;
    -- Its file is where its id says, uploaded before the row (seeds and scripts, with no one signed in, add theirs later).
    new.file_path := format('%s/terms/%s.pdf', new.school_id, new.id);
    if private.me() is not null and private.is_director(new.school_id) and not exists (select 1 from storage.objects o where o.bucket_id = 'lyra' and o.name = new.file_path) then
        raise exception 'Upload the terms PDF before saving them' using errcode = '23514';
    end if;
    new.uploaded_by := private.me();
    new.uploaded_at := now();
    return new;
end $$;

/** Who may upload a file to a path: as before, except a school's director uploads new terms before their row exists. */
create or replace function private.file_uploadable(path text) returns boolean
    language sql stable security definer set search_path = '' as $$
    select case split_part(path, '/', 2)
        when 'proofs' then exists (select 1 from public.payment_proof p where p.file_path = path and p.created_by = private.me())
        when 'cards' then exists (select 1 from public.student_card k where k.photo_path = path and private.acts_for(k.school_id, k.student_id, true))
        when 'family' then exists (select 1 from public.family_person f where f.photo_path = path and f.guardian_id = private.me())
        when 'terms' then case when path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/terms/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
                               then private.is_director(split_part(path, '/', 1)::uuid) else false end
        when 'logo' then exists (select 1 from public.school s where s.logo_path = path) and private.is_platform_admin()
        when 'teacher-payments' then exists (select 1 from public.teacher_payment p where p.receipt_path = path and p.recorded_by = private.me())
        when 'consents' then exists (select 1 from public.guardian_consent c where c.file_path = path and c.recorded_by = private.me())
        else split_part(path, '/', 1) = 'staff' and split_part(path, '/', 2) = private.me()::text
             and exists (select 1 from public.staff_card c where c.photo_path = path and c.person_id = private.me())
    end
$$;

revoke execute on function public.save_package(uuid, uuid, jsonb), public.create_free_hours(uuid, jsonb, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.save_package(uuid, uuid, jsonb), public.create_free_hours(uuid, jsonb, timestamptz, timestamptz, uuid) to authenticated;
