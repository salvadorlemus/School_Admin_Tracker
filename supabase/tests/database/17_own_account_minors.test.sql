-- Minors with their own account (rule 29): registered by a director, their guardian's consent by an
-- emailed link or on paper, nothing works for that school until it's in (and again for new terms),
-- their age against the school's minimum, payment emails and deletion going to the guardian, and
-- turning 18 into an adult with the same account.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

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
create function pg_temp.token(address text) returns text language sql as $$
    select vars ->> 'token' from email_outbox where to_email = address and kind = 'guardian_consent' order by created_at desc, id limit 1 $$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Mexico_City')::date $$;

insert into school (id, name) values ('00000000-0000-0000-0000-0000000008c1', 'Minors A');
insert into ids values ('A', '00000000-0000-0000-0000-0000000008c1');
insert into ids values ('u_dir', pg_temp.login('dir@mn.mx')), ('u_t', pg_temp.login('t@mn.mx')), ('u_teen', pg_temp.login('teen@mn.mx')),
    ('u_mom', pg_temp.login('mom@mn.mx'));
insert into person (user_id, full_name) select id, name from ids where name in ('u_dir', 'u_t', 'u_mom');
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into membership (school_id, person_id, role, status) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active'), (pg_temp.id('A'), pg_temp.id('p_t'), 'teacher', 'active');
select pg_temp.act_as(pg_temp.id('u_dir'));
insert into terms (id, school_id, file_path) values (pg_temp.pdf(pg_temp.id('A'), gen_random_uuid()), pg_temp.id('A'), pg_temp.id('A') || '/terms/00000000-0000-0000-0000-0000000008d1.pdf');

-- ---- Registering ----
select pg_temp.act_as(pg_temp.id('u_t'));
select throws_ok($$ select public.invite_own_account(pg_temp.id('A'), 'teen@mn.mx', 'Adolescente', 15::smallint, 'Mamá', 'guardian@mn.mx') $$,
    '42501', null, 'only a director registers a minor with their own account');
select throws_ok($$ select public.set_own_account_age(pg_temp.id('A'), 16) $$, '42501', null, 'or sets the school''s age');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.invite_own_account(pg_temp.id('A'), 'teen@mn.mx', 'Adolescente', 15::smallint, 'Mamá Pérez', 'guardian@mn.mx') $$,
    'a director registers one, with their guardian''s email');
select pg_temp.act_as(null);
insert into ids select 'p_teen', person_id from membership where school_id = pg_temp.id('A') and own_account;
update person set user_id = pg_temp.id('u_teen') where id = pg_temp.id('p_teen');
select is((select (minor, own_account, status::text) from membership where person_id = pg_temp.id('p_teen')), (true, true, 'invited'::text),
    'a minor with their own account, invited');
select is((select array_agg(kind order by kind) from email_outbox where to_email in ('teen@mn.mx', 'guardian@mn.mx')), array['guardian_consent', 'invite'],
    'the minor gets their invitation, the guardian a consent link');

-- ---- The minor registers; nothing works until the guardian consents ----
select pg_temp.act_as(pg_temp.id('u_teen'));
select throws_ok($$ insert into student_card (school_id, student_id, full_name, birth_date, declared_at)
    values (pg_temp.id('A'), pg_temp.id('p_teen'), 'Adolescente', pg_temp.today() - interval '12 years', now()) $$,
    '22023', null, 'younger than the school''s age (14) can''t have their own account');
insert into student_card (school_id, student_id, full_name, birth_date, declared_at)
values (pg_temp.id('A'), pg_temp.id('p_teen'), 'Adolescente', pg_temp.today() - interval '15 years', now());
insert into terms_acceptance (school_id, terms_id, student_id) select pg_temp.id('A'), id, pg_temp.id('p_teen') from terms where school_id = pg_temp.id('A');
select throws_ok($$ update student_card set birth_date = pg_temp.today() - interval '30 years' where student_id = pg_temp.id('p_teen') $$,
    '42501', null, 'once on their card, only the school changes their birth date (it decides when they turn 18)');
select pg_temp.act_as(null);
select ok(not private.terms_ok(pg_temp.id('A'), pg_temp.id('p_teen')), 'their own acceptance isn''t enough without the guardian''s consent');
select is((select status::text from membership where person_id = pg_temp.id('p_teen')), 'invited', 'so their registration isn''t complete');
select pg_temp.act_as(pg_temp.id('u_teen'));
select throws_ok($$ select public.consent_give(pg_temp.token('guardian@mn.mx'), true) $$, '42501', null, 'nobody signed in can give the consent');
select throws_ok($$ select token_hash from guardian_consent $$, '42501', null, 'nor read the link''s hash');
select pg_temp.act_as(null);
select is((select (consent_peek(pg_temp.token('guardian@mn.mx')) ->> 'ok')::boolean), true, 'the consent page (the secret key) finds the link');
select lives_ok($$ select public.consent_give(pg_temp.token('guardian@mn.mx'), true) $$, 'the guardian consents, and lets them leave alone');
select is((select (status::text, leaves_alone) from membership where person_id = pg_temp.id('p_teen')), ('active'::text, true),
    'then the minor''s registration completes, and teachers can see they may leave alone');
select throws_ok($$ select public.consent_give(pg_temp.token('guardian@mn.mx'), false) $$, 'P0001', null, 'the link works once');
select is((select count(*)::int from notification where kind = 'consent_given'), 1, 'the directors are told');

