-- Privacy-safe app usage events and role-restricted summaries.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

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

create or replace function pg_temp.act_as_anon() returns void language plpgsql as $$
begin
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
end $$;

create temp table ids (name text primary key, id uuid);
grant select on ids to authenticated, anon;
create function pg_temp.id(key text) returns uuid language sql as $$ select id from ids where name = key $$;

insert into ids values ('u_director', pg_temp.login('director@usage.mx')),
    ('u_student', pg_temp.login('student@usage.mx')),
    ('u_teacher', pg_temp.login('teacher@usage.mx')),
    ('u_admin', pg_temp.login('admin@usage.mx'));
insert into person (id, user_id, full_name)
select gen_random_uuid(), id, name from ids;
insert into ids select 'p_' || case i.name
    when 'u_director' then 'director'
    when 'u_student' then 'student'
    when 'u_teacher' then 'teacher'
    else 'admin'
end, p.id
from ids i join person p on p.user_id = i.id;
insert into platform_admin (user_id) values (pg_temp.id('u_admin'));

with s as (insert into school (name) values ('Usage A') returning id) insert into ids select 'A', id from s;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'usage-terms.pdf');

insert into membership (school_id, person_id, role, status)
select pg_temp.id('A'), pg_temp.id('p_director'), 'director'::member_role, 'active'::member_status;
insert into membership (school_id, person_id, role, status)
select pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher'::member_role, 'active'::member_status;
insert into membership (school_id, person_id, role, status, payment_day)
values (pg_temp.id('A'), pg_temp.id('p_student'), 'student'::member_role, 'active'::member_status, 15);

select pg_temp.act_as(pg_temp.id('u_student'));
select lives_ok($$ select public.track_app_event('screen_view', '/s/home', pg_temp.id('A'), 's',
    'session-abcde-12345', '{}'::jsonb, '1.6.0') $$,
    'a signed-in student can record a privacy-safe usage event');
select lives_ok($$ select public.track_app_event('menu.classes', '/s/home', pg_temp.id('A'), 's',
    'session-abcde-12345', '{"tab":"classes"}'::jsonb) $$,
    'a menu action can be recorded');
select throws_ok($$ select public.track_app_event('Ana López opened', '/s/home', pg_temp.id('A'), 's',
    'session-abcde-12345', '{}'::jsonb) $$,
    '23514', null, 'free text is refused as an event name');
select throws_ok($$ select public.track_app_event('screen_view', '/s/home', pg_temp.id('A'), 's',
    'session-abcde-12345', jsonb_build_object('blob', repeat('x', 2000))) $$,
    '23514', null, 'large metadata is refused');

select pg_temp.act_as(pg_temp.id('u_director'));
select throws_ok($$ select * from public.app_usage_summary() $$,
    '42501', null, 'a director cannot read app usage (it is the admin''s)');

select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select * from public.app_usage_summary() $$,
    '42501', null, 'a teacher cannot read app usage');

select pg_temp.act_as(pg_temp.id('u_student'));
select throws_ok($$ select * from public.app_usage_summary() $$,
    '42501', null, 'a student cannot read app usage');

select pg_temp.act_as(pg_temp.id('u_admin'));
select is((select event_count from public.app_usage_summary()
           where school_id = pg_temp.id('A') and event_name = 'screen_view'), 1::bigint,
    'the platform admin reads counts per school and event');
-- Only this test's schools: the local database may hold other usage (anyone who used the app locally).
select is((select count(*)::int from public.app_usage_summary() where school_id in (select id from ids where name in ('A', 'B'))), 2,
    'one row per school and event');

-- ---- At most 60 events a minute per login, the rest dropped quietly ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select lives_ok($$ select public.track_app_event('button.flood', '/t/schedule', pg_temp.id('A'), 't',
    'session-flood-12345') from generate_series(1, 75) $$,
    'events over the limit don''t raise an error');
select pg_temp.act_as(pg_temp.id('u_student'));
select public.track_app_event('button.after', '/s/home', pg_temp.id('A'), 's', 'session-abcde-12345');
select throws_ok($$ select * from private.app_event_rate $$,
    '42501', null, 'no one reads the per-login counter');
select pg_temp.act_as(pg_temp.id('u_admin'));
select is((select event_count from public.app_usage_summary()
           where school_id = pg_temp.id('A') and event_name = 'button.flood'), 60::bigint,
    'one login records at most 60 events a minute');
select is((select event_count from public.app_usage_summary()
           where school_id = pg_temp.id('A') and event_name = 'button.after'), 1::bigint,
    'another login''s events still count');

select pg_temp.act_as_anon();
select throws_ok($$ select public.track_app_event('screen_view', '/s/home', pg_temp.id('A'), 's',
    'session-abcde-12345', '{}'::jsonb) $$,
    '42501', null, 'anonymous visitors cannot record usage');

select * from finish();
rollback;
