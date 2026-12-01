import { NextResponse } from 'next/server';
import { createClient, currentProfile } from '@/lib/supabase/server';
import { pullCountyRecords, type County, type CountyResult } from '@/lib/county/fetchers';
import { clerkLoginConfigured } from '@/lib/county/clerkDocs';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Signed-in team members pull public county records for one deal. The result is saved in `records`
// (collection "county_records", id = deal id) so everyone sees the last pull without re-fetching.
export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
  const county: County | null = body?.county === 'harris' || body?.county === 'dallas' ? body.county : null;
  if (!dealId) return NextResponse.json({ error: 'Missing deal.' }, { status: 400 });

  const supabase = await createClient();
  const { data: deal, error } = await supabase.from('deals').select('id, data').eq('id', dealId).single();
  if (error || !deal) return NextResponse.json({ error: 'Deal not found.' }, { status: 404 });
  const d = deal.data as Record<string, unknown>;
  const address = String(d.address || '').trim();
  if (!address) return NextResponse.json({ error: 'This deal has no address yet.' }, { status: 400 });

  const t0 = Date.now();
  const result = await pullCountyRecords({ address, sellerName: String(d.seller_name || ''), county, by: me.full_name || me.email });
  console.log(`[county] ${dealId} ${result.county || '-'} ${Date.now() - t0}ms`, result.sources.map(s => `${s.name}:${s.ok ? 'ok' : 'fail'}`).join(' | '));

  // Keep PDFs already attached to this deal across refreshes.
  const { data: prev } = await supabase.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const prevData = prev?.data as CountyResult | undefined;
  if (prevData?.attachments) result.attachments = prevData.attachments;
  if (prevData?.extracted) result.extracted = prevData.extracted;
  if (prevData?.payoff) result.payoff = prevData.payoff;
  if (prevData?.payoffRequests) result.payoffRequests = prevData.payoffRequests;
  const { error: e2 } = await supabase.from('records').upsert({ collection: 'county_records', id: dealId, data: result, updated_at: new Date().toISOString() });
  const docsReady = clerkLoginConfigured();
  if (e2) return NextResponse.json({ result, docsReady, warning: 'Pulled, but could not save: ' + e2.message });
  return NextResponse.json({ result, docsReady });
}
