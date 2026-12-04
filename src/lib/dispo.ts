// Dispo: which deals are in Dispo, the pipeline (Prep → Marketing → Offers → Buyer Found → Clear to Close, plus
// Problem / Blocked), offers / showings / follow-ups, "needs attention", territory, buyers and the marketing sheets.
// Port of the old app's Dispo rules (deal-model.js + index.html), checked against them on the imported data.
// Buyer Found and Clear to Close are shared with the TC board, so the two boards can't disagree.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { CHECKLIST, CHECKLIST_OWNERS, ymd, daysBetween, usDate, setChecklistItem, type Deal } from './dealModel';
import { tcStageOf, applyTcMove, addDealNote } from './tc';

type D = Deal & Record<string, any>;
const val = (v: unknown) => (v == null ? '' : String(v));
const stamp = (s?: string | null) => { if (!s) return null; const t = Date.parse(String(s).length === 10 ? s + 'T12:00:00' : s); return isNaN(t) ? null : t; };
const tcItems = (d: D) => (d.cl?.tc && typeof d.cl.tc === 'object' ? d.cl.tc : {}) as Record<string, { s?: string } | undefined>;

export const DISPO_VISIBLE_STAGES = ['PENDING PHOTOS', 'HOT', 'WARM', 'COLD', 'ATTENTION', 'PENDING'];
export const inDispo = (d?: D | null) => !!d && DISPO_VISIBLE_STAGES.includes(String(d.stage || '').trim().toUpperCase());

export const DSP_PIPE = [
  { val: 'prep', name: 'Prep', color: '#64748b', hint: 'Getting the deal ready to market' },
  { val: 'marketing', name: 'Marketing', color: '#2563eb', hint: 'Out to buyers — no offers yet' },
  { val: 'offers', name: 'Offers', color: '#d97706', hint: 'Offers coming in / negotiating' },
  { val: 'buyer', name: 'Buyer Found', color: '#7c3aed', hint: 'Shared with TC — buyer accepted' },
  { val: 'ctc', name: 'Clear to Close', color: '#16a34a', hint: '🔒 Set by TC / title on the TC board' },
  { val: 'problem', name: 'Problem / Blocked', color: '#dc2626', hint: 'Property or buyer problem' },
];
export const DISPO_STAGE_NAMES: Record<string, string> = { prep: 'Prep', marketing: 'Marketing', offers: 'Offers', buyer: 'Buyer Found', ctc: 'Clear to Close', problem: 'Problem / Blocked' };
export const dspName = (v: string) => DISPO_STAGE_NAMES[v] || v;
const DISPO_LINE = ['prep', 'marketing', 'offers', 'buyer'];
const DISPO_REQUIREMENTS: Record<string, string[]> = { marketing: ['arv', 'disclosure'], offers: ['investorlift', 'marketing', 'hitlist'], buyer: ['buyer_named'] };
const itemDone = (d: D, id: string) => { const r = tcItems(d)[id]; return !!r && (r.s === 'done' || r.s === 'na'); };
const buyerNamed = (d: D) => !!String((d && d.buyer_contract) || '').trim() || ((d && d.offers) || []).some((o: any) => o.status === 'accepted');

