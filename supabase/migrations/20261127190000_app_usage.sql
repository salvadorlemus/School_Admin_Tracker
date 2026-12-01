-- App usage for the platform admin: which screens and buttons are used, per school. Events name a
-- route pattern ("/d/students/:id"), never a person, and carry no names, health or payment content.
-- Only the admin reads them (as counts); directors don't (the admin panel's usage is the admin's).

create table app_event (
    id uuid primary key default gen_random_uuid(),
    occurred_at timestamptz not null default now(),
    school_id uuid references school on delete cascade,
    role text not null check (role in ('s', 'g', 't', 'd', 'a', 'other')),
    event_name text not null check (event_name ~ '^(screen_view|(menu|button|payment)\.[a-z0-9_-]{1,40})$'),
    path text not null check (length(path) between 1 and 200),
    session_id text not null check (length(session_id) between 12 and 80),
    metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 1024),
    app_version text not null default '' check (length(app_version) <= 40)
);

create index app_event_school_time on app_event (school_id, occurred_at desc);
create index app_event_time on app_event (occurred_at);

alter table app_event enable row level security;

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
begin
    if auth.uid() is null then
        raise exception 'Sign in to record app usage' using errcode = '42501';
    end if;
    if school is not null and not private.is_member(school) then
        raise exception 'Only a member of the school can record its usage' using errcode = '42501';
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

/** The last 30 days' events, counted per school and event: the admin's usage screen. */
create or replace function public.app_usage_summary()
returns table (school_id uuid, event_name text, event_count bigint)
    language plpgsql stable security definer set search_path = '' as $$
begin
    if not private.is_platform_admin() then
        raise exception 'Only the platform admin can read app usage' using errcode = '42501';
    end if;

    return query
    select e.school_id, e.event_name, count(*)::bigint
    from public.app_event e
    where e.occurred_at >= now() - interval '30 days'
    group by e.school_id, e.event_name
    order by count(*) desc;
end $$;

grant execute on function public.track_app_event(text, text, uuid, text, text, jsonb, text) to authenticated;
grant execute on function public.app_usage_summary() to authenticated;
revoke execute on function public.track_app_event(text, text, uuid, text, text, jsonb, text) from public, anon;
revoke execute on function public.app_usage_summary() from public, anon;

-- Usage is kept 90 days.
select cron.schedule('lyra-app-event-retention', '30 9 * * *',
    $$delete from public.app_event where occurred_at < now() - interval '90 days'$$);
