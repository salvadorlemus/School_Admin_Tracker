-- Evaluating performances (rule 28): the school's criteria (five defaults), scored 1 to 10 by a solo's
-- evaluators from when its bloque starts until a week after; then the ranking for everyone at the
-- school, and each student's own scores and feedback (unless a director hid it). And days without
-- classes, where nobody records attendance.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

create or replace function pg_temp.login(email text) returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
    insert into auth.users (id, email, aud, role) values (uid, email, 'authenticated', 'authenticated');
    return uid;
end $$;

create or replace function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
    if uid is null then
        reset role;
        perform set_config('request.jwt.claims', '', true);
    else
        perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
        set local role authenticated;
    end if;
end $$;

create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated;
create function pg_temp.id(key text) returns uuid language sql as $$ select id from ids where name = key $$;

insert into school (id, name) values ('00000000-0000-0000-0000-0000000007c1', 'Evaluations A');
insert into ids values ('A', '00000000-0000-0000-0000-0000000007c1');
insert into ids values ('u_dir', pg_temp.login('dir@ev.mx')), ('u_t', pg_temp.login('t@ev.mx')), ('u_u', pg_temp.login('u@ev.mx')),
    ('u_s1', pg_temp.login('s1@ev.mx')), ('u_s2', pg_temp.login('s2@ev.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'ev-terms.pdf');
insert into membership (school_id, person_id, role, status, payment_day) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_t'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_u'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_s1'), 'student', 'active', 15),
    (pg_temp.id('A'), pg_temp.id('p_s2'), 'student', 'active', 15);

-- History: T gave a session ten days ago that s1 and s2 came to.
set local session_replication_role = replica;
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-0000000007a1', pg_temp.id('A'), 'Sala');
insert into class (id, school_id, name, teacher_id) values ('00000000-0000-0000-0000-0000000007b1', pg_temp.id('A'), 'Telas', pg_temp.id('p_t'));
insert into session (id, school_id, class_id, room_id, starts_at, ends_at, teacher_id) values
    ('00000000-0000-0000-0000-0000000007e1', pg_temp.id('A'), '00000000-0000-0000-0000-0000000007b1', '00000000-0000-0000-0000-0000000007a1',
     now() - interval '10 days', now() - interval '10 days' + interval '1 hour', pg_temp.id('p_t')),
    ('00000000-0000-0000-0000-0000000007e2', pg_temp.id('A'), '00000000-0000-0000-0000-0000000007b1', '00000000-0000-0000-0000-0000000007a1',
     now() + interval '2 days', now() + interval '2 days' + interval '1 hour', pg_temp.id('p_t'));
insert into attendance (school_id, session_id, person_id, method)
select pg_temp.id('A'), '00000000-0000-0000-0000-0000000007e1', p, 'teacher' from unnest(array[pg_temp.id('p_s1'), pg_temp.id('p_s2')]) p;
set local session_replication_role = origin;

-- A función whose bloque started an hour ago: its solos are open for evaluation.
insert into showcase (id, school_id, name) values ('00000000-0000-0000-0000-0000000007f1', pg_temp.id('A'), 'Función');
insert into ids values ('show', '00000000-0000-0000-0000-0000000007f1');
insert into showcase_slot (id, showcase_id, school_id, starts_at, ends_at, place)
values ('00000000-0000-0000-0000-0000000007d1', pg_temp.id('show'), pg_temp.id('A'), now() - interval '1 hour', now(), 'Teatro');
insert into showcase_performer (id, slot_id, school_id, student_id, piece) values
    ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-0000000007d1', pg_temp.id('A'), pg_temp.id('p_s1'), 'Telas'),
    ('00000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-0000000007d1', pg_temp.id('A'), pg_temp.id('p_s2'), 'Aro');
insert into ids values ('solo1', '00000000-0000-0000-0000-000000000701'), ('solo2', '00000000-0000-0000-0000-000000000702');

-- ---- Criteria ----
select is((select count(*)::int from evaluation_criterion where school_id = pg_temp.id('A') and archived_at is null), 10, 'a school starts with the ten default criteria (posture and alignment left them)');
select pg_temp.act_as(pg_temp.id('u_t'));
select throws_ok($$ select public.save_evaluation_criteria(pg_temp.id('A'), '[{"name": "Vestuario"}]') $$, '42501', null, 'only a director sets them');
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.save_evaluation_criteria(pg_temp.id('A'), (
    select jsonb_agg(jsonb_build_object('id', id) order by position) || '[{"name": "Vestuario"}]'::jsonb
    from evaluation_criterion where school_id = pg_temp.id('A') and key in ('technique', 'expression')));
select is((select array_agg(coalesce(key, name) order by position) from evaluation_criterion where school_id = pg_temp.id('A') and archived_at is null),
    array['technique', 'expression', 'Vestuario'], 'the director keeps two defaults and adds their own; the rest are archived');

-- ---- Scoring ----
create function pg_temp.scores(value integer) returns jsonb language sql as $$
    select jsonb_object_agg(id::text, value) from evaluation_criterion where school_id = pg_temp.id('A') and archived_at is null $$;
select pg_temp.act_as(pg_temp.id('u_t'));
select is((select count(*)::int from public.to_evaluate(pg_temp.id('show'))), 2, 'the teacher who taught them evaluates both solos');
select pg_temp.act_as(pg_temp.id('u_u'));
select throws_ok($$ select public.evaluate_performance(pg_temp.id('solo1'), pg_temp.scores(8)) $$, '42501', null, 'not a teacher who didn''t teach them');
select pg_temp.act_as(pg_temp.id('u_t'));
select throws_ok($$ select public.evaluate_performance(pg_temp.id('solo1'), pg_temp.scores(8) - (select id::text from evaluation_criterion where name = 'Vestuario')) $$,
    '22023', null, 'every criterion is scored');
select throws_ok($$ select public.evaluate_performance(pg_temp.id('solo1'), pg_temp.scores(11)) $$, '22023', null, 'from 1 to 10');
select lives_ok($$ select public.evaluate_performance(pg_temp.id('solo1'), pg_temp.scores(7), 'Buen trabajo en las subidas') $$, 'the teacher scores a solo with feedback');
select lives_ok($$ select public.evaluate_performance(pg_temp.id('solo1'), pg_temp.scores(9), 'Muy buen trabajo en las subidas') $$, 'and can change it while it''s open');
select public.evaluate_performance(pg_temp.id('solo2'), pg_temp.scores(6));
select pg_temp.act_as(pg_temp.id('u_s1'));
select is((select count(*)::int from performance_evaluation), 0, 'a student never reads the evaluations themselves');
select is((select count(*)::int from public.performance_ranking(pg_temp.id('show'))), 0, 'no ranking for students while evaluations are open');
select pg_temp.act_as(pg_temp.id('u_dir'));
select is((select count(*)::int from public.performance_ranking(pg_temp.id('show'))), 2, 'the directors see it as the scores come in, for the prizes on the last day');

-- ---- The day after the función: closed ----
select pg_temp.act_as(null);
update showcase_slot set starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' where id = '00000000-0000-0000-0000-0000000007d1';
select pg_temp.act_as(pg_temp.id('u_t'));
select throws_ok($$ select public.evaluate_performance(pg_temp.id('solo1'), pg_temp.scores(1)) $$, '22023', null, 'closed once the función''s last day is over');
select pg_temp.act_as(pg_temp.id('u_s2'));
select is((select array_agg(full_name || ':' || place order by place) from public.performance_ranking(pg_temp.id('show'))), array['u_s1:1', 'u_s2:2'],
    'then everyone at the school sees the ranking, per student');
select pg_temp.act_as(null);
update membership set level = 'beginner' where person_id = pg_temp.id('p_s2') and role = 'student';
select pg_temp.act_as(pg_temp.id('u_s2'));
select is((select array_agg(full_name || ':' || place || ':' || coalesce(level, '-') order by full_name) from public.performance_ranking(pg_temp.id('show'))),
    array['u_s1:1:-', 'u_s2:1:beginner'], 'placed within each level: bloques mix levels');
select pg_temp.act_as(pg_temp.id('u_s1'));
select is((select (count(*)::int, min(average), max(feedback[1])) from public.my_performance_results(pg_temp.id('show'), pg_temp.id('p_s1'))),
    (3, 9.0::numeric, 'Muy buen trabajo en las subidas'::text), 'the student reads their scores per criterion and the feedback, without who wrote it');
select throws_ok($$ select public.my_performance_results(pg_temp.id('show'), pg_temp.id('p_s2')) $$, '42501', null, 'never another student''s');
select pg_temp.act_as(pg_temp.id('u_t'));
select throws_ok($$ select public.hide_feedback((select id from performance_evaluation where performer_id = pg_temp.id('solo1')), true) $$,
    '42501', null, 'a teacher doesn''t hide feedback');
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.hide_feedback((select id from performance_evaluation where performer_id = pg_temp.id('solo1')), true);
select pg_temp.act_as(pg_temp.id('u_s1'));
select is((select max(feedback[1]) from public.my_performance_results(pg_temp.id('show'), pg_temp.id('p_s1'))), null, 'feedback a director hid doesn''t reach the student');
select pg_temp.act_as(null);
select private.notify_performance_results();
select private.notify_performance_results();
select is((select count(*)::int from notification where kind = 'performance_results' and person_id = pg_temp.id('p_s1')), 1, 'the student hears the results are ready, once');

-- ---- Days without classes ----
select ok(private.no_classes(pg_temp.id('A'), ((now() - interval '2 days') at time zone 'America/Mexico_City')::date), 'a función''s day has no classes');
insert into school_vacation (school_id, vacation_date, created_by)
values (pg_temp.id('A'), ((now() + interval '2 days') at time zone 'America/Mexico_City')::date, pg_temp.id('p_dir'));
select throws_ok($$ insert into attendance (school_id, session_id, person_id, method) values (pg_temp.id('A'), '00000000-0000-0000-0000-0000000007e2', pg_temp.id('p_s1'), 'teacher') $$,
    'P0001', null, 'nobody records attendance on a vacation day');

select * from finish();
rollback;
