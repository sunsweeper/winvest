// WinFin loans: board columns, documents, moves, "needs attention", and the tile / table money.
// Port of the old app's WinFin helpers (deal-model.js) and WinFin math (kpi-calc.js, approved rules),
// checked against them on the imported data. The board only ever writes the existing stage values;
// Issue / Blocked is a flag (wf_issue) and never changes the stage.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ymd, daysBetween } from './dealModel';
import { CONTACT_KINDS } from './tc';

export type Loan = Record<string, any> & { id: string };

export const LOAN_TYPES = ['New Construction', 'Fix to Rent', 'Fix to Flip', 'Bridge', 'DSCR', 'HELOC'];
export const LOAN_STAGES: [string, string][] = [
  ['New', '🆕 New'], ['Processing', '⚙ Processing'], ['Appraisal', '🏠 Appraisal'], ['Approved', '✅ Approved'],
  ['Closing', '📝 Closing'], ['Funded', '💰 Funded'], ['Closed', '✓ Closed'], ['Dead', '✖ Dead / Cancelled'],
];
export const WF_ACTIVE_STAGES = ['New', 'Processing', 'Appraisal', 'Approved', 'Closing', 'Funded'];
export const WINFIN_FIELDS = ['deal_id', 'funded_date', 'payoff_date', 'address', 'loan_type', 'contract_close_date', 'appraisal_date', 'loan_amount',
  'projected_profit', 'actual_profit', 'borrower_first', 'borrower_last', 'borrower_phone', 'borrower_email', 'borrower_company', 'coborrower_first',
  'coborrower_last', 'coborrower_phone', 'coborrower_email', 'coborrower_company', 'insurance_name', 'insurance_phone', 'insurance_email', 'notes'];
export const WF_NUM_FIELDS = new Set(['loan_amount', 'projected_profit', 'actual_profit']);
export const WF_EDIT_FIELDS = ['stage', ...WINFIN_FIELDS, 'google_drive', 'mortgage_portal'];

export const WF_PIPE = [
  { val: 'lead', name: 'Lead', color: '#64748b', hint: 'New loan opportunity' },
  { val: 'docs', name: 'Docs & Underwriting', color: '#2563eb', hint: 'Processing · appraisal' },
  { val: 'approved', name: 'Approved', color: '#7c3aed', hint: 'Approved · closing' },
  { val: 'funded', name: 'Funded', color: '#d97706', hint: 'Active loan (projected profit)' },
  { val: 'paidoff', name: 'Paid Off', color: '#16a34a', hint: 'Closed (realized profit)' },
  { val: 'issue', name: 'Issue / Blocked', color: '#dc2626', hint: 'Flag only — the loan keeps its stage' },
];
export const WF_COLUMN_NAMES: Record<string, string> = { lead: 'Lead', docs: 'Docs & Underwriting', approved: 'Approved', funded: 'Funded', paidoff: 'Paid Off', issue: 'Issue / Blocked' };
const WF_STAGE_TO_COLUMN: Record<string, string> = { New: 'lead', Processing: 'docs', Appraisal: 'docs', Approved: 'approved', Closing: 'approved', Funded: 'funded', Closed: 'paidoff', Dead: 'dead' };
const WF_COLUMN_STAGE: Record<string, string> = { lead: 'New', docs: 'Processing', approved: 'Approved', funded: 'Funded', paidoff: 'Closed' };
const WF_LINE = ['lead', 'docs', 'approved', 'funded', 'paidoff'];
export const LOAN_DOCS = [
  { id: 'application', t: 'Application' }, { id: 'borrower_id', t: 'Borrower ID' }, { id: 'entity', t: 'Entity docs' },
  { id: 'purchase_contract', t: 'Purchase contract' }, { id: 'valuation', t: 'Appraisal / valuation' }, { id: 'insurance', t: 'Insurance' },
  { id: 'payoff_statement', t: 'Payoff statement' }, { id: 'title', t: 'Title docs' }, { id: 'funding', t: 'Funding docs' },
  { id: 'closing_confirm', t: 'Closing / payoff confirmation' },
];
const WF_REQUIREMENTS: Record<string, string[]> = { docs: ['application'], approved: ['borrower_id', 'entity', 'purchase_contract', 'valuation', 'insurance', 'title'],
  funded: ['funding'], paidoff: ['payoff_statement', 'closing_confirm'] };

