-- A class can be set up before its teacher joins (rule 3): its teacher is left empty ("to assign") until
-- the director gives it to a teacher who has accepted their invitation (change_teacher, from one of its
-- sessions on). Its sessions have no teacher either until then: nobody but the directors shows their QR,
-- and they count for no one's pay, ratings or evaluations.

alter table class alter column teacher_id drop not null;
alter table session alter column teacher_id drop not null;
-- A substitute is someone other than the teacher; with neither, there's nothing to compare.
alter table session drop constraint session_check1;
alter table session add constraint session_check1 check (substitute_id is null or substitute_id is distinct from teacher_id);

/** Class, schedule and session rows stay within one school; a teacher, when there is one, is an active teacher there. */
create or replace function private.same_school() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    teacher uuid;
begin
    if tg_table_name = 'class' then
        teacher := new.teacher_id;
    elsif tg_table_name = 'schedule' then
        if not exists (select 1 from public.class where id = new.class_id and school_id = new.school_id and kind = 'weekly')
            or not exists (select 1 from public.room where id = new.room_id and school_id = new.school_id) then
            raise exception 'The class and the room must be this school''s, and the class weekly' using errcode = '23514';
        end if;
        return new;
    elsif tg_table_name = 'session' then
        if not exists (select 1 from public.class where id = new.class_id and school_id = new.school_id)
            or not exists (select 1 from public.room where id = new.room_id and school_id = new.school_id) then
            raise exception 'The class and the room must be this school''s' using errcode = '23514';
        end if;
        if new.substitute_id is not null and not exists (select 1 from public.membership where school_id = new.school_id
                and person_id = new.substitute_id and role = 'teacher' and status = 'active') then
            raise exception 'A substitute must be an active teacher of the school' using errcode = '23514';
        end if;
        teacher := new.teacher_id;
    end if;
    -- No teacher yet: the class waits for one.
    if teacher is null then
        return new;
    end if;
    if not exists (select 1 from public.membership where school_id = new.school_id and person_id = teacher
                   and role = 'teacher' and status = 'active') then
        raise exception 'The teacher must be an active teacher of the school' using errcode = '23514';
    end if;
    return new;
end $$;

/**
 * Gives a class to a teacher from one of its sessions on (earlier ones keep theirs). A class with no
 * teacher yet gets its first one the same way, and that isn't posted as a change of teacher.
 */
