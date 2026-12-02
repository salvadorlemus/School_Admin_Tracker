-- Tickets for a función (rule 26).
--
-- A función has one ticket price, and optionally a presale price until a day the director sets
-- (in the school's time zone). Each ticket is for one bloque and one person: a purchase of four makes
-- four tickets, each with its own short code (and a QR of it), so whoever arrives shows their own, and
-- the door marks each one used once. Sales are recorded, never processed: a student (or guardian) buys
-- in the app and pays with a payment screenshot the director confirms, as with any other payment, and
-- the tickets are issued then; the director (or the door, later) records sales at reception directly.
-- No refunds: the app says so before anyone pays. Seats only warn, like a room's capacity.
--
-- The door: an outside person a director invites for one función, whose access ends by itself the
-- day after its last bloque. They check tickets and sell at the door, and see nothing else of the
-- school: their membership never counts as a member's in any other check.

alter type proof_covers add value if not exists 'tickets';
alter type member_role add value if not exists 'door';

-- A door membership is for one función, until a moment.
alter table membership
    add column showcase_id uuid,
    add column access_until timestamptz,
    add check ((role::text = 'door') = (showcase_id is not null and access_until is not null));

/**
 * The general check, again: a door membership doesn't make anyone a member (they read nothing of the
 * school but their función's bloques and tickets); asked for by role, it still counts.
 */
create or replace function private.is_member(school uuid, roles public.member_role[] default null) returns boolean
    language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.membership m join public.school s on s.id = m.school_id
        where m.school_id = school and m.person_id = private.me() and m.status = 'active' and s.enabled
          and ((roles is null and m.role::text <> 'door') or m.role = any (roles)))
$$;

create or replace function private.my_schools() returns setof uuid
    language sql stable security definer set search_path = '' as $$
    select m.school_id from public.membership m join public.school s on s.id = m.school_id
    where m.person_id = private.me() and m.status = 'active' and s.enabled and m.role::text <> 'door'
$$;

/** The signed-in person keeps the door of this función, now (their access hasn't ended). */
create or replace function private.door_for(showcase uuid) returns boolean
    language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.membership m join public.school s on s.id = m.school_id
        where m.person_id = private.me() and m.role::text = 'door' and m.status = 'active' and s.enabled
          and m.showcase_id = door_for.showcase and now() <= m.access_until)
$$;
revoke execute on function private.door_for(uuid) from public, anon;
grant execute on function private.door_for(uuid) to authenticated;

alter table showcase
    add column ticket_price numeric(10, 2) check (ticket_price >= 0),
    add column presale_price numeric(10, 2) check (presale_price >= 0),
    -- The last day the presale price applies.
    add column presale_until date,
    add check ((presale_price is null) = (presale_until is null));

create type ticket_channel as enum ('app', 'reception', 'door');
create type ticket_order_state as enum ('pending', 'confirmed', 'cancelled');

/** One purchase: a quantity of tickets for one bloque, at the price of the day it was made. */
create table ticket_order (
    id           uuid primary key default gen_random_uuid(),
    school_id    uuid not null references school on delete cascade,
    showcase_id  uuid not null references showcase on delete cascade,
    slot_id      uuid not null references showcase_slot on delete cascade,
    /** The student it was bought under, in the app (a guardian buys under a child); none at reception. */
    student_id   uuid references person on delete set null,
    /** Who it's for, as typed at reception (optional). */
    buyer_name   text check (length(buyer_name) <= 120),
    quantity     smallint not null check (quantity between 1 and 20),
    unit_price   numeric(10, 2) not null check (unit_price >= 0),
    total        numeric(10, 2) generated always as (unit_price * quantity) stored,
    channel      ticket_channel not null,
    /** How it was paid, for a sale recorded at reception or the door (an app purchase's is on its screenshot). */
    method       text,
    state        ticket_order_state not null default 'pending',
    created_by   uuid references person,
    created_at   timestamptz not null default now(),
    confirmed_at timestamptz,
    check (channel <> 'app' or student_id is not null),
    check (channel = 'app' or method is not null)
);
create index on ticket_order (slot_id);
create index on ticket_order (student_id);

