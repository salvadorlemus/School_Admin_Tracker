-- Rollback of 20261209110000_one_call_setup.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

-- New terms may be saved before their PDF again (the app before V2.0.0 did it that way).
drop function public.save_package(uuid, uuid, jsonb);
drop function public.create_free_hours(uuid, jsonb, timestamptz, timestamptz, uuid);

-- As in 20261125040000_cards_terms.sql.
/** A new upload is the next version, stamped with who and when. */
create or replace function private.terms_saved() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    perform pg_advisory_xact_lock(hashtext(new.school_id::text));
    select coalesce(max(version), 0) + 1 into new.version from public.terms where school_id = new.school_id;
    -- Its file goes where its id says: the app uploads it there after saving the row.
    new.file_path := format('%s/terms/%s.pdf', new.school_id, new.id);
    new.uploaded_by := private.me();
    new.uploaded_at := now();
    return new;
end $$;

-- As in 20261204100000_own_account_minors.sql.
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

commit;
