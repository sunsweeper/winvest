// TC Tracker rules: the five board columns, the checklist with its SOP steps, moving a file between
// columns (with the soft checks), contact log, "needs attention today" and recently closed files.
// Pure functions: each returns a new deal and never touches the database.
import { CHECKLIST, CHECKLIST_OWNERS, checklist, phaseOf, ymd, daysBetween, activityAge, setChecklistItem, type Deal, type ChecklistItem } from './dealModel';
import { SOP_PHASES } from './sop';

// ── Board columns (old detailed values read as In Progress) ──
export const TC_PIPE = [
  { val: '', name: 'Open', color: '#64748b', hint: 'New signed deal — nothing organized yet' },
  { val: 'progress', name: 'In Progress', color: '#2563eb', hint: 'TC / title / dispo work — no buyer yet' },
  { val: 'buyer', name: 'Buyer Found', color: '#7c3aed', hint: 'Buyer accepted — TC / title work continues' },
  { val: 'title_issue', name: 'Title Issue', color: '#dc2626', hint: 'Title problem or blocker' },
  { val: 'ctc', name: 'Clear to Close', color: '#16a34a', hint: 'Title says we are clear to close' },
] as const;
export const TC_STAGE_NAMES: Record<string, string> = { '': 'Open', progress: 'In Progress', buyer: 'Buyer Found', title_issue: 'Title Issue', ctc: 'Clear to Close' };
const TC_LEGACY_NAMES: Record<string, string> = { file: 'File Opened', contract: 'Contract to Title', review: 'Title Review', commit: 'Commitment Received', hold: 'On Hold' };
const LEGACY_PROGRESS = ['file', 'contract', 'review', 'commit', 'hold'];
const val = (v: unknown) => (v == null ? '' : String(v));
export function tcStageOf(d: Deal): string {
  const v = val(d.tc_status);
  if (v && v in TC_STAGE_NAMES) return v;
  return LEGACY_PROGRESS.includes(v) ? 'progress' : '';
}
export const tcLabel = (v: unknown) => TC_LEGACY_NAMES[val(v)] || TC_STAGE_NAMES[tcStageOf({ id: '', tc_status: val(v) })];

// ── Which deals ──
export const onTcBoard = (d: Deal) => phaseOf(d.stage) === 'under_contract';
const TC_TRACKER_HIDDEN = ['MEMO FILED', 'LIS PENDENS'];
/** TC Tracker shows active deals only (no MEMO FILED / LIS PENDENS) */
export const onTcTracker = (d: Deal) => onTcBoard(d) && !TC_TRACKER_HIDDEN.includes(String(d.stage || '').trim().toUpperCase());

// ── SOP steps under each checklist task ──
// Each task lists its SOP steps as [phase, step]. A step's tick is stored in deal.cl.sop at its position across all phases.
// Steps added later have their own ids and are stored in deal.cl.steps[id].
const SOP_REFS: Record<string, { sop: [number, number][]; steps?: { id: string; t: string; w: string }[] }> = {
  signed: { sop: [[0, 1], [0, 2]] },
  upload: { sop: [[0, 0], [0, 3], [0, 4]], steps: [{ id: 'upload_compliance', t: 'Run compliance check on all new contracts', w: 'TC' }] },
  moc_record: { sop: [[4, 0], [4, 1], [4, 2], [4, 3], [4, 4]] },
  moc_mail: { sop: [] },
  disclosure: { sop: [[1, 2]] },
  pictures: { sop: [[1, 3], [1, 4], [6, 0]] },
  title_open: { sop: [[3, 0], [3, 1], [3, 3], [3, 4], [3, 5], [3, 6]] },
  emd: { sop: [[3, 2]] },
  notary: { sop: [[5, 0], [5, 1], [5, 2], [5, 3]] },
  welcome: { sop: [[1, 0], [1, 1], [1, 5]] },
  portal: { sop: [] },
  stips: { sop: [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6], [2, 7], [2, 8]] },
  investorlift: { sop: [[6, 3], [7, 0], [7, 1], [7, 2]] },
  arv: { sop: [[6, 1], [6, 2]] },
  marketing: { sop: [[7, 5], [7, 6], [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5]] },
  hitlist: { sop: [] },
  buyer_accepted: { sop: [[7, 3], [9, 0], [9, 1]], steps: [{ id: 'buyer_compliance', t: 'Run compliance check on all new contracts', w: 'Dispo' }] },
  buyer_stips: { sop: [[7, 4], [9, 2], [9, 3], [9, 4], [9, 5], [9, 6]] },
  ctc_confirm: { sop: [[10, 0], [10, 1], [10, 2], [10, 3], [10, 4], [10, 5], [10, 6], [11, 0], [11, 1], [11, 2], [11, 3]] },
  move_out: { sop: [[10, 7], [11, 4]] },
};
const SOP_OFFSETS = (() => { const o: number[] = []; let n = 0; SOP_PHASES.forEach(p => { o.push(n); n += p.tasks.length; }); return o; })();
const SOP_TOTAL = SOP_PHASES.reduce((a, p) => a + p.tasks.length, 0);
const sopPos = (r: [number, number]) => (SOP_PHASES[r[0]]?.tasks[r[1]] ? SOP_OFFSETS[r[0]] + r[1] : -1);
const sopTicks = (d: Deal): boolean[] => (Array.isArray(d.cl?.sop) ? d.cl!.sop! : []);
const idSteps = (d: Deal): Record<string, { at?: string; by?: string }> => (d.cl?.steps && typeof d.cl.steps === 'object' ? d.cl.steps : {});
const tcItems = (d: Deal) => (d.cl?.tc && typeof d.cl.tc === 'object' ? d.cl.tc : {});

