-- Students rate their teachers: only those they came to 80% of their classes with in a month, once
-- per función, while the week after it lasts; the results (averages, never who) show afterwards to the
-- teacher and the directors, and are deleted a week later.
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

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
-- Eleven scores: the first five as given, the six added later all the same as the first.
create function pg_temp.sc(a int, b int, c int, d int, e int) returns jsonb language sql as $$
    select jsonb_build_object('attendance', a, 'punctuality', b, 'explanations', c, 'attention', d, 'listening', e,
                              'respect', a, 'safety', a, 'corrections', a, 'progress', a, 'atmosphere', a, 'difficulty', a) $$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Mexico_City')::date $$;

insert into school (id, name) values ('00000000-0000-0000-0000-0000000005c1', 'Reviews A');
insert into ids values ('A', '00000000-0000-0000-0000-0000000005c1');
insert into ids values ('u_dir', pg_temp.login('dir@rev.mx')), ('u_t', pg_temp.login('t@rev.mx')), ('u_u', pg_temp.login('u@rev.mx')),
    ('u_good', pg_temp.login('good@rev.mx')), ('u_poor', pg_temp.login('poor@rev.mx')), ('u_pk', pg_temp.login('pk@rev.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'rev-terms.pdf');
insert into membership (school_id, person_id, role, status, payment_day) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_t'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_u'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_good'), 'student', 'active', 15),
    (pg_temp.id('A'), pg_temp.id('p_poor'), 'student', 'active', 15),
    (pg_temp.id('A'), pg_temp.id('p_pk'), 'student', 'active', 15);

-- History the app could never write today (back-dated enrollments and attendance): set up with the
-- triggers off, as a restore would.
set local session_replication_role = replica;
-- Last month: T's class met five times; "good" came to four (80%), "poor" to three (60%).
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-0000000005a1', pg_temp.id('A'), 'Sala');
insert into class (id, school_id, name, teacher_id, monthly_sessions) values ('00000000-0000-0000-0000-0000000005b1', pg_temp.id('A'), 'Telas', pg_temp.id('p_t'), 8);
insert into enrollment (school_id, student_id, class_id, how, starts_on)
select pg_temp.id('A'), p, '00000000-0000-0000-0000-0000000005b1', 'monthly', pg_temp.today() - 120 from unnest(array[pg_temp.id('p_good'), pg_temp.id('p_poor')]) p;
insert into session (id, school_id, class_id, room_id, starts_at, ends_at, teacher_id)
select ('00000000-0000-0000-0000-0000000005e' || n)::uuid, pg_temp.id('A'), '00000000-0000-0000-0000-0000000005b1', '00000000-0000-0000-0000-0000000005a1',
       ((date_trunc('month', pg_temp.today() - 1) - interval '1 month')::date + (n * 5) + time '18:00') at time zone 'America/Mexico_City',
       ((date_trunc('month', pg_temp.today() - 1) - interval '1 month')::date + (n * 5) + time '19:00') at time zone 'America/Mexico_City', pg_temp.id('p_t')
from generate_series(1, 5) n;
insert into attendance (school_id, session_id, person_id, method)
select pg_temp.id('A'), ('00000000-0000-0000-0000-0000000005e' || n)::uuid, pg_temp.id('p_good'), 'teacher' from generate_series(1, 4) n;
insert into attendance (school_id, session_id, person_id, method)
select pg_temp.id('A'), ('00000000-0000-0000-0000-0000000005e' || n)::uuid, pg_temp.id('p_poor'), 'teacher' from generate_series(1, 3) n;

-- "pk" has a package (one a week) covering U's class only, and came to every one of its sessions last
-- month (enough for the package), plus once to T's class, which the package doesn't cover.
insert into class (id, school_id, name, teacher_id) values ('00000000-0000-0000-0000-0000000005b2', pg_temp.id('A'), 'Aro', pg_temp.id('p_u'));
insert into package_offer (id, school_id, name, per_week) values ('00000000-0000-0000-0000-0000000005d1', pg_temp.id('A'), 'Uno', 1);
insert into package_offer_class values ('00000000-0000-0000-0000-0000000005d1', '00000000-0000-0000-0000-0000000005b2');
insert into student_package (school_id, student_id, offer_id, per_week, starts_on)
values (pg_temp.id('A'), pg_temp.id('p_pk'), '00000000-0000-0000-0000-0000000005d1', 1, pg_temp.today() - 120);
insert into session (id, school_id, class_id, room_id, starts_at, ends_at, teacher_id)
select ('00000000-0000-0000-0000-0000000006e' || n)::uuid, pg_temp.id('A'), '00000000-0000-0000-0000-0000000005b2', '00000000-0000-0000-0000-0000000005a1',
       ((date_trunc('month', pg_temp.today() - 1) - interval '1 month')::date + (n * 5) + time '10:00') at time zone 'America/Mexico_City',
       ((date_trunc('month', pg_temp.today() - 1) - interval '1 month')::date + (n * 5) + time '11:00') at time zone 'America/Mexico_City', pg_temp.id('p_u')
from generate_series(1, 5) n;
insert into attendance (school_id, session_id, person_id, method)
select pg_temp.id('A'), ('00000000-0000-0000-0000-0000000006e' || n)::uuid, pg_temp.id('p_pk'), 'teacher' from generate_series(1, 5) n;
insert into attendance (school_id, session_id, person_id, method) values (pg_temp.id('A'), '00000000-0000-0000-0000-0000000005e1', pg_temp.id('p_pk'), 'teacher');
set local session_replication_role = origin;

-- A función that started yesterday: ratings are open.
insert into showcase (id, school_id, name) values ('00000000-0000-0000-0000-0000000005f1', pg_temp.id('A'), 'Función');
insert into ids values ('show', '00000000-0000-0000-0000-0000000005f1');
insert into showcase_slot (showcase_id, school_id, starts_at, ends_at, place)
values (pg_temp.id('show'), pg_temp.id('A'), now() - interval '1 day', now() - interval '1 day' + interval '1 hour', 'Teatro');

-- ---- Who may rate whom ----
select pg_temp.act_as(pg_temp.id('u_good'));
select is((select array_agg(teacher_id) from public.reviewable(pg_temp.id('show'), pg_temp.id('p_good'))), array[pg_temp.id('p_t')],
    'a student who came to 80% of a teacher''s classes in a month may rate them');
select throws_ok($$ select public.reviewable(pg_temp.id('show'), pg_temp.id('p_poor')) $$, '42501', null, 'only for themselves');
select throws_ok($$ select public.rate_teacher(pg_temp.id('show'), pg_temp.id('p_good'), pg_temp.id('p_u'), pg_temp.sc(5, 5, 5, 5, 5)) $$,
    '22023', null, 'not a teacher they didn''t take classes with');
select throws_ok($$ select public.rate_teacher(pg_temp.id('show'), pg_temp.id('p_good'), pg_temp.id('p_t'), pg_temp.sc(11, 5, 5, 5, 5)) $$,
    '22023', null, 'scores go from 1 to 10');
select lives_ok($$ select public.rate_teacher(pg_temp.id('show'), pg_temp.id('p_good'), pg_temp.id('p_t'), pg_temp.sc(5, 4, 5, 3, 4)) $$, 'they rate the teacher');
select throws_ok($$ select public.rate_teacher(pg_temp.id('show'), pg_temp.id('p_good'), pg_temp.id('p_t'), pg_temp.sc(1, 1, 1, 1, 1)) $$,
    '23505', null, 'once per función');
select is((select reviewed from public.reviewable(pg_temp.id('show'), pg_temp.id('p_good'))), true, 'and see it''s done');
select pg_temp.act_as(pg_temp.id('u_pk'));
select is((select array_agg(teacher_id) from public.reviewable(pg_temp.id('show'), pg_temp.id('p_pk'))), array[pg_temp.id('p_u')],
    'a package holder rates the teachers of the package''s classes, not one they came to once outside it');
select pg_temp.act_as(pg_temp.id('u_poor'));
select is((select count(*)::int from public.reviewable(pg_temp.id('show'), pg_temp.id('p_poor'))), 0, 'a student under 80% has nobody to rate');
select throws_ok($$ select public.rate_teacher(pg_temp.id('show'), pg_temp.id('p_poor'), pg_temp.id('p_t'), pg_temp.sc(5, 5, 5, 5, 5)) $$,
    '22023', null, 'and can''t rate');
select is((select count(*)::int from teacher_review), 0, 'nor read anyone else''s ratings');

-- ---- Results: only after the week, averages only ----
select pg_temp.act_as(pg_temp.id('u_t'));
select is((select count(*)::int from teacher_review), 0, 'the teacher never reads the ratings themselves');
select is((select count(*)::int from public.teacher_review_results(pg_temp.id('show'))), 0, 'and sees no results while ratings are open');
select pg_temp.act_as(null);
update showcase_slot set starts_at = now() - interval '9 days', ends_at = now() - interval '9 days' + interval '1 hour' where showcase_id = pg_temp.id('show');
select pg_temp.act_as(pg_temp.id('u_good'));
select is((select count(*)::int from public.reviewable(pg_temp.id('show'), pg_temp.id('p_good'))), 0, 'after the week, ratings are closed');
select pg_temp.act_as(pg_temp.id('u_t'));
select is((select (answers, attendance, attention) from public.teacher_review_results(pg_temp.id('show'))), (1, 5.0::numeric, 3.0::numeric),
    'then the teacher sees their averages and how many answered');
select pg_temp.act_as(pg_temp.id('u_u'));
select is((select count(*)::int from public.teacher_review_results(pg_temp.id('show'))), 0, 'another teacher doesn''t see them');
select pg_temp.act_as(pg_temp.id('u_dir'));
select is((select count(*)::int from public.teacher_review_results(pg_temp.id('show'))), 1, 'the directors see every teacher''s');
select pg_temp.act_as(pg_temp.id('u_good'));
select throws_ok($$ select public.teacher_review_results(pg_temp.id('show')) $$, '42501', null, 'a student doesn''t see results');
select pg_temp.act_as(null);
select private.notify_review_results();
select is((select array_agg(person_id order by person_id) from notification where kind = 'reviews_ready'),
    (select array_agg(p order by p) from unnest(array[pg_temp.id('p_t'), pg_temp.id('p_dir')]) p),
    'the rated teacher and the directors are told the results are ready');
select private.notify_review_results();
select is((select count(*)::int from notification where kind = 'reviews_ready'), 2, 'once');

-- ---- Deleted a week after the results show ----
select pg_temp.act_as(null);
select private.forget_teacher_reviews();
select is((select count(*)::int from teacher_review), 1, 'kept while the results show');
update showcase_slot set starts_at = now() - interval '16 days', ends_at = now() - interval '16 days' + interval '1 hour' where showcase_id = pg_temp.id('show');
select private.forget_teacher_reviews();
select is((select count(*)::int from teacher_review), 0, 'deleted a week later');

-- A función still ahead isn't open for rating yet: it opens the day after its last bloque.
update showcase_slot set starts_at = now() + interval '1 day', ends_at = now() + interval '1 day' + interval '1 hour' where showcase_id = pg_temp.id('show');
select pg_temp.act_as(pg_temp.id('u_good'));
select is((select count(*)::int from public.reviewable(pg_temp.id('show'), pg_temp.id('p_good'))), 0, 'rating opens only after the función');

select * from finish();
rollback;
