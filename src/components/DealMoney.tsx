'use client';
// Deal panel: deal expenses (everyone, as in the old app), and for admins the buyer-financing fields and the
// deal net + partner split ("Review expenses & split" in the old app). The KPI Dashboard and Monthly P&L read
// these: expenses count in their Paid on month, the split decides Partner Distributions.
import { useState } from 'react';
import type { Deal } from '@/lib/dealModel';
import type { Me } from './TrackerApp';
import { useCollection } from '@/lib/useCollection';
import { DEFAULT_SPLIT, EXPENSE_CATEGORIES, dealSplit, expensePaidOn, money, splitValid } from '@/lib/kpiCalc';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const fmtD = (n: number) => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const todayYmd = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Problems that block saving: every expense with an amount, description or category needs a Paid on date; a split must total 100%. */
export function moneyProblems(d: Deal): string[] {
  const out: string[] = [];
  const exps = Array.isArray(d.expenses) ? (d.expenses as Any[]) : [];
  if (exps.some(e => e && (money(e.amount) || String(e.description || '').trim() || e.category) && (e.paid_on_cleared || !expensePaidOn(e)))) out.push('enter the Paid on date for every deal expense');
  const sp = d.split as Any;
  if (sp && Array.isArray(sp.parts) && !splitValid(sp.parts)) out.push('the partner split must total 100% with one business share');
  return out;
}
/** Drop blank expense rows and store amounts as numbers before saving. */
export function cleanExpenses(d: Deal): Deal {
  if (!Array.isArray(d.expenses)) return d;
  const expenses = (d.expenses as Any[]).filter(e => e && (money(e.amount) || String(e.description || '').trim() || e.category)).map(e => { const { paid_on_cleared: _c, ...rest } = e; void _c; return { ...rest, amount: money(e.amount) }; });
  return { ...d, expenses };
}

export function DealExpenses({ d, setD }: { d: Deal; setD: (f: (x: Deal) => Deal) => void }) {
  const exps: Any[] = Array.isArray(d.expenses) ? (d.expenses as Any[]) : [];
  const total = exps.reduce((t, e) => t + money(e && e.amount), 0);
  const put = (list: Any[]) => setD(x => ({ ...x, expenses: list }));
  const edit = (i: number, k: string, v: unknown) => put(exps.map((e, j) => {
    if (j !== i) return e;
    if (k === 'paid_on') { const n = { ...e, paid_on: v }; delete n.paid_on_default; if (v) delete n.paid_on_cleared; else n.paid_on_cleared = true; return n; }
    return { ...e, [k]: v };
  }));
  const add = () => put([...exps, { id: newId(), category: '', description: '', amount: '', paid_on: todayYmd(), created_at: new Date().toISOString() }]);
  return (
    <div className="sec">
      <h3 style={{ display: 'flex', justifyContent: 'space-between' }}><span>Deal expenses <span style={{ textTransform: 'none', fontWeight: 500 }}>(TC, notary, photos, cleaning, vendors…)</span></span><span>{exps.length ? `Total ${fmtD(total)}` : ''}</span></h3>
      {exps.length ? (
        <div className="exp-list">
          {exps.map((e, i) => {
            const paid = e.paid_on_cleared ? '' : expensePaidOn(e), dflt = !!(e.paid_on_default || !e.paid_on);
            return (
              <div key={e.id || i} className="exp-row">
                <select aria-label="Category" value={e.category || ''} onChange={ev => edit(i, 'category', ev.target.value)}>
                  {['', ...EXPENSE_CATEGORIES, ...(e.category && !EXPENSE_CATEGORIES.includes(e.category) ? [e.category] : [])].map(c => <option key={c} value={c}>{c || '— Category —'}</option>)}
                </select>
                <input aria-label="What was it for?" placeholder="What was it for?" value={e.description || ''} maxLength={200} onChange={ev => edit(i, 'description', ev.target.value)} />
                <input aria-label="Amount" className="exp-amt" inputMode="decimal" placeholder="$0" value={String(e.amount ?? '')} onChange={ev => edit(i, 'amount', ev.target.value.replace(/[^0-9.]/g, ''))} />
                <label className={`exp-paid ${!paid ? 'miss' : ''}`} title={`Paid on: the month this expense counts in on the KPI Dashboard and P&L${dflt && paid ? ' (taken from the day it was entered)' : ''}`}>
                  Paid on <input type="date" value={paid && YMD.test(paid) ? paid : ''} onChange={ev => edit(i, 'paid_on', ev.target.value)} className={dflt ? 'dflt' : ''} />
                </label>
                <button type="button" className="na" aria-label="Delete this expense" title="Delete this expense" onClick={() => put(exps.filter((_, j) => j !== i))}>✕</button>
              </div>
            );
          })}
        </div>
      ) : <div className="panel-note">No deal expenses yet. Marketing spend goes in Monthly Inputs, not here.</div>}
      <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={add}>+ Add expense</button>
    </div>
  );
}

const FIN = [
  { k: 'financing_amount', label: 'Loan Amount ($)' },
  { k: 'financing_profit', label: 'Financing Revenue ($)' },
];

