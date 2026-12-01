import { NextResponse } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import { clerkLoginConfigured, downloadClerkPdfs } from '@/lib/county/clerkDocs';
import type { CountyResult } from '@/lib/county/fetchers';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_FILES = 4; // per request, so a batch stays well under the 60-second limit
const safe = (f: string) => f.replace(/[^A-Za-z0-9-]/g, '_');

// Downloads Harris County Clerk document PDFs for a deal and saves them in the private "county-docs" bucket.
export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!clerkLoginConfigured()) {
    return NextResponse.json({ error: 'Clerk documents are not set up yet. An admin needs to add HC_CLERK_USER and HC_CLERK_PASS in Vercel.', setup: true }, { status: 503 });
  }
  const body = await req.json().catch(() => ({}));
  const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
  const files: string[] = Array.isArray(body?.files) ? body.files.filter((f: unknown) => typeof f === 'string' && /^[A-Z0-9-]{4,30}$/i.test(f)).slice(0, MAX_FILES) : [];
  if (!dealId || !files.length) return NextResponse.json({ error: 'Nothing to attach.' }, { status: 400 });

  // The caller must be able to see the deal and its county pull (row-level security applies here).
  const supabase = await createClient();
  const { data: rec } = await supabase.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const pulled = rec?.data as CountyResult | undefined;
  if (!pulled || pulled.county !== 'harris') return NextResponse.json({ error: 'Pull county records for this Harris deal first.' }, { status: 400 });
  const known = new Set((pulled.clerk?.docs || []).map(d => d.file));
  const wanted = files.filter(f => known.has(f));
  if (!wanted.length) return NextResponse.json({ error: 'Those documents are not in this deal’s county pull.' }, { status: 400 });

  let results;
  try {
    results = await downloadClerkPdfs(wanted);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }

  const admin = createServiceClient();
  const saved: Record<string, { path: string; size: number; pages?: string; at: string; by: string }> = {};
  const failed: Record<string, string> = {};
  for (const r of results) {
    if ('error' in r) { failed[r.file] = r.error; continue; }
    const path = `${dealId}/${safe(r.file)}.pdf`;
    const { error } = await admin.storage.from('county-docs').upload(path, r.bytes, { contentType: 'application/pdf', upsert: true });
    if (error) { failed[r.file] = 'Could not save: ' + error.message; continue; }
    saved[r.file] = { path, size: r.bytes.length, pages: r.pages, at: new Date().toISOString(), by: me.full_name || me.email };
  }

  // Merge into the latest copy of the record (another pull or attach may have happened meanwhile).
  const { data: latest } = await admin.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const cur = (latest?.data || pulled) as CountyResult & { attachments?: Record<string, unknown>; attachErrors?: Record<string, string> };
  const attachments = { ...(cur.attachments || {}), ...saved };
  const attachErrors = { ...(cur.attachErrors || {}) };
  for (const f of Object.keys(saved)) delete attachErrors[f];
  Object.assign(attachErrors, failed);
  const next = { ...cur, attachments, attachErrors };
  await admin.from('records').upsert({ collection: 'county_records', id: dealId, data: next, updated_at: new Date().toISOString() });
  console.log(`[county-attach] ${dealId} saved=${Object.keys(saved).length} failed=${JSON.stringify(failed)}`);
  return NextResponse.json({ attachments, attachErrors });
}