const slug = (s: unknown) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const stamp = (s?: string | null) => { if (!s) return null; const t = Date.parse(String(s).length === 10 ? s + 'T12:00:00' : s); return isNaN(t) ? null : t; };
const loanDocsOf = (l: Loan) => (l && l.docs && typeof l.docs === 'object' ? l.docs : {}) as Record<string, any>;
export const wfBaseColumn = (l: Loan) => WF_STAGE_TO_COLUMN[l && l.stage] || 'lead';
export const wfColumnOf = (l: Loan) => (String((l && l.wf_issue) || '').trim() && wfBaseColumn(l) !== 'dead' ? 'issue' : wfBaseColumn(l));
export const wfName = (v: string) => WF_COLUMN_NAMES[v] || v;
export const wfBorrower = (l: Loan) => [l.borrower_first, l.borrower_last].filter(Boolean).join(' ') || l.borrower_company || '';

export function loanDocList(l: Loan) {
  const r = loanDocsOf(l);
  return LOAN_DOCS.map(d => { const x = r[d.id] || {}; return { id: d.id, t: d.t, state: (x.s === 'done' ? 'done' : x.s === 'na' ? 'na' : 'todo') as 'done' | 'na' | 'todo', at: (x.at || null) as string | null, by: (x.by || '') as string }; });
}
export function setLoanDoc(l: Loan, id: string, state: 'done' | 'na' | null, at: string, by: string): Loan {
  const docs = { ...loanDocsOf(l) };
  if (state === 'done' || state === 'na') docs[id] = { s: state, at, by: by || '' }; else delete docs[id];
  return { ...l, docs };
}
export function wfMissing(l: Loan, to: string) {
  const end = WF_LINE.indexOf(to), list = loanDocList(l), out: { id: string; t: string; owner: string }[] = [];
  for (let k = 1; k <= end; k++) (WF_REQUIREMENTS[WF_LINE[k]] || []).forEach(id => { const d = list.find(x => x.id === id); if (d && d.state === 'todo') out.push({ id, t: d.t, owner: 'Documents' }); });
  return out;
}
export function wfNext(l: Loan) { const i = WF_LINE.indexOf(wfBaseColumn(l)); return i >= 0 && i < WF_LINE.length - 1 ? WF_LINE[i + 1] : null; }
export function wfMoveCheck(l: Loan, to: string) {
  const from = wfColumnOf(l), base = wfBaseColumn(l);
  const forward = WF_LINE.includes(to) && WF_LINE.indexOf(to) > WF_LINE.indexOf(base);
  const missing = forward ? wfMissing(l, to) : [];
  return { from, to, missing, needsReason: missing.length > 0, needsIssue: to === 'issue' && from !== 'issue' };
}
function addLoanNote(l: Loan, text: string, at?: string): Loan {
  const d = new Date(at || Date.now());
  const line = `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)} — ${text}`;
  const notes = String(l.notes || '').trim();
  return { ...l, notes: notes ? notes + '\n' + line : line };
}
/** A new loan moved to a board column. Writes only existing stage values; sets funding / payoff dates when first reached. */
export function applyWfMove(l: Loan, to: string, opts: { at?: string; by?: string; reason?: string; issue?: string; missing?: ({ id: string } | string)[] } = {}): Loan {
  const from = wfColumnOf(l);
  if (from === to || to === 'dead') return l;
  const entry: Record<string, any> = { from, to, at: opts.at, by: opts.by || '' };
  if (opts.reason) entry.reason = String(opts.reason).trim();
  if (opts.missing && opts.missing.length) entry.missing = opts.missing.map(m => (typeof m === 'string' ? m : m.id));
  let out: Loan = { ...l, wf_history: [...(Array.isArray(l.wf_history) ? l.wf_history : []), entry] };
  if (to === 'issue') {
    out.wf_issue = String(opts.issue || '').trim(); entry.issue = out.wf_issue;
    if (out.wf_issue) out = addLoanNote(out, '⚠ Loan issue: ' + out.wf_issue, opts.at);
    return out;
  }
  if (from === 'issue') { out.wf_issue = ''; out = addLoanNote(out, `✓ Loan issue resolved — moved to ${WF_COLUMN_NAMES[to]}`, opts.at); }
  if (wfBaseColumn(out) !== to) { entry.stage_from = out.stage || ''; out.stage = WF_COLUMN_STAGE[to]; entry.stage_to = out.stage; }
  const day = opts.at ? ymd(new Date(opts.at)) : null;
  if (to === 'funded' && !out.funded_date && day) out.funded_date = day;
  if (to === 'paidoff' && !out.payoff_date && day) out.payoff_date = day;
  return out;
}
export function loanLastActivity(l: Loan) {
  if (!l) return null;
  let best: { t: number; at: string; kind: string; text: string } | null = null;
  const consider = (at: string, kind: string, text: string) => { const t = stamp(at); if (t !== null && (!best || t > best.t)) best = { t, at, kind, text }; };
  (l.contact_log || []).forEach((c: any) => consider(c.at, 'contact', CONTACT_KINDS[c.kind] || 'Contact'));
  (l.wf_history || []).forEach((h: any) => consider(h.at, 'move', '→ ' + (WF_COLUMN_NAMES[h.to] || h.to)));
  Object.values(loanDocsOf(l)).forEach((r: any) => consider(r && r.at, 'docs', 'Documents'));
  (l.expenses || []).forEach((e: any) => consider(e.created_at, 'expense', 'Expense'));
  const b = best as { t: number; at: string; kind: string; text: string } | null;
  return b && { at: b.at, kind: b.kind, text: b.text };
}
export function loanActivityAge(l: Loan, today: Date) {
  const a = loanLastActivity(l);
  const fromAt = a ? a.at : l && l.created_at;
  const t = stamp(fromAt);
  const days = t === null ? null : Math.max(0, daysBetween(ymd(new Date(t)), ymd(today || new Date()))!);
  return { last: a, days, since: a ? 'activity' : 'created', level: days === null ? 'none' : days >= 7 ? 'stale' : days >= 3 ? 'warn' : 'ok' };
}
export function loanSummary(l: Loan, today: Date) {
  const docs = loanDocList(l);
  const applicable = docs.filter(d => d.state !== 'na');
  const next = wfNext(l);
  return { docs, done: applicable.filter(d => d.state === 'done').length, total: applicable.length, next,
    missingNext: next ? wfMissing(l, next) : [], column: wfColumnOf(l), age: loanActivityAge(l, today) };
}
/** Linked deal suggestion: same street address */
export function suggestDealForLoan(l: Loan, deals: any[]) {
  const a = slug(l && l.address);
  if (!a) return null;
  return (deals || []).find(d => slug(d.address) === a) || (deals || []).find(d => { const s = slug(d.address); return s && (s.startsWith(a) || a.startsWith(s)); }) || null;
}
export const WF_ATTN = [
  { k: 'issues', label: 'Issues / blocked', icon: '⚠', col: 'var(--red)' },
  { k: 'missingDocs', label: 'Missing documents', icon: '📄', col: '#d97706' },
  { k: 'closingSoon', label: 'Closing ≤ 14 days', icon: '⏰', col: '#c2410c' },
  { k: 'payoffDue', label: 'Payoff due ≤ 14 days', icon: '💵', col: '#16a34a' },
  { k: 'quiet', label: 'No activity 7+ days', icon: '💤', col: '#64748b' },
];
export function wfAttention(loans: Loan[], today: Date) {
  const t = ymd(today || new Date());
  const out: Record<string, string[]> = {}; WF_ATTN.forEach(a => { out[a.k] = []; });
  (loans || []).forEach(l => {
    const col = wfColumnOf(l), base = wfBaseColumn(l);
    if (base === 'dead' || base === 'paidoff') return;
    if (col === 'issue') out.issues.push(l.id);
    const s = loanSummary(l, today);
    if ((base === 'docs' || base === 'approved') && s.missingNext.length) out.missingDocs.push(l.id);
    const dc = daysBetween(t, l.contract_close_date);
    if (base !== 'funded' && dc !== null && dc <= 14) out.closingSoon.push(l.id);
    const dp = daysBetween(t, l.payoff_date);
    if (base === 'funded' && dp !== null && dp <= 14) out.payoffDue.push(l.id);
    if (s.age.level === 'stale') out.quiet.push(l.id);
  });
  return out;
}

