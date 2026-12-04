'use client';
import { useMemo, useState } from 'react';
import {
  STAGES, STAGE_ROW, STAGE_ORDER, DB_HIDDEN_STAGES, ACTIVE_STAGES, DEAL_TYPES, typeCode, daysUntil, alertsFor,
  checklistSummary, stageLabel, nextTask, activityAge, agoText, usDate, phaseOf, type Deal,
} from '@/lib/dealModel';
import type { DealRow } from './TrackerApp';
import { PayoffIcon } from './PayoffIcon';
import { signatureProgress } from '@/lib/heirs';

/** "Heirs 3/7 signed" under the address, only on deals that have heirs. */
function HeirChip({ d }: { d: Deal }) {
  const s = signatureProgress(d);
  if (!s.heirs) return null;
  const all = s.total > 0 && s.signed === s.total;
  return <span className={`sigprog heirchip ${all ? 'all' : ''}`} title={`${s.heirs} heir${s.heirs === 1 ? '' : 's'} · ${s.signed} of ${s.total} documents signed`}>Heirs {s.total ? `${s.signed}/${s.total} signed` : s.heirs}</span>;
}

type SortKey = 'urgent' | 'address' | 'stage' | 'type' | 'price' | 'closing' | 'dtc' | 'moc' | 'source';
const SORT_NAMES: Record<SortKey, string> = { urgent: 'needs attention first', address: 'address', stage: 'stage', type: 'type', price: 'price', closing: 'closing date', dtc: 'days to close', moc: 'time under contract', source: 'lead source' };
const SORT_OPTS = new Set(['urgent:1', 'address:1', 'stage:1', 'type:1', 'price:-1', 'price:1', 'closing:1', 'dtc:1', 'moc:-1', 'source:1']);
const STAGE_SORT = ['ATTENTION', 'PENDING', 'PENDING PHOTOS', 'HOT', 'WARM', 'COLD', 'MLS'];

/** How urgent a deal is: [tier, tiebreak], lower first. Tiers: closing overdue (most overdue first), closing today,
 *  closing within 7 days (soonest first), inspection ended (most overdue first), inspection today, inspection within
 *  7 days. Same rules as the "need attention" list; deals without an alert get tier 99 and keep their order. */
function urgency(d: Deal, today: Date): [number, number] {
  if (!alertsFor(d, today).length) return [99, 0];
  const c = d.closing_date ? daysUntil(d.closing_date, today) : null;
  const i = d.inspection_end_date ? daysUntil(d.inspection_end_date, today) : null;
  if (c !== null && c < 0) return [0, c];
  if (c === 0) return [1, 0];
  if (c !== null && c <= 7) return [2, c];
  if (i !== null && i < 0) return [3, i];
  if (i === 0) return [4, 0];
  if (i !== null && i <= 7) return [5, i];
  return [99, 0];
}

const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };
const addrNum = (a?: string) => { const m = /^\s*(\d+)/.exec(a || ''); return m ? +m[1] : Number.MAX_SAFE_INTEGER; };
const money = (v: unknown) => { const n = Number(String(v ?? '').replace(/[^0-9.-]/g, '')); return v !== '' && v != null && Number.isFinite(n) && n ? '$' + n.toLocaleString('en-US') : '—'; };
const zillow = (a?: string) => (a ? `https://www.zillow.com/homes/${encodeURIComponent(a)}_rb/` : '');
const safeUrl = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : '');

export function StageBadge({ stage }: { stage?: string }) {
  const st = STAGES[String(stage || '')];
  if (!st) return <span className="sbadge" style={{ color: 'var(--muted)', borderColor: 'var(--line)' }}>{stage || '—'}</span>;
  return <span className="sbadge" style={{ background: st.bg, color: st.color, borderColor: st.border }}>{st.icon} {stage}</span>;
}
export function TypeBadge({ t }: { t?: string }) {
  const c = typeCode(t);
  return c ? <span className={`type ${c.cls}`}>{c.code}</span> : <span className="muted">—</span>;
}