/** One ticket: one person, one bloque, a code unique in its función, used once at the door. */
create table ticket (
    id           uuid primary key default gen_random_uuid(),
    order_id     uuid not null references ticket_order on delete cascade,
    school_id    uuid not null references school on delete cascade,
    showcase_id  uuid not null references showcase on delete cascade,
    slot_id      uuid not null references showcase_slot on delete cascade,
    code         text not null check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
    number       smallint not null,
    used_at      timestamptz,
    used_by      uuid references person,
    unique (showcase_id, code),
    unique (order_id, number)
);
create index on ticket (slot_id);

alter table payment_proof add column ticket_order_id uuid references ticket_order on delete set null;
alter table payment_proof add constraint payment_proof_tickets check (covers::text <> 'tickets' or ticket_order_id is not null);
-- The student sends it with the rest of the screenshot's columns.
grant insert (ticket_order_id) on payment_proof to authenticated;

alter table ticket_order enable row level security;
alter table ticket enable row level security;

-- A purchase and its tickets are the buyer's (the student, or their guardian) and the directors'.
create policy "directors and the buyer read purchases" on ticket_order for select to authenticated
    using (private.is_director(school_id) or (student_id is not null and private.acts_for(school_id, student_id)));
create policy "directors and the buyer read tickets" on ticket for select to authenticated
    using (private.is_director(school_id)
        or exists (select 1 from ticket_order o where o.id = order_id and o.student_id is not null and private.acts_for(o.school_id, o.student_id)));
-- The door reads its función's bloques and tickets (codes and whether they're used: no names).
create policy "the door reads its función" on showcase for select to authenticated using (private.door_for(id));
create policy "the door reads its bloques" on showcase_slot for select to authenticated using (private.door_for(showcase_id));
create policy "the door reads its tickets" on ticket for select to authenticated using (private.door_for(showcase_id));
grant select on ticket_order, ticket to authenticated;

-- ---- Prices ----

/** The price of a ticket for a función today: the presale price up to its last day, then the full one. */
create or replace function private.ticket_price_today(showcase uuid) returns numeric
    language sql stable security definer set search_path = '' as $$
    select case when s.presale_price is not null and private.school_today(s.school_id) <= s.presale_until then s.presale_price else s.ticket_price end
    from public.showcase s where s.id = ticket_price_today.showcase
$$;

/** A director sets the función's ticket price, and optionally a presale price until a day. */
create or replace function public.set_ticket_prices(showcase_id uuid, price numeric, presale_price numeric default null, presale_until date default null) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
begin
    select * into sc from public.showcase where id = showcase_id;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only the school''s directors set ticket prices' using errcode = '42501';
    end if;
    if price is null or price < 0 or (presale_price is not null and (presale_price < 0 or presale_until is null)) then
        raise exception 'A price, and a presale price with its last day' using errcode = '22023';
    end if;
    if presale_until is not null and presale_until > coalesce(private.showcase_last_day(sc.id), presale_until) then
        raise exception 'The presale ends before the función' using errcode = '22023';
    end if;
    update public.showcase s
    set ticket_price = price, presale_price = set_ticket_prices.presale_price,
        presale_until = case when set_ticket_prices.presale_price is null then null else set_ticket_prices.presale_until end
    where s.id = sc.id;
end $$;

-- ---- Codes ----

/** A short code no other ticket of the función has: six letters and digits that can't be misread (no I, O, 0, 1). */
create or replace function private.new_ticket_code(showcase uuid) returns text
    language plpgsql security definer set search_path = '' as $$
declare
    alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    candidate text;
begin
    loop
        -- From the cryptographic generator, not random(): a code can't be predicted from others. The
        -- alphabet has 32 letters, which divides 256, so each byte maps to one without bias.
        select string_agg(substr(alphabet, 1 + (get_byte(r.b, i) % 32), 1), '') into candidate
        from (select extensions.gen_random_bytes(6) as b) r, generate_series(0, 5) i;
        exit when not exists (select 1 from public.ticket where showcase_id = new_ticket_code.showcase and code = candidate);
    end loop;
    return candidate;
end $$;

