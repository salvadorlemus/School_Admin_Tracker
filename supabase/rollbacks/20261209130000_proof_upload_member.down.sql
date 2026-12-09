-- Rollback of 20261209130000_proof_upload_member.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

-- As in 20261209120000_one_call_writes_2.sql.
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

commit;
