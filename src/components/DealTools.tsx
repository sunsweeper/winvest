'use client';
// Pieces shared by the TC Tracker, Dispo and the Deal Database, in the previous tracker's look (.lg styles):
// the checklist window (tasks + SOP steps), log call / contact, "move with a reason", TC notes, small badges.
import { useEffect, useState, type ReactNode } from 'react';
import { STAGES, typeCode, daysUntil, activityAge, agoText, usDate, nextTask, type Deal } from '@/lib/dealModel';
import { tcSummary, subSteps, setSubStep, setItemWithSteps, CONTACT_KINDS } from '@/lib/tc';
import type { ChecklistItem } from '@/lib/dealModel';

/** Change one deal: gets the latest copy, returns the new one. Resolves to an error message or null. */
export type UpdateDeal = (id: string, fn: (d: Deal) => Deal, okMsg?: string) => Promise<string | null>;

export function LgModal({ title, onClose, children, footer, small = true, wide }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; small?: boolean; wide?: number;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="lg">
      <div className="modal-overlay open" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={`modal${small && !wide ? ' modal-sm' : ''}`} style={wide ? { maxWidth: wide } : undefined} role="dialog" aria-modal="true">
          <div className="modal-header"><span className="modal-title">{title}</span><button className="modal-close" onClick={onClose} aria-label="Close">✕</button></div>
          <div className="modal-body">{children}</div>
          {footer && <div className="modal-footer">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

// ── Badges ──
export function StageBadgeLg({ stage }: { stage?: string }) {
  const st = STAGES[String(stage || '')];
  if (!st) return <span className="sbadge" style={{ background: 'var(--border)', color: 'var(--text-muted)', border: '1px solid var(--border)' }}>{stage || '—'}</span>;
  return <span className="sbadge" style={{ background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>{st.icon} {stage}</span>;
}
export function TypeBadgeLg({ t }: { t?: string }) {
  const c = typeCode(t);
  if (!c) return <span style={{ color: 'var(--text-muted)' }}>—</span>;
  const cls = { ws: 'tb-ws', nov: 'tb-nov', s2: 'tb-sub', s2n: 'tb-s2n', cf: 'tb-cf', oth: 'tb-oth' }[c.cls] || 'tb-oth';
  return <span className={`type-badge ${cls}`}>{c.code}</span>;
}
export function DtcPill({ date, today }: { date?: string; today: Date }) {
  const n = date ? daysUntil(date, today) : null;
  if (n === null) return <span className="dtc-pill dtc-none">—</span>;
  if (n < 0) return <span className="dtc-pill dtc-past">PAST {Math.abs(n)}d</span>;
  if (n <= 7) return <span className="dtc-pill dtc-hot">⚠ {n}d</span>;
  if (n <= 30) return <span className="dtc-pill dtc-warm">{n}d</span>;
  return <span className="dtc-pill dtc-ok">{n}d</span>;
}
export function OccBadge({ o }: { o?: string }) {
  if (!o) return <span style={{ color: 'var(--text-muted)' }}>—</span>;
  const u = o.toUpperCase();
  if (u.includes('VACANT')) return <span className="occ-badge occ-vacant">Vacant</span>;
  if (u.includes('TENANT')) return <span className="occ-badge occ-tenant">Tenant</span>;
  return <span className="occ-badge occ-occupied">{o}</span>;
}
const SKIP_REM = new Set(['CLOSED', 'DEAD', 'MEMO FILED']);
export function ReminderBadges({ d, today }: { d: Deal; today: Date }) {
  if (SKIP_REM.has(String(d.stage))) return null;
  const out: ReactNode[] = [];
  const i = d.inspection_end_date ? daysUntil(d.inspection_end_date, today) : null;
  if (i !== null) {
    if (i < 0) out.push(<span key="i" className="rem-badge rem-inspect-past">🔍 Inspection Ended</span>);
    else if (i === 0) out.push(<span key="i" className="rem-badge rem-inspect-warn">🔍 Ends TODAY</span>);
    else if (i <= 7) out.push(<span key="i" className="rem-badge rem-inspect-warn">🔍 {i}d left</span>);
  }
  const c = d.closing_date ? daysUntil(d.closing_date, today) : null;
  if (c !== null) {
    if (c < 0) out.push(<span key="c" className="rem-badge rem-close-past">📅 Overdue {Math.abs(c)}d</span>);
    else if (c === 0) out.push(<span key="c" className="rem-badge rem-close-warn">📅 Closing TODAY!</span>);
    else if (c <= 7) out.push(<span key="c" className="rem-badge rem-close-warn">📅 Close: {c}d</span>);
  }
  return out.length ? <>{out}</> : null;
}
export function LastActivity({ d, today, long }: { d: Deal; today: Date; long?: boolean }) {
  const a = activityAge(d, today);
  const col = a.level === 'stale' ? 'var(--red)' : a.level === 'warn' ? 'var(--amber)' : 'inherit';
  if (!a.last) {
    if (a.since === 'tracking' && a.days !== null) {
      return <span style={{ color: a.level === 'ok' ? 'var(--text-muted)' : col, fontWeight: a.level === 'ok' ? 400 : 700 }}
        title={`No activity logged since tracking started on ${usDate(d.checklist_tracking_from)}`}>None logged{a.days ? ' · ' + a.days + 'd' : ''}</span>;
    }
    return <span style={{ color: 'var(--text-muted)' }}>None yet</span>;
  }
  return (
    <>
      <span style={{ fontWeight: 700, color: col }} title={new Date(Date.parse(a.last.at.length === 10 ? a.last.at + 'T12:00:00' : a.last.at)).toLocaleString()}>{a.last.text} · {agoText(a.days)}</span>
      {long && a.level !== 'ok' && <span style={{ color: col, fontSize: 11 }}> ({a.level === 'stale' ? 'no activity 7+ days' : 'quiet 3+ days'})</span>}
    </>
  );
}
export function nextOf(d: Deal, today: Date, people: Record<string, string>) {
  const n = nextTask(d, today);
  if (!n) return null;
  return { ...n, who: n.ownerId ? people[n.ownerId] || '' : n.owner };
}
export const trunc = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

// ── Checklist window: the 20 tasks by owner, each with its SOP steps ──
export function ChecklistModal({ d, by, onClose, update, say }: { d: Deal; by: string; onClose: () => void; update: UpdateDeal; say: (m: string) => void }) {
  const today = new Date();
  const s = tcSummary(d, today);
  return (
    <LgModal title="✅ Deal checklist" small={false} onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline', marginBottom: 8 }}>
        <div style={{ fontWeight: 800 }}>{d.address || ''}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>{s.done} / {s.total} done{s.late.length ? ` · ${s.late.length} overdue` : ''}</div>
      </div>
      <div className="tccl-full"><ChecklistBody d={d} by={by} update={update} say={say} /></div>
    </LgModal>
  );
}
export function ChecklistBody({ d, by, update, say, owners }: { d: Deal; by: string; update: UpdateDeal; say: (m: string) => void; owners?: ('TC' | 'DISPO' | 'ACQ')[] }) {
  const today = new Date();
  const s = tcSummary(d, today);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const groups: Record<string, ChecklistItem[]> = {};
  s.list.forEach(i => { (groups[i.o] = groups[i.o] || []).push(i); });
  const tick = (id: string, state: 'done' | 'na' | null) => update(d.id, x => setItemWithSteps(x, id, state, new Date().toISOString(), by));
  return (
    <>
      {(owners || (['TC', 'DISPO', 'ACQ'] as const)).map(o => {
        const b = s.byOwner[o];
        return (
          <div key={o} className="tccl-group">
            <div className="tccl-owner">{b.owner} <span>{b.done}/{b.total}</span></div>
            {(groups[o] || []).map(i => {
              const subs = subSteps(d, i.id);
              const doneN = subs.filter(x => x.done).length;
              const key = d.id + ':' + i.id;
              return (
                <div key={i.id} className={`tccl-it ${i.state}`}>
                  <div className="tccl-row">
                    <label className="tccl-lbl">
                      <input type="checkbox" checked={i.state === 'done'} disabled={i.state === 'na'} onChange={e => tick(i.id, e.target.checked ? 'done' : null)} />
                      <span className="tccl-t">{i.t}{i.state === 'na' && <> <em>N/A</em></>}
                        {subs.length > 0 && <> <span className={`tccl-prog${doneN === subs.length ? ' full' : ''}`} title="SOP steps completed">{doneN}/{subs.length}</span></>}
                      </span>
                    </label>
                    {i.due && i.state !== 'done' && i.state !== 'na' && <span className="tccl-due">{i.state === 'late' ? 'was due ' : 'due '}{usDate(i.due)}</span>}
                    <button type="button" className="tccl-na" onClick={() => tick(i.id, i.state === 'na' ? null : 'na')}>{i.state === 'na' ? 'Undo N/A' : 'N/A'}</button>
                  </div>
                  {subs.length > 0 && (
                    <details className="tccl-sop" open={open.has(key)} onToggle={e => { const o2 = (e.target as HTMLDetailsElement).open; setOpen(cur => { const n = new Set(cur); if (o2) n.add(key); else n.delete(key); return n; }); }}>
                      <summary>SOP steps — {doneN} of {subs.length} completed</summary>
                      <ul className="tccl-subs">
                        {subs.map(st => (
                          <li key={st.key}>
                            <label className={`tccl-sub${st.done ? ' done' : ''}`}>
                              <input type="checkbox" checked={st.done} onChange={async e => {
                                const checked = e.target.checked;
                                const before = i.state;
                                await update(d.id, x => setSubStep(x, i.id, st, checked, new Date().toISOString(), by));
                                if (checked && before !== 'done' && subs.filter(z => z.done || z.key === st.key).length === subs.length) say('All steps done — task completed ✓');
                                else if (!checked && before === 'done') say('Step unticked — task reopened');
                              }} />
                              <span>{st.t} <span className="sop-badge sop-badge-who">{st.w}</span></span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

// ── Log call / contact ──
export function ContactModal({ title, address, onClose, onSave }: { title?: string; address?: string; onClose: () => void; onSave: (kind: string, note: string) => void }) {
  const [kind, setKind] = useState('call');
  const [note, setNote] = useState('');
  return (
    <LgModal title={title || '📞 Log call / contact'} onClose={onClose}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(kind, note)}>Save</button></>}>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>{address || ''}</div>
      <div className="field-group" style={{ marginBottom: 10 }}><label>Type</label>
        <select className="fi" value={kind} onChange={e => setKind(e.target.value)}>{Object.keys(CONTACT_KINDS).map(k => <option key={k} value={k}>{k === 'other' ? 'Other' : CONTACT_KINDS[k]}</option>)}</select>
      </div>
      <div className="field-group"><label>Note (optional)</label><textarea className="fi" rows={3} autoFocus value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Seller sending mortgage statement tonight" /></div>
    </LgModal>
  );
}

// ── Move with a reason / describe the issue ──
export interface ReasonAsk {
  title: string; address?: string; label: string; placeholder: string; ok: string; required: string;
  missing?: { t: string; owner: string; state?: string }[];
}
export function ReasonModal({ ask, onDone }: { ask: ReasonAsk; onDone: (text: string | null) => void }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const groups = [...new Set((ask.missing || []).map(m => m.owner))].map(o => [o, (ask.missing || []).filter(m => m.owner === o)] as const);
  return (
    <LgModal title={ask.title} onClose={() => onDone(null)}
      footer={<><button className="btn btn-secondary" onClick={() => onDone(null)}>Cancel</button>
        <button className="btn btn-primary" onClick={() => { if (!text.trim()) return setErr(ask.required); onDone(text.trim()); }}>{ask.ok}</button></>}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>{ask.address || ''}</div>
      {ask.missing && ask.missing.length > 0 && (
        <>
          <div style={{ fontSize: 12, color: 'var(--amber)', fontWeight: 700, marginBottom: 8 }}>{ask.missing.length} checklist item(s) are not done yet:</div>
          <div style={{ maxHeight: 240, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', marginBottom: 10 }}>
            {groups.map(([o, items]) => (
              <div key={o} style={{ marginBottom: 8 }}>
                <div style={{ fontWeight: 800, fontSize: 12 }}>{o} <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>({items.length})</span></div>
                {items.map((m, i) => <div key={i} style={{ fontSize: 12, padding: '2px 0 2px 12px', lineHeight: 1.4, color: m.state === 'late' ? 'var(--red)' : undefined }}>☐ {m.t}</div>)}
              </div>
            ))}
          </div>
        </>
      )}
      <div className="field-group"><label>{ask.label}</label><textarea className="fi" rows={2} autoFocus value={text} onChange={e => { setText(e.target.value); setErr(''); }} placeholder={ask.placeholder} /></div>
      {err && <div style={{ color: 'var(--red)', fontSize: 12, fontWeight: 700, marginTop: 6 }}>{err}</div>}
    </LgModal>
  );
}

/** Promise-style asking: const [ask, node] = useAsk(); const r = await ask({...}) */
export function useAsk(): [(a: ReasonAsk) => Promise<string | null>, ReactNode] {
  const [cur, setCur] = useState<{ a: ReasonAsk; res: (v: string | null) => void } | null>(null);
  const ask = (a: ReasonAsk) => new Promise<string | null>(res => setCur({ a, res }));
  const node = cur ? <ReasonModal ask={cur.a} onDone={v => { cur.res(v); setCur(null); }} /> : null;
  return [ask, node];
}

// ── TC notes (newest first, edit / delete in place) ──
export function TcNotesCell({ d, update, onAdd }: { d: Deal; update: UpdateDeal; onAdd: () => void }) {
  const notes = Array.isArray(d.tc_notes) ? d.tc_notes : [];
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [text, setText] = useState('');
  const fmt = (ts: string) => { const t = new Date(ts); return isNaN(+t) ? '' : `${t.getMonth() + 1}/${t.getDate()} ${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };
  return (
    <div className="tc-notes-cell" onClick={e => e.stopPropagation()}>
      {notes.map((n, i) => ({ n, i })).reverse().map(({ n, i }) => (
        editing === i ? (
          <div key={i} className="tc-note-inline" style={{ background: 'var(--bg)', border: '1.5px solid var(--navy)' }}>
            <textarea className="fi" style={{ width: '100%', fontSize: 11, lineHeight: 1.45, marginBottom: 5, minHeight: 0 }} rows={3} autoFocus value={text} onChange={e => setText(e.target.value)} />
            <div style={{ display: 'flex', gap: 5, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary btn-xs" onClick={() => setEditing(null)}>Cancel</button>
              <button className="btn btn-primary btn-xs" onClick={async () => {
                if (!text.trim()) return;
                const at = new Date().toISOString();
                const e = await update(d.id, x => ({ ...x, tc_notes: (x.tc_notes || []).map((y, j) => (j === i ? { ...y, text: text.trim(), edited_at: at } : y)) }), 'Note updated ✓');
                if (!e) setEditing(null);
              }}>Save</button>
            </div>
          </div>
        ) : deleting === i ? (
          <div key={i} className="tc-note-inline" style={{ background: '#fef2f2', border: '1.5px solid #fca5a5' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, color: 'var(--red)', fontWeight: 700 }}>Delete this note?</span>
              <button className="btn btn-danger btn-xs" onClick={async () => { const e = await update(d.id, x => ({ ...x, tc_notes: (x.tc_notes || []).filter((_, j) => j !== i) }), 'Note deleted ✓'); if (!e) setDeleting(null); }}>Yes, delete</button>
              <button className="btn btn-secondary btn-xs" onClick={() => setDeleting(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div key={i} className="tc-note-inline">
            <div className="tc-note-inline-meta">{fmt(n.ts)}</div>
            <div className="tc-note-inline-text">{n.text}</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <button className="note-link" onClick={() => { setText(n.text || ''); setEditing(i); }}>Edit</button>
              <button className="note-link del" onClick={() => setDeleting(i)}>Delete</button>
            </div>
          </div>
        )
      ))}
      <button className="tc-note-add-btn" onClick={onAdd}>＋ Add Note</button>
    </div>
  );
}
export function AddNoteModal({ onClose, onSave }: { onClose: () => void; onSave: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <LgModal title="📝 Add TC Note" onClose={onClose}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(text.trim())}>Save Note</button></>}>
      <div className="field-group"><label>Note</label><textarea className="fi" rows={4} autoFocus style={{ minHeight: 90 }} value={text} onChange={e => setText(e.target.value)} placeholder="Enter note…" /></div>
    </LgModal>
  );
}
