-- Winvestment deal tracker: initial schema.
-- Deals keep their full record in `data` (jsonb) so nothing from the old app is lost on import.
-- The fields the app filters, sorts and alerts on are generated columns, indexed where useful.

create extension if not exists pgcrypto;

-- ── People who log in ──────────────────────────────────────────────
create type public.app_role as enum ('admin', 'user');

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  role        public.app_role not null default 'user',
  -- link to a team roster person (VA / Acq / TC / Dispo / Manager), optional
  person_id   text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.active);
$$;

create or replace function public.is_member()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active);
$$;

-- New accounts get a profile. The very first account becomes an active admin.
-- Everyone after starts switched OFF, so a stray sign-up can never see data;
-- the app's "Add a person" (admins only) switches the new person on.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare first_user boolean := not exists (select 1 from public.profiles);
begin
  insert into public.profiles (id, full_name, role, active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    case when first_user then 'admin'::public.app_role else 'user'::public.app_role end,
    first_user
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
create policy "members read profiles" on public.profiles for select using (public.is_member());
create policy "admins manage profiles" on public.profiles for all using (public.is_admin()) with check (public.is_admin());

-- ── Deals ──────────────────────────────────────────────────────────
create or replace function public.try_date(t text)
returns date language plpgsql immutable set search_path = public as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}' then return null; end if;
  return substr(t, 1, 10)::date;
exception when others then return null;
end;
$$;

create or replace function public.try_num(t text)
returns numeric language plpgsql immutable set search_path = public as $$
begin
  if t is null or btrim(t) = '' then return null; end if;
  return regexp_replace(t, '[^0-9.\-]', '', 'g')::numeric;
exception when others then return null;
end;
$$;

create table public.deals (
  id             text primary key default replace(gen_random_uuid()::text, '-', ''),
  data           jsonb not null default '{}'::jsonb,
  stage          text generated always as (upper(coalesce(data ->> 'stage', ''))) stored,
  deal_type      text generated always as (data ->> 'deal_type') stored,
  address        text generated always as (data ->> 'address') stored,
  seller_name    text generated always as (data ->> 'seller_name') stored,
  contract_price numeric generated always as (public.try_num(data ->> 'contract_price')) stored,
  signing_date   date generated always as (public.try_date(data ->> 'signing_date')) stored,
  closing_date   date generated always as (public.try_date(data ->> 'closing_date')) stored,
  sort_order     integer,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references auth.users (id)
);
create index deals_stage_idx on public.deals (stage);
create index deals_closing_idx on public.deals (closing_date);

-- Who changed what: one row per insert / update / delete, with the before and after record.
create table public.deal_history (
  id          bigint generated always as identity primary key,
  deal_id     text not null,
  action      text not null,
  changed_by  uuid,
  changed_at  timestamptz not null default now(),
  before      jsonb,
  after       jsonb
);
create index deal_history_deal_idx on public.deal_history (deal_id, changed_at desc);

create or replace function public.deals_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;
create trigger deals_touch before insert or update on public.deals
  for each row execute function public.deals_touch();

create or replace function public.deals_audit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.data = new.data then  -- reordering alone isn't logged
    return new;
  end if;
  insert into public.deal_history (deal_id, action, changed_by, before, after)
  values (
    coalesce(new.id, old.id), lower(tg_op), auth.uid(),
    case when tg_op in ('UPDATE', 'DELETE') then old.data end,
    case when tg_op in ('INSERT', 'UPDATE') then new.data end
  );
  return coalesce(new, old);
end;
$$;
create trigger deals_audit after insert or update or delete on public.deals
  for each row execute function public.deals_audit();

alter table public.deals enable row level security;
create policy "members read deals"   on public.deals for select using (public.is_member());
create policy "members add deals"    on public.deals for insert with check (public.is_member());
create policy "members edit deals"   on public.deals for update using (public.is_member()) with check (public.is_member());
create policy "admins delete deals"  on public.deals for delete using (public.is_admin());

alter table public.deal_history enable row level security;
create policy "members read history" on public.deal_history for select using (public.is_member());

-- ── Shared lists from the old app (roster, lead sources, vendors, buyers, …) ──
-- One row per record, grouped by collection, so the other tabs can be built on them later.
create table public.records (
  collection  text not null,
  id          text not null,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (collection, id)
);
alter table public.records enable row level security;
-- WinFin, monthly P&L and platform logins stay admin-only until permissions are reviewed.
create policy "members read records" on public.records for select
  using (public.is_member() and (collection not in ('winfin', 'monthly', 'platforms') or public.is_admin()));
create policy "members write records" on public.records for insert
  with check (public.is_member() and (collection not in ('winfin', 'monthly', 'platforms') or public.is_admin()));
create policy "members update records" on public.records for update
  using (public.is_member() and (collection not in ('winfin', 'monthly', 'platforms') or public.is_admin()));
create policy "admins delete records" on public.records for delete using (public.is_admin());

-- Every import keeps the untouched file, so nothing is lost even if a field isn't mapped yet.
create table public.imports (
  id           bigint generated always as identity primary key,
  imported_at  timestamptz not null default now(),
  imported_by  uuid,
  source_name  text,
  summary      jsonb,
  raw          jsonb
);
alter table public.imports enable row level security;
create policy "admins read imports" on public.imports for select using (public.is_admin());

-- Live updates for the deal list
alter publication supabase_realtime add table public.deals;