/** A confirmed purchase gets its tickets, one per person. */
create or replace function private.issue_tickets(order_id uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    o public.ticket_order;
begin
    select * into o from public.ticket_order where id = issue_tickets.order_id for update;
    if exists (select 1 from public.ticket t where t.order_id = o.id) then return; end if;
    insert into public.ticket (order_id, school_id, showcase_id, slot_id, code, number)
    select o.id, o.school_id, o.showcase_id, o.slot_id, private.new_ticket_code(o.showcase_id), n from generate_series(1, o.quantity) n;
    update public.ticket_order set state = 'confirmed', confirmed_at = now() where id = o.id;
end $$;

-- ---- Buying ----

/** A bloque that sells: of a función with a ticket price, not started yet. */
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
    if s.ends_at <= now() then
        raise exception 'This bloque is over' using errcode = '22023';
    end if;
    return s;
end $$;

/**
 * A student (or guardian, under a child) buys tickets in the app: a pending purchase at today's price,
 * paid with a screenshot the director confirms (the tickets are issued then). Returns its id.
 */
create or replace function public.buy_tickets(slot uuid, student uuid, quantity integer) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot := private.selling_slot(slot);
    saved uuid;
begin
    if not private.acts_for(s.school_id, student) then
        raise exception 'Only the student (or their guardian) buys under their name' using errcode = '42501';
    end if;
    if quantity is null or quantity not between 1 and 20 then
        raise exception 'Between 1 and 20 tickets' using errcode = '22023';
    end if;
    insert into public.ticket_order (school_id, showcase_id, slot_id, student_id, quantity, unit_price, channel, created_by)
    values (s.school_id, s.showcase_id, s.id, student, quantity, private.ticket_price_today(s.showcase_id), 'app', private.me())
    returning id into saved;
    return saved;
end $$;

/** A purchase not paid yet can be dropped by its buyer (nothing was paid, so it's no refund). */
create or replace function public.cancel_ticket_order(order_id uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    o public.ticket_order;
begin
    select * into o from public.ticket_order where id = order_id;
    if o.id is null or not (private.is_director(o.school_id) or (o.student_id is not null and private.acts_for(o.school_id, o.student_id))) then
        raise exception 'Only the buyer or a director drops a purchase' using errcode = '42501';
    end if;
    if o.state <> 'pending' or exists (select 1 from public.payment_proof p where p.ticket_order_id = o.id and p.state <> 'rejected') then
        raise exception 'Only a purchase with nothing paid can be dropped' using errcode = '22023';
    end if;
    update public.ticket_order set state = 'cancelled' where id = o.id;
end $$;

/** A sale paid on the spot: by a director at reception, or by the door at the door. Its tickets are issued at once. Returns its id. */
create or replace function public.sell_tickets(slot uuid, quantity integer, method text, buyer_name text default null) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot := private.selling_slot(slot);
    saved uuid;
begin
    if not (private.is_director(s.school_id) or private.door_for(s.showcase_id)) then
        raise exception 'Only the school''s directors and its door record ticket sales' using errcode = '42501';
    end if;
    if quantity is null or quantity not between 1 and 20 then
        raise exception 'Between 1 and 20 tickets' using errcode = '22023';
    end if;
    if length(btrim(coalesce(method, ''))) = 0 then
        raise exception 'Say how it was paid' using errcode = '22023';
    end if;
    insert into public.ticket_order (school_id, showcase_id, slot_id, buyer_name, quantity, unit_price, channel, method, created_by)
    values (s.school_id, s.showcase_id, s.id, nullif(btrim(buyer_name), ''), quantity, private.ticket_price_today(s.showcase_id),
            case when private.is_director(s.school_id) then 'reception' else 'door' end::public.ticket_channel, btrim(method), private.me())
    returning id into saved;
    perform private.issue_tickets(saved);
    return saved;
end $$;

-- ---- Paying with a screenshot: the usual flow, for a purchase ----

/**
 * A screenshot for tickets: the student's (or guardian's) own, for a pending purchase of theirs, at
 * its total; it's checked here instead of by the general check (which knows months, visits and fees).
 */
create or replace function private.ticket_proof_saved() returns trigger
    language plpgsql security definer set search_path = '' as $$
declare
    o public.ticket_order;
begin
    if not private.acts_for(new.school_id, new.student_id) then
        raise exception 'Only the student (or their guardian) uploads their screenshots' using errcode = '42501';
    end if;
    select * into o from public.ticket_order where id = new.ticket_order_id;
    if o.id is null or o.student_id <> new.student_id or o.school_id <> new.school_id or o.state <> 'pending' then
        raise exception 'The screenshot is for a purchase of the student''s still to pay' using errcode = '23514';
    end if;
    if new.method in ('totalpass', 'wellhub') then
        raise exception 'Tickets are paid by card, transfer or cash' using errcode = '23514';
    end if;
    if new.file_path <> format('%s/proofs/%s/%s.jpg', new.school_id, new.student_id, new.id) then
        raise exception 'The file path is set by its ids' using errcode = '23514';
    end if;
    new.expected := o.total;
    new.state := 'uploaded';
    new.reason := null;
    new.decided_by := null;
    new.decided_at := null;
    new.created_by := private.me();
    new.created_at := now();
    return new;
end $$;

drop trigger proof_saved on payment_proof;
create trigger proof_saved before insert on payment_proof
    for each row when (new.covers::text <> 'tickets') execute function private.proof_saved();
create trigger ticket_proof_saved before insert on payment_proof
    for each row when (new.covers::text = 'tickets') execute function private.ticket_proof_saved();

/** Confirming a ticket screenshot issues the purchase's tickets, and the buyer is told. */
create or replace function private.ticket_proof_decided() returns trigger
    language plpgsql security definer set search_path = '' as $$
begin
    if new.state = 'confirmed' and new.ticket_order_id is not null then
        perform private.issue_tickets(new.ticket_order_id);
        perform private.notify_student(new.school_id, new.student_id, 'tickets_ready',
            jsonb_build_object('order_id', new.ticket_order_id), true);
    end if;
    return new;
end $$;

create trigger ticket_proof_decided after update of state on payment_proof
    for each row when (old.state is distinct from new.state and new.covers::text = 'tickets') execute function private.ticket_proof_decided();

-- ---- At the door ----

/**
 * Marks a ticket used, by its code (scanned from its QR, or typed from the printed table), for the
 * bloque being let in. Answers what happened: ok, already used (and when), for another bloque, or
 * unknown, with the purchase's tickets still unused, so a family arriving together can go in at once.
 */
create or replace function public.redeem_ticket(slot uuid, code text) returns jsonb
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
    tk public.ticket;
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null or not (private.is_director(s.school_id) or private.door_for(s.showcase_id)) then
        raise exception 'Only the door checks tickets' using errcode = '42501';
    end if;
    select * into tk from public.ticket t where t.showcase_id = s.showcase_id and t.code = upper(btrim(redeem_ticket.code)) for update;
    if tk.id is null then
        return jsonb_build_object('result', 'unknown');
    end if;
    if tk.slot_id <> s.id then
        return jsonb_build_object('result', 'other_block', 'ticket_id', tk.id, 'slot_id', tk.slot_id);
    end if;
    if tk.used_at is not null then
        return jsonb_build_object('result', 'used', 'ticket_id', tk.id, 'used_at', tk.used_at);
    end if;
    update public.ticket set used_at = now(), used_by = private.me() where id = tk.id;
    return jsonb_build_object('result', 'ok', 'ticket_id', tk.id, 'order_id', tk.order_id,
        'left', (select count(*) from public.ticket t where t.order_id = tk.order_id and t.used_at is null));
end $$;

/** Lets in the rest of a purchase at once (a family arriving together): its unused tickets for that bloque. */
create or replace function public.redeem_order(slot uuid, order_id uuid) returns integer
    language plpgsql security definer set search_path = '' as $$
declare
    s public.showcase_slot;
    n integer;
begin
    select * into s from public.showcase_slot where id = slot;
    if s.id is null or not (private.is_director(s.school_id) or private.door_for(s.showcase_id)) then
        raise exception 'Only the door checks tickets' using errcode = '42501';
    end if;
    update public.ticket t set used_at = now(), used_by = private.me()
    where t.order_id = redeem_order.order_id and t.slot_id = s.id and t.used_at is null;
    get diagnostics n = row_count;
    return n;
end $$;

-- ---- Inviting the door ----

/**
 * A director invites someone to keep the door of a función: their access ends by itself the day after
 * its last bloque (in the school's time zone). Inviting them again (another función) moves it there.
 */
create or replace function public.invite_door(showcase uuid, email text, full_name text) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    sc public.showcase;
    who uuid;
    member uuid;
    zone text;
    last_day date;
begin
    select * into sc from public.showcase where id = invite_door.showcase;
    if sc.id is null or not private.is_director(sc.school_id) then
        raise exception 'Only the school''s directors invite the door' using errcode = '42501';
    end if;
    if invite_door.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(btrim(invite_door.full_name)) = 0 then
        raise exception 'An email and a name are needed' using errcode = '22023';
    end if;
    last_day := private.showcase_last_day(sc.id);
    if last_day is null or last_day < private.school_today(sc.school_id) then
        raise exception 'Only a función with bloques ahead has a door' using errcode = '22023';
    end if;
    select time_zone into zone from public.school where id = sc.school_id;
    who := private.person_by_email(invite_door.email);
    if who is null then
        insert into public.person (full_name) values (btrim(invite_door.full_name)) returning id into who;
    end if;
    insert into public.membership (school_id, person_id, role, showcase_id, access_until)
    values (sc.school_id, who, 'door', sc.id, (last_day + 1)::timestamp at time zone zone)
    on conflict (school_id, person_id, role) do update
        set showcase_id = excluded.showcase_id, access_until = excluded.access_until,
            status = case when public.membership.status = 'inactive' then 'invited' else public.membership.status end,
            inactive_since = null
    returning id into member;
    perform private.issue_invitation(member, invite_door.email, (select p.full_name from public.person p where p.id = private.me()));
end $$;

/** A director ends someone's door access before its time. */
create or replace function public.end_door(membership uuid) returns void
    language plpgsql security definer set search_path = '' as $$
declare
    m public.membership;
begin
    select * into m from public.membership where id = end_door.membership;
    if m.id is null or m.role::text <> 'door' or not private.is_director(m.school_id) then
        raise exception 'Only the school''s directors end the door''s access' using errcode = '42501';
    end if;
    update public.membership set status = 'inactive', inactive_since = private.school_today(m.school_id) where id = m.id;
end $$;

/** The invitation, spent: a teacher, a director or the door is active at once (a student, after the card and terms). */
create or replace function public.redeem_invitation(token text, login uuid) returns jsonb
    language plpgsql security definer set search_path = '' as $$
declare
    i public.invitation;
    m public.membership;
begin
    select * into i from public.invitation where token_hash = extensions.digest(token, 'sha256') for update;
    if i.id is null or i.used_at is not null or i.cancelled_at is not null or i.expires_at <= now() then
        raise exception 'This link has expired or was already used' using errcode = 'P0001';
    end if;
    select * into m from public.membership where id = i.membership_id;
    update public.person set user_id = login where id = m.person_id and user_id is null;
    if (select user_id from public.person where id = m.person_id) <> login then
        raise exception 'This invitation is for another login' using errcode = '42501';
    end if;
    update public.invitation set used_at = now() where id = i.id;
    update public.membership set status = 'active' where person_id = m.person_id and school_id = m.school_id
        and role::text in ('teacher', 'director', 'door') and status = 'invited';
    return jsonb_build_object('school_id', m.school_id, 'role', m.role);
end $$;

revoke execute on function public.invite_door(uuid, text, text), public.end_door(uuid) from public, anon;
grant execute on function public.invite_door(uuid, text, text), public.end_door(uuid) to authenticated;

revoke execute on function private.ticket_price_today(uuid), private.new_ticket_code(uuid), private.issue_tickets(uuid),
    private.selling_slot(uuid), private.ticket_proof_saved(), private.ticket_proof_decided() from public, anon, authenticated;
revoke execute on function public.set_ticket_prices(uuid, numeric, numeric, date), public.buy_tickets(uuid, uuid, integer),
    public.cancel_ticket_order(uuid), public.sell_tickets(uuid, integer, text, text), public.redeem_ticket(uuid, text),
    public.redeem_order(uuid, uuid) from public, anon;
grant execute on function public.set_ticket_prices(uuid, numeric, numeric, date), public.buy_tickets(uuid, uuid, integer),
    public.cancel_ticket_order(uuid), public.sell_tickets(uuid, integer, text, text), public.redeem_ticket(uuid, text),
    public.redeem_order(uuid, uuid) to authenticated;
