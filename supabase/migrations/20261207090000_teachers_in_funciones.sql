-- Teachers take part in funciones (owner, 2026-12-03):
-- 1. Students rate one more thing about a teacher: whether the exercises are at their level.
-- 2. "Posture and alignment" leaves the default solo criteria (archived where a school has it;
--    past evaluations keep it).
-- 3. An evaluator's feedback for the student is at most 160 characters.
-- 4. A student's level at a school (beginner, intermediate, advanced), set by their teachers or a
--    director, shown to the staff (on the evaluation form among others).
-- 5. Teachers set line-ups too, for their own students (the ones they teach or who came to their
--    sessions in the 90 days before the bloque), so the directors don't carry it alone.
-- 6. A director tells the teachers a función is ready for them to add their students.
-- 7. Teachers buy tickets in the app, paid like a student's (a screenshot a director confirms).

-- ---- 1. One more thing to rate a teacher on ----

alter table teacher_review add column difficulty smallint check (difficulty between 1 and 10);

/** A student (or guardian) rates a teacher, once, while the window is open: eleven things, 1 to 10. */
create or replace function public.rate_teacher(showcase uuid, student uuid, teacher uuid, scores jsonb) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    dates record;
    keys text[] := array['attendance', 'punctuality', 'explanations', 'attention', 'listening', 'respect', 'safety', 'corrections', 'progress',
                         'atmosphere', 'difficulty'];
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
                                       respect, safety, corrections, progress, atmosphere, difficulty)
    values (sc.school_id, sc.id, teacher, student, (scores ->> 'attendance')::smallint, (scores ->> 'punctuality')::smallint,
            (scores ->> 'explanations')::smallint, (scores ->> 'attention')::smallint, (scores ->> 'listening')::smallint,
            (scores ->> 'respect')::smallint, (scores ->> 'safety')::smallint, (scores ->> 'corrections')::smallint,
            (scores ->> 'progress')::smallint, (scores ->> 'atmosphere')::smallint, (scores ->> 'difficulty')::smallint);
exception when unique_violation then
    raise exception 'This teacher was already rated for this función' using errcode = '23505';
end $$;

drop function public.teacher_review_results(uuid);

/** The results with the new question too (averages, never who; earlier ratings don't have it). */
create or replace function public.teacher_review_results(showcase uuid) returns table (
    teacher_id uuid, answers integer, attendance numeric, punctuality numeric, explanations numeric, attention numeric, listening numeric,
    respect numeric, safety numeric, corrections numeric, progress numeric, atmosphere numeric, difficulty numeric)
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
               round(avg(r.corrections), 1), round(avg(r.progress), 1), round(avg(r.atmosphere), 1), round(avg(r.difficulty), 1)
        from public.teacher_review r
        where r.showcase_id = sc.id and (director or r.teacher_id = private.me())
        group by r.teacher_id;
end $$;

-- ---- 2. "Posture and alignment" leaves the defaults ----

create or replace function private.default_criteria(school uuid) returns void
    language sql security definer set search_path = '' as $$
    insert into public.evaluation_criterion (school_id, key, position)
    select default_criteria.school, k, p
    from unnest(array['technique', 'expression', 'musicality', 'precision', 'presence',
                      'strength', 'flexibility', 'safety', 'memory', 'costume']) with ordinality as d(k, p)
    on conflict (school_id, key) do nothing
$$;

-- Archived, as a director's removal would: evaluations already made keep their scores for it.
update evaluation_criterion set archived_at = now() where key = 'posture' and archived_at is null;

-- ---- 3. Feedback for the student: 160 characters ----

-- Not checked against what's already written; every new or changed feedback is.
alter table performance_evaluation add constraint performance_evaluation_feedback_short check (length(feedback) <= 160) not valid;

/** An evaluator scores a solo (every current criterion, 1 to 10) and may leave feedback (160 characters); it can change until it closes. */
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
    if length(btrim(coalesce(feedback, ''))) > 160 then
        raise exception 'The feedback is up to 160 characters' using errcode = '22023';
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

