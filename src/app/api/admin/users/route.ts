import { NextResponse } from 'next/server';
import { createServiceClient, currentProfile } from '@/lib/supabase/server';

export const runtime = 'nodejs';

async function requireAdmin() {
  const me = await currentProfile();
  return me && me.role === 'admin' && me.active ? me : null;
}

// List everyone who can log in
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Only admins can manage users.' }, { status: 403 });
  const db = createServiceClient();
  const [{ data: profiles }, { data: auth }] = await Promise.all([
    db.from('profiles').select('id, full_name, role, active, dispo, created_at').order('created_at'),
    db.auth.admin.listUsers({ perPage: 200 }),
  ]);
  const emails = new Map((auth?.users || []).map(u => [u.id, u.email]));
  return NextResponse.json({ users: (profiles || []).map(p => ({ ...p, email: emails.get(p.id) || '' })) });
}

// Add a user with a temporary password they change after first login
export async function POST(req: Request) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Only admins can manage users.' }, { status: 403 });
  const { email, full_name, password, role } = (await req.json()) as { email?: string; full_name?: string; password?: string; role?: string };
  // role: 'admin' | 'dispo' (user who markets deals: sees asking price, never contract price) | 'user'
  if (!email || !password || password.length < 10) return NextResponse.json({ error: 'Enter an email and a temporary password of at least 10 characters.' }, { status: 400 });
  const db = createServiceClient();
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: full_name || '' } });
  if (error || !data.user) return NextResponse.json({ error: error?.message || 'Could not create the user.' }, { status: 400 });
  await db.from('profiles').update({ full_name: full_name || email.split('@')[0], role: role === 'admin' ? 'admin' : 'user', dispo: role === 'dispo', active: true }).eq('id', data.user.id);
  return NextResponse.json({ ok: true });
}

// Change role or turn access off/on
export async function PATCH(req: Request) {
  const me = await requireAdmin();
  if (!me) return NextResponse.json({ error: 'Only admins can manage users.' }, { status: 403 });
  const { id, role, dispo, active } = (await req.json()) as { id: string; role?: 'admin' | 'user'; dispo?: boolean; active?: boolean };
  if (id === me.id && (role === 'user' || active === false)) return NextResponse.json({ error: "You can't remove your own admin access." }, { status: 400 });
  const db = createServiceClient();
  const patch: Record<string, unknown> = {};
  if (role) patch.role = role;
  if (typeof dispo === 'boolean') patch.dispo = dispo;
  if (typeof active === 'boolean') patch.active = active;
  const { error } = await db.from('profiles').update(patch).eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  // Turning someone off also signs them out everywhere
  if (active === false) await db.auth.admin.updateUserById(id, { ban_duration: '876000h' });
  if (active === true) await db.auth.admin.updateUserById(id, { ban_duration: 'none' });
  return NextResponse.json({ ok: true });
}
