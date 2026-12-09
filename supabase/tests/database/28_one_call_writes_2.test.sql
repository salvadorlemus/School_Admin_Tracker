-- Whole or not at all: cards, registration, a staff card, a función with its line-up and the admin's
-- school details are one call each; files go up before the row that points at them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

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
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Mexico_City')::date $$;
-- A stand-in file at a path, uploaded as whoever is acting (so the upload policy is checked too).
create function pg_temp.upload(path text) returns text language sql as $$
    insert into storage.objects (bucket_id, name) values ('lyra', path); select path $$;

with s as (insert into school (name) values ('Un Paso Más') returning id) insert into ids select 'A', id from s;
insert into ids values ('u_admin', pg_temp.login('admin@upm.mx')), ('u_dir', pg_temp.login('dir@upm.mx')),
    ('u_teacher', pg_temp.login('t@upm.mx')), ('u_student', pg_temp.login('s@upm.mx')), ('u_new', pg_temp.login('n@upm.mx')),
    ('u_mom', pg_temp.login('mom@upm.mx')), ('u_teen', pg_temp.login('teen@upm.mx')), ('u_outsider', pg_temp.login('out@otra.mx'));
insert into platform_admin values (pg_temp.id('u_admin'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%' and name <> 'u_admin';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
with k as (insert into person (full_name) values ('Niña') returning id) insert into ids select 'p_kid', id from k;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'x');
insert into membership (school_id, person_id, role, status, payment_day, minor, own_account) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null, false, false),
    (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active', null, false, false),
    (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15, false, false),
    (pg_temp.id('A'), pg_temp.id('p_new'), 'student', 'invited', 15, false, false),
    (pg_temp.id('A'), pg_temp.id('p_mom'), 'guardian', 'invited', null, false, false),
    (pg_temp.id('A'), pg_temp.id('p_kid'), 'student', 'invited', 30, true, false),
    (pg_temp.id('A'), pg_temp.id('p_teen'), 'student', 'invited', 15, true, true);
insert into guardian_link values (pg_temp.id('A'), pg_temp.id('p_mom'), pg_temp.id('p_kid'));
with k as (insert into student_card (school_id, student_id, full_name) values (pg_temp.id('A'), pg_temp.id('p_student'), 'Alumna') returning id)
insert into ids select 'card', id from k;
insert into emergency_contact (card_id, name, relation, phone) values (pg_temp.id('card'), 'Rosa', 'mother', '5512345678');

-- ---- A student's card ----
select pg_temp.act_as(pg_temp.id('u_student'));
select throws_ok($$ select public.save_card_edit(pg_temp.id('A'), pg_temp.id('p_student'), '{"name": "Alumna", "birth": "1990-01-01", "health": ""}',
    '[{"name": "", "relation": "father", "phone": "5500000000"}]', null) $$, '23514', null, 'a refused contact is refused');
select is((select count(*)::int from emergency_contact where card_id = pg_temp.id('card')), 1, 'and the contacts the card had are still there');
insert into ids values ('photo', gen_random_uuid());
select lives_ok($$ select pg_temp.upload(format('%s/cards/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_student'), pg_temp.id('photo'))) $$,
    'the student uploads a new photo before the card points at it');
select lives_ok($$ select public.save_card_edit(pg_temp.id('A'), pg_temp.id('p_student'), jsonb_build_object('name', 'Alumna Uno', 'birth', '1990-01-01',
    'health', '', 'photo_path', format('%s/cards/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_student'), pg_temp.id('photo'))),
    '[{"name": "Luis", "relation": "father", "phone": "5587654321"}]', '5511112222') $$, 'the card, its photo, contacts and phone in one call');
