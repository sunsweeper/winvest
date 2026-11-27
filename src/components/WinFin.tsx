'use client';
// WinFin — loan portfolio (admins only). Same layout as the old app: period + tiles, then the loan board
// (Lead → Docs & Underwriting → Approved → Funded → Paid Off, plus Issue / Blocked) or a table, and the loan panel.
// Board moves, documents, expenses and calls save at once; the panel's fields save with 💾 Save Loan.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useState } from 'react';
import { useCollection } from '@/lib/useCollection';
import { usDate, daysBetween, ymd, agoText, type Deal } from '@/lib/dealModel';
import { CONTACT_KINDS, withContact } from '@/lib/tc';
import * as W from '@/lib/winfin';
import { ContactModal, useAsk, trunc } from './DealTools';
import { useConfirm } from './TeamKpi';
import { safeUrl } from './ui';
import type { DealRow, Me } from './TrackerApp';

type Loan = W.Loan;
type Say = (m: string) => void;
type UpdateLoan = (id: string, fn: (l: Loan, now: string) => Loan, okMsg?: string, fields?: string[]) => Promise<Loan | null>;
const fmtD = (n: number) => (n ? '$' + Math.round(n).toLocaleString() : '$0');
const VIEW_KEY = 'win_wf_view';
const newLoanId = () => 'wf-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);

function StageBadge({ s }: { s?: string }) {
  const map: Record<string, [string, string]> = { New: ['#e0f2fe', '#0369a1'], Processing: ['#fef3c7', '#b45309'], Appraisal: ['#ede9fe', '#7c3aed'], Approved: ['#dcfce7', '#16a34a'],
    Closing: ['#fef9c3', '#a16207'], Funded: ['#d1fae5', '#065f46'], Closed: ['#bbf7d0', '#166534'], Dead: ['#fee2e2', '#991b1b'] };
  const c = map[s || ''] || ['var(--border)', 'var(--text-muted)'];
  return <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: c[0], color: c[1] }}>{s || '—'}</span>;
}
const TypeBadge = ({ t }: { t?: string }) => (t ? <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#e0f2fe', color: '#0369a1' }}>{t}</span>
  : <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>—</span>);
function LoanActivity({ l }: { l: Loan }) {
  const a = W.loanActivityAge(l, new Date());
  const col = a.level === 'stale' ? 'var(--red)' : a.level === 'warn' ? 'var(--amber)' : 'inherit';
  if (!a.last) return <span style={{ color: a.level === 'ok' || a.level === 'none' ? 'var(--text-muted)' : col, fontWeight: a.level === 'ok' ? 400 : 700 }}>None logged{a.days ? ' · ' + a.days + 'd' : ''}</span>;
  return <span style={{ fontWeight: 700, color: col }} title={new Date(a.last.at).toLocaleString()}>{a.last.text} · {agoText(a.days)}</span>;
}

