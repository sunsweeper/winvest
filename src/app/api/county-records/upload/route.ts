import { NextResponse } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import type { CountyResult } from '@/lib/county/fetchers';

export const runtime = 'nodejs';

// Staff upload clerk PDFs they downloaded themselves (any county), so the AI payoff reader can read them.
// The browser sends the file straight to storage with a one-time signed upload link (files can be larger than
// a server request allows), then calls "done" so the file is listed on the deal.
//   { action: "sign", dealId, name, size }  → { path, token }
//   { action: "done", dealId, path, name }  → { attachments }
//   { action: "remove", dealId, file }      → { attachments }   (uploader or admin)
const MAX_BYTES = 40 * 1024 * 1024;
const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 10).toUpperCase();
const cleanName = (n: unknown) => String(n || 'document.pdf').replace(/[\u0000-\u001f]/g, '').slice(0, 160);

export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const dealId = typeof body?.dealId === 'string' && /^[A-Za-z0-9]+$/.test(body.dealId) ? body.dealId : '';
  if (!dealId) return NextResponse.json({ error: 'Missing deal.' }, { status: 400 });

  // Row-level security: the caller must be able to see this deal.
  const supabase = await createClient();
  const { data: deal } = await supabase.from('deals').select('id, data').eq('id', dealId).maybeSingle();
  if (!deal) return NextResponse.json({ error: 'Deal not found.' }, { status: 404 });
  const admin = createServiceClient();
  const who = me.full_name || me.email;

  if (body.action === 'sign') {
    const size = Number(body.size) || 0;
    if (!/\.pdf$/i.test(String(body.name || ''))) return NextResponse.json({ error: 'Only PDF files can be read. Save the document as a PDF first.' }, { status: 400 });
    if (size > MAX_BYTES) return NextResponse.json({ error: 'That PDF is over 40 MB. Download just the pages you need.' }, { status: 400 });
    const path = `${dealId}/UP-${rand()}.pdf`;
    const { data, error } = await admin.storage.from('county-docs').createSignedUploadUrl(path);
    if (error || !data) return NextResponse.json({ error: 'Could not start the upload: ' + (error?.message || 'unknown error') }, { status: 500 });
    return NextResponse.json({ path, token: data.token });
  }

  const { data: rec } = await admin.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const d = deal.data as Record<string, unknown>;
  const cur: CountyResult = (rec?.data as CountyResult) || {
    version: 1, county: null, countyName: '', countySource: '', address: String(d.address || ''), fetched_at: new Date().toISOString(), fetched_by: who,
    account: '', owner: [], mailing: '', situs: '', legal: [], values: { land: null, improvement: null, market: null, appraised: null, year: '' }, exemptions: '',
    taxes: null, clerk: null, flags: [], links: [], sources: [], manual: true,
  };
  const save = async (next: CountyResult) => {
    const { error } = await admin.from('records').upsert({ collection: 'county_records', id: dealId, data: next, updated_at: new Date().toISOString() });
    if (error) throw new Error('Could not save: ' + error.message);
    return NextResponse.json({ attachments: next.attachments || {}, extracted: next.extracted || {} });
  };

  if (body.action === 'done') {
    const path = String(body.path || '');
    const m = path.match(/^([A-Za-z0-9]+)\/(UP-[A-Z0-9]+)\.pdf$/);
    if (!m || m[1] !== dealId) return NextResponse.json({ error: 'Bad upload.' }, { status: 400 });
    const { data: list } = await admin.storage.from('county-docs').list(dealId, { search: `${m[2]}.pdf` });
    const obj = list?.find(o => o.name === `${m[2]}.pdf`);
    if (!obj) return NextResponse.json({ error: 'The upload did not arrive. Try again.' }, { status: 400 });
    const size = Number((obj.metadata as { size?: number } | null)?.size) || 0;
    const attachments = { ...(cur.attachments || {}), [m[2]]: { path, size, at: new Date().toISOString(), by: who, name: cleanName(body.name) } };
    console.log(`[county-upload] ${dealId} ${m[2]} ${size}b by ${who}`);
    try { return await save({ ...cur, attachments }); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
  }

  if (body.action === 'remove') {
    const file = String(body.file || '');
    const a = cur.attachments?.[file];
    if (!/^UP-[A-Z0-9]+$/.test(file) || !a) return NextResponse.json({ error: 'Only uploaded documents can be removed.' }, { status: 400 });
    if (me.role !== 'admin' && a.by !== who) return NextResponse.json({ error: 'Only the person who uploaded it, or an admin, can remove it.' }, { status: 403 });
    await admin.storage.from('county-docs').remove([a.path]);
    await admin.from('records').delete().eq('collection', 'county_extract').eq('id', `${dealId}|${file}`);
    const attachments = { ...(cur.attachments || {}) }; delete attachments[file];
    const extracted = { ...(cur.extracted || {}) }; delete extracted[file];
    // The saved estimate may rest on this document, so drop it until the payoff is re-run.
    try { return await save({ ...cur, attachments, extracted, payoff: undefined }); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}
