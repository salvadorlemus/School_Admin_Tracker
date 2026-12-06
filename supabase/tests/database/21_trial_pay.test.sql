-- Trial classes pay the teacher what the director set: on top of the scheme, never counted as one of
-- its students; a rule without it pays nothing for them, as before.
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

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
create temp table periods as select lower(private.period_of('half', (now() at time zone 'America/Mexico_City')::date)) as cur_from,
    upper(private.period_of('half', (now() at time zone 'America/Mexico_City')::date)) - 1 as cur_to;
grant select on periods to authenticated;

with s as (insert into school (name) values ('Trial Pay') returning id) insert into ids select 'A', id from s;
insert into ids values ('u_dir', pg_temp.login('dir@tp.mx')), ('u_teacher', pg_temp.login('t@tp.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'x');
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active'), (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active');
with st as (insert into person (full_name) select 'Alumna ' || g from generate_series(1, 3) g returning id)
insert into ids select 'st' || row_number() over (), id from st;
insert into membership (school_id, person_id, role, status, payment_day) select pg_temp.id('A'), id, 'student', 'active', 15 from ids where name like 'st%';
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000b001', pg_temp.id('A'), 'Salón');
insert into class (id, school_id, name, teacher_id, kind) values ('00000000-0000-0000-0000-00000000d001', pg_temp.id('A'), 'Telas', pg_temp.id('p_teacher'), 'free');

-- A session with two regular students and one on a trial class.
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.save_pay_rule(pg_temp.id('A'), 'half', 'per_session', 400);
insert into ids select 's', public.add_free_session('00000000-0000-0000-0000-00000000d001', now() - interval '3 hours', now() - interval '1 hour', '00000000-0000-0000-0000-00000000b001');
select public.add_attendance(pg_temp.id('s'), array[pg_temp.id('st1'), pg_temp.id('st2'), pg_temp.id('st3')]);
select pg_temp.act_as(null);
alter table booking disable trigger booking_saved;
insert into booking (school_id, student_id, session_id, class_id, kind, price)
select pg_temp.id('A'), pg_temp.id('st3'), pg_temp.id('s'), '00000000-0000-0000-0000-00000000d001', 'trial', 200;
alter table booking enable trigger booking_saved;

select pg_temp.act_as(pg_temp.id('u_teacher'));
select is((select amount from public.teacher_pay(pg_temp.id('A'), pg_temp.id('p_teacher'), (select cur_from from periods), (select cur_to from periods))
           where session_id = pg_temp.id('s')), 400.00, 'without a trial amount, a trial pays the teacher nothing');
select throws_ok($$ select public.save_pay_rule(pg_temp.id('A'), 'half', 'per_session', 400, trial_pay => 150) $$, '42501', null,
    'a teacher can''t set what trials pay');

-- The director sets $150 per trial student.
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.save_pay_rule(pg_temp.id('A'), 'half', 'per_session', 400, trial_pay => 150) $$, 'a director sets what a trial pays the teacher');
-- (Both rules start the same period and, in one transaction, the same instant: the first one goes.)
select pg_temp.act_as(null);
delete from teacher_pay_rule where school_id = pg_temp.id('A') and trial_pay = 0;
select pg_temp.act_as(pg_temp.id('u_teacher'));
create temp table pay as select * from public.teacher_pay(pg_temp.id('A'), pg_temp.id('p_teacher'), (select cur_from from periods), (select cur_to from periods));
select is((select amount from pay where session_id = pg_temp.id('s')), 550.00, 'the session pays its scheme plus each trial student');
select is((select counted from pay where session_id = pg_temp.id('s')), 2, 'a trial student still isn''t one of the scheme''s students');

select * from finish();
rollback;
