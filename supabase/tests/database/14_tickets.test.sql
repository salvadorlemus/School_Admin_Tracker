-- Tickets: one price per función with an optional presale, bought in the app and paid with a
-- screenshot (issued once a director confirms it), sold at reception, one code per person, used once.
begin;
create extension if not exists pgtap with schema extensions;
select plan(59);

create or replace function pg_temp.login(email text) returns uuid language plpgsql as $$
declare uid uuid := gen_random_uuid();
begin
    insert into auth.users (id, email, aud, role) values (uid, email, 'authenticated', 'authenticated');
    return uid;
end $$;

create or replace function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
    if uid is null then
        reset role;
        perform set_config('request.jwt.claims', '', true);
    else
        perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
        set local role authenticated;
    end if;
end $$;

create temp table ids (name text primary key, id uuid);
grant select, insert on ids to authenticated;
create function pg_temp.id(key text) returns uuid language sql as $$ select id from ids where name = key $$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/Mexico_City')::date $$;

with s as (insert into school (name) values ('Tix A'), ('Tix B') returning id, name)
insert into ids select case name when 'Tix A' then 'A' else 'B' end, id from s;
insert into ids values ('u_door', pg_temp.login('door@tix.mx')), ('u_dir', pg_temp.login('dir@tix.mx')), ('u_teacher', pg_temp.login('teacher@tix.mx')),
    ('u_student', pg_temp.login('student@tix.mx')), ('u_peer', pg_temp.login('peer@tix.mx')), ('u_other', pg_temp.login('other@tix.mx'));
insert into person (user_id, full_name) select id, name from ids where name like 'u\_%' and name <> 'u_door';
insert into ids select 'p_' || substr(i.name, 3), p.id from ids i join person p on p.user_id = i.id;
insert into terms (school_id, file_path) select id, 'tix-terms.pdf' from school;
insert into membership (school_id, person_id, role, status, payment_day) values
    (pg_temp.id('A'), pg_temp.id('p_dir'), 'director', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_teacher'), 'teacher', 'active', null),
    (pg_temp.id('A'), pg_temp.id('p_student'), 'student', 'active', 15),
    (pg_temp.id('A'), pg_temp.id('p_peer'), 'student', 'active', 15),
    (pg_temp.id('B'), pg_temp.id('p_other'), 'student', 'active', 30);

select pg_temp.act_as(pg_temp.id('u_dir'));
insert into ids select 'show', public.save_showcase(pg_temp.id('A'), null, 'Función', jsonb_build_array(
    jsonb_build_object('day', pg_temp.today() + 10, 'start', '17:00', 'end', '18:30', 'place', 'Teatro', 'seats', 3),
    jsonb_build_object('day', pg_temp.today() + 10, 'start', '19:00', 'end', '20:30', 'place', 'Teatro', 'seats', 3)));
insert into ids select 'b1', id from showcase_slot where showcase_id = pg_temp.id('show') order by starts_at limit 1;
insert into ids select 'b2', id from showcase_slot where showcase_id = pg_temp.id('show') order by starts_at desc limit 1;

-- ---- Prices ----
select pg_temp.act_as(pg_temp.id('u_student'));
select throws_ok($$ select public.buy_tickets(pg_temp.id('b1'), pg_temp.id('p_student'), 2) $$, '22023', null, 'nothing sells before there''s a price');
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.set_ticket_prices(pg_temp.id('show'), 200) $$, '42501', null, 'a teacher can''t set prices');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.set_ticket_prices(pg_temp.id('show'), 200, 150) $$, '22023', null, 'a presale price needs its last day');
select throws_ok($$ select public.set_ticket_prices(pg_temp.id('show'), 200, 150, pg_temp.today() + 30) $$, '22023', null, 'the presale ends before the función');
select lives_ok($$ select public.set_ticket_prices(pg_temp.id('show'), 200, 150, pg_temp.today() + 5) $$, 'a director sets the price and a presale');