-- ---- 4. A student's level ----

alter table membership add column level text check (level in ('beginner', 'intermediate', 'advanced'));
alter table membership add constraint membership_level_students check (role = 'student' or level is null);

/**
 * Whether a student is the signed-in teacher's: in one of their classes now, or at a session they gave
 * (or covered) in the 90 days before `until` (the solo's bloque; now, for their level).
 */
create or replace function private.my_student(school uuid, student uuid, until timestamptz default now()) returns boolean
    language sql stable security definer set search_path = '' as $$
    select private.is_member(school, '{teacher}') and (
        private.teaches_student(school, student)
        or exists (select 1 from public.attendance a join public.session x on x.id = a.session_id
                   where a.school_id = school and a.person_id = student and a.kind = 'student' and x.status = 'scheduled'
                     and private.me() = coalesce(x.substitute_id, x.teacher_id)
                     and x.starts_at >= until - interval '90 days' and x.starts_at < until))
$$;

/** Sets (or clears) a student's level at a school: their teachers, or a director. */
create or replace function public.set_student_level(requested_school uuid, student uuid, level text) returns void
    language plpgsql security definer set search_path = '' as $$
begin
    if not (private.is_director(requested_school) or private.my_student(requested_school, student)) then
        raise exception 'Only the student''s teachers or a director set their level' using errcode = '42501';
    end if;
    if level is not null and level not in ('beginner', 'intermediate', 'advanced') then
        raise exception 'Beginner, intermediate or advanced' using errcode = '22023';
    end if;
    update public.membership set level = set_student_level.level
    where school_id = requested_school and person_id = student and role = 'student' and status <> 'inactive';
    if not found then
        raise exception 'Not a student of this school' using errcode = '22023';
    end if;
end $$;

-- ---- 5. Teachers set line-ups for their own students ----

/**
 * Who performs in a block, in order: [{id?, student_id, piece?, evaluator_ids?}], each row a solo.
 * Directors change any; a teacher adds, changes and removes only their own students' solos (the other
 * rows come back as they were, in any order). Otherwise as before: active students only, those told
 * once, and a student with no classes in the 90 days before needs who evaluates them picked.
 */
create or replace function public.save_showcase_performers(slot uuid, performers jsonb) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
    director boolean;
    item jsonb;
    rank_no integer := 0;
    student uuid;
    performer uuid;
    was public.showcase_performer;
    picked uuid[];
    listed uuid[] := '{}';
    before uuid[];
