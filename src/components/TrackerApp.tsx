'use client';
import { loadPrivateRows } from '@/lib/privateRows';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { ACTIVE_STAGES, pickMoney, pickContract, pickDispo, priceView, type Deal } from '@/lib/dealModel';
import { PayoffStatusProvider } from './PayoffIcon';
import DealDatabase from './DealDatabase';
import DealPanel from './DealPanel';
import AdminDialog from './AdminDialog';
import AiChat from './AiChat';
import Vendors from './Vendors';
import Platforms from './Platforms';
import TcTracker from './TcTracker';
import { VaKpi, AcqKpi } from './TeamKpi';
import WinFin from './WinFin';
import Dispo from './Dispo';
import KpiDashboard from './KpiDashboard';
import { onTcTracker } from '@/lib/tc';

export interface Me { id: string; name: string; role: 'admin' | 'user'; dispo?: boolean; email?: string }
export interface DealRow { id: string; data: Deal; sort_order: number | null; updated_at: string }

const TABS: [string, string][] = [
  ['db', 'Deal Database'], ['tc', 'TC Tracker'], ['dispo', 'Dispo'], ['vendors', 'Vendors'],
  ['platforms', 'Platforms'], ['va', 'VA KPI'], ['jracq', 'Jr Acq KPI'], ['winfin', 'WinFin'], ['kpi', 'KPI Dashboard'],
];
/** Tabs only admins can open (the database enforces this too) */
const ADMIN_TABS = new Set(['platforms', 'winfin', 'kpi']);