export function dispoStageOf(d: D): string {
  if (String((d && d.dispo_problem) || '').trim()) return 'problem';
  const tc = tcStageOf(d);
  if (tc === 'ctc') return 'ctc';
  if (tc === 'buyer' || tcItems(d).buyer_accepted?.s === 'done') return 'buyer';
  const v = val(d && d.dispo_stage);
  return v === 'marketing' || v === 'offers' ? v : 'prep';
}
export const dispoBaseStage = (d: D) => dispoStageOf({ ...d, dispo_problem: '' });
export function dispoMissing(d: D, to: string) {
  const end = DISPO_LINE.indexOf(to);
  const out: { id: string; t: string; owner: string }[] = [];
  for (let k = 1; k <= end; k++) {
    (DISPO_REQUIREMENTS[DISPO_LINE[k]] || []).forEach(id => {
      if (id === 'buyer_named') { if (!buyerNamed(d)) out.push({ id, t: 'Buyer named on the deal (VIP Buyer or an accepted offer)', owner: 'Dispo' }); return; }
      if (!itemDone(d, id)) { const it = CHECKLIST.find(x => x.id === id)!; out.push({ id, t: it.t, owner: CHECKLIST_OWNERS[it.o as keyof typeof CHECKLIST_OWNERS] }); }
    });
  }
  return out;
}
export function dispoNext(d: D) { const i = DISPO_LINE.indexOf(dispoBaseStage(d)); return i >= 0 && i < DISPO_LINE.length - 1 ? DISPO_LINE[i + 1] : null; }
export function dispoMoveCheck(d: D, to: string) {
  const from = dispoStageOf(d), base = dispoBaseStage(d);
  if (to === 'ctc') return { from, to, readOnly: from !== 'ctc', missing: [] as ReturnType<typeof dispoMissing>, needsReason: false, needsProblem: false };
  const forward = DISPO_LINE.includes(to) && DISPO_LINE.indexOf(to) > DISPO_LINE.indexOf(base === 'ctc' ? 'buyer' : base);
  const missing = forward ? dispoMissing(d, to) : [];
  return { from, to, readOnly: false, missing, needsReason: missing.length > 0, needsProblem: to === 'problem' && from !== 'problem' };
}
/** A new deal moved on the Dispo board. Keeps Buyer Found in step with the TC board. */
export function applyDispoMove(d: D, to: string, opts: { at: string; by?: string; reason?: string; problem?: string; missing?: ({ id: string } | string)[] }): D {
  const from = dispoStageOf(d);
  if (from === to || to === 'ctc') return d;
  const entry: Record<string, any> = { from, to, at: opts.at, by: opts.by || '' };
  if (opts.reason) entry.reason = String(opts.reason).trim();
  if (opts.missing && opts.missing.length) entry.missing = opts.missing.map(m => (typeof m === 'string' ? m : m.id));
  let out = { ...d, dispo_history: [...(Array.isArray(d.dispo_history) ? d.dispo_history : []), entry] } as D;
  if (to === 'problem') {
    out.dispo_problem = String(opts.problem || '').trim(); entry.problem = out.dispo_problem;
    if (out.dispo_problem) out = addDealNote(out, '🚧 Dispo problem: ' + out.dispo_problem, opts.at) as D;
    return out;
  }
  if (from === 'problem') {
    out.dispo_problem = '';
    out = addDealNote(out, `✓ Dispo problem resolved — moved to ${DISPO_STAGE_NAMES[to]}`, opts.at) as D;
  }
  if (to === 'buyer') {
    if (out.dispo_stage !== 'offers') out.dispo_stage = 'offers';
    const tc = tcStageOf(out);
    if (tc === '' || tc === 'progress') out = applyTcMove(out, 'buyer', { at: opts.at, by: opts.by || '' }) as D;
    else if (tcItems(out).buyer_accepted?.s !== 'done') out = setChecklistItem(out, 'buyer_accepted', 'done', opts.at, opts.by || '') as D;
    return out;
  }
  out.dispo_stage = to;
  if (tcItems(out).buyer_accepted?.s === 'done') out = setChecklistItem(out, 'buyer_accepted', null, opts.at, opts.by || '') as D;
  if (tcStageOf(out) === 'buyer') out = applyTcMove(out, 'progress', { at: opts.at, by: opts.by || '' }) as D;
  return out;
}

