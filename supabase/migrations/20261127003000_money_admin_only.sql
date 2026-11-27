-- Money on a deal is admins-only, like the old tracker: the assignment fee, actual profit,
-- reductions, the partner split and buyer financing. Regular users get the asking price
-- (contract price + fee) for Dispo, the same thing the old server sent them.
--
-- The money lives in deal_money, which only admins can read. A trigger on deals moves money
-- fields out of every save: an admin's (or the import's) values are kept, a regular user's are
-- dropped, so the app can keep saving a deal as one record.

create or replace function public.money_keys()
returns text[] language sql immutable set search_path = public as $$
  select array['assignment_fee', 'actual_profit', 'reduction', 'reduction_amount', 'split',
               'financing_provided', 'financing_amount', 'financing_profit', 'financing_notes'];
$$;

create table public.deal_money (
  deal_id    text primary key references public.deals (id) on delete cascade deferrable initially deferred,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.deal_money enable row level security;
-- Read by admins only; written only by the trigger below (no insert/update/delete policies).
create policy "admins read money" on public.deal_money for select using (public.is_admin());

create or replace function public.deals_split_money()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  k       text[] := public.money_keys();
  sent    jsonb;
  cur     jsonb;
  merged  jsonb;
  fee     numeric;
  -- Admins, the server-side import (service role) and migrations may set money; nobody else.
  trusted boolean := public.is_admin()
                     or coalesce(auth.role(), '') = 'service_role'
                     or session_user <> 'authenticator';
begin
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into sent
    from jsonb_each(new.data) where key = any (k);
  new.data := new.data - k - 'asking_price';
  select m.data into cur from public.deal_money m where m.deal_id = new.id;

  if trusted and sent <> '{}'::jsonb then
    merged := coalesce(cur, '{}'::jsonb) || sent;
    if cur is distinct from merged then
      insert into public.deal_money (deal_id, data) values (new.id, merged)
        on conflict (deal_id) do update set data = excluded.data, updated_at = now();
      if coalesce(current_setting('winvest.backfill', true), '') <> 'on' then
        insert into public.deal_history (deal_id, action, changed_by, before, after)
          values (new.id, 'money', auth.uid(), cur, merged);
      end if;
    end if;
    cur := merged;
  end if;

  fee := public.try_num(cur ->> 'assignment_fee');
  if fee is not null then
    new.data := new.data || jsonb_build_object('asking_price', coalesce(public.try_num(new.data ->> 'contract_price'), 0) + fee);
  end if;
  return new;
end;
$$;
revoke execute on function public.deals_split_money() from public, anon, authenticated;

create trigger deals_split_money before insert or update on public.deals
  for each row execute function public.deals_split_money();

-- Move the money already on each deal, without bumping updated_at or logging 105 edits.
select set_config('winvest.backfill', 'on', false);
alter table public.deals disable trigger deals_touch;
alter table public.deals disable trigger deals_audit;
update public.deals set data = data;
alter table public.deals enable trigger deals_touch;
alter table public.deals enable trigger deals_audit;
select set_config('winvest.backfill', '', false);

-- Older history rows hold full copies of a deal; take the money out of them too.
update public.deal_history
   set before = case when before is null then null else before - public.money_keys() end,
       after  = case when after  is null then null else after  - public.money_keys() end
 where action <> 'money';

drop policy "members read history" on public.deal_history;
create policy "members read history" on public.deal_history for select
  using (public.is_member() and (action <> 'money' or public.is_admin()));

-- Recurring expenses feed the monthly P&L: admins only, like the old app.
drop policy "members read records" on public.records;
drop policy "members write records" on public.records;
drop policy "members update records" on public.records;
create policy "members read records" on public.records for select
  using (public.is_member() and (collection not in ('winfin', 'monthly', 'platforms', 'recurring') or public.is_admin()));
create policy "members write records" on public.records for insert
  with check (public.is_member() and (collection not in ('winfin', 'monthly', 'platforms', 'recurring') or public.is_admin()));
create policy "members update records" on public.records for update
  using (public.is_member() and (collection not in ('winfin', 'monthly', 'platforms', 'recurring') or public.is_admin()));

-- Admins see a fee change from another admin without reloading.
alter publication supabase_realtime add table public.deal_money;
