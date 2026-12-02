-- Functions (showcases): the weekend where students show what they learned in the period, as the
-- school calls it ("la función"). A function has blocks (slots), each with its own day, times, place,
-- seats and theme (blocks can share a day at different times), and each block its own list of
-- solos: a student can be in several blocks, or perform more than once in one. Who evaluates a
-- performer comes from attendance (the teachers whose sessions they came to in the 90 days before;
-- evaluations come later); a student with no classes in that time, new at the school, has their
-- evaluators picked by the director. Creating a function pins it on the board by itself; the post
-- stays until its last block's day is over, and a director can give it more text. Everything is
-- written through the functions below, so a block that has started never changes: it's history.

alter type announcement_kind add value if not exists 'showcase';

create table showcase (
    id          uuid primary key default gen_random_uuid(),
    school_id   uuid not null references school on delete cascade,
    name        text not null check (length(btrim(name)) between 1 and 120),
    created_by  uuid references person,
    created_at  timestamptz not null default now()
);
create index on showcase (school_id);

create table showcase_slot (
    id           uuid primary key default gen_random_uuid(),
    showcase_id  uuid not null references showcase on delete cascade,
    school_id    uuid not null references school on delete cascade,
    starts_at    timestamptz not null,
    ends_at      timestamptz not null,
    /** Where it's given: one of the school's rooms or a theatre, as the director names it. */
    place        text not null check (length(btrim(place)) between 1 and 120),
    /** The seats there: selling past them only warns (tickets, later), like a room's capacity. */
    seats        integer check (seats between 1 and 100000),
    /** Each block's own theme (the children's block has its own too). */
    theme        text check (length(theme) <= 2000),
    check (ends_at > starts_at)
);
create index on showcase_slot (showcase_id, starts_at);

/** A solo in a block: a student can be in several blocks, or perform more than once in one. */
create table showcase_performer (
    id          uuid primary key default gen_random_uuid(),
    slot_id     uuid not null references showcase_slot on delete cascade,
    school_id   uuid not null references school on delete cascade,
    student_id  uuid not null references person on delete cascade,
    /** The act, as the director names it (an apparatus, a song). */
    piece       text check (length(piece) <= 120),
    position    smallint not null default 0
);
create index on showcase_performer (student_id);

/** The teachers a director picked to evaluate a performer with no classes behind them yet (new at the school). */
create table showcase_evaluator (
    performer_id  uuid not null references showcase_performer on delete cascade,
    teacher_id    uuid not null references person,
    primary key (performer_id, teacher_id)
);

alter table announcement add column showcase_id uuid references showcase on delete cascade;

alter table showcase enable row level security;
alter table showcase_slot enable row level security;
alter table showcase_performer enable row level security;
alter table showcase_evaluator enable row level security;

-- The función and its bloques are the whole school's news; who performs is the staff's to see, and
-- each student (or guardian) sees only their own solos.
create policy "members read presentations" on showcase for select to authenticated using (private.is_member(school_id));
create policy "members read presentation slots" on showcase_slot for select to authenticated using (private.is_member(school_id));
create policy "staff read the line-up, students their own" on showcase_performer for select to authenticated
    using (private.is_staff(school_id) or private.acts_for(school_id, student_id));
-- Who evaluates whom is the staff's to know.
create policy "staff read picked evaluators" on showcase_evaluator for select to authenticated
    using (exists (select 1 from showcase_performer p where p.id = performer_id and private.is_staff(p.school_id)));

grant select on showcase, showcase_slot, showcase_performer, showcase_evaluator to authenticated;

-- ---- Writing them (directors only) ----

/** The day its last slot is given, in the school's time zone: the pinned post shows until then. */
create or replace function private.showcase_last_day(showcase uuid) returns date
    language sql stable security definer set search_path = '' as $$
    select max((sl.starts_at at time zone s.time_zone)::date)
    from public.showcase_slot sl join public.school s on s.id = sl.school_id
    where sl.showcase_id = showcase_last_day.showcase
$$;

/**
 * Creates or updates a function and the blocks given, as [{id?, day, start, end, place, seats?, theme?}]
 * in the school's time zone; slots not given stay as they are (removing one is `remove_showcase_slot`),
 * so two directors editing different slots never undo each other. One that has started can't change.
 * The app may name new rows itself (ids it made), so it can go on with them without reading back.
 */
create or replace function public.save_showcase(requested_school uuid, showcase_id uuid, name text, slots jsonb) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    zone text;
    saved uuid := coalesce(showcase_id, gen_random_uuid());
    wanted uuid;
    item jsonb;
    starts timestamptz;
    ends timestamptz;
    old public.showcase_slot;
