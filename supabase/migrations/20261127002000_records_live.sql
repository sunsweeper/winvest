-- Live updates for the shared lists (vendors, roster, transfers, loans, …).
-- Full replica identity so a delete also carries the collection name for the live filter.
alter table public.records replica identity full;
alter publication supabase_realtime add table public.records;
