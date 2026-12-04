// Deal rules for the tracker: stages, deal types, the 20-item deal checklist, next task,
// last activity, and attention alerts. Pure functions only (no database, no DOM),
// so the same rules run in the browser, on the server and in the importer.
// Behaviour matches the previous tracker so staff see the same numbers.

export type Deal = Record<string, unknown> & {
  id: string;
  stage?: string;
  deal_type?: string;
  address?: string;
  seller_name?: string;
  owner_name?: string;
  phone?: string;
  contract_price?: string | number;
  signing_date?: string;
  closing_date?: string;
  closing_date_buyer?: string;
  inspection_end_date?: string;
  memo_filed?: string;
  lead_source?: string;
  google_drive?: string;
  notes?: string;
  sort_order?: number;
  created_at?: string;
  checklist_tracking_from?: string;
  next_task_text?: string;
  next_task_due?: string;
  next_task_owner_id?: string;
  cl?: { tc?: Record<string, { s?: string; at?: string; by?: string }>; sop?: boolean[]; sop_at?: string[]; steps?: Record<string, { at?: string }> };
  stage_history?: { stage: string; at: string; by?: string; from?: string; migrated?: boolean }[];
  tc_notes?: { ts: string; text?: string; edited_at?: string }[];
  contact_log?: { at: string; kind?: string; note?: string; by?: string }[];
  tc_history?: { at: string; to?: string; from?: string; by?: string; reason?: string; issue?: string; missing?: string[] }[];
  dispo_history?: { at: string; to?: string }[];
  offers?: { at: string; edited_at?: string }[];
  showings?: { at: string; edited_at?: string }[];
  tc_status?: string;
  last_contact_at?: string;
  title_issue_note?: string;
  blocker?: string;
  title_company?: string;
  title_officer?: string;
  occupancy?: string;
  phone2?: string;
};

