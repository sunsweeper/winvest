// KPI Dashboard math: deal analytics, monthly reports, the owner profit ladder and partner splits.
// Pure functions, no database or DOM. Same results as the previous tracker with its approved
// accuracy rules (tolerant money parsing, net deal profit, average over every closed deal,
// projected fees from PENDING deals only, unspecified close types counted, WinFin "Funded" is
// still active, local dates). Monthly "Net Profit" is before payouts; payouts are their own line.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { money, winfinActive, winfinClosed, loanExpenses, winfinRevenue } from './winfin';

type Any = any;
export { money };
export const ACTIVE_STAGES = ['HOT', 'WARM', 'COLD', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS'];
/** Everything active except COLD (the Deal Database "On Contract" tile uses the same set) */
export const ON_CONTRACT_STAGES = ['HOT', 'WARM', 'ATTENTION', 'PENDING', 'MEMO FILED', 'PENDING PHOTOS', 'MLS', 'LIS PENDENS'];

const sum = <T,>(arr: T[], f: (x: T) => number) => arr.reduce((s, x) => s + f(x), 0);
const c2 = (x: number) => Math.round(x * 100) / 100;

// ── Dates ──
/** Calendar days between two YYYY-MM-DD strings (noon avoids daylight-saving edges) */
export const dayDiff = (from: string, to: string) => Math.round((+new Date(to + 'T12:00:00') - +new Date(from + 'T12:00:00')) / 86400000);
export function localDate(s: unknown) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s as string);
}
export const ymdOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDaysYmd = (s: string, n: number) => { const d = localDate(s); d.setDate(d.getDate() + n); return ymdOf(d); };
const toYmdLocal = (v: unknown) => {
  const x = String(v || '');
  if (!x) return '';
  if (x.length > 10 && /(Z|[+-]\d\d:\d\d)$/.test(x)) { const d = new Date(x); return isNaN(+d) ? '' : ymdOf(d); }
  return /^\d{4}-\d{2}-\d{2}/.test(x) ? x.slice(0, 10) : '';
};

// ═══════════════ Deals ═══════════════
export const dealExpenses = (d: Any) => sum(d.expenses || [], (e: Any) => money(e && e.amount));
export const dealGross = (d: Any) => money(d.actual_profit) + money(d.financing_profit);
/** actual profit + financing profit − deal expenses (a reduction amount is information only) */
export const dealNet = (d: Any) => dealGross(d) - dealExpenses(d);

export function calcDealVelocity(deals: Any[]) {
  const closed = (deals || []).filter(d => d.stage === 'CLOSED' && d.signing_date && d.actual_close_date);
  if (!closed.length) return null;
  const diffs = closed.map(d => dayDiff(d.signing_date, d.actual_close_date)).filter(n => n > 0);
  return diffs.length ? Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length) : null;
}

/** Only a deal whose stage is exactly PENDING counts toward projected fees */
export const countsProjectedFee = (d: Any) => !!d && String(d.stage || '').trim().toUpperCase() === 'PENDING';
export function pipelineRowMoney(d: Any) {
  const fee = Math.max(0, money(d.assignment_fee)), expSum = dealExpenses(d);
  return { fee, expSum, net: fee - expSum };
}
export const projectedFee = (d: Any) => (countsProjectedFee(d) ? pipelineRowMoney(d).fee : 0);
export const closedRowMoney = (d: Any) => { const dealRev = dealGross(d), expSum = dealExpenses(d); return { dealRev, expSum, net: dealRev - expSum }; };

