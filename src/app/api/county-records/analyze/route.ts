import { NextResponse } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import type { CountyResult } from '@/lib/county/fetchers';
import { assessDeal, extractDocs, unreadFiles } from '@/lib/county/analyze';

export const runtime = 'nodejs';
export const maxDuration = 120;

// Manual steps (the background workup in /run does both): "extract" reads up to 10 unread PDFs; "assess" estimates the payoff.
const PER_CALL = 10;

export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: 'The AI is not set up (ANTHROPIC_API_KEY missing in Vercel).' }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
  if (!dealId) return NextResponse.json({ error: 'Missing deal.' }, { status: 400 });

  const supabase = await createClient();
  const { data: rec } = await supabase.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const pulled = rec?.data as CountyResult | undefined;
  if (!pulled) return NextResponse.json({ error: 'Pull county records for this deal first.' }, { status: 400 });
  const admin = createServiceClient();

  if (body?.step !== 'assess') {
    const todo = await unreadFiles(admin, dealId, pulled, !!body?.retry);
    const batch = todo.slice(0, PER_CALL);
    const got = await extractDocs(admin, dealId, pulled, batch);
    return NextResponse.json({ read: batch.length, remaining: Math.max(0, todo.length - batch.length), extracted: got });
  }
  try {
    return NextResponse.json({ payoff: await assessDeal(admin, dealId, me.full_name || me.email) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
