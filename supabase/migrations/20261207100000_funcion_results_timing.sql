-- When a función's solo evaluations show (owner, 2026-12-03): the directors give prizes to the best
-- students at the end of the función, so they see the scores and the ranking as the evaluators send
-- them, on the función's last day; everyone else (students, guardians, teachers) sees the ranking and
-- their results from the day after, never before. So evaluating closes when the last bloque's day is
-- over (in the school's time zone), not a week later. The ranking is by level (beginner,
-- intermediate, advanced): bloques mix levels, and prizes go to the best of each.

/** When a función's evaluations close: the midnight after its last bloque's day, in the school's time zone. */
create or replace function private.evaluations_close(showcase uuid) returns timestamptz
    language sql stable security definer set search_path = '' as $$
    select ((private.showcase_last_day(evaluations_close.showcase) + 1)::timestamp at time zone s.time_zone)
    from public.showcase sc join public.school s on s.id = sc.school_id
    where sc.id = evaluations_close.showcase
$$;

/** A solo's evaluation is open from its bloque's start until the función's last day is over. */
create or replace function private.evaluation_open(performer uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
    select now() >= sl.starts_at and now() < private.evaluations_close(sl.showcase_id)
    from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id where p.id = evaluation_open.performer
$$;

drop function public.performance_ranking(uuid);

/**
 * The ranking: every student who performed, by the average of all their solos' scores, placed within
 * their level (bloques mix levels; a student with none set ranks among the others without one). The
 * directors see it as the scores come in; the rest of the school once evaluations close. Never who
 * scored what.
 */
create or replace function public.performance_ranking(showcase uuid) returns table (
    student_id uuid, full_name text, average numeric, place integer, level text)
    language plpgsql stable security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = performance_ranking.showcase;
    if sc.id is null or not private.is_member(sc.school_id) then
        raise exception 'Only the school sees its ranking' using errcode = '42501';
    end if;
    if not private.is_director(sc.school_id) and now() < coalesce(private.evaluations_close(sc.id), 'infinity') then
        return;
    end if;
    return query
        with averages as (
            select p.student_id, round(avg(s.score), 2) as average
            from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id and sl.showcase_id = sc.id
            join public.performance_evaluation e on e.performer_id = p.id
            join public.performance_score s on s.evaluation_id = e.id
            group by p.student_id
        )
        select a.student_id, pr.full_name, round(a.average, 1),
               (rank() over (partition by m.level order by a.average desc))::integer, m.level
        from averages a join public.person pr on pr.id = a.student_id
        left join public.membership m on m.school_id = sc.school_id and m.person_id = a.student_id and m.role = 'student'
        order by 5 nulls last, 4, 2;
end $$;

revoke execute on function public.performance_ranking(uuid) from public, anon;
grant execute on function public.performance_ranking(uuid) to authenticated;
