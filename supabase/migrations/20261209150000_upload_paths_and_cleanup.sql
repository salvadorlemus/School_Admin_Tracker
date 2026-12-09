-- Files uploaded before their rows (20261209120000) need what the security review found missing:
--   * deleting a student removes every file under their folders, not only the ones rows point at, and a
--     daily job removes uploads no row points at (a save refused after its upload, a replaced photo);
--   * a path is matched whole, so nothing can be uploaded at a name no row could have;
--   * the old ways of recording a teacher payment's receipt or a paper consent's photo, which skipped the
--     "uploaded first" check, can't be called by the app any more;
--   * a screenshot's file check no longer tells whether some other path exists.

/** Who may upload a file to a path: whoever the path names as its owner. The whole name is matched, one pattern per kind. */
create or replace function private.file_uploadable(path text) returns boolean
    language plpgsql stable security definer set search_path = '' as $$
declare
    id text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    school uuid := private.uuid_or_null(split_part(path, '/', 1));
    owner uuid := private.uuid_or_null(split_part(path, '/', 3));
begin
    -- staff/{person}/{id}.jpg: the person themselves.
    if path ~ ('^staff/' || id || '/' || id || '\.jpg$') then
        return private.uuid_or_null(split_part(path, '/', 2)) = private.me();
    end if;
    if school is null then
        return false;
    end if;
    -- {school}/proofs/{student}/{id}.jpg: the student, their guardian, or a member of that school buying their own tickets.
    if path ~ ('^' || id || '/proofs/' || id || '/' || id || '\.jpg$') then
        return private.acts_for(school, owner) or (owner = private.me() and private.is_member(school));
    end if;
    -- {school}/cards/{student}/{id}.jpg: the student or their guardian, registration included.
    if path ~ ('^' || id || '/cards/' || id || '/' || id || '\.jpg$') then
        return private.acts_for(school, owner, true);
    end if;
    -- {school}/family/{guardian}/{id}.jpg: the guardian, active or registering, at an enabled school.
    if path ~ ('^' || id || '/family/' || id || '/' || id || '\.jpg$') then
        return owner = private.me() and exists (
            select 1 from public.membership m join public.school s on s.id = m.school_id
            where m.school_id = school and m.person_id = owner and m.role = 'guardian' and m.status in ('active', 'invited') and s.enabled);
    end if;
    -- {school}/consents/{student}/{id}.jpg: a director.
    if path ~ ('^' || id || '/consents/' || id || '/' || id || '\.jpg$') then
        return private.is_director(school);
    end if;
    -- {school}/terms/{id}.pdf and {school}/teacher-payments/{payment}.jpg: a director.
    if path ~ ('^' || id || '/terms/' || id || '\.pdf$') or path ~ ('^' || id || '/teacher-payments/' || id || '\.jpg$') then
        return private.is_director(school);
    end if;
    -- {school}/logo/{id}.jpg: the platform admin.
    if path ~ ('^' || id || '/logo/' || id || '\.jpg$') then
        return private.is_platform_admin();
    end if;
    return false;
end $$;

-- A payment screenshot is its image. Its own path is checked first, so the answer never says whether
-- some other path exists (proof_saved refuses a path its ids don't make).
create or replace function private.proof_file_first() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if private.me() is not null and (private.acts_for(new.school_id, new.student_id) or new.student_id = private.me())
       and new.file_path = format('%s/proofs/%s/%s.jpg', new.school_id, new.student_id, new.id)
       and not private.file_present(new.file_path) then
        raise exception 'Upload the screenshot before saving it' using errcode = '23514';
    end if;
    return new;
end $$;

-- ---- Deleting files nobody points at ----

/**
 * Removes the school's card, photos, contacts, health conditions, pickup people and payment
 * screenshots, and every file under the student's own folders. Attendance and payment records stay,
 * pointing at a nameless person. (As in 20261125080000, plus the folders.)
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
    -- Every file under the student's own folders, including ones no row points at any more (an earlier
    -- photo) or ever did (uploaded first, its row then refused): deleting means all of it.
    insert into public.file_deletion (path)
    select o.name from storage.objects o
    where o.bucket_id = 'lyra' and (o.name like school || '/cards/' || student || '/%' or o.name like school || '/proofs/' || student || '/%'
                                    or o.name like school || '/consents/' || student || '/%')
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

/**
 * Daily: files uploaded more than a day ago that no row points at (a save refused after its upload, an
 * earlier photo replaced by a new one) are queued for the worker to delete. Every column that names a
 * file is listed here; a new one must be added.
 */
create or replace function private.sweep_unused_files() returns integer
    language sql security definer set search_path = '' as $$
    with gone as (
        insert into public.file_deletion (path)
        select o.name from storage.objects o
        where o.bucket_id = 'lyra' and o.created_at < now() - interval '1 day'
          and not exists (select 1 from public.student_card k where k.photo_path = o.name)
          and not exists (select 1 from public.family_person f where f.photo_path = o.name)
          and not exists (select 1 from public.staff_card c where c.photo_path = o.name)
          and not exists (select 1 from public.payment_proof p where p.file_path = o.name)
          and not exists (select 1 from public.terms t where t.file_path = o.name)
          and not exists (select 1 from public.school s where s.logo_path = o.name)
          and not exists (select 1 from public.teacher_payment p where p.receipt_path = o.name)
          and not exists (select 1 from public.guardian_consent g where g.file_path = o.name)
        on conflict do nothing
        returning 1
    )
    select count(*)::integer from gone
$$;

select cron.schedule('lyra-unused-files', '45 9 * * *', 'select private.sweep_unused_files()');

-- ---- The old receipt and consent calls ----

/**
 * A director records a teacher payment, with its receipt photo already at `receipt_path`
 * ({school}/teacher-payments/{payment}.jpg: the photo's name is the payment's id), or without one (null).
 */
create or replace function public.record_teacher_payment(school uuid, teacher uuid, period_start date, amount numeric, paid_on date,
                                                         method public.teacher_payment_method, note text, receipt_path text) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    payment uuid := coalesce(private.uuid_or_null(replace(split_part(receipt_path, '/', 3), '.jpg', '')), gen_random_uuid());
begin
    if not private.is_director(record_teacher_payment.school) then
        raise exception 'Only the school''s directors record teacher payments' using errcode = '42501';
    end if;
    if receipt_path is not null and (receipt_path <> format('%s/teacher-payments/%s.jpg', record_teacher_payment.school, payment)
                                     or not private.file_present(receipt_path)) then
        raise exception 'Upload the receipt before recording the payment' using errcode = '23514';
    end if;
    return public.record_teacher_payment(record_teacher_payment.school, teacher, period_start, amount, paid_on, method, note, payment,
                                         receipt_path is not null);
end $$;

-- The app records payments and paper consents only through the calls that check the file is there.
revoke execute on function public.record_teacher_payment(uuid, uuid, date, numeric, date, public.teacher_payment_method, text, uuid, boolean)
    from public, anon, authenticated;
revoke execute on function public.record_paper_consent(uuid, uuid, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function private.sweep_unused_files() from public, anon, authenticated;
