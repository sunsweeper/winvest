-- Only signed-in people need the permission helpers (row-level security calls them).
-- Trigger functions are never called directly.
revoke execute on function public.is_admin(), public.is_member() from public, anon;
grant execute on function public.is_admin(), public.is_member() to authenticated;
revoke execute on function public.handle_new_user(), public.deals_audit() from public, anon, authenticated;