-- ---- Buying in the app ----
select pg_temp.act_as(pg_temp.id('u_student'));
select throws_ok($$ select public.buy_tickets(pg_temp.id('b1'), pg_temp.id('p_peer'), 2) $$, '42501', null, 'a student buys only under their own name');
select throws_ok($$ select public.buy_tickets(pg_temp.id('b1'), pg_temp.id('p_student'), 0) $$, '22023', null, 'at least one ticket');
insert into ids select 'o1', public.buy_tickets(pg_temp.id('b1'), pg_temp.id('p_student'), 4);
select is((select (unit_price, total, state::text) from ticket_order where id = pg_temp.id('o1')), (150.00::numeric(10,2), 600.00::numeric(10,2), 'pending'::text),
    'a pending purchase at the presale price, its total worked out');
select is((select count(*)::int from ticket where order_id = pg_temp.id('o1')), 0, 'no tickets until it''s paid');
insert into ids values ('proof1', gen_random_uuid());
select throws_ok($$ insert into payment_proof (id, school_id, student_id, method, covers, amount, file_path, ticket_order_id)
    values (pg_temp.id('proof1'), pg_temp.id('A'), pg_temp.id('p_student'), 'totalpass', 'tickets', 600,
            pg_temp.id('A') || '/proofs/' || pg_temp.id('p_student') || '/' || pg_temp.id('proof1') || '.jpg', pg_temp.id('o1')) $$,
    '23514', null, 'tickets aren''t paid with TotalPass');
insert into storage.objects (bucket_id, name) values ('lyra', pg_temp.id('A') || '/proofs/' || pg_temp.id('p_student') || '/' || pg_temp.id('proof1') || '.jpg');
select lives_ok($$ insert into payment_proof (id, school_id, student_id, method, covers, amount, file_path, ticket_order_id)
    values (pg_temp.id('proof1'), pg_temp.id('A'), pg_temp.id('p_student'), 'transfer', 'tickets', 600,
            pg_temp.id('A') || '/proofs/' || pg_temp.id('p_student') || '/' || pg_temp.id('proof1') || '.jpg', pg_temp.id('o1')) $$,
    'the student uploads the screenshot for their purchase');
select is((select expected from payment_proof where id = pg_temp.id('proof1')), 600.00::numeric(10,2), 'checked against the purchase''s total');
select throws_ok($$ select public.cancel_ticket_order(pg_temp.id('o1')) $$, '42501', null, 'the buyer never drops a purchase: it waits for its screenshot');
select pg_temp.act_as(pg_temp.id('u_peer'));
select is((select count(*)::int from ticket_order), 0, 'another student doesn''t see the purchase');

select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.decide_proof(pg_temp.id('proof1'), true) $$, 'the director confirms the screenshot');
select is((select state::text from ticket_order where id = pg_temp.id('o1')), 'confirmed', 'the purchase is confirmed');
select is((select count(*)::int from ticket where order_id = pg_temp.id('o1')), 4, 'and one ticket per person is issued');
select is((select count(distinct code)::int from ticket where order_id = pg_temp.id('o1')), 4, 'each with its own code');
select ok((select bool_and(code ~ '^[A-HJ-NP-Z2-9]{6}$') from ticket), 'codes are six letters and digits that can''t be misread');
select pg_temp.act_as(null);
select is((select count(*)::int from notification where kind = 'tickets_ready' and person_id = pg_temp.id('p_student')), 1, 'the buyer is told the tickets are ready');
select pg_temp.act_as(pg_temp.id('u_student'));
select is((select count(*)::int from ticket), 4, 'the buyer sees their tickets');

-- Dropping a purchase not paid yet.
insert into ids select 'o2', public.buy_tickets(pg_temp.id('b2'), pg_temp.id('p_student'), 1);
select throws_ok($$ select public.cancel_ticket_order(pg_temp.id('o2')) $$, '42501', null, 'not even an unpaid one');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.cancel_ticket_order(pg_temp.id('o2')) $$, 'a director drops an unpaid purchase');
select pg_temp.act_as(pg_temp.id('u_student'));
select is((select state::text from ticket_order where id = pg_temp.id('o2')), 'cancelled', 'it''s cancelled, nothing to refund');

