-- Functions and their blocks: only directors set them, a started block never changes, staff see the
-- line-up and each student their own, a student can perform more than once, a new student needs their evaluators picked,
-- a solo moves between blocks, and creating a function pins it until its last day.
begin;
create extension if not exists pgtap with schema extensions;
select plan(60);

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
create function pg_temp.slots(day1 date, day2 date) returns jsonb language sql as $$
    select jsonb_build_array(
        jsonb_build_object('day', day1, 'start', '17:00', 'end', '18:30', 'place', 'Teatro Juárez', 'seats', 120, 'theme', 'Agua'),
        jsonb_build_object('day', day2, 'start', '12:00', 'end', '13:30', 'place', 'Sala aérea 1', 'seats', null))
$$;

with s as (insert into school (name) values ('Show A'), ('Show B') returning id, name)
insert into ids select case name when 'Show A' then 'A' else 'B' end, id from s;
insert into ids values ('u_dir', pg_temp.login('dir@show.mx')), ('u_teacher', pg_temp.login('teacher@show.mx')),
    ('u_student', pg_temp.login('student@show.mx')), ('u_peer', pg_temp.login('peer@show.mx')),
    ('u_guardian', pg_temp.login('guardian@show.mx')), ('u_other', pg_temp.login('other@show.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
with k as (insert into person (full_name) values ('Kid') returning id) insert into ids select 'p_kid', id from k;
insert into terms (school_id, file_path) select id, 'show-terms.pdf' from school;
insert into membership (school_id, person_id, role, status, payment_day, minor) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null, false),
    (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active', null, false),
    (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15, false),
    (pg_temp.id('A'), pg_temp.id('p_peer'), 'student', 'active', 15, false),
    (pg_temp.id('A'), pg_temp.id('p_kid'), 'student', 'active', 30, true),
    (pg_temp.id('A'), pg_temp.id('p_guardian'), 'guardian', 'active', null, false),
    (pg_temp.id('B'), pg_temp.id('p_other'), 'student', 'active', 30, false);
insert into guardian_link values (pg_temp.id('A'), pg_temp.id('p_guardian'), pg_temp.id('p_kid'));
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000a013', pg_temp.id('A'), 'Sala');
insert into class (id, school_id, name, teacher_id) values ('00000000-0000-0000-0000-00000000c013', pg_temp.id('A'), 'Telas', pg_temp.id('p_teacher'));
insert into session (id, school_id, class_id, room_id, starts_at, ends_at, teacher_id) values
    ('00000000-0000-0000-0000-00000000e013', pg_temp.id('A'), '00000000-0000-0000-0000-00000000c013', '00000000-0000-0000-0000-00000000a013',
     now() - interval '30 days', now() - interval '30 days' + interval '1 hour', pg_temp.id('p_teacher'));
insert into attendance (school_id, session_id, person_id, method) values
    (pg_temp.id('A'), '00000000-0000-0000-0000-00000000e013', pg_temp.id('p_student'), 'teacher');

-- ---- Setting a presentation ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.save_showcase(pg_temp.id('A'), null, 'Muestra', pg_temp.slots(pg_temp.today() + 10, pg_temp.today() + 11)) $$,
    '42501', null, 'a teacher can''t set a presentation');

select pg_temp.act_as(pg_temp.id('u_dir'));
insert into ids select 'show', public.save_showcase(pg_temp.id('A'), null, '  Muestra de invierno ', pg_temp.slots(pg_temp.today() + 10, pg_temp.today() + 11));
select is((select name from showcase where id = pg_temp.id('show')), 'Muestra de invierno', 'a director creates a presentation, its name trimmed');
select is((select count(*)::int from showcase_slot where showcase_id = pg_temp.id('show')), 2, 'with its blocks');
select is((select array_agg(theme order by starts_at) from showcase_slot where showcase_id = pg_temp.id('show')), array['Agua', null],
    'each block with its own theme');
select is((select count(*)::int from announcement where showcase_id = pg_temp.id('show') and kind = 'showcase' and important), 1,
    'and it''s pinned on the board by itself');
select is((select starts_at from showcase_slot where showcase_id = pg_temp.id('show') order by starts_at limit 1),
    ((pg_temp.today() + 10) + time '17:00') at time zone 'America/Mexico_City', 'slot times are the school''s local time');
select throws_ok($$ select public.save_showcase(pg_temp.id('B'), null, 'Ajena', '[]') $$,
    '42501', null, 'a director can''t set another school''s presentation');
select throws_ok($$ select public.save_showcase(pg_temp.id('A'), null, 'Pasada',
    jsonb_build_array(jsonb_build_object('day', pg_temp.today() - 3, 'start', '10:00', 'end', '11:00', 'place', 'Sala'))) $$,
    '22023', null, 'a new slot in the past is refused');
select throws_ok($$ select public.save_showcase(pg_temp.id('A'), null, 'Al revés',
    jsonb_build_array(jsonb_build_object('day', pg_temp.today() + 3, 'start', '11:00', 'end', '10:00', 'place', 'Sala'))) $$,
    '23514', null, 'a slot ends after it starts');
select throws_ok($$ select public.save_showcase(pg_temp.id('A'), null, 'Encimada',
    jsonb_build_array(jsonb_build_object('day', pg_temp.today() + 3, 'start', '10:00', 'end', '11:30', 'place', 'Teatro'),
                      jsonb_build_object('day', pg_temp.today() + 3, 'start', '11:00', 'end', '12:00', 'place', ' teatro'))) $$,
    '22023', null, 'two performances at the same place can''t overlap');
select lives_ok($$ select public.save_showcase(pg_temp.id('A'), null, 'Dos salas',
    jsonb_build_array(jsonb_build_object('day', pg_temp.today() + 3, 'start', '10:00', 'end', '11:30', 'place', 'Teatro'),
                      jsonb_build_object('day', pg_temp.today() + 3, 'start', '11:00', 'end', '12:00', 'place', 'Sala 2'))) $$,
    'at different places they can');
select throws_ok($$ insert into showcase (school_id, name) values (pg_temp.id('A'), 'Directa') $$,
    '42501', null, 'presentations are only written through the functions');

-- Editing: the first slot moves, and the others stay as they are; the second is removed on its own.
insert into ids select 'slot1', id from showcase_slot where showcase_id = pg_temp.id('show') order by starts_at limit 1;
insert into ids select 'slot2', id from showcase_slot where showcase_id = pg_temp.id('show') order by starts_at desc limit 1;
select lives_ok($$ select public.save_showcase(pg_temp.id('A'), pg_temp.id('show'), 'Muestra de invierno',
    jsonb_build_array(jsonb_build_object('id', pg_temp.id('slot1'), 'day', pg_temp.today() + 12, 'start', '18:00', 'end', '19:30', 'place', 'Teatro Juárez', 'seats', 150))) $$,
    'a director edits a slot');
select is((select count(*)::int from showcase_slot where showcase_id = pg_temp.id('show')), 2, 'the slots not sent stay (another director may have just added one)');
select lives_ok($$ select public.remove_showcase_slot(pg_temp.id('slot2')) $$, 'a slot is removed on its own');
select is((select count(*)::int from showcase_slot where showcase_id = pg_temp.id('show')), 1, 'and it''s gone');
select is((select seats from showcase_slot where id = pg_temp.id('slot1')), 150, 'a kept slot keeps its id and changes');

select throws_ok($$ select public.save_showcase(pg_temp.id('A'), null, 'Otra',
    jsonb_build_array(jsonb_build_object('id', pg_temp.id('slot1'), 'day', pg_temp.today() + 20, 'start', '10:00', 'end', '11:00', 'place', 'Sala'))) $$,
    '22023', null, 'another presentation''s slot can''t be taken over by its id');

-- ---- Who performs ----
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot1'),
    jsonb_build_array(jsonb_build_object('student_id', pg_temp.id('p_other')))) $$,
    '22023', null, 'a student of another school can''t perform');
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot1'),
    jsonb_build_array(jsonb_build_object('student_id', pg_temp.id('p_peer')))) $$,
    '22023', null, 'a student with no classes yet needs who evaluates them');
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot1'),
    jsonb_build_array(jsonb_build_object('student_id', pg_temp.id('p_peer'), 'evaluator_ids', jsonb_build_array(pg_temp.id('p_student'))))) $$,
    '22023', null, 'an evaluator must teach at the school');
