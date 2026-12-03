-- Owner's decisions (2026-12-02):
--
-- 1. Days without classes are inoperable: on a school's vacation days and its funciones' days nobody
--    checks in, nobody records attendance and nobody books (the screens already leave those sessions out).
-- 2. Ratings are 1 to 10 everywhere: teacher ratings too.
-- 3. Evaluating performances (rule 28): each school sets its criteria (it starts with five defaults,
--    named by the app in each language); a solo's evaluators (from attendance, or picked for a new
--    student) score each criterion 1 to 10 from when its bloque starts until a week after, and may
--    write feedback for the student. Nobody at the school sees who scored what; once the función's
--    last bloque has closed, everyone at the school sees the ranking (per student: the average of
--    their solos), and each student (or guardian) their own scores and the feedback, unless a
--    director hid it.

-- ---- 1. No classes on vacation and función days ----

/** Whether a school gives no classes on this day: its vacation, or one of its funciones' days. */
create or replace function private.no_classes(school uuid, day date) returns boolean
    language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.school_vacation v where v.school_id = no_classes.school and v.vacation_date = no_classes.day)
        or exists (select 1 from public.showcase_slot sl join public.school z on z.id = sl.school_id
                   where sl.school_id = no_classes.school and (sl.starts_at at time zone z.time_zone)::date = no_classes.day)
$$;

/** A session's day, in its school's time. */
create or replace function private.session_day(session uuid) returns date
    language sql stable security definer set search_path = '' as $$
    select (x.starts_at at time zone z.time_zone)::date from public.session x join public.school z on z.id = x.school_id where x.id = session_day.session
$$;

create or replace function private.refuse_no_class_attendance() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if private.no_classes(new.school_id, private.session_day(new.session_id)) then
        raise exception 'There are no classes that day' using errcode = 'P0001';
    end if;
    return new;
end $$;
create trigger no_class_attendance before insert on attendance for each row execute function private.refuse_no_class_attendance();
create trigger no_class_booking before insert on booking for each row execute function private.refuse_no_class_attendance();

-- Check-in answers it plainly instead: the session is found, but that day has no classes.
create or replace function public.check_in(code text, students uuid[] default '{}') returns jsonb
    language plpgsql security definer set search_path = '' as $$
declare
    me uuid := private.me();
    step bigint := floor(extract(epoch from now()) / 30)::bigint;
    s public.session;
    who uuid;
    results jsonb := '[]';
    outcome text;
    guest boolean;
begin
    -- The session whose code this is, now or 30 seconds ago, among the scanner's schools.
    select x.* into s from public.session x
    where x.school_id in (select private.my_schools()) and x.status = 'scheduled'
      and x.starts_at between now() - interval '1 day' and now() + interval '1 day'
      and upper(code) in (private.code_at(x.id, step), private.code_at(x.id, step - 1))
    limit 1;
    if s.id is null then
        return jsonb_build_object('status', 'code');
    end if;
    if private.no_classes(s.school_id, private.session_day(s.id)) then
        return jsonb_build_object('status', 'no_classes', 'session_id', s.id);
    end if;
    if now() < s.starts_at - interval '10 minutes' then
        return jsonb_build_object('status', 'too_early', 'session_id', s.id, 'opens_at', s.starts_at - interval '10 minutes');
    end if;
    if now() > s.starts_at + interval '30 minutes' then
        return jsonb_build_object('status', 'too_late', 'session_id', s.id);
    end if;

    -- An active teacher of the school scanning for themselves: a guest teacher (rule 16).
    guest := cardinality(students) = 0 and private.is_member(s.school_id, '{teacher}')
        and me <> s.teacher_id and me is distinct from s.substitute_id;
    if guest then
        insert into public.attendance (school_id, session_id, person_id, kind, method, created_by)
        values (s.school_id, s.id, me, 'guest_teacher', 'qr', me) on conflict (session_id, person_id) do nothing;
        return jsonb_build_object('status', 'ok', 'session_id', s.id, 'results', jsonb_build_array(jsonb_build_object('person_id', me, 'result', 'guest')));
    end if;

    foreach who in array case when cardinality(students) = 0 then array[me] else students end loop
        if not private.acts_for(s.school_id, who) then
            outcome := 'not_yours';
        elsif exists (select 1 from public.attendance where session_id = s.id and person_id = who) then
            outcome := 'already';
        elsif not private.may_attend(who, s) then
            outcome := 'not_enrolled';
        elsif not private.terms_ok(s.school_id, who) then
            outcome := 'terms_pending';
        else
            insert into public.attendance (school_id, session_id, person_id, method, created_by)
            values (s.school_id, s.id, who, 'qr', me);
            outcome := 'ok';
        end if;
        results := results || jsonb_build_object('person_id', who, 'result', outcome);
    end loop;
    return jsonb_build_object('status', 'ok', 'session_id', s.id, 'results', results);
