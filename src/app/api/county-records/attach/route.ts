import { NextResponse } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import { clerkLoginConfigured } from '@/lib/county/clerkDocs';
import { attachDocs } from '@/lib/county/workup';
import type { CountyResult } from '@/lib/county/fetchers';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_FILES = 4; // per request, so a batch stays well under the 60-second limit

// Attach clerk PDFs to a deal by hand (the "Attach" button). The background workup attaches the usual set itself.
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

  // The caller must be able to see the deal's county pull (row-level security applies here).
  const supabase = await createClient();
  const { data: rec } = await supabase.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const pulled = rec?.data as CountyResult | undefined;
  if (!pulled || pulled.county !== 'harris') return NextResponse.json({ error: 'Pull county records for this Harris deal first.' }, { status: 400 });
  const known = new Set((pulled.clerk?.docs || []).map(d => d.file));
  const wanted = files.filter(f => known.has(f));
  if (!wanted.length) return NextResponse.json({ error: 'Those documents are not in this deal’s county pull.' }, { status: 400 });

  try {
    const { rec: next } = await attachDocs(createServiceClient(), dealId, wanted, me.full_name || me.email);
    return NextResponse.json({ attachments: next.attachments, attachErrors: next.attachErrors });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