-- ---- At reception ----
select pg_temp.act_as(pg_temp.id('u_student'));
select throws_ok($$ select public.sell_tickets(pg_temp.id('b2'), 2, 'cash') $$, '42501', null, 'only directors record sales');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.sell_tickets(pg_temp.id('b2'), 2, '') $$, '22023', null, 'a sale says how it was paid');
insert into ids select 'o3', public.sell_tickets(pg_temp.id('b2'), 2, 'cash', 'Familia Pérez');
select is((select (channel::text, state::text) from ticket_order where id = pg_temp.id('o3')), ('reception'::text, 'confirmed'::text), 'a reception sale is confirmed at once');
select is((select count(*)::int from ticket where order_id = pg_temp.id('o3')), 2, 'with its tickets');

-- ---- At the door ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.redeem_ticket(pg_temp.id('b1'), 'AAAAAA') $$, '42501', null, 'a teacher doesn''t check tickets');
select pg_temp.act_as(pg_temp.id('u_dir'));
select is((select public.redeem_ticket(pg_temp.id('b1'), lower((select code from ticket where order_id = pg_temp.id('o1') and number = 1))) ->> 'result'), 'ok',
    'a ticket lets one person in (the code typed in any case)');
select is((select public.redeem_ticket(pg_temp.id('b1'), (select code from ticket where order_id = pg_temp.id('o1') and number = 1)) ->> 'result'), 'used',
    'the same code again says it was used');
select is((select public.redeem_ticket(pg_temp.id('b1'), (select code from ticket where order_id = pg_temp.id('o3') and number = 1)) ->> 'result'), 'other_block',
    'a ticket for another bloque says so');
select is((select public.redeem_ticket(pg_temp.id('b1'), 'ZZZZZZ') ->> 'result'), 'unknown', 'an unknown code says so');
select is((select public.redeem_order(pg_temp.id('b1'), pg_temp.id('o1'))), 3, 'the rest of a family''s purchase goes in at once');
select is((select count(*)::int from ticket where order_id = pg_temp.id('o1') and used_at is null), 0, 'all its tickets are used');

-- ---- The door: an outside person for one función, until the day after its last bloque ----
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.invite_door(pg_temp.id('show'), 'door@tix.mx', 'Puerta') $$, '42501', null, 'a teacher can''t invite the door');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.invite_door(pg_temp.id('show'), 'door@tix.mx', 'Puerta') $$, 'a director invites the door');
select pg_temp.act_as(null);
select is((select (status::text, access_until) from membership where role::text = 'door'),
    ('invited'::text, ((pg_temp.today() + 11)::timestamp at time zone 'America/Mexico_City')), 'invited, with access until the day after the last bloque');
-- Their invitation spent: a login, and the door active.
update person set user_id = pg_temp.id('u_door') where id = (select person_id from membership where role::text = 'door');
update membership set status = 'active' where role::text = 'door';
select pg_temp.act_as(pg_temp.id('u_door'));
select is((select count(*)::int from showcase_slot), 2, 'the door reads its función''s bloques');
select is((select count(*)::int from ticket), (select count(*)::int from ticket where showcase_id = pg_temp.id('show')), 'and its tickets');
select is((select count(*)::int from ticket_order) + (select count(*)::int from announcement) + (select count(*)::int from person where id = pg_temp.id('p_student')), 0,
    'but no purchases, no board, no students');
