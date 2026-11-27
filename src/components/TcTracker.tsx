'use client';
// TC Tracker: active files as a board (Open → In Progress → Buyer Found → Title Issue → Clear to Close) or a table.
import { useMemo, useState } from 'react';
import { usDate, type Deal } from '@/lib/dealModel';
import { TC_PIPE, TC_ATTN, tcStageOf, tcSummary, tcMoveCheck, applyTcMove, tcAttention, recentlyClosed, onTcTracker, tcLabel, withContact } from '@/lib/tc';
import { useCollection } from '@/lib/useCollection';
import type { DealRow, Me } from './TrackerApp';
import {
  type UpdateDeal, DtcPill, TypeBadgeLg, OccBadge, ReminderBadges, LastActivity, nextOf, trunc,
  ChecklistModal, ContactModal, useAsk, TcNotesCell, AddNoteModal,
} from './DealTools';

type SortKey = 'pipeline' | 'address' | 'price' | 'dtc' | 'signed' | 'closing' | 'buyer_closing';
const STAGE_SORT = ['ATTENTION', 'PENDING', 'PENDING PHOTOS', 'HOT', 'WARM', 'COLD', 'MLS'];
const addrNum = (a?: string) => { const m = /^(\d+)/.exec(a || ''); return m ? +m[1] : Infinity; };
const dateKey = (d?: string) => (d ? d.replace(/-/g, '') : '99999999');
const pipeCls = (v: string) => 'p-' + (v || 'open');
const VIEW_KEY = 'win_tc_view';

