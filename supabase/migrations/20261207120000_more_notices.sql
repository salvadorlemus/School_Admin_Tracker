-- Notices for what people were missing (owner, 2026-12-03):
-- 1. A confirmed screenshot is told whatever the method (it was only for cash); a rejected one as
--    before. Ticket purchases keep their own "tickets ready" notice. Both emailed (rule 11).
-- 2. The school's directors get a notice when a screenshot arrives to check (TotalPass and Wellhub
--    tokens are confirmed from the student's card, not the review list, so they don't).
-- 3. A new función is told to every active student (or their guardian), besides its pinned post.

/** A screenshot decided: confirmed (any method) or rejected. Emailed. */
create or replace function private.notify_proof() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if new.covers::text <> 'tickets' and new.state in ('confirmed', 'rejected') then
        perform private.notify_student(new.school_id, new.student_id, 'proof_' || new.state::text,
            jsonb_build_object('proof_id', new.id, 'covers', new.covers, 'month', new.month, 'reason', new.reason), true);
    end if;
    return new;
end $$;

/** A screenshot to check: the school's directors are told, in the app. */
create or replace function private.notify_proof_uploaded() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if new.method not in ('totalpass', 'wellhub') then
        perform private.notify_directors(new.school_id, 'proof_uploaded',
            jsonb_build_object('proof_id', new.id, 'student_id', new.student_id, 'covers', new.covers));
    end if;
    return new;
end $$;

create trigger notify_proof_uploaded after insert on payment_proof
    for each row when (new.state = 'uploaded') execute function private.notify_proof_uploaded();

/** A new función: every active student of the school (their guardian, for a minor) is told, in the app. */
create or replace function private.notify_showcase_new() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    perform private.notify_student(new.school_id, m.person_id, 'showcase_new', jsonb_build_object('showcase_id', new.id, 'showcase', new.name))
    from public.membership m
    where m.school_id = new.school_id and m.role = 'student' and m.status = 'active';
    return new;
end $$;

create trigger notify_showcase_new after insert on showcase
    for each row execute function private.notify_showcase_new();

revoke execute on function private.notify_proof_uploaded(), private.notify_showcase_new() from public, anon, authenticated;
