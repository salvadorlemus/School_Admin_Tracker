-- Blocks often start late (half an hour to an hour and a half): tickets still sell, at reception
-- and at the door, until 2 hours after a block's scheduled end (owner, 2026-12-03). Checking tickets
-- at the door never had a time limit: people come in whenever they arrive.

create or replace function private.selling_slot(slot uuid) returns public.showcase_slot
    language plpgsql stable security definer set search_path = '' as $$
declare
    s public.showcase_slot;
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null then
        raise exception 'No such bloque' using errcode = '22023';
    end if;
    if (select ticket_price from public.showcase where id = s.showcase_id) is null then
        raise exception 'Tickets for this función aren''t on sale yet' using errcode = '22023';
    end if;
    if s.ends_at + interval '2 hours' <= now() then
        raise exception 'This bloque is over' using errcode = '22023';
    end if;
    return s;
end $$;
