import { NextResponse } from 'next/server';
import { createServiceClient, currentProfile } from '@/lib/supabase/server';
import { INTAKE_RECORD, linkFor, newKeyId } from '@/lib/intakeServer';

export const runtime = 'nodejs';

// Admins: GET copies the permanent New Deal Intake Form link (made on first use); POST {action:'rotate'} replaces it.
async function setKey(db: ReturnType<typeof createServiceClient>, by: string) {
  const data = { key_id: newKeyId(), created_at: new Date().toISOString(), created_by: by };
  const { error } = await db.from('records').upsert({ ...INTAKE_RECORD, data, updated_at: data.created_at }, { onConflict: 'collection,id' });
  if (error) throw new Error(error.message);
  return data.key_id;
}
async function guard() {
  const me = await currentProfile();
  return me && me.role === 'admin' && me.active ? me : null;
}

export async function GET(req: Request) {
  const me = await guard();
  if (!me) return NextResponse.json({ error: 'Only admins can get the form link.' }, { status: 403 });
  try {
    const db = createServiceClient();
    const { data } = await db.from('records').select('data').match(INTAKE_RECORD).maybeSingle();
    const keyId = (data?.data as { key_id?: string } | undefined)?.key_id || await setKey(db, me.full_name || me.email);
    return NextResponse.json({ url: linkFor(new URL(req.url).origin, keyId) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const me = await guard();
  if (!me) return NextResponse.json({ error: 'Only admins can replace the form link.' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  if (body?.action !== 'rotate') return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  try {
    const keyId = await setKey(createServiceClient(), me.full_name || me.email);
    return NextResponse.json({ url: linkFor(new URL(req.url).origin, keyId) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
