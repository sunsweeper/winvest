'use client';
// VA KPI and Jr Acq KPI screens, the Daily VA Activity / Log Rep Day forms and the Team Roster editor.
// Same layout and rules as the old app: summaries first (period + filters), then the daily logs collapsed by month.
// Numbers come from lib/teamKpi (checked against the old team-kpi.js). The money column is built only for admins.
import { useMemo, useState, type ReactNode } from 'react';
import { useCollection, newId, type Item } from '@/lib/useCollection';
import { phaseOf, type Deal } from '@/lib/dealModel';
import * as TK from '@/lib/teamKpi';
import { LgModal, useAsk } from './DealTools';
import type { DealRow, Me } from './TrackerApp';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = Record<string, any>;
type Say = (m: string) => void;
const todayStr = () => TK.ymdOf(new Date());
const fmtD = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
const toMap = (items: Item[]) => Object.fromEntries(items.map(({ id, ...e }) => [id, e as Any]));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ── shared data ──
function useTeam() {
  const roster = useCollection('roster'), sources = useCollection('lead_sources'), transfers = useCollection('transfers');
  return { roster, sources, transfers };
}

// ── small confirm dialog (promise style) ──
interface ConfirmAsk { title: string; body: ReactNode; ok: string; danger?: boolean }
export function useConfirm(): [(a: ConfirmAsk) => Promise<boolean>, ReactNode] {
  const [cur, setCur] = useState<{ a: ConfirmAsk; res: (v: boolean) => void } | null>(null);
  const ask = (a: ConfirmAsk) => new Promise<boolean>(res => setCur({ a, res }));
  const done = (v: boolean) => { cur?.res(v); setCur(null); };
  const node = cur ? (
    <LgModal title={cur.a.title} onClose={() => done(false)}
      footer={<><button className="btn btn-secondary" onClick={() => done(false)}>Cancel</button>
        <button className={`btn ${cur.a.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => done(true)}>{cur.a.ok}</button></>}>
      <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-line' }}>{cur.a.body}</div>
    </LgModal>
  ) : null;
  return [ask, node];
}

// ── period bar ──
interface Filters { p: string; person: string; list: string; from: string; to: string }
const blankFilters = (): Filters => ({ p: 'week', person: '', list: '', from: '', to: '' });
function periodFor(f: Filters): TK.Period {
  let P: TK.Period;
  if (f.from || f.to) {
    P = TK.teamPeriod('custom', new Date(), f.from || '0000-01-01', f.to || '9999-12-31');
    P.label = f.from && f.to ? `${TK.fmtVaDate(P.from!)} – ${TK.fmtVaDate(P.to!)}` : f.from ? `from ${TK.fmtVaDate(f.from)}` : `up to ${TK.fmtVaDate(f.to)}`;
  } else {
    P = TK.teamPeriod(f.p, new Date());
    if (P.from && P.key !== 'today') P.label += ` (${TK.fmtVaDate(P.from)} – ${TK.fmtVaDate(P.to!)})`;
  }
  return P;
}
function PeriodBar({ f, set, people, lists, allPeople, allLists }: {
  f: Filters; set: (f: Filters) => void; people: { v: string; t: string }[]; lists: { v: string; t: string }[]; allPeople: string; allLists: string;
}) {
  const custom = !!(f.from || f.to);
  return (
    <div className="tk-bar">
      <div className="tk-seg">
        {[['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['all', 'All time']].map(([k, l]) => (
          <button key={k} className={!custom && f.p === k ? 'on' : ''} onClick={() => set({ ...f, p: k, from: '', to: '' })}>{l}</button>
        ))}
      </div>
      <div className="tk-filters">
        <select className="filter-select" value={people.some(o => o.v === f.person) ? f.person : ''} onChange={e => set({ ...f, person: e.target.value })}>
          <option value="">{allPeople}</option>{people.map(o => <option key={o.v} value={o.v}>{o.t}</option>)}
        </select>
        <select className="filter-select" value={lists.some(o => o.v === f.list) ? f.list : ''} onChange={e => set({ ...f, list: e.target.value })}>
          <option value="">{allLists}</option>{lists.map(o => <option key={o.v} value={o.v}>{o.t}</option>)}
        </select>
        <label className="tk-range">From <input className="fi" type="date" value={f.from} onChange={e => set({ ...f, from: e.target.value })} /></label>
        <label className="tk-range">To <input className="fi" type="date" value={f.to} onChange={e => set({ ...f, to: e.target.value })} /></label>
        <button className="btn btn-secondary btn-sm" onClick={() => set({ ...blankFilters(), p: f.p })}>Clear</button>
      </div>
    </div>
  );
}

// ── tables ──
interface Col { h: string; f: (r: Any) => ReactNode; title?: string }
function TkTable({ cols, rows, total, empty }: { cols: Col[]; rows: Any[]; total?: Any; empty: ReactNode }) {
  if (!rows.length) return <div className="empty-state" style={{ padding: 16 }}>{empty}</div>;
  const tr = (r: Any, i: number, cls?: string) => <tr key={i} className={cls}>{cols.map((c, j) => <td key={j} className={j ? 'num' : undefined}>{c.f(r)}</td>)}</tr>;
  return (
    <table className="dt team-tbl">
      <thead><tr>{cols.map((c, j) => <th key={j} className={j ? 'num' : undefined} title={c.title}>{c.h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => tr(r, i))}{total && rows.length > 1 && tr(total, -1, 'tk-total')}</tbody>
    </table>
  );
}
const TkMoney = ({ v }: { v: number }) => <span style={{ fontWeight: 800, color: v < 0 ? 'var(--red)' : 'var(--green,#15803d)' }}>{v < 0 ? '−' : ''}{fmtD(Math.abs(v))}</span>;
const TodayTag = ({ d }: { d: string }) => (d === todayStr() ? <> <span className="tk-today">TODAY</span></> : null);

function MonthLogs({ groups, head, row, totalsText }: { groups: TK.MonthGroup[]; head: ReactNode; row: (x: TK.LogEntry) => ReactNode; totalsText: (t: Any) => string }) {
  const [open, setOpen] = useState<Set<string> | null>(null);
  const isOpen = (m: string) => (open ? open.has(m) : groups[0]?.month === m);
  if (!groups.length) return <div className="empty-state" style={{ padding: 16 }}>No daily logs match these filters.</div>;
  return (
    <>
      {groups.map(g => (
        <details key={g.month} className="tk-month" open={isOpen(g.month)}
          onToggle={e => { const el = e.currentTarget; const s = new Set(open ?? (groups[0] ? [groups[0].month] : [])); if (el.open) s.add(g.month); else s.delete(g.month); setOpen(s); }}>
          <summary><b>{g.label}</b> <span className="tk-logs-sub">{plural(g.days, 'day')} · {totalsText(g.totals)}{g.leads ? ` · ${plural(g.leads, 'transfer lead')}` : ''}</span></summary>
          {isOpen(g.month) && <div style={{ overflowX: 'auto' }}><table className="dt team-tbl"><thead>{head}</thead><tbody>{g.entries.map(row)}</tbody></table></div>}
        </details>
      ))}
    </>
  );
}

function TransferStatus({ t, deals }: { t: Any; deals: Deal[] }) {
  const d = t.deal_id ? deals.find(x => x.id === t.deal_id) : null;
  if (d) {
    const map: Record<string, [string, string]> = { opportunity: ['Opportunity', '#0e7490'], under_contract: ['Under contract', '#7c3aed'], closed: ['Closed', '#15803d'], dead: ['Dead', '#6b7280'] };
    const m = map[phaseOf(String(d.stage || ''))] || [String(d.stage), '#475569'];
    return <><span style={{ fontWeight: 700, color: m[1] }}>{m[0]}</span> <span style={{ color: 'var(--text-muted)' }}>· {d.stage}</span></>;
  }
  const o = ({ pending: 'Pending', appointment: 'Appointment set', not_interested: 'Not interested', closed_unlinked: 'Closed (not linked yet)' } as Record<string, string>)[t.outcome] || t.outcome || 'Pending';
  return <><span style={{ fontWeight: 700, color: t.outcome === 'not_interested' ? 'var(--text-muted)' : t.outcome === 'closed_unlinked' ? 'var(--amber)' : 'inherit' }}>{o}</span>
    {t.appointment_set && t.appointment_at ? <span style={{ color: 'var(--text-muted)' }}> · {fmtWhen(t.appointment_at)}</span> : null}</>;
}
function fmtWhen(iso: string) {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? iso + 'T12:00:00' : iso);
  if (isNaN(+d)) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (iso.length > 10 && !iso.endsWith('T12:00:00') ? ', ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '');
}

// ═════════ VA KPI ═════════
export function VaKpi({ rows, me, onOpen, onCreateDeal, say }: {
  rows: DealRow[]; me: Me; onOpen: (id: string) => void; onCreateDeal: (d: Deal) => Promise<string | null>; say: Say;
}) {
  const admin = me.role === 'admin';
  const va = useCollection('va_kpi');
  const { roster, sources, transfers } = useTeam();
  const [f, setF] = useState<Filters>(blankFilters);
  const [modal, setModal] = useState<{ key: string | null; preset?: { date: string; personId: string; name: string } } | null>(null);
  const [rosterOpen, setRosterOpen] = useState(false);
  const deals = useMemo(() => rows.map(r => r.data), [rows]);
  const vaKpi = useMemo(() => toMap(va.items), [va.items]);
  const R = roster.items as Any[], T = transfers.items as Any[];

  const base = { vaKpi, deals, transfers: T, roster: R, loans: [], money: false };
  const ever = TK.vaSummary({ ...base, period: TK.teamPeriod('all') });
  const ppl = new Map(TK.rosterOptions(R, 'VA').map(p => [p.id, p.name] as [string, string])); ever.people.forEach((p: Any) => ppl.set(p.id, p.name));
  const people = [...ppl].map(([v, t]) => ({ v, t })).sort((a, b) => a.t.localeCompare(b.t));
  const lists = [...new Set([...TK.VA_LISTS, ...ever.lists.map((l: Any) => l.list)])].map(l => ({ v: l, t: l }));
  const person = people.some(o => o.v === f.person) ? f.person : '', list = lists.some(o => o.v === f.list) ? f.list : '';
  const P = periodFor(f);
  const S = TK.vaSummary({ ...base, period: P, person, list });
  const counts: Col[] = [
    { h: 'Calls', f: r => r.calls }, { h: 'Transfers', f: r => <b>{r.transfers}</b> }, { h: 'Appts', f: r => r.appointments },
    { h: 'Calls→Transfer', f: r => TK.pct(r.rates.callsToTransfer) }, { h: 'Transfer→Appt', f: r => TK.pct(r.rates.transferToAppt) }];
  const best = [...S.lists].filter((r: Any) => r.transfers || r.appointments).sort((a: Any, b: Any) => b.transfers - a.transfers || b.appointments - a.appointments)[0];
  const groups = TK.logsByMonth(vaKpi, R, 'va', { person, list, from: f.from, to: f.to }, T);
  const nDays = groups.reduce((a, g) => a + g.days, 0), nLeads = groups.reduce((a, g) => a + g.leads, 0);

  async function setOutcome(id: string, outcome: string) {
    const t = T.find(x => x.id === id); if (!t) return;
    const e = await transfers.save({ ...t, outcome } as unknown as Item); if (e) say(e);
  }
  async function convert(id: string) {
    const t = T.find(x => x.id === id); if (!t) return;
    if (t.deal_id && deals.some(d => d.id === t.deal_id)) return onOpen(t.deal_id);
    const now = new Date().toISOString();
    const src = (sources.items.find(s => s.id === t.lead_source_id) as Any || {}).name || '';
    const deal = TK.dealFromTransfer(t, { id: newId(), now, sourceName: src, by: me.name }) as Deal;
    const e = await onCreateDeal(deal); if (e) return say(e);
    const e2 = await transfers.save({ ...t, deal_id: deal.id, outcome: 'opportunity' } as unknown as Item); if (e2) say(e2);
    say('Opportunity created ✓ — add the acquisition rep and details');
    onOpen(deal.id);
  }
  const leadHtml = (tr: Any) => {
    const linked = tr.deal_id && deals.some(d => d.id === tr.deal_id);
    return (
      <div key={tr.id} className="tk-lead">
        <div><b>{tr.seller_name || '—'}</b> <span className="tk-logs-sub">{[tr.address, tr.phone, tr.list].filter(Boolean).join(' · ')}{tr.notes ? ' · ' + tr.notes : ''}</span></div>
        <div className="tk-lead-r"><span style={{ fontSize: 12 }}><TransferStatus t={tr} deals={deals} /></span>{' '}
          {linked ? <button className="btn btn-secondary btn-sm" onClick={() => onOpen(tr.deal_id)}>Open deal</button>
            : tr.outcome === 'not_interested' ? null
            : <><button className="btn btn-primary btn-sm" onClick={() => convert(tr.id)}>Convert</button> <button className="btn btn-secondary btn-sm" title="Not interested" onClick={() => setOutcome(tr.id, 'not_interested')}>✕</button></>}
        </div>
      </div>
    );
  };
  const logRow = (x: TK.LogEntry) => {
    const e = x.e, trs = x.transfers || [], oldLeads = x.key ? TK.unmigratedDayLeads(x.key, e, T) : [];
    const edit = () => setModal(x.transfersOnly ? { key: null, preset: { date: x.date, personId: x.personId, name: x.name } } : { key: x.key });
    const k = (x.key || '') + '|' + x.date + '|' + x.personId;
    let main;
    if (x.transfersOnly) {
      main = <tr key={k}><td style={{ whiteSpace: 'nowrap' }}><b>{TK.fmtVaDate(x.date)}</b><TodayTag d={x.date} /></td><td><b>{x.name || '—'}</b></td><td colSpan={5} className="tk-logs-sub">Transfers only — no daily activity logged</td><td><span className="va-edit-link" onClick={edit}>Add activity</span></td></tr>;
    } else {
      const rs = TK.vaRows(e), tt = TK.vaTotals(e);
      main = (
        <tr key={k}><td style={{ whiteSpace: 'nowrap' }}><b>{TK.fmtVaDate(x.date)}</b><TodayTag d={x.date} /></td><td><b>{x.name || '—'}</b></td>
          <td>{rs.map((r, i) => <div key={i} className="tk-listline">{r.list}{rs.length > 1 && <span className="tk-logs-sub"> {r.calls} calls · {r.transfers} tr</span>}</div>)}</td>
          <td className="num">{e.talk_time || '—'}</td><td className="num">{tt.calls}</td><td className="num"><b>{tt.transfers}</b></td><td className="num">{tt.appointments}</td>
          <td><span className="va-edit-link" onClick={edit}>Edit</span></td></tr>
      );
    }
    const sub = trs.length || oldLeads.length ? (
      <tr key={k + '-l'} className="tk-leadrow"><td></td><td colSpan={7}>{trs.map(leadHtml)}
        {oldLeads.length > 0 && <div className="tk-logs-sub" style={{ marginTop: 4 }}>Older leads saved with this day: {oldLeads.map((l: Any) => [l.name, l.phone, l.address].filter(Boolean).join(' · ') + (l.closed ? ' ✓ closed' : '')).join(' · ')}</div>}
      </td></tr>
    ) : null;
    return [main, sub];
  };
  const loaded = va.loaded && roster.loaded && transfers.loaded;

  return (
    <div className="lg lg-page">
      <div className="page">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
          <div style={{ fontSize: 22, fontWeight: 900 }}>📞 VA KPI</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
            {admin && <button className="btn btn-secondary btn-sm" onClick={() => setRosterOpen(true)}>👥 Team roster</button>}
            <button className="btn btn-primary btn-sm" onClick={() => setModal({ key: null })}>+ Daily VA Activity</button>
          </div>
        </div>
        {(va.error || transfers.error) && <div className="err">{va.error || transfers.error}</div>}
        <PeriodBar f={f} set={setF} people={people} lists={lists} allPeople="All VAs" allLists="All lists" />
        {!loaded ? <div className="empty-state" style={{ padding: 16 }}>Loading…</div> : (
          <>
            <p className="sec-label">👤 VA performance — <span>{P.label}</span></p>
            <div className="tbl-card" style={{ marginBottom: 20 }}><div style={{ overflowX: 'auto' }}>
              <TkTable cols={[{ h: 'VA', f: r => (r.id ? <><b>{r.name}</b>{r.days ? <span className="tk-logs-sub"> {plural(r.days, 'day')}</span> : null}</> : <b>Total</b>) }, ...counts]}
                rows={S.people} total={{ ...S.total, id: '' }} empty={<>No VA activity in this period yet — click <b>+ Daily VA Activity</b>.</>} />
            </div></div>
            <p className="sec-label">📋 List performance — <span>{P.label}</span></p>
            <div className="tbl-card" style={{ marginBottom: 20 }}><div style={{ overflowX: 'auto' }}>
              <TkTable cols={[{ h: 'List', f: r => (r.list === undefined ? <b>Total</b> : <><b>{r.list}</b>{best && r.list === best.list && S.lists.length > 1 ? ' 🏆' : ''}</>) }, ...counts]}
                rows={S.lists} total={{ ...S.total, list: undefined }} empty="No list activity in this period." />
            </div></div>
            <details className="tk-logs"><summary>🗂 Daily logs <span className="tk-logs-sub">{plural(nDays, 'day')} logged · {plural(nLeads, 'transfer lead')} · {plural(groups.length, 'month')}</span></summary>
              <MonthLogs groups={groups} row={logRow}
                head={<tr><th>Date</th><th>VA</th><th>Lists</th><th className="num">Talk</th><th className="num">Calls</th><th className="num">Transfers</th><th className="num">Appts</th><th></th></tr>}
                totalsText={t => `${t.calls || 0} calls · ${t.transfers || 0} transfers · ${t.appointments || 0} appts`} />
            </details>
          </>
        )}
      </div>
      {modal && <VaModal k={modal.key} preset={modal.preset} me={me} vaKpi={vaKpi} va={va} team={{ roster, sources, transfers }} deals={deals} onClose={() => setModal(null)} say={say} />}
      {rosterOpen && <RosterModal deals={deals} vaKpi={vaKpi} team={{ roster, sources, transfers }} onClose={() => setRosterOpen(false)} say={say} />}
    </div>
  );
}

// ── person picker (people come from the team roster; admins can add someone) ──
const ROLE_OF = { va: 'VA', acq: 'ACQ' } as const;
function usePersonPicker(kind: 'va' | 'acq', roster: ReturnType<typeof useCollection>, admin: boolean, say: Say, init: { id?: string; name?: string; selectId?: string }) {
  const R = roster.items as Any[];
  const cur0 = init.selectId ? R.find(p => p.id === init.selectId) : TK.personFor(R, init.id, init.name);
  const oldName = !cur0 && init.name ? init.name : '';
  const [value, setValue] = useState(cur0 ? cur0.id : oldName ? 'old:' + oldName : '');
  const [ask, askNode] = useAsk();
  const opts: { id: string; name: string; notCurrent?: boolean }[] = TK.rosterOptions(R, ROLE_OF[kind]);
  const eligible = opts.length;
  const cur = R.find(p => p.id === value);
  if (cur && !opts.some(o => o.id === cur.id)) opts.push({ id: cur.id, name: TK.notCurrentLabel(cur.name), notCurrent: true });
  async function pick(v: string) {
    if (v !== '__add__') return setValue(v);
    const name = await ask({ title: kind === 'va' ? 'New VA name' : 'New Jr Acq rep name', label: 'Full name', placeholder: 'e.g. Maria Lopez', ok: 'Add to roster', required: 'Enter a name' });
    if (!name) return;
    const r = TK.addPerson(R, name, ROLE_OF[kind]);
    if (!r.person) return say(r.error || 'Enter a name');
    const e = await roster.save(r.person as Item); if (e) return say(e);
    setValue(r.person.id);
    say(r.added ? `${r.person.name} added to the team roster ✓` : `${r.person.name} is already on the roster — selected`);
  }
  const picked = (): { id: string; name: string } | null => {
    if (!value || value === '__add__') return null;
    if (value.startsWith('old:')) return { id: '', name: value.slice(4) };
    const p = R.find(x => x.id === value);
    return p ? { id: p.id, name: p.name } : null;
  };
  const select = (
    <select className="fi" value={value} onChange={e => pick(e.target.value)}>
      <option value="">{eligible ? `— Select ${kind === 'va' ? 'VA' : 'rep'} —` : TK.NO_ELIGIBLE_MSG}</option>
      {opts.map(p => <option key={p.id} value={p.id} disabled={p.notCurrent && p.id !== value}>{p.name}</option>)}
      {oldName && <option value={'old:' + oldName}>{oldName} (old name, not on the roster)</option>}
      {admin && <option value="__add__">＋ Add person…</option>}
    </select>
  );
  return { select, picked, askNode };
}

// ═════════ Daily VA Activity form ═════════
type Col_ = ReturnType<typeof useCollection>;
interface RowState { list: string; calls: string | number; contacts: string | number; transfers: string | number; appointments: string | number }
const blankRow = (): RowState => ({ list: '', calls: '', contacts: '', transfers: '', appointments: '' });
const blankLead = (): Any => ({ seller_name: '', phone: '', address: '', list: '', appointment_set: false, notes: '' });
const nn = (v: unknown) => Math.max(0, parseInt(String(v), 10) || 0);

function VaModal({ k, preset, me, vaKpi, va, team, deals, onClose, say }: {
  k: string | null; preset?: { date: string; personId: string; name: string }; me: Me; vaKpi: Record<string, Any>; va: Col_;
  team: { roster: Col_; sources: Col_; transfers: Col_ }; deals: Deal[]; onClose: () => void; say: Say;
}) {
  const admin = me.role === 'admin';
  const R = team.roster.items as Any[], T = team.transfers.items as Any[];
  const parsed = k ? TK.parseKey(k) : { date: preset?.date || todayStr(), name: preset?.name || '' };
  const data: Any = k ? vaKpi[k] || {} : {};
  const presetP = preset?.personId ? R.find(p => p.id === preset.personId) : null;
  const pp = usePersonPicker('va', team.roster, admin, say, presetP ? { selectId: presetP.id } : { id: data.va_id, name: data.va_name || parsed.name });
  const [confirm, confirmNode] = useConfirm();
  const [date, setDate] = useState(parsed.date);
  const [talk, setTalk] = useState(String(data.talk_time || ''));
  const dayFrom = k || preset ? { date: parsed.date, personId: TK.personIdFor(R, presetP ? presetP.id : data.va_id, presetP ? presetP.name : (data.va_name || parsed.name)) } : null;
  const [leads, setLeads] = useState<Any[]>(() => (dayFrom ? TK.dayTransfers(T, R, dayFrom.date, dayFrom.personId).map(t => ({ ...t })) : []));
  const oldLeads = k ? TK.unmigratedDayLeads(k, data, T) : [];
  const [oldNote, init] = (() => {
    if (Array.isArray(data.by_list) && data.by_list.length)
      return ['', data.by_list.map((r: Any) => ({ list: TK.matchList(r.list) || r.list || '', calls: r.calls || '', contacts: r.contacts || '', transfers: r.transfers || '', appointments: r.appointments || '' }))];
    if (k) {
      const one = TK.vaRows(data)[0];
      const known = TK.VA_LISTS.includes(one.list);
      return [!known && data.lists ? `Older entry — lists were typed as “${data.lists}” and it is counted under ${one.list}. To count it by list, pick the list (one row per list, split the numbers). Leave the list empty to keep it as it was.` : '',
        [{ list: known ? one.list : '', calls: data.calls || '', contacts: data.contacts || '', transfers: data.warm_transfers || '', appointments: data.appointments || '' }]];
    }
    return ['', [blankRow()]];
  })() as [string, RowState[]];
  const [rows, setRows] = useState<RowState[]>(init);
  const [saving, setSaving] = useState(false);

  const setRow = (i: number, f: keyof RowState, v: string) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, [f]: v } : r)));
  const setLead = (i: number, f: string, v: unknown) => setLeads(ls => ls.map((l, j) => (j === i ? { ...l, [f]: v } : l)));
  const tot = rows.reduce((t, r) => ({ calls: t.calls + nn(r.calls), transfers: t.transfers + nn(r.transfers), appointments: t.appointments + nn(r.appointments) }), { calls: 0, transfers: 0, appointments: 0 });
  const leadCount = leads.filter(l => l.id || l.seller_name || l.phone || l.address).length;
  const showLeadNote = tot.transfers !== leadCount && (tot.transfers || leadCount);

  async function save() {
    if (saving) return;
    if (!date) return say('Please pick a date');
    const who = pp.picked(); if (!who) return say('Please pick the VA');
    const old: Any = k ? vaKpi[k] || {} : {};
    const rs = rows.map(r => ({ list: r.list, calls: nn(r.calls), contacts: nn(r.contacts), transfers: nn(r.transfers), appointments: nn(r.appointments) }))
      .filter(r => r.list || r.calls || r.contacts || r.transfers || r.appointments);
    const keepOld = !!k && !(Array.isArray(old.by_list) && old.by_list.length) && rs.length <= 1 && !(rs[0] && rs[0].list) && !!old.lists;
    if (!keepOld) {
      if (!rs.length) return say('Fill in at least one list row');
      if (rs.some(r => !r.list)) return say('Pick the list for each row');
      const dup = rs.map(r => r.list).find((l, i, a) => a.indexOf(l) !== i);
      if (dup) return say(`"${dup}" is in two rows — use one row per list`);
    }
    const key = TK.makeKey(date, who.name);
    if (k && key !== k && !admin) return say('Only an admin can change the VA or date of a saved log.');
    if (key !== k && vaKpi[key] && !(await confirm({ title: 'Replace log?', body: `${who.name} already has a log for ${TK.fmtVaDate(date)}. Replace it?`, ok: 'Replace' }))) return;
    const others = T.filter(t => !leads.some(l => l.id && String(l.id) === String(t.id)));
    const newLeads = leads.filter(l => !l.id && (String(l.seller_name || '').trim() || String(l.phone || '').trim() || String(l.address || '').trim()));
    const dupMsgs = newLeads.map(l => {
      const d = TK.findDuplicates(l, others, deals as Any[]);
      return d.transfers.length || d.deals.length ? `${l.seller_name || l.phone || l.address}: already ${[...d.deals.map(x => 'deal ' + (x.address || x.seller_name || '')), ...d.transfers.map(x => 'transfer ' + (x.seller_name || x.address || ''))].join(', ')}` : '';
    }).filter(Boolean);
    if (dupMsgs.length && !(await confirm({ title: 'Possible duplicate lead(s)', body: dupMsgs.join('\n') + '\n\nSave anyway?', ok: 'Save anyway' }))) return;
    const t = keepOld ? { calls: rs[0]?.calls || 0, contacts: rs[0]?.contacts || 0, transfers: rs[0]?.transfers || 0, appointments: rs[0]?.appointments || 0 } : TK.vaTotals({ by_list: rs });
    const { id: _drop, ...oldRest } = old; void _drop;
    const entry: Any = { ...oldRest, va_name: who.name, talk_time: talk.trim(), calls: t.calls, contacts: t.contacts, warm_transfers: t.transfers, appointments: t.appointments };
    if (who.id) entry.va_id = who.id; else delete entry.va_id;
    if (!keepOld) { entry.by_list = rs; entry.lists = rs.map(r => r.list).join(', '); }
    setSaving(true);
    let e = await va.save({ id: key, ...entry } as unknown as Item);
    if (!e && k && k !== key) e = await va.remove(k);
    if (e) { setSaving(false); return say(e); }
    const cc = TK.findSource(team.sources.items as Any[], 'Cold Calling');
    const r = TK.dayLeadChanges(T, leads.filter(l => !l.deal_id), { vaId: who.id, vaName: who.name, date, sourceId: cc ? cc.id : '', newId: () => 'tr-' + newId() });
    if (r.changed.length) { const e2 = await team.transfers.saveMany(r.changed as Item[]); if (e2) { setSaving(false); return say(e2); } }
    setSaving(false);
    onClose();
    say(`Daily VA Activity saved ✓${r.added ? ` · ${plural(r.added, 'new lead')}` : ''}`);
  }
  async function del() {
    if (!k) return;
    if (!(await confirm({ title: 'Delete log?', body: `Delete log for ${TK.fmtVaDate(parsed.date)}?`, ok: '🗑 Delete', danger: true }))) return;
    const e = await va.remove(k); if (e) return say(e);
    onClose(); say('Deleted');
  }

  return (
    <LgModal title={k ? 'Edit Daily VA Activity' : 'Daily VA Activity'} onClose={onClose}
      footer={<>
        {k && admin && <button className="btn btn-danger btn-sm" onClick={del} style={{ marginRight: 'auto' }}>🗑 Delete</button>}
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </>}>
      <div className="field-row cols-2" style={{ marginBottom: 12 }}>
        <div className="field-group"><label>VA</label>{pp.select}</div>
        <div className="field-group"><label>Date</label><input className="fi" type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
      </div>
      <div className="field-row cols-2" style={{ marginBottom: 12 }}>
        <div className="field-group"><label>Talk Time (h:mm)</label><input className="fi" type="text" placeholder="2:30" maxLength={6} value={talk} onChange={e => setTalk(e.target.value)} /></div>
        <div className="field-group"></div>
      </div>
      <div className="field-row cols-1" style={{ marginBottom: 12 }}>
        <div className="field-group">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <label style={{ margin: 0 }}>Lists called <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(one row per list)</span></label>
            <button className="btn btn-secondary btn-sm" type="button" onClick={() => setRows([...rows, blankRow()])} style={{ fontSize: 11, padding: '3px 10px' }}>+ Another list</button>
          </div>
          <div className="va-rows-hdr"><span>List</span><span>Calls</span><span>Transfers</span><span>Appts</span><span></span></div>
          <div>
            {rows.map((r, i) => (
              <div key={i} className="va-row">
                <select className="fi" aria-label="List" value={r.list} onChange={e => setRow(i, 'list', e.target.value)}>
                  <option value="">— Pick list —</option>{TK.VA_LISTS.map(l => <option key={l}>{l}</option>)}
                  {r.list && !TK.VA_LISTS.includes(r.list) && <option>{r.list}</option>}
                </select>
                {(['calls', 'transfers', 'appointments'] as const).map(fl => (
                  <input key={fl} className="fi" type="number" min={0} inputMode="numeric" placeholder={fl === 'appointments' ? 'Appts' : fl[0].toUpperCase() + fl.slice(1)} aria-label={fl}
                    value={r[fl] === 0 ? '' : String(r[fl])} onChange={e => setRow(i, fl, e.target.value)} />
                ))}
                <button type="button" className="va-row-x" title="Remove this row" onClick={() => setRows(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blankRow()])}>✕</button>
              </div>
            ))}
          </div>
          <div className="va-row-totals">{rows.length > 1 ? `Day total: ${tot.calls} calls · ${tot.transfers} transfers · ${tot.appointments} appts` : ''}</div>
          {oldNote && <div className="tk-old-note">{oldNote}</div>}
        </div>
      </div>
      <div className="field-row cols-1" style={{ marginBottom: 12 }}>
        <div className="field-group">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <label style={{ margin: 0 }}>Warm transfer leads <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(each seller handed over this day)</span></label>
            <button className="btn btn-primary btn-sm" type="button" onClick={() => setLeads([...leads, blankLead()])} style={{ fontSize: 11, padding: '3px 10px' }}>+ Add lead</button>
          </div>
          <div>
            {!leads.length ? <div className="tk-logs-sub" style={{ padding: '4px 0' }}>No leads yet — click <b>+ Add lead</b> for each seller handed over.</div>
              : leads.map((l, i) => l.deal_id ? (
                <div key={l.id || i} className="va-lead va-lead-done"><b>{l.seller_name || '—'}</b> <span className="tk-logs-sub">{[l.address, l.phone, l.list].filter(Boolean).join(' · ')}</span>
                  <div className="va-lead-foot"><TransferStatus t={l} deals={deals} /> <span className="tk-logs-sub">· converted to a deal — edit it in the Deal Database</span></div></div>
              ) : (
                <div key={l.id || i} className="va-lead">
                  <div className="va-lead-g">
                    <input className="fi" placeholder="Seller name" aria-label="Seller name" value={l.seller_name || ''} onChange={e => setLead(i, 'seller_name', e.target.value)} />
                    <input className="fi" placeholder="Phone" aria-label="Phone" inputMode="tel" value={l.phone || ''} onChange={e => setLead(i, 'phone', e.target.value)} />
                    <input className="fi" placeholder="Property address" aria-label="Property address" style={{ gridColumn: '1/-1' }} value={l.address || ''} onChange={e => setLead(i, 'address', e.target.value)} />
                    <select className="fi" aria-label="List" value={l.list || ''} onChange={e => setLead(i, 'list', e.target.value)}>
                      <option value="">— List —</option>{TK.VA_LISTS.map(x => <option key={x}>{x}</option>)}
                      {l.list && !TK.VA_LISTS.includes(l.list) && <option>{l.list}</option>}
                    </select>
                    <select className="fi" aria-label="Appointment set?" value={l.appointment_set ? 'yes' : 'no'} onChange={e => setLead(i, 'appointment_set', e.target.value === 'yes')}>
                      <option value="no">Appt set: No</option><option value="yes">Appt set: Yes</option>
                    </select>
                    <input className="fi" placeholder="Notes" aria-label="Notes" style={{ gridColumn: '1/-1' }} value={l.notes || ''} onChange={e => setLead(i, 'notes', e.target.value)} />
                  </div>
                  <div className="va-lead-foot">
                    {l.id ? <><TransferStatus t={l} deals={deals} /> <span className="tk-logs-sub">· saved lead — Convert it from the Daily logs</span></> : <span className="tk-logs-sub">New lead</span>}
                    {!l.id && <button type="button" className="va-row-x" title="Remove this lead" onClick={() => setLeads(leads.filter((_, j) => j !== i))}>✕</button>}
                  </div>
                </div>
              ))}
          </div>
          {showLeadNote ? <div className="tk-old-note">{`${plural(tot.transfers, 'transfer')} in the list rows, ${plural(leadCount, 'lead')} entered — that's OK, you can still save.`}</div> : null}
          {oldLeads.length > 0 && <div>
            <div className="tk-logs-sub" style={{ marginTop: 8, fontWeight: 700 }}>Older leads saved with this day (read-only)</div>
            {oldLeads.map((l: Any, i: number) => <div key={i} className="tk-logs-sub">• {[l.name, l.phone, l.address].filter(Boolean).join(' · ') || '—'}{l.closed ? ' · ✓ closed' : ''}{l.close_notes ? ' · ' + l.close_notes : ''}</div>)}
          </div>}
        </div>
      </div>
      {pp.askNode}{confirmNode}
    </LgModal>
  );
}

// ═════════ Jr Acq KPI ═════════
export function AcqKpi({ rows, me, say }: { rows: DealRow[]; me: Me; say: Say }) {
  const admin = me.role === 'admin', money = admin;
  const acq = useCollection('acq_kpi');
  const team = useTeam();
  const loansCol = useCollection(admin ? 'winfin' : '__none__');
  const [f, setF] = useState<Filters>(blankFilters);
  const [modal, setModal] = useState<{ key: string | null } | null>(null);
  const [rosterOpen, setRosterOpen] = useState(false);
  const deals = useMemo(() => rows.map(r => r.data), [rows]);
  const acqKpi = useMemo(() => toMap(acq.items), [acq.items]);
  const R = team.roster.items as Any[], sources = team.sources.items as Any[];
  const base = { acqKpi, deals: deals as Any[], roster: R, sources, loans: money ? (loansCol.items as Any[]) : [], money };
  const ever = TK.acqSummary({ ...base, period: TK.teamPeriod('all'), money: false });
  const ppl = new Map(TK.rosterOptions(R, 'ACQ').map(p => [p.id, p.name] as [string, string])); ever.people.forEach((p: Any) => ppl.set(p.id, p.name));
  const people = [...ppl].map(([v, t]) => ({ v, t })).sort((a, b) => a.t.localeCompare(b.t));
  const srcNames = [...new Set([...sources.filter(s => s.active !== false).map(s => s.name as string), ...ever.sources.map((s: Any) => s.source as string)])].map(s => ({ v: s, t: s }));
  const person = people.some(o => o.v === f.person) ? f.person : '', source = srcNames.some(o => o.v === f.list) ? f.list : '';
  const P = periodFor(f);
  const S = TK.acqSummary({ ...base, period: P, person, source });
  const moneyCol: Col[] = money ? [{ h: 'Net profit', f: r => <TkMoney v={r.net} />, title: 'Deal net (before partner split) of the closed deals — Admin only' }] : [];
  const ucCol: Col = { h: 'Deals under contract', f: r => <b>{r.contracts}</b>, title: 'Deals with this rep, contract signed in the period (Deal Database)' };
  const closedCol: Col = { h: 'Closed', f: r => (r.closed ? <b style={{ color: 'var(--green,#15803d)' }}>{r.closed}</b> : 0), title: 'Deals with this rep closed in the period (Deal Database)' };
  const groups = TK.logsByMonth(acqKpi, R, 'acq', { person, from: f.from, to: f.to });
  const nDays = groups.reduce((a, g) => a + g.days, 0);
  const loaded = acq.loaded && team.roster.loaded && team.sources.loaded;

  return (
    <div className="lg lg-page">
      <div className="page">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
          <div style={{ fontSize: 22, fontWeight: 900, color: '#7c3aed' }}>🎯 Jr Acq Sales Rep KPI</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
            {admin && <button className="btn btn-secondary btn-sm" onClick={() => setRosterOpen(true)}>👥 Team roster</button>}
            <button className="btn btn-primary btn-sm" onClick={() => setModal({ key: null })}>+ Log Rep Day</button>
          </div>
        </div>
        {acq.error && <div className="err">{acq.error}</div>}
        <PeriodBar f={f} set={setF} people={people} lists={srcNames} allPeople="All reps" allLists="All sources" />
        {!loaded ? <div className="empty-state" style={{ padding: 16 }}>Loading…</div> : (
          <>
            <p className="sec-label">🎯 Rep performance — <span>{P.label}</span> <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--text-muted)' }}>(contracts / closed from the Deal Database)</span></p>
            <div className="tbl-card" style={{ marginBottom: 20 }}><div style={{ overflowX: 'auto' }}>
              <TkTable cols={[{ h: 'Rep', f: r => (r.id ? <><b>{r.name}</b>{r.days ? <span className="tk-logs-sub"> {plural(r.days, 'day')}</span> : null}</> : <b>Total</b>) },
                { h: 'Process calls', f: r => r.processCalls }, { h: 'Offers', f: r => r.offers }, ucCol, closedCol, ...moneyCol,
                { h: 'Calls→Offer', f: r => TK.pct(r.rates.callsToOffer) }, { h: 'Offer→Contract', f: r => TK.pct(r.rates.offerToContract) }, { h: 'Contract→Closed', f: r => TK.pct(r.rates.contractToClosed) }]}
                rows={S.people} total={{ ...S.total, id: '' }} empty={<>No rep activity in this period yet — click <b>+ Log Rep Day</b>.</>} />
            </div></div>
            <p className="sec-label">📍 By lead source — <span>{P.label}</span> <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--text-muted)' }}>(the reps&apos; deals, from the Deal Database)</span></p>
            <div className="tbl-card" style={{ marginBottom: 20 }}><div style={{ overflowX: 'auto' }}>
              <TkTable cols={[{ h: 'Lead source', f: r => (r.source === undefined ? <b>Total</b> : <b>{r.source}</b>) }, ucCol, closedCol, ...moneyCol, { h: 'Contract→Closed', f: r => TK.pct(r.rates.contractToClosed) }]}
                rows={S.sources} total={S.sourceTotal} empty="No deals under contract or closed in this period." />
            </div></div>
            <details className="tk-logs"><summary>🗂 Daily logs <span className="tk-logs-sub">{plural(nDays, 'day')} logged · {plural(groups.length, 'month')}</span></summary>
              <MonthLogs groups={groups}
                head={<tr><th>Date</th><th>Rep</th><th className="num">Process calls</th><th className="num">Offers</th><th className="num" title="As reported by the rep">Under contract (reported)</th><th title="Older logs only — kept as history">Older log</th><th>Notes</th><th></th></tr>}
                row={x => {
                  const e = x.e, tt = TK.acqTotals(e);
                  const old = [tt.dials ? `${tt.dials} calls` : '', tt.appointments ? `${tt.appointments} appts` : '', tt.opps ? `${tt.opps} opps` : '', tt.typedClosed ? `${tt.typedClosed} closed (typed)` : ''].filter(Boolean).join(' · ');
                  return <tr key={x.key || x.date + x.personId}><td style={{ whiteSpace: 'nowrap' }}><b>{TK.fmtVaDate(x.date)}</b><TodayTag d={x.date} /></td><td><b>{x.name || '—'}</b></td>
                    <td className="num">{tt.processCalls}</td><td className="num">{tt.offers}</td><td className="num"><b>{tt.reportedUC}</b></td><td className="tk-logs-sub">{old}</td>
                    <td className="tk-notes">{e.notes || ''}</td><td><span className="va-edit-link" onClick={() => setModal({ key: x.key })}>Edit</span></td></tr>;
                }}
                totalsText={t => `${t.processCalls} process calls · ${t.offers} offers · ${t.reportedUC} under contract (reported)`} />
            </details>
          </>
        )}
      </div>
      {modal && <AcqModal k={modal.key} me={me} acqKpi={acqKpi} acq={acq} roster={team.roster} onClose={() => setModal(null)} say={say} />}
      {rosterOpen && <RosterModal deals={deals} acqKpi={acqKpi} team={team} onClose={() => setRosterOpen(false)} say={say} />}
    </div>
  );
}

