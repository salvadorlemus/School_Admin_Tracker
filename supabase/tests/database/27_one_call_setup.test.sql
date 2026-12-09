-- Whole or not at all: a package with its classes and first price, free hours with their session, and
-- new terms only once their PDF is uploaded.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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

with s as (insert into school (name) values ('Una Vez') returning id) insert into ids select 'A', id from s;
with s as (insert into school (name) values ('Otra Vez') returning id) insert into ids select 'B', id from s;
insert into ids values ('u_dir', pg_temp.login('dir@uv.mx')), ('u_teacher', pg_temp.login('t@uv.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active'), (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active');
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000c401', pg_temp.id('A'), 'Salón'),
    ('00000000-0000-0000-0000-00000000c4b1', pg_temp.id('B'), 'Ajena');
insert into class (id, school_id, name, teacher_id) values
    ('00000000-0000-0000-0000-00000000d401', pg_temp.id('A'), 'Telas', pg_temp.id('p_teacher')),
    ('00000000-0000-0000-0000-00000000d402', pg_temp.id('A'), 'Aro', pg_temp.id('p_teacher'));
insert into ids values ('terms', gen_random_uuid());

-- ---- Packages ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.save_package(pg_temp.id('A'), null, '{"name": "Dos", "per_week": 2, "price": 900, "classes": []}') $$,
    '42501', null, 'only a director saves a package');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ insert into ids select 'pack', public.save_package(pg_temp.id('A'), null, jsonb_build_object('name', 'Dos', 'per_week', 2,
    'price', 900, 'classes', jsonb_build_array('00000000-0000-0000-0000-00000000d401', '00000000-0000-0000-0000-00000000d402'))) $$,
    'a new package in one call');
select pg_temp.act_as(null);
select ok((select count(*) = 2 from package_offer_class where offer_id = pg_temp.id('pack'))
          and (select amount = 900 from price where offer_id = pg_temp.id('pack')), 'with its classes and first price');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.save_package(pg_temp.id('A'), pg_temp.id('pack'), jsonb_build_object('name', 'Dos por semana', 'per_week', 2,
    'classes', jsonb_build_array('00000000-0000-0000-0000-00000000d402'))) $$, 'editing it changes its classes');
select pg_temp.act_as(null);
select is((select array_agg(class_id) from package_offer_class where offer_id = pg_temp.id('pack')),
    array['00000000-0000-0000-0000-00000000d402'::uuid], 'a class taken out leaves it');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.save_package(pg_temp.id('A'), null, jsonb_build_object('name', 'Malo', 'per_week', 2, 'price', -1,
    'classes', jsonb_build_array('00000000-0000-0000-0000-00000000d401'))) $$, '23514', null, 'a refused price is refused');
select pg_temp.act_as(null);
select is((select count(*)::int from package_offer where school_id = pg_temp.id('A') and name = 'Malo'), 0, 'and the package isn''t kept');

with k as (insert into class (school_id, name) values (pg_temp.id('B'), 'Ajena') returning id) insert into ids select 'other_class', id from k;
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.save_package(pg_temp.id('A'), pg_temp.id('pack'), jsonb_build_object('name', 'Dos', 'per_week', 2,
    'classes', jsonb_build_array(pg_temp.id('other_class')))) $$, '23514', null, 'a package can''t cover another school''s class');
select pg_temp.act_as(null);

-- ---- Free hours ----
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ insert into ids select 'free', public.create_free_hours(pg_temp.id('A'), '{"name": "Práctica libre", "max": 6}',
    now() + interval '2 days', now() + interval '2 days 1 hour', '00000000-0000-0000-0000-00000000c401') $$, 'free hours in one call');
select pg_temp.act_as(null);
select is((select count(*)::int from session where class_id = pg_temp.id('free')), 1, 'with their session');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.create_free_hours(pg_temp.id('A'), '{"name": "Ajena", "max": 6}',
    now() + interval '2 days', now() + interval '2 days 1 hour', '00000000-0000-0000-0000-00000000c4b1') $$, '23514', null,
    'a session in another school''s room is refused, and its class with it');

-- ---- Terms: the PDF first ----
select throws_ok($$ insert into terms (id, school_id, file_path) values (pg_temp.id('terms'), pg_temp.id('A'), 'x') $$, '23514', null,
    'new terms without their PDF are refused, so no student is asked to accept a missing file');
insert into storage.objects (bucket_id, name) values ('lyra', pg_temp.id('A') || '/terms/' || pg_temp.id('terms') || '.pdf');
select lives_ok($$ insert into terms (id, school_id, file_path) values (pg_temp.id('terms'), pg_temp.id('A'), 'x') $$,
    'once the director has uploaded it, the terms are saved');

select * from finish();
rollback;