// ── offers, showings, follow-ups ──
export const OFFER_STATUSES = ['pending', 'countered', 'accepted', 'declined'];
export const amountOf = (v: unknown) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; };
export function offersSummary(d: D) {
  const list: any[] = (d && d.offers) || [];
  const live = list.filter(o => o.status !== 'declined');
  const best = live.reduce((m, o) => Math.max(m, amountOf(o.amount)), 0);
  return { count: list.length, open: list.filter(o => o.status === 'pending' || o.status === 'countered').length, best, accepted: list.find(o => o.status === 'accepted') || null };
}
export function nextShowing(d: D, now = new Date()) {
  const t = now.getTime() - 2 * 3600 * 1000; // still "upcoming" for 2 hours after it starts
  return (((d && d.showings) || []) as any[]).filter(s => stamp(s.when) !== null && stamp(s.when)! >= t).sort((a, b) => stamp(a.when)! - stamp(b.when)!)[0] || null;
}
export const openFollowups = (d: D) => (((d && d.hit_list) || []) as any[]).filter(h => h.status !== 'resolved');
export function upsertListItem(d: D, field: string, item: Record<string, any>, at: string, by?: string): D {
  const list: any[] = Array.isArray(d[field]) ? d[field] : [];
  const i = list.findIndex(x => x.id === item.id);
  const next = i >= 0 ? list.map((x, j) => (j === i ? { ...x, ...item, edited_at: at } : x)) : [...list, { ...item, at, by: by || '' }];
  return { ...d, [field]: next };
}
export const removeListItem = (d: D, field: string, id: string): D => ({ ...d, [field]: ((d[field] || []) as any[]).filter(x => x.id !== id) });

export const DSP_ATTN = [
  { k: 'followups', label: 'Buyer follow-ups open', icon: '⚡', col: '#d97706' },
  { k: 'showingsToday', label: 'Showings today', icon: '🏠', col: '#2563eb' },
  { k: 'problems', label: 'Problems / blocked', icon: '🚧', col: 'var(--red)' },
  { k: 'closing', label: 'Closing ≤ 7 days', icon: '⏰', col: '#c2410c' },
  { k: 'noOffers', label: 'No offers after 7 days', icon: '∅', col: '#64748b' },
  { k: 'notStarted', label: 'Still in Prep (3+ days)', icon: '◌', col: '#475569' },
];
/** seesOffers = false for users who can't see offers (they'd see every marketed deal as "no offers"). */
export function dispoAttention(deals: D[], today = new Date(), seesOffers = true) {
  const t = ymd(today);
  const out: Record<string, string[]> = {}; DSP_ATTN.forEach(a => { out[a.k] = []; });
  (deals || []).forEach(d => {
    const st = dispoStageOf(d);
    if (openFollowups(d).length) out.followups.push(d.id);
    if (((d.showings || []) as any[]).some(s => String(s.when || '').slice(0, 10) === t)) out.showingsToday.push(d.id);
    if (st === 'problem') out.problems.push(d.id);
    const dtc = daysBetween(t, d.closing_date_buyer || d.closing_date);
    if (dtc !== null && dtc <= 7) out.closing.push(d.id);
    if (st === 'marketing' || st === 'offers') {
      const h = ((d.dispo_history || []) as any[]).filter(x => x.to === 'marketing').slice(-1)[0];
      const since = h && h.at ? daysBetween(ymd(new Date(stamp(h.at)!)), t) : null;
      if (seesOffers && since !== null && since >= 7 && !offersSummary(d).count) out.noOffers.push(d.id);
    }
    const signedAgo = daysBetween(d.signing_date, t);
    if (st === 'prep' && signedAgo !== null && signedAgo >= 3) out.notStarted.push(d.id);
  });
  return out;
}

