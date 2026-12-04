-- A teacher's own students (line-ups, levels) no longer count attendance the teacher recorded by hand
-- themselves: a teacher can add any of the school's students to their session (rule 7), so that alone
-- would let them claim someone else's student. What counts is a class the student takes with them now,
-- or a session of theirs the student checked in to (QR) or a director recorded. Taking a student out of
-- a whole función checks each bloque against its own start, as saving a bloque does.

create or replace function private.my_student(school uuid, student uuid, until timestamptz default now()) returns boolean
    language sql stable security definer set search_path = '' as $$
    select private.is_member(school, '{teacher}') and (
        private.teaches_student(school, student)
        or exists (select 1 from public.attendance a join public.session x on x.id = a.session_id
                   where a.school_id = school and a.person_id = student and a.kind = 'student' and x.status = 'scheduled'
                     and private.me() = coalesce(x.substitute_id, x.teacher_id)
                     and a.created_by is distinct from private.me()
                     and x.starts_at >= until - interval '90 days' and x.starts_at < until))
$$;

/** Takes a student out of a whole función (its bloques that haven't started): a director, or one of the student's teachers for each bloque. */
create or replace function public.remove_showcase_student(showcase_id uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    director boolean;
begin
    select * into sc from public.showcase where id = showcase_id;
    director := sc.id is not null and private.is_director(sc.school_id);
    if sc.id is null or not (director or exists (
            select 1 from public.showcase_slot s where s.showcase_id = sc.id and s.starts_at > now()
            and private.my_student(sc.school_id, student, s.starts_at))) then
        raise exception 'Only the school''s directors, or the student''s teachers, change who performs' using errcode = '42501';
    end if;
    delete from public.showcase_performer p using public.showcase_slot s
    where s.id = p.slot_id and s.showcase_id = sc.id and p.student_id = student and s.starts_at > now()
      and (director or private.my_student(sc.school_id, student, s.starts_at));
end $$;

revoke execute on function private.my_student(uuid, uuid, timestamptz) from public, anon, authenticated;
