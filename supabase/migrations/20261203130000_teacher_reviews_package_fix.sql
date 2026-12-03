-- A package holder could rate the teacher of any class they came to in a month their package reached
-- 80%, even one outside the package (where they might have come to a third of the sessions). The
-- package branch now keeps to the package's own classes; classes outside it count by their enrollment.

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

revoke execute on function private.reviewable_teachers(uuid, uuid) from public, anon, authenticated;
