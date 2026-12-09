-- Only a fee screenshot names a fee, and confirming one settles only its own student's fee at its school.
begin;
create extension if not exists pgtap with schema extensions;
select plan(3);

with s as (insert into school (name) values ('Cuota') returning id),
     p as (insert into person (full_name) values ('Alumna') returning id)
insert into registration_fee (id, school_id, student_id, reason, amount, owed_since)
select '00000000-0000-0000-0000-00000000f201', s.id, p.id, 'joined', 500, current_date from s, p;

alter table payment_proof disable trigger proof_saved;
select throws_ok($$ insert into payment_proof (school_id, student_id, method, covers, session_id, fee_id, amount, file_path)
    select school_id, student_id, 'cash', 'visit', gen_random_uuid(), id, 100, 'x/visit.jpg'
    from registration_fee where id = '00000000-0000-0000-0000-00000000f201' $$, '23514', null,
    'a visit screenshot can''t carry a fee''s id');
select throws_ok($$ insert into payment_proof (school_id, student_id, method, covers, amount, file_path)
    select school_id, student_id, 'cash', 'fee', 500, 'x/fee.jpg'
    from registration_fee where id = '00000000-0000-0000-0000-00000000f201' $$, '23514', null,
    'a fee screenshot names its fee');
select lives_ok($$ insert into payment_proof (school_id, student_id, method, covers, fee_id, amount, file_path)
    select school_id, student_id, 'cash', 'fee', id, 500, 'x/fee2.jpg'
    from registration_fee where id = '00000000-0000-0000-0000-00000000f201' $$, 'a fee screenshot with its fee is kept');
alter table payment_proof enable trigger proof_saved;

select * from finish();
rollback;
