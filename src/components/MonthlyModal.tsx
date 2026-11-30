'use client';
// Monthly Inputs: marketing by channel, salaries, systems (with recurring payments), property expenses,
// targets and other payouts for one month, plus the month's deal activity shown live (never copied in).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState } from 'react';
import { LgModal } from './DealTools';
import { useConfirm } from './TeamKpi';
import * as K from '@/lib/kpiCalc';
import * as RC from '@/lib/recurring';
import * as MS from '@/lib/monthSync';
import { newId } from '@/lib/useCollection';

type Any = any;
export const fmtD = (n: number | null | undefined) => (n ? '$' + Math.round(n).toLocaleString('en-US') : '$0');
const thisMonth = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; };
const CH_FIELDS = ['spend', 'leads', 'offers', 'contracts', 'closed', 'revenue'] as const;
type ChVals = Record<string, Record<string, string>>;
interface Sys { key: string; name: string; amount: string; note: string; recurring_id?: string; vendor?: string; repeat?: boolean; auto?: boolean }
const PARTNER_RE = /\b(kevin|jacob|jake|boaz|bo)\b/i;
const partnerName = (v: string) => { const s = String(v || '').trim(); return PARTNER_RE.test(s) ? s : ''; };
const str = (v: unknown) => (v === undefined || v === null || v === 0 || v === '' ? '' : String(v));
let seq = 0;
const k = () => 'r' + (++seq);

export interface MonthlyModalProps {
  month: string | null; presetMonth?: string;
  monthly: Record<string, Any>; deals: Any[]; loans: Any[];
  channels: string[]; addChannel: (name: string) => Promise<string | null>; removeChannel: (name: string) => Promise<string | null>;
  rules: RC.RecurringRule[]; saveRule: (r: RC.RecurringRule) => Promise<string | null>;
  saveMonth: (month: string, data: Any) => Promise<string | null>; deleteMonth: (month: string) => Promise<string | null>;
  onOpenDeal: (id: string) => void; onClose: () => void; say: (m: string) => void;
}

