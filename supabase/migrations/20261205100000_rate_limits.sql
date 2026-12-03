-- Limits on what can be called over and over (owner, 2026-12-03; Kokoasoft's code guidelines):
--
-- 1. The public links (invitation, guardian's consent, guardian's deletion confirmation) go through
--    the accept-invite Edge Function with no login: it counts each caller (a hash of their address,
--    never the address) per minute here, and refuses past 20.
-- 2. Every email a signed-in person makes the app send (invitations, resends, consent links, deletion
--    links) counts toward 60 an hour per person, so nobody can flood someone's inbox. The daily jobs
--    (reminders, notices) aren't anyone's and don't count.
-- Counters keep only the minute or hour they count, and are cleared within the day.

create table private.request_rate (
    bucket  text not null,
    minute  timestamptz not null,
    hits    int not null default 1,
    primary key (bucket, minute)
);
revoke all on private.request_rate from public, anon, authenticated;

/** Counts one call for a bucket this minute; false once it's past the limit. For the Edge Function (secret key). */
create or replace function public.rate_hit(bucket text, max_hits integer) returns boolean
    language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
    used int;
begin
    if length(rate_hit.bucket) not between 1 and 200 then
        return false;
    end if;
    insert into private.request_rate (bucket, minute) values (rate_hit.bucket, date_trunc('minute', now()))
    on conflict (bucket, minute) do update set hits = private.request_rate.hits + 1
    returning hits into used;
    return used <= max_hits;
end $$;
revoke execute on function public.rate_hit(text, integer) from public, anon, authenticated;
grant execute on function public.rate_hit(text, integer) to service_role;

create table private.email_rate (
    person_id  uuid not null,
    hour       timestamptz not null,
    emails     int not null default 1,
    primary key (person_id, hour)
);
revoke all on private.email_rate from public, anon, authenticated;

/** The emails a signed-in person makes the app send: 60 an hour at most. */
create or replace function private.email_rate_ok() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    used int;
begin
    if private.me() is null then
        return new;
    end if;
    insert into private.email_rate (person_id, hour) values (private.me(), date_trunc('hour', now()))
    on conflict (person_id, hour) do update set emails = private.email_rate.emails + 1
    returning emails into used;
    if used > 60 then
        raise exception 'Too many emails in an hour: try again later' using errcode = 'P0001';
    end if;
    return new;
end $$;
create trigger email_rate before insert on email_outbox for each row execute function private.email_rate_ok();
revoke execute on function private.email_rate_ok() from public, anon, authenticated;

select cron.schedule('lyra-request-rate-cleanup', '20 * * * *',
    $$delete from private.request_rate where minute < now() - interval '1 hour';
      delete from private.email_rate where hour < now() - interval '1 day'$$);
