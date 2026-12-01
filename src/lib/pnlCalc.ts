// Monthly management P&L, built only from the KPI Dashboard ladder for that month, so its totals always
// equal the dashboard. Internal management report, not a tax return.
//   Total Revenue = deal revenue + eligible financing revenue; Direct Expenses = deal expenses paid this month
//   Gross Profit − Operating Expenses + WinFin Realized Net = Net before partner distributions
//   − Partner Distributions = Final Amount Retained (checked against the dashboard's Final Business Profit)
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ownerDashboard, aggregateMonthly, DEFAULT_SPLIT } from './kpiCalc';

type Any = any;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const c2 = (x: unknown) => Math.round((Number(x) || 0) * 100) / 100;
const sumC = (arr: number[]) => c2(arr.reduce((a, x) => a + Math.round((Number(x) || 0) * 100), 0) / 100);
const DIRECT_LABELS: Record<string, string> = { 'TC': 'TC', 'Acquisition rep': 'Acquisition rep', 'Cleaning': 'Cleaning', 'Boots on the ground': 'Boots on the ground',
  'Photos': 'Photos', 'Notary': 'Notary', 'MOC': 'MOC', 'Contractor / vendor': 'Contractors / vendors', 'Other': 'Other deal expenses' };

export function monthRange(month: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!m) throw new Error('Month must be YYYY-MM');
  const y = +m[1], mo = +m[2];
  if (mo < 1 || mo > 12) throw new Error('Month must be YYYY-MM');
  const last = new Date(y, mo, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}`, label: `${MONTHS[mo - 1]} ${y}`, fileLabel: `${MONTHS[mo - 1]}-${y}` };
}
export const monthHasInputs = (md: Any) => {
  if (!md || typeof md !== 'object') return false;
  const chs = Object.values(md.channels || {}) as Any[];
  const ops = md.operations || {};
  return chs.some(c => Object.values(c || {}).some(v => +(v as number))) || (md.payouts || []).length > 0
    || ['salaries', 'systems', 'property_exp'].some(k => +ops[k]) || ['salary_entries', 'system_entries', 'prop_entries'].some(k => (ops[k] || []).length);
};

export function monthlyPnl(input: { deals: Any[]; monthly: Record<string, Any>; loans: Any[]; month: string; today?: Date }) {
  const R = monthRange(input.month);
  const deals = input.deals || [], monthly = input.monthly || {}, loans = input.loans || [];
  const D = ownerDashboard({ deals, monthly, loans, from: R.from, to: R.to, today: input.today });
  const L = D.lines;

  const g = D.ladder.find(l => l.key === 'grossRevenue')!;
  const dealRevenue = c2(g.parts.dealRevenue), financingRevenue = c2(g.parts.financingRevenue);
  const totalRevenue = c2(dealRevenue + financingRevenue);

  const byCat: Record<string, number> = {}; Object.keys(DIRECT_LABELS).forEach(k => { byCat[k] = 0; });
  let uncategorized = 0;
  D.payments.forEach(x => {
    const cat = DIRECT_LABELS[x.category] ? x.category : 'Other';
    if (!DIRECT_LABELS[x.category]) uncategorized += x.amount;
    byCat[cat] += Math.round(x.amount * 100);
  });
  const direct = Object.keys(DIRECT_LABELS).map(k => ({ key: k, label: DIRECT_LABELS[k], amount: c2(byCat[k] / 100) }));
  const paidDealExpenses = sumC(direct.map(x => x.amount));
  const deadDealExpenses = c2(D.info.deadCosts);
  const grossProfit = c2(totalRevenue - paidDealExpenses);

  const agg = aggregateMonthly(monthly[input.month] ? { [input.month]: monthly[input.month] } : {});
  const marketing = Object.entries(agg.channels).map(([source, ch]) => ({ source, amount: c2(+ch.spend || 0) }))
    .filter(m => m.amount).sort((a, b) => b.amount - a.amount || a.source.localeCompare(b.source));
  const marketingTotal = sumC(marketing.map(m => m.amount));
  const be = D.ladder.find(l => l.key === 'businessExp')!.parts;
  const opex = [
    { key: 'teamComp', label: 'Team compensation', amount: c2(-L.teamComp) },
    { key: 'systems', label: 'Software & systems', amount: c2(be.systems) },
    { key: 'property', label: 'Property & office expenses', amount: c2(be.property) },
    { key: 'otherBusiness', label: 'Other business expenses', amount: 0, note: 'no separate Monthly Inputs line' },
    { key: 'otherPayouts', label: 'Other payouts (not connected to a deal)', amount: c2(-L.otherPayouts) },
  ];
  const totalOpex = c2(marketingTotal + sumC(opex.map(x => x.amount)));
  const wf = D.ladder.find(l => l.key === 'winfinNet')!;
  const winfinNet = c2(wf.value);
  const netBeforeDistributions = c2(grossProfit - totalOpex + winfinNet);

  const owners = D.owners || [];
  const names = DEFAULT_SPLIT.filter(p => !p.business).map(p => p.name);
  owners.forEach(o => { if (!names.includes(o.name)) names.push(o.name); });
  const partners = names.map(name => ({ name, amount: c2(owners.filter(o => o.name === name).reduce((a, o) => a + o.amount, 0)) }));
  const partnerTotal = sumC(partners.map(p => p.amount));
  const netCash = c2(L.netCash), businessCash = c2(L.businessCash);
  const retained = c2(netBeforeDistributions - partnerTotal);
  const kpiFinal = c2(L.finalProfit);
  const checks = ([
    ['Total revenue = KPI Gross Deal Revenue', totalRevenue, c2(L.grossRevenue)],
    ['Direct expenses = KPI Deal Expenses Paid', paidDealExpenses, c2(-L.dealExpensesPaid)],
    ['Gross profit = KPI Net Cash After Deal Expenses', grossProfit, netCash],
    ['Marketing = KPI Marketing Spend', marketingTotal, c2(-L.marketing)],
    ['Partner distributions = KPI Partner Distributions', partnerTotal, c2(-L.partnerSplits)],
    ['Business cash = Net cash − partner distributions', businessCash, c2(netCash - partnerTotal)],
    ['Final retained (method 2: business cash − operating + WinFin)', retained, c2(businessCash - totalOpex + winfinNet)],
    ['Final retained = KPI Final Business Profit', retained, kpiFinal],
  ] as [string, number, number][]).map(([label, a, b]) => ({ label, a, b, diff: c2(a - b), ok: Math.abs(a - b) < 0.005 }));

  const ck = D.checks, addr = (id: string) => { const d = deals.find(x => String(x.id) === String(id)); return (d && (d.address || d.seller_name)) || String(id); };
  const warnings: string[] = [];
  if (ck.undatedExpenses.length) warnings.push(`Data incomplete: ${ck.undatedExpenses.length} deal expense(s) have no Paid on date, so they are in no month — fix them in Data Check.`);
  if (!monthHasInputs(monthly[input.month])) warnings.push(`No Monthly Inputs entered for ${R.label} (marketing, team pay, systems, property, payouts).`);
  else if (monthly[input.month] && monthly[input.month].auto && monthly[input.month].inputs_confirmed !== true) warnings.push(`Monthly Inputs for ${R.label} were created automatically from deal activity and are not confirmed yet.`);
  if (ck.closedMissingRevenue.length) warnings.push(`${ck.closedMissingRevenue.length} deal(s) closed in ${R.label} without revenue: ${ck.closedMissingRevenue.slice(0, 6).map(addr).join(', ')}.`);
  if (ck.closedMissingDate.length) warnings.push(`${ck.closedMissingDate.length} closed deal(s) have no close date, so they are in no month: ${ck.closedMissingDate.slice(0, 6).map(addr).join(', ')}.`);
  if (ck.closedWithoutSplit.length) warnings.push(`${ck.closedWithoutSplit.length} deal(s) closed in ${R.label} without a confirmed partner split: ${ck.closedWithoutSplit.slice(0, 6).map(addr).join(', ')}.`);
  if (ck.propNamingDeal.length) warnings.push(`${ck.propNamingDeal.length} monthly property expense(s) name a deal — check they are not also deal expenses.`);
  if (ck.splitPayoutOverlap.length) warnings.push(`${ck.splitPayoutOverlap.length} monthly payout(s) go to a partner who also got a deal split this month — check for double payment.`);

  return {
    month: input.month, label: R.label, from: R.from, to: R.to, filename: `Winvestment-P&L-${R.fileLabel}`,
    income: { dealRevenue, financingRevenue, totalRevenue, financingInWinFin: ck.financingInWinFin.length },
    direct: { lines: direct, paidDealExpenses, deadDealExpensesInfo: deadDealExpenses, total: paidDealExpenses, uncategorized: c2(uncategorized),
      openDeals: sumC(D.payments.filter(x => x.stage !== 'CLOSED' && x.stage !== 'DEAD').map(x => x.amount)) },
    grossProfit,
    opex: { marketing, marketingTotal, lines: opex, total: totalOpex },
    otherIncome: { winfinNet, winfinProfit: c2(wf.parts.profit), winfinExpenses: c2(wf.parts.expenses) },
    netBeforeDistributions,
    distributions: { partners, partnerTotal, netCash, businessCash, retained },
    counts: { closedDeals: D.ids.closed.length, deadDeals: D.ids.dead.length, loansPaid: D.ids.loansPaid.length },
    reconcile: { ok: checks.every(x => x.ok), checks, kpiFinal },
    warnings, incomplete: warnings.length > 0, undatedExpenses: ck.undatedExpenses.length,
  };
}
export type Pnl = ReturnType<typeof monthlyPnl>;