select lives_ok($$ select public.save_showcase_performers(pg_temp.id('slot1'),
    jsonb_build_array(jsonb_build_object('student_id', pg_temp.id('p_student'), 'piece', 'Telas'),
                      jsonb_build_object('student_id', pg_temp.id('p_peer'), 'evaluator_ids', jsonb_build_array(pg_temp.id('p_teacher'), pg_temp.id('p_dir'))),
                      jsonb_build_object('student_id', pg_temp.id('p_kid'), 'piece', 'Aro', 'evaluator_ids', jsonb_build_array(pg_temp.id('p_teacher'))))) $$,
    'a director sets who performs: the new ones with their evaluators, the others from attendance');
select is((select count(*)::int from showcase_evaluator), 3, 'the picked evaluators are kept');
select is((select array_agg(position order by position)::int[] from showcase_performer where slot_id = pg_temp.id('slot1')), array[1, 2, 3], 'in the order given');
insert into ids select 'solo_student', id from showcase_performer where slot_id = pg_temp.id('slot1') and student_id = pg_temp.id('p_student');
insert into ids select 'solo_peer', id from showcase_performer where slot_id = pg_temp.id('slot1') and student_id = pg_temp.id('p_peer');
insert into ids select 'solo_kid', id from showcase_performer where slot_id = pg_temp.id('slot1') and student_id = pg_temp.id('p_kid');
select pg_temp.act_as(null);
select is((select count(*)::int from notification where kind = 'showcase_performer' and person_id = pg_temp.id('p_student')), 1, 'an adult student is told in the app');
select is((select count(*)::int from notification where kind = 'showcase_performer' and person_id = pg_temp.id('p_guardian')), 1, 'a minor''s guardian is told');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.save_showcase_performers(pg_temp.id('slot1'),
    jsonb_build_array(jsonb_build_object('id', pg_temp.id('solo_peer'), 'student_id', pg_temp.id('p_peer'), 'evaluator_ids', jsonb_build_array(pg_temp.id('p_dir'))),
                      jsonb_build_object('id', pg_temp.id('solo_student'), 'student_id', pg_temp.id('p_student')),
                      jsonb_build_object('id', pg_temp.id('solo_kid'), 'student_id', pg_temp.id('p_kid'), 'evaluator_ids', jsonb_build_array(pg_temp.id('p_teacher'))),
                      jsonb_build_object('student_id', pg_temp.id('p_student'), 'piece', 'Aro'))) $$,
    'reordering the list, changing an evaluator, and a second solo for one student');