function AcqModal({ k, me, acqKpi, acq, roster, onClose, say }: { k: string | null; me: Me; acqKpi: Record<string, Any>; acq: Col_; roster: Col_; onClose: () => void; say: Say }) {
  const admin = me.role === 'admin';
  const parsed = k ? TK.parseKey(k) : { date: todayStr(), name: '' };
  const data: Any = k ? acqKpi[k] || {} : {};
  const t0 = TK.acqTotals(data);
  const pp = usePersonPicker('acq', roster, admin, say, { id: data.rep_id, name: data.rep_name || parsed.name });
  const [confirm, confirmNode] = useConfirm();
  const [date, setDate] = useState(parsed.date);
  const [v, setV] = useState({ process_calls: String(t0.processCalls || ''), offers_made: String(t0.offers || ''), under_contract: String(t0.reportedUC || ''), notes: String(data.notes || '') });
  const [saving, setSaving] = useState(false);
  const oldBits = [t0.dials ? `${t0.dials} calls` : '', t0.appointments ? `${t0.appointments} appointments` : '', t0.opps ? `${t0.opps} opps to closer` : '', t0.typedClosed ? `${t0.typedClosed} deals closed (typed)` : ''].filter(Boolean);
  async function save() {
    if (saving) return;
    if (!date) return say('Please pick a date');
    const who = pp.picked(); if (!who) return say('Please pick the rep');
    const key = TK.makeKey(date, who.name);
    if (k && key !== k && !admin) return say('Only an admin can change the rep or date of a saved log.');
    if (key !== k && acqKpi[key] && !(await confirm({ title: 'Replace log?', body: `${who.name} already has a log for ${TK.fmtVaDate(date)}. Replace it?`, ok: 'Replace' }))) return;
    const { id: _drop, ...old } = data; void _drop;
    const entry: Any = { ...old, rep_name: who.name, form: 3, process_calls: nn(v.process_calls), offers_made: nn(v.offers_made), under_contract: nn(v.under_contract), notes: v.notes.trim() };
    if (!old.form && 'contacts' in old) { entry.dials = +old.process_calls || 0; delete entry.contacts; }
    if (who.id) entry.rep_id = who.id; else delete entry.rep_id;
    setSaving(true);
    let e = await acq.save({ id: key, ...entry } as unknown as Item);
    if (!e && k && k !== key) e = await acq.remove(k);
    setSaving(false);
    if (e) return say(e);
    onClose(); say('Rep day logged ✓');
  }
  async function del() {
    if (!k) return;
    if (!(await confirm({ title: 'Delete log?', body: `Delete log for ${TK.fmtVaDate(parsed.date)}?`, ok: '🗑 Delete', danger: true }))) return;
    const e = await acq.remove(k); if (e) return say(e);
    onClose(); say('Deleted');
  }
  const num = (f: 'process_calls' | 'offers_made' | 'under_contract', l: string) => (
    <div className="field-group"><label>{l}</label><input className="fi" type="number" min={0} inputMode="numeric" placeholder="0" value={v[f]} onChange={e => setV({ ...v, [f]: e.target.value })} /></div>
  );
  return (
    <LgModal title={k ? 'Edit Rep Day' : 'Log Rep Day'} onClose={onClose}
      footer={<>
        {k && admin && <button className="btn btn-danger btn-sm" onClick={del} style={{ marginRight: 'auto' }}>🗑 Delete</button>}
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </>}>
      <div className="field-row cols-2" style={{ marginBottom: 12 }}>
        <div className="field-group"><label>Rep</label>{pp.select}</div>
        <div className="field-group"><label>Date</label><input className="fi" type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
      </div>
      <div className="field-row cols-3" style={{ marginBottom: 12 }}>
        {num('process_calls', 'Process calls')}{num('offers_made', 'Offers')}{num('under_contract', 'Deals under contract')}
      </div>
      <div className="field-row cols-1" style={{ marginBottom: 12 }}>
        <div className="field-group"><label>Notes <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(optional)</span></label><input className="fi" type="text" placeholder="e.g. Great day on PPL leads…" value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} /></div>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>The KPI tables count deals under contract and closed deals from the Deal Database (the deal&apos;s Acquisition rep). The number you report here is kept in the daily log.</div>
      {oldBits.length > 0 && <div className="tk-old-note">Older log: {oldBits.join(' · ')}. Kept as history.</div>}
      {pp.askNode}{confirmNode}
    </LgModal>
  );
}