end $$;

-- ---- 2. Teacher ratings from 1 to 10 ----

alter table teacher_review
    drop constraint teacher_review_attendance_check, add constraint teacher_review_attendance_check check (attendance between 1 and 10),
    drop constraint teacher_review_punctuality_check, add constraint teacher_review_punctuality_check check (punctuality between 1 and 10),
    drop constraint teacher_review_explanations_check, add constraint teacher_review_explanations_check check (explanations between 1 and 10),
    drop constraint teacher_review_attention_check, add constraint teacher_review_attention_check check (attention between 1 and 10),
    drop constraint teacher_review_listening_check, add constraint teacher_review_listening_check check (listening between 1 and 10);

-- ---- 3. Evaluating performances ----

/** What a school's performances are scored on: a default (`key`, named by the app) or one the school typed (`name`). */
create table evaluation_criterion (
    id          uuid primary key default gen_random_uuid(),
    school_id   uuid not null references school on delete cascade,
    key         text check (key in ('technique', 'expression', 'musicality', 'precision', 'presence')),
    name        text check (length(btrim(name)) between 1 and 60),
    position    smallint not null default 0,
    /** No longer scored; past evaluations keep it. */
    archived_at timestamptz,
    created_at  timestamptz not null default now(),
    check ((key is null) <> (name is null)),
    unique (school_id, key)
);
create index on evaluation_criterion (school_id, position);

/** The five defaults, for a school. */
create or replace function private.default_criteria(school uuid) returns void
    language sql security definer set search_path = '' as $$
    insert into public.evaluation_criterion (school_id, key, position)
    select default_criteria.school, k, p from unnest(array['technique', 'expression', 'musicality', 'precision', 'presence']) with ordinality as d(k, p)
    on conflict (school_id, key) do nothing
$$;
select private.default_criteria(id) from school;

create or replace function private.school_criteria() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    perform private.default_criteria(new.id);
    return new;
end $$;
create trigger school_criteria after insert on school for each row execute function private.school_criteria();

/** One evaluator's evaluation of one solo: their feedback for the student, which a director can hide. */
create table performance_evaluation (
    id             uuid primary key default gen_random_uuid(),
    school_id      uuid not null references school on delete cascade,
    performer_id   uuid not null references showcase_performer on delete cascade,
    evaluator_id   uuid not null references person on delete cascade,
    feedback       text check (length(feedback) <= 2000),
    hidden_at      timestamptz,
    hidden_by      uuid references person,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    unique (performer_id, evaluator_id)
);
create index on performance_evaluation (school_id);

create table performance_score (
    evaluation_id  uuid not null references performance_evaluation on delete cascade,
    criterion_id   uuid not null references evaluation_criterion,
    score          smallint not null check (score between 1 and 10),
    primary key (evaluation_id, criterion_id)
);

alter table evaluation_criterion enable row level security;
alter table performance_evaluation enable row level security;
alter table performance_score enable row level security;
create policy "members read criteria" on evaluation_criterion for select to authenticated using (private.is_member(school_id));
-- An evaluator reads their own; the directors read every one (with who wrote it, to look after the
-- feedback). Students get theirs through my_performance_results, without names.
create policy "evaluator and directors read evaluations" on performance_evaluation for select to authenticated
    using (evaluator_id = private.me() or private.is_director(school_id));
create policy "evaluator and directors read scores" on performance_score for select to authenticated
    using (exists (select 1 from performance_evaluation e where e.id = evaluation_id
                   and (e.evaluator_id = private.me() or private.is_director(e.school_id))));
grant select on evaluation_criterion, performance_evaluation, performance_score to authenticated;

/** A school's criteria, in order: the defaults kept, others typed. Those left out are archived. */
create or replace function public.save_evaluation_criteria(requested_school uuid, criteria jsonb) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    item jsonb;
    kept uuid[] := '{}';
    saved uuid;
    n integer := 0;