-- ---- Payment emails and deletion go to the guardian too ----
select private.notify_student(pg_temp.id('A'), pg_temp.id('p_teen'), 'proof_rejected', '{}', true);
select is((select array_agg(to_email order by to_email) from email_outbox where kind = 'proof_rejected'), array['guardian@mn.mx', 'teen@mn.mx'],
    'a payment email goes to the minor and to their guardian');
select pg_temp.act_as(pg_temp.id('u_teen'));
select public.request_data_deletion(pg_temp.id('A'), pg_temp.id('p_teen'));
select pg_temp.act_as(null);
select is((select to_email from email_outbox where kind like 'deletion_link%'), 'guardian@mn.mx', 'deleting their data is confirmed by the guardian');
select is((select for_guardian from deletion_request where student_id = pg_temp.id('p_teen')), true, 'a request only the guardian''s link can confirm without a login');
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.invite(pg_temp.id('A'), 'student', 'adulto@mn.mx', 'Adulto', 15::smallint);
select pg_temp.act_as(null);
insert into deletion_request (school_id, student_id, token_hash) select pg_temp.id('A'), person_id, extensions.digest('adult-token', 'sha256')
from membership where school_id = pg_temp.id('A') and person_id = (select id from person where full_name = 'Adulto');
select throws_ok($$ select public.guardian_confirm_deletion('adult-token') $$, 'P0001', null, 'any other deletion link needs the person signed in');

-- A minor whose consent comes on paper (no guardian email) can't get a deletion link themselves.
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.invite_own_account(pg_temp.id('A'), 'paper@mn.mx', 'Papel', 15::smallint, 'Papá');
select pg_temp.act_as(null);
insert into ids select 'p_paper', id from person where full_name = 'Papel';
insert into ids values ('u_paper', pg_temp.login('paper@mn.mx'));
update person set user_id = pg_temp.id('u_paper') where id = pg_temp.id('p_paper');
select pg_temp.act_as(pg_temp.id('u_paper'));
select throws_ok($$ select public.request_data_deletion(pg_temp.id('A'), pg_temp.id('p_paper')) $$, 'P0001', null,
    'with no guardian email, the minor is told to ask the school');
select pg_temp.act_as(null);

-- ---- New terms ask the guardian again; or the school records a paper consent ----
select pg_temp.act_as(pg_temp.id('u_dir'));
insert into terms (id, school_id, file_path) values (pg_temp.pdf(pg_temp.id('A'), gen_random_uuid()), pg_temp.id('A'), pg_temp.id('A') || '/terms/00000000-0000-0000-0000-0000000008d2.pdf');
select pg_temp.act_as(null);
select is((select count(*)::int from email_outbox where kind = 'guardian_consent'), 2, 'new terms send the guardian a new consent link');
select ok(not private.consent_ok(pg_temp.id('A'), pg_temp.id('p_teen')), 'and the consent is pending again');
select pg_temp.act_as(pg_temp.id('u_t'));
select throws_ok($$ select public.record_paper_consent(pg_temp.id('A'), pg_temp.id('p_teen'), 'Mamá Pérez', false, null::text) $$, '42501', null,
    'only a director records a paper consent');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.record_paper_consent(pg_temp.id('A'), pg_temp.id('p_teen'), 'Mamá Pérez', false, null::text) $$, 'a director records one (its photo, when there is one, goes up first: test 28)');
select pg_temp.act_as(null);
select ok(private.consent_ok(pg_temp.id('A'), pg_temp.id('p_teen')), 'which counts for the latest terms');

-- ---- A minor registered with their guardian, given their own account ----
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.invite(pg_temp.id('A'), 'guardian', 'mom@mn.mx', 'Mamá', null, '[{"full_name": "Hijo", "payment_day": 15}]');
select pg_temp.act_as(null);
insert into ids select 'p_kid', g.student_id from guardian_link g where g.guardian_id = pg_temp.id('p_mom');
insert into ids select 'm_kid', id from membership where person_id = pg_temp.id('p_kid');
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.give_own_account(pg_temp.id('m_kid'), 'hijo@mn.mx');
select pg_temp.act_as(null);
-- The guardian (with their login) accepts the terms in the app: that's their consent.
insert into ids select 'latest', private.latest_terms(pg_temp.id('A'));
select pg_temp.act_as(pg_temp.id('u_mom'));
insert into terms_acceptance (school_id, terms_id, student_id) values (pg_temp.id('A'), pg_temp.id('latest'), pg_temp.id('p_kid'));
select pg_temp.act_as(null);
select ok(private.consent_ok(pg_temp.id('A'), pg_temp.id('p_kid')), 'a guardian of theirs accepting in the app is their consent');

-- ---- Turning 18 ----
set local session_replication_role = replica;
update student_card set birth_date = pg_temp.today() - interval '18 years' where student_id = pg_temp.id('p_teen');
set local session_replication_role = origin;
select private.notify_turning_18();
select is((select (minor, own_account) from membership where person_id = pg_temp.id('p_teen')), (true, true),
    'their 18th birthday by their own card doesn''t make them an adult on its own');
select is((select count(*)::int from notification where kind = 'turns_18_own'), 1, 'the directors are told');
select pg_temp.act_as(pg_temp.id('u_teen'));
select throws_ok($$ select public.confirm_adult(pg_temp.id('A'), pg_temp.id('p_teen')) $$, '42501', null, 'the minor can''t confirm it');
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.confirm_adult(pg_temp.id('A'), pg_temp.id('p_teen'));
select pg_temp.act_as(null);
select is((select (minor, own_account) from membership where person_id = pg_temp.id('p_teen')), (false, false),
    'a director confirms it: an adult student, with the same account');

select * from finish();
rollback;