begin
    if not private.is_director(requested_school) then
        raise exception 'Only the school''s directors set presentations' using errcode = '42501';
    end if;
    if slots is null or jsonb_typeof(slots) <> 'array' or jsonb_array_length(slots) > 20 then
        raise exception 'A presentation has up to 20 slots' using errcode = '22023';
    end if;
    select time_zone into zone from public.school where id = requested_school;

    update public.showcase set name = btrim(save_showcase.name) where id = saved and school_id = requested_school;
    if not found then
        if exists (select 1 from public.showcase where id = saved) then
            raise exception 'No such presentation at this school' using errcode = '42501';
        end if;
        insert into public.showcase (id, school_id, name, created_by)
        values (saved, requested_school, btrim(name), private.me());
    end if;

    for item in select * from jsonb_array_elements(slots) loop
        starts := ((item ->> 'day')::date + (item ->> 'start')::time) at time zone zone;
        ends := ((item ->> 'day')::date + (item ->> 'end')::time) at time zone zone;
        wanted := coalesce((item ->> 'id')::uuid, gen_random_uuid());
        select * into old from public.showcase_slot where id = wanted;
        if old.id is not null and old.showcase_id <> saved then
            raise exception 'No such slot in this presentation' using errcode = '22023';
        end if;
        if old.id is not null then
            if old.starts_at <= now() then
                if (old.starts_at, old.ends_at, old.place, old.seats, old.theme)
                   is distinct from (starts, ends, btrim(item ->> 'place'), (item ->> 'seats')::integer, nullif(btrim(item ->> 'theme'), '')) then
                    raise exception 'A slot that has started can''t change' using errcode = '22023';
                end if;
                continue;
            end if;
            if starts <= now() then
                raise exception 'A slot can''t move to the past' using errcode = '22023';
            end if;
            update public.showcase_slot set starts_at = starts, ends_at = ends, place = btrim(item ->> 'place'), seats = (item ->> 'seats')::integer,
                theme = nullif(btrim(item ->> 'theme'), '')
            where id = old.id;
        else
            if starts <= now() then
                raise exception 'A new slot must be ahead' using errcode = '22023';
            end if;
            insert into public.showcase_slot (id, showcase_id, school_id, starts_at, ends_at, place, seats, theme)
            values (wanted, saved, requested_school, starts, ends, btrim(item ->> 'place'), (item ->> 'seats')::integer, nullif(btrim(item ->> 'theme'), ''));
        end if;
    end loop;

    if (select count(*) from public.showcase_slot where public.showcase_slot.showcase_id = saved) > 20 then
        raise exception 'A presentation has up to 20 slots' using errcode = '22023';
    end if;

    -- Two performances at the same place can't overlap: one of the times was typed wrong.
    if exists (select 1 from public.showcase_slot a join public.showcase_slot b on b.showcase_id = a.showcase_id and b.id <> a.id
               where a.showcase_id = saved and lower(a.place) = lower(b.place) and a.starts_at < b.ends_at and b.starts_at < a.ends_at) then
        raise exception 'Two performances at the same place overlap' using errcode = '22023';
    end if;

    -- A presentation with performances ahead is on the board from the start (the director can add text later).
    if not exists (select 1 from public.announcement where public.announcement.showcase_id = saved)
       and private.showcase_last_day(saved) >= private.school_today(requested_school) then
        insert into public.announcement (school_id, showcase_id, kind, important, vars, visible_until, created_by)
        values (requested_school, saved, 'showcase', true, jsonb_build_object('showcase_id', saved), private.showcase_last_day(saved), private.me());
    end if;

    -- Its pinned post follows the slots, unless a director kept it.
    update public.announcement set visible_until = greatest(private.showcase_last_day(saved), private.school_today(requested_school))
    where public.announcement.showcase_id = saved and visible_until >= private.school_today(requested_school);
    return saved;
end $$;