export default function TcTracker({ rows, me, update, onOpen, onNew, onReorder, say }: {
  rows: DealRow[]; me: Me; update: UpdateDeal; onOpen: (id: string) => void; onNew: () => void; onReorder: (ids: string[]) => void; say: (m: string) => void;
}) {
  const roster = useCollection<{ id: string; name: string }>('roster');
  const people = useMemo(() => Object.fromEntries(roster.items.map(p => [p.id, p.name])), [roster.items]);
  const [view, setViewState] = useState<'board' | 'table'>(() => { try { return (localStorage.getItem(VIEW_KEY) as 'board' | 'table') || 'board'; } catch { return 'board'; } });
  const setView = (v: 'board' | 'table') => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
  const [q, setQ] = useState('');
  const [attnFilter, setAttnFilter] = useState('');
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 } | null>(null);
  const [clFor, setClFor] = useState<string | null>(null);
  const [contactFor, setContactFor] = useState<string | null>(null);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [ask, askNode] = useAsk();
  const today = new Date();

  const ordered = useMemo(() => [...rows].sort((a, b) => {
    const ao = a.sort_order ?? 9999, bo = b.sort_order ?? 9999;
    return ao !== bo ? ao - bo : String(b.data.created_at || '').localeCompare(String(a.data.created_at || ''));
  }), [rows]);
  const all = ordered.map(r => r.data).filter(onTcTracker);
  const attn = tcAttention(all, today);
  const ql = q.toLowerCase();
  const match = (d: Deal) => [d.address, d.seller_name || d.owner_name, d.phone, d.notes, d.title_company].join('').toLowerCase().includes(ql);
  let deals = all;
  if (attnFilter && attn[attnFilter]) { const ids = new Set(attn[attnFilter]); deals = deals.filter(d => ids.has(d.id)); }
  if (ql) deals = deals.filter(match);
  const byId = new Map(rows.map(r => [r.id, r.data]));

  /** Move a file to another column. Clear to Close with items missing asks for a reason; Title Issue asks what the issue is. */
  async function move(id: string, to: string) {
    const d = byId.get(id); if (!d) return;
    const chk = tcMoveCheck(d, to);
    if (chk.from === chk.to && String(d.tc_status || '') !== 'hold') return;
    let reason = '', issue = '';
    if (chk.needsIssue) {
      const r = await ask({ title: `Move to ${tcLabel(to)}?`, address: d.address, label: 'What is the title issue? (shows on the card as the blocker)',
        placeholder: 'e.g. Unreleased 2nd lien — waiting on payoff letter', ok: 'Move to Title Issue', required: 'Describe the title issue first' });
      if (r === null) return; issue = r;
    }
    if (chk.needsReason) {
      const r = await ask({ title: `Move to ${tcLabel(to)}?`, address: d.address, label: 'Reason for moving anyway (saved in the deal history)',
        placeholder: 'e.g. Already handled outside the app — will tick it tomorrow', ok: 'Move anyway', required: 'Add a short reason to move with items missing',
        missing: chk.missing.map(m => ({ t: m.t, owner: m.owner, state: m.state })) });
      if (r === null) return; reason = r;
    }
    await update(id, x => applyTcMove(x, to, { at: new Date().toISOString(), by: me.name, reason, issue, missing: chk.missing }),
      `Moved to ${tcLabel(to)}${reason ? ' — reason logged' : ''} ✓`);
  }

  const counts = TC_PIPE.map(p => ({ p, n: all.filter(d => tcStageOf(d) === p.val).length }));
  const closed = recentlyClosed(rows.map(r => r.data), today, 30).filter(x => !ql || match(x.d));
  const clDeal = clFor ? byId.get(clFor) : null;
  const contactDeal = contactFor ? byId.get(contactFor) : null;

  return (
    <div className="lg lg-page">
      <div className="deals-hdr">
        <div><div style={{ fontSize: 16, fontWeight: 800 }}>TC Tracker</div><div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>Drag a file to move it · click to open the deal</div></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div className="tc-view-toggle">
            <button className={view === 'board' ? 'active' : ''} onClick={() => setView('board')}>▦ Board</button>
            <button className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>☰ Table</button>
          </div>
          <input className="search-input" placeholder="🔍 Search…" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn btn-primary" onClick={onNew}>+ New Deal</button>
        </div>
      </div>

      <div className="tc-attn">
        <div className="tc-attn-title">Needs attention today{attnFilter && <button className="btn btn-secondary btn-xs" onClick={() => setAttnFilter('')}>Show all files</button>}</div>
        <div className="tc-attn-chips">
          {TC_ATTN.map(a => {
            const n = attn[a.k].length;
            return (
              <button key={a.k} className={`tc-attn-chip${attnFilter === a.k ? ' on' : ''}${n ? '' : ' zero'}`} onClick={() => setAttnFilter(attnFilter === a.k ? '' : a.k)} title="Show only these files">
                <span className="n" style={{ color: n ? a.col : 'var(--text-muted)' }}>{n}</span><span>{a.icon} {a.label}</span>
              </button>
            );
          })}
        </div>
        <div className="tc-pipe-bar" title="Files per TC stage">{counts.filter(c => c.n).map(c => <span key={c.p.val} style={{ flex: c.n, background: c.p.color }} title={`${c.p.name}: ${c.n}`} />)}</div>
        <div className="tc-pipe-legend">{counts.map(c => <span key={c.p.val}><i style={{ background: c.p.color }} />{c.p.name} <b>{c.n}</b></span>)}</div>
      </div>

      {view === 'board' ? (
        <Board deals={deals} closed={closed} today={today} people={people} onOpen={onOpen} move={move}
          onChecklist={setClFor} onContact={setContactFor} />
      ) : (
        <div className="tbl-wrap">
          <Table deals={deals} today={today} sort={sort} setSort={setSort} onOpen={onOpen} move={move} update={update} onAddNote={setNoteFor}
            onReorder={(src, dst) => {
              const ids = ordered.map(r => r.id);
              const si = ids.indexOf(src), ti = ids.indexOf(dst);
              if (si < 0 || ti < 0) return;
              ids.splice(ti, 0, ids.splice(si, 1)[0]);
              onReorder(ids);
            }} />
        </div>
      )}

      {clDeal && <ChecklistModal d={clDeal} by={me.name} update={update} say={say} onClose={() => setClFor(null)} />}
      {contactDeal && (
        <ContactModal address={contactDeal.address} onClose={() => setContactFor(null)}
          onSave={async (kind, note) => { const e = await update(contactDeal.id, x => withContact(x, kind, note, new Date().toISOString(), me.name), 'Logged ✓'); if (!e) setContactFor(null); }} />
      )}
      {noteFor && (
        <AddNoteModal onClose={() => setNoteFor(null)} onSave={async text => {
          if (!text) return say('Enter a note first');
          const at = new Date().toISOString();
          const e = await update(noteFor, x => ({ ...x, tc_notes: [...(Array.isArray(x.tc_notes) ? x.tc_notes : []), { text, ts: at }] }), 'Note saved ✓');
          if (!e) setNoteFor(null);
        }} />
      )}
      {askNode}
    </div>
  );
}

