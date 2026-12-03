-- Signed copies of heir documents (Heirs tab on a deal): a private storage bucket.
-- Every active team member can view and upload; only admins can delete a file,
-- the same rule as deleting a deal. Files are opened through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('heir-docs', 'heir-docs', false, 26214400,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "members read heir docs" on storage.objects;
drop policy if exists "members upload heir docs" on storage.objects;
drop policy if exists "admins delete heir docs" on storage.objects;

create policy "members read heir docs" on storage.objects for select to authenticated
  using (bucket_id = 'heir-docs' and public.is_member());
create policy "members upload heir docs" on storage.objects for insert to authenticated
  with check (bucket_id = 'heir-docs' and public.is_member());
create policy "admins delete heir docs" on storage.objects for delete to authenticated
  using (bucket_id = 'heir-docs' and public.is_admin());