export interface SubStep { key: string; t: string; w: string; done: boolean; pos?: number; id?: string }
export function subSteps(d: Deal, itemId: string): SubStep[] {
  const refs = SOP_REFS[itemId];
  if (!refs) return [];
  const ticks = sopTicks(d), byId = idSteps(d);
  const a: SubStep[] = refs.sop.map(r => {
    const pos = sopPos(r);
    const t = SOP_PHASES[r[0]]?.tasks[r[1]];
    return pos < 0 || !t ? null : { key: `${r[0]}.${r[1]}`, t: t.t, w: t.w, done: !!ticks[pos], pos };
  }).filter(Boolean) as SubStep[];
  const b = (refs.steps || []).map(s => ({ key: s.id, t: s.t, w: s.w, done: !!byId[s.id], id: s.id }));
  return [...a, ...b];
}
function withSop(d: Deal, changes: Map<number, boolean>): Deal {
  const cur = sopTicks(d).slice();
  while (cur.length < SOP_TOTAL) cur.push(false);
  changes.forEach((v, pos) => { cur[pos] = v; });
  return { ...d, cl: { ...(d.cl || {}), sop: cur } };
}
function withIdSteps(d: Deal, changes: Map<string, boolean>, at: string, by: string): Deal {
  const steps = { ...idSteps(d) };
  changes.forEach((v, id) => { if (v) steps[id] = steps[id] || { at, by }; else delete steps[id]; });
  return { ...d, cl: { ...(d.cl || {}), steps } };
}
/** Tick one SOP step. All steps done → the task is done; a step unticked → the task reopens. N/A tasks stay N/A. */
export function setSubStep(d: Deal, itemId: string, step: SubStep, done: boolean, at: string, by: string): Deal {
  let out = step.id ? withIdSteps(d, new Map([[step.id, done]]), at, by) : withSop(d, new Map([[step.pos!, done]]));
  // keep a tick time for the position-based steps (shown as activity)
  if (!step.id) {
    const sa = Array.isArray(out.cl?.sop_at) ? [...out.cl!.sop_at!] : [];
    while (sa.length < SOP_TOTAL) sa.push(null as unknown as string);
    sa[step.pos!] = done ? at : (null as unknown as string);
    out = { ...out, cl: { ...(out.cl || {}), sop_at: sa } };
  }
  const state = tcItems(out)[itemId]?.s;
  if (state === 'na') return out;
  const subs = subSteps(out, itemId);
  if (done && subs.length && subs.every(s => s.done) && state !== 'done') out = setChecklistItem(out, itemId, 'done', at, by);
  else if (!done && state === 'done') out = setChecklistItem(out, itemId, null, at, by);
  return out;
}
/** Tick the task itself: done also ticks all of its SOP steps. */
export function setItemWithSteps(d: Deal, itemId: string, state: 'done' | 'na' | null, at: string, by: string): Deal {
  let out = setChecklistItem(d, itemId, state, at, by);
  if (state === 'done') {
    const open = subSteps(out, itemId).filter(s => !s.done);
    const pos = open.filter(s => s.pos !== undefined), ids = open.filter(s => s.id);
    if (pos.length) {
      out = withSop(out, new Map(pos.map(s => [s.pos!, true])));
      const sa = Array.isArray(out.cl?.sop_at) ? [...out.cl!.sop_at!] : [];
      while (sa.length < SOP_TOTAL) sa.push(null as unknown as string);
      pos.forEach(s => { sa[s.pos!] = at; });
      out = { ...out, cl: { ...(out.cl || {}), sop_at: sa } };
    }
    if (ids.length) out = withIdSteps(out, new Map(ids.map(s => [s.id!, true])), at, by);
  }
  return out;
}

