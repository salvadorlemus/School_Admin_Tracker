-- A class can be set up before its teacher joins: no teacher (and its sessions none) until the
-- director gives it to an active teacher; an invited one still can't take it, and the first teacher
-- isn't posted as a change.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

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

with s as (insert into school (name) values ('Sin Maestro') returning id) insert into ids select 'A', id from s;
insert into ids values ('u_dir', pg_temp.login('dir@sm.mx')), ('u_teacher', pg_temp.login('t@sm.mx')), ('u_new', pg_temp.login('n@sm.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active'), (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active'),
    (pg_temp.id('A'), pg_temp.id('p_new'), 'teacher', 'invited');
insert into room (id, school_id, name) values ('00000000-0000-0000-0000-00000000b101', pg_temp.id('A'), 'Salón');

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ insert into class (id, school_id, name, kind) values ('00000000-0000-0000-0000-00000000d101', pg_temp.id('A'), 'Telas', 'free') $$,
    'a director creates a class with no teacher yet');
select lives_ok($$ insert into ids select 's', public.add_free_session('00000000-0000-0000-0000-00000000d101', now() + interval '1 day',
    now() + interval '1 day 1 hour', '00000000-0000-0000-0000-00000000b101') $$, 'its sessions are made without a teacher too');
select is((select teacher_id from session where id = pg_temp.id('s')), null, 'the session has no teacher');
select throws_ok($$ select public.change_teacher('00000000-0000-0000-0000-00000000d101', pg_temp.id('s'), pg_temp.id('p_new')) $$, '23514', null,
    'a teacher who hasn''t accepted their invitation can''t take it yet');
select lives_ok($$ select public.change_teacher('00000000-0000-0000-0000-00000000d101', pg_temp.id('s'), pg_temp.id('p_teacher')) $$,
    'once a teacher is active, the director gives them the class');
select pg_temp.act_as(null);
select is((select teacher_id from session where id = pg_temp.id('s')), pg_temp.id('p_teacher'), 'its sessions from then on are theirs');
select is((select count(*)::int from announcement where school_id = pg_temp.id('A') and kind = 'teacher'), 0,
    'the first teacher isn''t posted as a change of teacher');

select * from finish();
rollback;
