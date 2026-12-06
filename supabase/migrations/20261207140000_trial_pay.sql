-- Trial classes pay the teacher (rule 24): each school's pay rule says how much the teacher who gave
-- the session gets for each student who came on a trial class, on top of the scheme (0: nothing, as
-- before). Trial students still don't count toward a scheme's students (ranges, shares).

alter table teacher_pay_rule add column trial_pay numeric(10, 2) not null default 0 check (trial_pay >= 0);

drop function public.save_pay_rule(uuid, pay_days, pay_scheme, numeric, smallint, numeric, numeric, jsonb, jsonb);

/**
 * Saves a new rule, from the period going on today (closed periods keep theirs). `rates` is
 * [{teacher_id, amount}], `tiers` [{from, to, amount}] with the last `to` empty ("or more"). Ranges
 * must start at 1 and follow each other without gaps. `trial_pay` is what each trial student pays the
 * teacher. The school's teachers are told.
 */
create function public.save_pay_rule(school uuid, days public.pay_days, scheme public.pay_scheme, default_per_session numeric default null,
                                     percent smallint default null, pass_value numeric default null, empty_pay numeric default 0,
                                     rates jsonb default '[]', tiers jsonb default '[]', trial_pay numeric default 0) returns uuid
    language plpgsql security definer set search_path = '' as $$
declare
    rule uuid;
    today date := private.school_today(save_pay_rule.school);
    expected integer := 1;
    t record;
    n integer := 0;
begin
    if not private.is_director(save_pay_rule.school) then
        raise exception 'Only the school''s directors set teacher pay' using errcode = '42501';
    end if;
    if scheme = 'tiers' then
        for t in select (e.x ->> 'from')::int as f, (e.x ->> 'to')::int as u, (e.x ->> 'amount')::numeric as a, e.i, count(*) over () as total
                 from jsonb_array_elements(tiers) with ordinality as e(x, i) order by e.i loop
            if t.f <> expected or (t.i < t.total and (t.u is null or t.u < t.f)) or (t.i = t.total and t.u is not null) or coalesce(t.a, 0) <= 0 then
                raise exception 'Ranges start at 1, follow each other, end in "or more", and each pays something' using errcode = '22023';
            end if;
            expected := coalesce(t.u, 0) + 1;
            n := n + 1;
        end loop;
        if n = 0 then
            raise exception 'Add at least one range' using errcode = '22023';
        end if;
    end if;
    insert into public.teacher_pay_rule (school_id, starts_on, days, scheme, default_per_session, percent, pass_value, empty_pay, trial_pay, created_by)
    values (save_pay_rule.school, lower(private.period_of(days, today)), days, scheme, default_per_session, percent, pass_value, coalesce(empty_pay, 0),
            coalesce(trial_pay, 0), private.me())
    returning id into rule;
    insert into public.teacher_pay_rate (rule_id, teacher_id, amount)
    select rule, (x ->> 'teacher_id')::uuid, (x ->> 'amount')::numeric from jsonb_array_elements(rates) x
    where exists (select 1 from public.membership m where m.school_id = save_pay_rule.school and m.person_id = (x ->> 'teacher_id')::uuid and m.role = 'teacher');
    insert into public.teacher_pay_tier (rule_id, from_students, to_students, amount)
    select rule, (x ->> 'from')::smallint, (x ->> 'to')::smallint, (x ->> 'amount')::numeric from jsonb_array_elements(tiers) x where scheme = 'tiers';
    perform private.notify(m.person_id, save_pay_rule.school, 'pay_rule', jsonb_build_object('rule_id', rule, 'scheme', scheme))
    from public.membership m where m.school_id = save_pay_rule.school and m.role = 'teacher' and m.status = 'active';
    return rule;
end $$;

revoke execute on function public.save_pay_rule(uuid, pay_days, pay_scheme, numeric, smallint, numeric, numeric, jsonb, jsonb, numeric) from public, anon;
grant execute on function public.save_pay_rule(uuid, pay_days, pay_scheme, numeric, smallint, numeric, numeric, jsonb, jsonb, numeric) to authenticated;

/** One session's pay for whoever gave it, by the rule of its period, and what's still waiting on confirmations. */
create or replace function private.session_pay(s public.session, out counted integer, out amount numeric, out pending numeric)
    language plpgsql stable security definer set search_path = '' as $$
declare
    day date := (select (s.starts_at at time zone time_zone)::date from public.school where id = s.school_id);
    rule public.teacher_pay_rule := private.rule_on(s.school_id, day);
    giver uuid := coalesce(s.substitute_id, s.teacher_id);
    trials integer;
    v record;
begin
    select count(*) into counted from private.counted_students(s.id);
    amount := 0;
    pending := 0;
    if rule.id is null or s.status <> 'scheduled' then return; end if;
    if rule.scheme = 'per_session' then
        amount := coalesce((select r.amount from public.teacher_pay_rate r where r.rule_id = rule.id and r.teacher_id = giver), rule.default_per_session);
    elsif rule.scheme = 'tiers' then
        amount := case when counted = 0 then rule.empty_pay else coalesce((select t.amount from public.teacher_pay_tier t where t.rule_id = rule.id
                   and counted >= t.from_students and (t.to_students is null or counted <= t.to_students)), 0) end;
    else
        for v in select (private.attendance_value(s, who, rule)).* from private.counted_students(s.id) who loop
            if v.confirmed then amount := amount + v.value; else pending := pending + v.value; end if;
        end loop;
        amount := round(amount * rule.percent / 100.0, 2);
        pending := round(pending * rule.percent / 100.0, 2);
    end if;
    -- Each student who came on a trial class adds what the director set for it.
    select count(*) into trials from public.attendance a
    where a.session_id = s.id and a.kind = 'student'
      and exists (select 1 from public.booking b where b.session_id = s.id and b.student_id = a.person_id and b.kind = 'trial');
    amount := amount + trials * rule.trial_pay;
end $$;

revoke execute on function private.session_pay(public.session) from public, anon, authenticated;