export default function TrackerApp({ me }: { me: Me }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [rawRows, setRows] = useState<DealRow[]>([]);
  // Admins only: fees, profit, split and financing, kept apart from the deal (see deal_money)
  const [money, setMoney] = useState<Record<string, Record<string, unknown>>>({});
  // One side of the price each (contract side / Dispo side), as the database allows this person (see deal_private)
  const [priv, setPriv] = useState<Record<string, Record<string, unknown>>>({});
  const isAdmin = me.role === 'admin';
  const view = priceView(me);
  const rows = useMemo(() => rawRows.map(r => {
    const p = priv[r.id], m = isAdmin ? money[r.id] : undefined;
    return p || m ? { ...r, data: { ...r.data, ...(p || {}), ...(m || {}) } } : r;
  }), [rawRows, money, priv, isAdmin]);
  const [loaded, setLoaded] = useState(false);
  const [live, setLive] = useState(false);
  const [tab, setTab] = useState('db');
  const [openId, setOpenId] = useState<string | null | undefined>(undefined); // undefined = closed, null = new deal
  const [admin, setAdmin] = useState(false);
  const [toast, setToast] = useState('');
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) menuRef.current.removeAttribute('open'); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 2600); }, []);
  const rowsRef = useRef<DealRow[]>([]);
  useEffect(() => { rowsRef.current = rows; }, [rows]);

  const load = useCallback(async () => {
    const [{ data, error }, m, p] = await Promise.all([
      supabase.from('deals').select('id, data, sort_order, updated_at'),
      isAdmin ? supabase.from('deal_money').select('deal_id, data') : Promise.resolve({ data: [], error: null }),
      loadPrivateRows(supabase),
    ]);
    if (error || m.error || p.error) { say(`Couldn't load deals: ${(error || m.error || p.error)!.message}`); return; }
    setMoney(Object.fromEntries(((m.data || []) as { deal_id: string; data: Record<string, unknown> }[]).map(x => [x.deal_id, x.data])));
    const pv: Record<string, Record<string, unknown>> = {};
    for (const x of (p.data || []) as { deal_id: string; data: Record<string, unknown> }[]) pv[x.deal_id] = { ...pv[x.deal_id], ...x.data };
    setPriv(pv);
    setRows((data || []) as DealRow[]);
    setLoaded(true);
  }, [supabase, say, isAdmin]);

  useEffect(() => { load(); }, [load]);

  // Live updates: changes made by anyone show up for everyone without a Sync button
  useEffect(() => {
    const ch = supabase
      .channel('deals-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deals' }, payload => {
        if (payload.eventType === 'DELETE') {
          const id = (payload.old as { id: string }).id;
          setRows(r => r.filter(x => x.id !== id));
        } else {
          const n = payload.new as DealRow;
          setRows(r => (r.some(x => x.id === n.id) ? r.map(x => (x.id === n.id ? n : x)) : [...r, n]));
        }
      })
      .subscribe(status => setLive(status === 'SUBSCRIBED'));
    // Another admin's fee or profit change (admins only; the database sends these to no one else)
    const mch = isAdmin ? supabase
      .channel(`deal-money-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deal_money' }, payload => {
        if (payload.eventType === 'DELETE') return;
        const n = payload.new as { deal_id: string; data: Record<string, unknown> };
        setMoney(m => ({ ...m, [n.deal_id]: n.data }));
      })
      .subscribe() : null;
    // The price side(s) this person may read; the database sends nobody a side they can't read
    const pch = supabase
      .channel(`deal-private-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deal_private' }, payload => {
        if (payload.eventType === 'DELETE') return;
        const n = payload.new as { deal_id: string; side: string; data: Record<string, unknown> };
        setPriv(x => ({ ...x, [n.deal_id]: { ...x[n.deal_id], ...n.data, ...(n.data.asking_price === undefined && n.side === 'dispo' ? { asking_price: undefined } : {}) } }));
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); supabase.removeChannel(pch); if (mch) supabase.removeChannel(mch); };
  }, [supabase, isAdmin]);

  const keepMoney = useCallback((deal: Deal) => {
    // Show what was just saved at once; the database's copy (and the asking price it works out) follows live.
    const p = { ...(view !== 'dispo' ? pickContract(deal) : {}), ...(view !== 'contract' ? pickDispo(deal) : {}) };
    if (Object.keys(p).length) setPriv(x => ({ ...x, [deal.id]: { ...x[deal.id], ...p } }));
    if (!isAdmin) return;
    const m = pickMoney(deal);
    if (Object.keys(m).length) setMoney(x => ({ ...x, [deal.id]: { ...x[deal.id], ...m } }));
  }, [isAdmin, view]);

  /** Save one deal. Refuses if someone else saved it since it was opened. */
  const saveDeal = useCallback(async (deal: Deal, opts: { isNew?: boolean; expectUpdatedAt?: string } = {}) => {
    if (opts.isNew) {
      const minOrder = Math.min(0, ...rows.map(r => r.sort_order ?? 0));
      const { data, error } = await supabase.from('deals').insert({ id: deal.id, data: deal, sort_order: minOrder - 1 }).select('id, data, sort_order, updated_at').single();
      if (error) return error.message;
      keepMoney(deal);
      setRows(r => [...r.filter(x => x.id !== data.id), data as DealRow]);
      return null;
    }
    let q = supabase.from('deals').update({ data: deal }).eq('id', deal.id);
    if (opts.expectUpdatedAt) q = q.eq('updated_at', opts.expectUpdatedAt);
    const { data, error } = await q.select('id, data, sort_order, updated_at');
    if (error) return error.message;
    if (!data || !data.length) return 'Someone else changed this deal while you had it open. Close it and open it again to see their changes.';
    keepMoney(deal);
    setRows(r => r.map(x => (x.id === deal.id ? (data[0] as DealRow) : x)));
    return null;
  }, [supabase, rows, keepMoney]);

  /** Change one deal from a board or list: always starts from the latest copy, refuses if someone saved in between. */
  const updateDeal = useCallback(async (id: string, fn: (d: Deal) => Deal, okMsg?: string) => {
    const r = rowsRef.current.find(x => x.id === id);
    if (!r) return 'Deal not found';
    const next = fn(r.data);
    if (next === r.data) return null;
    const err = await saveDeal(next, { expectUpdatedAt: r.updated_at });
    if (err) { say(err); return err; }
    if (okMsg) say(okMsg);
    return null;
  }, [saveDeal, say]);

  const deleteDeal = useCallback(async (id: string) => {
    const { error } = await supabase.from('deals').delete().eq('id', id);
    if (error) return error.message;
    setRows(r => r.filter(x => x.id !== id));
    return null;
  }, [supabase]);

  const reorder = useCallback(async (orderedIds: string[]) => {
    const pos = new Map(orderedIds.map((id, i) => [id, i]));
    setRows(r => r.map(x => (pos.has(x.id) ? { ...x, sort_order: pos.get(x.id)! } : x)));
    const updates = orderedIds.map((id, i) => supabase.from('deals').update({ sort_order: i }).eq('id', id));
    const res = await Promise.all(updates);
    const bad = res.find(x => x.error);
    if (bad) say(`Couldn't save the new order: ${bad.error!.message}`);
  }, [supabase, say]);

  async function logout() {
    await supabase.auth.signOut();
    router.replace('/login');
    router.refresh();
  }

  const tcCount = rows.filter(r => onTcTracker(r.data)).length;
  const activeCount = rows.filter(r => ACTIVE_STAGES.includes(String(r.data.stage || ''))).length;
  const openRow = openId ? rows.find(r => r.id === openId) || null : null;

  return (
    <>
      <header className="top">
        <div className="top-in wrap">
          <div className="logo"><span>WIN</span><span>VESTMENT</span></div>
          <div className="mode">Deal Tracker</div>
          <div className="actions">
            <span className={`livedot ${live ? '' : 'off'}`} title={live ? 'Changes from your team appear automatically' : 'Live updates are off. Reload to see the latest.'}>
              {live ? 'Live' : <>Not live · <button onClick={load}>Reload</button></>}
            </span>
            <button className="hb new" onClick={() => setOpenId(null)}>+ New Deal</button>
            <details className="menu" ref={menuRef}>
              <summary className="hb" aria-label="Account menu">{me.name} ▾</summary>
              <div className="menu-list" onClick={() => menuRef.current?.removeAttribute('open')}>
                <div className="who2">Signed in as {me.name}{me.role === 'admin' ? ' (admin)' : ''}</div>
                {me.role === 'admin' && <button className="mi" onClick={() => setAdmin(true)}>🔒 Admin: users &amp; import</button>}
                {me.role === 'admin' && <a className="mi" href="/api/export">⬇ JSON Backup</a>}
                <button className="mi" onClick={load}>☁ Reload data</button>
                <button className="mi" onClick={logout}>⎋ Log out</button>
              </div>
            </details>
          </div>
        </div>
      </header>
      <nav className="tabs">
        <div className="tabs-in wrap">
          {TABS.map(([k, l]) => (
            <button key={k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
              {l}{ADMIN_TABS.has(k) && <span className="lock"> 🔒</span>}{k === 'db' && <span className="n">{activeCount}</span>}{k === 'tc' && <span className="n">{tcCount}</span>}
            </button>
          ))}
        </div>
      </nav>
      <main className="wrap">
        {ADMIN_TABS.has(tab) && me.role !== 'admin' ? (
          <div className="placeholder"><h2>🔒 Admins only</h2>Ask an admin if you need this screen.</div>
        ) : tab === 'db' ? (
          loaded ? <PayoffStatusProvider><DealDatabase rows={rows} onOpen={id => setOpenId(id)} onNew={() => setOpenId(null)} onSave={saveDeal} onReorder={reorder} say={say} /></PayoffStatusProvider>
                 : <div className="empty">Loading deals…</div>
        ) : tab === 'tc' ? (
          loaded ? <TcTracker rows={rows} me={me} update={updateDeal} onOpen={id => setOpenId(id)} onNew={() => setOpenId(null)} onReorder={reorder} say={say} />
                 : <div className="empty">Loading deals…</div>
        ) : tab === 'dispo' ? (
          loaded ? <Dispo rows={rows} me={me} update={updateDeal} onOpen={id => setOpenId(id)} say={say} />
                 : <div className="empty">Loading deals…</div>
        ) : tab === 'vendors' ? (
          <Vendors me={me} say={say} />
        ) : tab === 'platforms' ? (
          <Platforms say={say} />
        ) : tab === 'va' ? (
          <VaKpi rows={rows} me={me} onOpen={id => setOpenId(id)} onCreateDeal={d => saveDeal(d, { isNew: true })} say={say} />
        ) : tab === 'jracq' ? (
          <AcqKpi rows={rows} me={me} say={say} />
        ) : tab === 'winfin' ? (
          <WinFin rows={rows} me={me} say={say} />
        ) : tab === 'kpi' ? (
          loaded ? <KpiDashboard rows={rows} me={me} update={updateDeal} onOpen={id => setOpenId(id)} say={say} />
                 : <div className="empty">Loading deals…</div>
        ) : (
          <div className="placeholder">
            <h2>{TABS.find(t => t[0] === tab)?.[1]}</h2>
            This screen is coming in the next phase. Until then, keep using the old tracker for it.
          </div>
        )}
      </main>
      {openId !== undefined && (
        <DealPanel
          key={openId ?? 'new'}
          row={openRow}
          me={me}
          onClose={() => setOpenId(undefined)}
          onSave={saveDeal}
          onDelete={deleteDeal}
          say={say}
        />
      )}
      {admin && <AdminDialog me={me} onClose={() => setAdmin(false)} onImported={load} say={say} />}
      <AiChat />
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}
