-- A child added later to a registered guardian gets the guardian's people who are for all their other
-- children; a person for only some of them doesn't follow, and a child whose people were chosen keeps them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

create temp table ids (name text primary key, id uuid);
create function pg_temp.id(key text) returns uuid language sql as $$ select id from ids where name = key $$;

with s as (insert into school (name) values ('Familia') returning id) insert into ids select 'A', id from s;
insert into terms (school_id, file_path) values (pg_temp.id('A'), 'x');
with p as (insert into person (full_name) values ('Mamá'), ('Uno'), ('Dos'), ('Tres'), ('Cuatro') returning id, full_name)
insert into ids select full_name, id from p;
insert into membership (school_id, person_id, role, status, minor, payment_day) values
    (pg_temp.id('A'), pg_temp.id('Mamá'), 'guardian', 'active', false, null),
    (pg_temp.id('A'), pg_temp.id('Uno'), 'student', 'active', true, 15), (pg_temp.id('A'), pg_temp.id('Dos'), 'student', 'active', true, 15),
    (pg_temp.id('A'), pg_temp.id('Tres'), 'student', 'invited', true, 15), (pg_temp.id('A'), pg_temp.id('Cuatro'), 'student', 'invited', true, 15);
insert into guardian_link (school_id, guardian_id, student_id) select pg_temp.id('A'), pg_temp.id('Mamá'), id from ids where name in ('Uno', 'Dos', 'Tres', 'Cuatro');
-- Abuela is for both registered children; Tía only for Uno.
with f as (insert into family_person (school_id, guardian_id, name, relation, phone, is_emergency)
           values (pg_temp.id('A'), pg_temp.id('Mamá'), 'Abuela', 'grandmother', '5511111111', true),
                  (pg_temp.id('A'), pg_temp.id('Mamá'), 'Tía', 'aunt', '5522222222', true) returning id, name)
insert into ids select name, id from f;
insert into family_person_child values (pg_temp.id('Abuela'), pg_temp.id('Uno')), (pg_temp.id('Abuela'), pg_temp.id('Dos')),
    (pg_temp.id('Tía'), pg_temp.id('Uno'));

-- Uno and Dos are registered (their cards); Tres, added later, registers: their card is saved.
alter table student_card disable trigger card_saved;
insert into student_card (school_id, student_id, full_name) select pg_temp.id('A'), id, name from ids where name in ('Uno', 'Dos');
insert into student_card (school_id, student_id, full_name) values (pg_temp.id('A'), pg_temp.id('Tres'), 'Tres');
select ok(exists (select 1 from family_person_child where family_person_id = pg_temp.id('Abuela') and student_id = pg_temp.id('Tres')),
    'a person for all the other children is for the new child too');
select ok(not exists (select 1 from family_person_child where family_person_id = pg_temp.id('Tía') and student_id = pg_temp.id('Tres')),
    'a person for only some of them isn''t');

-- Cuatro's people were chosen before their card (the family step): the choice stays.
insert into family_person_child values (pg_temp.id('Tía'), pg_temp.id('Cuatro'));
insert into student_card (school_id, student_id, full_name) values (pg_temp.id('A'), pg_temp.id('Cuatro'), 'Cuatro');
alter table student_card enable trigger card_saved;
select is((select array_agg(family_person_id) from family_person_child where student_id = pg_temp.id('Cuatro')), array[pg_temp.id('Tía')],
    'a child whose people were chosen keeps exactly them');
select ok(not exists (select 1 from family_person_child where family_person_id = pg_temp.id('Abuela') and student_id = pg_temp.id('Cuatro')),
    'nobody is added to that choice');

select * from finish();
rollback;
