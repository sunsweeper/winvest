'use client';
// Dispo Command: KPIs, Deal Board (pipeline or cards), Hit List, Territory and Buyers, plus the deal's Dispo window
// (buyer, offers, showings, follow-ups, links, Dispo checklist) and the marketing sheets. Same rules as the old app.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useState } from 'react';
import { ymd, usDate, type Deal } from '@/lib/dealModel';
import { tcSummary, withContact } from '@/lib/tc';
import * as X from '@/lib/dispo';
import { useCollection, newId } from '@/lib/useCollection';
import { LgModal, ChecklistBody, ContactModal, DtcPill, LastActivity, StageBadgeLg, TypeBadgeLg, trunc, useAsk, type UpdateDeal } from './DealTools';
import { useConfirm } from './TeamKpi';
import { safeUrl } from './ui';
import DispoMap from './DispoMap';
import type { DealRow, Me } from './TrackerApp';

type D = Deal & Record<string, any>;
type Say = (m: string) => void;
const VIEW_KEY = 'win_dsp_view', ORDER_KEY = 'win_dispo_order';
const STAGE_SORT: Record<string, number> = { PENDING: 0, HOT: 1, WARM: 2, COLD: 3, 'PENDING PHOTOS': 4, MLS: 5 };
const store = { get(k: string) { try { return localStorage.getItem(k); } catch { return null; } }, set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

export default function Dispo({ rows, me, update, onOpen, say }: { rows: DealRow[]; me: Me; update: UpdateDeal; onOpen: (id: string) => void; say: Say }) {
  const money = me.role === 'admin';
  // Asking price and buyer offers: admins and Dispo staff only (other users see the contract price instead)
  const seesAsk = money || !!me.dispo;
  const all = useMemo(() => X.dispoDeals(rows.map(r => r.data as D)), [rows]);
  const byId = useMemo(() => new Map(rows.map(r => [r.id, r.data as D])), [rows]);
  const [sub, setSub] = useState<'board' | 'hitlist' | 'territory' | 'buyers'>('board');
  const [q, setQ] = useState('');
  const [view, setViewState] = useState<'pipeline' | 'cards'>('pipeline');
  useEffect(() => { if (store.get(VIEW_KEY) === 'cards') setViewState('cards'); }, []);
  const setView = (v: 'pipeline' | 'cards') => { setViewState(v); store.set(VIEW_KEY, v); };
  const [hit, setHit] = useState<{ dealId: string | null; itemId: string | null } | null>(null);
  const [det, setDet] = useState<string | null>(null);
  const [mk, setMk] = useState<string | null>(null);
  const [contactFor, setContactFor] = useState<string | null>(null);
  const [ask, askNode] = useAsk();
  const [confirm, confirmNode] = useConfirm();

  const counts = { all: all.length, active: 0, pending: 0, sold: 0, dead: 0 } as Record<string, number>;
  all.forEach(d => { counts[X.dspStatus(d)]++; });
  const openHits = all.reduce((n, d) => n + X.openFollowups(d).length, 0);

  async function move(id: string, to: string) {
    const d = byId.get(id); if (!d) return;
    const chk = X.dispoMoveCheck(d, to);
    if (chk.from === to) return;
    if (chk.readOnly) return say('Clear to Close is set by TC / title on the TC board');
    let reason = '', problem = '';
    if (chk.needsProblem) {
      const r = await ask({ title: 'Move to Problem / Blocked?', address: d.address, label: 'What is the problem? (shows in red on the card and is saved in the deal notes)',
        placeholder: 'e.g. Foundation crack — two buyers backed out after the walkthrough', ok: 'Move to Problem', required: 'Describe the problem first' });
      if (r === null) return; problem = r;
    }
    if (chk.needsReason) {
      const r = await ask({ title: `Move to ${X.dspName(to)}?`, address: d.address, label: 'Reason for moving anyway (saved in the deal history)',
        placeholder: 'e.g. Already handled outside the app — will tick it tomorrow', ok: 'Move anyway', required: 'Add a short reason to move with items missing', missing: chk.missing.map(m => ({ t: m.t, owner: m.owner })) });
      if (r === null) return; reason = r;
    }
    await update(id, x => X.applyDispoMove(x as D, to, { at: new Date().toISOString(), by: me.name, reason, problem, missing: chk.missing }), `Moved to ${X.dspName(to)}${reason ? ' — reason logged' : ''} ✓`);
  }
  const contactDeal = contactFor ? byId.get(contactFor) : null;

  return (
    <div className="lg lg-page">
      <div className="deals-hdr">
        <div><div style={{ fontSize: 16, fontWeight: 800 }}>Dispo Command</div><div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Active deals, hit list, territory &amp; buyer management</div></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input className="search-input" placeholder="🔍 Search address, seller, city…" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn btn-primary btn-sm" onClick={() => setHit({ dealId: null, itemId: null })}>+ Hit Item</button>
        </div>
      </div>
      <div className="dsp-kpis">
        <div className="dsp-kpi k-active"><div className="dsp-kpi-l">Active</div><div className="dsp-kpi-v">{counts.active}</div><div className="dsp-kpi-s">Being marketed now</div></div>
        <div className="dsp-kpi k-pending"><div className="dsp-kpi-l">Pending</div><div className="dsp-kpi-v">{counts.pending}</div><div className="dsp-kpi-s">Buyer locked in</div></div>
        <div className="dsp-kpi k-sold"><div className="dsp-kpi-l">In Dispo</div><div className="dsp-kpi-v">{counts.all}</div><div className="dsp-kpi-s">Deals in Dispo stages</div></div>
        <div className="dsp-kpi k-fee"><div className="dsp-kpi-l">Open Hit Items</div><div className="dsp-kpi-v">{openHits}</div><div className="dsp-kpi-s">Price reduction negotiations</div></div>
      </div>
      <div className="dsp-sub">
        {([['board', '📋 Deal Board'], ['hitlist', '🎯 Hit List'], ['territory', '🗺 Territory'], ['buyers', '👥 Buyers']] as const).map(([k, l]) => (
          <button key={k} className={`dsp-sub-btn${sub === k ? ' active' : ''}`} onClick={() => setSub(k)}>{l}</button>
        ))}
      </div>
      {sub === 'board' && <>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
          <div className="tc-view-toggle">
            <button className={view === 'pipeline' ? 'active' : ''} onClick={() => setView('pipeline')}>▦ Pipeline</button>
            <button className={view === 'cards' ? 'active' : ''} onClick={() => setView('cards')}>☰ Cards</button>
          </div>
        </div>
        {view === 'pipeline'
          ? <Pipeline all={all} q={q} money={money} ask={seesAsk} move={move} onDetail={setDet} onOpen={onOpen} onContact={setContactFor} />
          : <Cards all={all} q={q} update={update} onOpen={onOpen} onMk={setMk} onHit={(dealId, itemId) => setHit({ dealId, itemId })} say={say} />}
      </>}
      {sub === 'hitlist' && <HitList all={all} onHit={(dealId, itemId) => setHit({ dealId, itemId })} />}
      {sub === 'territory' && <>
        <DispoMap all={all} q={q} money={money} update={update} onOpen={onOpen} onMk={setMk} onDrill={setQ} say={say} />
        <Territory all={all} onDrill={k => { setQ(k); setSub('board'); }} />
      </>}
      {sub === 'buyers' && <Buyers deals={rows.map(r => r.data as D)} money={money} ask={seesAsk} onOpen={onOpen} />}

      {hit && <HitModal all={all} byId={byId} dealId={hit.dealId} itemId={hit.itemId} update={update} onClose={() => setHit(null)} confirm={confirm} say={say} />}
      {det && byId.get(det) && X.inDispo(byId.get(det)) && (
        <DetailModal d={byId.get(det)!} me={me} money={money} ask={seesAsk} update={update} move={move} confirm={confirm} say={say}
          onHit={(dealId, itemId) => setHit({ dealId, itemId })} onClose={() => setDet(null)} onOpen={id => { setDet(null); onOpen(id); }} />
      )}
      {mk && byId.get(mk) && <MarketingModal d={byId.get(mk)!} money={money} onClose={() => setMk(null)} say={say} />}
      {contactDeal && (
        <ContactModal address={contactDeal.address} onClose={() => setContactFor(null)}
          onSave={async (kind, note) => { const e = await update(contactDeal.id, x => withContact(x, kind, note, new Date().toISOString(), me.name), 'Logged ✓'); if (!e) setContactFor(null); }} />
      )}
      {askNode}{confirmNode}
    </div>
  );
}

// ── Pipeline (board) ──
function Pipeline({ all, q, money, ask, move, onDetail, onOpen, onContact }: {
  all: D[]; q: string; money: boolean; ask: boolean; move: (id: string, to: string) => void; onDetail: (id: string) => void; onOpen: (id: string) => void; onContact: (id: string) => void;
}) {
  const [attnF, setAttnF] = useState('');
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const today = new Date();
  const attn = X.dispoAttention(all, today, ask);
  const counts = X.DSP_PIPE.map(p => ({ p, n: all.filter(d => X.dispoStageOf(d) === p.val).length }));
  let deals = all.filter(d => X.dspMatch(d, q));
  if (attnF && attn[attnF]) { const ids = new Set(attn[attnF]); deals = deals.filter(d => ids.has(d.id)); }
  return (
    <>
      <div className="tc-attn">
        <div className="tc-attn-title">Needs attention today{attnF && <> <button className="btn btn-secondary btn-xs" onClick={() => setAttnF('')}>Show all deals</button></>}</div>
        <div className="tc-attn-chips">{X.DSP_ATTN.map(a => {
          const n = attn[a.k].length;
          return <button key={a.k} className={`tc-attn-chip${attnF === a.k ? ' on' : ''}${n ? '' : ' zero'}`} onClick={() => setAttnF(attnF === a.k ? '' : a.k)}>
            <span className="n" style={{ color: n ? a.col : 'var(--text-muted)' }}>{n}</span><span>{a.icon} {a.label}</span></button>;
        })}</div>
        <div className="tc-pipe-bar">{counts.filter(c => c.n).map(c => <span key={c.p.val} style={{ flex: c.n, background: c.p.color }} title={`${c.p.name}: ${c.n}`} />)}</div>
        <div className="tc-pipe-legend">{counts.map(c => <span key={c.p.val}><i style={{ background: c.p.color }} />{c.p.name} <b>{c.n}</b></span>)}</div>
      </div>
      <div className="tcb dspb">
        {X.DSP_PIPE.map(p => {
          const col = deals.filter(d => X.dispoStageOf(d) === p.val);
          return (
            <div key={p.val} className={`tcb-col${p.val === 'ctc' ? ' locked' : ''}${over === p.val ? ' over' : ''}`}
              onDragOver={e => { e.preventDefault(); if (over !== p.val) setOver(p.val); }} onDragLeave={() => setOver(o => (o === p.val ? null : o))}
              onDrop={e => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); if (id) move(id, p.val); }}>
              <div className="tcb-head" style={{ borderTopColor: p.color }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="tcb-name">{p.name}</span><span className="tcb-n">{col.length}</span></div>
                <div className="tcb-hint">{p.hint}</div>
              </div>
              <div className="tcb-cards">
                {col.map(d => <DspCard key={d.id} d={d} money={money} ask={ask} today={today} dragging={drag === d.id} onDrag={setDrag} move={move} onDetail={onDetail} onOpen={onOpen} onContact={onContact} />)}
                <div className="tcb-empty">{p.val === 'ctc' ? 'Moved here by TC' : col.length ? 'Drop here' : 'Drop deals here'}</div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
function DspCard({ d, money, ask, today, dragging, onDrag, move, onDetail, onOpen, onContact }: {
  d: D; money: boolean; ask: boolean; today: Date; dragging: boolean; onDrag: (id: string | null) => void; move: (id: string, to: string) => void;
  onDetail: (id: string) => void; onOpen: (id: string) => void; onContact: (id: string) => void;
}) {
  const st = X.dispoStageOf(d), c = X.dspCalc(d, money), os = X.offersSummary(d), sh = X.nextShowing(d, today), fu = X.openFollowups(d);
  const next = X.dispoNext(d), miss = next ? X.dispoMissing(d, next) : [];
  const dsp = tcSummary(d, today).byOwner.DISPO;
  const buyer = d.buyer_contract || (os.accepted && os.accepted.buyer) || '';
  const last: any = (d.dispo_history || []).slice(-1)[0];
  const forced = last && last.reason && last.to === st ? last : null;
  const shWhen = sh ? new Date(sh.when) : null;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className={`tcb-card${st === 'problem' ? ' issue' : ''}${dragging ? ' dragging' : ''}`} draggable
      onDragStart={e => { onDrag(d.id); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', d.id); } catch { /* old browsers */ } }}
      onDragEnd={() => onDrag(null)} onClick={() => onDetail(d.id)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' }}><div className="tcb-addr">{d.address || 'No address'}</div><div><DtcPill date={d.closing_date_buyer || d.closing_date} today={today} /></div></div>
      <div className="tcb-meta"><TypeBadgeLg t={d.deal_type} /> {!ask ? null : c.asking ? <b style={{ color: 'var(--navy)' }}>Asking {X.dspMoney(c.asking)}</b> : 'No asking price yet'}{c.arv ? ' · ARV ' + X.dspShort(c.arv) : ''}</div>
      {st === 'problem' && <div className="tcb-block title" title={d.dispo_problem}>🚧 {trunc(String(d.dispo_problem), 95)}</div>}
      {forced && <div className="tcb-forced" title={forced.reason}>⚠ Moved here with {(forced.missing || []).length} item(s) missing</div>}
      <div className="dspc-rows">
        <div><span className="lbl">Buyer</span>{buyer ? <b>{buyer}</b> : <span style={{ color: 'var(--text-muted)' }}>None yet</span>}</div>
        {ask && <div><span className="lbl">Offers</span>{os.count ? <>{os.count}{os.best ? ' · best ' + X.dspMoney(os.best) : ''}{os.open ? <> · <b>{os.open} open</b></> : null}</> : <span style={{ color: 'var(--text-muted)' }}>None</span>}</div>}
        <div><span className="lbl">Showing</span>{sh && shWhen ? <>{shWhen.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} {shWhen.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}{sh.buyer ? ' · ' + sh.buyer : ''}</> : <span style={{ color: 'var(--text-muted)' }}>None scheduled</span>}</div>
        {fu.length > 0 && <div style={{ color: '#b45309' }}><span className="lbl">Follow-ups</span><b>⚡ {fu.length} open</b> — {trunc((fu[0].buyer ? fu[0].buyer + ': ' : '') + (fu[0].issue || ''), 48)}</div>}
      </div>
      {next && st !== 'problem' && (miss.length
        ? <div className="tcb-miss-box"><b>{miss.length} missing</b> for {X.dspName(next)}: {miss.slice(0, 2).map(m => m.t).join(' · ')}{miss.length > 2 ? ' …' : ''}</div>
        : <div className="tcb-buyer">✓ Ready for {X.dspName(next)}</div>)}
      <div className="tcb-owners"><span className={`tcb-own${dsp.done === dsp.total ? ' full' : dsp.late ? ' late' : ''}`}>Dispo {dsp.done}/{dsp.total}</span>{d.mkt_link && <span className="tcb-own">🔗 Listed</span>}</div>
      <div className="tcb-lastline"><span className="lbl">Last activity</span><LastActivity d={d} today={today} /></div>
      <div className="tcb-foot" onClick={stop}>
        <span style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 'auto' }}>
          <button className="btn btn-secondary btn-xs" title="Log call / contact" onClick={() => onContact(d.id)}>📞</button>
          <button className="btn btn-secondary btn-xs" title="Open the deal" onClick={() => onOpen(d.id)}>✏</button>
          <select className="tcb-move" title="Move to…" value={st} onChange={e => move(d.id, e.target.value)}>
            {X.DSP_PIPE.filter(p => p.val !== 'ctc' || st === 'ctc').map(p => <option key={p.val} value={p.val}>{p.name}</option>)}
          </select>
        </span>
      </div>
    </div>
  );
}

// ── Cards (sortable, drag to reorder) ──
function Cards({ all, q, update, onOpen, onMk, onHit, say }: {
  all: D[]; q: string; update: UpdateDeal; onOpen: (id: string) => void; onMk: (id: string) => void; onHit: (dealId: string, itemId: string | null) => void; say: Say;
}) {
  const [sort, setSort] = useState<{ field: string; dir: 1 | -1 }>({ field: 'stage', dir: 1 });
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => { try { setOrder(JSON.parse(store.get(ORDER_KEY) || '[]')); } catch { /* bad value */ } }, []);
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const cmp = (a: D, b: D) => {
    const { field, dir } = sort;
    let va: any, vb: any;
    if (field === 'stage') { va = STAGE_SORT[String(a.stage || '').toUpperCase()] ?? 99; vb = STAGE_SORT[String(b.stage || '').toUpperCase()] ?? 99; }
    else if (field === 'address') { va = String(a.address || '').toLowerCase(); vb = String(b.address || '').toLowerCase(); }
    else if (field === 'closing_date') { va = a.closing_date || '9999'; vb = b.closing_date || '9999'; }
    else { va = X.dspNum(a[field]); vb = X.dspNum(b[field]); }
    return va < vb ? -dir : va > vb ? dir : 0;
  };
  let list = all.filter(d => X.dspMatch(d, q) && ['active', 'pending'].includes(X.dspStatus(d)));
  if (sort.field === 'stage') { const idx = new Map(order.map((id, i) => [id, i])); list = [...list].sort((a, b) => { const ia = idx.get(a.id) ?? Infinity, ib = idx.get(b.id) ?? Infinity; return ia !== ib ? ia - ib : cmp(a, b); }); }
  else list = [...list].sort(cmp);
  const fields = [['stage', 'Stage'], ['address', 'Address'], ['closing_date', 'Closing Date'], ['contract_price', 'Contract Price'], ['arv', 'ARV']];
  const toggle = (f: string) => setSort(s => (s.field === f ? { field: f, dir: (s.dir * -1) as 1 | -1 } : { field: f, dir: 1 }));
  const drop = (target: string) => {
    if (!drag || drag === target) return;
    const ids = list.map(d => d.id); const fi = ids.indexOf(drag), ti = ids.indexOf(target);
    if (fi < 0 || ti < 0) return;
    ids.splice(fi, 1); ids.splice(ti, 0, drag);
    setOrder(ids); store.set(ORDER_KEY, JSON.stringify(ids));
  };
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10, fontSize: 12 }}>
        <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Sort:</span>
        {fields.map(([f, l]) => {
          const on = sort.field === f;
          return <button key={f} onClick={() => toggle(f)} style={{ padding: '4px 10px', borderRadius: 20, border: `1.5px solid ${on ? 'var(--navy)' : 'var(--border)'}`, background: on ? 'var(--navy)' : 'var(--card)', color: on ? '#fff' : 'var(--text-muted)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>{l}{on ? ' ' + (sort.dir === 1 ? '↑' : '↓') : ''}</button>;
        })}
        {sort.field !== 'stage' && <span style={{ color: 'var(--text-muted)', fontSize: 11, marginLeft: 4 }}>· drag order paused</span>}
      </div>
      {!list.length ? <div className="dsp-empty" style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)' }}>No deals to dispo right now.<br /><span style={{ fontSize: 12 }}>Deals with HOT · WARM · COLD · MLS · PENDING PHOTOS · PENDING stages show here.</span></div> : (
        <div className="dsp-board-grid">
          {list.map(d => {
            const openHl = X.openFollowups(d);
            const daysLeft = d.closing_date ? Math.ceil((new Date(d.closing_date).getTime() - Date.now()) / 86400000) : null;
            const enc = encodeURIComponent(d.address || '');
            return (
              <div key={d.id} className={`dsp-deal-card${drag === d.id ? ' dsp-dragging' : ''}${over === d.id && drag !== d.id ? ' dsp-drag-over' : ''}`} draggable
                onDragStart={e => { setDrag(d.id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }}
                onDragOver={e => { e.preventDefault(); if (over !== d.id) setOver(d.id); }} onDrop={e => { e.preventDefault(); drop(d.id); setDrag(null); setOver(null); }}>
                <div className="dsp-deal-card-hdr">
                  <span className="dsp-drag-handle" title="Drag to reorder">⠿</span>
                  <div className="dsp-deal-addr" onClick={() => onOpen(d.id)}>{d.address || '—'}</div>
                  <StageBadgeLg stage={d.stage} />
                </div>
                <div className="dsp-deal-meta">
                  {d.occupancy && <span className="dsp-chip-sm">{d.occupancy}</span>}
                  {daysLeft !== null && <span className={`dsp-chip-sm ${daysLeft <= 7 ? 'dsp-chip-urgent' : daysLeft <= 14 ? 'dsp-chip-warn' : ''}`}>Close: {daysLeft < 0 ? '⚠ OVERDUE' : daysLeft + 'd away'}</span>}
                  {d.contract_price && <span className="dsp-chip-sm">Contract ${Math.round(X.dspNum(d.contract_price)).toLocaleString()}</span>}
                  {d.arv && <span className="dsp-chip-sm">ARV ${Math.round(X.dspNum(d.arv)).toLocaleString()}</span>}
                  {d.repair_estimate && <span className="dsp-chip-sm">Repairs ${Math.round(X.dspNum(d.repair_estimate)).toLocaleString()}</span>}
                  {d.seller_name && <span className="dsp-chip-sm">Seller: {d.seller_name}</span>}
                  {d.title_company && <span className="dsp-chip-sm">Title: {d.title_company}</span>}
                </div>
                <div className="dsp-deal-links">
                  {d.google_drive && safeUrl(d.google_drive) && <a className="dsp-link-btn" href={safeUrl(d.google_drive)} target="_blank" rel="noopener noreferrer" draggable={false}>📁 Drive</a>}
                  <a className="dsp-link-btn" href={`https://www.zillow.com/homes/${enc}_rb/`} target="_blank" rel="noopener noreferrer" draggable={false}>🏠 Zillow</a>
                  <a className="dsp-link-btn" href={`https://www.google.com/maps/search/?api=1&query=${enc}`} target="_blank" rel="noopener noreferrer" draggable={false}>📍 Maps</a>
                  <button className="dsp-link-btn" onClick={() => onMk(d.id)}>📋 Marketing Sheet</button>
                  <button className="dsp-link-btn" onClick={() => onOpen(d.id)}>✏ Open Deal</button>
                </div>
                <MktLink d={d} update={update} say={say} />
                <div className="dsp-deal-hitrow">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button className="dsp-hit-add" onClick={() => onHit(d.id, null)}>+ Add buyer feedback / hit item</button>
                    {openHl.length > 0 && <span className="dsp-hit-badge">⚡ {openHl.length} open</span>}
                  </div>
                  {openHl.slice(0, 3).map((h: any) => (
                    <div key={h.id} className="dsp-hit-preview" onClick={() => onHit(d.id, h.id)}>
                      <span style={{ fontSize: 9, marginRight: 4 }} className={`dsp-hs-${h.status || 'open'}`}>●</span><strong>{h.buyer || 'Buyer'}</strong>: {(h.issue || '').slice(0, 80)}{(h.issue || '').length > 80 ? '…' : ''}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
function MktLink({ d, update, say }: { d: D; update: UpdateDeal; say: Say }) {
  const [v, setV] = useState(String(d.mkt_link || ''));
  useEffect(() => { setV(String(d.mkt_link || '')); }, [d.mkt_link]);
  const save = () => { if (v.trim() !== String(d.mkt_link || '')) update(d.id, x => ({ ...x, mkt_link: v.trim() })); };
  return (
    <div className="dsp-deal-mktlink">
      <input className="fi dsp-mkt-input" placeholder="📎 Paste marketing link (Crexi, FB post, MLS…)" value={v} draggable={false} onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') save(); }} title="Paste a link here — click the copy button to share it instantly" />
      {d.mkt_link && <button className="dsp-copy-btn" title="Copy link" onClick={() => navigator.clipboard.writeText(String(d.mkt_link)).then(() => say('Link copied!'), () => say('Could not copy'))}>📋</button>}
    </div>
  );
}

// ── Hit list ──
function HitList({ all, onHit }: { all: D[]; onHit: (dealId: string, itemId: string | null) => void }) {
  const items: (any & { deal: D })[] = [];
  all.forEach(d => (d.hit_list || []).forEach((h: any) => items.push({ ...h, deal: d })));
  items.sort((a, b) => ((b.date || '') > (a.date || '') ? 1 : -1));
  if (!items.length) return <div className="tbl-wrap"><div style={{ padding: 20 }}><div className="dsp-empty">No hit items yet.<br /><br />Hit items are buyer feedback on property issues you can use to negotiate price reductions. Add them from the Deal Board or click &quot;+ Hit Item&quot; at the top.</div></div></div>;
  const n = (s: string) => items.filter(h => h.status === s).length;
  return (
    <div className="tbl-wrap">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <span className="dsp-hit-pill dsp-hp-open">🔴 Open: {n('open')}</span><span className="dsp-hit-pill dsp-hp-negotiating">🟡 Negotiating: {n('negotiating')}</span><span className="dsp-hit-pill dsp-hp-resolved">🟢 Resolved: {n('resolved')}</span>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => onHit('', null)}>+ Add Hit Item</button>
      </div>
      <table className="tk-tbl"><thead><tr><th>Property</th><th>Buyer</th><th>Issue / Feedback</th><th>Date</th><th>Status</th><th></th></tr></thead>
        <tbody>{items.map(h => (
          <tr key={h.deal.id + h.id} style={{ cursor: 'pointer' }} onClick={() => onHit(h.deal.id, h.id)}>
            <td style={{ fontWeight: 700, maxWidth: 160, whiteSpace: 'normal', lineHeight: 1.3 }}>{h.deal.address || '—'}</td>
            <td style={{ fontWeight: 600 }}>{h.buyer || '—'}</td>
            <td style={{ maxWidth: 280, whiteSpace: 'normal', color: 'var(--text-2)', lineHeight: 1.4 }}>{h.issue || '—'}</td>
            <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>{h.date || '—'}</td>
            <td><span className={`dsp-hit-pill dsp-hp-${h.status || 'open'}`}>{h.status || 'open'}</span></td>
            <td><button className="btn btn-xs btn-secondary" onClick={e => { e.stopPropagation(); onHit(h.deal.id, h.id); }}>Edit</button></td>
          </tr>
        ))}</tbody></table>
    </div>
  );
}
function HitModal({ all, byId, dealId, itemId, update, onClose, confirm, say }: {
  all: D[]; byId: Map<string, D>; dealId: string | null; itemId: string | null; update: UpdateDeal; onClose: () => void; confirm: ReturnType<typeof useConfirm>[0]; say: Say;
}) {
  const deals = all.concat(dealId && byId.get(dealId) && !all.some(d => d.id === dealId) ? [byId.get(dealId)!] : []);
  const item: any = (dealId && itemId && (byId.get(dealId)?.hit_list || []).find((h: any) => h.id === itemId)) || {};
  const [f, setF] = useState({ deal: dealId || '', buyer: item.buyer || '', issue: item.issue || '', status: item.status || 'open', date: item.date || ymd(new Date()) });
  async function save() {
    if (!f.deal) return say('Select a deal');
    if (!f.issue.trim()) return say('Enter the issue / feedback');
    const data = { buyer: f.buyer.trim(), issue: f.issue.trim(), status: f.status, date: f.date };
    const e = await update(f.deal, d => {
      const list: any[] = Array.isArray(d.hit_list) ? d.hit_list : [];
      return { ...d, hit_list: itemId && f.deal === dealId ? list.map(h => (h.id === itemId ? { ...h, ...data } : h)) : [...list, { id: newId(), ...data }] };
    }, itemId ? 'Updated ✓' : 'Hit item added ✓');
    if (!e) onClose();
  }
  async function del() {
    if (!dealId || !itemId || !(await confirm({ title: 'Delete this hit item?', ok: '🗑 Delete', danger: true, body: 'This removes it from the deal.' }))) return;
    const e = await update(dealId, d => ({ ...d, hit_list: ((d.hit_list || []) as any[]).filter((h: any) => h.id !== itemId) }), 'Deleted');
    if (!e) onClose();
  }
  return (
    <LgModal title={itemId ? 'Edit Hit Item' : 'Add Hit Item'} onClose={onClose}
      footer={<>{itemId && <button className="btn btn-danger btn-sm" onClick={del} style={{ marginRight: 'auto' }}>🗑 Delete</button>}
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
      <div className="field-group" style={{ marginBottom: 12 }}><label>Property</label>
        <select className="fi" value={f.deal} onChange={e => setF({ ...f, deal: e.target.value })}><option value="">— Select deal —</option>{deals.map(d => <option key={d.id} value={d.id}>{d.address}</option>)}</select></div>
      <div className="field-row cols-2" style={{ marginBottom: 12 }}>
        <div className="field-group"><label>Buyer Name / Contact</label><input className="fi" placeholder="e.g. John Smith" value={f.buyer} onChange={e => setF({ ...f, buyer: e.target.value })} /></div>
        <div className="field-group"><label>Status</label>
          <select className="fi" value={f.status} onChange={e => setF({ ...f, status: e.target.value })}><option value="open">🔴 Open</option><option value="negotiating">🟡 Negotiating</option><option value="resolved">🟢 Resolved</option></select></div>
      </div>
      <div className="field-group" style={{ marginBottom: 12 }}><label>Issue / Buyer Feedback (for price reduction)</label>
        <textarea className="fi" rows={4} placeholder="e.g. Roof needs replacement (~$15k), foundation cracks noted, HVAC is old. Buyer says max $185k at current condition…" value={f.issue} onChange={e => setF({ ...f, issue: e.target.value })} /></div>
      <div className="field-group"><label>Date</label><input className="fi" type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></div>
    </LgModal>
  );
}

// ── Territory ──
function Territory({ all, onDrill }: { all: D[]; onDrill: (key: string) => void }) {
  const [field, setField] = useState('city');
  const rows = X.dspGroup(all, field);
  const label = ({ city: 'City', county: 'County', zip: 'Zip Code', state: 'State' } as Record<string, string>)[field];
  const S = X.DSP_ST;
  return (
    <>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        {[['city', '🏙 City'], ['county', '🗺 County'], ['zip', '📮 Zip'], ['state', '📍 State']].map(([k, l]) => <button key={k} className={`dsp-sub-btn${field === k ? ' active' : ''}`} onClick={() => setField(k)}>{l}</button>)}
      </div>
      <div className="tbl-wrap">
        {!rows.length ? <div className="dsp-empty" style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>No {label.toLowerCase()} data yet. Fill in addresses with city/state/zip on your deals.</div> : (
          <table className="tk-tbl"><thead><tr><th>{label}</th><th style={{ textAlign: 'center', color: S.pending.color }}>Pending</th><th style={{ textAlign: 'center', color: S.active.color }}>Active</th><th style={{ textAlign: 'center', color: S.sold.color }}>Sold</th><th style={{ textAlign: 'center' }}>Total</th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.key} style={{ cursor: 'pointer' }} onClick={() => onDrill(r.key)}>
                <td style={{ fontWeight: 800, fontSize: 14 }}>{r.key}</td>
                <td style={{ textAlign: 'center', fontWeight: 800, color: r.pending ? S.pending.color : 'var(--text-muted)' }}>{r.pending || '—'}</td>
                <td style={{ textAlign: 'center', fontWeight: 700, color: r.active ? S.active.color : 'var(--text-muted)' }}>{r.active || '—'}</td>
                <td style={{ textAlign: 'center', color: r.sold ? S.sold.color : 'var(--text-muted)' }}>{r.sold || '—'}</td>
                <td style={{ textAlign: 'center', fontWeight: 900 }}>{r.total}</td>
              </tr>
            ))}</tbody></table>
        )}
      </div>
    </>
  );
}

// ── Buyers ──
function Buyers({ deals, money, ask, onOpen }: { deals: D[]; money: boolean; ask: boolean; onOpen: (id: string) => void }) {
  const rows = X.dspBuyers(deals, money);
  return (
    <div className="tbl-wrap">
      {!rows.length ? <div className="dsp-empty">No buyers yet. Fill in <b>Buyer</b> on a deal and they will show up here automatically.</div> : (
        <table className="tk-tbl"><thead><tr><th>Buyer</th><th>Contact</th><th>Buys In</th><th style={{ textAlign: 'right' }}>Deals</th>{ask && <th style={{ textAlign: 'right' }}>Total Spent</th>}<th>Properties</th></tr></thead>
          <tbody>{rows.map(b => (
            <tr key={b.name}>
              <td style={{ fontWeight: 800 }}>{b.name}</td>
              <td>{b.phone}{b.email && <div style={{ color: 'var(--text-muted)' }}>{b.email}</div>}{!b.phone && !b.email ? '—' : null}</td>
              <td>{[...b.areas].map(a => <span key={a} className="type-badge tb-oth" style={{ marginRight: 4 }}>{a}</span>)}{!b.areas.size && '—'}</td>
              <td style={{ textAlign: 'right', fontWeight: 800 }}>{b.deals.length}</td>
              {ask && <td style={{ textAlign: 'right' }}>{X.dspMoney(b.spent)}</td>}
              <td>{b.deals.map(d => <div key={d.id} style={{ cursor: 'pointer', color: 'var(--navy)', fontWeight: 600 }} onClick={() => onOpen(d.id)}>{d.address}</div>)}</td>
            </tr>
          ))}</tbody></table>
      )}
      {/* The VIP Buyer Leaderboard (admins) comes with the KPI Dashboard math */}
    </div>
  );
}

// ── Dispo window for one deal ──
function DetailModal({ d, me, money, ask, update, move, confirm, say, onHit, onClose, onOpen }: {
  d: D; me: Me; money: boolean; ask: boolean; update: UpdateDeal; move: (id: string, to: string) => void; confirm: ReturnType<typeof useConfirm>[0]; say: Say;
  onHit: (dealId: string, itemId: string | null) => void; onClose: () => void; onOpen: (id: string) => void;
}) {
  const buyers = useCollection<{ id: string; name: string }>('buyers');
  const st = X.dispoStageOf(d), c = X.dspCalc(d, money), os = X.offersSummary(d);
  const sum = tcSummary(d, new Date());
  const [buyer, setBuyer] = useState(String(d.buyer_contract || ''));
  const [offer, setOffer] = useState({ buyer: '', amount: '', date: ymd(new Date()) });
  const [show, setShow] = useState({ when: '', buyer: '' });
  const [mkt, setMkt] = useState(String(d.mkt_link || ''));
  const [link, setLink] = useState({ label: '', url: '' });
  const now = () => new Date().toISOString();
  const upd = (fn: (x: D, at: string) => D, msg?: string) => update(d.id, x => fn(x as D, now()), msg);
  const base = X.dispoStageOf({ ...d, dispo_problem: '' });
  async function offerStatus(offerId: string, status: string) {
    let after: D | null = null;
    const e = await upd((x, at) => {
      let out = X.upsertListItem(x, 'offers', { id: offerId, status }, at);
      const o: any = ((out.offers || []) as any[]).find((z: any) => z.id === offerId);
      if (status === 'accepted' && o && o.buyer && !String(out.buyer_contract || '').trim()) out = { ...out, buyer_contract: o.buyer };
      after = out; return out;
    }, 'Offer updated ✓');
    const a = after as D | null;
    if (!e && a && status === 'accepted' && !['buyer', 'ctc'].includes(X.dispoStageOf(a))
      && await confirm({ title: 'Offer accepted ✓', ok: 'Move to Buyer Found', body: 'Move this deal to "Buyer Found"? (it moves on the TC board too)' })) move(d.id, 'buyer');
  }
  const remove = async (field: string, id: string) => { if (await confirm({ title: 'Remove this?', ok: 'Remove', danger: true, body: 'This removes it from the deal.' })) upd(x => X.removeListItem(x, field, id), 'Removed'); };
  const stColor = X.DSP_PIPE.find(p => p.val === st)?.color;
  return (
    <LgModal title={<>💼 {d.address || 'Deal'}</>} onClose={onClose} small={false}
      footer={<><button className="btn btn-secondary" onClick={() => onOpen(d.id)}>✏ Open full deal</button><button className="btn btn-primary" onClick={onClose}>Done</button></>}>
      <div className="dspd-top"><span className="dspd-stage" style={{ background: stColor }}>{X.dspName(st)}</span>
        {ask && <span>Asking <b>{c.asking ? X.dspMoney(c.asking) : '—'}</b></span>}<span>ARV <b>{c.arv ? X.dspMoney(c.arv) : '—'}</b></span><span>Repairs <b>{c.repairs ? X.dspMoney(c.repairs) : '—'}</b></span>
        <span>Buyer closing <b>{usDate(d.closing_date_buyer || d.closing_date)}</b></span></div>
      {st === 'problem'
        ? <div className="tcb-block title" style={{ fontSize: 12.5, padding: '7px 10px' }}>🚧 {d.dispo_problem} <button className="btn btn-secondary btn-xs" style={{ marginLeft: 6 }} onClick={() => move(d.id, base === 'ctc' ? 'buyer' : base)}>✓ Resolved</button></div>
        : <div style={{ textAlign: 'right' }}><button className="btn btn-secondary btn-xs" onClick={() => move(d.id, 'problem')}>🚧 Report a problem</button></div>}
      <div className="dspd-sec"><div className="dspd-h">Buyer</div>
        <div className="dspd-row"><input className="fi" value={buyer} onChange={e => setBuyer(e.target.value)} placeholder="Buyer name (same as VIP Buyer on the deal)" list="dspd-buyers" />
          <datalist id="dspd-buyers">{buyers.items.map(b => <option key={b.id} value={b.name} />)}</datalist>
          <button className="btn btn-secondary btn-sm" onClick={() => upd(x => ({ ...x, buyer_contract: buyer.trim() }), buyer.trim() ? 'Buyer saved ✓' : 'Buyer cleared')}>Save buyer</button></div>
      </div>
      {ask && <div className="dspd-sec"><div className="dspd-h">Offers <span>{os.count ? `${os.count} · best ${X.dspMoney(os.best)}` : ''}</span></div>
        {(d.offers || []).length ? <table className="dspd-tbl"><tbody>{(d.offers as any[]).map(o => (
          <tr key={o.id}><td><b>{o.buyer || '—'}</b></td><td>{o.amount ? X.dspMoney(o.amount) : '—'}</td><td>{o.date ? usDate(o.date) : ''}</td>
            <td><select className={`fi dspd-st ${o.status}`} value={o.status} onChange={e => offerStatus(o.id, e.target.value)}>{X.OFFER_STATUSES.map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select></td>
            <td><button className="tccl-na" onClick={() => remove('offers', o.id)}>✕</button></td></tr>
        ))}</tbody></table> : <div className="dspd-empty">No offers yet.</div>}
        <div className="dspd-row">
          <input className="fi" placeholder="Buyer" value={offer.buyer} onChange={e => setOffer({ ...offer, buyer: e.target.value })} />
          <input className="fi" placeholder="Amount" inputMode="numeric" value={offer.amount} onChange={e => setOffer({ ...offer, amount: e.target.value })} />
          <input className="fi" type="date" value={offer.date} onChange={e => setOffer({ ...offer, date: e.target.value })} />
          <button className="btn btn-primary btn-sm" onClick={async () => {
            const amount = offer.amount.replace(/[^0-9.]/g, '');
            if (!offer.buyer.trim() && !amount) return say('Enter the buyer and amount');
            const e = await upd((x, at) => X.upsertListItem(x, 'offers', { id: newId(), buyer: offer.buyer.trim(), amount, date: offer.date, status: 'pending' }, at, me.name), 'Offer added ✓');
            if (!e) setOffer({ buyer: '', amount: '', date: ymd(new Date()) });
          }}>+ Offer</button></div>
      </div>}
      <div className="dspd-sec"><div className="dspd-h">Showings</div>
        {(d.showings || []).length ? <table className="dspd-tbl"><tbody>{(d.showings as any[]).slice().sort((a, b) => String(a.when).localeCompare(String(b.when))).map(s => {
          const w = new Date(s.when);
          return <tr key={s.id}><td>{isNaN(+w) ? s.when : w.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td><td><b>{s.buyer || '—'}</b></td>
            <td><Feedback v={s.feedback || ''} onSave={v => upd((x, at) => X.upsertListItem(x, 'showings', { id: s.id, feedback: v.trim() }, at), 'Feedback saved ✓')} /></td>
            <td><button className="tccl-na" onClick={() => remove('showings', s.id)}>✕</button></td></tr>;
        })}</tbody></table> : <div className="dspd-empty">No showings yet.</div>}
        <div className="dspd-row">
          <input className="fi" type="datetime-local" value={show.when} onChange={e => setShow({ ...show, when: e.target.value })} />
          <input className="fi" placeholder="Buyer" value={show.buyer} onChange={e => setShow({ ...show, buyer: e.target.value })} />
          <button className="btn btn-primary btn-sm" onClick={async () => {
            if (!show.when) return say('Pick the showing date and time');
            const e = await upd((x, at) => X.upsertListItem(x, 'showings', { id: newId(), when: show.when, buyer: show.buyer.trim(), feedback: '' }, at, me.name), 'Showing added ✓');
            if (!e) setShow({ when: '', buyer: '' });
          }}>+ Showing</button></div>
      </div>
      <div className="dspd-sec"><div className="dspd-h">Buyer follow-ups <span>(hit list)</span></div>
        {(d.hit_list || []).length ? (d.hit_list as any[]).map(h => (
          <div key={h.id} className={`dspd-fu ${h.status === 'resolved' ? 'done' : ''}`} onClick={() => onHit(d.id, h.id)}><span className={`dsp-hs-${h.status || 'open'}`}>●</span> <b>{h.buyer || 'Buyer'}</b>: {h.issue || ''} <span style={{ color: 'var(--text-muted)' }}>{h.date ? usDate(h.date) : ''}</span></div>
        )) : <div className="dspd-empty">No follow-ups yet.</div>}
        <button className="btn btn-secondary btn-sm" style={{ marginTop: 6 }} onClick={() => onHit(d.id, null)}>+ Follow-up</button>
      </div>
      <div className="dspd-sec"><div className="dspd-h">Links &amp; documents</div>
        <div className="dspd-row"><input className="fi" value={mkt} onChange={e => setMkt(e.target.value)} placeholder="Main marketing link (InvestorLift, MLS, FB post…)" />
          <button className="btn btn-secondary btn-sm" onClick={() => upd(x => ({ ...x, mkt_link: mkt.trim() }), 'Link saved ✓')}>Save</button></div>
        {(d.dispo_links || []).map((l: any) => (
          <div key={l.id} className="dspd-link">{safeUrl(l.url) ? <a href={safeUrl(l.url)} target="_blank" rel="noopener noreferrer">🔗 {l.label || l.url}</a> : <span>🔗 {l.label || l.url}</span>}<button className="tccl-na" onClick={() => remove('dispo_links', l.id)}>✕</button></div>
        ))}
        {d.google_drive && safeUrl(d.google_drive) && <div className="dspd-link"><a href={safeUrl(d.google_drive)} target="_blank" rel="noopener noreferrer">📁 Google Drive folder</a></div>}
        <div className="dspd-row">
          <input className="fi" placeholder="Label (e.g. Affiliate link, Inspection report)" value={link.label} onChange={e => setLink({ ...link, label: e.target.value })} />
          <input className="fi" placeholder="https://…" value={link.url} onChange={e => setLink({ ...link, url: e.target.value })} />
          <button className="btn btn-primary btn-sm" onClick={async () => {
            if (!/^https?:\/\//i.test(link.url.trim())) return say('Enter a link starting with https://');
            const e = await upd((x, at) => X.upsertListItem(x, 'dispo_links', { id: newId(), label: link.label.trim(), url: link.url.trim() }, at, me.name), 'Link added ✓');
            if (!e) setLink({ label: '', url: '' });
          }}>+ Link</button></div>
      </div>
      <div className="dspd-sec"><div className="dspd-h">Dispo checklist <span>{sum.byOwner.DISPO.done}/{sum.byOwner.DISPO.total}</span></div>
        <div className="tccl-full"><ChecklistBody d={d} by={me.name} update={update} say={say} owners={['DISPO']} /></div>
      </div>
    </LgModal>
  );
}
function Feedback({ v, onSave }: { v: string; onSave: (v: string) => void }) {
  const [t, setT] = useState(v);
  useEffect(() => { setT(v); }, [v]);
  return <input className="fi" value={t} placeholder="Feedback" onChange={e => setT(e.target.value)} onBlur={() => { if (t.trim() !== v) onSave(t); }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

// ── Marketing sheets ──
function MarketingModal({ d, money, onClose, say }: { d: D; money: boolean; onClose: () => void; say: Say }) {
  const [tab, setTab] = useState('full');
  const [text, setText] = useState(() => X.dspBuildMk(d, 'full', money));
  const [flash, setFlash] = useState(false);
  const pick = (t: string) => { setTab(t); setText(X.dspBuildMk(d, t, money)); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  async function copy() {
    try { await navigator.clipboard.writeText(text); } catch { say('Could not copy — select the text and copy it'); return; }
    setFlash(true); setTimeout(() => setFlash(false), 1600); say('Copied — paste it anywhere');
  }
  function download() {
    const name = String(d.address || 'deal').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = `${name}-${tab}.txt`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }
  return (
    <div className="lg">
      <div className="overlay open" onClick={onClose} />
      <div style={{ display: 'flex', position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: 940, maxWidth: '96vw', maxHeight: '92vh', background: 'var(--card)', borderRadius: 14, zIndex: 600, boxShadow: '0 20px 60px rgba(0,0,0,.3)', overflow: 'hidden', flexDirection: 'column' }} role="dialog" aria-modal="true">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '13px 18px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ fontSize: 15, fontWeight: 800 }}>Dispo Marketing Sheet</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{d.address || ''}</div>
          <button className="panel-close" style={{ marginLeft: 'auto' }} onClick={onClose}>✕</button>
        </div>
        <div className="dsp-mk-wrap" style={{ overflow: 'auto' }}>
          <div className="dsp-mk-tabs">{X.DSP_MK_TABS.map(t => <button key={t.id} className={`dsp-mk-tab ${t.id === tab ? 'on' : ''}`} onClick={() => pick(t.id)}>{t.name}<span className="d">{t.desc}</span></button>)}</div>
          <div className="dsp-mk-pane">
            <textarea className="dsp-mk-out" spellCheck={false} value={text} onChange={e => setText(e.target.value)} />
            <div className="dsp-mk-acts">
              <button className="btn btn-primary" onClick={copy}>📋 Copy to clipboard</button>
              <button className="btn btn-secondary" onClick={download}>⬇ Save as .txt</button>
              <span className={`dsp-flash${flash ? ' show' : ''}`}>Copied!</span>
              <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>Edit the text before copying if you want.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
