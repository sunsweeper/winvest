import { NextResponse, after } from 'next/server';
import { runWorkup, setRun } from '@/lib/county/workup';
import { checkLink } from '@/lib/intakeAccess';
import { FIELDS, validate } from '@/lib/intake';
import { buildDeal, fieldsPrint } from '@/lib/intakeServer';

export const runtime = 'nodejs';
export const maxDuration = 300; // the county workup for the new deal runs after the response

// Public: a submitted intake form adds the deal straight to the Deal Database (top of the list).
// The same submission id always maps to the same deal id, so a retry never adds it twice.
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 40000) return NextResponse.json({ ok: false, error: 'That form is too large.' }, { status: 413 });
  let body: { token?: unknown; submission_id?: unknown; website?: unknown; fields?: Record<string, unknown> };
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, error: 'Bad request' }, { status: 400 }); }

  try {
    const r = await checkLink(body.token);
    if ('error' in r) return NextResponse.json({ ok: false, error: r.error }, { status: 403 });
    if (body.website) return NextResponse.json({ ok: true });   // hidden honeypot field: a bot filled it, pretend it worked
    const sid = String(body.submission_id || '');
    if (!/^[a-f0-9]{36}$/.test(sid)) return NextResponse.json({ ok: false, error: 'Please reload the page and submit again.' }, { status: 400 });

    const v: Record<string, string> = {};
    FIELDS.forEach(f => { const x = body.fields?.[f]; v[f] = typeof x === 'string' ? x.trim() : ''; });
    const errs = validate(v);
    const first = Object.values(errs)[0];
    if (first) return NextResponse.json({ ok: false, error: first }, { status: 400 });
    const rep = r.acquisition.find(p => p.id === v.acquisition_id);
    if (!rep) return NextResponse.json({ ok: false, error: 'Acquisition: choose your name from the list (reload the page if it is missing).' }, { status: 400 });

    const now = new Date().toISOString();
    const deal = buildDeal(v, rep, { keyId: r.keyId, submissionId: sid, now });
    const { data: top } = await r.db.from('deals').select('sort_order').order('sort_order', { ascending: true, nullsFirst: false }).limit(1);
    const sort = Math.min(0, Number(top?.[0]?.sort_order ?? 0)) - 1;
    const { error } = await r.db.from('deals').insert({ id: deal.id, data: deal, sort_order: sort, created_at: now });
    if (error && error.code !== '23505') return NextResponse.json({ ok: false, error: 'The deal could not be saved. Please press Submit deal again.' }, { status: 500 });
    if (!error) {
      // New deal: run the county workup in the background (Harris/Dallas only; others stop after the county check).
      await setRun(r.db, deal.id, { stage: 'pull', msg: 'Queued…', startedAt: now, by: 'Intake form' });
      after(() => runWorkup(r.db, { dealId: deal.id, by: 'Intake form' }));
    }
    if (error) {
      // Already saved under this submission id: fine if it is the same deal (a retry), otherwise tell the page
      // to start a new submission so a different deal is never dropped.
      const { data: had } = await r.db.from('deals').select('data').eq('id', deal.id).maybeSingle();
      const fp = (had?.data as { intake?: { fields_fp?: string } } | undefined)?.intake?.fields_fp;
      if (fp !== fieldsPrint(v)) return NextResponse.json({ ok: false, code: 'new_submission', error: 'Please press Submit deal again.' }, { status: 409 });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, error: 'Something went wrong. Please press Submit deal again — the deal will not be added twice.' }, { status: 500 });
  }
}
