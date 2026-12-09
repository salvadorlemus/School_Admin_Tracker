-- New terms carry the director's line on what changed: a director saves it with the upload, a
-- student reads it, and it's kept short.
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
-- New terms go up file first: a stand-in PDF at the path the terms row with this id will name.
create function pg_temp.pdf(school uuid, terms uuid) returns uuid language sql as $$
    insert into storage.objects (bucket_id, name) values ('lyra', school || '/terms/' || terms || '.pdf');
    select terms
$$;

with s as (insert into school (name) values ('Terms A') returning id) insert into ids select 'A', id from s;
insert into ids values ('u_dir', pg_temp.login('dir@terms.mx')), ('u_student', pg_temp.login('student@terms.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) select id, 'first.pdf' from school where id = pg_temp.id('A');
insert into membership (school_id, person_id, role, status, payment_day) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15);

-- A director uploads version 2 with what changed.
select pg_temp.act_as(pg_temp.id('u_dir'));
insert into ids values ('t2', gen_random_uuid());
select lives_ok($$ insert into terms (id, school_id, file_path, changes)
    values (pg_temp.pdf(pg_temp.id('A'), pg_temp.id('t2')), pg_temp.id('A'), 'x.pdf', 'Cash is now paid at the front desk.') $$,
    'a director saves what changed with the new terms');
select throws_ok($$ insert into terms (id, school_id, file_path, changes) values (pg_temp.pdf(pg_temp.id('A'), gen_random_uuid()), pg_temp.id('A'), 'x.pdf', repeat('a', 301)) $$,
    '23514', null, 'what changed is 300 characters at most');
select throws_ok($$ insert into terms (id, school_id, file_path, changes) values (pg_temp.pdf(pg_temp.id('A'), gen_random_uuid()), pg_temp.id('A'), 'x.pdf', '   ') $$,
    '23514', null, 'what changed is never blank');

-- The student reads it with the version.
select pg_temp.act_as(pg_temp.id('u_student'));
select is((select changes from terms where id = pg_temp.id('t2')), 'Cash is now paid at the front desk.',
    'a student reads what changed');
select throws_ok($$ insert into terms (school_id, file_path, changes) values (pg_temp.id('A'), 'x.pdf', 'mine') $$,
    '42501', null, 'a student uploads no terms');

select * from finish();
rollback;