function Board({ deals, closed, today, people, onOpen, move, onChecklist, onContact }: {
  deals: Deal[]; closed: { d: Deal; at: string | null }[]; today: Date; people: Record<string, string>;
  onOpen: (id: string) => void; move: (id: string, to: string) => void; onChecklist: (id: string) => void; onContact: (id: string) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  return (
    <>
      <div className="tcb">
        {TC_PIPE.map(p => {
          const col = deals.filter(d => tcStageOf(d) === p.val);
          return (
            <div key={p.val} className={`tcb-col${over === p.val ? ' over' : ''}`}
              onDragOver={e => { if (!drag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== p.val) setOver(p.val); }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={e => { e.preventDefault(); const id = drag; setDrag(null); setOver(null); if (id) move(id, p.val); }}>
              <div className="tcb-head" style={{ borderTopColor: p.color }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="tcb-name">{p.name}</span><span className="tcb-n">{col.length}</span></div>
                <div className="tcb-hint">{p.hint}</div>
              </div>
              <div className="tcb-cards">
                {col.map(d => <Card key={d.id} d={d} today={today} people={people} dragging={drag === d.id} onDrag={setDrag} onOpen={onOpen} move={move} onChecklist={onChecklist} onContact={onContact} />)}
                <div className="tcb-empty">{col.length ? 'Drop here' : 'Drop files here'}</div>
              </div>
            </div>
          );
        })}
      </div>
      <details className="tcb-closed">
        <summary>✅ Closed / completed — last 30 days <b>{closed.length}</b> <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>· closed deals leave the board automatically</span></summary>
        {closed.length ? (
          <div className="tcb-closed-list">
            {closed.map(({ d, at }) => { const s = tcSummary(d, today); return (
              <div key={d.id} className="tcb-closed-row" onClick={() => onOpen(d.id)}>
                <span style={{ fontWeight: 700 }}>{d.address || 'No address'}</span><span>Closed {usDate(at)}</span><span style={{ color: 'var(--text-muted)' }}>Checklist {s.done}/{s.total}</span>
              </div>); })}
          </div>
        ) : <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 2px' }}>No deals closed in the last 30 days.</div>}
      </details>
    </>
  );
}

function Card({ d, today, people, dragging, onDrag, onOpen, move, onChecklist, onContact }: {
  d: Deal; today: Date; people: Record<string, string>; dragging: boolean; onDrag: (id: string | null) => void;
  onOpen: (id: string) => void; move: (id: string, to: string) => void; onChecklist: (id: string) => void; onContact: (id: string) => void;
}) {
  const s = tcSummary(d, today);
  const st = tcStageOf(d);
  const n = nextOf(d, today, people);
  const lastMove = (d.tc_history || []).slice(-1)[0];
  const forced = lastMove && lastMove.reason && tcStageOf({ id: '', tc_status: lastMove.to }) === st ? lastMove : null;
  return (
    <div className={`tcb-card${st === 'title_issue' ? ' issue' : ''}${dragging ? ' dragging' : ''}`} draggable
      onDragStart={e => { onDrag(d.id); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', d.id); } catch { /* old browsers */ } }}
      onDragEnd={() => onDrag(null)} onClick={() => onOpen(d.id)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'flex-start' }}>
        <div className="tcb-addr">{d.address || 'No address'}</div><div><DtcPill date={d.closing_date} today={today} /></div>
      </div>
      <div className="tcb-meta"><TypeBadgeLg t={d.deal_type} /> {d.closing_date ? 'Close ' + usDate(d.closing_date) : 'No closing date'}{d.title_company ? ' · ' + d.title_company : ''}</div>
      {s.blockers.map((b, i) => <div key={i} className={`tcb-block ${b.kind}`} title={b.text}>{b.kind === 'late' ? '✗' : b.kind === 'title' ? '⚑' : '🚧'} {trunc(b.text, 95)}</div>)}
      {s.buyerReady && (
        <div className="tcb-buyer" onClick={e => e.stopPropagation()}>✓ Buyer accepted <button className="btn btn-xs btn-secondary" onClick={() => move(d.id, 'buyer')}>Move to Buyer Found →</button></div>
      )}
      {forced && <div className="tcb-forced" title={forced.reason}>⚠ Moved here with {(forced.missing || []).length} item(s) missing</div>}
      {n ? (
        <div className={`tcb-next${n.late ? ' late' : ''}`}><span className="lbl">Next</span>{trunc(n.text, 64)}{n.who && <> <span className="who">{n.who}</span></>}</div>
      ) : <div className="tcb-next done"><span className="lbl">Next</span>Checklist complete ✓</div>}
      <div className="tcb-owners">
        {Object.values(s.byOwner).filter(b => b.total).map(b => (
          <span key={b.owner} className={`tcb-own${b.done === b.total ? ' full' : b.late ? ' late' : ''}`} title={`${b.owner}: ${b.done} of ${b.total} done${b.late ? ' · ' + b.late + ' overdue' : ''}`}>
            {b.owner === 'Acquisition' ? 'Acq' : b.owner} {b.done}/{b.total}
          </span>
        ))}
        <span className="tcb-miss-n">{s.missing.length ? s.missing.length + ' missing' : 'all done'}</span>
      </div>
      <button className="tcb-clbtn" onClick={e => { e.stopPropagation(); onChecklist(d.id); }}>📋 Checklist {s.done}/{s.total}</button>
      <div className="tcb-lastline"><span className="lbl">Last activity</span><LastActivity d={d} today={today} /></div>
      <div className="tcb-foot" onClick={e => e.stopPropagation()}>
        <span style={{ display: 'flex', gap: 4, alignItems: 'center', marginLeft: 'auto' }}>
          <button className="btn btn-secondary btn-xs" title="Log call / contact" onClick={() => onContact(d.id)}>📞</button>
          <select className="tcb-move" title="Move to…" value={st} onChange={e => move(d.id, e.target.value)}>
            {TC_PIPE.map(p => <option key={p.val} value={p.val}>{p.name}</option>)}
          </select>
        </span>
      </div>
    </div>
  );
}

function Table({ deals, today, sort, setSort, onOpen, move, update, onAddNote, onReorder }: {
  deals: Deal[]; today: Date; sort: { k: SortKey; dir: 1 | -1 } | null; setSort: (s: { k: SortKey; dir: 1 | -1 } | null) => void;
  onOpen: (id: string) => void; move: (id: string, to: string) => void; update: UpdateDeal; onAddNote: (id: string) => void; onReorder: (src: string, dst: string) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (!deals.length) return <div className="empty-state">No active deals.</div>;
  let list = deals;
  if (sort) {
    const dtc = (d: Deal) => { if (!d.closing_date) return 999999; const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(d.closing_date + 'T12:00:00').getTime() - t.getTime()) / 86400000); };
    const key = (d: Deal): number | string => {
      switch (sort.k) {
        case 'pipeline': { const i = STAGE_SORT.indexOf(String(d.stage)); return i < 0 ? STAGE_SORT.length : i; }
        case 'address': return addrNum(d.address);
        case 'price': return +String(d.contract_price || 0) || 0;
        case 'dtc': return dtc(d);
        case 'signed': return dateKey(d.signing_date);
        case 'closing': return dateKey(d.closing_date);
        case 'buyer_closing': return dateKey(d.closing_date_buyer);
      }
    };
    list = [...list].sort((a, b) => { const ka = key(a), kb = key(b); return ka < kb ? -sort.dir : ka > kb ? sort.dir : 0; });
  }
  const th = (label: string, k: SortKey, style?: React.CSSProperties) => (
    <th className={`th-sort${sort?.k === k ? (sort.dir === 1 ? ' sort-asc' : ' sort-desc') : ''}`} style={style}
      onClick={() => setSort(sort?.k === k ? { k, dir: (sort.dir * -1) as 1 | -1 } : { k, dir: 1 })}>{label}<span className="srt" /></th>
  );
  return (
    <table className="tk-tbl">
      <thead><tr>
        <th style={{ width: 28 }} /><th>#</th>{th('Pipeline', 'pipeline', { minWidth: 85 })}{th('Property Address', 'address')}<th>Seller / Phone</th>
        {th('Contract Price', 'price')}{th('Days to Close', 'dtc')}{th('Signed', 'signed')}{th('Closing Date', 'closing')}{th('Buyer Closing Date', 'buyer_closing')}
        <th>Title Co. / Officer</th><th>Occupancy</th><th>Memo</th><th style={{ minWidth: 520 }}>Notes</th>
      </tr></thead>
      <tbody>
        {list.map((d, i) => {
          const pv = tcStageOf(d);
          return (
            <tr key={d.id} draggable className={`${drag === d.id ? 'dnd-dragging' : ''}${over === d.id ? ' dnd-over' : ''}`}
              onDragStart={e => { setDrag(d.id); e.dataTransfer.effectAllowed = 'move'; }}
              onDragEnd={() => { setDrag(null); setOver(null); }}
              onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== d.id) setOver(d.id); }}
              onDrop={e => { e.preventDefault(); const s = drag; setDrag(null); setOver(null); if (s && s !== d.id) onReorder(s, d.id); }}
              onClick={() => onOpen(d.id)}>
              <td onClick={e => e.stopPropagation()} style={{ padding: '0 4px' }}><span className="tk-drag-grip" title="Drag to reorder">⠿</span></td>
              <td style={{ color: 'var(--text-muted)', fontWeight: 700, fontSize: 10 }}>{i + 1}</td>
              <td onClick={e => e.stopPropagation()} style={{ minWidth: 85 }}>
                <select className={`tc-pipe-sel ${pipeCls(pv)}`} value={pv} onChange={e => move(d.id, e.target.value)}>{TC_PIPE.map(p => <option key={p.val} value={p.val}>{p.name}</option>)}</select>
              </td>
              <td style={{ fontWeight: 700, minWidth: 160 }}>{d.address || 'No address'}<ReminderBadges d={d} today={today} /></td>
              <td style={{ minWidth: 130 }}>
                <div style={{ fontWeight: 600, fontSize: 12 }}>{d.seller_name || d.owner_name || '—'}</div>
                {d.phone ? <a href={`tel:${d.phone}`} onClick={e => e.stopPropagation()} style={{ color: 'var(--navy)', fontSize: 11, fontWeight: 600, textDecoration: 'none' }}>{d.phone}</a> : <span style={{ fontSize: 11 }}>—</span>}
                {d.phone2 && <><br /><a href={`tel:${d.phone2}`} onClick={e => e.stopPropagation()} style={{ color: 'var(--text-muted)', fontSize: 10, textDecoration: 'none' }}>{d.phone2}</a></>}
              </td>
              <td style={{ fontWeight: 800, color: 'var(--navy)', whiteSpace: 'nowrap' }}>{d.contract_price ? '$' + Number(d.contract_price).toLocaleString() : '—'}</td>
              <td><DtcPill date={d.closing_date} today={today} /></td>
              <td style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{d.signing_date || '—'}</td>
              <td style={{ fontSize: 11, whiteSpace: 'nowrap', fontWeight: 700 }}>{d.closing_date || '—'}</td>
              <td style={{ fontSize: 11, whiteSpace: 'nowrap', fontWeight: 700 }}>{d.closing_date_buyer ? usDate(d.closing_date_buyer) : '—'}</td>
              <td style={{ fontSize: 11, maxWidth: 130 }}>
                <div style={{ fontWeight: 600, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{d.title_company || '—'}</div>
                {d.title_officer && <div style={{ fontSize: 10, color: 'var(--text-muted)', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{d.title_officer}</div>}
              </td>
              <td><OccBadge o={d.occupancy} /></td>
              <td onClick={e => e.stopPropagation()} style={{ textAlign: 'center' }}>
                <button className={`memo-badge ${d.memo_filed === 'Yes' ? 'memo-yes' : 'memo-no'}`}
                  onClick={() => update(d.id, x => ({ ...x, memo_filed: x.memo_filed === 'Yes' ? 'No' : 'Yes' }))}>{d.memo_filed === 'Yes' ? '✓ Filed' : '✕ No'}</button>
              </td>
              <td onClick={e => e.stopPropagation()} style={{ verticalAlign: 'top', paddingTop: 8, minWidth: 520 }}><TcNotesCell d={d} update={update} onAdd={() => onAddNote(d.id)} /></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