// ── Stages ────────────────────────────────────────────────────────
export const STAGES: Record<string, { icon: string; color: string; bg: string; border: string }> = {
  OPPORTUNITY: { icon: '🆕', color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' },
  APPOINTMENT: { icon: '📅', color: '#0e7490', bg: '#ecfeff', border: '#a5f3fc' },
  'OFFER MADE': { icon: '💬', color: '#4d7c0f', bg: '#f7fee7', border: '#d9f99d' },
  HOT: { icon: '🔥', color: '#c2410c', bg: '#fff7ed', border: '#fed7aa' },
  WARM: { icon: '♨', color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  COLD: { icon: '❄', color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  ATTENTION: { icon: '⚠', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  PENDING: { icon: '⏳', color: '#7c3aed', bg: '#ede9fe', border: '#c4b5fd' },
  'MEMO FILED': { icon: '📋', color: '#0891b2', bg: '#cffafe', border: '#a5f3fc' },
  'PENDING PHOTOS': { icon: '📷', color: '#4338ca', bg: '#e0e7ff', border: '#c7d2fe' },
  MLS: { icon: '🏠', color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' },
  'LIS PENDENS': { icon: '⚖️', color: '#9333ea', bg: '#faf5ff', border: '#d8b4fe' },
  CLOSED: { icon: '✓', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
  DEAD: { icon: '✖', color: '#6b7280', bg: '#f3f4f6', border: '#d1d5db' },
};
/** Row fill per stage in the Deal Database (strong enough to read at a glance, light enough for dark text) */
export const STAGE_ROW: Record<string, string> = {
  OPPORTUNITY: '#d4f1ee', APPOINTMENT: '#d3eef6', 'OFFER MADE': '#e6f4c8',
  HOT: '#ffd3bd', WARM: '#fff0b3', COLD: '#d6e6ff', ATTENTION: '#ffd4d4',
  PENDING: '#e6dbff', 'MEMO FILED': '#cdf1f7', 'PENDING PHOTOS': '#fbd9ec', MLS: '#d2f0e2',
  'LIS PENDENS': '#f3d9fb', CLOSED: '#d9f4de', DEAD: '#e6e7eb',
};
/** Order of the stage filter chips */
/** Stage name for display: "PENDING PHOTOS" → "Pending photos", MLS stays MLS */
export const stageLabel = (s: string) => (s === 'MLS' ? 'MLS' : s.charAt(0) + s.slice(1).toLowerCase().replace(/\bmls\b/, 'MLS'));
export const STAGE_ORDER = ['OPPORTUNITY', 'APPOINTMENT', 'OFFER MADE', 'HOT', 'WARM', 'COLD', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS', 'CLOSED', 'DEAD'];
/** Stages offered when creating or editing a deal (pre-contract stages are kept only on old deals) */
export const EDITABLE_STAGES = ['HOT', 'WARM', 'COLD', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS', 'CLOSED', 'DEAD'];
export const UNDER_CONTRACT_STAGES = ['HOT', 'WARM', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS'];
export const OPPORTUNITY_STAGES = ['OPPORTUNITY', 'APPOINTMENT', 'OFFER MADE', 'COLD'];
export const ACTIVE_STAGES = ['HOT', 'WARM', 'COLD', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS'];
/** The "All" view hides these; each still shows under its own chip */
export const DB_HIDDEN_STAGES = new Set(['CLOSED', 'DEAD', 'LIS PENDENS', 'MEMO FILED']);
/** No attention alerts for these */
export const NO_ALERT_STAGES = new Set(['CLOSED', 'DEAD', 'MEMO FILED']);

export const DEAL_TYPES = ['Wholesale', 'Novation', 'Sub 2', 'Sub 2 Novation', 'Creative Financing'];
export const DEFAULT_SOURCES = ['Meta Ads', 'PPL', 'TV Ads', 'Cold Calling', 'Cold Texting', 'Email Outreach', 'TikTok', 'SEO', 'Referral', 'Other'];

export type Phase = 'closed' | 'dead' | 'under_contract' | 'opportunity' | 'other';
export function phaseOf(stage?: string): Phase {
  const s = String(stage || '').toUpperCase();
  if (s === 'CLOSED') return 'closed';
  if (s === 'DEAD') return 'dead';
  if (UNDER_CONTRACT_STAGES.includes(s)) return 'under_contract';
  if (OPPORTUNITY_STAGES.includes(s)) return 'opportunity';
  return 'other';
}

/** Short badge for a deal type: WS, NOV, S2, S2N, CF */
export function typeCode(t?: string): { code: string; cls: string } | null {
  if (!t) return null;
  const tl = t.toLowerCase();
  if (tl.includes('wholesale')) return { code: 'WS', cls: 'ws' };
  if (tl.includes('sub 2 nov') || tl.includes('sub2nov')) return { code: 'S2N', cls: 's2n' };
  if (tl.includes('novation')) return { code: 'NOV', cls: 'nov' };
  if (tl.includes('sub 2') || tl.includes('sub2') || tl.includes('subject')) return { code: 'S2', cls: 's2' };
  if (tl.includes('creative')) return { code: 'CF', cls: 'cf' };
  return { code: t, cls: 'oth' };
}

// ── Dates (calendar days, local time) ─────────────────────────────
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const YMD = /^(\d{4})-(\d{2})-(\d{2})/;
export function addDays(s: string | undefined | null, n: number): string | null {
  const m = YMD.exec(String(s || ''));
  return m ? ymd(new Date(+m[1], +m[2] - 1, +m[3] + n)) : null;
}
export function daysBetween(from: string | undefined | null, to: string | undefined | null): number | null {
  const a = YMD.exec(String(from || '')), b = YMD.exec(String(to || ''));
  if (!a || !b) return null;
  return Math.round((new Date(+b[1], +b[2] - 1, +b[3]).getTime() - new Date(+a[1], +a[2] - 1, +a[3]).getTime()) / 86400000);
}
/** Days from today until the date (negative = past) */
export const daysUntil = (s: string | undefined, today: Date) => daysBetween(ymd(today), s);
/** 2026-11-26 → 11/26/2026 */
export function usDate(s?: string | null) {
  const m = YMD.exec(String(s || ''));
  return m ? `${m[2]}/${m[3]}/${m[1]}` : '—';
}

// ── The 20-item deal checklist (owners: TC, Dispo, Acquisition) ──
export const CHECKLIST_OWNERS = { TC: 'TC', DISPO: 'Dispo', ACQ: 'Acquisition' } as const;
type OwnerKey = keyof typeof CHECKLIST_OWNERS;
export const CHECKLIST: { id: string; t: string; o: OwnerKey; due: ['s' | 'c', number] }[] = [
  { id: 'signed', t: 'Signed contract', o: 'ACQ', due: ['s', 0] },
  { id: 'upload', t: 'Upload to Deal Tracker & Google Docs folders', o: 'TC', due: ['s', 1] },
  { id: 'moc_record', t: 'Record MOC', o: 'TC', due: ['s', 3] },
  { id: 'moc_mail', t: 'Send certified mail (MOC)', o: 'TC', due: ['s', 5] },
  { id: 'disclosure', t: "Seller's disclosure", o: 'DISPO', due: ['s', 2] },
  { id: 'pictures', t: 'Schedule pictures', o: 'TC', due: ['s', 2] },
  { id: 'title_open', t: 'Open title', o: 'TC', due: ['s', 1] },
  { id: 'emd', t: 'EMD & option fee', o: 'DISPO', due: ['s', 3] },
  { id: 'notary', t: 'Notary — Promissory Note / Deed of Trust', o: 'ACQ', due: ['s', 7] },
  { id: 'welcome', t: 'Email welcome packet', o: 'TC', due: ['s', 1] },
  { id: 'portal', t: 'Confirm portal with seller', o: 'TC', due: ['s', 3] },
  { id: 'stips', t: 'Collect stips', o: 'TC', due: ['s', 7] },
  { id: 'investorlift', t: 'Upload to InvestorLift', o: 'DISPO', due: ['s', 3] },
  { id: 'arv', t: 'Prepare ARV & comps', o: 'DISPO', due: ['s', 2] },
  { id: 'marketing', t: 'Marketing meeting', o: 'DISPO', due: ['s', 3] },
  { id: 'hitlist', t: 'Prepare hit list', o: 'DISPO', due: ['s', 3] },
  { id: 'buyer_accepted', t: 'Buyer accepted', o: 'DISPO', due: ['c', -14] },
  { id: 'buyer_stips', t: 'Collect buyer stips', o: 'DISPO', due: ['c', -10] },
  { id: 'ctc_confirm', t: 'Confirm with title that we are clear to close (CTC)', o: 'TC', due: ['c', -3] },
  { id: 'move_out', t: 'Discuss seller move-out date — leaseback or holdback needed?', o: 'TC', due: ['c', -7] },
];

export type ItemState = 'done' | 'na' | 'late' | 'todo';
export interface ChecklistItem { id: string; t: string; o: OwnerKey; owner: string; state: ItemState; due: string | null; at: string | null }

const tracked = (d: Deal) => !d.checklist_tracking_from || (!!d.signing_date && d.signing_date >= d.checklist_tracking_from);

export function checklist(d: Deal, today: Date): ChecklistItem[] {
  const t = ymd(today);
  const recs = (d.cl && d.cl.tc) || {};
  return CHECKLIST.map(it => {
    const rec = recs[it.id] || {};
    const base = it.due[0] === 's' ? d.signing_date : (d.closing_date || d.closing_date_buyer);
    const due = base ? addDays(base, it.due[1]) : null;
    let state: ItemState = rec.s === 'done' ? 'done' : rec.s === 'na' ? 'na' : 'todo';
    // Late only on deals signed after checklist tracking started (older deals never turn red on their own)
    if (state === 'todo' && due && t > due && tracked(d) && phaseOf(d.stage) === 'under_contract') state = 'late';
    return { id: it.id, t: it.t, o: it.o, owner: CHECKLIST_OWNERS[it.o], state, due, at: rec.at || null };
  });
}

export interface OwnerProgress { owner: string; done: number; total: number; late: number }
export function checklistSummary(d: Deal, today: Date) {
  const list = checklist(d, today);
  const byOwner: Record<OwnerKey, OwnerProgress> = {
    TC: { owner: 'TC', done: 0, total: 0, late: 0 },
    DISPO: { owner: 'Dispo', done: 0, total: 0, late: 0 },
    ACQ: { owner: 'Acquisition', done: 0, total: 0, late: 0 },
  };
  for (const i of list) {
    if (i.state === 'na') continue;
    const b = byOwner[i.o];
    b.total++;
    if (i.state === 'done') b.done++;
    if (i.state === 'late') b.late++;
  }
  const missing = list.filter(i => i.state === 'todo' || i.state === 'late');
  const late = missing.filter(i => i.state === 'late');
  const applicable = list.filter(i => i.state !== 'na').length;
  return { list, byOwner, missing, late, next: late[0] || missing[0] || null, done: applicable - missing.length, total: applicable };
}

/** Tick, mark not applicable, or clear (null) one checklist item. Returns a new deal. */
export function setChecklistItem(d: Deal, id: string, state: 'done' | 'na' | null, at: string, by: string): Deal {
  const tc = { ...((d.cl && d.cl.tc) || {}) };
  if (state) tc[id] = { s: state, at, by };
  else delete tc[id];
  return { ...d, cl: { ...(d.cl || {}), tc } };
}

// ── Next task ─────────────────────────────────────────────────────
export interface NextTask { text: string; owner: string; ownerId: string; due: string | null; late: boolean; source: 'manual' | 'checklist' }
export function nextTask(d: Deal, today: Date): NextTask | null {
  const manual = String(d.next_task_text || '').trim();
  if (manual) {
    const due = d.next_task_due || null;
    return { text: manual, owner: '', ownerId: d.next_task_owner_id || '', due, late: !!(due && ymd(today) > due), source: 'manual' };
  }
  if (phaseOf(d.stage) !== 'under_contract') return null;
  const n = checklistSummary(d, today).next;
  return n ? { text: n.t, owner: n.owner, ownerId: '', due: n.due, late: n.state === 'late', source: 'checklist' } : null;
}

// ── Last activity ─────────────────────────────────────────────────
const CONTACT_KINDS: Record<string, string> = { call: 'Call', text: 'Text', email: 'Email', meeting: 'Meeting', other: 'Contact' };
const TC_STAGE_NAMES: Record<string, string> = { '': 'Open', progress: 'In Progress', buyer: 'Buyer Found', title_issue: 'Title Issue', ctc: 'Clear to Close' };
const LEGACY_PROGRESS = ['file', 'contract', 'review', 'commit', 'hold'];
const DISPO_STAGE_NAMES: Record<string, string> = { prep: 'Prep', marketing: 'Marketing', offers: 'Offers', buyer: 'Buyer Found', ctc: 'Clear to Close', problem: 'Problem / Blocked' };
const tcStageName = (v?: string) => {
  const s = v == null ? '' : String(v);
  if (s in TC_STAGE_NAMES) return TC_STAGE_NAMES[s];
  return LEGACY_PROGRESS.includes(s) ? TC_STAGE_NAMES.progress : TC_STAGE_NAMES[''];
};
const stamp = (s?: string | null) => {
  if (!s) return null;
  const t = Date.parse(String(s).length === 10 ? s + 'T12:00:00' : s);
  return isNaN(t) ? null : t;
};

export interface Activity { at: string; text: string }
export function lastActivity(d: Deal): Activity | null {
  let best: { t: number; at: string; text: string } | null = null;
  const consider = (at: string | undefined | null, text: string) => {
    const t = stamp(at);
    if (t !== null && at && (!best || t > best.t)) best = { t, at, text };
  };
  (d.tc_notes || []).forEach(n => consider(n.ts, 'Note'));
  (d.contact_log || []).forEach(c => consider(c.at, CONTACT_KINDS[c.kind || ''] || 'Contact'));
  (d.stage_history || []).forEach(h => { if (!h.migrated) consider(h.at, 'Stage → ' + h.stage); });
  (d.tc_history || []).forEach(h => consider(h.at, 'TC → ' + tcStageName(h.to)));
  Object.values((d.cl && d.cl.tc) || {}).forEach(r => consider(r && r.at, 'Checklist'));
  ((d.cl && d.cl.sop_at) || []).forEach(a => consider(a, 'Checklist'));
  Object.values((d.cl && d.cl.steps) || {}).forEach(r => consider(r && r.at, 'Checklist'));
  (d.dispo_history || []).forEach(h => consider(h.at, 'Dispo → ' + (DISPO_STAGE_NAMES[h.to || ''] || h.to)));
  (d.offers || []).forEach(o => consider(o.edited_at || o.at, 'Offer'));
  (d.showings || []).forEach(x => consider(x.edited_at || x.at, 'Showing'));
  if (d.last_contact_at) consider(d.last_contact_at, 'Contact');
  const b = best as { t: number; at: string; text: string } | null;
  return b ? { at: b.at, text: b.text } : null;
}

/** How long a file has been quiet: ok (<3 days), warn (3–6), stale (7+) */
export function activityAge(d: Deal, today: Date) {
  const last = lastActivity(d);
  let from: string | null = null;
  let since: 'activity' | 'tracking' | 'created' = 'activity';
  if (last) from = ymd(new Date(stamp(last.at)!));
  else if (d.checklist_tracking_from) { from = d.checklist_tracking_from; since = 'tracking'; }
  else if (stamp(d.created_at) !== null) { from = ymd(new Date(stamp(d.created_at)!)); since = 'created'; }
  const diff = from ? daysBetween(from, ymd(today)) : null;
  const days = diff === null ? null : Math.max(0, diff);
  const level = days === null ? 'none' : days >= 7 ? 'stale' : days >= 3 ? 'warn' : 'ok';
  return { last, days, since, level } as const;
}
export const agoText = (days: number | null) => (days === 0 ? 'today' : days === 1 ? '1d ago' : `${days}d ago`);

// ── Attention alerts (closing and inspection within 7 days or past) ──
export function alertsFor(d: Deal, today: Date): string[] {
  const out: string[] = [];
  if (NO_ALERT_STAGES.has(String(d.stage || '').toUpperCase())) return out;
  const insp = d.inspection_end_date ? daysUntil(d.inspection_end_date, today) : null;
  if (insp !== null) {
    if (insp < 0) out.push('🔍 Inspection Ended');
    else if (insp === 0) out.push('🔍 Inspection TODAY');
    else if (insp <= 7) out.push(`🔍 Inspect: ${insp}d left`);
  }
  const close = d.closing_date ? daysUntil(d.closing_date, today) : null;
  if (close !== null) {
    if (close < 0) out.push(`📅 Closing Overdue ${Math.abs(close)}d`);
    else if (close === 0) out.push('📅 Closing TODAY!');
    else if (close <= 7) out.push(`📅 Closing in ${close}d`);
  }
  return out;
}

/** Record a stage change in the deal's history. Returns a new deal. */
export function withStageChange(prev: Deal | null, next: Deal, at: string, by: string): Deal {
  const hist = Array.isArray(next.stage_history) ? [...next.stage_history] : prev?.stage_history ? [...prev.stage_history] : [];
  if (!prev) {
    if (!hist.length && next.stage) hist.push({ stage: next.stage, at: next.created_at || at, by });
  } else if ((prev.stage || '') !== (next.stage || '') && next.stage) {
    const last = hist[hist.length - 1];
    if (!last || last.stage !== next.stage) hist.push({ stage: next.stage, from: prev.stage || '', at, by });
  }
  return hist.length ? { ...next, stage_history: hist } : next;
}

/** Deal fields only admins can see or change. The database keeps them in deal_money
 *  (admin-only) and drops them from anyone else's save; keep in sync with public.money_keys(). */
export const MONEY_KEYS = ['assignment_fee', 'actual_profit', 'reduction', 'reduction_amount', 'split',
  'financing_provided', 'financing_amount', 'financing_profit', 'financing_notes'] as const;
export const pickMoney = (d: Record<string, unknown>) =>
  Object.fromEntries(MONEY_KEYS.filter(k => k in d).map(k => [k, d[k]]));

/** The two sides of a deal's price, kept apart so nobody but an admin sees both (the gap is the fee).
 *  Contract side: admins and regular users who are not Dispo staff. Dispo side: admins and Dispo staff.
 *  The database keeps them in deal_private; keep in sync with public.contract_keys() / public.dispo_keys(). */
export const CONTRACT_KEYS = ['contract_price', 'heir_proceeds', 'heir_closing_costs'] as const;
export const DISPO_KEYS = ['offers', 'asking_price'] as const;
const pick = (keys: readonly string[]) => (d: Record<string, unknown>) => Object.fromEntries(keys.filter(k => k in d).map(k => [k, d[k]]));
export const pickContract = pick(CONTRACT_KEYS);
export const pickDispo = pick(DISPO_KEYS.filter(k => k !== 'asking_price'));
/** What this person may see: 'all' (admin), 'dispo' (asking price + offers, never contract price), 'contract' (the reverse). */
export type PriceView = 'all' | 'dispo' | 'contract';
export const priceView = (me: { role: string; dispo?: boolean }): PriceView => (me.role === 'admin' ? 'all' : me.dispo ? 'dispo' : 'contract');