select is((select count(*)::int from showcase_performer where slot_id = pg_temp.id('slot1') and student_id = pg_temp.id('p_student')), 2,
    'a student can perform more than once in a block');
select is((select count(*)::int from showcase_evaluator), 2, 'a dropped evaluator goes');
select pg_temp.act_as(null);
select is((select count(*)::int from notification where kind = 'showcase_performer' and person_id = pg_temp.id('p_student')), 1, 'nobody is told twice');

-- ---- Reading ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select is((select count(*)::int from showcase_performer), 4, 'a teacher sees the whole line-up');
select is((select count(*)::int from showcase_evaluator), 2, 'and the picked evaluators');
select pg_temp.act_as(pg_temp.id('u_student'));
select is((select count(*)::int from showcase where school_id = pg_temp.id('A')), 2, 'a student sees the school''s presentations');
select is((select count(*)::int from showcase_performer where student_id <> pg_temp.id('p_student')), 0, 'but not who else performs');
select is((select count(*)::int from showcase_performer), 2, 'only their own solos');
select is((select count(*)::int from showcase_evaluator), 0, 'nor who evaluates whom');
select pg_temp.act_as(pg_temp.id('u_guardian'));
select is((select student_id from showcase_performer), pg_temp.id('p_kid'), 'a guardian sees their child''s solo only');
select pg_temp.act_as(pg_temp.id('u_other'));
select is((select count(*)::int from showcase) + (select count(*)::int from showcase_performer), 0, 'another school''s student sees nothing');

-- ---- The board ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.pin_showcase(pg_temp.id('show'), 'Boletos en recepción') $$, '42501', null, 'a teacher can''t post more about it');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.pin_showcase(pg_temp.id('show'), 'Boletos en recepción') $$, 'a director adds more text to its post');
select is((select body from announcement where showcase_id = pg_temp.id('show') and kind = 'showcase' and visible_until >= pg_temp.today()), 'Boletos en recepción',
    'one post shows, the new one');
