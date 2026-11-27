'use client';
import { useMemo, useState } from 'react';
import {
  STAGES, STAGE_ORDER, DB_HIDDEN_STAGES, ACTIVE_STAGES, DEAL_TYPES, typeCode, daysUntil, alertsFor,
  checklistSummary, nextTask, activityAge, agoText, usDate, phaseOf, type Deal,
} from '@/lib/dealModel';
import type { DealRow } from './TrackerApp';

type SortKey = 'address' | 'stage' | 'type' | 'price' | 'closing' | 'dtc' | 'moc' | 'source';
const STAGE_SORT = ['ATTENTION', 'PENDING', 'PENDING PHOTOS', 'HOT', 'WARM', 'COLD', 'MLS'];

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

export default function DealDatabase({ rows, onOpen, onNew, onSave, onReorder, say }: {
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
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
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
  if (sort) {
    const key = (d: Deal): number | string => {
      switch (sort.k) {
        case 'address': return addrNum(d.address);
        case 'stage': { const i = STAGE_SORT.indexOf(String(d.stage)); return i < 0 ? 99 : i; }
        case 'type': { const i = DEAL_TYPES.indexOf(String(d.deal_type)); return i < 0 ? 99 : i; }
        case 'price': return Number(d.contract_price) || 0;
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
      <div className="head">
        <div>
          <h1>Deal Database</h1>
          <div className="sub">{shown.length} deal{shown.length !== 1 ? 's' : ''}</div>
        </div>
        <div className="tools">
          <input id="db-search" type="search" placeholder="🔍 Search…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search deals" />
          <select id="db-type" value={type} onChange={e => setType(e.target.value)} aria-label="Deal type">
            <option value="">All Types</option>
            {DEAL_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <button className="btn primary" onClick={onNew}>+ New Deal</button>
        </div>
      </div>

      <div className="panel">
        <div className="counters">
          <div className="ctr"><b style={{ color: 'var(--navy)' }}>{quick.onContract}</b><span>On Contract</span></div>
          <div className="ctr"><b style={{ color: '#1d4ed8' }}>{quick.ws}</b><span>Wholesale</span></div>
          <div className="ctr"><b style={{ color: '#7c3aed' }}>{quick.nov}</b><span>Novation</span></div>
          <div className="ctr"><b style={{ color: '#0891b2' }}>{quick.s2}</b><span>Sub 2</span></div>
          <div className="ctr"><b style={{ color: '#c2410c' }}>{quick.s2n}</b><span>Sub 2 Nov</span></div>
          <div className="ctr"><b style={{ color: '#16a34a' }}>{quick.cf}</b><span>Creative Fin.</span></div>
        </div>
      </div>

      {alerts.length > 0 && (
        <div className="attn">
          <span className="t">🚨 {alerts.length} deal{alerts.length > 1 ? 's' : ''} need attention:</span>
          {alerts.map(({ r, a }) => (
            <button key={r.id} className="al" onClick={() => onOpen(r.id)} title={r.data.address}>
              {String(r.data.address || '(no address)').split(',')[0]} — {a.join(' · ')}
            </button>
          ))}
        </div>
      )}

      <div className="chips">
        <button className={`chip ${!stage ? 'on' : ''}`} style={!stage ? { background: 'var(--navy)', borderColor: 'var(--navy)' } : undefined} onClick={() => setStage('')}>
          All <span className="n">{allCount}</span>
        </button>
        {STAGE_ORDER.filter(s => counts[s]).map(s => {
          const st = STAGES[s], on = stage === s;
          return (
            <button key={s} className={`chip ${on ? 'on' : ''}`} onClick={() => setStage(s)}
              style={on ? { background: st.color, borderColor: st.color } : { borderColor: st.border, color: st.color }}>
              {st.icon} {s} <span className="n" style={on ? undefined : { background: st.bg }}>{counts[s]}</span>
            </button>
          );
        })}
      </div>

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
                <tr key={id} onClick={() => onOpen(id)}>
                  <td className="addr">{d.address || '—'}</td>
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
                  <th style={{ width: 28 }} />
                  {th('Address', 'address')}{th('Stage', 'stage')}{th('Type', 'type')}{th('Price', 'price')}
                  <th>Seller</th>
                  {th('Closing / Signed', 'closing')}{th('Days to Close', 'dtc')}{th('Under Contract', 'moc')}
                  <th>Memo</th>
                  {th('Source', 'source')}
                  <th>Checklist</th><th>Next task · Last contact</th><th>Links</th>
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
      <div className="muted">{n.owner}{n.due ? `${n.owner ? ' · ' : ''}${n.late ? 'was due ' : 'due '}${usDate(n.due)}` : ''}</div>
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
      className={`${drag?.dragging ? 'dragging' : ''} ${drag?.over ? 'dropto' : ''}`}
      draggable={!!drag}
      onDragStart={drag ? e => { e.dataTransfer.effectAllowed = 'move'; drag.start(); } : undefined}
      onDragEnd={drag?.end}
      onDragOver={drag ? e => { e.preventDefault(); drag.over_(); } : undefined}
      onDrop={drag ? e => { e.preventDefault(); drag.drop(); } : undefined}
      onClick={() => onOpen(r.id)}
    >
      <td className="grip" onClick={e => e.stopPropagation()} title={drag ? 'Drag to reorder' : 'Clear the column sort to reorder'}>⠿</td>
      <td className="addr">{d.address || '—'}</td>
      <td><StageBadge stage={d.stage} /></td>
      <td><TypeBadge t={d.deal_type} /></td>
      <td className="price">{money(d.contract_price)}</td>
      <td className="small">
        {d.seller_name || d.owner_name || '—'}
        {d.phone && <div><a href={`tel:${d.phone}`} onClick={e => e.stopPropagation()} className="nowrap">{d.phone}</a></div>}
      </td>
      <td className="small nowrap"><b>{d.closing_date || '—'}</b><div className="muted">{d.signing_date ? `signed ${d.signing_date}` : ''}</div></td>
      <td>{dtcPill(d, today)}</td>
      <td style={{ textAlign: 'center' }} className="nowrap">
        {moc !== null ? <span style={{ fontWeight: 700, color: moc > 30 ? 'var(--red)' : moc > 14 ? 'var(--amber)' : 'var(--green)' }}>{moc}d</span> : <span className="muted">—</span>}
      </td>
      <td style={{ textAlign: 'center' }} onClick={e => e.stopPropagation()}>
        <button className={`memo ${d.memo_filed === 'Yes' ? 'y' : 'n'}`} onClick={() => onMemo(r)}>{d.memo_filed === 'Yes' ? '✓ Filed' : '✕ No'}</button>
      </td>
      <td className="small">{d.lead_source || '—'}</td>
      <td>
        {onBoard && (
          <div className="clbx">
            {Object.values(cl.byOwner).filter(b => b.total).map(b => (
              <span key={b.owner} className={`own ${b.done === b.total ? 'full' : b.late ? 'late' : ''}`} title={`${b.owner}: ${b.done} of ${b.total} done${b.late ? ` · ${b.late} overdue` : ''}`}>
                {b.owner === 'Acquisition' ? 'Acq' : b.owner} {b.done}/{b.total}
              </span>
            ))}
          </div>
        )}
        <span className={`clprog ${allDone ? 'all' : ''}`}>{allDone ? '✅' : '📋'} {cl.total ? `${cl.done}/${cl.total}` : '—'}</span>
      </td>
      <td className="small next" style={{ minWidth: 160 }}>
        <NextTaskCell d={d} today={today} />
        <div style={{ marginTop: 3 }} className="muted">Last activity: <LastActivity d={d} today={today} /></div>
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
      <b>{d.address || '—'}</b>
      <div className="row"><StageBadge stage={d.stage} /><TypeBadge t={d.deal_type} /><span className="price">{money(d.contract_price)}</span>{dtcPill(d, today)}</div>
      <div className="small">{d.seller_name || '—'} {d.phone && <a href={`tel:${d.phone}`} onClick={e => e.stopPropagation()}>{d.phone}</a>}</div>
      <div className="small next"><NextTaskCell d={d} today={today} /></div>
    </div>
  );
}

export { ACTIVE_STAGES };
