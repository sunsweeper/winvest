-- Deal emails: every deal gets its own inbound address (e.g. 123-oak-st-k7f3@deals.<domain>).
-- Emails CC'd or forwarded there are filed on the deal with their attachments, and are searchable.
--
-- Only the server (service role) writes these tables. Members read the emails on deals; admins
-- also see emails that matched no deal, can move or hide an email, and can delete.

-- ── One address per deal ───────────────────────────────────────────
-- The local part is the street address plus a short random code, so it is readable but can't be
-- guessed by spammers. It never changes, even if the deal's address is edited later.
create table public.deal_inboxes (
  local_part  text primary key check (local_part ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  deal_id     text not null references public.deals (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index deal_inboxes_deal_idx on public.deal_inboxes (deal_id);

create or replace function public.new_inbox_local_part(addr text)
returns text language plpgsql volatile set search_path = public as $$
declare
  base text := trim(both '-' from left(regexp_replace(lower(split_part(coalesce(addr, ''), ',', 1)), '[^a-z0-9]+', '-', 'g'), 40));
  alphabet text := 'abcdefghjkmnpqrstuvwxyz23456789';
  code text;
  candidate text;
begin
  base := trim(both '-' from base);
  if base = '' then base := 'deal'; end if;
  loop
    code := '';
    for i in 1..4 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    candidate := base || '-' || code;
    exit when not exists (select 1 from public.deal_inboxes where local_part = candidate);
  end loop;
  return candidate;
end;
$$;

create or replace function public.deals_make_inbox()
returns trigger language plpgsql security definer set search_path = public as $$
declare addr text := btrim(coalesce(new.data ->> 'address', ''));
begin
  -- A deal saved without an address gets deal-xxxx; once it has an address it also gets a
  -- readable one (the old address keeps working).
  if not exists (select 1 from public.deal_inboxes where deal_id = new.id and (addr = '' or local_part not like 'deal-%')) then
    insert into public.deal_inboxes (local_part, deal_id) values (public.new_inbox_local_part(addr), new.id);
  end if;
  return new;
end;
$$;
create trigger deals_make_inbox after insert or update of data on public.deals
  for each row execute function public.deals_make_inbox();

insert into public.deal_inboxes (local_part, deal_id)
  select public.new_inbox_local_part(d.address), d.id from public.deals d
  where not exists (select 1 from public.deal_inboxes i where i.deal_id = d.id);

alter table public.deal_inboxes enable row level security;
create policy "members read inboxes" on public.deal_inboxes for select using (public.is_member());

-- ── Every delivery, as received (admins only) ──────────────────────
-- The untouched .eml is kept in storage, so any email can be filed again if parsing changes.
create table public.email_inbound (
  id              bigint generated always as identity primary key,
  received_at     timestamptz not null default now(),
  envelope_from   text,
  envelope_to     text,
  size_bytes      integer,
  raw_path        text,
  -- receiving → filed | duplicate | unfiled | error
  status          text not null default 'receiving',
  error           text,
  processed_at    timestamptz
);
create index email_inbound_received_idx on public.email_inbound (received_at desc);
alter table public.email_inbound enable row level security;
create policy "admins read inbound" on public.email_inbound for select using (public.is_admin());

-- ── Emails filed on deals ──────────────────────────────────────────
create table public.deal_emails (
  id             uuid primary key default gen_random_uuid(),
  -- null = the address matched no deal; only admins see these until they file them
  deal_id        text references public.deals (id) on delete set null,
  inbound_id     bigint references public.email_inbound (id) on delete set null,
  -- same deal + same key = the same email; a second copy is not filed again
  dedup_key      text not null,
  message_id     text,
  in_reply_to    text,
  subject        text not null default '',
  from_name      text not null default '',
  from_address   text not null default '',
  to_text        text not null default '',
  cc_text        text not null default '',
  sent_at        timestamptz,
  -- forwarded emails: from/sent_at/subject above are the ORIGINAL email's; this is who forwarded it
  is_forward     boolean not null default false,
  forwarded_by   text,
  body_text      text not null default '',
  body_html      text,
  snippet        text not null default '',
  -- admins can hide an email from regular users (e.g. it shows the assignment fee)
  admin_only     boolean not null default false,
  received_at    timestamptz not null default now(),
  search         tsvector generated always as (
                   setweight(to_tsvector('english'::regconfig, coalesce(subject, '')), 'A') ||
                   setweight(to_tsvector('simple'::regconfig, coalesce(from_name, '') || ' ' || coalesce(from_address, '') || ' ' ||
                                                              coalesce(to_text, '') || ' ' || coalesce(cc_text, '') || ' ' || coalesce(forwarded_by, '')), 'B') ||
                   setweight(to_tsvector('english'::regconfig, left(coalesce(body_text, ''), 400000)), 'C')
                 ) stored,
  constraint deal_emails_dedup unique nulls not distinct (deal_id, dedup_key)
);
create index deal_emails_deal_idx on public.deal_emails (deal_id, sent_at desc);
create index deal_emails_search_idx on public.deal_emails using gin (search);

create table public.deal_email_files (
  id            uuid primary key default gen_random_uuid(),
  email_id      uuid not null references public.deal_emails (id) on delete cascade,
  filename      text not null default 'attachment',
  content_type  text not null default 'application/octet-stream',
  size_bytes    integer not null default 0,
  sha256        text not null,
  -- files are stored once by content (files/<sha256>), however many emails carry them
  storage_path  text not null,
  -- images embedded in the email body (logos, signatures), hidden from the file list
  inline        boolean not null default false,
  -- text pulled out of PDFs and text files, for search
  text_content  text,
  search        tsvector generated always as (
                  setweight(to_tsvector('simple'::regconfig, coalesce(filename, '')), 'A') ||
                  setweight(to_tsvector('english'::regconfig, left(coalesce(text_content, ''), 400000)), 'C')
                ) stored
);
create index deal_email_files_email_idx on public.deal_email_files (email_id);
create index deal_email_files_search_idx on public.deal_email_files using gin (search);

alter table public.deal_emails enable row level security;
create policy "read deal emails" on public.deal_emails for select using (
  public.is_admin() or (public.is_member() and deal_id is not null and not admin_only)
);
-- Admins file unmatched emails, move an email to another deal, or hide it from regular users.
create policy "admins edit deal emails" on public.deal_emails for update using (public.is_admin()) with check (public.is_admin());
create policy "admins delete deal emails" on public.deal_emails for delete using (public.is_admin());

alter table public.deal_email_files enable row level security;
-- A file is visible exactly when its email is (the subquery runs under the email's own rules).
create policy "read email files" on public.deal_email_files for select using (
  exists (select 1 from public.deal_emails e where e.id = email_id)
);

-- ── Search ─────────────────────────────────────────────────────────
-- Words in the subject, people, body or attachment text; also matches part of a subject,
-- sender or file name. Runs as the caller, so it only returns emails they may see.
create or replace function public.search_deal_emails(
  q text default '', p_deal text default null, p_unfiled boolean default false, p_limit integer default 200
)
returns table (
  id uuid, deal_id text, subject text, from_name text, from_address text, sent_at timestamptz,
  received_at timestamptz, snippet text, is_forward boolean, forwarded_by text, admin_only boolean, file_count integer
)
language sql stable security invoker set search_path = public as $$
  with params as (
    select nullif(btrim(coalesce(q, '')), '') as term,
           '%' || replace(replace(replace(btrim(coalesce(q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat,
           websearch_to_tsquery('english', coalesce(q, '')) as tsq
  )
  select e.id, e.deal_id, e.subject, e.from_name, e.from_address, e.sent_at, e.received_at, e.snippet,
         e.is_forward, e.forwarded_by, e.admin_only,
         (select count(*)::int from public.deal_email_files f where f.email_id = e.id and not f.inline) as file_count
  from public.deal_emails e, params p
  where (p_deal is null or e.deal_id = p_deal)
    and (not p_unfiled or e.deal_id is null)
    and (p.term is null
         or e.search @@ p.tsq
         or e.subject ilike p.pat or e.from_address ilike p.pat or e.from_name ilike p.pat
         or exists (select 1 from public.deal_email_files f
                    where f.email_id = e.id and (f.search @@ p.tsq or f.filename ilike p.pat)))
  order by coalesce(e.sent_at, e.received_at) desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500);
$$;

revoke execute on function public.new_inbox_local_part(text), public.deals_make_inbox() from public, anon, authenticated;
revoke execute on function public.search_deal_emails(text, text, boolean, integer) from public, anon;
grant execute on function public.search_deal_emails(text, text, boolean, integer) to authenticated;

-- ── Storage ────────────────────────────────────────────────────────
-- Private bucket: raw/<inbound id>.eml and files/<sha256>. No storage policies, so only the server
-- reads it; the app hands out short-lived download links after checking the email is visible.
insert into storage.buckets (id, name, public)
  values ('deal-emails', 'deal-emails', false)
  on conflict (id) do nothing;

-- New emails show up on an open deal without reloading (row-level security still applies).
alter publication supabase_realtime add table public.deal_emails;