// ── money, geography, matching ──
export const dspNum = (v: unknown) => { if (v === null || v === undefined || v === '') return 0; const n = parseFloat(String(v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; };
export const dspMoney = (v: unknown) => '$' + Math.round(dspNum(v)).toLocaleString('en-US');
export const dspShort = (v: unknown) => { const n = dspNum(v); if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1) + 'M'; if (Math.abs(n) >= 1000) return '$' + Math.round(n / 1000) + 'k'; return '$' + Math.round(n); };
/** Buyer price, all-in, % of ARV … Admins work the asking price out from contract price + fee. Nobody else ever
 *  gets the fee: Dispo staff get the asking price the database works out (and no contract price), other users
 *  get the contract price and no asking price, so asking stays 0 for them. */
export function dspCalc(d: D, canSeeMoney = true) {
  const contract = dspNum(d.contract_price), fee = canSeeMoney ? dspNum(d.assignment_fee) : 0, actual = canSeeMoney ? dspNum(d.actual_profit) : 0;
  const arv = dspNum(d.arv), repairs = dspNum(d.repair_estimate);
  const asking = canSeeMoney ? (contract || fee ? contract + fee : 0) : dspNum(d.asking_price);
  const realized = actual || fee, allIn = asking ? asking + repairs : 0;
  const pctARV = arv && allIn ? allIn / arv : 0, buyerProfit = arv && allIn ? arv - allIn - arv * 0.1 : 0, mao70 = arv ? arv * 0.7 - repairs : 0;
  return { contract, fee, actual, arv, repairs, asking, realized, allIn, pctARV, buyerProfit, mao70 };
}
const DSP_STAGE_MAP: Record<string, string> = { CLOSED: 'sold', DEAD: 'dead', PENDING: 'pending', HOT: 'active', WARM: 'active', COLD: 'active', ATTENTION: 'active',
  'PENDING PHOTOS': 'active', MLS: 'active', 'MEMO FILED': 'active', 'LIS PENDENS': 'active' };
export const DSP_ST: Record<string, { label: string; color: string }> = { active: { label: 'Active', color: '#3b6ef5' }, pending: { label: 'Pending', color: '#d97706' }, sold: { label: 'Sold', color: '#16a34a' }, dead: { label: 'Dead', color: '#9ca3af' } };
export const dspStatus = (d: D) => DSP_STAGE_MAP[String(d.stage || '').toUpperCase()] || 'active';
export function dspParseAddr(addr: unknown) {
  const s = String(addr || '').trim();
  const out = { city: '', state: '', zip: '' };
  const zm = s.match(/\b(\d{5})(?:-\d{4})?\b\s*$/); if (zm) out.zip = zm[1];
  const sm = s.match(/,\s*([A-Za-z]{2})\.?\s*(?:\d{5}(?:-\d{4})?)?\s*$/); if (sm) out.state = sm[1].toUpperCase();
  const parts = s.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    let cand = parts[parts.length - 2];
    if (/^[A-Za-z]{2}\.?$/.test(cand) && parts.length >= 3) cand = parts[parts.length - 3];
    if (cand && !/^\d/.test(cand)) out.city = cand.replace(/\s+\d{5}(-\d{4})?$/, '').trim();
  }
  return out;
}
export function dspGeo(d: D) { const p = dspParseAddr(d.address); return { city: d.geo_city || p.city, county: d.geo_county || '', state: d.geo_state || p.state, zip: d.geo_zip || p.zip } as Record<string, string>; }
export function dspAreaLine(d: D) {
  const g = dspGeo(d); const b: string[] = [];
  if (g.city) b.push(g.city);
  if (g.county) b.push(/\b(Parish|Borough|County|Municipio)\b/i.test(g.county) ? g.county : g.county + ' County');
  if (g.state) b.push(g.state);
  if (g.zip) b.push(g.zip);
  return b.join(' · ');
}
export const dspSeller = (d: D) => d.seller_name || d.owner_name2 || '';
export function dspMatch(d: D, q: string) {
  if (!q) return true;
  const g = dspGeo(d);
  const hay = [d.address, g.city, g.county, g.state, g.zip, dspSeller(d), d.phone, d.email, d.buyer_contract, d.deal_type, d.stage, d.title_company, d.notes].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(t => hay.includes(t));
}
export const dispoDeals = (deals: D[]) => deals.filter(d => d && String(d.address || '').trim() && inDispo(d));
export function dspGroup(deals: D[], field: string) {
  const m = new Map<string, { key: string; active: number; pending: number; sold: number; total: number }>();
  dispoDeals(deals).forEach(d => {
    const key = (dspGeo(d)[field] || '').trim(); if (!key) return;
    if (!m.has(key)) m.set(key, { key, active: 0, pending: 0, sold: 0, total: 0 });
    const r = m.get(key)!, st = dspStatus(d);
    r.total++;
    if (st === 'active') r.active++; else if (st === 'pending') r.pending++; else if (st === 'sold') r.sold++;
  });
  return [...m.values()].sort((a, b) => b.active + b.pending - a.active - a.pending || b.total - a.total);
}
/** The Buyers directory: buyers named on deals (past ones stay listed) */
export function dspBuyers(deals: D[], canSeeMoney: boolean) {
  const m = new Map<string, { name: string; phone: string; email: string; deals: D[]; spent: number; fees: number; areas: Set<string> }>();
  deals.filter(d => d && String(d.address || '').trim() && !['OPPORTUNITY', 'APPOINTMENT', 'OFFER MADE'].includes(String(d.stage))).forEach(d => {
    const n = String(d.buyer_contract || '').trim();
    if (!n || n === '—') return;
    if (!m.has(n)) m.set(n, { name: n, phone: d.buyer_phone || '', email: d.buyer_email || '', deals: [], spent: 0, fees: 0, areas: new Set() });
    const b = m.get(n)!, c = dspCalc(d, canSeeMoney), g = dspGeo(d);
    b.deals.push(d); b.spent += c.asking;
    if (dspStatus(d) === 'sold') b.fees += c.realized;
    if (g.city) b.areas.add(g.city);
    if (d.buyer_phone && !b.phone) b.phone = d.buyer_phone;
    if (d.buyer_email && !b.email) b.email = d.buyer_email;
  });
  return [...m.values()].sort((a, b) => b.deals.length - a.deals.length || b.spent - a.spent);
}

