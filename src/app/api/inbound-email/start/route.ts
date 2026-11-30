import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { BUCKET, workerAuthorized } from '@/lib/email/store';

export const runtime = 'nodejs';

const MAX_BYTES = 26 * 1024 * 1024; // Cloudflare's own limit is 25 MiB

// Step 1 of 2, called by the email worker: log the delivery and hand back a one-time upload link
// for the raw email. The email goes straight to storage, so its size isn't limited by Vercel.
export async function POST(req: Request) {
  if (!workerAuthorized(req)) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { to?: string; from?: string; size?: number };
  const size = Number(body.size) || 0;
  if (size > MAX_BYTES) return NextResponse.json({ error: 'Email too large' }, { status: 413 });

  const db = createServiceClient();
  const { data: row, error } = await db.from('email_inbound')
    .insert({ envelope_to: String(body.to || '').slice(0, 320), envelope_from: String(body.from || '').slice(0, 320), size_bytes: size })
    .select('id').single();
  if (error || !row) return NextResponse.json({ error: error?.message || 'Could not log the email' }, { status: 500 });

  const d = new Date();
  const path = `raw/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${row.id}.eml`;
  const { data: up, error: upErr } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (upErr || !up) {
    await db.from('email_inbound').update({ status: 'error', error: `Upload link: ${upErr?.message}` }).eq('id', row.id);
    return NextResponse.json({ error: 'Could not create an upload link' }, { status: 500 });
  }
  await db.from('email_inbound').update({ raw_path: path }).eq('id', row.id);
  // The public (anon) key, which the storage gateway may ask for; the link's own token is what allows the upload
  return NextResponse.json({ id: row.id, uploadUrl: up.signedUrl, apiKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY });
}