export default function WinFin({ rows, me, say }: { rows: DealRow[]; me: Me; say: Say }) {
  const col = useCollection<Loan>('winfin');
  const loans = col.items;
  const deals = useMemo(() => rows.map(r => r.data), [rows]);
  const [period, setPeriod] = useState('all');
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [typeF, setTypeF] = useState('');
  const [stageF, setStageF] = useState('all');
  const [attnF, setAttnF] = useState('');
  const [view, setViewState] = useState<'board' | 'table'>('board');
  useEffect(() => { try { const v = localStorage.getItem(VIEW_KEY); if (v === 'table') setViewState('table'); } catch { /* private mode */ } }, []);
  const setView = (v: 'board' | 'table') => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  const [panel, setPanelId] = useState<string | null | undefined>(undefined); // undefined = closed, null = new loan
  const [panelKey, setPanelKey] = useState(0);
  const setPanel = (id: string | null | undefined) => { setPanelId(id); setPanelKey(k => k + 1); };
  const [contactFor, setContactFor] = useState<string | null>(null);
  const [ask, askNode] = useAsk();
  const [panelSync, setPanelSync] = useState<{ id: string; loan: Loan; fields: string[]; n: number } | null>(null);

  const range = W.winfinPeriodRange(period, new Date(), from, to);
  const S = W.winfinStats(loans, range, new Date());

  /** Save one loan now (board moves, documents, expenses, calls) from its newest version */
  const updateLoan: UpdateLoan = async (id, fn, okMsg, fields = []) => {
    const cur = col.items.find(x => x.id === id); if (!cur) { say('That loan no longer exists'); return null; }
    const now = new Date().toISOString();
    const next = { ...fn(cur, now), updated_at: now };
    const e = await col.save(next as unknown as Loan); if (e) { say(e); return null; }
    if (okMsg) say(okMsg);
    setPanelSync(s => ({ id, loan: next, fields, n: (s?.n || 0) + 1 }));
    return next;
  };
  async function move(id: string, toCol: string) {
    const l = loans.find(x => x.id === id); if (!l) return;
    const chk = W.wfMoveCheck(l, toCol);
    if (chk.from === toCol) return;
    let reason = '', issue = '';
    if (chk.needsIssue) {
      const r = await ask({ title: 'Move to Issue / Blocked?', address: l.address, label: 'What is the issue? (shows in red on the card and is saved in the loan notes — the loan keeps its stage)',
        placeholder: 'e.g. Insurance binder expired — waiting on new policy', ok: 'Flag the issue', required: 'Describe the issue first' });
      if (r === null) return; issue = r;
    }
    if (chk.needsReason) {
      const r = await ask({ title: `Move to ${W.wfName(toCol)}?`, address: l.address, label: 'Reason for moving anyway (saved in the loan history)',
        placeholder: 'e.g. Lender already has the documents — uploading tomorrow', ok: 'Move anyway', required: 'Add a short reason to move with items missing',
        missing: chk.missing.map(m => ({ t: m.t, owner: m.owner })) });
      if (r === null) return; reason = r;
    }
    await updateLoan(id, (x, now) => W.applyWfMove(x, toCol, { at: now, by: me.name, reason, issue, missing: chk.missing }),
      toCol === 'issue' ? 'Issue flagged ✓' : `Moved to ${W.wfName(toCol)}${reason ? ' — reason logged' : ''} ✓`, ['stage', 'wf_issue', 'funded_date', 'payoff_date', 'notes']);
  }

  const live = loans.filter(l => W.wfBaseColumn(l) !== 'dead');
  const attn = W.wfAttention(live, new Date());
  const ql = q.toLowerCase();
  const contactLoan = contactFor ? loans.find(l => l.id === contactFor) : null;

  return (
    <div className="lg lg-page">
      <div className="page">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 900 }}>🏦 WinFin — Loan Portfolio</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Financing &amp; lending division — separate from Winvestment wholesale</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
            <select className="filter-select" value={period} onChange={e => setPeriod(e.target.value)} style={{ fontWeight: 700 }}>
              <option value="all">All Time</option><option value="month">This Month</option><option value="lastmonth">Last Month</option>
              <option value="quarter">This Quarter</option><option value="ytd">YTD</option><option value="custom">Custom Range</option>
            </select>
            {period === 'custom' && <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="date" className="fi" value={from} onChange={e => setFrom(e.target.value)} style={{ width: 130, padding: '6px 10px' }} />
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>to</span>
              <input type="date" className="fi" value={to} onChange={e => setTo(e.target.value)} style={{ width: 130, padding: '6px 10px' }} />
            </div>}
            <input className="search-input" placeholder="🔍 Search loans…" value={q} onChange={e => setQ(e.target.value)} style={{ minWidth: 160 }} />
            <button className="btn btn-primary" onClick={() => setPanel(null)}>+ New Loan</button>
          </div>
        </div>
        {col.error && <div className="err">{col.error}</div>}
        <div className="tiles" style={{ marginBottom: 20, gridTemplateColumns: 'repeat(auto-fill,minmax(160px,1fr))' }}>
          <div className="tile ta"><div className="tile-icon ia">📋</div><div className="tile-label">Active Loans</div><div className="tile-value">{S.active.length}</div><div className="tile-sub">In pipeline</div></div>
          <div className="tile tn"><div className="tile-icon in">💵</div><div className="tile-label">Loan Volume</div><div className="tile-value">{fmtD(S.totalVol)}</div><div className="tile-sub">Active loans total</div></div>
          <div className="tile tn"><div className="tile-icon in">📅</div><div className="tile-label">Upcoming Closings</div><div className="tile-value">{S.upcoming}</div><div className="tile-sub">Next 30 days</div></div>
          <div className="tile td"><div className="tile-icon id">💸</div><div className="tile-label">WinFin Expenses</div><div className="tile-value">{fmtD(S.totalExp)}</div><div className="tile-sub">All loans</div></div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
          <p className="sec-label" style={{ margin: 0 }}>📋 Loan Pipeline</p>
          <div className="tc-view-toggle">
            <button className={view === 'board' ? 'active' : ''} onClick={() => setView('board')}>▦ Board</button>
            <button className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>☰ Table</button>
          </div>
          {view === 'table' && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginLeft: 4 }}>
            {['All', 'New', 'Processing', 'Appraisal', 'Approved', 'Closing', 'Funded', 'Closed', 'Dead'].map(s => {
              const v = s === 'All' ? 'all' : s, on = stageF === v;
              return <button key={s} onClick={() => setStageF(v)} style={{ padding: '4px 12px', borderRadius: 20, border: `1.5px solid ${on ? 'var(--navy)' : 'var(--border)'}`, fontSize: 11, fontWeight: 700,
                background: on ? 'var(--navy)' : 'var(--card)', color: on ? '#fff' : 'var(--text-muted)', cursor: 'pointer', fontFamily: 'inherit' }}>{s}</button>;
            })}
          </div>}
          <select className="filter-select" value={typeF} onChange={e => setTypeF(e.target.value)} style={{ marginLeft: 'auto' }}>
            <option value="">All Types</option>{W.LOAN_TYPES.map(t => <option key={t}>{t}</option>)}
          </select>
        </div>
        {!col.loaded ? <div className="empty-state" style={{ padding: 16 }}>Loading…</div> : view === 'board' ? (
          <Board loans={loans} live={live} attn={attn} attnF={attnF} setAttnF={setAttnF} typeF={typeF} ql={ql} deals={deals}
            onOpen={id => setPanel(id)} move={move} onContact={setContactFor} />
        ) : (
          <LoanTable loans={loans} stageF={stageF} typeF={typeF} ql={ql} onOpen={id => setPanel(id)} />
        )}
      </div>
      {panel !== undefined && (
        <LoanPanel key={panelKey} id={panel} loans={loans} deals={deals} me={me} col={col} updateLoan={updateLoan} move={move} sync={panelSync}
          onContact={setContactFor} onClose={() => setPanel(undefined)} onSaved={id => setPanelId(id)} say={say} />
      )}
      {contactLoan && (
        <ContactModal address={contactLoan.address} onClose={() => setContactFor(null)}
          onSave={async (kind, note) => { const r = await updateLoan(contactLoan.id, (x, now) => withContact(x, kind, note, now, me.name) as Loan, 'Logged ✓'); if (r) setContactFor(null); }} />
      )}
      {askNode}
    </div>
  );
}