// ── marketing sheets ──
export const DSP_MK_TABS = [
  { id: 'full', name: 'Full Deal Sheet', desc: 'Email / PDF / buyer packet' },
  { id: 'sms', name: 'Text Blast', desc: 'Short — SMS to your list' },
  { id: 'email', name: 'Email Blast', desc: 'Subject line + body' },
  { id: 'social', name: 'Facebook / Group', desc: 'Investor groups' },
  { id: 'callsheet', name: 'Call Sheet', desc: 'Private — for you' },
];
function dspPropLine(d: D) { const b: string[] = []; if (d.beds) b.push(d.beds + ' bed'); if (d.baths) b.push(d.baths + ' bath'); if (d.sqft) b.push(dspNum(d.sqft).toLocaleString() + ' sqft'); return b.join(' | '); }
const fmtDate = (s?: string) => (s ? usDate(s) : '—');
export function dspBuildMk(d: D, tab: string, canSeeMoney: boolean) {
  const c = dspCalc(d, canSeeMoney), g = dspGeo(d), addr = d.address || '';
  const P = (n: number) => (n * 100).toFixed(0) + '%';
  // Users who don't see the asking price get a blank to fill in (Dispo or an admin has the number)
  const price = c.asking ? dspMoney(c.asking) : '[price]';
  const L: string[] = [];
  if (tab === 'sms') {
    L.push(`🏠 NEW DEAL — ${g.city || ''}${g.zip ? ' ' + g.zip : ''}`.trim());
    L.push(addr);
    if (dspPropLine(d)) L.push(dspPropLine(d));
    L.push('Price: ' + price);
    if (c.repairs) L.push('Repairs: ~' + dspMoney(c.repairs));
    if (c.arv) L.push('ARV: ' + dspMoney(c.arv));
    if (c.arv && c.allIn) L.push(`All-in: ${dspMoney(c.allIn)} (${P(c.pctARV)} of ARV)`);
    L.push(''); L.push('Cash or hard money, quick close. Reply YES for photos & details.');
    return L.join('\n');
  }
  if (tab === 'email') {
    L.push(`SUBJECT: [${g.city || 'NEW'}${g.zip ? ' ' + g.zip : ''}] ${dspPropLine(d) || 'Investment property'} — ${price}${c.arv ? ' | ARV ' + dspMoney(c.arv) : ''}`);
    L.push(''); L.push('Hey —'); L.push('');
    L.push(`Just locked up a new one in ${g.city || 'the area'}${g.county ? ` (${g.county} County)` : ''}. Numbers below.`);
    L.push(''); L.push(addr);
    if (dspPropLine(d)) L.push(dspPropLine(d));
    L.push('');
    L.push('Price to you .......... ' + price);
    if (c.repairs) L.push('Estimated repairs ..... ' + dspMoney(c.repairs));
    if (c.arv) {
      L.push('ARV ................... ' + dspMoney(c.arv));
      if (c.allIn) {
        L.push('All-in ................ ' + dspMoney(c.allIn));
        L.push('% of ARV .............. ' + P(c.pctARV));
        L.push('Est. profit ........... ' + dspMoney(c.buyerProfit) + '  (after ~10% closing/holding)');
      }
    }
    L.push('');
    if (d.occupancy) L.push('Occupancy: ' + d.occupancy);
    if (d.closing_date) L.push('Must close by: ' + fmtDate(d.closing_date));
    L.push('');
    if (d.google_drive) L.push('Photos & full file: ' + d.google_drive);
    L.push('');
    L.push('First one with proof of funds and a non-refundable deposit takes it.');
    return L.join('\n');
  }
  if (tab === 'social') {
    L.push(`🔥 OFF-MARKET — ${g.city || ''}${g.county ? ', ' + g.county + ' County' : ''}${g.state ? ', ' + g.state : ''}`);
    L.push('');
    if (dspPropLine(d)) L.push('📐 ' + dspPropLine(d));
    L.push('💵 Asking: ' + price);
    if (c.repairs) L.push('🔨 Repairs: ~' + dspMoney(c.repairs));
    if (c.arv) L.push(`📈 ARV: ${dspMoney(c.arv)}${c.allIn ? `  (${P(c.pctARV)} all-in)` : ''}`);
    if (d.occupancy) L.push('🔑 ' + d.occupancy);
    L.push('');
    L.push('Cash / hard money only. Quick close, clean title, assignable contract.');
    L.push('💬 Comment or DM "INFO" for the full packet.');
    if (g.zip) { L.push(''); L.push(`#wholesale #offmarket #${(g.city || '').replace(/\s+/g, '')} #${g.zip} #investmentproperty`); }
    return L.join('\n');
  }
  if (tab === 'callsheet') {
    L.push('═══════════════════════════════════════');
    L.push('  INTERNAL CALL SHEET — DO NOT SEND OUT');
    L.push('═══════════════════════════════════════');
    L.push(addr);
    if (dspAreaLine(d)) L.push(dspAreaLine(d));
    L.push('Stage: ' + (d.stage || '—') + '   |   ' + (d.deal_type || '—'));
    L.push('');
    L.push('MY NUMBERS');
    if (c.contract) L.push('  Under contract at ..... ' + dspMoney(c.contract));
    if (c.asking) L.push('  Buyer price ........... ' + dspMoney(c.asking));
    if (canSeeMoney) L.push('  My fee ................ ' + dspMoney(c.fee));
    if (canSeeMoney && c.actual) L.push('  Actual profit ......... ' + dspMoney(c.actual));
    if (dspNum(d.emd_amount)) L.push('  EMD ................... ' + dspMoney(d.emd_amount));
    if (c.arv) L.push('  70% MAO ............... ' + dspMoney(c.mao70));
    L.push('');
    L.push('DEADLINES');
    if (d.signing_date) L.push('  Signed ................ ' + fmtDate(d.signing_date));
    if (d.inspection_end_date) L.push('  Inspection ends ....... ' + fmtDate(d.inspection_end_date));
    if (d.closing_date) L.push('  MUST CLOSE BY ......... ' + fmtDate(d.closing_date));
    L.push('');
    L.push('SELLER');
    L.push('  ' + (dspSeller(d) || '—'));
    if (d.phone) L.push('  ' + d.phone);
    if (d.phone2) L.push('  ' + d.phone2);
    if (d.email) L.push('  ' + d.email);
    L.push('');
    if (d.buyer_contract) {
      L.push('BUYER'); L.push('  ' + d.buyer_contract);
      if (d.buyer_phone) L.push('  ' + d.buyer_phone);
      if (d.buyer_email) L.push('  ' + d.buyer_email);
      L.push('');
    }
    if (d.title_company) {
      L.push('TITLE'); L.push('  ' + d.title_company + (d.title_officer ? '  |  ' + d.title_officer : ''));
      if (d.title_phone) L.push('  ' + d.title_phone);
      if (d.title_email) L.push('  ' + d.title_email);
      L.push('');
    }
    if (d.notes) { L.push('NOTES'); L.push('  ' + d.notes); L.push(''); }
    if (d.google_drive) L.push('Drive: ' + d.google_drive);
    return L.join('\n');
  }
  const bar = '═'.repeat(50);
  L.push(bar); L.push('  ' + addr.toUpperCase());
  if (dspAreaLine(d)) L.push('  ' + dspAreaLine(d));
  L.push(bar); L.push('');
  L.push('PRICE TO YOU:  ' + price);
  if (c.arv) {
    L.push('ARV:           ' + dspMoney(c.arv));
    L.push('REPAIRS (est): ' + dspMoney(c.repairs));
    if (c.allIn) {
      L.push('ALL-IN:        ' + dspMoney(c.allIn) + '   (' + P(c.pctARV) + ' of ARV)');
      L.push('EST. PROFIT:   ' + dspMoney(c.buyerProfit) + '   (after ~10% closing/holding/selling)');
    }
  }
  L.push('');
  L.push('─── PROPERTY ─────────────────────────');
  const row = (k: string, v: unknown) => { if (v !== '' && v !== undefined && v !== null && v !== 0) L.push('  ' + (k + ' ').padEnd(19, '.') + ' ' + v); };
  row('Type', d.deal_type);
  row('Beds', d.beds); row('Baths', d.baths);
  row('Sq ft', d.sqft ? dspNum(d.sqft).toLocaleString() : '');
  row('Occupancy', d.occupancy);
  row('County', g.county); row('City', g.city); row('Zip', g.zip);
  L.push('');
  L.push('─── TERMS ────────────────────────────');
  L.push('  ' + 'Buyer pays '.padEnd(19, '.') + ' ' + price + ' + closing costs');
  if (d.closing_date) L.push('  ' + 'Close by '.padEnd(19, '.') + ' ' + fmtDate(d.closing_date));
  L.push('  ' + 'Funds '.padEnd(19, '.') + ' Cash or hard money — POF required');
  L.push('  ' + 'Deposit '.padEnd(19, '.') + ' Non-refundable EMD to title at signing');
  if (d.title_company) L.push('  ' + 'Closing at '.padEnd(19, '.') + ' ' + d.title_company);
  L.push('');
  if (d.google_drive) { L.push('─── LINKS ────────────────────────────'); L.push('  Photos & docs: ' + d.google_drive); L.push(''); }
  L.push(bar);
  L.push('  First clean offer with proof of funds takes it.');
  L.push('  Sold AS-IS, WHERE-IS. Buyer verifies all numbers,');
  L.push('  repairs and ARV independently.');
  L.push(bar);
  return L.join('\n');
}
