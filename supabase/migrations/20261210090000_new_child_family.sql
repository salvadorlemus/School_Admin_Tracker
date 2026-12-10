-- A guardian's people are for all their children by default (rule 18). A child registered later (added
-- by a director to a guardian who registered already) gets no family step of its own, so when their card
-- is saved, the guardian's people at that school who are for all of the guardian's other children there
-- who are registered become theirs too. A child the guardian already chose people for keeps that choice.

/** A new child's card: the guardian's people who are for all their other children there are for this one too. */
create or replace function private.family_for_new_child() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    -- Chosen already (in the family step of the same registration): nothing to add.
    if exists (select 1 from public.family_person_child c join public.family_person f on f.id = c.family_person_id
               where c.student_id = new.student_id and f.school_id = new.school_id) then
        return new;
    end if;
    insert into public.family_person_child (family_person_id, student_id)
    select f.id, new.student_id
    from public.family_person f
    join public.guardian_link g on g.school_id = f.school_id and g.guardian_id = f.guardian_id and g.student_id = new.student_id
    where f.school_id = new.school_id
      -- For every other child of that guardian at the school who is registered (has a card).
      and not exists (select 1 from public.guardian_link o
                      where o.school_id = f.school_id and o.guardian_id = f.guardian_id and o.student_id <> new.student_id
                        and exists (select 1 from public.student_card k where k.school_id = o.school_id and k.student_id = o.student_id)
                        and not exists (select 1 from public.family_person_child c where c.family_person_id = f.id and c.student_id = o.student_id))
      -- And for at least one of them (a person for nobody stays for nobody).
      and exists (select 1 from public.family_person_child c where c.family_person_id = f.id)
    on conflict do nothing;
    return new;
end $$;

create trigger family_for_new_child after insert on student_card
    for each row execute function private.family_for_new_child();

revoke execute on function private.family_for_new_child() from public, anon, authenticated;