begin
    select * into s from public.showcase_slot where id = slot;
    director := s.id is not null and private.is_director(s.school_id);
    if s.id is null or not (director or private.is_member(s.school_id, '{teacher}')) then
        raise exception 'Only the school''s directors and teachers set who performs' using errcode = '42501';
    end if;
    if s.starts_at <= now() then
        raise exception 'A slot that has started can''t change' using errcode = '22023';
    end if;
    if performers is null or jsonb_typeof(performers) <> 'array' or jsonb_array_length(performers) > 60 then
        raise exception 'A slot has up to 60 performers' using errcode = '22023';
    end if;
    -- Who was already in it: a student added again (another solo) isn't told twice.
    select coalesce(array_agg(student_id), '{}') into before from public.showcase_performer where slot_id = slot;

    for item in select * from jsonb_array_elements(performers) loop
        student := (item ->> 'student_id')::uuid;
        if not exists (select 1 from public.membership where school_id = s.school_id and person_id = student and role = 'student' and status = 'active') then
            raise exception 'Only the school''s active students perform' using errcode = '22023';
        end if;
        rank_no := rank_no + 1;
        picked := coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(item -> 'evaluator_ids', '[]'))), '{}');
        performer := coalesce((item ->> 'id')::uuid, gen_random_uuid());
        select * into was from public.showcase_performer where id = performer;
        if was.id is not null and was.slot_id <> slot then
            raise exception 'That solo belongs to another block' using errcode = '22023';
        end if;
        -- A teacher leaves other teachers' students' solos as they were.
        if not director and (was.id is null
                or (was.student_id, coalesce(was.piece, '')) is distinct from (student, coalesce(btrim(item ->> 'piece'), ''))
                or (select coalesce(array_agg(e.teacher_id order by e.teacher_id), '{}') from public.showcase_evaluator e where e.performer_id = was.id)
                   is distinct from (select coalesce(array_agg(t order by t), '{}') from unnest(picked) t))
           and not (private.my_student(s.school_id, student, s.starts_at) and (was.id is null or private.my_student(s.school_id, was.student_id, s.starts_at))) then
            raise exception 'A teacher changes only their own students'' solos' using errcode = '42501';
        end if;
        if exists (select 1 from unnest(picked) t where not exists (
                select 1 from public.membership m where m.school_id = s.school_id and m.person_id = t and m.role in ('teacher', 'director') and m.status = 'active')) then
            raise exception 'An evaluator must teach at the school' using errcode = '22023';
        end if;
        if cardinality(picked) = 0 and not exists (
                select 1 from public.attendance a join public.session x on x.id = a.session_id
                where a.school_id = s.school_id and a.person_id = student and a.kind = 'student'
                  and x.starts_at >= s.starts_at - interval '90 days' and x.starts_at < s.starts_at) then
            raise exception 'A student with no classes yet needs who evaluates them' using errcode = '22023';
        end if;
        if was.id is not null then
            update public.showcase_performer set student_id = student, piece = nullif(btrim(item ->> 'piece'), ''), position = rank_no where id = performer;
        else
            insert into public.showcase_performer (id, slot_id, school_id, student_id, piece, position)
            values (performer, slot, s.school_id, student, nullif(btrim(item ->> 'piece'), ''), rank_no);
            if not (student = any (before)) then
                perform private.notify_student(s.school_id, student, 'showcase_performer',
                    jsonb_build_object('showcase_id', s.showcase_id, 'slot_id', s.id, 'starts_at', s.starts_at));
                before := before || student;
            end if;
        end if;
        listed := listed || performer;
        delete from public.showcase_evaluator where performer_id = performer and not (teacher_id = any (picked));
        insert into public.showcase_evaluator (performer_id, teacher_id) select performer, t from unnest(picked) t on conflict do nothing;
    end loop;
    if not director and exists (select 1 from public.showcase_performer p where p.slot_id = slot and not (p.id = any (listed))
                                and not private.my_student(s.school_id, p.student_id, s.starts_at)) then
        raise exception 'A teacher changes only their own students'' solos' using errcode = '42501';
    end if;
    delete from public.showcase_performer where slot_id = slot and not (id = any (listed));
end $$;

/** Moves a solo to another block of the same function (neither started): a director's, or a teacher's own student's. */
create or replace function public.move_showcase_performer(performer uuid, to_slot uuid, piece text default null, evaluator_ids uuid[] default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    p public.showcase_performer;
    from_block public.showcase_slot;
    to_block public.showcase_slot;
begin
    select * into p from public.showcase_performer where id = performer;
    select * into from_block from public.showcase_slot where id = p.slot_id;
    select * into to_block from public.showcase_slot where id = to_slot;
    if p.id is null or to_block.id is null
       or not (private.is_director(p.school_id) or (private.my_student(p.school_id, p.student_id, from_block.starts_at)
                                                    and private.my_student(p.school_id, p.student_id, to_block.starts_at))) then
        raise exception 'Only the school''s directors, or the student''s teachers, move who performs' using errcode = '42501';
    end if;
    if to_block.showcase_id <> from_block.showcase_id then
        raise exception 'A solo moves only within its function' using errcode = '22023';
    end if;
    if from_block.starts_at <= now() or to_block.starts_at <= now() then
        raise exception 'A block that has started can''t change' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(coalesce(evaluator_ids, '{}')) t where not exists (
            select 1 from public.membership m where m.school_id = p.school_id and m.person_id = t and m.role in ('teacher', 'director') and m.status = 'active')) then
        raise exception 'An evaluator must teach at the school' using errcode = '22023';
    end if;
    update public.showcase_performer
    set slot_id = to_block.id, position = coalesce((select max(position) from public.showcase_performer where slot_id = to_block.id), 0) + 1,
        piece = coalesce(nullif(btrim(move_showcase_performer.piece), ''), public.showcase_performer.piece)
    where id = p.id;
    if evaluator_ids is not null then
        delete from public.showcase_evaluator where performer_id = p.id and not (teacher_id = any (evaluator_ids));
        insert into public.showcase_evaluator (performer_id, teacher_id) select p.id, t from unnest(evaluator_ids) t on conflict do nothing;
    end if;
