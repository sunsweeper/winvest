import { NextResponse } from 'next/server';
import { createServiceClient, currentProfile } from '@/lib/supabase/server';
import { planImport, type LegacyExport } from '@/lib/legacyImport';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Admins upload the old tracker's JSON export. Deals with the same id are replaced, so the
// import can be re-run with each newer export until the switch-over.
export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || me.role !== 'admin' || !me.active) return NextResponse.json({ error: 'Only admins can import.' }, { status: 403 });

  let file: LegacyExport;
  try {
    file = (await req.json()) as LegacyExport;
  } catch {
    return NextResponse.json({ error: 'That file is not valid JSON.' }, { status: 400 });
  }
  let plan;
  try {
    plan = planImport(file);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  const db = createServiceClient();
  const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

  for (const part of chunk(plan.deals, 200)) {
    const rows = part.map(d => ({ id: d.id, data: d.data, sort_order: d.sort_order, ...(d.created_at ? { created_at: d.created_at } : {}) }));
    const { error } = await db.from('deals').upsert(rows, { onConflict: 'id' });
    if (error) return NextResponse.json({ error: `Deals failed to load: ${error.message}` }, { status: 500 });
  }
  for (const part of chunk(plan.records, 500)) {
    const { error } = await db.from('records').upsert(part.map(r => ({ ...r, updated_at: new Date().toISOString() })), { onConflict: 'collection,id' });
    if (error) return NextResponse.json({ error: `Lists failed to load: ${error.message}` }, { status: 500 });
  }
  await db.from('imports').insert({ imported_by: me.id, source_name: String(file.exported_at || 'upload'), summary: { ...plan.summary, warnings: plan.warnings }, raw: file });

  return NextResponse.json({ summary: plan.summary, warnings: plan.warnings });
}
