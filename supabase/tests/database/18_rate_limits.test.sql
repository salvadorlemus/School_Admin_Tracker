-- Limits on what can be called over and over: the public links (counted per caller by the Edge
-- Function) and the emails a signed-in person makes the app send (60 an hour).
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

-- ---- The public links' counter (the Edge Function, with the secret key) ----
select is((select count(*)::int from generate_series(1, 20) n where public.rate_hit('caller-a', 20)), 20, 'twenty calls a minute pass');
select is(public.rate_hit('caller-a', 20), false, 'the next one is refused');
select is(public.rate_hit('caller-b', 20), true, 'another caller has their own count');
set local role authenticated;
select throws_ok($$ select public.rate_hit('caller-c', 20) $$, '42501', null, 'nobody signed in calls the counter');
reset role;

-- ---- Emails a signed-in person makes the app send ----
insert into auth.users (id, email, aud, role) values ('00000000-0000-0000-0000-0000000009a1', 'rate@rl.mx', 'authenticated', 'authenticated');
insert into person (user_id, full_name) values ('00000000-0000-0000-0000-0000000009a1', 'Rate');
select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-0000000009a1', 'role', 'authenticated')::text, true);
insert into email_outbox (to_email, kind) select 'x' || n || '@rl.mx', 'invite' from generate_series(1, 60) n;
select throws_ok($$ insert into email_outbox (to_email, kind) values ('flood@rl.mx', 'invite') $$, 'P0001', null, 'past 60 emails an hour, no more');

select * from finish();
rollback;