/** Removes a slot that hasn't started, with its line-up; the pinned post follows the slots left. */
create or replace function public.remove_showcase_slot(slot uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null or not private.is_director(s.school_id) then
        raise exception 'Only the school''s directors remove slots' using errcode = '42501';
    end if;
    if s.starts_at <= now() then
        raise exception 'A slot that has started can''t be removed' using errcode = '22023';
    end if;
    delete from public.showcase_slot where id = s.id;
    update public.announcement set visible_until = greatest(coalesce(private.showcase_last_day(s.showcase_id), private.school_today(s.school_id)), private.school_today(s.school_id))
    where public.announcement.showcase_id = s.showcase_id and visible_until >= private.school_today(s.school_id);
end $$;

/**
 * Who performs in a block, in order: [{id?, student_id, piece?, evaluator_ids?}], each row a solo (a
 * student may perform more than once; a row keeps its id, which the app may make). Each is an active student
 * of the school; students added are told in the app. A student who came to no session in the 90 days
 * before (new at the school) needs the teachers who'll evaluate them picked: there's no attendance to
 * take them from. Picked teachers teach or direct at the school.
 */
create or replace function public.save_showcase_performers(slot uuid, performers jsonb) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
    item jsonb;
    rank_no integer := 0;
    student uuid;
    performer uuid;
    owner uuid;
    picked uuid[];
    listed uuid[] := '{}';
    before uuid[];
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null or not private.is_director(s.school_id) then
        raise exception 'Only the school''s directors set who performs' using errcode = '42501';
    end if;
    if s.starts_at <= now() then
        raise exception 'A slot that has started can''t change' using errcode = '22023';
    end if;
    if performers is null or jsonb_typeof(performers) <> 'array' or jsonb_array_length(performers) > 60 then
        raise exception 'A slot has up to 60 performers' using errcode = '22023';
    end if;
    -- Who was already in it: a student added again (another solo) isn't told twice.
    select coalesce(array_agg(student_id), '{}') into before from public.showcase_performer where slot_id = slot;

    for item in select * from jsonb_array_elements(performers) loop
        student := (item ->> 'student_id')::uuid;
        if not exists (select 1 from public.membership where school_id = s.school_id and person_id = student and role = 'student' and status = 'active') then
            raise exception 'Only the school''s active students perform' using errcode = '22023';
        end if;
        rank_no := rank_no + 1;
        picked := coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(item -> 'evaluator_ids', '[]'))), '{}');
        if exists (select 1 from unnest(picked) t where not exists (
                select 1 from public.membership m where m.school_id = s.school_id and m.person_id = t and m.role in ('teacher', 'director') and m.status = 'active')) then
            raise exception 'An evaluator must teach at the school' using errcode = '22023';
        end if;
        if cardinality(picked) = 0 and not exists (
                select 1 from public.attendance a join public.session x on x.id = a.session_id
                where a.school_id = s.school_id and a.person_id = student and a.kind = 'student'
                  and x.starts_at >= s.starts_at - interval '90 days' and x.starts_at < s.starts_at) then
            raise exception 'A student with no classes yet needs who evaluates them' using errcode = '22023';
        end if;
        performer := coalesce((item ->> 'id')::uuid, gen_random_uuid());
        select slot_id into owner from public.showcase_performer where id = performer;
        if owner is not null and owner <> slot then
            raise exception 'That solo belongs to another block' using errcode = '22023';
        end if;
        if owner is not null then
            update public.showcase_performer set student_id = student, piece = nullif(btrim(item ->> 'piece'), ''), position = rank_no where id = performer;
        else
            insert into public.showcase_performer (id, slot_id, school_id, student_id, piece, position)
            values (performer, slot, s.school_id, student, nullif(btrim(item ->> 'piece'), ''), rank_no);
            if not (student = any (before)) then
                perform private.notify_student(s.school_id, student, 'showcase_performer',
                    jsonb_build_object('showcase_id', s.showcase_id, 'slot_id', s.id, 'starts_at', s.starts_at));
                before := before || student;
            end if;
        end if;
        listed := listed || performer;
        delete from public.showcase_evaluator where performer_id = performer and not (teacher_id = any (picked));
        insert into public.showcase_evaluator (performer_id, teacher_id) select performer, t from unnest(picked) t on conflict do nothing;
    end loop;
    delete from public.showcase_performer where slot_id = slot and not (id = any (listed));
end $$;

/**
 * Moves a solo to another block of the same function (neither started), last in its line-up, saving
 * its act and picked evaluators with it (the director changes them in the same step).
 */