export default function MonthlyModal(p: MonthlyModalProps) {
  const editing = p.month || (p.monthly[p.presetMonth || thisMonth()] ? (p.presetMonth || thisMonth()) : null);
  const startMonth = p.month || p.presetMonth || thisMonth();
  // Always open the month's saved report if it has one, so saving never blanks it
  const startData: Any = p.monthly[startMonth] || {};
  const isNewStart = !p.monthly[startMonth];
  const [month, setMonth] = useState(startMonth);
  const [ch, setCh] = useState<ChVals>(() => Object.fromEntries(Object.entries((startData.channels || {}) as Record<string, Any>).map(([c, v]) => [c, Object.fromEntries(CH_FIELDS.map(f => [f, str(v && v[f])]))])));
  const ops = startData.operations || {};
  const [sal, setSal] = useState(() => K.opsSalaryEntries(ops).map(e => ({ key: k(), name: e.name || '', amount: str(e.amount), note: e.note || '' })));
  const [prop, setProp] = useState(() => K.opsPropEntries(ops).map(e => ({ key: k(), deal: e.deal || '', type: e.type || '', desc: e.desc || '', amount: str(e.amount) })));
  const [pay, setPay] = useState(() => ((startData.payouts || []) as Any[]).map(x => ({ key: k(), name: x.name || '', amount: str(x.amount) })));
  const [tg, setTg] = useState<Record<string, string>>(() => Object.fromEntries(K.TARGET_DEFS.map(t => [t.key, startData.targets && startData.targets[t.key] ? Number(startData.targets[t.key]).toLocaleString('en-US') : ''])));
  const [confirmed, setConfirmed] = useState(!!startData.inputs_confirmed);
  const [skip, setSkip] = useState<Set<string>>(() => new Set(startData.recurring_skipped || []));
  const [isNew] = useState(isNewStart);
  const autoFill = (m: string, cur: Sys[]) => {
    const kept = cur.filter(r => !r.auto);
    const have = new Set(kept.map(r => r.recurring_id).filter(Boolean));
    const add = RC.fillNew(p.rules, m).filter(e => !have.has(e.recurring_id));
    return [...kept, ...add.map(e => ({ key: k(), name: e.name, amount: str(e.amount), note: '', recurring_id: e.recurring_id, vendor: e.vendor, auto: true }))];
  };
  const [sys, setSys] = useState<Sys[]>(() => {
    const base = K.opsSystemEntries(ops).map(e => ({ key: k(), name: e.name || '', amount: str(e.amount), note: e.note || '', recurring_id: e.recurring_id, vendor: e.vendor }));
    return isNewStart ? autoFill(startMonth, base) : base;
  });
  const [recEd, setRecEd] = useState<null | { id: string | null; name: string; vendor: string; amount: string; scope: 'month' | 'future'; eff: string; start: string }>(null);
  const [stopFor, setStopFor] = useState<{ id: string; m: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmNode] = useConfirm();

  const okMonth = /^\d{4}-\d{2}$/.test(month);
  const autoAdded = isNew ? sys.filter(r => r.auto) : [];
  const missing = !isNew && okMonth ? RC.missingFor(p.rules, { operations: { system_entries: sys.filter(r => r.recurring_id).map(r => ({ recurring_id: r.recurring_id })) }, recurring_skipped: [...skip] }, month) : [];
  const total = (list: { amount: string }[]) => list.reduce((t, r) => t + (parseFloat(r.amount) || 0), 0);
  const changeMonth = (m: string) => { setMonth(m); if (isNew && /^\d{4}-\d{2}$/.test(m)) setSys(s => autoFill(m, s)); };
  const removeSys = (key: string) => setSys(s => { const r = s.find(x => x.key === key); if (r && r.recurring_id) setSkip(x => new Set(x).add(r.recurring_id!)); return s.filter(x => x.key !== key); });
  const addMissing = () => { const add = missing.map(r => RC.snapshot(r, month)); setSys(s => [...s, ...add.map(e => ({ key: k(), name: e.name, amount: str(e.amount), note: '', recurring_id: e.recurring_id, vendor: e.vendor }))]); if (add.length) p.say(`Added ${add.length} recurring payment${add.length === 1 ? '' : 's'} — click Save to keep them`); };

  async function saveRecEditor() {
    if (!recEd) return;
    const name = recEd.name.trim(), now = new Date().toISOString();
    if (!name) return p.say('Enter the expense name');
    try {
      if (!recEd.id) {
        const rule = RC.newRule({ name, vendor: recEd.vendor, amount: recEd.amount, start: recEd.start }, 'rp-' + newId(), now);
        const e = await p.saveRule(rule); if (e) return p.say(e);
        if (RC.appliesTo(rule, month) && !sys.some(r => r.recurring_id === rule.id)) { const s = RC.snapshot(rule, month); setSys(x => [...x, { key: k(), name: s.name, amount: str(s.amount), note: '', recurring_id: rule.id, vendor: s.vendor, auto: isNew }]); }
        p.say('Recurring payment saved ✓');
      } else {
        const r = p.rules.find(x => x.id === recEd.id); if (!r) return;
        if (recEd.scope === 'month') {
          const amt = String(parseFloat(recEd.amount) || 0);
          setSys(x => x.some(y => y.recurring_id === r.id) ? x.map(y => y.recurring_id === r.id ? { ...y, name, amount: amt, vendor: recEd.vendor, auto: false } : y)
            : [...x, { key: k(), name, amount: amt, note: '', recurring_id: r.id, vendor: recEd.vendor }]);
          setSkip(x => { const n = new Set(x); n.delete(r.id); return n; });
          p.say('Changed for this month only — click Save to keep it');
        } else {
          const nr = RC.changeFuture(r, { name, vendor: recEd.vendor, amount: recEd.amount }, recEd.eff, now);
          const e = await p.saveRule(nr); if (e) return p.say(e);
          if (recEd.eff <= month) setSys(x => x.map(y => y.recurring_id === r.id ? { ...y, name: nr.name, amount: str(RC.amountFor(nr, month)), vendor: nr.vendor } : y));
          p.say(`Saved — ${fmtD(RC.amountFor(nr, recEd.eff))} from ${recEd.eff}; earlier months keep their amount`);
        }
      }
    } catch (err) { return p.say((err as Error).message); }
    setRecEd(null);
  }
  async function doStop() {
    if (!stopFor) return;
    const r = p.rules.find(x => x.id === stopFor.id); if (!r) return;
    let nr; try { nr = RC.stop(r, stopFor.m.trim(), new Date().toISOString()); } catch (e) { return p.say((e as Error).message); }
    const e = await p.saveRule(nr); if (e) return p.say(e);
    if (isNew && !RC.appliesTo(nr, month)) setSys(x => x.filter(y => !(y.recurring_id === r.id && y.auto)));
    setStopFor(null); p.say(`${r.name} stops from ${stopFor.m} ✓`);
  }

  async function save() {
    if (!okMonth) return p.say('Select a month');
    // A month that already has a report other than the one loaded here would be replaced: ask first
    if (month !== startMonth && p.monthly[month] && !(await confirm({ title: `Replace the ${month} report?`, ok: 'Replace it', danger: true,
      body: `${month} already has a saved report. Saving puts this form's numbers in its place. To change that month instead, close this and open its report.` }))) return;
    const channelData: Any = {};
    // Channels removed from the list keep their saved numbers in this month
    Object.entries(((p.monthly[month] || {}).channels || {}) as Record<string, Any>).forEach(([c, v]) => { if (!p.channels.includes(c)) channelData[c] = v; });
    p.channels.forEach(c => { const v = ch[c] || {}; channelData[c] = Object.fromEntries(CH_FIELDS.map(f => [f, +v[f] || 0])); });
    // "Repeat this expense every month" makes a recurring rule starting this month
    const made: RC.RecurringRule[] = [];
    const system_entries = sys.map(r => {
      const e: Any = { name: r.name.trim(), amount: parseFloat(r.amount) || 0, note: r.note.trim() };
      if (!e.name && !e.amount && !e.note) return null;
      if (r.recurring_id) { e.recurring_id = r.recurring_id; if (r.vendor) e.vendor = r.vendor; }
      else if (r.repeat && e.name) { const rule = RC.newRule({ name: e.name, amount: e.amount, start: month }, 'rp-' + newId(), new Date().toISOString()); made.push(rule); e.recurring_id = rule.id; }
      return e;
    }).filter(Boolean);
    const keep = <T extends Record<string, string>>(rows: T[], keys: string[], amtKey: string) => rows.map(r => {
      const o: Any = {}; let has = false;
      keys.forEach(kk => { const v = kk === amtKey ? (parseFloat(r[kk]) || 0) : (r[kk] || '').trim(); o[kk] = v; if (v) has = true; });
      return has ? o : null;
    }).filter(Boolean);
    const payouts = pay.map(x => ({ name: x.name.trim(), amount: parseFloat(x.amount) || 0 })).filter(x => x.name || x.amount);
    const partners = payouts.map(x => partnerName(x.name)).filter(Boolean);
    if (partners.length && !(await confirm({ title: 'Payout to a partner?', ok: 'These are not deal distributions — save',
      body: `Other payouts to ${partners.join(', ')}.\n\nKevin, Jacob and Boaz’s deal distributions are calculated automatically from closed-deal splits and must not be entered here.` }))) return;
    const targets: Any = {};
    K.TARGET_DEFS.forEach(t => { const v = K.money(tg[t.key]); if (v > 0) targets[t.key] = v; });
    const data: Any = { channels: channelData, operations: { salary_entries: keep(sal, ['name', 'amount', 'note'], 'amount'), system_entries, prop_entries: keep(prop, ['deal', 'type', 'desc', 'amount'], 'amount') }, payouts };
    if (Object.keys(targets).length) data.targets = targets;
    if (skip.size) data.recurring_skipped = [...skip];
    const prev = p.monthly[month] || {};
    if (prev.auto) { data.auto = true; data.created_at = prev.created_at; data.created_from = prev.created_from; }
    if (prev.auto) data.inputs_confirmed = confirmed;
    if (data.inputs_confirmed && !prev.inputs_confirmed) data.confirmed_at = new Date().toISOString(); else if (prev.confirmed_at) data.confirmed_at = prev.confirmed_at;
    setBusy(true);
    for (const r of made) { const e = await p.saveRule(r); if (e) { setBusy(false); return p.say(e); } }
    if (made.length) p.say(`${made.length} recurring payment${made.length === 1 ? '' : 's'} saved — new monthly reports will include ${made.length === 1 ? 'it' : 'them'}`);
    const e = await p.saveMonth(month, data);
    setBusy(false);
    if (e) return p.say(e);
    p.say('Report saved ✓'); p.onClose();
  }
  async function del() {
    if (!editing || !(await confirm({ title: `Delete report for ${editing}?`, ok: '🗑 Delete', danger: true, body: 'The monthly inputs for this month are removed. Deals are not touched.' }))) return;
    const e = await p.deleteMonth(editing); if (e) return p.say(e);
    p.say('Deleted'); p.onClose();
  }
  async function addCh() {
    const name = (window.prompt('New channel name:') || '').trim().toUpperCase();
    if (!name) return;
    if (p.channels.includes(name)) return p.say('Channel exists');
    const e = await p.addChannel(name); p.say(e || 'Channel added ✓');
  }
  async function rmCh(name: string) {
    if (!(await confirm({ title: `Remove "${name}"?`, ok: 'Remove', danger: true, body: 'The channel is removed from the list. Saved months keep their numbers.' }))) return;
    const e = await p.removeChannel(name); p.say(e || 'Removed');
  }

  const md = p.monthly[month];
  return (
    <LgModal title={editing ? 'Edit Monthly Report' : 'Add Monthly Report'} onClose={p.onClose} small={false}
      footer={<>
        {editing && <button className="btn btn-danger btn-sm" style={{ marginRight: 'auto' }} onClick={del}>🗑 Delete</button>}
        <button className="btn btn-secondary" onClick={p.onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save Report'}</button>
      </>}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <div className="field-group" style={{ flex: 1, minWidth: 150 }}><label>Month</label><input className="fi" type="month" value={month} onChange={e => changeMonth(e.target.value)} /></div>
        <button className="btn btn-secondary btn-sm" onClick={addCh} style={{ marginTop: 16 }}>+ Add Channel</button>
      </div>
      {md && md.auto && (
        <div className="m-unconf"><b>⚠ Monthly Inputs not confirmed</b> — this report was created automatically from deal activity{md.created_at ? ' on ' + new Date(md.created_at).toLocaleDateString() : ''}. Review marketing spend &amp; leads, payroll, systems, office and other inputs below, then confirm.
          <label className="m-conf-lbl"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I reviewed this month&apos;s Monthly Inputs — mark them confirmed</label></div>
      )}
      <details className="sync-act" open><summary>🔗 Synced Deal Activity <span className="rec-hint">(read-only — straight from the Deal Database)</span></summary>
        {okMonth && <SyncBody month={month} deals={p.deals} monthly={p.monthly} loans={p.loans} onOpen={id => { p.onClose(); p.onOpenDeal(id); }} />}
      </details>
      {p.channels.map(c => (
        <div key={c} className="ch-card">
          <div className="ch-card-header"><span className="ch-card-name">{c}</span><button className="btn btn-danger btn-sm" onClick={() => rmCh(c)} style={{ fontSize: 10, padding: '2px 7px' }}>✕</button></div>
          {[['spend', 'Spend ($)', false], ['leads', 'Leads', false], ['offers', 'Offers', false], ['contracts', 'Contracts', true], ['closed', 'Closed', true], ['revenue', 'Revenue ($)', true]].reduce<[string, string, boolean][][]>((rows, f, i) => { if (i % 3 === 0) rows.push([]); rows[rows.length - 1].push(f as [string, string, boolean]); return rows; }, []).map((row, ri) => (
            <div key={ri} className="field-row cols-3" style={{ marginBottom: ri === 0 ? 6 : 0 }}>
              {row.map(([f, l, typed]) => (
                <div key={f} className="field-group"><label title={typed ? 'Typed — comparison only; official numbers come from the deals' : undefined}>{l}{typed && <span className="rec-hint"> (typed)</span>}</label>
                  <input className="fi" type="number" min="0" placeholder="0" value={(ch[c] || {})[f] || ''} onChange={e => setCh(x => ({ ...x, [c]: { ...(x[c] || {}), [f]: e.target.value } }))} /></div>
              ))}
            </div>
          ))}
        </div>
      ))}
      <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, marginTop: 6 }}>
        <div className="section-label" style={{ marginBottom: 10 }}>Operations — Monthly Expenses</div>
        <div className="ops-section">
          <div className="ops-section-hd"><span className="ops-section-lbl">💼 Salaries</span><button className="btn btn-secondary btn-sm" onClick={() => setSal(s => [...s, { key: k(), name: '', amount: '', note: '' }])}>+ Add</button></div>
          {sal.map(r => (
            <div key={r.key} className="ops-entry-row">
              <input className="fi" placeholder="Employee / VA / Role" value={r.name} onChange={e => setSal(s => s.map(x => x.key === r.key ? { ...x, name: e.target.value } : x))} />
              <input className="fi w-amt" type="number" min="0" placeholder="$0" value={r.amount} onChange={e => setSal(s => s.map(x => x.key === r.key ? { ...x, amount: e.target.value } : x))} />
              <input className="fi" placeholder="Note (optional)" value={r.note} onChange={e => setSal(s => s.map(x => x.key === r.key ? { ...x, note: e.target.value } : x))} />
              <button className="btn btn-danger btn-sm" onClick={() => setSal(s => s.filter(x => x.key !== r.key))}>✕</button>
            </div>
          ))}
          <div className="ops-section-total">Total: <strong>${total(sal).toLocaleString('en-US')}</strong></div>
        </div>
        <div className="ops-section">
          <div className="ops-section-hd"><span className="ops-section-lbl">💻 Systems / Software</span><button className="btn btn-secondary btn-sm" onClick={() => setSys(s => [...s, { key: k(), name: '', amount: '', note: '' }])}>+ Add</button></div>
          {sys.map(r => (
            <div key={r.key} className={`ops-entry-row${r.recurring_id ? ' rec-row' : ''}`}>
              <input className="fi" placeholder="System / Software name" value={r.name} onChange={e => setSys(s => s.map(x => x.key === r.key ? { ...x, name: e.target.value } : x))} />
              <input className="fi w-amt" type="number" min="0" placeholder="$0" value={r.amount} onChange={e => setSys(s => s.map(x => x.key === r.key ? { ...x, amount: e.target.value } : x))} />
              <input className="fi" placeholder="Note (optional)" value={r.note} onChange={e => setSys(s => s.map(x => x.key === r.key ? { ...x, note: e.target.value } : x))} />
              {r.recurring_id ? <span className="rec-badge" title="Recurring payment — changes here apply to this month only">🔁 recurring</span>
                : <label className="rec-repeat" title="Save a recurring rule: this expense is copied into every new monthly report"><input type="checkbox" checked={!!r.repeat} onChange={e => setSys(s => s.map(x => x.key === r.key ? { ...x, repeat: e.target.checked } : x))} /> Repeat this expense every month</label>}
              <button className="btn btn-danger btn-sm" onClick={() => removeSys(r.key)}>✕</button>
            </div>
          ))}
          {autoAdded.length > 0 && <div className="rec-note">🔁 Added automatically for this month: {autoAdded.map((e, i) => <span key={e.key}>{i ? ' · ' : ''}<b>{e.name}</b> {fmtD(parseFloat(e.amount) || 0)}</span>)} <span style={{ opacity: .8 }}>— edit or remove them for this month only.</span></div>}
          {missing.length > 0 && <div style={{ margin: '4px 0' }}><button className="btn btn-secondary btn-sm" type="button" onClick={addMissing}>🔁 Add missing recurring payments ({missing.length})</button> <span className="rec-hint">{missing.map(r => r.name).join(', ')}</span></div>}
          <div className="ops-section-total">Total: <strong>${total(sys).toLocaleString('en-US')}</strong></div>
          <details className="rec-manage"><summary>🔁 Manage recurring payments <span className="rec-count">{p.rules.length ? `${p.rules.filter(r => !r.stop).length} active` : ''}</span></summary>
            {p.rules.length ? (
              <table className="dt rec-tbl"><thead><tr><th>Payment</th><th className="num">Amount ({month})</th><th>Start</th><th>Status</th><th></th></tr></thead><tbody>
                {p.rules.map(r => { const st = RC.status(r, month); return (
                  <tr key={r.id}><td><b>{r.name}</b>{r.vendor && <span className="rec-hint"> {r.vendor}</span>}</td>
                    <td className="num">{month < r.start ? <>{fmtD(RC.amountFor(r, r.start))} <span className="rec-hint">from {r.start}</span></> : fmtD(RC.amountFor(r, month))}</td><td>{r.start}</td>
                    <td>{st === 'active' ? <span className="rec-on">Active</span> : <span className="rec-off">{st === 'stopped' ? 'Stopped from ' + r.stop : 'Active · stops ' + r.stop}</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}><button className="btn btn-secondary btn-xs" type="button" onClick={() => setRecEd({ id: r.id, name: r.name, vendor: r.vendor || '', amount: String(RC.amountFor(r, month)), scope: 'month', eff: month, start: r.start })}>Edit</button>
                      {!r.stop && <> <button className="btn btn-secondary btn-xs" type="button" onClick={() => setStopFor({ id: r.id, m: RC.nextMonth(okMonth ? month : r.start) })}>Stop</button></>}</td></tr>
                ); })}
              </tbody></table>
            ) : <div className="rec-hint">No recurring payments yet. Tick “Repeat this expense every month” on a System &amp; Software line, or add one here.</div>}
            {stopFor && (
              <div className="rec-editor"><div className="rec-ed-row">Stop starting which month? Reports before it keep the payment; nothing is deleted.
                <input className="fi" type="month" value={stopFor.m} onChange={e => setStopFor({ ...stopFor, m: e.target.value })} style={{ width: 'auto', padding: '3px 6px' }} />
                <button className="btn btn-primary btn-sm" type="button" onClick={doStop}>Stop</button> <button className="btn btn-secondary btn-sm" type="button" onClick={() => setStopFor(null)}>Cancel</button></div></div>
            )}
            {recEd && (
              <div className="rec-editor">
                <div className="rec-ed-row"><input className="fi" placeholder="Expense name (e.g. CRM)" value={recEd.name} onChange={e => setRecEd({ ...recEd, name: e.target.value })} />
                  <input className="fi" placeholder="Vendor (optional)" value={recEd.vendor} onChange={e => setRecEd({ ...recEd, vendor: e.target.value })} />
                  <input className="fi w-amt" type="number" min="0" placeholder="$0" value={recEd.amount} onChange={e => setRecEd({ ...recEd, amount: e.target.value })} /></div>
                {recEd.id ? (
                  <div className="rec-ed-row"><label><input type="radio" checked={recEd.scope === 'month'} onChange={() => setRecEd({ ...recEd, scope: 'month' })} /> Change this month only ({month})</label>
                    <label><input type="radio" checked={recEd.scope === 'future'} onChange={() => setRecEd({ ...recEd, scope: 'future' })} /> Change this month and future months, effective <input className="fi" type="month" value={recEd.eff} onChange={e => setRecEd({ ...recEd, eff: e.target.value })} style={{ width: 'auto', padding: '3px 6px' }} /></label></div>
                ) : (
                  <div className="rec-ed-row"><label>Start month <input className="fi" type="month" value={recEd.start} onChange={e => setRecEd({ ...recEd, start: e.target.value })} style={{ width: 'auto', padding: '3px 6px' }} /></label></div>
                )}
                <div className="rec-ed-row"><button className="btn btn-primary btn-sm" type="button" onClick={saveRecEditor}>{recEd.id ? 'Save change' : 'Save recurring payment'}</button> <button className="btn btn-secondary btn-sm" type="button" onClick={() => setRecEd(null)}>Cancel</button></div>
              </div>
            )}
            <button className="btn btn-secondary btn-sm" type="button" style={{ marginTop: 6 }} onClick={() => setRecEd({ id: null, name: '', vendor: '', amount: '', scope: 'month', eff: month, start: month })}>+ New recurring payment</button>
          </details>
        </div>
        <div className="ops-section" style={{ marginBottom: 0, borderBottom: 'none', paddingBottom: 0 }}>
          <div className="ops-section-hd"><span className="ops-section-lbl">🏠 Property Expenses</span><button className="btn btn-secondary btn-sm" onClick={() => setProp(s => [...s, { key: k(), deal: '', type: '', desc: '', amount: '' }])}>+ Add</button></div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', margin: '-2px 0 6px' }}>Office / general property costs. A cost for one specific deal goes on that deal (Deal → 💸 Expenses), not here — so it isn&apos;t counted twice.</div>
          {prop.map(r => (
            <div key={r.key} className="ops-entry-row">
              <input className="fi" placeholder="Property / Deal" value={r.deal} onChange={e => setProp(s => s.map(x => x.key === r.key ? { ...x, deal: e.target.value } : x))} />
              <input className="fi" placeholder="Expense type" value={r.type} onChange={e => setProp(s => s.map(x => x.key === r.key ? { ...x, type: e.target.value } : x))} />
              <input className="fi" placeholder="Description" value={r.desc} onChange={e => setProp(s => s.map(x => x.key === r.key ? { ...x, desc: e.target.value } : x))} />
              <input className="fi w-amt" type="number" min="0" placeholder="$0" value={r.amount} onChange={e => setProp(s => s.map(x => x.key === r.key ? { ...x, amount: e.target.value } : x))} />
              <button className="btn btn-danger btn-sm" onClick={() => setProp(s => s.filter(x => x.key !== r.key))}>✕</button>
            </div>
          ))}
          <div className="ops-section-total">Total: <strong>${total(prop).toLocaleString('en-US')}</strong></div>
        </div>
      </div>
      <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, marginTop: 8 }}>
        <div className="section-label" style={{ marginBottom: 8 }}>🎯 Monthly Targets <span style={{ fontWeight: 500, color: 'var(--text-muted)', textTransform: 'none' }}>(optional — leave blank for no target)</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 8 }}>
          {([['revenue', 'Revenue target', '$0'], ['net_profit', 'Net profit target', '$0'], ['deals_closed', 'Deals closed target', '0'], ['contracts', 'Contracts target', '0'], ['lead_spend_budget', 'Lead spend budget', '$0']] as const).map(([key, l, ph]) => (
            <div key={key} className="field-group"><label>{l}</label><input className="fi" inputMode="decimal" placeholder={ph} value={tg[key] || ''} onChange={e => setTg(x => ({ ...x, [key]: e.target.value }))} /></div>
          ))}
        </div>
      </div>
      <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, marginTop: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div className="section-label">💰 Other Payouts Not Connected to a Deal</div>
          <button className="btn btn-secondary btn-sm" onClick={() => setPay(s => [...s, { key: k(), name: '', amount: '' }])}>+ Add payout</button>
        </div>
        <div className="payout-note">Do not enter Kevin, Jacob or Boaz’s deal distributions here. Deal distributions are calculated automatically from closed-deal splits.</div>
        {pay.map(r => (
          <div key={r.key}>
            <div className="payout-row">
              <input className="fi" placeholder="Who was paid?" aria-label="Who was paid?" value={r.name} onChange={e => setPay(s => s.map(x => x.key === r.key ? { ...x, name: e.target.value } : x))} />
              <input className="fi" type="number" min="0" placeholder="$0" style={{ maxWidth: 130 }} value={r.amount} onChange={e => setPay(s => s.map(x => x.key === r.key ? { ...x, amount: e.target.value } : x))} />
              <button className="btn btn-danger btn-sm" onClick={() => setPay(s => s.filter(x => x.key !== r.key))}>✕</button>
            </div>
            {partnerName(r.name) && <div className="payout-warn">⚠ &quot;{partnerName(r.name)}&quot; looks like a partner. Kevin, Jacob and Boaz’s deal distributions are calculated automatically from closed-deal splits — confirm this payment is not a deal distribution.</div>}
          </div>
        ))}
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6, fontWeight: 600 }}>Total other payouts: <strong style={{ color: 'var(--text)' }}>${total(pay).toLocaleString('en-US')}</strong></div>
      </div>
      {confirmNode}
    </LgModal>
  );
}

