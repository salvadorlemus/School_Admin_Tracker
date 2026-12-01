-- A limit on how many usage events one login records a minute, so no one can flood the admin's
-- usage counts. Events over the limit are dropped quietly: usage is best effort and the app never
-- shows its errors. The counter keeps the login only for the minute it counts, never beside the
-- event, and is cleared within the hour.

create table private.app_event_rate (
    user_id uuid not null,
    minute timestamptz not null,
    events int not null default 1,
    primary key (user_id, minute)
);

revoke all on private.app_event_rate from public, anon, authenticated;

create or replace function public.track_app_event(
    event_name text,
    path text,
    school uuid default null,
    role text default '',
    session_id text default '',
    metadata jsonb default '{}',
    app_version text default ''
) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    anonymous_session text;
    used int;
begin
    if auth.uid() is null then
        raise exception 'Sign in to record app usage' using errcode = '42501';
    end if;
    if school is not null and not private.is_member(school) then
        raise exception 'Only a member of the school can record its usage' using errcode = '42501';
    end if;
    insert into private.app_event_rate (user_id, minute) values (auth.uid(), date_trunc('minute', now()))
    on conflict (user_id, minute) do update set events = private.app_event_rate.events + 1
    returning events into used;
    if used > 60 then
        return;
    end if;
    anonymous_session := regexp_replace(coalesce(session_id, ''), '[^a-zA-Z0-9_-]', '', 'g');
    if length(anonymous_session) < 12 then
        anonymous_session := replace(gen_random_uuid()::text, '-', '');
    end if;
    insert into public.app_event (school_id, role, event_name, path, session_id, metadata, app_version)
    values (
        school,
        case when role in ('s', 'g', 't', 'd', 'a') then role else 'other' end,
        event_name,
        left(path, 200),
        left(anonymous_session, 80),
        coalesce(metadata, '{}'),
        left(coalesce(app_version, ''), 40)
    );
end $$;

select cron.schedule('lyra-app-event-rate-cleanup', '15 * * * *',
    $$delete from private.app_event_rate where minute < now() - interval '1 hour'$$);