/** The Projected Pipeline list: PENDING deals, longest under contract first, rounded to the cent so totals add up */
export function projectedPipeline(deals: Any[], today = new Date()) {
  const todayYmd = ymdOf(today);
  const okYmd = (s: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const rows = (deals || []).filter(countsProjectedFee).map(d => {
    const cents = Math.round(projectedFee(d) * 100), expCents = Math.round(dealExpenses(d) * 100);
    const signed: string = okYmd(d.signing_date) ? d.signing_date : '';
    return { id: d.id, address: d.address || d.seller_name || '', fee: cents / 100, expenses: expCents / 100, net: (cents - expCents) / 100, cents, expCents,
      signing_date: signed, acquisition: String(d.acquisition || '').trim(), lead_source: String(d.lead_source || '').trim(),
      daysUnderContract: signed && signed <= todayYmd ? dayDiff(signed, todayYmd) : null };
  });
  rows.sort((a, b) => (a.signing_date ? 0 : 1) - (b.signing_date ? 0 : 1) || a.signing_date.localeCompare(b.signing_date) || String(a.address).localeCompare(String(b.address)));
  const feeC = rows.reduce((a, r) => a + r.cents, 0), expC = rows.reduce((a, r) => a + r.expCents, 0);
  return { count: rows.length, total: feeC / 100, expenses: expC / 100, net: (feeC - expC) / 100,
    deals: rows.map(({ cents: _c, expCents: _e, ...r }) => r) }; // eslint-disable-line @typescript-eslint/no-unused-vars
}

export const isNovationType = (dt: unknown) => { const t = String(dt || '').toLowerCase(); return t === 'novation' || t === 'sub 2 novation'; };

/** Everything the "Deal Analytics" blocks show. closeTypeFilter: all | Assignment | Settlement | Financing */
export function dealAnalytics(deals: Any[], opts: { closeTypeFilter?: string; winfin?: Any[] } = {}) {
  const ct = opts.closeTypeFilter || 'all';
  const active = deals.filter(d => ACTIVE_STAGES.includes(d.stage));
  const allClosed = deals.filter(d => d.stage === 'CLOSED');
  const closed = ct === 'all' ? allClosed : ct === 'Financing' ? allClosed.filter(d => d.financing_provided === 'Yes') : allClosed.filter(d => d.close_type === ct);
  const pending = deals.filter(d => d.stage === 'PENDING');
  const pipeline = deals.filter(d => ON_CONTRACT_STAGES.includes(d.stage));
  const dead = deals.filter(d => d.stage === 'DEAD');

  const profits = closed.map(dealNet);
  const avgProfit = profits.length ? profits.reduce((a, b) => a + b, 0) / profits.length : null;
  const projectedTotal = sum(pipeline, projectedFee);
  const projectedExpTotal = sum(pipeline, dealExpenses);
  const closedGrossTotal = sum(closed, dealGross);
  const closedExpTotal = sum(closed, dealExpenses);

  // Revenue streams always use every closed deal (never the close-type filter)
  const assignRev = sum(allClosed.filter(d => d.close_type === 'Assignment'), d => money(d.actual_profit));
  const settleRev = sum(allClosed.filter(d => d.close_type === 'Settlement'), d => money(d.actual_profit));
  const unspecifiedRev = sum(allClosed.filter(d => d.close_type !== 'Assignment' && d.close_type !== 'Settlement'), d => money(d.actual_profit));
  const financeRev = sum(allClosed.filter(d => d.financing_provided === 'Yes'), d => money(d.financing_profit));
  const wfRev = winfinRevenue(opts.winfin || []);
  const winvestmentRev = assignRev + settleRev + unspecifiedRev;
  const totalWinFinRev = financeRev + wfRev.revenue;

  const srcMap: Record<string, Any> = {};
  deals.forEach(d => {
    if (!d.lead_source) return;
    const s = String(d.lead_source).trim();
    const r = srcMap[s] || (srcMap[s] = { total: 0, closed: 0, dead: 0, active: 0, profit: 0, closeDays: [] as number[], cancelAgreement: 0 });
    r.total++;
    if (d.stage === 'CLOSED') {
      r.closed++; r.profit += dealNet(d);
      if (d.signing_date && d.actual_close_date) { const diff = dayDiff(d.signing_date, d.actual_close_date); if (diff > 0) r.closeDays.push(diff); }
    } else if (d.stage === 'DEAD') {
      r.dead++;
      if (d.cancellation_agreement_sent === 'Yes' || d.cancellation_agreement_sent === 'Signed') r.cancelAgreement++;
    } else r.active++;
  });
  const srcEntries = Object.entries(srcMap).sort((a, b) => b[1].total - a[1].total);

  const assignMap: Record<string, Any> = {};
  deals.forEach(d => { if (d.assigned_to) { const s = String(d.assigned_to).trim(); const r = assignMap[s] || (assignMap[s] = { total: 0, closed: 0 }); r.total++; if (d.stage === 'CLOSED') r.closed++; } });
  const assignEntries = Object.entries(assignMap).sort((a, b) => b[1].total - a[1].total);

  const acqMap: Record<string, Any> = {};
  deals.forEach(d => {
    if (!d.acquisition) return;
    const s = String(d.acquisition).trim();
    const r = acqMap[s] || (acqMap[s] = { total: 0, active: 0, closed: 0, profit: 0 });
    r.total++;
    if (d.stage === 'CLOSED') { r.closed++; r.profit += dealNet(d); } else if (d.stage !== 'DEAD') r.active++;
  });
  const acqEntries = Object.entries(acqMap).sort((a, b) => b[1].total - a[1].total);

  const monthMap: Record<string, number> = {};
  closed.forEach(d => { if (d.actual_close_date) { const m = String(d.actual_close_date).slice(0, 7); monthMap[m] = (monthMap[m] || 0) + 1; } });
  const months = Object.keys(monthMap).sort().slice(-12);
  const closedMissingCloseDate = closed.filter(d => !d.actual_close_date).length;

  const cancelSent = dead.filter(d => d.cancellation_agreement_sent === 'Yes' || d.cancellation_agreement_sent === 'Signed').length;
  const cancelSigned = dead.filter(d => d.cancellation_agreement_sent === 'Signed').length;
  const allFunded = deals.filter(d => d.stage === 'CLOSED' && d.all_parties_funded === 'Yes').length;
  const fundedPartial = deals.filter(d => d.stage === 'CLOSED' && d.all_parties_funded === 'Partial').length;
  const velSrcEntries: [string, number, number][] = srcEntries.filter(([, v]) => v.closeDays.length > 0)
    .map(([s, v]) => [s, Math.round(v.closeDays.reduce((a: number, b: number) => a + b, 0) / v.closeDays.length), v.closeDays.length] as [string, number, number])
    .sort((a, b) => a[1] - b[1]);

  const buyerMap: Record<string, Any> = {};
  deals.forEach(d => {
    if (!d.buyer_contract || isNovationType(d.deal_type)) return;
    const b = String(d.buyer_contract).trim();
    const r = buyerMap[b] || (buyerMap[b] = { total: 0, closed: 0, profit: 0, email: d.buyer_email || '', phone: d.buyer_phone || '' });
    r.total++;
    if (d.stage === 'CLOSED') { r.closed++; r.profit += dealNet(d); }
  });
  const buyerEntries = Object.entries(buyerMap).sort((a, b) => b[1].closed - a[1].closed || b[1].total - a[1].total);

  return {
    active, allClosed, closed, pending, pipeline, dead,
    velocity: calcDealVelocity(deals), avgProfit,
    projectedTotal, projectedExpTotal, closedGrossTotal, closedExpTotal,
    assignRev, settleRev, unspecifiedRev, financeRev, wfRev, winvestmentRev, totalWinFinRev,
    totalRevFromDeals: winvestmentRev + totalWinFinRev,
    srcEntries, assignEntries, acqEntries, buyerEntries, velSrcEntries,
    monthMap, months, closedMissingCloseDate,
    cancelSent, cancelSigned, allFunded, fundedPartial,
  };
}

// ═══════════════ Monthly reports ═══════════════
// Older reports stored one number per operations line; newer ones a list of entries.
export function opsSalaryEntries(ops: Any): Any[] {
  if (Array.isArray(ops.salary_entries)) return ops.salary_entries;
  return +ops.salaries || 0 ? [{ name: '', amount: +ops.salaries || 0, note: '' }] : [];
}
export function opsSystemEntries(ops: Any): Any[] {
  if (Array.isArray(ops.system_entries)) return ops.system_entries;
  return +ops.systems || 0 ? [{ name: '', amount: +ops.systems || 0, note: '' }] : [];
}
export function opsPropEntries(ops: Any): Any[] {
  if (Array.isArray(ops.prop_entries)) return ops.prop_entries;
  return +ops.property_exp || 0 ? [{ deal: '', type: '', desc: '', amount: +ops.property_exp || 0 }] : [];
}
export const opsSalaryTotal = (ops: Any) => sum(opsSalaryEntries(ops), e => +e.amount || 0);
export const opsSystemTotal = (ops: Any) => sum(opsSystemEntries(ops), e => +e.amount || 0);
export const opsPropTotal = (ops: Any) => sum(opsPropEntries(ops), e => +e.amount || 0);

export interface ChannelSums { spend: number; leads: number; offers: number; contracts: number; closed: number; revenue: number; [k: string]: number }
export interface MonthAgg {
  spend: number; leads: number; offers: number; contracts: number; closed: number; revenue: number;
  channels: Record<string, ChannelSums>;
  ops: { salaries: number; systems: number; property_exp: number };
  opEntries: { salary_entries: Any[]; system_entries: Any[]; prop_entries: Any[] };
  payouts: number;
}
export function aggregateMonthly(monthsData: Record<string, Any>): MonthAgg {
  const agg: MonthAgg = { spend: 0, leads: 0, offers: 0, contracts: 0, closed: 0, revenue: 0, channels: {},
    ops: { salaries: 0, systems: 0, property_exp: 0 }, opEntries: { salary_entries: [], system_entries: [], prop_entries: [] }, payouts: 0 };
  for (const data of Object.values(monthsData)) {
    for (const [ch, cd] of Object.entries((data.channels || {}) as Record<string, Any>)) {
      const c = agg.channels[ch] || (agg.channels[ch] = { spend: 0, leads: 0, offers: 0, contracts: 0, closed: 0, revenue: 0 });
      for (const k of Object.keys(cd)) c[k] = (c[k] || 0) + (+cd[k] || 0);
    }
    const chs = Object.values((data.channels || {}) as Record<string, Any>);
    agg.spend += sum(chs, c => +c.spend || 0);
    agg.leads += sum(chs, c => +c.leads || 0);
    agg.offers += sum(chs, c => +c.offers || 0);
    agg.contracts += sum(chs, c => +c.contracts || 0);
    agg.closed += sum(chs, c => +c.closed || 0);
    agg.revenue += sum(chs, c => +c.revenue || 0);
    const ops = data.operations || {};
    agg.ops.salaries += opsSalaryTotal(ops);
    agg.ops.systems += opsSystemTotal(ops);
    agg.ops.property_exp += opsPropTotal(ops);
    agg.opEntries.salary_entries.push(...opsSalaryEntries(ops));
    agg.opEntries.system_entries.push(...opsSystemEntries(ops));
    agg.opEntries.prop_entries.push(...opsPropEntries(ops));
    agg.payouts += sum(data.payouts || [], (p: Any) => +p.amount || 0);
  }
  return agg;
}
export const opsTotal = (agg: MonthAgg) => agg.ops.salaries + agg.ops.systems + agg.ops.property_exp;
/** Before payouts: revenue − spend − operations */
export const monthlyNetProfit = (agg: MonthAgg) => agg.revenue - agg.spend - opsTotal(agg);
export const netAfterPayouts = (agg: MonthAgg) => agg.revenue - agg.spend - opsTotal(agg) - agg.payouts;
export function channelMetrics(d: ChannelSums) {
  return { cpl: d.leads ? d.spend / d.leads : 0, cpd: d.closed ? d.spend / d.closed : 0,
    roi: d.spend ? (d.revenue - d.spend) / d.spend * 100 : 0, l2c: d.leads ? d.closed / d.leads * 100 : 0 };
}
export function channelTotals(channels: Record<string, ChannelSums>) {
  const t = Object.values(channels).reduce((a, d) => ({ spend: a.spend + d.spend, leads: a.leads + d.leads, offers: a.offers + d.offers,
    contracts: a.contracts + d.contracts, closed: a.closed + d.closed, revenue: a.revenue + d.revenue }), { spend: 0, leads: 0, offers: 0, contracts: 0, closed: 0, revenue: 0 });
  return { ...t, roi: t.spend ? (t.revenue - t.spend) / t.spend * 100 : 0 };
}
/** One row of the All Monthly Reports table */
export function monthRow(monthData: Any) {
  const agg = aggregateMonthly({ m: monthData });
  const payouts: Any[] = monthData.payouts || [];
  const totalPayout = sum(payouts, p => +p.amount || 0);
  return { agg, spend: agg.spend, revenue: agg.revenue, profit: monthlyNetProfit(agg), leads: agg.leads, contracts: agg.contracts, closed: agg.closed,
    roi: agg.spend ? (agg.revenue - agg.spend) / agg.spend * 100 : null, payouts, totalPayout,
    netAfterPayouts: agg.revenue - agg.spend - opsTotal(agg) - totalPayout };
}

/** Monthly targets (monthly[m].targets). Cost per lead/contract/close are never targets — always calculated. */
export const TARGET_DEFS = [
  { key: 'revenue', label: 'Revenue', better: 'higher', money: true },
  { key: 'net_profit', label: 'Net Profit', better: 'higher', money: true },
  { key: 'deals_closed', label: 'Deals Closed', better: 'higher', money: false },
  { key: 'contracts', label: 'Contracts', better: 'higher', money: false },
  { key: 'lead_spend_budget', label: 'Lead Spend Budget', better: 'lower', money: true },
] as const;
export function targetProgress(targets: Any, actuals: Record<string, number | null | undefined>) {
  const out: (typeof TARGET_DEFS[number] & { target: number; actual: number | null; pct: number | null; met: boolean | null })[] = [];
  TARGET_DEFS.forEach(def => {
    const t = money(targets && targets[def.key]);
    if (!t) return;
    const a = actuals[def.key];
    const has = a !== null && a !== undefined && !Number.isNaN(a);
    out.push({ ...def, target: t, actual: has ? a! : null, pct: has ? a! / t * 100 : null, met: has ? (def.better === 'higher' ? a! >= t : a! <= t) : null });
  });
  return out;
}

/** Report-vs-deal comparison for a selected period ('__all__' or 'YYYY-MM') */
export function periodDealRevenue(deals: Any[], selected: string) {
  const closed = (deals || []).filter(d => d.stage === 'CLOSED');
  const inPeriod = selected === '__all__' ? closed : closed.filter(d => String(d.actual_close_date || '').slice(0, 7) === selected);
  const revenue = sum(inPeriod, dealGross), expenses = sum(inPeriod, dealExpenses);
  return { count: inPeriod.length, revenue, expenses, net: revenue - expenses, undated: closed.filter(d => !d.actual_close_date).length };
}

// ═══════════════ Owner dashboard ═══════════════
/** A deal expense counts in the month it was paid (paid_on); older expenses use the day they were entered */
export function expensePaidOn(e: Any): string {
  if (!e) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(e.paid_on || ''))) return e.paid_on;
  return toYmdLocal(e.date) || toYmdLocal(e.created_at);
}
export interface Payment { dealId: string; idx: number; paidOn: string; amount: number; category: string; description: string; stage: string; dflt: boolean }
export function expensePayments(deals: Any[]): Payment[] {
  const out: Payment[] = [];
  (deals || []).forEach(d => ((d && d.expenses) || []).forEach((e: Any, idx: number) => out.push({ dealId: d.id, idx, paidOn: expensePaidOn(e), amount: money(e && e.amount),
    category: (e && e.category) || '', description: (e && e.description) || '', stage: d.stage, dflt: !!(e && (e.paid_on_default || !e.paid_on)) })));
  return out;
}
export interface OwnerPeriod { key: string; from: string | null; to: string | null; label: string; prev: { from: string; to: string } | null }
export function ownerPeriod(key: string, today = new Date(), fromStr?: string, toStr?: string): OwnerPeriod {
  const t = today, y = t.getFullYear(), m = t.getMonth();
  const span = (a: Date, b: Date) => ({ from: ymdOf(a), to: ymdOf(b) });
  let cur, prev, label;
  if (key === 'lastmonth') { cur = span(new Date(y, m - 1, 1), new Date(y, m, 0)); prev = span(new Date(y, m - 2, 1), new Date(y, m - 1, 0)); label = 'Last month'; }
  else if (key === 'quarter') { const q = Math.floor(m / 3); cur = span(new Date(y, q * 3, 1), new Date(y, q * 3 + 3, 0)); prev = span(new Date(y, q * 3 - 3, 1), new Date(y, q * 3, 0)); label = 'This quarter'; }
  else if (key === 'ytd') { cur = span(new Date(y, 0, 1), t); prev = span(new Date(y - 1, 0, 1), new Date(y - 1, m, t.getDate())); label = 'Year to date'; }
  else if (key === 'all') return { key, from: null, to: null, label: 'All time', prev: null };
  else if (key === 'custom' && fromStr && toStr) {
    const days = dayDiff(fromStr, toStr);
    cur = { from: fromStr, to: toStr }; prev = { from: addDaysYmd(fromStr, -days - 1), to: addDaysYmd(fromStr, -1) }; label = `${fromStr} → ${toStr}`;
  } else { cur = span(new Date(y, m, 1), new Date(y, m + 1, 0)); prev = span(new Date(y, m - 1, 1), new Date(y, m, 0)); label = 'This month'; key = 'month'; }
  return { key, ...cur, label, prev };
}