end $$;

/** Takes a student out of a whole function (its blocks that haven't started): a director, or one of the student's teachers. */
create or replace function public.remove_showcase_student(showcase_id uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = showcase_id;
    if sc.id is null or not (private.is_director(sc.school_id) or private.my_student(sc.school_id, student)) then
        raise exception 'Only the school''s directors, or the student''s teachers, change who performs' using errcode = '42501';
    end if;
    delete from public.showcase_performer p using public.showcase_slot s
    where s.id = p.slot_id and s.showcase_id = sc.id and p.student_id = student and s.starts_at > now();
end $$;

-- ---- 6. Telling the teachers a función is ready ----

/** When a director last told the teachers (the función's steps show it done). */
alter table showcase add column teachers_notified_at timestamptz;

/** A director tells every active teacher, in the app, that they can add their students to the función's bloques. Returns how many. */
create or replace function public.notify_showcase_teachers(showcase_id uuid) returns integer
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    made integer;
begin
    select * into sc from public.showcase where id = showcase_id;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only the school''s directors tell the teachers' using errcode = '42501';
    end if;
    if not exists (select 1 from public.showcase_slot where public.showcase_slot.showcase_id = sc.id and starts_at > now()) then
        raise exception 'Only a función with bloques ahead' using errcode = '22023';
    end if;
    insert into public.notification (person_id, school_id, kind, vars)
    select m.person_id, sc.school_id, 'showcase_lineups', jsonb_build_object('showcase_id', sc.id)
    from public.membership m
    where m.school_id = sc.school_id and m.role = 'teacher' and m.status = 'active' and m.person_id <> private.me();
    get diagnostics made = row_count;
    update public.showcase set teachers_notified_at = now() where id = sc.id;
    return made;
end $$;

-- ---- 7. Teachers buy tickets ----

/** Who can buy in the app under a name: the student (or their guardian), or a teacher under their own. */
create or replace function private.ticket_buyer(school uuid, buyer uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
    select private.acts_for(school, buyer) or (buyer = private.me() and private.is_member(school, '{teacher}'))
$$;

create or replace function public.buy_tickets(slot uuid, student uuid, quantity integer) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot := private.selling_slot(slot);
    saved uuid;
begin
    if not private.ticket_buyer(s.school_id, student) then
        raise exception 'Only the student (or their guardian), or a teacher for themselves, buys under a name' using errcode = '42501';
    end if;
    if quantity is null or quantity not between 1 and 20 then
        raise exception 'Between 1 and 20 tickets' using errcode = '22023';
    end if;
    insert into public.ticket_order (school_id, showcase_id, slot_id, student_id, quantity, unit_price, channel, created_by)
    values (s.school_id, s.showcase_id, s.id, student, quantity, private.ticket_price_today(s.showcase_id), 'app', private.me())
    returning id into saved;
    return saved;
end $$;

-- A teacher's purchase and its tickets are theirs to read, like a student's.
drop policy "directors and the buyer read purchases" on ticket_order;
create policy "directors and the buyer read purchases" on ticket_order for select to authenticated
    using (private.is_director(school_id) or (student_id is not null and (private.acts_for(school_id, student_id) or student_id = private.me())));
drop policy "directors and the buyer read tickets" on ticket;
create policy "directors and the buyer read tickets" on ticket for select to authenticated
    using (private.is_director(school_id)
        or exists (select 1 from ticket_order o where o.id = order_id and o.student_id is not null
                   and (private.acts_for(o.school_id, o.student_id) or o.student_id = private.me())));

-- Their screenshot: sent by them, for their own purchase, read by them and the directors.
drop policy "the student uploads" on payment_proof;
create policy "the student uploads" on payment_proof for insert to authenticated
    with check (private.acts_for(school_id, student_id) or (covers::text = 'tickets' and student_id = private.me()));

create or replace function private.can_read_proof(p public.payment_proof) returns boolean
    language sql stable security definer set search_path = '' as $$
    select private.is_director(p.school_id)
        or private.acts_for(p.school_id, p.student_id)
        or (p.covers::text = 'tickets' and p.student_id = private.me())
        or (private.is_member(p.school_id, '{teacher}') and (
            exists (select 1 from public.session s where s.id = p.session_id and private.me() in (s.teacher_id, s.substitute_id))
            or exists (select 1 from public.enrollment e join public.class c on c.id = e.class_id
                       where e.id = p.enrollment_id and c.teacher_id = private.me())
            or exists (select 1 from public.student_package sp join public.package_offer_class oc on oc.offer_id = sp.offer_id
                       join public.class c on c.id = oc.class_id where sp.id = p.package_id and c.teacher_id = private.me())))
$$;

create or replace function private.ticket_proof_saved() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    o public.ticket_order;
begin
    if not private.ticket_buyer(new.school_id, new.student_id) then
        raise exception 'Only the buyer uploads their screenshots' using errcode = '42501';
    end if;
    select * into o from public.ticket_order where id = new.ticket_order_id;
    if o.id is null or o.student_id <> new.student_id or o.school_id <> new.school_id or o.state <> 'pending' then
        raise exception 'The screenshot is for a purchase of the buyer''s still to pay' using errcode = '23514';
    end if;
    if new.method in ('totalpass', 'wellhub') then
        raise exception 'Tickets are paid by card, transfer or cash' using errcode = '23514';
    end if;
    if new.file_path <> format('%s/proofs/%s/%s.jpg', new.school_id, new.student_id, new.id) then
        raise exception 'The file path is set by its ids' using errcode = '23514';
    end if;
    new.expected := o.total;
    new.state := 'uploaded';
    new.reason := null;
    new.decided_by := null;
    new.decided_at := null;
    new.created_by := private.me();
    new.created_at := now();
    return new;
end $$;

/** Confirming a ticket screenshot issues the tickets, and the buyer is told: a student (or guardian) as always, a teacher directly. */
create or replace function private.ticket_proof_decided() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if new.state = 'confirmed' and new.ticket_order_id is not null then
        perform private.issue_tickets(new.ticket_order_id);
        if exists (select 1 from public.membership m where m.school_id = new.school_id and m.person_id = new.student_id and m.role = 'student') then
            perform private.notify_student(new.school_id, new.student_id, 'tickets_ready', jsonb_build_object('order_id', new.ticket_order_id), true);
        else
            perform private.notify(new.student_id, new.school_id, 'tickets_ready', jsonb_build_object('order_id', new.ticket_order_id), true);
        end if;
    end if;
    return new;
end $$;

-- ---- Privileges ----

revoke execute on function private.my_student(uuid, uuid, timestamptz), private.ticket_buyer(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.rate_teacher(uuid, uuid, uuid, jsonb), public.teacher_review_results(uuid), public.set_student_level(uuid, uuid, text),
    public.notify_showcase_teachers(uuid) from public, anon;
grant execute on function public.rate_teacher(uuid, uuid, uuid, jsonb), public.teacher_review_results(uuid), public.set_student_level(uuid, uuid, text),
    public.notify_showcase_teachers(uuid) to authenticated;