create or replace function public.change_teacher(class_id uuid, from_session uuid, teacher uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    s public.session := private.director_session(from_session);
    old_teacher uuid;
begin
    if s.class_id <> change_teacher.class_id then
        raise exception 'The session isn''t this class''s' using errcode = '22023';
    end if;
    if teacher is null then
        raise exception 'Pick the teacher who gives it' using errcode = '22023';
    end if;
    select c.teacher_id into old_teacher from public.class c where c.id = change_teacher.class_id;
    update public.class c set teacher_id = teacher where c.id = change_teacher.class_id;
    update public.session x set teacher_id = teacher,
        substitute_id = case when x.substitute_id = teacher then null else x.substitute_id end
    where x.class_id = change_teacher.class_id and x.starts_at >= s.starts_at;
    if old_teacher is not null then
        perform private.log_change(s, 'teacher', jsonb_build_object('person_id', old_teacher), jsonb_build_object('person_id', teacher));
    end if;
end $$;

-- Ratings and evaluations only ever name a real teacher: sessions with none yet are left out.
CREATE OR REPLACE FUNCTION private.reviewable_teachers(showcase uuid, student uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
    with sc as (
        select s.id, s.school_id, z.time_zone as zone, (private.review_dates(s.id)).first_day as first_day
        from public.showcase s join public.school z on z.id = s.school_id where s.id = reviewable_teachers.showcase
    ),
    months as (
        select generate_series(date_trunc('month', sc.first_day) - interval '3 months', date_trunc('month', sc.first_day) - interval '1 month', interval '1 month')::date as m
        from sc
    ),
    held as (
        -- Each session given (not cancelled) in those months, by whoever gave it, on its local day.
        select x.id, x.class_id, coalesce(x.substitute_id, x.teacher_id) as teacher, (x.starts_at at time zone sc.zone)::date as day
        from public.session x, sc
        where x.school_id = sc.school_id and x.status = 'scheduled' and coalesce(x.substitute_id, x.teacher_id) is not null
          and (x.starts_at at time zone sc.zone)::date >= (select min(m) from months)
          and (x.starts_at at time zone sc.zone)::date < date_trunc('month', sc.first_day)::date
    ),
    came as (
        select h.* from held h join public.attendance a on a.session_id = h.id and a.person_id = reviewable_teachers.student and a.kind = 'student'
    ),
    by_enrollment as (
        -- Per teacher and month: the sessions of their classes the student was enrolled in, and how many they came to.
        select h.teacher, date_trunc('month', h.day)::date as m, count(*) as expected,
               count(*) filter (where exists (select 1 from came c where c.id = h.id)) as attended
        from held h join public.enrollment e on e.class_id = h.class_id and e.student_id = reviewable_teachers.student
             and e.starts_on <= h.day and (e.ends_on is null or e.ends_on >= h.day)
        group by 1, 2
    ),
    by_package as (
        -- Per month: the package's sessions a week over the month, and the package classes the student came to.
        select date_trunc('month', c.day)::date as m, max(sp.per_week) as per_week, count(distinct c.id) as attended
        from came c join public.student_package sp on sp.student_id = reviewable_teachers.student
             and sp.starts_on <= c.day and (sp.ends_on is null or sp.ends_on >= c.day)
             join public.package_offer_class oc on oc.offer_id = sp.offer_id and oc.class_id = c.class_id
        group by 1
    )
    select teacher from by_enrollment where expected > 0 and attended >= 0.8 * expected
    union
    -- Only the teachers of the package's own classes: a class outside it counts by its enrollment above.
    select c.teacher from came c join by_package p on p.m = date_trunc('month', c.day)::date
    where exists (select 1 from public.student_package sp
                  join public.package_offer_class oc on oc.offer_id = sp.offer_id and oc.class_id = c.class_id
                  where sp.student_id = reviewable_teachers.student and sp.starts_on <= c.day and (sp.ends_on is null or sp.ends_on >= c.day))
      and p.per_week > 0 and p.attended >= 0.8 * p.per_week * (extract(day from (p.m + interval '1 month' - interval '1 day')) / 7.0)
$$;

CREATE OR REPLACE FUNCTION private.performer_evaluators(performer uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
    select coalesce(x.substitute_id, x.teacher_id)
    from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id
    join public.attendance a on a.person_id = p.student_id and a.kind = 'student'
    join public.session x on x.id = a.session_id and x.status = 'scheduled'
         and x.starts_at >= sl.starts_at - interval '90 days' and x.starts_at < sl.starts_at
    where p.id = performer_evaluators.performer and coalesce(x.substitute_id, x.teacher_id) is not null
    union
    select e.teacher_id from public.showcase_evaluator e where e.performer_id = performer_evaluators.performer
$$;

revoke execute on function private.reviewable_teachers(uuid, uuid), private.performer_evaluators(uuid) from public, anon, authenticated;

-- Registering isn't changing a card: contacts and family people saved before the card's declaration
-- (the registration's last step) aren't logged, so a new student doesn't show up as "card changed".
create or replace function private.card_part_saved() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
    row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
    k public.student_card;
begin
    if tg_table_name = 'emergency_contact' then
        select * into k from public.student_card where id = coalesce(new.card_id, old.card_id);
        if k.declared_at is not null then
            insert into public.student_card_log (school_id, student_id, what, old_value, new_value, created_by)
            values (k.school_id, k.student_id, 'emergency_contact', row_old, row_new, private.me());
        end if;
    else
        insert into public.student_card_log (school_id, student_id, what, old_value, new_value, created_by)
        select f.school_id, c.student_id, 'family_person', row_old, row_new, private.me()
        from public.family_person f join public.family_person_child c on c.family_person_id = f.id
        join public.student_card sc on sc.school_id = f.school_id and sc.student_id = c.student_id and sc.declared_at is not null
        where f.id = coalesce(new.id, old.id);
    end if;
    return coalesce(new, old);
end $$;
