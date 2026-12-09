-- Rollback of 20261209150000_upload_paths_and_cleanup.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

select cron.unschedule('lyra-unused-files');
drop function private.sweep_unused_files();
grant execute on function public.record_teacher_payment(uuid, uuid, date, numeric, date, public.teacher_payment_method, text, uuid, boolean) to authenticated;
grant execute on function public.record_paper_consent(uuid, uuid, text, boolean, boolean) to authenticated;

-- As in 20261209130000_proof_upload_member.sql.
/** Who may upload a file to a path: whoever the path names as its owner, before or after the row that will point at it. */
create or replace function private.file_uploadable(path text) returns boolean
    language plpgsql stable security definer set search_path = '' as $$
declare
    school uuid := private.uuid_or_null(split_part(path, '/', 1));
    owner uuid := private.uuid_or_null(split_part(path, '/', 3));
    file text := split_part(path, '/', 4);
begin
    if split_part(path, '/', 1) = 'staff' then
        return private.uuid_or_null(split_part(path, '/', 2)) = private.me()
            and private.uuid_or_null(replace(split_part(path, '/', 3), '.jpg', '')) is not null and split_part(path, '/', 4) = '';
    end if;
    if school is null then
        return false;
    end if;
    return case split_part(path, '/', 2)
        -- {school}/proofs/{student}/{id}.jpg: the student, their guardian, or a member of that school buying their own tickets.
        when 'proofs' then owner is not null and private.uuid_or_null(replace(file, '.jpg', '')) is not null
                           and (private.acts_for(school, owner) or (owner = private.me() and private.is_member(school)))
        -- {school}/cards/{student}/{id}.jpg: the student or their guardian, registration included.
        when 'cards' then owner is not null and private.uuid_or_null(replace(file, '.jpg', '')) is not null
                          and private.acts_for(school, owner, true)
        -- {school}/family/{guardian}/{id}.jpg: the guardian, at a school where they are one.
        when 'family' then owner = private.me() and private.uuid_or_null(replace(file, '.jpg', '')) is not null
                           and exists (select 1 from public.membership m where m.school_id = school and m.person_id = owner and m.role = 'guardian')
        -- {school}/consents/{student}/{id}.jpg: a director.
        when 'consents' then owner is not null and private.uuid_or_null(replace(file, '.jpg', '')) is not null and private.is_director(school)
        -- {school}/terms/{id}.pdf: a director (20261209110000).
        when 'terms' then private.uuid_or_null(replace(split_part(path, '/', 3), '.pdf', '')) is not null
                          and split_part(path, '/', 3) like '%.pdf' and file = '' and private.is_director(school)
        -- {school}/logo/{id}.jpg: the platform admin.
        when 'logo' then private.is_platform_admin()
        -- {school}/teacher-payments/{payment}.jpg: a director.
        when 'teacher-payments' then private.uuid_or_null(replace(split_part(path, '/', 3), '.jpg', '')) is not null
                                     and split_part(path, '/', 3) like '%.jpg' and file = '' and private.is_director(school)
        else false
    end;
end $$;

-- As in 20261209120000_one_call_writes_2.sql.
create or replace function private.proof_file_first() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    -- Only for whoever may send it: anyone else is refused by the table's policy, with its own answer.
    if private.me() is not null and (private.acts_for(new.school_id, new.student_id) or new.student_id = private.me())
       and not private.file_present(new.file_path) then
        raise exception 'Upload the screenshot before saving it' using errcode = '23514';
    end if;
    return new;
end $$;

-- As in 20261125080000_platform_jobs.sql.
/**
 * Removes the school's card, photos, contacts, health conditions, pickup people and payment
 * screenshots. Attendance and payment records stay, pointing at a nameless person, so the school's
 * counts stay right. A person left with no school has their login queued for deletion too.
 */
create or replace function private.delete_student_data(school uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    nobody uuid;
    login uuid;
begin
    insert into public.person (full_name) values ('—') returning id into nobody;
    -- Files go (by the Edge Function); their rows lose the path.
    insert into public.file_deletion (path)
    select photo_path from public.student_card where school_id = school and student_id = student and photo_path is not null
    union select file_path from public.payment_proof where school_id = school and student_id = student
    on conflict do nothing;
    delete from public.student_card where school_id = school and student_id = student;
    update public.payment_proof set file_path = 'deleted/' || id, student_id = nobody where school_id = school and student_id = student;
    update public.attendance set person_id = nobody where school_id = school and person_id = student;
    update public.enrollment set student_id = nobody where school_id = school and student_id = student;
    update public.student_package set student_id = nobody where school_id = school and student_id = student;
    update public.booking set student_id = nobody where school_id = school and student_id = student;
    update public.registration_fee set student_id = nobody where school_id = school and student_id = student;
    update public.attendance_log set person_id = nobody where school_id = school and person_id = student;
    delete from public.student_card_log where school_id = school and student_id = student;
    delete from public.terms_acceptance where school_id = school and student_id = student;
    delete from public.family_person_child c using public.family_person f where f.id = c.family_person_id and f.school_id = school and c.student_id = student;
    -- A guardian's people who are no longer for any child there go with their photos.
    insert into public.file_deletion (path)
    select f.photo_path from public.family_person f where f.school_id = school and f.photo_path is not null
      and not exists (select 1 from public.family_person_child c where c.family_person_id = f.id) on conflict do nothing;
    delete from public.family_person f where f.school_id = school and not exists (select 1 from public.family_person_child c where c.family_person_id = f.id);
    delete from public.guardian_link where school_id = school and student_id = student;
    delete from public.notification where school_id = school and person_id = student;
    delete from public.membership where school_id = school and person_id = student and role = 'student';
    if not exists (select 1 from public.membership where person_id = student) then
        select user_id into login from public.person where id = student;
        if login is not null then insert into public.login_deletion values (login) on conflict do nothing; end if;
        delete from public.person where id = student;
    end if;
end $$;

-- As in 20261209120000_one_call_writes_2.sql.
/**
 * A director records a teacher payment whose receipt photo is already at `receipt_path`
 * ({school}/teacher-payments/{payment}.jpg: the photo's name is the payment's id). Otherwise as before.
 */
create or replace function public.record_teacher_payment(school uuid, teacher uuid, period_start date, amount numeric, paid_on date,
                                                         method public.teacher_payment_method, note text, receipt_path text) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    payment uuid := private.uuid_or_null(replace(split_part(receipt_path, '/', 3), '.jpg', ''));
begin
    if not private.is_director(record_teacher_payment.school) then
        raise exception 'Only the school''s directors record teacher payments' using errcode = '42501';
    end if;
    if payment is null or receipt_path <> format('%s/teacher-payments/%s.jpg', record_teacher_payment.school, payment)
       or not private.file_present(receipt_path) then
        raise exception 'Upload the receipt before recording the payment' using errcode = '23514';
    end if;
    return public.record_teacher_payment(record_teacher_payment.school, teacher, period_start, amount, paid_on, method, note, payment, true);
end $$;

commit;
