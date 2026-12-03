-- Two holes in minors with their own account (rule 29), found after it shipped:
--
-- 1. Their birth date, which they type on their card, made them an adult on its own: a minor could
--    make themselves one (and leave their guardian out). Now the 18th birthday only tells the
--    directors, who confirm the change to adult (`confirm_adult`); and once on the card, an
--    own-account minor's birth date doesn't change.
-- 2. With no guardian email on file (consent on paper), a deletion the minor asked for sent the
--    confirmation link to the minor. Now they're told to ask the school, whose directors delete it.

create or replace function private.own_account_birth_locked() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if old.birth_date is not null and new.birth_date is distinct from old.birth_date and not private.is_director(new.school_id)
       and exists (select 1 from public.membership m where m.school_id = new.school_id and m.person_id = new.student_id
                   and m.role = 'student' and m.own_account) then
        raise exception 'Only the school changes a minor''s birth date' using errcode = '42501';
    end if;
    return new;
end $$;
create trigger own_account_birth_locked before update of birth_date on student_card
    for each row execute function private.own_account_birth_locked();

create or replace function private.notify_turning_18() returns integer
    language plpgsql security definer set search_path = '' as $$
declare
    made integer;
begin
    -- With their own account: the directors are told, and confirm it (the birth date is the minor's own word).
    with grown as (
        select k.school_id, k.student_id from public.student_card k
        join public.membership m on m.school_id = k.school_id and m.person_id = k.student_id and m.role = 'student' and m.own_account and m.status = 'active'
        where k.birth_date is not null and (k.birth_date + interval '18 years')::date = private.school_today(k.school_id))
    select count(*) into made from grown, lateral private.notify_directors(grown.school_id, 'turns_18_own', jsonb_build_object('student_id', grown.student_id));
    -- Registered by their guardian: the directors are invited to register them again as adults (rule 22).
    with grown as (
        select k.school_id, k.student_id from public.student_card k
        join public.membership m on m.school_id = k.school_id and m.person_id = k.student_id and m.role = 'student' and m.minor and not m.own_account and m.status = 'active'
        where k.birth_date is not null and (k.birth_date + interval '18 years')::date = private.school_today(k.school_id))
    select made + count(*) into made from grown, lateral private.notify_directors(grown.school_id, 'turns_18', jsonb_build_object('student_id', grown.student_id));
    return made;
end $$;

/** A director confirms a minor with their own account is now an adult: the same account carries on, their guardian leaves. */
create or replace function public.confirm_adult(school uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_director(confirm_adult.school) then
        raise exception 'Only a director confirms it' using errcode = '42501';
    end if;
    update public.membership set minor = false, own_account = false, leaves_alone = false
    where school_id = confirm_adult.school and person_id = confirm_adult.student and role = 'student' and own_account;
    if not found then
        raise exception 'Only for a minor with their own account' using errcode = '22023';
    end if;
end $$;

create or replace function public.request_data_deletion(school uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    token text := encode(extensions.gen_random_bytes(24), 'hex');
    guardian text;
    own boolean;
begin
    if not private.acts_for(request_data_deletion.school, student, true) then
        raise exception 'Only the student (or their guardian) asks for it' using errcode = '42501';
    end if;
    own := exists (select 1 from public.membership m where m.school_id = request_data_deletion.school and m.person_id = request_data_deletion.student
                   and m.role = 'student' and m.own_account);
    -- A minor with their own account asks; their guardian confirms (the latest address given).
    select c.guardian_email into guardian from public.guardian_consent c
    where own and c.school_id = request_data_deletion.school and c.student_id = request_data_deletion.student and c.guardian_email is not null
    order by c.created_at desc limit 1;
    if own and guardian is null then
        raise exception 'Your guardian confirms it: ask the school to delete your data' using errcode = 'P0001';
    end if;
    insert into public.deletion_request (school_id, student_id, token_hash, requested_by, for_guardian)
    values (request_data_deletion.school, student, extensions.digest(token, 'sha256'), private.me(), own);
    if own then
        insert into public.email_outbox (to_email, school_id, kind, vars)
        values (guardian, request_data_deletion.school, 'deletion_link_guardian',
                jsonb_build_object('token', token, 'student_id', student, 'student_name', (select p.full_name from public.person p where p.id = student),
                                   'school_name', (select s.name from public.school s where s.id = request_data_deletion.school)));
    else
        perform private.queue_email(private.me(), request_data_deletion.school, 'deletion_link', jsonb_build_object('token', token, 'student_id', student));
    end if;
end $$;

revoke execute on function private.own_account_birth_locked() from public, anon, authenticated;
revoke execute on function public.confirm_adult(uuid, uuid) from public, anon;
grant execute on function public.confirm_adult(uuid, uuid) to authenticated;
