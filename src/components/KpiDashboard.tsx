'use client';
// KPI Dashboard (admins only): the owner dashboard with its profit ladder, Monthly Inputs, the monthly P&L,
// and the detailed tables & charts underneath. All numbers come from src/lib/kpiCalc.ts.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { DealRow, Me } from './TrackerApp';
import { TypeBadgeLg, type UpdateDeal } from './DealTools';
import { useConfirm } from './TeamKpi';
import MonthlyModal, { fmtD } from './MonthlyModal';
import ChartBox from './ChartBox';
import { useCollection, newId, type Item } from '@/lib/useCollection';
import * as K from '@/lib/kpiCalc';
import * as P from '@/lib/pnlCalc';
import * as RC from '@/lib/recurring';
import * as MS from '@/lib/monthSync';

type Any = any;
const fmt = (n: number) => (n || 0).toLocaleString('en-US');
const fmtPct = (n: number, d = 1) => (!n || isNaN(n) || !isFinite(n) ? '0%' : n.toFixed(d) + '%');
function fmtDate(d: unknown) { if (!d || d === '—') return '—'; const s = String(d).slice(0, 10); const p = s.split('-'); if (p.length !== 3 || p[0].length !== 4) return String(d); return p[1] + '/' + p[2] + '/' + p[0]; }
const lsGet = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const isMonthKey = (k: string) => /^\d{4}-\d{2}$/.test(k);
const COLORS = ['#1c4587', '#d97706', '#7c3aed', '#0891b2', '#16a34a', '#dc2626', '#374151'];
const SETTINGS_ID = '__report_settings';

const OWN_NUMBERS: { k: keyof ReturnType<typeof K.ownerDashboard>['numbers']; label: string; fmt: string; better: string; sub: string; costs?: boolean; pipeline?: boolean }[] = [
  { k: 'finalProfit', label: 'Final business profit', fmt: 'money', better: 'up', sub: 'What stays in the shared account' },
  { k: 'grossRevenue', label: 'Gross deal profit', fmt: 'money', better: 'up', sub: 'Closed deals · by close date' },
  { k: 'closedCount', label: 'Deals closed', fmt: 'int', better: 'up', sub: 'Close date in period' },
  { k: 'signedCount', label: 'Signed contracts', fmt: 'int', better: 'up', sub: 'Signing date in period' },
  { k: 'marketing', label: 'Marketing spend', fmt: 'money', better: 'none', sub: 'Monthly report' },
  { k: 'costPerContract', label: 'Cost per signed contract', fmt: 'money', better: 'down', sub: 'Spend ÷ signed (actual)', costs: true },
  { k: 'roi', label: 'Marketing ROI', fmt: 'pctx', better: 'up', sub: '(Revenue − deal exp.) ÷ spend' },
  { k: 'avgFee', label: 'Avg fee per closed deal', fmt: 'money', better: 'up', sub: 'Gross revenue ÷ deals closed' },
  { k: 'avgDaysToClose', label: 'Avg days to close', fmt: 'days', better: 'down', sub: 'Signed → closed' },
  { k: 'pipelineFees', label: 'Pipeline', fmt: 'money', better: 'up', sub: '', pipeline: true },
  { k: 'falloutPct', label: 'Contract fall-out', fmt: 'pct', better: 'down', sub: 'Signed in period that died' },
  { k: 'winfinNet', label: 'WinFin realized net', fmt: 'money', better: 'up', sub: 'Paid-off loans − their expenses' },
];
function ownFmt(v: number | null | undefined, f: string) {
  if (v === null || v === undefined || (typeof v === 'number' && !isFinite(v))) return '—';
  if (f === 'money') return fmtD(v);
  if (f === 'int') return String(Math.round(v));
  if (f === 'days') return Math.round(v) + 'd';
  if (f === 'pct') return Math.round(v * 1000) / 10 + '%';
  if (f === 'pctx') return Math.round(v * 100) + '%';
  return String(v);
}
function OwnDelta({ o, cur, prev }: { o: typeof OWN_NUMBERS[number]; cur: number | null; prev: number | null }) {
  if (prev === null || prev === undefined || cur === null || cur === undefined || o.pipeline) return null;
  const d = cur - prev;
  if (!d) return <span className="own-d">= prev</span>;
  const good = o.better === 'none' ? null : o.better === 'up' ? d > 0 : d < 0;
  const txt = o.fmt === 'money' ? fmtD(Math.abs(d)) : o.fmt === 'pct' ? Math.abs(Math.round(d * 1000) / 10) + ' pts' : o.fmt === 'pctx' ? Math.abs(Math.round(d * 100)) + ' pts' : o.fmt === 'days' ? Math.abs(Math.round(d)) + 'd' : String(Math.abs(Math.round(d)));
  return <span className={`own-d ${good === null ? '' : good ? 'good' : 'bad'}`}>{d > 0 ? '▲' : '▼'} {txt}</span>;
}
const LADDER_TIPS: Record<string, string> = {
  grossRevenue: 'Profit of deals closed in the period + their financing revenue (financing linked to a WinFin loan counts in WinFin instead)',
  dealExpensesPaid: "Deal expenses PAID in the period (by each expense's Paid on date) on any deal — open, closed or dead. Counted once, never again when the deal closes or dies",
  netCash: 'Gross deal revenue − deal expenses paid',
  partnerSplits: "Kevin / Jacob / Boaz shares of each closed deal's full Deal Net Profit, from the split confirmed on the deal",
  businessCash: 'Net cash after deal expenses − partner distributions', otherPayouts: 'Monthly payouts not tied to a deal',
  teamComp: 'Salaries / pay from the monthly report', marketing: 'Marketing spend from the monthly report',
  businessExp: 'Systems + property / office from the monthly report', winfinNet: 'Loans paid off in the period: profit − their expenses',
};
const NEG_KEYS = ['dealExpensesPaid', 'partnerSplits', 'otherPayouts', 'teamComp', 'marketing', 'businessExp'];

export default function KpiDashboard({ rows, me, update, onOpen, say }: { rows: DealRow[]; me: Me; update: UpdateDeal; onOpen: (id: string) => void; say: (m: string) => void }) {
  const monthlyC = useCollection('monthly'), loansC = useCollection('winfin'), channelsC = useCollection('channels'), recurringC = useCollection('recurring'), settingsC = useCollection('settings');
  const deals = useMemo(() => rows.map(r => r.data as Any), [rows]);
  const monthlyAll = useMemo(() => Object.fromEntries(monthlyC.items.map(({ id, ...d }) => [id, d])) as Record<string, Any>, [monthlyC.items]);
  const monthly = useMemo(() => Object.fromEntries(Object.entries(monthlyAll).filter(([k]) => isMonthKey(k))), [monthlyAll]);
  // Older imports put the report settings in settings/report_settings; read them there until they are saved here
  const legacySettings = settingsC.items.find(x => x.id === 'report_settings');
  const settings = useMemo(() => (monthlyAll[SETTINGS_ID] || (legacySettings ? { ...legacySettings, id: undefined } : {})) as MS.ReportSettings & Any, [monthlyAll, legacySettings]);
  const loans = loansC.items as Any[];
  const channels = useMemo(() => [...channelsC.items].sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true })).map(c => String(c.value || '')).filter(Boolean), [channelsC.items]);
  const rules = recurringC.items as unknown as RC.RecurringRule[];
  const [confirm, confirmNode] = useConfirm();
  const [modal, setModal] = useState<{ month: string | null; preset?: string } | null>(null);

  const saveMonth = (m: string, data: Any) => monthlyC.save({ id: m, ...data } as Item);
  const deleteMonth = (m: string) => monthlyC.remove(m);
  const saveSettings = (s: Any) => monthlyC.save({ id: SETTINGS_ID, ...s } as Item);
  const loaded = monthlyC.loaded && loansC.loaded && recurringC.loaded;

  // Automatic report shells for months with deal activity (from the activation month on); never overwrites a report
  const busy = useRef(false);
  useEffect(() => {
    if (!loaded || busy.current || !settings.auto_create) return;
    const todo = MS.monthsToCreate(deals, monthlyAll, settings);
    if (!todo.length) return;
    busy.current = true;
    const now = new Date().toISOString();
    monthlyC.saveMany(todo.map(m => ({ id: m, ...MS.shell(m, RC.fillNew(rules, m), now) }) as Item)).then(e => {
      busy.current = false;
      say(e || `Created ${todo.length} monthly report${todo.length === 1 ? '' : 's'} from deal activity (${todo.join(', ')}) — Monthly Inputs not confirmed`);
    });
  }, [loaded, deals, monthlyAll, settings, rules, monthlyC, say]);

  async function toggleAuto(on: boolean) {
    if (on) {
      const now = new Date(), since = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      if (!(await confirm({ title: 'Turn on automatic monthly reports?', ok: 'Turn on',
        body: `From ${since} on, a month with deal activity (signed, closed, dead or a dated deal expense) and no report gets an automatic report marked "Monthly Inputs not confirmed".\nEarlier months are never created or changed.` }))) return;
      const { id: _id, ...st } = settings; // eslint-disable-line @typescript-eslint/no-unused-vars
      const e = await saveSettings({ ...st, auto_create: true, since: st.since && st.since <= since ? st.since : since, at: new Date().toISOString() }); if (e) say(e);
    } else {
      const { id: _id, ...st } = settings; // eslint-disable-line @typescript-eslint/no-unused-vars
      const e = await saveSettings({ ...st, auto_create: false, off_at: new Date().toISOString() }); if (e) say(e);
    }
  }

  if (me.role !== 'admin') return <div className="placeholder"><h2>🔒 Admins only</h2>Ask an admin if you need this screen.</div>;
  if (!loaded) return <div className="empty">Loading KPI data…</div>;
  const openMonth = (m: string | null) => setModal(m && monthly[m] ? { month: m } : { month: null, preset: m || undefined });

  return (
    <div className="lg lg-page"><div className="page">
      <OwnerDash deals={deals} monthly={monthly} loans={loans} settings={settings} onMonth={openMonth} onToggleAuto={toggleAuto} onOpen={onOpen} update={update} say={say} confirm={confirm} />
      <details className="kpi-more"><summary>📋 Monthly reports, detailed tables &amp; charts</summary>
        <Detailed deals={deals} monthly={monthly} loans={loans} onOpen={onOpen} onMonth={openMonth} onAdd={() => setModal({ month: null })} />
      </details>
      {modal && (
        <MonthlyModal month={modal.month} presetMonth={modal.preset} monthly={monthly} deals={deals} loans={loans} channels={channels}
          addChannel={name => channelsC.save({ id: 'channels-' + newId(), value: name } as Item)}
          removeChannel={async name => { const c = channelsC.items.find(x => x.value === name); return c ? channelsC.remove(c.id) : null; }}
          rules={rules} saveRule={r => recurringC.save(r as unknown as Item)} saveMonth={saveMonth} deleteMonth={deleteMonth}
          onOpenDeal={onOpen} onClose={() => setModal(null)} say={say} />
      )}
      {confirmNode}
    </div></div>
  );
}

