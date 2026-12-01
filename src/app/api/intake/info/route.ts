import { NextResponse } from 'next/server';
import { checkLink } from '@/lib/intakeAccess';

export const runtime = 'nodejs';

// Public: the intake page checks its link and gets the active acquisition reps
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    const r = await checkLink(body?.token);
    if ('error' in r) return NextResponse.json({ ok: false, error: r.error }, { status: 403 });
    return NextResponse.json({ ok: true, acquisition: r.acquisition }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false, error: 'The server could not check this link. Please try again in a minute.' }, { status: 500 });
  }
}
