-- Fixes to the platform billing status and the school payment methods (both already pushed).

-- ---- Vacations: the revoke added to the pushed migration, applied here so production gets it too ----
revoke execute on function public.set_vacation_dates(uuid, date[], boolean) from public, anon;

-- ---- Platform billing: by the school's own date, with arrears, net of corrections ----

/**
 * Where a school's platform fee stands on a date: 'late' when a past billing day went by with the
 * month unpaid (the earliest such month in the last year), 'soon' when this month is unpaid and its
 * billing day hasn't come, 'ok' otherwise. A month counts once its billing day falls on or after the
 * day the school was created and after its trial; it's paid when its payments, corrections
 * included, add up to more than zero.
 */
create or replace function private.billing_state(requested_school uuid, on_date date)
returns table (billing text, due_month date, due_on date)
language plpgsql stable security definer set search_path = '' as $$
declare
    bill public.school_billing%rowtype;
    created date;
    bill_month date;
    due date;
begin
    select * into bill from public.school_billing where school_id = requested_school;
    select (s.created_at at time zone s.time_zone)::date into created from public.school s where s.id = requested_school;
    if not found or bill.school_id is null or bill.monthly_fee <= 0 then
        return query select 'ok'::text, null::date, null::date;
        return;
    end if;

    for bill_month in
        select generate_series(date_trunc('month', on_date) - interval '12 months', date_trunc('month', on_date), interval '1 month')::date
    loop
        due := bill_month + (bill.billing_day - 1);
        continue when due < created or (bill.trial_ends is not null and due <= bill.trial_ends);
        continue when coalesce((select sum(p.amount) from public.billing_payment p
                                where p.school_id = requested_school and p.month = bill_month), 0) > 0;
        return query select case when on_date > due then 'late' else 'soon' end, bill_month, due;
        return;
    end loop;
    return query select 'ok'::text, null::date, null::date;
end $$;

create or replace function public.director_billing_status(requested_school uuid)
returns table (billing text, due_month date, due_on date)
language plpgsql stable security definer set search_path = '' as $$
begin
    if not private.is_director(requested_school) then
        raise exception 'Only a school director can read platform billing status'
            using errcode = '42501';
    end if;
    return query
    select b.billing, b.due_month, b.due_on
    from public.school s, private.billing_state(s.id, (now() at time zone s.time_zone)::date) b
    where s.id = requested_school;
end $$;

/** A late platform fee pauses growth: new rooms, classes, packages and people. Existing work goes on. */
create or replace function private.growth_paused(requested_school uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.school s, private.billing_state(s.id, (now() at time zone s.time_zone)::date) b
        where s.id = requested_school and b.billing = 'late')
$$;

create or replace function private.refuse_growth_when_late() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    -- The admin sets a school up (its directors) whatever its billing.
    if private.is_platform_admin() then
        return new;
    end if;
    if tg_table_name = 'membership' then
        if new.role = 'director' then
            return new;
        end if;
    end if;
    if private.growth_paused(new.school_id) then
        raise exception 'The school''s platform payment is overdue: new rooms, classes, packages and people are paused'
            using errcode = 'P0001', hint = 'growth_paused';
    end if;
    return new;
end $$;

create trigger refuse_growth_when_late before insert on room
    for each row execute function private.refuse_growth_when_late();
create trigger refuse_growth_when_late before insert on class
    for each row execute function private.refuse_growth_when_late();
create trigger refuse_growth_when_late before insert on package_offer
    for each row execute function private.refuse_growth_when_late();
create trigger refuse_growth_when_late before insert on membership
    for each row execute function private.refuse_growth_when_late();

revoke execute on function private.billing_state(uuid, date), private.growth_paused(uuid),
    private.refuse_growth_when_late() from public, anon, authenticated;

-- ---- Payment methods ----

-- Writes go through set_school_payment_methods only, which keeps the three defaults.
drop policy "directors write payment methods" on school_payment_method;
revoke insert, update, delete on school_payment_method from authenticated;