/** Admins only: financing to the buyer, deal net profit and the partner split. */
export function DealSplit({ d, setD, me }: { d: Deal; setD: (f: (x: Deal) => Deal) => void; me: Me }) {
  const loans = useCollection(me.role === 'admin' ? 'winfin' : '__none__').items;
  const sp = d.split as Any;
  const confirmed = !!(sp && Array.isArray(sp.parts));
  const [draft, setDraft] = useState<Any[]>(() => JSON.parse(JSON.stringify(confirmed && splitValid(sp.parts) ? sp.parts : DEFAULT_SPLIT)));
  const [pctText, setPctText] = useState<Record<number, string>>({});
  if (me.role !== 'admin') return null;
  const linked = loans.some(l => l && String(l.deal_id) === String(d.id));
  const fin = String(d.financing_provided || '');
  const parts = confirmed ? sp.parts : draft;
  const s = dealSplit({ ...d, split: { parts } }, { linked });
  const ok = splitValid(parts);
  const totalPct = Math.round(parts.reduce((t: number, p: Any) => t + (+p.pct || 0), 0) * 100) / 100;
  const setPct = (i: number, raw: string) => {
    const v = raw.replace(/[^0-9.]/g, '');
    setPctText(t => ({ ...t, [i]: v }));
    const next = parts.map((p: Any, j: number) => (j === i ? { ...p, pct: money(v) } : p));
    if (confirmed) setD(x => ({ ...x, split: { ...(x.split as Any), parts: next, at: new Date().toISOString(), by: me.name } }));
    else setDraft(next);
  };
  const reset = () => {
    setPctText({});
    const def = JSON.parse(JSON.stringify(DEFAULT_SPLIT));
    if (confirmed) setD(x => ({ ...x, split: { ...(x.split as Any), parts: def, at: new Date().toISOString(), by: me.name } })); else setDraft(def);
  };
  const confirm = () => setD(x => ({ ...x, split: { at: new Date().toISOString(), by: me.name, parts: JSON.parse(JSON.stringify(draft)) } }));
  const pAmt = (p: Any) => (!ok ? '—' : fmtD(p.business ? s.business : ((s.partners as Any[]).find(x => x.key === p.key && x.name === p.name) || {}).amount || 0));

  return (
    <>
      <div className="sec">
        <h3>Financing to the buyer</h3>
        <div className="grid">
          <div className="fld"><label htmlFor="f-financing_provided">Did we provide financing?</label>
            <select id="f-financing_provided" value={fin} onChange={e => { const v = e.target.value; setD(x => (v === 'Yes' ? { ...x, financing_provided: v } : { ...x, financing_provided: '', financing_amount: '', financing_profit: '', financing_notes: '' })); }}>
              <option value="">No</option><option value="Yes">Yes, we provided financing</option>
            </select></div>
          {fin === 'Yes' && FIN.map(f => (
            <div key={f.k} className="fld"><label htmlFor={`f-${f.k}`}>{f.label}</label>
              <input id={`f-${f.k}`} inputMode="decimal" value={String(d[f.k] ?? '')} onChange={e => { const v = e.target.value.replace(/[^0-9.]/g, ''); setD(x => ({ ...x, [f.k]: v })); }} /></div>
          ))}
          {fin === 'Yes' && <div className="fld full"><label htmlFor="f-financing_notes">Financing Notes</label>
            <input id="f-financing_notes" placeholder="e.g. 12% interest, 24-month term" value={String(d.financing_notes ?? '')} onChange={e => setD(x => ({ ...x, financing_notes: e.target.value }))} /></div>}
        </div>
      </div>

      <div className="sec split-box">
        <h3>Deal net &amp; partner split</h3>
        <div className="own-kv"><span>Gross deal profit (Actual Profit + Financing Revenue){linked ? ' · financing counted in WinFin' : ''}</span><b>{fmtD(s.gross)}</b></div>
        <div className="own-kv"><span>− Deal expenses</span><b>{fmtD(s.expenses)}</b></div>
        <div className="own-kv"><span>= Deal net profit</span><b style={{ color: s.net < 0 ? 'var(--red)' : 'var(--green)' }}>{fmtD(s.net)}</b></div>
        <table className="split-t"><tbody>
          {parts.map((p: Any, i: number) => (
            <tr key={p.key || p.name}>
              <td>{p.name}{p.business ? <span className="muted small"> (retained)</span> : null}</td>
              <td><input aria-label={`${p.name} %`} inputMode="decimal" value={pctText[i] ?? String(p.pct)} onChange={e => setPct(i, e.target.value)} onBlur={() => setPctText(t => { const n = { ...t }; delete n[i]; return n; })} /> %</td>
              <td className="num">{pAmt(p)}</td>
            </tr>
          ))}
        </tbody></table>
        <div className="small" style={{ marginTop: 6 }}>
          {ok ? <>Total 100% ✓{s.net < 0 ? <span className="late"> · losing deal: partners get $0, the business absorbs the loss</span> : null}</>
            : <span className="late"><b>Shares add up to {totalPct}%. They must total 100%.</b></span>}
        </div>
        <div className="split-act">
          {confirmed
            ? <span className="okc small">✓ Split confirmed{sp.by ? ` by ${sp.by}` : ''}{sp.at ? ` on ${new Date(sp.at).toLocaleDateString()}` : ''}. Changes save with the deal.</span>
            : <><span className="small late">Not confirmed: Partner Distributions count $0 for this deal until you confirm.</span>
                <button type="button" className="btn sm primary" disabled={!ok} onClick={confirm}>Confirm split</button></>}
          <button type="button" className="btn sm" onClick={reset}>Reset to 25 / 25 / 25 / 25</button>
        </div>
      </div>
    </>
  );
}
