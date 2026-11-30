// Checks a form link and lists the reps it may submit for (server only)
import { createServiceClient } from '@/lib/supabase/server';
import { INTAKE_RECORD, keyOf } from '@/lib/intakeServer';

export const LINK_DEAD = 'This form link is no longer valid. Please ask an Admin for the current New Deal Intake Form link.';

export async function checkLink(token: unknown) {
  const keyId = keyOf(token);
  if (!keyId) return { error: LINK_DEAD } as const;
  const db = createServiceClient();
  const { data } = await db.from('records').select('data').match(INTAKE_RECORD).maybeSingle();
  if ((data?.data as { key_id?: string } | undefined)?.key_id !== keyId) return { error: LINK_DEAD } as const;
  const { data: people } = await db.from('records').select('id, data').eq('collection', 'roster');
  const acquisition = (people || [])
    .map(p => ({ id: String((p.data as Record<string, unknown>).id || p.id), ...(p.data as { name?: string; roles?: string[]; active?: boolean; archived?: boolean }) }))
    .filter(p => p.name && Array.isArray(p.roles) && p.roles.includes('ACQ') && p.active !== false && !p.archived)
    .map(p => ({ id: p.id, name: String(p.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { db, keyId, acquisition } as const;
}
