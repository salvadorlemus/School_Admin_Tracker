-- One call, all or nothing: confirming a fee screenshot is the fee received (rejecting isn't), and a
-- class edit changes its details, teacher, slots and price together, leaving slots that already ended
-- as they were; a refused edit changes nothing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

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

with s as (insert into school (name) values ('Un Paso') returning id) insert into ids select 'A', id from s;
with s as (insert into school (name) values ('Otra') returning id) insert into ids select 'B', id from s;
-- The school's today, read once as the owner (signed-in roles can't call private functions).
create temp table day as select private.school_today(pg_temp.id('A')) as today;
grant select on day to authenticated;
create function pg_temp.today() returns date language sql as $$ select today from day $$;
insert into ids values ('u_dir', pg_temp.login('dir@up.mx')), ('u_teacher', pg_temp.login('t@up.mx')), ('u_other', pg_temp.login('o@up.mx')),
    ('u_student', pg_temp.login('s@up.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'pending');
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active'), (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active'),
    (pg_temp.id('A'), pg_temp.id('p_other'), 'teacher', 'active');
insert into membership (school_id, person_id, role, status, payment_day) values (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15);
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000c101', pg_temp.id('A'), 'Salón'),
    ('00000000-0000-0000-0000-00000000c102', pg_temp.id('A'), 'Sala 2'), ('00000000-0000-0000-0000-00000000c1b1', pg_temp.id('B'), 'Ajena');

-- ---- Fee screenshots ----
insert into registration_fee (id, school_id, student_id, reason, amount, owed_since) values
    ('00000000-0000-0000-0000-00000000f101', pg_temp.id('A'), pg_temp.id('p_student'), 'joined', 500, pg_temp.today());
alter table payment_proof disable trigger proof_saved;
insert into payment_proof (id, school_id, student_id, method, covers, fee_id, amount, file_path) values
    ('00000000-0000-0000-0000-00000000e101', pg_temp.id('A'), pg_temp.id('p_student'), 'transfer', 'fee', '00000000-0000-0000-0000-00000000f101', 500, 'x/1.jpg'),
    ('00000000-0000-0000-0000-00000000e102', pg_temp.id('A'), pg_temp.id('p_student'), 'transfer', 'fee', '00000000-0000-0000-0000-00000000f101', 500, 'x/2.jpg');
alter table payment_proof enable trigger proof_saved;

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.decide_proof('00000000-0000-0000-0000-00000000e101', false, 'No se ve') $$, 'a fee screenshot is rejected');
select is((select done_at from registration_fee where id = '00000000-0000-0000-0000-00000000f101'), null, 'a rejected one leaves the fee owed');
select lives_ok($$ select public.decide_proof('00000000-0000-0000-0000-00000000e102', true) $$, 'the next one is confirmed');
select pg_temp.act_as(null);
select ok((select done_at is not null and done_by = pg_temp.id('p_dir') from registration_fee where id = '00000000-0000-0000-0000-00000000f101'),
    'confirming it marks the fee received, in the same call');

-- ---- Class edits ----
insert into class (id, school_id, name, teacher_id) values ('00000000-0000-0000-0000-00000000d101', pg_temp.id('A'), 'Aro', pg_temp.id('p_teacher'));
insert into schedule (id, school_id, class_id, weekday, start_time, end_time, first_date, last_date, room_id) values
    -- History: a Monday slot that ended a month ago.
    ('00000000-0000-0000-0000-00000000a101', pg_temp.id('A'), '00000000-0000-0000-0000-00000000d101', 1, '10:00', '11:00',
     pg_temp.today() - 60, pg_temp.today() - 30, '00000000-0000-0000-0000-00000000c101'),
    -- Running: Tuesdays.
    ('00000000-0000-0000-0000-00000000a102', pg_temp.id('A'), '00000000-0000-0000-0000-00000000d101', 2, '10:00', '11:00',
     pg_temp.today() - 20, pg_temp.today() + 60, '00000000-0000-0000-0000-00000000c101');