// ── Partner split: on the deal's net profit (after deal expenses), saved on the deal when it closes as
// deal.split = { at, by, parts: [{ key, name, pct, business? }] }. Partners get $0 on a losing deal; the business
// share absorbs the cents.
export const DEFAULT_SPLIT = [
  { key: 'kevin', name: 'Kevin', pct: 25 }, { key: 'jacob', name: 'Jacob', pct: 25 },
  { key: 'boaz', name: 'Boaz', pct: 25 }, { key: 'business', name: 'Business', pct: 25, business: true },
];
export const EXPENSE_CATEGORIES = ['TC', 'Acquisition rep', 'Cleaning', 'Boots on the ground', 'Photos', 'Notary', 'MOC', 'Contractor / vendor', 'Other'];
export function splitValid(parts: Any) {
  if (!Array.isArray(parts) || !parts.length) return false;
  if (parts.filter(p => p && p.business).length !== 1) return false;
  if (parts.some(p => !p || typeof p.pct !== 'number' || !isFinite(p.pct) || p.pct < 0)) return false;
  return Math.abs(parts.reduce((t: number, p: Any) => t + p.pct, 0) - 100) < 0.001;
}
export function dealSplit(deal: Any, opts: { linked?: boolean } = {}) {
  const gross = money(deal.actual_profit) + (opts.linked ? 0 : money(deal.financing_profit));
  const expenses = dealExpenses(deal);
  const netC = Math.round((gross - expenses) * 100);
  const parts: Any[] | null = deal.split && Array.isArray(deal.split.parts) && splitValid(deal.split.parts) ? deal.split.parts : null;
  if (!parts) return { gross, expenses, net: netC / 100, split: false, partners: [] as Any[], partnersTotal: 0, business: netC / 100 } as Any;
  const partners = parts.filter(p => !p.business).map(p => ({ key: p.key, name: p.name, pct: p.pct, amount: netC > 0 ? Math.floor(netC * p.pct / 100) / 100 : 0 }));
  const partnersC = partners.reduce((t, p) => t + Math.round(p.amount * 100), 0);
  const biz = parts.find(p => p.business);
  return { gross, expenses, net: netC / 100, split: true, partners, partnersTotal: partnersC / 100, business: (netC - partnersC) / 100, businessPct: biz.pct, businessName: biz.name } as Any;
}