-- Card, TotalPass and Wellhub are known methods a school turns on. Existing schools get them on
-- when they already have screenshots paid that way, so nothing they take today is refused.
insert into school_payment_method (school_id, key, label, enabled, sort_order)
select s.id, m.key, m.label,
       exists (select 1 from payment_proof p where p.school_id = s.id and p.method = m.key),
       m.sort_order
from school s
cross join (values ('card', 'Tarjeta', 4), ('totalpass', 'TotalPass', 5), ('wellhub', 'Wellhub', 6)) as m (key, label, sort_order)
on conflict (school_id, key) do nothing;

create or replace function private.insert_default_payment_methods() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    insert into public.school_payment_method (school_id, key, label, enabled, sort_order)
    values
        (new.id, 'transfer', 'Transferencia / depósito', true, 1),
        (new.id, 'terminal', 'Terminal', true, 2),
        (new.id, 'cash', 'Efectivo', true, 3),
        (new.id, 'card', 'Tarjeta', false, 4),
        (new.id, 'totalpass', 'TotalPass', false, 5),
        (new.id, 'wellhub', 'Wellhub', false, 6);
    return new;
end $$;

/**
 * Saves a school's methods: the list the director sees, in order. Keys are lowercase letters,
 * digits, "-" and "_"; transfer, terminal and cash stay on, and the known methods (card,
 * TotalPass, Wellhub) keep a row, off when left out.
 */
create or replace function public.set_school_payment_methods(requested_school uuid, methods jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
    item jsonb;
    clean text;
begin
    if not private.is_director(requested_school) then
        raise exception 'Only a school director can configure payment methods' using errcode = '42501';
    end if;
    if methods is null or jsonb_typeof(methods) <> 'array' then
        raise exception 'Payment methods must be a list' using errcode = '22023';
    end if;

    delete from public.school_payment_method where school_id = requested_school;
    for item in select * from jsonb_array_elements(methods)
    loop
        clean := trim(both '-' from regexp_replace(lower(btrim(coalesce(item ->> 'key', ''))), '[^a-z0-9_-]+', '-', 'g'));
        if clean = '' or length(clean) > 60 then
            raise exception 'A payment method needs a key' using errcode = '22023';
        end if;
        insert into public.school_payment_method (school_id, key, label, enabled, sort_order)
        values (
            requested_school,
            clean,
            btrim(coalesce(item ->> 'label', '')),
            coalesce((item ->> 'enabled')::boolean, true),
            greatest(0, coalesce((item ->> 'sort_order')::smallint, 0))
        );
    end loop;

    insert into public.school_payment_method (school_id, key, label, enabled, sort_order)
    values
        (requested_school, 'transfer', 'Transferencia / depósito', true, 1),
        (requested_school, 'terminal', 'Terminal', true, 2),
        (requested_school, 'cash', 'Efectivo', true, 3)
    on conflict (school_id, key) do update set enabled = true;
    insert into public.school_payment_method (school_id, key, label, enabled, sort_order)
    values
        (requested_school, 'card', 'Tarjeta', false, 4),
        (requested_school, 'totalpass', 'TotalPass', false, 5),
        (requested_school, 'wellhub', 'Wellhub', false, 6)
    on conflict (school_id, key) do nothing;
end $$;

/**
 * A screenshot's method must be one the school has on, and fit what it pays (rules 4 and 10):
 * TotalPass and Wellhub never pay the registration fee, and a single visit is paid by TotalPass,
 * Wellhub or cash.
 */
create or replace function private.payment_method_allowed() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if not exists (
        select 1 from public.school_payment_method
        where school_id = new.school_id and key = new.method and enabled
    ) then
        raise exception 'This payment method is not enabled by the school' using errcode = '23514';
    end if;
    if new.covers = 'fee' and new.method in ('totalpass', 'wellhub') then
        raise exception 'TotalPass and Wellhub don''t pay the registration fee' using errcode = '23514';
    end if;
    if new.covers = 'visit' and new.method not in ('totalpass', 'wellhub', 'cash') then
        raise exception 'A single visit is paid with TotalPass, Wellhub or cash' using errcode = '23514';
    end if;
    return new;
end $$;

revoke execute on function private.insert_default_payment_methods(), private.payment_method_allowed() from public, anon, authenticated;