function SyncBody({ month, deals, monthly, loans, onOpen }: { month: string; deals: Any[]; monthly: Record<string, Any>; loans: Any[]; onOpen: (id: string) => void }) {
  const a = useMemo(() => { try { return MS.dealActivity({ deals, monthly, loans, month }); } catch (e) { return { error: (e as Error).message } as Any; } }, [deals, monthly, loans, month]);
  if (a.error) return <div className="rec-hint">{a.error}</div>;
  const addr = (id: string) => { const d = deals.find(x => String(x.id) === String(id)); return d ? d.address || d.seller_name || id : id; };
  const link = (id: string, txt: string) => <a href="#" onClick={e => { e.preventDefault(); onOpen(id); }}>{txt}</a>;
  const list = (items: Any[]) => items.length ? <div className="sync-items">{items.map((i, n) => (
    <div key={n}>{link(i.dealId, i.address)} — {i.description || i.category || 'expense'}{i.status && <> <span className={`exp-st exp-st-${i.status}`}>{i.status} deal</span></>}{i.date && <> <span className="rec-hint">paid {i.date}{i.dateIsEntryDate ? ' (entry date)' : ''}</span></>} <b>{fmtD(i.amount)}</b></div>
  ))}</div> : null;
  const kv = (l: React.ReactNode, v: React.ReactNode, sub?: React.ReactNode) => <><div className="own-kv"><span>{l}</span><b>{v}</b></div>{sub}</>;
  const ids = (xs: string[]) => xs.length ? <div className="sync-items">{xs.map((id, i) => <span key={id}>{i ? ' · ' : ''}{link(id, addr(id))}</span>)}</div> : null;
  return (
    <div>
      <div className="sync-grid"><div>
        {kv('Signed contracts', a.signed.length, ids(a.signed))}
        {kv('Closed deals', a.closed.length, ids(a.closed))}
        {kv('Gross deal revenue', fmtD(a.grossDealRevenue))}
        {kv(<>Financing revenue <span className="rec-hint">(not counted in WinFin)</span></>, fmtD(a.financingRevenue))}
        {kv(<>Deal expenses paid <span className="rec-hint">(Paid on this month — open, closed or dead deals)</span></>, fmtD(a.dealExpensesPaid))}
        {kv(<b>Net cash after deal expenses</b>, fmtD(a.netCash))}
        {a.openSpent ? kv(<span className="rec-hint">of which paid on deals still open</span>, fmtD(a.openSpent)) : null}
        {a.deadItems.length ? kv(<span className="rec-hint">Info: all expenses of deals that died this month (already counted in the months paid)</span>, fmtD(a.deadDealExpensesInfo), <details className="sync-cat"><summary>Show</summary>{list(a.deadItems)}</details>) : null}
        {a.undated ? <div className="m-unconf"><b>⚠ Data incomplete</b> — {a.undated} deal expense{a.undated === 1 ? ' has' : 's have'} no Paid on date. Fix them in KPI Dashboard → Data check.</div> : null}
      </div><div>
        <div className="own-h">Deal expenses by category</div>
        {a.byCategory.map((g: Any) => g.items.length
          ? <details key={g.key} className="sync-cat"><summary><span>{g.label}</span><b>{fmtD(g.amount)}</b></summary>{list(g.items)}</details>
          : <div key={g.key} className="sync-cat-empty"><span>{g.label}</span><span>—</span></div>)}
        {(a.referral.signed || a.referral.closed) ? <><div className="own-h" style={{ marginTop: 10 }}>Referral</div>{kv('Signed contracts', a.referral.signed)}{kv('Closed deals', a.referral.closed)}{kv('Gross revenue', fmtD(a.referral.revenue))}{kv('Deal expenses paid', fmtD(a.referral.expensesPaid))}{kv('Marketing', fmtD(0))}</> : null}
      </div></div>
      <div className="rec-hint" style={{ marginTop: 6 }}>These come from the deals (signing / closing dates and each expense&apos;s Paid on date) and are never typed here. Deal expenses stay on each deal; they are not copied into System &amp; Software or any other input, so they count once — in the month they were paid.</div>
    </div>
  );
}