// ── Card summary ──
export interface Blocker { kind: 'title' | 'hold' | 'manual' | 'late'; text: string }
export function tcSummary(d: Deal, today: Date) {
  const list = checklist(d, today);
  const byOwner: Record<string, { owner: string; done: number; total: number; late: number }> = {};
  (Object.keys(CHECKLIST_OWNERS) as (keyof typeof CHECKLIST_OWNERS)[]).forEach(o => { byOwner[o] = { owner: CHECKLIST_OWNERS[o], done: 0, total: 0, late: 0 }; });
  list.forEach(i => {
    if (i.state === 'na') return;
    const b = byOwner[i.o]; b.total++;
    if (i.state === 'done') b.done++;
    if (i.state === 'late') b.late++;
  });
  const missing = list.filter(i => i.state === 'todo' || i.state === 'late');
  const late = missing.filter(i => i.state === 'late');
  const blockers: Blocker[] = [];
  const st = tcStageOf(d);
  if (st === 'title_issue') blockers.push({ kind: 'title', text: 'Title issue' + (d.title_issue_note ? ': ' + d.title_issue_note : '') });
  if (val(d.tc_status) === 'hold') blockers.push({ kind: 'hold', text: 'On hold (from the old tracker)' });
  if (String(d.blocker || '').trim()) blockers.push({ kind: 'manual', text: String(d.blocker).trim() });
  if (late.length) blockers.push({ kind: 'late', text: `${late.length} overdue item${late.length > 1 ? 's' : ''}` });
  const applicable = list.filter(i => i.state !== 'na').length;
  const buyerReady = (st === '' || st === 'progress') && tcItems(d).buyer_accepted?.s === 'done';
  return { list, byOwner, missing, late, next: late[0] || missing[0] || null, blockers, buyerReady, done: applicable - missing.length, total: applicable };
}

// ── Moving a file ──
/** Clear to Close with items missing needs a reason; Title Issue needs a description of the issue. */
export function tcMoveCheck(d: Deal, to: string) {
  const from = tcStageOf(d);
  const missing: ChecklistItem[] = to === 'ctc' && from !== 'ctc' ? tcSummary(d, new Date()).missing.filter(i => i.id !== 'ctc_confirm') : [];
  return { from, to, missing, needsReason: missing.length > 0, needsIssue: to === 'title_issue' && from !== 'title_issue' };
}
/** Dated line in the deal notes ("M/D/YY — text") plus a TC note */
export function addDealNote(d: Deal, text: string, at: string): Deal {
  const t = new Date(at);
  const line = `${t.getMonth() + 1}/${t.getDate()}/${String(t.getFullYear()).slice(2)} — ${text}`;
  const notes = String(d.notes || '').trim();
  return { ...d, notes: notes ? notes + '\n' + line : line, tc_notes: [...(Array.isArray(d.tc_notes) ? d.tc_notes : []), { text, ts: at }] };
}
export function applyTcMove(d: Deal, to: string, o: { at: string; by: string; reason?: string; issue?: string; missing?: ChecklistItem[] }): Deal {
  const fromRaw = val(d.tc_status);
  if (fromRaw === to) return d;
  const entry: Record<string, unknown> = { from: fromRaw, to, at: o.at, by: o.by || '' };
  if (o.reason) entry.reason = o.reason.trim();
  if (o.missing?.length) entry.missing = o.missing.map(m => m.id);
  let out: Deal = { ...d, tc_status: to, tc_history: [...(Array.isArray(d.tc_history) ? d.tc_history : []), entry as { at: string; to?: string }] };
  if (to === 'title_issue') {
    out.title_issue_note = String(o.issue || '').trim(); entry.issue = out.title_issue_note;
    if (out.title_issue_note) out = addDealNote(out, '⚑ Title issue: ' + out.title_issue_note, o.at);
  } else if (tcStageOf(d) === 'title_issue') {
    out.title_issue_note = '';
    out = addDealNote(out, `✓ Title issue cleared — moved to ${TC_STAGE_NAMES[tcStageOf({ id: '', tc_status: to })]}`, o.at);
  }
  if (to === 'ctc' && tcItems(d).ctc_confirm?.s !== 'done') out = setChecklistItem(out, 'ctc_confirm', 'done', o.at, o.by);
  if (to === 'buyer' && tcItems(d).buyer_accepted?.s !== 'done') out = setChecklistItem(out, 'buyer_accepted', 'done', o.at, o.by);
  return out;
}