select ok(not private.is_member(pg_temp.id('A')), 'a door membership makes nobody a member');
select is((select public.redeem_ticket(pg_temp.id('b2'), (select code from ticket where order_id = pg_temp.id('o3') and number = 1)) ->> 'result'), 'ok', 'the door lets people in');
insert into ids select 'o4', public.sell_tickets(pg_temp.id('b2'), 1, 'cash');
select pg_temp.act_as(null);
select is((select channel::text from ticket_order where id = pg_temp.id('o4')), 'door', 'and records sales at the door');
update membership set access_until = now() - interval '1 minute' where role::text = 'door';
select pg_temp.act_as(pg_temp.id('u_door'));
select throws_ok($$ select public.redeem_ticket(pg_temp.id('b2'), 'AAAAAA') $$, '42501', null, 'once their access ends, the door can''t check tickets');
select is((select count(*)::int from ticket) + (select count(*)::int from showcase_slot), 0, 'nor read anything');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.end_door((select id from membership where role::text = 'door')) $$, 'a director ends the door''s access');
select pg_temp.act_as(null);
select is((select status::text from membership where role::text = 'door'), 'inactive', 'it''s inactive');

-- ---- Another school ----
select pg_temp.act_as(pg_temp.id('u_other'));
select is((select count(*)::int from ticket) + (select count(*)::int from ticket_order), 0, 'another school sees nothing');

-- ---- A late block still sells for 2 hours after its scheduled end ----
select pg_temp.act_as(null);
update showcase_slot set starts_at = now() - interval '3 hours', ends_at = now() - interval '1 hour' where id = pg_temp.id('b2');
select pg_temp.act_as(pg_temp.id('u_dir'));
select lives_ok($$ select public.sell_tickets(pg_temp.id('b2'), 1, 'cash') $$, 'a block that ended an hour ago (running late) still sells');
select pg_temp.act_as(null);
update showcase_slot set starts_at = now() - interval '5 hours', ends_at = now() - interval '3 hours' where id = pg_temp.id('b2');
select pg_temp.act_as(pg_temp.id('u_dir'));
select throws_ok($$ select public.sell_tickets(pg_temp.id('b2'), 1, 'cash') $$, '22023', null, 'one that ended 3 hours ago doesn''t');

-- ---- Coming in late to another block, for a fee (block 2 is over now) ----
insert into ids select 'late_tk', id from ticket where order_id = pg_temp.id('o3') and number = 2;
select is((select (public.redeem_ticket(pg_temp.id('b1'), (select code from ticket where id = pg_temp.id('late_tk'))) ->> 'late')::boolean), false,
    'with no late-entry fee set, a past block''s ticket can''t come in late');
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.set_late_fee(pg_temp.id('show'), 50) $$, '42501', null, 'only a director sets the late-entry fee');
select pg_temp.act_as(pg_temp.id('u_dir'));
select public.set_late_fee(pg_temp.id('show'), 50);
select is((select public.redeem_ticket(pg_temp.id('b1'), (select code from ticket where id = pg_temp.id('late_tk'))) - 'ticket_id' - 'slot_id'),
    '{"result": "other_block", "late": true, "fee": 50.00}'::jsonb, 'then the door is told it may come in, and for how much');
select lives_ok($$ select public.late_entry(pg_temp.id('b1'), pg_temp.id('late_tk'), 'cash') $$, 'the door lets them in, recording the fee');
select is((select (unit_price, channel::text, state::text) from ticket_order where late_ticket_id = pg_temp.id('late_tk')), (50.00::numeric(10,2), 'door'::text, 'confirmed'::text),
    'as a confirmed door sale of the fee');
select throws_ok($$ select public.late_entry(pg_temp.id('b1'), pg_temp.id('late_tk'), 'cash') $$, '22023', null, 'the ticket is used: once');

-- ---- Exports are logged ----
select lives_ok($$ select public.log_export(pg_temp.id('A'), true) $$, 'a director''s export is logged');
select pg_temp.act_as(pg_temp.id('u_teacher'));
select throws_ok($$ select public.log_export(pg_temp.id('A'), false) $$, '42501', null, 'only a director exports');

select * from finish();
rollback;