create or replace function public.move_showcase_performer(performer uuid, to_slot uuid, piece text default null, evaluator_ids uuid[] default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    p public.showcase_performer;
    from_block public.showcase_slot;
    to_block public.showcase_slot;
begin
    select * into p from public.showcase_performer where id = performer;
    select * into from_block from public.showcase_slot where id = p.slot_id;
    select * into to_block from public.showcase_slot where id = to_slot;
    if p.id is null or to_block.id is null or not private.is_director(p.school_id) then
        raise exception 'Only the school''s directors move who performs' using errcode = '42501';
    end if;
    if to_block.showcase_id <> from_block.showcase_id then
        raise exception 'A solo moves only within its function' using errcode = '22023';
    end if;
    if from_block.starts_at <= now() or to_block.starts_at <= now() then
        raise exception 'A block that has started can''t change' using errcode = '22023';
    end if;
    if exists (select 1 from unnest(coalesce(evaluator_ids, '{}')) t where not exists (
            select 1 from public.membership m where m.school_id = p.school_id and m.person_id = t and m.role in ('teacher', 'director') and m.status = 'active')) then
        raise exception 'An evaluator must teach at the school' using errcode = '22023';
    end if;
    update public.showcase_performer
    set slot_id = to_block.id, position = coalesce((select max(position) from public.showcase_performer where slot_id = to_block.id), 0) + 1,
        piece = coalesce(nullif(btrim(move_showcase_performer.piece), ''), public.showcase_performer.piece)
    where id = p.id;
    if evaluator_ids is not null then
        delete from public.showcase_evaluator where performer_id = p.id and not (teacher_id = any (evaluator_ids));
        insert into public.showcase_evaluator (performer_id, teacher_id) select p.id, t from unnest(evaluator_ids) t on conflict do nothing;
    end if;
end $$;

/** Takes a student out of a whole function: every solo of theirs in its blocks that haven't started. */
create or replace function public.remove_showcase_student(showcase_id uuid, student uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = showcase_id;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only the school''s directors change who performs' using errcode = '42501';
    end if;
    delete from public.showcase_performer p using public.showcase_slot s
    where s.id = p.slot_id and s.showcase_id = sc.id and p.student_id = student and s.starts_at > now();
end $$;

/**
 * Posts the presentation on the board again with more text from the director (important). It shows
 * until its last slot's day is over, and replaces the earlier post: posts are never edited.
 */
create or replace function public.pin_showcase(showcase_id uuid, body text default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    last_day date;
    today date;
begin
    select * into sc from public.showcase where id = showcase_id;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only the school''s directors pin presentations' using errcode = '42501';
    end if;
    if length(body) > 4000 then
        raise exception 'The text is too long' using errcode = '22023';
    end if;
    today := private.school_today(sc.school_id);
    last_day := private.showcase_last_day(sc.id);
    if last_day is null or last_day < today then
        raise exception 'Only a presentation with slots ahead is pinned' using errcode = '22023';
    end if;
    -- The earlier post leaves the board: a correction is a new post, never an edit.
    update public.announcement set visible_until = today - 1
    where public.announcement.showcase_id = sc.id and (visible_until is null or visible_until >= today);
    insert into public.announcement (school_id, showcase_id, kind, important, body, vars, visible_until, created_by)
    values (sc.school_id, sc.id, 'showcase', true, nullif(btrim(body), ''), jsonb_build_object('showcase_id', sc.id), last_day, private.me());
end $$;

/** A presentation that hasn't started yet can be deleted, with its slots, performers and posts. */
create or replace function public.delete_showcase(showcase_id uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = showcase_id;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only the school''s directors delete presentations' using errcode = '42501';
    end if;
    if exists (select 1 from public.showcase_slot where public.showcase_slot.showcase_id = sc.id and starts_at <= now()) then
        raise exception 'A presentation that has started can''t be deleted' using errcode = '22023';
    end if;
    delete from public.showcase where id = sc.id;
end $$;

/** A student deleted from a school (rule 20) leaves its presentations too. */
create or replace function private.forget_performer() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    delete from public.showcase_performer where school_id = old.school_id and student_id = old.person_id;
    return old;
end $$;

create trigger forget_performer after delete on membership
    for each row when (old.role = 'student') execute function private.forget_performer();

revoke execute on function private.showcase_last_day(uuid), private.forget_performer() from public, anon, authenticated;
revoke execute on function public.save_showcase(uuid, uuid, text, jsonb), public.save_showcase_performers(uuid, jsonb),
    public.pin_showcase(uuid, text), public.delete_showcase(uuid), public.remove_showcase_slot(uuid),
    public.move_showcase_performer(uuid, uuid, text, uuid[]), public.remove_showcase_student(uuid, uuid) from public, anon;
grant execute on function public.save_showcase(uuid, uuid, text, jsonb), public.save_showcase_performers(uuid, jsonb),
    public.pin_showcase(uuid, text), public.delete_showcase(uuid), public.remove_showcase_slot(uuid),
    public.move_showcase_performer(uuid, uuid, text, uuid[]), public.remove_showcase_student(uuid, uuid) to authenticated;
