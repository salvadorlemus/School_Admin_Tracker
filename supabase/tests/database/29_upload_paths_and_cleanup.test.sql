-- Files uploaded first: deleting a student takes every file in their folders, uploads nobody points at
-- are swept after a day, paths are matched whole, the old unchecked receipt and consent calls are closed,
-- and a screenshot's file check says nothing about other paths.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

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
create function pg_temp.upload(path text) returns text language sql as $$
    insert into storage.objects (bucket_id, name) values ('lyra', path); select path $$;

with s as (insert into school (name) values ('Archivos') returning id) insert into ids select 'A', id from s;
with s as (insert into school (name) values ('Ajena') returning id) insert into ids select 'B', id from s;
insert into ids values ('u_dir', pg_temp.login('dir@arch.mx')), ('u_student', pg_temp.login('s@arch.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'x');
insert into membership (school_id, person_id, role, status, payment_day) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null), (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15);

-- ---- Paths are matched whole ----
select pg_temp.act_as(pg_temp.id('u_student'));
insert into ids values ('photo', gen_random_uuid()), ('shot', gen_random_uuid());
select lives_ok($$ select pg_temp.upload(format('%s/cards/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_student'), pg_temp.id('photo'))) $$,
    'a student uploads a photo to their own folder');
select throws_ok($$ select pg_temp.upload(format('%s/proofs/%s/%s.jpg/deeper/x.exe', pg_temp.id('A'), pg_temp.id('p_student'), gen_random_uuid())) $$,
    '42501', null, 'but not at a deeper name no row could have');
select throws_ok($$ select pg_temp.upload(format('%s/cards/%s/%s', pg_temp.id('A'), pg_temp.id('p_student'), gen_random_uuid())) $$,
    '42501', null, 'nor without the file''s extension');
select lives_ok($$ select pg_temp.upload(format('%s/proofs/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_student'), pg_temp.id('shot'))) $$,
    'a screenshot whose row is then never saved');

-- ---- No answer about other paths ----
select pg_temp.act_as(null);
select pg_temp.upload(format('%s/proofs/%s/%s.jpg', pg_temp.id('B'), gen_random_uuid(), gen_random_uuid()));
select pg_temp.act_as(pg_temp.id('u_student'));
select throws_ok($$ insert into payment_proof (school_id, student_id, method, covers, session_id, amount, file_path)
    values (pg_temp.id('A'), pg_temp.id('p_student'), 'cash', 'visit', gen_random_uuid(), 100,
            (select name from storage.objects where name like pg_temp.id('B') || '/proofs/%' limit 1)) $$,
    '23514', 'The screenshot is for a session the student comes to', 'a path that exists elsewhere gets the same answer as any wrong path');
select throws_ok($$ insert into payment_proof (school_id, student_id, method, covers, session_id, amount, file_path)
    values (pg_temp.id('A'), pg_temp.id('p_student'), 'cash', 'visit', gen_random_uuid(), 100, pg_temp.id('B') || '/proofs/nothing.jpg') $$,
    '23514', 'The screenshot is for a session the student comes to', 'as one that exists nowhere');

-- ---- The old calls are closed ----
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.record_teacher_payment(pg_temp.id('A'), pg_temp.id('p_student'), current_date - 40, 100, current_date, 'cash',
    null, gen_random_uuid(), true) $$, '42501', null, 'the old payment call, which skipped the receipt check, is closed');
select throws_ok($$ select public.record_paper_consent(pg_temp.id('A'), pg_temp.id('p_student'), 'Mamá', false, true) $$, '42501', null,
    'and so is the old paper consent call');

-- ---- Deleting ----
select pg_temp.act_as(null);
select is((select count(*)::int from file_deletion where path like pg_temp.id('A') || '/%/' || pg_temp.id('p_student') || '/%'), 0,
    'nothing queued yet');
select lives_ok($$ select private.delete_student_data(pg_temp.id('A'), pg_temp.id('p_student')) $$, 'the student is deleted');
select is((select count(*)::int from file_deletion where path like pg_temp.id('A') || '/%/' || pg_temp.id('p_student') || '/%'), 2,
    'and every file in their folders is queued, the ones no row pointed at too');

-- An upload nobody points at, older than a day, is swept by the daily job.
insert into ids values ('old', gen_random_uuid());
select pg_temp.upload(format('%s/cards/%s/%s.jpg', pg_temp.id('B'), gen_random_uuid(), pg_temp.id('old')));
update storage.objects set created_at = now() - interval '2 days' where name like '%' || pg_temp.id('old') || '.jpg';
select private.sweep_unused_files();
select ok(exists (select 1 from file_deletion where path like '%' || pg_temp.id('old') || '.jpg'), 'the daily job queues an old upload no row points at');

select * from finish();
rollback;
