-- Minors with their own account (rule 29, owner's decisions 2026-12-02).
--
-- A minor can have their own login and use the app like an adult student (their card, classes,
-- check-in, payments, notices), from an age each school sets (14 unless it changes it). Their data
-- still needs their parent's or guardian's consent (Mexico's LFPDPPP), given without an account:
-- by an emailed link (the guardian reads the school's terms to the last page and accepts for the
-- minor) or on paper (a director records it, with a photo of the signed form). Until the consent for
-- the school's latest terms is in, the minor can't use that school; new terms ask the guardian again.
-- The guardian also says whether the minor may leave the school alone, which teachers see. Payment
-- emails go to the minor and to the guardian; a deletion request is confirmed by the guardian; on
-- their 18th birthday the minor simply becomes an adult student, with the same account.

-- ---- The school's age, and the minor's own account ----

alter table school add column own_account_age smallint not null default 14 check (own_account_age between 10 and 17);
alter table membership add column own_account boolean not null default false;
alter table membership add column leaves_alone boolean not null default false;
alter table membership add constraint own_account_is_a_minor check (not own_account or (role = 'student' and minor));

/** A director sets from what age the school's minors can have their own account. */
create or replace function public.set_own_account_age(school uuid, age integer) returns void
    language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_director(set_own_account_age.school) then
        raise exception 'Only a director sets it' using errcode = '42501';
    end if;
    update public.school set own_account_age = age where id = set_own_account_age.school;
end $$;

-- ---- The guardian's consent ----

create table guardian_consent (
    id              uuid primary key default gen_random_uuid(),
    school_id       uuid not null references school on delete cascade,
    student_id      uuid not null references person on delete cascade,
    guardian_name   text not null check (length(btrim(guardian_name)) between 1 and 200),
    guardian_email  text check (guardian_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    method          text not null check (method in ('email', 'paper')),
    /** The terms version it consents to: set when it's given. */
    terms_id        uuid references terms on delete cascade,
    leaves_alone    boolean not null default false,
    /** A paper consent's photo of the signed form. */
    file_path       text,
    token_hash      bytea unique,
    expires_at      timestamptz,
    consented_at    timestamptz,
    recorded_by     uuid references person,
    created_at      timestamptz not null default now(),
    check (method = 'paper' or guardian_email is not null),
    check (file_path is null or file_path = school_id::text || '/consents/' || student_id::text || '/' || id::text || '.jpg')
);
create index on guardian_consent (school_id, student_id);

alter table guardian_consent enable row level security;
-- The directors and the minor read it (never the link's hash: it's not granted).
create policy "directors and the minor read consents" on guardian_consent for select to authenticated
    using (private.is_director(school_id) or private.acts_for(school_id, student_id, true));
grant select (id, school_id, student_id, guardian_name, guardian_email, method, terms_id, leaves_alone, file_path, expires_at,
    consented_at, recorded_by, created_at) on guardian_consent to authenticated;

/**
 * Whether a minor with their own account has their guardian's consent for the school's latest terms:
 * given by email or on paper, or by a guardian of theirs accepting in the app.
 */
create or replace function private.consent_ok(school uuid, student uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
    select not exists (select 1 from public.membership m where m.school_id = consent_ok.school and m.person_id = consent_ok.student
                       and m.role = 'student' and m.own_account)
        or private.latest_terms(consent_ok.school) is null
        or exists (select 1 from public.guardian_consent c where c.school_id = consent_ok.school and c.student_id = consent_ok.student
                   and c.consented_at is not null and c.terms_id = private.latest_terms(consent_ok.school))
        or exists (select 1 from public.terms_acceptance a join public.guardian_link g on g.school_id = a.school_id and g.student_id = a.student_id
                   and g.guardian_id = a.accepted_by
                   where a.school_id = consent_ok.school and a.student_id = consent_ok.student and a.terms_id = private.latest_terms(consent_ok.school))
$$;

-- The terms count as accepted only with the guardian's consent too.
create or replace function private.terms_ok(school uuid, student uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
    select (private.latest_terms(school) is null
        or exists (select 1 from public.terms_acceptance a where a.terms_id = private.latest_terms(school) and a.student_id = student))
        and private.consent_ok(school, student)
$$;

/** Emails the guardian a consent link (7 days; an earlier pending one stops working). */
create or replace function private.issue_consent(school uuid, student uuid, guardian_name text, guardian_email text) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
    update public.guardian_consent set expires_at = now()
    where school_id = issue_consent.school and student_id = issue_consent.student and method = 'email' and consented_at is null and expires_at > now();
    insert into public.guardian_consent (school_id, student_id, guardian_name, guardian_email, method, token_hash, expires_at, recorded_by)
    values (issue_consent.school, issue_consent.student, btrim(issue_consent.guardian_name), lower(btrim(issue_consent.guardian_email)), 'email',
            extensions.digest(token, 'sha256'), now() + interval '7 days', private.me());
    insert into public.email_outbox (to_email, school_id, kind, vars)
    values (lower(btrim(issue_consent.guardian_email)), issue_consent.school, 'guardian_consent',
            jsonb_build_object('token', token, 'guardian_name', btrim(issue_consent.guardian_name),
                               'student_name', (select p.full_name from public.person p where p.id = issue_consent.student),
                               'school_name', (select s.name from public.school s where s.id = issue_consent.school),
                               'terms_path', (select t.file_path from public.terms t where t.id = private.latest_terms(issue_consent.school))));
end $$;

/**
 * A director registers a minor with their own account: the minor's invitation goes to their email,
 * and the guardian's consent link to the guardian's (or, with no guardian email, the consent comes on paper).
 */
create or replace function public.invite_own_account(school uuid, email text, full_name text, payment_day smallint,
                                                     guardian_name text, guardian_email text default null) returns void
    language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
    who uuid;
    member uuid;
    inviter text := (select p.full_name from public.person p where p.id = private.me());
begin
    if not private.is_director(invite_own_account.school) then
        raise exception 'Only the school''s directors register students' using errcode = '42501';
    end if;
    if invite_own_account.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(btrim(invite_own_account.full_name)) = 0
       or length(btrim(coalesce(invite_own_account.guardian_name, ''))) = 0 or invite_own_account.payment_day is null then
        raise exception 'The minor''s email and name, their payment day and their guardian''s name are needed' using errcode = '22023';
    end if;
    if invite_own_account.guardian_email is not null and lower(btrim(invite_own_account.guardian_email)) = lower(btrim(invite_own_account.email)) then
        raise exception 'The guardian''s email must be their own' using errcode = '22023';
    end if;
    who := private.person_by_email(invite_own_account.email);
    if who is null then
        insert into public.person (full_name) values (btrim(invite_own_account.full_name)) returning id into who;
    end if;
    insert into public.membership (school_id, person_id, role, minor, own_account, payment_day)
    values (invite_own_account.school, who, 'student', true, true, invite_own_account.payment_day)
    on conflict (school_id, person_id, role) do update set minor = true, own_account = true,
        status = case when public.membership.status = 'inactive' then 'invited' else public.membership.status end
    returning id into member;
    perform private.issue_invitation(member, invite_own_account.email, inviter);
    if nullif(btrim(coalesce(invite_own_account.guardian_email, '')), '') is not null then
        perform private.issue_consent(invite_own_account.school, who, invite_own_account.guardian_name, invite_own_account.guardian_email);
    else
        -- Waiting for the paper form: the guardian's name is kept for it.
        insert into public.guardian_consent (school_id, student_id, guardian_name, method, recorded_by)
        values (invite_own_account.school, who, btrim(invite_own_account.guardian_name), 'paper', private.me());
    end if;
end $$;

/** A director gives a minor registered with their guardian their own account (the guardian keeps theirs). */
create or replace function public.give_own_account(membership uuid, email text) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    m public.membership;
begin
    select * into m from public.membership where id = give_own_account.membership;
    if m.id is null or not private.is_director(m.school_id) then
        raise exception 'Only the school''s directors do it' using errcode = '42501';
    end if;
    if m.role <> 'student' or not m.minor or m.own_account then
        raise exception 'Only a minor without their own account' using errcode = '22023';
    end if;
    if exists (select 1 from public.person where id = m.person_id and user_id is not null)
       or (private.person_by_email(email) is not null and private.person_by_email(email) <> m.person_id) then
        raise exception 'That email already has another login' using errcode = '22023';
    end if;
    update public.membership set own_account = true where id = m.id;
    perform private.issue_invitation(m.id, email, (select p.full_name from public.person p where p.id = private.me()));
end $$;

/** A director sends the guardian's consent link again, to the address on file or a new one. */
create or replace function public.resend_consent(school uuid, student uuid, guardian_name text, guardian_email text) returns void
    language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_director(resend_consent.school) then
        raise exception 'Only the school''s directors do it' using errcode = '42501';
    end if;
    if not exists (select 1 from public.membership m where m.school_id = resend_consent.school and m.person_id = resend_consent.student and m.own_account) then
        raise exception 'Only for a minor with their own account' using errcode = '22023';
    end if;
    perform private.issue_consent(resend_consent.school, resend_consent.student, guardian_name, guardian_email);
end $$;

/**
 * A director records a consent signed on paper, for the school's latest terms: the guardian's name,
 * whether the minor may leave alone, and optionally a photo of the form (uploaded right after,
 * to the path this returns).
 */
create or replace function public.record_paper_consent(school uuid, student uuid, guardian_name text, leaves_alone boolean, with_photo boolean) returns text
    language plpgsql security definer set search_path = '' as $$
declare
    saved uuid := gen_random_uuid();
    path text;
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
    path := case when with_photo then format('%s/consents/%s/%s.jpg', record_paper_consent.school, record_paper_consent.student, saved) end;
    insert into public.guardian_consent (id, school_id, student_id, guardian_name, method, terms_id, leaves_alone, file_path, consented_at, recorded_by)
    values (saved, record_paper_consent.school, record_paper_consent.student, btrim(guardian_name), 'paper', private.latest_terms(record_paper_consent.school),
            leaves_alone, path, now(), private.me());
    update public.membership set leaves_alone = record_paper_consent.leaves_alone
    where school_id = record_paper_consent.school and person_id = record_paper_consent.student and role = 'student';
    perform private.complete_registration(record_paper_consent.school, record_paper_consent.student);
    return path;
end $$;

-- ---- The consent page (no login): the Edge Function calls these with the secret key ----

/** What the consent page shows, before anything is spent. */
create or replace function public.consent_peek(token text) returns jsonb
    language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('ok', c.consented_at is null and c.expires_at > now(), 'used', c.consented_at is not null,
                              'expired', c.expires_at <= now(), 'school', s.name, 'student', p.full_name, 'guardian', c.guardian_name,
                              'terms_path', (select t.file_path from public.terms t where t.id = private.latest_terms(c.school_id)))
    from public.guardian_consent c join public.school s on s.id = c.school_id join public.person p on p.id = c.student_id
    where c.token_hash = extensions.digest(token, 'sha256')
$$;

/** The guardian gives their consent (for the school's latest terms) and says whether the minor may leave alone. */
create or replace function public.consent_give(token text, leaves_alone boolean) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    c public.guardian_consent;
begin
    select * into c from public.guardian_consent where token_hash = extensions.digest(token, 'sha256') for update;
    if c.id is null or c.consented_at is not null or c.expires_at <= now() then
        raise exception 'This link has expired or was already used' using errcode = 'P0001';
    end if;
    update public.guardian_consent set consented_at = now(), terms_id = private.latest_terms(c.school_id), leaves_alone = consent_give.leaves_alone
    where id = c.id;
    update public.membership set leaves_alone = consent_give.leaves_alone
    where school_id = c.school_id and person_id = c.student_id and role = 'student';
    perform private.complete_registration(c.school_id, c.student_id);
    perform private.notify_directors(c.school_id, 'consent_given', jsonb_build_object('student_id', c.student_id));
end $$;

-- Registration completes for the minor themselves (not only when they're the one acting).
create or replace function private.complete_registration(school uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
begin
    if exists (select 1 from public.student_card where school_id = school and student_id = student and declared_at is not null)
        and private.terms_ok(school, student) then
        update public.membership set status = 'active'
        where school_id = school and person_id = student and role = 'student' and status = 'invited';
        -- The guardian who did it is registered too.
        update public.membership m set status = 'active'
        where m.school_id = school and m.person_id = private.me() and m.role = 'guardian' and m.status = 'invited'
          and exists (select 1 from public.guardian_link g where g.school_id = school and g.guardian_id = m.person_id and g.student_id = student);
    end if;
end $$;

-- New terms: every own-account minor's guardian is asked again, by email (paper ones by the school).
create or replace function private.ask_consent_again() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    last record;
begin
    for last in
        select distinct on (c.student_id) c.student_id, c.guardian_name, c.guardian_email
        from public.guardian_consent c join public.membership m on m.school_id = c.school_id and m.person_id = c.student_id and m.own_account and m.status <> 'inactive'
        where c.school_id = new.school_id and c.method = 'email'
        order by c.student_id, c.created_at desc
    loop
        perform private.issue_consent(new.school_id, last.student_id, last.guardian_name, last.guardian_email);
    end loop;
    return new;
end $$;
create trigger ask_consent_again after insert on terms for each row execute function private.ask_consent_again();

-- ---- Their age: the school's minimum, checked against the card's birth date ----

create or replace function private.own_account_age_ok() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if new.birth_date is not null and exists (
        select 1 from public.membership m join public.school s on s.id = m.school_id
        where m.school_id = new.school_id and m.person_id = new.student_id and m.role = 'student' and m.own_account
          and new.birth_date + make_interval(years => s.own_account_age) > private.school_today(s.id)) then
        raise exception 'Too young for their own account at this school: they register with their guardian' using errcode = '22023';
    end if;
    return new;
end $$;
create trigger own_account_age before insert or update of birth_date on student_card for each row execute function private.own_account_age_ok();

-- ---- Notices reach the minor with their own account (and their guardians, when they have any) ----

create or replace function private.notify_student(school uuid, student uuid, kind text, vars jsonb default '{}', email boolean default false) returns void
    language sql security definer set search_path = '' as $$
    insert into public.notification (person_id, school_id, kind, vars, email)
    select who, school, kind, vars || jsonb_build_object('student_id', student), email from (
        select m.person_id as who from public.membership m
        where m.school_id = school and m.person_id = student and m.role = 'student' and (not m.minor or m.own_account) and m.status <> 'inactive'
        union
        select g.guardian_id from public.guardian_link g join public.membership m on m.school_id = g.school_id and m.person_id = g.student_id
        where g.school_id = school and g.student_id = student and m.minor) recipients
$$;

-- ---- Payment emails to the guardian too; deletion confirmed by the guardian ----

create or replace function private.email_notification() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    guardian text;
begin
    perform private.queue_email(new.person_id, new.school_id, new.kind, new.vars);
    -- A minor with their own account: their guardian gets a copy (the latest address given).
    select c.guardian_email into guardian from public.guardian_consent c
    join public.membership m on m.school_id = c.school_id and m.person_id = c.student_id and m.own_account
    where c.school_id = new.school_id and c.student_id = new.person_id and c.guardian_email is not null
    order by c.created_at desc limit 1;
    if guardian is not null then
        insert into public.email_outbox (to_email, school_id, kind, vars)
        values (guardian, new.school_id, new.kind, new.vars || jsonb_build_object('school_name', (select s.name from public.school s where s.id = new.school_id)));
    end if;
    update public.notification set emailed_at = now() where id = new.id;
    return new;
end $$;

/** A request whose link went to the minor's guardian: the only kind confirmed without a login. */
alter table deletion_request add column for_guardian boolean not null default false;

create or replace function public.request_data_deletion(school uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    token text := encode(extensions.gen_random_bytes(24), 'hex');
    guardian text;
begin
    if not private.acts_for(request_data_deletion.school, student, true) then
        raise exception 'Only the student (or their guardian) asks for it' using errcode = '42501';
    end if;
    -- A minor with their own account asks; their guardian confirms (the latest address given).
    select c.guardian_email into guardian from public.guardian_consent c
    join public.membership m on m.school_id = c.school_id and m.person_id = c.student_id and m.own_account
    where c.school_id = request_data_deletion.school and c.student_id = request_data_deletion.student and c.guardian_email is not null
    order by c.created_at desc limit 1;
    insert into public.deletion_request (school_id, student_id, token_hash, requested_by, for_guardian)
    values (request_data_deletion.school, student, extensions.digest(token, 'sha256'), private.me(), guardian is not null);
    if guardian is not null then
        insert into public.email_outbox (to_email, school_id, kind, vars)
        values (guardian, request_data_deletion.school, 'deletion_link_guardian',
                jsonb_build_object('token', token, 'student_id', student, 'student_name', (select p.full_name from public.person p where p.id = student),
                                   'school_name', (select s.name from public.school s where s.id = request_data_deletion.school)));
    else
        perform private.queue_email(private.me(), request_data_deletion.school, 'deletion_link', jsonb_build_object('token', token, 'student_id', student));
    end if;
end $$;

/**
 * The guardian (no login) confirms a deletion their minor asked for: only a request whose link went to
 * them, for a minor who still has their own account. The Edge Function calls it with the secret key;
 * every other deletion link is confirmed signed in (confirm_data_deletion).
 */
create or replace function public.guardian_confirm_deletion(token text) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    r public.deletion_request;
begin
    select * into r from public.deletion_request where token_hash = extensions.digest(token, 'sha256') for update;
    if r.id is null or not r.for_guardian or r.confirmed_at is not null or r.expires_at < now()
       or not exists (select 1 from public.membership m where m.school_id = r.school_id and m.person_id = r.student_id and m.own_account) then
        raise exception 'This link has expired or was already used' using errcode = 'P0001';
    end if;
    update public.deletion_request set confirmed_at = now() where id = r.id;
    perform private.delete_student_data(r.school_id, r.student_id);
end $$;

-- Deleting a student's data takes their guardian's consents (and the paper photos) with it.
create or replace function private.forget_consents() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    insert into public.file_deletion (path)
    select file_path from public.guardian_consent where school_id = old.school_id and student_id = old.student_id and file_path is not null
    on conflict do nothing;
    delete from public.guardian_consent where school_id = old.school_id and student_id = old.student_id;
    return old;
end $$;
create trigger forget_consents after delete on student_card for each row execute function private.forget_consents();

-- ---- Turning 18: an own-account minor just becomes an adult student ----

create or replace function private.notify_turning_18() returns integer
    language plpgsql security definer set search_path = '' as $$
declare
    made integer;
begin
    -- With their own account: the same login carries on as an adult; the directors are told.
    with grown as (
        update public.membership m set minor = false, own_account = false, leaves_alone = false
        from public.student_card k
        where k.school_id = m.school_id and k.student_id = m.person_id and m.role = 'student' and m.own_account and m.status = 'active'
          and k.birth_date is not null and (k.birth_date + interval '18 years')::date <= private.school_today(k.school_id)
        returning m.school_id, m.person_id)
    select count(*) into made from grown, lateral private.notify_directors(grown.school_id, 'turned_adult', jsonb_build_object('student_id', grown.person_id));
    -- Registered by their guardian: the directors are invited to register them again as adults (rule 22).
    with grown as (
        select k.school_id, k.student_id from public.student_card k
        join public.membership m on m.school_id = k.school_id and m.person_id = k.student_id and m.role = 'student' and m.minor and not m.own_account and m.status = 'active'
        where k.birth_date is not null and (k.birth_date + interval '18 years')::date = private.school_today(k.school_id))
    select made + count(*) into made from grown, lateral private.notify_directors(grown.school_id, 'turns_18', jsonb_build_object('student_id', grown.student_id));
    return made;
end $$;

-- ---- The paper form's photo: the director who recorded it uploads it; the directors open it ----

create or replace function private.file_readable(path text) returns boolean
    language sql stable security definer set search_path = '' as $$
    select case split_part(path, '/', 2)
        when 'proofs' then exists (select 1 from public.payment_proof p where p.file_path = path and private.can_read_proof(p))
        when 'cards' then exists (select 1 from public.student_card k where k.photo_path = path and private.can_read_card(k.school_id, k.student_id))
        when 'family' then exists (select 1 from public.family_person f where f.photo_path = path and private.family_reader(f.id))
        when 'terms' then exists (select 1 from public.terms t where t.file_path = path
                                  and (private.is_member(t.school_id) or exists (select 1 from public.membership m
                                       where m.school_id = t.school_id and m.person_id = private.me() and m.status = 'invited')))
        when 'logo' then exists (select 1 from public.school s where s.logo_path = path)
        when 'teacher-payments' then exists (select 1 from public.teacher_payment p where p.receipt_path = path
                                             and (private.is_director(p.school_id) or p.teacher_id = private.me()))
        when 'consents' then exists (select 1 from public.guardian_consent c where c.file_path = path and private.is_director(c.school_id))
        else split_part(path, '/', 1) = 'staff' and exists (select 1 from public.staff_card c where c.photo_path = path and private.can_read_staff(c.person_id))
    end
$$;

create or replace function private.file_uploadable(path text) returns boolean
    language sql stable security definer set search_path = '' as $$
    select case split_part(path, '/', 2)
        when 'proofs' then exists (select 1 from public.payment_proof p where p.file_path = path and p.created_by = private.me())
        when 'cards' then exists (select 1 from public.student_card k where k.photo_path = path and private.acts_for(k.school_id, k.student_id, true))
        when 'family' then exists (select 1 from public.family_person f where f.photo_path = path and f.guardian_id = private.me())
        when 'terms' then exists (select 1 from public.terms t where t.file_path = path and private.is_director(t.school_id))
        when 'logo' then exists (select 1 from public.school s where s.logo_path = path) and private.is_platform_admin()
        when 'teacher-payments' then exists (select 1 from public.teacher_payment p where p.receipt_path = path and p.recorded_by = private.me())
        when 'consents' then exists (select 1 from public.guardian_consent c where c.file_path = path and c.recorded_by = private.me())
        else split_part(path, '/', 1) = 'staff' and split_part(path, '/', 2) = private.me()::text
             and exists (select 1 from public.staff_card c where c.photo_path = path and c.person_id = private.me())
    end
$$;

-- ---- Privileges ----

revoke execute on function private.consent_ok(uuid, uuid), private.issue_consent(uuid, uuid, text, text), private.ask_consent_again(),
    private.own_account_age_ok(), private.forget_consents() from public, anon, authenticated;
revoke execute on function public.consent_peek(text), public.consent_give(text, boolean) from public, anon, authenticated;
revoke execute on function public.guardian_confirm_deletion(text) from public, anon, authenticated;
grant execute on function public.consent_peek(text), public.consent_give(text, boolean), public.guardian_confirm_deletion(text) to service_role;
revoke execute on function public.set_own_account_age(uuid, integer), public.invite_own_account(uuid, text, text, smallint, text, text),
    public.give_own_account(uuid, text), public.resend_consent(uuid, uuid, text, text),
    public.record_paper_consent(uuid, uuid, text, boolean, boolean) from public, anon;
grant execute on function public.set_own_account_age(uuid, integer), public.invite_own_account(uuid, text, text, smallint, text, text),
    public.give_own_account(uuid, text), public.resend_consent(uuid, uuid, text, text),
    public.record_paper_consent(uuid, uuid, text, boolean, boolean) to authenticated;