// ═══════════════ Owner dashboard ═══════════════
function OwnerDash({ deals, monthly, loans, settings, onMonth, onToggleAuto, onOpen, update, say, confirm }: {
  deals: Any[]; monthly: Record<string, Any>; loans: Any[]; settings: Any; onMonth: (m: string | null) => void; onToggleAuto: (on: boolean) => void;
  onOpen: (id: string) => void; update: UpdateDeal; say: (m: string) => void; confirm: ReturnType<typeof useConfirm>[0];
}) {
  const [key, setKey] = useState(() => lsGet('win_own_period', 'month'));
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const per = K.ownerPeriod(key, new Date(), from, to);
  const D = useMemo(() => K.ownerDashboard({ deals, monthly, loans, from: per.from, to: per.to, today: new Date() }), [deals, monthly, loans, per.from, per.to]);
  const prev = useMemo(() => (per.prev ? K.ownerDashboard({ deals, monthly, loans, from: per.prev.from, to: per.prev.to, today: new Date() }) : null), [deals, monthly, loans, per.prev?.from, per.prev?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPeriod = (v: string) => { setKey(v); lsSet('win_own_period', v); };
  const addr = (id: string) => { const d = deals.find(x => String(x.id) === String(id)); return d ? <a href="#" key={id} onClick={e => { e.preventDefault(); onOpen(String(id)); }}>{d.address || id}</a> : <span key={id}>{id}</span>; };
  const join = (xs: ReactNode[]) => xs.map((x, i) => <span key={i}>{i ? ', ' : ''}{x}</span>);

  // months shown in the Monthly Inputs bar
  const months: string[] = [];
  if (per.from) { const d = new Date(per.from + 'T12:00:00'); d.setDate(1); const e = new Date(per.to + 'T12:00:00'); while (d <= e && months.length < 12) { months.push(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() + 1); } }
  else { const d = new Date(); d.setDate(1); for (let i = 0; i < 6; i++) { months.unshift(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() - 1); } }
  const mName = (m: string) => new Date(m + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

  // data check
  const c = D.checks, items: { warn: boolean; t: ReactNode }[] = [];
  if (c.reportRevenue || c.reportMinusDeal) items.push({ warn: Math.abs(c.reportMinusDeal) >= 1, t: `Typed report revenue ${fmtD(c.reportRevenue)} vs deal revenue ${fmtD(D.lines.grossRevenue)} — difference ${fmtD(c.reportMinusDeal)}. The dashboard uses deal revenue; the typed number is only this check.` });
  if ((c.reportContracts !== D.numbers.signedCount || c.reportClosed !== D.numbers.closedCount) && (c.reportContracts || c.reportClosed)) items.push({ warn: true, t: `Typed report: ${c.reportContracts} contracts / ${c.reportClosed} closed · counted from deals: ${D.numbers.signedCount} signed / ${D.numbers.closedCount} closed.` });
  if (c.closedMissingDate.length) items.push({ warn: true, t: <>{c.closedMissingDate.length} closed deal(s) have no close date, so they can&apos;t be placed in a period: {join(c.closedMissingDate.slice(0, 8).map(addr))}</> });
  if (c.closedMissingRevenue.length) items.push({ warn: true, t: <>{c.closedMissingRevenue.length} deal(s) closed in this period have no revenue entered: {join(c.closedMissingRevenue.slice(0, 8).map(addr))}</> });
  if (c.deadMissingDate.length) items.push({ warn: true, t: <>{c.deadMissingDate.length} dead deal(s) have no cancellation date (they can&apos;t be counted as dead in a period; their expenses still count in the months paid): {join(c.deadMissingDate.slice(0, 8).map(addr))}</> });
  if (c.propNamingDeal.length) items.push({ warn: true, t: `${c.propNamingDeal.length} monthly property expense(s) name a deal (${c.propNamingDeal.slice(0, 5).map(p => p.deal + ' ' + fmtD(p.amount)).join(', ')}) — make sure they aren't also on that deal's expenses.` });
  if (c.splitPayoutOverlap.length) items.push({ warn: true, t: `Typed monthly payout to someone who also got a deal split that month: ${c.splitPayoutOverlap.map(o => o.name + ' ' + fmtD(o.amount) + ' (' + o.month + ')').join(', ')} — deal splits come from the deals; remove the typed payout if it's the same money.` });
  if (c.closedWithoutSplit.length) items.push({ warn: true, t: <>{c.closedWithoutSplit.length} deal(s) closed in this period without a confirmed split: {join(c.closedWithoutSplit.slice(0, 8).map(addr))} — open the deal → Details → &quot;Deal net &amp; partner split&quot; → Confirm split.</> });
  if (c.financingInWinFin.length) items.push({ warn: false, t: <>Financing on {join(c.financingInWinFin.map(addr))} is counted once, in WinFin (a loan is linked to the deal).</> });
  if (per.from) { const want: string[] = []; const s = new Date(per.from + 'T12:00:00'); s.setDate(1); const e = new Date(per.to + 'T12:00:00'); while (s <= e) { want.push(s.toISOString().slice(0, 7)); s.setMonth(s.getMonth() + 1); } const miss = want.filter(m => !monthly[m]); if (miss.length) items.push({ warn: true, t: `No monthly report for ${miss.join(', ')} — marketing, payouts, team pay and business expenses are 0 for those months.` }); }
  const fallback = (x: { dealId: string; idx: number }) => { const d = deals.find(y => String(y.id) === String(x.dealId)); const e = d && (d.expenses || [])[x.idx]; return e && /^\d{4}-\d{2}-\d{2}/.test(String(e.updated_at || '')) ? K.expensePaidOn({ created_at: e.updated_at }) : ''; };
  async function bulkPaidOn() {
    const todo = D.checks.undatedExpenses.filter(fallback);
    if (!todo.length) return say('No undated expense has a saved date to use');
    if (!(await confirm({ title: 'Use the last-saved dates?', ok: 'Set Paid on dates', body: `Set the Paid on date of ${todo.length} undated expense(s) to the date they were last saved? They will be marked “entry date” so you can correct them. Amounts, categories and descriptions do not change.` }))) return;
    const byDeal = new Map<string, typeof todo>();
    todo.forEach(x => byDeal.set(String(x.dealId), [...(byDeal.get(String(x.dealId)) || []), x]));
    for (const [id, xs] of byDeal) {
      const e = await update(id, d => { const exps = ((d.expenses || []) as Any[]).map(e => ({ ...e })); xs.forEach(x => { exps[x.idx] = { ...exps[x.idx], paid_on: fallback(x), paid_on_default: 'created' }; }); return { ...d, expenses: exps }; });
      if (e) return;
    }
    say(`Paid on date set for ${todo.length} expense(s) ✓`);
  }
  if (c.undatedExpenses.length) {
    const bulk = c.undatedExpenses.filter(fallback).length;
    items.push({ warn: true, t: <><b>Data incomplete:</b> {c.undatedExpenses.length} deal expense(s) have no Paid on date, so they are in no month and the monthly totals don&apos;t add up to All time yet: {c.undatedExpenses.slice(0, 12).map((x, i) => <span key={i}>{i ? ', ' : ''}{addr(x.dealId)} {fmtD(x.amount)}{x.description ? ` (${x.description})` : ''}</span>)}{c.undatedExpenses.length > 12 ? ' …' : ''} — open the deal → Details → Deal expenses and enter the Paid on date.{bulk ? <> <button className="btn btn-secondary btn-xs" onClick={bulkPaidOn}>Use the last-saved date for {bulk} of them</button></> : null}</> });
  }
  if (c.paidOnDefaults) {
    const list: ReactNode[] = []; deals.forEach(d => (d.expenses || []).forEach((e: Any, i: number) => { if (e && e.paid_on_default && K.expensePaidOn(e)) list.push(<span key={d.id + i}>{list.length ? ' · ' : ''}{addr(d.id)} {fmtD(K.money(e.amount))} paid {fmtDate(K.expensePaidOn(e))}</span>); }));
    items.push({ warn: false, t: <>{c.paidOnDefaults} older deal expense(s) use their entry date as the Paid on date (marked “entry date”) — correct any that were paid in a different month. <details style={{ display: 'inline' }}><summary>Show</summary>{list.slice(0, 60)}{list.length > 60 ? ' …' : ''}</details></> });
  }
  MS.referralIssues(deals).forEach(x => items.push({ warn: true, t: <>Referral deal {addr(x.id)} has no {x.missing} — it is not counted in any month until the date is entered.</> }));
  { const un = Object.keys(monthly).filter(k => !MS.isConfirmed(monthly[k]) && (!per.from || (k >= per.from.slice(0, 7) && k <= per.to!.slice(0, 7)))).sort(); if (un.length) items.push({ warn: true, t: `Monthly Inputs not confirmed for ${un.join(', ')} (created automatically from deal activity) — open the month in Monthly Inputs and confirm.` }); }
  const warns = items.filter(i => i.warn).length;

  const sign = (l: typeof D.ladder[number]) => (l.total ? '=' : l.value < 0 || NEG_KEYS.includes(l.key) ? '−' : '+');
  const parts = (l: typeof D.ladder[number]) => l.key === 'grossRevenue' ? `Deals ${fmtD(l.parts.dealRevenue)} · financing ${fmtD(l.parts.financingRevenue)}`
    : l.key === 'partnerSplits' ? (l.parts.owners.length ? l.parts.owners.map((o: Any) => `${o.name} ${fmtD(o.amount)}`).join(' · ') : 'No confirmed deal splits in this period')
    : l.key === 'businessExp' ? `Systems ${fmtD(l.parts.systems)} · property / office ${fmtD(l.parts.property)}`
    : l.key === 'winfinNet' ? `Profit ${fmtD(l.parts.profit)} · expenses ${fmtD(l.parts.expenses)}` : '';
  const pi = D.pipeline;
  const srcRows = D.bySource.filter(r => r.spend || r.leads || r.signed || r.closed || r.revenue);
  const undated = D.checks.undatedExpenses;

  return (
    <div>
      <div className="own-top">
        <p className="sec-label" style={{ margin: 0 }}>📊 Owner Dashboard</p>
        <select className="filter-select" value={per.key === 'custom' || key === 'custom' ? 'custom' : per.key} onChange={e => setPeriod(e.target.value)} style={{ fontWeight: 700 }}>
          <option value="month">This month</option><option value="lastmonth">Last month</option><option value="quarter">This quarter</option>
          <option value="ytd">Year to date</option><option value="all">All time</option><option value="custom">Custom…</option>
        </select>
        {key === 'custom' && <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="date" className="fi" value={from} onChange={e => setFrom(e.target.value)} style={{ width: 140, padding: '6px 8px' }} /><span style={{ fontSize: 11, color: 'var(--text-muted)' }}>to</span><input type="date" className="fi" value={to} onChange={e => setTo(e.target.value)} style={{ width: 140, padding: '6px 8px' }} /></div>}
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{per.from ? `${fmtDate(per.from)} – ${fmtDate(per.to)}${prev && per.prev ? ' · compared with ' + fmtDate(per.prev.from) + ' – ' + fmtDate(per.prev.to) : ''}` : 'All time'}</span>
      </div>
      <div className="own-inputs">
        <div className="own-inputs-l"><b>📝 Monthly Inputs</b><span>Marketing spend &amp; leads · payouts · team pay · business expenses · targets — entered once per month. Deal expenses stay on each deal.</span></div>
        <div className="own-months">{months.map(m => monthly[m]
          ? (MS.isConfirmed(monthly[m]) ? <button key={m} className="own-mchip done" onClick={() => onMonth(m)} title={`Edit the ${mName(m)} report`}>✓ {mName(m)} · Edit</button>
            : <button key={m} className="own-mchip unconf" onClick={() => onMonth(m)} title="Created automatically from deal activity — Monthly Inputs not confirmed">⚠ {mName(m)} · Confirm</button>)
          : <button key={m} className="own-mchip" onClick={() => onMonth(m)} title={`Enter the ${mName(m)} report`}>+ {mName(m)}</button>)}</div>
        <div className="own-auto">{settings.auto_create
          ? <><span className="rec-hint">🔗 Auto-create reports from deal activity: <b style={{ color: 'var(--green)' }}>On</b> since {settings.since}</span> <button className="btn btn-secondary btn-xs" onClick={() => onToggleAuto(false)}>Turn off</button></>
          : <><span className="rec-hint">🔗 Auto-create reports from deal activity: <b>Off</b></span> <button className="btn btn-secondary btn-xs" onClick={() => onToggleAuto(true)}>Turn on</button></>}</div>
        <button className="btn btn-primary btn-sm" onClick={() => onMonth(null)}>+ Add / edit a month</button>
      </div>
      <PnlBar deals={deals} monthly={monthly} loans={loans} say={say} confirm={confirm} />
      <div className="own-tiles">{OWN_NUMBERS.map(o => {
        const v = D.numbers[o.k] as number | null;
        const sub = o.pipeline ? `Projected fees of PENDING deals · ${pi.count} under contract now` : o.costs ? `Per lead ${ownFmt(D.numbers.costPerLead, 'money')} · per closed deal ${ownFmt(D.numbers.costPerClose, 'money')}` : o.sub;
        return <div key={o.k} className={`own-tile${o.k === 'finalProfit' ? ' main' : ''}`}><div className="own-l">{o.label}</div><div className="own-v" style={o.fmt === 'money' && (v || 0) < 0 ? { color: 'var(--red)' } : undefined}>{ownFmt(v, o.fmt)}</div><div className="own-s">{sub}</div>{prev && <OwnDelta o={o} cur={v} prev={prev.numbers[o.k] as number | null} />}</div>;
      })}</div>
      <div className="own-grid">
        <div className="tbl-card"><div className="tbl-card-header"><h3>💵 Profit ladder</h3><span style={{ fontSize: 10, color: 'var(--text-muted)' }}>hover a line for what&apos;s in it</span></div>
          <div style={{ padding: '6px 14px 12px' }}>
            <table className="own-ladder"><tbody>{D.ladder.map(l => (
              <tr key={l.key} className={`${l.total ? 'tot' : ''}${l.final ? ' fin' : ''}`} title={LADDER_TIPS[l.key] || ''}>
                <td className="sg">{sign(l)}</td><td><div className="ll">{l.label}</div>{parts(l) && <div className="lp">{parts(l)}</div>}</td>
                <td className="lv" style={l.value < 0 && l.total ? { color: 'var(--red)' } : undefined}>{fmtD(Math.abs(l.value))}{l.total && l.value < 0 ? ' loss' : ''}</td></tr>
            ))}</tbody></table>
            {undated.length > 0 && <div className="m-unconf" style={{ marginTop: 8 }}><b>⚠ Data incomplete</b> — {undated.length} deal expense{undated.length === 1 ? '' : 's'} ({fmtD(undated.reduce((t, x) => t + x.amount, 0))}) {undated.length === 1 ? 'has' : 'have'} no Paid on date and are not in any month or total yet. See Data check below.</div>}
          </div></div>
        <div className="tbl-card"><div style={{ padding: '12px 14px' }}>
          <div className="own-h">Pipeline &amp; speed <span>now</span></div>
          <div className="own-kv"><span>Under contract</span><b>{pi.count}</b></div>
          <div className="own-kv"><span>Projected fees <em style={{ fontSize: 10.5 }}>(PENDING deals only)</em></span><b>{fmtD(pi.fees)}</b></div>
          <div className="own-kv"><span>Closing in next 30 days</span><b>{pi.closingNext30}</b></div>
          <div className="own-kv"><span>Already spent on open deals</span><b>{fmtD(pi.openExpenses)}</b></div>
          <div className="own-kv"><span>Avg days to close (period)</span><b>{ownFmt(D.numbers.avgDaysToClose, 'days')}</b></div>
          <div className="own-kv"><span>Contract fall-out (period)</span><b>{ownFmt(D.numbers.falloutPct, 'pct')}</b></div>
          <div className="own-h" style={{ marginTop: 12 }}>Marketing cost <span>(actual · period)</span></div>
          <div className="own-kv"><span>Cost per lead</span><b>{ownFmt(D.numbers.costPerLead, 'money')}</b></div>
          <div className="own-kv"><span>Cost per signed contract</span><b>{ownFmt(D.numbers.costPerContract, 'money')}</b></div>
          <div className="own-kv"><span>Cost per closed deal</span><b>{ownFmt(D.numbers.costPerClose, 'money')}</b></div>
          <div className="own-h" style={{ marginTop: 12 }}>Partner splits <span>(deals closed in the period)</span></div>
          {D.owners.length ? <>{D.owners.map(o => <div key={o.key} className="own-kv"><span>{o.name} · {o.deals} deal{o.deals > 1 ? 's' : ''}</span><b>{fmtD(o.amount)}</b></div>)}
            <div className="own-kv"><span>Business share of the deals <em style={{ fontSize: 10.5 }}>(deal net − partner shares)</em></span><b>{fmtD(D.info.businessShareOfDeals)}</b></div></>
            : <div className="own-kv"><span>No confirmed splits in this period</span><b>—</b></div>}
          <div className="own-h" style={{ marginTop: 12 }}>WinFin</div>
          <div className="own-kv"><span>Active loans</span><b>{pi.winfinActive}</b></div>
          <div className="own-kv"><span>Projected profit (active)</span><b>{fmtD(pi.winfinProjected)}</b></div>
          <div className="own-kv"><span>Realized net (period)</span><b>{fmtD(D.numbers.winfinNet)}</b></div>
        </div></div>
      </div>
      <div className="tbl-card" style={{ marginBottom: 14 }}><div className="tbl-card-header"><h3>📡 Marketing by source</h3><span style={{ fontSize: 10, color: 'var(--text-muted)' }}>spend &amp; leads from the monthly report · results from deals · ROI on deal net, before partner splits</span></div>
        {srcRows.length ? <div style={{ overflowX: 'auto' }}><table className="dt"><thead><tr><th>Source</th><th>Spend</th><th>Leads</th><th>Signed</th><th>Closed</th><th>Gross profit</th><th>Deal net</th><th>Cost / lead</th><th>Cost / contract</th><th>Cost / close</th><th>ROI</th></tr></thead><tbody>
          {srcRows.map(r => <tr key={r.source}><td style={{ fontWeight: 700 }}>{r.source}</td><td>{fmtD(r.spend)}</td><td>{r.leads}</td><td>{r.signed}</td><td>{r.closed}</td><td>{fmtD(r.revenue)}</td><td>{fmtD(r.dealNet)}</td><td>{ownFmt(r.costPerLead, 'money')}</td><td>{ownFmt(r.costPerContract, 'money')}</td><td>{ownFmt(r.costPerClose, 'money')}</td><td>{ownFmt(r.roi, 'pctx')}</td></tr>)}
        </tbody></table></div> : <div className="empty-state" style={{ padding: 16 }}>No marketing or deal data in this period.</div>}
      </div>
      <details className="tbl-card own-checkwrap" style={{ marginBottom: 18 }}><summary>🔎 Data check <span className={`own-badge ${warns ? 'warn' : 'ok'}`}>{warns ? `${warns} to review` : 'all good'}</span></summary>
        <div style={{ padding: '4px 14px 12px' }}>{items.length ? items.map((i, n) => <div key={n} className={`own-ck ${i.warn ? 'warn' : ''}`}>{i.warn ? '⚠' : 'ℹ'} {i.t}</div>) : <div className="own-ck">✓ Nothing to review for this period.</div>}</div>
      </details>
    </div>
  );
}

// ═══════════════ Monthly P&L ═══════════════
function PnlBar({ deals, monthly, loans, say, confirm }: { deals: Any[]; monthly: Record<string, Any>; loans: Any[]; say: (m: string) => void; confirm: ReturnType<typeof useConfirm>[0] }) {
  const years = useMemo(() => {
    const ys = new Set([new Date().getFullYear()]);
    deals.forEach(d => { const y = parseInt(String(d.actual_close_date || '').slice(0, 4), 10); if (y > 2000) ys.add(y); });
    Object.keys(monthly).forEach(k => { const y = parseInt(k.slice(0, 4), 10); if (y > 2000) ys.add(y); });
    return [...ys].sort((a, b) => b - a);
  }, [deals, monthly]);
  const last = new Date(); last.setDate(1); last.setMonth(last.getMonth() - 1); // default: the month just finished
  const [mo, setMo] = useState(String(last.getMonth() + 1).padStart(2, '0'));
  const [yr, setYr] = useState(String(last.getFullYear()));
  const month = `${yr}-${mo}`;
  const p = useMemo(() => { try { return P.monthlyPnl({ deals, monthly, loans, month }); } catch { return null; } }, [deals, monthly, loans, month]);
  async function open() {
    if (!p) return say('Pick a month');
    if (!p.reconcile.ok) return confirm({ title: 'The P&L does not reconcile', ok: 'OK', body: `The P&L for ${p.label} does not reconcile, so it is blocked:\n\n` + p.reconcile.checks.filter(c => !c.ok).map(c => `• ${c.label}: ${fmtD(c.a)} vs ${fmtD(c.b)} (difference ${c.diff.toFixed(2)})`).join('\n') });
    if (p.warnings.length && !(await confirm({ title: 'Some data looks incomplete', ok: 'Open anyway', body: `Some data for ${p.label} looks incomplete:\n\n` + p.warnings.map(w => '• ' + w).join('\n') + '\n\nOpen anyway? The P&L will be marked "Data incomplete".' }))) return;
    const w = window.open('', '_blank');
    if (!w) return say('Allow pop-ups for this site to open the P&L');
    w.document.write(pnlHtml(p));
    w.document.close();
  }
  return (
    <div className="own-inputs">
      <div className="own-inputs-l"><b>📄 Monthly P&amp;L</b><span>{p ? <>{p.label} · revenue {fmtD(p.income.totalRevenue)} · net before distributions {fmtD(p.netBeforeDistributions)} · retained <b>{fmtD(p.distributions.retained)}</b>
        {p.reconcile.ok ? <> · <span style={{ color: 'var(--green)' }}>✓ matches the dashboard</span></> : <> · <span style={{ color: 'var(--red)', fontWeight: 700 }}>✗ does not reconcile</span></>}
        {p.warnings.length > 0 && <> · <span style={{ color: 'var(--amber)', fontWeight: 700 }}>⚠ {p.warnings.length} data warning{p.warnings.length === 1 ? '' : 's'}</span></>}</> : 'Pick a month.'}</span></div>
      <select className="filter-select" aria-label="P&L month" value={mo} onChange={e => setMo(e.target.value)}>{P.MONTHS.map((n, i) => <option key={n} value={String(i + 1).padStart(2, '0')}>{n}</option>)}</select>
      <select className="filter-select" aria-label="P&L year" value={yr} onChange={e => setYr(e.target.value)}>{years.map(y => <option key={y}>{y}</option>)}</select>
      <button className="btn btn-primary btn-sm" onClick={open}>📄 Open P&amp;L (print / save as PDF)</button>
    </div>
  );
}
const h = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const m2 = (n: number) => (n < 0 ? '(' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (n < 0 ? ')' : '');
function pnlHtml(p: P.Pnl) {
  const row = (l: string, v: number, cls = '') => `<tr class="${cls}"><td>${h(l)}</td><td class="n">${m2(v)}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${h(p.filename)}</title><style>
body{font:13px/1.45 -apple-system,Segoe UI,Arial,sans-serif;color:#111;max-width:760px;margin:28px auto;padding:0 20px}
h1{font-size:20px;margin:0}.sub{color:#555;margin:2px 0 16px}.warn{background:#fff7ed;border:1px solid #fdba74;border-radius:6px;padding:8px 12px;margin-bottom:14px;font-size:12px}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#1c4587;margin:18px 0 4px;border-bottom:2px solid #1c4587;padding-bottom:3px}
table{width:100%;border-collapse:collapse}td{padding:4px 2px;border-bottom:1px solid #eee}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr.ind td:first-child{padding-left:18px;color:#444}tr.tot td{font-weight:700;border-top:1px solid #999}tr.big td{font-weight:800;font-size:15px;border-top:2px solid #111}
.foot{margin-top:22px;font-size:11px;color:#666}.ok{color:#16a34a}.bad{color:#dc2626}button{margin-bottom:14px}@media print{button{display:none}}
</style></head><body>
<button onclick="print()">🖨 Print / Save as PDF</button>
<h1>Winvestment — Monthly P&amp;L</h1><div class="sub">${h(p.label)} (${h(p.from)} to ${h(p.to)}) · internal management report</div>
${p.incomplete ? `<div class="warn"><b>Data incomplete</b><br>${p.warnings.map(w => '• ' + h(w)).join('<br>')}</div>` : ''}
<h2>Income</h2><table>${row('Deal revenue', p.income.dealRevenue, 'ind')}${row('Financing revenue', p.income.financingRevenue, 'ind')}${row('Total revenue', p.income.totalRevenue, 'tot')}</table>
<h2>Direct deal expenses (paid this month)</h2><table>${p.direct.lines.filter(l => l.amount).map(l => row(l.label, l.amount, 'ind')).join('') || row('None', 0, 'ind')}${row('Total direct expenses', p.direct.total, 'tot')}</table>
<table>${row('Gross profit', p.grossProfit, 'big')}</table>
<h2>Operating expenses</h2><table>${p.opex.marketing.map(m => row('Marketing — ' + m.source, m.amount, 'ind')).join('')}${row('Marketing total', p.opex.marketingTotal, 'ind')}${p.opex.lines.map(l => row(l.label, l.amount, 'ind')).join('')}${row('Total operating expenses', p.opex.total, 'tot')}</table>
<h2>Other income</h2><table>${row('WinFin realized net (profit ' + m2(p.otherIncome.winfinProfit) + ' − expenses ' + m2(p.otherIncome.winfinExpenses) + ')', p.otherIncome.winfinNet, 'ind')}</table>
<table>${row('Net business profit before partner distributions', p.netBeforeDistributions, 'big')}</table>
<h2>Partner distributions (confirmed deal splits)</h2><table>${p.distributions.partners.map(x => row(x.name, x.amount, 'ind')).join('')}${row('Total partner distributions', p.distributions.partnerTotal, 'tot')}</table>
<table>${row('Final amount retained', p.distributions.retained, 'big')}</table>
<div class="foot">${p.counts.closedDeals} deal(s) closed · ${p.counts.deadDeals} died · ${p.counts.loansPaid} WinFin loan(s) paid off · deal expenses on deals still open this month: ${m2(p.direct.openDeals)} · dead-deal expenses (information, already counted when paid): ${m2(p.direct.deadDealExpensesInfo)}<br>
Reconciliation with the KPI Dashboard: <span class="${p.reconcile.ok ? 'ok' : 'bad'}">${p.reconcile.ok ? '✓ all checks match' : '✗ does not reconcile'}</span>. Internal management report — not a tax return or a substitute for professional accounting.</div>
</body></html>`;
}

// ═══════════════ Detailed tables & charts ═══════════════
const BLOCKS = [
  { id: 'projected', label: '🔮 Projected Pipeline — PENDING Deals' }, { id: 'closeddeals', label: '✅ Closed Deals — by Close Date' },
  { id: 'acq', label: '🏆 Acquisition Leaderboard' }, { id: 'velocity', label: '⚡ Pipeline Intelligence — Velocity & Source' },
  { id: 'charts', label: '📊 Charts — Closed by Month & Source' }, { id: 'tables', label: '📋 Source Breakdown & Assigned To' },
];
const ORDER_KEY = 'win_kpi_order_v5';
const Lbl = ({ children, title }: { children: ReactNode; title?: string }) => <div title={title} style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.06em' }}>{children}</div>;
const Big = ({ children, color }: { children: ReactNode; color: string }) => <div style={{ fontSize: 26, fontWeight: 800, color }}>{children}</div>;
const Sep = () => <div style={{ width: 1, background: 'var(--border)', height: 36 }} />;
const Strip = ({ children, mb = 12 }: { children: ReactNode; mb?: number }) => <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', marginBottom: mb, padding: '12px 16px', background: 'var(--bg)', borderRadius: 10, border: '1px solid var(--border)' }}>{children}</div>;
const dollars = (v: number) => '$' + v.toLocaleString('en-US');
const moneyAxis = { y: { beginAtZero: true, ticks: { callback: (v: Any) => '$' + Number(v).toLocaleString('en-US') } } };

function Detailed({ deals, monthly, loans, onOpen, onMonth, onAdd }: { deals: Any[]; monthly: Record<string, Any>; loans: Any[]; onOpen: (id: string) => void; onMonth: (m: string) => void; onAdd: () => void }) {
  const [sel, setSel] = useState('__all__');
  const [ct, setCt] = useState('all');
  const [order, setOrder] = useState<string[]>(() => { try { const s = JSON.parse(localStorage.getItem(ORDER_KEY) || 'null'); return Array.isArray(s) && s.length === BLOCKS.length ? s : BLOCKS.map(b => b.id); } catch { return BLOCKS.map(b => b.id); } });
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const [projOpen, setProjOpen] = useState(false);
  const A = useMemo(() => K.dealAnalytics(deals, { closeTypeFilter: ct, winfin: loans }), [deals, loans, ct]);
  const PP = useMemo(() => K.projectedPipeline(deals, new Date()), [deals]);
  const months = Object.keys(monthly).sort().reverse();
  const selected = sel !== '__all__' && !monthly[sel] ? '__all__' : sel;
  const agg = useMemo(() => K.aggregateMonthly(selected === '__all__' ? monthly : { [selected]: monthly[selected] }), [monthly, selected]);
  const opsTotal = K.opsTotal(agg);
  const drop = (target: string) => {
    if (!drag || drag === target) return;
    const o = [...order], fi = o.indexOf(drag), ti = o.indexOf(target); if (fi < 0 || ti < 0) return;
    o.splice(fi, 1); o.splice(ti, 0, drag); setOrder(o); lsSet(ORDER_KEY, JSON.stringify(o));
  };
  const projNet = (v: number) => <b style={{ color: v >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtD(v)}</b>;
  const ctLabel = ct === 'all' ? '' : ct === 'Assignment' ? ' — Assignments Only' : ct === 'Settlement' ? ' — Settlements Only' : ' — Financing Only';
  const closedSorted = [...A.closed].sort((a, b) => String(b.actual_close_date || b.closing_date || '').localeCompare(String(a.actual_close_date || a.closing_date || '')));
  const velDays = A.closed.filter(d => d.signing_date && d.actual_close_date).map(d => K.dayDiff(d.signing_date, d.actual_close_date)).filter(x => x > 0);

  const block: Record<string, ReactNode> = {
    projected: <>
      <Strip>
        <div><Lbl>PENDING Deals</Lbl><Big color="var(--navy)">{PP.count}</Big></div><Sep />
        <div><Lbl title="Saved projected fees of deals whose stage is exactly PENDING">Projected Fees</Lbl><Big color="var(--navy)">{fmtD(PP.total)}</Big></div><Sep />
        <div><Lbl title="All deal expenses attached to the PENDING deals — analysis only; the Monthly P&L counts each expense once, in its Paid on month">Deal Expenses</Lbl><Big color="var(--red)">{fmtD(PP.expenses)}</Big></div><Sep />
        <div><Lbl title="Projected fees − deal expenses (PENDING deals only)">Net Projected</Lbl><Big color={PP.net >= 0 ? 'var(--green)' : 'var(--red)'}>{fmtD(PP.net)}</Big></div>
      </Strip>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', margin: '-6px 2px 10px' }}>PENDING deals only · projected-deal analysis — expenses are not deducted again; the Monthly P&amp;L counts each one in its Paid on month.</div>
      <details className="proj-dd" open={projOpen} onToggle={e => setProjOpen((e.target as HTMLDetailsElement).open)}>
        <summary>View projected deals <span>({PP.count})</span></summary>
        {PP.count ? <><div className="proj-list">{PP.deals.map(r => (
          <button key={r.id} type="button" className="proj-row" onClick={() => onOpen(r.id)}><span className="proj-addr">{r.address || '—'}</span>
            <span className="proj-money"><span><em>Fee</em> <b style={{ color: 'var(--navy)' }}>{fmtD(r.fee)}</b></span><span><em>Expenses</em> <b style={{ color: 'var(--red)' }}>{fmtD(r.expenses)}</b></span><span><em>Net</em> {projNet(r.net)}</span></span>
            <span className="proj-meta"><span><em>Signed</em> {r.signing_date ? fmtDate(r.signing_date) : '—'}</span><span><em>Acq. rep</em> {r.acquisition || '—'}</span><span><em>Source</em> {r.lead_source || '—'}</span><span><em>Under contract</em> {r.daysUnderContract == null ? '—' : `${r.daysUnderContract} day${r.daysUnderContract === 1 ? '' : 's'}`}</span></span></button>
        ))}</div>
          <div className="proj-sum"><span>Total of {PP.count} PENDING deal{PP.count === 1 ? '' : 's'}</span><span className="proj-money"><span><em>Fees</em> <b style={{ color: 'var(--navy)' }}>{fmtD(PP.total)}</b></span><span><em>Expenses</em> <b style={{ color: 'var(--red)' }}>{fmtD(PP.expenses)}</b></span><span><em>Net</em> {projNet(PP.net)}</span></span></div></>
          : <div className="empty-state" style={{ padding: 16, textAlign: 'center' }}>No projected deals.</div>}
      </details>
    </>,
    closeddeals: <>
      <Strip mb={14}>
        <div><Lbl>Closed Deals{ctLabel}</Lbl><Big color="var(--navy)">{A.closed.length}</Big></div><Sep />
        <div><Lbl>Gross Revenue</Lbl><Big color="var(--green)">{A.closedGrossTotal ? fmtD(A.closedGrossTotal) : '$0'}</Big></div>
        {ct === 'all' && A.totalRevFromDeals > 0 && <><Sep />
          <div><div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 4 }}>🏠 Winvestment Rev</div><div style={{ fontSize: 20, fontWeight: 800, color: 'var(--green)' }}>{fmtD(A.winvestmentRev)}</div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>Assign {fmtD(A.assignRev)} · Settle {fmtD(A.settleRev)}{A.unspecifiedRev ? ' · No close type ' + fmtD(A.unspecifiedRev) : ''}</div></div>
          {A.totalWinFinRev > 0 && <><Sep /><div><div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 4 }}>🏦 WinFin Rev</div><div style={{ fontSize: 20, fontWeight: 800, color: '#b45309' }}>{fmtD(A.totalWinFinRev)}</div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>{A.financeRev > 0 ? 'Deal fin. ' + fmtD(A.financeRev) + (A.wfRev.revenue > 0 ? ' · ' : '') : ''}{A.wfRev.revenue > 0 ? 'WinFin loans ' + fmtD(A.wfRev.revenue) : ''}</div></div></>}
        </>}
        <Sep /><div><Lbl>Deal Expenses</Lbl><Big color="var(--red)">{A.closedExpTotal ? fmtD(A.closedExpTotal) : '$0'}</Big></div>
        <Sep /><div><Lbl>Net Profit</Lbl><Big color={A.closedGrossTotal - A.closedExpTotal >= 0 ? 'var(--green)' : 'var(--red)'}>{fmtD(A.closedGrossTotal - A.closedExpTotal)}</Big></div>
        <div style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>{A.closedMissingCloseDate ? <span style={{ color: 'var(--amber)', fontWeight: 700 }}>⚠ {A.closedMissingCloseDate} without actual close date · </span> : null}Sorted newest first · Click to open</div>
      </Strip>
      {A.closed.length ? <div style={{ overflowX: 'auto' }}><table className="dt"><thead><tr><th>#</th><th>Address</th><th>Deal Type</th><th>Close Type</th><th>Gross Revenue</th><th>Expenses</th><th>Net</th><th>Close Date</th></tr></thead><tbody>
        {closedSorted.map((d, i) => { const CM = K.closedRowMoney(d); const cd = d.actual_close_date || d.closing_date || ''; return (
          <tr key={d.id} onClick={() => onOpen(d.id)} style={{ cursor: 'pointer' }}><td style={{ color: 'var(--text-muted)', fontWeight: 700 }}>{i + 1}</td><td style={{ fontWeight: 700 }}>{d.address || '—'}</td><td><TypeBadgeLg t={d.deal_type} /></td>
            <td>{d.close_type ? <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 20, ...(d.close_type === 'Settlement' ? { background: '#ede9fe', color: '#7c3aed' } : { background: '#dcfce7', color: '#16a34a' }) }}>{d.close_type === 'Settlement' ? '💼 Settlement' : '📄 Assignment'}</span> : <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>—</span>}
              {d.close_type === 'Settlement' && d.settlement_reason && <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>{d.settlement_reason}</div>}
              {d.financing_provided === 'Yes' && +d.financing_profit > 0 && <div style={{ marginTop: 3 }}><span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 20, background: '#fef3c7', color: '#b45309' }}>💰 +{fmtD(+d.financing_profit)} Financing</span></div>}</td>
            <td>{CM.dealRev > 0 ? <span style={{ color: 'var(--green)', fontWeight: 800 }}>{fmtD(CM.dealRev)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
            <td>{CM.expSum ? <span style={{ color: 'var(--red)' }}>{fmtD(CM.expSum)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
            <td>{CM.dealRev || CM.expSum ? <span style={{ fontWeight: 800, color: CM.net >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtD(CM.net)}</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
            <td style={{ fontSize: 11 }}>{cd ? fmtDate(cd) : '—'}</td></tr>
        ); })}
      </tbody></table></div> : <div className="empty-state" style={{ padding: 24, textAlign: 'center' }}>No closed deals yet.</div>}
    </>,
    velocity: <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 10, marginBottom: 16 }}>
        {([['tn', '#e8eef7', '⚡', velDays.length ? Math.round(velDays.reduce((a, b) => a + b, 0) / velDays.length) + 'd' : '—', undefined, 'Avg Days to Close'],
          ['tr', '#fee2e2', '✖', A.dead.length, 'var(--red)', 'Dead Deals'], ['ta', '#fef3c7', '📄', A.cancelSent, 'var(--amber)', 'Cancel Agreements Sent'],
          ['ta', '#fef3c7', '📝', A.cancelSigned, 'var(--amber)', 'Fully Signed Cancellations'], ['tg', '#dcfce7', '✅', A.allFunded, 'var(--green)', 'All Parties Funded'],
          ['tp', '#ede9fe', '⚠️', A.fundedPartial, 'var(--purple)', 'Partially Funded']] as const).map(([cls, bg, ic, v, col, l]) => (
          <div key={l} className={`tile ${cls}`}><div className="tile-icon" style={{ background: bg }}>{ic}</div><div style={{ fontSize: 22, fontWeight: 800, color: col }}>{v}</div><div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{l}</div></div>
        ))}
      </div>
      <div className="kpi-2col">
        <div className="tbl-card" style={{ marginBottom: 0 }}><div className="tbl-card-header"><h3>📊 Source Performance Intelligence</h3><span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Close rate · avg days · dead rate</span></div>
          {A.srcEntries.length ? <><div style={{ overflowX: 'auto' }}><table className="dt"><thead><tr><th>Source</th><th>Total</th><th>Active</th><th>Closed</th><th>Dead</th><th>Close%</th><th>Dead%</th><th>Avg Days★</th><th>Avg Profit</th></tr></thead><tbody>
            {A.srcEntries.map(([s, v], i) => { const cr = v.total ? Math.round(v.closed / v.total * 100) : 0, dr = v.total ? Math.round(v.dead / v.total * 100) : 0;
              const ad = v.closeDays.length ? Math.round(v.closeDays.reduce((a: number, b: number) => a + b, 0) / v.closeDays.length) : null, ap = v.closed && v.profit ? Math.round(v.profit / v.closed) : null;
              return <tr key={s}><td><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: COLORS[i % COLORS.length], marginRight: 5 }} /><strong>{s}</strong></td><td>{v.total}</td><td style={{ color: 'var(--amber)' }}>{v.active}</td><td style={{ color: 'var(--green)', fontWeight: 700 }}>{v.closed}</td><td style={{ color: 'var(--red)' }}>{v.dead}</td>
                <td style={{ fontWeight: 700, color: cr >= 50 ? 'var(--green)' : cr >= 25 ? 'var(--amber)' : 'var(--red)' }}>{cr}%</td><td style={{ color: dr > 50 ? 'var(--red)' : dr > 25 ? 'var(--amber)' : 'var(--text-muted)' }}>{dr}%</td>
                <td style={{ fontWeight: 700, color: 'var(--navy)' }}>{ad ? ad + 'd' : '—'}</td><td style={{ color: 'var(--green)' }}>{ap ? dollars(ap) : '—'}</td></tr>; })}
          </tbody></table></div><div style={{ fontSize: 10, color: 'var(--text-muted)', padding: '6px 12px' }}>★ Days from signed date to actual close date</div></>
            : <div className="empty-state" style={{ padding: 16 }}>No lead source data yet — fill in Lead Source field on deals.</div>}
        </div>
        <div className="chart-card"><div className="chart-title">⏱ Avg Days to Close by Source</div>
          <ChartBox height={220} empty="No closed deals with contract dates yet" config={A.velSrcEntries.length ? { type: 'bar', data: { labels: A.velSrcEntries.map(([s]) => s), datasets: [{ label: 'Avg Days to Close', data: A.velSrcEntries.map(([, d]) => d), backgroundColor: A.velSrcEntries.map((_, i) => `hsl(${200 + i * 30},70%,50%)`), borderRadius: 4 }] },
            options: { indexAxis: 'y', responsive: true, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx: Any) => `${ctx.parsed.x} days (${A.velSrcEntries[ctx.dataIndex][2]} closed deals)` } } }, scales: { x: { beginAtZero: true, title: { display: true, text: 'Days', font: { size: 10 } } } } } } as ChartConfiguration : null} /></div>
      </div>
    </>,
    acq: <>
      <p className="sec-label" style={{ marginBottom: 8 }}>🏆 Acquisition Leaderboard</p>
      <div className="kpi-2col">
        <div className="tbl-card" style={{ marginBottom: 0 }}><div className="tbl-card-header"><h3>Who&apos;s Getting the Deals</h3><span style={{ fontSize: 10, color: 'var(--text-muted)' }}>All-time · sorted by total</span></div>
          {A.acqEntries.length ? <table className="dt"><thead><tr><th>#</th><th>Person</th><th>Total</th><th>Active</th><th>Closed</th><th>Close%</th><th>Profit</th></tr></thead><tbody>
            {A.acqEntries.map(([s, v], i) => { const r = v.total ? Math.round(v.closed / v.total * 100) : 0; return <tr key={s}><td><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: ['#1c4587', '#7c3aed', '#0891b2', '#d97706', '#16a34a', '#dc2626', '#374151'][i % 7] }} /></td><td style={{ fontWeight: 700 }}>{s}</td><td>{v.total}</td><td style={{ color: 'var(--amber)' }}>{v.active}</td><td style={{ color: 'var(--green)', fontWeight: 700 }}>{v.closed}</td><td style={{ fontWeight: 700, color: r >= 50 ? 'var(--green)' : r >= 25 ? 'var(--amber)' : 'var(--red)' }}>{r}%</td><td style={{ color: 'var(--green)' }}>{v.profit ? dollars(Math.round(v.profit)) : '—'}</td></tr>; })}
          </tbody></table> : <div className="empty-state" style={{ padding: 16 }}>No data — fill in Acquisition field on deals.</div>}
        </div>
        <div className="chart-card"><div className="chart-title">📊 Deals by Acquisition Rep</div>
          <ChartBox height={220} config={A.acqEntries.length ? { type: 'bar', data: { labels: A.acqEntries.map(([s]) => s), datasets: [
            { label: 'Total', data: A.acqEntries.map(([, v]) => v.total), backgroundColor: 'rgba(28,69,135,.7)', borderRadius: 4 },
            { label: 'Closed', data: A.acqEntries.map(([, v]) => v.closed), backgroundColor: 'rgba(22,163,74,.8)', borderRadius: 4 },
            { label: 'Active', data: A.acqEntries.map(([, v]) => v.active), backgroundColor: 'rgba(217,119,6,.6)', borderRadius: 4 }] },
            options: { responsive: true, plugins: { legend: { position: 'top', labels: { font: { size: 11 } } } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } } : null} /></div>
      </div>
    </>,
    charts: <div className="chart-grid">
      <div className="chart-card"><div className="chart-title">📊 Deals Closed by Month</div>
        <ChartBox config={A.months.length ? { type: 'bar', data: { labels: A.months, datasets: [{ label: 'Deals Closed', data: A.months.map(m => A.monthMap[m]), backgroundColor: 'rgba(22,163,74,.7)', borderRadius: 4 }] }, options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } } : null} /></div>
      <div className="chart-card"><div className="chart-title">🎯 Deals by Source</div>
        <ChartBox config={A.srcEntries.length ? { type: 'doughnut', data: { labels: A.srcEntries.map(([s]) => s), datasets: [{ data: A.srcEntries.map(([, v]) => v.total), backgroundColor: COLORS.slice(0, A.srcEntries.length), borderWidth: 2 }] }, options: { responsive: true, plugins: { legend: { position: 'right', labels: { font: { size: 11 } } } } } } : null} /></div>
    </div>,
    tables: <div className="kpi-2col">
      <div className="tbl-card" style={{ marginBottom: 0 }}><div className="tbl-card-header"><h3>Lead Source Breakdown</h3></div>
        {A.srcEntries.length ? <table className="dt"><thead><tr><th>Source</th><th>Total</th><th>Closed</th><th>Dead</th><th>Profit</th></tr></thead><tbody>{A.srcEntries.map(([s, v]) => <tr key={s}><td style={{ fontWeight: 600 }}>{s}</td><td>{v.total}</td><td style={{ color: 'var(--green)', fontWeight: 700 }}>{v.closed}</td><td style={{ color: 'var(--red)' }}>{v.dead}</td><td style={{ color: 'var(--green)' }}>{v.profit ? fmtD(v.profit) : '—'}</td></tr>)}</tbody></table> : <div className="empty-state" style={{ padding: 16 }}>No data.</div>}</div>
      <div className="tbl-card" style={{ marginBottom: 0 }}><div className="tbl-card-header"><h3>Assigned To</h3></div>
        {A.assignEntries.length ? <table className="dt"><thead><tr><th>Person</th><th>Deals</th><th>Closed</th></tr></thead><tbody>{A.assignEntries.map(([s, v]) => <tr key={s}><td style={{ fontWeight: 600 }}>{s}</td><td>{v.total}</td><td style={{ color: 'var(--green)', fontWeight: 700 }}>{v.closed}</td></tr>)}</tbody></table> : <div className="empty-state" style={{ padding: 16 }}>No data.</div>}</div>
    </div>,
  };

  // targets for one selected month
  let targets: ReactNode = null;
  if (selected !== '__all__') {
    const a1 = K.aggregateMonthly({ [selected]: monthly[selected] });
    const prog = K.targetProgress(monthly[selected].targets || null, { revenue: a1.revenue, net_profit: K.monthlyNetProfit(a1), deals_closed: a1.closed, contracts: a1.contracts, lead_spend_budget: a1.spend });
    const fv = (p: typeof prog[number], v: number | null) => (v === null ? '—' : p.money ? fmtD(v) : fmt(v));
    targets = !prog.length ? <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '10px 14px', border: '1px dashed var(--border)', borderRadius: 10 }}>🎯 No targets set for {selected} — add them with <strong>✏ Edit</strong> on this month&apos;s report.</div>
      : <><p className="sec-label" style={{ marginBottom: 8 }}>🎯 Targets — {selected}</p><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(180px,1fr))', gap: 10 }}>{prog.map(p => {
        const pct = p.pct === null ? 0 : Math.max(0, Math.min(100, p.better === 'higher' ? p.pct : (p.actual! <= p.target ? 100 : p.target / p.actual! * 100)));
        const col = p.met === null ? 'var(--text-muted)' : p.met ? 'var(--green)' : 'var(--red)';
        return <div key={p.key} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{p.label}<span style={{ color: col }}>{p.met === null ? '—' : p.met ? '✓ on target' : '✗ off target'}</span></div>
          <div style={{ fontSize: 18, fontWeight: 800, margin: '4px 0' }}>{fv(p, p.actual)} <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)' }}>/ {fv(p, p.target)}{p.better === 'lower' ? ' max' : ''}</span></div>
          <div style={{ height: 6, background: 'var(--bg)', borderRadius: 4, overflow: 'hidden' }}><div style={{ height: '100%', width: `${pct}%`, background: col }} /></div></div>;
      })}</div></>;
  }
  const chs = Object.entries(agg.channels);
  const tot = K.channelTotals(agg.channels);
  const chNames = Object.keys(agg.channels);
  const trendMonths = Object.keys(monthly).sort();
  const opsCard = (emoji: string, label: string, total: number, entries: Any[]) => (
    <div style={{ background: 'var(--bg)', padding: 12, borderRadius: 8, border: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}><div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{emoji} {label}</div><div style={{ fontSize: 17, fontWeight: 800 }}>{fmtD(total)}</div></div>
      {entries.some(e => e.amount) && <div style={{ borderTop: '1px solid var(--border)', paddingTop: 6, marginTop: 2 }}>{entries.filter(e => e.amount).map((e, i) => <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '2px 0', borderBottom: '1px solid var(--border)' }}><span style={{ color: 'var(--text-muted)' }}>{e.name || e.deal || '—'}{e.type ? ` — ${e.type}` : ''}</span><span style={{ fontWeight: 700 }}>{fmtD(e.amount)}</span></div>)}</div>}
    </div>
  );

  return (
    <div>
      <div>{order.map(id => { const def = BLOCKS.find(b => b.id === id); if (!def) return null; return (
        <div key={id} className={`kpi-block${over === id ? ' drag-over' : ''}`} draggable style={drag === id ? { opacity: .5 } : undefined}
          onDragStart={e => { setDrag(id); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }}
          onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(id); }} onDragLeave={() => setOver(o => (o === id ? null : o))}
          onDrop={e => { e.preventDefault(); setOver(null); drop(id); }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}><div className="drag-handle" title="Drag to reorder">⠿⠿ {def.label}</div></div>
          {block[id]}
        </div>
      ); })}</div>
      <div className="kpi-controls">
        <div style={{ fontSize: 13, fontWeight: 800 }}>📊 Monthly Report:</div>
        <select className="filter-select" value={selected} onChange={e => setSel(e.target.value)} style={{ fontWeight: 700, minWidth: 150 }}><option value="__all__">All Time</option>{months.map(m => <option key={m} value={m}>{m}</option>)}</select>
        <button className="btn btn-primary btn-sm" onClick={onAdd}>+ Add Monthly Report</button>
        {selected !== '__all__' && <button className="btn btn-secondary btn-sm" onClick={() => onMonth(selected)}>✏ Edit</button>}
        <div style={{ width: 1, background: 'var(--border)', height: 22, margin: '0 4px' }} />
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>Revenue Type:</div>
        <select className="filter-select" value={ct} onChange={e => setCt(e.target.value)} style={{ fontWeight: 700, minWidth: 150 }}>
          <option value="all">All Revenue</option><option value="Assignment">📄 Assignments Only</option><option value="Settlement">💼 Settlements Only</option><option value="Financing">💰 Financing Only</option>
        </select>
        <div style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>{selected === '__all__' ? `${months.length} month(s)` : ''}</div>
      </div>
      {targets && <div style={{ marginBottom: 20 }}>{targets}</div>}
      <div className="tbl-card" style={{ marginBottom: 20 }}><div className="tbl-card-header"><h3>📡 Channel Performance</h3></div>
        {chs.length ? <div style={{ overflowX: 'auto' }}><table className="dt"><thead><tr><th>Channel</th><th>Spend</th><th>Leads</th><th>Offers</th><th>Contracts</th><th>Closed</th><th>Revenue</th><th>CPL</th><th>CPD</th><th>ROI</th><th>L→Cl%</th></tr></thead><tbody>
          {chs.map(([c, d], i) => { const m = K.channelMetrics(d); return <tr key={c}><td><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: '50%', background: COLORS[i % COLORS.length], marginRight: 5 }} /><strong>{c}</strong></td><td>{fmtD(d.spend)}</td><td>{fmt(d.leads)}</td><td>{fmt(d.offers)}</td><td>{fmt(d.contracts)}</td><td>{fmt(d.closed)}</td><td style={{ color: 'var(--green)', fontWeight: 700 }}>{fmtD(d.revenue)}</td><td>{d.leads ? fmtD(m.cpl) : '—'}</td><td>{d.closed ? fmtD(m.cpd) : '—'}</td><td style={{ color: m.roi > 0 ? 'var(--green)' : m.roi < 0 ? 'var(--red)' : 'var(--text-muted)', fontWeight: 700 }}>{d.spend ? fmtPct(m.roi) : '—'}</td><td>{d.leads ? fmtPct(m.l2c) : '—'}</td></tr>; })}
          <tr style={{ background: 'var(--navy-light)', fontWeight: 700 }}><td>TOTAL</td><td>{fmtD(tot.spend)}</td><td>{fmt(tot.leads)}</td><td>{fmt(tot.offers)}</td><td>{fmt(tot.contracts)}</td><td>{fmt(tot.closed)}</td><td style={{ color: 'var(--green)' }}>{fmtD(tot.revenue)}</td><td>{tot.leads ? fmtD(tot.spend / tot.leads) : '—'}</td><td>{tot.closed ? fmtD(tot.spend / tot.closed) : '—'}</td><td style={{ color: tot.roi >= 0 ? 'var(--green)' : 'var(--red)' }}>{tot.spend ? fmtPct(tot.roi) : '—'}</td><td>{tot.leads ? fmtPct(tot.closed / tot.leads * 100) : '—'}</td></tr>
        </tbody></table></div> : <div className="empty-state">No channel data.</div>}
      </div>
      {opsTotal > 0 && <div className="tbl-card" style={{ marginBottom: 20 }}><div className="tbl-card-header"><h3>⚙ Operations</h3></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 10, padding: 4 }}>
          {agg.ops.salaries ? opsCard('💼', 'Salaries', agg.ops.salaries, agg.opEntries.salary_entries) : null}
          {agg.ops.systems ? opsCard('💻', 'Systems / Software', agg.ops.systems, agg.opEntries.system_entries) : null}
          {agg.ops.property_exp ? opsCard('🏠', 'Property Expenses', agg.ops.property_exp, agg.opEntries.prop_entries) : null}
          <div style={{ background: 'var(--red-light)', padding: 12, borderRadius: 8, border: '1px solid #fecaca' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--red)', textTransform: 'uppercase', marginBottom: 4 }}>📊 Total Expenses</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--red)' }}>{fmtD(opsTotal)}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Deal expenses are tracked per-deal — enter monthly totals here to avoid double-counting</div>
          </div>
        </div></div>}
      <p className="sec-label">Analytics Charts</p>
      <div className="chart-grid" style={{ marginBottom: 20 }}>
        <div className="chart-card"><div className="chart-title">💰 Spend vs Revenue by Channel</div>
          <ChartBox config={chNames.length ? { type: 'bar', data: { labels: chNames, datasets: [{ label: 'Spend', data: chNames.map(c => agg.channels[c].spend), backgroundColor: 'rgba(220,38,38,.7)', borderRadius: 4 }, { label: 'Revenue', data: chNames.map(c => agg.channels[c].revenue), backgroundColor: 'rgba(22,163,74,.7)', borderRadius: 4 }] }, options: { responsive: true, plugins: { legend: { position: 'top', labels: { font: { size: 11 } } } }, scales: moneyAxis } } : null} /></div>
        <div className="chart-card"><div className="chart-title">📈 Monthly Revenue Trend</div>
          <ChartBox config={trendMonths.length > 1 ? { type: 'line', data: { labels: trendMonths, datasets: [
            { label: 'Revenue', data: trendMonths.map(m => Object.values((monthly[m].channels || {}) as Record<string, Any>).reduce((s, c) => s + (+c.revenue || 0), 0)), borderColor: '#16a34a', backgroundColor: 'rgba(22,163,74,.1)', fill: true, tension: .35, pointRadius: 4 },
            { label: 'Spend', data: trendMonths.map(m => Object.values((monthly[m].channels || {}) as Record<string, Any>).reduce((s, c) => s + (+c.spend || 0), 0)), borderColor: '#dc2626', backgroundColor: 'rgba(220,38,38,.07)', fill: true, tension: .35, pointRadius: 4 }] },
            options: { responsive: true, plugins: { legend: { position: 'top', labels: { font: { size: 11 } } } }, scales: moneyAxis } } : null} /></div>
      </div>
      <details style={{ marginBottom: 20 }}><summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>More charts</summary>
        <div className="chart-grid" style={{ marginTop: 10 }}>
          <div className="chart-card"><div className="chart-title">📊 Cost per Lead by Channel</div>
            <ChartBox config={chNames.length ? { type: 'bar', data: { labels: chNames, datasets: [{ label: 'Cost per Lead ($)', data: chNames.map(c => agg.channels[c].leads ? +(agg.channels[c].spend / agg.channels[c].leads).toFixed(0) : 0), backgroundColor: COLORS.slice(0, chNames.length), borderRadius: 4 }] }, options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { callback: (v: Any) => '$' + v } } } } } : null} /></div>
          <div className="chart-card"><div className="chart-title">🔻 Lead Funnel by Channel</div>
            <ChartBox config={chNames.length ? { type: 'bar', data: { labels: chNames, datasets: [{ label: 'Leads', data: chNames.map(c => agg.channels[c].leads), backgroundColor: 'rgba(28,69,135,.6)', borderRadius: 2 }, { label: 'Contracts', data: chNames.map(c => agg.channels[c].contracts), backgroundColor: 'rgba(8,145,178,.6)', borderRadius: 2 }, { label: 'Closed', data: chNames.map(c => agg.channels[c].closed), backgroundColor: 'rgba(22,163,74,.8)', borderRadius: 2 }] }, options: { responsive: true, plugins: { legend: { position: 'top', labels: { font: { size: 11 } } } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } } : null} /></div>
        </div>
      </details>
      <div className="tbl-card"><div className="tbl-card-header"><h3>📅 All Monthly Reports</h3><button className="btn btn-primary btn-sm" onClick={onAdd}>+ Add</button></div>
        {months.length ? <div style={{ overflowX: 'auto' }}><table className="dt"><thead><tr><th>Month</th><th>Spend</th><th>Report Rev</th><th>Deal Rev</th><th>Report − Deal</th><th>Net Profit</th><th>Leads</th><th>Contracts</th><th>Closed</th><th>ROI</th><th>Payouts</th><th>Net After Payouts</th><th></th></tr></thead><tbody>
          {months.map(m => { const R = K.monthRow(monthly[m]); const DR = K.periodDealRevenue(deals, m); const diff = R.agg.revenue - DR.revenue; return (
            <tr key={m} onClick={() => onMonth(m)} style={{ cursor: 'pointer' }}><td style={{ fontWeight: 800 }}>{m}</td><td>{fmtD(R.agg.spend)}</td><td style={{ color: 'var(--green)', fontWeight: 700 }}>{fmtD(R.agg.revenue)}</td><td>{fmtD(DR.revenue)}</td>
              <td style={{ fontWeight: 700, color: diff === 0 ? 'var(--green)' : 'var(--amber)' }}>{fmtD(diff)}</td><td style={{ fontWeight: 700, color: R.profit >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtD(R.profit)}</td>
              <td>{fmt(R.agg.leads)}</td><td>{fmt(R.agg.contracts)}</td><td>{fmt(R.agg.closed)}</td><td>{R.agg.spend ? fmtPct((R.agg.revenue - R.agg.spend) / R.agg.spend * 100) : '—'}</td>
              <td style={{ fontWeight: 700, color: 'var(--navy)' }} title={R.payouts.map((p: Any) => `${p.name}: ${fmtD(p.amount)}`).join(' | ')}>{R.totalPayout ? fmtD(R.totalPayout) : '—'}</td>
              <td style={{ fontWeight: 800, color: R.netAfterPayouts >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtD(R.netAfterPayouts)}</td>
              <td><button className="btn btn-secondary btn-sm" onClick={e => { e.stopPropagation(); onMonth(m); }}>✏ Edit</button></td></tr>
          ); })}
        </tbody></table></div> : <div className="empty-state">No reports yet.</div>}
      </div>
    </div>
  );
}