// ═════════ Money (approved KPI rules: tolerant money parsing, local dates, Funded = active) ═════════
export function money(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}
const sum = <T,>(arr: T[], f: (x: T) => number) => arr.reduce((s, x) => s + f(x), 0);
function localDate(s: string) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s); }
export const winfinActive = (l: Loan) => WF_ACTIVE_STAGES.includes(l.stage);
export const winfinClosed = (l: Loan) => l.stage === 'Closed';
export const loanExpenses = (l: Loan) => sum(l.expenses || [], (e: any) => money(e.amount));
export type Range = { from: Date; to: Date } | null;
export function winfinPeriodRange(p: string, now = new Date(), fromStr?: string, toStr?: string): Range {
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  if (p === 'month') return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOfDay(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
  if (p === 'lastmonth') return { from: new Date(now.getFullYear(), now.getMonth() - 1, 1), to: endOfDay(new Date(now.getFullYear(), now.getMonth(), 0)) };
  if (p === 'quarter') { const q = Math.floor(now.getMonth() / 3); return { from: new Date(now.getFullYear(), q * 3, 1), to: endOfDay(new Date(now.getFullYear(), q * 3 + 3, 0)) }; }
  if (p === 'ytd') return { from: new Date(now.getFullYear(), 0, 1), to: now };
  if (p === 'custom') return fromStr && toStr ? { from: localDate(fromStr), to: endOfDay(localDate(toStr)) } : null;
  return null;
}
export function winfinInPeriod(l: Loan, range: Range) {
  if (!range) return true;
  const d = l.contract_close_date || l.created_at || '';
  if (!d) return true;
  const dt = localDate(d);
  return dt >= range.from && dt <= range.to;
}
/** Everything the WinFin tiles show */
export function winfinStats(all: Loan[], range: Range, today = new Date()) {
  const inPeriod = all.filter(l => winfinInPeriod(l, range));
  const active = inPeriod.filter(winfinActive);
  const closed = inPeriod.filter(winfinClosed);
  const in30 = new Date(today); in30.setDate(today.getDate() + 30);
  return {
    inPeriod, active, closed,
    activeCount: active.length,
    totalVol: sum(active, l => money(l.loan_amount)),
    projProfit: sum(active, l => money(l.projected_profit)),
    closedProfit: sum(closed, l => money(l.actual_profit)),
    totalExp: sum(inPeriod, loanExpenses),
    closedExp: sum(closed, loanExpenses),
    activeExp: sum(active, loanExpenses),
    realizedNet: sum(closed, l => money(l.actual_profit)) - sum(closed, loanExpenses),
    upcoming: all.filter(l => { if (!l.contract_close_date) return false; const d = localDate(l.contract_close_date); return d >= today && d <= in30 && winfinActive(l); }).length,
    activeAllCount: all.filter(winfinActive).length,
    fundedCount: inPeriod.filter(l => l.stage === 'Funded').length,
  };
}
/** Profit shown on one loan: realized once paid off, projected before */
export const loanRowProfit = (l: Loan) => (winfinClosed(l) ? money(l.actual_profit) : money(l.projected_profit));
/** WinFin revenue used on the KPI tab */
export function winfinRevenue(loans: Loan[]) {
  const active = loans.filter(winfinActive), closed = loans.filter(winfinClosed);
  const revenue = sum(closed, l => money(l.actual_profit)), expenses = sum(closed, loanExpenses);
  return { revenue, projected: sum(active, l => money(l.projected_profit)), expenses, net: revenue - expenses, count: closed.length, activeExpenses: sum(active, loanExpenses) };
}
