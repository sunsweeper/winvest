// Monthly reports ⇄ deals. Deal activity is never copied into a report: "Synced Deal Activity" is computed live
// with the dashboard's own rules. A month with deal activity but no report can get an automatic empty SHELL
// (auto, not confirmed) from the activation month on, with its recurring payments copied in.
// Referral: contracts in the signing month; closings, revenue and deal net in the closing month.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ownerDashboard, deadDateOf, expensePaidOn, money } from './kpiCalc';
import { monthlyPnl, monthRange } from './pnlCalc';

type Any = any;
const ymdLocal = (s: unknown) => {
  const v = String(s || '');
  if (!v) return '';
  if (/(Z|[+-]\d\d:\d\d)$/.test(v) && v.length > 10) { const d = new Date(v); if (isNaN(+d)) return ''; return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '';
};
export const monthOf = (s: unknown) => ymdLocal(s).slice(0, 7);
export const CATS: [string, string][] = [['MOC', 'MOC'], ['TC', 'TC'], ['Acquisition rep', 'Acquisition rep'], ['Cleaning', 'Cleaning'], ['Boots on the ground', 'Boots on the ground'],
  ['Photos', 'Photos'], ['Notary', 'Notary'], ['Contractor / vendor', 'Contractors / vendors'], ['Other', 'Other']];
const KNOWN = new Set(CATS.map(c => c[0]));
const isReferralName = (s: unknown) => /^referrals?$/i.test(String(s || '').trim());
export const isReferral = (d: Any) => isReferralName(d && d.lead_source);

/** { 'YYYY-MM': ['signed' | 'closed' | 'dead' | 'expense', …] } */
export function activityMonths(deals: Any[]) {
  const out: Record<string, Set<string>> = {};
  const add = (m: string, why: string) => { if (!/^\d{4}-\d{2}$/.test(m)) return; (out[m] = out[m] || new Set()).add(why); };
  (deals || []).forEach(d => {
    if (!d) return;
    add(monthOf(d.signing_date), 'signed');
    if (d.stage === 'CLOSED') add(monthOf(d.actual_close_date), 'closed');
    if (d.stage === 'DEAD') add(monthOf(deadDateOf(d)), 'dead');
    (d.expenses || []).forEach((e: Any) => add(monthOf(expensePaidOn(e)), 'expense'));
  });
  return Object.fromEntries(Object.entries(out).map(([m, s]) => [m, [...s]]));
}
export interface ReportSettings { auto_create?: boolean; since?: string }
export function monthsToCreate(deals: Any[], monthly: Record<string, Any>, settings: ReportSettings | null | undefined) {
  if (!settings || !settings.auto_create || !/^\d{4}-\d{2}$/.test(settings.since || '')) return [];
  return Object.keys(activityMonths(deals)).filter(m => m >= settings.since! && !(monthly && monthly[m])).sort();
}
export function shell(_month: string, recurringEntries: Any[], now: string) {
  return { auto: true, inputs_confirmed: false, created_at: now, created_from: 'deal activity', channels: {}, operations: { system_entries: recurringEntries || [] }, payouts: [] };
}
/** Confirmed unless created automatically and not confirmed yet (older manual reports count as confirmed) */
export const isConfirmed = (md: Any) => !!md && (md.inputs_confirmed === true || (!md.auto && md.inputs_confirmed !== false));

/** Read-only "Synced Deal Activity" for a month */
export function dealActivity(input: { deals: Any[]; monthly: Record<string, Any>; loans: Any[]; month: string; today?: Date }) {
  const { deals = [], monthly = {}, loans = [], month } = input;
  const R = monthRange(month);
  const D = ownerDashboard({ deals, monthly, loans, from: R.from, to: R.to, today: input.today });
  const p = monthlyPnl({ deals, monthly, loans, month, today: input.today });
  const byId = new Map(deals.map(d => [String(d.id), d]));
  const dead = D.ids.dead.map(id => byId.get(String(id))).filter(Boolean);
  const status = (st: string) => (st === 'CLOSED' ? 'closed' : st === 'DEAD' ? 'dead' : 'open');
  const item = (x: Any) => {
    const d = byId.get(String(x.dealId)) || {}, e = (d.expenses || [])[x.idx] || {};
    return { dealId: x.dealId, address: d.address || d.seller_name || String(x.dealId), description: x.description, amount: x.amount, date: x.paidOn,
      category: x.category, status: status(x.stage), dateIsEntryDate: !!(e.paid_on_default || !e.paid_on) };
  };
  const groups = CATS.map(([key, label]) => ({ key, label, amount: 0, items: [] as ReturnType<typeof item>[] }));
  const gOf = (key: string) => groups.find(g => g.key === (KNOWN.has(key) ? key : 'Other'))!;
  D.payments.forEach(x => { const g = gOf(x.category); g.items.push(item(x)); g.amount += x.amount; });
  groups.forEach(g => { g.amount = Math.round(g.amount * 100) / 100; });
  const deadItems: Any[] = [];
  dead.forEach(d => (d.expenses || []).forEach((e: Any) => deadItems.push({ dealId: d.id, address: d.address || d.seller_name || String(d.id),
    description: (e && e.description) || '', amount: money(e && e.amount), date: expensePaidOn(e), category: (e && e.category) || '' })));
  const openItems = groups.flatMap(g => g.items).filter(x => x.status === 'open');
  const ref = D.bySource.filter(r => isReferralName(r.source));
  const refPaid = Math.round(D.payments.filter(x => isReferral(byId.get(String(x.dealId)))).reduce((a, x) => a + x.amount, 0) * 100) / 100;
  const refRevenue = ref.reduce((a, r) => a + r.revenue, 0);
  return {
    month, label: R.label, signed: D.ids.signed.slice(), closed: D.ids.closed.slice(),
    grossDealRevenue: p.income.dealRevenue, financingRevenue: p.income.financingRevenue,
    dealExpensesPaid: p.direct.paidDealExpenses, byCategory: groups,
    deadDealExpensesInfo: p.direct.deadDealExpensesInfo, deadItems, netCash: p.grossProfit,
    undated: D.checks.undatedExpenses.length,
    openSpent: Math.round(openItems.reduce((a, x) => a + x.amount, 0) * 100) / 100, openItems,
    sources: D.bySource.filter(r => r.spend || r.leads || r.signed || r.closed || r.revenue || (isReferralName(r.source) && (r.signed || r.closed))),
    referral: { signed: ref.reduce((a, r) => a + r.signed, 0), closed: ref.reduce((a, r) => a + r.closed, 0),
      revenue: refRevenue, expensesPaid: refPaid, netCash: Math.round((refRevenue - refPaid) * 100) / 100, marketing: 0 },
  };
}
/** Referral deals whose month can't be known (never guessed) → Data Check */
export function referralIssues(deals: Any[]) {
  const out: { id: string; missing: string }[] = [];
  (deals || []).filter(isReferral).forEach(d => {
    const working = ['CLOSED', 'DEAD'].includes(d.stage) || /PENDING|HOT|WARM|ATTENTION|MEMO|LIS|MLS|PHOTOS/.test(String(d.stage || ''));
    if (working && !d.signing_date) out.push({ id: d.id, missing: 'contract signed date' });
    if (d.stage === 'CLOSED' && !d.actual_close_date) out.push({ id: d.id, missing: 'actual close date' });
  });
  return out;
}
