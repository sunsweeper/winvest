import { NextResponse, after } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import { runWorkup, setRun } from '@/lib/county/workup';
import { runActive, type RunStatus } from '@/lib/county/pick';

export const runtime = 'nodejs';
export const maxDuration = 300; // the workup keeps running on the server after the response

// Starts the full county workup for a deal on the server (pull → clerk PDFs → AI read → payoff).
// Returns right away; the County tab follows progress in records (collection "county_run").
export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
  const county = body?.county === 'harris' || body?.county === 'dallas' ? body.county : null;
  if (!dealId) return NextResponse.json({ error: 'Missing deal.' }, { status: 400 });

  // Row-level security: the caller must be able to see the deal.
  const supabase = await createClient();
  const { data: deal } = await supabase.from('deals').select('id, data').eq('id', dealId).maybeSingle();
  if (!deal) return NextResponse.json({ error: 'Deal not found.' }, { status: 404 });
  if (!String((deal.data as Record<string, unknown>).address || '').trim()) return NextResponse.json({ error: 'This deal has no address yet.' }, { status: 400 });

  const admin = createServiceClient();
  const { data: cur } = await admin.from('records').select('data').eq('collection', 'county_run').eq('id', dealId).maybeSingle();
  if (runActive(cur?.data as RunStatus | undefined)) return NextResponse.json({ started: false, running: true });

  const by = me.full_name || me.email;
  await setRun(admin, dealId, { stage: body?.skipPull ? 'read' : 'pull', msg: 'Starting…', startedAt: new Date().toISOString(), by });
  after(() => runWorkup(admin, { dealId, by, county, skipPull: !!body?.skipPull, retry: !!body?.retry }));
  return NextResponse.json({ started: true });
}
