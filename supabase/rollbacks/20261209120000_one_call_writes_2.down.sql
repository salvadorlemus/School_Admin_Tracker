-- Rollback of 20261209120000_one_call_writes_2.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

-- Rows may point at files again before they're uploaded (the app before V2.1.0 did it that way).
drop trigger proof_file_first on payment_proof;
drop function private.proof_file_first();
drop function public.save_card_edit(uuid, uuid, jsonb, jsonb, text);
drop function public.register_card(uuid, uuid, jsonb, jsonb, text);
drop function public.save_family(uuid, jsonb);
drop function public.save_staff_card(jsonb, jsonb);
drop function public.record_paper_consent(uuid, uuid, text, boolean, text);
drop function public.record_teacher_payment(uuid, uuid, date, numeric, date, public.teacher_payment_method, text, text);
drop function public.save_showcase_with_line_up(uuid, uuid, text, jsonb, uuid, jsonb);
drop function public.admin_create_school_with_billing(text, text, text, text, numeric, jsonb);
drop function public.admin_save_school(uuid, text, text, jsonb);

-- As in 20261209110000_one_call_setup.sql.
/** Who may upload a file to a path: as before, except a school's director uploads new terms before their row exists. */
create or replace function private.file_uploadable(path text) returns boolean
    language sql stable security definer set search_path = '' as $$
    select case split_part(path, '/', 2)
        when 'proofs' then exists (select 1 from public.payment_proof p where p.file_path = path and p.created_by = private.me())
        when 'cards' then exists (select 1 from public.student_card k where k.photo_path = path and private.acts_for(k.school_id, k.student_id, true))
        when 'family' then exists (select 1 from public.family_person f where f.photo_path = path and f.guardian_id = private.me())
        when 'terms' then case when path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/terms/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
                               then private.is_director(split_part(path, '/', 1)::uuid) else false end
        when 'logo' then exists (select 1 from public.school s where s.logo_path = path) and private.is_platform_admin()
        when 'teacher-payments' then exists (select 1 from public.teacher_payment p where p.receipt_path = path and p.recorded_by = private.me())
        when 'consents' then exists (select 1 from public.guardian_consent c where c.file_path = path and c.recorded_by = private.me())
        else split_part(path, '/', 1) = 'staff' and split_part(path, '/', 2) = private.me()::text
             and exists (select 1 from public.staff_card c where c.photo_path = path and c.person_id = private.me())
    end
$$;

drop function private.file_present(text);
drop function private.uuid_or_null(text);

commit;