/** The day a deal died: its cancellation date, else when its stage became DEAD */
export function deadDateOf(d: Any): string | null {
  if (d.cancellation_date) return String(d.cancellation_date).slice(0, 10);
  const h = (d.stage_history || []).filter((x: Any) => x.stage === 'DEAD' && !x.migrated && x.at).slice(-1)[0];
  return h ? String(h.at).slice(0, 10) : null;
}
const loanPaidOffDate = (l: Any) => l.payoff_date || l.contract_close_date || null;

/** One profit ladder for a period (local YYYY-MM-DD dates; null = all time). Typed report revenue is only a check. */
export function ownerDashboard(input: { deals: Any[]; monthly: Record<string, Any>; loans: Any[]; from?: string | null; to?: string | null; today?: Date }) {
  const deals = input.deals || [], monthly = input.monthly || {}, loans = input.loans || [];
  const from = input.from || null, to = input.to || null, all = !from && !to;
  const todayYmd = ymdOf(input.today || new Date());
  const inRange = (s: unknown) => (all ? true : !!s && String(s).slice(0, 10) >= from! && String(s).slice(0, 10) <= to!);
  const linkedDeals = new Set(loans.map(l => l && l.deal_id).filter(Boolean).map(String));

  const closedAll = deals.filter(d => d.stage === 'CLOSED');
  const closed = closedAll.filter(d => (all ? true : inRange(d.actual_close_date)));
  const dealRevenue = sum(closed, d => money(d.actual_profit));
  const financingRevenue = sum(closed.filter(d => !linkedDeals.has(String(d.id))), d => money(d.financing_profit));
  const financingInWinFin = closed.filter(d => linkedDeals.has(String(d.id)) && money(d.financing_profit));
  const grossRevenue = dealRevenue + financingRevenue;
  const dealExp = sum(closed, dealExpenses);
  // Deal expenses PAID in the period, on any deal (open, closed or dead): the monthly deduction
  const payments = expensePayments(deals);
  const paid = payments.filter(x => x.paidOn && (all || (x.paidOn >= from! && x.paidOn <= to!)));
  const undated = payments.filter(x => !x.paidOn);
  const dealExpPaid = c2(sum(paid, x => x.amount));
  const netCash = c2(grossRevenue - dealExpPaid);
  const splits = closed.map(d => ({ d, s: dealSplit(d, { linked: linkedDeals.has(String(d.id)) }) }));
  const owners: Record<string, { key: string; name: string; amount: number; deals: number }> = {};
  splits.forEach(({ s }) => s.partners.forEach((p: Any) => { const k = p.key || p.name; const o = owners[k] || (owners[k] = { key: k, name: p.name, amount: 0, deals: 0 }); o.amount = c2(o.amount + p.amount); o.deals++; }));
  const partnerSplits = c2(sum(splits, x => x.s.partnersTotal));
  const businessCash = c2(netCash - partnerSplits);
  const deadAll = deals.filter(d => d.stage === 'DEAD');
  const dead = deadAll.filter(d => (all ? true : inRange(deadDateOf(d))));
  const deadCosts = sum(dead, dealExpenses); // information only: already deducted in the months they were paid
  const monthKeys = Object.keys(monthly).filter(k => /^\d{4}-\d{2}$/.test(k)).sort().filter(k => all || (`${k}-31` >= from! && `${k}-01` <= to!));
  const periodMonths: Record<string, Any> = {}; monthKeys.forEach(k => { periodMonths[k] = monthly[k]; });
  const agg = aggregateMonthly(periodMonths);
  const otherPayouts = agg.payouts, teamComp = agg.ops.salaries, marketing = agg.spend, businessExp = agg.ops.systems + agg.ops.property_exp;
  const loansPaid = loans.filter(l => winfinClosed(l) && (all ? true : inRange(loanPaidOffDate(l))));
  const winfinProfit = sum(loansPaid, l => money(l.actual_profit));
  const winfinExpenses = sum(loansPaid, loanExpenses);
  const winfinNet = winfinProfit - winfinExpenses;
  const winfinActiveLoans = loans.filter(winfinActive);
  const finalProfit = c2(businessCash - otherPayouts - teamComp - marketing - businessExp + winfinNet);
  const ladder: { key: string; label: string; value: number; total?: boolean; final?: boolean; parts?: Any }[] = [
    { key: 'grossRevenue', label: 'Gross Deal Revenue', value: grossRevenue, parts: { dealRevenue, financingRevenue } },
    { key: 'dealExpensesPaid', label: 'Deal Expenses Paid', value: -dealExpPaid },
    { key: 'netCash', label: 'Net Cash After Deal Expenses', value: netCash, total: true },
    { key: 'partnerSplits', label: 'Partner Distributions', value: -partnerSplits, parts: { owners: Object.values(owners) } },
    { key: 'businessCash', label: 'Business Cash After Partner Distributions', value: businessCash, total: true },
    { key: 'otherPayouts', label: 'Other Payouts', value: -otherPayouts },
    { key: 'teamComp', label: 'Team Compensation', value: -teamComp },
    { key: 'marketing', label: 'Marketing Spend', value: -marketing },
    { key: 'businessExp', label: 'General Business Expenses', value: -businessExp, parts: { systems: agg.ops.systems, property: agg.ops.property_exp } },
    { key: 'winfinNet', label: 'WinFin Realized Net', value: winfinNet, parts: { profit: winfinProfit, expenses: winfinExpenses } },
    { key: 'finalProfit', label: 'Final Business Profit', value: finalProfit, total: true, final: true },
  ];
  const signed = deals.filter(d => d.signing_date && (all ? true : inRange(d.signing_date)));
  const signedDead = signed.filter(d => d.stage === 'DEAD');
  const dayList = closed.filter(d => d.signing_date && d.actual_close_date).map(d => dayDiff(d.signing_date, d.actual_close_date)).filter(x => x > 0);
  const pipeline = deals.filter(d => ON_CONTRACT_STAGES.includes(d.stage));
  const ratio = (a: number, b: number) => (b ? a / b : null);
  const numbers = {
    finalProfit, grossRevenue, closedCount: closed.length, signedCount: signed.length, marketing,
    costPerContract: ratio(marketing, signed.length), costPerLead: ratio(marketing, agg.leads), costPerClose: ratio(marketing, closed.length),
    leads: agg.leads, roi: marketing ? (grossRevenue - dealExp) / marketing : null, avgFee: ratio(grossRevenue, closed.length),
    avgDaysToClose: dayList.length ? Math.round(dayList.reduce((a, b) => a + b, 0) / dayList.length) : null,
    pipelineCount: pipeline.length, pipelineFees: sum(pipeline, projectedFee),
    falloutPct: signed.length ? signedDead.length / signed.length : null, winfinNet,
  };
  const pipelineInfo = {
    count: pipeline.length, fees: numbers.pipelineFees, openExpenses: sum(pipeline, dealExpenses),
    closingNext30: pipeline.filter(d => { const c = d.closing_date; return c && c >= todayYmd && dayDiff(todayYmd, c) <= 30; }).length,
    winfinActive: winfinActiveLoans.length, winfinProjected: sum(winfinActiveLoans, l => money(l.projected_profit)),
  };
  const key = (s: unknown) => String(s || '').trim().toLowerCase();
  const rows: Record<string, Any> = {};
  const row = (name: string) => { const k = key(name); return rows[k] || (rows[k] = { source: String(name).trim(), spend: 0, leads: 0, signed: 0, closed: 0, revenue: 0, expenses: 0 }); };
  Object.entries(agg.channels).forEach(([ch, c]) => { const r = row(ch); r.spend += +c.spend || 0; r.leads += +c.leads || 0; });
  signed.forEach(d => { if (d.lead_source) row(d.lead_source).signed++; });
  closed.forEach(d => { if (!d.lead_source) return; const r = row(d.lead_source); r.closed++; r.revenue += money(d.actual_profit) + (linkedDeals.has(String(d.id)) ? 0 : money(d.financing_profit)); r.expenses += dealExpenses(d); });
  const bySource = Object.values(rows).map(r => ({ ...r, dealNet: r.revenue - r.expenses, costPerLead: ratio(r.spend, r.leads), costPerContract: ratio(r.spend, r.signed),
    costPerClose: ratio(r.spend, r.closed), roi: r.spend ? (r.revenue - r.expenses) / r.spend : null }))
    .sort((a, b) => b.revenue - a.revenue || b.spend - a.spend);
  const propNamingDeal: { month: string; deal: string; amount: number }[] = [];
  monthKeys.forEach(k => opsPropEntries((monthly[k] || {}).operations || {}).forEach(e => { if (String(e.deal || '').trim()) propNamingDeal.push({ month: k, deal: e.deal, amount: +e.amount || 0 }); }));
  const splitPayoutOverlap: { month: string; name: string; amount: number }[] = [];
  monthKeys.forEach(k => {
    const names = new Set<string>();
    splits.filter(x => x.s.split && String(x.d.actual_close_date || '').slice(0, 7) === k).forEach(x => x.s.partners.forEach((p: Any) => names.add(String(p.name).trim().toLowerCase())));
    ((monthly[k] || {}).payouts || []).forEach((po: Any) => { const nm = String(po.name || '').trim().toLowerCase(); if (nm && names.has(nm)) splitPayoutOverlap.push({ month: k, name: po.name, amount: +po.amount || 0 }); });
  });
  const starts = deals.map(d => d.split && d.split.at).filter(Boolean).sort();
  const since = starts.length ? String(starts[0]).slice(0, 10) : null;
  const checks = {
    reportRevenue: agg.revenue, reportMinusDeal: agg.revenue - grossRevenue, reportContracts: agg.contracts, reportClosed: agg.closed,
    closedMissingDate: closedAll.filter(d => !d.actual_close_date).map(d => d.id as string),
    closedMissingRevenue: closed.filter(d => !money(d.actual_profit) && !money(d.financing_profit)).map(d => d.id as string),
    deadMissingDate: deadAll.filter(d => !deadDateOf(d)).map(d => d.id as string),
    propNamingDeal, financingInWinFin: financingInWinFin.map(d => d.id as string), splitPayoutOverlap,
    closedWithoutSplit: since ? closed.filter(d => !(d.split && d.split.parts) && String(d.actual_close_date || '') >= since).map(d => d.id as string) : [],
    monthsWithoutReport: [] as string[],
    undatedExpenses: undated.map(x => ({ dealId: x.dealId, idx: x.idx, amount: x.amount, description: x.description, category: x.category })),
    paidOnDefaults: payments.filter(x => x.paidOn && x.dflt).length,
  };
  return { period: { from, to, months: monthKeys }, ladder, lines: Object.fromEntries(ladder.map(l => [l.key, l.value])) as Record<string, number>,
    numbers, pipeline: pipelineInfo, bySource, checks, owners: Object.values(owners), splitDeals: splits.filter(x => x.s.split).map(x => x.d.id as string),
    payments: paid, info: { deadCosts, closedDealExpensesAll: dealExp, closedDealNet: c2(grossRevenue - dealExp), businessShareOfDeals: c2(grossRevenue - dealExp - partnerSplits) },
    ids: { closed: closed.map(d => d.id as string), dead: dead.map(d => d.id as string), signed: signed.map(d => d.id as string), loansPaid: loansPaid.map(l => l.id as string) } };
}
export type OwnerDash = ReturnType<typeof ownerDashboard>;
