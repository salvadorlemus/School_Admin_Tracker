-- Rollback of 20261208090000_classes_without_teacher.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

-- Every class and session needs its teacher again: this stops if any is still "to assign"; give
-- those a teacher (or end them) first, since dropping them would lose data.
do $$
begin
    if exists (select 1 from public.class where teacher_id is null) or exists (select 1 from public.session where teacher_id is null) then
        raise exception 'Some classes or sessions have no teacher yet: assign one before rolling back';
    end if;
end $$;
alter table session drop constraint session_check1;
alter table session add constraint session_check1 check (substitute_id is distinct from teacher_id);
alter table class alter column teacher_id set not null;
alter table session alter column teacher_id set not null;

-- As in 20261125010000_classes_sessions.sql.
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
        teacher := coalesce(new.substitute_id, new.teacher_id);
        if new.substitute_id is not null and not exists (select 1 from public.membership where school_id = new.school_id
                and person_id = new.substitute_id and role = 'teacher' and status = 'active') then
            raise exception 'A substitute must be an active teacher of the school' using errcode = '23514';
        end if;
        teacher := new.teacher_id;
    end if;
    if not exists (select 1 from public.membership where school_id = new.school_id and person_id = teacher
                   and role = 'teacher' and status = 'active') then
        raise exception 'The teacher must be an active teacher of the school' using errcode = '23514';
    end if;
    return new;
end $$;

-- As in 20261125010000_classes_sessions.sql.
/** Changes a class's teacher from one of its sessions on: that session and the later ones. */
create or replace function public.change_teacher(class_id uuid, from_session uuid, teacher uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    s public.session := private.director_session(from_session);
    old_teacher uuid;
begin
    if s.class_id <> change_teacher.class_id then
        raise exception 'The session isn''t this class''s' using errcode = '22023';
    end if;
    select c.teacher_id into old_teacher from public.class c where c.id = change_teacher.class_id;
    update public.class c set teacher_id = teacher where c.id = change_teacher.class_id;
    update public.session x set teacher_id = teacher,
        substitute_id = case when x.substitute_id = teacher then null else x.substitute_id end
    where x.class_id = change_teacher.class_id and x.starts_at >= s.starts_at;
    perform private.log_change(s, 'teacher', jsonb_build_object('person_id', old_teacher), jsonb_build_object('person_id', teacher));
end $$;

-- As in 20261203130000_teacher_reviews_package_fix.sql.
create or replace function private.reviewable_teachers(showcase uuid, student uuid) returns setof uuid
    language sql stable security definer set search_path = '' as $$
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
        where x.school_id = sc.school_id and x.status = 'scheduled'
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

-- As in 20261204090000_performance_evaluations.sql.
/**
 * Who evaluates a solo: the teachers who gave a session the student came to in the 90 days before
 * its bloque (the substitute, for one they covered), and those a director picked for a new student.
 */
create or replace function private.performer_evaluators(performer uuid) returns setof uuid
    language sql stable security definer set search_path = '' as $$
    select coalesce(x.substitute_id, x.teacher_id)
    from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id
    join public.attendance a on a.person_id = p.student_id and a.kind = 'student'
    join public.session x on x.id = a.session_id and x.status = 'scheduled'
         and x.starts_at >= sl.starts_at - interval '90 days' and x.starts_at < sl.starts_at
    where p.id = performer_evaluators.performer
    union
    select e.teacher_id from public.showcase_evaluator e where e.performer_id = performer_evaluators.performer
$$;

-- As in 20261125040000_cards_terms.sql.
/** Contacts and family people: each change logged on the cards it touches. */
create or replace function private.card_part_saved() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
    row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
    k public.student_card;
begin
    if tg_table_name = 'emergency_contact' then
        select * into k from public.student_card where id = coalesce(new.card_id, old.card_id);
        insert into public.student_card_log (school_id, student_id, what, old_value, new_value, created_by)
        values (k.school_id, k.student_id, 'emergency_contact', row_old, row_new, private.me());
    else
        insert into public.student_card_log (school_id, student_id, what, old_value, new_value, created_by)
        select f.school_id, c.student_id, 'family_person', row_old, row_new, private.me()
        from public.family_person f join public.family_person_child c on c.family_person_id = f.id
        where f.id = coalesce(new.id, old.id);
    end if;
    return coalesce(new, old);
end $$;


commit;