// ── Contact log ──
export const CONTACT_KINDS: Record<string, string> = { call: 'Call', text: 'Text', email: 'Email', meeting: 'Meeting', other: 'Contact' };
export function withContact<T extends Record<string, unknown>>(x: T, kind: string, note: string, at: string, by: string): T {
  const c = { at, by, kind: CONTACT_KINDS[kind] ? kind : 'call', note: note.trim() };
  return { ...x, contact_log: [...((x.contact_log as unknown[]) || []), c] };
}

// ── Needs attention today ──
export const TC_ATTN = [
  { k: 'overdue', label: 'Overdue items', icon: '✗', col: 'var(--red)' },
  { k: 'closing', label: 'Closing ≤ 7 days', icon: '⏰', col: '#c2410c' },
  { k: 'titleIssue', label: 'Title issues', icon: '⚑', col: 'var(--red)' },
  { k: 'blocked', label: 'Blocked', icon: '🚧', col: '#b45309' },
  { k: 'notStarted', label: 'Not started (Open 2+ days)', icon: '◌', col: '#475569' },
  { k: 'quiet', label: 'No activity 7+ days', icon: '💤', col: '#64748b' },
] as const;
export function tcAttention(deals: Deal[], today: Date): Record<string, string[]> {
  const t = ymd(today);
  const out: Record<string, string[]> = {}; TC_ATTN.forEach(a => { out[a.k] = []; });
  deals.forEach(d => {
    const s = tcSummary(d, today), st = tcStageOf(d);
    if (s.late.length || (String(d.next_task_text || '').trim() && d.next_task_due && t > d.next_task_due)) out.overdue.push(d.id);
    const dtc = daysBetween(t, d.closing_date);
    if (dtc !== null && dtc <= 7) out.closing.push(d.id);
    if (st === 'title_issue') out.titleIssue.push(d.id);
    if (s.blockers.some(b => b.kind === 'manual' || b.kind === 'hold')) out.blocked.push(d.id);
    const signedAgo = daysBetween(d.signing_date, t);
    if (st === '' && signedAgo !== null && signedAgo >= 2) out.notStarted.push(d.id);
    if (activityAge(d, today).level === 'stale') out.quiet.push(d.id);
  });
  return out;
}

// ── Recently closed ──
export function closedAt(d: Deal): string | null {
  const h = (d.stage_history || []).filter(x => x.stage === 'CLOSED' && !x.migrated).slice(-1)[0];
  return (d.actual_close_date as string) || (h?.at ? h.at.slice(0, 10) : null) || d.closing_date || null;
}
export function recentlyClosed(deals: Deal[], today: Date, days = 30) {
  const t = ymd(today);
  return deals.filter(d => d.stage === 'CLOSED')
    .map(d => ({ d, at: closedAt(d) }))
    .filter(x => { const n = x.at ? daysBetween(x.at, t) : null; return n !== null && n >= 0 && n <= days; })
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export { CHECKLIST, SOP_PHASES };
