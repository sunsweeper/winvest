import { NextResponse } from 'next/server';
import { createClient, currentProfile } from '@/lib/supabase/server';

export const runtime = 'nodejs';

// Full backup in the same shape as the old tracker's export, so it can be re-imported anywhere.
export async function GET() {
  const me = await currentProfile();
  if (!me || me.role !== 'admin') return NextResponse.json({ error: 'Only admins can export.' }, { status: 403 });
  const db = await createClient();
  const [{ data: deals }, { data: records }] = await Promise.all([
    db.from('deals').select('data, sort_order').order('sort_order', { nullsFirst: false }),
    db.from('records').select('collection, id, data'),
  ]);
  const out: Record<string, unknown> = { exported_at: new Date().toISOString(), deals: (deals || []).map(d => ({ ...d.data, sort_order: d.sort_order })) };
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