export default function DealDatabase({ rows, onOpen, onSave, onReorder, say }: {
  rows: DealRow[];
  onOpen: (id: string) => void;
  onNew: () => void;
  onSave: (d: Deal, o?: { expectUpdatedAt?: string }) => Promise<string | null>;
  onReorder: (ids: string[]) => void;
  say: (m: string) => void;
}) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [stage, setStage] = useState('');
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 } | null>({ k: 'urgent', dir: 1 });   // most urgent first by default
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const today = startOfToday();

  const all = useMemo(() => [...rows].sort((a, b) => {
    const ao = a.sort_order ?? 9999, bo = b.sort_order ?? 9999;
    if (ao !== bo) return ao - bo;
    return String(b.data.created_at || '').localeCompare(String(a.data.created_at || ''));
  }), [rows]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    all.forEach(r => { const s = String(r.data.stage || ''); if (s) c[s] = (c[s] || 0) + 1; });
    return c;
  }, [all]);
  const allCount = all.filter(r => !DB_HIDDEN_STAGES.has(String(r.data.stage || ''))).length;

  const quick = useMemo(() => {
    const active = all.filter(r => !['CLOSED', 'DEAD'].includes(String(r.data.stage)));
    const t = (x: string) => active.filter(r => r.data.deal_type === x).length;
    return {
      onContract: active.filter(r => phaseOf(r.data.stage) === 'under_contract').length,
      ws: t('Wholesale'), nov: t('Novation'), s2: t('Sub 2'), s2n: t('Sub 2 Novation'), cf: t('Creative Financing'),
    };
  }, [all]);

  const alerts = useMemo(() => all.map(r => ({ r, a: alertsFor(r.data, today) })).filter(x => x.a.length),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all]);

  let shown = all;
  const ql = q.trim().toLowerCase();
  if (ql) shown = shown.filter(r => [r.data.address, r.data.seller_name || r.data.owner_name, r.data.phone, r.data.notes].join(' ').toLowerCase().includes(ql));
  shown = stage ? shown.filter(r => r.data.stage === stage) : shown.filter(r => !DB_HIDDEN_STAGES.has(String(r.data.stage || '')));
  if (type) shown = shown.filter(r => String(r.data.deal_type || '').includes(type));
  if (sort?.k === 'urgent') {
    const pos = new Map(shown.map((r, n) => [r.id, n]));
    const u = new Map(shown.map(r => [r.id, urgency(r.data, today)]));
    shown = [...shown].sort((a, b) => { const x = u.get(a.id)!, y = u.get(b.id)!; return x[0] - y[0] || x[1] - y[1] || pos.get(a.id)! - pos.get(b.id)!; });
  } else if (sort) {
    const key = (d: Deal): number | string => {
      switch (sort.k) {
        case 'urgent': return 0;
        case 'address': return addrNum(d.address);
        case 'stage': { const i = STAGE_SORT.indexOf(String(d.stage)); return i < 0 ? 99 : i; }
        case 'type': { const i = DEAL_TYPES.indexOf(String(d.deal_type)); return i < 0 ? 99 : i; }
        case 'price': return Number(d.contract_price ?? d.asking_price) || 0;
        case 'closing': return d.closing_date || '9999';
        case 'dtc': { const n = daysUntil(d.closing_date, today); return n === null ? 99999 : n; }
        case 'moc': { const n = daysUntil(d.signing_date, today); return n === null ? 99999 : -n; }
        case 'source': return String(d.lead_source || '').toLowerCase();
      }
    };
    shown = [...shown].sort((a, b) => { const ka = key(a.data), kb = key(b.data); return ka < kb ? -sort.dir : ka > kb ? sort.dir : 0; });
  }

  function th(label: string, k: SortKey) {
    const on = sort?.k === k;
    return (
      <th className={`s ${on ? (sort!.dir === 1 ? 'asc' : 'desc') : ''}`} onClick={() => setSort(on ? (sort!.dir === 1 ? { k, dir: -1 } : null) : { k, dir: 1 })}>
        {label}
      </th>
    );
  }

  async function toggleMemo(r: DealRow) {
    const next = { ...r.data, memo_filed: r.data.memo_filed === 'Yes' ? 'No' : 'Yes' };
    const err = await onSave(next, { expectUpdatedAt: r.updated_at });
    say(err || `Memo marked ${next.memo_filed === 'Yes' ? 'filed' : 'not filed'}`);
  }

  function drop(targetId: string) {
    if (!dragId || dragId === targetId) return;
    const ids = all.map(r => r.id).filter(id => id !== dragId);
    ids.splice(ids.indexOf(targetId), 0, dragId);
    onReorder(ids);
  }

  const canDrag = !sort;

  return (
    <>
      <div className="head db-head">
        <div>
          <h1>Deal Database</h1>
          <div className="sub">{shown.length} deal{shown.length !== 1 ? 's' : ''} shown</div>
        </div>
        <div className="typeline" role="group" aria-label="Filter by deal type">
          <button className={`tl ${!type ? 'on' : ''}`} onClick={() => setType('')}><b>{quick.onContract}</b> on contract</button>
          {([['Wholesale', quick.ws], ['Novation', quick.nov], ['Sub 2', quick.s2], ['Sub 2 Novation', quick.s2n, 'Sub 2 Nov'], ['Creative Financing', quick.cf, 'Creative Fin.']] as [string, number, string?][]).map(([t, n, label]) => (
            <button key={t} className={`tl ${type === t ? 'on' : ''}`} onClick={() => setType(type === t ? '' : t)} title={type === t ? 'Show all types' : `Show only ${t}`}>
              <b>{n}</b> {label || t}
            </button>
          ))}
        </div>
        <div className="tools">
          <input id="db-search" type="search" placeholder="Search address, seller, phone, notes…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search deals" />
          <select id="db-type" value={type} onChange={e => setType(e.target.value)} aria-label="Deal type" className="only-phone">
            <option value="">All Types</option>
            {DEAL_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Sort by" value={sort ? `${sort.k}:${sort.dir}` : ''} onChange={e => { const [k, dir] = e.target.value.split(':'); setSort(k ? { k: k as SortKey, dir: Number(dir) as 1 | -1 } : null); }}>
            <option value="urgent:1">Sort: needs attention first</option>
            <option value="">Sort: my order (drag rows)</option>
            <option value="address:1">Sort: address</option>
            <option value="stage:1">Sort: stage</option>
            <option value="type:1">Sort: type</option>
            <option value="price:-1">Sort: price, high to low</option>
            <option value="price:1">Sort: price, low to high</option>
            <option value="closing:1">Sort: closing date</option>
            <option value="dtc:1">Sort: days to close</option>
            <option value="moc:-1">Sort: longest under contract</option>
            <option value="source:1">Sort: lead source</option>
            {sort && !SORT_OPTS.has(`${sort.k}:${sort.dir}`) && <option value={`${sort.k}:${sort.dir}`}>Sort: {SORT_NAMES[sort.k]} (reversed)</option>}
          </select>
          {sort && sort.k !== 'urgent' && <button className="btn" onClick={() => setSort({ k: sort.k, dir: sort.dir === 1 ? -1 : 1 })} title="Reverse the order" aria-label="Reverse sort order">⇅</button>}
        </div>
      </div>

      <div className="filterbar">
        <div className="chips">
          <button className={`chip ${!stage ? 'on' : ''}`} onClick={() => setStage('')}>
            All <span className="n">{allCount}</span>
          </button>
          {STAGE_ORDER.filter(s => counts[s]).map(s => {
            const st = STAGES[s], on = stage === s;
            return (
              <button key={s} className={`chip ${on ? 'on' : ''} ${DB_HIDDEN_STAGES.has(s) ? 'arch' : ''}`} onClick={() => setStage(on ? '' : s)}>
                <i className="dot sw" style={{ background: STAGE_ROW[s] || st.bg, borderColor: st.color }} />{stageLabel(s)} <span className="n">{counts[s]}</span>
              </button>
            );
          })}
        </div>
        {alerts.length > 0 && (
          <button className={`attn-btn ${showAlerts ? 'on' : ''}`} onClick={() => setShowAlerts(v => !v)} aria-expanded={showAlerts}>
            <b>{alerts.length}</b> need attention {showAlerts ? '▴' : '▾'}
          </button>
        )}
      </div>

      {alerts.length > 0 && showAlerts && (
        <div className="attn">
          {alerts.map(({ r, a }) => (
            <button key={r.id} className="al" onClick={() => onOpen(r.id)} title={r.data.address}>
              <b>{String(r.data.address || '(no address)').split(',')[0]}</b> {a.join(' · ')}
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <div className="tablebox"><div className="empty">No deals match. Clear the search or pick another filter.</div></div>
      ) : stage === 'CLOSED' || stage === 'DEAD' ? (
        <div className="tablebox">
          <table className="tk">
            <thead><tr><th>Address</th><th>Type</th><th>Seller</th><th>Phone</th><th>Email</th><th>Signed</th>
              {stage === 'CLOSED' ? <><th>Actual Close Date</th><th>Funded?</th></> : <><th>Cancel Date</th><th>Reason</th><th>Agreement</th></>}
              <th>Source</th></tr></thead>
            <tbody>
              {shown.map(({ id, data: d }) => (
                <tr key={id} className="tinted" onClick={() => onOpen(id)} style={{ ['--st' as string]: STAGE_ROW[String(d.stage)] || '#fff' }}>
                  <td className="addr">{d.address || '—'}<PayoffIcon dealId={id} /></td>
                  <td><TypeBadge t={d.deal_type} /></td>
                  <td className="small">{d.seller_name || d.owner_name || '—'}</td>
                  <td className="small nowrap">{d.phone || '—'}</td>
                  <td className="small">{String(d.email || '—')}</td>
                  <td className="small nowrap">{d.signing_date || '—'}</td>
                  {stage === 'CLOSED' ? (
                    <>
                      <td className="small nowrap" style={{ color: 'var(--green)', fontWeight: 700 }}>{String(d.actual_close_date || '—')}</td>
                      <td className="small">{String(d.all_parties_funded || '—')}</td>
                    </>
                  ) : (
                    <>
                      <td className="small nowrap late">{String(d.cancellation_date || '—')}</td>
                      <td className="small" style={{ maxWidth: 200 }}>{String(d.cancellation_reason || '—')}</td>
                      <td className="small">{String(d.cancellation_agreement_sent || '—')}</td>
                    </>
                  )}
                  <td className="small">{d.lead_source || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="tablebox hide-phone">
            <table className="tk">
              <thead>
                <tr>
                  <th style={{ width: 22 }} />
                  {th('Property', 'address')}{th('Stage', 'stage')}{th('Price', 'price')}{th('Closing', 'closing')}
                  <th>Memo</th><th>Checklist</th><th>Next task · Last activity</th><th />
                </tr>
              </thead>
              <tbody>
                {shown.map(r => <Row key={r.id} r={r} today={today} onOpen={onOpen} onMemo={toggleMemo}
                  drag={canDrag ? {
                    dragging: dragId === r.id, over: overId === r.id && dragId !== r.id,
                    start: () => setDragId(r.id), end: () => { setDragId(null); setOverId(null); },
                    over_: () => setOverId(r.id), drop: () => drop(r.id),
                  } : null} />)}
              </tbody>
            </table>
          </div>
          <div className="cards">
            {shown.map(r => <Card key={r.id} r={r} today={today} onOpen={onOpen} />)}
          </div>
        </>
      )}
    </>
  );
}

/** Left edge on rows that need attention: red when overdue, amber when due within a week */
function edge(d: Deal, today: Date) {
  const a = alertsFor(d, today);
  if (!a.length) return '';
  return a.some(x => /Overdue|Ended/.test(x)) ? 'edge-red' : 'edge-amber';
}

function dtcPill(d: Deal, today: Date) {
  const n = daysUntil(d.closing_date, today);
  if (n === null) return <span className="dtc none">—</span>;
  if (n < 0) return <span className="dtc past">PAST {Math.abs(n)}d</span>;
  if (n <= 7) return <span className="dtc hot">⚠ {n}d</span>;
  if (n <= 30) return <span className="dtc warm">{n}d</span>;
  return <span className="dtc ok">{n}d</span>;
}

function LastActivity({ d, today }: { d: Deal; today: Date }) {
  const a = activityAge(d, today);
  const cls = a.level === 'stale' ? 'late' : a.level === 'warn' ? 'warn' : '';
  if (!a.last) {
    if (a.since === 'tracking' && a.days !== null) return <span className={a.level === 'ok' ? 'muted' : cls} style={{ fontWeight: a.level === 'ok' ? 400 : 700 }}>None logged{a.days ? ` · ${a.days}d` : ''}</span>;
    return <span className="muted">None yet</span>;
  }
  return <span className={cls} style={{ fontWeight: 700 }}>{a.last.text} · {agoText(a.days)}</span>;
}

function NextTaskCell({ d, today }: { d: Deal; today: Date }) {
  const n = nextTask(d, today);
  if (!n) return <span className="muted">—</span>;
  const text = n.text.length > 60 ? n.text.slice(0, 57) + '…' : n.text;
  return (
    <>
      <b className={n.late ? 'late' : ''}>{text}</b>
      <div className="sub2">{n.owner}{n.due ? `${n.owner ? ' · ' : ''}${n.late ? 'was due ' : 'due '}${usDate(n.due)}` : ''}</div>
    </>
  );
}

function Row({ r, today, onOpen, onMemo, drag }: {
  r: DealRow; today: Date; onOpen: (id: string) => void; onMemo: (r: DealRow) => void;
  drag: null | { dragging: boolean; over: boolean; start: () => void; end: () => void; over_: () => void; drop: () => void };
}) {
  const d = r.data;
  const onBoard = phaseOf(d.stage) === 'under_contract';
  const cl = checklistSummary(d, today);
  const allDone = cl.total > 0 && cl.done === cl.total;
  const moc = d.signing_date ? -(daysUntil(d.signing_date, today) ?? 0) : null;
  const drive = safeUrl(d.google_drive);
  const z = zillow(d.address);
  return (
    <tr
      className={`tinted ${drag?.dragging ? 'dragging' : ''} ${drag?.over ? 'dropto' : ''} ${edge(d, today)}`}
      draggable={!!drag}
      onDragStart={drag ? e => { e.dataTransfer.effectAllowed = 'move'; drag.start(); } : undefined}
      onDragEnd={drag?.end}
      onDragOver={drag ? e => { e.preventDefault(); drag.over_(); } : undefined}
      onDrop={drag ? e => { e.preventDefault(); drag.drop(); } : undefined}
      onClick={() => onOpen(r.id)}
      style={{ ['--st' as string]: STAGE_ROW[String(d.stage)] || '#fff' }}
    >
      <td className="grip" onClick={e => e.stopPropagation()} title={drag ? 'Drag to reorder' : 'Choose "Sort: my order" to drag rows'}>⠿</td>
      <td>
        <div className="addr">{d.address || '—'}<PayoffIcon dealId={r.id} /><HeirChip d={d} /></div>
        <div className="sub2">
          {d.seller_name || d.owner_name || '—'}
          {d.phone && <> · <a href={`tel:${d.phone}`} onClick={e => e.stopPropagation()} className="nowrap">{d.phone}</a></>}
        </div>
      </td>
      <td>
        <div className="nowrap"><StageBadge stage={d.stage} /> <TypeBadge t={d.deal_type} /></div>
        <div className="sub2">{d.lead_source || 'No source'}</div>
      </td>
      <td className="price" title={d.contract_price == null && d.asking_price != null ? 'Asking price' : undefined}>{money(d.contract_price ?? d.asking_price)}</td>
      <td className="nowrap">
        <div><b className="num">{d.closing_date ? usDate(d.closing_date) : 'No date'}</b> {dtcPill(d, today)}</div>
        <div className="sub2">
          {d.signing_date ? <>signed {usDate(d.signing_date)}</> : 'not signed'}
          {moc !== null && <> · <span style={{ fontWeight: 700, color: moc > 30 ? 'var(--red)' : moc > 14 ? 'var(--amber)' : 'var(--green)' }}>{moc}d</span> under contract</>}
        </div>
      </td>
      <td onClick={e => e.stopPropagation()}>
        <button className={`memo ${d.memo_filed === 'Yes' ? 'y' : 'n'}`} onClick={() => onMemo(r)} title="Click to change">{d.memo_filed === 'Yes' ? '✓ Filed' : '✕ No'}</button>
      </td>
      <td>
        <div className="prog" title={`${cl.done} of ${cl.total} checklist items done`}>
          <span className="bar"><i style={{ width: `${cl.total ? (cl.done / cl.total) * 100 : 0}%`, background: allDone ? 'var(--green)' : cl.late.length ? 'var(--red)' : undefined }} /></span>
          <span className="num">{cl.total ? `${cl.done}/${cl.total}` : '—'}</span>
        </div>
        {onBoard && (
          <div className="sub2 nowrap">
            {Object.values(cl.byOwner).filter(b => b.total).map((b, i) => (
              <span key={b.owner} className={b.done === b.total ? 'okc' : b.late ? 'late' : ''} title={`${b.owner}: ${b.done} of ${b.total} done${b.late ? ` · ${b.late} overdue` : ''}`}>
                {i ? ' · ' : ''}{b.owner === 'Acquisition' ? 'Acq' : b.owner} {b.done}/{b.total}
              </span>
            ))}
          </div>
        )}
      </td>
      <td className="next">
        <NextTaskCell d={d} today={today} />
        <div className="sub2">Last: <LastActivity d={d} today={today} /></div>
      </td>
      <td className="links" onClick={e => e.stopPropagation()}>
        {drive && <a href={drive} target="_blank" rel="noreferrer" title="Google Drive">📁</a>}
        {z && <a href={z} target="_blank" rel="noreferrer" title="Zillow">🏠</a>}
      </td>
    </tr>
  );
}

function Card({ r, today, onOpen }: { r: DealRow; today: Date; onOpen: (id: string) => void }) {
  const d = r.data;
  const st = STAGES[String(d.stage)];
  return (
    <div className="card" style={{ ['--c' as string]: st?.color || '#999' }} onClick={() => onOpen(r.id)}>
      <b>{d.address || '—'}<PayoffIcon dealId={r.id} /><HeirChip d={d} /></b>
      <div className="row"><StageBadge stage={d.stage} /><TypeBadge t={d.deal_type} /><span className="price">{money(d.contract_price ?? d.asking_price)}</span>{dtcPill(d, today)}</div>
      <div className="small">{d.seller_name || '—'} {d.phone && <a href={`tel:${d.phone}`} onClick={e => e.stopPropagation()}>{d.phone}</a>}</div>
      <div className="small next"><NextTaskCell d={d} today={today} /></div>
    </div>
  );
}

export { ACTIVE_STAGES };
