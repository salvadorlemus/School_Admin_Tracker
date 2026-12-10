-- A small error log of our own (no outside provider): what failed in the app, so problems can be seen
-- without waiting for someone to report them. Like app usage (20261127190000), an entry names a route
-- pattern, never a person or a record: the message is cut short and anything that looks like an email,
-- an id or a long number is masked before it's kept. Only the platform admin reads it, grouped; entries
-- go after 30 days.

create table app_error (
    id           uuid primary key default gen_random_uuid(),
    occurred_at  timestamptz not null default now(),
    school_id    uuid references school on delete set null,
    role         text not null check (role in ('s', 'g', 't', 'd', 'a', 'x', 'other')),
    /** crash: a screen failed to draw; unhandled: an error nothing caught; refused: the database refused a change; load: the data didn't load. */
    kind         text not null check (kind in ('crash', 'unhandled', 'refused', 'load')),
    path         text not null check (length(path) between 1 and 200),
    message      text not null check (length(message) between 1 and 300),
    stack        text check (length(stack) <= 2000),
    session_id   text not null check (length(session_id) between 12 and 80),
    app_version  text not null default '' check (length(app_version) <= 40)
);

create index app_error_time on app_error (occurred_at desc);

alter table app_error enable row level security;
revoke all on app_error from public, anon, authenticated;

-- How many errors one login records a minute: beyond 20, they're dropped (a loop can't flood the log).
create table private.app_error_rate (
    user_id  uuid not null,
    minute   timestamptz not null,
    errors   int not null default 1,
    primary key (user_id, minute)
);
revoke all on private.app_error_rate from public, anon, authenticated;

/** A text with what could identify someone masked: emails, uuids and runs of 6 or more digits. */
create or replace function private.mask_personal(text_in text) returns text
    language sql immutable set search_path = '' as $$
    select regexp_replace(
               regexp_replace(
                   regexp_replace(coalesce(text_in, ''), '[^\s@]+@[^\s@]+\.[^\s@]+', '[email]', 'g'),
                   '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '[id]', 'g'),
               '[0-9]{6,}', '[n]', 'g')
$$;

/** Records one error from the app (best effort: over the limit, it's dropped). */
create or replace function public.log_app_error(kind text, path text, message text, stack text default null, school uuid default null,
                                                role text default '', session_id text default '', app_version text default '') returns void
    language plpgsql security definer set search_path = '' as $$
declare
    used int;
    session text := regexp_replace(coalesce(session_id, ''), '[^a-zA-Z0-9_-]', '', 'g');
begin
    if auth.uid() is null then
        raise exception 'Sign in to record an error' using errcode = '42501';
    end if;
    if kind not in ('crash', 'unhandled', 'refused', 'load') or length(btrim(coalesce(message, ''))) = 0 then
        return;
    end if;
    insert into private.app_error_rate (user_id, minute) values (auth.uid(), date_trunc('minute', now()))
    on conflict (user_id, minute) do update set errors = private.app_error_rate.errors + 1
    returning errors into used;
    if used > 20 then
        return;
    end if;
    if length(session) < 12 then
        session := replace(gen_random_uuid()::text, '-', '');
    end if;
    insert into public.app_error (school_id, role, kind, path, message, stack, session_id, app_version)
    values (
        -- A school the person isn't part of isn't kept.
        case when school is not null and private.is_member(school) then school end,
        case when role in ('s', 'g', 't', 'd', 'a', 'x') then role else 'other' end,
        kind,
        left(private.mask_personal(path), 200),
        left(private.mask_personal(message), 300),
        nullif(left(private.mask_personal(stack), 2000), ''),
        left(session, 80),
        left(coalesce(app_version, ''), 40)
    );
end $$;

/** The admin's view: the last `days` days' errors, one row per message, path and version, most recent first. */
create or replace function public.app_error_summary(days int default 7)
    returns table (kind text, path text, message text, app_version text, times bigint, sessions bigint, schools bigint, last_seen timestamptz, stack text)
    language plpgsql stable security definer set search_path = '' as $$
begin
    perform private.admin_only();
    return query
    select e.kind, e.path, e.message, e.app_version, count(*), count(distinct e.session_id), count(distinct e.school_id), max(e.occurred_at),
           (array_agg(e.stack order by e.occurred_at desc) filter (where e.stack is not null))[1]
    from public.app_error e
    where e.occurred_at >= now() - make_interval(days => least(greatest(coalesce(days, 7), 1), 30))
    group by e.kind, e.path, e.message, e.app_version
    order by max(e.occurred_at) desc
    limit 100;
end $$;

revoke execute on function private.mask_personal(text) from public, anon, authenticated;
revoke execute on function public.log_app_error(text, text, text, text, uuid, text, text, text), public.app_error_summary(int) from public, anon;
grant execute on function public.log_app_error(text, text, text, text, uuid, text, text, text), public.app_error_summary(int) to authenticated;

select cron.schedule('lyra-app-error-retention', '40 9 * * *', $$delete from public.app_error where occurred_at < now() - interval '30 days'$$);
select cron.schedule('lyra-app-error-rate-cleanup', '20 * * * *', $$delete from private.app_error_rate where minute < now() - interval '1 hour'$$);
