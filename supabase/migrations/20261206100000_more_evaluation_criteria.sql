-- Six more default criteria for evaluating solos (owner, 2026-12-03): strength and control,
-- flexibility, posture and alignment, safety on the apparatus, remembering the sequence, and costume
-- and character. Every school gets them now, after its own; its director removes any it doesn't want
-- (Funciones › Criterios de evaluación). New schools start with all eleven.

alter table evaluation_criterion drop constraint evaluation_criterion_key_check;
alter table evaluation_criterion add constraint evaluation_criterion_key_check
    check (key in ('technique', 'expression', 'musicality', 'precision', 'presence',
                   'strength', 'flexibility', 'posture', 'safety', 'memory', 'costume'));

create or replace function private.default_criteria(school uuid) returns void
    language sql security definer set search_path = '' as $$
    insert into public.evaluation_criterion (school_id, key, position)
    select default_criteria.school, k, p
    from unnest(array['technique', 'expression', 'musicality', 'precision', 'presence',
                      'strength', 'flexibility', 'posture', 'safety', 'memory', 'costume']) with ordinality as d(k, p)
    on conflict (school_id, key) do nothing
$$;

-- Existing schools: the six new ones after the school's current list.
insert into evaluation_criterion (school_id, key, position)
select s.id, d.k, coalesce((select max(c.position) from evaluation_criterion c where c.school_id = s.id), 0) + d.p
from school s, unnest(array['strength', 'flexibility', 'posture', 'safety', 'memory', 'costume']) with ordinality as d(k, p)
on conflict (school_id, key) do nothing;
