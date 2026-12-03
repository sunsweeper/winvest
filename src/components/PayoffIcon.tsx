'use client';
// Small icon next to a deal's address: payoff requests not sent / sent, waiting / payoff received.
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { requestState, type ReqState } from '@/lib/county/payoffRequest';

const Ctx = createContext<Record<string, ReqState>>({});

export function PayoffStatusProvider({ children }: { children: React.ReactNode }) {
  const supabase = useMemo(() => createClient(), []);
  const [map, setMap] = useState<Record<string, ReqState>>({});
  useEffect(() => {
    const load = async () => {
      const { data } = await supabase.from('records').select('id, payoff:data->payoff, req:data->payoffRequests').eq('collection', 'county_records');
      const m: Record<string, ReqState> = {};
      for (const r of (data || []) as { id: string; payoff: Parameters<typeof requestState>[0]; req: Parameters<typeof requestState>[1] }[]) {
        const s = requestState(r.payoff, r.req);
        if (s) m[r.id] = s;
      }
      setMap(m);
    };
    void load();
    const ch = supabase.channel(`payoff-icons-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records', filter: 'collection=eq.county_records' }, () => { void load(); })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [supabase]);
  return <Ctx.Provider value={map}>{children}</Ctx.Provider>;
}

export function PayoffIcon({ dealId }: { dealId: string }) {
  const s = useContext(Ctx)[dealId];
  if (!s) return null;
  const n = s.total;
  const title = s.state === 'received' ? `Payoff received for all ${n} loan${n > 1 ? 's' : ''}/lien${n > 1 ? 's' : ''}`
    : s.state === 'sent' ? `Payoff request${n > 1 ? 's' : ''} sent (${n}), waiting for the payoff`
    : `Payoff request${n > 1 ? 's' : ''} not sent: ${n - s.sent} of ${n} still to send`;
  // 💵 = loans/liens to pay off; red no-sign on top = payoff request not sent yet; small ✓ = payoff received.
  return (
    <span className={`po-ico po-${s.state}`} title={title} aria-label={title} role="img">
      💵{s.state === 'todo' && <span className="po-no" aria-hidden="true" />}{s.state === 'received' && <span className="po-ok" aria-hidden="true">✓</span>}
    </span>
  );
}
