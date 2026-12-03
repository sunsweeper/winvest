import { NextResponse } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import type { County } from '@/lib/county/fetchers';
import { clerkLoginConfigured } from '@/lib/county/clerkDocs';
import { pullAndSave } from '@/lib/county/workup';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Pull only (no PDFs or AI). The County tab uses /api/county-records/run for the full workup.
export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
  const county: County | null = body?.county === 'harris' || body?.county === 'dallas' ? body.county : null;
  if (!dealId) return NextResponse.json({ error: 'Missing deal.' }, { status: 400 });
  const supabase = await createClient();
  const { data: deal } = await supabase.from('deals').select('id').eq('id', dealId).maybeSingle();
  if (!deal) return NextResponse.json({ error: 'Deal not found.' }, { status: 404 });
  try {
    const result = await pullAndSave(createServiceClient(), dealId, county, me.full_name || me.email);
    return NextResponse.json({ result, docsReady: clerkLoginConfigured() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
