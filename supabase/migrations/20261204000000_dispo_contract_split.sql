-- Regular users must never see, or be able to work out, any profit figure.
--
-- The fee is the gap between the contract price (what we pay the seller) and the asking price / buyer offers
-- (what the buyer pays). So no one but an admin may see both sides:
--   * Dispo staff (profiles.dispo = true) see the asking price and buyer offers, never the contract price.
--   * Every other regular user sees the contract price, never the asking price or offers.
--   * Admins see everything, as before (fee, profit, split and financing stay in deal_money).
-- Each side lives in deal_private (one row per deal and side), which the database only lets the right people
-- read. A trigger on deals takes these fields out of every save, as it already does for the fee, so the app can
-- keep saving a deal as one record. The heir payout figures sit on the contract side because, with the County
-- payoff, they give the contract price away.

-- ── Who is Dispo staff ───────────────────────────────────────────
alter table public.profiles add column if not exists dispo boolean not null default false;

create or replace function public.is_dispo()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.dispo and p.role <> 'admin');
$$;

-- ── Which fields sit on which side ───────────────────────────────
create or replace function public.money_keys()
returns text[] language sql immutable set search_path = public as $$
  select array['assignment_fee', 'actual_profit', 'reduction', 'reduction_amount', 'split',
               'financing_provided', 'financing_amount', 'financing_profit', 'financing_notes'];
$$;
create or replace function public.contract_keys()
returns text[] language sql immutable set search_path = public as $$
  select array['contract_price', 'heir_proceeds', 'heir_closing_costs'];
$$;
-- asking_price is worked out here (contract price + fee); nobody types it.
create or replace function public.dispo_keys()
returns text[] language sql immutable set search_path = public as $$
  select array['offers', 'asking_price'];
$$;

create table if not exists public.deal_private (
  deal_id    text not null references public.deals (id) on delete cascade deferrable initially deferred,
  side       text not null check (side in ('contract', 'dispo')),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (deal_id, side)
);
alter table public.deal_private enable row level security;
-- Read only; written by the trigger below (no insert/update/delete policies).
drop policy if exists "read own side" on public.deal_private;
create policy "read own side" on public.deal_private for select using (
  public.is_admin()
  or (side = 'contract' and public.is_member() and not public.is_dispo())
  or (side = 'dispo' and public.is_dispo())
);

-- ── The trigger: split every save into deal / money / contract / dispo ──
create or replace function public.deals_split_money()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  mk text[] := public.money_keys();
  ck text[] := public.contract_keys();
  dk text[] := public.dispo_keys();
  -- Admins, the server-side import and intake (service role) and migrations may set anything.
  trusted   boolean := public.is_admin()
                       or coalesce(auth.role(), '') = 'service_role'
                       or session_user <> 'authenticator';
  dispo     boolean := not trusted and public.is_dispo();
  can_c     boolean := trusted or (public.is_member() and not dispo);
  can_d     boolean := trusted or dispo;
  log_on    boolean := coalesce(current_setting('winvest.backfill', true), '') <> 'on';
  sm jsonb; sc jsonb; sd jsonb;
  cm jsonb; cc jsonb; cd jsonb;
  nx jsonb;
  fee numeric; price numeric;
begin
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into sm from jsonb_each(new.data) where key = any (mk);
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into sc from jsonb_each(new.data) where key = any (ck);
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into sd from jsonb_each(new.data) where key = any (dk) and key <> 'asking_price';
  new.data := new.data - mk - ck - dk;

  select m.data into cm from public.deal_money m where m.deal_id = new.id;
  select p.data into cc from public.deal_private p where p.deal_id = new.id and p.side = 'contract';
  select p.data into cd from public.deal_private p where p.deal_id = new.id and p.side = 'dispo';

  -- Fee, profit, split, financing: admins only
  if trusted and sm <> '{}'::jsonb then
    nx := coalesce(cm, '{}'::jsonb) || sm;
    if cm is distinct from nx then
      insert into public.deal_money (deal_id, data) values (new.id, nx)
        on conflict (deal_id) do update set data = excluded.data, updated_at = now();
      if log_on then insert into public.deal_history (deal_id, action, changed_by, before, after) values (new.id, 'money', auth.uid(), cm, nx); end if;
    end if;
    cm := nx;
  end if;

  -- Contract price and heir payout: admins and regular users who are not Dispo staff
  if can_c and sc <> '{}'::jsonb then
    nx := coalesce(cc, '{}'::jsonb) || sc;
    if cc is distinct from nx then
      insert into public.deal_private (deal_id, side, data) values (new.id, 'contract', nx)
        on conflict (deal_id, side) do update set data = excluded.data, updated_at = now();
      if log_on then insert into public.deal_history (deal_id, action, changed_by, before, after) values (new.id, 'contract', auth.uid(), cc, nx); end if;
    end if;
    cc := nx;
  end if;

  -- Buyer offers: admins and Dispo staff. Asking price = contract price + fee, kept in step on every save.
  nx := coalesce(cd, '{}'::jsonb);
  if can_d and sd <> '{}'::jsonb then nx := nx || sd; end if;
  fee := public.try_num(cm ->> 'assignment_fee');
  price := public.try_num(cc ->> 'contract_price');
  if fee is not null and price is not null then
    nx := nx || jsonb_build_object('asking_price', price + fee);
  else
    nx := nx - 'asking_price';
  end if;
  if coalesce(cd, '{}'::jsonb) is distinct from nx then
    insert into public.deal_private (deal_id, side, data) values (new.id, 'dispo', nx)
      on conflict (deal_id, side) do update set data = excluded.data, updated_at = now();
    if log_on and sd <> '{}'::jsonb and can_d then
      insert into public.deal_history (deal_id, action, changed_by, before, after) values (new.id, 'dispo', auth.uid(), cd, nx);
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.deals_split_money() from public, anon, authenticated;

-- ── Move what is already on each deal (no updated_at bump, no history per deal) ──
select set_config('winvest.backfill', 'on', false);
alter table public.deals disable trigger deals_touch;
alter table public.deals disable trigger deals_audit;
update public.deals set data = data;
alter table public.deals enable trigger deals_touch;
alter table public.deals enable trigger deals_audit;
select set_config('winvest.backfill', '', false);

-- ── History: full copies of a deal lose every private field; each side's log is read by that side only ──
update public.deal_history
   set before = case when before is null then null else before - public.money_keys() - public.contract_keys() - public.dispo_keys() end,
       after  = case when after  is null then null else after  - public.money_keys() - public.contract_keys() - public.dispo_keys() end
 where action not in ('money', 'contract', 'dispo');

drop policy if exists "members read history" on public.deal_history;
create policy "members read history" on public.deal_history for select using (
  public.is_admin()
  or (public.is_member() and (
        action not in ('money', 'contract', 'dispo')
        or (action = 'contract' and not public.is_dispo())
        or (action = 'dispo' and public.is_dispo())))
);

-- Each side's changes reach the people who may read them without a reload.
do $$ begin
  alter publication supabase_realtime add table public.deal_private;
exception when duplicate_object then null; end $$;