// ═════════ Team Roster & Lead Sources (admin) ═════════
function RosterModal({ deals, vaKpi, acqKpi, team, onClose, say }: {
  deals: Deal[]; vaKpi?: Record<string, Any>; acqKpi?: Record<string, Any>; team: { roster: Col_; sources: Col_; transfers: Col_ }; onClose: () => void; say: Say;
}) {
  const vaCol = useCollection(vaKpi ? '__none__' : 'va_kpi'), acqCol = useCollection(acqKpi ? '__none__' : 'acq_kpi');
  const winfin = useCollection('winfin'), monthly = useCollection('monthly'), settings = useCollection('settings');
  const [confirm, confirmNode] = useConfirm();
  const [newName, setNewName] = useState(''), [newSrc, setNewSrc] = useState('');
  const R = [...(team.roster.items as Any[])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const current = R.filter(p => !p.archived), archived = R.filter(p => p.archived);
  const savePerson = async (p: Any) => { const e = await team.roster.save(p as Item); if (e) say(e); };
  async function add() {
    const n = newName.trim().replace(/\s+/g, ' '); if (!n) return;
    if (TK.findPersonByName(R, n)) return say('Already on the roster');
    const e = await team.roster.save({ id: TK.personKey(n), name: n, roles: [], active: true } as unknown as Item); if (e) return say(e);
    setNewName('');
  }
  async function removePerson(p: Any) {
    const refs = TK.personReferences(p, { deals: deals as Any[], transfers: team.transfers.items as Any[], vaKpi: vaKpi || toMap(vaCol.items), acqKpi: acqKpi || toMap(acqCol.items), winfin: winfin.items as Any[], monthly: toMap(monthly.items) });
    if (refs.length) {
      const where = refs.map(r => `${r.count} ${r.label}`).join(', ');
      if (!(await confirm({ title: `Archive ${p.name}?`, ok: 'Archive', body: `${p.name} appears on ${where}, so they can't be deleted.\n\nArchiving keeps their name on those records, unticks Active, removes all roles and hides them from new deals. You can restore them later.` }))) return;
      await savePerson(TK.archivePerson(p, new Date().toISOString()));
      say(`${p.name} archived`);
    } else {
      if (!(await confirm({ title: `Delete ${p.name} permanently?`, ok: 'Delete', danger: true, body: `${p.name} isn't used on any deal, log or report. This removes them from the roster.` }))) return;
      const e = await team.roster.remove(p.id); if (e) return say(e);
      // drop the name from the old name lists too, so nothing brings them back
      for (const s of settings.items as Any[]) {
        if (!['va_names', 'acq_names', 'team_names'].includes(s.id) || !Array.isArray(s.names)) continue;
        const names = s.names.filter((n: string) => TK.personKey(n) !== TK.personKey(p.name));
        if (names.length !== s.names.length) await settings.save({ ...s, names } as unknown as Item);
      }
      say(`${p.name} deleted`);
    }
  }
  async function restore(p: Any) {
    const was = p.archived_roles && p.archived_roles.length ? ' with their previous roles (' + p.archived_roles.map((r: string) => TK.ROLE_LABELS[r] || r).join(', ') + ')' : '';
    if (!(await confirm({ title: `Restore ${p.name}?`, ok: 'Restore', body: `They become Active again${was}.` }))) return;
    await savePerson(TK.restorePerson(p, new Date().toISOString())); say(`${p.name} restored`);
  }
  async function addSource() {
    const n = newSrc.trim(); if (!n) return;
    if (TK.findSource(team.sources.items as Any[], n)) return say('That source already exists');
    const e = await team.sources.save({ id: TK.sourceKey(n), name: n, aliases: [], active: true } as unknown as Item); if (e) return say(e);
    setNewSrc('');
  }
  return (
    <LgModal title="👥 Team Roster & Lead Sources" onClose={onClose} small={false} footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div className="section-label" style={{ marginBottom: 6 }}>Team roster</div>
      <div style={{ overflowX: 'auto' }}>
        <table className="dt"><thead><tr><th>Name</th>{TK.ROLES.map(r => <th key={r} style={{ textAlign: 'center' }}>{TK.ROLE_LABELS[r]}</th>)}<th style={{ textAlign: 'center' }}>Active</th><th></th></tr></thead>
          <tbody>{current.map(p => (
            <tr key={p.id}><td style={{ fontWeight: 700 }}>{p.name}</td>
              {TK.ROLES.map(r => <td key={r} style={{ textAlign: 'center' }}><input type="checkbox" checked={(p.roles || []).includes(r)}
                onChange={e => savePerson({ ...p, roles: e.target.checked ? [...new Set([...(p.roles || []), r])] : (p.roles || []).filter((x: string) => x !== r) })} /></td>)}
              <td style={{ textAlign: 'center' }}><input type="checkbox" checked={p.active !== false} onChange={e => savePerson({ ...p, active: e.target.checked })} /></td>
              <td style={{ textAlign: 'right' }}><button className="btn btn-secondary btn-xs" title="Delete (if unused) or archive" onClick={() => removePerson(p)}>Remove…</button></td></tr>
          ))}</tbody></table>
        {archived.length > 0 && <>
          <div className="section-label" style={{ margin: '14px 0 6px' }}>Archived <span style={{ fontWeight: 500, textTransform: 'none', color: 'var(--text-muted)' }}>(kept on old deals and reports · hidden from new deals)</span></div>
          {archived.map(p => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--border)', fontSize: 12.5 }}>
              <span><b>{p.name}</b>{p.archived_roles && p.archived_roles.length ? <span style={{ color: 'var(--text-muted)' }}> · was {p.archived_roles.map((r: string) => TK.ROLE_LABELS[r] || r).join(', ')}</span> : null}</span>
              <button className="btn btn-secondary btn-xs" onClick={() => restore(p)}>Restore</button>
            </div>
          ))}
        </>}
      </div>
      <div style={{ display: 'flex', gap: 6, margin: '8px 0 16px' }}><input className="fi" placeholder="New person's full name" style={{ flex: 1 }} value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); }} /><button className="btn btn-secondary btn-sm" onClick={add}>+ Add person</button></div>
      <div className="section-label" style={{ marginBottom: 6 }}>Lead sources <span style={{ fontWeight: 500, textTransform: 'none', color: 'var(--text-muted)' }}>(used on deals and in the monthly report)</span></div>
      <div>{(team.sources.items as Any[]).map(s => (
        <label key={s.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, margin: '0 10px 6px 0', fontSize: 12.5, fontWeight: 600 }}>
          <input type="checkbox" checked={s.active !== false} onChange={async e => { const er = await team.sources.save({ ...s, active: e.target.checked } as unknown as Item); if (er) say(er); }} />{s.name}
        </label>
      ))}</div>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}><input className="fi" placeholder="New source, e.g. Direct Mail" style={{ flex: 1 }} value={newSrc} onChange={e => setNewSrc(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addSource(); }} /><button className="btn btn-secondary btn-sm" onClick={addSource}>+ Add source</button></div>
      {confirmNode}
    </LgModal>
  );
}
