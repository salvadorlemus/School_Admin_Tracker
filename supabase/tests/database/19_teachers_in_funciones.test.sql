-- Teachers in funciones: a teacher sets line-ups for their own students only, sets their students'
-- level, a director tells the teachers a función is ready, teachers buy tickets like a student, and an
-- evaluator's feedback is 160 characters at most.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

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
grant select, insert on ids to authenticated;
create function pg_temp.id(key text) returns uuid language sql as $$ select id from ids where name = key $$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Mexico_City')::date $$;

with s as (insert into school (name) values ('Teach A') returning id) insert into ids select 'A', id from s;
insert into ids values ('u_dir', pg_temp.login('dir@teach.mx')), ('u_mine', pg_temp.login('mine@teach.mx')),
    ('u_other', pg_temp.login('other@teach.mx')), ('u_student', pg_temp.login('student@teach.mx')), ('u_peer', pg_temp.login('peer@teach.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) select id, 'teach-terms.pdf' from school where id = pg_temp.id('A');
insert into membership (school_id, person_id, role, status, payment_day) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_mine'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_other'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15),
    (pg_temp.id('A'), pg_temp.id('p_peer'), 'student', 'active', 15);
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000a019', pg_temp.id('A'), 'Sala');
insert into class (id, school_id, name, teacher_id) values
    ('00000000-0000-0000-0000-00000000c019', pg_temp.id('A'), 'Telas', pg_temp.id('p_mine')),
    ('00000000-0000-0000-0000-00000000c119', pg_temp.id('A'), 'Aro', pg_temp.id('p_other'));
-- The student came to "mine"'s class a month ago; the peer to "other"'s.
insert into session (id, school_id, class_id, room_id, starts_at, ends_at, teacher_id) values
    ('00000000-0000-0000-0000-00000000e019', pg_temp.id('A'), '00000000-0000-0000-0000-00000000c019', '00000000-0000-0000-0000-00000000a019',
     now() - interval '30 days', now() - interval '30 days' + interval '1 hour', pg_temp.id('p_mine')),
    ('00000000-0000-0000-0000-00000000e119', pg_temp.id('A'), '00000000-0000-0000-0000-00000000c119', '00000000-0000-0000-0000-00000000a019',
     now() - interval '29 days', now() - interval '29 days' + interval '1 hour', pg_temp.id('p_other'));
insert into attendance (school_id, session_id, person_id, method) values
    (pg_temp.id('A'), '00000000-0000-0000-0000-00000000e019', pg_temp.id('p_student'), 'teacher'),
    (pg_temp.id('A'), '00000000-0000-0000-0000-00000000e119', pg_temp.id('p_peer'), 'teacher');

select pg_temp.act_as(pg_temp.id('u_dir'));
insert into ids select 'show', public.save_showcase(pg_temp.id('A'), null, 'Muestra',
    jsonb_build_array(jsonb_build_object('day', pg_temp.today() + 10, 'start', '17:00', 'end', '18:30', 'place', 'Teatro', 'seats', 100)));
insert into ids select 'slot', id from showcase_slot where showcase_id = pg_temp.id('show');
select pg_temp.act_as(null);
select is((select count(*)::int from notification where kind = 'showcase_new' and vars ->> 'showcase_id' = pg_temp.id('show')::text), 2,
    'every active student hears about the new función');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.save_showcase_performers(pg_temp.id('slot'), jsonb_build_array(jsonb_build_object('student_id', pg_temp.id('p_peer')))) $$,
    'a director puts the other teacher''s student in the bloque');
insert into ids select 'solo_peer', id from showcase_performer where slot_id = pg_temp.id('slot');

-- ---- A director tells the teachers ----
select pg_temp.act_as(pg_temp.id('u_mine'));
select throws_ok($$ select public.notify_showcase_teachers(pg_temp.id('show')) $$, '42501', null, 'a teacher can''t send it');
select pg_temp.act_as(pg_temp.id('u_dir'));
select is(public.notify_showcase_teachers(pg_temp.id('show')), 2, 'a director tells every active teacher');
select pg_temp.act_as(null);
select is((select count(*)::int from notification where kind = 'showcase_lineups' and vars ->> 'showcase_id' = pg_temp.id('show')::text), 2,
    'each gets an in-app notice about the función');
select isnt((select teachers_notified_at from showcase where id = pg_temp.id('show')), null, 'and the función keeps when they were told');

-- ---- Line-ups: a teacher's own students only ----
select pg_temp.act_as(pg_temp.id('u_mine'));
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot'), jsonb_build_array(
        jsonb_build_object('id', pg_temp.id('solo_peer'), 'student_id', pg_temp.id('p_peer')),
        jsonb_build_object('student_id', pg_temp.id('p_peer'), 'piece', 'Otra'))) $$,
    '42501', null, 'a teacher can''t add another teacher''s student');
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot'), jsonb_build_array(jsonb_build_object('student_id', pg_temp.id('p_student')))) $$,
    '42501', null, 'nor drop another teacher''s student''s solo');
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot'), jsonb_build_array(
        jsonb_build_object('id', pg_temp.id('solo_peer'), 'student_id', pg_temp.id('p_peer'), 'piece', 'Cambio'))) $$,
    '42501', null, 'nor change it');
select lives_ok($$ select public.save_showcase_performers(pg_temp.id('slot'), jsonb_build_array(
        jsonb_build_object('id', pg_temp.id('solo_peer'), 'student_id', pg_temp.id('p_peer')),
        jsonb_build_object('student_id', pg_temp.id('p_student'), 'piece', 'Telas'))) $$,
    'a teacher adds their own student, the others'' solos sent back as they were');