begin
    if not private.is_director(requested_school) then
        raise exception 'Only a director sets the evaluation criteria' using errcode = '42501';
    end if;
    if jsonb_typeof(criteria) <> 'array' or jsonb_array_length(criteria) not between 1 and 15 then
        raise exception 'Between 1 and 15 criteria' using errcode = '22023';
    end if;
    for item in select value from jsonb_array_elements(criteria) loop
        n := n + 1;
        if item ? 'id' and item ->> 'id' is not null then
            update public.evaluation_criterion set position = n, archived_at = null,
                name = case when key is null then btrim(coalesce(item ->> 'name', name)) else null end
            where id = (item ->> 'id')::uuid and school_id = requested_school returning id into saved;
            if saved is null then
                raise exception 'Not one of the school''s criteria' using errcode = '22023';
            end if;
        else
            insert into public.evaluation_criterion (school_id, name, position)
            values (requested_school, btrim(item ->> 'name'), n) returning id into saved;
        end if;
        kept := kept || saved;
    end loop;
    update public.evaluation_criterion set archived_at = now()
    where school_id = requested_school and archived_at is null and not (id = any (kept));
end $$;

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

/** A solo's evaluation is open from its bloque's start until a week after. */
create or replace function private.evaluation_open(performer uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
    select now() between sl.starts_at and sl.starts_at + interval '7 days'
    from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id where p.id = evaluation_open.performer
$$;

/** When a función's evaluations close: a week after its last bloque starts. */
create or replace function private.evaluations_close(showcase uuid) returns timestamptz
    language sql stable security definer set search_path = '' as $$
    select max(starts_at) + interval '7 days' from public.showcase_slot where showcase_id = evaluations_close.showcase
$$;

/** For a teacher: the solos of a función they evaluate whose evaluation is open, and whether they did. */
create or replace function public.to_evaluate(showcase uuid) returns table (performer_id uuid, evaluated boolean)
    language sql stable security definer set search_path = '' as $$
    select p.id, exists (select 1 from public.performance_evaluation e where e.performer_id = p.id and e.evaluator_id = private.me())
    from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id
    where sl.showcase_id = to_evaluate.showcase and private.is_staff(p.school_id)
      and private.evaluation_open(p.id) and private.me() in (select private.performer_evaluators(p.id))
$$;

/** An evaluator scores a solo (every current criterion, 1 to 10) and may leave feedback; it can change until it closes. */
create or replace function public.evaluate_performance(performer uuid, scores jsonb, feedback text default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    p public.showcase_performer;
    saved uuid;
begin
    select * into p from public.showcase_performer where id = evaluate_performance.performer;
    if p.id is null or not private.is_staff(p.school_id) or private.me() not in (select private.performer_evaluators(p.id)) then
        raise exception 'Only this solo''s evaluators score it' using errcode = '42501';
    end if;
    if not private.evaluation_open(p.id) then
        raise exception 'This solo''s evaluation isn''t open' using errcode = '22023';
    end if;
    if jsonb_typeof(scores) <> 'object'
       or exists (select 1 from public.evaluation_criterion c where c.school_id = p.school_id and c.archived_at is null and not scores ? c.id::text)
       or exists (select 1 from jsonb_each_text(scores) s
                  where not exists (select 1 from public.evaluation_criterion c where c.id::text = s.key and c.school_id = p.school_id and c.archived_at is null)
                     or s.value !~ '^\d+$' or s.value::integer not between 1 and 10) then
        raise exception 'Score every criterion from 1 to 10' using errcode = '22023';
    end if;
    insert into public.performance_evaluation (school_id, performer_id, evaluator_id, feedback)
    values (p.school_id, p.id, private.me(), nullif(btrim(feedback), ''))
    on conflict (performer_id, evaluator_id) do update set feedback = excluded.feedback, updated_at = now()
    returning id into saved;
    delete from public.performance_score where evaluation_id = saved;
    insert into public.performance_score (evaluation_id, criterion_id, score)
    select saved, s.key::uuid, s.value::integer from jsonb_each_text(scores) s;
end $$;

/** A director hides feedback from the student (or shows it again). */
create or replace function public.hide_feedback(evaluation uuid, hidden boolean) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    e public.performance_evaluation;
begin
    select * into e from public.performance_evaluation where id = hide_feedback.evaluation;
    if e.id is null or not private.is_director(e.school_id) then
        raise exception 'Only a director hides feedback' using errcode = '42501';
    end if;
    update public.performance_evaluation set hidden_at = case when hidden then now() end, hidden_by = case when hidden then private.me() end
    where id = e.id;
end $$;

/**
 * The ranking, once the función's evaluations have closed: every student who performed, by the
 * average of all their solos' scores, for everyone at the school. Never who scored what.
 */
create or replace function public.performance_ranking(showcase uuid) returns table (student_id uuid, full_name text, average numeric, place integer)
    language plpgsql stable security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = performance_ranking.showcase;
    if sc.id is null or not private.is_member(sc.school_id) then
        raise exception 'Only the school sees its ranking' using errcode = '42501';
    end if;
    if now() < coalesce(private.evaluations_close(sc.id), 'infinity') then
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
        select a.student_id, pr.full_name, round(a.average, 1), (rank() over (order by a.average desc))::integer
        from averages a join public.person pr on pr.id = a.student_id
        order by 4, 2;
end $$;

/**
 * A student's (or guardian's) own results, once evaluations have closed: per solo, each criterion's
 * average, and the feedback a director didn't hide, without who wrote it.
 */
create or replace function public.my_performance_results(showcase uuid, student uuid) returns table (
    performer_id uuid, criterion_id uuid, average numeric, feedback text[])
    language plpgsql stable security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = my_performance_results.showcase;
    if sc.id is null or not private.acts_for(sc.school_id, student) then
        raise exception 'Only the student (or their guardian) reads their results' using errcode = '42501';
    end if;
    if now() < coalesce(private.evaluations_close(sc.id), 'infinity') then
        return;
    end if;
    return query
        select p.id, s.criterion_id, round(avg(s.score), 1),
               (select array_agg(e2.feedback order by e2.created_at) from public.performance_evaluation e2
                where e2.performer_id = p.id and e2.feedback is not null and e2.hidden_at is null)
        from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id and sl.showcase_id = sc.id
        join public.performance_evaluation e on e.performer_id = p.id
        join public.performance_score s on s.evaluation_id = e.id
        where p.student_id = my_performance_results.student
        group by p.id, s.criterion_id;
end $$;

/** When a función's evaluations close, its performers (or their guardians) hear their results are ready, once (daily). */
create or replace function private.notify_performance_results() returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc record;
begin
    for sc in
        select s.id, s.school_id, s.name from public.showcase s join public.school z on z.id = s.school_id
        where z.enabled and private.evaluations_close(s.id) <= now() and private.evaluations_close(s.id) > now() - interval '14 days'
          and exists (select 1 from public.performance_evaluation e join public.showcase_performer p on p.id = e.performer_id
                      join public.showcase_slot sl on sl.id = p.slot_id where sl.showcase_id = s.id)
    loop
        insert into public.notification (person_id, school_id, kind, vars)
        select distinct coalesce(g.guardian_id, p.student_id), sc.school_id, 'performance_results',
               jsonb_build_object('showcase_id', sc.id, 'showcase', sc.name, 'student_id', p.student_id)
        from public.showcase_performer p join public.showcase_slot sl on sl.id = p.slot_id and sl.showcase_id = sc.id
        left join public.guardian_link g on g.student_id = p.student_id and g.school_id = sc.school_id
        where not exists (select 1 from public.notification n where n.kind = 'performance_results'
                          and n.vars ->> 'showcase_id' = sc.id::text and n.vars ->> 'student_id' = p.student_id::text);
    end loop;
end $$;

select cron.schedule('lyra-performance-results', '40 6 * * *', $$select private.notify_performance_results()$$);

revoke execute on function private.no_classes(uuid, date), private.session_day(uuid), private.refuse_no_class_attendance(),
    private.default_criteria(uuid), private.school_criteria(), private.performer_evaluators(uuid), private.evaluation_open(uuid),
    private.evaluations_close(uuid), private.notify_performance_results() from public, anon, authenticated;
revoke execute on function public.save_evaluation_criteria(uuid, jsonb), public.to_evaluate(uuid), public.evaluate_performance(uuid, jsonb, text),
    public.hide_feedback(uuid, boolean), public.performance_ranking(uuid), public.my_performance_results(uuid, uuid) from public, anon;
grant execute on function public.save_evaluation_criteria(uuid, jsonb), public.to_evaluate(uuid), public.evaluate_performance(uuid, jsonb, text),
    public.hide_feedback(uuid, boolean), public.performance_ranking(uuid), public.my_performance_results(uuid, uuid) to authenticated;
