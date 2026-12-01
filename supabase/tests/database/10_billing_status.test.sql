-- Platform billing status: by fixed dates (soon, late, arrears, corrections, trial, joining
-- mid-month), who may read it, and the growth pause a late fee brings.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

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
create function pg_temp.id(key text) returns uuid language sql as $$
    select id from ids where name = key
$$;
create function pg_temp.state(school text, on_date date) returns text language sql as $$
    select billing || coalesce(' ' || due_month::text, '') from private.billing_state(pg_temp.id(school), on_date)
$$;

insert into ids values
    ('u_dir', pg_temp.login('dir@billing.mx')),
    ('u_dir_late', pg_temp.login('late@billing.mx')),
    ('u_teacher', pg_temp.login('teacher@billing.mx')),
    ('u_admin', pg_temp.login('admin@billing.mx'));
insert into person (id, user_id, full_name) select gen_random_uuid(), id, name from ids;
insert into platform_admin values (pg_temp.id('u_admin'));
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;

with s as (
    insert into school (name, created_at) values
        ('Dates', '2026-06-01 12:00-06'), ('Joined late', '2026-07-20 12:00-06'),
        ('Trial', '2026-06-01 12:00-06'), ('Late now', now() - interval '3 months')
    returning id, name
)
insert into ids select name, id from s;

-- People first: once a school is late, new ones are refused.
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('Dates'), pg_temp.id('p_dir'), 'director', 'active'),
    (pg_temp.id('Trial'), pg_temp.id('p_dir'), 'director', 'active'),
    (pg_temp.id('Dates'), pg_temp.id('p_teacher'), 'teacher', 'active'),
    (pg_temp.id('Late now'), pg_temp.id('p_dir_late'), 'director', 'active');

insert into school_billing (school_id, monthly_fee, billing_day, trial_ends) values
    (pg_temp.id('Dates'), 1000, 10, null),
    (pg_temp.id('Joined late'), 1000, 10, null),
    (pg_temp.id('Trial'), 1000, 10, '2026-12-31'),
    (pg_temp.id('Late now'), 1000, 1, null);
insert into billing_payment (school_id, school_name, amount, month, paid_on, method) values
    (pg_temp.id('Dates'), 'Dates', 1000, '2026-06-01', '2026-06-08', 'transfer');

-- ---- The status by date ----
select is(pg_temp.state('Dates', '2026-07-05'), 'soon 2026-07-01', 'this month unpaid before its billing day is due soon');
select is(pg_temp.state('Dates', '2026-07-15'), 'late 2026-07-01', 'after the billing day it is late');
select is(pg_temp.state('Dates', '2026-08-05'), 'late 2026-07-01', 'last month still unpaid stays late before this month''s billing day');

insert into billing_payment (school_id, school_name, amount, month, paid_on, method) values
    (pg_temp.id('Dates'), 'Dates', 1000, '2026-07-01', '2026-07-12', 'transfer'),
    (pg_temp.id('Dates'), 'Dates', -1000, '2026-07-01', '2026-07-13', 'correction');
select is(pg_temp.state('Dates', '2026-08-05'), 'late 2026-07-01', 'a payment cancelled by a negative correction doesn''t count');

insert into billing_payment (school_id, school_name, amount, month, paid_on, method) values
    (pg_temp.id('Dates'), 'Dates', 1000, '2026-07-01', '2026-07-14', 'transfer');
select is(pg_temp.state('Dates', '2026-08-05'), 'soon 2026-08-01', 'once last month is paid only this month is due');

select is(pg_temp.state('Joined late', '2026-07-25'), 'ok', 'a billing day before the school existed isn''t owed');
select is(pg_temp.state('Joined late', '2026-08-05'), 'soon 2026-08-01', 'the first month owed is the next billing day');
select is(pg_temp.state('Trial', '2026-11-20'), 'ok', 'nothing is owed during the trial');

-- ---- Who reads it ----

select pg_temp.act_as(pg_temp.id('u_dir_late'));
select is((select billing from public.director_billing_status(pg_temp.id('Late now'))), 'late',
    'the director reads their school''s status');
select throws_ok($$ select public.director_billing_status(pg_temp.id('Dates')) $$,
    '42501', null, 'a director cannot read another school''s status');

select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.director_billing_status(pg_temp.id('Dates')) $$,
    '42501', null, 'a teacher cannot read platform billing status');

select throws_ok($$ select public.admin_billing_status() $$,
    '42501', null, 'only the platform admin reads every school''s status');

select pg_temp.act_as(pg_temp.id('u_admin'));
select is((select billing from public.admin_billing_status() where school_id = pg_temp.id('Late now')), 'late',
    'the admin reads the same status the directors and the growth pause use');

select pg_temp.act_as_anon();
select throws_ok($$ select public.director_billing_status(pg_temp.id('Dates')) $$,
    '42501', null, 'anonymous visitors cannot run the billing status function');

-- ---- A late fee pauses growth, in the database ----
select pg_temp.act_as(pg_temp.id('u_dir_late'));
select throws_ok($$ insert into room (school_id, name) values (pg_temp.id('Late now'), 'Sala nueva') $$,
    'P0001', null, 'a late school cannot add a room');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ insert into room (school_id, name) values (pg_temp.id('Trial'), 'Sala nueva') $$,
    'a school that owes nothing can');

select pg_temp.act_as(null);
select throws_ok($$ insert into membership (school_id, person_id, role, status)
                   values (pg_temp.id('Late now'), pg_temp.id('p_teacher'), 'teacher', 'invited') $$,
    'P0001', null, 'a late school cannot take new people, whoever inserts them');
select lives_ok($$ insert into membership (school_id, person_id, role, status)
                  values (pg_temp.id('Late now'), pg_temp.id('p_dir'), 'director', 'invited') $$,
    'directors can still be added to a late school');

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private')
             and has_function_privilege('anon', p.oid, 'execute')
             and p.proname in ('director_billing_status', 'admin_billing_status', 'set_vacation_dates', 'billing_state', 'growth_paused')), 0,
    'the billing and vacation functions are not executable by anon');

select * from finish();
rollback;
