-- Registering isn't a card change: contacts saved before the card's declaration aren't logged (and
-- directors aren't told); once the card is declared, every change is.
begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

with s as (insert into school (name) values ('Registro') returning id),
     p as (insert into person (full_name) values ('Nueva') returning id)
insert into student_card (id, school_id, student_id, full_name)
select '00000000-0000-0000-0000-0000000000e1', s.id, p.id, 'Nueva' from s, p;

insert into emergency_contact (card_id, name, relation, phone) values ('00000000-0000-0000-0000-0000000000e1', 'Rosa', 'mother', '5512345678');
select is((select count(*)::int from student_card_log where student_id = (select student_id from student_card where id = '00000000-0000-0000-0000-0000000000e1')),
    0, 'a contact saved while registering isn''t logged');

-- Accepting the terms declares the card (stamped by its trigger, which wants the student signed in).
alter table student_card disable trigger card_saved;
update student_card set declared_at = now() where id = '00000000-0000-0000-0000-0000000000e1';
alter table student_card enable trigger card_saved;
insert into emergency_contact (card_id, name, relation, phone) values ('00000000-0000-0000-0000-0000000000e1', 'Luis', 'father', '5587654321');
select is((select count(*)::int from student_card_log where what = 'emergency_contact'
           and student_id = (select student_id from student_card where id = '00000000-0000-0000-0000-0000000000e1')),
    1, 'after registering, a new contact is logged');

select * from finish();
rollback;
