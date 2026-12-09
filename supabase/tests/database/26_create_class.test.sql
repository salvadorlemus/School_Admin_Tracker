-- A new weekly class is one call: the class, its slots and sessions, its monthly price and its packages
-- together; a refused part (another school's room) keeps nothing, and only directors create classes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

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

with s as (insert into school (name) values ('Nueva Clase') returning id) insert into ids select 'A', id from s;
with s as (insert into school (name) values ('Ajena') returning id) insert into ids select 'B', id from s;
-- The school's today, read once as the owner (signed-in roles can't call private functions).
create temp table day as select private.school_today(pg_temp.id('A')) as today;
grant select on day to authenticated;
insert into ids values ('u_dir', pg_temp.login('dir@nc.mx')), ('u_teacher', pg_temp.login('t@nc.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active'), (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active');
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000c301', pg_temp.id('A'), 'Salón'),
    ('00000000-0000-0000-0000-00000000c3b1', pg_temp.id('B'), 'Ajena');
insert into package_offer (id, school_id, name, per_week) values ('00000000-0000-0000-0000-00000000a301', pg_temp.id('A'), 'Paquete', 2);

create function pg_temp.fields(room uuid, name text) returns jsonb language sql as $$
    select jsonb_build_object('name', name, 'teacher', pg_temp.id('p_teacher'), 'max', 10, 'monthly_sessions', 4, 'per_visit', false,
        'from', (select today from day), 'until', (select today from day) + 60, 'monthly_price', 800, 'in_packages', true,
        'slots', jsonb_build_array(jsonb_build_object('weekday', 3, 'start', '17:00', 'end', '18:00', 'room', room)))
$$;

select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.create_class(pg_temp.id('A'), pg_temp.fields('00000000-0000-0000-0000-00000000c301', 'Telas')) $$,
    '42501', null, 'only a director creates a class');

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ insert into ids select 'c', public.create_class(pg_temp.id('A'), pg_temp.fields('00000000-0000-0000-0000-00000000c301', 'Telas')) $$,
    'a director creates a class in one call');
select pg_temp.act_as(null);
select is((select name from class where id = pg_temp.id('c')), 'Telas', 'the class is saved');
select is((select count(*)::int from schedule where class_id = pg_temp.id('c')), 1, 'with its weekly slot');
select ok((select count(*) from session where class_id = pg_temp.id('c')) > 0, 'whose sessions the database makes');
select is((select amount from price where class_id = pg_temp.id('c') and kind = 'monthly'), 800.00, 'its monthly price');
select is((select count(*)::int from package_offer_class where class_id = pg_temp.id('c')), 1, 'and its packages');

select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.create_class(pg_temp.id('A'), pg_temp.fields('00000000-0000-0000-0000-00000000c3b1', 'Aro')) $$,
    '23514', null, 'a slot in another school''s room is refused');
select pg_temp.act_as(null);
select is((select count(*)::int from class where school_id = pg_temp.id('A') and name = 'Aro'), 0, 'and the class isn''t kept either');

select * from finish();
rollback;
