'use client';
// One shared list from the `records` table (vendors, platforms, roster, transfers, loans, …).
// Loads the list, keeps it live for everyone, and saves / deletes single items.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

export type Item = { id: string } & Record<string, unknown>;
interface Row { collection: string; id: string; data: Record<string, unknown> }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export function useCollection<T extends Item = Item>(collection: string) {
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('records').select('collection, id, data').eq('collection', collection);
    if (error) { setError(error.message); setLoaded(true); return; }
    setItems(((data || []) as Row[]).map(r => ({ ...r.data, id: r.id }) as T));
    setError('');
    setLoaded(true);
  }, [supabase, collection]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const ch = supabase
      .channel(`records-${collection}-${Math.random().toString(36).slice(2, 8)}`) // unique: two screens may watch the same list
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: `collection=eq.${collection}` }, payload => {
        if (payload.eventType === 'DELETE') {
          const id = (payload.old as Row).id;
          setItems(list => list.filter(x => x.id !== id));
        } else {
          const r = payload.new as Row;
          const item = { ...r.data, id: r.id } as T;
          setItems(list => (list.some(x => x.id === r.id) ? list.map(x => (x.id === r.id ? item : x)) : [...list, item]));
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, collection]);

  /** Save (add or replace) one item. Returns an error message, or null. */
  const save = useCallback(async (item: T): Promise<string | null> => {
    const { id, ...rest } = item;
    const { error } = await supabase.from('records').upsert({ collection, id, data: { id, ...rest }, updated_at: new Date().toISOString() });
    if (error) return error.message;
    setItems(list => (list.some(x => x.id === id) ? list.map(x => (x.id === id ? item : x)) : [...list, item]));
    return null;
  }, [supabase, collection]);

  /** Save several items in one go (used when reordering or migrating). */
  const saveMany = useCallback(async (list: T[]): Promise<string | null> => {
    if (!list.length) return null;
    const now = new Date().toISOString();
    const { error } = await supabase.from('records').upsert(list.map(({ id, ...rest }) => ({ collection, id, data: { id, ...rest }, updated_at: now })));
    if (error) return error.message;
    const byId = new Map(list.map(x => [x.id, x]));
    setItems(cur => [...cur.map(x => byId.get(x.id) || x), ...list.filter(x => !cur.some(c => c.id === x.id))]);
    return null;
  }, [supabase, collection]);

  const remove = useCallback(async (id: string): Promise<string | null> => {
    const { error, count } = await supabase.from('records').delete({ count: 'exact' }).eq('collection', collection).eq('id', id);
    if (error) return error.message;
    if (!count) return 'Only an admin can delete this.';
    setItems(list => list.filter(x => x.id !== id));
    return null;
  }, [supabase, collection]);

  return { items, loaded, error, reload: load, save, saveMany, remove };
}
