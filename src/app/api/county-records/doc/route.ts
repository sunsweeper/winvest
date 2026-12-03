import { NextResponse } from 'next/server';
import { createServiceClient, currentProfile } from '@/lib/supabase/server';

export const runtime = 'nodejs';

// Opens a clerk PDF saved on a deal: checks the caller is a signed-in member, then redirects to a short-lived signed link.
export async function GET(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  const path = new URL(req.url).searchParams.get('path') || '';
  if (!/^[A-Za-z0-9]+\/[A-Za-z0-9_-]+\.pdf$/.test(path)) return NextResponse.json({ error: 'Bad document path.' }, { status: 400 });
  const { data, error } = await createServiceClient().storage.from('county-docs').createSignedUrl(path, 600);
  if (error || !data) return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