select is((select visible_until from announcement where showcase_id = pg_temp.id('show') and kind = 'showcase' and visible_until >= pg_temp.today()), pg_temp.today() + 12,
    'it stays until the last slot''s day');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.save_showcase(pg_temp.id('A'), pg_temp.id('show'), 'Muestra de invierno',
    jsonb_build_array(jsonb_build_object('id', pg_temp.id('slot1'), 'day', pg_temp.today() + 12, 'start', '18:00', 'end', '19:30', 'place', 'Teatro Juárez', 'seats', 150),
                      jsonb_build_object('day', pg_temp.today() + 13, 'start', '18:00', 'end', '19:30', 'place', 'Teatro Juárez', 'seats', 150))) $$,
    'adding a later slot');
select is((select visible_until from announcement where showcase_id = pg_temp.id('show') and kind = 'showcase' and visible_until >= pg_temp.today()), pg_temp.today() + 13,
    'the pinned post follows the new last day');
insert into ids select 'slot3', id from showcase_slot where showcase_id = pg_temp.id('show') and id <> pg_temp.id('slot1');
select lives_ok($$ select public.move_showcase_performer(pg_temp.id('solo_kid'), pg_temp.id('slot3')) $$, 'a solo moves to another block');
select is((select slot_id from showcase_performer where id = pg_temp.id('solo_kid')), pg_temp.id('slot3'), 'it''s in the other block now');
select is((select count(*)::int from showcase_evaluator e where e.performer_id = pg_temp.id('solo_kid')), 1, 'with its evaluators');
select lives_ok($$ select public.move_showcase_performer(pg_temp.id('solo_kid'), pg_temp.id('slot1'), 'Trapecio', array[pg_temp.id('p_dir')]) $$,
    'moving back with a new act and evaluator in the same step');
select is((select piece from showcase_performer where id = pg_temp.id('solo_kid')), 'Trapecio', 'the act changes with the move');
select is((select array_agg(teacher_id) from showcase_evaluator where performer_id = pg_temp.id('solo_kid')), array[pg_temp.id('p_dir')], 'and so do the evaluators');
select lives_ok($$ select public.move_showcase_performer(pg_temp.id('solo_kid'), pg_temp.id('slot3')) $$, 'and to the other block again');
select throws_ok($$ select public.move_showcase_performer(pg_temp.id('solo_kid'), (select id from showcase_slot where showcase_id <> pg_temp.id('show') limit 1)) $$,
    '22023', null, 'a solo moves only within its function');
select lives_ok($$ select public.remove_showcase_student(pg_temp.id('show'), pg_temp.id('p_student')) $$, 'a student is taken out of the whole function');
select is((select count(*)::int from showcase_performer where student_id = pg_temp.id('p_student')), 0, 'every solo of theirs goes');
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.move_showcase_performer(pg_temp.id('solo_peer'), pg_temp.id('slot3')) $$, '42501', null, 'a teacher can''t move a solo');
select pg_temp.act_as(pg_temp.id('u_dir'));

-- ---- A started slot never changes; deleting a student leaves the line-up ----
select pg_temp.act_as(null);
update showcase_slot set starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' where id = pg_temp.id('slot1');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.save_showcase_performers(pg_temp.id('slot1'), '[]') $$, '22023', null, 'a started slot''s performers can''t change');
select throws_ok($$ select public.move_showcase_performer(pg_temp.id('solo_peer'), pg_temp.id('slot3')) $$, '22023', null, 'nor a solo moved out of it');
select throws_ok($$ select public.delete_showcase(pg_temp.id('show')) $$, '22023', null, 'a started presentation can''t be deleted');
select throws_ok($$ select public.remove_showcase_slot(pg_temp.id('slot1')) $$, '22023', null, 'nor a started slot removed');
select pg_temp.act_as(null);
delete from membership where school_id = pg_temp.id('A') and person_id = pg_temp.id('p_peer') and role = 'student';
select is((select count(*)::int from showcase_performer where student_id = pg_temp.id('p_peer')), 0, 'a deleted student leaves the line-up');

select * from finish();
rollback;
