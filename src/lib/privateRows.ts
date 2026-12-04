// Reads every deal_private row this person may see, a page at a time: the API returns at most 1,000 rows per
// request and there are up to two rows per deal (contract side, Dispo side).
import type { SupabaseClient } from '@supabase/supabase-js';

export type PrivateRow = { deal_id: string; side: string; data: Record<string, unknown> };
const PAGE = 1000;

export async function loadPrivateRows(db: SupabaseClient): Promise<{ data: PrivateRow[]; error: { message: string } | null }> {
  const out: PrivateRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('deal_private').select('deal_id, side, data').order('deal_id').order('side').range(from, from + PAGE - 1);
    if (error) return { data: out, error };
    out.push(...((data || []) as PrivateRow[]));
    if (!data || data.length < PAGE) return { data: out, error: null };
  }
}