select pg_temp.act_as(null);
select ok((select full_name = 'Alumna Uno' and photo_path like '%' || pg_temp.id('photo') || '.jpg' from student_card where id = pg_temp.id('card'))
          and (select array_agg(name) = array['Luis'] from emergency_contact where card_id = pg_temp.id('card'))
          and (select phone = '5511112222' from person where id = pg_temp.id('p_student')), 'all of it is saved');
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.save_card_edit(pg_temp.id('A'), pg_temp.id('p_student'), '{"name": "Otra"}', null, null) $$, '42501', null,
    'a teacher can''t edit a student''s card');
select throws_ok($$ select pg_temp.upload(format('%s/cards/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_student'), gen_random_uuid())) $$, '42501', null,
    'nor upload to the student''s folder');

-- ---- Registering ----
select pg_temp.act_as(pg_temp.id('u_new'));
select lives_ok($$ insert into ids select 'new_card', public.register_card(pg_temp.id('A'), pg_temp.id('p_new'), '{"name": "Nueva", "birth": "1995-05-05"}',
    '[{"name": "Ana", "relation": "sister", "phone": "5533334444"}]', '5599998888') $$, 'a new student''s card, contacts and phone in one call');
select pg_temp.act_as(null);
select is((select count(*)::int from emergency_contact where card_id = pg_temp.id('new_card')), 1, 'with their contact');
select pg_temp.act_as(pg_temp.id('u_mom'));
select throws_ok($$ select public.save_family(pg_temp.id('A'), jsonb_build_array(
    jsonb_build_object('name', 'Abuela', 'relation', 'grandmother', 'phone', '5544445555', 'emergency', true, 'kids', jsonb_build_array(pg_temp.id('p_kid'))),
    jsonb_build_object('name', 'Tío', 'relation', 'uncle', 'emergency', true, 'kids', jsonb_build_array(pg_temp.id('p_kid'))))) $$,
    '23514', null, 'an emergency contact without a phone is refused');
select is((select count(*)::int from family_person where guardian_id = pg_temp.id('p_mom')), 0, 'and nobody of that family is kept');
insert into ids values ('pickup', gen_random_uuid());
select lives_ok($$ select pg_temp.upload(format('%s/family/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_mom'), pg_temp.id('pickup'))) $$,
    'the guardian uploads a pickup person''s photo first');
select lives_ok($$ select public.save_family(pg_temp.id('A'), jsonb_build_array(
    jsonb_build_object('name', 'Abuela', 'relation', 'grandmother', 'phone', '5544445555', 'emergency', true, 'pickup', true, 'consent', true,
        'photo_path', format('%s/family/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_mom'), pg_temp.id('pickup')),
        'kids', jsonb_build_array(pg_temp.id('p_kid'))))) $$, 'then the family in one call');
select pg_temp.act_as(null);
select is((select count(*)::int from family_person_child fc join family_person f on f.id = fc.family_person_id where f.guardian_id = pg_temp.id('p_mom')), 1,
    'each with the children they''re for');

-- ---- A staff card ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.save_staff_card('{"name": "Maestra", "phone": "5500001111", "health": ""}', '[{"name": "", "relation": "x", "phone": "1"}]') $$,
    '23514', null, 'a refused contact refuses the staff card');
select pg_temp.act_as(null);
select is((select full_name from person where id = pg_temp.id('p_teacher')), 'u_teacher', 'and the name isn''t changed either');
select pg_temp.act_as(pg_temp.id('u_teacher'));
select lives_ok($$ select public.save_staff_card('{"name": "Maestra", "phone": "5500001111", "health": "Asma"}',
    '[{"name": "Pedro", "relation": "brother", "phone": "5522223333"}]') $$, 'the staff card in one call, made the first time');

-- ---- Screenshots and consents: the file first ----
-- A screenshot that's right in every other way (its own fee), so the missing image is the only reason to refuse it.
select pg_temp.act_as(null);
with f as (insert into registration_fee (school_id, student_id, reason, amount, owed_since)
           values (pg_temp.id('A'), pg_temp.id('p_student'), 'joined', 500, current_date) returning id)