create function pg_temp.since() returns date language sql as $$ select pg_temp.today() + 7 $$;
create function pg_temp.fields(extra jsonb) returns jsonb language sql as $$
    select jsonb_build_object('name', 'Aro', 'teacher', pg_temp.id('p_teacher'), 'until', pg_temp.today() + 60,
        'slots', jsonb_build_array(jsonb_build_object('weekday', 2, 'start', '10:00', 'end', '11:00', 'room', '00000000-0000-0000-0000-00000000c101'))) || extra
$$;

select pg_temp.act_as(pg_temp.id('u_other'));
select throws_ok($$ select public.edit_class('00000000-0000-0000-0000-00000000d101', pg_temp.since(), pg_temp.fields('{}')) $$, '42501', null,
    'only a director edits a class');

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.edit_class('00000000-0000-0000-0000-00000000d101', pg_temp.since(),
    pg_temp.fields(jsonb_build_object('name', 'Aro I', 'until', pg_temp.today() + 90))) $$, 'the same slots with a later end');
select pg_temp.act_as(null);
select is((select last_date from schedule where id = '00000000-0000-0000-0000-00000000a102'), pg_temp.today() + 90, 'the running slot ends later');
select is((select last_date from schedule where id = '00000000-0000-0000-0000-00000000a101'), pg_temp.today() - 30, 'a slot that already ended stays ended');
select is((select name from class where id = '00000000-0000-0000-0000-00000000d101'), 'Aro I', 'the details change with it');

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.edit_class('00000000-0000-0000-0000-00000000d101', pg_temp.since(), pg_temp.fields(jsonb_build_object(
    'name', 'Aro I', 'teacher', pg_temp.id('p_other'), 'until', pg_temp.today() + 90, 'monthly_sessions', 4, 'monthly_price', 900,
    'slots', jsonb_build_array(jsonb_build_object('weekday', 4, 'start', '18:00', 'end', '19:00', 'room', '00000000-0000-0000-0000-00000000c102'))))) $$,
    'new days, another teacher and a monthly price, in one call');
select pg_temp.act_as(null);
select is((select last_date from schedule where id = '00000000-0000-0000-0000-00000000a102'), pg_temp.since() - 1, 'the old slot ends the day before');
select is((select count(*)::int from schedule where class_id = '00000000-0000-0000-0000-00000000d101' and weekday = 4
           and first_date = pg_temp.since() and last_date = pg_temp.today() + 90), 1, 'the new slot starts that day');
select is((select last_date from schedule where id = '00000000-0000-0000-0000-00000000a101'), pg_temp.today() - 30, 'history stays as it was');
select ok((select teacher_id = pg_temp.id('p_other') from class where id = '00000000-0000-0000-0000-00000000d101')
          and not exists (select 1 from session where class_id = '00000000-0000-0000-0000-00000000d101' and starts_at > now()
                          and (starts_at at time zone 'America/Mexico_City')::date >= pg_temp.since() and teacher_id <> pg_temp.id('p_other')),
    'the new teacher gives every session from that day on');

-- A part refused (another school's room): nothing of the edit is kept.
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.edit_class('00000000-0000-0000-0000-00000000d101', pg_temp.since(), pg_temp.fields(jsonb_build_object(
    'name', 'Cambiado', 'until', pg_temp.today() + 90,
    'slots', jsonb_build_array(jsonb_build_object('weekday', 5, 'start', '18:00', 'end', '19:00', 'room', '00000000-0000-0000-0000-00000000c1b1'))))) $$,
    '23514', null, 'a slot in another school''s room is refused');
select pg_temp.act_as(null);
select is((select name from class where id = '00000000-0000-0000-0000-00000000d101'), 'Aro I', 'and the rest of that edit wasn''t saved either');

select * from finish();
rollback;
