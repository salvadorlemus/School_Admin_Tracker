-- A screenshot names a registration fee only when it pays that fee: a month or visit screenshot that
-- also carried a fee's id would settle it when confirmed (anyone's, at any school, since only a fee
-- screenshot's fee is checked against its student and school). Confirming settles only the fee the
-- screenshot covers, of its own student and school.

alter table payment_proof add constraint payment_proof_fee_only check ((covers::text = 'fee') = (fee_id is not null));

/** A director confirms (payment received) or rejects a screenshot, with a reason the student reads. A confirmed fee screenshot is the fee received. */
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
    if confirmed and p.covers::text = 'fee' then
        update public.registration_fee f set done_by = private.me(), done_at = now()
        where f.id = p.fee_id and f.student_id = p.student_id and f.school_id = p.school_id and f.done_at is null;
    end if;
end $$;
