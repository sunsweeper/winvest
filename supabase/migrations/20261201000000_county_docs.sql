-- Clerk documents (PDFs) pulled onto deals by the County tab. Private bucket:
-- the server uploads with the service key; signed-in members can open them.
insert into storage.buckets (id, name, public)
values ('county-docs', 'county-docs', false)
on conflict (id) do nothing;

drop policy if exists "members read county docs" on storage.objects;
create policy "members read county docs" on storage.objects for select
  using (bucket_id = 'county-docs' and public.is_member());