select is((select count(*)::int from showcase_performer where slot_id = pg_temp.id('slot')), 2, 'both solos are in the bloque');
insert into ids select 'solo_student', id from showcase_performer where slot_id = pg_temp.id('slot') and student_id = pg_temp.id('p_student');
select lives_ok($$ select public.save_showcase_performers(pg_temp.id('slot'), jsonb_build_array(
        jsonb_build_object('id', pg_temp.id('solo_student'), 'student_id', pg_temp.id('p_student'), 'piece', 'Telas dobles'),
        jsonb_build_object('id', pg_temp.id('solo_peer'), 'student_id', pg_temp.id('p_peer')))) $$,
    'and changes their act, reordering the bloque');
select is((select piece from showcase_performer where id = pg_temp.id('solo_student')), 'Telas dobles', 'the act changed');
select throws_ok($$ select public.remove_showcase_student(pg_temp.id('show'), pg_temp.id('p_peer')) $$, '42501', null,
    'a teacher can''t take another teacher''s student out of the función');
select lives_ok($$ select public.remove_showcase_student(pg_temp.id('show'), pg_temp.id('p_student')) $$, 'but takes out their own');
select is((select count(*)::int from showcase_performer where student_id = pg_temp.id('p_student')), 0, 'whose solos go');

-- ---- Levels ----
select throws_ok($$ select public.set_student_level(pg_temp.id('A'), pg_temp.id('p_peer'), 'advanced') $$, '42501', null,
    'a teacher can''t set the level of a student who isn''t theirs');
-- Recording someone by hand in their own session doesn't make them the teacher's.
select pg_temp.act_as(null);
insert into session (id, school_id, class_id, room_id, starts_at, ends_at, teacher_id) values
    ('00000000-0000-0000-0000-00000000e219', pg_temp.id('A'), '00000000-0000-0000-0000-00000000c019', '00000000-0000-0000-0000-00000000a019',
     now() - interval '30 minutes', now() + interval '30 minutes', pg_temp.id('p_mine'));
select pg_temp.act_as(pg_temp.id('u_mine'));
select public.add_attendance('00000000-0000-0000-0000-00000000e219', array[pg_temp.id('p_peer')]);
select throws_ok($$ select public.set_student_level(pg_temp.id('A'), pg_temp.id('p_peer'), 'advanced') $$, '42501', null,
    'attendance a teacher recorded by hand themselves doesn''t make the student theirs');
select lives_ok($$ select public.set_student_level(pg_temp.id('A'), pg_temp.id('p_student'), 'intermediate') $$, 'a teacher sets their student''s level');
select throws_ok($$ select public.set_student_level(pg_temp.id('A'), pg_temp.id('p_student'), 'expert') $$, '22023', null, 'one of the three levels');
select pg_temp.act_as(pg_temp.id('u_other'));
select is((select level from membership where person_id = pg_temp.id('p_student') and role = 'student'), 'intermediate', 'the school''s staff see it');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.set_student_level(pg_temp.id('A'), pg_temp.id('p_peer'), 'beginner') $$, 'a director sets any student''s level');

-- ---- Teachers buy tickets ----
select lives_ok($$ select public.set_ticket_prices(pg_temp.id('show'), 200) $$, 'the función has a price');
select pg_temp.act_as(pg_temp.id('u_mine'));
select throws_ok($$ select public.buy_tickets(pg_temp.id('slot'), pg_temp.id('p_other'), 2) $$, '42501', null, 'a teacher buys only under their own name');
insert into ids select 'order', public.buy_tickets(pg_temp.id('slot'), pg_temp.id('p_mine'), 2);
insert into ids values ('proof', gen_random_uuid());
insert into storage.objects (bucket_id, name) values ('lyra', pg_temp.id('A') || '/proofs/' || pg_temp.id('p_mine') || '/' || pg_temp.id('proof') || '.jpg');
select lives_ok($$ insert into payment_proof (id, school_id, student_id, method, covers, amount, file_path, ticket_order_id)
    values (pg_temp.id('proof'), pg_temp.id('A'), pg_temp.id('p_mine'), 'transfer', 'tickets', 400,
            pg_temp.id('A') || '/proofs/' || pg_temp.id('p_mine') || '/' || pg_temp.id('proof') || '.jpg', pg_temp.id('order')) $$,
    'and sends its screenshot');
select is((select count(*)::int from ticket_order) + (select count(*)::int from payment_proof), 2, 'reading their purchase and their screenshot');
select pg_temp.act_as(null);
select is((select count(*)::int from notification where kind = 'proof_uploaded' and person_id = pg_temp.id('p_dir')), 1, 'the director hears a screenshot arrived');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.decide_proof(pg_temp.id('proof'), true) $$, 'a director confirms it');
select pg_temp.act_as(pg_temp.id('u_mine'));
select is((select count(*)::int from ticket), 2, 'the teacher reads their tickets');

-- ---- Feedback for the student: 160 characters ----
select pg_temp.act_as(null);
select throws_ok($$ insert into performance_evaluation (school_id, performer_id, evaluator_id, feedback)
    values (pg_temp.id('A'), pg_temp.id('solo_peer'), pg_temp.id('p_other'), repeat('a', 161)) $$, '23514', null, 'feedback is up to 160 characters');

select * from finish();
rollback;
