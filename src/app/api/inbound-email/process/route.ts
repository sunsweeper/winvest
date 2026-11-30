import { NextResponse } from 'next/server';
import { createServiceClient, currentProfile } from '@/lib/supabase/server';
import { fileInbound, workerAuthorized } from '@/lib/email/store';

export const runtime = 'nodejs';
export const maxDuration = 120;

// Step 2 of 2: file the stored email on its deal. Called by the email worker right after the
// upload, or by an admin to file a failed delivery again.
export async function POST(req: Request) {
  if (!workerAuthorized(req)) {
    const me = await currentProfile();
    if (!me || me.role !== 'admin' || !me.active) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  }
  const { id } = (await req.json().catch(() => ({}))) as { id?: number };
  if (!id || !Number.isInteger(Number(id))) return NextResponse.json({ error: 'Missing delivery id' }, { status: 400 });

  const db = createServiceClient();
  try {
    const r = await fileInbound(db, Number(id));
    await db.from('email_inbound').update({ status: r.status, error: null, processed_at: new Date().toISOString() }).eq('id', id);
    return NextResponse.json(r);
  } catch (e) {
    const msg = (e as Error).message || String(e);
    await db.from('email_inbound').update({ status: 'error', error: msg.slice(0, 1000), processed_at: new Date().toISOString() }).eq('id', id);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
