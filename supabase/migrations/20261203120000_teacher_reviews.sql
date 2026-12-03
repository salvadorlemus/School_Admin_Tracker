-- Students evaluate their teachers, once per función (rule 27).
--
-- For the week after the función (from the day after its last bloque), a student (or their guardian, for a
-- minor) rates each teacher they took classes with, on five things: attendance, punctuality, how well
-- the exercises are explained, attention during class, and listening to doubts (1 to 5). Only students
-- who came to at least 80% of their classes with that teacher in a month (one of the three calendar
-- months before the función) can rate them. Ratings are anonymous to the school: nobody reads who
-- answered, only each teacher's averages, which show to the teacher and the directors once the week
-- after the función is over, and are deleted a week later.

create table teacher_review (
    id           uuid primary key default gen_random_uuid(),
    school_id    uuid not null references school on delete cascade,
    showcase_id  uuid not null references showcase on delete cascade,
    teacher_id   uuid not null references person on delete cascade,
    /** Kept so each student rates a teacher once; never shown to the school. */
    student_id   uuid not null references person on delete cascade,
    attendance   smallint not null check (attendance between 1 and 5),
    punctuality  smallint not null check (punctuality between 1 and 5),
    explanations smallint not null check (explanations between 1 and 5),
    attention    smallint not null check (attention between 1 and 5),
    listening    smallint not null check (listening between 1 and 5),
    created_at   timestamptz not null default now(),
    unique (showcase_id, teacher_id, student_id)
);
create index on teacher_review (showcase_id, teacher_id);

alter table teacher_review enable row level security;
-- Only the student (or guardian) sees their own answers (to know who's left to rate); results go
-- through teacher_review_results, as averages.
create policy "your own ratings" on teacher_review for select to authenticated using (private.acts_for(school_id, student_id));
grant select on teacher_review to authenticated;

/**
 * A función's dates: its first day (the months before it count for the 80%), rating open the week
 * after its last day, and the results shown the week after that.
 */
create or replace function private.review_dates(showcase uuid, out first_day date, out opens date, out closes date, out gone date)
    language sql stable security definer set search_path = '' as $$
    select min((sl.starts_at at time zone s.time_zone)::date), max((sl.starts_at at time zone s.time_zone)::date) + 1,
           max((sl.starts_at at time zone s.time_zone)::date) + 7, max((sl.starts_at at time zone s.time_zone)::date) + 14
    from public.showcase_slot sl join public.school s on s.id = sl.school_id
    where sl.showcase_id = review_dates.showcase
$$;

/**
 * The teachers a student may rate for a función: those they came to at least 80% of their classes
 * with in one of the three calendar months before it. With enrollments, the classes are that
 * teacher's sessions of the classes they're enrolled in; with a package, its sessions a week over the
 * month, and every teacher whose package class they came to that month.
 */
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
    select c.teacher from came c join by_package p on p.m = date_trunc('month', c.day)::date
    where p.per_week > 0 and p.attended >= 0.8 * p.per_week * (extract(day from (p.m + interval '1 month' - interval '1 day')) / 7.0)
$$;

/** For the student (or guardian): the teachers they may rate for a función now, and whether they did. */
create or replace function public.reviewable(showcase uuid, student uuid) returns table (teacher_id uuid, reviewed boolean)
    language plpgsql stable security definer set search_path = '' as $$
declare
    sc public.showcase;
    dates record;
begin
    select * into sc from public.showcase where id = reviewable.showcase;
    if sc.id is null or not private.acts_for(sc.school_id, student) then
        raise exception 'Only the student (or their guardian) rates their teachers' using errcode = '42501';
    end if;
    select * into dates from private.review_dates(sc.id);
    if dates.first_day is null or private.school_today(sc.school_id) not between dates.opens and dates.closes then
        return;
    end if;
    return query
        select t, exists (select 1 from public.teacher_review r where r.showcase_id = sc.id and r.teacher_id = t and r.student_id = reviewable.student)
        from private.reviewable_teachers(sc.id, student) t;
end $$;

/** A student (or guardian) rates a teacher, once, while the window is open. */
create or replace function public.rate_teacher(showcase uuid, student uuid, teacher uuid, attendance integer, punctuality integer,
                                               explanations integer, attention integer, listening integer) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    dates record;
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
    insert into public.teacher_review (school_id, showcase_id, teacher_id, student_id, attendance, punctuality, explanations, attention, listening)
    values (sc.school_id, sc.id, teacher, student, attendance, punctuality, explanations, attention, listening);
exception when unique_violation then
    raise exception 'This teacher was already rated for this función' using errcode = '23505';
end $$;

/**
 * The results: each teacher's averages and how many answered, once the window has closed and until
 * they're deleted. A teacher sees their own; directors, every teacher of the school. Never who answered.
 */
create or replace function public.teacher_review_results(showcase uuid) returns table (
    teacher_id uuid, answers integer, attendance numeric, punctuality numeric, explanations numeric, attention numeric, listening numeric)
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
               round(avg(r.attention), 1), round(avg(r.listening), 1)
        from public.teacher_review r
        where r.showcase_id = sc.id and (director or r.teacher_id = private.me())
        group by r.teacher_id;
end $$;

/** A week after the results show, the ratings are deleted (pg_cron, daily). */
create or replace function private.forget_teacher_reviews() returns void
    language sql security definer set search_path = '' as $$
    delete from public.teacher_review r
    where private.school_today(r.school_id) > (private.review_dates(r.showcase_id)).gone
$$;

select cron.schedule('lyra-teacher-reviews-cleanup', '30 6 * * *', $$select private.forget_teacher_reviews()$$);

revoke execute on function private.review_dates(uuid), private.reviewable_teachers(uuid, uuid), private.forget_teacher_reviews() from public, anon, authenticated;
revoke execute on function public.reviewable(uuid, uuid), public.rate_teacher(uuid, uuid, uuid, integer, integer, integer, integer, integer),
    public.teacher_review_results(uuid) from public, anon;
grant execute on function public.reviewable(uuid, uuid), public.rate_teacher(uuid, uuid, uuid, integer, integer, integer, integer, integer),
    public.teacher_review_results(uuid) to authenticated;
