import { redirect } from 'next/navigation';
import { currentProfile } from '@/lib/supabase/server';
import TrackerApp from '@/components/TrackerApp';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const me = await currentProfile();
  if (!me) redirect('/login');
  if (!me.active) redirect('/login?off=1');
  return <TrackerApp me={{ id: me.id, name: me.full_name || me.email, role: me.role as 'admin' | 'user', dispo: !!me.dispo, email: me.email }} />;
}
