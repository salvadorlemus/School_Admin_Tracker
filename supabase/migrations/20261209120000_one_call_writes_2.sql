-- The rest of the actions the app saved in pieces, each now whole or not at all:
--   * cards (a student's, a staff member's), registration (a card, the guardian's family) and the
--     admin's school details are one call each. These run as the caller (security invoker), so the
--     tables' own access policies and grants still decide what's allowed, as when the app wrote them
--     one by one; the call only makes the writes one transaction.
--   * a función and its line-up are one call;
--   * files go up first: a photo, a payment screenshot, a signed consent form or a teacher payment's
--     receipt is uploaded to its path,
--     and only then does a row point at it. Before, the row came first, so a failed upload left a
--     screenshot with no image or replaced a card's photo with a missing one. A path's owner may now
--     upload to it before its row exists; reading still needs the row (private.file_readable).

/** A path segment as a uuid, or null when it isn't one (so a malformed path is refused, never an error). */
create or replace function private.uuid_or_null(segment text) returns uuid
    language sql immutable set search_path = '' as $$
    select case when segment ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then segment::uuid end
$$;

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
        -- {school}/proofs/{student}/{id}.jpg: the student, their guardian, or a teacher buying their own tickets.
        when 'proofs' then owner is not null and private.uuid_or_null(replace(file, '.jpg', '')) is not null
                           and (private.acts_for(school, owner) or owner = private.me())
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

/** Whether a file is in the bucket. */
create or replace function private.file_present(path text) returns boolean
    language sql stable security definer set search_path = '' as $$
    select exists (select 1 from storage.objects o where o.bucket_id = 'lyra' and o.name = path)
$$;

-- A payment screenshot is its image: someone signed in saves the row only once the image is uploaded.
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

create trigger proof_file_first before insert on payment_proof
    for each row execute function private.proof_file_first();

-- ---- Cards ----

/**
 * A student's card edited at a school, in one call: its details (and a new photo's path, once uploaded),
 * an adult's emergency contacts as listed (`contacts` null leaves them), and the person's own phone.
 * `card`: name, birth, health, photo_path.
 */
create or replace function public.save_card_edit(school uuid, student uuid, card jsonb, contacts jsonb, own_phone text) returns void
    language plpgsql security invoker set search_path = '' as $$
declare
    edited uuid;
begin
    update public.student_card k
    set full_name = btrim(card->>'name'), birth_date = nullif(card->>'birth', '')::date,
        health_notes = nullif(btrim(coalesce(card->>'health', '')), ''), declared_at = now(),
        photo_path = coalesce(card->>'photo_path', k.photo_path)
    where k.school_id = save_card_edit.school and k.student_id = save_card_edit.student
    returning k.id into edited;
    if edited is null then
        raise exception 'That card isn''t yours to edit' using errcode = '42501';
    end if;
    if contacts is not null then
        delete from public.emergency_contact e where e.card_id = edited;
        insert into public.emergency_contact (card_id, name, relation, phone)
        select edited, c->>'name', c->>'relation', c->>'phone' from jsonb_array_elements(contacts) c;
    end if;
    if own_phone is not null then
        update public.person p set phone = nullif(btrim(own_phone), '') where p.id = private.me();
    end if;
end $$;

/**
 * A new student's card while registering, in one call: the card (with its photo's path, once uploaded),
 * an adult's emergency contacts and their own phone. Returns the card's id.
 */
create or replace function public.register_card(school uuid, student uuid, card jsonb, contacts jsonb, own_phone text) returns uuid
    language plpgsql security invoker set search_path = '' as $$
declare
    made uuid;
begin
    insert into public.student_card (school_id, student_id, full_name, birth_date, health_notes, photo_path)
    values (school, student, btrim(card->>'name'), nullif(card->>'birth', '')::date,
            nullif(btrim(coalesce(card->>'health', '')), ''), card->>'photo_path')
    returning id into made;
    insert into public.emergency_contact (card_id, name, relation, phone)
    select made, c->>'name', c->>'relation', c->>'phone' from jsonb_array_elements(coalesce(contacts, '[]'::jsonb)) c;
    if nullif(btrim(coalesce(own_phone, '')), '') is not null then
        update public.person p set phone = btrim(own_phone) where p.id = private.me();
    end if;
    return made;
end $$;

/**
 * A guardian's people at a school while registering, in one call, each with the children they're for.
 * `people`: [{name, relation, phone, photo_path, emergency, pickup, consent, kids: [student ids]}].
 */
create or replace function public.save_family(school uuid, people jsonb) returns void
    language plpgsql security invoker set search_path = '' as $$
declare
    one jsonb;
    made uuid;
begin
    for one in select * from jsonb_array_elements(people) loop
        insert into public.family_person (school_id, guardian_id, name, relation, phone, photo_path, is_emergency, can_pick_up, consent_at)
        values (school, private.me(), one->>'name', one->>'relation', nullif(one->>'phone', ''), one->>'photo_path',
                coalesce((one->>'emergency')::boolean, false), coalesce((one->>'pickup')::boolean, false),
                case when coalesce((one->>'consent')::boolean, false) then now() end)
        returning id into made;
        insert into public.family_person_child (family_person_id, student_id)
        select made, k::uuid from jsonb_array_elements_text(one->'kids') k;
    end loop;
end $$;

/**
 * A teacher's or director's own card, in one call: their name and phone, health notes, a new photo's path
 * (once uploaded) and their emergency contacts as listed. `card`: name, phone, health, photo_path.
 */
create or replace function public.save_staff_card(card jsonb, contacts jsonb) returns void
    language plpgsql security invoker set search_path = '' as $$
declare
    me uuid := private.me();
begin
    update public.person p set full_name = btrim(card->>'name'), phone = nullif(btrim(coalesce(card->>'phone', '')), '') where p.id = me;
    update public.staff_card s
    set health_notes = nullif(btrim(coalesce(card->>'health', '')), ''), photo_path = coalesce(card->>'photo_path', s.photo_path)
    where s.person_id = me;
    if not found then
        insert into public.staff_card (person_id, health_notes, photo_path)
        values (me, nullif(btrim(coalesce(card->>'health', '')), ''), card->>'photo_path');
    end if;
    delete from public.staff_emergency_contact e where e.person_id = me;
    insert into public.staff_emergency_contact (person_id, name, relation, phone)
    select me, c->>'name', c->>'relation', c->>'phone' from jsonb_array_elements(coalesce(contacts, '[]'::jsonb)) c;
end $$;

-- ---- A paper consent with its photo uploaded first ----

/** A director records a paper consent; the signed form's photo, when there is one, is already at `photo_path`. */
create or replace function public.record_paper_consent(school uuid, student uuid, guardian_name text, leaves_alone boolean, photo_path text) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    saved uuid := gen_random_uuid();
begin
    if not private.is_director(record_paper_consent.school) then
        raise exception 'Only a director records a paper consent' using errcode = '42501';
    end if;
    if not exists (select 1 from public.membership m where m.school_id = record_paper_consent.school and m.person_id = record_paper_consent.student and m.own_account) then
        raise exception 'Only for a minor with their own account' using errcode = '22023';
    end if;
    if private.latest_terms(record_paper_consent.school) is null or length(btrim(coalesce(guardian_name, ''))) = 0 then
        raise exception 'The guardian''s name and the school''s terms are needed' using errcode = '22023';
    end if;
    -- The photo's name is the consent's id: {school}/consents/{student}/{id}.jpg.
    if photo_path is not null then
        saved := private.uuid_or_null(replace(split_part(photo_path, '/', 4), '.jpg', ''));
        if saved is null or photo_path <> format('%s/consents/%s/%s.jpg', record_paper_consent.school, record_paper_consent.student, saved)
           or not private.file_present(photo_path) then
            raise exception 'Upload the signed form''s photo first' using errcode = '23514';
        end if;
    end if;
    insert into public.guardian_consent (id, school_id, student_id, guardian_name, method, terms_id, leaves_alone, file_path, consented_at, recorded_by)
    values (saved, record_paper_consent.school, record_paper_consent.student, btrim(guardian_name), 'paper', private.latest_terms(record_paper_consent.school),
            leaves_alone, photo_path, now(), private.me());
    update public.membership set leaves_alone = record_paper_consent.leaves_alone
    where school_id = record_paper_consent.school and person_id = record_paper_consent.student and role = 'student';
    perform private.complete_registration(record_paper_consent.school, record_paper_consent.student);
end $$;

-- ---- A teacher payment with its receipt uploaded first ----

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

-- ---- A función and its line-up ----

/** A función and its slots, and one slot's line-up when given (`slot` null: none), in one call. Returns the función's id. */
create or replace function public.save_showcase_with_line_up(requested_school uuid, showcase_id uuid, name text, slots jsonb,
                                                             slot uuid, performers jsonb) returns uuid
    language plpgsql security invoker set search_path = '' as $$
declare
    saved uuid := public.save_showcase(requested_school, showcase_id, name, slots);
begin
    if slot is not null then
        perform public.save_showcase_performers(slot, performers);
    end if;
    return saved;
end $$;

-- ---- The admin's schools ----

/** A new school with its first director (invited) and its billing details, in one call. Returns its id. `billing`: billing_day, trial_ends, tax_details, notes. */
create or replace function public.admin_create_school_with_billing(name text, director_name text, director_email text, time_zone text,
                                                                   monthly_fee numeric, billing jsonb) returns uuid
    language plpgsql security invoker set search_path = '' as $$
declare
    made uuid := public.admin_create_school(name, director_name, director_email, time_zone, monthly_fee);
begin
    update public.school_billing b
    set billing_day = (billing->>'billing_day')::smallint, trial_ends = nullif(billing->>'trial_ends', '')::date,
        tax_details = nullif(billing->>'tax_details', ''), notes = nullif(billing->>'notes', '')
    where b.school_id = made;
    return made;
end $$;

/** A school's name, time zone and billing details, in one call. `billing`: monthly_fee, billing_day, trial_ends, tax_details, notes. */
create or replace function public.admin_save_school(school uuid, name text, time_zone text, billing jsonb) returns void
    language plpgsql security invoker set search_path = '' as $$
begin
    update public.school s set name = admin_save_school.name, time_zone = admin_save_school.time_zone where s.id = school;
    if not found then
        raise exception 'Only the platform admin edits a school' using errcode = '42501';
    end if;
    update public.school_billing b
    set monthly_fee = (billing->>'monthly_fee')::numeric, billing_day = (billing->>'billing_day')::smallint,
        trial_ends = nullif(billing->>'trial_ends', '')::date, tax_details = nullif(billing->>'tax_details', ''),
        notes = nullif(billing->>'notes', '')
    where b.school_id = school;
end $$;

-- ---- Privileges ----

revoke execute on function private.uuid_or_null(text), private.file_present(text), private.proof_file_first() from public, anon, authenticated;
revoke execute on function public.save_card_edit(uuid, uuid, jsonb, jsonb, text), public.register_card(uuid, uuid, jsonb, jsonb, text),
    public.save_family(uuid, jsonb), public.save_staff_card(jsonb, jsonb),
    public.record_paper_consent(uuid, uuid, text, boolean, text),
    public.record_teacher_payment(uuid, uuid, date, numeric, date, public.teacher_payment_method, text, text),
    public.save_showcase_with_line_up(uuid, uuid, text, jsonb, uuid, jsonb),
    public.admin_create_school_with_billing(text, text, text, text, numeric, jsonb), public.admin_save_school(uuid, text, text, jsonb)
    from public, anon;
grant execute on function public.save_card_edit(uuid, uuid, jsonb, jsonb, text), public.register_card(uuid, uuid, jsonb, jsonb, text),
    public.save_family(uuid, jsonb), public.save_staff_card(jsonb, jsonb),
    public.record_paper_consent(uuid, uuid, text, boolean, text),
    public.record_teacher_payment(uuid, uuid, date, numeric, date, public.teacher_payment_method, text, text),
    public.save_showcase_with_line_up(uuid, uuid, text, jsonb, uuid, jsonb),
    public.admin_create_school_with_billing(text, text, text, text, numeric, jsonb), public.admin_save_school(uuid, text, text, jsonb)
    to authenticated;
