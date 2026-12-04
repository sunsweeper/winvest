import { loadPrivateRows } from '@/lib/privateRows';
import { NextResponse } from 'next/server';
import { createClient, currentProfile } from '@/lib/supabase/server';

export const runtime = 'nodejs';

// Full backup in the same shape as the old tracker's export, so it can be re-imported anywhere.
export async function GET() {
  const me = await currentProfile();
  if (!me || me.role !== 'admin') return NextResponse.json({ error: 'Only admins can export.' }, { status: 403 });
  const db = await createClient();
  const [{ data: deals }, { data: records }, { data: money }, { data: priv }] = await Promise.all([
    db.from('deals').select('id, data, sort_order').order('sort_order', { nullsFirst: false }),
    db.from('records').select('collection, id, data'),
    db.from('deal_money').select('deal_id, data'),
    loadPrivateRows(db),
  ]);
  // Put each deal's price sides, fees and profit back on it, and drop the asking price the database works out
  const m = new Map<string, Record<string, unknown>>();
  for (const x of [...(priv || []), ...(money || [])]) m.set(x.deal_id as string, { ...m.get(x.deal_id as string), ...(x.data as Record<string, unknown>) });
  const out: Record<string, unknown> = {
    exported_at: new Date().toISOString(),
    deals: (deals || []).map(d => {
      const { asking_price: _ask, ...all } = { ...(d.data as Record<string, unknown>), ...(m.get(d.id) || {}) }; // eslint-disable-line @typescript-eslint/no-unused-vars
      return { ...all, sort_order: d.sort_order };
    }),
  };
  for (const r of records || []) {
    if (r.collection === 'settings') { out[r.id] = r.id.endsWith('_names') ? (r.data as { names: unknown }).names : r.data; continue; }
    if (['va_kpi', 'acq_kpi', 'monthly'].includes(r.collection)) {
      out[r.collection] = { ...((out[r.collection] as object) || {}), [r.id]: r.data };
    } else {
      out[r.collection] = [...((out[r.collection] as unknown[]) || []), r.data];
    }
  }
  const name = `winvestment_backup_${new Date().toISOString().slice(0, 10)}.json`;
  return new NextResponse(JSON.stringify(out, null, 1), {
    headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="${name}"` },
  });
}