function Board({ loans, live, attn, attnF, setAttnF, typeF, ql, deals, onOpen, move, onContact }: {
  loans: Loan[]; live: Loan[]; attn: Record<string, string[]>; attnF: string; setAttnF: (k: string) => void; typeF: string; ql: string; deals: Deal[];
  onOpen: (id: string) => void; move: (id: string, to: string) => void; onContact: (id: string) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const counts = W.WF_PIPE.map(p => ({ p, n: live.filter(l => W.wfColumnOf(l) === p.val).length }));
  const match = (l: Loan) => (!typeF || l.loan_type === typeF) && (!ql || [l.address, l.borrower_first, l.borrower_last, l.borrower_company, l.coborrower_first, l.coborrower_last, l.loan_type, l.stage].join(' ').toLowerCase().includes(ql));
  let shown = live.filter(match);
  if (attnF && attn[attnF]) { const ids = new Set(attn[attnF]); shown = shown.filter(l => ids.has(l.id)); }
  const dead = loans.filter(l => W.wfBaseColumn(l) === 'dead').filter(match);
  return (
    <>
      <div className="tc-attn">
        <div className="tc-attn-title">Needs attention{attnF && <> <button className="btn btn-secondary btn-xs" onClick={() => setAttnF('')}>Show all loans</button></>}</div>
        <div className="tc-attn-chips">
          {W.WF_ATTN.map(a => {
            const n = attn[a.k].length;
            return <button key={a.k} className={`tc-attn-chip${attnF === a.k ? ' on' : ''}${n ? '' : ' zero'}`} onClick={() => setAttnF(attnF === a.k ? '' : a.k)}>
              <span className="n" style={{ color: n ? a.col : 'var(--text-muted)' }}>{n}</span><span>{a.icon} {a.label}</span></button>;
          })}
        </div>
        <div className="tc-pipe-bar">{counts.filter(c => c.n).map(c => <span key={c.p.val} style={{ flex: c.n, background: c.p.color }} title={`${c.p.name}: ${c.n}`} />)}</div>
        <div className="tc-pipe-legend">{counts.map(c => <span key={c.p.val}><i style={{ background: c.p.color }} />{c.p.name} <b>{c.n}</b></span>)}</div>
      </div>
      <div className="tcb wfb">
        {W.WF_PIPE.map(p => {
          const cards = shown.filter(l => W.wfColumnOf(l) === p.val).sort((a, b) => p.val === 'paidoff'
            ? String(b.payoff_date || b.updated_at || '').localeCompare(String(a.payoff_date || a.updated_at || ''))
            : String(a.contract_close_date || '9999').localeCompare(String(b.contract_close_date || '9999')));
          return (
            <div key={p.val} className={`tcb-col${over === p.val ? ' over' : ''}`}
              onDragOver={e => { e.preventDefault(); if (over !== p.val) setOver(p.val); }}
              onDragLeave={() => setOver(o => (o === p.val ? null : o))}
              onDrop={e => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); if (id) move(id, p.val); }}>
              <div className="tcb-head" style={{ borderTopColor: p.color }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="tcb-name">{p.name}</span><span className="tcb-n">{cards.length}</span></div>
                <div className="tcb-hint">{p.hint}</div>
              </div>
              <div className="tcb-cards">
                {cards.map(l => <LoanCard key={l.id} l={l} deals={deals} dragging={drag === l.id} onDrag={setDrag} onOpen={onOpen} move={move} onContact={onContact} />)}
                <div className="tcb-empty">{cards.length ? 'Drop here' : 'Drop loans here'}</div>
              </div>
            </div>
          );
        })}
      </div>
      <details className="tcb-closed">
        <summary>✖ Dead / cancelled <b>{dead.length}</b> <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>· set from the loan&apos;s stage dropdown</span></summary>
        {dead.length ? <div className="tcb-closed-list">{dead.map(l => (
          <div key={l.id} className="tcb-closed-row" onClick={() => onOpen(l.id)}><span style={{ fontWeight: 700 }}>{l.address || ''}</span><span>{W.wfBorrower(l)}</span>
            <span style={{ color: 'var(--text-muted)' }}>{l.loan_amount ? fmtD(W.money(l.loan_amount)) : ''}</span></div>
        ))}</div> : <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 2px' }}>None.</div>}
      </details>
    </>
  );
}

function LoanCard({ l, deals, dragging, onDrag, onOpen, move, onContact }: {
  l: Loan; deals: Deal[]; dragging: boolean; onDrag: (id: string | null) => void; onOpen: (id: string) => void; move: (id: string, to: string) => void; onContact: (id: string) => void;
}) {
  const s = W.loanSummary(l, new Date());
  const colv = s.column, base = W.wfBaseColumn(l);
  const exp = W.loanExpenses(l), profit = W.loanRowProfit(l), realized = base === 'paidoff';
  const co = [l.coborrower_first, l.coborrower_last].filter(Boolean).join(' ');
  const deal = l.deal_id ? deals.find(d => d.id === l.deal_id) : null;
  const last = (l.wf_history || []).slice(-1)[0];
  const forced = last && last.reason && last.to === colv ? last : null;
  const cd = l.contract_close_date ? daysBetween(ymd(new Date()), l.contract_close_date) : null;
  const dates = [l.funded_date ? 'Funded ' + usDate(l.funded_date) : '', l.payoff_date ? (realized ? 'Paid off ' : 'Payoff ') + usDate(l.payoff_date) : '',
    !l.funded_date && l.contract_close_date ? 'Close ' + usDate(l.contract_close_date) + (cd !== null && cd >= 0 ? ` (${cd}d)` : '') : ''].filter(Boolean).join(' · ');
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className={`tcb-card${colv === 'issue' ? ' issue' : ''}${dragging ? ' dragging' : ''}`} draggable
      onDragStart={e => { onDrag(l.id); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', l.id); } catch { /* old browsers */ } }}
      onDragEnd={() => onDrag(null)} onClick={() => onOpen(l.id)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' }}>
        <div className="tcb-addr">{W.wfBorrower(l) || 'No borrower'}{co && <div style={{ fontWeight: 600, fontSize: 11, color: 'var(--text-muted)' }}>+ {co}</div>}</div><TypeBadge t={l.loan_type} />
      </div>
      <div className="tcb-meta">{l.address || 'No address'}</div>
      {colv === 'issue' && <><div className="tcb-block title" title={l.wf_issue}>⚠ {trunc(String(l.wf_issue), 95)}</div><div className="tcb-meta">Stage stays: {l.stage || 'New'}</div></>}
      {forced && <div className="tcb-forced" title={forced.reason}>⚠ Moved here with {(forced.missing || []).length} document(s) missing</div>}
      <div className="dspc-rows">
        <div><span className="lbl">Loan</span><b>{l.loan_amount ? fmtD(W.money(l.loan_amount)) : '—'}</b></div>
        <div><span className="lbl">{realized ? 'Realized' : 'Projected'}</span>{profit ? <b style={{ color: 'var(--green)' }}>{fmtD(profit)}</b> : '—'}{exp ? <span style={{ color: 'var(--red)' }}> · exp {fmtD(exp)}</span> : null}</div>
        {dates && <div><span className="lbl">Dates</span>{dates}</div>}
        {deal && <div><span className="lbl">Deal</span>🔗 {trunc(String(deal.address || ''), 30)} <span style={{ color: 'var(--text-muted)' }}>{deal.stage || ''}</span></div>}
      </div>
      {s.next && colv !== 'issue' && (s.missingNext.length
        ? <div className="tcb-miss-box"><b>{s.missingNext.length} missing</b> for {W.wfName(s.next)}: {s.missingNext.slice(0, 3).map(m => m.t).join(' · ')}{s.missingNext.length > 3 ? ' …' : ''}</div>
        : <div className="tcb-buyer">✓ Ready for {W.wfName(s.next)}</div>)}
      <div className="tcb-owners">
        <span className={`tcb-own${s.done === s.total && s.total ? ' full' : ''}`}>Docs {s.done}/{s.total}</span>
        {l.google_drive && safeUrl(l.google_drive) && <a className="tcb-own" href={safeUrl(l.google_drive)} target="_blank" rel="noopener noreferrer" onClick={stop}>📁 Drive</a>}
        {l.mortgage_portal && safeUrl(l.mortgage_portal) && <a className="tcb-own" href={safeUrl(l.mortgage_portal)} target="_blank" rel="noopener noreferrer" onClick={stop}>🏦 Portal</a>}
      </div>
      <div className="tcb-lastline"><span className="lbl">Last activity</span><LoanActivity l={l} /></div>
      <div className="tcb-foot" onClick={stop}>
        <span style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 'auto' }}>
          <button className="btn btn-secondary btn-xs" title="Log call / contact" onClick={() => onContact(l.id)}>📞</button>
          <select className="tcb-move" title="Move to…" value={colv} onChange={e => move(l.id, e.target.value)}>
            {W.WF_PIPE.map(p => <option key={p.val} value={p.val}>{p.name}</option>)}
          </select>
        </span>
      </div>
    </div>
  );
}

function LoanTable({ loans, stageF, typeF, ql, onOpen }: { loans: Loan[]; stageF: string; typeF: string; ql: string; onOpen: (id: string) => void }) {
  let list = loans;
  if (stageF !== 'all') list = list.filter(l => l.stage === stageF);
  if (typeF) list = list.filter(l => l.loan_type === typeF);
  if (ql) list = list.filter(l => [l.address, l.borrower_first, l.borrower_last, l.seller_name, l.loan_type, l.stage].join(' ').toLowerCase().includes(ql));
  list = [...list].sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
  if (!list.length) return <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, background: 'var(--card)', borderRadius: 12, border: '1px solid var(--border)' }}>No loans found. Click <strong>+ New Loan</strong> to get started.</div>;
  const th = (t: string, right?: boolean) => <th style={{ padding: '10px 12px', textAlign: right ? 'right' : 'left', fontSize: 11, color: 'var(--text-muted)', fontWeight: 700, whiteSpace: 'nowrap' }}>{t}</th>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead><tr style={{ borderBottom: '2px solid var(--border)' }}>{th('Address')}{th('Stage')}{th('Type')}{th('Borrower')}{th('Loan Amt', true)}{th('Profit', true)}{th('Expenses', true)}{th('Close Date')}</tr></thead>
        <tbody>{list.map(l => {
          const exp = W.loanExpenses(l), profit = W.loanRowProfit(l);
          const cd = l.contract_close_date || '';
          let days: React.ReactNode = <span style={{ color: 'var(--text-muted)' }}>—</span>;
          if (cd && W.WF_ACTIVE_STAGES.includes(l.stage)) {
            const diff = Math.round((new Date(cd + 'T12:00:00').getTime() - Date.now()) / 86400000);
            if (diff > 0) days = <span style={{ fontWeight: 700, color: diff <= 7 ? 'var(--red)' : diff <= 14 ? 'var(--amber)' : 'var(--green)' }}>{usDate(cd)} <span style={{ fontSize: 10 }}>({diff}d)</span></span>;
            else if (diff === 0) days = <span style={{ fontWeight: 700, color: 'var(--red)' }}>Today</span>;
            else days = <span style={{ color: 'var(--red)' }}>{usDate(cd)} <span style={{ fontSize: 10 }}>Overdue</span></span>;
          } else if (cd) days = <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{usDate(cd)}</span>;
          return (
            <tr key={l.id} className="wf-row" onClick={() => onOpen(l.id)} style={{ cursor: 'pointer', borderBottom: '1px solid var(--border)' }}>
              <td style={{ padding: 12, fontWeight: 700 }}>{l.address || '—'}</td><td style={{ padding: 12 }}><StageBadge s={l.stage} /></td><td style={{ padding: 12 }}><TypeBadge t={l.loan_type} /></td>
              <td style={{ padding: 12, color: 'var(--navy)', fontWeight: 700 }}>{[l.borrower_first, l.borrower_last].filter(Boolean).join(' ') || '—'}</td>
              <td style={{ padding: 12, textAlign: 'right', fontWeight: 700 }}>{l.loan_amount ? fmtD(W.money(l.loan_amount)) : '—'}</td>
              <td style={{ padding: 12, textAlign: 'right' }}>{profit ? <span style={{ color: 'var(--green)', fontWeight: 800 }}>{fmtD(profit)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
              <td style={{ padding: 12, textAlign: 'right' }}>{exp ? <span style={{ color: 'var(--red)' }}>{fmtD(exp)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
              <td style={{ padding: 12 }}>{days}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

// ── Loan panel ──
const fmtNum = (v: string) => { const raw = v.replace(/[^0-9.]/g, ''); const parts = raw.split('.'); parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); return parts.length > 1 ? parts[0] + '.' + parts[1] : parts[0]; };
const fmtPhone = (v: string) => { const d = v.replace(/\D/g, '').slice(0, 10); if (!d) return ''; if (d.length <= 3) return '(' + d; if (d.length <= 6) return '(' + d.slice(0, 3) + ') ' + d.slice(3); return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6); };
function formOf(l: Loan | null): Record<string, string> {
  const f: Record<string, string> = { stage: l?.stage || 'New', google_drive: String(l?.google_drive || ''), mortgage_portal: String(l?.mortgage_portal || '') };
  W.WINFIN_FIELDS.forEach(k => {
    const v = l && l[k] != null ? l[k] : '';
    if (W.WF_NUM_FIELDS.has(k)) { const n = parseFloat(String(v).replace(/,/g, '')); f[k] = !isNaN(n) && v !== '' ? n.toLocaleString('en-US') : ''; } else f[k] = String(v);
  });
  return f;
}
/** What the form saves: numbers without commas, links trimmed */
const valuesOf = (f: Record<string, string>) => {
  const o: Record<string, string> = { ...f };
  W.WF_NUM_FIELDS.forEach(k => { o[k] = (f[k] || '').replace(/,/g, ''); });
  o.google_drive = (f.google_drive || '').trim(); o.mortgage_portal = (f.mortgage_portal || '').trim();
  return o;
};
const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim();

function LoanPanel({ id, loans, deals, me, col, updateLoan, move, sync, onContact, onClose, onSaved, say }: {
  id: string | null; loans: Loan[]; deals: Deal[]; me: Me; col: ReturnType<typeof useCollection<Loan>>; updateLoan: UpdateLoan; move: (id: string, to: string) => void;
  sync: { id: string; loan: Loan; fields: string[]; n: number } | null; onContact: (id: string) => void; onClose: () => void; onSaved: (id: string) => void; say: Say;
}) {
  const loan = id ? loans.find(l => l.id === id) || null : null;
  const [opened, setOpened] = useState<{ form: Record<string, string>; loan: Loan | null }>(() => ({ form: valuesOf(formOf(loan)), loan }));
  const [f, setF] = useState<Record<string, string>>(() => formOf(loan));
  const [quick, setQuick] = useState('');
  const [expAmt, setExpAmt] = useState(''), [expDesc, setExpDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirm, confirmNode] = useConfirm();
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(t); }, []);
  // A board move / document change saved while the panel is open: update fields the user hasn't touched
  const [seen, setSeen] = useState(sync?.n || 0);
  useEffect(() => {
    if (!sync || sync.n === seen || sync.id !== id) return;
    setSeen(sync.n);
    if (!sync.fields.length) return;
    const fresh = formOf(sync.loan);
    setF(cur => { const next = { ...cur }; sync.fields.forEach(k => { if (k in next && same(valuesOf(cur)[k], opened.form[k])) next[k] = fresh[k]; }); return next; });
    setOpened(o => { const form = { ...o.form }; sync.fields.forEach(k => { if (k in form) form[k] = valuesOf(fresh)[k]; }); return { form, loan: o.loan ? { ...o.loan, ...Object.fromEntries(sync.fields.map(k => [k, sync.loan[k]])) } : o.loan }; });
  }, [sync, seen, id, opened.form]);

  const set = (k: string, fmt?: (v: string) => string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: fmt ? fmt(e.target.value) : e.target.value });
  const inp = (k: string, label: string, o: { ph?: string; type?: string; phone?: boolean; money?: boolean } = {}) => (
    <div className="field-group"><label>{label}</label>
      <input className={`fi${o.money ? ' fi-money' : ''}`} type={o.type || 'text'} placeholder={o.ph} inputMode={o.phone ? 'tel' : o.money ? 'numeric' : undefined}
        value={f[k] || ''} onChange={set(k, o.phone ? fmtPhone : o.money ? fmtNum : undefined)} /></div>
  );
  const close = () => { setShown(false); setTimeout(onClose, 250); };

  async function save() {
    if (saving) return;
    if (!f.address.trim()) return say('Please enter a property address');
    const now = new Date().toISOString();
    const mine = valuesOf(f);
    let entry: Loan, toast = 'Loan saved ✓';
    if (loan && opened.loan) {
      const latest = col.items.find(l => l.id === loan.id);
      if (!latest) {
        if (!(await confirm({ title: 'Loan was deleted', ok: 'Save as a new loan', body: 'This loan was deleted while you were editing.\n\nSave your version as a new loan, or cancel to discard your changes.' }))) return;
        entry = { ...opened.loan, ...mine, id: newLoanId(), updated_at: now } as Loan;
      } else {
        const merged: Loan = { ...latest }, conflicts: string[] = [], remote: string[] = [];
        W.WF_EDIT_FIELDS.forEach(k => {
          const userChanged = !same(mine[k], opened.form[k]), remoteChanged = !same(latest[k], opened.loan![k]);
          if (remoteChanged) remote.push(k);
          if (!userChanged) return;
          if (remoteChanged && !same(mine[k], latest[k])) conflicts.push(k);
          merged[k] = mine[k];
        });
        if (conflicts.length && !(await confirm({ title: '⚠️ Changed by someone else', ok: 'Overwrite with mine',
          body: `Someone else changed this loan while you were editing. You both changed: ${conflicts.join(', ').replace(/_/g, ' ')}.\n\nYour other changes, and theirs to other fields, are kept either way.` }))) return;
        entry = { ...merged, updated_at: now };
        const kept = remote.filter(k => !conflicts.includes(k));
        if (kept.length) toast = 'Loan saved ✓ — also kept changes from someone else: ' + kept.join(', ').replace(/_/g, ' ');
      }
    } else {
      entry = { ...mine, id: newLoanId(), created_at: now, updated_at: now, expenses: [] } as unknown as Loan;
    }
    setSaving(true);
    const e = await col.save(entry);
    setSaving(false);
    if (e) return say(e);
    setOpened({ form: valuesOf(f), loan: entry });
    say(toast);
    if (!loan) onSaved(entry.id);
  }
  async function del() {
    if (!loan) return;
    if (!(await confirm({ title: 'Delete this loan?', ok: '🗑 Delete', danger: true, body: 'This cannot be undone.' }))) return;
    const e = await col.remove(loan.id); if (e) return say(e);
    onClose(); say('Deleted');
  }
  function addQuick() {
    const txt = quick.trim(); if (!txt) return;
    const ts = new Date().toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: '2-digit' });
    const ex = (f.notes || '').trim();
    setF({ ...f, notes: (ex ? ex + '\n' : '') + ts + ' — ' + txt }); setQuick('');
  }
  async function addExpense() {
    if (!loan) return say('Save the loan first before adding expenses');
    const amount = expAmt.replace(/,/g, ''), desc = expDesc.trim();
    if (!amount && !desc) return;
    const r = await updateLoan(loan.id, (l, now) => ({ ...l, expenses: [...(Array.isArray(l.expenses) ? l.expenses : []), { id: Date.now() + '', amount: +amount || 0, description: desc, created_at: now }] }));
    if (r) { setExpAmt(''); setExpDesc(''); }
  }
  const delExpense = (i: number) => loan && updateLoan(loan.id, l => ({ ...l, expenses: (l.expenses || []).filter((_: unknown, j: number) => j !== i) }));
  const toggleDoc = (docId: string, state: 'done' | 'na' | null) => loan && updateLoan(loan.id, (l, now) => W.setLoanDoc(l, docId, state, now, me.name));

  const exps: any[] = Array.isArray(loan?.expenses) ? loan!.expenses : [];
  const expTotal = exps.reduce((s, e) => s + (+e.amount || 0), 0);
  const s = loan ? W.loanSummary(loan, new Date()) : null;
  const dealOpts = deals.filter(d => String(d.address || '').trim()).sort((a, b) => String(a.address).localeCompare(String(b.address)));
  const sug = loan && !f.deal_id ? W.suggestDealForLoan({ ...loan, address: f.address }, deals) : null;
  const history = loan ? [
    ...(loan.wf_history || []).map((h: any, i: number) => ({ t: Date.parse(h.at) || 0, k: 'h' + i, node: <>
      <b>{W.wfName(h.from)} → {W.wfName(h.to)}</b>{h.stage_to && <span style={{ color: 'var(--text-muted)' }}> (stage {h.stage_from || '—'} → {h.stage_to})</span>} <span style={{ color: 'var(--text-muted)' }}>{new Date(h.at).toLocaleString()}{h.by ? ' · ' + h.by : ''}</span>
      {h.issue && <div style={{ marginLeft: 10, color: 'var(--red)' }}>⚠ {h.issue}</div>}
      {h.reason && <div style={{ marginLeft: 10, color: 'var(--amber)' }}>Moved with {(h.missing || []).length} document(s) missing — “{h.reason}”</div>}</> })),
    ...(loan.contact_log || []).map((c: any, i: number) => ({ t: Date.parse(c.at) || 0, k: 'c' + i, node: <>
      📞 <b>{CONTACT_KINDS[c.kind] || 'Contact'}</b>{c.note ? ' — ' + c.note : ''} <span style={{ color: 'var(--text-muted)' }}>{new Date(c.at).toLocaleString()}{c.by ? ' · ' + c.by : ''}</span></> })),
  ].sort((a, b) => b.t - a.t) : [];
  const linkBtn = (url: string, label: string, style: React.CSSProperties) => (safeUrl(url) ? <a href={safeUrl(url)} target="_blank" rel="noopener noreferrer" style={{ padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap', ...style }}>{label}</a> : null);
  const notSaved = <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>Save the loan first.</span>;

  return (
    <div className="lg">
      <div className={`overlay${shown ? ' open' : ''}`} onClick={close} />
      <div className={`deal-panel${shown ? ' open' : ''}`} role="dialog" aria-label={loan ? 'Edit Loan' : 'New Loan'}>
        <div className="panel-topbar">
          <button className="panel-close" onClick={close}>✕</button>
          <span className="panel-title">{loan ? 'Edit Loan' : 'New Loan'}</span>
          {loan && me.role === 'admin' && <button className="btn btn-danger btn-sm" onClick={del}>🗑 Delete</button>}
        </div>
        <div className="panel-status-bar">
          <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)' }}>STAGE:</label>
          <select className="fi" value={f.stage} onChange={set('stage')} style={{ width: 'auto', padding: '5px 10px', fontWeight: 700 }}>
            {W.LOAN_STAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div style={{ padding: '6px 16px', fontSize: 12, borderBottom: '1px solid var(--border)' }}>
          {!loan ? notSaved : <>Board: <b>{W.wfName(W.wfBaseColumn(loan))}</b>
            {loan.wf_issue ? <> <span className="tcb-block title" style={{ display: 'inline-block', margin: '0 0 0 6px' }}>⚠ {loan.wf_issue}</span> <button className="btn btn-secondary btn-xs" onClick={() => move(loan.id, W.wfBaseColumn(loan))}>✓ Resolved</button></>
              : <button className="btn btn-secondary btn-xs" style={{ marginLeft: 6 }} onClick={() => move(loan.id, 'issue')}>⚠ Flag an issue</button>}</>}
        </div>
        <div className="panel-body">
          <div className="panel-section">
            <div className="section-label">Property</div>
            <div className="field-row cols-1">{inp('address', 'Property Address', { ph: '123 Main St, City, TX 75001' })}</div>
            <div className="field-row cols-2">
              <div className="field-group"><label>Loan / Exit Type</label>
                <select className="fi" value={f.loan_type} onChange={set('loan_type')}><option value="">— Select —</option>{W.LOAN_TYPES.map(t => <option key={t}>{t}</option>)}
                  {f.loan_type && !W.LOAN_TYPES.includes(f.loan_type) && <option>{f.loan_type}</option>}</select></div>
              {inp('appraisal_date', 'Appraisal Date', { type: 'date' })}
            </div>
            <div className="field-row cols-2">
              {inp('contract_close_date', 'Contract Close Date', { type: 'date' })}
              <div className="field-group"><label>Google Drive Folder</label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input className="fi" placeholder="https://drive.google.com/…" style={{ flex: 1 }} value={f.google_drive} onChange={set('google_drive')} />
                  {linkBtn(f.google_drive, '📁 Open', { background: 'var(--blue-light)', border: '1px solid #c7d2fe', color: '#1d4ed8' })}
                </div></div>
            </div>
            <div className="field-row cols-1">
              <div className="field-group"><label>Linked deal <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(optional)</span></label>
                <select className="fi" value={f.deal_id} onChange={set('deal_id')}>
                  <option value="">— Not linked —</option>
                  {dealOpts.map(d => <option key={d.id} value={d.id}>{d.address} · {d.stage || ''}</option>)}
                  {f.deal_id && !dealOpts.some(d => d.id === f.deal_id) && <option value={f.deal_id}>(deal not found)</option>}
                </select>
                <div style={{ fontSize: 11, marginTop: 4, color: 'var(--text-muted)' }}>
                  {sug && <>Suggested: <a href="#" onClick={e => { e.preventDefault(); setF({ ...f, deal_id: sug.id }); }}>{sug.address}</a> (same address) — pick it and Save</>}
                </div></div>
            </div>
            <div className="field-row cols-1">
              <div className="field-group"><label>Mortgage Portal</label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input className="fi" placeholder="https://portal.lender.com/…" style={{ flex: 1 }} value={f.mortgage_portal} onChange={set('mortgage_portal')} />
                  {linkBtn(f.mortgage_portal, '🔗 Open', { background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#16a34a' })}
                </div></div>
            </div>
          </div>
          <div className="panel-section">
            <div className="section-label">Borrower</div>
            <div className="field-row cols-2">{inp('borrower_first', 'First Name', { ph: 'John' })}{inp('borrower_last', 'Last Name', { ph: 'Smith' })}</div>
            <div className="field-row cols-2">{inp('borrower_phone', 'Phone', { ph: '(555) 000-0000', phone: true })}{inp('borrower_email', 'Email', { ph: 'borrower@email.com' })}</div>
            <div className="field-row cols-1">{inp('borrower_company', 'Company Name (if applicable)', { ph: 'Smith Investments LLC' })}</div>
          </div>
          <div className="panel-section">
            <div className="section-label">Co-Borrower <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 11 }}>(optional)</span></div>
            <div className="field-row cols-2">{inp('coborrower_first', 'First Name', { ph: 'Jane' })}{inp('coborrower_last', 'Last Name', { ph: 'Smith' })}</div>
            <div className="field-row cols-2">{inp('coborrower_phone', 'Phone', { ph: '(555) 000-0000', phone: true })}{inp('coborrower_email', 'Email', { ph: 'coborrower@email.com' })}</div>
            <div className="field-row cols-1">{inp('coborrower_company', 'Company Name (if applicable)', { ph: 'Smith Investments LLC' })}</div>
          </div>
          <div className="panel-section">
            <div className="section-label">Insurance Agent</div>
            <div className="field-row cols-3">{inp('insurance_name', 'Name', { ph: 'Agent name' })}{inp('insurance_phone', 'Phone', { ph: '(555) 000-0000', phone: true })}{inp('insurance_email', 'Email', { ph: 'agent@insurance.com' })}</div>
          </div>
          <div className="panel-section">
            <div className="section-label">Financials</div>
            <div className="field-row cols-3">{inp('loan_amount', 'Loan Amount ($)', { ph: '0', money: true })}{inp('projected_profit', 'Projected Profit ($)', { ph: '0', money: true })}{inp('actual_profit', 'Actual (Realized) Profit ($)', { ph: '0', money: true })}</div>
            <div className="field-row cols-2">{inp('funded_date', 'Funding date', { type: 'date' })}{inp('payoff_date', 'Payoff date', { type: 'date' })}</div>
          </div>
          <div className="panel-section">
            <div className="section-label">Notes</div>
            <textarea className="fi" style={{ minHeight: 140, width: '100%' }} placeholder="Loan notes, terms, activity log…" value={f.notes} onChange={set('notes')} />
            <div style={{ display: 'flex', gap: 8, marginTop: 7 }}>
              <input className="fi" placeholder="Quick note (Enter to add)" style={{ flex: 1 }} value={quick} onChange={e => setQuick(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addQuick(); }} />
              <button className="btn btn-primary btn-sm" onClick={addQuick}>+ Add</button>
            </div>
          </div>
          <div className="panel-section">
            <div className="section-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><span>💸 Expenses</span><span style={{ fontSize: 11, fontWeight: 700, color: 'var(--navy)' }}>{expTotal ? fmtD(expTotal) : ''}</span></div>
            <div style={{ marginBottom: 8 }}>
              {exps.length ? exps.map((e, i) => (
                <div key={e.id || i} className="exp-item"><span className="exp-amount">{e.amount ? fmtD(+e.amount) : '—'}</span><span className="exp-desc">{e.description || '—'}</span>
                  <button className="exp-del" onClick={() => delExpense(i)} title="Remove">✕</button></div>
              )) : <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '4px 0' }}>No expenses yet.</div>}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input className="fi fi-money" placeholder="Amount ($)" style={{ width: 110 }} inputMode="numeric" value={expAmt} onChange={e => setExpAmt(fmtNum(e.target.value))} onKeyDown={e => { if (e.key === 'Enter') addExpense(); }} />
              <input className="fi" placeholder="What was it for?" style={{ flex: 1, minWidth: 140 }} maxLength={200} value={expDesc} onChange={e => setExpDesc(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addExpense(); }} />
              <button className="btn btn-primary btn-sm" onClick={addExpense}>+ Add</button>
            </div>
          </div>
          <div className="panel-section">
            <div className="section-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><span>📄 Loan documents</span><span style={{ fontSize: 11, fontWeight: 700, color: 'var(--navy)' }}>{s ? `${s.done} / ${s.total} received` : ''}</span></div>
            <div className="tccl-full">
              {!loan || !s ? notSaved : s.docs.map(d => (
                <div key={d.id} className={`tccl-it ${d.state}`}><div className="tccl-row">
                  <label className="tccl-lbl"><input type="checkbox" checked={d.state === 'done'} disabled={d.state === 'na'} onChange={e => toggleDoc(d.id, e.target.checked ? 'done' : null)} />
                    <span className="tccl-t">{d.t}{d.state === 'na' && <> <em>N/A</em></>}</span></label>
                  {d.at && d.state === 'done' && <span className="tccl-due">{usDate(d.at.slice(0, 10))}</span>}
                  <button type="button" className="tccl-na" onClick={() => toggleDoc(d.id, d.state === 'na' ? null : 'na')}>{d.state === 'na' ? 'Undo N/A' : 'N/A'}</button>
                </div></div>
              ))}
            </div>
          </div>
          <div className="panel-section">
            <div className="section-label">Activity</div>
            {!loan ? notSaved : <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                <span style={{ fontSize: 12 }}>Last activity: <LoanActivity l={loan} /></span>
                <button className="btn btn-secondary btn-sm" onClick={() => onContact(loan.id)}>📞 Log call / contact</button>
              </div>
              <details><summary style={{ fontSize: 11, fontWeight: 700, cursor: 'pointer', color: 'var(--text-muted)' }}>History ({history.length})</summary>
                <div style={{ fontSize: 11.5, marginTop: 6 }}>{history.length ? history.map(r => <div key={r.k} style={{ padding: '3px 0', borderBottom: '1px solid var(--border)' }}>{r.node}</div>)
                  : <span style={{ color: 'var(--text-muted)' }}>No history yet.</span>}</div></details>
            </>}
          </div>
        </div>
        <div className="panel-footer">
          <button className="btn btn-primary" style={{ flex: 1, padding: 10, fontSize: 13 }} onClick={save} disabled={saving}>{saving ? 'Saving…' : '💾 Save Loan'}</button>
          <button className="btn btn-secondary" onClick={close}>Cancel</button>
        </div>
      </div>
      {confirmNode}
    </div>
  );
}