insert into ids select 'fee', id from f;
select pg_temp.act_as(pg_temp.id('u_student'));
insert into ids values ('proof', gen_random_uuid());
select throws_ok($$ insert into payment_proof (id, school_id, student_id, method, covers, fee_id, amount, file_path)
    values (pg_temp.id('proof'), pg_temp.id('A'), pg_temp.id('p_student'), 'cash', 'fee', pg_temp.id('fee'), 500,
            format('%s/proofs/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_student'), pg_temp.id('proof'))) $$, '23514',
    'Upload the screenshot before saving it', 'a screenshot isn''t saved before its image');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.record_paper_consent(pg_temp.id('A'), pg_temp.id('p_teen'), 'Mamá', true,
    format('%s/consents/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_teen'), gen_random_uuid())) $$, '23514', null,
    'a paper consent isn''t saved before its photo');
insert into ids values ('form', gen_random_uuid());
select lives_ok($$ select pg_temp.upload(format('%s/consents/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_teen'), pg_temp.id('form')));
    select public.record_paper_consent(pg_temp.id('A'), pg_temp.id('p_teen'), 'Mamá', true,
    format('%s/consents/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_teen'), pg_temp.id('form'))) $$, 'once uploaded, it is');

select pg_temp.act_as(pg_temp.id('u_outsider'));
select throws_ok($$ select pg_temp.upload(format('%s/proofs/%s/%s.jpg', pg_temp.id('A'), pg_temp.id('p_outsider'), gen_random_uuid())) $$, '42501', null,
    'nobody uploads a screenshot to a school they aren''t part of');
select pg_temp.act_as(pg_temp.id('u_dir'));

-- ---- A teacher payment's receipt: the photo first ----
insert into ids values ('receipt', gen_random_uuid());
select throws_ok($$ select public.record_teacher_payment(pg_temp.id('A'), pg_temp.id('p_teacher'), pg_temp.today() - 40, 100, pg_temp.today(), 'cash', null,
    format('%s/teacher-payments/%s.jpg', pg_temp.id('A'), pg_temp.id('receipt'))) $$, '23514', null, 'a payment isn''t recorded before its receipt');
select lives_ok($$ select pg_temp.upload(format('%s/teacher-payments/%s.jpg', pg_temp.id('A'), pg_temp.id('receipt'))) $$,
    'a director uploads the receipt first');

-- ---- A función and its line-up ----
insert into ids values ('slot', gen_random_uuid());
select throws_ok($$ select public.save_showcase_with_line_up(pg_temp.id('A'), null, 'Muestra', jsonb_build_array(jsonb_build_object('id', pg_temp.id('slot'),
    'day', pg_temp.today() + 10, 'start', '17:00', 'end', '18:00', 'place', 'Teatro')), pg_temp.id('slot'),
    jsonb_build_array(jsonb_build_object('student_id', gen_random_uuid()))) $$, '22023', null, 'a refused line-up is refused');
select pg_temp.act_as(null);
select is((select count(*)::int from showcase where school_id = pg_temp.id('A')), 0, 'and the función isn''t kept without it');
select pg_temp.act_as(pg_temp.id('u_dir'));

-- ---- The admin's schools ----
select throws_ok($$ select public.admin_save_school(pg_temp.id('A'), 'Otro nombre', 'America/Mexico_City', '{"monthly_fee": 0, "billing_day": 5}') $$,
    '42501', null, 'a director can''t edit the school''s platform details');
select pg_temp.act_as(pg_temp.id('u_admin'));
select lives_ok($$ insert into ids select 'new_school', public.admin_create_school_with_billing('Nueva Escuela', 'Directora', 'directora@nueva.mx',
    'America/Mexico_City', 500, '{"billing_day": 12, "notes": "Pago por transferencia"}') $$, 'the admin creates a school with its billing in one call');
select is((select billing_day::int from school_billing where school_id = pg_temp.id('new_school')), 12, 'its billing day is saved with it');

select * from finish();
rollback;
