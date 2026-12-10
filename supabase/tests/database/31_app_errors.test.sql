-- The app's error log: signed-in people record errors (masked, cut short, limited per minute), nobody
-- reads the table directly, and only the platform admin sees the grouped summary.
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
grant select on ids to authenticated;
create function pg_temp.id(key text) returns uuid language sql as $$ select id from ids where name = key $$;

with s as (insert into school (name) values ('Errores') returning id) insert into ids select 'A', id from s;
insert into ids values ('u_admin', pg_temp.login('admin@err.mx')), ('u_dir', pg_temp.login('dir@err.mx'));
insert into platform_admin values (pg_temp.id('u_admin'));
with p as (insert into person (user_id, full_name) values (pg_temp.id('u_dir'), 'Dir') returning id) insert into ids select 'p_dir', id from p;
insert into membership (school_id, person_id, role, status) values (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active');

select pg_temp.act_as(null);
select throws_ok($$ select public.log_app_error('crash', '/d/home', 'boom') $$, '42501', null, 'nobody signed in records nothing');

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.log_app_error('refused', '/d/students/:id',
    'Only ana.perez@correo.mx can see 0f8fad5b-d9cb-469f-a165-70867728950e, phone 5512345678', null, pg_temp.id('A'), 'd',
    'abcdefghijklmnop', '2.3.1') $$, 'a director records an error');
select throws_ok($$ select count(*) from app_error $$, '42501', null, 'but can''t read the log');
select throws_ok($$ select * from public.app_error_summary() $$, '42501', null, 'nor its summary');
-- A loop can't flood it: past 20 a minute, errors are dropped.
select public.log_app_error('unhandled', '/d/home', 'loop ' || g) from generate_series(1, 30) g;

select pg_temp.act_as(null);
select is((select message from app_error where kind = 'refused'), 'Only [email] can see [id], phone [n]',
    'emails, ids and long numbers are masked before it''s kept');
select is((select school_id from app_error where kind = 'refused'), pg_temp.id('A'), 'with the school the person belongs to');
select is((select count(*)::int from app_error where kind = 'unhandled'), 19, 'no more than 20 a minute per login');

select pg_temp.act_as(pg_temp.id('u_admin'));
select is((select times from public.app_error_summary() where kind = 'refused'), 1::bigint, 'the platform admin reads the summary');
select ok((select count(*) from public.app_error_summary()) >= 2, 'one row per message, path and version');

select * from finish();
rollback;
