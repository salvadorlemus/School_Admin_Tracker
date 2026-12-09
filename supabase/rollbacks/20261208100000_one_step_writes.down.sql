-- Rollback of 20261208100000_one_step_writes.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Tested locally: applying it after the migration leaves the schema as it was before (supabase/rollbacks/README.md).
begin;

drop function public.edit_class(uuid, date, jsonb);

-- As in 20261125050000_payments_storage.sql.
/** A director confirms (payment received) or rejects a screenshot, with a reason the student reads. */
create or replace function public.decide_proof(proof_id uuid, confirmed boolean, reason text default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    p public.payment_proof;
begin
    select * into p from public.payment_proof where id = proof_id for update;
    if p.id is null or not private.is_director(p.school_id) then
        raise exception 'Only the school''s directors check screenshots' using errcode = '42501';
    end if;
    if not confirmed and length(btrim(coalesce(reason, ''))) = 0 then
        raise exception 'Say why it''s rejected: the student reads it' using errcode = '22023';
    end if;
    update public.payment_proof x
    set state = case when confirmed then 'confirmed' else 'rejected' end::public.proof_state,
        reason = case when confirmed then null else btrim(decide_proof.reason) end,
        decided_by = private.me(), decided_at = now()
    where x.id = p.id;
end $$;

commit;
